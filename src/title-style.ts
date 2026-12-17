import { HEART_TITLES, HONORS, TITLES, TRANSCENDENT, type Title } from './achievements';
export { achievementRank } from './achievements';
import './title-style.css';

/** How a title looks: a colour theme from what earns it, and how hard it is to earn. Looks only. */
export interface TitleLook { theme: string; rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 }
export const RARITY = ['일반', '고급', '희귀', '영웅', '전설', '신화', '초월'] as const;

const FIXED: Record<string, TitleLook> = {
  runner: { theme: 'runs', rank: 1 },
  slipper: { theme: 'slides', rank: 2 },
  legend: { theme: 'all', rank: 3 },
  'duo-acrobat': { theme: 'duo', rank: 3 },
  'duo-hunter': { theme: 'duo', rank: 3 },
  'duo-marathon': { theme: 'duo', rank: 4 },
  'duo-showman': { theme: 'duo', rank: 4 },
  'duo-night': { theme: 'duo', rank: 4 },
  'duo-spotlight': { theme: 'duo', rank: 5 },
  crown: { theme: 'crown', rank: 6 },
  debut: { theme: 'runs', rank: 1 },
  horizon: { theme: 'distance', rank: 6 },
  'duo-drummer': { theme: 'duo', rank: 3 },
  'duo-glider': { theme: 'duo', rank: 4 },
  'duo-breaker': { theme: 'duo', rank: 5 },
  'duo-wind': { theme: 'duo', rank: 5 },
  ...Object.fromEntries(TRANSCENDENT.map(([id, , stat]) => [id, { theme: stat, rank: 7 }])),
  ...Object.fromEntries(HONORS.map(([id]) => [`title-${id}`, { theme: 'crown', rank: 5 }])),
  ...Object.fromEntries(HEART_TITLES.map(([id, , , rank]) => [id, { theme: 'heart', rank }])),
};
const ALL_ROUNDER_RANK: readonly TitleLook['rank'][] = [2, 3, 4, 5, 5];

function lookOf(title: Title): TitleLook {
  const own = FIXED[title.id];
  if (own) return own;
  const around = /^all-rounder-(\d+)$/.exec(title.id);
  if (around) return { theme: 'all', rank: ALL_ROUNDER_RANK[Number(around[1]) - 1] ?? 5 };
  const tier = /^(.+)-tier\d+$/.exec(title.id);
  if (!tier) return { theme: 'runs', rank: 1 };
  // A stat's six tiers run from common to mythic in the order they're listed.
  const step = TITLES.filter((t) => t.id.startsWith(`${tier[1]}-tier`)).indexOf(title);
  return { theme: tier[1]!, rank: Math.min(6, Math.max(1, step + 1)) as TitleLook['rank'] };
}

const BY_ID = new Map(TITLES.map((t) => [t.id, lookOf(t)]));
const BY_NAME = new Map(TITLES.map((t) => [t.name, lookOf(t)]));

/** Classes for a title's plaque, found by id or, as the ranking carries it, by name. Empty when unknown. */
export function titleClasses(idOrName: string): string[] {
  const look = BY_ID.get(idOrName) ?? BY_NAME.get(idOrName);
  return look ? ['title-fx', `title-theme-${look.theme}`, `title-rank-${look.rank}`] : [];
}
export function titleLook(id: string): TitleLook | null { return BY_ID.get(id) ?? null; }

/**
 * Shows a title's plaque large over everything, as it really looks, with its rarity under it. Any press or Esc
 * closes it and gives the focus back.
 */
export function zoomTitle(idOrName: string, name: string): void {
  const look = BY_ID.get(idOrName) ?? BY_NAME.get(idOrName);
  if (!look) return;
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const box = document.createElement('div');
  box.className = 'title-zoom';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', `칭호 ${name}`);
  box.tabIndex = -1;
  const plaque = document.createElement('div');
  plaque.className = 'title-zoom-plaque';
  plaque.classList.add(...titleClasses(idOrName));
  plaque.textContent = name;
  const rarity = document.createElement('p');
  rarity.className = `title-zoom-rarity rarity-${look.rank}`;
  rarity.textContent = `${'◆'.repeat(look.rank)} ${RARITY[look.rank - 1]}`;
  const hint = document.createElement('p');
  hint.className = 'title-zoom-hint';
  hint.textContent = '눌러서 닫기';
  box.append(plaque, rarity, hint);
  const close = () => { box.remove(); back?.focus({ preventScroll: true }); };
  box.addEventListener('click', close);
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); close(); } });
  document.body.append(box);
  // As large as the screen allows, up to three times: the pixels of its frame grow with it.
  box.style.setProperty('--zoom', String(Math.max(1, Math.min(3, (window.innerWidth * 0.86) / Math.max(1, plaque.offsetWidth)))));
  box.focus();
}

/** Makes an element showing a title open its zoomed view when pressed. */
export function zoomable(el: HTMLElement, idOrName: string, name: string): void {
  if (!BY_ID.has(idOrName) && !BY_NAME.has(idOrName)) return;
  el.classList.add('title-zoomable');
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${name} 크게 보기`);
  el.addEventListener('click', (e) => { e.stopPropagation(); zoomTitle(idOrName, name); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zoomTitle(idOrName, name); } });
}
