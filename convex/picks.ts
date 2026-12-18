import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { dayKey } from '../src/daily';
import { choosePick } from './signals';
import { weekKey } from '../src/week';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { addMaker } from './stats';
import { MAKER_POINTS } from '../src/maker';

/** Shop coins for clearing the map of the day, and the week's challenge, once each. */
export const PICK_COINS = { day: 300, week: 1500 } as const;
export type PickKind = keyof typeof PICK_COINS;
export const PICK_NAMES: Record<PickKind, string> = { day: '오늘의 맵', week: '이번 주 도전 맵' };
const DAY = 86_400_000;

export const pickKey = (kind: PickKind, now: number) => kind === 'day' ? `day:${dayKey(now)}` : `week:${weekKey(now)}`;

export async function pickOf(ctx: QueryCtx, key: string): Promise<Id<'maps'> | null> {
  return (await ctx.db.query('mapPicks').withIndex('by_key', (q) => q.eq('key', key)).first())?.mapId ?? null;
}

/** Maps and makers chosen lately, for the kind: the map of the day's last 30 days (makers 7), the week's last 8 weeks. */
async function lately(ctx: MutationCtx, kind: PickKind, now: number): Promise<{ maps: Set<string>; makers: Set<string> }> {
  const maps = new Set<string>(), makers = new Set<string>();
  const n = kind === 'day' ? 30 : 8, step = kind === 'day' ? DAY : 7 * DAY, makerSpan = kind === 'day' ? 7 : 4;
  for (let i = 1; i <= n; i++) {
    const id = await pickOf(ctx, pickKey(kind, now - i * step));
    if (!id) continue;
    maps.add(id);
    const m = i <= makerSpan ? await ctx.db.get(id) : null;
    if (m) makers.add(m.ownerId);
  }
  return { maps, makers };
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
      const recent = await lately(ctx, kind, now);
      const id = await choosePick(ctx, kind, now, recent.maps, recent.makers);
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
