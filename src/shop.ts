/**
 * The shop's catalog, shared by the page and the server: the server sells only what is listed here, at these
 * prices. Coins come from verified weekly runs only.
 */

/** The runner's colours, by the letters the sprites are drawn with: cap, cap shade, skin, hair, scarf, hoodie,
 * hoodie shade, trousers, shoes and highlights, parcel, parcel shade. The outline (k) never changes. */
export type PaletteKey = 'y' | 'Y' | 's' | 'h' | 'r' | 'b' | 'B' | 'd' | 'w' | 'o' | 'O';

export interface Costume {
  id: string;
  name: string;
  text: string;
  price: number;
  /** Colours changed from the courier's own. */
  pal: Partial<Record<PaletteKey, string>>;
  /** A few sparkles follow the runner. */
  sparkle?: string;
}

export const DEFAULT_COSTUME = 'courier';

export const COSTUMES: readonly Costume[] = [
  { id: 'courier', name: '옥상 택배원', text: '노란 모자, 청록 후드, 등에는 택배 상자', price: 0, pal: {} },
  {
    id: 'neon', name: '야광 러너', text: '밤 옥상에서 빛나는 형광 차림', price: 3000,
    pal: { y: '#7dfff0', Y: '#3fa6c0', r: '#ff9be6', b: '#3a2c6a', B: '#24193b', d: '#1a1230', o: '#7dfff0', O: '#3fa6c0' },
  },
  {
    id: 'firefighter', name: '소방관', text: '빨간 안전모와 방화복', price: 5000,
    pal: { y: '#e8465f', Y: '#a82a4a', r: '#ffd85a', b: '#c9a24a', B: '#8a6a20', d: '#5a4a30', o: '#e8465f', O: '#a82a4a' },
  },
  {
    id: 'ninja', name: '닌자', text: '검은 두건에 붉은 띠', price: 10000,
    pal: { y: '#2a2440', Y: '#140c2e', h: '#140c2e', r: '#e8465f', b: '#2a2440', B: '#1a1230', d: '#2a2440', w: '#5a5480', o: '#3a3456', O: '#24193b' },
  },
  {
    id: 'santa', name: '산타 배달부', text: '선물 자루를 멘 빨간 옷', price: 20000,
    pal: { y: '#e8465f', Y: '#fff6e0', r: '#fff6e0', b: '#e8465f', B: '#a82a4a', d: '#3a1c2a', o: '#9b6a3a', O: '#6a4422' },
  },
  {
    id: 'astronaut', name: '우주 비행사', text: '하얀 헬멧과 산소통', price: 35000,
    pal: { y: '#f4f1f8', Y: '#bdb6d2', s: '#bff6ff', h: '#7fd8f0', r: '#ff8a3c', b: '#f4f1f8', B: '#9a93ae', d: '#bdb6d2', o: '#9aa3c7', O: '#6f79a8' },
  },
  {
    id: 'cat', name: '고양이 후드', text: '주황 줄무늬 고양이 후드', price: 60000,
    pal: { y: '#ff9a3c', Y: '#c96a1f', r: '#fff6e0', b: '#ff9a3c', B: '#c96a1f', d: '#5a3a24', o: '#fff6e0', O: '#d8c8b0' },
  },
  {
    id: 'gold', name: '황금 러너', text: '온몸이 금빛, 뒤로 반짝임이 따라와요', price: 100000,
    pal: { y: '#ffe066', Y: '#c9962a', r: '#fff6c8', b: '#ffcf4a', B: '#b8862a', d: '#8a6418', w: '#fff6c8', o: '#ffe066', O: '#c9962a' },
    sparkle: '#fff6c8',
  },
  // 3.12.0: more to save for, past the gold.
  {
    id: 'sakura', name: '벚꽃 러너', text: '분홍 꽃잎 같은 봄 차림', price: 150000,
    pal: { y: '#ffb7d5', Y: '#e07aa8', r: '#fff0f6', b: '#ffd1e6', B: '#e89cc0', d: '#8a4a6a', o: '#ffb7d5', O: '#e07aa8' },
    sparkle: '#ffd1e6',
  },
  {
    id: 'shadow', name: '그림자 러너', text: '밤보다 검은 옷, 보랏빛 잔상', price: 200000,
    pal: { y: '#1a1230', Y: '#0c0818', h: '#0c0818', r: '#b98aff', b: '#1a1230', B: '#0c0818', d: '#24193b', w: '#b98aff', o: '#2a2440', O: '#140c2e' },
    sparkle: '#b98aff',
  },
  {
    id: 'aurora', name: '오로라 러너', text: '초록과 보라로 일렁이는 극광', price: 250000,
    pal: { y: '#7dffb0', Y: '#3fc08a', r: '#c9a6ff', b: '#5ad8c8', B: '#7a5ad8', d: '#2a3a6a', w: '#e6fff4', o: '#c9a6ff', O: '#7a5ad8' },
    sparkle: '#7dffb0',
  },
  {
    id: 'royal', name: '왕관 러너', text: '금관과 붉은 망토, 옥상의 왕', price: 300000,
    pal: { y: '#ffd84a', Y: '#c9962a', r: '#e8465f', b: '#a82a4a', B: '#6a1430', d: '#3a1c2a', w: '#fff6c8', o: '#ffd84a', O: '#c9962a' },
    sparkle: '#ffd84a',
  },
];

export const costumeById = (id: string | null | undefined): Costume =>
  COSTUMES.find((c) => c.id === id) ?? COSTUMES[0]!;

/**
 * 3.16.0: what follows the runner, apart from the costume. One is worn at a time; `none` is the default. Twenty, four
 * to a price step, so every page of the shop is full.
 *   steps: marks left on the roof · dust: a burst on each landing · ghost: afterimages · lines: streaks of speed ·
 *   confetti: bits thrown up behind that fall · float: bits that rise and fade
 */
export type EffectKind = 'none' | 'steps' | 'dust' | 'ghost' | 'lines' | 'confetti' | 'float';
export interface Effect { id: string; name: string; text: string; price: number; kind: EffectKind; colors: readonly string[] }
export const DEFAULT_EFFECT = 'fx-none';
const RAINBOW = ['#ff5a6e', '#ff9a3c', '#ffd85a', '#7dffb0', '#7dfff0', '#7fb8ff', '#c9a6ff'];
export const EFFECTS: readonly Effect[] = [
  { id: 'fx-none', name: '효과 없음', text: '흔적 없이 깔끔하게 달려요', price: 0, kind: 'none', colors: [] },
  { id: 'fx-steps', name: '발자국', text: '옥상에 하얀 발자국이 찍혀요', price: 5000, kind: 'steps', colors: ['#fff6e0'] },
  { id: 'fx-wind', name: '바람 줄기', text: '뒤로 하얀 바람이 갈라져요', price: 5000, kind: 'lines', colors: ['#e8f4ff'] },
  { id: 'fx-dust', name: '착지 먼지', text: '내려앉을 때마다 먼지가 피어올라요', price: 5000, kind: 'dust', colors: ['#d8c8b0', '#a8987e'] },
  { id: 'fx-bubbles', name: '비눗방울', text: '동글동글 방울이 떠올라요', price: 10000, kind: 'float', colors: ['#bff6ff', '#e8fbff'] },
  { id: 'fx-neon-steps', name: '네온 발자국', text: '청록빛으로 빛나는 발자국', price: 10000, kind: 'steps', colors: ['#7dfff0'] },
  { id: 'fx-leaves', name: '낙엽', text: '주황 낙엽이 흩날려요', price: 10000, kind: 'confetti', colors: ['#ff9a3c', '#c96a1f', '#ffd85a'] },
  { id: 'fx-snow', name: '눈송이', text: '하얀 눈송이가 흩날려요', price: 10000, kind: 'confetti', colors: ['#ffffff', '#d8ecff'] },
  { id: 'fx-ghost', name: '보랏빛 잔상', text: '뒤로 보랏빛 잔상이 따라와요', price: 25000, kind: 'ghost', colors: ['#b98aff'] },
  { id: 'fx-sakura', name: '벚꽃잎', text: '분홍 꽃잎이 흩날려요', price: 25000, kind: 'confetti', colors: ['#ffb7d5', '#ffd1e6', '#e07aa8'] },
  { id: 'fx-fire', name: '불꽃 질주', text: '붉은 불꽃 줄기가 남아요', price: 25000, kind: 'lines', colors: ['#ff5a3c', '#ff9a3c', '#ffd85a'] },
  { id: 'fx-stardust', name: '별가루 착지', text: '착지할 때 금빛 별가루가 튀어요', price: 25000, kind: 'dust', colors: ['#ffd85a', '#fff6c8'] },
  { id: 'fx-heart-steps', name: '하트 발자국', text: '분홍빛 발자국이 콩콩 찍혀요', price: 50000, kind: 'steps', colors: ['#ff8aa8'] },
  { id: 'fx-notes', name: '음표 방울', text: '노랑·청록 음표가 둥실 떠올라요', price: 50000, kind: 'float', colors: ['#ffd85a', '#7dfff0'] },
  { id: 'fx-mint-ghost', name: '민트 잔상', text: '시원한 민트빛 잔상', price: 50000, kind: 'ghost', colors: ['#7dffd6'] },
  { id: 'fx-confetti', name: '축하 꽃가루', text: '알록달록 꽃가루가 터져 나와요', price: 50000, kind: 'confetti', colors: RAINBOW },
  { id: 'fx-neon-dash', name: '네온 질주', text: '청록·분홍 네온 줄기가 갈라져요', price: 100000, kind: 'lines', colors: ['#7dfff0', '#ff7ad9'] },
  { id: 'fx-gold-ghost', name: '황금 잔상', text: '금빛 잔상이 길게 따라와요', price: 100000, kind: 'ghost', colors: ['#ffd85a', '#ffb347'] },
  { id: 'fx-galaxy', name: '은하수', text: '보랏빛 별이 반짝이며 떠올라요', price: 150000, kind: 'float', colors: ['#c9a6ff', '#ffffff', '#7fb8ff'] },
  { id: 'fx-rainbow', name: '무지개 잔상', text: '일곱 빛깔 잔상이 따라와요', price: 200000, kind: 'ghost', colors: RAINBOW },
];
export const effectById = (id: string | null | undefined): Effect => EFFECTS.find((e) => e.id === id) ?? EFFECTS[0]!;

/**
 * 3.16.0: how the player's name looks on the boards, the shop and their profile: a colour, a glow, a gradient in
 * place of a colour, and a frame of two colours round their board line. Twenty, four to a price step.
 */
export interface Deco { id: string; name: string; text: string; price: number; color?: string; glow?: boolean; grad?: string; frame?: readonly [string, string] }
export const DEFAULT_DECO = 'nm-none';
const grad = (...c: string[]) => `linear-gradient(90deg, ${c.join(', ')})`;
export const DECOS: readonly Deco[] = [
  { id: 'nm-none', name: '기본 이름', text: '꾸밈 없는 이름', price: 0 },
  { id: 'nm-sky', name: '하늘 이름', text: '이름이 맑은 하늘색이 돼요', price: 5000, color: '#8fd3ff' },
  { id: 'nm-mint', name: '민트 이름', text: '이름이 시원한 민트색이 돼요', price: 5000, color: '#7dffd6' },
  { id: 'nm-sakura', name: '벚꽃 이름', text: '이름이 분홍 벚꽃색이 돼요', price: 5000, color: '#ffb7d5' },
  { id: 'nm-gold', name: '금빛 이름', text: '이름이 금색이 돼요', price: 10000, color: '#ffd85a' },
  { id: 'nm-lime', name: '라임 이름', text: '이름이 상큼한 라임색이 돼요', price: 10000, color: '#c6ff6a' },
  { id: 'nm-coral', name: '산호 이름', text: '이름이 따뜻한 산호색이 돼요', price: 10000, color: '#ff8f7a' },
  { id: 'nm-lavender', name: '라벤더 이름', text: '이름이 은은한 라벤더색이 돼요', price: 10000, color: '#c9a6ff' },
  { id: 'nm-glow-cyan', name: '빛나는 청록', text: '청록 이름이 은은하게 빛나요', price: 20000, color: '#7dfff0', glow: true },
  { id: 'nm-glow-pink', name: '빛나는 분홍', text: '분홍 이름이 은은하게 빛나요', price: 20000, color: '#ff7ad9', glow: true },
  { id: 'nm-glow-gold', name: '빛나는 금빛', text: '금빛 이름이 은은하게 빛나요', price: 20000, color: '#ffd85a', glow: true },
  { id: 'nm-glow-white', name: '빛나는 흰빛', text: '흰 이름이 환하게 빛나요', price: 20000, color: '#ffffff', glow: true },
  { id: 'nm-frame-silver', name: '은테 두르기', text: '은빛 이름에 순위 줄까지 은테', price: 40000, color: '#e6e9f2', frame: ['#c9cfdc', '#8a93a8'] },
  { id: 'nm-frame-gold', name: '금테 두르기', text: '금빛 이름에 순위 줄까지 금테', price: 40000, color: '#ffd85a', glow: true, frame: ['#ffd85a', '#c9962a'] },
  { id: 'nm-frame-neon', name: '네온 테', text: '청록 이름에 순위 줄이 네온으로 빛나요', price: 40000, color: '#7dfff0', glow: true, frame: ['#7dfff0', '#3fa6c0'] },
  { id: 'nm-frame-heart', name: '하트 테', text: '분홍 이름에 순위 줄이 하트빛', price: 40000, color: '#ffb3c8', glow: true, frame: ['#ff8aa8', '#c9466e'] },
  { id: 'nm-sunset', name: '노을 이름', text: '주황에서 분홍으로 물드는 이름', price: 80000, grad: grad('#ffd85a', '#ff9a3c', '#ff5a8a'), frame: ['#ff9a3c', '#ff5a8a'] },
  { id: 'nm-ocean', name: '바다 이름', text: '청록에서 파랑으로 물드는 이름', price: 80000, grad: grad('#7dfff0', '#5ab8ff', '#7a7aff'), frame: ['#7dfff0', '#5a7aff'] },
  { id: 'nm-aurora', name: '오로라 이름', text: '초록과 보라로 일렁이는 이름과 테', price: 120000, grad: grad('#7dffb0', '#5ad8c8', '#c9a6ff'), frame: ['#7dffb0', '#c9a6ff'] },
  { id: 'nm-rainbow', name: '무지개 이름', text: '일곱 빛깔 이름과 무지개 테', price: 150000, grad: grad(...RAINBOW), frame: ['#ff5a6e', '#7dfff0'] },
];
export const decoById = (id: string | null | undefined): Deco => DECOS.find((d) => d.id === id) ?? DECOS[0]!;

/** Anything the shop sells, with what it is: the server takes payment for these ids only. */
export type ShopKind = 'costume' | 'effect' | 'deco';
export function shopItem(id: string): { kind: ShopKind; name: string; price: number } | null {
  const c = COSTUMES.find((x) => x.id === id);
  if (c) return { kind: 'costume', name: c.name, price: c.price };
  const e = EFFECTS.find((x) => x.id === id);
  if (e) return { kind: 'effect', name: e.name, price: e.price };
  const d = DECOS.find((x) => x.id === id);
  return d ? { kind: 'deco', name: d.name, price: d.price } : null;
}
