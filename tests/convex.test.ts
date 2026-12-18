// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../convex/_generated/api';
import schema from '../convex/schema';
import { Bot } from '../src/bot';
import { Game } from '../src/game';
import { PRACTICE, serializeMap } from '../src/maps';
import { pauseAllowanceMs, Recorder, releasedSeeds, SIM_VERSION, verifyReplay } from '../src/replay';
import { achievementReward, WELCOME_COINS } from '../src/achievements';
import { costumeById } from '../src/shop';
import { dailyMissions, dayKey, streakReward } from '../src/daily';
import { STEP } from '../src/physics';
import { share } from './share';

// Real sign-in is in auth.test.ts. Here the caller's identity names the user row directly, without password
// hashing for every player; everything after that is the real code.
vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<object>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity(): Promise<{ subject: string } | null> } }) => (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('../convex/**/*.{ts,js}');
const NOW = Date.UTC(2026, 10, 25, 3); // a Wednesday

async function setup() {
  const t = convexTest(schema, modules);
  const player = async (nickname: string) => {
    const id = await t.run((ctx) => ctx.db.insert('users', { nickname, nickKey: nickname }));
    return { id, as: t.withIdentity({ subject: id }), t };
  };
  return { t, player, a: await player('에이'), b: await player('비이') };
}
/** A real run: someone who plays a while, then lets go. */
function play(seed: number | readonly number[], seconds: number) {
  const g = new Game(typeof seed === 'number' ? seed : (k) => seed[k] ?? null), bot = new Bot(), rec = new Recorder();
  while (!g.dead) {
    const j = g.time < seconds ? bot.next(g) : { pressed: false, held: false };
    rec.add(j);
    g.step(j);
    g.drain();
  }
  return { text: rec.text(), score: g.score, coins: g.coins, ms: rec.steps * STEP * 1000 };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

type Player = Awaited<ReturnType<typeof setup>>['a'];
/** Starts a run; `seed` is the whole city the server holds for it, as a player would get it stretch by stretch. */
const start = async (p: Player) => {
  const issued = await p.as.mutation(api.ranking.start, { version: SIM_VERSION });
  const run = await p.t.run((ctx) => ctx.db.get(issued.runId));
  return { ...issued, first: issued.seed, seed: run!.seeds! };
};

describe('accounts', () => {
  it('guests can look but not act', async () => {
    const { t } = await setup();
    expect(await t.query(api.users.me)).toBeNull();
    expect(await t.query(api.ranking.board, { week: '2026-11-23' })).toEqual({ top: [], mine: null });
    await expect(t.mutation(api.ranking.start, { version: SIM_VERSION })).rejects.toThrow('로그인');
    await expect(t.mutation(api.users.setNickname, { nickname: '손님입니다' })).rejects.toThrow('로그인');
    await expect(t.mutation(api.maps.shareStart, { json: serializeMap(PRACTICE), version: SIM_VERSION })).rejects.toThrow('로그인');
  });
});

describe('ranked runs', () => {
  it('keeps the week’s board across releases, and takes a run begun before one', async () => {
    const { t, a } = await setup();
    await t.run((ctx) => ctx.db.insert('scores', { week: '2026-11-23', version: SIM_VERSION, release: 'initial', userId: a.id, score: 100000, distance: 1000, achievedAt: NOW }));
    const before = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    const old = await start(a), run = play(old.seed, 5);
    await t.mutation(internal.ranking.activateRelease, { id: 'new-release', builtAt: NOW });
    expect(await a.as.query(api.ranking.board, { week: '2026-11-23' })).toEqual(before);
    vi.setSystemTime(NOW + run.ms + 1000);
    expect(await a.as.action(api.ranking.finish, { runId: old.runId, replay: run.text })).toMatchObject({ score: run.score, best: false });
    // An older deployment answering late doesn't replace the newer one.
    expect(await t.mutation(internal.ranking.activateRelease, { id: 'stale-release', builtAt: NOW - 1000 })).toEqual({ id: 'new-release', builtAt: NOW });
  });
  it('starts one week afresh when the operator asks, keeping the rows and later records', async () => {
    const { t, a } = await setup();
    await t.run((ctx) => ctx.db.insert('scores', { week: '2026-11-23', userId: a.id, score: 100000, distance: 1000, achievedAt: NOW }));
    const before = await start(a);
    vi.setSystemTime(NOW + 1000);
    await expect(t.mutation(internal.ranking.resetCurrentWeek, { week: '2026-11-16' })).rejects.toThrow('이번 주');
    expect(await t.mutation(internal.ranking.resetCurrentWeek, { week: '2026-11-23' })).toEqual({ week: '2026-11-23', resetAt: NOW + 1000, applied: true });
    expect(await a.as.query(api.ranking.board, { week: '2026-11-23' })).toEqual({ top: [], mine: null });
    await expect(a.as.action(api.ranking.finish, { runId: before.runId, replay: play(before.seed, 3).text })).rejects.toThrow('새로 시작');
    const { runId, seed } = await start(a), run = play(seed, 5);
    vi.setSystemTime(NOW + run.ms + 3000);
    expect(await a.as.action(api.ranking.finish, { runId, replay: run.text })).toMatchObject({ score: run.score, best: true });
    // A later release, and asking again, change nothing.
    await t.mutation(internal.ranking.activateRelease, { id: 'new-release', builtAt: NOW + 2000 });
    expect(await t.mutation(internal.ranking.resetCurrentWeek, { week: '2026-11-23' })).toEqual({ week: '2026-11-23', resetAt: NOW + 1000, applied: false });
    const board = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(board.top.map((r) => r.score)).toEqual([run.score]);
    expect(board.mine).toMatchObject({ rank: 1, score: run.score });
    expect(await t.run((ctx) => ctx.db.query('scores').collect())).toHaveLength(2);
  });
  it('counts a verified run toward achievements once, best or not', async () => {
    const { t, a } = await setup();
    const { runId, seed } = await start(a), run = play(seed, 5);
    vi.setSystemTime(NOW + run.ms + 3000);
    await a.as.action(api.ranking.finish, { runId, replay: run.text });
    // A second settle of the same run changes nothing.
    const stats = { score: 999999, distance: 1, slides: 1, stomps: 1, maxCombo: 1, perfects: 1 };
    expect(await t.mutation(internal.ranking.settle, { runId, result: { score: 999999, distance: 1, stats } })).toMatchObject({ best: false });
    const rows = await t.run((ctx) => ctx.db.query('achievementProgress').collect());
    expect(rows.map((r) => [r.runs, r.maxScore])).toEqual([[1, run.score]]);
  });
  it('takes its release only from the canonical production manifest, never from player arguments', async () => {
    const { t } = await setup();
    const id = `abcdef123456-${NOW.toString(36)}`;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ id })));
    vi.stubGlobal('fetch', fetcher);
    expect(await t.action(api.ranking.syncRelease, {})).toEqual({ id, builtAt: NOW });
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://apt-jump-wine.vercel.app/version.json');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"bad"}')));
    await expect(t.action(api.ranking.syncRelease, {})).rejects.toThrow('버전 정보');
  });
  it('saves a new record on the release the page synced first, and the weekly board shows it at once', async () => {
    const { a, b } = await setup();
    // The page's order: take up the production release, then ask for a run.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: `b1dc2b850c8e-${NOW.toString(36)}` }))));
    await a.as.action(api.ranking.syncRelease, {});
    const first = await start(a);
    const one = play(first.seed, 10);
    vi.setSystemTime(NOW + one.ms + 1000);
    expect(await a.as.action(api.ranking.finish, { runId: first.runId, replay: one.text })).toMatchObject({ score: one.score, best: true });
    expect((await b.as.query(api.ranking.board, { week: '2026-11-23' })).top).toEqual([{ rank: 1, nickname: '에이', title: null, badge: null, score: one.score, distance: expect.any(Number), mine: false }]);
    // Syncing again changes nothing; a better run replaces the record on the same board.
    await a.as.action(api.ranking.syncRelease, {});
    const second = await start(a);
    const two = play(second.seed, 40);
    expect(two.score).toBeGreaterThan(one.score);
    vi.setSystemTime(NOW + one.ms + two.ms + 2000);
    expect(await a.as.action(api.ranking.finish, { runId: second.runId, replay: two.text })).toMatchObject({ score: two.score, best: true });
    const board = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(board.top).toEqual([{ rank: 1, nickname: '에이', title: null, badge: null, score: two.score, distance: expect.any(Number), mine: true }]);
    expect(board.mine).toMatchObject({ rank: 1, score: two.score });
  });
  it('score what the replay really did', async () => {
    const { a } = await setup();
    const { runId, seed } = await start(a);
    const run = play(seed, 20);
    vi.setSystemTime(NOW + run.ms + 1000);
    expect(await a.as.action(api.ranking.finish, { runId, replay: run.text })).toMatchObject({ score: run.score, best: true });
    const board = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(board.top).toEqual([{ rank: 1, nickname: '에이', title: null, badge: null, score: run.score, distance: expect.any(Number), mine: true }]);
    expect(board.mine).toMatchObject({ rank: 1, score: run.score });
  });
  it('count once, only for their player', async () => {
    const { a, b, t } = await setup();
    const { runId, seed } = await start(a);
    const run = play(seed, 5);
    vi.setSystemTime(NOW + run.ms + 1000);
    await expect(t.action(api.ranking.finish, { runId, replay: run.text })).rejects.toThrow('로그인');
    await expect(b.as.action(api.ranking.finish, { runId, replay: run.text })).rejects.toThrow('찾을 수 없');
    await a.as.action(api.ranking.finish, { runId, replay: run.text });
    await expect(a.as.action(api.ranking.finish, { runId, replay: run.text })).rejects.toThrow('이미 제출');
  });
  it('a forged run burns its ticket and leaves no score', async () => {
    const { a } = await setup();
    const { runId, seed } = await start(a);
    const run = play(seed, 5);
    vi.setSystemTime(NOW + run.ms + 1000);
    // Cut off while still running: unfinished whatever the city.
    await expect(a.as.action(api.ranking.finish, { runId, replay: 'A9' })).rejects.toThrow('확인되지 않는');
    await expect(a.as.action(api.ranking.finish, { runId, replay: play(seed, 5).text })).rejects.toThrow('이미 제출');
    expect((await a.as.query(api.ranking.board, { week: '2026-11-23' })).top).toEqual([]);
  });
  it('hands the city out stretch by stretch, and refuses a run stopped far longer than it lasted', async () => {
    const { a } = await setup();
    const r = await start(a);
    expect(r.seeds).toEqual(r.seed.slice(0, releasedSeeds(0)));
    vi.setSystemTime(NOW + 30_000);
    expect(await a.as.mutation(api.ranking.seeds, { runId: r.runId })).toEqual(r.seed.slice(0, releasedSeeds(30_000)));
    expect(releasedSeeds(30_000)).toBeGreaterThan(r.seeds.length);
    const run = play(r.seed, 5);
    vi.setSystemTime(NOW + run.ms + pauseAllowanceMs(run.ms) + 10_000);
    await expect(a.as.action(api.ranking.finish, { runId: r.runId, replay: run.text })).rejects.toThrow('일시정지');
  });
  it('inputs from another city earn only what they do in this one', async () => {
    const { a } = await setup();
    const { runId, seed } = await start(a);
    const other = play(seed.map((s) => s + 1), 20);
    const verdict = verifyReplay(seed, other.text);
    vi.setSystemTime(NOW + other.ms + 1000);
    const sent = a.as.action(api.ranking.finish, { runId, replay: other.text });
    if (verdict.ok) expect((await sent).score).toBe(verdict.score);
    else await expect(sent).rejects.toThrow('확인되지 않는');
  });
  it('refuse a run handed in sooner than it takes to play', async () => {
    const { a } = await setup();
    const { runId, seed } = await start(a);
    const run = play(seed, 40);
    vi.setSystemTime(NOW + run.ms / 2);
    await expect(a.as.action(api.ranking.finish, { runId, replay: run.text })).rejects.toThrow('확인되지 않는');
  });
  it('refuse old runs, replaced runs and old versions', async () => {
    const { a } = await setup();
    const one = await start(a);
    const two = await start(a);
    const r1 = play(one.seed, 3), r2 = play(two.seed, 3);
    vi.setSystemTime(NOW + 60_000);
    await expect(a.as.action(api.ranking.finish, { runId: one.runId, replay: r1.text })).rejects.toThrow('무효');
    vi.setSystemTime(NOW + 3 * 3_600_000);
    await expect(a.as.action(api.ranking.finish, { runId: two.runId, replay: r2.text })).rejects.toThrow('오래된');
    await expect(a.as.mutation(api.ranking.start, { version: SIM_VERSION + 1 })).rejects.toThrow('새로고침');
  });
  it('may start again and again; only the newest run stays open', async () => {
    const { a, t } = await setup();
    for (let i = 0; i < 80; i++) await start(a);
    const open = await t.run((ctx) => ctx.db.query('runs').filter((q) => q.eq(q.field('status'), 'open')).collect());
    expect(open).toHaveLength(1);
  });
  it('a worse run never replaces a better one; a new week starts empty and keeps the old', async () => {
    const { a } = await setup();
    let now = NOW;
    const go = async (seconds: number) => {
      const { runId, seed } = await start(a);
      const run = play(seed, seconds);
      now += run.ms + 1000;
      vi.setSystemTime(now);
      return { ...(await a.as.action(api.ranking.finish, { runId, replay: run.text })), ms: run.ms };
    };
    const good = await go(40);
    const poor = await go(1);
    expect(poor.best).toBe(false);
    now = Date.UTC(2026, 10, 29, 15); // Monday 00:00 in Korea
    vi.setSystemTime(now);
    expect((await a.as.query(api.ranking.board, { week: '2026-11-30' })).top).toEqual([]);
    const next = await go(2);
    expect(next.best).toBe(true);
    expect((await a.as.query(api.ranking.board, { week: '2026-11-30' })).mine!.score).toBe(next.score);
    expect((await a.as.query(api.ranking.board, { week: '2026-11-23' })).mine!.score).toBe(good.score);
  });
  it('shows each player once, by their best of any version or release, and deletes no row', async () => {
    const { t, a, b } = await setup();
    const c = await t.run((ctx) => ctx.db.insert('users', { nickname: '씨이', nickKey: '씨이' }));
    await t.run(async (ctx) => {
      const add = (userId: typeof c, score: number, extra: { version?: number; release?: string }, week = '2026-11-23') =>
        ctx.db.insert('scores', { week, userId, score, distance: 1, achievedAt: NOW, ...extra });
      await add(a.id, 2, {});
      await add(a.id, 3, { version: SIM_VERSION - 1, release: 'initial' });
      await add(a.id, 1, { version: SIM_VERSION, release: 'new-release' });
      await add(b.id, 3, { release: 'other' });
      await add(c, 1, { version: 1 });
      await add(c, 1e9, {}, '2026-11-16');
    });
    const board = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(board.top.map((r) => [r.rank, r.score])).toEqual([[1, 3], [1, 3], [3, 1]]);
    expect(board.mine).toMatchObject({ rank: 1, score: 3 });
    // A better run raises the player's highest row only.
    const { runId, seed } = await start(a);
    const run = play(seed, 20);
    expect(run.score).toBeGreaterThan(3);
    vi.setSystemTime(NOW + run.ms + 1000);
    expect(await a.as.action(api.ranking.finish, { runId, replay: run.text })).toMatchObject({ score: run.score, best: true });
    const after = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(after.top.map((r) => [r.rank, r.score, r.mine])).toEqual([[1, run.score, true], [2, 3, false], [3, 1, false]]);
    const rows = await t.run((ctx) => ctx.db.query('scores').collect());
    expect(rows).toHaveLength(6);
    expect(rows.filter((r) => r.userId === a.id).map((r) => r.score).sort((x, y) => x - y)).toEqual([1, 2, run.score]);
    expect((await a.as.query(api.ranking.board, { week: '2026-11-16' })).top).toHaveLength(1);
    expect((await a.as.query(api.ranking.board, { week: '2026-11-30' })).top).toEqual([]);
  });
  it('a run begun under other rules can’t be handed in, and says why', async () => {
    const { t, a } = await setup();
    const { runId, seed } = await start(a);
    await t.run((ctx) => ctx.db.patch(runId, { version: SIM_VERSION - 1 }));
    const run = play(seed, 3);
    vi.setSystemTime(NOW + run.ms + 1000);
    await expect(a.as.action(api.ranking.finish, { runId, replay: run.text })).rejects.toThrow('게임 규칙이 업데이트');
    expect((await a.as.query(api.ranking.board, { week: '2026-11-23' })).top).toEqual([]);
  });
  it('the board shows fifty, best first, and where the caller stands below them', async () => {
    const { t, a } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        const userId = await ctx.db.insert('users', { nickname: `p${i}`, nickKey: `p${i}` });
        await ctx.db.insert('scores', { week: '2026-11-23', version: SIM_VERSION, release: 'initial', userId, score: 1000 + i, distance: 1, achievedAt: NOW });
      }
      await ctx.db.insert('scores', { week: '2026-11-23', version: SIM_VERSION, release: 'initial', userId: a.id, score: 5, distance: 1, achievedAt: NOW });
    });
    const { top, mine } = await a.as.query(api.ranking.board, { week: '2026-11-23' });
    expect(top).toHaveLength(50);
    expect(top[0]).toMatchObject({ rank: 1, score: 1059 });
    expect(top.every((r, i) => i === 0 || r.score < top[i - 1]!.score)).toBe(true);
    expect(mine).toMatchObject({ rank: 61, score: 5 });
  });
});

describe('shared maps', () => {
  const page = { numItems: 10, cursor: null };
  it('are published by players and read by anyone', async () => {
    const { t, a } = await setup();
    const id = await share(a.as, PRACTICE);
    const list = await t.query(api.maps.list, { paginationOpts: page, order: 'new' });
    expect(list.page).toEqual([expect.objectContaining({ id, title: '연습 옥상', segments: PRACTICE.segments.length, mine: false, author: '에이', best: null, bestBy: null, bestTied: 0, likes: 0 })]);
    expect(JSON.parse((await t.query(api.maps.get, { id }))!)).toEqual(PRACTICE);
    expect((await a.as.query(api.maps.list, { paginationOpts: page, order: 'new' })).page[0]!.mine).toBe(true);
  });
  it('can be changed or removed only by their owner', async () => {
    const { t, a, b } = await setup();
    const id = await share(a.as, PRACTICE);
    const changed = { ...PRACTICE, title: '바꾼 이름', pace: { ...PRACTICE.pace, base: PRACTICE.pace.base + 1 } };
    vi.setSystemTime(Date.now() + 10_000);
    await expect(b.as.mutation(api.maps.shareStart, { json: serializeMap(changed), mapId: id, version: SIM_VERSION })).rejects.toThrow('내가 올린');
    await expect(b.as.mutation(api.maps.remove, { id })).rejects.toThrow('내가 올린');
    await expect(t.mutation(api.maps.remove, { id })).rejects.toThrow('로그인');
    // The hint: the owner's alone, two lines at most, shown on the card; empty takes it away.
    await expect(b.as.mutation(api.maps.setHint, { id, hint: '몰래' })).rejects.toThrow('내가 올린');
    expect(await a.as.mutation(api.maps.setHint, { id, hint: ' 첫 줄 \n\n둘째 줄\n셋째 줄' })).toBe('첫 줄\n둘째 줄');
    expect((await t.query(api.maps.list, { paginationOpts: page, order: 'new' })).page[0]!.hint).toBe('첫 줄\n둘째 줄');
    expect(await a.as.mutation(api.maps.setHint, { id, hint: '  ' })).toBe('');
    expect((await t.query(api.maps.list, { paginationOpts: page, order: 'new' })).page[0]!.hint).toBeUndefined();
    expect(await share(a.as, changed, id)).toBe(id);
    expect(JSON.parse((await t.query(api.maps.get, { id }))!).title).toBe('바꾼 이름');
    // Liked (once played) and reported by another player; the maker can do neither.
    await expect(b.as.mutation(api.maps.like, { id })).rejects.toThrow('플레이한 맵');
    await b.as.mutation(api.maptimes.start, { mapId: id, version: SIM_VERSION });
    expect(await b.as.mutation(api.maps.like, { id })).toEqual({ liked: true, likes: 1 });
    // The heart gives the maker their first received-heart goal, and the giver their first sent one, at once.
    const got = await t.run(async (ctx) => (await ctx.db.query('achievementUnlocks').collect()).map((u) => [u.userId, u.achievementId]));
    expect(got).toEqual(expect.arrayContaining([[a.id, 'hearts-1'], [b.id, 'given-1']]));
    expect(await t.query(api.maps.leaders, { by: 'hearts' })).toMatchObject({ top: [{ rank: 1, firsts: 1 }] });
    expect(await t.query(api.maps.leaders, { by: 'heartsWeek' })).toMatchObject({ top: [{ rank: 1, firsts: 1 }] });
    // The maker hears of it at the bell (with the goal and title it gave); a second heart there joins the same line.
    const bell = await a.as.query(api.notifications.list, {});
    expect(bell.items.find((n) => n.kind === 'heart')?.text).toBe('비이님이 「바꾼 이름」에 하트를 눌렀어요');
    expect(bell.unread).toBe(3);
    await b.as.mutation(api.maps.like, { id });
    await b.as.mutation(api.maps.like, { id });
    const again = await a.as.query(api.notifications.list, {});
    expect(again.items.filter((n) => n.kind === 'heart').map((n) => n.text)).toEqual(['「바꾼 이름」에 하트 2개가 새로 왔어요 (최근 비이님)']);
    expect(again.unread).toBe(3);
    await a.as.mutation(api.notifications.markRead, {});
    expect((await a.as.query(api.notifications.list, {})).unread).toBe(0);
    await expect(a.as.mutation(api.maps.like, { id })).rejects.toThrow('내가 올린');
    await b.as.mutation(api.maps.report, { id, reason: 'name' });
    await b.as.mutation(api.maps.report, { id, reason: 'other' });
    expect(await b.as.query(api.maps.social, { id })).toEqual({ likes: 1, liked: true, reported: true, mine: false, played: true });
    expect((await t.run((ctx) => ctx.db.get(id)))!.reports).toBe(1);
    await a.as.mutation(api.maps.remove, { id });
    expect(await t.query(api.maps.get, { id })).toBeNull();
    // Only the content that was replaced stays, for the times made on it; likes and reports go with the map.
    expect(await t.run((ctx) => ctx.db.query('mapBodies').collect())).toHaveLength(1);
    expect(await t.run(async (ctx) => [...await ctx.db.query('mapLikes').collect(), ...await ctx.db.query('mapReports').collect(), ...await ctx.db.query('mapPlays').collect()])).toEqual([]);
    // Its hearts leave the boards with it.
    for (const by of ['hearts', 'heartsWeek'] as const) expect((await t.query(api.maps.leaders, { by })).top).toEqual([]);
  });
  it('must be valid, playable and small', async () => {
    const { a } = await setup();
    const broken = structuredClone(PRACTICE);
    broken.segments.at(-1)!.road = true;
    for (const json of ['{', '[]', serializeMap(broken), ' '.repeat(70_000), serializeMap({ ...PRACTICE, title: '' })])
      await expect(a.as.mutation(api.maps.shareStart, { json, version: SIM_VERSION })).rejects.toThrow();
    const { json } = await a.as.mutation(api.maps.shareStart, { json: JSON.stringify({ ...PRACTICE, extra: '<script>' }), version: SIM_VERSION });
    expect(json).not.toContain('script');
  });
  it('come in small pages, in either order, up to a limit per player', async () => {
    const { t, a } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 20; i++) {
        const bodyId = await ctx.db.insert('mapBodies', { json: serializeMap({ ...PRACTICE, title: `맵 ${i}` }) });
        await ctx.db.insert('maps', { ownerId: a.id, title: `맵 ${i}`, segments: 1, bodyId, updatedAt: NOW + i * 10_000 });
      }
    });
    vi.setSystemTime(NOW + 300_000);
    await expect(a.as.mutation(api.maps.shareStart, { json: serializeMap(PRACTICE), version: SIM_VERSION })).rejects.toThrow('20개까지');
    const huge = await t.query(api.maps.list, { paginationOpts: { numItems: 9999, cursor: null }, order: 'new' });
    expect(huge.page.length).toBeLessThanOrEqual(20);
    const first = await t.query(api.maps.list, { paginationOpts: { numItems: 5, cursor: null }, order: 'new' });
    expect(first.page.map((m) => m.title)).toEqual(['맵 19', '맵 18', '맵 17', '맵 16', '맵 15']);
    const second = await t.query(api.maps.list, { paginationOpts: { numItems: 5, cursor: first.continueCursor }, order: 'new' });
    expect(second.page[0]!.title).toBe('맵 14');
    expect((await t.query(api.maps.list, { paginationOpts: page, order: 'old' })).page[0]!.title).toBe('맵 0');
  });
});

describe('shop', () => {
  it('pays a verified run its coins, sells only what is affordable and not owned, and wears only what is owned', async () => {
    const { t, a } = await setup();
    expect(await a.as.query(api.shop.mine, {})).toEqual({ coins: 0, owned: ['courier', 'fx-none', 'nm-none'], costume: 'courier', effect: 'fx-none', deco: 'nm-none' });
    const r = await start(a), run = play(r.seed, 20);
    vi.setSystemTime(NOW + run.ms + 1000);
    expect(run.coins).toBeGreaterThan(0);
    expect(await a.as.action(api.ranking.finish, { runId: r.runId, replay: run.text })).toMatchObject({ coins: run.coins });
    // The run's coins, and the reward of every achievement the run earned.
    const earned = (await a.as.query(api.achievements.catalog, {})).achievements.filter((x) => x.unlocked).map((x) => x.id);
    expect(earned.length).toBeGreaterThan(0);
    expect((await a.as.query(api.shop.mine, {}))!.coins).toBe(run.coins + earned.reduce((n, id) => n + achievementReward(id), 0));
    // An earned achievement can be worn as a badge by the title; one not earned can't.
    await expect(a.as.mutation(api.achievements.equipBadge, { achievementId: 'score-500000' })).rejects.toThrow('아직');
    await a.as.mutation(api.achievements.equipBadge, { achievementId: earned[0]! });
    expect((await a.as.query(api.ranking.board, { week: '2026-11-23' })).top[0]).toMatchObject({ badge: earned[0] });
    await expect(a.as.mutation(api.shop.buy, { id: 'gold' })).rejects.toThrow('코인이 모자라요');
    await expect(a.as.mutation(api.shop.wear, { id: 'neon' })).rejects.toThrow('가지고 있지 않은');
    const neon = costumeById('neon').price;
    await t.run((ctx) => ctx.db.patch(a.id, { coins: neon + 1000 }));
    expect(await a.as.mutation(api.shop.buy, { id: 'neon' })).toEqual({ coins: 1000, owned: ['courier', 'fx-none', 'nm-none', 'neon'], costume: 'neon', effect: 'fx-none', deco: 'nm-none' });
    await expect(a.as.mutation(api.shop.buy, { id: 'neon' })).rejects.toThrow('이미');
    await expect(a.as.mutation(api.shop.buy, { id: 'nothing' })).rejects.toThrow('없는 상품');
    expect(await a.as.mutation(api.shop.wear, { id: 'courier' })).toMatchObject({ costume: 'courier', coins: 1000 });
    // An effect and a name decoration are bought and worn the same way, each in its own place; the costume stays.
    await t.run((ctx) => ctx.db.patch(a.id, { coins: 100_000 }));
    expect(await a.as.mutation(api.shop.buy, { id: 'fx-steps' })).toMatchObject({ costume: 'courier', effect: 'fx-steps', coins: 95_000 });
    expect(await a.as.mutation(api.shop.buy, { id: 'nm-gold' })).toMatchObject({ effect: 'fx-steps', deco: 'nm-gold', coins: 85_000 });
    await expect(a.as.mutation(api.shop.wear, { id: 'nm-rainbow' })).rejects.toThrow('가지고 있지 않은');
    expect(await a.as.mutation(api.shop.wear, { id: 'fx-none' })).toMatchObject({ effect: 'fx-none', deco: 'nm-gold' });
    // The decoration shows on the board, and the profile has all of it.
    expect((await t.query(api.ranking.board, { week: '2026-11-23' })).top[0]).toMatchObject({ deco: 'nm-gold' });
    const card = await t.query(api.profiles.of, { nickname: (await t.run((ctx) => ctx.db.get(a.id)))!.nickname! });
    expect(card).toMatchObject({ costume: 'courier', effect: 'fx-none', deco: 'nm-gold', badge: earned[0], mine: false, maps: [] });
    expect(card!.best.rank).toBe(card!.week!.rank);
    expect(card!.best.score).toBeGreaterThan(0);
    expect(card!.runs).toBeGreaterThan(0);
    expect(card!.titles).toBeGreaterThanOrEqual(0);
    expect(card!.week!.rank).toBe(1);
    expect(await t.query(api.profiles.of, { nickname: '없는사람' })).toBeNull();
  });
  it('pays older accounts their welcome coins and the rewards of achievements already earned, once', async () => {
    const { t, a } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert('achievementUnlocks', { userId: a.id, achievementId: 'first-run' });
      await ctx.db.insert('achievementUnlocks', { userId: a.id, achievementId: 'perfects-750' });
    });
    const owed = WELCOME_COINS + achievementReward('first-run') + achievementReward('perfects-750');
    expect(await t.mutation(internal.shop.backfill, {})).toMatchObject({ rewards: 2 });
    expect((await a.as.query(api.shop.mine, {}))!.coins).toBe(owed);
    expect(await t.mutation(internal.shop.backfill, {})).toEqual({ welcomed: 0, rewards: 0, coins: 0 });
    expect((await a.as.query(api.shop.mine, {}))!.coins).toBe(owed);
  });
  it('pays attendance once a day, more for each day in a row, from one again after a gap', async () => {
    const { a } = await setup();
    const coins = async () => (await a.as.query(api.shop.mine, {}))!.coins;
    const before = await coins();
    expect(await a.as.mutation(api.daily.checkIn, {})).toEqual({ streak: 1, reward: streakReward(1) });
    await expect(a.as.mutation(api.daily.checkIn, {})).rejects.toThrow('이미');
    vi.setSystemTime(NOW + 86_400_000);
    expect(await a.as.mutation(api.daily.checkIn, {})).toEqual({ streak: 2, reward: streakReward(2) });
    vi.setSystemTime(NOW + 3 * 86_400_000);
    expect(await a.as.query(api.daily.mine, {})).toMatchObject({ checkedIn: false, streak: 1 });
    expect(await a.as.mutation(api.daily.checkIn, {})).toEqual({ streak: 1, reward: streakReward(1) });
    expect(await coins()).toBe(before + 2 * streakReward(1) + streakReward(2));
  });
  it('adds verified runs to the day\'s missions', async () => {
    const { a } = await setup();
    const r = await start(a), run = play(r.seed, 20);
    vi.setSystemTime(NOW + run.ms + 1000);
    const done = await a.as.action(api.ranking.finish, { runId: r.runId, replay: run.text });
    const today = await a.as.query(api.daily.mine, {});
    const expected: Record<string, number> = { runs: 1, coins: run.coins, bestScore: run.score };
    for (const [m, plan] of today!.missions.map((m, i) => [m, dailyMissions(dayKey(Date.now()))[i]!] as const)) {
      if (plan.stat in expected) expect(m.progress).toBe(Math.min(m.goal, expected[plan.stat]!));
      expect(m.done).toBe(done.daily.some((d) => d.text === m.text));
    }
  });
});

describe('weekly rewards', () => {
  it('pay a finished week once: its top three, ties sharing, and everyone who ran often', async () => {
    const { t, player, a, b } = await setup();
    const c = await player('씨이'), d = await player('디이');
    const week = '2026-11-16';
    const score = (userId: typeof a.id, s: number) => t.run((ctx) => ctx.db.insert('scores', { week, userId, score: s, distance: 1000, achievedAt: Date.parse(week) + 3_600_000 }));
    await score(a.id, 9000); await score(b.id, 7000); await score(c.id, 7000); await score(d.id, 100);
    // d ran often that week; a ran a little.
    for (const [userId, runs] of [[d.id, 6], [d.id, 5], [a.id, 3]] as const) {
      const day = runs === 5 ? '2026-11-18' : '2026-11-17';
      await t.run((ctx) => ctx.db.insert('dailyProgress', { userId, day, runs, distance: 0, perfects: 0, stomps: 0, slides: 0, coins: 0, bestScore: 0, paid: [] }));
    }
    // c's map was the week's most started, and b holds its first place.
    await t.run(async (ctx) => {
      const bodyId = await ctx.db.insert('mapBodies', { json: serializeMap(PRACTICE) });
      const mapId = await ctx.db.insert('maps', { ownerId: c.id, title: '씨 맵', segments: 1, bodyId, updatedAt: NOW, holderId: b.id });
      await ctx.db.insert('mapWeeks', { week, mapId, starts: 5 });
    });
    await t.mutation(internal.maps.rebuildStats, {});
    const coins = async (p: typeof a) => (await p.as.query(api.shop.mine, {}))!.coins;
    const before = await Promise.all([a, b, c, d].map(coins));
    await t.mutation(internal.rewards.payLastWeek, { week });
    await t.mutation(internal.rewards.payLastWeek, { week }); // a second run pays nothing more
    await expect(t.mutation(internal.rewards.payLastWeek, { week: '2026-11-23' })).rejects.toThrow(); // under way
    const after = await Promise.all([a, b, c, d].map(coins));
    // An honour pays its achievement's coins on top: a won the week, c made its most started map, b holds most firsts;
    // the first three of the week are on its podium, and b is among the first three of the user maps too.
    const honor = achievementReward('honor-champion');
    expect(after.map((x, i) => x - before[i]!)).toEqual([5000 + 2 * honor, 3000 + 3 * honor, 3000 + 3000 + 2 * honor, 300]);
    expect(await a.as.query(api.rewards.unseen, {})).toMatchObject([{ honors: ['honor-champion', 'honor-podium'] }]);
    expect(await b.as.query(api.rewards.unseen, {})).toEqual([{ week, rank: 2, steady: false, coins: 3000, maker: null, hearts: null, honors: ['honor-podium', 'honor-conqueror', 'honor-hunter'] }]);
    expect(await c.as.query(api.rewards.unseen, {})).toEqual([{ week, rank: 2, steady: false, coins: 6000, maker: 1, hearts: null, honors: ['honor-podium', 'honor-maker'] }]);
    // The bell tells each of them: the coins, and every honour as a goal and a title.
    const bell = await c.as.query(api.notifications.list, {});
    expect(bell.unread).toBe(5);
    expect(bell.items.map((n) => n.kind).sort()).toEqual(['achievement', 'achievement', 'title', 'title', 'week']);
    await b.as.mutation(api.rewards.markSeen, {});
    expect(await b.as.query(api.rewards.unseen, {})).toEqual([]);
    expect(await d.as.query(api.rewards.unseen, {})).toEqual([{ week, rank: null, steady: true, coins: 300, maker: null, hearts: null, honors: [] }]);
  });
});
