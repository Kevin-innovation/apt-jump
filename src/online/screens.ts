import { GRADE_STEPS, GRADES, gradeLine, gradeOf, MAKER_POINTS } from '../maker';
import { cleanUsername, PASSWORD_MAX, PASSWORD_MIN } from '../username';
import { cleanNickname } from '../nickname';
import { titleClasses, zoomable } from '../title-style';
import { achievementById, achievementRank } from '../achievements';
import { statIcon } from '../badges';
import { cleanTitle, LIMITS, parseMap, shownTitle, type GameMap } from '../maps';
import { mapCard, type MapActions } from '../mapscreen';
import type { MapStore } from '../mapstore';
import { timeText } from '../mapreplay';
import { AWARD_COINS, AWARD_NAMES, type AwardKind } from '../curation';
import { weekEnd, weekKey } from '../week';
import { errorText, type MapOrder, type MapTierName, type MapVersion, type ReportReason, type Online, type SharedMapInfo, type MapMine, type MapPicks, type Hall } from './types';
import { mapTier, TIER_NAMES } from '../maptier';
import { Pager } from '../pager';
import { ProfileView, runnerPicture } from './profileview';
import { applyDeco } from './shopview';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const num = (n: number) => n.toLocaleString('ko-KR');
/** Maps on a page of the shared list, in two columns: headings don't count. */
const MAPS_PER_PAGE = 10;
/** The latest view reads this many newest maps before showing: the first page full and the next one ready. */
const CARD_BATCH = 20;
/** Maps the newest feed reads before showing its first page (enough to fill it; the next pages load as they are turned to). */
const FEED_FIRST = 16;
const emptyLatest = () => ({
  loaded: [] as SharedMapInfo[], featured: [] as SharedMapInfo[], best: new Set<string>(), hot: new Set<string>(),
  cursor: null as string | null, done: false,
  /** The admin's 추천·명예 maps, and today's map and this week's challenge. */
  chosen: new Set<string>(), picks: null as MapPicks | null,
});
const PICK_TAGS = { day: '오늘의 맵', week: '주간 도전' } as const;
/** A section's name in the latest view. */
function heading(text: string): HTMLElement {
  const h = document.createElement('h3');
  h.className = 'feed-head';
  h.textContent = text;
  h.dataset.extra = '1';
  return h;
}
/** The shared list's orders: each press of the button moves to the next. */
/** The ranking's boards: the week's runs, first places on shared maps, hearts on them. */
type Board = 'week' | 'maps' | 'hearts' | 'makers';
/** Maps one more page of search results asks for. */
const FIND_STEP = 40;
const ORDER_NAMES: Record<MapOrder, string> = { new: '최신순', old: '오래된순', popular: '주간 인기순', liked: '좋아요순' };
const NEXT_ORDER: Record<MapOrder, MapOrder> = { new: 'old', old: 'popular', popular: 'liked', liked: 'new' };
/** How long a newly shared map wears its NEW tag. */
const NEW_FOR = 24 * 3_600_000;
/** How often the title looks for a newly shared map. */
const NEW_CHECK = 60_000;
const note = (text: string) => { const p = document.createElement('p'); p.className = 'keys'; p.textContent = text; return p; };
/** While the whole list loads: a spinner where the cards go, so a page never shows half its cards. */
const loading = () => {
  const p = note('불러오는 중입니다.'), spin = document.createElement('span');
  p.classList.add('list-loading');
  spin.className = 'boot-spin';
  spin.setAttribute('aria-hidden', 'true');
  spin.append(...Array.from({ length: 4 }, () => document.createElement('i')));
  p.prepend(spin);
  return p;
};

/** A scoreboard over a ranking whose first place is shared, naming everyone on it. Null otherwise. */
function tieBoard(top: readonly { rank: number; nickname: string }[], record: string): HTMLElement | null {
  const firsts = top.filter((r) => r.rank === 1);
  if (firsts.length < 2) return null;
  const board = document.createElement('div');
  board.className = 'tie-board';
  board.dataset.extra = '1';
  for (const [cls, text] of [['tie-head', `공동 1위 · ${firsts.length}명`], ['tie-names', firsts.map((r) => r.nickname).join(' · ')], ['tie-record', record]]) {
    const s = document.createElement('span');
    s.className = cls!;
    s.textContent = text!;
    board.append(s);
  }
  return board;
}

const KOREA = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** When a record was set, in Korean time to the second: YYYY.MM.DD HH:mm:ss. Empty when unknown. */
function recordedAt(at: number | undefined): HTMLTimeElement {
  const el = document.createElement('time');
  el.className = 'rank-date';
  if (at === undefined) return el;
  const p = Object.fromEntries(KOREA.formatToParts(at).map((x) => [x.type, x.value]));
  el.textContent = `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}:${p.second}`;
  el.dateTime = new Date(at).toISOString();
  el.title = `${el.textContent} (한국 시간)`;
  return el;
}

/** How hard a map has turned out, and its name: the same tiers the server's search goes by. */
function difficulty(started: number, done: number): [tier: string, label: string] {
  const tier = mapTier(started, done);
  return [tier, TIER_NAMES[tier]];
}

/** A labelled value on a card: who made it, who holds first place. */
function chip(cls: string, label: string, value: string): HTMLElement {
  const c = document.createElement('span');
  c.className = `chip ${cls}`;
  const i = document.createElement('i');
  i.textContent = label;
  c.append(i, ticker(value));
  return c;
}

/** A shared map's counts: starts, completions, this week's starts, and the completion rate as a bar in its tier's colour. */
function playStats(m: SharedMapInfo, tier: string, label: string): HTMLElement {
  // One period for all three, so the rate means something (the lifetime count has no record of old failed runs).
  const started = m.rateAttempts ?? 0, done = m.rateCompletions ?? 0, rate = started ? Math.floor((done / started) * 100) : 0;
  const row = document.createElement('div');
  row.className = 'map-stats';
  row.title = '3.7.1부터 센 값이에요';
  // Short marks, each explained on hover, so the whole row fits at a glance without scrolling.
  const parts: [string, string, string][] = [
    ['starts', `▶${num(started)}`, `플레이 ${num(started)}번`],
    ['done', `⚑${num(done)}`, `완주 ${num(done)}번`],
  ];
  parts.push(['week', `주간▶${num(m.weekStarts ?? 0)}`, `이번 주 플레이 ${num(m.weekStarts ?? 0)}번`]);
  // Stars: what a first clear pays, and so how hard the map is (the finishers' vote once three have voted).
  parts.push(['stars', `★${m.stars ?? 1}`, `처음 완주하면 별 ${m.stars ?? 1}개를 받아요 (난이도 불꽃${(m.votes ?? 0) >= 3 ? ` · 완주자 ${m.votes}명 투표` : ' · 완주율로 정함'})`]);
  // Hidden coins: filled for each one the player holds.
  if (m.secrets) parts.push(['secrets', Array.from({ length: m.secrets }, (_, i) => ((m.my?.coins ?? 0) >> i & 1 ? '◆' : '◇')).join(''), '숨은 코인 (채워진 건 내가 모은 것)']);
  const counts = document.createElement('span');
  counts.className = 'counts';
  counts.append(...parts.map(([cls, text, tip]) => {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    s.title = tip;
    return s;
  }));
  row.append(counts);
  const rateEl = document.createElement('span');
  rateEl.className = 'rate';
  rateEl.title = `완주율 ${started ? `${rate}%` : '-'} (시작한 판 중 결승선까지 간 비율)`;
  const meter = document.createElement('span'), fill = document.createElement('i');
  meter.className = 'meter';
  fill.style.width = `${started ? Math.max(rate, 3) : 0}%`;
  meter.append(fill);
  const tag = document.createElement('em');
  tag.className = `tier ${tier}`;
  tag.textContent = label;
  const text = document.createElement('span');
  text.className = 'rate-text';
  // A check in front says what the per cent is: the share of runs that reached the finish.
  text.textContent = started ? `✓${rate}%` : '✓-';
  rateEl.append(meter, text, tag);
  row.append(rateEl);
  return row;
}

/** The row of labels on a card's top left corner; the card's lines move down to make room for it. */
function cardTags(card: HTMLElement): HTMLElement {
  // A shared card has them inline at the start of its name's line, so a label never makes a card taller.
  const line = card.querySelector<HTMLElement>('.map-title');
  let row = (line ?? card).querySelector<HTMLElement>(':scope > .card-tags');
  if (!row) {
    row = document.createElement('span');
    row.className = 'card-tags';
    (line ?? card).prepend(row);
  }
  return row;
}

/** Ticker lines: text too long for its box scrolls slowly back and forth, like an LED sign, instead of wrapping. */
const tickers = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const box = target as HTMLElement, over = (box.firstElementChild as HTMLElement).scrollWidth - box.clientWidth;
    box.classList.toggle('is-moving', over > 1);
    box.style.setProperty('--shift', `${-Math.max(0, over)}px`);
    box.style.setProperty('--dur', `${Math.max(4, 3 + over / 20).toFixed(1)}s`);
  }
});
function ticker(text: string, cls = ''): HTMLElement {
  const box = document.createElement('span'), inner = document.createElement('span');
  box.className = `ticker ${cls}`.trim();
  inner.textContent = text;
  box.append(inner);
  tickers.observe(box);
  return box;
}

/** The makers' guide popup: how points come, and each grade with its reward. Built on first opening. */
function showMakerGuide(): void {
  const pop = $('maker-guide') as HTMLDialogElement, body = $('maker-guide-body');
  if (!body.childElementCount) {
    const table = (title: string, rows: [string, string][]) => {
      const h = document.createElement('h3'), dl = document.createElement('dl');
      h.textContent = title;
      for (const [k, v] of rows) {
        const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = k;
        dd.textContent = v;
        row.append(dt, dd);
        dl.append(row);
      }
      return [h, dl];
    };
    body.append(
      ...table('점수 얻는 법', [
        ['다른 사람이 내 맵 완주', `+${MAKER_POINTS.clear}점`], ['내 맵이 받은 하트', `+${MAKER_POINTS.heart}점`],
        ['오늘의 맵 · 주간 도전 선정', `+${MAKER_POINTS.pick}점`], ['추천 맵 선정', `+${MAKER_POINTS.feature[1]}점`],
        ['명예 맵 선정', `+${MAKER_POINTS.feature[2]}점`],
      ]),
      ...table('등급 (처음 오를 때 코인 보상)', GRADES.map((g) => [g.name, g.min ? `${num(g.min)}점 · 코인 ${num(g.coins)}` : '처음 시작'])),
    );
    $('maker-guide-close').addEventListener('click', () => pop.close());
    pop.addEventListener('click', (e) => { if (e.target === pop) pop.close(); });
    pop.addEventListener('keydown', (e) => e.stopPropagation());
  }
  pop.showModal();
}

/** The badges by tracked starts: what each says on hover. */
const BADGES = { best: ['BEST!', '이번 주 플레이가 가장 많은 맵'], hot: ['HOT', '이번 주 플레이가 많은 맵'] } as const;

/** Puts a card's badge on, after NEW or UPDATE where there is one, changes it, or (null) takes it off. */
function markBadge(card: HTMLElement, badge: keyof typeof BADGES | null): void {
  const had = card.querySelector('.best-tag, .hot-tag');
  if (had && had.className !== `${badge}-tag`) {
    const row = had.parentElement!;
    had.remove();
    if (!row.childElementCount) row.remove();
  }
  card.classList.toggle('is-best', badge === 'best');
  card.classList.toggle('is-hot', badge === 'hot');
  if (!badge || card.querySelector(`.${badge}-tag`)) return;
  const tag = document.createElement('span');
  tag.className = `${badge}-tag`;
  [tag.textContent, tag.title] = BADGES[badge];
  cardTags(card).append(tag);
}

/** A row of a player board (weekly, user maps): place, runner and name, badge, worn title, then two numbers. */
function boardRow(r: { rank: number; nickname: string; title?: string | null; badge?: string | null; costume?: string; deco?: string; mine: boolean }, score: string, distance: string, tied: boolean): HTMLElement {
  const row = document.createElement('div');
  row.className = r.mine ? 'rank me' : 'rank';
  applyDeco(row, r.deco);
  if (tied && r.rank === 1) row.classList.add('tied');
  // Gold, silver and bronze for the first three places.
  if (r.rank <= 3) row.dataset.top = String(r.rank);
  const cells: [string, string][] = [
    ['rank-place', String(r.rank)], ['rank-nick', r.nickname], ['rank-badge', ''], ['rank-title', r.title ?? ''],
    ['rank-score', score], ['rank-distance', distance],
  ];
  for (const [cls, t] of cells) {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = t;
    // The whole text on hover, where a column cuts it short.
    if (cls === 'rank-nick' || cls === 'rank-title') s.title = t;
    if (cls === 'rank-title' && t) { s.classList.add(...titleClasses(t)); zoomable(s, t, t); }
    // The runner in the costume they wear, before their name; the name opens their profile.
    if (cls === 'rank-nick') { s.prepend(runnerPicture(r.costume)); nickLink(s, r.nickname); }
    // The badge, left of the title: the achievement's stat on its rarity's colour.
    const badge = cls === 'rank-badge' ? achievementById(r.badge) : null;
    if (badge) {
      s.classList.add('ach-badge', `r${achievementRank(badge.id)}`);
      s.replaceChildren(statIcon(badge.stat));
      s.title = `대표 도전과제: ${badge.name}`;
    }
    row.append(s);
  }
  return row;
}

/** Makes a name open its player's profile (on a click or Enter; the board's box listens). Not for a gone account. */
function nickLink(e: HTMLElement, nickname: string, label = `${nickname}님의 프로필 보기`): void {
  if (!nickname || nickname === '(탈퇴)') return;
  e.dataset.nick = nickname;
  e.tabIndex = 0;
  e.setAttribute('role', 'button');
  e.setAttribute('aria-label', label);
  e.classList.add('nick-link');
}

/** Account, weekly ranking and shared maps. Works, with a plain notice, when nothing is connected. */
export class OnlineScreens {
  online: Online | null = null;
  /** A service exists but hasn't answered yet. */
  connecting = false;
  private ticket = 0;
  private order: MapOrder = 'new';
  /** The map times screen shows an earlier content: which of them, and the list once fetched. */
  private older = false;
  private versionAt = 0;
  private versions: MapVersion[] | null = null;
  private mapTicket = 0;
  private adminTicket = 0;
  private timesTicket = 0;
  /** The map whose ranking is open. */
  private timesOf = '';
  /** Each listed map's maker, for its records' heading: an unnamed map is called after them there too. */
  private makers = new Map<string, string>();
  private joining = false;
  /** The weekly board and a map's times, a page at a time. */
  private rankPages = new Pager($('rank-list'), $('rank-pager'), 10);
  private timePages = new Pager($('mt-list'), $('mt-pager'), 10);
  private sharedPages = new Pager($('shared-list'), $('shared-pager'), MAPS_PER_PAGE);
  private sharedItems: HTMLElement[] = [];
  /** Which board the ranking screen shows. */
  private boardKind: Board = 'week';
  /** The hearts board: this week's hearts (what is paid on Monday), or every heart. */
  private heartWeek = true;
  /** The latest view: every map read so far in list order, the badge holders' cards, and how far the feed is open. */
  private latest = emptyLatest();
  /** The player's own map cards, from the shelf: each has a share button to bring to life. */
  myCards: () => HTMLElement[] = () => [];

  /** A player's card, from their name on any board or a map's maker. */
  private profile: ProfileView;

  constructor(private store: MapStore, private maps: MapActions) {
    this.profile = new ProfileView(() => this.online, (id) => void this.playById(id), (id) => this.maps.times?.(id));
    this.profile.watch($('rank-list'), $('mt-list'), $('shared-list'));
    ($('auth-form') as HTMLFormElement).addEventListener('submit', (e) => { e.preventDefault(); void this.enter(); });
    $('auth-switch').addEventListener('click', () => { this.setJoining(!this.joining); this.say(''); $('auth-id').focus(); });
    this.setJoining(false);
    $('rank-logout').addEventListener('click', () => this.signOut());
    $('rank-week').addEventListener('click', () => this.showBoard('week'));
    $('rank-maps').addEventListener('click', () => this.showBoard('maps'));
    $('rank-hearts').addEventListener('click', () => this.showBoard('hearts'));
    $('rank-makers').addEventListener('click', () => this.showBoard('makers'));
    for (const b of $('rank-span').querySelectorAll<HTMLButtonElement>('[data-span]')) b.addEventListener('click', () => {
      this.heartWeek = b.dataset.span === 'week';
      this.rankPages.set([note('불러오는 중입니다.')]);
      void this.refreshBoard();
    });
    const form = $('nick-form') as HTMLFormElement;
    form.addEventListener('submit', (e) => { e.preventDefault(); void this.rename(); });
    ($('map-rename-title') as HTMLInputElement).maxLength = LIMITS.title;
    $('map-rename').addEventListener('submit', (e) => { e.preventDefault(); void this.saveName(); });
    $('map-rename-cancel').addEventListener('click', () => this.closeName());
    // Keys typed in the box are its own: not the pager's arrows, and Esc only closes the box.
    $('map-rename').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); this.closeName(); } });
    $('shared-order').addEventListener('click', () => { this.order = NEXT_ORDER[this.order]; void this.refreshMaps(); });
    $('map-find').addEventListener('submit', (e) => { e.preventDefault(); void this.refreshMaps(); });
    $('hall-open').addEventListener('click', () => void this.openHall());
    $('map-find-tier').addEventListener('change', () => void this.refreshMaps());
    $('map-find-clear').addEventListener('click', () => {
      ($('map-find-text') as HTMLInputElement).value = '';
      ($('map-find-tier') as HTMLSelectElement).value = '';
      void this.refreshMaps();
    });
    $('mt-like').addEventListener('click', () => void this.like());
    $('mt-report').addEventListener('click', () => {
      if (($('mt-report') as HTMLButtonElement).disabled) return;
      if (!this.signedIn) { $('mt-mine').textContent = '로그인하면 좋아요와 신고를 할 수 있어요.'; return; }
      this.askReason(true);
    });
    $('mt-reasons-cancel').addEventListener('click', () => this.askReason(false));
    for (const b of $('mt-reasons').querySelectorAll<HTMLButtonElement>('[data-reason]')) b.addEventListener('click', () => void this.report(b.dataset.reason as ReportReason));
    $('mt-now').addEventListener('click', () => this.showVersions(false));
    $('mt-old').addEventListener('click', () => this.showVersions(true));
    $('mt-newer').addEventListener('click', () => this.showVersions(true, this.versionAt - 1));
    $('mt-older').addEventListener('click', () => this.showVersions(true, this.versionAt + 1));
    setInterval(() => { if (!$('ranking').hidden) this.countdown(); }, 1000);
    // Someone else may share a map while the title waits: ask again now and then, only while it can be seen.
    setInterval(() => { if (!$('title').hidden && !document.hidden) void this.refreshNewMaps(); }, NEW_CHECK);
    this.refresh();
  }

  attach(online: Online): void {
    this.online = online;
    this.connecting = false;
    online.onAccount(() => this.refresh());
    this.refresh();
    void this.refreshNewMaps();
  }

  private newTicket = 0;
  private newTimer = 0;
  /** The title's NEW on the user maps button: up while some map is as new as the cards' own NEW tag. */
  async refreshNewMaps(): Promise<void> {
    const online = this.online, ticket = ++this.newTicket;
    if (!online) return;
    // Today's challenge on the title: how many of the two picks the player has cleared.
    void Promise.resolve().then(() => online.mapPicks()).then((p) => {
      const chip = $('pick-chip'), all = [p.day, p.week].filter((x) => x !== null);
      chip.hidden = !all.length;
      chip.textContent = `오늘의 도전 ${all.filter((x) => x.cleared).length}/${all.length}`;
      chip.title = all.map((x) => `${shownTitle(x.title, x.author)} (${x.cleared ? '완주' : `코인 +${num(x.coins)}`})`).join(' · ');
    }, () => {});
    try {
      const at = await online.newestMap();
      if (ticket === this.newTicket) this.showNewMaps(at === null ? 0 : at + NEW_FOR - online.now());
    } catch { /* no answer: what shows stays, until its time is up */ }
  }
  /** Shows the label for `left` more milliseconds. */
  private showNewMaps(left: number): void {
    clearTimeout(this.newTimer);
    const on = left > 0;
    $('maps-new').hidden = !on;
    if (on) $('title-maps').setAttribute('aria-label', '유저 맵, 새 공유 맵 있음');
    else $('title-maps').removeAttribute('aria-label');
    // A page left open takes it down when the day is over.
    if (on) this.newTimer = window.setTimeout(() => this.showNewMaps(0), Math.min(left, NEW_FOR));
  }

  /** Signed in, with the nickname that ranking and maps show. */
  get signedIn(): boolean { const a = this.online?.account(); return a?.status === 'in' && a.nickname !== null; }
  private say(text: string): void { $('rank-msg').textContent = text; }

  setJoining(on: boolean): void {
    this.joining = on;
    this.title();
    $('auth-go').textContent = on ? '가입하고 시작' : '로그인';
    $('auth-switch').textContent = on ? '이미 계정이 있어요' : '처음이에요 · 회원가입';
    $('auth-nick-row').hidden = !on;
    document.querySelectorAll<HTMLElement>('#auth-form .join-only').forEach((e) => { e.hidden = !on; });
    ($('auth-nick') as HTMLInputElement).required = on;
    const pass = $('auth-pass') as HTMLInputElement;
    pass.setAttribute('autocomplete', on ? 'new-password' : 'current-password');
    pass.setAttribute('aria-describedby', on ? 'auth-pass-help rank-msg' : 'rank-msg');
  }

  private title(): void {
    const a = this.online?.account();
    $('account-title').textContent = a?.status === 'in' ? '내 계정' : this.joining ? '회원가입' : '로그인';
  }

  /** The account screen: sign-up (true), log-in (false), or as it is (null). */
  openAccount(joining: boolean | null): void {
    this.say('');
    if (joining !== null) this.setJoining(joining);
    this.refresh();
  }

  signOut(): void {
    void this.online?.signOut().catch((e) => this.say(errorText(e)));
  }

  /** Signs in, or makes an account: what the form shows. */
  private async enter(): Promise<void> {
    const online = this.online, go = $('auth-go') as HTMLButtonElement, swap = $('auth-switch') as HTMLButtonElement;
    if (!online || go.disabled) return;
    const id = $('auth-id') as HTMLInputElement, pass = $('auth-pass') as HTMLInputElement, nick = $('auth-nick') as HTMLInputElement;
    const joining = this.joining;
    const refuse = (box: HTMLInputElement, text: string) => { this.say(text); box.focus(); };
    const nickname = cleanNickname(nick.value);
    if (joining) {
      if (!cleanUsername(id.value)) return refuse(id, '아이디는 영문으로 시작하는 4~20자의 영문·숫자·밑줄로 정해 주세요.');
      const n = [...pass.value].length;
      if (n < PASSWORD_MIN || n > PASSWORD_MAX) return refuse(pass, `비밀번호는 ${PASSWORD_MIN}자 이상 ${PASSWORD_MAX}자 이하로 정해 주세요.`);
      if (!nickname) return refuse(nick, '닉네임은 2~16자의 글자·숫자로 정해 주세요.');
    } else if (!id.value || !pass.value) return refuse(id.value ? pass : id, '아이디와 비밀번호를 입력해 주세요.');
    go.disabled = swap.disabled = true;
    this.say(joining ? '가입하는 중입니다.' : '로그인하는 중입니다.');
    try {
      if (joining) await online.signUp(id.value, pass.value, nickname!);
      else await online.signIn(id.value, pass.value);
      this.say(joining ? '가입했습니다. 이제 달리면 순위에 오릅니다!' : '로그인했습니다.');
      pass.value = nick.value = '';
      this.setJoining(false);
      (document.activeElement as HTMLElement | null)?.blur();
    } catch (e) {
      this.say(errorText(e));
      if (!joining) pass.value = '';
    }
    go.disabled = swap.disabled = false;
  }

  private async rename(): Promise<void> {
    const box = $('nick') as HTMLInputElement;
    const v = cleanNickname(box.value);
    if (!v) { this.say('닉네임은 2~16자의 글자·숫자로 정해 주세요.'); return; }
    try {
      box.value = (await this.online?.setNickname(v)) ?? v;
      box.blur();
      this.say('닉네임을 바꿨습니다.');
      void this.refreshBoard();
    } catch (e) { this.say(errorText(e)); }
  }

  /** Account parts, and whatever screen is open. */
  refresh(): void {
    const a = this.online?.account();
    $('rank-off').hidden = !!this.online;
    $('rank-off').textContent = this.connecting ? '온라인에 연결하는 중이에요.' : '순위는 온라인 연결 뒤에 보여요.';
    $('account-off').hidden = !!this.online;
    $('account-off').textContent = this.connecting ? '온라인에 연결하는 중이에요.' : '온라인 연결을 준비하고 있어요.';
    $('auth-form').hidden = a?.status !== 'out';
    $('rank-account').hidden = a?.status !== 'in';
    $('rank-wait').hidden = a?.status !== 'loading';
    this.title();
    if (a?.status === 'in') {
      const box = $('nick') as HTMLInputElement;
      if (document.activeElement !== box) box.value = a.nickname ?? '';
    }
    if (a?.status === 'in' && a.nickname === null) this.say('순위에 보일 닉네임을 정해 주세요.');
    // Only decides whether the button shows: every admin call is checked by the server.
    const admin = [$('admin-open'), $('title-admin')], asked = ++this.adminTicket;
    for (const b of admin) b.hidden = true;
    // A late answer, from before a log-out or another account, changes nothing.
    if (a?.status === 'in') void this.online?.admin.amI().then((yes) => { if (asked === this.adminTicket) for (const b of admin) b.hidden = !yes; }, () => {});
    if (!$('ranking').hidden) void this.refreshBoard();
    if (!$('maps').hidden) void this.refreshMaps();
  }

  /** The ranking screen on one of its boards; `fromMaps` offers the way back to the map list. */
  openRanking(kind: Board = 'week', fromMaps = false): void {
    this.say('');
    $('rank-to-maps').hidden = !fromMaps;
    this.showBoard(kind);
    this.refresh();
  }

  private showBoard(kind: Board): void {
    if (this.boardKind !== kind) this.rankPages.set([note('불러오는 중입니다.')]);
    this.boardKind = kind;
    $('rank-week').setAttribute('aria-selected', String(kind === 'week'));
    $('rank-maps').setAttribute('aria-selected', String(kind === 'maps'));
    $('rank-hearts').setAttribute('aria-selected', String(kind === 'hearts'));
    $('rank-makers').setAttribute('aria-selected', String(kind === 'makers'));
    $('rank-span').hidden = kind !== 'hearts';
    $('rank-mine').textContent = '';
    if (!$('ranking').hidden) void this.refreshBoard();
  }

  private countdown(): void {
    const el = $('rank-reset');
    if (this.boardKind !== 'week') return;
    if (!this.online) { el.textContent = ''; return; }
    const now = this.online.now();
    const left = Math.max(0, Math.floor((weekEnd(now) - now) / 1000));
    el.textContent = `${weekKey(now)} 주간 · 초기화까지 ${Math.floor(left / 86400)}일 ${Math.floor(left / 3600) % 24}시간 ${Math.floor(left / 60) % 60}분 ${left % 60}초`;
    // Recorded first: refreshing comes back through here.
    const week = weekKey(now), before = el.dataset.week;
    el.dataset.week = week;
    if (before && before !== week) void this.refreshBoard();
  }

  async refreshBoard(): Promise<void> {
    if (this.boardKind !== 'week') { await this.refreshLeaders(); return; }
    const mine = $('rank-mine');
    this.countdown();
    if (!this.online) { this.rankPages.set([]); mine.textContent = ''; return; }
    const ticket = ++this.ticket;
    try {
      const b = await this.online.board(weekKey(this.online.now()));
      if (ticket !== this.ticket) return;
      const tied = tieBoard(b.top, `${num(b.top[0]?.score ?? 0)}점`);
      const rows = b.top.map((r) => boardRow(r, `${num(r.score)}점`, `${num(r.distance)}m`, !!tied));
      this.rankPages.set(b.top.length ? [...(tied ? [tied] : []), ...rows] : [note('이번 주 기록이 아직 없습니다. 첫 주자가 되어 보세요!')], true);
      mine.textContent = b.mine ? `내 순위 ${b.mine.rank === null ? '1000위 밖' : `${b.mine.rank}위`} · ${num(b.mine.score)}점`
        : this.signedIn ? '이번 주 내 기록이 없습니다.' : '로그인하고 달리면 순위에 오릅니다.';
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.rankPages.set([note(errorText(e))]);
      mine.textContent = '';
    }
  }

  /** Players by how many shared maps they hold first place on, or makers by the hearts on their maps. */
  private async refreshLeaders(): Promise<void> {
    if (this.boardKind === 'makers') { await this.refreshMakers(); return; }
    const mine = $('rank-mine'), info = $('rank-reset'), kind = this.boardKind, hearts = kind === 'hearts';
    const week = hearts && this.heartWeek;
    for (const b of $('rank-span').querySelectorAll<HTMLButtonElement>('[data-span]')) b.setAttribute('aria-pressed', String((b.dataset.span === 'week') === this.heartWeek));
    const how = week ? '이번 주에 받은 하트를 제작자마다 더해요. 월요일에 1~3위에게 코인을 드려요.'
      : hearts ? '제작자마다 공유한 맵들이 받은 하트를 모두 더해요.' : '맵마다 1등(가장 빠른 기록을 먼저 낸 사람)을 세어요.';
    info.textContent = how;
    if (!this.online) { this.rankPages.set([]); mine.textContent = ''; return; }
    const ticket = ++this.ticket;
    try {
      const b = await this.online.mapLeaders(week ? 'heartsWeek' : hearts ? 'hearts' : 'firsts');
      if (ticket !== this.ticket || this.boardKind !== kind || (hearts && week !== this.heartWeek)) return;
      const count = (n: number) => (hearts ? `♥ ${num(n)}` : `1등 ${num(n)}개`);
      const tied = tieBoard(b.top, hearts ? `하트 ${num(b.top[0]?.firsts ?? 0)}개` : `${num(b.top[0]?.firsts ?? 0)}개 맵 1등`);
      const rows = b.top.map((r) => boardRow(r, count(r.firsts), '', !!tied));
      info.textContent = week ? how : `공유 맵 ${num(b.maps)}개 · ${how}`;
      this.rankPages.set(b.top.length ? [...(tied ? [tied] : []), ...rows] : [note(week ? '이번 주에 하트를 받은 맵이 아직 없어요.' : hearts ? '아직 하트를 받은 맵이 없어요.' : '아직 1등 기록이 있는 맵이 없어요.')], true);
      mine.textContent = b.mine ? `내 순위 ${b.mine.rank}위 · ${hearts ? `하트 ${num(b.mine.firsts)}개` : `${num(b.mine.firsts)}개 맵 1등`}`
        : hearts ? (this.signedIn ? '아직 내 맵이 받은 하트가 없어요.' : '로그인하고 맵을 공유하면 하트를 받을 수 있어요.')
        : this.signedIn ? '아직 1등인 맵이 없어요. 도전해 보세요!' : '로그인하고 맵을 완주하면 순위에 올라요.';
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.rankPages.set([note(errorText(e))]);
      mine.textContent = '';
    }
  }

  /** Makers by their points: other players' clears, hearts, featuring and picks of their maps. */
  private async refreshMakers(): Promise<void> {
    const mine = $('rank-mine');
    // One short line and a button: the whole guide waits in a popup.
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'small guide-open';
    open.textContent = '등급 안내';
    open.addEventListener('click', () => showMakerGuide());
    $('rank-reset').replaceChildren('내 맵이 사랑받을수록 등급이 올라요 ', open);
    if (!this.online) { this.rankPages.set([]); mine.textContent = ''; return; }
    const ticket = ++this.ticket;
    try {
      const b = await this.online.mapLeaders('points');
      if (ticket !== this.ticket || this.boardKind !== 'makers') return;
      const rows = b.top.map((r) => {
        const row = boardRow(r, `${num(r.firsts)}점`, GRADES[gradeOf(r.firsts)]!.name, false), tag = row.querySelector<HTMLElement>('.rank-distance');
        // The grade: what it means, on hover.
        if (tag) tag.title = `제작 등급 · ${GRADE_STEPS}`;
        return row;
      });
      this.rankPages.set(rows.length ? rows : [note('아직 제작 점수가 있는 제작자가 없어요.')], true);
      mine.textContent = b.mine ? `내 순위 ${b.mine.rank}위 · ${num(b.mine.firsts)}점 · ${gradeLine(b.mine.firsts)}`
        : this.signedIn ? '맵을 공유하고 다른 사람이 완주하면 점수가 쌓여요.' : '로그인하고 맵을 공유하면 제작 순위에 올라요.';
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.rankPages.set([note(errorText(e))]);
      mine.textContent = '';
    }
  }

  // ---- A map's times -----------------------------------------------------

  /** Switches the map times between the current content and the earlier ones. */
  private showVersions(older: boolean, at = 0): void {
    // Coming to the earlier ones asks for the list afresh: an update may have added one.
    if (older && !this.older) this.versions = null;
    this.older = older;
    this.versionAt = at;
    this.timePages.set([note('불러오는 중입니다.')]);
    $('mt-mine').textContent = '';
    void this.refreshTimes();
  }

  openTimes(id: string): void {
    this.timesOf = id;
    void this.refreshSocial();
    this.older = false;
    this.versions = null;
    this.versionAt = 0;
    $('mt-title').textContent = '';
    this.timePages.set([note('불러오는 중입니다.')]);
    $('mt-mine').textContent = '';
    void this.refreshTimes();
  }

  /** Likes and the report button of the map whose times are shown. */
  private async refreshSocial(): Promise<void> {
    const id = this.timesOf, box = $('mt-social'), like = $('mt-like') as HTMLButtonElement, report = $('mt-report') as HTMLButtonElement;
    box.hidden = true;
    const s = this.online && id ? await this.online.mapSocial(id).catch(() => null) : null;
    if (!s || id !== this.timesOf) return;
    box.hidden = false;
    like.textContent = `${s.liked ? '♥' : '♡'} 좋아요 ${num(s.likes)}`;
    like.setAttribute('aria-pressed', String(s.liked));
    // Always pressable (signed out, a press says to sign in), never greyed out: only one's own map can't be liked.
    like.disabled = s.mine;
    like.classList.toggle('unplayed', !s.mine && this.signedIn && !s.played && !s.liked);
    like.title = s.mine ? '내 맵이에요' : this.signedIn && !s.played && !s.liked ? '한 번 플레이하면 누를 수 있어요' : '';
    report.hidden = s.mine;
    report.disabled = s.reported;
    report.textContent = s.reported ? '신고함' : '신고';
    $('mt-reasons').hidden = true;
  }
  private async like(): Promise<void> {
    const id = this.timesOf, b = $('mt-like') as HTMLButtonElement;
    if (!id || !this.online || b.disabled) return;
    if (!this.signedIn) { $('mt-mine').textContent = '로그인하면 좋아요와 신고를 할 수 있어요.'; return; }
    if (b.classList.contains('unplayed')) { $('mt-mine').textContent = '한 번 플레이한 맵에만 하트를 누를 수 있어요.'; return; }
    b.disabled = true;
    try { await this.online.likeMap(id); } catch (e) { $('mt-mine').textContent = errorText(e); }
    await this.refreshSocial();
  }
  /** Asks why, with a button per reason; one of them sends the report. */
  private askReason(open: boolean): void {
    $('mt-reasons').hidden = !open;
    $('mt-social').hidden = open;
    if (open) ($('mt-reasons').querySelector('button') as HTMLButtonElement).focus();
  }
  private async report(reason: ReportReason): Promise<void> {
    const id = this.timesOf;
    if (!id || !this.online) return;
    this.askReason(false);
    try { await this.online.reportMap(id, reason); $('mt-mine').textContent = '신고했어요. 관리자가 확인할게요.'; } catch (e) { $('mt-mine').textContent = errorText(e); }
    await this.refreshSocial();
  }

  /** After a shared map is finished: a heart on the result, for the map just played. Null takes it away. */
  offerLike(id: string | null): void {
    const row = $('r-like-row'), b = $('r-like') as HTMLButtonElement;
    row.hidden = true;
    b.onclick = null;
    if (!id || !this.online || !this.signedIn) return;
    const show = (s: { liked: boolean; likes: number }) => {
      b.textContent = `${s.liked ? '♥ 좋아요 취소' : '♡ 이 맵 좋아요'} · ${num(s.likes)}`;
      b.setAttribute('aria-pressed', String(s.liked));
    };
    void this.online.mapSocial(id).then((s) => {
      // Not one's own map, and only while the result is still about it.
      if (!s || s.mine || b.dataset.map !== id) return;
      show(s);
      row.hidden = false;
      b.onclick = () => {
        b.disabled = true;
        this.online!.likeMap(id).then(show, (e) => { b.textContent = errorText(e); }).finally(() => { b.disabled = false; });
      };
    }, () => {});
    b.dataset.map = id;
  }

  /** After a verified clear of someone else's map: 1 to 10 stars for how hard it was, changeable. */
  offerStars(id: string | null, vote = 0): void {
    const box = $('r-stars');
    box.hidden = true;
    box.querySelectorAll('button').forEach((b) => b.remove());
    if (!id || !this.online || !this.signedIn) return;
    const label = box.firstElementChild as HTMLElement;
    const mark = (n: number) => box.querySelectorAll('button').forEach((b, i) => { b.setAttribute('aria-pressed', String(i + 1 === n)); b.classList.toggle('lit', i + 1 < n); });
    for (let n = 1; n <= 10; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(n);
      b.title = `불꽃 ${n}개`;
      b.addEventListener('click', () => {
        mark(n);
        this.online!.rateMap(id, n).then(
          (r) => { label.textContent = `🔥${n}개를 줬어요 · 평균 🔥${r.stars.toFixed(1)} (${num(r.votes)}명)`; },
          (e) => { label.textContent = errorText(e); },
        );
      });
      box.append(b);
    }
    label.textContent = '난이도 🔥 (1 쉬움 ~ 10 극악)';
    mark(vote);
    box.hidden = false;
  }

  async refreshTimes(): Promise<void> {
    const mine = $('mt-mine'), ticket = ++this.timesTicket;
    const older = this.older;
    $('mt-now').setAttribute('aria-selected', String(!older));
    $('mt-old').setAttribute('aria-selected', String(older));
    if (!older) $('mt-version').hidden = true;
    if (!this.online || !this.timesOf) { this.timePages.set([note('기록은 온라인 연결 뒤에 보여요.')]); return; }
    try {
      let version: MapVersion | undefined;
      if (older) {
        const list = this.versions ?? await this.online.mapVersions(this.timesOf);
        if (ticket !== this.timesTicket) return;
        this.versions = list;
        this.versionAt = Math.max(0, Math.min(list.length - 1, this.versionAt));
        version = list[this.versionAt];
        $('mt-version').hidden = !version;
        $('mt-title').textContent = '';
        if (!version) { this.timePages.set([note('기록이 남은 이전 버전이 없어요.')]); mine.textContent = ''; return; }
        $('mt-version-label').replaceChildren(`${version.title} · ${this.versionAt + 1}/${list.length}`, recordedAt(version.sharedAt));
        ($('mt-newer') as HTMLButtonElement).disabled = this.versionAt === 0;
        ($('mt-older') as HTMLButtonElement).disabled = this.versionAt === list.length - 1;
      }
      const b = await this.online.mapBoard(this.timesOf, version?.bodyId);
      if (ticket !== this.timesTicket) return;
      if (!b) { this.timePages.set([note('내려간 맵입니다.')]); mine.textContent = ''; return; }
      if (!older) $('mt-title').textContent = shownTitle(b.title, this.makers.get(this.timesOf));
      const tied = tieBoard(b.top, b.top[0] ? timeText(b.top[0].timeMs) : '');
      const rows = b.top.map((r) => {
        const row = document.createElement('div');
        row.className = r.mine ? 'rank time me' : 'rank time';
        if (tied && r.rank === 1) row.classList.add('tied');
        // Gold, silver and bronze for the first three places.
        if (r.rank <= 3) row.dataset.top = String(r.rank);
        for (const [cls, t] of [['rank-place', String(r.rank)], ['rank-nick', r.nickname], ['rank-record', timeText(r.timeMs)]] as const) {
          const s = document.createElement('span');
          s.className = cls;
          s.textContent = t;
          if (cls === 'rank-nick') { s.title = t; nickLink(s, t); }
          row.append(s);
        }
        row.append(recordedAt(r.achievedAt));
        return row;
      });
      this.timePages.set(b.top.length ? [...(tied ? [tied] : []), ...rows] : [note('아직 완주 기록이 없어요.')], true);
      mine.textContent = b.mine ? `내 기록 ${b.mine.rank === null ? '1000위 밖' : `${b.mine.rank}위`} · ${timeText(b.mine.timeMs)}`
        : older ? '이 버전에는 내 기록이 없어요.' : this.signedIn ? '내 완주 기록이 없어요.' : '로그인하면 기록이 등록돼요.';
      // Its date has a line of its own.
      if (b.mine?.achievedAt !== undefined) mine.append(recordedAt(b.mine.achievedAt));
    } catch (e) {
      if (ticket !== this.timesTicket) return;
      this.timePages.set([note(errorText(e))]);
      mine.textContent = '';
    }
  }

  // ---- Shared maps -------------------------------------------------------

  async refreshMaps(): Promise<void> {
    this.closeName();
    $('shared-order').hidden = !this.online;
    $('shared-order').textContent = ORDER_NAMES[this.order];
    $('map-find').hidden = !this.online;
    $('map-find-clear').hidden = !this.finding;
    // The order button means nothing over search results.
    ($('shared-order') as HTMLButtonElement).disabled = !!this.finding;
    this.shelf();
    void this.quota();
    this.sharedPages.more = null;
    this.sharedPages.total = null;
    if (!this.online) {
      this.sharedPages.set([note(this.connecting ? '온라인에 연결하는 중입니다.' : '온라인 공유는 준비하고 있습니다. 맵 파일을 내려받아 주고받을 수 있어요.')]);
      return;
    }
    const ticket = ++this.mapTicket;
    // The latest view has this week's most played over the newest maps; every view is shown a page at a time, and
    // turning past the last page read fetches more.
    this.sharedPages.set([loading()]);
    if (this.finding) { await this.found(ticket); return; }
    if (this.order !== 'new') { this.sharedItems = []; await this.page(null, ticket); return; }
    this.latest = emptyLatest();
    try {
      await this.fill(ticket, FEED_FIRST);
      if (ticket === this.mapTicket) this.showLatest(false);
    } catch (e) {
      if (ticket === this.mapTicket) this.sharedPages.set([note(errorText(e))]);
    }
  }

  /** The feed: every map read that holds no badge, in the order read. */
  private feed(): SharedMapInfo[] {
    const s = this.latest, picked = new Set([s.picks?.day?.mapId, s.picks?.week?.mapId]);
    return s.loaded.filter((m) => !s.best.has(m.id) && !s.hot.has(m.id) && !s.chosen.has(m.id) && !picked.has(m.id));
  }

  /** Reads pages until the feed has `want` maps (or there are no more), then the badge holders' cards. */
  private async fill(ticket: number, want: number): Promise<void> {
    const s = this.latest, online = this.online!;
    let read = false;
    if (!s.picks) s.picks = await online.mapPicks().catch(() => null);
    while (!s.done && (!read || this.feed().length < want)) {
      const r = await online.listMaps('new', s.cursor);
      if (ticket !== this.mapTicket) return;
      read = true;
      const had = new Set(s.loaded.map((m) => m.id));
      s.loaded.push(...r.page.filter((m) => !had.has(m.id)));
      // Counts move: the latest answer says who holds the badges now. One who lost it is back in the feed by itself.
      s.best = new Set(r.bestIds ?? []);
      s.hot = new Set(r.hotIds ?? []);
      s.chosen = new Set(r.featuredIds ?? []);
      s.cursor = r.continueCursor;
      s.done = r.isDone;
      this.sharedPages.total = r.total ?? null;
    }
    const ids = [...new Set([s.picks?.day?.mapId, s.picks?.week?.mapId, ...s.chosen, ...s.best, ...s.hot].filter((x): x is string => !!x))], cards: SharedMapInfo[] = [];
    for (let i = 0; i < ids.length; i += CARD_BATCH) {
      cards.push(...await online.mapCards(ids.slice(i, i + CARD_BATCH)));
      if (ticket !== this.mapTicket) return;
    }
    s.featured = cards;
  }

  /** This week's most played (BEST! first, then by plays this week), then the newest maps. */
  private showLatest(keep: boolean): void {
    const s = this.latest, ticket = this.mapTicket;
    const card = (m: SharedMapInfo) => {
      const el = this.card(m);
      markBadge(el, s.best.has(m.id) ? 'best' : s.hot.has(m.id) ? 'hot' : null);
      return el;
    };
    const byId = new Map(s.featured.map((m) => [m.id, m]));
    // Today's challenge first: the map of the day and the week's, each tagged, then the admin's picks.
    const picks = (['day', 'week'] as const).flatMap((k) => {
      const p = s.picks?.[k], m = p && byId.get(p.mapId);
      if (!m) return [];
      const el = card(m), tag = document.createElement('span');
      tag.className = 'pick-tag';
      tag.textContent = p.cleared ? `${PICK_TAGS[k]} ✓` : PICK_TAGS[k];
      tag.title = p.cleared ? '완주 보상을 받았어요' : `완주하면 코인 +${num(p.coins)}`;
      cardTags(el).prepend(tag);
      return [el];
    });
    const shown = new Set([s.picks?.day?.mapId, s.picks?.week?.mapId]);
    const chosen = [...s.chosen].filter((id) => !shown.has(id)).map((id) => byId.get(id)).filter((m): m is SharedMapInfo => !!m);
    for (const m of chosen) shown.add(m.id);
    const top = s.featured.filter((m) => !shown.has(m.id) && (s.best.has(m.id) || s.hot.has(m.id))).sort((a, b) => (b.weekStarts ?? 0) - (a.weekStarts ?? 0));
    // No empty cell: a section with an odd count takes the most played of the newest maps from the feed. Only the
    // first page's worth is drawn on, which never changes as more pages load, so later pages don't shift.
    const rest = this.feed();
    const fillOdd = <T>(list: T[], wrap: (m: SharedMapInfo) => T): T[] => {
      const pool = rest.slice(0, MAPS_PER_PAGE);
      if (list.length % 2 === 0 || !pool.length) return list;
      const m = pool.reduce((a, b) => ((b.weekStarts ?? 0) > (a.weekStarts ?? 0) ? b : a));
      rest.splice(rest.indexOf(m), 1);
      return [...list, wrap(m)];
    };
    const picksFull = fillOdd(picks, card), chosenFull = fillOdd(chosen, (m) => m), topFull = fillOdd(top, (m) => m);
    const feed = rest.map(card);
    const items = [...(picksFull.length ? [heading('오늘의 도전'), ...picksFull] : []), ...(chosenFull.length ? [heading('추천 맵'), ...chosenFull.map(card)] : []),
      ...(topFull.length ? [heading('인기 맵'), ...topFull.map(card)] : []), ...(feed.length ? [heading('최신 맵'), ...feed] : [])];
    this.sharedItems = items;
    this.sharedPages.more = s.done ? null : async () => {
      try {
        await this.fill(ticket, this.feed().length + MAPS_PER_PAGE);
        if (ticket === this.mapTicket) this.showLatest(true);
      } catch (e) { if (ticket === this.mapTicket) this.tell(errorText(e)); }
    };
    this.sharedPages.set(items.length ? items : [note('아직 공유된 맵이 없습니다.')], keep);
  }

  /** The oldest first or this week's most played: one page read after another, as the pages are turned. */
  private async page(cursor: string | null, ticket: number): Promise<void> {
    try {
      const r = await this.online!.listMaps(this.order, cursor);
      if (ticket !== this.mapTicket) return;
      const items = [...this.sharedItems, ...r.page.map((m) => this.card(m))];
      // Each answer carries the leaders as they are now: cards already loaded follow it too.
      const best = new Set(r.bestIds ?? []), hot = new Set(r.hotIds ?? []);
      for (const item of items) {
        const id = item.dataset.mapId;
        if (id) markBadge(item, best.has(id) ? 'best' : hot.has(id) ? 'hot' : null);
      }
      this.sharedItems = items;
      this.sharedPages.more = r.isDone ? null : () => this.page(r.continueCursor, ticket);
      this.sharedPages.total = r.total ?? null;
      const empty = this.order === 'popular' ? '이번 주에 플레이된 맵이 아직 없어요.' : this.order === 'liked' ? '아직 좋아요를 받은 맵이 없어요.' : '아직 공유된 맵이 없습니다.';
      this.sharedPages.set(items.length ? items : [note(empty)], cursor !== null);
    } catch (e) {
      if (ticket !== this.mapTicket) return;
      if (cursor === null) this.sharedPages.set([note(errorText(e))]); else this.tell(errorText(e));
    }
  }

  private tell(text: string): void { $('maps-msg').textContent = text; }

  /** The search asked, or null when the list is the ordinary one. */
  private get finding(): { text: string; tier: MapTierName | null } | null {
    const text = ($('map-find-text') as HTMLInputElement).value.trim(), tier = ($('map-find-tier') as HTMLSelectElement).value as MapTierName | '';
    return text || tier ? { text, tier: tier || null } : null;
  }
  /** The maps the search finds, newest first, on pages of their own; turning past the last asks for more. */
  private async found(ticket: number, limit = FIND_STEP): Promise<void> {
    const f = this.finding!;
    try {
      const r = await this.online!.findMaps(f.text, f.tier, limit);
      if (ticket !== this.mapTicket) return;
      const best = new Set(r.bestIds ?? []), hot = new Set(r.hotIds ?? []);
      const items = r.page.map((m) => {
        const el = this.card(m);
        markBadge(el, best.has(m.id) ? 'best' : hot.has(m.id) ? 'hot' : null);
        return el;
      });
      this.sharedItems = items;
      this.sharedPages.more = r.more ? () => this.found(ticket, limit + FIND_STEP) : null;
      this.sharedPages.total = null;
      this.sharedPages.set(items.length ? [heading(`찾은 맵 ${items.length}${r.more ? '+' : ''}개`), ...items] : [note('찾는 맵이 없어요.')], limit > FIND_STEP);
    } catch (e) { if (ticket === this.mapTicket) this.sharedPages.set([note(errorText(e))]); }
  }

  /** How many new maps the player may still share today, by the shelf. */
  private async quota(): Promise<void> {
    const box = $('share-left');
    const q = this.online && this.signedIn ? await this.online.shareQuota().catch(() => null) : null;
    box.hidden = !q;
    if (q) { box.textContent = `오늘 남은 공유 ${q.left}/${q.max}`; box.classList.toggle('none', q.left === 0); }
  }

  /** The shared map being renamed. */
  private naming = '';
  private openName(id: string, title: string): void {
    this.naming = id;
    const box = $('map-rename-title') as HTMLInputElement;
    box.value = title;
    ($('map-rename-save') as HTMLButtonElement).disabled = false;
    $('map-rename-msg').textContent = '';
    $('map-rename').hidden = false;
    box.focus();
  }
  private closeName(): void { this.naming = ''; $('map-rename').hidden = true; }
  private async saveName(): Promise<void> {
    const id = this.naming, online = this.online, save = $('map-rename-save') as HTMLButtonElement;
    if (!id || !online || save.disabled) return;
    const title = cleanTitle(($('map-rename-title') as HTMLInputElement).value);
    if (!title) { $('map-rename-msg').textContent = '맵 이름을 입력해 주세요.'; return; }
    save.disabled = true;
    try {
      const stored = await online.renameMap(id, title);
      this.store.rename(id, stored);
      // Rebuilds the shelf's cards too, then the shared list.
      if (this.maps.renamed) this.maps.renamed(); else void this.refreshMaps();
      this.tell('맵 이름을 바꿨어요.');
    } catch (e) {
      if (this.naming !== id) return;
      $('map-rename-msg').textContent = errorText(e);
      save.disabled = false;
    }
  }

  /** Plays a shared map from anywhere (a profile's list), checked like any other. */
  private async playById(id: string): Promise<void> {
    try {
      const json = await this.online!.getMap(id);
      const r = json ? parseMap(json) : null;
      if (!r?.map || r.problems.length) { window.alert('이 맵을 열 수 없습니다.'); return; }
      if (this.maps.playShared) this.maps.playShared(r.map, id); else this.maps.play(r.map, null);
    } catch (e) { window.alert(errorText(e)); }
  }

  /** Runs f with the map, checked again here: nothing from the network is trusted as it is. */
  private async open(id: string, f: (m: GameMap) => void): Promise<void> {
    try {
      const json = await this.online!.getMap(id);
      const r = json ? parseMap(json) : null;
      if (!r?.map || r.problems.length) { this.tell('이 맵을 열 수 없습니다.'); return; }
      if (!$('maps').hidden) f(r.map);
    } catch (e) { this.tell(errorText(e)); }
  }

  /** What the cards last said about each map: the player's own counts on it, and whether it is theirs. */
  private infos = new Map<string, SharedMapInfo>();
  mineOf(id: string): MapMine | undefined { return this.infos.get(id)?.my; }
  isMine(id: string): boolean { return !!this.infos.get(id)?.mine; }

  private card(m: SharedMapInfo): HTMLElement {
    this.infos.set(m.id, m);
    // Play and records at the right end of every card; one's own map has taking it down left of them.
    const play: Parameters<typeof mapCard>[2] = [
      ['플레이', () => void this.open(m.id, (map) => this.maps.playShared ? this.maps.playShared(map, m.id) : this.maps.play(map, null)), true],
      ['기록', () => this.maps.times?.(m.id)],
    ];
    const buttons: Parameters<typeof mapCard>[2] = [null, null];
    if (m.mine) {
      buttons[0] = ['이름 변경', () => this.openName(m.id, m.title)];
      buttons[1] = ['공유 취소', (b) => {
        if (!b.dataset.sure) {
          b.dataset.sure = '1';
          b.textContent = '정말 취소';
          setTimeout(() => { delete b.dataset.sure; b.textContent = '공유 취소'; }, 3000);
          return;
        }
        this.online!.removeMap(m.id).then(() => {
          this.store.unlink(m.id);
          this.tell('공유를 취소했습니다.');
          return this.refreshMaps();
        }, (e) => this.tell(errorText(e)));
      }];
    }
    buttons.push(...play);
    // Who made it, and apart from that, who holds its record: never read as one person.
    const holder = m.bestBy ? `${m.bestBy}${(m.bestTied ?? 1) > 1 ? ` 외 ${(m.bestTied ?? 1) - 1}명` : ''}` : '';
    const maker = `${m.author}${m.mine ? '(나)' : ''}`, record = m.best === null ? '없음' : [holder, timeText(m.best)].filter(Boolean).join(' ');
    this.makers.set(m.id, m.author);
    const name = shownTitle(m.title, m.author);
    const card = mapCard(name, `제작 ${maker} · 1등 ${record}`, buttons);
    card.dataset.mapId = m.id;
    // The name on one line, a ticker when long, with the card's labels in front of it.
    const line = card.firstElementChild!.firstElementChild as HTMLElement;
    line.className = 'map-title';
    line.replaceChildren(ticker(name), this.hintButton(m), this.heart(m));
    // Each name on a chip of its own: the maker's and, in gold, first place's.
    const people = card.querySelector('small')!;
    people.className = 'map-people';
    const makerChip = chip('maker', '제작', maker);
    // The maker's name opens their profile, with all their maps.
    nickLink(makerChip, m.author, `${m.author}님의 프로필과 맵 보기`);
    people.replaceChildren(makerChip, chip(m.best === null ? 'crown none' : 'crown', '1등', record));
    const [tier, label] = difficulty(m.rateAttempts ?? 0, m.rateCompletions ?? 0);
    card.dataset.tier = tier;
    card.firstElementChild!.append(playStats(m, tier, label));
    // My own progress: a badge on the card's top right corner, a check once cleared.
    if (m.my && m.my.attempts) {
      const mine = document.createElement('span');
      const cleared = m.my.best >= 100;
      mine.className = cleared ? 'mine-badge done' : 'mine-badge';
      mine.textContent = cleared ? '✓' : `${m.my.best}%`;
      mine.title = cleared ? '완주했어요' : `내 최고 ${m.my.best}%`;
      card.append(mine);
    }
    // 추천 (gold) and 명예 (purple), chosen by the admin.
    if (m.featured) {
      card.classList.add(m.featured >= 2 ? 'is-epic' : 'is-featured');
      const tag = document.createElement('span');
      tag.className = m.featured >= 2 ? 'epic-tag' : 'feat-tag';
      tag.textContent = m.featured >= 2 ? '명예' : '추천';
      cardTags(card).prepend(tag);
    }
    // For a day: UPDATE after its content changed (so its times began again with the maker's), else NEW after it was
    // first shared.
    const now = this.online?.now() ?? Date.now();
    const updated = m.contentUpdatedAt !== undefined && now - m.contentUpdatedAt < NEW_FOR;
    if (updated || (m.createdAt !== undefined && now - m.createdAt < NEW_FOR)) {
      const tag = document.createElement('span');
      tag.className = updated ? 'update-tag' : 'new-tag';
      tag.textContent = updated ? 'UPDATE' : 'NEW';
      if (updated) tag.title = '맵 내용이 바뀌어 기록이 새로 시작됐어요';
      card.classList.add('is-new');
      cardTags(card).prepend(tag);
    }
    return card;
  }

  /** On each of the player's shared maps in the shelf: how it is doing online this week. */
  private shelfTicket = 0;
  private async shelfStats(): Promise<void> {
    const ticket = ++this.shelfTicket;
    const mine = this.online && this.signedIn ? await this.online.myMaps().catch(() => []) : [];
    if (ticket !== this.shelfTicket) return;
    const byId = new Map(mine.map((m) => [m.id, m]));
    for (const card of this.myCards()) {
      card.querySelector('.shelf-stats')?.remove();
      const saved = card.dataset.id ? this.store.get(card.dataset.id) : undefined;
      const m = saved?.sharedId ? byId.get(saved.sharedId) : undefined;
      if (!m) continue;
      const first = m.best === null ? '1등 없음' : `1등 ${m.bestBy ?? ''} ${timeText(m.best)}`;
      const line = ticker(`공유 중 · 이번 주 ${num(m.weekStarts ?? 0)}판 · ♥ ${num(m.likes ?? 0)} · ${first}`, 'shelf-stats');
      line.title = line.textContent ?? '';
      card.firstElementChild!.append(line);
    }
  }

  /** The hall of fame popup: the curation's awards by week, month and year, and how they are chosen. */
  private async openHall(): Promise<void> {
    const pop = $('hall') as HTMLDialogElement, list = $('hall-list');
    const tabs = [...pop.querySelectorAll<HTMLButtonElement>('[data-hall]')];
    let hall: Hall | null = null;
    const won = (n: number) => n.toLocaleString('ko-KR');
    const period = (kind: string, p: string) => kind.startsWith('year') ? `${p}년` : kind.startsWith('month') ? `${p.slice(0, 4)}.${p.slice(5)}` : `${p.slice(5).replace('-', '/')} 주`;
    const show = (which: string) => {
      for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.hall === which));
      if (which === 'how') {
        const how: [string, string][] = [
          ['오늘의 맵', '매일 0시. 누군가 완주한 맵 중 요즘 많이 하고 하트를 많이 받은 맵. 월~목은 쉬움·보통, 금~일은 보통·어려움. 새 맵은 가산점, 최근 30일에 뽑힌 맵과 7일 안에 뽑힌 제작자는 쉬어요'],
          ['주간 도전', '월요일 0시. 누군가 완주한 어려움·극악 맵 중 점수가 가장 높은 맵 (최근 8주에 뽑힌 맵 제외)'],
          ['추천 맵', '월요일 0시에 두 개. 하나는 점수 1위, 하나는 아직 덜 알려졌지만 해 본 사람들이 사랑한 「숨은 명작」 (플레이어 5명 이상, 신고 없음)'],
          ['참여 보정', '처음 뽑히는 제작자는 점수 ×1.3, 최근 4주 안에 뽑힌 제작자는 ×0.5. 한 사람이 같은 맵을 여러 번 해도 한 명으로 세고, 제작자 본인 플레이는 빼요'],
          ['주간 제작자', `월요일 0시. 지난 7일 동안 내 맵을 플레이한 사람이 가장 많은 제작자 · ${won(AWARD_COINS.weekMaker)} 코인`],
          ['이달의 상', `매월 1일. 추천 맵 중 그달 점수 1위는 명예 맵이 되고 ${won(AWARD_COINS.monthMap)} 코인, 그달 플레이어가 가장 많은 제작자도 ${won(AWARD_COINS.monthMaker)} 코인`],
          ['올해의 상', `1월 1일. 이달의 맵 중 1위, 한 해 동안 상을 가장 많이 받은 제작자 · 각 ${won(AWARD_COINS.yearMap)} 코인`],
          ['점수', '플레이한 사람 수, 하트 비율, 다시 도전한 정도, 최근 7일 플레이로 매겨요. 신고가 있으면 내려가요'],
        ];
        list.replaceChildren(...how.map(([k, v]) => { const li = document.createElement('li'); li.className = 'hall-how'; const b = document.createElement('b'); b.textContent = k; const s = document.createElement('span'); s.textContent = v; li.append(b, s); return li; }));
        return;
      }
      const rows = hall ? hall[which as 'week' | 'month' | 'year'] : null;
      if (!rows) { list.replaceChildren(Object.assign(document.createElement('li'), { className: 'hall-empty', textContent: '불러오는 중…' })); return; }
      if (!rows.length) { list.replaceChildren(Object.assign(document.createElement('li'), { className: 'hall-empty', textContent: '아직 수상 기록이 없어요. 첫 선정을 기다려 주세요!' })); return; }
      list.replaceChildren(...rows.map((r) => {
        const li = document.createElement('li');
        const kind = document.createElement('span'); kind.className = `hall-kind k-${r.kind}`; kind.textContent = AWARD_NAMES[r.kind as AwardKind] ?? r.kind;
        const what = document.createElement('span'); what.className = 'hall-what';
        what.append(ticker(r.mapId ? r.title : r.maker));
        const by = document.createElement('small'); by.textContent = r.mapId ? r.maker : r.coins ? `${won(r.coins)} 코인` : '';
        what.append(by);
        const when = document.createElement('small'); when.className = 'hall-when'; when.textContent = period(r.kind, r.period);
        li.append(kind, what, when);
        return li;
      }));
    };
    if (!pop.dataset.ready) {
      pop.dataset.ready = '1';
      $('hall-close').addEventListener('click', () => pop.close());
      pop.addEventListener('click', (ev) => { if (ev.target === pop) pop.close(); });
      pop.addEventListener('keydown', (ev) => ev.stopPropagation());
    }
    for (const t of tabs) t.onclick = () => show(t.dataset.hall!);
    show('week');
    pop.showModal();
    if (!this.online) return;
    try { hall = await this.online.hall(); } catch (e) { this.tell(errorText(e)); hall = { week: [], month: [], year: [] }; }
    const open = tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.dataset.hall ?? 'week';
    show(open);
  }

  /** A card's hint button: opens the maker's hint; on one's own map, a box to write or change it. */
  private hintButton(m: SharedMapInfo): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = m.hint ? 'card-hint' : 'card-hint empty';
    b.textContent = '힌트';
    b.title = m.hint ? '제작자의 힌트 보기' : m.mine ? '힌트 쓰기' : '아직 힌트가 없어요';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = $('map-hint') as HTMLDialogElement, text = $('map-hint-text'), form = $('map-hint-form') as HTMLFormElement;
      const input = $('map-hint-input') as HTMLTextAreaElement;
      $('map-hint-head').textContent = `${m.title} · 힌트`;
      text.textContent = m.hint || '아직 힌트가 없어요.';
      form.hidden = !m.mine;
      input.value = m.hint ?? '';
      form.onsubmit = (ev) => {
        ev.preventDefault();
        if (!this.online) return;
        this.online.setMapHint(m.id, input.value).then((hint) => {
          m.hint = hint || undefined;
          b.className = hint ? 'card-hint' : 'card-hint empty';
          text.textContent = hint || '아직 힌트가 없어요.';
          input.value = hint;
          this.tell(hint ? '힌트를 저장했어요.' : '힌트를 지웠어요.');
        }, (err) => this.tell(errorText(err)));
      };
      if (!pop.dataset.ready) {
        pop.dataset.ready = '1';
        $('map-hint-close').addEventListener('click', () => pop.close());
        pop.addEventListener('click', (ev) => { if (ev.target === pop) pop.close(); });
        pop.addEventListener('keydown', (ev) => ev.stopPropagation());
      }
      pop.showModal();
    });
    return b;
  }

  /** A card's heart and its count: pressed to like it, for a signed-in player and someone else's map. */
  private heart(m: SharedMapInfo): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card-like';
    let liked = !!m.liked, likes = m.likes ?? 0;
    // Not played yet: still pressable (it says why), shown plainer.
    const open = () => !!m.played || liked;
    const show = () => {
      b.textContent = `${liked ? '♥' : '♡'} ${num(likes)}`;
      b.setAttribute('aria-pressed', String(liked));
      b.setAttribute('aria-label', `좋아요 ${likes}개${liked ? ', 누름' : ''}`);
      b.classList.toggle('unplayed', !m.mine && this.signedIn && !open());
      b.title = m.mine ? '내 맵이에요' : this.signedIn && !open() ? '한 번 플레이하면 누를 수 있어요' : '좋아요';
    };
    show();
    b.disabled = !!m.mine;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.online || b.disabled) return;
      if (!this.signedIn) { this.tell('로그인하면 좋아요와 신고를 할 수 있어요.'); return; }
      if (!open()) { this.tell('한 번 플레이한 맵에만 하트를 누를 수 있어요.'); return; }
      b.disabled = true;
      this.online.likeMap(m.id).then((r) => { liked = r.liked; likes = r.likes; show(); }, (err) => this.tell(errorText(err))).finally(() => { b.disabled = false; });
    });
    return b;
  }

  /** Brings the share button of each of the player's own maps to life when signed in. */
  private shelf(): void {
    for (const card of this.myCards()) {
      const old = card.querySelector<HTMLButtonElement>('[data-role=share]');
      const saved = card.dataset.id ? this.store.get(card.dataset.id) : undefined;
      if (!old || !saved || !this.signedIn || card.dataset.ok !== '1') continue;
      // A fresh button, so no handler from an earlier pass is left on it.
      const b = old.cloneNode() as HTMLButtonElement;
      b.className = 'publish';
      b.disabled = false;
      b.textContent = saved.sharedId ? '공유 갱신' : '공유';
      old.replaceWith(b);
      b.addEventListener('click', () => this.maps.share?.(saved.id));
    }
    void this.shelfStats();
  }
}
