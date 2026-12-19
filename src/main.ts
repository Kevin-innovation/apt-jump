import { inject, track } from '@vercel/analytics';
import { Audio8 } from './audio';
import { AchievementView } from './online/achievementview';
import { Bot } from './bot';
import { Editor } from './editor';
import { FirstVisit } from './entry';
import { watchReleases } from './updates';
import { Game, type GameEvent } from './game';
import { Input } from './input';
import { buildCourse, blankMap, maxTestStart, PRACTICE, type GameMap, parseMap, segmentStarts, serializeMap, testCourse, type TestStart, UNIT } from './maps';
import { downloadMap, MapScreen } from './mapscreen';
import { MapStore, MAX_MAPS } from './mapstore';
import { PatchTest } from './patchtest';
import { AdminScreen } from './online/admin';
import { OnlineScreens } from './online/screens';
import { ShopView } from './online/shopview';
import { DailyView } from './online/dailyview';
import { NoticeView } from './online/noticeview';
import { errorText, onlineUrl, Refusal } from './online/types';
import { timeOf, timeText } from './mapreplay';
import { pauseAllowanceMs, Recorder } from './replay';
import { weekEnd, weekKey } from './week';
import { SEGMENT } from './world';
import { STEP, type JumpInput } from './physics';
import { Renderer } from './render';
import { SaveFile } from './storage';
import { HEART_COINS, MAKER_COINS, PLACE_COINS, STEADY_COINS } from './rewards';
import { HONORS } from './achievements';
import { UI, type Act, type ScreenName } from './ui';

export type Phase = 'title' | 'playing' | 'countdown' | 'paused' | 'dying' | 'result' | 'editor' | 'issuing';
/** What is being played, so a restart repeats it and scores never mix. */
/** `shared` marks a published map: only its runs are ranked by time, never the shelf's or the editor's. */
/** `share` marks the maker's run that publishes a map of the shelf (new, or a new version of `sharedId`). */
type Mode = { kind: 'endless' } | { kind: 'map'; map: GameMap; id: string | null; from: 'maps' | 'editor'; shared?: string; share?: { sharedId: string | null }; /** An editor test that begins partway. */ start?: TestStart; /** Practice: no record, and a fall starts again from the last landing. */ practice?: boolean };
declare global {
  interface Window { patch?: EventTarget & { quality?: 'low' | 'medium' | 'high' } }
}

const testing = new URLSearchParams(location.search).get('patch-test') === '1';
// Page views for Vercel Web Analytics: cookieless, only on the real site (a test run counts for nothing).
if (!testing) inject({ mode: import.meta.env.PROD ? 'production' : 'development' });
const canvas = document.getElementById('game') as HTMLCanvasElement;
// A test run must not touch the player's records.
const nowhere = () => ({ getItem: () => null, setItem: () => {} });
const save = testing ? new SaveFile(nowhere) : new SaveFile();
const maps = testing ? new MapStore(nowhere) : new MapStore();
const audio = new Audio8(save.data);
const ui = new UI(save);
const input = new Input(canvas);
const view = new Renderer(canvas);
const editor = new Editor();

const DEMO_SEED = 7;
const TEST_SEED = 4;
let phase: Phase = 'title';
let mode: Mode = { kind: 'endless' };
let game = new Game(DEMO_SEED);
let demo = new Bot();
let acc = 0;
/** Where the runner was before the latest step, and of which game: the picture is drawn between the two. */
let before = { game: null as Game | null, x: 0, y: 0 };
let last = performance.now();
let phaseAt = last;
/** Screen that settings or credits return to. */
let returnTo: ScreenName = 'title';
/** Was a jump being held when play paused? */
let heldAtPause = false;
let assistHold = false;
let lastCount = 0;
let warnTick = -1;
let leaving = false;
/** The ranked run being played, when the server issued one. */
let ranked: { runId: string; recorder: Recorder; map: boolean; share?: { sharedId: string | null } } | null = null;
/** A ranked city's stretch seeds known so far, fetched as the run goes; and when the run began, for the pause allowance. */
let city: { runId: string; seeds: number[]; asking: boolean; lastAsk: number; startedAt: number } | null = null;
/** Why this run counts for no ranking, shown while it starts (and again on the result). */
let unrankedNote = '';
let starting = 0;
/** The window lost focus while a run was being issued. */
let awayAtStart = false;
const firstVisit = new FirstVisit();
let booted = false;
/**
 * The loading cover stays until the title can be shown as it will stay: fonts ready and the account known, so no
 * button changes under the player's eyes. It never waits longer than COVER_WAIT.
 */
const COVER_WAIT = 3500;
let coverExpired = false;
function uncover(): void { if (booted) document.getElementById('boot')!.hidden = true; }
setTimeout(() => { coverExpired = true; uncover(); }, COVER_WAIT);
let updating = false;

function syncEntry(): void {
  const account = onlineUi.online?.account();
  const release = onlineUi.online?.release();
  document.querySelectorAll<HTMLElement>('.release-announcement').forEach(el => {
    el.hidden = !release;
    if (release) {
      const detail = '업데이트가 적용됐어요. 주간 기록은 유지돼요. 순위는 월요일 00:00(KST)에만 새로 시작해요.';
      el.textContent = el.closest('#title, #welcome') ? '업데이트 적용 · 주간 기록 유지' : detail;
      el.title = detail;
    }
  });
  ui.versionNews(release ? '업데이트 적용 · 주간 기록 유지' : '');
  // The same two slots either way: sign up / log in, or my account / log out. The ranking has its own button.
  const signedIn = account?.status === 'in';
  const slot = (id: string, act: string, text: string) => { const b = document.getElementById(id)!; b.dataset.act = act; b.textContent = text; };
  // One slot for the account (log in, or my account where logging out is); the shop always beside it.
  slot('title-account', signedIn ? 'account' : 'login', signedIn ? '내 계정' : '로그인');
  if (booted && !testing && !updating && phase === 'title' && ui.screen === 'title' && account && firstVisit.shouldShow(account.status)) ui.show('welcome');
  if (account?.status === 'in' && ui.screen === 'welcome') title();
  guardAdmin(account?.status === 'in');
  if (signedIn) void showRewards();
}

/** Last week's rewards, told once on the title: the place it earned and the coins for running often. */
let rewardsAsked = false;
async function showRewards(): Promise<void> {
  const online = onlineUi.online;
  if (!online || rewardsAsked || testing) return;
  rewardsAsked = true;
  const list = await online.rewards().catch(() => []);
  if (!list.length) return;
  const n = (v: number) => v.toLocaleString('ko-KR');
  document.getElementById('week-reward-text')!.textContent = list.map((r) => [
    r.rank ? `${r.rank}위 +${n(PLACE_COINS[r.rank - 1] ?? 0)}코인` : '',
    r.steady ? `꾸준히 달린 보상 +${n(STEADY_COINS)}코인` : '',
    r.maker ? `내 맵 인기 ${r.maker}위 +${n(MAKER_COINS[r.maker - 1] ?? 0)}코인` : '',
    r.hearts ? `하트 ${r.hearts}위 +${n(HEART_COINS[r.hearts - 1] ?? 0)}코인` : '',
    ...(r.honors ?? []).map((h) => `칭호 「${HONORS.find(([id]) => id === h)?.[3] ?? h}」 획득`),
  ].filter(Boolean).join(' · ')).join(' / ');
  const box = document.getElementById('week-reward')!;
  box.hidden = false;
  document.getElementById('week-reward-ok')!.onclick = () => {
    box.hidden = true;
    void online.seeRewards().catch(() => {});
    void daily.refreshChip();
  };
}

/** Leaves nothing of the admin page once the account is logged out, revoked or changed. */
function guardAdmin(signedIn: boolean): void {
  const leave = () => {
    adminUi.clear();
    if (ui.screen === 'admin') { ui.show('account'); onlineUi.openAccount(null); }
  };
  if (!signedIn) leave();
  else void onlineUi.online?.admin.amI().then((yes) => { if (!yes) leave(); }, () => {});
}

function setPhase(p: Phase): void { phase = p; phaseAt = performance.now(); }

function startDemo(): void {
  // A different city behind the title each time.
  game = new Game(Math.floor(Math.random() * 2 ** 31));
  demo = new Bot();
  acc = 0;
  view.reset();
}

function title(): void {
  starting++;
  ranked = null; city = null;
  setPhase('title');
  startDemo();
  audio.stop();
  ui.hud(false); ui.hint(false); ui.count(null);
  ui.show('title');
  if (booted) { syncEntry(); void onlineUi.refreshNewMaps(); void notices.refreshChip(); }
}

function openMaps(): void {
  if (phase !== 'title') title();
  mapScreen.message('');
  mapScreen.refresh();
  ui.show('maps');
}

function openEditor(map: GameMap, id: string | null): void {
  editor.open(map, id);
  showEditor();
}
function showEditor(): void {
  audio.stop();
  ui.hud(false); ui.hint(false); ui.count(null);
  setPhase('editor');
  ui.show('editor');
  editor.guide('맵을 공유하려면 직접 완주해야 해요.');
}

/** True when the map is safely on the shelf. */
function saveMap(): boolean {
  editor.flush();
  const s = maps.put(editor.map, editor.id);
  if (!s) { editor.message(`맵은 ${MAX_MAPS}개까지 보관할 수 있습니다. 파일로 내려받거나 다른 맵을 지우세요.`); return false; }
  editor.id = s.id;
  editor.dirty = false;
  editor.message(maps.available ? '저장했어요. 「내 맵」에서 「공유」를 누르고 완주하면 공유돼요.' : '이 브라우저에는 저장할 수 없습니다. 내 맵 목록에서 내보내기로 파일을 받아 두세요.');
  return true;
}

function playMap(map: GameMap, id: string | null, from: 'maps' | 'editor', shared?: string): void {
  mode = { kind: 'map', map: structuredClone(map), id, from, shared };
  checkpoint = null; practiceFalls = 0;
  // Hidden coins this player already holds on the map are drawn dim.
  view.secretsHeld = shared ? onlineUi.mineOf(shared)?.coins ?? 0 : 0;
  startRun();
}

/** A finished share run is being handed in: another would void it. */
let sharing = false;
/** Back to the shelf, saying why a share run didn't start. */
function shelfNote(why: string): void {
  openMaps();
  mapScreen.tab('mine');
  mapScreen.message(why);
}
/** Asks first: sharing takes a run, and nothing starts without a yes. */
function shareMap(localId: string): void {
  const saved = maps.get(localId);
  if (saved) mapScreen.confirmShare(saved.sharedId !== undefined, () => startShare(localId));
}
/** Starts the run that shares a map of the shelf. Unlike other runs it never goes on without the server's ticket. */
function startShare(localId: string): void {
  const saved = maps.get(localId);
  if (!saved) return;
  mode = { kind: 'map', map: structuredClone(saved.map), id: localId, from: 'maps', share: { sharedId: saved.sharedId ?? null } };
  startRun();
}

/** Where leaving a run goes. */
function leave(): void {
  // Quitting from the pause menu ends the run too: an update that waited for it comes now. From the result screen
  // its own timer offers it, after the run is handed in.
  const quit = phase === 'paused';
  if (mode.kind === 'endless') title();
  else if (mode.from === 'editor') showEditor();
  else openMaps();
  if (quit && pendingUpdate) offerUpdate(pendingUpdate);
}

/** How long a run waits to be issued: longer than the server's wait for the release manifest (ranking.ts). */
const START_WAIT = 6000;

/** Endless runs of a signed-in player are issued by the server; everything else starts at once. */
function startRun(): void {
  const online = onlineUi.online;
  const ticket = ++starting;
  const shared = mode.kind === 'map' ? mode.shared : undefined;
  const share = mode.kind === 'map' ? mode.share : undefined;
  if (practicing()) { begin(null, practiceNote()); return; }
  if (share) {
    if (!online || !onlineUi.signedIn) { shelfNote('로그인하고 닉네임을 정하면 맵을 공유할 수 있어요.'); return; }
    if (sharing) { shelfNote('앞서 완주한 맵을 올리는 중이에요. 잠시 뒤 다시 해 주세요.'); return; }
  } else if (testing || (mode.kind !== 'endless' && !shared) || !online) { begin(null, ''); return; }
  else if (!onlineUi.signedIn) {
    // No run is issued here, so the map's start is counted by itself; nothing waits for it.
    if (shared) void online.countMapStart(shared).catch(() => {});
    const account = online.account();
    begin(null, account.status === 'in' ? '닉네임을 정하면 순위에 오릅니다. 이번 판은 순위에 오르지 않습니다.'
      : account.status === 'loading' ? '계정을 확인하는 중이라 이번 판은 순위에 오르지 않습니다.' : shared ? '로그인하면 맵 기록이 등록돼요.' : '');
    return;
  }
  ui.show(null);
  ui.hud(false); ui.hint(false);
  audio.stop();
  awayAtStart = false;
  setPhase('issuing');
  ui.wait('기록 준비 중…');
  let settled = false;
  const go = (run: Issued | null, why: string) => {
    if (settled || ticket !== starting || phase !== 'issuing') return;
    settled = true;
    if (share && !run) shelfNote(why);
    else begin(run, why);
  };
  const issue: Promise<Issued> = share && mode.kind === 'map'
    ? online.shareStart(serializeMap(mode.map), share.sharedId).then((r) => {
        const map = parseMap(r.json).map;
        if (!map) throw new Refusal('이 맵을 열 수 없습니다.');
        return { runId: r.runId, map };
      })
    : shared
    ? online.mapStart(shared).then((r) => {
        const map = parseMap(r.json).map;
        if (!map) throw new Refusal('이 맵을 열 수 없습니다.');
        return { runId: r.runId, map };
      })
    : online.start();
  issue.then((r) => go(r, ''), (e) => go(null, errorText(e)));
  setTimeout(() => go(null, share ? '온라인 응답이 늦어 시작하지 못했어요. 「공유」를 다시 눌러 주세요.' : '온라인 응답이 늦어 이번 판은 순위에 오르지 않습니다.'), START_WAIT);
}

/** What the server issued: a city's seed, or a published map as it is now. */
interface Issued { runId: string; seed?: number; seeds?: number[]; map?: GameMap }

const practiceNote = () => `연습 모드 · 기록 없음 · 넘어지면 마지막 착지 지점부터${practiceFalls ? ` · ${practiceFalls}번 넘어짐` : ''}`;
/** Where a practice run starts again after a fall: the last roof landed on. */
let checkpoint: TestStart | null = null;
/** Falls in this practice. */
let practiceFalls = 0;
const practicing = () => mode.kind === 'map' && !!mode.practice;
/** A landing on a roof or a scaffold, in practice, is the place to start again from. */
function markCheckpoint(): void {
  if (mode.kind !== 'map' || !mode.practice) return;
  const p = game.player, kind = p.ground?.kind;
  if (kind !== 'roof' && kind !== 'scaffold') return;
  const units = (p.x + (p.pace.from ?? 0)) / UNIT, starts = segmentStarts(mode.map);
  let i = starts.length - 1;
  while (i > 0 && starts[i]! > units) i--;
  const along = Math.floor(units - starts[i]!) - 1;
  if (along < 0 || along > mode.map.segments[i]!.w) return;
  checkpoint = { segment: i, x: Math.min(along, maxTestStart(mode.map, i)) };
}

function begin(run: Issued | null, why: string): void {
  const away = phase === 'issuing' && awayAtStart;
  ui.wait('');
  ranked = run && { runId: run.runId, recorder: new Recorder(), map: mode.kind === 'map', share: mode.kind === 'map' ? mode.share : undefined };
  if (!testing && !practicing()) track('run_start', { mode: mode.kind === 'map' ? 'map' : run ? 'ranked' : 'guest' });
  // The content the server fixed this run to is the one played.
  if (mode.kind === 'map' && run?.map) mode = { ...mode, map: run.map };
  ui.onlineNote(why);
  unrankedNote = why;
  const c = run?.seeds ? { runId: run.runId, seeds: [...run.seeds], asking: false, lastAsk: 0, startedAt: performance.now() } : null;
  city = c;
  game = mode.kind === 'map' ? new Game(mode.practice && checkpoint ? testCourse(mode.map, checkpoint, true) : mode.start ? testCourse(mode.map, mode.start) : buildCourse(mode.map))
    : c ? new Game((k) => c.seeds[k] ?? null)
    : new Game(run?.seed !== undefined ? run.seed : testing ? TEST_SEED : Math.floor(Math.random() * 2 ** 31));
  ui.homeLabel(mode.kind === 'endless' ? '타이틀로' : mode.from === 'editor' ? '편집기로' : '맵 목록으로');
  view.reset();
  acc = 0;
  heldAtPause = assistHold = false;
  pausesLeft = PAUSES_PER_RUN;
  pauseButton();
  setFlags();
  ui.slideHelp = mode.kind === 'endless' && save.data.slides < 12;
  input.release();
  ui.show(null);
  ui.count(null);
  ui.hud(true); ui.hint(true);
  if (unrankedNote) ui.wait(unrankedNote);
  setPhase('playing');
  audio.start();
  if (away) pause();
}

/** Asks for the next stretch seeds well before the city needs them. */
function feedSeeds(): void {
  const c = city, online = onlineUi.online;
  if (!c || !ranked || !online || c.asking || c.seeds.length * SEGMENT > game.player.x + 14000) return;
  const now = performance.now();
  if (now - c.lastAsk < 1500) return;
  c.asking = true; c.lastAsk = now;
  online.seeds(c.runId).then((s) => { if (s.length > c.seeds.length) c.seeds = s; }, () => {}).finally(() => { c.asking = false; });
}

/** Seconds of pausing left before the run can't be ranked any more; null when it isn't ranked. */
function pauseLeft(): number | null {
  if (!city || !ranked) return null;
  const used = (performance.now() - city.startedAt) / 1000 - game.time;
  return pauseAllowanceMs(game.time * 1000) / 1000 - used;
}

/** Ends ranking for this run, saying why, while it goes on. */
function unrank(why: string): void {
  ranked = null; city = null;
  unrankedNote = why;
  ui.onlineNote(why);
}

/** Flags to chase in the endless city: my own best distance, and this week's first when it isn't me. */
let flagsPassed = new Set<string>();
function setFlags(): void {
  flagsPassed = new Set();
  const marks = mode.kind === 'endless' && save.data.bestDistance >= 100 ? [{ m: save.data.bestDistance, label: '내 최고', color: '#7dfff0' }] : [];
  view.marks = marks; ui.flags = marks;
  const online = onlineUi.online, run = game;
  if (mode.kind !== 'endless' || !online) return;
  online.board(weekKey(online.now())).then((b) => {
    const first = b.top[0];
    if (game !== run || !first || first.mine || first.distance < 100) return;
    const all = [...view.marks, { m: first.distance, label: `1위 ${first.nickname}`, color: '#ffd85a' }];
    view.marks = all; ui.flags = all;
  }, () => {});
}
/** Says so, once, as each flag is passed. */
function passFlags(): void {
  for (const k of view.marks) {
    if (flagsPassed.has(k.label) || game.distance < k.m) continue;
    flagsPassed.add(k.label);
    view.announce(`${k.label} 돌파!`, k.color, game);
    audio.play('best');
  }
}

/** A player's own pauses: one a run. Leaving the tab or an update still pauses, since the run can't go on unseen. */
const PAUSES_PER_RUN = 1;
let pausesLeft = PAUSES_PER_RUN;
function pauseButton(): void {
  const b = document.getElementById('btn-pause') as HTMLButtonElement;
  b.disabled = pausesLeft <= 0;
  b.title = pausesLeft > 0 ? '일시정지 (한 판에 1번)' : '이번 판 일시정지를 이미 썼어요';
}
function askPause(): void {
  if (phase !== 'playing' && phase !== 'countdown') return;
  if (pausesLeft <= 0) { ui.wait('일시정지는 한 판에 1번이에요'); window.setTimeout(() => { if (phase === 'playing') ui.wait(unrankedNote ?? ''); }, 1800); return; }
  pausesLeft--;
  pauseButton();
  pause();
}

function pause(): void {
  if (phase !== 'playing' && phase !== 'countdown') return;
  if (phase === 'playing') heldAtPause = game.player.jumping;
  setPhase('paused');
  input.release();
  audio.stop();
  ui.count(null); ui.hint(false);
  // A map's run can go into practice from here, and practice back to the real run.
  const practice = document.getElementById('pause-practice')!;
  practice.hidden = mode.kind !== 'map' || !!mode.share;
  practice.textContent = practicing() ? '기록 도전' : '연습 모드';
  practice.title = practicing() ? '연습을 끝내고 기록이 남는 도전으로 돌아가요' : '넘어지면 마지막 착지 자리에서 다시 달려요 · 기록은 남지 않아요';
  ui.show('pause');
}

function resume(): void {
  if (phase !== 'paused') return;
  lastCount = 0;
  ui.show(null);
  setPhase('countdown');
}

function act(a: Act): void {
  if (updating) return;
  // A jump press made while falling must not skip the result.
  if (phase === 'result' && performance.now() - phaseAt < 450 && (a === 'restart' || a === 'home')) return;
  const s = save.data;
  switch (a) {
    case 'guest': firstVisit.dismiss(); title(); break;
    case 'signup': case 'login': case 'account':
      firstVisit.dismiss();
      ui.show('account'); onlineUi.openAccount(a === 'account' ? null : a === 'signup');
      requestAnimationFrame(() => document.getElementById(onlineUi.signedIn ? 'nick' : 'auth-id')?.focus({ preventScroll: true }));
      break;
    case 'logout': firstVisit.dismiss(); onlineUi.signOut(); break;
    case 'admin': ui.show('admin'); void adminUi.open(); break;
    case 'achievements': ui.show('achievements'); void achievements.open(); break;
    case 'shop': ui.show('shop'); void shop.open(); break;
    case 'daily': ui.show('daily'); void daily.open(); break;
    case 'notices': void notices.open(); break;
    case 'start': mode = { kind: 'endless' }; startRun(); break;
    case 'restart': checkpoint = null; practiceFalls = 0; startRun(); break;
    case 'practice':
      // From a run of a map into practice, and from practice back to a real run.
      if (mode.kind === 'map') { mode = { ...mode, practice: !mode.practice, share: undefined }; checkpoint = null; practiceFalls = 0; startRun(); }
      break;
    case 'resume': resume(); break;
    case 'home': if (phase === 'title') title(); else leave(); break;
    // From the title, always the shared maps first.
    case 'maps': openMaps(); mapScreen.tab('shared'); break;
    case 'ranking': {
      // After a run of a shared map, its own board instead of the weekly one.
      const board = phase === 'result' && mode.kind === 'map' ? mode.shared ?? mode.share?.sharedId ?? undefined : undefined;
      if (board) { ui.show('maptimes'); onlineUi.openTimes(board); break; }
      if (ui.screen === 'welcome') firstVisit.dismiss(); ui.show('ranking'); onlineUi.openRanking('week', false); break;
    }
    case 'ranking-maps': ui.show('ranking'); onlineUi.openRanking('maps', true); break;
    case 'newmap': openEditor(blankMap(), null); break;
    case 'import': mapScreen.pickFile(); break;
    case 'ed-save': saveMap(); break;
    case 'ed-test':
      editor.flush();
      if (editor.valid) {
        mode = { kind: 'map', map: structuredClone(editor.map), id: null, from: 'editor', start: editor.testStart ?? undefined };
        startRun();
      }
      else { editor.message('⚠ 문제를 먼저 고쳐 주세요. 목록에서 누르면 그 구간으로 가요.', true); editor.showProblems(); }
      break;
    case 'ed-back':
      editor.flush();
      // Leaving keeps the work; when it can't be kept, a second press leaves anyway.
      if (editor.dirty && !leaving && !saveMap()) { leaving = true; break; }
      leaving = false;
      setPhase('editor');
      openMaps();
      mapScreen.tab('mine');
      break;
    case 'settings': case 'credits': case 'items': case 'notes': returnTo = ui.screen ?? 'title'; ui.show(a); break;
    case 'back': ui.show(returnTo); break;
    case 'mute': s.muted = !s.muted; break;
    case 'music': s.music = (s.music + 1) % 4; break;
    case 'sfx': s.sfx = (s.sfx + 1) % 4; break;
    case 'shake': s.shake = !s.shake; break;
  }
  if (a === 'mute' || a === 'music' || a === 'sfx' || a === 'shake') {
    save.save();
    audio.apply();
    view.shakeOn = s.shake;
    ui.refresh();
  }
  audio.play('ui');
}


const mapScreen = new MapScreen(maps, {
  play: (map, id) => playMap(map, id, 'maps'),
  edit: (map, id) => openEditor(map, id),
});
const onlineUi = new OnlineScreens(maps, {
  play: (map, id) => playMap(map, id, 'maps'),
  edit: (map, id) => openEditor(map, id),
  playShared: (map, shared) => playMap(map, null, 'maps', shared),
  share: (localId) => shareMap(localId),
  renamed: () => mapScreen.refresh(),
  times: (shared) => { ui.show('maptimes'); onlineUi.openTimes(shared); },
});
addEventListener('beforeunload', (event) => {
  if (!updating && (editor.dirty || onlineUi.online?.pending())) {
    event.preventDefault(); event.returnValue = '';
  }
});
mapScreen.onRefresh = () => onlineUi.refreshMaps();
onlineUi.myCards = () => mapScreen.cards;
const adminUi = new AdminScreen(() => onlineUi.online);
const connected = () => onlineUi.online ?? (() => { throw new Refusal('온라인 연결 뒤에 보여요.'); })();
const shop = new ShopView(() => onlineUi.online, () => onlineUi.signedIn, (s) => { view.setCostume(s.costume); view.setEffect(s.effect ?? null); });
const daily = new DailyView(() => onlineUi.online, () => onlineUi.signedIn, () => {});
const notices = new NoticeView(() => onlineUi.online, () => onlineUi.signedIn);
const achievements = new AchievementView(document.getElementById('achievement-view')!, {
  catalog: async () => connected().catalog(),
  equip: async (id) => connected().equip(id),
  equipBadge: async (id) => connected().equipBadge(id),
  signedIn: () => onlineUi.signedIn,
  standings: async () => connected().standings(),
});
/** Who the achievements on screen belong to. */
let achiever = '';
/** Another account, or none: nothing of the last one stays, and an open page is read again. */
function syncAchievements(): void {
  const a = onlineUi.online?.account();
  const who = a ? `${a.status}|${a.nickname ?? ''}` : '';
  if (who === achiever) return;
  achiever = who;
  achievements.clear();
  // The runner wears what this account wears, or the courier's own.
  shop.clear();
  view.setCostume(null);
  view.setEffect(null);
  if (a?.status === 'in') void onlineUi.online?.shop().then((s) => { if (s && achiever === who) { view.setCostume(s.costume); view.setEffect(s.effect ?? null); } }, () => {});
  void daily.refreshChip();
  void notices.refreshChip();
  if (ui.screen === 'achievements') void achievements.open();
}

/** Hands a finished ranked run in; the result screen says how it went. */
function submitRun(): void {
  const run = ranked, online = onlineUi.online;
  ranked = null;
  if (!run || !online) return;
  const at = ++starting;
  const say = (t: string) => { if (at === starting) ui.onlineNote(t); };
  onlineUi.offerLike(null);
  onlineUi.offerStars(null);
  if (run.share) {
    if (!game.finished) { say('완주해야 공유돼요. 「다시 달리기」로 도전하세요.'); return; }
    const localId = mode.kind === 'map' ? mode.id : null, updating = run.share.sharedId !== null, replay = run.recorder.text();
    say('완주를 확인하고 맵을 올리는 중…');
    sharing = true;
    // A lost answer is asked again: the server publishes a run once and answers the same after that.
    const send = (left: number): Promise<{ mapId: string; timeMs: number }> => online.shareFinish(run.runId, replay).catch((e) => {
      if (left <= 0 || typeof (e as { data?: unknown } | null)?.data === 'string') throw e;
      return new Promise((r) => setTimeout(r, 2000)).then(() => send(left - 1));
    });
    send(2).then(
      (r) => {
        if (localId) maps.link(localId, r.mapId);
        // Running it again now is an ordinary timed run of the shared map.
        if (mode.kind === 'map' && mode.id === localId && mode.share) mode = { ...mode, share: undefined, shared: r.mapId };
        const line = `${updating ? '공유한 맵을 새 내용으로 바꿨어요' : '공유 맵에 올렸어요'} · 완주 확인 ${timeText(r.timeMs)} (확인용이라 기록에는 안 남아요)`;
        say(line);
        if (ui.screen === 'maps') { mapScreen.refresh(); mapScreen.message(line); }
      },
      (e) => { const why = `${errorText(e)} 내 맵에서 「공유」를 눌러 다시 시도할 수 있어요.`; say(why); if (ui.screen === 'maps') mapScreen.message(why); },
    ).finally(() => { sharing = false; });
    return;
  }
  if (run.map) {
    // Where the player stands on this map's own board, after what the run says.
    const mapId = mode.kind === 'map' ? mode.shared : undefined;
    const standing = (line: string) => {
      if (!mapId) { say(line); return; }
      online.mapBoard(mapId).then((b) => {
        const me = b?.mine;
        say(me ? `${line} · 이 맵 ${me.rank === null ? '1000위 밖' : `${me.rank}위`} (${timeText(me.timeMs)})` : `${line} · 이 맵 기록 없음`);
      }, () => say(line));
    };
    if (!game.finished) {
      // How far it got: the player's own furthest mark on this map, and how many tries it has taken.
      const pct = Math.floor((game.progress ?? 0) * 100);
      online.mapProgress(run.runId, pct).then(
        (r) => standing(r.record ? `진행률 ${pct}% · 최고 기록 갱신! · 도전 ${r.attempts}번째` : `진행률 ${pct}% · 내 최고 ${r.best}% · 도전 ${r.attempts}번째`),
        () => standing('완주해야 기록이 등록돼요.'),
      );
      return;
    }
    // A finished shared map: the moment to ask whether it was a good one.
    onlineUi.offerLike(mapId ?? null);
    onlineUi.offerStars(null);
    say('기록을 등록하는 중…');
    online.mapFinish(run.runId, run.recorder.text()).then(
      (r) => {
        const picks = r.picks.map((k) => (k === 'day' ? '오늘의 맵' : '주간 도전')).join('·');
        const gains = [r.stars ? `첫 완주 ★${r.stars}` : '', r.found ? `숨은 코인 ${r.found}개 발견` : '', picks ? `${picks} 완주!` : '', r.paid ? `코인 +${r.paid.toLocaleString('ko-KR')}` : ''].filter(Boolean).join(' · ');
        const line = (r.best ? `${timeText(r.timeMs)} 내 최단 기록을 등록했어요!` : '내 최단 기록에는 못 미쳤어요.') + (gains ? ` · ${gains}` : '');
        // A finish verified: someone else's map may now be given stars.
        if (mapId && !onlineUi.isMine(mapId)) onlineUi.offerStars(mapId, onlineUi.mineOf(mapId)?.vote ?? 0);
        say(line);
        standing(line);
        if (ui.screen === 'maptimes') void onlineUi.refreshTimes();
      },
      (e) => say(errorText(e)),
    );
    return;
  }
  ui.onlineNote('순위에 등록하는 중…');
  online.finish(run.runId, run.recorder.text()).then(
    (r) => {
      const paid = r.coins ? ` · 코인 +${r.coins.toLocaleString('ko-KR')}` : '';
      const missions = r.daily.map((d) => ` · 미션 「${d.text}」 완료 +${d.reward.toLocaleString('ko-KR')}`).join('');
      const line = (r.best ? `이번 주 최고 기록 ${r.score.toLocaleString('ko-KR')}점 등록!` : '이번 주 최고 기록에는 못 미쳤어요') + paid + missions;
      void daily.refreshChip();
      say(line);
      // Where that leaves the player this week, right on the result.
      online.board(weekKey(online.now())).then((b) => {
        const me = b.mine;
        if (!me) return;
        if (!me.rank) { say(`${line} · 이번 주 1000위 밖`); return; }
        // How far the next place and the first are: the reason for one more run.
        const n = (v: number) => v.toLocaleString('ko-KR');
        const next = [...b.top].reverse().find((t) => t.score > me.score);
        const first = b.top[0];
        const gaps = me.rank === 1 ? ' · 1위를 지키는 중!'
          : (next ? ` · ${next.rank}위까지 ${n(next.score - me.score + 1)}점` : '') + (first && first !== next && first.score > me.score ? ` · 1위까지 ${n(first.score - me.score + 1)}점` : '');
        say(`${line} · 이번 주 ${me.rank}위${gaps}`);
      }, () => {});
      // The ranking may already be open from the result screen, showing the board from before this run.
      void onlineUi.refreshBoard();
    },
    (e) => say(errorText(e)),
  );
}

ui.onAct = (a) => { if (!testing) act(a); };
input.locked = testing;
input.onMenu = (a) => ui.menu(a);
input.onGesture = () => audio.unlock();
input.onMute = () => act('mute');
input.onEscape = () => {
  if (updating) return false;
  if (phase === 'playing' || phase === 'countdown') { askPause(); return true; }
  if (ui.screen === 'achievements' && achievements.back()) return true;
  // The title has nowhere further back to go.
  return ui.screen !== null && ui.screen !== 'title' && ui.menu('back');
};
input.onPause = () => {
  if (updating) return;
  if (phase === 'playing' || phase === 'countdown') askPause();
  else if (ui.screen === 'settings' || ui.screen === 'credits' || ui.screen === 'items' || ui.screen === 'notes') act('back');
  else if (phase === 'paused') act('resume');
  else if (phase === 'title' && ui.screen === 'title') act('start');
  else if (phase === 'result') act('restart');
};
input.onDevice = () => ui.setDevice(input.device);
input.onBlur = () => { if (phase === 'issuing') awayAtStart = true; else pause(); };
ui.setDevice(input.device);
document.getElementById('btn-pause')!.addEventListener('click', () => { if (!testing) askPause(); });
// On the press, not the click: a slide is timed.
document.getElementById('btn-slide')!.addEventListener('pointerdown', (e) => { e.preventDefault(); input.pressSlide(); });

const test = testing
  ? new PatchTest({
      phase: () => phase, game: () => game, pause, resume, restart: startRun, canvas,
      startMap: () => playMap(PRACTICE, null, 'maps'),
      startEndless: () => { mode = { kind: 'endless' }; startRun(); },
      visible: (id) => !!document.getElementById(id)?.checkVisibility(),
    })
  : null;

function onEvent(e: GameEvent): void {
  view.onEvent(e, game);
  if (phase !== 'playing') return;
  test?.onEvent(e);
  switch (e.type) {
    case 'jump': audio.play('jump'); break;
    case 'land': audio.play('land'); markCheckpoint(); break;
    case 'coin': audio.play(e.kind); break;
    case 'airjump': audio.play('air'); break;
    case 'orb': audio.play(e.kind === 'blue' ? 'stomp' : 'air'); break;
    case 'pad': audio.play('jump'); input.rumble(50, 0.3); break;
    case 'gate': audio.play(e.kind === 'fast' ? 'boost' : 'up'); break;
    case 'stomp': audio.play('stomp'); input.rumble(60, 0.4); break;
    case 'slide': audio.play('land'); break;
    case 'dive': audio.play('air'); break;
    case 'smash': audio.play('stomp'); input.rumble(60, 0.4); break;
    case 'dodge': audio.play('risk'); break;
    case 'breakin': audio.play('shield'); input.rumble(110, 0.6); break;
    case 'escape': audio.play('risk'); break;
    case 'power': audio.play(e.kind === 'boost' ? e.kind : 'power'); break;
    case 'shielded': audio.play('shield'); input.rumble(90, 0.5); break;
    case 'mission': audio.play('mission'); break;
    case 'speedup': audio.play('up'); break;
    case 'roadExit': audio.play('risk'); break;
    case 'fever': audio.play('fever'); input.rumble(80, 0.4); break;
    case 'comboSaved': audio.play('save'); input.rumble(90, 0.5); break;
    case 'saveGained': audio.play('save'); break;
    case 'comboCash': audio.play('mission'); break;
    case 'lap': audio.play('lap'); break;
    case 'gear': audio.play(e.up ? 'up' : 'lap'); input.rumble(120, 0.5); break;
    case 'golden': audio.play('rush'); input.rumble(60, 0.3); break;
    case 'goldenEnd': if (e.points > 0) audio.play('fever'); break;
    case 'splash': audio.play('splash'); break;
    case 'crumble': audio.play('crumble'); input.rumble(140, 0.6); break;
    case 'rush': audio.play('rush'); break;
    case 'hooked': audio.play('hook'); input.rumble(100, 0.5); break;
    case 'goal':
      audio.stop();
      audio.play('goal');
      setPhase('dying');
      break;
    case 'perfectBonus': audio.play('perfect'); break;
    case 'risk': audio.play('risk'); break;
    case 'stumble': audio.play('stumble'); input.rumble(120, 0.5); break;
    case 'wall': audio.play('stumble'); input.rumble(160, 0.7); break;
    case 'trafficHit':
    case 'spiked':
    case 'fell':
      audio.stop();
      audio.play('fall');
      input.rumble(220, 0.8);
      setPhase('dying');
      break;
  }
}

function runInput(): JumpInput {
  if (test) return test.input();
  const pressed = input.takePress();
  // After a pause mid-jump, finish that jump for the player unless they take over.
  if (assistHold && (pressed || !game.player.jumping)) assistHold = false;
  return { pressed, held: input.held || assistHold, slide: input.takeSlide() };
}

function simulate(dt: number, next: () => JumpInput): void {
  acc = Math.min(acc + dt, 0.25);
  while (acc >= STEP) {
    acc -= STEP;
    before = { game, x: game.player.x, y: game.player.y };
    const j = next();
    if (phase === 'playing') ranked?.recorder.add(j);
    game.step(j);
    if (phase === 'playing') test?.afterStep();
    for (const e of game.drain()) onEvent(e);
    if (game.over) { acc = 0; break; }
  }
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  input.pollPads();
  const inPhase = performance.now() - phaseAt;
  switch (phase) {
    case 'title':
      simulate(dt, () => demo.next(game));
      if (game.over || game.distance > 900) startDemo();
      break;
    case 'playing':
      simulate(dt, runInput);
      feedSeeds();
      // A tick each half second while a combo's clock is about to run out.
      if (ui.danger(game) && Math.floor(game.time * 2) !== warnTick) { warnTick = Math.floor(game.time * 2); audio.play('warn'); }
      if (city && 'fallback' in game.world && game.world.fallback) unrank('연결이 늦어 이번 판은 순위에 오르지 않습니다.');
      if (game.distance > (unrankedNote ? 150 : 30)) ui.hint(false);
      passFlags();
      ui.update(game, input.held || assistHold);
      break;
    case 'paused': {
      const left = pauseLeft();
      if (left !== null && left <= 0) unrank('일시정지가 길어 이번 판은 순위에 오르지 않습니다.');
      const once = pausesLeft <= 0 ? '이번 판 일시정지를 썼어요 (한 판에 1번)' : '';
      ui.pauseNote([left === null ? (unrankedNote && mode.kind === 'endless' ? unrankedNote : '') : `순위 기록 중 · 일시정지 여유 ${Math.ceil(left)}초`, once].filter(Boolean).join(' · '));
      break;
    }
    case 'countdown': {
      const left = 3 - inPhase / 600;
      const n = Math.ceil(left);
      if (n > 0 && n !== lastCount) { lastCount = n; audio.play('count'); }
      ui.count(n > 0 ? n : null);
      if (left <= 0) {
        input.clearEdge();
        assistHold = heldAtPause;
        acc = 0;
        setPhase('playing');
        audio.start();
      }
      break;
    }
    case 'dying':
      // Practice: a fall starts again at once from the last landing.
      if (practicing() && !game.finished && inPhase > 500) { practiceFalls++; begin(null, practiceNote()); break; }
      if (inPhase > (game.finished ? 1100 : 650)) {
        // Made maps keep their own best; only the endless city counts as a record.
        const shelf = mode.kind === 'map' && mode.id ? maps.get(mode.id) : undefined;
        const isBest = mode.kind === 'endless' ? save.record(game.score, game.distance, game.slides)
          : shelf ? maps.record(shelf.id, game.score, game.finished) : false;
        const best = mode.kind === 'endless' ? save.data.best : shelf ? shelf.best : null;
        if (isBest) audio.play('best');
        setPhase('result');
        input.release();
        ui.hud(false); ui.hint(false);
        ui.result(game, isBest, best);
        // A map run's button opens that map's board; a map not shared has none.
        const board = mode.kind === 'map' ? mode.shared ?? mode.share?.sharedId ?? undefined : undefined;
        ui.rankButton(mode.kind === 'endless' ? '주간 순위' : board ? '맵 순위' : null);
        // An update that waited for this run: after a moment to see the result and hand the run in.
        if (pendingUpdate) { const v = pendingUpdate; window.setTimeout(() => { if (phase !== 'playing' && phase !== 'countdown') offerUpdate(v); }, 7000); }
        if (mode.kind === 'map' && (mode.shared || mode.share) && !mode.practice) ui.bestNote(game.finished ? `완주 시간 ${timeText(timeOf(Math.round(game.time / STEP)))}` : `진행률 ${Math.floor((game.progress ?? 0) * 100)}%`);
        if (mode.kind === 'map' && mode.practice) ui.bestNote(`연습 완주! 넘어진 횟수 ${practiceFalls}번 · 연습은 기록이 남지 않아요`);
        // A map's run offers practice; practice offers the real run back.
        const practice = document.getElementById('r-practice')!;
        practice.hidden = mode.kind !== 'map' || !!mode.share;
        practice.textContent = practicing() ? '기록 도전' : '연습 모드';
        practice.title = practicing() ? '연습을 끝내고 기록이 남는 도전으로 돌아가요' : '넘어지면 마지막 착지 자리에서 다시 달려요 · 기록은 남지 않아요';
        submitRun();
      }
      break;
  }
  if (phase === 'editor') { editor.draw(dt); return; }
  audio.tempo = (1 + Math.min(0.42, Math.min(0.25, (game.level - 1) * 0.022) + (game.gear - 1) * 0.03 + (game.golden ? 0.06 : 0))) * (game.player.boostTime > 0 ? 1.12 : 1);
  audio.night = view.nightAt(game.distance);
  audio.mood = phase === 'title' ? 'none' : game.lapEvent;
  // Drawn a share of a step behind, between the last two steps, so a screen faster than the game's 120 steps a second
  // (90, 120, 144 Hz) scrolls evenly instead of in uneven jumps. Only the picture: the run itself is untouched.
  const p = game.player, x = p.x, y = p.y;
  const smooth = before.game === game && (phase === 'playing' || phase === 'title') && Math.abs(x - before.x) < 40;
  if (smooth) { const k = acc / STEP; p.x = before.x + (x - before.x) * k; p.y = before.y + (y - before.y) * k; }
  try { view.draw(game, phase === 'paused' || phase === 'countdown' ? 0 : dt, phase === 'playing' || phase === 'title'); }
  finally { p.x = x; p.y = y; }
  test?.frame();
}

const applyQuality = () => view.setQuality(window.patch?.quality ?? 'high');
window.patch?.addEventListener?.('qualitychange', applyQuality);
let dpr = devicePixelRatio;
addEventListener('resize', () => { dpr = devicePixelRatio; view.resize(); });
setInterval(() => { if (dpr !== devicePixelRatio) { dpr = devicePixelRatio; view.resize(); } }, 1000);

view.shakeOn = save.data.shake;
applyQuality();

// Online is optional: without an address, or if it can't load, the game is complete as it is.
const url = testing ? null : onlineUrl(import.meta.env.VITE_CONVEX_URL as string | undefined, import.meta.env.DEV);
if (url) {
  onlineUi.connecting = true;
  onlineUi.refresh();
  import('./online/island').then((m) => {
    const online = m.connect(url);
    onlineUi.attach(online);
    online.onAccount(() => { syncEntry(); syncAchievements(); if (online.account().status !== 'loading') uncover(); });
    syncEntry(); syncAchievements();
    if (online.account().status !== 'loading') uncover();
  }, () => { onlineUi.connecting = false; onlineUi.refresh(); uncover(); });
}

/** A new version found during a run waits for the run to end, so no run is cut short by an update. */
let pendingUpdate: string | null = null;
function offerUpdate(version: string): void {
  if (phase === 'playing' || phase === 'countdown' || phase === 'paused' || phase === 'issuing' || phase === 'dying') {
    pendingUpdate = version;
    document.getElementById('update-badge')!.hidden = false;
    return;
  }
  pendingUpdate = null;
  document.getElementById('update-badge')!.hidden = true;
  reloadSoon('updated', version, '새 버전이 도착했어요', '지금 업데이트', (seconds, wasRunning) => `${seconds}초 뒤 새 버전으로 자동 새로고침합니다. 주간 기록은 유지됩니다.${wasRunning ? ' 진행 중인 판은 종료되며 순위에 등록되지 않습니다.' : ''} 저장된 맵과 로그인은 유지됩니다.`);
}

/** Tells the player why the page is about to reload, then does: saving an editor draft first, as an update does. */
function reloadSoon(param: string, value: string, heading: string, action: string, say: (seconds: number, wasRunning: boolean) => string): void {
  if (updating) return;
  document.getElementById('update-title')!.textContent = heading;
  document.getElementById('update-now')!.textContent = action;
  updating = true;
  const wasRunning = phase === 'playing' || phase === 'countdown' || phase === 'issuing' || phase === 'paused';
  starting++; ranked = null;
  pause(); input.release(); input.locked = true; audio.stop();
  if (phase === 'issuing') setPhase('paused');
  const notice = document.getElementById('update-notice')!;
  const message = document.getElementById('update-message')!;
  const now = document.getElementById('update-now') as HTMLButtonElement;
  const exportMap = document.getElementById('update-export') as HTMLButtonElement;
  let safe = true;
  if (phase === 'editor' && editor.dirty) {
    editor.flush();
    // Keep the draft, including invalid courses, without ever overwriting an unrelated map.
    safe = saveMap() && maps.available;
    exportMap.hidden = safe;
  }
  notice.hidden = false;
  const reload = () => {
    const next = new URL(location.href); next.searchParams.set(param, value);
    location.replace(next.href);
  };
  now.onclick = reload;
  exportMap.onclick = () => { downloadMap(editor.map); reload(); };
  if (!safe) {
    message.textContent = '새 버전을 적용하려면 새로고침이 필요합니다. 편집 중인 맵을 파일로 보관한 뒤 업데이트해 주세요.';
    now.hidden = true; exportMap.focus(); return;
  }
  let seconds = 5;
  const text = () => { message.textContent = say(seconds, wasRunning); };
  text(); now.focus();
  const timer = setInterval(() => { seconds--; text(); if (seconds <= 0) { clearInterval(timer); reload(); } }, 1000);
}
if (!testing && import.meta.env.PROD) watchReleases(__RELEASE_ID__, offerUpdate);

/**
 * Monday 00:00 in Korea starts a new weekly board: everyone online is told and their page starts afresh, so no
 * one keeps last week's board. A run under way is finished and handed in first; the server's clock decides.
 */
let weekEnds = 0;
if (!testing) setInterval(() => {
  const online = onlineUi.online;
  if (!online || updating) return;
  const now = online.now();
  if (!weekEnds) { weekEnds = weekEnd(now); return; }
  if (now < weekEnds) return;
  const busy = phase === 'playing' || phase === 'countdown' || phase === 'paused' || phase === 'issuing' || phase === 'dying' || online.pending();
  if (busy) return;
  reloadSoon('week', weekKey(now), '새 주간 순위 시작!', '지금 새로고침', (seconds) => `새 주간 순위가 시작됐어요! ${seconds}초 뒤 새로고침합니다. 지난주 기록은 지난주 순위에 그대로 남아요.`);
}, 1000);
// Building numbers are painted once, so wait briefly for the font.
Promise.race([document.fonts.load('11px Galmuri11', '동점'), new Promise((r) => setTimeout(r, 1500))])
  .catch(() => {})
  .finally(() => {
    title(); booted = true; syncEntry(); requestAnimationFrame(frame);
    // Without an online service, or once its account is known, there is nothing left to change.
    const known = onlineUi.online && onlineUi.online.account().status !== 'loading';
    if (!url || known || coverExpired) uncover();
  });
