// Edit-mode marks drawn as ProseMirror decorations: they paint over the text and never
// change the document, so the cursor and the phone keyboard's autocorrect are left alone.
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { findMarks, markKey } from '../analysis/rules.js';
import { anchorVoiceMarks } from '../voice/voiceCheck.js';

export const marksKey = new PluginKey('marks');

const DELAY_MS = 150;

/** Text of one textblock; every inline leaf (line break) counts as one char, so offsets = positions. */
export const textOf = (block) => block.textBetween(0, block.content.size, undefined, '\n');

/** Visit each textblock with the doc position of its first character. */
function eachTextblock(doc, fn) {
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    fn(node, pos + 1);
    return false;
  });
}

/** One string per textblock, in document order. */
export function blockTexts(doc) {
  const out = [];
  eachTextblock(doc, (block) => out.push(textOf(block)));
  return out;
}

function safely(fn) {
  try {
    return fn() ?? [];
  } catch {
    return []; // one bad block never breaks the editor
  }
}

/** A mark's offsets cut to [0, length] of its block; null when nothing is left to draw. */
export function clampMark(mark, length) {
  const start = Math.max(0, Math.min(Number(mark.start), length));
  const end = Math.min(Number(mark.end), length);
  return end > start ? { start, end } : null; // NaN compares false: dropped
}

/** Voice marks anchored one at a time, so one malformed mark can't drop the others. */
function anchorEach(voiceMarks, text) {
  const seen = new Set();
  const out = [];
  for (const vm of voiceMarks) {
    for (const mark of safely(() => anchorVoiceMarks([vm], text))) {
      const at = `${mark.start}:${mark.end}`;
      if (seen.has(at)) continue;
      seen.add(at);
      out.push(mark);
    }
  }
  return out;
}

/**
 * Marks to draw, as doc ranges. Pure: [] in write mode. `cache` (optional Map, block text ->
 * rule marks) lets unchanged blocks skip findMarks; it is pruned to the blocks still present.
 */
export function computeDecorations(doc, { mode, dismissed = [], voiceMarks = [], cache } = {}) {
  if (mode !== 'edit') return [];
  const hidden = new Set(dismissed);
  const used = new Set();
  const out = [];
  eachTextblock(doc, (block, start) => {
    const text = textOf(block);
    if (!text.trim()) return;
    used.add(text);
    let rule = cache?.get(text);
    if (!rule) {
      rule = safely(() => findMarks(text));
      cache?.set(text, rule);
    }
    const voice = Array.isArray(voiceMarks) && voiceMarks.length ? anchorEach(voiceMarks, text) : [];
    for (const mark of [...rule, ...voice]) {
      const span = clampMark(mark, text.length);
      if (!span || hidden.has(markKey(mark))) continue;
      out.push({ from: start + span.start, to: start + span.end, mark });
    }
  });
  if (cache) for (const key of [...cache.keys()]) if (!used.has(key)) cache.delete(key);
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

/**
 * Spec values are all strings/booleans, so an unchanged mark compares equal on the next run and
 * ProseMirror leaves its span in the DOM untouched. Edges are exclusive: typing next to a mark
 * never stretches it.
 */
export function buildDecorationSet(doc, items) {
  return DecorationSet.create(doc, items.map(({ from, to, mark }) => {
    const key = markKey(mark);
    return Decoration.inline(
      from, to,
      { class: `m-${mark.type}`, 'data-key': key },
      { key, inclusiveStart: false, inclusiveEnd: false },
    );
  }));
}

/** The narrowest mark under a click position (marks can overlap, e.g. filler inside passive). */
function markAt(set, pos) {
  const hits = set.find(pos, pos).filter((d) => d.from <= pos && pos <= d.to);
  hits.sort((a, b) => (a.to - a.from) - (b.to - b.from));
  return hits[0];
}

/**
 * The marks plugin. getOptions() -> {mode, dismissed, voiceMarks}; onMarks(list) gets the marks
 * drawn after every run (for the counts strip). Analysis re-runs 150 ms
 * after typing stops, and never while the keyboard is composing a word; between runs the
 * existing marks just move with the text. Call refresh() after the options change.
 */
export function createMarksPlugin({
  getOptions, onMarkClick, onMarks, delay = DELAY_MS,
}) {
  const cache = new Map();
  let byKey = new Map();
  let view = null;
  let timer = null;
  let clicked = null; // {key, pos} of the last mark he tapped

  function compute(doc) {
    const items = computeDecorations(doc, { ...getOptions(), cache });
    byKey = new Map(items.map((d) => [markKey(d.mark), d.mark]));
    try { onMarks?.(items.map((d) => d.mark)); } catch { /* a broken listener never stops the marks */ }
    return buildDecorationSet(doc, items);
  }

  function refresh() {
    clearTimeout(timer);
    timer = null;
    if (!view) return;
    if (view.composing) {
      schedule(); // keyboard mid-word: look again later (compositionend also reschedules)
      return;
    }
    const next = compute(view.state.doc);
    if (next === DecorationSet.empty && marksKey.getState(view.state) === DecorationSet.empty) return;
    view.dispatch(view.state.tr.setMeta(marksKey, next).setMeta('addToHistory', false));
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
  }

  const plugin = new Plugin({
    key: marksKey,
    state: {
      init: (_, state) => compute(state.doc),
      apply(tr, set) {
        const next = tr.getMeta(marksKey);
        if (next) return next;
        return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
      },
    },
    props: {
      decorations: (state) => marksKey.getState(state),
      handleClick(editorView, pos, event) {
        const span = event.target?.closest?.('[data-key]');
        if (!span || !editorView.dom.contains(span) || !onMarkClick) return false;
        const deco = markAt(marksKey.getState(editorView.state), pos);
        const mark = byKey.get(deco ? deco.spec.key : span.getAttribute('data-key'));
        if (!mark) return false;
        clicked = { key: markKey(mark), pos };
        onMarkClick(mark, span.getBoundingClientRect());
        return false; // the cursor still goes where he tapped
      },
    },
    view(editorView) {
      view = editorView;
      const onCompositionEnd = () => schedule();
      editorView.dom.addEventListener('compositionend', onCompositionEnd);
      return {
        update(v, prev) {
          if (v.state.doc !== prev.doc) schedule();
        },
        destroy() {
          clearTimeout(timer);
          editorView.dom.removeEventListener('compositionend', onCompositionEnd);
          view = null;
        },
      };
    },
  });

  /** Where he tapped this mark, so "Use this" picks that copy when the same words repeat. */
  const clickedAt = (mark) => (clicked && mark && clicked.key === markKey(mark) ? clicked.pos : null);

  return { plugin, refresh, clickedAt };
}
