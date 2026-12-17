import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import {
  ACHIEVEMENTS, PARTICIPANTS_KEY, SOCIAL_STATS, TITLES, achievementById, achievementReward, achievementValue, countKey,
  type AchievementTotals, type VerifiedRunStats,
} from '../src/achievements';
import { credit } from './shop';
import { notify } from './notifications';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requirePlayer } from './users';
import { weekStanding } from './ranking';
import { mapFirsts, weekHearts } from './maps';
import { weekKey } from '../src/week';

/** Only the replay verifier supplies these numbers; clamp junk rather than trusting it. */
const clean = (n: number): number => Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;

const progressOf = async (ctx: QueryCtx | MutationCtx, userId: Id<'users'>) =>
  ctx.db.query('achievementProgress').withIndex('by_user', (q) => q.eq('userId', userId)).unique();

const unlocksOf = async (ctx: QueryCtx | MutationCtx, userId: Id<'users'>) =>
  (await ctx.db.query('achievementUnlocks').withIndex('by_user', (q) => q.eq('userId', userId)).collect())
    .map((row) => row.achievementId);

const countOf = async (ctx: QueryCtx | MutationCtx, key: string) =>
  (await ctx.db.query('achievementCounts').withIndex('by_key', (q) => q.eq('key', key)).unique())?.count ?? 0;

async function bump(ctx: MutationCtx, key: string, by: number): Promise<void> {
  const row = await ctx.db.query('achievementCounts').withIndex('by_key', (q) => q.eq('key', key)).unique();
  if (row) await ctx.db.patch(row._id, { count: row.count + by });
  else await ctx.db.insert('achievementCounts', { key, count: by });
}

interface ProgressRow {
  runs: number; slides: number; stomps: number; perfects: number;
  maxScore: number; maxDistance: number; maxCombo: number;
}
const EMPTY: AchievementTotals = { runs: 0, score: 0, distance: 0, slides: 0, stomps: 0, maxCombo: 0, perfects: 0 };
const totalsOf = (row: ProgressRow): AchievementTotals => ({
  runs: row.runs, slides: row.slides, stomps: row.stomps, perfects: row.perfects,
  score: row.maxScore, distance: row.maxDistance, maxCombo: row.maxCombo,
});

/**
 * Called by ranking.settle with stats computed from a replay, never by a public mutation.
 * Ranking's own run state is what prevents settling the same run twice.
 */
export async function awardVerified(ctx: MutationCtx, userId: Id<'users'>, stats: VerifiedRunStats): Promise<void> {
  const row = await progressOf(ctx, userId);
  const value = {
    runs: (row?.runs ?? 0) + 1,
    slides: (row?.slides ?? 0) + clean(stats.slides),
    stomps: (row?.stomps ?? 0) + clean(stats.stomps),
    perfects: (row?.perfects ?? 0) + clean(stats.perfects),
    maxScore: Math.max(row?.maxScore ?? 0, clean(stats.score)),
    maxDistance: Math.max(row?.maxDistance ?? 0, clean(stats.distance)),
    maxCombo: Math.max(row?.maxCombo ?? 0, clean(stats.maxCombo)),
  };
  if (row) await ctx.db.patch(row._id, value);
  else {
    await ctx.db.insert('achievementProgress', { userId, ...value });
    // The denominator is verified players, counted once, at their first verified run.
    await bump(ctx, PARTICIPANTS_KEY, 1);
  }

  await awardMissing(ctx, userId, totalsOf(value));
}

/** Gives every goal the totals reach that the player doesn't have yet. Returns how many. */
async function awardMissing(ctx: MutationCtx, userId: Id<'users'>, totals: AchievementTotals): Promise<number> {
  const have = new Set(await unlocksOf(ctx, userId));
  let n = 0;
  for (const a of ACHIEVEMENTS) {
    if (have.has(a.id) || achievementValue(a, totals) < a.goal) continue;
    await give(ctx, userId, a.id);
    n++;
  }
  return n;
}

/** Records one earned achievement, paying its coins at once. */
async function give(ctx: MutationCtx, userId: Id<'users'>, achievementId: string): Promise<void> {
  await ctx.db.insert('achievementUnlocks', { userId, achievementId, paid: true });
  await credit(ctx, userId, achievementReward(achievementId));
  await bump(ctx, countKey(achievementId), 1);
  // A run's own goals show on its result; the ones the server gives while the player is away go to the bell.
  const a = achievementById(achievementId);
  if (!a || !SOCIAL_STATS.includes(a.stat)) return;
  await notify(ctx, userId, 'achievement', () => `도전과제 「${a.name}」 달성 · +${achievementReward(a.id).toLocaleString('ko-KR')}코인`);
  const have = new Set(await unlocksOf(ctx, userId));
  for (const t of TITLES) if (t.requires.includes(achievementId) && t.requires.every((r) => have.has(r))) await notify(ctx, userId, 'title', () => `칭호 「${t.name}」을(를) 얻었어요`);
}

/** Hearts on the player's shared maps, and shared maps they have a heart on now. */
export async function heartsOf(ctx: QueryCtx | MutationCtx, userId: Id<'users'>): Promise<{ hearts: number; given: number }> {
  const maps = await ctx.db.query('maps').withIndex('by_owner', (q) => q.eq('ownerId', userId)).take(200);
  const given = await ctx.db.query('mapLikes').withIndex('by_user', (q) => q.eq('userId', userId)).take(1000);
  return { hearts: maps.reduce((n, m) => n + (m.likes ?? 0), 0), given: given.length };
}

/** Gives the heart goals the player's hearts reach now. A heart taken back never takes a goal away. How many new. */
export async function awardHearts(ctx: MutationCtx, userId: Id<'users'>): Promise<number> {
  const counts = await heartsOf(ctx, userId);
  const have = new Set(await unlocksOf(ctx, userId));
  let n = 0;
  for (const a of ACHIEVEMENTS) {
    if ((a.stat !== 'hearts' && a.stat !== 'given') || have.has(a.id) || counts[a.stat] < a.goal) continue;
    await give(ctx, userId, a.id);
    n++;
  }
  return n;
}

/** Gives an honour (an achievement no run reaches), once. Only the week's payout calls it. Whether it was new. */
export async function grant(ctx: MutationCtx, userId: Id<'users'>, achievementId: string): Promise<boolean> {
  const had = await ctx.db.query('achievementUnlocks').withIndex('by_user_achievement', (q) => q.eq('userId', userId).eq('achievementId', achievementId)).first();
  if (had) return false;
  await give(ctx, userId, achievementId);
  return true;
}

/**
 * Gives every player the goals their stored totals already reach: goals added since their last run are theirs now,
 * not at their next run. Run once by the operator after a release that adds goals; running it again gives nothing.
 */
export const regrant = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    let n = 0;
    for await (const row of ctx.db.query('achievementProgress')) n += await awardMissing(ctx, row.userId, totalsOf(row));
    return n;
  },
});

const entry = v.object({
  id: v.string(), name: v.string(), description: v.string(), unlocked: v.boolean(),
  progress: v.number(), goal: v.number(), earned: v.number(), percent: v.number(),
});

/** Public catalogue: guests may browse, but only the signed-in player's own row is shown. */
export const catalog = query({
  args: {},
  returns: v.object({
    participants: v.number(), achievements: v.array(entry),
    titles: v.array(v.object({ id: v.string(), name: v.string(), unlocked: v.boolean() })),
    equipped: v.union(v.string(), v.null()),
    badge: v.union(v.string(), v.null()),
  }),
  handler: async (ctx) => {
    const id = (await getAuthUserId(ctx)) as Id<'users'> | null;
    const user = id ? await ctx.db.get(id) : null;
    const eligible = !!user?.nickname && !user.suspended;
    const [row, unlocked, counts, participants] = await Promise.all([
      eligible ? progressOf(ctx, id!) : Promise.resolve(null),
      eligible ? unlocksOf(ctx, id!) : Promise.resolve([] as string[]),
      ctx.db.query('achievementCounts').withIndex('by_key').collect(),
      countOf(ctx, PARTICIPANTS_KEY),
    ]);
    const have = new Set(unlocked);
    const earned = new Map(counts.map((c) => [c.key, c.count]));
    const hearts = eligible ? await heartsOf(ctx, id!) : null;
    const totals = row || hearts ? { ...(row ? totalsOf(row) : EMPTY), ...hearts } : null;
    return {
      participants,
      achievements: ACHIEVEMENTS.map((a) => {
        const count = earned.get(countKey(a.id)) ?? 0;
        return {
          id: a.id, name: a.name, description: a.description,
          unlocked: have.has(a.id),
          progress: totals ? achievementValue(a, totals) : 0,
          goal: a.goal, earned: count,
          // Two decimals, so a single earner among many is never shown as 0%.
          percent: participants > 0 ? Math.round((count / participants) * 10000) / 100 : 0,
        };
      }),
      titles: TITLES.map((t) => ({ id: t.id, name: t.name, unlocked: t.requires.every((need) => have.has(need)) })),
      equipped: eligible && typeof user?.equippedTitle === 'string' ? user.equippedTitle : null,
      badge: eligible && typeof user?.badge === 'string' && have.has(user.badge) ? user.badge : null,
    };
  },
});

/** Equips an earned title, or clears it with null. Requires a playable account. */
export const equip = mutation({
  args: { titleId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { titleId }) => {
    const userId = await requirePlayer(ctx);
    if (titleId === null) {
      await ctx.db.patch(userId, { equippedTitle: undefined });
      return null;
    }
    const title = TITLES.find((t) => t.id === titleId);
    if (!title) throw new ConvexError('알 수 없는 칭호입니다.');
    const have = new Set(await unlocksOf(ctx, userId));
    if (!title.requires.every((need) => have.has(need))) throw new ConvexError('아직 얻지 못한 칭호입니다.');
    await ctx.db.patch(userId, { equippedTitle: title.id });
    return null;
  },
});

/** Shows an earned achievement as a badge by the title on the weekly board, or clears it with null. */
export const equipBadge = mutation({
  args: { achievementId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { achievementId }) => {
    const userId = await requirePlayer(ctx);
    if (achievementId === null) { await ctx.db.patch(userId, { badge: undefined }); return null; }
    if (!ACHIEVEMENTS.some((a) => a.id === achievementId)) throw new ConvexError('알 수 없는 도전과제입니다.');
    if (!(await unlocksOf(ctx, userId)).includes(achievementId)) throw new ConvexError('아직 얻지 못한 도전과제입니다.');
    await ctx.db.patch(userId, { badge: achievementId });
    return null;
  },
});

/**
 * Where the signed-in player stands this week toward each honour not yet earned: the week's board, first places on
 * user maps, their best map among the most started, their maps' hearts. Empty for a guest.
 */
export const standings = query({
  args: {},
  returns: v.array(v.object({ id: v.string(), text: v.string() })),
  handler: async (ctx) => {
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!me) return [];
    const have = new Set(await unlocksOf(ctx, me));
    const want = (id: string) => !have.has(id);
    if (!['honor-champion', 'honor-podium', 'honor-conqueror', 'honor-hunter', 'honor-maker', 'honor-hearts'].some(want)) return [];
    const week = weekKey(Date.now());
    const place = (rank: number | null | undefined, none: string) => (rank ? `이번 주 ${rank}위` : none);
    const out: { id: string; text: string }[] = [];
    const board = await weekStanding(ctx, week, me);
    const runText = board ? (board.rank ? `이번 주 ${board.rank}위` : '이번 주 1000위 밖') : '이번 주 기록 없음';
    if (want('honor-champion')) out.push({ id: 'honor-champion', text: runText });
    if (want('honor-podium')) out.push({ id: 'honor-podium', text: runText });
    const firsts = (await mapFirsts(ctx)).ranked.find((r) => r.userId === me);
    const firstText = firsts ? `현재 ${firsts.rank}위 · 1등 ${firsts.firsts}개` : '1등인 맵 없음';
    if (want('honor-conqueror')) out.push({ id: 'honor-conqueror', text: firstText });
    if (want('honor-hunter')) out.push({ id: 'honor-hunter', text: firstText });
    if (want('honor-maker')) {
      // Places among this week's most started maps, as the payout counts them (equal starts share a place).
      let n = 0, placeOf = 0, last = -1, mine: number | null = null;
      for await (const w of ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', week)).order('desc')) {
        const m = await ctx.db.get(w.mapId);
        if (!m) continue;
        n++;
        if (w.starts !== last) { placeOf = n; last = w.starts; }
        if (m.ownerId === me) { mine = placeOf; break; }
        if (n >= 200) break;
      }
      out.push({ id: 'honor-maker', text: place(mine, '플레이된 내 맵 없음') });
    }
    if (want('honor-hearts')) {
      const h = (await weekHearts(ctx, week)).ranked.find((r) => r.userId === me);
      out.push({ id: 'honor-hearts', text: h ? `이번 주 ${h.rank}위 · 하트 ${h.firsts}개` : '이번 주 하트 없음' });
    }
    return out;
  },
});
