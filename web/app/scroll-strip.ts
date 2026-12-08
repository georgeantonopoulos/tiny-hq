// A scroll strip down the right edge of a chat. Claude Code
// draws its own full screen and scrolls itself on mouse-wheel turns, so the page
// can't know how long the chat is: there is no thumb to show the position. Instead
// the strip works like a joystick: hold it and drag up or down, and the chat
// scrolls that way, faster the further the pointer is from where it was pressed.
// The arrow at the bottom jumps back to the newest line.

const DEAD = 6; // px of drag that does nothing, so a press alone doesn't scroll
const MAX_RATE = 60; // wheel notches a second at full drag
const FULL = 160; // px of drag that reaches full speed
const JUMP = 400; // wheel notches sent to reach the bottom

/** Wheel notches a second for a drag of `offset` px (negative is up). */
export function notchRate(offset: number): number {
  const d = Math.abs(offset) - DEAD;
  if (d <= 0) return 0;
  const t = Math.min(1, d / FULL);
  return Math.sign(offset) * Math.max(2, MAX_RATE * t * t);
}

export function scrollStrip(host: HTMLElement): () => void {
  const strip = document.createElement('div');
  strip.className = 'scroll-strip';
  strip.title = 'Hold and drag up or down to scroll the chat';
  const knob = document.createElement('div');
  knob.className = 'knob';
  const bottom = document.createElement('button');
  bottom.className = 'to-bottom';
  bottom.type = 'button';
  bottom.title = 'Jump to the newest line';
  bottom.textContent = '⤓';
  strip.append(knob, bottom);
  host.append(strip);

  const screen = () => host.querySelector('.xterm-screen') ?? host;
  const wheel = (down: boolean) => {
    const r = screen().getBoundingClientRect();
    screen().dispatchEvent(new WheelEvent('wheel', {
      deltaY: down ? 40 : -40, deltaMode: 0,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
      bubbles: true, cancelable: true,
    }));
  };

  let held: { id: number; y0: number; y: number; owed: number; at: number; raf: number } | null = null;
  const tick = (now: number) => {
    if (!held) return;
    const rate = notchRate(held.y - held.y0);
    held.owed += (rate * (now - held.at)) / 1000;
    held.at = now;
    while (Math.abs(held.owed) >= 1) {
      const down = held.owed > 0;
      held.owed += down ? -1 : 1;
      wheel(down);
    }
    held.raf = requestAnimationFrame(tick);
  };
  const placeKnob = () => {
    const off = held ? Math.max(-FULL, Math.min(FULL, held.y - held.y0)) : 0;
    knob.style.transform = `translateY(${off}px)`;
    strip.classList.toggle('held', !!held);
  };
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('.to-bottom')) return;
    e.preventDefault();
    e.stopPropagation();
    strip.setPointerCapture(e.pointerId);
    knob.style.top = `${e.clientY - strip.getBoundingClientRect().top}px`;
    held = { id: e.pointerId, y0: e.clientY, y: e.clientY, owed: 0, at: performance.now(), raf: 0 };
    held.raf = requestAnimationFrame(tick);
    placeKnob();
  };
  const move = (e: PointerEvent) => {
    if (!held || e.pointerId !== held.id) return;
    e.preventDefault();
    held.y = e.clientY;
    placeKnob();
  };
  const up = (e: PointerEvent) => {
    if (!held || e.pointerId !== held.id) return;
    cancelAnimationFrame(held.raf);
    held = null;
    knob.style.top = '';
    placeKnob();
  };
  const toBottom = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Sent over a few frames so Claude keeps up.
    let left = JUMP;
    const burst = () => {
      for (let i = 0; i < 40 && left > 0; i++, left--) wheel(true);
      if (left > 0) requestAnimationFrame(burst);
    };
    burst();
  };
  // Touches on the strip are the strip's, not the chat's swipe-to-scroll or the page's.
  const keep = (e: Event) => e.stopPropagation();
  strip.addEventListener('pointerdown', down);
  strip.addEventListener('pointermove', move);
  strip.addEventListener('pointerup', up);
  strip.addEventListener('pointercancel', up);
  strip.addEventListener('touchstart', keep, { passive: true });
  strip.addEventListener('touchmove', keep, { passive: true });
  strip.addEventListener('wheel', (e) => { e.preventDefault(); wheel(e.deltaY > 0); }, { passive: false });
  bottom.addEventListener('click', toBottom);
  return () => {
    if (held) cancelAnimationFrame(held.raf);
    strip.remove();
  };
}
