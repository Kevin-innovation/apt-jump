import { getAuthUserId } from '@convex-dev/auth/server';
import { DEFAULT_COSTUME, DEFAULT_DECO, DEFAULT_EFFECT, shopItem } from '../src/shop';
import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v, type Infer } from 'convex/values';
import { nicknameKey } from '../src/nickname';
import { PASSWORD_MAX, PASSWORD_MIN, SIGN_UP_ERRORS } from '../src/username';
import { weekKey } from '../src/week';
import { components } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { notify } from './notifications';
import { takeDown } from './maps';
import { weekCutoff } from './ranking';
import { PICK_NAMES, pickKey, pickOf, setPick } from './picks';
import { addMaker } from './stats';
import { GRADES, gradeOf, MAKER_POINTS } from '../src/maker';

/** The one admin: the account that owns this sign-in id in Convex Auth's username component. */
export const ADMIN_USERNAME = 'kvkvkv';
const DAY = 24 * 3_600_000;
/** Counts stop here, shown as "this or more": together they stay inside Convex's read limit for one query. */
const COUNT_CAP = 2_000;
const NOT_ADMIN = '관리자만 쓸 수 있습니다.';

/**
 * The caller, if the server's session belongs to the account that owns ADMIN_USERNAME, or an error.
 * Nothing the page sends (a nickname, a flag, a user id) is trusted: the session decides who calls, and the username
 * component decides who owns the id.
 */
async function requireAdmin(ctx: QueryCtx | MutationCtx): Promise<Id<'users'>> {
  const me = await getAuthUserId(ctx);
  if (me === null) throw new ConvexError('로그인이 필요합니다.');
  const owner = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, { username: ADMIN_USERNAME });
  if (owner === null || owner !== me) throw new ConvexError(NOT_ADMIN);
  return me;
}

async function count(q: AsyncIterable<unknown>): Promise<number> {
  let n = 0;
  for await (const _ of q) if (++n >= COUNT_CAP) break;
  return n;
}

/** Whether the caller is the admin: only decides whether the page shows the admin button. */
export const amI = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    try { await requireAdmin(ctx); return true; } catch { return false; }
  },
});

const statsShape = v.object({
  members: v.number(), signups7d: v.number(), active7d: v.number(), plays7d: v.number(), playsToday: v.number(),
  weeklyRecords: v.number(), maps: v.number(), suspended: v.number(), cap: v.number(),
});

export const stats = query({
  args: {},
  returns: statsShape,
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now(), weekAgo = now - 7 * DAY;
    const days = new Set(Array.from({ length: 7 }, (_, i) => new Date(now + 9 * 3_600_000 - i * DAY).toISOString().slice(0, 10)));
    let plays7d = 0, playsToday = 0;
    for (const d of await ctx.db.query('dailyStats').withIndex('by_day', (q) => q.gte('day', [...days].sort()[0]!)).collect()) {
      if (!days.has(d.day)) continue;
      plays7d += d.plays;
      if (d.day === new Date(now + 9 * 3_600_000).toISOString().slice(0, 10)) playsToday = d.plays;
    }
    let suspended = 0;
    // Members with a record this week, however many rows each has.
    const recorded = new Set<Id<'users'>>();
    let rows = 0;
    const cutoff = await weekCutoff(ctx, weekKey(now));
    for await (const r of ctx.db.query('scores').withIndex('by_week_score', (q) => q.eq('week', weekKey(now)))) { if (r.achievedAt >= cutoff) recorded.add(r.userId); if (++rows >= COUNT_CAP) break; }
    let seen = 0;
    for await (const u of ctx.db.query('users')) { if (u.suspended) suspended++; if (++seen >= COUNT_CAP) break; }
    return {
      members: await count(ctx.db.query('users')),
      signups7d: await count(ctx.db.query('users').withIndex('by_creation_time', (q) => q.gte('_creationTime', weekAgo))),
      active7d: await count(ctx.db.query('users').withIndex('by_lastActive', (q) => q.gte('lastActiveAt', weekAgo))),
      plays7d, playsToday,
      weeklyRecords: recorded.size,
      maps: await count(ctx.db.query('maps')),
      suspended,
      cap: COUNT_CAP,
    };
  },
});

const memberShape = v.object({
  id: v.id('users'), username: v.union(v.null(), v.string()), nickname: v.union(v.null(), v.string()),
  joinedAt: v.number(), lastActiveAt: v.union(v.null(), v.number()), plays: v.number(), suspended: v.boolean(), admin: v.boolean(),
  // When they last signed in (newest session) and last played (newest ranked run started); runs verified in the
  // last 7 days; this week's best; wallet and costumes bought.
  lastLoginAt: v.union(v.null(), v.number()), lastPlayAt: v.union(v.null(), v.number()), runs7d: v.number(),
  weekBest: v.union(v.null(), v.object({ score: v.number(), distance: v.number() })), coins: v.number(), costumes: v.number(),
});

/** A member's wallet and wardrobe, for the admin. */
const shopShape = v.object({ coins: v.number(), coinsEarned: v.number(), owned: v.array(v.string()), costume: v.string() });
const shopOf = (u: Doc<'users'>) => ({ coins: u.coins ?? 0, coinsEarned: u.coinsEarned ?? 0, owned: u.owned ?? [], costume: u.costume ?? DEFAULT_COSTUME });

/** Korean dates, newest first, of the last n days. */
const lastDays = (n: number, now = Date.now()) => Array.from({ length: n }, (_, i) => new Date(now + 9 * 3_600_000 - i * DAY).toISOString().slice(0, 10));

async function member(ctx: QueryCtx, u: Doc<'users'>, adminId: Id<'users'>) {
  const now = Date.now(), week = weekKey(now);
  const [username, sessions, lastRun, best, days] = await Promise.all([
    ctx.runQuery(components.authUsername.public.getUsername, { userId: u._id }),
    ctx.runQuery(components.auth.public.listSessions, { userId: u._id }),
    ctx.db.query('runs').withIndex('by_user_started', (q) => q.eq('userId', u._id)).order('desc').first(),
    ctx.db.query('scores').withIndex('by_week_user_score', (q) => q.eq('week', week).eq('userId', u._id)).order('desc').first(),
    ctx.db.query('dailyProgress').withIndex('by_user_day', (q) => q.eq('userId', u._id).gte('day', lastDays(7, now)[6]!)).collect(),
  ]);
  const cutoff = best ? await weekCutoff(ctx, week) : 0;
  const lastLogin = sessions.reduce((t, s) => Math.max(t, s.creationTime), 0);
  const seen = sessions.reduce((t, s) => Math.max(t, s.lastRefreshedAt), u.lastActiveAt ?? 0);
  return {
    id: u._id,
    username,
    nickname: u.nickname ?? null,
    joinedAt: u._creationTime,
    lastActiveAt: seen || null,
    plays: u.plays ?? 0,
    suspended: !!u.suspended,
    admin: u._id === adminId,
    lastLoginAt: lastLogin || null,
    lastPlayAt: lastRun?.startedAt ?? null,
    runs7d: days.reduce((n, d) => n + d.runs, 0),
    weekBest: best && best.achievedAt >= cutoff ? { score: best.score, distance: best.distance } : null,
    coins: u.coins ?? 0,
    costumes: (u.owned ?? []).length,
  };
}

const dayShape = v.object({ day: v.string(), plays: v.number(), signups: v.number(), players: v.number(), best: v.number() });
const recentShape = v.object({ at: v.number(), nickname: v.union(v.null(), v.string()), userId: v.id('users'), status: v.string() });

/**
 * The last 14 days, oldest first: plays started, sign-ups, players with a verified run, the day's best score. And
 * the 80 newest ranked runs, with how each ended (the page puts one player's runs in a row on one line).
 */
export const trends = query({
  args: {},
  returns: v.object({ days: v.array(dayShape), recent: v.array(recentShape), coins: v.number(), costumes: v.number(), activeToday: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now(), keys = lastDays(14, now).reverse(), from = keys[0]!;
    const day = new Map(keys.map((k) => [k, { day: k, plays: 0, signups: 0, players: 0, best: 0 }]));
    for (const d of await ctx.db.query('dailyStats').withIndex('by_day', (q) => q.gte('day', from)).collect()) { const r = day.get(d.day); if (r) r.plays = d.plays; }
    for await (const u of ctx.db.query('users').withIndex('by_creation_time', (q) => q.gte('_creationTime', Date.parse(from) - 9 * 3_600_000))) {
      const r = day.get(new Date(u._creationTime + 9 * 3_600_000).toISOString().slice(0, 10)); if (r) r.signups++;
    }
    let read = 0;
    for await (const p of ctx.db.query('dailyProgress')) {
      const r = day.get(p.day);
      if (r && p.runs > 0) { r.players++; r.best = Math.max(r.best, p.bestScore); }
      if (++read >= COUNT_CAP) break;
    }
    const recent = [];
    for (const r of await ctx.db.query('runs').order('desc').take(80)) {
      const u = await ctx.db.get(r.userId);
      recent.push({ at: r.startedAt, nickname: u?.nickname ?? null, userId: r.userId, status: r.status });
    }
    let coins = 0, costumes = 0, seen = 0;
    for await (const u of ctx.db.query('users')) { coins += u.coins ?? 0; costumes += (u.owned ?? []).length; if (++seen >= COUNT_CAP) break; }
    const today = Date.parse(keys[keys.length - 1]!) - 9 * 3_600_000;
    return { days: [...day.values()], recent, coins, costumes, activeToday: await count(ctx.db.query('users').withIndex('by_lastActive', (q) => q.gte('lastActiveAt', today))) };
  },
});

/** Newest first, a page at a time; or, with search, the account with that id and the nicknames that start with it. */
export const members = query({
  args: { search: v.string(), paginationOpts: paginationOptsValidator },
  returns: v.object({ page: v.array(memberShape), isDone: v.boolean(), continueCursor: v.string() }),
  handler: async (ctx, { search, paginationOpts }) => {
    const adminId = await requireAdmin(ctx);
    const s = search.trim();
    if (s) {
      if (s.length > 32) throw new ConvexError('검색어가 너무 깁니다.');
      const found = new Map<Id<'users'>, Doc<'users'>>();
      const byId = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, { username: s.toLowerCase() });
      const named = byId && await ctx.db.get(byId as Id<'users'>);
      if (named) found.set(named._id, named);
      const key = nicknameKey(s);
      if (key) {
        for (const u of await ctx.db.query('users').withIndex('by_nickKey', (q) => q.gte('nickKey', key).lt('nickKey', `${key}￿`)).take(20))
          found.set(u._id, u);
      }
      return { page: await Promise.all([...found.values()].map((u) => member(ctx, u, adminId))), isDone: true, continueCursor: '' };
    }
    const r = await ctx.db.query('users').order('desc').paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 100) });
    return { page: await Promise.all(r.page.map((u) => member(ctx, u, adminId))), isDone: r.isDone, continueCursor: r.continueCursor };
  },
});

/** One member, with how many sessions it holds (never the sessions themselves). */
export const memberDetail = query({
  args: { id: v.id('users') },
  returns: v.object({ member: memberShape, sessions: v.number(), shop: shopShape }),
  handler: async (ctx, { id }) => {
    const adminId = await requireAdmin(ctx);
    const u = await ctx.db.get(id);
    if (!u) throw new ConvexError('회원을 찾을 수 없습니다.');
    const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId: id });
    return { member: await member(ctx, u, adminId), sessions: sessions.length, shop: shopOf(u) };
  },
});

/** Ends a member's sessions, all but `keep`. Returns how many ended. */
async function endSessions(ctx: MutationCtx, userId: Id<'users'>, keep: string | null): Promise<number> {
  const all = await ctx.runQuery(components.auth.public.listSessions, { userId });
  const ids = all.map((s) => s.sessionId).filter((s) => s !== keep);
  return ids.length ? (await ctx.runMutation(components.auth.public.revokeSessions, { sessionIds: ids })).length : 0;
}

async function target(ctx: MutationCtx, id: Id<'users'>): Promise<Doc<'users'>> {
  const u = await ctx.db.get(id);
  if (!u) throw new ConvexError('회원을 찾을 수 없습니다.');
  return u;
}
/** The admin's own session is kept when the admin acts on their own account. */
async function ownSession(ctx: MutationCtx, adminId: Id<'users'>, id: Id<'users'>): Promise<string | null> {
  return id === adminId ? (await ctx.auth.getUserIdentity())?.subject ?? null : null;
}
const log = (ctx: MutationCtx, adminId: Id<'users'>, u: Doc<'users'>, action: Doc<'adminLog'>['action'], sessions: number, extra: { amount?: number; note?: string } = {}) =>
  ctx.db.insert('adminLog', { adminId, targetId: u._id, targetName: u.nickname ?? '(닉네임 없음)', action, sessions, ...extra });

/** The most coins one adjustment may move, either way: a slip of the finger stays small. */
const MAX_ADJUST = 1_000_000;

/** Gives (+) or takes (-) coins; the balance never goes below zero. Logged with the amount moved. */
export const adjustCoins = mutation({
  args: { id: v.id('users'), delta: v.number() },
  returns: shopShape,
  handler: async (ctx, { id, delta }) => {
    const adminId = await requireAdmin(ctx);
    const u = await target(ctx, id);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_ADJUST) throw new ConvexError(`코인은 ±${MAX_ADJUST.toLocaleString('ko-KR')} 안의 0이 아닌 정수로 조정해 주세요.`);
    const before = u.coins ?? 0, coins = Math.max(0, before + delta);
    await ctx.db.patch(id, { coins, ...(delta > 0 ? { coinsEarned: (u.coinsEarned ?? 0) + delta } : {}) });
    await log(ctx, adminId, u, 'coins', 0, { amount: coins - before });
    return shopOf((await ctx.db.get(id))!);
  },
});

/** Takes a costume back, optionally refunding its price; one being worn is swapped for the courier's own. */
export const revokeCostume = mutation({
  args: { id: v.id('users'), costume: v.string(), refund: v.boolean() },
  returns: shopShape,
  handler: async (ctx, { id, costume, refund }) => {
    const adminId = await requireAdmin(ctx);
    const u = await target(ctx, id);
    const owned = u.owned ?? [];
    if (!owned.includes(costume)) throw new ConvexError('가지고 있지 않은 상품입니다.');
    const back = refund ? shopItem(costume)?.price ?? 0 : 0;
    // Whatever is taken back is taken off too (costumes, effects and name decorations alike).
    await ctx.db.patch(id, {
      owned: owned.filter((c) => c !== costume),
      costume: u.costume === costume ? DEFAULT_COSTUME : u.costume,
      effect: u.effect === costume ? DEFAULT_EFFECT : u.effect,
      deco: u.deco === costume ? DEFAULT_DECO : u.deco,
      coins: (u.coins ?? 0) + back,
    });
    await log(ctx, adminId, u, 'revokeCostume', 0, { amount: back, note: costume });
    return shopOf((await ctx.db.get(id))!);
  },
});

/** Sets a new password (stored by the password component, as at sign-up) and ends the member's sessions. */
export const resetPassword = mutation({
  args: { id: v.id('users'), password: v.string() },
  returns: v.object({ sessions: v.number() }),
  handler: async (ctx, { id, password }) => {
    const adminId = await requireAdmin(ctx);
    const u = await target(ctx, id);
    const length = [...password].length;
    if (length < PASSWORD_MIN) throw new ConvexError(SIGN_UP_ERRORS.PASSWORD_TOO_SHORT!);
    if (length > PASSWORD_MAX) throw new ConvexError(SIGN_UP_ERRORS.PASSWORD_TOO_LONG!);
    if (/^\s|\s$/u.test(password)) throw new ConvexError(SIGN_UP_ERRORS.PASSWORD_HAS_SURROUNDING_WHITESPACE!);
    if ((await ctx.runQuery(components.authUsername.public.getUsername, { userId: id })) === null) throw new ConvexError('로그인 아이디가 없는 계정입니다.');
    const set = await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, { userId: id, password, minimumLength: PASSWORD_MIN });
    if (!set.success) throw new ConvexError(SIGN_UP_ERRORS[set.userError.error] ?? '비밀번호를 바꾸지 못했습니다.');
    const sessions = await endSessions(ctx, id, await ownSession(ctx, adminId, id));
    await log(ctx, adminId, u, 'resetPassword', sessions);
    return { sessions };
  },
});

/** Suspends (ending every session) or restores a member. The admin can't suspend themselves. */
export const setSuspended = mutation({
  args: { id: v.id('users'), suspended: v.boolean() },
  returns: v.object({ sessions: v.number() }),
  handler: async (ctx, { id, suspended }) => {
    const adminId = await requireAdmin(ctx);
    if (id === adminId) throw new ConvexError('관리자 계정은 정지할 수 없습니다.');
    const u = await target(ctx, id);
    await ctx.db.patch(id, { suspended });
    const sessions = suspended ? await endSessions(ctx, id, null) : 0;
    await log(ctx, adminId, u, suspended ? 'suspend' : 'unsuspend', sessions);
    return { sessions };
  },
});

/** Signs a member out everywhere (the admin's own current session is kept). */
export const revokeSessions = mutation({
  args: { id: v.id('users') },
  returns: v.object({ sessions: v.number() }),
  handler: async (ctx, { id }) => {
    const adminId = await requireAdmin(ctx);
    const u = await target(ctx, id);
    const sessions = await endSessions(ctx, id, await ownSession(ctx, adminId, id));
    await log(ctx, adminId, u, 'revokeSessions', sessions);
    return { sessions };
  },
});

export const logs = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(v.object({ at: v.number(), action: v.string(), target: v.string(), targetId: v.id('users'), sessions: v.number(), amount: v.optional(v.number()), note: v.optional(v.string()) })),
    isDone: v.boolean(), continueCursor: v.string(),
  }),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const r = await ctx.db.query('adminLog').order('desc').paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 50) });
    return { page: r.page.map((l) => ({ at: l._creationTime, action: l.action, target: l.targetName, targetId: l.targetId, sessions: l.sessions, amount: l.amount, note: l.note })), isDone: r.isDone, continueCursor: r.continueCursor };
  },
});

/** Shared maps players reported, the most reported first. */
export const reportedMaps = query({
  args: {},
  returns: v.array(v.object({ id: v.id('maps'), title: v.string(), author: v.string(), reports: v.number(), likes: v.number(), createdAt: v.number(), reasons: v.record(v.string(), v.number()) })),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const maps = await ctx.db.query('maps').withIndex('by_reports', (q) => q.gt('reports', 0)).order('desc').take(30);
    return Promise.all(maps.map(async (m) => {
      // How many reports gave each reason.
      const reasons: Record<string, number> = {};
      for (const r of await ctx.db.query('mapReports').withIndex('by_map_user', (q) => q.eq('mapId', m._id)).take(200)) reasons[r.reason ?? 'other'] = (reasons[r.reason ?? 'other'] ?? 0) + 1;
      return { id: m._id, title: m.title, author: (await ctx.db.get(m.ownerId))?.nickname ?? '(탈퇴)', reports: m.reports ?? 0, likes: m.likes ?? 0, createdAt: m._creationTime, reasons };
    }));
  },
});

const mapRowShape = v.object({
  id: v.id('maps'), title: v.string(), author: v.string(), createdAt: v.number(), updatedAt: v.number(), segments: v.number(),
  week: v.number(), starts: v.number(), clears: v.number(), likes: v.number(), reports: v.number(), featured: v.number(),
  stars: v.number(), hint: v.boolean(), pick: v.union(v.literal('day'), v.literal('week'), v.null()),
});
const makerRowShape = v.object({ userId: v.id('users'), nickname: v.string(), maps: v.number(), points: v.number(), grade: v.string(), hearts: v.number(), starts: v.number() });

/**
 * The maps side of the admin page: counts, new maps a day over 14 days, every map (to the read cap) with what the
 * table sorts by, and the makers by points.
 */
export const mapOverview = query({
  args: {},
  returns: v.object({
    total: v.number(), today: v.number(), week: v.number(), weekStarts: v.number(), starts: v.number(), clears: v.number(),
    makers: v.number(), hinted: v.number(), featured: v.number(), reported: v.number(), cap: v.number(),
    days: v.array(v.object({ day: v.string(), maps: v.number() })),
    maps: v.array(mapRowShape), top: v.array(makerRowShape),
    picks: v.object({ day: v.union(v.string(), v.null()), week: v.union(v.string(), v.null()) }),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now(), keys = lastDays(14, now).reverse(), wk = weekKey(now);
    const dayOf = (t: number) => new Date(t + 9 * 3_600_000).toISOString().slice(0, 10);
    const days = new Map(keys.map((k) => [k, { day: k, maps: 0 }]));
    const weekly = new Map<string, number>();
    for (const w of await ctx.db.query('mapWeeks').withIndex('by_week_map', (q) => q.eq('week', wk)).take(COUNT_CAP)) weekly.set(w.mapId, w.starts);
    const [dayPick, weekPick] = await Promise.all([pickOf(ctx, pickKey('day', now)), pickOf(ctx, pickKey('week', now))]);
    const names = new Map<Id<'users'>, string>();
    const owners = new Map<Id<'users'>, { maps: number; starts: number }>();
    const rows: Infer<typeof mapRowShape>[] = [];
    let starts = 0, clears = 0, hinted = 0, featured = 0, reported = 0, today = 0, week = 0;
    const todayKey = keys[keys.length - 1]!;
    for await (const m of ctx.db.query('maps').order('desc')) {
      if (!names.has(m.ownerId)) names.set(m.ownerId, (await ctx.db.get(m.ownerId))?.nickname ?? '(탈퇴)');
      const o = owners.get(m.ownerId) ?? { maps: 0, starts: 0 };
      o.maps++; o.starts += m.rateAttempts ?? 0; owners.set(m.ownerId, o);
      const made = dayOf(m._creationTime), d = days.get(made);
      if (d) d.maps++;
      if (made === todayKey) today++;
      if (now - m._creationTime < 7 * DAY) week++;
      starts += m.rateAttempts ?? 0; clears += m.rateCompletions ?? 0;
      if (m.hint) hinted++;
      if (m.featured) featured++;
      if (m.reports) reported++;
      rows.push({
        id: m._id, title: m.title, author: names.get(m.ownerId)!, createdAt: m._creationTime, updatedAt: m.updatedAt, segments: m.segments,
        week: weekly.get(m._id) ?? 0, starts: m.rateAttempts ?? 0, clears: m.rateCompletions ?? 0, likes: m.likes ?? 0, reports: m.reports ?? 0,
        featured: m.featured ?? 0, stars: m.starVotes && m.starVotes >= 3 ? Math.round((m.starSum ?? 0) / m.starVotes) : 0, hint: !!m.hint,
        pick: m._id === dayPick ? 'day' as const : m._id === weekPick ? 'week' as const : null,
      });
      if (rows.length >= COUNT_CAP) break;
    }
    const top = [];
    for (const r of await ctx.db.query('makerStats').withIndex('by_points').order('desc').take(15)) {
      const o = owners.get(r.userId);
      if (!o) continue;
      const p = r.points ?? 0;
      top.push({ userId: r.userId, nickname: names.get(r.userId) ?? (await ctx.db.get(r.userId))?.nickname ?? '(탈퇴)', maps: o.maps, points: p, grade: GRADES[gradeOf(p)]!.name, hearts: r.hearts, starts: o.starts });
    }
    const title = (id: Id<'maps'> | null) => (id && rows.find((r) => r.id === id)?.title) ?? null;
    return {
      total: rows.length, today, week, weekStarts: [...weekly.values()].reduce((a, b) => a + b, 0), starts, clears,
      makers: owners.size, hinted, featured, reported, cap: COUNT_CAP, days: [...days.values()], maps: rows, top,
      picks: { day: title(dayPick), week: title(weekPick) },
    };
  },
});

/** Shop coins the maker gets when a map is made 추천 (1) and 명예 (2): each level pays once, the first time it is reached. */
export const FEATURE_COINS = [0, 2000, 5000] as const;
const FEATURE_NAMES = ['', '추천', '명예'] as const;

/** Maps to choose from: the most started, and every featured one. */
export const featureCandidates = query({
  args: {},
  returns: v.array(v.object({ id: v.id('maps'), title: v.string(), author: v.string(), featured: v.number(), starts: v.number(), clears: v.number(), likes: v.number() })),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const top = await ctx.db.query('maps').withIndex('by_rateAttempts').order('desc').take(40);
    const picked = await ctx.db.query('maps').withIndex('by_featured', (q) => q.gt('featuredAt', 0)).order('desc').take(40);
    const seen = new Set<string>(), out = [];
    for (const m of [...picked, ...top]) {
      if (seen.has(m._id)) continue;
      seen.add(m._id);
      out.push({ id: m._id, title: m.title, author: (await ctx.db.get(m.ownerId))?.nickname ?? '(탈퇴)', featured: m.featured ?? 0, starts: m.rateAttempts ?? 0, clears: m.rateCompletions ?? 0, likes: m.likes ?? 0 });
    }
    return out;
  },
});

/** Makes a map 추천 (1), 명예 (2) or neither (0); a level the maker reaches for the first time pays them, and they hear it. */
export const feature = mutation({
  args: { id: v.id('maps'), level: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, level }) => {
    const adminId = await requireAdmin(ctx);
    if (level !== 0 && level !== 1 && level !== 2) throw new ConvexError('잘못된 단계입니다.');
    const m = await ctx.db.get(id);
    if (!m) throw new ConvexError('맵을 찾을 수 없습니다.');
    const was = m.featured ?? 0;
    await ctx.db.patch(id, level ? { featured: level, featuredAt: Date.now() } : { featured: 0, featuredAt: 0 });
    const owner = await ctx.db.get(m.ownerId);
    if (!owner) return null;
    await log(ctx, adminId, owner, 'feature', 0, { amount: level, note: m.title });
    await addMaker(ctx, owner._id, { points: MAKER_POINTS.feature[level] - MAKER_POINTS.feature[was as 0 | 1 | 2] });
    if (level > was) {
      // Up from what it had: what the new level pays beyond the old one.
      const pay = FEATURE_COINS[level] - FEATURE_COINS[was];
      await ctx.db.patch(owner._id, { coins: (owner.coins ?? 0) + pay, coinsEarned: (owner.coinsEarned ?? 0) + pay });
      await notify(ctx, owner._id, 'featured', () => `내 맵 「${m.title}」이(가) ${FEATURE_NAMES[level]} 맵이 됐어요! 코인 +${pay.toLocaleString('ko-KR')}`);
    }
    return null;
  },
});

/** Makes a map today's map or this week's challenge, in place of the one chosen. */
export const pick = mutation({
  args: { id: v.id('maps'), kind: v.union(v.literal('day'), v.literal('week')) },
  returns: v.null(),
  handler: async (ctx, { id, kind }) => {
    const adminId = await requireAdmin(ctx);
    const m = await ctx.db.get(id);
    if (!m) throw new ConvexError('맵을 찾을 수 없습니다.');
    await setPick(ctx, pickKey(kind, Date.now()), id);
    const owner = await ctx.db.get(m.ownerId);
    if (owner) await log(ctx, adminId, owner, 'pick', 0, { note: `${PICK_NAMES[kind]}: ${m.title}` });
    if (owner) await notify(ctx, owner._id, 'picked', () => `내 맵 「${m.title}」이(가) ${PICK_NAMES[kind]}으로 뽑혔어요!`);
    return null;
  },
});

/** Takes a shared map down, as its maker could; logged against the maker with the map's name. */
export const removeMap = mutation({
  args: { id: v.id('maps') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const adminId = await requireAdmin(ctx);
    const m = await ctx.db.get(id);
    if (!m) throw new ConvexError('이미 내려간 맵입니다.');
    const owner = await ctx.db.get(m.ownerId);
    // Whoever reported it hears that it was dealt with (the reports go with the map).
    const reporters = (await ctx.db.query('mapReports').withIndex('by_map_user', (q) => q.eq('mapId', id)).take(1000)).map((r) => r.userId);
    await takeDown(ctx, m);
    for (const userId of reporters) await notify(ctx, userId, 'report', () => `신고한 맵 「${m.title}」이(가) 확인 후 내려갔어요. 고마워요!`);
    if (owner) await log(ctx, adminId, owner, 'removeMap', 0, { note: m.title });
    if (owner) await notify(ctx, owner._id, 'removed', () => `내 맵 「${m.title}」이(가) 신고로 내려갔어요`);
    return null;
  },
});
