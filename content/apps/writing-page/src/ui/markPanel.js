// The mark panel: his sentence, why it's flagged, a suggestion, and Dismiss. A popover beside
// the mark on desktop; a bottom sheet on the phone. Mark text may come from Claude: textContent only.
import { h, icon } from './dom.js';

export const TYPE_LABELS = {
  hard: 'Hard to read',
  veryHard: 'Very hard to read',
  filler: 'Filler word',
  passive: 'Passive voice',
  fancy: 'Fancy word',
  dash: 'Dash',
  corporate: 'Corporate word',
  triplet: 'List of three',
  voice: 'Not quite your voice',
};

const GAP = 8;

/** The sentence split around the flagged words: [before, flagged, after] (flagged may be ''). */
export function splitSentence(sentence, text) {
  const s = String(sentence ?? '');
  const t = String(text ?? '');
  const at = t && t !== s ? s.indexOf(t) : -1;
  if (at === -1) return [s, '', ''];
  return [s.slice(0, at), t, s.slice(at + t.length)];
}

/**
 * Where a popover of size w×h goes for a mark at `rect` in a viewport vw×vh: below the mark,
 * above it when there's no room below, always fully on screen.
 */
export function popoverPosition(rect, w, hgt, vw, vh) {
  const left = Math.min(Math.max(GAP, rect.left), Math.max(GAP, vw - w - GAP));
  let top = rect.bottom + GAP;
  if (top + hgt > vh - GAP) top = Math.max(GAP, rect.top - hgt - GAP);
  return { left, top };
}

const CLOSE_ICON = ['M6 6l12 12', 'M18 6L6 18'];

export function createMarkPanel({ onDismiss }) {
  let current = null;
  const kind = h('span', { class: 'panel-kind' });
  const sentence = h('p', { class: 'panel-sentence' });
  const why = h('p', { class: 'panel-why' });
  const suggestion = h('p', { class: 'panel-suggestion' });
  const el = h(
    'div',
    {
      class: 'panel', role: 'dialog', 'aria-label': 'Mark', hidden: true,
    },
    h(
      'div',
      { class: 'panel-head' },
      kind,
      h('button', {
        type: 'button', class: 'icon-btn panel-close', 'aria-label': 'Close', onclick: () => hide(),
      }, icon(CLOSE_ICON, 18)),
    ),
    sentence,
    why,
    suggestion,
    h('div', { class: 'panel-actions' }, h('button', {
      type: 'button',
      class: 'btn',
      text: 'Dismiss',
      onclick: () => {
        const mark = current;
        hide();
        if (mark) onDismiss?.(mark);
      },
    })),
  );

  function hide() {
    current = null;
    el.hidden = true;
  }

  return {
    el,
    /** show(mark, rect, {sheet}) — sheet: bottom sheet (phone) instead of a popover. */
    show(mark, rect, { sheet = false } = {}) {
      current = mark;
      el.className = sheet ? 'panel sheet' : 'panel';
      kind.textContent = TYPE_LABELS[mark.type] || 'Note';
      const [before, flagged, after] = splitSentence(mark.sentence, mark.text);
      const parts = [before];
      if (flagged) parts.push(h('span', { class: `flag m-${mark.type}`, text: flagged }), after);
      sentence.replaceChildren(...parts.filter((p) => p !== ''));
      why.textContent = mark.why || '';
      suggestion.textContent = mark.suggestion ? `Try: ${mark.suggestion}` : '';
      suggestion.hidden = !mark.suggestion;
      el.style.left = '';
      el.style.top = '';
      el.hidden = false;
      if (!sheet && rect) {
        const win = el.ownerDocument.defaultView;
        const box = el.getBoundingClientRect();
        const pos = popoverPosition(rect, box.width, box.height, win.innerWidth, win.innerHeight);
        el.style.left = `${pos.left}px`;
        el.style.top = `${pos.top}px`;
      }
    },
    hide,
    isOpen: () => !el.hidden,
  };
}
