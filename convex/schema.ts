import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  // Only a public nickname. The id and password hash live in Convex Auth's own components.
  // A bare account, made without users.signUp, has no nickname and can't play online.
  // suspended: set by the admin; such an account can't sign in or do anything online. lastActiveAt, plays: for the admin page.
  users: defineTable({
    nickname: v.optional(v.string()), nickKey: v.optional(v.string()),
    suspended: v.optional(v.boolean()), lastActiveAt: v.optional(v.number()), plays: v.optional(v.number()),
    // Id of an earned title, chosen by the player; read by the leaderboard through a pure lookup.
    equippedTitle: v.optional(v.string()),
    // The shop: coins from verified weekly runs (balance and all ever earned), costumes bought and the one worn.
    coins: v.optional(v.number()), coinsEarned: v.optional(v.number()),
    owned: v.optional(v.array(v.string())), costume: v.optional(v.string()),
    // 3.16.0: the running effect and the name decoration worn (both bought in the shop, ids in `owned`).
    effect: v.optional(v.string()), deco: v.optional(v.string()),
    // The welcome coins were paid; the earned achievement shown as a badge by the title.
    welcomed: v.optional(v.boolean()), badge: v.optional(v.string()),
    // Attendance: the last day (in Korea) checked in, and how many days in a row up to it.
    checkInDay: v.optional(v.string()), streak: v.optional(v.number()),
    // New maps shared on one day (in Korea): the day, and how many so far. Taking one down doesn't give its place back.
    mapDay: v.optional(v.string()), mapsToday: v.optional(v.number()),
    // 3.18.0: stars from first clears of shared maps, and hidden coins found on them (both kept as totals).
    stars: v.optional(v.number()), secretCoins: v.optional(v.number()),
  }).index('by_nickKey', ['nickKey']).index('by_lastActive', ['lastActiveAt']),

  // One issued run. It can be handed in once, by the player it was issued to.
  runs: defineTable({
    userId: v.id('users'), seed: v.number(), version: v.number(), release: v.optional(v.string()), startedAt: v.number(),
    // The city's stretch seeds, handed out as the run goes (seed is the first). Absent on runs from before them.
    seeds: v.optional(v.array(v.number())),
    status: v.union(v.literal('open'), v.literal('claimed'), v.literal('done'), v.literal('rejected')),
  }).index('by_user_started', ['userId', 'startedAt']),

  // Players' bests by week. A week has one board over every row, whatever its version or release (kept only as a note);
  // a player with several rows is shown by the highest. Rows are never deleted.
  scores: defineTable({
    week: v.string(), version: v.optional(v.number()), release: v.optional(v.string()), userId: v.id('users'), score: v.number(), distance: v.number(), achievedAt: v.number(),
  }).index('by_board_score', ['week', 'version', 'score']).index('by_board_user', ['week', 'version', 'userId'])
    .index('by_release_score', ['week', 'release', 'version', 'score']).index('by_release_user', ['week', 'release', 'version', 'userId'])
    .index('by_week_score', ['week', 'score']).index('by_week_user_score', ['week', 'userId', 'score'])
    .index('by_user', ['userId']),
  // release/builtAt: the newest production build, for the update notice. resetWeek/resetAt: an operator's fresh start of
  // one week, whose records achieved before resetAt stay stored but are on no board (ranking.resetCurrentWeek).
  leaderboardState: defineTable({ key: v.string(), release: v.string(), builtAt: v.number(), resetWeek: v.optional(v.string()), resetAt: v.optional(v.number()) }).index('by_key', ['key']),

  // What a list needs; the map itself is read one at a time.
  maps: defineTable({
    ownerId: v.id('users'), title: v.string(), segments: v.number(), bodyId: v.id('mapBodies'), updatedAt: v.number(),
    // When the owner last renamed it: a rename changes the title shown, never the content or its times.
    renamedAt: v.optional(v.number()),
    // Verified completions over the map's whole life, whatever its content; counted from 3.4.0 on (absent: none yet).
    plays: v.optional(v.number()),
    // The card's counts, both from 3.7.1 on (absent: none yet): public runs started, and those of them verified clear.
    rateAttempts: v.optional(v.number()), rateCompletions: v.optional(v.number()),
    // When a verified update last changed the content (and so began its times anew); absent if it never has.
    contentUpdatedAt: v.optional(v.number()),
    // Who holds first place on the content it has now, kept as times come in (null: nobody yet; absent: not yet worked out).
    holderId: v.optional(v.union(v.id('users'), v.null())),
    // Players who liked it, and who reported it (both one per player).
    likes: v.optional(v.number()), reports: v.optional(v.number()),
    // 3.18.0: hidden coins it holds (absent: none), and its star votes from players who finished it (sum and count).
    secrets: v.optional(v.number()), starSum: v.optional(v.number()), starVotes: v.optional(v.number()),
    // 3.19.0: chosen by the admin, 1 추천 or 2 명예 (absent or 0: neither), and when.
    featured: v.optional(v.number()), featuredAt: v.optional(v.number()),
    // 3.22.11: the maker's hint for players, one or two short lines (absent: none).
    hint: v.optional(v.string()),
    // 3.25.0: hidden from the lists once reports pile up, until the admin looks (absent: shown).
    hidden: v.optional(v.boolean()),
  }).index('by_owner', ['ownerId']).index('by_featured', ['featuredAt']).index('by_updated', ['updatedAt']).index('by_plays', ['plays']).index('by_rateAttempts', ['rateAttempts'])
    .index('by_reports', ['reports']).index('by_likes', ['likes']),
  // 3.19.0: the map of the day ('day:2026-12-17') and the week's challenge ('week:2026-W51'), and who has cleared each.
  // 3.25.0: what the automatic curation gave: 추천 maps each week, the week's maker, the month's and the year's map and
  // maker. `key` makes each one once (e.g. 'monthMap:2026-12'); the map is absent for a maker's award.
  awards: defineTable({ key: v.string(), kind: v.string(), period: v.string(), userId: v.id('users'), mapId: v.optional(v.id('maps')), title: v.string(), coins: v.number(), at: v.number() })
    .index('by_key', ['key']).index('by_kind_at', ['kind', 'at']).index('by_user', ['userId']),
  mapPicks: defineTable({ key: v.string(), mapId: v.id('maps') }).index('by_key', ['key']),
  pickClears: defineTable({ key: v.string(), userId: v.id('users') }).index('by_key_user', ['key', 'userId']),
  mapLikes: defineTable({ mapId: v.id('maps'), userId: v.id('users') }).index('by_map_user', ['mapId', 'userId']).index('by_user', ['userId']),
  // What happened for a player while they were away: hearts on their maps, goals and titles given by the server,
  // a week's rewards, a map taken down. `key` gathers repeats (hearts on one map) into one unread line.
  // What the makers' boards go by, kept as it changes (convex/stats.ts).
  // 3.20.0: `points` (src/maker.ts) and the highest grade paid; both absent on rows from before.
  makerStats: defineTable({ userId: v.id('users'), firsts: v.number(), hearts: v.number(), points: v.optional(v.number()), grade: v.optional(v.number()) })
    .index('by_user', ['userId']).index('by_firsts', ['firsts']).index('by_hearts', ['hearts']).index('by_points', ['points']),
  heartWeeks: defineTable({ week: v.string(), userId: v.id('users'), hearts: v.number() })
    .index('by_week_user', ['week', 'userId']).index('by_week_hearts', ['week', 'hearts']),
  notifications: defineTable({
    userId: v.id('users'), kind: v.string(), text: v.string(), at: v.number(), read: v.boolean(),
    key: v.optional(v.string()), count: v.optional(v.number()),
  }).index('by_user_at', ['userId', 'at']).index('by_user_read', ['userId', 'read']).index('by_user_key', ['userId', 'key']),
  // Who has played a shared map at least once (a run issued, signed in): only they may give it a heart. Kept for good.
  // 3.18.0, all optional (absent: none yet): runs started, the furthest reached in percent (100: finished), the hidden
  // coins held (one bit a slot), the stars its first clear paid, and the player's star vote (1 to 10).
  mapPlays: defineTable({
    mapId: v.id('maps'), userId: v.id('users'),
    attempts: v.optional(v.number()), best: v.optional(v.number()), coins: v.optional(v.number()), stars: v.optional(v.number()), vote: v.optional(v.number()),
    // 3.25.0: when they last started a run of it (absent on rows from before): who plays a map lately, for the curation.
    lastAt: v.optional(v.number()),
  }).index('by_map_user', ['mapId', 'userId']),
  // A report of a shared map, for the admin to look at.
  // reason: 'name' (an unfit name), 'impossible' (can't be finished) or 'other'; absent on reports from before reasons.
  mapReports: defineTable({ mapId: v.id('maps'), userId: v.id('users'), reason: v.optional(v.string()) }).index('by_map_user', ['mapId', 'userId']),
  // Public starts of each map over one ranking week (Monday 00:00 KST): what BEST!, HOT and 주간 인기순 go by.
  mapWeeks: defineTable({ week: v.string(), mapId: v.id('maps'), starts: v.number() })
    .index('by_week_starts', ['week', 'starts']).index('by_week_map', ['week', 'mapId']),
  // A map's content. A change makes a new one, so that times always belong to what was played.
  mapBodies: defineTable({ json: v.string() }),

  // A map waiting to be shared: its maker has to finish exactly this content before anyone else can see it. Nothing
  // here is read by any list, board or play. `json` is dropped once the run is over; `mapId`/`timeMs` keep what it
  // published, so that handing the same run in again answers the same.
  mapShares: defineTable({
    userId: v.id('users'), targetId: v.optional(v.id('maps')), json: v.optional(v.string()), version: v.number(), startedAt: v.number(),
    claimedAt: v.optional(v.number()), mapId: v.optional(v.id('maps')), timeMs: v.optional(v.number()),
    status: v.union(v.literal('open'), v.literal('claimed'), v.literal('done'), v.literal('rejected')),
  }).index('by_user_started', ['userId', 'startedAt']),

  // One issued run of a published map, fixed to a content; handed in once.
  mapRuns: defineTable({
    userId: v.id('users'), mapId: v.id('maps'), bodyId: v.id('mapBodies'), version: v.number(), startedAt: v.number(),
    // Its start is in the map's rateAttempts, so its clear may count too. Absent on runs from before 3.7.1.
    rated: v.optional(v.boolean()),
    status: v.union(v.literal('open'), v.literal('claimed'), v.literal('done'), v.literal('rejected')),
  }).index('by_user_started', ['userId', 'startedAt']),
  // Each player's fastest completion of each content of a map, for all time.
  mapTimes: defineTable({
    mapId: v.id('maps'), bodyId: v.id('mapBodies'), userId: v.id('users'), timeMs: v.number(), achievedAt: v.number(),
  }).index('by_body_time', ['bodyId', 'timeMs']).index('by_body_user', ['bodyId', 'userId']).index('by_map_body', ['mapId', 'bodyId']),

  // Runs started each day (KST date), for the admin page: runs themselves are cleared after a day.
  dailyStats: defineTable({ day: v.string(), plays: v.number() }).index('by_day', ['day']),
  // What the admin did. Never a password, hash, token or session id.
  adminLog: defineTable({
    adminId: v.id('users'), targetId: v.id('users'), targetName: v.string(),
    action: v.union(v.literal('resetPassword'), v.literal('suspend'), v.literal('unsuspend'), v.literal('revokeSessions'), v.literal('coins'), v.literal('revokeCostume'), v.literal('removeMap'), v.literal('feature'), v.literal('pick'), v.literal('unhide')),
    sessions: v.number(),
    // For coins: how many were given (+) or taken (-); for a costume taken back: which, and the coins refunded.
    amount: v.optional(v.number()), note: v.optional(v.string()),
  }),

  // Progress starts with the first verified normal run after this update; old scores are never backfilled.
  achievementProgress: defineTable({
    userId: v.id('users'), runs: v.number(), slides: v.number(), stomps: v.number(), perfects: v.number(),
    maxScore: v.number(), maxDistance: v.number(), maxCombo: v.number(),
  }).index('by_user', ['userId']),
  // One row per earned achievement and player. Unlocks are never removed.
  // `paid`: its coin reward has been paid (unlocks from before rewards are paid once by shop.backfill).
  achievementUnlocks: defineTable({ userId: v.id('users'), achievementId: v.string(), paid: v.optional(v.boolean()) })
    .index('by_user', ['userId']).index('by_user_achievement', ['userId', 'achievementId']),
  // 'participants' and one row per achievement id: the denominator and numerator of the earned percentage.
  achievementCounts: defineTable({ key: v.string(), count: v.number() }).index('by_key', ['key']),
  // A player's verified runs added up over one day (in Korea), and that day's missions already paid.
  // Coins paid when a week ends: its top three by best score, and everyone who ran often. One row per player and
  // week; `seen` once the player has been told.
  weeklyRewards: defineTable({
    week: v.string(), userId: v.id('users'), rank: v.optional(v.number()), steady: v.boolean(), coins: v.number(), seen: v.boolean(),
    // The place of their map among the week's most started (its maker is paid for it), and honours earned with the week.
    maker: v.optional(v.number()), honors: v.optional(v.array(v.string())),
    // The place of their maps among the week's most hearted makers (from 3.15.0; the first is paid for it).
    hearts: v.optional(v.number()),
  }).index('by_week', ['week']).index('by_user_seen', ['userId', 'seen']),
  dailyProgress: defineTable({
    userId: v.id('users'), day: v.string(),
    runs: v.number(), distance: v.number(), perfects: v.number(), stomps: v.number(), slides: v.number(), coins: v.number(), bestScore: v.number(),
    paid: v.array(v.string()),
  }).index('by_user_day', ['userId', 'day']),
});
