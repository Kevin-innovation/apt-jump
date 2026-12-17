import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import { isWeekKey, weekKey } from '../src/week';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { weekCutoff } from './ranking';
import { grant } from './achievements';
import { mapFirsts, weekHearts } from './maps';
import { notify } from './notifications';
import { credit } from './shop';

import { HEART_COINS, MAKER_COINS, PLACE_COINS, STEADY_COINS, STEADY_RUNS } from '../src/rewards';
export { HEART_COINS, MAKER_COINS, PLACE_COINS, STEADY_COINS, STEADY_RUNS };

/** The seven day keys of a week, from its Monday. */
function daysOf(week: string): string[] {
  const t = Date.parse(week);
  return Array.from({ length: 7 }, (_, i) => new Date(t + i * 86_400_000).toISOString().slice(0, 10));
}

/** Pays a finished week once: the places from its board, and the steady runners from their daily tallies. */
export async function payWeek(ctx: MutationCtx, week: string): Promise<number> {
  if (await ctx.db.query('weeklyRewards').withIndex('by_week', (q) => q.eq('week', week)).first()) return 0;
  type Pay = { rank?: number; steady: boolean; coins: number; maker?: number; hearts?: number; honors: string[] };
  const pay = new Map<Id<'users'>, Pay>();
  const of = (userId: Id<'users'>): Pay => pay.get(userId) ?? { steady: false, coins: 0, honors: [] };
  // The top three places, best first, a player once, equal scores sharing a place.
  const cutoff = await weekCutoff(ctx, week);
  const seen = new Set<Id<'users'>>();
  let place = 0, last = -1, count = 0;
  for await (const r of ctx.db.query('scores').withIndex('by_week_score', (q) => q.eq('week', week)).order('desc')) {
    if (r.achievedAt < cutoff || seen.has(r.userId)) continue;
    seen.add(r.userId);
    count++;
    if (r.score !== last) { place = count; last = r.score; }
    if (place > PLACE_COINS.length) break;
    const p = of(r.userId);
    pay.set(r.userId, { ...p, rank: place, coins: PLACE_COINS[place - 1]!, honors: [...p.honors, ...(place === 1 ? ['honor-champion'] : []), 'honor-podium'] });
  }
  // Steady runners: verified runs over the week's seven days.
  const days = new Set(daysOf(week));
  const runs = new Map<Id<'users'>, number>();
  for await (const d of ctx.db.query('dailyProgress')) if (days.has(d.day)) runs.set(d.userId, (runs.get(d.userId) ?? 0) + d.runs);
  for (const [userId, n] of runs) {
    if (n < STEADY_RUNS) continue;
    const p = of(userId);
    pay.set(userId, { ...p, steady: true, coins: p.coins + STEADY_COINS });
  }
  // The makers of the week's most started maps, a maker once, by their best placed map.
  let mplace = 0, mlast = -1, mcount = 0;
  for await (const w of ctx.db.query('mapWeeks').withIndex('by_week_starts', (q) => q.eq('week', week)).order('desc')) {
    const map = await ctx.db.get(w.mapId);
    if (!map) continue;
    mcount++;
    if (w.starts !== mlast) { mplace = mcount; mlast = w.starts; }
    if (mplace > MAKER_COINS.length) break;
    const p = of(map.ownerId);
    if (p.maker) continue;
    pay.set(map.ownerId, { ...p, maker: mplace, coins: p.coins + MAKER_COINS[mplace - 1]!, honors: mplace === 1 ? [...p.honors, 'honor-maker'] : p.honors });
  }
  // The makers whose maps got the most hearts in the week.
  for (const r of (await weekHearts(ctx, week)).ranked) {
    if (r.rank > HEART_COINS.length) break;
    const p = of(r.userId);
    pay.set(r.userId, { ...p, hearts: r.rank, coins: p.coins + HEART_COINS[r.rank - 1]!, honors: r.rank === 1 ? [...p.honors, 'honor-hearts'] : p.honors });
  }
  // Whoever holds first place on the most user maps as the week ends, and the first three.
  for (const r of (await mapFirsts(ctx)).ranked) {
    if (r.rank > 3) break;
    const p = of(r.userId);
    pay.set(r.userId, { ...p, honors: [...p.honors, ...(r.rank === 1 ? ['honor-conqueror'] : []), 'honor-hunter'] });
  }
  for (const [userId, p] of pay) {
    await credit(ctx, userId, p.coins);
    const honors: string[] = [];
    for (const h of p.honors) if (await grant(ctx, userId, h)) honors.push(h);
    await ctx.db.insert('weeklyRewards', {
      week, userId, ...(p.rank ? { rank: p.rank } : {}), steady: p.steady, coins: p.coins, seen: false,
      ...(p.maker ? { maker: p.maker } : {}), ...(p.hearts ? { hearts: p.hearts } : {}), ...(honors.length ? { honors } : {}),
    });
    const n = (c: number) => c.toLocaleString('ko-KR');
    const parts = [
      p.rank ? `주간 ${p.rank}위` : '', p.steady ? '꾸준히 달림' : '', p.maker ? `인기 맵 ${p.maker}위` : '', p.hearts ? `하트 ${p.hearts}위` : '',
    ].filter(Boolean);
    // Honours tell of themselves (their goal and title, as grant gives them).
    if (p.coins) await notify(ctx, userId, 'week', () => `${week} 주간 보상${p.coins ? ` +${n(p.coins)}코인` : ''} · ${parts.join(' · ')}`);
  }
  return pay.size;
}

/**
 * Run by the cron just after Monday 00:00 in Korea: pays the week that has just ended. An operator may name a
 * finished week (one the cron missed); a week still under way is never paid.
 */
export const payLastWeek = internalMutation({
  args: { week: v.optional(v.string()) },
  returns: v.number(),
  handler: async (ctx, { week }) => {
    const ended = weekKey(Date.now() - 6 * 3_600_000);
    if (week !== undefined && (!isWeekKey(week) || week > ended || week === weekKey(Date.now()))) throw new ConvexError('끝난 주만 정산할 수 있습니다.');
    return payWeek(ctx, week ?? ended);
  },
});

const reward = v.object({ week: v.string(), rank: v.union(v.null(), v.number()), steady: v.boolean(), coins: v.number(), maker: v.union(v.null(), v.number()), hearts: v.union(v.null(), v.number()), honors: v.array(v.string()) });

/** Week rewards the signed-in player hasn't been told about yet. */
export const unseen = query({
  args: {},
  returns: v.array(reward),
  handler: async (ctx) => {
    const id = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!id) return [];
    const rows = await ctx.db.query('weeklyRewards').withIndex('by_user_seen', (q) => q.eq('userId', id).eq('seen', false)).take(10);
    return rows.map((r) => ({ week: r.week, rank: r.rank ?? null, steady: r.steady, coins: r.coins, maker: r.maker ?? null, hearts: r.hearts ?? null, honors: r.honors ?? [] }));
  },
});

/** The player has seen their rewards. */
export const markSeen = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const id = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!id) return null;
    for (const r of await ctx.db.query('weeklyRewards').withIndex('by_user_seen', (q) => q.eq('userId', id).eq('seen', false)).take(10)) await ctx.db.patch(r._id, { seen: true });
    return null;
  },
});
