/**
 * Automatic curation (3.25.0): one quality score per map, from what its players (never its maker) did with it, and the
 * rules the daily, weekly, monthly and yearly picks follow. Pure, so the server and the tests share it.
 */

/** What the score reads of a map. Players and clears leave out the maker. */
export interface MapSignals {
  /** Players who started it, ever, and in the period looked at. */
  players: number; recent: number;
  /** Runs those players started, in all. */
  attempts: number;
  likes: number;
  /** Players who finished it. */
  clears: number;
  reports: number;
  /** Days since it was shared. */
  ageDays: number;
}

/** Coins each award pays its maker. */
export const AWARD_COINS = { weekMaker: 3_000, monthMap: 10_000, monthMaker: 10_000, yearMap: 100_000, yearMaker: 100_000 } as const;
export type AwardKind = 'weekFeature' | 'weekMaker' | 'monthMap' | 'monthMaker' | 'yearMap' | 'yearMaker';
export const AWARD_NAMES: Record<AwardKind, string> = {
  weekFeature: '추천 맵', weekMaker: '이번 주의 제작자', monthMap: '이달의 맵', monthMaker: '이달의 제작자', yearMap: '올해의 맵', yearMaker: '올해의 제작자',
};

/** Hearts per player, pulled toward one in five while few have played: a handful of players can't make a map look loved. */
export const heartRate = (s: Pick<MapSignals, 'likes' | 'players'>): number => (s.likes + 1) / (s.players + 5);

/**
 * The map's quality: how many people play it (by players, not runs, so one person can't push it up), how many of them
 * loved it, whether they come back, and whether it is played now. Reports pull it down.
 */
export function quality(s: MapSignals): number {
  if (s.players === 0) return 0;
  const replay = Math.min(6, s.attempts / s.players);
  const score = heartRate(s) * 100 * Math.log2(1 + s.players) * (1 + 0.1 * replay) * (1 + Math.log2(1 + s.recent) / 4);
  return score / (1 + s.reports);
}

/** Enough to be chosen at all: someone besides the maker has finished it, and nobody has reported it. */
export const eligible = (s: MapSignals, minPlayers = 1): boolean => s.clears > 0 && s.reports === 0 && s.players >= minPlayers;

/** Players a map needs before it can be made 추천 by itself. */
export const FEATURE_MIN_PLAYERS = 5;

/**
 * The share of quality a maker's map keeps when choosing: more for a maker never featured (a first chance), less for
 * one featured in the last four weeks (others get a turn).
 */
export function makerFactor(featuredBefore: boolean, featuredLately: boolean): number {
  return featuredLately ? 0.5 : featuredBefore ? 1 : 1.3;
}

/** The map of the day's difficulty by weekday in Korea (0 Sunday): easier early in the week, harder at the weekend. */
export function dayTiers(weekday: number): readonly string[] {
  return weekday >= 1 && weekday <= 4 ? ['easy', 'mid'] : ['mid', 'hard'];
}

/** A newly shared map's head start when choosing the map of the day: new makers get seen. */
export const newBonus = (ageDays: number): number => (ageDays < 7 ? 1.5 : 1);

/** The highest by score, or null. */
export function best<T>(items: readonly T[], score: (t: T) => number): T | null {
  let top: T | null = null, high = -Infinity;
  for (const t of items) { const v = score(t); if (v > high) { high = v; top = t; } }
  return top;
}

/** Korean calendar parts of a moment. */
export function kst(t: number): { year: number; month: number; date: number; weekday: number; monthKey: string; yearKey: string } {
  const d = new Date(t + 9 * 3_600_000);
  const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1;
  return { year, month, date: d.getUTCDate(), weekday: d.getUTCDay(), monthKey: `${year}-${String(month).padStart(2, '0')}`, yearKey: String(year) };
}
