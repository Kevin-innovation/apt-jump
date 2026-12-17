import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { dayKey } from '../src/daily';
import { mapTier } from '../src/maptier';
import { weekKey } from '../src/week';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { addMaker } from './stats';
import { MAKER_POINTS } from '../src/maker';

/** Shop coins for clearing the map of the day, and the week's challenge, once each. */
export const PICK_COINS = { day: 300, week: 1500 } as const;
export type PickKind = keyof typeof PICK_COINS;
export const PICK_NAMES: Record<PickKind, string> = { day: '오늘의 맵', week: '이번 주 도전 맵' };
/** Maps looked at when choosing. */
const POOL = 300;

export const pickKey = (kind: PickKind, now: number) => kind === 'day' ? `day:${dayKey(now)}` : `week:${weekKey(now)}`;

export async function pickOf(ctx: QueryCtx, key: string): Promise<Id<'maps'> | null> {
  return (await ctx.db.query('mapPicks').withIndex('by_key', (q) => q.eq('key', key)).first())?.mapId ?? null;
}

/**
 * Chooses the map of the day (one players finish: easy or middling, a featured one first) or the week's challenge
 * (a hard one that someone has finished), from the key alone among the maps there are now.
 */
async function choose(ctx: MutationCtx, kind: PickKind, key: string): Promise<Id<'maps'> | null> {
  const maps = await ctx.db.query('maps').withIndex('by_rateAttempts').order('desc').take(POOL);
  const tier = (m: Doc<'maps'>) => mapTier(m.rateAttempts ?? 0, m.rateCompletions ?? 0);
  const done = maps.filter((m) => (m.rateCompletions ?? 0) > 0);
  const want = kind === 'day'
    ? done.filter((m) => (m.featured ?? 0) > 0 || tier(m) === 'easy' || tier(m) === 'mid')
    : done.filter((m) => tier(m) === 'hard' || tier(m) === 'brutal');
  const from = want.length ? want : done.length ? done : maps;
  if (!from.length) return null;
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return from[h % from.length]!._id;
}

export async function setPick(ctx: MutationCtx, key: string, mapId: Id<'maps'>): Promise<void> {
  const row = await ctx.db.query('mapPicks').withIndex('by_key', (q) => q.eq('key', key)).first();
  if (row?.mapId === mapId) return;
  if (row) await ctx.db.patch(row._id, { mapId });
  else await ctx.db.insert('mapPicks', { key, mapId });
  // Being picked is a maker's point.
  const m = await ctx.db.get(mapId);
  if (m) await addMaker(ctx, m.ownerId, { points: MAKER_POINTS.pick });
}

/** Run each day at 00:00 in Korea (and once after deploying): today's map, and this week's challenge when it has none. */
export const pickNow = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    for (const kind of ['day', 'week'] as const) {
      const key = pickKey(kind, now);
      const had = await pickOf(ctx, key);
      // One taken down since is chosen again.
      if (had && (await ctx.db.get(had))) continue;
      const id = await choose(ctx, kind, key);
      if (id) await setPick(ctx, key, id);
    }
    return null;
  },
});

/**
 * What a verified clear of this map pays as a pick: the coins of each pick it is now that the player hasn't cleared
 * yet. A maker's own map pays nothing.
 */
export async function payPicks(ctx: MutationCtx, map: Doc<'maps'>, userId: Id<'users'>): Promise<{ coins: number; kinds: PickKind[] }> {
  const now = Date.now(), kinds: PickKind[] = [];
  let coins = 0;
  if (map.ownerId === userId) return { coins, kinds };
  for (const kind of ['day', 'week'] as const) {
    const key = pickKey(kind, now);
    if ((await pickOf(ctx, key)) !== map._id) continue;
    if (await ctx.db.query('pickClears').withIndex('by_key_user', (q) => q.eq('key', key).eq('userId', userId)).first()) continue;
    await ctx.db.insert('pickClears', { key, userId });
    coins += PICK_COINS[kind];
    kinds.push(kind);
  }
  return { coins, kinds };
}

const pickShape = v.union(v.null(), v.object({ mapId: v.id('maps'), title: v.string(), author: v.string(), cleared: v.boolean(), coins: v.number() }));

/** Today's map and this week's challenge, and whether the player has cleared them. Open to guests. */
export const current = query({
  args: {},
  returns: v.object({ day: pickShape, week: pickShape }),
  handler: async (ctx) => {
    const me = await getAuthUserId(ctx), now = Date.now();
    const one = async (kind: PickKind) => {
      const key = pickKey(kind, now), id = await pickOf(ctx, key), m = id && (await ctx.db.get(id));
      if (!m) return null;
      const cleared = !!me && !!(await ctx.db.query('pickClears').withIndex('by_key_user', (q) => q.eq('key', key).eq('userId', me as Id<'users'>)).first());
      return { mapId: m._id, title: m.title, author: (await ctx.db.get(m.ownerId))?.nickname ?? '(탈퇴)', cleared, coins: PICK_COINS[kind] };
    };
    return { day: await one('day'), week: await one('week') };
  },
});
