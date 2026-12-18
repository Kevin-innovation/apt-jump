import { getAuthUserId } from '@convex-dev/auth/server';
import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { achievementById, titleById } from '../src/achievements';
import { dayKey } from '../src/daily';
import { mapTier, type MapTier } from '../src/maptier';
import { timeOf, verifyMapReplay } from '../src/mapreplay';
import { gradeOf, MAKER_POINTS } from '../src/maker';
import { cleanText, cleanTitle, LIMITS, parseMap, secretCount, serializeMap, type GameMap } from '../src/maps';
import { MAX_REPLAY, SIM_VERSION } from '../src/replay';
import { weekKey, weekStart } from '../src/week';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { isValidation } from './maptimes';
import { requirePlayer, touch } from './users';
import { awardHearts } from './achievements';
import { notify } from './notifications';
import { addMaker, addSharedMaps, addWeekHearts, rankedMakers, rankedWeekHearts, setSharedMaps, sharedMaps, type Ranked } from './stats';

export const MAPS_PER_PLAYER = 20;
export const PAGE = 20;
/** The popular list's count stops here. */
const TOTAL_CAP = 2_000;
/** New maps one player may share a day (in Korea). Updates of a map already shared don't count. */
export const MAPS_PER_DAY = 3;
/** The most maps in the latest view's 인기 맵: this week's most started. */
const POPULAR = 4;
/** The most maps in the latest view's 추천 맵. */
const FEATURED = 4;
/** The most maps read for the user-map ranking. */
const LEADER_MAPS = 1000;
const LEADERS = 50;
/** The most maps one search answers with. */
const FOUND = 40;
/** The most one search reads out, page after page. */
const FOUND_MAX = 200;
export const REPORT_REASONS = ['name', 'impossible', 'other'] as const;
const MIN_UPDATE_GAP = 3000;
const RUN_LIFE = 2 * 3_600_000;
/** Clock and network slack when comparing a run's length with the time it took. */
const SLACK = 4000;
const REFRESH = '게임이 업데이트되었습니다. 새로고침해 주세요.';
const NOT_MINE = '내가 올린 맵만 바꿀 수 있습니다.';
const FULL = `맵은 ${MAPS_PER_PLAYER}개까지 게시할 수 있습니다.`;
const DAY_FULL = `새 맵 공유는 하루 ${MAPS_PER_DAY}개까지예요. 내일 다시 공유해 주세요.`;
/** New maps the player has shared today. */
async function sharedToday(ctx: QueryCtx | MutationCtx, userId: Id<'users'>, now: number): Promise<number> {
  const u = await ctx.db.get(userId);
  return u?.mapDay === dayKey(now) ? u.mapsToday ?? 0 : 0;
}
/** A course without its name: what times belong to. */
const course = (m: GameMap) => JSON.stringify({ ...m, title: '' });
const mapsOf = (ctx: QueryCtx | MutationCtx, ownerId: Id<'users'>) =>
  ctx.db.query('maps').withIndex('by_owner', (q) => q.eq('ownerId', ownerId)).order('desc').take(MAPS_PER_PLAYER);

/** Rebuilds an upload from only the fields a map has; anything the game can't build is refused. */
function accept(json: string): GameMap {
  if (json.length > LIMITS.bytes) throw new ConvexError('맵이 너무 큽니다.');
  const { map, problems } = parseMap(json);
  if (!map || problems.length) throw new ConvexError(`맵을 게시할 수 없습니다: ${problems[0]?.text ?? ''}`);
  return map;
}

async function own(ctx: MutationCtx, id: Id<'maps'>): Promise<Doc<'maps'>> {
  const userId = await requirePlayer(ctx);
  const m = await ctx.db.get(id);
  if (!m || m.ownerId !== userId) throw new ConvexError(NOT_MINE);
  return m;
}

/**
 * Starts the maker's run that shares a map, new or (with `mapId`) a new version of one already shared. The content is
 * kept aside; nothing anyone else sees changes until the run is verified. Only the newest such run counts.
 */
export const shareStart = mutation({
  args: { json: v.string(), mapId: v.optional(v.string()), version: v.number() },
  returns: v.object({ runId: v.id('mapShares'), json: v.string() }),
  handler: async (ctx, args) => {
    const userId = await requirePlayer(ctx);
    if (args.version !== SIM_VERSION) throw new ConvexError(REFRESH);
    const map = accept(args.json);
    const now = Date.now();
    // A map taken down since this device last saw it is shared as a new one.
    const id = args.mapId === undefined ? null : ctx.db.normalizeId('maps', args.mapId);
    const target = id && (await ctx.db.get(id));
    if (target) {
      if (target.ownerId !== userId) throw new ConvexError(NOT_MINE);
      if (now - target.updatedAt < MIN_UPDATE_GAP) throw new ConvexError('잠시 뒤 다시 시도해 주세요.');
    } else {
      const mine = await mapsOf(ctx, userId);
      // At the limit, only a map that is already up (an answer that never arrived) may be handed in again.
      if (!(await same(ctx, mine, map))) {
        if (mine.length >= MAPS_PER_PLAYER) throw new ConvexError(FULL);
        if ((await sharedToday(ctx, userId, now)) >= MAPS_PER_DAY) throw new ConvexError(DAY_FULL);
      }
      if (mine[0] && now - mine[0]._creationTime < MIN_UPDATE_GAP) throw new ConvexError('잠시 뒤 다시 시도해 주세요.');
    }
    // No cap on tries: a hard map may take many. Each try closes the ones before it, so few stay open.
    const recent = await ctx.db.query('mapShares').withIndex('by_user_started', (q) => q.eq('userId', userId)).order('desc').take(5);
    for (const r of recent) if (r.status === 'open' || r.status === 'claimed') await ctx.db.patch(r._id, { status: 'rejected', json: undefined });
    const old = await ctx.db.query('mapShares').withIndex('by_user_started', (q) => q.eq('userId', userId).lt('startedAt', now - 24 * 3_600_000)).take(5);
    for (const r of old) await ctx.db.delete(r._id);
    const json = JSON.stringify(map);
    const runId = await ctx.db.insert('mapShares', { userId, ...(target ? { targetId: target._id } : {}), json, version: args.version, startedAt: now, status: 'open' });
    await touch(ctx, userId, true);
    return { runId, json: serializeMap(map) };
  },
});

/** The one of these maps that is this very map, name and course, if any. */
async function same(ctx: QueryCtx | MutationCtx, maps: Doc<'maps'>[], map: GameMap): Promise<Doc<'maps'> | null> {
  for (const m of maps) {
    if (m.title !== map.title) continue;
    const body = await ctx.db.get(m.bodyId);
    const had = body && parseMap(body.json).map;
    if (had && course(had) === course(map)) return m;
  }
  return null;
}

const shared = v.object({ mapId: v.id('maps'), timeMs: v.number() });
type Shared = { mapId: Id<'maps'>; timeMs: number };

/**
 * Takes a share run to be checked. One already published answers with what it published; one claimed but never
 * settled (the check broke off) may be claimed again, judged by the time of the first claim.
 */
export const shareClaim = internalMutation({
  args: { runId: v.id('mapShares') },
  returns: v.object({ done: v.union(v.null(), shared), json: v.union(v.null(), v.string()), elapsed: v.number() }),
  handler: async (ctx, { runId }) => {
    const userId = await requirePlayer(ctx);
    const run = await ctx.db.get(runId);
    if (!run || run.userId !== userId) throw new ConvexError('기록을 찾을 수 없습니다.');
    if (run.status === 'done') return { done: { mapId: run.mapId!, timeMs: run.timeMs! }, json: null, elapsed: 0 };
    if (run.status === 'rejected') throw new ConvexError('무효가 된 기록입니다. 「공유」를 눌러 다시 달려 주세요.');
    const claimedAt = run.claimedAt ?? Date.now();
    await ctx.db.patch(runId, { status: 'claimed', claimedAt });
    const elapsed = claimedAt - run.startedAt;
    const late = elapsed > RUN_LIFE || run.version !== SIM_VERSION;
    return { done: null, json: run.json ?? null, elapsed: late ? -1 : elapsed };
  },
});

/**
 * Publishes a verified run's map, in one transaction; or, with null steps, voids the run. The run only proves the map
 * can be finished: it is no record and counts as no completion. Returns why when nothing was published (a throw would
 * also undo voiding the run).
 */
export const shareSettle = internalMutation({
  args: { runId: v.id('mapShares'), steps: v.union(v.null(), v.number()) },
  returns: v.object({ done: v.union(v.null(), shared), why: v.string() }),
  handler: async (ctx, { runId, steps }): Promise<{ done: Shared | null; why: string }> => {
    const run = await ctx.db.get(runId);
    if (run?.status === 'done') return { done: { mapId: run.mapId!, timeMs: run.timeMs! }, why: '' };
    if (!run || run.status !== 'claimed') return { done: null, why: '무효가 된 기록입니다. 「공유」를 눌러 다시 달려 주세요.' };
    const refuse = async (why: string) => {
      await ctx.db.patch(runId, { status: 'rejected', json: undefined });
      return { done: null, why };
    };
    const map = run.json === undefined ? null : parseMap(run.json).map;
    if (steps === null || !map) return refuse('확인되지 않는 기록이라 공유하지 않았습니다.');
    const userId = run.userId, now = Date.now(), json = JSON.stringify(map);
    let target: Doc<'maps'> | null = null;
    if (run.targetId) {
      target = await ctx.db.get(run.targetId);
      if (!target || target.ownerId !== userId) return refuse('달리는 동안 공유가 취소된 맵이라 올리지 않았습니다.');
    } else {
      const mine = await mapsOf(ctx, userId);
      target = await same(ctx, mine, map);
      if (!target && mine.length >= MAPS_PER_PLAYER) return refuse(FULL);
      if (!target && (await sharedToday(ctx, userId, now)) >= MAPS_PER_DAY) return refuse(DAY_FULL);
    }
    let mapId: Id<'maps'>;
    if (target) {
      // The same course keeps its content and times; a changed one gets its own, and the old stays for its times.
      const body = await ctx.db.get(target.bodyId);
      const had = body && parseMap(body.json).map;
      const bodyId = had && course(had) === course(map) ? target.bodyId : await ctx.db.insert('mapBodies', { json });
      // A name given while this run was under way is newer than the one in it.
      const title = (target.renamedAt ?? 0) > run.startedAt ? target.title : map.title;
      mapId = target._id;
      // A new content has no times yet, so nobody holds its first place.
      await ctx.db.patch(mapId, { title, segments: map.segments.length, bodyId, updatedAt: now, secrets: secretCount(map), ...(bodyId === target.bodyId ? {} : { contentUpdatedAt: now, holderId: null }) });
      if (bodyId !== target.bodyId && target.holderId) await addMaker(ctx, target.holderId, { firsts: -1 });
    } else {
      const bodyId = await ctx.db.insert('mapBodies', { json });
      mapId = await ctx.db.insert('maps', { ownerId: userId, title: map.title, segments: map.segments.length, bodyId, updatedAt: now, plays: 0, rateAttempts: 0, rateCompletions: 0, holderId: null, likes: 0, secrets: secretCount(map) });
      await ctx.db.patch(userId, { mapDay: dayKey(now), mapsToday: (await sharedToday(ctx, userId, now)) + 1 });
      await addSharedMaps(ctx, 1);
    }
    const timeMs = timeOf(steps);
    await ctx.db.patch(runId, { status: 'done', mapId, timeMs, json: undefined });
    return { done: { mapId, timeMs }, why: '' };
  },
});

/** Hands the maker's run in. It is played again here: only one that reaches the goal publishes the map. */
export const shareFinish = action({
  args: { runId: v.id('mapShares'), replay: v.string() },
  returns: shared,
  handler: async (ctx, { runId, replay }): Promise<Shared> => {
    if (replay.length > MAX_REPLAY) throw new ConvexError('기록이 너무 깁니다.');
    const run: { done: Shared | null; json: string | null; elapsed: number } = await ctx.runMutation(internal.maps.shareClaim, { runId });
    if (run.done) return run.done;
    const map = run.json === null ? null : parseMap(run.json).map;
    const verdict = run.elapsed < 0 || !map ? null : verifyMapReplay(map, replay);
    // The game can't have run for longer than has passed since the run was issued.
    const steps = verdict?.ok && timeOf(verdict.steps) <= run.elapsed + SLACK ? verdict.steps : null;
    const saved: { done: Shared | null; why: string } = await ctx.runMutation(internal.maps.shareSettle, { runId, steps });
    if (!saved.done) throw new ConvexError(run.elapsed < 0 ? '너무 오래된 기록입니다. 「공유」를 눌러 다시 달려 주세요.' : saved.why);
    return saved.done;
  },
});

/** The owner gives a shared map another name. Its content, and so its times, stay as they are. */
export const rename = mutation({
  args: { id: v.id('maps'), title: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const m = await own(ctx, args.id);
    const title = args.title.length > 200 ? '' : cleanTitle(args.title);
    if (!title) throw new ConvexError('맵 이름이 없거나 너무 깁니다.');
    if (Date.now() - (m.renamedAt ?? 0) < MIN_UPDATE_GAP) throw new ConvexError('잠시 뒤 다시 시도해 주세요.');
    await ctx.db.patch(args.id, { title, renamedAt: Date.now() });
    return title;
  },
});

/** The owner's hint for players: up to two lines of 100 characters in all; empty takes it away. */
export const setHint = mutation({
  args: { id: v.id('maps'), hint: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    await own(ctx, args.id);
    if (args.hint.length > 400) throw new ConvexError('힌트가 너무 깁니다.');
    const hint = args.hint.split('\n').map((l) => cleanText(l, 100)).filter(Boolean).slice(0, 2).join('\n').slice(0, 100);
    await ctx.db.patch(args.id, { hint: hint || undefined });
    return hint;
  },
});

/** Takes a shared map down: it, its content, this week's count, its likes and reports. Times on it stay stored. */
export async function takeDown(ctx: MutationCtx, m: Doc<'maps'>): Promise<void> {
  const now = weekKey(Date.now());
  const week = await ctx.db.query('mapWeeks').withIndex('by_week_map', (q) => q.eq('week', now).eq('mapId', m._id)).unique();
  if (week) await ctx.db.delete(week._id);
  // Its first place and hearts leave the makers' boards with it.
  const holder = await holderOf(ctx, m);
  if (holder) await addMaker(ctx, holder, { firsts: -1 });
  if (m.likes) await addMaker(ctx, m.ownerId, { hearts: -m.likes });
  const from = weekStart(now);
  let thisWeek = 0;
  for (const l of await ctx.db.query('mapLikes').withIndex('by_map_user', (q) => q.eq('mapId', m._id)).take(1000)) if (l._creationTime >= from) thisWeek++;
  if (thisWeek) await addWeekHearts(ctx, now, m.ownerId, -thisWeek);
  await addSharedMaps(ctx, -1);
  for (const table of ['mapLikes', 'mapReports', 'mapPlays'] as const)
    for (const r of await ctx.db.query(table).withIndex('by_map_user', (q) => q.eq('mapId', m._id)).take(1000)) await ctx.db.delete(r._id);
  await ctx.db.delete(m.bodyId);
  await ctx.db.delete(m._id);
}

export const remove = mutation({
  args: { id: v.id('maps') },
  returns: v.null(),
  handler: async (ctx, args) => {
    await takeDown(ctx, await own(ctx, args.id));
    return null;
  },
});

/** A map someone else shared, for a signed-in player to like or report. */
async function others(ctx: MutationCtx, id: Id<'maps'>): Promise<{ userId: Id<'users'>; map: Doc<'maps'> }> {
  const userId = await requirePlayer(ctx);
  const map = await ctx.db.get(id);
  if (!map) throw new ConvexError('내려간 맵입니다.');
  if (map.ownerId === userId) throw new ConvexError('내가 올린 맵이에요.');
  return { userId, map };
}

/** Likes a map, or takes the like back. Returns whether it is liked now and how many like it. */
export const like = mutation({
  args: { id: v.id('maps') },
  returns: v.object({ liked: v.boolean(), likes: v.number() }),
  handler: async (ctx, { id }) => {
    const { userId, map } = await others(ctx, id);
    const row = await ctx.db.query('mapLikes').withIndex('by_map_user', (q) => q.eq('mapId', id).eq('userId', userId)).unique();
    // A heart is for a map one has played: taking one back never asks.
    if (!row && !(await playedBy(ctx, id, userId))) throw new ConvexError('한 번 플레이한 맵에만 하트를 누를 수 있어요.');
    const likes = Math.max(0, (map.likes ?? 0) + (row ? -1 : 1));
    if (row) await ctx.db.delete(row._id); else await ctx.db.insert('mapLikes', { mapId: id, userId });
    await ctx.db.patch(id, { likes });
    await addMaker(ctx, map.ownerId, { hearts: likes - (map.likes ?? 0) });
    // A heart counts for the week it was given in: taking back an older one changes no week's board.
    const week = weekKey(Date.now());
    if (!row) await addWeekHearts(ctx, week, map.ownerId, 1);
    else if (row._creationTime >= weekStart(week)) await addWeekHearts(ctx, week, map.ownerId, -1);
    if (!row) {
      const who = (await ctx.db.get(userId))?.nickname ?? '누군가';
      if (map.ownerId !== userId) await notify(ctx, map.ownerId, 'heart', (n) => (n === 1 ? `${who}님이 「${map.title}」에 하트를 눌렀어요` : `「${map.title}」에 하트 ${n}개가 새로 왔어요 (최근 ${who}님)`), `heart:${id}`);
      await awardHearts(ctx, map.ownerId);
      await awardHearts(ctx, userId);
    }
    return { liked: !row, likes };
  },
});

/** Reports a map to the admin, once per player, with why. */
export const report = mutation({
  args: { id: v.id('maps'), reason: v.union(v.literal('name'), v.literal('impossible'), v.literal('other')) },
  returns: v.null(),
  handler: async (ctx, { id, reason }) => {
    const { userId, map } = await others(ctx, id);
    if (await ctx.db.query('mapReports').withIndex('by_map_user', (q) => q.eq('mapId', id).eq('userId', userId)).unique()) return null;
    await ctx.db.insert('mapReports', { mapId: id, userId, reason });
    const reports = (map.reports ?? 0) + 1;
    // Three players or more, and a fifth of those who played it: out of the lists until the admin looks.
    const players = (await ctx.db.query('mapPlays').withIndex('by_map_user', (q) => q.eq('mapId', id)).take(500)).length;
    const hide = !map.hidden && reports >= HIDE_REPORTS && reports >= players * 0.2;
    await ctx.db.patch(id, { reports, ...(hide ? { hidden: true } : {}) });
    if (hide) await notify(ctx, map.ownerId, 'hidden', () => `내 맵 「${map.title}」에 신고가 쌓여 확인하는 동안 목록에서 잠시 내려갔어요`);
    return null;
  },
});

/** What the map's own screen shows besides its times: its likes and what the player has done about it. Open to guests. */
/** The player has started a run of the map at least once. */
export async function playedBy(ctx: QueryCtx, mapId: Id<'maps'>, userId: Id<'users'>): Promise<boolean> {
  return !!(await playRow(ctx, mapId, userId));
}
/** The player's own row for a map: their starts, furthest reach, hidden coins and vote. */
export async function playRow(ctx: QueryCtx, mapId: Id<'maps'>, userId: Id<'users'>): Promise<Doc<'mapPlays'> | null> {
  return await ctx.db.query('mapPlays').withIndex('by_map_user', (q) => q.eq('mapId', mapId).eq('userId', userId)).first();
}
/** Counts a run the player starts on the map (and so notes that they have played it). */
export async function notePlay(ctx: MutationCtx, mapId: Id<'maps'>, userId: Id<'users'>): Promise<void> {
  const row = await playRow(ctx, mapId, userId);
  const lastAt = Date.now();
  if (row) await ctx.db.patch(row._id, { attempts: (row.attempts ?? 0) + 1, lastAt });
  else await ctx.db.insert('mapPlays', { mapId, userId, attempts: 1, lastAt });
}

/** Reports (from different players) that take a map out of the lists until the admin looks. */
export const HIDE_REPORTS = 3;
/** Votes a map needs before its stars are its players' average. */
export const STAR_VOTES = 3;
/** Stars a map gives for a first clear: its players' average once enough have voted, else by how hard it has proved. */
export function mapStars(m: Doc<'maps'>): number {
  if ((m.starVotes ?? 0) >= STAR_VOTES) return Math.max(1, Math.min(10, Math.round((m.starSum ?? 0) / m.starVotes!)));
  return ({ new: 1, easy: 2, mid: 4, hard: 6, brutal: 8 } as const)[mapTier(m.rateAttempts ?? 0, m.rateCompletions ?? 0)];
}

/** A player who finished a map (not its maker) gives it 1 to 10 stars; voting again changes the vote. */
export const rate = mutation({
  args: { mapId: v.id('maps'), stars: v.number() },
  returns: v.object({ stars: v.number(), votes: v.number() }),
  handler: async (ctx, { mapId, stars }) => {
    const userId = await requirePlayer(ctx);
    if (!Number.isInteger(stars) || stars < 1 || stars > 10) throw new ConvexError('별은 1~10개로 매겨 주세요.');
    const map = await ctx.db.get(mapId);
    if (!map) throw new ConvexError('맵을 찾을 수 없습니다.');
    if (map.ownerId === userId) throw new ConvexError('내 맵에는 별을 줄 수 없어요.');
    const row = await playRow(ctx, mapId, userId);
    if (!row || (row.best ?? 0) < 100) throw new ConvexError('완주한 맵에만 별을 줄 수 있어요.');
    const had = row.vote ?? 0;
    await ctx.db.patch(row._id, { vote: stars });
    const sum = (map.starSum ?? 0) - had + stars, votes = (map.starVotes ?? 0) + (had ? 0 : 1);
    await ctx.db.patch(mapId, { starSum: sum, starVotes: votes });
    return { stars: sum / votes, votes };
  },
});

export const social = query({
  args: { id: v.id('maps') },
  returns: v.union(v.null(), v.object({ likes: v.number(), liked: v.boolean(), reported: v.boolean(), mine: v.boolean(), played: v.boolean() })),
  handler: async (ctx, { id }) => {
    const map = await ctx.db.get(id);
    if (!map) return null;
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    const row = async (table: 'mapLikes' | 'mapReports') => !!me && !!(await ctx.db.query(table).withIndex('by_map_user', (q) => q.eq('mapId', id).eq('userId', me)).unique());
    return { likes: map.likes ?? 0, liked: await row('mapLikes'), reported: await row('mapReports'), mine: map.ownerId === me, played: !!me && (await playedBy(ctx, id, me)) };
  },
});

/** The signed-in player's own shared maps, as cards show them: for the numbers on their shelf. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!me) return [];
    return Promise.all((await mapsOf(ctx, me)).map((m) => listed(ctx, m, me)));
  },
});

/** New maps the signed-in player may still share today. */
export const shareQuota = query({
  args: {},
  returns: v.union(v.null(), v.object({ left: v.number(), max: v.number() })),
  handler: async (ctx) => {
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!me) return null;
    return { left: Math.max(0, MAPS_PER_DAY - (await sharedToday(ctx, me, Date.now()))), max: MAPS_PER_DAY };
  },
});

/** A map's best time and who holds it: the first to reach it, and how many share it. */
async function fastest(ctx: QueryCtx, map: Doc<'maps'>): Promise<{ best: number | null; bestBy: string | null; bestTied: number; holder: Id<'users'> | null }> {
  const bodyId = map.bodyId;
  // At most one of the rows is the maker's old verification run, so two are enough to find the first real one.
  let top: Doc<'mapTimes'> | undefined;
  for (const r of await ctx.db.query('mapTimes').withIndex('by_body_time', (q) => q.eq('bodyId', bodyId)).take(2))
    if (!(await isValidation(ctx, r, map.ownerId))) { top = r; break; }
  if (!top) return { best: null, bestBy: null, bestTied: 0, holder: null };
  const best = top.timeMs;
  const tied: Doc<'mapTimes'>[] = [];
  for (const r of await ctx.db.query('mapTimes').withIndex('by_body_time', (q) => q.eq('bodyId', bodyId).eq('timeMs', best)).take(51))
    if (tied.length < 50 && !(await isValidation(ctx, r, map.ownerId))) tied.push(r);
  const first = tied.reduce((a, b) => (b.achievedAt < a.achievedAt ? b : a), top);
  return { best, bestBy: (await ctx.db.get(first.userId))?.nickname ?? '(탈퇴)', bestTied: tied.length, holder: first.userId };
}

/** Who holds first place on a map: kept on the map as times come in, worked out here for one not done yet. */
async function holderOf(ctx: QueryCtx, map: Doc<'maps'>): Promise<Id<'users'> | null> {
  return map.holderId !== undefined ? map.holderId : (await fastest(ctx, map)).holder;
}
/** Works out a map's first place again and keeps it: after a new time, or a new content. */
export async function refreshHolder(ctx: MutationCtx, mapId: Id<'maps'>): Promise<void> {
  const map = await ctx.db.get(mapId);
  if (!map) return;
  const was = await holderOf(ctx, map), now = (await fastest(ctx, map)).holder;
  await ctx.db.patch(mapId, { holderId: now });
  if (was === now) return;
  if (was) await addMaker(ctx, was, { firsts: -1 });
  if (now) await addMaker(ctx, now, { firsts: 1 });
  // The one who lost first place hears who took it.
  if (was && now) {
    const who = (await ctx.db.get(now))?.nickname ?? '누군가';
    await notify(ctx, was, 'first', () => `${who}님이 「${map.title}」에서 내 1등을 가져갔어요`);
  }
}

/**
 * Run by the operator with 3.16.0 (again does no harm): adds up the makers' boards from the maps as they are, the
 * hearts given this week, and the number of shared maps.
 */
export const rebuildStats = internalMutation({
  args: {},
  returns: v.object({ makers: v.number(), maps: v.number(), weekHearts: v.number() }),
  handler: async (ctx) => {
    for (const r of await ctx.db.query('makerStats').collect()) await ctx.db.delete(r._id);
    const week = weekKey(Date.now()), from = weekStart(week);
    for (const r of await ctx.db.query('heartWeeks').withIndex('by_week_user', (q) => q.eq('week', week)).collect()) await ctx.db.delete(r._id);
    const firsts = new Map<Id<'users'>, number>(), hearts = new Map<Id<'users'>, number>(), weekly = new Map<Id<'users'>, number>(), points = new Map<Id<'users'>, number>();
    const owners = new Map<Id<'maps'>, Id<'users'>>();
    let maps = 0;
    for (const m of await ctx.db.query('maps').collect()) {
      maps++;
      owners.set(m._id, m.ownerId);
      const holder = await holderOf(ctx, m);
      if (holder) firsts.set(holder, (firsts.get(holder) ?? 0) + 1);
      if (m.likes) hearts.set(m.ownerId, (hearts.get(m.ownerId) ?? 0) + m.likes);
      // Clears (the maker's own among them: close enough for a rebuild), hearts and featuring; picks aren't kept.
      const p = (m.rateCompletions ?? 0) * MAKER_POINTS.clear + (m.likes ?? 0) * MAKER_POINTS.heart + MAKER_POINTS.feature[(m.featured ?? 0) as 0 | 1 | 2];
      if (p) points.set(m.ownerId, (points.get(m.ownerId) ?? 0) + p);
    }
    let weekHeartsN = 0;
    for (const l of await ctx.db.query('mapLikes').withIndex('by_creation_time', (q) => q.gte('_creationTime', from)).collect()) {
      const owner = owners.get(l.mapId);
      if (owner) { weekly.set(owner, (weekly.get(owner) ?? 0) + 1); weekHeartsN++; }
    }
    const users = new Set([...firsts.keys(), ...hearts.keys(), ...points.keys()]);
    // A rebuild pays no grades: the grade kept is the one these points reach.
    for (const userId of users) {
      const p = points.get(userId) ?? 0;
      await ctx.db.insert('makerStats', { userId, firsts: firsts.get(userId) ?? 0, hearts: hearts.get(userId) ?? 0, points: p, grade: gradeOf(p) });
    }
    for (const [userId, n] of weekly) await ctx.db.insert('heartWeeks', { week, userId, hearts: n });
    await setSharedMaps(ctx, maps);
    return { makers: users.size, maps, weekHearts: weekHeartsN };
  },
});
/**
 * Run once by the operator with 3.20.0: each maker's points from the maps there are, added to a row that has none yet,
 * so each grade reached pays as it would have. Running it again adds nothing.
 */
export const backfillPoints = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const points = new Map<Id<'users'>, number>();
    for (const m of await ctx.db.query('maps').collect()) {
      const p = (m.rateCompletions ?? 0) * MAKER_POINTS.clear + MAKER_POINTS.feature[(m.featured ?? 0) as 0 | 1 | 2];
      points.set(m.ownerId, (points.get(m.ownerId) ?? 0) + p);
    }
    let n = 0;
    for (const [userId, p] of points) {
      const row = await ctx.db.query('makerStats').withIndex('by_user', (q) => q.eq('userId', userId)).unique();
      if (row?.points !== undefined) continue;
      // Hearts already on the row count too; addMaker adds them only as they change, so here they go in as points.
      await addMaker(ctx, userId, { points: p + (row?.hearts ?? 0) * MAKER_POINTS.heart });
      n++;
    }
    return n;
  },
});

/** Keeps the first place of every map that has none kept yet. Run once by the operator; again does nothing. */
export const backfillHolders = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    let n = 0;
    for (const m of await ctx.db.query('maps').take(LEADER_MAPS)) if (m.holderId === undefined) { await refreshHolder(ctx, m._id); n++; }
    return n;
  },
});

/** Players by how many maps they hold first place on, most first; equal counts share a rank. */
export async function mapFirsts(ctx: QueryCtx): Promise<{ maps: number; ranked: Ranked[] }> {
  return { maps: await sharedMaps(ctx), ranked: await rankedMakers(ctx, 'firsts') };
}

/** The week 인기 goes by: this one, or last week's while nobody has started a map yet this week (early Monday). */
async function popularWeek(ctx: QueryCtx): Promise<string> {
  const now = weekKey(Date.now());
  if (await ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', now)).first()) return now;
  return weekKey(Date.now() - 7 * 86_400_000);
}

/**
 * The badges, by this week's starts: of the most started few, BEST! for every one at the highest count and HOT for the
 * rest. A map nobody started this week earns neither, so the leaders change as the week goes and start over on Monday.
 */
async function mostStarted(ctx: QueryCtx): Promise<{ bestIds: Id<'maps'>[]; hotIds: Id<'maps'>[] }> {
  const week = await popularWeek(ctx);
  const rows = await ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', week)).order('desc').take(POPULAR);
  const most = rows[0]?.starts ?? 0;
  return { bestIds: rows.filter((r) => r.starts === most).map((r) => r.mapId), hotIds: rows.filter((r) => r.starts < most).map((r) => r.mapId) };
}

/** A shared map as a list card shows it. */
async function listed(ctx: QueryCtx, m: Doc<'maps'>, me: string | null) {
  const { holder: _, ...record } = await fastest(ctx, m);
  const liked = !!me && !!(await ctx.db.query('mapLikes').withIndex('by_map_user', (q) => q.eq('mapId', m._id).eq('userId', me as Id<'users'>)).unique());
  const found = me ? await playRow(ctx, m._id, me as Id<'users'>) : null;
  // Clears from before 3.18 left no best in mapPlays: a finish time of one's own on the map counts as a clear.
  const cleared = !!me && (found?.best ?? 0) < 100 && !!(await ctx.db.query('mapTimes').withIndex('by_map_body', (q) => q.eq('mapId', m._id)).filter((q) => q.eq(q.field('userId'), me)).first());
  const row = cleared ? { ...found, attempts: Math.max(1, found?.attempts ?? 0), best: 100 } : found, played = !!row;
  const week = await ctx.db.query('mapWeeks').withIndex('by_week_map', (q) => q.eq('week', weekKey(Date.now())).eq('mapId', m._id)).unique();
  return {
    id: m._id, title: m.title, segments: m.segments, updatedAt: m.updatedAt, createdAt: m._creationTime, mine: m.ownerId === me, plays: m.plays ?? 0, rateAttempts: m.rateAttempts ?? 0, rateCompletions: m.rateCompletions ?? 0,
    ...(m.contentUpdatedAt === undefined ? {} : { contentUpdatedAt: m.contentUpdatedAt }),
    author: (await ctx.db.get(m.ownerId))?.nickname ?? '(탈퇴)',
    weekStarts: week?.starts ?? 0, likes: m.likes ?? 0, liked, played,
    secrets: m.secrets ?? 0, stars: mapStars(m), votes: m.starVotes ?? 0, featured: m.featured ?? 0,
    ...(m.hint ? { hint: m.hint } : {}),
    ...(row ? { my: { attempts: row.attempts ?? 0, best: row.best ?? 0, coins: row.coins ?? 0, vote: row.vote ?? 0 } } : {}),
    ...record,
  };
}

/** The cards of the maps named (the badge holders, wherever they are in the list), a page's worth at most. Open to guests. */
export const cards = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const me = await getAuthUserId(ctx);
    const found = await Promise.all(args.ids.slice(0, PAGE).map(async (raw) => {
      const id = ctx.db.normalizeId('maps', raw);
      const m = id && (await ctx.db.get(id));
      return m && !m.hidden ? listed(ctx, m, me) : null;
    }));
    return found.filter((m) => m !== null);
  },
});

export const list = query({
  args: { paginationOpts: paginationOptsValidator, order: v.union(v.literal('new'), v.literal('old'), v.literal('popular'), v.literal('liked')) },
  handler: async (ctx, args) => {
    const me = await getAuthUserId(ctx);
    const opts = { ...args.paginationOpts, numItems: Math.max(1, Math.min(PAGE, Math.floor(args.paginationOpts.numItems) || PAGE)) };
    let r: { page: Doc<'maps'>[]; isDone: boolean; continueCursor: string };
    let week: string | undefined;
    if (args.order === 'popular') {
      // Popular: this week's most started first (last week's until this one has any). One taken down is skipped.
      const wk = week = await popularWeek(ctx);
      const w = await ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', wk)).order('desc').paginate(opts);
      const maps = await Promise.all(w.page.map((row) => ctx.db.get(row.mapId)));
      r = { ...w, page: maps.filter((m) => m !== null) };
    } else if (args.order === 'liked') r = await ctx.db.query('maps').withIndex('by_likes').order('desc').paginate(opts);
    else r = await ctx.db.query('maps').withIndex('by_updated').order(args.order === 'new' ? 'desc' : 'asc').paginate(opts);
    const page = await Promise.all(r.page.filter((m) => !m.hidden).map((m) => listed(ctx, m, me)));
    // How many the whole list holds, so the page count is known before every page is read: every shared map, or for
    // popular the maps started that week (capped, and counting any taken down since).
    const total = args.order !== 'popular' ? await sharedMaps(ctx)
      : (await ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', week ?? '')).take(TOTAL_CAP)).length;
    // Judged over all maps, not this page: a page is only the latest changed.
    // The latest 추천·명예 maps, shown first wherever they are in the list.
    const featuredIds = (await ctx.db.query('maps').withIndex('by_featured', (q) => q.gt('featuredAt', 0)).order('desc').take(FEATURED)).map((m) => m._id);
    return { page, isDone: r.isDone, continueCursor: r.continueCursor, total, featuredIds, ...(await mostStarted(ctx)) };
  },
});

/**
 * The user-map ranking: players by how many shared maps they hold first place on (the first to reach the best time,
 * as the cards name), most first; equal counts share a rank. Open to guests.
 */
export const leaders = query({
  args: { by: v.optional(v.union(v.literal('firsts'), v.literal('hearts'), v.literal('heartsWeek'), v.literal('points'))) },
  returns: v.object({
    maps: v.number(),
    top: v.array(v.object({ rank: v.number(), nickname: v.string(), title: v.union(v.string(), v.null()), badge: v.union(v.string(), v.null()), costume: v.optional(v.string()), deco: v.optional(v.string()), firsts: v.number(), mine: v.boolean() })),
    mine: v.union(v.null(), v.object({ rank: v.number(), firsts: v.number() })),
  }),
  handler: async (ctx, { by }) => {
    const me = await getAuthUserId(ctx);
    // `firsts` is the count the board goes by: first places, or hearts on the player's maps.
    const { maps, ranked } = by === 'points' ? { maps: await sharedMaps(ctx), ranked: await rankedMakers(ctx, 'points') } : by === 'hearts' ? await mapHearts(ctx) : by === 'heartsWeek' ? await weekHearts(ctx, weekKey(Date.now())) : await mapFirsts(ctx);
    const top = await Promise.all(ranked.slice(0, LEADERS).map(async (r) => {
      const u = await ctx.db.get(r.userId);
      return { rank: r.rank, nickname: u?.nickname ?? '(탈퇴)', title: titleById(u?.equippedTitle)?.name ?? null, badge: achievementById(u?.badge)?.id ?? null, ...(u?.costume ? { costume: u.costume } : {}), ...(u?.deco ? { deco: u.deco } : {}), firsts: r.firsts, mine: r.userId === me };
    }));
    const own = ranked.find((r) => r.userId === me);
    return { maps, top, mine: own ? { rank: own.rank, firsts: own.firsts } : null };
  },
});

/** Makers by the hearts on all their shared maps, most first; equal counts share a rank. Makers without one aren't on it. */
async function mapHearts(ctx: QueryCtx): Promise<{ maps: number; ranked: Ranked[] }> {
  return { maps: await sharedMaps(ctx), ranked: await rankedMakers(ctx, 'hearts') };
}

/** Makers by the hearts their maps got in one week (hearts still on), most first; equal counts share a rank. */
export async function weekHearts(ctx: QueryCtx, week: string): Promise<{ maps: number; ranked: Ranked[] }> {
  return { maps: await sharedMaps(ctx), ranked: await rankedWeekHearts(ctx, week) };
}

/**
 * Run once by the operator with 3.14.0: who has played each map, from the times kept (finished runs) and the runs of
 * the last day; then the heart goals every heart already reaches. Running it again adds nothing.
 */
export const backfillPlays = internalMutation({
  args: {},
  returns: v.object({ plays: v.number(), goals: v.number() }),
  handler: async (ctx) => {
    let plays = 0, goals = 0;
    const seen = new Set<string>();
    const note = async (mapId: Id<'maps'>, userId: Id<'users'>) => {
      const key = `${mapId}:${userId}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (await playedBy(ctx, mapId, userId)) return;
      await ctx.db.insert('mapPlays', { mapId, userId });
      plays++;
    };
    for await (const t of ctx.db.query('mapTimes')) await note(t.mapId, t.userId);
    for await (const r of ctx.db.query('mapRuns')) if (await ctx.db.get(r.mapId)) await note(r.mapId, r.userId);
    const users = new Set<Id<'users'>>();
    for await (const l of ctx.db.query('mapLikes')) { users.add(l.userId); const m = await ctx.db.get(l.mapId); if (m) users.add(m.ownerId); }
    for (const u of users) goals += await awardHearts(ctx, u);
    return { plays, goals };
  },
});

/**
 * Maps whose name or maker has the text in it, and (if given) of one difficulty, newest first. Open to guests.
 */
export const find = query({
  args: { text: v.string(), tier: v.optional(v.union(v.literal('new'), v.literal('easy'), v.literal('mid'), v.literal('hard'), v.literal('brutal'))), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const me = await getAuthUserId(ctx);
    const text = args.text.slice(0, 40).trim().toLowerCase();
    const tier: MapTier | undefined = args.tier;
    const makers = new Map<Id<'users'>, string>();
    const found: Doc<'maps'>[] = [];
    const limit = Math.max(1, Math.min(FOUND_MAX, Math.floor(args.limit ?? FOUND) || FOUND));
    let more = false;
    for (const m of await ctx.db.query('maps').withIndex('by_updated').order('desc').take(LEADER_MAPS)) {
      if (m.hidden || (tier && mapTier(m.rateAttempts ?? 0, m.rateCompletions ?? 0) !== tier)) continue;
      if (text) {
        if (!makers.has(m.ownerId)) makers.set(m.ownerId, ((await ctx.db.get(m.ownerId))?.nickname ?? '').toLowerCase());
        if (!m.title.toLowerCase().includes(text) && !makers.get(m.ownerId)!.includes(text)) continue;
      }
      if (found.length >= limit) { more = true; break; }
      found.push(m);
    }
    return { page: await Promise.all(found.map((m) => listed(ctx, m, me))), more, ...(await mostStarted(ctx)) };
  },
});

/**
 * When the latest newly shared map first went up (an update or a new name doesn't change that), for the title's NEW
 * label. The page judges its age: a query's own clock isn't live. Open to guests.
 */
export const newest = query({
  args: {},
  returns: v.union(v.null(), v.number()),
  handler: async (ctx) => (await ctx.db.query('maps').order('desc').first())?._creationTime ?? null,
});

/** One map, as the same JSON a map file holds. Open to guests. */
export const get = query({
  args: { id: v.id('maps') },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args) => {
    const m = await ctx.db.get(args.id);
    const body = m && (await ctx.db.get(m.bodyId));
    if (!body) return null;
    const { map } = parseMap(body.json);
    // The name is the one it has now; the stored content keeps the name it was shared with.
    return map && serializeMap({ ...map, title: m.title });
  },
});
