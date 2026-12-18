import { v } from 'convex/values';
import { AWARD_COINS, AWARD_NAMES, eligible, FEATURE_MIN_PLAYERS, heartRate, kst, makerFactor, best, type AwardKind } from '../src/curation';
import { MAKER_POINTS } from '../src/maker';
import { weekKey } from '../src/week';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, query, type MutationCtx } from './_generated/server';
import { notify } from './notifications';
import { pool, signals, type Scored } from './signals';
import { addMaker } from './stats';

const DAY = 86_400_000;

/** Shop coins the maker gets when a map is made 추천 (1) and 명예 (2): each level pays once, the first time it is reached. */
export const FEATURE_COINS = [0, 2000, 5000] as const;
const FEATURE_NAMES = ['', '추천', '명예'] as const;
/** 추천 maps the curation makes each week: the best, and a less played one players loved. */
const WEEK_FEATURES = 2;

/**
 * Makes a map 추천 (1), 명예 (2) or neither (0), as the admin or the curation does: the maker can't tell which. A level
 * reached for the first time pays the difference and tells them; maker points follow the level.
 */
export async function applyFeature(ctx: MutationCtx, m: Doc<'maps'>, level: 0 | 1 | 2): Promise<void> {
  const was = (m.featured ?? 0) as 0 | 1 | 2;
  await ctx.db.patch(m._id, level ? { featured: level, featuredAt: Date.now() } : { featured: 0, featuredAt: 0 });
  await addMaker(ctx, m.ownerId, { points: MAKER_POINTS.feature[level] - MAKER_POINTS.feature[was] });
  if (level <= was) return;
  const owner = await ctx.db.get(m.ownerId);
  if (!owner) return;
  const pay = FEATURE_COINS[level] - FEATURE_COINS[was];
  await ctx.db.patch(owner._id, { coins: (owner.coins ?? 0) + pay, coinsEarned: (owner.coinsEarned ?? 0) + pay });
  await notify(ctx, owner._id, 'featured', () => `내 맵 「${m.title}」이(가) ${FEATURE_NAMES[level]} 맵이 됐어요! 코인 +${pay.toLocaleString('ko-KR')}`);
}

/** Gives an award once (its key decides): coins to the maker, a line in their notifications, a row for the hall. */
async function award(ctx: MutationCtx, kind: AwardKind, period: string, userId: Id<'users'>, title: string, coins: number, mapId?: Id<'maps'>, slot = 0): Promise<boolean> {
  const key = `${kind}:${period}${slot ? `:${slot}` : ''}`;
  if (await ctx.db.query('awards').withIndex('by_key', (q) => q.eq('key', key)).first()) return false;
  await ctx.db.insert('awards', { key, kind, period, userId, title, coins, at: Date.now(), ...(mapId ? { mapId } : {}) });
  if (coins) {
    const u = await ctx.db.get(userId);
    if (u) await ctx.db.patch(userId, { coins: (u.coins ?? 0) + coins, coinsEarned: (u.coinsEarned ?? 0) + coins });
  }
  const what = mapId ? `내 맵 「${title}」이(가) ${AWARD_NAMES[kind]}` : `${AWARD_NAMES[kind]}`;
  await notify(ctx, userId, 'award', () => `${what}${mapId ? '(으)로 뽑혔어요' : '로 뽑혔어요'}!${coins ? ` 코인 +${coins.toLocaleString('ko-KR')}` : ''}`);
  return true;
}

/** Each maker's players over the period (each player once per map), from the maps in the pool. */
function makersByPlayers(maps: readonly Scored[]): Map<Id<'users'>, number> {
  const by = new Map<Id<'users'>, number>();
  for (const x of maps) by.set(x.map.ownerId, (by.get(x.map.ownerId) ?? 0) + x.s.recent);
  return by;
}
const topMaker = (by: Map<Id<'users'>, number>): Id<'users'> | null => {
  const top = best([...by].filter(([, n]) => n > 0), ([, n]) => n);
  return top ? top[0] : null;
};

/**
 * Monday: two maps made 추천 by themselves. The first by quality; the second a map fewer have played that its players
 * loved, from another maker. A maker never featured gets a head start and one featured in the last four weeks waits,
 * so the badge goes round. Then the week's maker: the most players on their maps over the week.
 */
async function weekly(ctx: MutationCtx, now: number): Promise<void> {
  const period = weekKey(now);
  if (await ctx.db.query('awards').withIndex('by_key', (q) => q.eq('key', `weekMaker:${period}`)).first()) return;
  const all = await pool(ctx, now - 7 * DAY, now);
  const featuredLately = new Set<string>(), featuredEver = new Set<string>();
  for (const x of all) if (x.map.featured) { featuredEver.add(x.map.ownerId); if ((x.map.featuredAt ?? 0) >= now - 28 * DAY) featuredLately.add(x.map.ownerId); }
  for (const a of await ctx.db.query('awards').withIndex('by_kind_at', (q) => q.eq('kind', 'weekFeature').gte('at', now - 28 * DAY)).collect()) featuredLately.add(a.userId);
  const factor = (x: Scored) => makerFactor(featuredEver.has(x.map.ownerId), featuredLately.has(x.map.ownerId));
  const can = all.filter((x) => !x.map.featured && eligible(x.s, FEATURE_MIN_PLAYERS));
  const first = best(can, (x) => x.q * factor(x));
  const chosen: Scored[] = first ? [first] : [];
  if (first) {
    const others = can.filter((x) => x.map.ownerId !== first.map.ownerId);
    const players = others.map((x) => x.s.players).sort((a, b) => a - b), median = players[Math.floor(players.length / 2)] ?? 0;
    // The less played half, by how loved it is; any other maker's map when there is no such half.
    const hidden = best(others.filter((x) => x.s.players <= median), (x) => heartRate(x.s) * factor(x)) ?? best(others, (x) => x.q * factor(x));
    if (hidden) chosen.push(hidden);
  }
  for (const [i, x] of chosen.slice(0, WEEK_FEATURES).entries()) {
    if (await award(ctx, 'weekFeature', period, x.map.ownerId, x.map.title, 0, x.map._id, i + 1)) await applyFeature(ctx, x.map, 1);
  }
  const maker = topMaker(makersByPlayers(all));
  if (maker) await award(ctx, 'weekMaker', period, maker, (await ctx.db.get(maker))?.nickname ?? '', AWARD_COINS.weekMaker);
}

/**
 * The 1st of the month: the month's map, the 추천 map with the most quality among those played lately, made 명예; and
 * the month's maker, the most players on their maps over the month.
 */
async function monthly(ctx: MutationCtx, now: number): Promise<void> {
  const period = kst(now - DAY).monthKey;
  if (await ctx.db.query('awards').withIndex('by_key', (q) => q.eq('key', `monthMaker:${period}`)).first()) return;
  const all = await pool(ctx, now - 30 * DAY, now);
  const map = best(all.filter((x) => x.map.featured === 1 && x.s.recent > 0), (x) => x.q * Math.log2(2 + x.s.recent))
    ?? best(all.filter((x) => (x.map.featured ?? 0) < 2 && eligible(x.s)), (x) => x.q);
  if (map && (await award(ctx, 'monthMap', period, map.map.ownerId, map.map.title, AWARD_COINS.monthMap, map.map._id))) await applyFeature(ctx, map.map, 2);
  const maker = topMaker(makersByPlayers(all));
  if (maker) await award(ctx, 'monthMaker', period, maker, (await ctx.db.get(maker))?.nickname ?? '', AWARD_COINS.monthMaker);
}

/**
 * January 1st: the year's map, the month's map that is best now; and the year's maker, with the most awards over the
 * year (a month's award counts three, a week's one), more players breaking a tie.
 */
async function yearly(ctx: MutationCtx, now: number): Promise<void> {
  const period = kst(now - DAY).yearKey;
  if (await ctx.db.query('awards').withIndex('by_key', (q) => q.eq('key', `yearMaker:${period}`)).first()) return;
  const since = now - 366 * DAY, weight: Record<string, number> = { monthMap: 3, monthMaker: 3, weekFeature: 1, weekMaker: 1 };
  const counts = new Map<Id<'users'>, number>();
  const months: Doc<'awards'>[] = [];
  for (const kind of Object.keys(weight)) {
    for (const a of await ctx.db.query('awards').withIndex('by_kind_at', (q) => q.eq('kind', kind).gte('at', since)).collect()) {
      counts.set(a.userId, (counts.get(a.userId) ?? 0) + weight[kind]!);
      if (kind === 'monthMap') months.push(a);
    }
  }
  const scored = [];
  for (const a of months) {
    const m = a.mapId && (await ctx.db.get(a.mapId));
    if (m && !m.hidden) scored.push({ m, s: await signals(ctx, m, since, now) });
  }
  const map = best(scored, (x) => x.s.players * heartRate(x.s));
  if (map) await award(ctx, 'yearMap', period, map.m.ownerId, map.m.title, AWARD_COINS.yearMap, map.m._id);
  const all = await pool(ctx, since, now), players = makersByPlayers(all);
  const maker = best([...counts], ([id, n]) => n * 1_000_000 + (players.get(id) ?? 0));
  if (maker) await award(ctx, 'yearMaker', period, maker[0], (await ctx.db.get(maker[0]))?.nickname ?? '', AWARD_COINS.yearMaker);
}

/** Every day at 00:10 in Korea: Mondays the week's awards, the 1st the month's, January 1st the year's. Each runs once. */
export const run = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now(), d = kst(now);
    if (d.weekday === 1) await weekly(ctx, now);
    if (d.date === 1) await monthly(ctx, now);
    if (d.date === 1 && d.month === 1) await yearly(ctx, now);
    return null;
  },
});

/** For tests and the operator: one period's awards now, whatever the day. */
export const runNow = internalMutation({
  args: { what: v.union(v.literal('week'), v.literal('month'), v.literal('year')) },
  returns: v.null(),
  handler: async (ctx, { what }) => {
    const now = Date.now();
    await (what === 'week' ? weekly(ctx, now) : what === 'month' ? monthly(ctx, now) : yearly(ctx, now));
    return null;
  },
});

const hallRow = v.object({ kind: v.string(), period: v.string(), title: v.string(), maker: v.string(), mapId: v.union(v.null(), v.id('maps')), coins: v.number(), at: v.number() });

/** The hall of fame: the year's and the month's winners, and the last weeks' 추천 maps and makers. Open to guests. */
export const hall = query({
  args: {},
  returns: v.object({ year: v.array(hallRow), month: v.array(hallRow), week: v.array(hallRow) }),
  handler: async (ctx) => {
    const names = new Map<Id<'users'>, string>();
    const rows = async (kinds: string[], n: number) => {
      const out = [];
      for (const kind of kinds) {
        for (const a of await ctx.db.query('awards').withIndex('by_kind_at', (q) => q.eq('kind', kind)).order('desc').take(n)) {
          if (!names.has(a.userId)) names.set(a.userId, (await ctx.db.get(a.userId))?.nickname ?? '(탈퇴)');
          out.push({ kind, period: a.period, title: a.title, maker: names.get(a.userId)!, mapId: a.mapId ?? null, coins: a.coins, at: a.at });
        }
      }
      return out.sort((a, b) => b.at - a.at);
    };
    return { year: await rows(['yearMap', 'yearMaker'], 10), month: await rows(['monthMap', 'monthMaker'], 12), week: await rows(['weekFeature', 'weekMaker'], 16) };
  },
});

