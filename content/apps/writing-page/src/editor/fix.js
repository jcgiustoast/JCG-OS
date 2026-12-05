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
