// @vitest-environment edge-runtime
// The automatic curation: the score, the weekly 추천 with its turn-taking, the month's 명예 and the hall.
import { convexTest } from 'convex-test';
import { describe, expect, it } from 'vitest';
import { api, internal } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import schema from '../convex/schema';
import { AWARD_COINS, quality } from '../src/curation';

const modules = import.meta.glob('../convex/**/*.{ts,js}');
const base = { recent: 0, attempts: 0, likes: 0, clears: 1, reports: 0, ageDays: 30 };

describe('quality', () => {
  it('counts players, not runs, and pulls a few loud votes toward the middle', () => {
    expect(quality({ ...base, players: 1, attempts: 100, likes: 1 })).toBeLessThan(quality({ ...base, players: 20, attempts: 20, likes: 4 }));
    expect(quality({ ...base, players: 2, likes: 2 })).toBeLessThan(quality({ ...base, players: 40, likes: 20 }));
    expect(quality({ ...base, players: 20, likes: 5, reports: 2 })).toBeLessThan(quality({ ...base, players: 20, likes: 5 }));
  });
});

describe('awards', () => {
  it('makes two maps 추천 on Monday, one of them a less played gem, pays the week\'s maker, then the month\'s map becomes 명예', async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const user = (nickname: string) => ctx.db.insert('users', { nickname, coins: 0 });
      const [a, b, c] = [await user('에이'), await user('비'), await user('씨')];
      const players: Id<'users'>[] = [];
      for (let i = 0; i < 30; i++) players.push(await user(`p${i}`));
      const bodyId = await ctx.db.insert('mapBodies', { json: '{}' });
      const map = async (ownerId: Id<'users'>, title: string, played: number, likes: number) => {
        const id = await ctx.db.insert('maps', { ownerId, title, segments: 3, bodyId, updatedAt: Date.now(), likes, rateAttempts: played, rateCompletions: 1 });
        for (const p of players.slice(0, played)) await ctx.db.insert('mapPlays', { mapId: id, userId: p, attempts: 2, best: 100, lastAt: Date.now() });
        return id;
      };
      const big = await map(a, '큰 맵', 30, 10);
      const big2 = await map(a, '큰 맵 2', 28, 9);
      const gem = await map(b, '숨은 명작', 6, 5);
      const dull = await map(c, '심심한 맵', 8, 0);
      return { a, b, c, big, big2, gem, dull };
    });
    await t.mutation(internal.curation.runNow, { what: 'week' });
    const maps = await t.run(async (ctx) => Promise.all([ids.big, ids.big2, ids.gem, ids.dull].map((id) => ctx.db.get(id))));
    expect(maps.map((m) => m?.featured ?? 0)).toEqual([1, 0, 1, 0]);
    // Both makers got a 추천 (and the same grade on it); 에이, with the most players over the week, also the week's maker.
    const coins = async () => t.run(async (ctx) => [(await ctx.db.get(ids.a))?.coins ?? 0, (await ctx.db.get(ids.b))?.coins ?? 0]);
    const [a, b] = await coins();
    expect(a - b).toBe(AWARD_COINS.weekMaker);
    expect(b).toBeGreaterThanOrEqual(2000);
    // Once a week only.
    await t.mutation(internal.curation.runNow, { what: 'week' });
    expect(await coins()).toEqual([a, b]);

    await t.mutation(internal.curation.runNow, { what: 'month' });
    expect((await t.run((ctx) => ctx.db.get(ids.big)))?.featured).toBe(2);
    const hall = await t.query(api.curation.hall, {});
    expect(hall.month.map((r) => [r.kind, r.title])).toEqual(expect.arrayContaining([['monthMap', '큰 맵'], ['monthMaker', '에이']]));
    expect(hall.week.map((r) => r.title).sort()).toEqual(['숨은 명작', '에이', '큰 맵']);

    await t.mutation(internal.curation.runNow, { what: 'year' });
    expect((await t.query(api.curation.hall, {})).year.map((r) => [r.kind, r.title])).toEqual(expect.arrayContaining([['yearMap', '큰 맵'], ['yearMaker', '에이']]));
  });
});
