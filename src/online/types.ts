import type { AchievementCatalog } from './achievementview';

/** What the game uses of the online side. The vanilla game never imports Convex or React itself. */
/** A finished week's reward: its place (1–3) if any, and whether it was for running often. */
export interface Profile {
  nickname: string; costume: string; effect: string; deco: string; title: string | null; badge: string | null;
  week: { rank: number | null; score: number } | null; hearts: number; firsts: number; /** Maker points (src/maker.ts). */ points: number; /** Stars from first clears of user maps. */ stars: number; achievements: number; mine: boolean;
  runs: number; titles: number; best: { score: number; rank: number | null };
  maps: { id: string; title: string; likes: number; plays: number; clears: number; segments: number }[];
}
export interface Notice { id: string; kind: string; text: string; at: number; read: boolean }
export interface WeekReward { week: string; rank: number | null; steady: boolean; coins: number; /** Their map's place among the week's most started. */ maker?: number | null; /** Their maps' place among the week's most hearted makers. */ hearts?: number | null; /** Honour achievements the week gave. */ honors?: string[] }
export interface DailyState {
  day: string; checkedIn: boolean; streak: number; reward: number;
  missions: { id: string; text: string; goal: number; progress: number; reward: number; done: boolean }[];
}
export interface ShopState { coins: number; owned: string[]; costume: string; effect?: string; deco?: string }
export interface BoardEntry { rank: number; nickname: string; title?: string | null; badge?: string | null; costume?: string; deco?: string; score: number; distance: number; mine: boolean }
export interface Board { top: BoardEntry[]; mine: { rank: number | null; score: number; distance: number } | null }
/** `bestBy` holds the best time (the first to reach it), shared by `bestTied` players in all. */
export interface SharedMapInfo { id: string; title: string; author: string; segments: number; mine: boolean; best: number | null; bestBy?: string | null; bestTied?: number; createdAt?: number; updatedAt?: number; /** When an update last changed its content; absent if none has. */ contentUpdatedAt?: number; /** Verified completions over the map's life: what 인기순 goes by. */ plays?: number; /** The card's counts, both from 3.7.1: public runs started, finished or not, and those verified clear. */ rateAttempts?: number; rateCompletions?: number; /** Starts this ranking week. */ weekStarts?: number; likes?: number; /** The signed-in player likes it. */ liked?: boolean; /** The signed-in player has played it (a heart asks for that). */ played?: boolean; /** Hidden coins it holds, the stars a first clear gives, and star votes cast. */ secrets?: number; stars?: number; votes?: number; /** 1 추천, 2 명예 (chosen by the admin). */ featured?: number; /** The maker's hint, one or two lines. */ hint?: string; /** The signed-in player's own: runs started, furthest in percent (100: finished), hidden coins held (a bit a slot), their star vote (0: none). */ my?: MapMine }
export interface MapMine { attempts: number; best: number; coins: number; vote: number }
/** What a verified clear of a shared map gave: a new best time, stars (first clear), hidden coins found and shop coins. */
export interface MapClear { timeMs: number; best: boolean; stars: number; found: number; paid: number; /** Picks ('day', 'week') this clear paid. */ picks: string[] }
export interface MapPick { mapId: string; title: string; author: string; cleared: boolean; coins: number }
export interface MapPicks { day: MapPick | null; week: MapPick | null }
export interface FeatureCandidate { id: string; title: string; author: string; featured: number; starts: number; clears: number; likes: number }
export type MapOrder = 'new' | 'old' | 'popular' | 'liked';
export type MapTierName = 'new' | 'easy' | 'mid' | 'hard' | 'brutal';
export interface MapSocial { likes: number; liked: boolean; reported: boolean; played: boolean; mine: boolean }
export type ReportReason = 'name' | 'impossible' | 'other';
/** One award in the hall of fame; a maker's award has no map. */
export interface HallRow { kind: string; period: string; title: string; maker: string; mapId: string | null; coins: number; at: number }
export interface Hall { year: HallRow[]; month: HallRow[]; week: HallRow[] }
export interface ReportedMap { id: string; title: string; author: string; reports: number; likes: number; createdAt: number; /** Out of the lists until the admin looks. */ hidden: boolean; /** Reports by reason. */ reasons: Record<string, number> }
/** Players by how many shared maps they hold first place on. */
export interface MapLeaders { maps: number; top: { rank: number; nickname: string; title?: string | null; badge?: string | null; costume?: string; deco?: string; firsts: number; mine: boolean }[]; mine: { rank: number; firsts: number } | null }
export interface MapVersion { bodyId: string; title: string; sharedAt: number }
/** `achievedAt` is when that time was set (epoch ms); absent from a server of before it was sent. */
export interface MapBoard { title: string; top: { rank: number; nickname: string; timeMs: number; achievedAt?: number; mine: boolean }[]; mine: { rank: number | null; timeMs: number; achievedAt?: number } | null }
export interface SharedPage { page: SharedMapInfo[]; isDone: boolean; continueCursor: string; /** Maps the whole list holds. */ total?: number; /** The latest 추천·명예 maps. */ featuredIds?: string[]; /** Ids of all maps, on any page, with the most tracked starts (BEST!) and with the next lower count (HOT). */ bestIds?: string[]; hotIds?: string[] }

export interface Account {
  status: 'loading' | 'out' | 'in';
  /** Null while signed in only for an account that has yet to choose one. */
  nickname: string | null;
}

export interface AdminStats { members: number; signups7d: number; active7d: number; plays7d: number; playsToday: number; weeklyRecords: number; maps: number; suspended: number; cap: number }
export interface AdminMember {
  id: string; username: string | null; nickname: string | null; joinedAt: number; lastActiveAt: number | null; plays: number; suspended: boolean; admin: boolean;
  lastLoginAt: number | null; lastPlayAt: number | null; runs7d: number; weekBest: { score: number; distance: number } | null; coins: number; costumes: number;
}
export interface AdminDay { day: string; plays: number; signups: number; players: number; best: number }
export interface AdminTrends { days: AdminDay[]; recent: { at: number; nickname: string | null; userId: string; status: string }[]; coins: number; costumes: number; activeToday: number }
export interface AdminLogEntry { at: number; action: string; target: string; targetId: string; sessions: number; amount?: number; note?: string }
export interface AdminShop { coins: number; coinsEarned: number; owned: string[]; costume: string }
export interface AdminMapRow {
  id: string; title: string; author: string; createdAt: number; updatedAt: number; segments: number; week: number; starts: number; clears: number;
  likes: number; reports: number; featured: number; stars: number; hint: boolean; hidden: boolean; pick: 'day' | 'week' | null;
}
export interface AdminMaker { userId: string; nickname: string; maps: number; points: number; grade: string; hearts: number; starts: number }
export interface AdminMaps {
  total: number; today: number; week: number; weekStarts: number; starts: number; clears: number; makers: number; hinted: number; featured: number;
  reported: number; cap: number; days: { day: string; maps: number }[]; maps: AdminMapRow[]; top: AdminMaker[]; picks: { day: string | null; week: string | null };
}
/** The admin page's calls. The server checks every one: these only carry them. */
export interface AdminApi {
  amI(): Promise<boolean>;
  stats(): Promise<AdminStats>;
  trends(): Promise<AdminTrends>;
  members(search: string, cursor: string | null): Promise<{ page: AdminMember[]; isDone: boolean; continueCursor: string }>;
  detail(id: string): Promise<{ member: AdminMember; sessions: number; shop: AdminShop }>;
  adjustCoins(id: string, delta: number): Promise<AdminShop>;
  revokeCostume(id: string, costume: string, refund: boolean): Promise<AdminShop>;
  resetPassword(id: string, password: string): Promise<{ sessions: number }>;
  setSuspended(id: string, suspended: boolean): Promise<{ sessions: number }>;
  revokeSessions(id: string): Promise<{ sessions: number }>;
  logs(cursor: string | null): Promise<{ page: AdminLogEntry[]; isDone: boolean; continueCursor: string }>;
  reportedMaps(): Promise<ReportedMap[]>;
  unhide(id: string): Promise<void>;
  featureCandidates(): Promise<FeatureCandidate[]>;
  maps(): Promise<AdminMaps>;
  feature(id: string, level: number): Promise<void>;
  pick(id: string, kind: 'day' | 'week'): Promise<void>;
  removeMap(id: string): Promise<void>;
}

export interface Online {
  admin: AdminApi;
  /** Whether a player-initiated write is still being sent. */
  pending(): boolean;
  account(): Account;
  release(): { id: string; builtAt: number } | null;
  onAccount(f: () => void): void;
  /** These two reject with a message fit to show. */
  signIn(username: string, password: string): Promise<void>;
  signUp(username: string, password: string, nickname: string): Promise<void>;
  signOut(): Promise<void>;
  setNickname(v: string): Promise<string>;
  /** Server's clock, in milliseconds. */
  now(): number;
  /** A ranked run and the seeds of its first stretches of city. */
  start(): Promise<{ runId: string; seed: number; seeds: number[] }>;
  /** The run's stretch seeds released so far. */
  seeds(runId: string): Promise<number[]>;
  /** `coins` is what the run paid into the player's wallet. */
  finish(runId: string, replay: string): Promise<{ score: number; best: boolean; coins: number; daily: { text: string; reward: number }[] }>;
  /** Today's attendance and missions; null for a guest. */
  daily(): Promise<DailyState | null>;
  /** Week rewards not yet shown, and telling the server they have been. */
  rewards(): Promise<WeekReward[]>;
  seeRewards(): Promise<void>;
  /** The bell: the player's lines, newest first, and how many are unread. */
  notifications(): Promise<{ items: Notice[]; unread: number }>;
  readNotifications(): Promise<void>;
  /** A player's card by their name; null for a name nobody has. */
  profile(nickname: string): Promise<Profile | null>;
  /** Where the player stands this week toward each honour not yet earned. */
  standings(): Promise<{ id: string; text: string }[]>;
  checkIn(): Promise<{ streak: number; reward: number }>;
  /** The player's coins and costumes; null for a guest. */
  shop(): Promise<ShopState | null>;
  buy(id: string): Promise<ShopState>;
  wear(id: string): Promise<ShopState>;
  board(week: string): Promise<Board>;
  /** Anyone may look; only a signed-in player has progress and can wear a title. */
  catalog(): Promise<AchievementCatalog>;
  equip(titleId: string | null): Promise<void>;
  /** Shows an earned achievement as a badge by the title, or clears it with null. */
  equipBadge(achievementId: string | null): Promise<void>;
  listMaps(order: MapOrder, cursor: string | null): Promise<SharedPage>;
  /** Cards of the maps named, at most 20 a call; ones taken down are left out. */
  mapCards(ids: string[]): Promise<SharedMapInfo[]>;
  /** By first places (`firsts`), or by hearts on each maker's maps (`firsts` then counts the hearts). */
  mapLeaders(by?: 'firsts' | 'hearts' | 'heartsWeek' | 'points'): Promise<MapLeaders>;
  /** When the latest newly shared map went up, or null with none. */
  newestMap(): Promise<number | null>;
  getMap(id: string): Promise<string | null>;
  /** A ranked run of a published map: the server fixes the content, returned to be played. */
  mapStart(id: string): Promise<{ runId: string; json: string }>;
  /** Counts a start of a public map that gets no ranked run. */
  countMapStart(id: string): Promise<void>;
  mapFinish(runId: string, replay: string): Promise<MapClear>;
  /** How far an unfinished run got, in percent: raises the player's own furthest mark. */
  mapProgress(runId: string, pct: number): Promise<{ best: number; attempts: number; record: boolean }>;
  /** Today's map and this week's challenge. */
  mapPicks(): Promise<MapPicks>;
  /** The hall of fame: the year's, the month's and the last weeks' awards. */
  hall(): Promise<Hall>;
  /** Stars (1 to 10) from a player who finished the map. */
  rateMap(id: string, stars: number): Promise<{ stars: number; votes: number }>;
  /** The current content's times, or an earlier one's. */
  mapBoard(id: string, bodyId?: string): Promise<MapBoard | null>;
  /** Earlier contents of a map that have times, latest first. */
  mapVersions(id: string): Promise<MapVersion[]>;
  /** The maker's run that shares a map (or, with `mapId`, a new version of it): finishing it is what publishes. */
  shareStart(json: string, mapId: string | null): Promise<{ runId: string; json: string }>;
  shareFinish(runId: string, replay: string): Promise<{ mapId: string; timeMs: number }>;
  /** Resolves to the name as stored. */
  renameMap(id: string, title: string): Promise<string>;
  /** The owner's hint for a shared map (empty: none); returns it as stored. */
  setMapHint(id: string, hint: string): Promise<string>;
  removeMap(id: string): Promise<void>;
  /** Maps whose name or maker has the text, of one difficulty if given. */
  findMaps(text: string, tier: MapTierName | null, limit: number): Promise<SharedPage & { more: boolean }>;
  /** The signed-in player's own shared maps with their numbers. */
  myMaps(): Promise<SharedMapInfo[]>;
  mapSocial(id: string): Promise<MapSocial | null>;
  likeMap(id: string): Promise<{ liked: boolean; likes: number }>;
  reportMap(id: string, reason: ReportReason): Promise<void>;
  /** New maps the player may still share today; null for a guest. */
  shareQuota(): Promise<{ left: number; max: number } | null>;
}

/** A refusal in words the player can read. */
export class Refusal extends Error {
  constructor(readonly data: string) { super(data); }
}

/** Text safe to show for a failed call: the server's own message, or a plain one. */
export function errorText(e: unknown): string {
  const data = (e as { data?: unknown } | null)?.data;
  return typeof data === 'string' ? data : '온라인에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

/** Address of the online service, or null when this build has none. */
export function onlineUrl(raw: string | undefined, dev: boolean): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    // A local development address must never end up in a real build.
    if (u.protocol === 'https:' || (dev && u.protocol === 'http:')) return raw;
  } catch { /* not an address */ }
  return null;
}
