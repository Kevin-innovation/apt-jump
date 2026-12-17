import './achievementview.css';
import { ACHIEVEMENTS, achievementReward, TITLES, type AchievementStat } from '../achievements';
import { statIcon } from '../badges';
import { achievementRank, RARITY, titleClasses, titleLook, zoomable } from '../title-style';

export interface AchievementCatalog {
  participants: number;
  achievements: {
    id: string;
    name: string;
    description: string;
    unlocked: boolean;
    progress: number;
    goal: number;
    earned: number;
    percent: number;
  }[];
  titles: { id: string; name: string; unlocked: boolean }[];
  equipped: string | null;
  /** The earned achievement shown as a badge by the title. */
  badge: string | null;
}

export interface AchievementViewCallbacks {
  catalog: () => Promise<AchievementCatalog>;
  equip: (titleId: string | null) => Promise<unknown>;
  equipBadge: (achievementId: string | null) => Promise<unknown>;
  signedIn: () => boolean;
  /** Where the player stands this week toward each honour not yet earned (a guest has none). */
  standings: () => Promise<{ id: string; text: string }[]>;
}

type CatalogAchievement = AchievementCatalog['achievements'][number];
type CatalogTitle = AchievementCatalog['titles'][number];
type AchievementFilter = 'all' | 'locked' | 'unlocked';
type AchievementTab = 'achievements' | 'titles';
/** The category row's places: hearts share honour's, so the row keeps its nine. */
const STAT_NAMES: Partial<Record<AchievementStat, string>> = {
  runs: '달리기', score: '점수', distance: '거리', slides: '슬라이드', stomps: '밟기', maxCombo: '콤보', perfects: '퍼펙트', honor: '하트·명예',
};
const categoryOf = (stat: AchievementStat | undefined): AchievementStat | undefined => (stat === 'hearts' || stat === 'given' ? 'honor' : stat);

const el = (tag: string, cls = '', text = ''): HTMLElement => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.textContent = text;
  return node;
};

/** Short units that each stay on one line: a break only ever falls between them. */
const units = (cls: string, parts: readonly string[]): HTMLElement => {
  const node = el('span', cls);
  parts.forEach((part, i) => {
    if (i) node.append(' ');
    node.append(el('span', 'achievement-unit', part));
  });
  return node;
};

const button = (cls: string, text: string): HTMLButtonElement => {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = cls;
  node.textContent = text;
  return node;
};

/** Deterministic grouping, independent of the browser's locale data. */
const num = (n: number): string => {
  const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const growth = (n: number): number => Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
const percentText = (n: number): string => String(Math.round(growth(n) * 100) / 100);

const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
const TITLE_BY_ID = new Map(TITLES.map((t) => [t.id, t]));

const LOAD_FAIL = '도전과제 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
const EQUIP_FAIL = '칭호를 변경하지 못했어요. 다시 시도해 주세요.';

/** Cards and title list only. The host app owns the screen title, home button and main element. */
export class AchievementView {
  private ticket = 0;
  private catalog: AchievementCatalog | null = null;
  private notice = '';
  private pending = false;
  private filter: AchievementFilter = 'all';
  private titleFilter: AchievementFilter = 'all';
  /** The achievements' category: every stat, or one. */
  private stat: AchievementStat | 'all' = 'all';
  /** The titles' category: 0 is every rarity, 1 to 6 one of them. */
  private rarity = 0;
  private tab: AchievementTab = 'achievements';
  private page = 0;
  /** Which way the last page turn went, for its short slide in. */
  private turn = 0;
  /** The title whose conditions are open, and the list page to return to. */
  private detail: string | null = null;
  private listPage = 0;

  constructor(private readonly root: HTMLElement, private readonly callbacks: AchievementViewCallbacks) {
    this.root.classList.add('achievement-view');
    // Another size holds another number of cards.
    window.addEventListener('resize', () => { if (this.catalog && this.root.checkVisibility?.()) this.render(); });
  }

  /** This week's standing toward each honour not yet earned, by its id. */
  private standings = new Map<string, string>();

  async open(): Promise<void> {
    const ticket = ++this.ticket;
    const signedIn = this.callbacks.signedIn();
    this.catalog = null;
    this.notice = '';
    this.page = 0;
    this.detail = null;
    this.pending = true;
    this.render();
    try {
      const [data, standings] = await Promise.all([this.callbacks.catalog(), signedIn ? this.callbacks.standings().catch(() => []) : Promise.resolve([])]);
      if (ticket !== this.ticket || this.callbacks.signedIn() !== signedIn) return;
      this.catalog = data;
      this.standings = new Map(standings.map((s) => [s.id, s.text]));
    } catch {
      if (ticket !== this.ticket || this.callbacks.signedIn() !== signedIn) return;
      this.notice = LOAD_FAIL;
    } finally {
      if (ticket === this.ticket) {
        this.pending = false;
        this.render();
      }
    }
  }

  clear(): void {
    this.ticket++;
    this.catalog = null;
    this.notice = '';
    this.pending = false;
    this.filter = 'all';
    this.titleFilter = 'all';
    this.stat = 'all';
    this.rarity = 0;
    this.tab = 'achievements';
    this.page = 0;
    this.detail = null;
    this.root.replaceChildren();
  }

  private setTab(tab: AchievementTab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.page = 0;
    this.render();
    // render() replaces children; refocus the new tab without scrolling the page.
    this.root.querySelector<HTMLButtonElement>(`.achievement-tab[data-achievement-tab="${tab}"]`)
      ?.focus({ preventScroll: true });
  }

  private async equip(titleId: string | null): Promise<void> {
    if (!this.catalog || this.pending || !this.callbacks.signedIn()) return;
    const ticket = ++this.ticket;
    this.pending = true;
    this.notice = titleId === null ? '칭호 장착을 해제하고 있어요…' : '칭호를 장착하고 있어요…';
    this.render();
    try {
      await this.callbacks.equip(titleId);
      if (ticket !== this.ticket) return;
      if (this.catalog) this.catalog = { ...this.catalog, equipped: titleId };
      this.notice = titleId === null ? '칭호 장착을 해제했어요.' : '칭호를 장착했어요.';
    } catch {
      if (ticket !== this.ticket) return;
      this.notice = EQUIP_FAIL;
    } finally {
      if (ticket === this.ticket) {
        this.pending = false;
        this.render();
      }
    }
  }

  private async equipBadge(id: string | null): Promise<void> {
    if (!this.catalog || this.pending || !this.callbacks.signedIn()) return;
    const ticket = ++this.ticket;
    this.pending = true;
    this.notice = id === null ? '배지를 떼고 있어요…' : '배지를 달고 있어요…';
    this.render();
    try {
      await this.callbacks.equipBadge(id);
      if (ticket !== this.ticket) return;
      if (this.catalog) this.catalog = { ...this.catalog, badge: id };
      this.notice = id === null ? '배지를 뗐어요.' : '배지를 달았어요. 주간 순위에서 칭호 왼쪽에 보여요.';
    } catch {
      if (ticket !== this.ticket) return;
      this.notice = '배지를 바꾸지 못했어요. 다시 시도해 주세요.';
    } finally {
      if (ticket === this.ticket) { this.pending = false; this.render(); }
    }
  }

  /** How many cards a page holds: as many rows as fit the space the list is given, measured. */
  private layout(list: HTMLElement, cardHeight: number): { cols: number; rows: number } {
    const w = this.root.clientWidth || window.innerWidth;
    const cols = w >= 900 ? 3 : w >= 560 ? 2 : 1;
    const rows = Math.max(1, Math.floor((list.clientHeight + 8) / (cardHeight + 8)));
    return { cols, rows };
  }

  private render(): void {
    this.root.replaceChildren();
    if (this.pending && !this.catalog) {
      this.root.append(el('p', 'achievement-loading', '도전과제를 불러오는 중이에요.'));
      return;
    }
    const data = this.catalog;
    if (!data) {
      if (this.notice) this.root.append(el('p', 'achievement-notice', this.notice));
      return;
    }
    const open = this.detail === null ? undefined : data.titles.find((t) => t.id === this.detail);
    if (open) { this.requirementPages(open, data); return; }

    const summary = el('div', 'achievement-summary');
    summary.append(
      el('span', 'achievement-summary-item', `기준 회원 ${num(data.participants)}명`),
      units('achievement-summary-note', ['일반 모드 기록 제출 회원 ·', '업데이트 이후 집계']),
    );
    // One line, whatever it has to say, so the cards never move down.
    const equippedName = data.equipped === null ? '없음' : (TITLE_BY_ID.get(data.equipped)?.name ?? data.equipped);
    const badgeName = data.badge === null ? '없음' : (ACHIEVEMENT_BY_ID.get(data.badge)?.name ?? data.badge);
    const status = this.notice ? el('p', 'achievement-notice', this.notice)
      : !this.callbacks.signedIn() ? el('p', 'achievement-login', '로그인하면 진행 상황이 보여요.')
        : el('p', 'achievement-equipped', `배지: ${badgeName} · 칭호: ${equippedName}`);
    status.setAttribute('role', 'status');
    // Tabs, then the category, then all / in progress / earned: the same rows in the same places on either tab.
    const info = el('div', 'achievement-info');
    info.append(summary, status);
    this.root.append(this.tabBar(data), this.categoryBar(data), this.filterBar(), info);

    const done = (on: boolean) => (f: AchievementFilter) => f === 'all' || (f === 'unlocked' ? on : !on);
    if (this.tab === 'achievements') {
      const shown = data.achievements.filter((a) => done(a.unlocked)(this.filter)
        && (this.stat === 'all' || categoryOf(ACHIEVEMENT_BY_ID.get(a.id)?.stat) === this.stat));
      this.paged('achievement-cards', 118, shown, (a) => this.achievementCard(a, data.participants), '해당하는 도전과제가 없어요.');
    } else {
      const shown = data.titles.filter((t) => done(t.unlocked)(this.titleFilter)
        && (!this.rarity || titleLook(t.id)?.rank === this.rarity));
      this.paged('achievement-titles', 130, shown, (t) => this.titleCard(t, data), '해당하는 칭호가 없어요.');
    }
  }

  /**
   * One page of cards and the way to the others. The list takes the space left between the rows above and the
   * pager, which always sits at the bottom; how many cards fit is measured there.
   */
  private paged<T>(cls: string, cardHeight: number, items: readonly T[], card: (item: T) => HTMLElement, none: string): void {
    const list = el('div', `${cls} achievement-page${this.turn ? (this.turn > 0 ? ' from-right' : ' from-left') : ''}`);
    this.turn = 0;
    // The real pager goes in first, so the space measured for cards is what it leaves.
    const pager = this.pager(0, 1);
    this.root.append(list, pager);
    const { cols, rows } = this.layout(list, cardHeight);
    const per = cols * rows, pages = Math.max(1, Math.ceil(items.length / per));
    this.page = Math.max(0, Math.min(pages - 1, this.page));
    list.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    list.style.gridAutoRows = `${cardHeight}px`;
    if (!items.length) list.append(el('p', 'achievement-empty', none));
    for (const item of items.slice(this.page * per, (this.page + 1) * per)) list.append(card(item));
    pager.replaceWith(this.pager(this.page, pages));
  }

  private pager(page: number, pages: number): HTMLElement {
    const nav = el('div', 'achievement-pager');
    const step = (by: -1 | 1, text: string) => {
      const control = button('achievement-step', text);
      control.dataset.step = String(by);
      control.disabled = by < 0 ? page <= 0 : page >= pages - 1;
      control.addEventListener('click', () => {
        this.page += by;
        this.turn = by;
        this.render();
        const same = this.root.querySelector<HTMLButtonElement>(`[data-step="${by}"]:not(:disabled)`)
          ?? this.root.querySelector<HTMLButtonElement>('.achievement-step:not(:disabled)');
        same?.focus({ preventScroll: true });
      });
      return control;
    };
    const number = el('span', 'achievement-page-number', `${page + 1} / ${pages}`);
    number.setAttribute('aria-live', 'polite');
    nav.append(step(-1, '◀ 이전'), number, step(1, '다음 ▶'));
    return nav;
  }

  private tabBar(data: AchievementCatalog): HTMLElement {
    const bar = el('div', 'achievement-tabs');
    bar.setAttribute('role', 'tablist');
    const tabs: { key: AchievementTab; label: string }[] = [
      { key: 'achievements', label: `도전과제 ${data.achievements.filter((a) => a.unlocked).length}/${data.achievements.length}` },
      { key: 'titles', label: `칭호 ${data.titles.filter((t) => t.unlocked).length}/${data.titles.length}` },
    ];
    for (const tab of tabs) {
      const control = button('achievement-tab', tab.label);
      control.dataset.achievementTab = tab.key;
      control.setAttribute('role', 'tab');
      control.setAttribute('aria-selected', String(this.tab === tab.key));
      control.disabled = this.pending;
      control.addEventListener('click', () => this.setTab(tab.key));
      bar.append(control);
    }
    return bar;
  }

  /** All, in progress or earned: the open tab keeps its own choice. */
  private filterBar(): HTMLElement {
    const titles = this.tab === 'titles';
    const current = titles ? this.titleFilter : this.filter;
    const filters = el('div', 'achievement-filters');
    const choices: { key: AchievementFilter; label: string }[] = [
      { key: 'all', label: '전체' },
      { key: 'locked', label: '진행 중' },
      { key: 'unlocked', label: '획득 완료' },
    ];
    for (const choice of choices) {
      const control = button('achievement-filter', choice.label);
      control.setAttribute('aria-pressed', String(current === choice.key));
      control.disabled = this.pending;
      control.addEventListener('click', () => {
        if (titles) this.titleFilter = choice.key; else this.filter = choice.key;
        this.page = 0;
        this.render();
      });
      filters.append(control);
    }
    return filters;
  }

  /**
   * The category: a stat for achievements, a rarity for titles, in equal columns filling the row. Each shows how
   * many of it are earned.
   */
  private categoryBar(data: AchievementCatalog): HTMLElement {
    const bar = el('div', 'achievement-categories');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', this.tab === 'titles' ? '칭호 등급' : '도전과제 분류');
    const choices: { label: string; count: string; on: boolean; pick: () => void; stat?: AchievementStat }[] = [];
    const tally = <T extends { unlocked: boolean }>(of: T[]) => `${of.filter((x) => x.unlocked).length}/${of.length}`;
    if (this.tab === 'titles') {
      choices.push({ label: '전체', count: tally(data.titles), on: this.rarity === 0, pick: () => { this.rarity = 0; } });
      RARITY.forEach((name, i) => choices.push({
        label: name, count: tally(data.titles.filter((t) => titleLook(t.id)?.rank === i + 1)),
        on: this.rarity === i + 1, pick: () => { this.rarity = i + 1; },
      }));
    } else {
      choices.push({ label: '전체', count: tally(data.achievements), on: this.stat === 'all', pick: () => { this.stat = 'all'; } });
      for (const stat of Object.keys(STAT_NAMES) as AchievementStat[]) choices.push({
        label: STAT_NAMES[stat]!, count: tally(data.achievements.filter((a) => categoryOf(ACHIEVEMENT_BY_ID.get(a.id)?.stat) === stat)),
        on: this.stat === stat, pick: () => { this.stat = stat; }, stat,
      });
    }
    for (const c of choices) {
      const control = button(`achievement-category${this.tab === 'titles' && c.label !== '전체' ? ` rarity-${RARITY.indexOf(c.label as (typeof RARITY)[number]) + 1}` : ''}`, '');
      const label = el('b', '', c.label);
      if (c.stat) label.prepend(statIcon(c.stat));
      control.append(label, el('small', '', c.count));
      control.setAttribute('aria-pressed', String(c.on));
      control.disabled = this.pending;
      control.addEventListener('click', () => { c.pick(); this.page = 0; this.render(); });
      bar.append(control);
    }
    // As many columns as the tab has categories: never an empty place at the end.
    bar.style.gridTemplateColumns = `repeat(${choices.length}, minmax(0, 1fr))`;
    return bar;
  }

  private plaque(id: string, name: string): HTMLElement {
    const plaque = el('div', 'achievement-title-plaque');
    plaque.classList.add(...titleClasses(id));
    plaque.title = name;
    plaque.append(el('span', 'achievement-title-name', name));
    zoomable(plaque, id, name);
    return plaque;
  }

  private titleCard(title: CatalogTitle, data: AchievementCatalog): HTMLElement {
    const equipped = data.equipped === title.id;
    const look = titleLook(title.id);
    const card = el('article', `achievement-title-card rar r${look?.rank ?? 1}${equipped ? ' is-equipped' : title.unlocked ? ' is-unlocked' : ''}${look ? ` is-rank-${look.rank}` : ''}`);
    const head = el('div', 'achievement-title-head');
    head.append(
      el('span', `achievement-title-rarity${look ? ` rarity-${look.rank}` : ''}`, look ? `${'◆'.repeat(look.rank)} ${RARITY[look.rank - 1]}` : ''),
      el('span', 'achievement-title-state', equipped ? '장착됨' : title.unlocked ? '장착 가능' : '미해금'),
    );
    const wanted = TITLE_BY_ID.get(title.id)?.requires ?? [];
    const met = new Set(data.achievements.filter((a) => a.unlocked).map((a) => a.id));
    const needs = button('achievement-needs', `조건 ${wanted.filter((id) => met.has(id)).length}/${wanted.length} 보기`);
    needs.addEventListener('click', () => {
      this.detail = title.id;
      this.listPage = this.page;
      this.page = 0;
      this.render();
      this.root.querySelector<HTMLButtonElement>('.achievement-close')?.focus({ preventScroll: true });
    });
    const signedIn = this.callbacks.signedIn();
    const control = button('achievement-equip', !signedIn ? '로그인 필요' : !title.unlocked ? '미해금' : equipped ? '장착 해제' : '장착');
    control.disabled = !signedIn || !title.unlocked || this.pending;
    control.addEventListener('click', () => { void this.equip(equipped ? null : title.id); });
    const actions = el('div', 'achievement-actions');
    actions.append(needs, control);
    card.append(this.plaque(title.id, title.name), head, actions);
    return card;
  }

  /** What a title asks for, a page at a time. */
  private requirementPages(title: CatalogTitle, data: AchievementCatalog): void {
    const close = button('achievement-close', '◀ 칭호 목록');
    close.addEventListener('click', () => { this.back(); });
    const byId = new Map(data.achievements.map((a) => [a.id, a]));
    const wanted = TITLE_BY_ID.get(title.id)?.requires ?? [];
    this.root.append(this.plaque(title.id, title.name), close);
    this.paged('achievement-requirements', 76, wanted, (id) => {
        const source = ACHIEVEMENT_BY_ID.get(id), own = byId.get(id);
        const row = el('div', `achievement-requirement${own?.unlocked ? ' is-met' : ''}`);
        row.append(
          el('span', 'achievement-requirement-name', source?.name ?? id),
          units('achievement-requirement-goal', source
            ? [`목표 ${num(source.goal)} ·`, own?.unlocked ? '✔ 달성' : `현재 ${num(own?.progress ?? 0)}`] : []),
        );
        return row;
      }, '조건이 없어요.');
  }

  /** Leaves a title's conditions for the list. False when there was nothing to leave. */
  back(): boolean {
    if (this.detail === null) return false;
    const id = this.detail;
    this.detail = null;
    this.page = this.listPage;
    this.render();
    const at = [...this.root.querySelectorAll<HTMLElement>('.achievement-title-plaque')]
      .find((p) => p.title === TITLE_BY_ID.get(id)?.name);
    at?.parentElement?.querySelector<HTMLButtonElement>('.achievement-needs')?.focus({ preventScroll: true });
    return true;
  }

  private achievementCard(a: CatalogAchievement, participants: number): HTMLElement {
    const rank = achievementRank(a.id);
    const card = el('article', `achievement-card rar r${rank}${a.unlocked ? ' is-unlocked' : ''}`);
    const head = el('div', 'achievement-card-head');
    head.append(
      el('span', `achievement-card-rarity rarity-${rank}`, `${'◆'.repeat(rank)} ${RARITY[rank - 1]} · ${num(achievementReward(a.id))}코인`),
      el('span', 'achievement-card-badge', a.unlocked ? '✔ 획득 완료' : this.standings.get(a.id) ?? `진행 중 ${num(a.progress)}/${num(a.goal)}`),
      el('span', 'achievement-card-name', a.name),
    );
    card.append(head, el('p', 'achievement-card-description', a.description));

    const meter = el('div', 'achievement-meter');
    const fill = el('div', 'achievement-meter-fill');
    fill.style.width = `${growth(a.goal > 0 ? (a.progress / a.goal) * 100 : 0)}%`;
    meter.append(fill);
    card.append(meter);

    const rate = participants > 0
      ? [`획득률 ${percentText(a.percent)}% ·`, `${num(a.earned)}/${num(participants)}명`]
      : ['집계 시작 전'];
    const foot = el('div', 'achievement-card-foot');
    foot.append(units('achievement-rate', rate));
    // An earned achievement can be worn as a badge by the title on the weekly board.
    if (a.unlocked && this.callbacks.signedIn() && this.catalog) {
      const worn = this.catalog.badge === a.id;
      const b = button(`achievement-badge-pick${worn ? ' is-worn' : ''}`, worn ? '배지 해제' : '배지 달기');
      const mark = el('span', `ach-badge r${achievementRank(a.id)}`);
      mark.append(statIcon(ACHIEVEMENT_BY_ID.get(a.id)?.stat ?? 'runs'));
      b.prepend(mark);
      b.disabled = this.pending;
      b.addEventListener('click', () => { void this.equipBadge(worn ? null : a.id); });
      foot.append(b);
    }
    card.append(foot);
    return card;
  }
}
