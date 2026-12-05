// Phone formatting bar (H1, H2, Bold, List, Numbered, Undo) and the keyboard watcher that lets
// it ride above the on-screen keyboard: fixed elements sit at the bottom of the layout
// viewport, so they are lifted by however much of it the keyboard covers.
import { h, icon } from './dom.js';

export const FORMAT_BUTTONS = [
  { cmd: 'h1', label: 'H1', name: 'Heading 1' },
  { cmd: 'h2', label: 'H2', name: 'Heading 2' },
  { cmd: 'bold', label: 'B', name: 'Bold' },
  { cmd: 'bullet', icon: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'], name: 'List' },
  { cmd: 'ordered', icon: ['M10 6h10', 'M10 12h10', 'M10 18h10', 'M4 5l1.5-1v5', 'M3.5 14.5c.5-1 2.5-1 2.5.3 0 1-2.5 2-2.5 3.2H6'], name: 'Numbered list' },
  { cmd: 'undo', icon: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'], name: 'Undo' },
];

/** Below this many pixels of difference the on-screen keyboard counts as closed. */
export const KEYBOARD_OPEN_PX = 80;

/** Pixels of the layout viewport hidden under the keyboard (0 when there is no visualViewport). */
export function keyboardOffset(innerHeight, vv) {
  if (!vv) return 0;
  return Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
}

/** Is the on-screen keyboard up? The visual viewport is clearly shorter than the layout one. */
export function keyboardUp(innerHeight, vv) {
  if (!vv) return false;
  return innerHeight - vv.height > KEYBOARD_OPEN_PX;
}

/** The bar. Buttons keep focus in the editor (pointerdown is cancelled) so the keyboard stays up. */
export function createFormatBar({ onCommand }) {
  const buttons = FORMAT_BUTTONS.map((b) => h(
    'button',
    {
      type: 'button',
      class: `fmt fmt-${b.cmd}`,
      'aria-label': b.name,
      title: b.name,
      onpointerdown: (event) => event.preventDefault(),
      onmousedown: (event) => event.preventDefault(),
      onclick: () => onCommand?.(b.cmd),
    },
    b.icon ? icon(b.icon) : b.label,
  ));
  return { el: h('div', { class: 'format-bar', role: 'toolbar', 'aria-label': 'Formatting' }, buttons) };
}

/**
 * onChange() on a window resize that changes the WIDTH. Height-only resizes (a phone keyboard
 * opening, the browser toolbar collapsing) are ignored. Returns a stop function.
 */
export function watchWidth(win, onChange) {
  let width = win.innerWidth;
  const update = () => {
    if (win.innerWidth === width) return;
    width = win.innerWidth;
    onChange();
  };
  win.addEventListener('resize', update);
  return () => win.removeEventListener('resize', update);
}

/**
 * Watch the on-screen keyboard: onChange(offsetPx, up) on every visualViewport resize/scroll
 * that changes either. Returns a stop function. Without visualViewport it reports (0, false) once.
 */
export function watchKeyboard(win, onChange) {
  const vv = win.visualViewport;
  let last = null;
  const update = () => {
    const offset = keyboardOffset(win.innerHeight, vv);
    const up = keyboardUp(win.innerHeight, vv);
    if (last && offset === last.offset && up === last.up) return;
    last = { offset, up };
    onChange(offset, up);
  };
  update();
  if (!vv) return () => {};
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  return () => {
    vv.removeEventListener('resize', update);
    vv.removeEventListener('scroll', update);
  };
}
