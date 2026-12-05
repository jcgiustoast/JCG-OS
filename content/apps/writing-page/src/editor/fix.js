// "Use this": swap a mark's text for its ready fix. The only path by which a mark changes his
// text, and only when he clicks. Pure: builds a transaction, never dispatches it.
import { TextSelection } from 'prosemirror-state';
import { markKey, planFix } from '../analysis/rules.js';
import { normalize } from '../analysis/text.js';
import { marksKey, textOf } from './marksPlugin.js';

/**
 * Doc ranges currently drawn for this mark, best match first (the one under `near`, if given).
 * If he tapped a mark just before the marks were redrawn (its sentence text has since been
 * re-read, so its key moved), the same-type mark under his tap stands in for it.
 */
function rangesFor(state, mark, near) {
  const set = marksKey.getState(state);
  if (!set) return [];
  const key = markKey(mark);
  let hits = set.find(undefined, undefined, (spec) => spec.key === key);
  if (!hits.length && near != null) {
    hits = set.find(near, near, (spec) => spec.key?.startsWith(`${mark.type}|`))
      .filter((d) => d.from <= near && near <= d.to);
  }
  const score = (d) => {
    if (near != null && d.from <= near && near <= d.to) return 0;
    const $from = state.doc.resolve(d.from);
    return d.from - $from.start() === mark.start ? 1 : 2;
  };
  return hits.map((d) => ({ d, s: score(d) })).sort((a, b) => a.s - b.s || a.d.from - b.d.from).map((x) => x.d);
}

const SETTLE_MS = 50; // after compositionend, ProseMirror reads the keyboard's last word in ~20 ms
const MAX_WAITS = 10;

/**
 * Apply mark.fix on `view` (an EditorView), never while the phone keyboard is composing a word.
 * Not composing: applies now and returns true/false. Composing: blurs the page so the keyboard
 * commits its word, waits until that is read in, re-checks the words under the mark, then applies
 * (or does nothing if they changed); returns 'pending' and calls done(applied) at the end.
 * `dispatch(tr)` sends a built transaction (the editor adds the undo-step boundaries).
 * `near` is the tapped position, or a function giving it: the editor passes one that it maps
 * through every change made while waiting, so the tapped copy of a repeated word stays the one.
 */
export function applyFixSettled(view, mark, near, {
  dispatch, done, later = (fn, ms) => setTimeout(fn, ms),
}) {
  const run = () => {
    const tr = fixTransaction(view.state, mark, typeof near === 'function' ? near() : near);
    if (tr) dispatch(tr);
    return Boolean(tr);
  };
  if (!view.composing) return run();
  view.dom.blur();
  let waits = 0;
  const check = () => {
    if (view.isDestroyed) return done?.(false);
    if (view.composing) {
      if (++waits > MAX_WAITS) return done?.(false); // still mid-word: leave his text alone
      return later(check, SETTLE_MS);
    }
    return done?.(run());
  };
  later(check, SETTLE_MS);
  return 'pending';
}

/**
 * The transaction that applies mark.fix, or null when there is nothing to do: no fix, the mark
 * isn't drawn, or the text under it is no longer mark.text. All edits sit in this one
 * transaction, so a single undo takes them back. The cursor lands right after the new text.
 */
export function fixTransaction(state, mark, near) {
  if (!mark || typeof mark.fix !== 'string') return null;
  const [range] = rangesFor(state, mark, near);
  if (!range) return null;
  const $from = state.doc.resolve(range.from);
  const block = $from.parent;
  if (!block.isTextblock || range.to > $from.end()) return null;
  const base = $from.start();
  const text = textOf(block);
  const start = range.from - base;
  const end = range.to - base;
  if (normalize(text.slice(start, end)) !== mark.text) return null;
  const { edits, caret } = planFix(text, start, end, mark.fix);
  let tr = state.tr;
  for (const e of edits) {
    tr = e.insert === '' ? tr.delete(base + e.start, base + e.end) : tr.insertText(e.insert, base + e.start, base + e.end);
  }
  return tr.setSelection(TextSelection.create(tr.doc, base + caret)).scrollIntoView();
}
