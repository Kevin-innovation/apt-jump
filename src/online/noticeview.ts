import { errorText, type Notice, type Online } from './types';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const ICONS: Record<string, string> = { heart: '♥', achievement: '★', title: '♛', week: '🏆', removed: '!', first: '⚑', report: '✓' };

/** How long ago, in words: 방금, 5분 전, 3시간 전, 2일 전, then the date. */
function ago(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}시간 전`;
  if (m < 7 * 24 * 60) return `${Math.floor(m / (24 * 60))}일 전`;
  return new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

/**
 * The bell: a chip on the title with how many lines wait unread, and a screen of them, newest first. Opening the
 * screen marks them read; the unread ones keep their mark until it is left.
 */
export class NoticeView {
  private ticket = 0;

  constructor(private online: () => Online | null, private signedIn: () => boolean) {
    const pop = $('notices') as HTMLDialogElement;
    $('notice-close').addEventListener('click', () => pop.close());
    // A press on the dim around the box closes it; keys stay with the popup, not the game behind it.
    pop.addEventListener('click', (e) => { if (e.target === pop) pop.close(); });
    pop.addEventListener('keydown', (e) => e.stopPropagation());
  }

  /** The chip: shown to a signed-in player, with the unread count while there is one. */
  async refreshChip(): Promise<void> {
    const chip = $('notice-chip'), count = $('notice-count'), online = this.online();
    if (!online || !this.signedIn()) { chip.hidden = true; return; }
    const ticket = ++this.ticket;
    try {
      const { unread } = await online.notifications();
      if (ticket !== this.ticket) return;
      chip.hidden = false;
      chip.classList.toggle('alert', unread > 0);
      count.hidden = unread === 0;
      count.textContent = unread > 9 ? '9+' : String(unread);
      chip.setAttribute('aria-label', unread ? `알림 ${unread}개 안 읽음` : '알림');
    } catch { chip.hidden = true; }
  }

  async open(): Promise<void> {
    const pop = $('notices') as HTMLDialogElement;
    if (!pop.open) pop.showModal();
    const list = $('notice-list'), online = this.online();
    const say = (text: string) => { const li = document.createElement('li'); li.className = 'notice-empty'; li.textContent = text; list.replaceChildren(li); };
    if (!online || !this.signedIn()) { say('로그인하면 내 맵에 온 하트와 보상 소식을 알려 드려요.'); return; }
    say('불러오는 중이에요.');
    const ticket = ++this.ticket;
    try {
      const { items } = await online.notifications();
      if (ticket !== this.ticket) return;
      if (!items.length) { say('아직 알림이 없어요.'); return; }
      const now = Date.now();
      list.replaceChildren(...items.map((n: Notice) => {
        const li = document.createElement('li');
        li.className = `notice notice-${n.kind}${n.read ? '' : ' unread'}`;
        const icon = document.createElement('i');
        icon.textContent = ICONS[n.kind] ?? '•';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.textContent = n.text;
        const when = document.createElement('time');
        when.dateTime = new Date(n.at).toISOString();
        when.textContent = ago(n.at, now);
        li.append(icon, text, when);
        return li;
      }));
      if (items.some((n) => !n.read)) await online.readNotifications();
      void this.refreshChip();
    } catch (e) { if (ticket === this.ticket) say(errorText(e)); }
  }
}
