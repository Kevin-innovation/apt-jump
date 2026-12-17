// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, internal } from '../convex/_generated/api';
import schema from '../convex/schema';
import { dayKey } from '../src/daily';
import { PRACTICE, serializeMap } from '../src/maps';
import { SIM_VERSION } from '../src/replay';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<object>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity(): Promise<{ subject: string } | null> } }) => (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('../convex/**/*.{ts,js}');
const NOW = Date.UTC(2026, 10, 25, 3);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

it('caps new maps a day, badges this week’s most started, and ranks players by maps they hold first on', async () => {
  const t = convexTest(schema, modules);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { nickname: '에이', nickKey: 'a', mapDay: dayKey(NOW), mapsToday: 3 }),
    await ctx.db.insert('users', { nickname: '비이', nickKey: 'b' }),
  ]);
  const json = serializeMap(PRACTICE);
  await expect(t.withIdentity({ subject: a }).mutation(api.maps.shareStart, { json, version: SIM_VERSION })).rejects.toThrow('하루 3개');
  // Another day, another three.
  vi.setSystemTime(NOW + 86_400_000);
  await expect(t.withIdentity({ subject: a }).mutation(api.maps.shareStart, { json, version: SIM_VERSION })).resolves.toBeDefined();

  const maps = await t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const bodyId = await ctx.db.insert('mapBodies', { json });
      const mapId = await ctx.db.insert('maps', { ownerId: a, title: `맵 ${i}`, segments: 1, bodyId, updatedAt: NOW });
      // b is first on two maps, a on one.
      await ctx.db.insert('mapTimes', { mapId, bodyId, userId: i < 2 ? b : a, timeMs: 1000, achievedAt: NOW + 5000 });
      ids.push(mapId);
    }
    return ids;
  });
  for (const [i, n] of [[0, 1], [1, 3], [2, 2]] as const) for (let k = 0; k < n; k++) await t.withIdentity({ subject: b }).mutation(api.maptimes.start, { mapId: maps[i]!, version: SIM_VERSION });
  const list = await t.query(api.maps.list, { order: 'popular', paginationOpts: { numItems: 10, cursor: null } });
  expect(list.page.map((m) => [m.title, m.weekStarts])).toEqual([['맵 1', 3], ['맵 2', 2], ['맵 0', 1]]);
  expect([list.bestIds, list.hotIds]).toEqual([[maps[1]], [maps[2], maps[0]]]);
  // A new week shows last week's until a map is started in it; then it counts afresh.
  vi.setSystemTime(NOW + 7 * 86_400_000);
  const popular = async () => (await t.query(api.maps.list, { order: 'popular', paginationOpts: { numItems: 10, cursor: null } })).page.map((m) => m.title);
  expect(await popular()).toEqual(['맵 1', '맵 2', '맵 0']);
  await t.withIdentity({ subject: b }).mutation(api.maptimes.start, { mapId: maps[0]!, version: SIM_VERSION });
  expect(await popular()).toEqual(['맵 0']);
  // The maker's own starts don't count.
  await t.withIdentity({ subject: a }).mutation(api.maptimes.start, { mapId: maps[2]!, version: SIM_VERSION });
  expect(await popular()).toEqual(['맵 0']);
  // Search by name or maker, and by difficulty.
  expect((await t.query(api.maps.find, { text: '맵 1' })).page.map((m) => m.title)).toEqual(['맵 1']);
  expect((await t.query(api.maps.find, { text: '에이' })).page).toHaveLength(3);
  expect((await t.query(api.maps.find, { text: '', tier: 'brutal' })).page).toEqual([]);
  // A page at a time: more is there to ask for.
  expect(await t.query(api.maps.find, { text: '', limit: 2 })).toMatchObject({ more: true, page: [{}, {}] });

  // Maps written straight to the database skip the counts the board keeps; the operator's rebuild adds them up.
  expect(await t.mutation(internal.maps.rebuildStats, {})).toMatchObject({ maps: 3 });
  const board = await t.withIdentity({ subject: a }).query(api.maps.leaders, {});
  expect(board.top.map((r) => [r.rank, r.nickname, r.firsts, r.mine])).toEqual([[1, '비이', 2, false], [2, '에이', 1, true]]);
  expect(board.mine).toEqual({ rank: 2, firsts: 1 });
});
