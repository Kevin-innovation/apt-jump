/** A maker's points: what other players' clears, hearts, featuring and picks of their maps add up to. */
export const MAKER_POINTS = { clear: 2, heart: 10, feature: [0, 200, 500], pick: 100 } as const;

/** Grades by points, each paying shop coins once when first reached. */
export const GRADES = [
  { name: '견습 제작자', min: 0, coins: 0 },
  { name: '초보 제작자', min: 50, coins: 500 },
  { name: '숙련 제작자', min: 200, coins: 1000 },
  { name: '장인', min: 600, coins: 2000 },
  { name: '명장', min: 1500, coins: 5000 },
  { name: '전설의 건축가', min: 4000, coins: 10000 },
] as const;

/** The grade's index for these points. */
export function gradeOf(points: number): number {
  let g = 0;
  while (g + 1 < GRADES.length && points >= GRADES[g + 1]!.min) g++;
  return g;
}

/** How points are earned, and where each grade starts: the guide shown with the makers' board. */
export const MAKER_GUIDE = `내 맵을 다른 사람이 완주 +${MAKER_POINTS.clear} · 하트 +${MAKER_POINTS.heart} · 오늘의 도전 선정 +${MAKER_POINTS.pick} · 추천 +${MAKER_POINTS.feature[1]} · 명예 +${MAKER_POINTS.feature[2]}`;
export const GRADE_STEPS = GRADES.slice(1).map((g) => `${g.name} ${g.min}점(코인 ${g.coins.toLocaleString('ko-KR')})`).join(' → ');

/** The grade's name, and how far the next one is. */
export function gradeLine(points: number): string {
  const g = gradeOf(points), next = GRADES[g + 1];
  return next ? `${GRADES[g]!.name} (다음 「${next.name}」까지 ${next.min - points}점)` : GRADES[g]!.name;
}
