export type MapTier = 'new' | 'easy' | 'mid' | 'hard' | 'brutal';
/** How hard a map has turned out, by the share of its starts that finished; too few starts don't say yet. */
export function mapTier(started: number, done: number): MapTier {
  if (started < 5) return 'new';
  const r = done / started;
  return r >= 0.5 ? 'easy' : r >= 0.2 ? 'mid' : r >= 0.05 ? 'hard' : 'brutal';
}
export const TIER_NAMES: Record<MapTier, string> = { new: '측정 중', easy: '쉬움', mid: '보통', hard: '어려움', brutal: '극악' };
