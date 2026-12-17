import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';

/** The most a player keeps: older ones go as new ones come. */
const KEEP = 50;
/** The most the bell's list shows. */
const SHOWN = 30;

/**
 * Leaves a line for the player. With a key, an unread line of the same key is brought up to date instead (its count
 * goes up and it moves to the top), so a burst of hearts on one map is one line.
 */
export async function notify(ctx: MutationCtx, userId: Id<'users'>, kind: string, text: (count: number) => string, key?: string): Promise<void> {
  const at = Date.now();
  if (key) {
    const open = await ctx.db.query('notifications').withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', key)).order('desc').first();
    if (open && !open.read) {
      const count = (open.count ?? 1) + 1;
      await ctx.db.patch(open._id, { text: text(count), count, at });
      return;
    }
  }
  await ctx.db.insert('notifications', { userId, kind, text: text(1), at, read: false, ...(key ? { key, count: 1 } : {}) });
  for (const old of await ctx.db.query('notifications').withIndex('by_user_at', (q) => q.eq('userId', userId)).order('desc').collect().then((r) => r.slice(KEEP)))
    await ctx.db.delete(old._id);
}

const line = v.object({ id: v.id('notifications'), kind: v.string(), text: v.string(), at: v.number(), read: v.boolean() });

/** The signed-in player's lines, newest first, and how many are unread. Nothing for a guest. */
export const list = query({
  args: {},
  returns: v.object({ items: v.array(line), unread: v.number() }),
  handler: async (ctx) => {
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!me) return { items: [], unread: 0 };
    const rows = await ctx.db.query('notifications').withIndex('by_user_at', (q) => q.eq('userId', me)).order('desc').take(SHOWN);
    const unread = (await ctx.db.query('notifications').withIndex('by_user_read', (q) => q.eq('userId', me).eq('read', false)).take(KEEP)).length;
    return { items: rows.map((r) => ({ id: r._id, kind: r.kind, text: r.text, at: r.at, read: r.read })), unread };
  },
});

/** The player has looked at their lines. */
export const markRead = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const me = (await getAuthUserId(ctx)) as Id<'users'> | null;
    if (!me) return null;
    for (const r of await ctx.db.query('notifications').withIndex('by_user_read', (q) => q.eq('userId', me).eq('read', false)).take(KEEP)) await ctx.db.patch(r._id, { read: true });
    return null;
  },
});

/** How long a read line is kept. */
const READ_DAYS = 30;

/** Every day: read lines older than a month go (a player's unread ones stay, and their list never passes KEEP). */
export const prune = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const cutoff = Date.now() - READ_DAYS * 86_400_000;
    let n = 0;
    for (const r of await ctx.db.query('notifications').withIndex('by_creation_time', (q) => q.lt('_creationTime', cutoff)).take(2000))
      if (r.read && r.at < cutoff) { await ctx.db.delete(r._id); n++; }
    return n;
  },
});
