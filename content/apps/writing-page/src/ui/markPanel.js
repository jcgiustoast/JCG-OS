// The mark panel: his sentence, why it's flagged, a suggestion, Dismiss, and "Use this" when the
// mark has a ready fix (the only way a mark changes his text: his click). A popover beside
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

/**
 * The suggestion line, said once. Rule suggestions are already instructions ('Try "use".',
 * 'Cut "really".'), so they stand alone; a voice suggestion is plain replacement text, so it
 * gets "Try: " in front (unless it already starts with "Try").
 */
export function suggestionText(mark) {
  const s = String(mark?.suggestion ?? '').trim();
  if (!s) return '';
  if (mark.type !== 'voice' || /^try\b/i.test(s)) return s;
  return `Try: ${s}`;
}

/** The apply button's label: "Cut it" for a filler word, "Use this" for other fixes, null for none. */
export function fixLabel(mark) {
  if (typeof mark?.fix !== 'string') return null;
  return mark.type === 'filler' ? 'Cut it' : 'Use this';
}

const CLOSE_ICON = ['M6 6l12 12', 'M18 6L6 18'];
const keepFocus = (event) => event.preventDefault(); // the page keeps the cursor (and phone keyboard)

export function createMarkPanel({ onDismiss, onApply }) {
  let current = null;
  const kind = h('span', { class: 'panel-kind' });
  const sentence = h('p', { class: 'panel-sentence' });
  const why = h('p', { class: 'panel-why' });
  const suggestion = h('p', { class: 'panel-suggestion' });
  const apply = h('button', {
    type: 'button',
    class: 'btn primary panel-apply',
    hidden: true,
    onpointerdown: keepFocus,
    onmousedown: keepFocus,
    onclick: () => {
      const mark = current;
      hide();
      if (mark) onApply?.(mark);
    },
  });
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
    }), apply),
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
      suggestion.textContent = suggestionText(mark);
      suggestion.hidden = !mark.suggestion;
      const label = onApply ? fixLabel(mark) : null;
      apply.textContent = label || '';
      apply.hidden = !label;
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
