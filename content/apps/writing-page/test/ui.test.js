import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  countItems, countsText, gradeOf, openDraftChange, syncStatusText, voiceMessage, snapshotHasNews, startApp,
} from '../src/ui/app.js';
import { timeAgo, daysLeft, daysLeftText } from '../src/ui/sidebar.js';
import {
  splitSentence, popoverPosition, fixLabel, createMarkPanel, suggestionText,
} from '../src/ui/markPanel.js';
import { readFileSync } from 'node:fs';
import { keyboardOffset, FORMAT_BUTTONS, watchWidth } from '../src/ui/toolbar.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('counts text lists non-zero types in order, with plurals', () => {
  const marks = [
    { type: 'filler' }, { type: 'hard' }, { type: 'filler' }, { type: 'hard' }, { type: 'hard' },
    { type: 'veryHard' }, { type: 'dash' }, { type: 'dash' }, { type: 'triplet' },
  ];
  assert.equal(countsText(marks), '3 hard · 1 very hard · 2 filler · 2 dashes · 1 list of three');
  assert.deepEqual(countItems([]), []);
  assert.equal(countsText([{ type: 'bogus' }, { type: 'voice' }]), '1 voice');
});

test('grade shows a dash and no label for too little text', () => {
  assert.deepEqual(gradeOf([]), { grade: null, text: '–', label: '' });
  assert.deepEqual(gradeOf(['Hello']), { grade: null, text: '–', label: '' });
  const g = gradeOf(['We go to the shop.', 'It is fun.']);
  assert.equal(typeof g.grade, 'number');
  assert.equal(g.text, String(g.grade));
  assert.equal(g.label, 'Good');
});

test('openDraftChange tells own saves, metadata moves and replaced text apart', () => {
  const docA = { type: 'doc', content: [{ type: 'paragraph' }] };
  const docB = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 } }] };
  const stored = (updatedAt, doc, deletedAt = null) => ({ updatedAt, doc, deletedAt });
  assert.equal(openDraftChange(5, null, docA), 'gone');
  assert.equal(openDraftChange(5, stored(6, docA, 123), docA), 'gone');
  assert.equal(openDraftChange(5, stored(5, docB), docA), 'none');
  assert.equal(openDraftChange(5, stored(7, docA), { ...docA }), 'meta');
  assert.equal(openDraftChange(5, stored(7, docB), docA), 'reload');
});

test('sync status text is quiet and honest', () => {
  assert.equal(syncStatusText({ state: 'local-only' }), 'Saved on this device');
  assert.equal(syncStatusText({ state: 'synced' }), 'Synced');
  assert.equal(syncStatusText({ state: 'error', code: 'unavailable' }), 'Not synced — will retry');
  assert.equal(syncStatusText({ state: 'error', code: 'revoked' }), 'Not synced — saved on this device');
  assert.equal(syncStatusText({ state: 'error', code: 'too_large' }), 'Too long to sync — saved on this device');
  assert.equal(syncStatusText({ state: 'local-only', localError: true }), 'Couldn’t save on this device — keep this page open');
  assert.equal(syncStatusText({ state: 'error', code: 'unavailable', localError: true }), 'Couldn’t save on this device — keep this page open');
  assert.equal(syncStatusText({ state: 'synced', localError: true }), 'Couldn’t save on this device — synced');
});

test('watchWidth fires on width changes only (a phone keyboard changes the height)', () => {
  const listeners = [];
  const win = {
    innerWidth: 375,
    innerHeight: 812,
    addEventListener: (name, fn) => listeners.push(fn),
    removeEventListener() {},
  };
  let calls = 0;
  watchWidth(win, () => { calls += 1; });
  win.innerHeight = 500;
  listeners.forEach((fn) => fn());
  assert.equal(calls, 0, 'keyboard opened: no change');
  win.innerWidth = 812;
  listeners.forEach((fn) => fn());
  assert.equal(calls, 1, 'phone turned sideways');
  listeners.forEach((fn) => fn());
  assert.equal(calls, 1);
});

test('voice message: nothing for an abort, the error line, or a count', () => {
  assert.equal(voiceMessage({ ok: false, message: '', aborted: true }), null);
  assert.equal(voiceMessage({ ok: false, message: 'Claude is busy. Try again in a minute.' }), 'Claude is busy. Try again in a minute.');
  assert.equal(voiceMessage({ ok: true, marks: [] }), 'Voice check: nothing to flag.');
  assert.equal(voiceMessage({ ok: true, marks: [{}] }), 'Voice check: 1 spot to look at.');
  assert.equal(voiceMessage({ ok: true, marks: [{}, {}] }), 'Voice check: 2 spots to look at.');
});

test('a snapshot echoing our own write is not news; anything else is', () => {
  const local = { a: { updatedAt: 10 } };
  const get = (id) => local[id] ?? null;
  const snap = (changes) => ({ docChanges: () => changes });
  const change = (type, id, updatedAt) => ({ type, doc: { id, data: () => ({ updatedAt }) } });
  assert.equal(snapshotHasNews(snap([change('modified', 'a', 10)]), get), false);
  assert.equal(snapshotHasNews(snap([change('modified', 'a', 11)]), get), true);
  assert.equal(snapshotHasNews(snap([change('added', 'b', 1)]), get), true);
  assert.equal(snapshotHasNews(snap([change('removed', 'a', 10)]), get), true);
  assert.equal(snapshotHasNews(snap([change('removed', 'zz', 1)]), get), false);
  assert.equal(snapshotHasNews({}, get), true, 'unreadable snapshot counts as news');
});

test('timeAgo and trash days left', () => {
  const now = Date.UTC(2026, 11, 4, 12);
  assert.equal(timeAgo(now - 10 * 1000, now), 'edited just now');
  assert.equal(timeAgo(now - 5 * MIN, now), 'edited 5m ago');
  assert.equal(timeAgo(now - 2 * HOUR, now), 'edited 2h ago');
  assert.equal(timeAgo(now - 3 * DAY, now), 'edited 3d ago');
  assert.match(timeAgo(now - 20 * DAY, now), /^edited \d{1,2} Nov$/);
  assert.equal(daysLeft(now, now), 30);
  assert.equal(daysLeft(now - 29.5 * DAY, now), 1);
  assert.equal(daysLeft(now - 31 * DAY, now), 0);
  assert.equal(daysLeftText(now - 29.5 * DAY, now), '1 day left');
  assert.equal(daysLeftText(now - 2 * DAY, now), '28 days left');
});

test('mark panel helpers: sentence split and popover stays on screen', () => {
  assert.deepEqual(splitSentence('We really go.', 'really'), ['We ', 'really', ' go.']);
  assert.deepEqual(splitSentence('We go.', 'We go.'), ['We go.', '', '']);
  assert.deepEqual(splitSentence('We go.', 'missing'), ['We go.', '', '']);
  assert.deepEqual(popoverPosition({ left: 100, top: 100, bottom: 120 }, 340, 200, 1200, 800), { left: 100, top: 128 });
  assert.deepEqual(popoverPosition({ left: 1100, top: 700, bottom: 720 }, 340, 200, 1200, 800), { left: 852, top: 492 });
});

test('mark panel suggestion line: "Try:" only in front of a plain voice suggestion', () => {
  assert.equal(suggestionText({ type: 'fancy', suggestion: 'Try "use".' }), 'Try "use".');
  assert.equal(suggestionText({ type: 'filler', suggestion: 'Cut "really".' }), 'Cut "really".');
  assert.equal(suggestionText({ type: 'hard', suggestion: 'Split it into two sentences.' }), 'Split it into two sentences.');
  assert.equal(suggestionText({ type: 'voice', suggestion: 'and cheap' }), 'Try: and cheap');
  assert.equal(suggestionText({ type: 'voice', suggestion: 'Try: and cheap' }), 'Try: and cheap');
  assert.equal(suggestionText({ type: 'voice', suggestion: '' }), '');
  assert.equal(suggestionText({ type: 'dash' }), '');
});

test('mark panel: "Use this" / "Cut it" only for marks with a fix, and it hands the mark over', () => {
  assert.equal(fixLabel({ type: 'filler', fix: '' }), 'Cut it');
  assert.equal(fixLabel({ type: 'fancy', fix: 'use' }), 'Use this');
  assert.equal(fixLabel({ type: 'voice', fix: 'and cheap' }), 'Use this');
  assert.equal(fixLabel({ type: 'passive', fix: null }), null);
  assert.equal(fixLabel({ type: 'hard' }), null);

  const { document } = parseHTML('<html><body></body></html>');
  const saved = globalThis.document;
  globalThis.document = document;
  try {
    const applied = [];
    const dismissed = [];
    const panel = createMarkPanel({ onApply: (m) => applied.push(m), onDismiss: (m) => dismissed.push(m) });
    document.body.append(panel.el);
    const apply = panel.el.querySelector('.panel-apply');
    const [dismiss] = panel.el.querySelectorAll('.panel-actions .btn');
    const fancy = {
      type: 'fancy', sentence: 'We utilize it.', text: 'utilize', why: 'w', suggestion: 'Try "use".', fix: 'use',
    };
    panel.show(fancy, null, { sheet: true });
    assert.equal(apply.hidden, false);
    assert.equal(apply.textContent, 'Use this');
    assert.ok(apply.classList.contains('primary'), 'Use this is the purple action');
    assert.equal(dismiss.classList.contains('primary'), false, 'Dismiss is secondary');
    assert.equal(panel.el.querySelector('.panel-suggestion').textContent, 'Try "use".', 'the suggestion is said once');
    apply.dispatchEvent(new document.defaultView.Event('click'));
    assert.deepEqual(applied, [fancy]);
    assert.equal(panel.isOpen(), false, 'the panel closes');

    panel.show({ ...fancy, type: 'filler', fix: '' }, null, { sheet: true });
    assert.equal(apply.textContent, 'Cut it');
    panel.show({ ...fancy, type: 'passive', fix: null }, null, { sheet: true });
    assert.equal(apply.hidden, true, 'no fix, no button');
    assert.deepEqual(dismissed, []);
  } finally {
    globalThis.document = saved;
  }
});

test('keyboard offset and the phone bar buttons', () => {
  assert.equal(keyboardOffset(800, null), 0);
  assert.equal(keyboardOffset(800, { height: 500, offsetTop: 0 }), 300);
  assert.equal(keyboardOffset(800, { height: 500, offsetTop: 100 }), 200);
  assert.equal(keyboardOffset(800, { height: 800, offsetTop: 0 }), 0);
  assert.deepEqual(FORMAT_BUTTONS.map((b) => b.cmd), ['h1', 'h2', 'bold', 'bullet', 'ordered', 'undo']);
});

// ---- the whole app in linkedom, no `claude` object (local preview) ----

function fakeWindow({ phone = false } = {}) {
  const { window, document } = parseHTML('<!doctype html><html><body><div id="app"></div></body></html>');
  const sel = {
    rangeCount: 0, anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0,
    removeAllRanges() {}, addRange() {}, collapse() {}, extend() {}, getRangeAt: () => null,
  };
  document.getSelection = () => sel;
  window.getSelection = () => sel;
  const data = new Map();
  const timers = [];
  const win = {
    document,
    localStorage: {
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
    },
    navigator: {},
    innerHeight: 800,
    innerWidth: 1200,
    matchMedia: () => ({ matches: phone, addEventListener() {} }),
    setTimeout: (fn) => timers.push(fn),
    setInterval: () => 0,
    listeners: {},
    addEventListener(name, fn) { (win.listeners[name] ??= []).push(fn); },
    removeEventListener(name, fn) { win.listeners[name] = (win.listeners[name] ?? []).filter((f) => f !== fn); },
    fire(name) { (win.listeners[name] ?? []).forEach((fn) => fn({ type: name })); },
  };
  /** Run queued timers (and the ones they queue) after pending promises settle. */
  const flush = async () => {
    for (let round = 0; round < 10; round++) {
      await new Promise((resolve) => setImmediate(resolve));
      if (!timers.length) return;
      timers.splice(0).forEach((fn) => fn());
    }
  };
  return {
    win, window, document, data, flush,
  };
}

function withGlobals({ window, document, flush }, fn) {
  const saved = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document });
  return Promise.resolve().then(fn).then(flush)
    .then(() => new Promise((resolve) => { setTimeout(resolve, 250); })) // the editor's 150 ms marks run
    .finally(() => Object.assign(globalThis, saved));
}

test('app: loads local-only with an empty draft, grade and toggle; no voice or install button', async () => {
  const env = fakeWindow();
  const { win, document } = env;
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win });
    const root = document.getElementById('app');
    assert.ok(root.querySelector('.topbar'));
    assert.equal(root.querySelector('.grade').getAttribute('title'), 'Aim for 6–8');
    assert.equal(root.querySelector('.grade-num').textContent, 'Grade –');
    assert.ok(root.querySelector('p.is-placeholder'), 'empty draft shows the placeholder');
    assert.equal(root.querySelector('.voice-btn').hasAttribute('hidden'), true, 'no sample: no voice button');
    assert.equal(root.querySelector('.sb-foot button').hasAttribute('hidden'), true, 'no desktop: no install button');
    assert.equal(root.querySelector('.sync-status').textContent, 'Saved on this device');
    assert.equal(app.store.list().length, 0, 'the empty page is not saved until he types');
    assert.equal(root.querySelector('.app').classList.contains('mode-edit'), false, 'write mode by default');
  });
});

test('app: typing saves the draft; edit mode remembered; counts appear in edit mode', async () => {
  const env = fakeWindow();
  const { win, document, data } = env;
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win });
    app.editor.exec('h1');
    assert.equal(app.store.list().length, 1, 'first change saves');
    const id = app.openId;
    app.setMode('edit');
    assert.equal(data.get('wp:pref:mode'), 'edit');
    assert.ok(document.querySelector('.app').classList.contains('mode-edit'));
    assert.equal(data.get('wp:pref:open'), id);
    assert.equal(document.querySelector('.counts').textContent, 'Nothing flagged');
    const text = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We really need this — now.' }] }] };
    app.store.save({ id, doc: text });
    assert.equal(document.querySelector('.counts').textContent, '1 filler·1 dash');
    assert.ok(document.querySelector('.page span.m-filler'));
    app.setMode('write');
    assert.equal(document.querySelector('.page [data-key]'), null, 'write mode draws no marks');
  });
});

test('app: a reload reopens the last draft; a replaced doc from the store reloads the editor', async () => {
  const env = fakeWindow();
  const { win, document } = env;
  await withGlobals(env, async () => {
    const first = startApp({ root: document.getElementById('app'), win });
    const id = first.openId;
    first.editor.exec('h2');
    const second = startApp({ root: document.getElementById('app'), win });
    assert.equal(second.openId, id);
    assert.equal(second.editor.getDoc().content[0].type, 'heading');
    // another device's version wins inside the store
    const remoteDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From the phone.' }] }] };
    second.store.save({ id, doc: remoteDoc });
    assert.deepEqual(second.editor.getDoc(), remoteDoc, 'editor shows the adopted version');
    // trashed elsewhere: the page moves off it
    second.store.remove(id);
    assert.notEqual(second.openId, id);
  });
});

function fakeDb(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const listeners = [];
  const snap = () => ({
    docs: [...docs].map(([id, data]) => ({ id, data: () => data })),
    docChanges: () => [...docs].map(([id, data]) => ({ type: 'added', doc: { id, data: () => data } })),
  });
  const db = {
    subscriptions: 0,
    paths: [],
    collection(path) {
      db.paths.push(path);
      return {
        get: async () => snap(),
        doc: (id) => ({
          get: async () => ({ id, exists: docs.has(id), data: () => docs.get(id) }),
          set: async (body) => { docs.set(id, body); },
          delete: async () => { docs.delete(id); },
        }),
        onSnapshot(next) {
          db.subscriptions += 1;
          listeners.push(next);
          return () => {};
        },
      };
    },
    push: () => listeners.forEach((fn) => fn(snap())),
    docs,
  };
  return db;
}

test('app: with claude present it syncs, subscribes once, and shows voice + install buttons', async () => {
  const env = fakeWindow();
  const { win, document } = env;
  const remoteDoc = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'From the laptop' }] }] };
  const db = fakeDb({
    'd-1-aaaaaa': {
      title: 'From the laptop', docJson: JSON.stringify(remoteDoc), updatedAt: 1000, baseUpdatedAt: 0, deletedAt: null, dismissed: [], voiceMarks: [],
    },
  });
  const caps = {
    db,
    user: { id: async () => 'u-1' },
    sample: { json: async () => [] },
    desktop: { install: { state: async () => 'available', request: async () => {} } },
  };
  win.claude = { use: async (name) => caps[name] ?? null };
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win });
    assert.equal(document.querySelector('.sync-status').textContent, 'Connecting…');
    await env.flush();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await env.flush();
    assert.equal(db.subscriptions, 1);
    assert.ok(db.paths.every((p) => p === 'data/users/u-1'));
    assert.equal(document.querySelector('.voice-btn').hasAttribute('hidden'), false);
    assert.equal(document.querySelector('.sb-foot button').hasAttribute('hidden'), false);
    assert.equal(document.querySelector('.sync-status').textContent, 'Synced');
    assert.equal(app.openId, 'd-1-aaaaaa', 'the empty first-visit page gave way to his draft');
    assert.equal(document.querySelector('.ProseMirror h1').textContent, 'From the laptop');
    db.push();
    await env.flush();
    assert.equal(db.subscriptions, 1, 'snapshots never re-subscribe');

    // the last words leave before the page goes away (no 1.5 s wait)
    const level = () => JSON.parse(db.docs.get('d-1-aaaaaa').docJson).content[0].attrs.level;
    app.editor.exec('h2');
    await env.flush();
    assert.equal(level(), 1, 'still waiting for the quiet period');
    win.fire('pagehide');
    await env.flush();
    assert.equal(level(), 2, 'pagehide wrote it now');
    app.editor.exec('h3');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
    await env.flush();
    assert.equal(level(), 3, 'hiding the page wrote it now');
  });
});

test('app: inside the installed app window there is no install button', async () => {
  const env = fakeWindow();
  const { win, document } = env;
  const caps = {
    desktop: { window: {}, install: { state: async () => 'available', request: async () => {} } },
  };
  win.claude = { use: async (name) => caps[name] ?? null };
  await withGlobals(env, async () => {
    startApp({ root: document.getElementById('app'), win });
    await env.flush();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await env.flush();
    assert.equal(document.querySelector('.sb-foot button').hasAttribute('hidden'), true);
  });
});

test('app: a refused local save shows in the sidebar and the text stays on screen', async () => {
  const env = fakeWindow();
  const { win, document } = env;
  const { setItem } = win.localStorage;
  let full = false;
  win.localStorage.setItem = (k, v) => {
    if (full) throw new Error('QuotaExceededError');
    setItem(k, v);
  };
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win });
    full = true;
    app.editor.exec('h1');
    assert.equal(document.querySelector('.sync-status').textContent, 'Couldn’t save on this device — keep this page open');
    assert.equal(app.store.list().length, 1, 'the draft is held in memory');
    full = false;
    app.editor.exec('h1');
    assert.equal(document.querySelector('.sync-status').textContent, 'Saved on this device');
  });
});

// ---- Write mode: only his text while he types ----

const TEXT_DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We go to the shop. It is fun.' }] }] };
const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

function fire(window, target, type, props = {}) {
  const event = new window.Event(type, { bubbles: true });
  Object.entries(props).forEach(([key, value]) => Object.defineProperty(event, key, { value }));
  target.dispatchEvent(event);
}

const appEl = (document) => document.querySelector('.app');
const chromeHidden = (document) => appEl(document).classList.contains('chrome-hidden');
const gradeHidden = (document) => document.querySelector('.grade').hasAttribute('hidden');

/** Start the app and put text on the open draft. */
function startWithText(env) {
  const app = startApp({ root: env.document.getElementById('app'), win: env.win });
  app.store.save({ id: app.openId, doc: TEXT_DOC });
  assert.equal(app.editor.hasText(), true);
  return app;
}

/** An edit to the text (a heading level change: always a real doc change). */
let level = 1;
function edit(app) {
  level = level === 1 ? 2 : 1;
  assert.equal(app.editor.exec(`h${level}`), true);
}

function pressKey(env, key, props = {}) {
  fire(env.window, env.document.querySelector('.ProseMirror'), 'keydown', { key, ...props });
}

test('write mode: no grade, the bar shows on an empty draft, and entering Write closes the drafts', async () => {
  const env = fakeWindow();
  const { document } = env;
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win: env.win });
    assert.equal(gradeHidden(document), true, 'write mode shows no grade');
    assert.equal(chromeHidden(document), false, 'empty draft: the controls stay findable');
    assert.equal(appEl(document).classList.contains('sb-open'), false, 'write mode opens with the drafts closed');
    edit(app);
    await env.flush();
    assert.equal(chromeHidden(document), false, 'still empty: the bar stays');

    app.setMode('edit');
    assert.equal(gradeHidden(document), false, 'edit mode shows the grade');
    assert.equal(appEl(document).classList.contains('sb-open'), true, 'edit mode: drafts as he left them');
    app.setMode('write');
    assert.equal(appEl(document).classList.contains('sb-open'), false, 'entering Write closes the drafts');
    assert.equal(gradeHidden(document), true);
    assert.equal(env.data.get('wp:pref:sidebar'), undefined, 'his Edit-mode preference is untouched');
  });
});

test('write mode: editing fades the chrome; a mouse move, a tap at the top or focus brings it back', async () => {
  const env = fakeWindow();
  const { document, window } = env;
  await withGlobals(env, async () => {
    const app = startWithText(env);
    assert.equal(chromeHidden(document), false);

    // keys that don't change the text (arrows, Ctrl+C, a key ProseMirror ignored) don't count
    pressKey(env, 'a');
    pressKey(env, 'c', { ctrlKey: true });
    pressKey(env, 'Shift');
    await env.flush();
    assert.equal(chromeHidden(document), false, 'no edit, no fade');

    edit(app);
    assert.equal(chromeHidden(document), false, 'not at once: ~2 s after he starts typing');
    await env.flush();
    assert.equal(chromeHidden(document), true, 'an edit sent the bar away');

    // the mouse moves
    fire(window, document, 'pointermove', { pointerType: 'mouse', clientX: 300, clientY: 300 });
    assert.equal(chromeHidden(document), true, 'the first position is only noted');
    fire(window, document, 'pointermove', { pointerType: 'mouse', clientX: 300, clientY: 300 });
    assert.equal(chromeHidden(document), true, 'no movement (a scroll echo) does not count');
    fire(window, document, 'pointermove', { pointerType: 'mouse', clientX: 340, clientY: 310 });
    assert.equal(chromeHidden(document), false, 'a real mouse move brings it back');
    await env.flush();
    assert.equal(chromeHidden(document), false, 'idle with the bar out: no timer sends it away');

    // a finger on the page does not; a tap in the top strip does
    edit(app);
    await env.flush();
    assert.equal(chromeHidden(document), true);
    fire(window, document, 'pointermove', { pointerType: 'touch', clientX: 10, clientY: 500 });
    fire(window, document, 'pointerdown', { pointerType: 'touch', clientX: 10, clientY: 400 });
    assert.equal(chromeHidden(document), true, 'a tap in the text keeps the page clean');
    fire(window, document, 'pointerdown', { pointerType: 'touch', clientX: 10, clientY: 30 });
    assert.equal(chromeHidden(document), false, 'a tap at the top brings the bar back');

    // keyboard focus on a bar control (Tab)
    edit(app);
    await env.flush();
    assert.equal(chromeHidden(document), true);
    fire(window, document.querySelector('.toggle button'), 'focusin');
    assert.equal(chromeHidden(document), false, 'focus on the switch brings the bar back');
  });
});

test('write mode: a cleared page shows the bar again; Edit mode never fades', async () => {
  const env = fakeWindow();
  const { document } = env;
  await withGlobals(env, async () => {
    const app = startWithText(env);
    edit(app);
    await env.flush();
    assert.equal(chromeHidden(document), true);
    app.store.save({ id: app.openId, doc: EMPTY_DOC });
    assert.equal(app.editor.hasText(), false);
    assert.equal(chromeHidden(document), false, 'empty again: the controls come back');

    app.store.save({ id: app.openId, doc: TEXT_DOC });
    app.setMode('edit');
    edit(app);
    await env.flush();
    assert.equal(chromeHidden(document), false, 'edit mode: the bar stays');
    assert.equal(gradeHidden(document), false, 'edit mode: the grade stays');
    assert.ok(document.querySelector('.topbar'));
  });
});

test('write mode is remembered: a reload opens with the controls, and they fade after his first edit', async () => {
  const env = fakeWindow();
  const { document } = env;
  await withGlobals(env, async () => {
    startWithText(env);
    const again = startApp({ root: document.getElementById('app'), win: env.win });
    assert.equal(appEl(document).classList.contains('mode-edit'), false, 'still in Write mode');
    assert.equal(again.editor.hasText(), true);
    assert.equal(chromeHidden(document), false, 'reload in Write mode: the controls are there to find');
    assert.equal(gradeHidden(document), true);
    await env.flush();
    assert.equal(chromeHidden(document), false, 'no fade without an edit');
    edit(again);
    await env.flush();
    assert.equal(chromeHidden(document), true, 'his first edit sends them away');

    env.data.set('wp:pref:mode', 'edit');
    startApp({ root: document.getElementById('app'), win: env.win });
    assert.equal(chromeHidden(document), false, 'reload in Edit mode: everything shows');
    assert.equal(appEl(document).classList.contains('sb-open'), true);
  });
});

test('phone: in Write mode the formatting bar shows whenever the text has focus', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const phoneCss = css.slice(css.indexOf('@media (max-width: 699.98px)'));
  const shown = /\.app:not\(\.mode-edit\)\.editor-focus \.format-bar \{([^}]*)\}/.exec(phoneCss);
  assert.ok(shown, 'a phone rule shows the bar on editor focus alone (no keyboard-height check)');
  assert.match(shown[1], /visibility: visible/);
  assert.match(shown[1], /opacity: 1/);
  assert.doesNotMatch(css, /kb-up/, 'no keyboard-height gate');
  assert.match(phoneCss, /\.format-bar \{[^}]*translateY\(calc\(-1 \* var\(--kb/, 'still rides above the keyboard');
});

test('phone: entering Write closes the drafts; the formatting bar follows the text focus', async () => {
  const env = fakeWindow({ phone: true });
  const { document, window } = env;
  await withGlobals(env, async () => {
    const app = startApp({ root: document.getElementById('app'), win: env.win });
    assert.ok(appEl(document).classList.contains('phone'));
    app.setMode('edit');
    document.querySelector('.menu').dispatchEvent(new window.Event('click'));
    assert.equal(appEl(document).classList.contains('sb-open'), true);
    app.setMode('write');
    assert.equal(appEl(document).classList.contains('sb-open'), false, 'entering Write closes the drafts');

    const pm = document.querySelector('.ProseMirror');
    assert.equal(appEl(document).classList.contains('editor-focus'), false, 'not in the text: no bar');
    fire(window, pm, 'focusin');
    assert.equal(appEl(document).classList.contains('editor-focus'), true, 'in the text: the bar appears');
    fire(window, document.querySelector('.fmt-h1'), 'focusout', { relatedTarget: pm });
    assert.equal(appEl(document).classList.contains('editor-focus'), true, 'still in the text');
    fire(window, pm, 'focusout', { relatedTarget: null });
    assert.equal(appEl(document).classList.contains('editor-focus'), false, 'left the text: the bar goes');
  });
});
