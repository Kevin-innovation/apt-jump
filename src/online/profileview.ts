import { achievementById, achievementRank } from '../achievements';
import { statIcon } from '../badges';
import { shownTitle } from '../maps';
import { GRADE_STEPS, gradeLine, MAKER_GUIDE } from '../maker';
import { costumeById } from '../shop';
import { makeSprites } from '../sprites';
import { titleClasses, zoomable } from '../title-style';
import { applyDeco } from './shopview';
import { errorText, type Online, type Profile } from './types';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const num = (n: number) => n.toLocaleString('ko-KR');
/** Maps on one page of a profile. */
const MAPS_PAGE = 4;
const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

/** A still of the runner in a costume, made once per costume and reused on every row. */
const runners = new Map<string, string>();
export function runnerPicture(id: string | undefined): HTMLImageElement {
  const c = costumeById(id);
  let src = runners.get(c.id);
  if (!src) { src = makeSprites(c.pal).run[1]!.toDataURL(); runners.set(c.id, src); }
  const img = document.createElement('img');
  img.className = 'rank-runner';
  img.src = src;
  img.alt = '';
  img.title = c.name;
  return img;
}

/**
 * A player's card in a popup, opened from their name on any board or a map's maker: how they look, this week's place,
 * hearts and first places, and the maps they share, each to play or see records of.
 */
export class ProfileView {
  private ticket = 0;
  private pop = $('profile') as HTMLDialogElement;

  constructor(private online: () => Online | null, private play: (id: string) => void, private times: (id: string) => void) {
    $('profile-close').addEventListener('click', () => this.pop.close());
    this.pop.addEventListener('click', (e) => { if (e.target === this.pop) this.pop.close(); });
    this.pop.addEventListener('keydown', (e) => e.stopPropagation());
  }

  /** Opens on clicks (and Enter) on any `[data-nick]` inside these boxes. */
  watch(...boxes: HTMLElement[]): void {
    const go = (e: Event) => {
      const who = (e.target as HTMLElement).closest<HTMLElement>('[data-nick]')?.dataset.nick;
      if (!who) return;
      if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      void this.open(who);
    };
    for (const box of boxes) { box.addEventListener('click', go); box.addEventListener('keydown', go); }
  }

  async open(nickname: string): Promise<void> {
    const head = $('profile-head'), body = $('profile-body'), online = this.online();
    head.replaceChildren(el('h2', 'deco-name', nickname));
    body.replaceChildren(el('p', 'notice-empty', '불러오는 중이에요.'));
    if (!this.pop.open) this.pop.showModal();
    if (!online) { body.replaceChildren(el('p', 'notice-empty', '온라인에 연결되면 볼 수 있어요.')); return; }
    const ticket = ++this.ticket;
    try {
      const p = await online.profile(nickname);
      if (ticket !== this.ticket) return;
      if (!p) { body.replaceChildren(el('p', 'notice-empty', '찾을 수 없는 플레이어예요.')); return; }
      this.show(p);
    } catch (e) { if (ticket === this.ticket) body.replaceChildren(el('p', 'notice-empty', errorText(e))); }
  }

  private show(p: Profile): void {
    const name = el('h2', 'deco-name', p.nickname);
    applyDeco(name, p.deco);
    name.id = 'profile-name';
    const who = el('div', 'profile-who');
    who.append(name);
    if (p.mine) who.append(el('span', 'profile-me', '나'));
    const line = el('div', 'profile-wear');
    const badge = achievementById(p.badge);
    if (badge) {
      const b = el('span', `ach-badge r${achievementRank(badge.id)}`);
      b.title = `대표 도전과제: ${badge.name}`;
      b.append(statIcon(badge.stat));
      line.append(b);
    }
    if (p.title) { const t = el('span', 'profile-title', p.title); t.classList.add(...titleClasses(p.title)); zoomable(t, p.title, p.title); line.append(t); }
    who.append(line);
    const pic = runnerPicture(p.costume);
    pic.className = 'profile-runner';
    $('profile-head').replaceChildren(pic, who);

    const stat = (label: string, value: string) => { const d = el('div', 'profile-stat'); d.append(el('span', '', label), el('b', '', value)); return d; };
    const stats = el('div', 'profile-stats');
    stats.append(
      // Three by three: this week and all time, what they ran and earned, what user maps gave them.
      stat('이번 주 순위', p.week ? (p.week.rank ? `${p.week.rank}위` : '1000위 밖') : '기록 없음'),
      stat('이번 주 점수', p.week ? `${num(p.week.score)}점` : '-'),
      stat('역대 최고 순위', p.best.rank ? `${p.best.rank}위` : '-'),
      stat('역대 최고 점수', p.best.score ? `${num(p.best.score)}점` : '-'),
      stat('달린 판', `${num(p.runs)}판`),
      stat('도전과제', `${num(p.achievements)}개`),
      stat('칭호', `${num(p.titles)}개`),
      stat('받은 하트', `♥ ${num(p.hearts)}`),
      stat('유저맵 1등', `${num(p.firsts)}개`),
    );
    // The maker's grade, under the boxes: shown once they have points.
    // Stars from clearing user maps, and the maker's grade: under the boxes, once there is either.
    const grade = el('p', 'profile-grade', [p.stars ? `모은 별 ★${num(p.stars)}` : '', p.points ? `제작 등급 ${gradeLine(p.points)} · ${num(p.points)}점` : ''].filter(Boolean).join(' · '));
    grade.hidden = !p.points && !p.stars;
    grade.title = `${MAKER_GUIDE}점 · ${GRADE_STEPS}`;
    const maps = el('div', 'profile-maps');
    maps.append(el('h3', '', `공유한 맵 ${p.maps.length}개`));
    if (!p.maps.length) maps.append(el('p', 'notice-empty', '공유한 맵이 없어요.'));
    if (p.maps.length) {
      // A page of maps at a time, the list always as tall as a full page, so the popup keeps its size.
      const list = el('ol', 'profile-map-list');
      const pages = Math.ceil(p.maps.length / MAPS_PAGE);
      const nav = el('nav', 'profile-pager');
      const prev = el('button', '', '◀ 이전') as HTMLButtonElement, next = el('button', '', '다음 ▶') as HTMLButtonElement;
      const label = el('span', 'pager-label');
      prev.type = next.type = 'button';
      let page = 0;
      const show = () => {
        list.replaceChildren(...p.maps.slice(page * MAPS_PAGE, (page + 1) * MAPS_PAGE).map((m) => this.mapRow(m, p.nickname)));
        label.textContent = `${page + 1} / ${pages}`;
        prev.disabled = page === 0;
        next.disabled = page === pages - 1;
      };
      prev.addEventListener('click', () => { page--; show(); });
      next.addEventListener('click', () => { page++; show(); });
      nav.append(prev, label, next);
      maps.append(list);
      if (pages > 1) maps.append(nav);
      show();
    }
    $('profile-body').replaceChildren(stats, grade, maps);
  }

  private mapRow(m: Profile['maps'][number], nickname: string): HTMLElement {
    const li = el('li');
    const info = el('div', 'profile-map-info');
    info.append(el('b', '', shownTitle(m.title, nickname)), el('small', '', `♥ ${num(m.likes)} · 플레이 ${num(m.plays)} · 완주 ${num(m.clears)} · ${m.segments}구간`));
    const play = el('button', 'primary', '플레이') as HTMLButtonElement;
    play.type = 'button';
    play.addEventListener('click', () => { this.pop.close(); this.play(m.id); });
    const rec = el('button', '', '기록') as HTMLButtonElement;
    rec.type = 'button';
    rec.addEventListener('click', () => { this.pop.close(); this.times(m.id); });
    li.append(info, rec, play);
    return li;
  }
}
