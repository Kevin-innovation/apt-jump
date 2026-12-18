import { dayTiers, eligible, kst, newBonus, quality, best, type MapSignals } from '../src/curation';
import { mapTier } from '../src/maptier';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

const DAY = 86_400_000;
/** Maps looked at when choosing: the most started, and the newest (so a new map has a chance). */
const POOL_PLAYED = 300, POOL_NEW = 100;
/** Players' rows read per map: plenty for a small game, and a bound on what one query reads. */
const ROWS = 500;

export interface Scored { map: Doc<'maps'>; s: MapSignals; q: number }

/** What a map's players (never its maker) did with it; `since` decides who counts as playing it lately. */
export async function signals(ctx: QueryCtx, m: Doc<'maps'>, since: number, now = Date.now()): Promise<MapSignals> {
  let players = 0, recent = 0, attempts = 0, clears = 0;
  for (const r of await ctx.db.query('mapPlays').withIndex('by_map_user', (q) => q.eq('mapId', m._id)).take(ROWS)) {
    if (r.userId === m.ownerId) continue;
    players++;
    attempts += r.attempts ?? 0;
    if ((r.best ?? 0) >= 100) clears++;
    if ((r.lastAt ?? 0) >= since) recent++;
  }
  // Clears from before 3.18 are only in the map's own count.
  clears = Math.max(clears, Math.min(players, m.rateCompletions ?? 0));
  return { players, recent, attempts, likes: m.likes ?? 0, clears, reports: m.reports ?? 0, ageDays: (now - m._creationTime) / DAY };
}

/** The maps to choose from, each with its signals and quality; none taken out of the lists. */
export async function pool(ctx: QueryCtx, since: number, now = Date.now()): Promise<Scored[]> {
  const played = await ctx.db.query('maps').withIndex('by_rateAttempts').order('desc').take(POOL_PLAYED);
  const fresh = await ctx.db.query('maps').order('desc').take(POOL_NEW);
  const seen = new Set<string>(), out: Scored[] = [];
  for (const m of [...played, ...fresh]) {
    if (seen.has(m._id) || m.hidden) continue;
    seen.add(m._id);
    const s = await signals(ctx, m, since, now);
    out.push({ map: m, s, q: quality(s) });
  }
  return out;
}

/**
 * Today's map or the week's challenge. Never one chosen lately or a maker chosen lately (others get a turn); the
 * day's by the weekday's difficulty with new maps ahead, the week's a hard one. When nothing fits, the rules loosen
 * one by one, so there is always a pick while any map is shared.
 */
export async function choosePick(ctx: QueryCtx, kind: 'day' | 'week', now: number, recentMaps: Set<string>, recentMakers: Set<string>): Promise<Id<'maps'> | null> {
  const all = await pool(ctx, now - 7 * DAY, now);
  const tierOf = (x: Scored) => mapTier(x.map.rateAttempts ?? 0, x.map.rateCompletions ?? 0);
  const tiers = kind === 'day' ? dayTiers(kst(now).weekday) : ['hard', 'brutal'];
  const score = (x: Scored) => x.q * (kind === 'day' ? newBonus(x.s.ageDays) : 1) + (x.map.featured ? 1 : 0);
  const fresh = all.filter((x) => !recentMaps.has(x.map._id));
  const steps = [
    fresh.filter((x) => eligible(x.s) && !recentMakers.has(x.map.ownerId) && tiers.includes(tierOf(x))),
    fresh.filter((x) => eligible(x.s) && tiers.includes(tierOf(x))),
    fresh.filter((x) => eligible(x.s)),
    fresh.filter((x) => x.s.clears > 0),
    fresh,
    all,
  ];
  for (const from of steps) if (from.length) return best(from, score)!.map._id;
  return null;
}
