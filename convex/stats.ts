import { GRADES, gradeOf, MAKER_POINTS } from '../src/maker';
import type { Id } from './_generated/dataModel';
import { notify } from './notifications';
import type { MutationCtx, QueryCtx } from './_generated/server';

// Counts the boards go by, kept as they change so no board adds up every map or heart again on each read:
// a maker's first places and hearts on all their maps, their hearts in one week, and how many maps are shared.

export interface Ranked { userId: Id<'users'>; firsts: number; rank: number }
/** The most rows a board ranks; its page shows fewer. */
const RANKED = 1000;
const SHARED = 'shared-maps';

/** Changes a maker's counts by the amounts given (a row is made for one who had none). */
export async function addMaker(ctx: MutationCtx, userId: Id<'users'>, change: { firsts?: number; hearts?: number; points?: number }): Promise<void> {
  const row = await ctx.db.query('makerStats').withIndex('by_user', (q) => q.eq('userId', userId)).unique();
  const firsts = Math.max(0, (row?.firsts ?? 0) + (change.firsts ?? 0)), hearts = Math.max(0, (row?.hearts ?? 0) + (change.hearts ?? 0));
  // Hearts count toward the points as they come and go.
  const points = Math.max(0, (row?.points ?? 0) + (change.points ?? 0) + (change.hearts ?? 0) * MAKER_POINTS.heart);
  // A grade reached for the first time pays its coins, once; dropping back and returning pays nothing more.
  const had = row?.grade ?? 0, now = gradeOf(points), grade = Math.max(had, now);
  if (row) await ctx.db.patch(row._id, { firsts, hearts, points, grade });
  else await ctx.db.insert('makerStats', { userId, firsts, hearts, points, grade });
  if (now > had) {
    const user = await ctx.db.get(userId);
    const pay = GRADES.slice(had + 1, now + 1).reduce((n, g) => n + g.coins, 0);
    if (user) await ctx.db.patch(userId, { coins: (user.coins ?? 0) + pay, coinsEarned: (user.coinsEarned ?? 0) + pay });
    await notify(ctx, userId, 'grade', () => `제작 등급이 「${GRADES[now]!.name}」(으)로 올랐어요! 코인 +${pay.toLocaleString('ko-KR')}`);
  }
}

/** Changes a maker's hearts in one week. */
export async function addWeekHearts(ctx: MutationCtx, week: string, userId: Id<'users'>, by: number): Promise<void> {
  const row = await ctx.db.query('heartWeeks').withIndex('by_week_user', (q) => q.eq('week', week).eq('userId', userId)).unique();
  if (row) await ctx.db.patch(row._id, { hearts: Math.max(0, row.hearts + by) });
  else if (by > 0) await ctx.db.insert('heartWeeks', { week, userId, hearts: by });
}

/** Ranks rows already in order, most first: equal counts share a rank. */
function rank(rows: { userId: Id<'users'>; n: number }[]): Ranked[] {
  const out: Ranked[] = [];
  for (const r of rows) {
    if (r.n <= 0) break;
    const prev = out[out.length - 1];
    out.push({ userId: r.userId, firsts: r.n, rank: prev && prev.firsts === r.n ? prev.rank : out.length + 1 });
  }
  return out;
}

export async function rankedMakers(ctx: QueryCtx, by: 'firsts' | 'hearts' | 'points'): Promise<Ranked[]> {
  const rows = by === 'firsts'
    ? await ctx.db.query('makerStats').withIndex('by_firsts', (q) => q.gt('firsts', 0)).order('desc').take(RANKED)
    : by === 'hearts' ? await ctx.db.query('makerStats').withIndex('by_hearts', (q) => q.gt('hearts', 0)).order('desc').take(RANKED)
    : await ctx.db.query('makerStats').withIndex('by_points', (q) => q.gt('points', 0)).order('desc').take(RANKED);
  return rank(rows.map((r) => ({ userId: r.userId, n: r[by] ?? 0 })));
}

export async function rankedWeekHearts(ctx: QueryCtx, week: string): Promise<Ranked[]> {
  const rows = await ctx.db.query('heartWeeks').withIndex('by_week_hearts', (q) => q.eq('week', week).gt('hearts', 0)).order('desc').take(RANKED);
  return rank(rows.map((r) => ({ userId: r.userId, n: r.hearts })));
}

/** One maker's counts. */
export async function makerOf(ctx: QueryCtx, userId: Id<'users'>): Promise<{ firsts: number; hearts: number; points: number }> {
  const row = await ctx.db.query('makerStats').withIndex('by_user', (q) => q.eq('userId', userId)).unique();
  return { firsts: row?.firsts ?? 0, hearts: row?.hearts ?? 0, points: row?.points ?? 0 };
}

export async function sharedMaps(ctx: QueryCtx): Promise<number> {
  return (await ctx.db.query('achievementCounts').withIndex('by_key', (q) => q.eq('key', SHARED)).unique())?.count ?? 0;
}
export async function setSharedMaps(ctx: MutationCtx, n: number): Promise<void> {
  const row = await ctx.db.query('achievementCounts').withIndex('by_key', (q) => q.eq('key', SHARED)).unique();
  if (row) await ctx.db.patch(row._id, { count: Math.max(0, n) });
  else await ctx.db.insert('achievementCounts', { key: SHARED, count: Math.max(0, n) });
}
export async function addSharedMaps(ctx: MutationCtx, by: number): Promise<void> {
  await setSharedMaps(ctx, (await sharedMaps(ctx)) + by);
}
