// The screen. Wires the editor to the draft store, the db (sync between devices), Claude
// (Check my voice) and the desktop install button, and lays it out for desktop (hideable
// sidebar, popover) and phone (< 700px: overlay sidebar, bottom sheet, formatting bar that
// rides above the keyboard). Every capability may be missing: the page then works local-only.
// Write mode is only his text: the bar, Copy for Notion and the drafts fade out while he types
// and come back when the mouse moves, a tap lands at the top, or focus reaches them.
import { createStore, titleOf, newDraftId } from '../store/drafts.js';
import { sameDoc } from '../store/merge.js';
import { createEditor } from '../editor/editor.js';
import { ari, gradeLabel } from '../analysis/text.js';
import { MARK_TYPES, markKey, countByType } from '../analysis/rules.js';
import { toMarkdown } from '../export/markdown.js';
import { runVoiceCheck } from '../voice/voiceCheck.js';
import { h, icon, openModal } from './dom.js';
import { createSidebar, confirmDelete } from './sidebar.js';
import { createMarkPanel } from './markPanel.js';
import {
  createFormatBar, watchKeyboard, watchWidth, KEYBOARD_OPEN_PX,
} from './toolbar.js';

const PHONE_QUERY = '(max-width: 699.98px)';
const LOADING_MS = 10000;
const RETRY_MS = 30000;
const GRADE_DELAY_MS = 200;
const COPIED_MS = 2000;
const CHROME_HIDE_MS = 2000; // Write mode: the bar fades this long after he starts typing
const TOP_STRIP_PX = 56; // a tap this close to the top brings the bar back
const POINTER_MOVE_PX = 2; // smaller moves (or none: a scroll's echo) don't count
const NOT_TYPING = new Set(['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'Escape', 'CapsLock']);
const NO_RETRY = new Set(['revoked', 'not_granted', 'capability_disabled', 'too_large']);
const MENU_ICON = ['M4 7h16', 'M4 12h16', 'M4 17h16'];

// ---- pure helpers (tested) -----------------------------------------------

const COUNT_WORDS = {
  hard: ['hard', 'hard'],
  veryHard: ['very hard', 'very hard'],
  filler: ['filler', 'filler'],
  passive: ['passive', 'passive'],
  fancy: ['fancy', 'fancy'],
  dash: ['dash', 'dashes'],
  corporate: ['corporate', 'corporate'],
  triplet: ['list of three', 'lists of three'],
  voice: ['voice', 'voice'],
};

/** Non-zero counts in mark-type order: [{type, n, text: "3 hard"}]. */
export function countItems(marks) {
  const counts = countByType(marks.filter((m) => MARK_TYPES.includes(m.type)));
  return MARK_TYPES.filter((type) => counts[type] > 0).map((type) => {
    const n = counts[type];
    return { type, n, text: `${n} ${COUNT_WORDS[type][n === 1 ? 0 : 1]}` };
  });
}

/** "3 hard · 1 very hard · 2 filler" (zero counts left out). */
export function countsText(marks) {
  return countItems(marks).map((item) => item.text).join(' · ');
}

/** Whole-draft grade: {grade, text, label}; "–" and no label when there is too little text. */
export function gradeOf(blocks) {
  const grade = ari(blocks.join('\n'));
  if (grade === null) return { grade, text: '–', label: '' };
  return { grade, text: String(grade), label: gradeLabel(grade) };
}

/**
 * What a store change means for the open draft. `knownUpdatedAt` is the version the editor
 * shows. 'gone' (missing or trashed), 'none' (same version), 'meta' (new version, same text:
 * only dismissals / voice marks / stamps moved), 'reload' (another version's text won).
 */
export function openDraftChange(knownUpdatedAt, stored, editorDoc) {
  if (!stored || stored.deletedAt != null) return 'gone';
  if (stored.updatedAt === knownUpdatedAt) return 'none';
  return sameDoc(stored.doc, editorDoc) ? 'meta' : 'reload';
}

/** Sidebar footer text for the store's state. A refused local save outranks everything else. */
export function syncStatusText(status) {
  if (status?.localError) {
    return status.state === 'synced'
      ? 'Couldn’t save on this device — synced'
      : 'Couldn’t save on this device — keep this page open';
  }
  if (!status || status.state === 'local-only') return 'Saved on this device';
  if (status.state === 'synced') return 'Synced';
  if (status.code === 'too_large') return 'Too long to sync — saved on this device';
  if (NO_RETRY.has(status.code)) return 'Not synced — saved on this device';
  return 'Not synced — will retry';
}

/** One line under the counts for a voice-check result; null for an aborted check (show nothing). */
export function voiceMessage(result) {
  if (!result || result.aborted) return null;
  if (!result.ok) return result.message || "Couldn't check right now.";
  const n = result.marks.length;
  if (n === 0) return 'Voice check: nothing to flag.';
  return `Voice check: ${n} ${n === 1 ? 'spot' : 'spots'} to look at.`;
}

/**
 * Does a db snapshot carry anything this device hasn't got? Our own writes echo back with the
 * updatedAt we already hold, so they don't trigger another full sync. Anything unreadable
 * counts as news (a sync too many is harmless; a missed one is not).
 */
export function snapshotHasNews(snap, getLocal) {
  try {
    const changes = snap.docChanges();
    if (!Array.isArray(changes)) return true;
    return changes.some((change) => {
      const local = getLocal(change.doc.id);
      if (change.type === 'removed') return Boolean(local);
      return !local || Number(change.doc.data()?.updatedAt) !== local.updatedAt;
    });
  } catch {
    return true;
  }
}

// ---- environment ----------------------------------------------------------

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

/** localStorage when it works; otherwise one in-memory store shared by everything this visit. */
function pickStorage(win) {
  try {
    const storage = win.localStorage;
    storage.setItem('wp:probe', '1');
    storage.removeItem('wp:probe');
    return storage;
  } catch {
    return memoryStorage();
  }
}

async function capability(win, name) {
  const claude = win.claude;
  if (typeof claude?.use !== 'function') return null;
  try {
    return (await claude.use(name)) ?? null;
  } catch {
    return null;
  }
}

// ---- the app --------------------------------------------------------------

export function startApp({ root, win = window } = {}) {
  const doc = win.document;
  const storage = pickStorage(win);
  const pref = (key, fallback) => {
    try { return storage.getItem(`wp:pref:${key}`) ?? fallback; } catch { return fallback; }
  };
  const setPref = (key, value) => {
    try { storage.setItem(`wp:pref:${key}`, value); } catch { /* not remembered */ }
  };
  const later = (fn, ms) => win.setTimeout(fn, ms);

  let store = null;
  let editor = null;
  // the draft on screen; `pending`: not in the store until he types; `auto`: the empty page a
  // first visit opens, replaced by his newest draft if one arrives from another device
  let open = {
    id: null, pending: false, auto: false, updatedAt: 0, dismissed: [], voiceMarks: [],
  };
  let selfSave = false;
  let mode = pref('mode', 'write') === 'edit' ? 'edit' : 'write';
  const phoneQuery = win.matchMedia ? win.matchMedia(PHONE_QUERY) : null;
  let phone = Boolean(phoneQuery?.matches);
  // Write mode opens with the drafts closed; Edit mode with them as he left them (desktop)
  const sidebarDefault = () => !phone && mode === 'edit' && pref('sidebar', 'open') !== 'closed';
  let sidebarOpen = sidebarDefault();
  // Write mode: the bar etc. are away (faded) while he types. A reload in Write mode starts
  // faded; an empty draft always shows them so he can find the controls.
  let chromeAway = mode === 'write';
  let hideTimer = null;
  let hidePending = false;
  let editorFocused = false;
  let lastPointer = null;
  let sample = null;
  let desktop = null;
  let voiceRun = null;
  let connecting = false;
  let gradeTimer = null;
  let retryTimer = null;
  let copiedTimer = null;
  let renderQueued = false;

  // ---- elements ----

  const menuBtn = h('button', {
    type: 'button',
    class: 'icon-btn menu',
    'aria-label': 'Drafts',
    'aria-controls': 'drafts',
    onclick: () => setSidebar(!sidebarOpen),
  }, icon(MENU_ICON), h('span', { class: 'menu-label', text: 'Drafts' }));
  const writeBtn = h('button', { type: 'button', text: 'Write', onclick: () => setMode('write') });
  const editBtn = h('button', { type: 'button', text: 'Edit', onclick: () => setMode('edit') });
  const gradeNum = h('span', { class: 'grade-num' });
  const gradeWord = h('span', { class: 'grade-label' });
  const gradeBox = h('div', { class: 'grade', title: 'Aim for 6–8' }, gradeNum, gradeWord);
  const topbar = h(
    'header',
    { class: 'topbar' },
    h('div', { class: 'tb-left' }, menuBtn),
    h('div', { class: 'toggle', role: 'group', 'aria-label': 'Mode' }, writeBtn, editBtn),
    gradeBox,
  );
  const counts = h('div', { class: 'counts' });
  const voiceMsg = h('div', { class: 'voice-msg', role: 'status', hidden: true });
  const strip = h('div', { class: 'strip edit-only' }, counts, voiceMsg);
  const mount = h('div', { class: 'page' });
  const voiceBtn = h('button', {
    type: 'button', class: 'btn edit-only voice-btn', text: 'Check my voice', hidden: true, onclick: () => checkVoice(),
  });
  const copyBtn = h('button', {
    type: 'button', class: 'btn primary copy-btn', text: 'Copy for Notion', onclick: () => copyForNotion(),
  });
  const actions = h('div', { class: 'actions' }, voiceBtn, copyBtn);
  const main = h('main', { class: 'main' }, topbar, strip, mount, actions);
  const scrim = h('div', { class: 'scrim', onclick: () => setSidebar(false) });

  const sidebar = createSidebar({
    onNew: () => {
      newDraft();
      if (phone) setSidebar(false);
      editor?.focus();
    },
    onOpen: (id) => {
      if (id !== open.id) openDraft(id);
      if (phone) setSidebar(false);
    },
    onDelete: (id) => askDelete(id),
    onRestore: (id) => {
      store.restore(id);
      openDraft(id);
      if (phone) setSidebar(false);
    },
    onInstall: () => install(),
    onClose: () => setSidebar(false),
  });
  const panel = createMarkPanel({
    onDismiss: (mark) => dismissMark(mark),
    onApply: (mark) => applyFix(mark),
  });
  const formatBar = createFormatBar({ onCommand: (cmd) => editor?.exec(cmd) });
  const app = h('div', { class: 'app' }, sidebar.el, scrim, main, panel.el, formatBar.el);
  root.replaceChildren(app);

  // ---- layout state ----

  function applyClasses() {
    app.classList.toggle('mode-edit', mode === 'edit');
    app.classList.toggle('phone', phone);
    app.classList.toggle('sb-open', sidebarOpen);
    app.classList.toggle('editor-focus', editorFocused);
    gradeBox.hidden = mode !== 'edit'; // Write mode shows only his text, never the grade
    menuBtn.setAttribute('aria-expanded', String(sidebarOpen));
    writeBtn.setAttribute('aria-pressed', String(mode === 'write'));
    editBtn.setAttribute('aria-pressed', String(mode === 'edit'));
    syncChrome();
  }

  // ---- Write mode: the chrome fades while he types ----

  function syncChrome() {
    app.classList.toggle('chrome-hidden', mode === 'write' && chromeAway);
  }

  function cancelHide() {
    hidePending = false;
    clearTimeout(hideTimer);
  }

  function revealChrome() {
    cancelHide();
    if (!chromeAway) return;
    chromeAway = false;
    syncChrome();
  }

  /** Focus is on the bar, Copy for Notion or the drafts: they stay (Tab got him there). */
  function chromeHasFocus(target = doc.activeElement) {
    return Boolean(target) && (topbar.contains(target) || actions.contains(target) || sidebar.el.contains(target));
  }

  /** He typed in Write mode: the chrome goes ~2 s later. Only typing starts this, never idling. */
  function typed(event) {
    if (mode !== 'write' || chromeAway || hidePending) return;
    if (event?.type === 'keydown' && NOT_TYPING.has(event.key)) return;
    hidePending = true;
    hideTimer = later(() => {
      if (!hidePending) return; // revealed again since (a fake clearTimeout can't cancel)
      hidePending = false;
      if (mode !== 'write' || !editor?.hasText() || chromeHasFocus()) return;
      chromeAway = true;
      syncChrome();
    }, CHROME_HIDE_MS);
  }

  /** An empty draft keeps the chrome on screen. */
  function revealIfEmpty() {
    if (!editor?.hasText()) revealChrome();
  }

  function setSidebar(next) {
    sidebarOpen = next;
    if (!phone) setPref('sidebar', next ? 'open' : 'closed');
    applyClasses();
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    setPref('mode', mode);
    panel.hide();
    editor?.setMode(mode);
    sidebarOpen = sidebarDefault(); // Write: closed (desktop and phone); Edit: as he left it
    revealChrome(); // he just clicked the switch: the bar stays until he types
    applyClasses();
  }

  // ---- grade, counts, sidebar ----

  function updateGrade() {
    clearTimeout(gradeTimer);
    const g = gradeOf(editor ? editor.plainBlocks() : []);
    gradeNum.textContent = `Grade ${g.text}`;
    gradeWord.textContent = g.label;
  }

  function showCounts(marks) {
    const items = countItems(marks);
    if (!items.length) {
      counts.replaceChildren(h('span', { class: 'count none', text: 'Nothing flagged' }));
      return;
    }
    const parts = [];
    items.forEach((item, i) => {
      if (i) parts.push(h('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }));
      parts.push(h('span', { class: 'count' }, h('span', { class: `sw sw-${item.type}`, 'aria-hidden': 'true' }), item.text));
    });
    counts.replaceChildren(...parts);
  }

  function renderSidebar() {
    renderQueued = false;
    sidebar.render({
      drafts: store.list(), trash: store.trash(), openId: open.id, pending: open.pending, now: Date.now(),
    });
  }

  function queueSidebar() {
    if (renderQueued) return;
    renderQueued = true;
    later(renderSidebar, 30);
  }

  function setVoiceMessage(text) {
    voiceMsg.textContent = text || '';
    voiceMsg.hidden = !text;
  }

  function setVoiceBusy(busy) {
    voiceBtn.disabled = busy;
    voiceBtn.textContent = busy ? 'Checking…' : 'Check my voice';
  }

  // ---- opening drafts ----

  function teardown() {
    voiceRun?.abort();
    voiceRun = null;
    setVoiceBusy(false);
    setVoiceMessage('');
    panel.hide();
    editor?.destroy();
    editor = null;
    mount.replaceChildren();
  }

  function mountEditor(docJson) {
    editor = createEditor(mount, {
      doc: docJson,
      mode,
      dismissed: open.dismissed,
      voiceMarks: open.voiceMarks,
      onChange: onDocChange,
      onMarkClick: showMark,
      onMarks: showCounts,
    });
  }

  function openDraft(id) {
    const d = store.get(id);
    if (!d || d.deletedAt != null) {
      openFallback();
      return;
    }
    const hadFocus = mount.contains(doc.activeElement);
    teardown();
    open = {
      id, pending: false, auto: false, updatedAt: d.updatedAt, dismissed: d.dismissed, voiceMarks: d.voiceMarks,
    };
    setPref('open', id);
    try {
      mountEditor(d.doc);
    } catch {
      // a doc that won't open is left untouched: no editor, so nothing can overwrite it
      editor = null;
      mount.replaceChildren(h('p', { class: 'page-error', text: 'This draft can’t be opened. It is kept as it was.' }));
    }
    updateGrade();
    queueSidebar();
    revealIfEmpty();
    if (hadFocus) editor?.focus();
  }

  function newDraft({ auto = false } = {}) {
    teardown();
    open = {
      id: newDraftId(), pending: true, auto, updatedAt: 0, dismissed: [], voiceMarks: [],
    };
    mountEditor(null);
    updateGrade();
    queueSidebar();
    revealChrome();
  }

  function openFallback() {
    const [newest] = store.list();
    if (newest) openDraft(newest.id);
    else newDraft({ auto: true });
  }

  // ---- saving ----

  function saveOpen(fields) {
    selfSave = true;
    let saved;
    try {
      saved = store.save({ id: open.id, ...fields });
    } finally {
      selfSave = false;
    }
    open = {
      ...open,
      pending: false,
      auto: false,
      updatedAt: saved.updatedAt,
      dismissed: saved.dismissed,
      voiceMarks: saved.voiceMarks,
    };
    setPref('open', open.id);
    queueSidebar();
  }

  function onDocChange(docJson) {
    panel.hide();
    saveOpen({ doc: docJson, title: titleOf(docJson) });
    clearTimeout(gradeTimer);
    gradeTimer = later(updateGrade, GRADE_DELAY_MS);
    revealIfEmpty(); // he cleared the page: show the controls again
  }

  /** The store changed: redraw the list and, if another device's version of the open draft won, show it. */
  function onStoreChange() {
    queueSidebar();
    if (selfSave) return;
    if (open.pending) {
      if (open.auto && store.list().length) openFallback(); // his drafts just arrived
      return;
    }
    const stored = store.get(open.id);
    const change = openDraftChange(open.updatedAt, stored, editor ? editor.getDoc() : stored?.doc);
    if (change === 'gone') {
      openFallback();
    } else if (change === 'reload') {
      openDraft(open.id);
    } else if (change === 'meta') {
      const marksMoved = JSON.stringify([open.dismissed, open.voiceMarks])
        !== JSON.stringify([stored.dismissed, stored.voiceMarks]);
      open = {
        ...open, updatedAt: stored.updatedAt, dismissed: stored.dismissed, voiceMarks: stored.voiceMarks,
      };
      if (marksMoved && editor) {
        editor.setDismissed(stored.dismissed);
        editor.setVoiceMarks(stored.voiceMarks);
      }
    }
  }

  // ---- marks ----

  function showMark(mark, rect) {
    if (mode !== 'edit') return;
    panel.show(mark, rect, { sheet: phone });
  }

  /** "Use this" / "Cut it": his click is the only thing that changes text; saving runs via onChange. */
  function applyFix(mark) {
    if (mode !== 'edit' || !editor) return;
    editor.applyFix(mark);
  }

  function dismissMark(mark) {
    if (open.pending || !editor) return;
    const key = markKey(mark);
    if (open.dismissed.includes(key)) return;
    const dismissed = [...open.dismissed, key];
    saveOpen({ dismissed });
    editor.setDismissed(dismissed);
  }

  // ---- actions ----

  async function checkVoice() {
    if (!sample || !editor || voiceRun) return;
    const blocks = editor.plainBlocks();
    if (!blocks.some((b) => b.trim())) {
      setVoiceMessage('Write something first.');
      return;
    }
    const id = open.id;
    const run = new AbortController();
    voiceRun = run;
    setVoiceBusy(true);
    setVoiceMessage('');
    let result = null;
    try {
      result = await runVoiceCheck(sample, toMarkdown(editor.getDoc()), blocks, run.signal);
    } catch {
      result = { ok: false, message: '' };
    } finally {
      if (voiceRun === run) {
        voiceRun = null;
        setVoiceBusy(false);
      }
    }
    if (run.signal.aborted || open.id !== id || !editor) return;
    if (result.ok) {
      saveOpen({ voiceMarks: result.marks });
      editor.setVoiceMarks(result.marks);
    }
    const message = voiceMessage(result);
    if (message !== null) setVoiceMessage(message);
  }

  function copyForNotion() {
    if (!editor) return;
    const markdown = toMarkdown(editor.getDoc());
    let writing;
    try {
      writing = win.navigator.clipboard.writeText(markdown); // called inside the click itself
    } catch (err) {
      writing = Promise.reject(err);
    }
    Promise.resolve(writing).then(() => {
      copyBtn.textContent = 'Copied';
      clearTimeout(copiedTimer);
      copiedTimer = later(() => { copyBtn.textContent = 'Copy for Notion'; }, COPIED_MS);
    }, () => showCopyFallback(markdown));
  }

  function showCopyFallback(markdown) {
    const area = h('textarea', {
      class: 'copy-area', readonly: true, rows: 10, 'aria-label': 'Markdown for Notion', 'data-autofocus': true,
    });
    area.value = markdown;
    openModal(app, 'Copy for Notion', (close) => [
      h('p', { class: 'modal-title', text: 'Copy this, then paste it into Notion' }),
      h('p', { class: 'modal-body', text: 'The browser blocked copying. The text is selected: press Ctrl+C (or Copy on the phone).' }),
      area,
      h('div', { class: 'modal-actions' }, h('button', {
        type: 'button', class: 'btn', text: 'Close', onclick: () => close(),
      })),
    ]);
    area.focus();
    area.select();
    area.setSelectionRange?.(0, markdown.length);
  }

  async function askDelete(id) {
    const d = store.get(id);
    if (!d) return;
    const yes = await confirmDelete(app, d.title || 'Untitled');
    if (yes) store.remove(id); // the store change moves the page on if it was open
  }

  async function refreshInstall() {
    // Inside the installed app's own window the desktop API carries `window`; never offer
    // to install the app from inside the app.
    if (desktop?.window) {
      sidebar.setInstall(false);
      return;
    }
    let state = null;
    try {
      state = await desktop?.install?.state?.();
    } catch {
      state = null;
    }
    sidebar.setInstall(state === 'available');
  }

  async function install() {
    try {
      await desktop?.install?.request?.();
    } catch {
      /* he said no, or it isn't possible here */
    }
    refreshInstall();
  }

  // ---- sync ----

  function showStatus(status) {
    // "Connecting…" until the first sync ends or 10 s pass; a refused local save shows at once
    if (connecting && !status.localError) return;
    sidebar.setStatus(syncStatusText(status));
  }

  function scheduleRetry(status) {
    clearTimeout(retryTimer);
    retryTimer = null;
    if (status.state === 'error' && !NO_RETRY.has(status.code)) retryTimer = later(() => sync(), RETRY_MS);
  }

  function onStatus(status) {
    showStatus(status);
    scheduleRetry(status);
  }

  function sync() {
    return store.syncAll().then(() => {
      const status = store.status();
      showStatus(status);
      scheduleRetry(status);
    });
  }

  async function connect() {
    if (typeof win.claude?.use !== 'function') return; // local preview: nothing to connect
    connecting = true;
    sidebar.setStatus('Connecting…');
    const finishLoading = () => {
      if (!connecting) return;
      connecting = false;
      clearTimeout(loading);
      showStatus(store.status());
    };
    const loading = later(finishLoading, LOADING_MS);

    capability(win, 'sample').then((s) => {
      sample = s;
      voiceBtn.hidden = !s;
    });
    capability(win, 'desktop').then((d) => {
      desktop = d;
      refreshInstall();
    });

    const [db, user] = await Promise.all([capability(win, 'db'), capability(win, 'user')]);
    let uid = null;
    try {
      uid = user ? await user.id() : null;
    } catch {
      uid = null;
    }
    if (!db || !uid) {
      finishLoading();
      return;
    }

    // same store, same in-memory drafts: text the browser refused to store is never dropped
    store.connect(db, uid);
    try {
      db.collection(`data/users/${uid}`).onSnapshot(
        (snap) => {
          if (snapshotHasNews(snap, (id) => store.get(id))) sync().then(finishLoading);
        },
        () => finishLoading(),
      );
    } catch {
      /* no live updates: online/visibility/retry still sync */
    }
    sync().then(finishLoading);
    win.addEventListener('online', () => sync());
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'visible') sync();
    });
  }

  // ---- page-wide listeners ----

  doc.addEventListener('pointerdown', (event) => {
    if (panel.isOpen() && !panel.el.contains(event.target)) panel.hide();
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (panel.isOpen()) panel.hide();
    else if (phone && sidebarOpen) setSidebar(false);
  });
  win.addEventListener('scroll', () => {
    if (!phone) panel.hide();
  }, { passive: true });
  // only a width change moves the mark: a phone keyboard or toolbar changes the height alone
  watchWidth(win, () => panel.hide());
  // the last words go to the db before the phone locks or the window closes
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') store.flushAll();
  });
  win.addEventListener('pagehide', () => store.flushAll());
  phoneQuery?.addEventListener?.('change', (event) => {
    phone = event.matches;
    sidebarOpen = sidebarDefault();
    panel.hide();
    applyClasses();
  });
  watchKeyboard(win, (offset, up) => {
    app.style.setProperty('--kb', `${offset}px`);
    app.classList.toggle('kb-open', offset > KEYBOARD_OPEN_PX);
    app.classList.toggle('kb-up', up); // Write mode on the phone: the formatting bar needs this
  });
  // Write mode: typing sends the chrome away; a mouse move, a tap at the top or focus on a
  // control brings it back
  mount.addEventListener('keydown', typed);
  mount.addEventListener('input', typed);
  doc.addEventListener('pointermove', (event) => {
    if (event.pointerType && event.pointerType !== 'mouse') return;
    const x = Number(event.clientX) || 0;
    const y = Number(event.clientY) || 0;
    const prev = lastPointer;
    lastPointer = { x, y };
    if (!prev || Math.abs(x - prev.x) + Math.abs(y - prev.y) < POINTER_MOVE_PX) return;
    revealChrome();
  }, { passive: true });
  doc.addEventListener('pointerdown', (event) => {
    if (Number(event.clientY) <= TOP_STRIP_PX) revealChrome();
  }, true);
  doc.addEventListener('focusin', (event) => {
    if (chromeHasFocus(event.target)) revealChrome();
    editorFocused = mount.contains(event.target);
    app.classList.toggle('editor-focus', editorFocused);
  });
  doc.addEventListener('focusout', (event) => {
    if (!event.relatedTarget || !mount.contains(event.relatedTarget)) {
      editorFocused = false;
      app.classList.toggle('editor-focus', false);
    }
  });
  win.setInterval(queueSidebar, 60 * 1000); // keeps "edited 5m ago" honest

  // ---- start ----

  // no fade on the way in: a reload in Write mode opens with the chrome already away
  app.classList.add('settling');
  const nextFrame = (fn) => (win.requestAnimationFrame ? win.requestAnimationFrame(fn) : later(fn, 0));
  nextFrame(() => nextFrame(() => app.classList.remove('settling')));
  store = createStore({ local: storage });
  store.onChange(onStoreChange);
  store.onStatus(onStatus);
  applyClasses();
  const last = pref('open', null);
  const lastDraft = last ? store.get(last) : null;
  if (lastDraft && lastDraft.deletedAt == null) openDraft(last);
  else openFallback();
  sidebar.setStatus(syncStatusText(store.status()));
  store.syncAll(); // local-only: empties 30-day-old trash
  connect();

  return {
    el: app,
    get store() { return store; },
    get editor() { return editor; },
    get openId() { return open.id; },
    setMode,
  };
}
