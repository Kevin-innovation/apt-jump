/** Stats a server-verified normal run contributes. Nothing here accepts a client's own numbers. */
export interface VerifiedRunStats {
  score: number;
  distance: number;
  /** Successful slides: a real obstacle avoided or broken, not a key press. */
  slides: number;
  stomps: number;
  maxCombo: number;
  perfects: number;
}

/**
 * 'honor': given by the server when a week ends (its winners). 'hearts': hearts the player's shared maps have,
 * 'given': shared maps the player has a heart on; both given by the server as hearts come. None from a run's numbers.
 */
export type AchievementStat = 'runs' | keyof VerifiedRunStats | 'honor' | 'hearts' | 'given';
/** Stats no run reaches. */
export const SOCIAL_STATS: readonly AchievementStat[] = ['honor', 'hearts', 'given'];
type RunStat = Exclude<AchievementStat, 'honor' | 'hearts' | 'given'>;

export interface Achievement {
  id: string;
  name: string;
  description: string;
  stat: AchievementStat;
  goal: number;
}

export interface Title {
  id: string;
  name: string;
  requires: readonly string[];
}

/** Accumulated counters: totals for counts, bests for scores. */
export interface AchievementTotals extends VerifiedRunStats {
  runs: number;
  /** Never counted: honours are given one by one. */
  honor?: number;
  /** Hearts on the player's shared maps, and shared maps they have a heart on: worked out by the server. */
  hearts?: number;
  given?: number;
}

const comma = (n: number): string => n.toLocaleString('ko-KR');

/** The original eight goals keep their ids so stored unlocks stay meaningful. */
const CORE: readonly Achievement[] = [
  { id: 'first-run', name: '첫 발걸음', description: '검증된 일반 플레이를 한 번 완료하기', stat: 'runs', goal: 1 },
  { id: 'score-10000', name: '만 점의 벽', description: '일반 판에서 10,000점 넘기', stat: 'score', goal: 10000 },
  { id: 'distance-1000', name: '1km 러너', description: '일반 판에서 1,000m 달리기', stat: 'distance', goal: 1000 },
  { id: 'slide-1', name: '첫 미끄러지기', description: '장애물을 슬라이드로 한 번 통과하기', stat: 'slides', goal: 1 },
  { id: 'slide-10', name: '슬라이드 열 번', description: '장애물 슬라이드 성공 10회', stat: 'slides', goal: 10 },
  { id: 'stomp-10', name: '발밑의 도시', description: '적 밟기 10회', stat: 'stomps', goal: 10 },
  { id: 'combo-20', name: '끊기지 않는 흐름', description: '한 판에서 20콤보', stat: 'maxCombo', goal: 20 },
  { id: 'perfect-10', name: '착지의 달인', description: '퍼펙트 착지 10회', stat: 'perfects', goal: 10 },
];

interface Ladder {
  stat: AchievementStat;
  goals: readonly number[];
  name: (n: number) => string;
  description: (n: number) => string;
}

/** Deterministic milestone ladders: 72 more goals, still only from verified runs. */
const LADDERS: readonly Ladder[] = [
  { stat: 'runs', goals: [5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500],
    name: (n) => `러너 ${n}판`, description: (n) => `검증된 일반 플레이 ${n}회 완료` },
  { stat: 'score', goals: [20000, 30000, 50000, 75000, 100000, 150000, 200000, 300000, 500000, 750000],
    name: (n) => `점수 ${comma(n)}`, description: (n) => `일반 판에서 ${comma(n)}점` },
  { stat: 'distance', goals: [1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 25000, 30000],
    name: (n) => `거리 ${comma(n)}m`, description: (n) => `일반 판에서 ${comma(n)}m 달리기` },
  { stat: 'slides', goals: [2, 3, 5, 7, 15, 20, 30, 50, 75, 100],
    name: (n) => `슬라이드 ${n}회`, description: (n) => `장애물 슬라이드 성공 ${n}회` },
  { stat: 'stomps', goals: [20, 30, 50, 75, 100, 150, 200, 300, 500, 750],
    name: (n) => `밟기 ${n}회`, description: (n) => `적 밟기 ${n}회` },
  { stat: 'maxCombo', goals: [25, 30, 40, 50, 60, 75, 100, 125, 150, 200],
    name: (n) => `${n}콤보`, description: (n) => `한 판에서 ${n}콤보` },
  { stat: 'perfects', goals: [20, 30, 50, 75, 100, 150, 200, 300, 500, 750],
    name: (n) => `퍼펙트 ${n}회`, description: (n) => `퍼펙트 착지 ${n}회` },
  // 3.14.0: hearts. Small goals: few maps and players yet.
  { stat: 'hearts', goals: [1, 5, 10, 25, 50, 100],
    name: (n) => `받은 하트 ${n}개`, description: (n) => `내가 공유한 맵들이 하트 ${n}개 받기` },
  { stat: 'given', goals: [1, 10, 30],
    name: (n) => `하트 ${n}개 보내기`, description: (n) => `플레이한 공유 맵 ${n}개에 하트 누르기` },
];

/** Heart titles: [id, name, achievements it asks for, rarity]. Three to each rarity, so every rarity stays a multiple of three. */
export const HEART_TITLES: readonly [string, string, readonly string[], 2 | 4 | 6][] = [
  ['heart-first', '첫 하트', ['hearts-1'], 2],
  ['heart-cheer', '응원단', ['given-1'], 2],
  ['heart-buzz', '입소문', ['hearts-5'], 2],
  ['heart-loved', '사랑받는 설계자', ['hearts-10'], 4],
  ['heart-courier', '하트 배달부', ['given-10'], 4],
  ['heart-popular', '인기 설계자', ['hearts-25'], 4],
  ['heart-collector', '하트 수집가', ['hearts-50'], 6],
  ['heart-everyone', '모두의 맵', ['hearts-100'], 6],
  ['heart-evangelist', '하트 전도사', ['given-30', 'hearts-25'], 6],
];

/** [achievement id, its name, how it is earned, the title it gives]. */
export const HONORS: readonly [string, string, string, string][] = [
  ['honor-champion', '주간 1위', '한 주를 주간 순위 1위로 마치기', '주간 챔피언'],
  ['honor-conqueror', '유저맵 1위', '한 주를 유저맵 순위 1위로 마치기', '맵 정복자'],
  ['honor-maker', '인기 맵 제작', '내 맵이 한 주 동안 가장 많이 플레이되기', '인기 제작자'],
  // 3.15.0
  ['honor-hearts', '주간 하트 1위', '한 주 동안 내 맵들이 하트를 가장 많이 받기', '주간 하트왕'],
  ['honor-podium', '주간 시상대', '한 주를 주간 순위 3위 안으로 마치기', '시상대의 주인'],
  ['honor-hunter', '유저맵 3위 안', '한 주를 유저맵 순위 3위 안으로 마치기', '맵 사냥꾼'],
];

/**
 * Goals added on top of a ladder later, with their rarity fixed: so the ladder's own rarities (and the rewards
 * already paid by them) stay as they were. Scores grew several times over with gears in 3.0.
 */
const EXTRA: readonly (Achievement & { rank: number })[] = [
  ...[[1_000_000, 5], [2_000_000, 6], [3_000_000, 6], [5_000_000, 6]]
    .map(([goal, rank]) => ({ id: `score-${goal}`, name: `점수 ${comma(goal!)}`, description: `일반 판에서 ${comma(goal!)}점`, stat: 'score' as const, goal: goal!, rank: rank! })),
  // 3.9.1: the combo, perfect and slide ladders had been outrun (a 1,950 combo, 1,294 perfects, 230 slides).
  ...[[300, 5], [400, 5], [500, 6], [750, 6], [1000, 6], [1500, 6], [2000, 6]]
    .map(([goal, rank]) => ({ id: `maxCombo-${goal}`, name: `${comma(goal!)}콤보`, description: `한 판에서 ${comma(goal!)}콤보`, stat: 'maxCombo' as const, goal: goal!, rank: rank! })),
  ...[[1000, 6], [1500, 6], [2000, 6], [3000, 6]]
    .map(([goal, rank]) => ({ id: `perfects-${goal}`, name: `퍼펙트 ${comma(goal!)}회`, description: `퍼펙트 착지 ${comma(goal!)}회`, stat: 'perfects' as const, goal: goal!, rank: rank! })),
  ...[[150, 5], [200, 6], [300, 6]]
    .map(([goal, rank]) => ({ id: `slides-${goal}`, name: `슬라이드 ${goal}회`, description: `장애물 슬라이드 성공 ${goal}회`, stat: 'slides' as const, goal: goal!, rank: rank! })),
  // 3.10.1: every stat's list a multiple of three, so its pages have no empty places.
  ...[750, 1000].map((goal) => ({ id: `runs-${goal}`, name: `러너 ${comma(goal)}판`, description: `검증된 일반 플레이 ${comma(goal)}회 완료`, stat: 'runs' as const, goal, rank: 6 })),
  { id: 'distance-40000', name: '거리 40,000m', description: '일반 판에서 40,000m 달리기', stat: 'distance', goal: 40000, rank: 6 },
  { id: 'stomps-1000', name: '밟기 1,000회', description: '적 밟기 1,000회', stat: 'stomps', goal: 1000, rank: 6 },
  // 3.12.0: honours of a finished week, given when it is paid (rewards.payWeek).
  ...HONORS.map(([id, name, description]) => ({ id, name, description, stat: 'honor' as const, goal: 1, rank: 6 })),
];

export const ACHIEVEMENTS: readonly Achievement[] = [
  ...CORE,
  ...LADDERS.flatMap((ladder) => ladder.goals.map((goal) => ({
    id: `${ladder.stat}-${goal}`, name: ladder.name(goal), description: ladder.description(goal),
    stat: ladder.stat, goal,
  }))),
  ...EXTRA.map(({ rank: _rank, ...a }) => a),
];

const STATS: readonly RunStat[] = ['runs', 'score', 'distance', 'slides', 'stomps', 'maxCombo', 'perfects'];

const ladderIds = (stat: AchievementStat): readonly string[] =>
  ACHIEVEMENTS.filter((a) => a.stat === stat).sort((a, b) => a.goal - b.goal).map((a) => a.id);

/**
 * Six tiers per stat: a tier's number is how many goals of its ladder it asks for.
 * Ids and requirements of the first 30 titles never change: players have them equipped.
 */
const TIER_MARKS: Record<RunStat, readonly number[]> = {
  runs: [1, 3, 5, 7, 10, 13], score: [1, 3, 5, 7, 9, 11], distance: [1, 3, 5, 7, 9, 11], slides: [1, 3, 5, 7, 9, 11],
  stomps: [1, 3, 5, 7, 9, 11], maxCombo: [1, 3, 5, 7, 9, 11], perfects: [1, 3, 5, 7, 9, 11],
};
const TIER_NAMES: Record<RunStat, readonly string[]> = {
  runs: ['동네 러너', '출근길 단골', '계단 마니아', '옥상 순찰대', '잠들지 않는 발', '도시의 심장'],
  score: ['점수 수집가', '하이스코어러', '스코어 헌터', '숫자의 마술사', '전광판 점령자', '점수의 신'],
  distance: ['산책 러너', '장거리 러너', '지평선 추적자', '끝없는 질주', '도시 횡단자', '지도 밖의 러너'],
  slides: ['미끄럼 초보', '슬라이더', '바닥 스치기', '틈새 장인', '그림자 미끄럼', '마찰 제로'],
  stomps: ['발도장', '쿵쿵 러너', '지붕 위 망치', '실외기 파괴자', '비둘기의 공포', '발밑의 지배자'],
  maxCombo: ['리듬 타기', '연속 동작', '흐름의 주인', '콤보 장인', '폭주 기관', '무한 연쇄'],
  perfects: ['착지 연습생', '깔끔한 착지', '정밀 착지', '깃털 착지', '무중력 발끝', '완벽주의자'],
};
/** Two stats at once: [id, name, stat, stat, how far up each ladder]. */
const DUOS: readonly [string, string, AchievementStat, AchievementStat, number][] = [
  ['duo-acrobat', '곡예사', 'slides', 'maxCombo', 5],
  ['duo-hunter', '옥상 사냥꾼', 'stomps', 'perfects', 5],
  ['duo-marathon', '마라토너', 'runs', 'distance', 7],
  ['duo-showman', '쇼맨', 'score', 'maxCombo', 7],
  ['duo-night', '야간 질주자', 'slides', 'distance', 7],
  ['duo-spotlight', '스포트라이트', 'score', 'perfects', 9],
  ['duo-drummer', '리듬 망치', 'stomps', 'maxCombo', 5],
  ['duo-glider', '활공사', 'perfects', 'distance', 7],
  ['duo-breaker', '도시 파괴자', 'stomps', 'score', 9],
  ['duo-wind', '바람의 길', 'slides', 'runs', 9],
];

/** The 초월 titles: [id, name, stat, goal reached on its ladder]. */
export const TRANSCENDENT: readonly [string, string, AchievementStat, number][] = [
  ['x-combo-1000', '천 개의 박자', 'maxCombo', 1000],
  ['x-combo-2000', '끝나지 않는 노래', 'maxCombo', 2000],
  ['x-perfects-1500', '중력의 예외', 'perfects', 1500],
  ['x-perfects-3000', '착지의 신', 'perfects', 3000],
  ['x-slides-300', '마찰 없는 세계', 'slides', 300],
  ['x-runs-1000', '이 도시 그 자체', 'runs', 1000],
];

/** 57 titles, then the 초월 ones: the original three, six tiers per stat, five cross-stat ranks, six pairs and a crown. */
export const TITLES: readonly Title[] = [
  { id: 'runner', name: '새벽의 러너', requires: ['first-run'] },
  { id: 'slipper', name: '슬라이드 장인', requires: ['slide-1', 'slide-10', 'stomp-10'] },
  { id: 'legend', name: '도시의 전설', requires: ['score-10000', 'distance-1000', 'combo-20', 'perfect-10'] },
  ...STATS.flatMap((stat) => {
    const ids = ladderIds(stat);
    return TIER_MARKS[stat].map((n, i) => ({ id: `${stat}-tier${n}`, name: TIER_NAMES[stat][i]!, requires: ids.slice(0, n) }));
  }),
  ...[1, 3, 5, 7, 9].map((at, i) => ({
    id: `all-rounder-${i + 1}`,
    name: `올라운더 ${['I', 'II', 'III', 'IV', 'V'][i]}`,
    requires: STATS.map((stat) => ladderIds(stat)[at - 1]!).filter((id): id is string => !!id),
  })),
  ...DUOS.map(([id, name, a, b, n]) => ({ id, name, requires: [...ladderIds(a).slice(0, n), ...ladderIds(b).slice(0, n)] })),
  // Every goal a run can reach: honours are not part of it.
  { id: 'crown', name: '아파트의 왕', requires: ACHIEVEMENTS.filter((a) => !SOCIAL_STATS.includes(a.stat)).map((a) => a.id) },
  { id: 'debut', name: '옥상 데뷔', requires: ['first-run', 'slide-1', 'distance-1000'] },
  { id: 'horizon', name: '수평선 너머', requires: ACHIEVEMENTS.filter((a) => a.stat === 'distance').map((a) => a.id) },
  // 초월: above 신화, each at a goal of its stat's own ladder.
  ...TRANSCENDENT.map(([id, name, stat, goal]) => ({ id, name, requires: ACHIEVEMENTS.filter((a) => a.stat === stat && a.goal <= goal).map((a) => a.id) })),
  ...HONORS.map(([id, , , name]) => ({ id: `title-${id}`, name, requires: [id] })),
  ...HEART_TITLES.map(([id, name, requires]) => ({ id, name, requires })),
];

/** An achievement's rarity, 1 (일반) to 6 (신화): how far up its own stat's ladder it stands. */
const RANKS = 6;
const ACHIEVEMENT_RANK = new Map<string, number>();
const extraIds = new Set(EXTRA.map((a) => a.id));
for (const stat of new Set(ACHIEVEMENTS.map((a) => a.stat))) {
  const ladder = ACHIEVEMENTS.filter((a) => a.stat === stat && !extraIds.has(a.id)).sort((a, b) => a.goal - b.goal);
  ladder.forEach((a, i) => ACHIEVEMENT_RANK.set(a.id, 1 + Math.floor((i * RANKS) / ladder.length)));
}
for (const a of EXTRA) ACHIEVEMENT_RANK.set(a.id, a.rank);
export function achievementRank(id: string): 1 | 2 | 3 | 4 | 5 | 6 {
  return (ACHIEVEMENT_RANK.get(id) ?? 1) as 1 | 2 | 3 | 4 | 5 | 6;
}
/** Coins paid once for earning an achievement, by its rarity. */
export const ACHIEVEMENT_REWARD = [0, 50, 100, 200, 400, 800, 1500] as const;
export const achievementReward = (id: string): number => ACHIEVEMENT_REWARD[achievementRank(id)];
/** Coins every account starts with. */
export const WELCOME_COINS = 300;
export const achievementById = (id: string | null | undefined): Achievement | null => ACHIEVEMENTS.find((a) => a.id === id) ?? null;

/** Pure lookup for the leaderboard: it only reads an id stored on the user. */
export function titleById(id: string | null | undefined): Title | null {
  return TITLES.find((t) => t.id === id) ?? null;
}

/** Clamped so a catalog row can show progress without leaking past its goal. */
export function achievementValue(a: Achievement, totals: AchievementTotals): number {
  const value = totals[a.stat] ?? 0;
  return Number.isFinite(value) ? Math.min(a.goal, Math.max(0, Math.floor(value))) : 0;
}

export const PARTICIPANTS_KEY = 'participants';
export const countKey = (achievementId: string): string => `achievement:${achievementId}`;
