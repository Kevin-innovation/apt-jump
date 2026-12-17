import type { convexTest } from 'convex-test';
import { vi } from 'vitest';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import { Bot } from '../src/bot';
import { Game } from '../src/game';
import { timeOf } from '../src/mapreplay';
import { buildCourse, parseMap, serializeMap, type GameMap } from '../src/maps';
import { Recorder, SIM_VERSION } from '../src/replay';

type As = ReturnType<ReturnType<typeof convexTest>['withIdentity']>;

/** The bot's run of a map, to wherever it ends. */
export function playMap(map: GameMap) {
  const g = new Game(buildCourse(map)), bot = new Bot(), rec = new Recorder();
  while (!g.over && rec.steps < 100_000) { const j = bot.next(g); rec.add(j); g.step(j); g.drain(); }
  return { text: rec.text(), ms: timeOf(rec.steps), finished: g.finished };
}

/** Shares a map as a player does: the maker's run, played to the goal, then handed in. Moves the clock past it. */
export async function share(as: As, map: GameMap, mapId?: Id<'maps'>): Promise<Id<'maps'>> {
  const { runId, json } = await as.mutation(api.maps.shareStart, { json: serializeMap(map), version: SIM_VERSION, ...(mapId ? { mapId } : {}) });
  const run = playMap(parseMap(json).map!);
  if (!run.finished) throw new Error('the bot did not finish the map');
  vi.setSystemTime(Date.now() + run.ms + 1000);
  return (await as.action(api.maps.shareFinish, { runId, replay: run.text })).mapId;
}
