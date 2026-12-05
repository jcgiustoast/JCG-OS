import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { DOMParser } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { schema } from '../src/editor/schema.js';
import {
  computeDecorations, blockTexts, createMarksPlugin, buildDecorationSet, marksKey, clampMark,
} from '../src/editor/marksPlugin.js';
import { createEditor, placeholderPlugin, PLACEHOLDER } from '../src/editor/editor.js';
import { findMarks, markKey } from '../src/analysis/rules.js';
import { fixTransaction, applyFixSettled } from '../src/editor/fix.js';
import { history, undo } from 'prosemirror-history';

const p = (...content) => schema.node('paragraph', null, content);
const t = (s) => schema.text(s);
const docOf = (...blocks) => schema.node('doc', null, blocks);
const EDIT = { mode: 'edit', dismissed: [], voiceMarks: [] };

test('schema has only the agreed nodes and marks', () => {
  assert.deepEqual(Object.keys(schema.nodes).sort(), [
    'bullet_list', 'doc', 'hard_break', 'heading', 'list_item', 'ordered_list', 'paragraph', 'text',
  ]);
  assert.deepEqual(Object.keys(schema.marks).sort(), ['em', 'strong']);
});

test('computeDecorations is empty in write mode', () => {
  const doc = docOf(p(t('We really need this.')));
  assert.deepEqual(computeDecorations(doc, { ...EDIT, mode: 'write' }), []);
});

test('edit mode finds the filler word at the right doc positions', () => {
  const doc = docOf(p(t('We really need this.')));
  const found = computeDecorations(doc, EDIT);
  const filler = found.find((d) => d.mark.type === 'filler');
  assert.ok(filler, 'filler mark found');
  const offset = 'We really need this.'.indexOf('really');
  assert.equal(filler.from, 1 + offset);
  assert.equal(filler.to, 1 + offset + 'really'.length);
  assert.equal(doc.textBetween(filler.from, filler.to), 'really');
});

test('a dismissed key removes that mark only', () => {
  const doc = docOf(p(t('We really need this.')));
  const filler = computeDecorations(doc, EDIT).find((d) => d.mark.type === 'filler');
  const after = computeDecorations(doc, { ...EDIT, dismissed: [markKey(filler.mark)] });
  assert.equal(after.some((d) => d.mark.type === 'filler'), false);
});

test('positions map exactly in later blocks, headings, lists and after a hard break', () => {
  const doc = docOf(
    schema.node('heading', { level: 1 }, [t('Title')]),
    schema.node('bullet_list', null, [schema.node('list_item', null, [p(t('We just go.'))])]),
    p(t('Line one'), schema.node('hard_break'), t('We really go.')),
  );
  const found = computeDecorations(doc, EDIT).filter((d) => d.mark.type === 'filler');
  const words = found.map((d) => doc.textBetween(d.from, d.to));
  assert.deepEqual(words, ['just', 'really']);
});

test('blockTexts returns one string per textblock, hard break as a newline', () => {
  const doc = docOf(
    schema.node('heading', { level: 2 }, [t('Head')]),
    p(t('a'), schema.node('hard_break'), t('b')),
    p(),
  );
  assert.deepEqual(blockTexts(doc), ['Head', 'a\nb', '']);
});

test('voice marks are anchored as voice decorations', () => {
  const doc = docOf(p(t('We really need this.')));
  const voiceMarks = [{ sentence: 'We really need this.', phrase: 'need this', why: 'w', suggestion: 's' }];
  const voice = computeDecorations(doc, { ...EDIT, voiceMarks }).find((d) => d.mark.type === 'voice');
  assert.ok(voice);
  assert.equal(doc.textBetween(voice.from, voice.to), 'need this');
});

test('one broken block never breaks the rest', () => {
  const doc = docOf(p(t('We really need this.')));
  const found = computeDecorations(doc, { ...EDIT, voiceMarks: [null] });
  assert.ok(found.some((d) => d.mark.type === 'filler'));
});

test('the cache is reused for unchanged blocks and pruned for gone ones', () => {
  const cache = new Map();
  const doc = docOf(p(t('We really need this.')), p(t('Just go.')));
  const first = computeDecorations(doc, { ...EDIT, cache });
  assert.equal(cache.size, 2);
  const second = computeDecorations(doc, { ...EDIT, cache });
  assert.equal(first[0].mark, second[0].mark, 'same mark object from cache');
  computeDecorations(docOf(p(t('We really need this.'))), { ...EDIT, cache });
  assert.deepEqual([...cache.keys()], ['We really need this.']);
});

test('overlapping marks become overlapping decorations without error', () => {
  const doc = docOf(p(t('The plan was really executed by the team.')));
  const items = computeDecorations(doc, EDIT);
  assert.ok(items.some((a, i) => items.some((b, j) => i !== j && a.from < b.to && b.from < a.to)), 'some marks overlap');
  const set = buildDecorationSet(doc, items);
  assert.equal(set.find().length, items.length);
});

function randomText(rand, n) {
  const chars = 'abc really just very , . — ';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(rand() * chars.length)];
  return s;
}

function seeded(seed) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

test('decorations never change doc text', () => {
  const rand = seeded(42);
  const { plugin } = createMarksPlugin({ getOptions: () => EDIT });
  let state = EditorState.create({ schema, plugins: [plugin] });
  let expected = '';
  for (let i = 0; i < 20; i++) {
    const insert = randomText(rand, 1 + Math.floor(rand() * 8));
    const offset = Math.floor(rand() * (expected.length + 1));
    state = state.apply(state.tr.insertText(insert, 1 + offset));
    expected = expected.slice(0, offset) + insert + expected.slice(offset);
    if (i % 3 === 0) {
      // a refresh, as the debounced run would do
      const set = buildDecorationSet(state.doc, computeDecorations(state.doc, EDIT));
      state = state.apply(state.tr.setMeta(marksKey, set));
    }
    assert.equal(state.doc.textContent, expected);
    for (const d of marksKey.getState(state).find()) {
      assert.ok(d.from >= 1 && d.to <= state.doc.content.size - 1 && d.from < d.to);
    }
  }
  assert.ok(marksKey.getState(state).find().length > 0, 'marks were drawn along the way');
});

test('typing at a mark edge does not stretch the mark', () => {
  const { plugin } = createMarksPlugin({ getOptions: () => EDIT });
  const doc = docOf(p(t('We really need this.')));
  let state = EditorState.create({ doc, plugins: [plugin] });
  const before = marksKey.getState(state).find().find((d) => d.spec.key.startsWith('filler|'));
  state = state.apply(state.tr.insertText('X', before.to));
  state = state.apply(state.tr.insertText('Y', before.from));
  const after = marksKey.getState(state).find().find((d) => d.spec.key.startsWith('filler|'));
  assert.equal(state.doc.textBetween(after.from, after.to), 'really');
  assert.equal(state.doc.textContent, 'We YreallyX need this.');
});

test('decorations carry the m-<type> class and data-key', () => {
  const doc = docOf(p(t('We really need this.')));
  const items = computeDecorations(doc, EDIT);
  const set = buildDecorationSet(doc, items);
  const deco = set.find().find((d) => d.spec.key.startsWith('filler|'));
  assert.equal(deco.type.attrs.class, 'm-filler');
  assert.equal(deco.type.attrs['data-key'], markKey(findMarks('We really need this.').find((m) => m.type === 'filler')));
  assert.equal(deco.spec.inclusiveStart, false);
  assert.equal(deco.spec.inclusiveEnd, false);
});

test('write mode plugin state has no decorations', () => {
  const { plugin } = createMarksPlugin({ getOptions: () => ({ ...EDIT, mode: 'write' }) });
  const state = EditorState.create({ doc: docOf(p(t('We really need this.'))), plugins: [plugin] });
  assert.equal(marksKey.getState(state).find().length, 0);
});

test('placeholder shows only on a single empty paragraph', () => {
  const plugin = placeholderPlugin();
  const empty = EditorState.create({ schema, plugins: [plugin] });
  const decos = plugin.props.decorations(empty).find();
  assert.equal(decos.length, 1);
  assert.equal(decos[0].type.attrs['data-placeholder'], PLACEHOLDER);
  const full = EditorState.create({ doc: docOf(p(t('x'))), plugins: [plugin] });
  assert.equal(plugin.props.decorations(full), null);
});

test('analysis waits 150 ms after typing and never runs mid-composition', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const { plugin } = createMarksPlugin({ getOptions: () => { runs += 1; return EDIT; } });
  const listeners = {};
  const fake = {
    state: EditorState.create({ doc: docOf(p(t('We go.'))), plugins: [plugin] }),
    composing: false,
    dom: { addEventListener: (name, fn) => { listeners[name] = fn; }, removeEventListener() {} },
    dispatch(tr) { fake.state = fake.state.apply(tr); },
  };
  const pluginView = plugin.spec.view(fake);
  const type = (s) => {
    const prev = fake.state;
    fake.dispatch(prev.tr.insertText(s, prev.doc.content.size - 1));
    pluginView.update(fake, prev);
  };
  runs = 0;
  type(' really');
  ctx.mock.timers.tick(100);
  type('!');
  ctx.mock.timers.tick(100);
  assert.equal(runs, 0, 'still typing: no run yet');
  ctx.mock.timers.tick(50);
  assert.equal(runs, 1);
  assert.ok(marksKey.getState(fake.state).find().some((d) => d.spec.key.startsWith('filler|')));

  fake.composing = true;
  type(' just');
  ctx.mock.timers.tick(1000);
  assert.equal(runs, 1, 'no run while the keyboard is composing');
  fake.composing = false;
  listeners.compositionend();
  ctx.mock.timers.tick(150);
  assert.equal(runs, 2);
  pluginView.destroy();
});

/** linkedom plus a do-nothing selection: enough DOM for an EditorView in Node. */
function withDom(fn) {
  const { window, document } = parseHTML('<html><body><div id="m"></div></body></html>');
  const sel = {
    rangeCount: 0, anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0,
    removeAllRanges() {}, addRange() {}, collapse() {}, extend() {}, getRangeAt: () => null,
  };
  document.getSelection = () => sel;
  window.getSelection = () => sel;
  const saved = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document });
  try {
    return fn(document.getElementById('m'));
  } finally {
    Object.assign(globalThis, saved);
  }
}

const DRAFT = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We really need this.' }] }] };

test('editor: edit mode draws mark spans, write mode none', () => withDom((mount) => {
  const ed = createEditor(mount, { doc: DRAFT, mode: 'edit' });
  const span = mount.querySelector('span.m-filler');
  assert.ok(span);
  assert.equal(span.textContent, 'really');
  assert.equal(span.getAttribute('data-key'), 'filler|We really need this.|really');
  ed.setMode('write');
  assert.equal(mount.querySelector('[data-key]'), null);
  ed.setMode('edit');
  ed.setDismissed(['filler|We really need this.|really']);
  assert.equal(mount.querySelector('span.m-filler'), null);
  ed.destroy();
}));

test('editor: exec commands change the doc and report it', () => withDom((mount) => {
  const changes = [];
  const ed = createEditor(mount, { doc: DRAFT, onChange: (json) => changes.push(json) });
  ed.exec('h2');
  assert.equal(ed.getDoc().content[0].type, 'heading');
  assert.equal(ed.getDoc().content[0].attrs.level, 2);
  ed.exec('h2');
  assert.equal(ed.getDoc().content[0].type, 'paragraph');
  ed.exec('bullet');
  assert.equal(ed.getDoc().content[0].type, 'bullet_list');
  ed.exec('ordered');
  assert.equal(ed.getDoc().content[0].type, 'ordered_list');
  ed.exec('undo');
  assert.equal(ed.getDoc().content[0].type, 'bullet_list');
  assert.equal(changes.length, 5);
  assert.equal(changes.at(-1).content[0].type, 'bullet_list');
  assert.deepEqual(ed.plainBlocks(), ['We really need this.']);
  assert.equal(ed.exec('nope'), false);
  ed.destroy();
}));

test('editor: an empty draft shows the placeholder without putting text in the doc', () => withDom((mount) => {
  const ed = createEditor(mount, {});
  const p0 = mount.querySelector('p.is-placeholder');
  assert.ok(p0);
  assert.equal(p0.getAttribute('data-placeholder'), PLACEHOLDER);
  assert.equal(ed.plainBlocks().join(''), '');
  ed.destroy();
}));

test('paste of foreign HTML keeps only schema nodes', () => {
  const { document } = parseHTML('<html><body><div id="r"><table><tr><td>Hi</td></tr></table><h4>x</h4><img src="a.png"></div></body></html>');
  const doc = DOMParser.fromSchema(schema).parse(document.getElementById('r'));
  const blocks = [];
  doc.forEach((node) => blocks.push([node.type.name, node.textContent]));
  assert.deepEqual(blocks, [['paragraph', 'Hi'], ['paragraph', 'x']]);
});

test('one malformed voice mark does not drop the others', () => {
  const doc = docOf(p(t('We really need this.')));
  const good = { sentence: 'We really need this.', phrase: 'need this', why: 'w', suggestion: 's' };
  for (const bad of [null, { sentence: 5 }, { sentence: 'We really need this.', phrase: {} }]) {
    const voice = computeDecorations(doc, { ...EDIT, voiceMarks: [bad, good] }).filter((d) => d.mark.type === 'voice');
    assert.equal(voice.length, 1, `kept the good mark next to ${JSON.stringify(bad)}`);
    assert.equal(doc.textBetween(voice[0].from, voice[0].to), 'need this');
  }
});

test('the same voice mark twice is drawn once', () => {
  const doc = docOf(p(t('We really need this.')));
  const vm = { sentence: 'We really need this.', phrase: 'need this', why: 'w', suggestion: 's' };
  const voice = computeDecorations(doc, { ...EDIT, voiceMarks: [vm, { ...vm }] }).filter((d) => d.mark.type === 'voice');
  assert.equal(voice.length, 1);
});

test('clampMark keeps offsets inside the block', () => {
  assert.deepEqual(clampMark({ start: 2, end: 50 }, 10), { start: 2, end: 10 });
  assert.deepEqual(clampMark({ start: -3, end: 4 }, 10), { start: 0, end: 4 });
  assert.equal(clampMark({ start: 12, end: 20 }, 10), null);
  assert.equal(clampMark({ start: 4, end: 4 }, 10), null);
  assert.equal(clampMark({ start: 'x', end: 4 }, 10), null);
});

test('editor: saved heading levels outside 1–3 open clamped', () => withDom((mount) => {
  const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 5 }, content: [{ type: 'text', text: 'Deep' }] },
      { type: 'bullet_list', content: [{ type: 'list_item', content: [para('Item'), { type: 'heading', attrs: { level: 9 }, content: [{ type: 'text', text: 'In list' }] }] }] },
      { type: 'heading', attrs: { level: 0 }, content: [{ type: 'text', text: 'Zero' }] },
    ],
  };
  const ed = createEditor(mount, { doc });
  const out = ed.getDoc();
  assert.equal(out.content[0].attrs.level, 3);
  assert.equal(out.content[1].content[0].content[1].attrs.level, 3);
  assert.equal(out.content[2].attrs.level, 1);
  assert.equal(doc.content[0].attrs.level, 5, "the caller's object is not changed");
  assert.equal(mount.querySelector('h5'), null);
  ed.destroy();
}));

test('editor: onMarks reports the drawn marks, none in write mode', () => withDom((mount) => {
  const seen = [];
  const ed = createEditor(mount, { doc: DRAFT, mode: 'edit', onMarks: (list) => seen.push(list.map((m) => m.type)) });
  assert.ok(seen.at(-1).includes('filler'));
  ed.setDismissed(['filler|We really need this.|really']);
  assert.equal(seen.at(-1).includes('filler'), false);
  ed.setMode('write');
  assert.deepEqual(seen.at(-1), []);
  ed.destroy();
}));

// ---- "Use this": applying a mark's ready fix ----

function fixState(doc, { voiceMarks = [] } = {}) {
  const { plugin } = createMarksPlugin({ getOptions: () => ({ ...EDIT, voiceMarks }) });
  return EditorState.create({ doc, plugins: [history(), plugin] });
}
const drawn = (state, type) => marksKey.getState(state).find().filter((d) => d.spec.key.startsWith(`${type}|`));
const markOf = (state, type, i = 0) => findMarks(
  state.doc.resolve(drawn(state, type)[i].from).parent.textContent,
).find((m) => m.type === type);
const texts = (state) => blockTexts(state.doc);

test('fixTransaction swaps only the marked words and keeps the rest of the doc', () => {
  const doc = docOf(p(t('First block stays.')), p(t('We '), schema.text('utilize', [schema.marks.strong.create()]), t(' this.')));
  let state = fixState(doc);
  const tr = fixTransaction(state, markOf(state, 'fancy'));
  state = state.apply(tr);
  assert.deepEqual(texts(state), ['First block stays.', 'We use this.']);
  const used = state.doc.child(1).child(1);
  assert.equal(used.text, 'use');
  assert.ok(schema.marks.strong.isInSet(used.marks), 'the bold stays on the new word');
  assert.equal(state.selection.from, state.doc.child(0).nodeSize + 1 + 'We use'.length, 'cursor right after the new word');
});

test('fixTransaction: a cut, with its capital, is one undo step', () => {
  let state = fixState(docOf(p(t('Go now. Really we need this.'))));
  state = state.apply(fixTransaction(state, markOf(state, 'filler')));
  assert.deepEqual(texts(state), ['Go now. We need this.']);
  undo(state, (tr) => { state = state.apply(tr); });
  assert.deepEqual(texts(state), ['Go now. Really we need this.']);
});

test('fixTransaction is a no-op when the words under the mark changed', () => {
  let state = fixState(docOf(p(t('We utilize this.'))));
  const mark = markOf(state, 'fancy');
  const deco = drawn(state, 'fancy')[0];
  state = state.apply(state.tr.insertText('X', deco.from + 2)); // "utXilize": the old mark still drawn
  assert.equal(drawn(state, 'fancy').length, 1);
  assert.equal(fixTransaction(state, mark), null);
  assert.equal(fixTransaction(state, { ...mark, fix: null }), null);
  assert.equal(fixTransaction(state, null), null);
});

test('fixTransaction picks the copy he tapped when the same words repeat', () => {
  const state = fixState(docOf(p(t('We utilize it and utilize it.'))));
  const [, second] = drawn(state, 'fancy');
  const mark = markOf(state, 'fancy');
  const next = state.apply(fixTransaction(state, mark, second.from + 1));
  assert.deepEqual(texts(next), ['We utilize it and use it.']);
  const first = state.apply(fixTransaction(state, mark));
  assert.deepEqual(texts(first), ['We use it and utilize it.'], 'without a tap, the mark\'s own offset wins');
});

test('fixTransaction: a mark tapped just before the redraw still applies at the tap', () => {
  const state = fixState(docOf(p(t('We really need this.'))));
  const stale = { ...markOf(state, 'filler'), sentence: 'We really need that.' }; // key from the old text
  const deco = drawn(state, 'filler')[0];
  assert.equal(fixTransaction(state, stale), null, 'no tap, no stand-in');
  const next = state.apply(fixTransaction(state, stale, deco.from + 1));
  assert.deepEqual(texts(next), ['We need this.']);
});

/** A stand-in EditorView: real state, a `composing` flag we flip, timers we run by hand. */
function composingView(text) {
  const queue = [];
  const view = {
    state: fixState(docOf(p(t(text)))),
    composing: true,
    isDestroyed: false,
    blurred: 0,
    dom: { blur: () => { view.blurred += 1; } },
  };
  const opts = {
    dispatch: (tr) => { view.state = view.state.apply(tr); },
    done: (ok) => { view.result = ok; },
    later: (fn) => queue.push(fn),
  };
  const tick = () => queue.shift()?.();
  return { view, opts, tick };
}

test('applyFixSettled never changes text while the keyboard is composing', () => {
  const { view, opts, tick } = composingView('We utilize this.');
  const mark = markOf(view.state, 'fancy');
  assert.equal(applyFixSettled(view, mark, null, opts), 'pending');
  assert.equal(view.blurred, 1, 'the page lets go so the keyboard commits its word');
  assert.deepEqual(texts(view.state), ['We utilize this.'], 'nothing yet');
  tick(); // still composing: waits again
  assert.deepEqual(texts(view.state), ['We utilize this.']);
  view.composing = false;
  tick();
  assert.deepEqual(texts(view.state), ['We use this.']);
  assert.equal(view.result, true);
});

test('applyFixSettled does nothing if the committed word changed the marked text', () => {
  const { view, opts, tick } = composingView('We utilize this.');
  const mark = markOf(view.state, 'fancy');
  const deco = drawn(view.state, 'fancy')[0];
  applyFixSettled(view, mark, null, opts);
  view.state = view.state.apply(view.state.tr.insertText('s', deco.to - 1, deco.to)); // keyboard committed "utilizs"
  view.composing = false;
  tick();
  assert.deepEqual(texts(view.state), ['We utilizs this.']);
  assert.equal(view.result, false);
});

test('applyFixSettled reads the tapped position late, so a mapped tap still picks the tapped copy', () => {
  const { view, opts, tick } = composingView('We utilize it and utilize it.');
  const mark = markOf(view.state, 'fancy');
  const spot = { pos: drawn(view.state, 'fancy')[1].from + 1 }; // he tapped the second one
  const track = (tr) => { spot.pos = tr.mapping.map(spot.pos); view.state = view.state.apply(tr); };
  applyFixSettled(view, mark, () => spot.pos, opts);
  track(view.state.tr.insertText('Hi. ', 1)); // the keyboard's word lands before both copies
  view.composing = false;
  tick();
  assert.deepEqual(texts(view.state), ['Hi. We utilize it and use it.']);
});

test('applyFixSettled gives up, unchanged, if the keyboard never finishes', () => {
  const { view, opts, tick } = composingView('We utilize this.');
  applyFixSettled(view, markOf(view.state, 'fancy'), null, opts);
  for (let i = 0; i < 20; i++) tick();
  assert.deepEqual(texts(view.state), ['We utilize this.']);
  assert.equal(view.result, false);
});

test('fixTransaction applies an anchored voice fix', () => {
  const voiceMarks = [{
    sentence: 'It is fast, not slow.', phrase: 'not slow', why: 'w', suggestion: 'Try: "and cheap"', v: 2,
  }];
  const state = fixState(docOf(p(t('It is fast, not slow.'))), { voiceMarks });
  const deco = drawn(state, 'voice')[0];
  const mark = computeDecorations(state.doc, { ...EDIT, voiceMarks }).find((d) => d.mark.type === 'voice').mark;
  assert.equal(mark.fix, 'and cheap');
  const next = state.apply(fixTransaction(state, mark, deco.from));
  assert.deepEqual(texts(next), ['It is fast, and cheap.']);
});

test('editor: applyFix changes the text once, saves through onChange, and one undo restores it', () => withDom((mount) => {
  const changes = [];
  let marks = [];
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We really need to utilize this.' }] }] };
  const ed = createEditor(mount, {
    doc, mode: 'edit', onChange: (json) => changes.push(json), onMarks: (list) => { marks = list; },
  });
  const fancy = marks.find((m) => m.type === 'fancy');
  const filler = marks.find((m) => m.type === 'filler');
  assert.equal(ed.applyFix(fancy), true);
  assert.deepEqual(ed.plainBlocks(), ['We really need to use this.']);
  assert.equal(changes.length, 1);
  ed.exec('undo');
  assert.deepEqual(ed.plainBlocks(), ['We really need to utilize this.']);
  assert.equal(ed.applyFix(filler), true);
  assert.deepEqual(ed.plainBlocks(), ['We need to utilize this.']);
  ed.exec('undo');
  assert.deepEqual(ed.plainBlocks(), ['We really need to utilize this.']);
  assert.equal(ed.applyFix({ ...filler, fix: null }), false, 'no fix, no change');
  ed.setMode('write');
  assert.equal(ed.applyFix(filler), false, 'write mode draws no marks, so nothing to apply');
  assert.deepEqual(ed.plainBlocks(), ['We really need to utilize this.']);
  ed.destroy();
}));
