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
