import { track } from '@vercel/analytics';
import { Pager } from '../pager';
import { COSTUMES, costumeById, decoById, DECOS, DEFAULT_COSTUME, DEFAULT_DECO, DEFAULT_EFFECT, EFFECTS, type Costume, type Effect, type ShopKind } from '../shop';
import { makeSprites, tint } from '../sprites';
import { errorText, type Online, type ShopState } from './types';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const num = (n: number) => n.toLocaleString('ko-KR');

/** The shop's tabs, in order. */
const TABS: readonly [ShopKind, string][] = [['costume', '코스튬'], ['effect', '달리기 효과'], ['deco', '이름 꾸미기']];
interface Item { id: string; name: string; text: string; price: number }
const DEFAULT: Record<ShopKind, string> = { costume: DEFAULT_COSTUME, effect: DEFAULT_EFFECT, deco: DEFAULT_DECO };

/**
 * The shop: costumes, running effects and name decorations, each tab its own list. Coins and what is owned come from
 * the server, which alone takes payment; the page only asks.
 */
export class ShopView {
  private state: ShopState | null = null;
  private pages = new Pager($('shop-list'), $('shop-pager'));
  private tab: ShopKind = 'costume';
  /** The item whose buy button was pressed once: a second press buys. */
  private sure: string | null = null;
  private frame = 0;
  private tick = 0;
  private timer = 0;
  private previews: ((frame: number, tick: number) => void)[] = [];
  private ticket = 0;

  constructor(private online: () => Online | null, private signedIn: () => boolean, private dress: (s: ShopState) => void) {
    const tabs = $('shop-tabs');
    tabs.replaceChildren(...TABS.map(([kind, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.kind = kind;
      b.textContent = label;
      b.addEventListener('click', () => { this.tab = kind; this.sure = null; this.say(''); this.render(true); });
      return b;
    }));
  }

  async open(): Promise<void> {
    const ticket = ++this.ticket;
    this.sure = null;
    this.say('');
    this.render(true);
    this.animate(true);
    const online = this.online();
    if (!online || !this.signedIn()) { this.state = null; this.render(); return; }
    try {
      const s = await online.shop();
      if (ticket !== this.ticket) return;
      this.state = s;
      if (s) this.dress(s);
    } catch (e) {
      if (ticket === this.ticket) this.say(errorText(e));
    }
    this.render();
  }

  close(): void { this.animate(false); }
  /** Another account: nothing of the last one stays. */
  clear(): void { this.state = null; this.ticket++; }

  private say(text: string): void { $('shop-msg').textContent = text; }

  /** The previews run while the shop is open, a frame every tenth of a second. */
  private animate(on: boolean): void {
    clearInterval(this.timer);
    if (!on) return;
    this.timer = window.setInterval(() => {
      if ($('shop').hidden) { this.animate(false); return; }
      this.frame = (this.frame + 1) % 4;
      this.tick++;
      for (const draw of this.previews) draw(this.frame, this.tick);
    }, 110);
  }

  private items(): readonly Item[] {
    return this.tab === 'costume' ? COSTUMES : this.tab === 'effect' ? EFFECTS : DECOS;
  }

  private render(first = false): void {
    const s = this.state, guest = !this.signedIn() || !this.online();
    for (const b of $('shop-tabs').querySelectorAll<HTMLButtonElement>('[data-kind]')) b.setAttribute('aria-selected', String(b.dataset.kind === this.tab));
    $('shop-coins').textContent = s ? num(s.coins) : '-';
    $('shop-wallet').title = guest ? '로그인하면 순위 판에서 모은 동전이 코인으로 쌓여요' : '순위 판에서 모은 동전이 코인으로 쌓여요';
    if (guest && !$('shop-msg').textContent) this.say('로그인하고 달리면 모은 동전이 코인으로 쌓여요.');
    this.previews = [];
    this.pages.set(this.items().map((c) => this.card(c, s, guest)), !first);
  }

  /** What is worn of this tab's kind. */
  private worn(s: ShopState | null): string {
    const kind = this.tab;
    return (kind === 'costume' ? s?.costume : kind === 'effect' ? s?.effect : s?.deco) ?? DEFAULT[kind];
  }

  private picture(c: Item): HTMLElement {
    if (this.tab === 'deco') {
      // A line of the board as it would look, the player's own name on it.
      const row = document.createElement('div');
      row.className = 'shop-deco rank';
      applyDeco(row, c.id);
      row.setAttribute('aria-hidden', 'true');
      const place = document.createElement('span');
      place.className = 'rank-place';
      place.textContent = '1';
      const nick = document.createElement('span');
      nick.className = 'rank-nick';
      nick.textContent = this.nickname() || '닉네임';
      // An empty last cell, so the board's rule for its last column (a number) leaves the name alone.
      row.append(place, nick, document.createElement('span'));
      return row;
    }
    const canvas = document.createElement('canvas');
    canvas.className = 'shop-pic';
    const g = canvas.getContext('2d')!;
    let draw: (frame: number, tick: number) => void;
    if (this.tab === 'costume') {
      canvas.width = 20; canvas.height = 20;
      const frames = makeSprites((c as Costume).pal).run;
      draw = (frame) => { g.clearRect(0, 0, 20, 20); g.drawImage(frames[frame]!, 3, 2); };
    } else {
      canvas.width = 32; canvas.height = 20;
      draw = fxDrawer(g, costumeById(this.state?.costume).pal, c as Effect, 32, 20);
    }
    draw(this.frame, this.tick);
    this.previews.push(draw);
    // Pressing the picture shows it large, in every move.
    const look = document.createElement('button');
    look.type = 'button';
    look.className = 'shop-look';
    look.setAttribute('aria-label', `${c.name} 크게 보기`);
    look.title = '크게 보기';
    look.append(canvas);
    look.addEventListener('click', () => this.tab === 'costume' ? previewCostume(c as Costume) : previewEffect(c as Effect, costumeById(this.state?.costume).pal));
    return look;
  }

  /** The signed-in player's name, for the decorations' sample line. */
  private nickname(): string { const a = this.online()?.account(); return a?.status === 'in' ? a.nickname ?? '' : ''; }

  private card(c: Item, s: ShopState | null, guest: boolean): HTMLElement {
    const free = c.price === 0, owned = free || !!s?.owned.includes(c.id), worn = this.worn(s) === c.id;
    const card = document.createElement('article');
    card.className = `shop-card shop-${this.tab}${worn ? ' is-worn' : owned ? ' is-owned' : ''}`;
    const name = document.createElement('b');
    name.textContent = c.name;
    const text = document.createElement('p');
    text.textContent = c.text;
    const price = document.createElement('span');
    price.className = 'shop-price';
    if (owned) price.textContent = free ? '기본' : '보유';
    else { const coin = document.createElement('i'); coin.className = 'coin'; price.append(coin, num(c.price)); }
    const b = document.createElement('button');
    b.type = 'button';
    const short = s !== null && !owned && s.coins < c.price;
    b.textContent = guest ? (free ? '기본' : '로그인 필요') : worn ? '착용 중' : owned ? '착용' : short ? '코인 부족' : this.sure === c.id ? `${num(c.price)} 코인으로 구매` : '구매';
    b.disabled = guest || worn || short;
    if (!owned && !short && !guest) b.className = this.sure === c.id ? 'buy sure' : 'buy';
    b.addEventListener('click', () => { void (owned ? this.wear(c) : this.buy(c)); });
    card.append(this.picture(c), name, text, price, b);
    return card;
  }

  private async buy(c: Item): Promise<void> {
    const online = this.online();
    if (!online) return;
    // A purchase takes two presses: the first only asks.
    if (this.sure !== c.id) { this.sure = c.id; this.say(`${c.name}: 한 번 더 누르면 ${num(c.price)} 코인으로 구매해요.`); this.render(); return; }
    this.sure = null;
    try {
      this.state = await online.buy(c.id);
      track('costume_buy', { costume: c.id, price: c.price });
      this.dress(this.state);
      this.say(`${c.name}을(를) 샀어요! 바로 착용했어요.`);
    } catch (e) { this.say(errorText(e)); }
    this.render();
  }

  private async wear(c: Item): Promise<void> {
    const online = this.online();
    if (!online) return;
    this.sure = null;
    try {
      this.state = await online.wear(c.id);
      this.dress(this.state);
      this.say(`${c.name} 착용!`);
    } catch (e) { this.say(errorText(e)); }
    this.render();
  }
}

/**
 * Puts a name decoration on a board line (its name and frame) or a name of its own (`.deco-name`): classes for what it
 * has, its colours as variables. Nothing for the plain one or an unknown id.
 */
export function applyDeco(e: HTMLElement, id: string | null | undefined): void {
  const d = decoById(id);
  if (d.id === DEFAULT_DECO) return;
  e.classList.add('deco');
  if (d.color) e.style.setProperty('--deco-color', d.color);
  if (d.glow) e.classList.add('deco-glow');
  if (d.grad) { e.classList.add('deco-grad'); e.style.setProperty('--deco-grad', d.grad); }
  if (d.frame) { e.classList.add('deco-frame'); e.style.setProperty('--deco-f1', d.frame[0]); e.style.setProperty('--deco-f2', d.frame[1]); }
}

/**
 * Draws a running effect on a small stage, the runner in place and the world going by: steps left behind, dust
 * on each landing of a hop, or afterimages trailing. Returns the frame's drawing; all it needs is made here, once.
 */
export function fxDrawer(g: CanvasRenderingContext2D, pal: Costume['pal'], fx: Effect, w: number, h: number): (frame: number, tick: number) => void {
  const art = makeSprites(pal), ground = h - 2, at = Math.round(w / 2) - 7, colors = fx.colors;
  const ghosts = fx.kind === 'ghost' ? art.run.map((f) => colors.map((c) => tint(f, c))) : [];
  // The bits on the little stage; the world goes by to the left two pixels a tick.
  const bits: { x: number; y: number; vx: number; vy: number; grav: number; life: number; max: number; color: string; w: number; h: number }[] = [];
  const add = (x: number, y: number, vx: number, vy: number, grav: number, life: number, color: string, bw: number, bh: number) =>
    bits.push({ x, y, vx, vy, grav, life, max: life, color, w: bw, h: bh });
  return (frame, tick) => {
    g.clearRect(0, 0, w, h);
    // A hop every so often, for the dust to rise from.
    const hop = fx.kind === 'dust' ? tick % 12 : 99, lift = hop < 6 ? Math.round(Math.sin((hop / 6) * Math.PI) * 4) : 0;
    const pic = hop < 6 ? art.jump : art.run[frame]!;
    const color = () => colors[tick % colors.length]!;
    if (fx.kind === 'steps' && tick % 3 === 0) add(at + 3, ground, 0, 0, 0, 14, colors[0]!, 3, 1);
    if (fx.kind === 'dust' && hop === 6) for (let i = 0; i < 6; i++) add(at + 6, ground - 1, (i - 2.5) * 0.7, -0.4 - (i % 3) * 0.3, 0.15, 6, colors[i % colors.length]!, i % 2 ? 1 : 2, i % 2 ? 1 : 2);
    if (fx.kind === 'lines') add(at, ground - 3 - Math.floor(Math.random() * 11), 0, 0, 0, 3, color(), 5, 1);
    if (fx.kind === 'confetti') add(at + 2, ground - 12, -0.5 + Math.random(), -1.2, 0.25, 8, color(), Math.random() < 0.5 ? 2 : 1, 1);
    if (fx.kind === 'float' && tick % 2 === 0) add(at + 3 + Math.random() * 8, ground - 8, -0.2 + Math.random() * 0.4, -0.8, -0.02, 11, color(), 2, 2);
    for (const b of bits) {
      b.x += b.vx - 2; b.y += b.vy; b.vy += b.grav; b.life--;
      if (b.life <= 0) continue;
      g.globalAlpha = Math.max(0, b.life / b.max) * 0.9;
      g.fillStyle = b.color;
      g.fillRect(Math.round(b.x), Math.round(b.y), b.w, b.h);
    }
    bits.splice(0, bits.length, ...bits.filter((b) => b.life > 0 && b.x > -8));
    if (fx.kind === 'ghost') for (let k = 3; k >= 1; k--) {
      g.globalAlpha = 0.15 + (3 - k) * 0.1;
      g.drawImage(ghosts[(frame + 4 - k) % 4]![(tick + k) % colors.length]!, at - k * 3, ground - 16);
    }
    g.globalAlpha = 1;
    g.drawImage(pic, at, ground - 16 - lift);
  };
}

/** Shows a running effect large, on the worn costume. */
export function previewEffect(fx: Effect, pal: Costume['pal']): void {
  const canvas = document.createElement('canvas');
  canvas.width = 48; canvas.height = 24;
  const draw = fxDrawer(canvas.getContext('2d')!, pal, fx, 48, 24);
  let frame = 0, tick = 0;
  openPreview(canvas, fx.name, fx.text, fx.price ? `${num(fx.price)} 코인` : '기본', () => draw(frame = (frame + 1) % 4, ++tick));
}

/** The large preview box: a picture redrawn every tenth of a second, its name, text and price. Any press or Esc closes. */
function openPreview(canvas: HTMLCanvasElement, title: string, about: string, cost: string, step: () => void): void {
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const box = document.createElement('div');
  box.className = 'costume-zoom';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', `${title} 미리보기`);
  box.tabIndex = -1;
  const name = document.createElement('b');
  name.textContent = title;
  const text = document.createElement('p');
  text.textContent = about;
  const price = document.createElement('p');
  price.className = 'costume-zoom-price';
  price.textContent = cost;
  const hint = document.createElement('p');
  hint.className = 'title-zoom-hint';
  hint.textContent = '눌러서 닫기';
  box.append(canvas, name, text, price, hint);
  step();
  const timer = window.setInterval(step, 110);
  const close = () => { clearInterval(timer); box.remove(); back?.focus({ preventScroll: true }); };
  box.addEventListener('click', close);
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); close(); } });
  document.body.append(box);
  box.focus();
}

/** One loop of the large preview: [pose, frame, how many ticks it holds]. */
const MOVES: readonly ['run' | 'jump' | 'fall' | 'slide', number, number][] = [
  ...Array.from({ length: 12 }, (_, i) => ['run', i % 4, 1] as ['run', number, number]),
  ['jump', 0, 4], ['fall', 0, 4],
  ...Array.from({ length: 8 }, (_, i) => ['run', i % 4, 1] as ['run', number, number]),
  ['slide', 0, 2], ['slide', 1, 6], ['slide', 2, 2],
];

/**
 * Shows a costume large over everything, running, jumping and sliding, its sparkles about it if it has them, with its
 * name and price. Any press or Esc closes it and gives the focus back.
 */
export function previewCostume(c: Costume): void {
  const canvas = document.createElement('canvas');
  canvas.width = 32; canvas.height = 24;
  const art = makeSprites(c.pal), g = canvas.getContext('2d')!;
  const sparks: { x: number; y: number; life: number }[] = [];
  let step = 0, held = 0;
  openPreview(canvas, c.name, `${c.text}${c.sparkle ? ' · 반짝이 효과' : ''}`, c.price ? `${num(c.price)} 코인` : '기본 코스튬', () => {
    const [pose, frame, hold] = MOVES[step]!;
    const pic = pose === 'run' ? art.run[frame]! : pose === 'slide' ? art.slide[frame]! : art[pose];
    g.clearRect(0, 0, canvas.width, canvas.height);
    // Feet on one line, the picture centred.
    g.drawImage(pic, Math.round((canvas.width - pic.width) / 2), canvas.height - 2 - pic.height - (pose === 'jump' ? 3 : pose === 'fall' ? 1 : 0));
    if (c.sparkle) {
      if (Math.random() < 0.6) sparks.push({ x: 4 + Math.random() * 24, y: 2 + Math.random() * 18, life: 4 });
      g.fillStyle = c.sparkle;
      for (const s of sparks) { g.globalAlpha = s.life / 4; g.fillRect(Math.round(s.x), Math.round(s.y), 1, 1); s.life--; }
      g.globalAlpha = 1;
      sparks.splice(0, sparks.length, ...sparks.filter((s) => s.life > 0));
    }
    if (++held >= hold) { held = 0; step = (step + 1) % MOVES.length; }
  });
}
