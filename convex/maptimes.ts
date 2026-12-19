import { getAuthUserId } from '@convex-dev/auth/server';
import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { ConvexError, v } from 'convex/values';
import { timeOf, verifyMapReplay } from '../src/mapreplay';
import { parseMap, serializeMap } from '../src/maps';
import { MAX_REPLAY, SIM_VERSION } from '../src/replay';
import { components, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { weekKey } from '../src/week';
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { mapStars, notePlay, playRow, refreshHolder } from './maps';
import { payPicks } from './picks';
import { addMaker } from './stats';
import { MAKER_POINTS } from '../src/maker';
import { requirePlayer, touch } from './users';

// Best completion times of published maps. They belong to one version of a map's content (its bodyId), for all time.
const TOP = 50;
const RANK_CAP = 1000;
const RUN_LIFE = 2 * 3_600_000;
/** Clock and network slack when comparing a run's length with the time it took. */
const SLACK = 4000;
/** A verification run's row was written with the content it proved: this close to the content's own creation. */
const VALIDATION_SLACK = 1000;
/** The most previous versions listed for one map. */
const VERSIONS = 100;

/**
 * Sharing used to write the maker's verification run as a time. Such a row is the owner's, made together with its
 * content; it stays stored but is on no board. A time the maker sets later is an ordinary one.
 */
export async function isValidation(ctx: QueryCtx, row: Doc<'mapTimes'>, ownerId: Id<'users'>): Promise<boolean> {
  if (row.userId !== ownerId) return false;
  const body = await ctx.db.get(row.bodyId);
  return !!body && Math.abs(row.achievedAt - body._creationTime) <= VALIDATION_SLACK;
}
/** A player's own counting row for a content, if any. */
async function ownRow(ctx: QueryCtx, bodyId: Id<'mapBodies'>, userId: Id<'users'>, ownerId: Id<'users'> | undefined) {
  for (const r of await ctx.db.query('mapTimes').withIndex('by_body_user', (q) => q.eq('bodyId', bodyId).eq('userId', userId)).take(5))
    if (!ownerId || !(await isValidation(ctx, r, ownerId))) return r;
  return null;
}

/** Adds a start to the map's count for this week. */
export async function countWeek(ctx: MutationCtx, mapId: Id<'maps'>): Promise<void> {
  const week = weekKey(Date.now());
  const row = await ctx.db.query('mapWeeks').withIndex('by_week_map', (q) => q.eq('week', week).eq('mapId', mapId)).unique();
  if (row) await ctx.db.patch(row._id, { starts: row.starts + 1 });
  else await ctx.db.insert('mapWeeks', { week, mapId, starts: 1 });
}

// Starts without an account can't be tied to anyone: a map takes only so many of them a minute.
const limiter = new RateLimiter(components.rateLimiter, {
  guestMapStart: { kind: 'token bucket', rate: 30, period: MINUTE, capacity: 60 },
});
/**
 * Counts a start of a public map by someone the server issues no run to (a guest, or an account without a nickname).
 * Their finishes are never verified, so they add to starts only. Quietly does nothing past the limit.
 */
export const countStart = mutation({
  args: { mapId: v.id('maps') },
  returns: v.null(),
  handler: async (ctx, { mapId }) => {
    const map = await ctx.db.get(mapId);
    if (!map || !(await limiter.limit(ctx, 'guestMapStart', { key: mapId })).ok) return null;
    await ctx.db.patch(mapId, { rateAttempts: (map.rateAttempts ?? 0) + 1 });
    await countWeek(ctx, mapId);
    return null;
  },
});

/** Issues a run of a published map, fixed to the content it has now, which is returned to be played. */
export const start = mutation({
  // `have`: the content the page already holds. When it is still the map's, the content isn't read or sent again
  // (a retry after a fall costs the map's small row, not its whole body).
  args: { mapId: v.id('maps'), version: v.number(), have: v.optional(v.id('mapBodies')) },
  returns: v.object({ runId: v.id('mapRuns'), json: v.union(v.string(), v.null()), bodyId: v.optional(v.id('mapBodies')), title: v.optional(v.string()) }),
  handler: async (ctx, { mapId, version, have }) => {
    const userId = await requirePlayer(ctx);
    if (version !== SIM_VERSION) throw new ConvexError('게임이 업데이트되었습니다. 새로고침해 주세요.');
    const map = await ctx.db.get(mapId);
    const cached = !!map && have === map.bodyId;
    const body = map && !cached ? await ctx.db.get(map.bodyId) : null;
    const parsed = body && parseMap(body.json).map;
    if (!map || (!cached && !parsed)) throw new ConvexError('맵을 찾을 수 없습니다.');
    const now = Date.now();
    // No cap on tries: retrying a hard stretch over and over is fine. Each start closes the ones before it.
    const recent = await ctx.db.query('mapRuns').withIndex('by_user_started', (q) => q.eq('userId', userId)).order('desc').take(5);
    // Only the newest run counts, and a few old tickets are cleared as new ones come.
    for (const r of recent) if (r.status === 'open') await ctx.db.patch(r._id, { status: 'rejected' });
    const old = await ctx.db.query('mapRuns').withIndex('by_user_started', (q) => q.eq('userId', userId).lt('startedAt', now - 24 * 3_600_000)).take(5);
    for (const r of old) await ctx.db.delete(r._id);
    const runId = await ctx.db.insert('mapRuns', { userId, mapId, bodyId: map.bodyId, version, startedAt: now, status: 'open', rated: true });
    // Every run issued counts as a start, whether or not it is ever finished.
    await ctx.db.patch(mapId, { rateAttempts: (map.rateAttempts ?? 0) + 1 });
    // The maker's own starts don't make their map popular (it pays them when the week ends).
    if (map.ownerId !== userId) await countWeek(ctx, mapId);
    await notePlay(ctx, mapId, userId);
    await touch(ctx, userId, true);
    return { runId, json: parsed ? serializeMap({ ...parsed, title: map.title }) : null, bodyId: map.bodyId, title: map.title };
  },
});

/** Shop coins for each hidden coin a player finds on someone else's map, once a coin. */
export const SECRET_COINS = 100;

/**
 * How far an unfinished run of the player's open run got, in percent (the page's own count: it only ever raises the
 * player's own furthest mark, and finishing, which is verified, is the only way to 100).
 */
export const progress = mutation({
  args: { runId: v.id('mapRuns'), pct: v.number() },
  returns: v.object({ best: v.number(), attempts: v.number(), record: v.boolean() }),
  handler: async (ctx, { runId, pct }) => {
    const userId = await requirePlayer(ctx);
    const run = await ctx.db.get(runId);
    if (!run || run.userId !== userId) throw new ConvexError('기록을 찾을 수 없습니다.');
    const row = await playRow(ctx, run.mapId, userId);
    if (!row) return { best: 0, attempts: 0, record: false };
    const reach = Math.max(0, Math.min(99, Math.floor(Number.isFinite(pct) ? pct : 0)));
    // Once a run: the first report closes the ticket, so the same run can't be reported again.
    if (run.status !== 'open' || reach <= (row.best ?? 0)) {
      if (run.status === 'open') await ctx.db.patch(runId, { status: 'rejected' });
      return { best: row.best ?? 0, attempts: row.attempts ?? 0, record: false };
    }
    await ctx.db.patch(runId, { status: 'rejected' });
    await ctx.db.patch(row._id, { best: reach });
    return { best: reach, attempts: row.attempts ?? 0, record: true };
  },
});

/** Takes a run out of circulation before anything is computed, so it can't be handed in twice. */
export const claim = internalMutation({
  args: { runId: v.id('mapRuns') },
  returns: v.object({ json: v.union(v.null(), v.string()), elapsed: v.number() }),
  handler: async (ctx, { runId }) => {
    const userId = await requirePlayer(ctx);
    const run = await ctx.db.get(runId);
    if (!run || run.userId !== userId) throw new ConvexError('기록을 찾을 수 없습니다.');
    if (run.status !== 'open') throw new ConvexError('이미 제출했거나 무효가 된 기록입니다.');
    const elapsed = Date.now() - run.startedAt;
    const late = elapsed > RUN_LIFE || run.version !== SIM_VERSION;
    const body = await ctx.db.get(run.bodyId);
    await ctx.db.patch(runId, { status: 'claimed' });
    return { json: body?.json ?? null, elapsed: late ? -1 : elapsed };
  },
});

export const settle = internalMutation({
  args: { runId: v.id('mapRuns'), steps: v.union(v.null(), v.number()), secrets: v.optional(v.number()) },
  returns: v.object({ best: v.boolean(), stars: v.number(), found: v.number(), paid: v.number(), picks: v.array(v.string()) }),
  handler: async (ctx, { runId, steps, secrets }) => {
    const none = { best: false, stars: 0, found: 0, paid: 0, picks: [] as string[] };
    const run = await ctx.db.get(runId);
    if (!run || run.status !== 'claimed') return none;
    await ctx.db.patch(runId, { status: steps === null ? 'rejected' : 'done' });
    if (steps === null) return none;
    // Every verified finish counts, a best or not; the status above lets each run in once.
    const map = await ctx.db.get(run.mapId);
    // The card's rate only takes a clear whose start it counted.
    if (map) await ctx.db.patch(map._id, { plays: (map.plays ?? 0) + 1, ...(run.rated ? { rateCompletions: (map.rateCompletions ?? 0) + 1 } : {}) });
    // Someone else's clear is a maker's point.
    if (map && map.ownerId !== run.userId) await addMaker(ctx, map.ownerId, { points: MAKER_POINTS.clear });
    const paid = map ? await clearRewards(ctx, map, run.userId, secrets ?? 0) : { stars: 0, found: 0, paid: 0, picks: [] as string[] };
    const row = { timeMs: timeOf(steps), achievedAt: Date.now() };
    // An old verification row neither blocks the maker's real time nor is overwritten by it.
    const old = await ownRow(ctx, run.bodyId, run.userId, map?.ownerId);
    if (old && old.timeMs <= row.timeMs) return { best: false, ...paid };
    if (old) await ctx.db.patch(old._id, row);
    else await ctx.db.insert('mapTimes', { mapId: run.mapId, bodyId: run.bodyId, userId: run.userId, ...row });
    if (map && map.bodyId === run.bodyId) await refreshHolder(ctx, map._id);
    return { best: true, ...paid };
  },
});

/**
 * What a verified clear gives the player: the map's stars on the first clear, and for each hidden coin taken that they
 * didn't hold, a coin to their count and shop coins. A maker's own map gives neither.
 */
async function clearRewards(ctx: MutationCtx, map: Doc<'maps'>, userId: Id<'users'>, taken: number): Promise<{ stars: number; found: number; paid: number; picks: string[] }> {
  const row = await playRow(ctx, map._id, userId), user = await ctx.db.get(userId);
  if (!row || !user) return { stars: 0, found: 0, paid: 0, picks: [] };
  const own = map.ownerId === userId, first = (row.best ?? 0) < 100;
  const held = row.coins ?? 0, now = held | (taken & ((1 << (map.secrets ?? 0)) - 1)), found = bits(now) - bits(held);
  const picked = await payPicks(ctx, map, userId);
  const stars = first && !own ? mapStars(map) : 0, paid = (own ? 0 : found * SECRET_COINS) + picked.coins;
  await ctx.db.patch(row._id, { best: 100, coins: now, ...(first ? { stars } : {}) });
  if (stars || found || paid) {
    await ctx.db.patch(userId, {
      stars: (user.stars ?? 0) + stars, secretCoins: (user.secretCoins ?? 0) + (own ? 0 : found),
      coins: (user.coins ?? 0) + paid, coinsEarned: (user.coinsEarned ?? 0) + paid,
    });
  }
  return { stars, found: own ? 0 : found, paid, picks: picked.kinds };
}
const bits = (n: number) => { let c = 0; for (; n; n &= n - 1) c++; return c; };

/** Hands in a run. The time comes from replaying it here, never from the page. */
export const finish = action({
  args: { runId: v.id('mapRuns'), replay: v.string() },
  returns: v.object({ timeMs: v.number(), best: v.boolean(), stars: v.number(), found: v.number(), paid: v.number(), picks: v.array(v.string()) }),
  handler: async (ctx, { runId, replay }): Promise<{ timeMs: number; best: boolean; stars: number; found: number; paid: number; picks: string[] }> => {
    if (replay.length > MAX_REPLAY) throw new ConvexError('기록이 너무 깁니다.');
    const run: { json: string | null; elapsed: number } = await ctx.runMutation(internal.maptimes.claim, { runId });
    const map = run.json === null ? null : parseMap(run.json).map;
    const verdict = run.elapsed < 0 || !map ? null : verifyMapReplay(map, replay);
    // The game can't have run for longer than has passed since the run was issued.
    if (!verdict?.ok || timeOf(verdict.steps) > run.elapsed + SLACK) {
      await ctx.runMutation(internal.maptimes.settle, { runId, steps: null });
      throw new ConvexError(run.elapsed < 0 ? '너무 오래된 기록입니다.' : !map ? '내려간 맵의 기록입니다.' : '확인되지 않는 기록이라 등록하지 않았습니다.');
    }
    const saved: { best: boolean; stars: number; found: number; paid: number; picks: string[] } = await ctx.runMutation(internal.maptimes.settle, { runId, steps: verdict.steps, secrets: verdict.secrets });
    return { timeMs: timeOf(verdict.steps), ...saved };
  },
});

const entry = v.object({ rank: v.number(), nickname: v.string(), timeMs: v.number(), achievedAt: v.number(), mine: v.boolean() });

/** The fastest runs of a map as it is now, or, with `bodyId`, of an earlier content of it. Open to guests. */
export const board = query({
  args: { mapId: v.id('maps'), bodyId: v.optional(v.string()) },
  returns: v.union(v.null(), v.object({ title: v.string(), top: v.array(entry), mine: v.union(v.null(), v.object({ rank: v.union(v.null(), v.number()), timeMs: v.number(), achievedAt: v.number() })) })),
  handler: async (ctx, args) => {
    const { mapId } = args;
    const map = await ctx.db.get(mapId);
    if (!map) return null;
    let bodyId = map.bodyId, title = map.title;
    if (args.bodyId !== undefined) {
      const asked = ctx.db.normalizeId('mapBodies', args.bodyId);
      // Only a content this map has times on: nothing else, and no other map's.
      if (!asked || !(await ctx.db.query('mapTimes').withIndex('by_map_body', (q) => q.eq('mapId', mapId).eq('bodyId', asked)).first())) return null;
      const body = await ctx.db.get(asked);
      bodyId = asked;
      if (asked !== map.bodyId) title = (body && parseMap(body.json).map?.title) || map.title;
    }
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    const counted = async (rows: Doc<'mapTimes'>[]) => {
      const out: Doc<'mapTimes'>[] = [];
      for (const r of rows) if (!(await isValidation(ctx, r, map.ownerId))) out.push(r);
      return out;
    };
    // Among equal times, whoever got there first is listed first.
    const rows = (await counted(await ctx.db.query('mapTimes').withIndex('by_body_time', (q) => q.eq('bodyId', bodyId)).take(TOP + 1)))
      .sort((a, b) => a.timeMs - b.timeMs || a.achievedAt - b.achievedAt).slice(0, TOP);
    const top: { rank: number; nickname: string; timeMs: number; achievedAt: number; mine: boolean }[] = [];
    for (const r of rows) {
      const user = await ctx.db.get(r.userId);
      // Equal times share a rank.
      const prev: (typeof top)[number] | undefined = top[top.length - 1];
      top.push({ rank: prev && prev.timeMs === r.timeMs ? prev.rank : top.length + 1, nickname: user?.nickname ?? '(탈퇴)', timeMs: r.timeMs, achievedAt: r.achievedAt, mine: r.userId === me });
    }
    const own = me && (await ownRow(ctx, bodyId, me, map.ownerId));
    let mine = null;
    if (own) {
      const faster = await counted(await ctx.db.query('mapTimes').withIndex('by_body_time', (q) => q.eq('bodyId', bodyId).lt('timeMs', own.timeMs)).take(RANK_CAP));
      mine = { rank: faster.length < RANK_CAP ? faster.length + 1 : null, timeMs: own.timeMs, achievedAt: own.achievedAt };
    }
    return { title, top, mine };
  },
});

/** The earlier contents of a map that have times, the latest shared first. Open to guests. */
export const versions = query({
  args: { mapId: v.id('maps') },
  returns: v.array(v.object({ bodyId: v.id('mapBodies'), title: v.string(), sharedAt: v.number() })),
  handler: async (ctx, { mapId }) => {
    const map = await ctx.db.get(mapId);
    if (!map) return [];
    const out: { bodyId: Id<'mapBodies'>; title: string; sharedAt: number }[] = [];
    // From one content to the next along the index, however many times each holds.
    let after: Id<'mapBodies'> | null = null;
    while (out.length < VERSIONS) {
      const last: Id<'mapBodies'> | null = after;
      const next: Doc<'mapTimes'> | null = await ctx.db.query('mapTimes')
        .withIndex('by_map_body', (q) => (last ? q.eq('mapId', mapId).gt('bodyId', last) : q.eq('mapId', mapId))).first();
      if (!next) break;
      after = next.bodyId;
      if (next.bodyId === map.bodyId) continue;
      let real = false;
      for (const r of await ctx.db.query('mapTimes').withIndex('by_map_body', (q) => q.eq('mapId', mapId).eq('bodyId', next.bodyId)).take(2))
        if (!(await isValidation(ctx, r, map.ownerId))) { real = true; break; }
      const body = real ? await ctx.db.get(next.bodyId) : null;
      if (body) out.push({ bodyId: body._id, title: parseMap(body.json).map?.title ?? map.title, sharedAt: body._creationTime });
    }
    return out.sort((a, b) => b.sharedAt - a.sharedAt);
  },
});

/**
 * Every day: run tickets over two days old go. A ticket only matters for its two hours; each start already clears a few
 * of the player's own, and this takes those of players who have stopped. The newest of each player's city runs stays
 * (the admin page reads a player's last play from it).
 */
export const pruneRuns = internalMutation({
  args: {},
  returns: v.object({ mapRuns: v.number(), runs: v.number() }),
  handler: async (ctx) => {
    const cutoff = Date.now() - 2 * 24 * 3_600_000;
    let mapRuns = 0, runs = 0;
    for (const r of await ctx.db.query('mapRuns').withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff)).take(PRUNE_BATCH)) { await ctx.db.delete(r._id); mapRuns++; }
    for (const r of await ctx.db.query('runs').withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff)).take(PRUNE_BATCH)) {
      const newer = await ctx.db.query('runs').withIndex('by_user_started', (q) => q.eq('userId', r.userId).gt('startedAt', r.startedAt)).first();
      if (newer) { await ctx.db.delete(r._id); runs++; }
    }
    return { mapRuns, runs };
  },
});
const PRUNE_BATCH = 1000;
