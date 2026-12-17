import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { achievementById, TITLES, titleById } from '../src/achievements';
import { nicknameKey } from '../src/nickname';
import { DEFAULT_COSTUME, DEFAULT_DECO, DEFAULT_EFFECT } from '../src/shop';
import { weekKey } from '../src/week';
import { query } from './_generated/server';
import { weekStanding } from './ranking';
import { makerOf } from './stats';

/** The most of a maker's maps the profile lists (a player shares 20 at most). */
const LISTED = 30;

/**
 * A player's card, by their name, for anyone: how they look, this week's place, hearts and first places on user maps,
 * achievements earned, and the maps they share, most hearted first. Null for a name nobody has, or a suspended account.
 */
export const of = query({
  args: { nickname: v.string() },
  returns: v.union(v.null(), v.object({
    nickname: v.string(), costume: v.string(), effect: v.string(), deco: v.string(),
    title: v.union(v.null(), v.string()), badge: v.union(v.null(), v.string()),
    week: v.union(v.null(), v.object({ rank: v.union(v.null(), v.number()), score: v.number() })),
    hearts: v.number(), firsts: v.number(), points: v.number(), stars: v.number(), achievements: v.number(), mine: v.boolean(),
    runs: v.number(), titles: v.number(), best: v.object({ score: v.number(), rank: v.union(v.null(), v.number()) }),
    maps: v.array(v.object({ id: v.id('maps'), title: v.string(), likes: v.number(), plays: v.number(), clears: v.number(), segments: v.number() })),
  })),
  handler: async (ctx, { nickname }) => {
    const key = nicknameKey(nickname.slice(0, 40));
    if (key.length < 2) return null;
    const user = await ctx.db.query('users').withIndex('by_nickKey', (q) => q.eq('nickKey', key)).first();
    if (!user?.nickname || user.suspended) return null;
    const me = await getAuthUserId(ctx);
    const [standing, maker, unlocks, maps, scores, rewards] = await Promise.all([
      weekStanding(ctx, weekKey(Date.now()), user._id),
      makerOf(ctx, user._id),
      ctx.db.query('achievementUnlocks').withIndex('by_user', (q) => q.eq('userId', user._id)).collect(),
      ctx.db.query('maps').withIndex('by_owner', (q) => q.eq('ownerId', user._id)).take(LISTED),
      // One best a week (a few a week at most, from older releases' boards): years of play stay well under this.
      ctx.db.query('scores').withIndex('by_user', (q) => q.eq('userId', user._id)).take(2000),
      ctx.db.query('weeklyRewards').withIndex('by_user_seen', (q) => q.eq('userId', user._id)).take(1000),
    ]);
    // All-time: the best score of any week, and the best place of a finished week (or this week's, if higher).
    const ranks = [...rewards.map((r) => r.rank), standing?.rank].filter((r): r is number => typeof r === 'number');
    const best = {
      score: Math.max(0, ...scores.map((s) => s.score)), rank: ranks.length ? Math.min(...ranks) : null,
    };
    const have = new Set(unlocks.map((u) => u.achievementId));
    return {
      nickname: user.nickname, costume: user.costume ?? DEFAULT_COSTUME, effect: user.effect ?? DEFAULT_EFFECT, deco: user.deco ?? DEFAULT_DECO,
      title: titleById(user.equippedTitle)?.name ?? null, badge: achievementById(user.badge)?.id ?? null,
      week: standing ? { rank: standing.rank, score: standing.score } : null,
      hearts: maker.hearts, firsts: maker.firsts, points: maker.points, stars: user.stars ?? 0, achievements: unlocks.length, mine: me === user._id,
      // Runs started over the account's life, titles earned.
      best, runs: user.plays ?? 0, titles: TITLES.filter((t) => t.requires.every((r) => have.has(r))).length,
      // The card's counts: public runs started, and those cleared.
      maps: maps.map((m) => ({ id: m._id, title: m.title, likes: m.likes ?? 0, plays: m.rateAttempts ?? 0, clears: m.rateCompletions ?? 0, segments: m.segments }))
        .sort((a, b) => b.likes - a.likes || b.plays - a.plays),
    };
  },
});
