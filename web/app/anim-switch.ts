// The animations switch in the top bar: off keeps Tiny HQ still (light on the CPU),
// on brings back the idle motion. Remembered in this browser; off when nothing is saved.
const KEY = 'office-animations';

export function animationsOn(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false; // private window: still
  }
}

export function wireAnimSwitch(btn: HTMLButtonElement, apply: (on: boolean) => void): void {
  let on = animationsOn();
  const show = () => {
    btn.classList.toggle('off', !on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'Tiny HQ is still: this device asks for less motion' : on ? 'Animations on (click to keep Tiny HQ still)' : 'Tiny HQ is still (click to turn animations on)';
  };
  btn.addEventListener('click', () => {
    on = !on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* not remembered: fine */
    }
    show();
    apply(on);
  });
  show();
  apply(on);
}
