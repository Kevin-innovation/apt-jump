// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../convex/_generated/api';
import schema from '../convex/schema';
import { Bot } from '../src/bot';
import { Game } from '../src/game';
import { timeOf } from '../src/mapreplay';
import { buildCourse, PRACTICE, type GameMap } from '../src/maps';
import { Recorder, SIM_VERSION } from '../src/replay';
import { share } from './share';
import { refreshHolder } from '../convex/maps';
import { internal } from '../convex/_generated/api';

// Real sign-in is in auth.test.ts: here the caller's identity names the user row.
vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<object>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity(): Promise<{ subject: string } | null> } }) => (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('../convex/**/*.{ts,js}');
const NOW = Date.UTC(2026, 10, 25, 3);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

async function setup() {
  const t = convexTest(schema, modules);
  const player = async (nickname: string) => {
    const id = await t.run((ctx) => ctx.db.insert('users', { nickname, nickKey: nickname }));
    return { id, as: t.withIdentity({ subject: id }) };
  };
  const a = await player('에이'), b = await player('비이');
  const mapId = await share(a.as, PRACTICE);
  clock = Date.now();
  return { t, a, b, mapId, player };
}
/** The bot's run of a map, to wherever it ends. */
function play(map: GameMap) {
  const g = new Game(buildCourse(map)), bot = new Bot(), rec = new Recorder();
  while (!g.over && rec.steps < 100_000) { const j = bot.next(g); rec.add(j); g.step(j); g.drain(); }
  return { text: rec.text(), ms: timeOf(rec.steps), finished: g.finished };
}
const run = play(PRACTICE);
let clock = NOW;
const later = (ms: number) => vi.setSystemTime(clock += ms);
beforeEach(() => { clock = NOW; });

describe('map progress, hidden coins and stars', () => {
  it('keeps the furthest reach, pays a hidden coin and the stars once, and takes a finisher\'s vote', async () => {
    const t = convexTest(schema, modules);
    const player = async (nickname: string) => {
      const id = await t.run((ctx) => ctx.db.insert('users', { nickname, nickKey: nickname }));
      return { id, as: t.withIdentity({ subject: id }) };
    };
    const a = await player('에이'), b = await player('비이');
    const first = PRACTICE.segments[0]!;
    const map: GameMap = { ...PRACTICE, segments: [{ ...first, items: [...first.items, { t: 'secret', x: 30, y: 1 }] }, ...PRACTICE.segments.slice(1)] };
    const mapId = await share(a.as, map);
    const go = play(map);
    expect(go.finished).toBe(true);
    const start = () => b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION });
    const one = await start();
    expect(await b.as.mutation(api.maptimes.progress, { runId: one.runId, pct: 40.7 })).toEqual({ best: 40, attempts: 1, record: true });
    // A run reports once.
    expect((await b.as.mutation(api.maptimes.progress, { runId: one.runId, pct: 90 })).record).toBe(false);
    await expect(b.as.mutation(api.maps.rate, { mapId, stars: 5 })).rejects.toThrow('완주한');
    const two = await start();
    vi.setSystemTime(Date.now() + go.ms + 1000);
    expect(await b.as.action(api.maptimes.finish, { runId: two.runId, replay: go.text })).toMatchObject({ best: true, stars: 1, found: 1, paid: 100 });
    // A retry that names the content it holds isn't sent it again, and still counts and finishes.
    const three = await b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION, have: two.bodyId });
    expect(three.json).toBeNull();
    vi.setSystemTime(Date.now() + go.ms + 1000);
    expect(await b.as.action(api.maptimes.finish, { runId: three.runId, replay: go.text })).toMatchObject({ stars: 0, found: 0, paid: 0 });
    expect(await t.run((ctx) => ctx.db.get(b.id))).toMatchObject({ stars: 1, secretCoins: 1, coins: 100 });
    await expect(a.as.mutation(api.maps.rate, { mapId, stars: 5 })).rejects.toThrow('내 맵');
    expect(await b.as.mutation(api.maps.rate, { mapId, stars: 7 })).toEqual({ stars: 7, votes: 1 });
    expect(await b.as.mutation(api.maps.rate, { mapId, stars: 9 })).toEqual({ stars: 9, votes: 1 });
    const card = (await b.as.query(api.maps.list, { order: 'new', paginationOpts: { numItems: 10, cursor: null } })).page[0]!;
    expect(card).toMatchObject({ secrets: 1, votes: 1, my: { attempts: 3, best: 100, coins: 1, vote: 9 } });
  });
});

describe('map picks', () => {
  it('chooses today\'s map and the week\'s challenge, and pays a clear of each once', async () => {
    const { t, b, mapId } = await setup();
    await t.mutation(internal.picks.pickNow, {});
    expect(await b.as.query(api.picks.current, {})).toMatchObject({ day: { mapId, cleared: false, coins: 300 }, week: { mapId, coins: 1500 } });
    const clear = async () => {
      const { runId } = await b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION });
      later(run.ms + 1000);
      return b.as.action(api.maptimes.finish, { runId, replay: run.text });
    };
    expect(await clear()).toMatchObject({ picks: ['day', 'week'], paid: 1800 });
    expect(await clear()).toMatchObject({ picks: [], paid: 0 });
    expect((await b.as.query(api.picks.current, {})).day).toMatchObject({ cleared: true });
    // The maker: picked twice (+100 each) and two clears by someone else (+2 each), so 숙련 제작자, paid 500 + 1000.
    const { a } = { a: (await t.run((ctx) => ctx.db.query('maps').collect()))[0]!.ownerId };
    const row = await t.run((ctx) => ctx.db.query('makerStats').withIndex('by_user', (q) => q.eq('userId', a)).unique());
    expect(row).toMatchObject({ points: 204, grade: 2 });
    expect((await t.run((ctx) => ctx.db.get(a)))?.coins).toBe(1500);
  });
});

describe('map times', () => {
  it('saves a run that really finishes, once, and shows it by map', async () => {
    expect(run.finished).toBe(true);
    const { t, a, b, mapId, player } = await setup();
    await expect(t.mutation(api.maptimes.start, { mapId, version: SIM_VERSION })).rejects.toThrow('로그인');
    const { runId } = await b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION });
    later(run.ms + 1000);
    expect(await b.as.action(api.maptimes.finish, { runId, replay: run.text })).toMatchObject({ timeMs: run.ms, best: true });
    await expect(b.as.action(api.maptimes.finish, { runId, replay: run.text })).rejects.toThrow('이미 제출');
    expect((await b.as.query(api.maptimes.board, { mapId }))!.mine).toMatchObject({ rank: 1, timeMs: run.ms });
    expect((await t.query(api.maptimes.board, { mapId }))!.top).toMatchObject([{ rank: 1, nickname: '비이', timeMs: run.ms, mine: false }]);
    // The map keeps who holds its first place, and the firsts board counts it.
    expect((await t.run((ctx) => ctx.db.get(mapId)))!.holderId).toBe(b.id);
    expect((await t.query(api.maps.leaders, {})).top).toMatchObject([{ nickname: '비이', firsts: 1 }]);
    expect((await a.as.query(api.maps.list, { order: 'new', paginationOpts: { numItems: 10, cursor: null } })).page[0]).toMatchObject({ best: run.ms, bestTied: 1 });
    // Someone faster takes it: the board moves, and b hears who did.
    const c = await player('씨이');
    await t.run(async (ctx) => {
      const map = (await ctx.db.get(mapId))!;
      await ctx.db.insert('mapTimes', { mapId, bodyId: map.bodyId, userId: c.id, timeMs: run.ms - 100, achievedAt: Date.now() });
      await refreshHolder(ctx, mapId);
    });
    expect((await t.query(api.maps.leaders, {})).top).toMatchObject([{ nickname: '씨이', firsts: 1 }]);
    expect((await b.as.query(api.notifications.list, {})).items.map((n) => [n.kind, n.text])).toEqual([['first', '씨이님이 「연습 옥상」에서 내 1등을 가져갔어요']]);
  });

  it('refuses unfinished, too quick and suspended submissions', async () => {
    const { t, b, mapId } = await setup();
    const start = () => b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION });
    const one = await start();
    later(run.ms + 1000);
    await expect(b.as.action(api.maptimes.finish, { runId: one.runId, replay: 'A9' })).rejects.toThrow('확인되지 않는');
    const two = await start();
    later(Math.max(0, run.ms - 6000));
    await expect(b.as.action(api.maptimes.finish, { runId: two.runId, replay: run.text })).rejects.toThrow('확인되지 않는');
    const three = await start();
    later(run.ms + 1000);
    await t.run((ctx) => ctx.db.patch(b.id, { suspended: true }));
    await expect(b.as.action(api.maptimes.finish, { runId: three.runId, replay: run.text })).rejects.toThrow('정지된 계정');
    expect(await t.run((ctx) => ctx.db.query('mapTimes').collect())).toEqual([]);
  });

  it('keeps each map and each content of a map apart, deleting no time', async () => {
    const { t, a, b, mapId } = await setup();
    later(5000);
    const flat = structuredClone(PRACTICE);
    flat.title = '다른 맵';
    const other = await share(a.as, flat);
    clock = Date.now();
    const { runId } = await b.as.mutation(api.maptimes.start, { mapId, version: SIM_VERSION });
    // The map changes while the run is under way: the run still belongs to what was played.
    later(5000);
    const changed = structuredClone(PRACTICE);
    changed.pace.base += 1;
    await share(a.as, changed, mapId);
    clock = Date.now();
    later(run.ms + 1000);
    await b.as.action(api.maptimes.finish, { runId, replay: run.text });
    expect((await t.query(api.maptimes.board, { mapId }))!.top).toEqual([]);
    expect((await t.query(api.maptimes.board, { mapId: other }))!.top).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('mapTimes').collect())).toHaveLength(1);
  });
});
