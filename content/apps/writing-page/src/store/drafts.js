// Draft store: browser storage first (synchronous, never loses a draft), then the
// artifact db so the same drafts show on every device.
//
// Sync model, per draft:
//   updatedAt — when this device last changed the draft (stamped by the store).
//   syncedAt  — the db version (its updatedAt) this local copy is based on: set
//               after a successful write, after adopting a remote copy, and when a
//               remote version has been seen and kept as a conflict copy.
// Every db write reads the remote copy first and runs it through `merge`, so a
// write never silently replaces another device's edit. Each write also carries
// `baseUpdatedAt` (the version it was based on) so the other device can tell when
// a write landed without seeing its version (non-atomic read-then-write, or a
// write queued offline) and keep a conflict copy.
import { merge, purgeTrash, titleOf, newDraftId, sameDoc } from './merge.js';

export { merge, purgeTrash, titleOf, newDraftId };

const DEBOUNCE_MS = 1500;
const DB_TIMEOUT_MS = 15000;
const MAX_BODY_BYTES = 256 * 1024;
const INDEX_KEY = 'wp:index';
const draftKey = (id) => `wp:draft:${id}`;

/** Draft → db body. The doc goes in as a JSON string (dodges the db depth cap); syncedAt stays local. */
export function toDb(draft) {
  return {
    title: draft.title,
    docJson: JSON.stringify(draft.doc),
    updatedAt: draft.updatedAt,
    baseUpdatedAt: draft.syncedAt || 0,
    deletedAt: draft.deletedAt,
    dismissed: draft.dismissed,
    voiceMarks: draft.voiceMarks,
  };
}

/**
 * db body → remote Draft (plus transport field `baseUpdatedAt` for `merge`).
 * Throws if docJson is unreadable. A remote copy is in sync with itself.
 */
export function fromDb(id, data) {
  const updatedAt = Number(data.updatedAt) || 0;
  const base = Number(data.baseUpdatedAt);
  return {
    id,
    title: typeof data.title === 'string' ? data.title : '',
    doc: JSON.parse(data.docJson),
    updatedAt,
    syncedAt: updatedAt,
    deletedAt: data.deletedAt ?? null,
    dismissed: Array.isArray(data.dismissed) ? data.dismissed : [],
    voiceMarks: Array.isArray(data.voiceMarks) ? data.voiceMarks : [],
    ...(Number.isFinite(base) ? { baseUpdatedAt: base } : {}),
  };
}

/**
 * Local storage wrapper: every call is try/catch'd so a throwing Storage falls back to memory.
 * write/remove return false when the browser refused (quota full, storage blocked).
 */
function safeStorage(storage) {
  const attempt = (fn, fallback) => {
    if (!storage) return fallback;
    try { return fn(); } catch { return fallback; }
  };
  return {
    read(key) {
      return attempt(() => {
        const raw = storage.getItem(key);
        return raw == null ? null : JSON.parse(raw);
      }, null);
    },
    // no storage given = memory on purpose: nothing to fail
    write(key, value) { return !storage || attempt(() => { storage.setItem(key, JSON.stringify(value)); return true; }, false); },
    remove(key) { return !storage || attempt(() => { storage.removeItem(key); return true; }, false); },
  };
}

/** Fill a draft's fields from the caller's object, falling back to the stored copy. */
function normalize(draft, existing) {
  const doc = draft.doc ?? existing?.doc ?? { type: 'doc', content: [] };
  return {
    id: draft.id,
    title: draft.title ?? titleOf(doc),
    doc,
    updatedAt: draft.updatedAt ?? existing?.updatedAt ?? 0,
    syncedAt: existing?.syncedAt ?? 0,
    deletedAt: 'deletedAt' in draft ? draft.deletedAt ?? null : existing?.deletedAt ?? null,
    dismissed: draft.dismissed ?? existing?.dismissed ?? [],
    voiceMarks: draft.voiceMarks ?? existing?.voiceMarks ?? [],
  };
}

function withoutTransport(remote) {
  const { baseUpdatedAt: _base, ...draft } = remote;
  return draft;
}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

export function createStore({
  local = null,
  db: initialDb = null,
  userId: initialUserId = null,
  now = Date.now,
  setTimeout: setTimer = globalThis.setTimeout,
  clearTimeout: clearTimer = globalThis.clearTimeout,
  random = Math.random,
} = {}) {
  const storage = safeStorage(local);
  const drafts = new Map();
  const listeners = new Set();
  const statusListeners = new Set();
  const timers = new Map(); // id -> debounce timer
  const inFlight = new Map(); // id -> promise of the running write loop
  const dirtyDuringFlight = new Set();
  const touched = new Map(); // id -> seq of the last direct db read/write for it
  let seq = 0;
  let syncing = null;
  let rerun = false;
  // the db can arrive after the page has started (connect): same store, same in-memory drafts
  let db = initialDb;
  let userId = initialUserId;

  const synced = () => Boolean(db && userId);
  const collection = () => db.collection('data/users/' + userId);
  let cloud = synced() ? { state: 'synced' } : { state: 'local-only' };
  // keys the browser refused to store: the text then lives only in memory until a write succeeds
  const unsaved = new Set();

  // ---- local ----------------------------------------------------------

  for (const id of storage.read(INDEX_KEY) || []) {
    const d = storage.read(draftKey(id));
    if (d && d.id === id && d.doc) drafts.set(id, normalize(d, { syncedAt: d.syncedAt || 0 }));
  }

  function notify(set, value) {
    for (const cb of set) {
      try { cb(value); } catch { /* a broken listener must not stop saving */ }
    }
  }
  const emit = () => notify(listeners);

  /** Cloud state plus `localError: true` while some text could not be stored on this device. */
  function currentStatus() {
    return unsaved.size ? { ...cloud, localError: true } : { ...cloud };
  }

  function changeStatus(fn) {
    const before = JSON.stringify(currentStatus());
    fn();
    const after = currentStatus();
    if (JSON.stringify(after) !== before) notify(statusListeners, after);
  }

  function setStatus(next) {
    changeStatus(() => { cloud = next; });
  }
  const dbOk = () => setStatus({ state: 'synced' });
  const dbFailed = (err) => setStatus({ state: 'error', code: err?.code || 'unknown' });

  /** Record whether the browser kept `key`; report it through the status. */
  function noteLocal(key, ok) {
    if (ok === unsaved.has(key)) changeStatus(() => (ok ? unsaved.delete(key) : unsaved.add(key)));
  }

  function writeIndex() {
    noteLocal(INDEX_KEY, storage.write(INDEX_KEY, [...drafts.keys()]));
  }

  function putLocal(draft) {
    const isNew = !drafts.has(draft.id);
    drafts.set(draft.id, draft);
    noteLocal(draftKey(draft.id), storage.write(draftKey(draft.id), draft));
    if (isNew || unsaved.has(INDEX_KEY)) writeIndex();
  }

  function dropLocal(id) {
    drafts.delete(id);
    storage.remove(draftKey(id));
    noteLocal(draftKey(id), true); // gone on purpose: nothing left to keep
    writeIndex();
    if (timers.has(id)) { clearTimer(timers.get(id)); timers.delete(id); }
  }

  // ---- db calls -------------------------------------------------------

  const wait = (ms) => new Promise((resolve) => setTimer(resolve, ms));

  /** One db call with a time limit: a call that never settles must not stall syncing. */
  function timed(fn) {
    return new Promise((resolve, reject) => {
      const timer = setTimer(() => reject({ code: 'timeout', message: 'db call timed out' }), DB_TIMEOUT_MS);
      Promise.resolve().then(fn).then(
        (value) => { clearTimer(timer); resolve(value); },
        (err) => { clearTimer(timer); reject(err); },
      );
    });
  }

  /** Run a db call; on `unavailable` or a timeout retry once after a short random delay. */
  async function dbCall(fn) {
    try {
      return await timed(fn);
    } catch (err) {
      if (err?.code !== 'unavailable' && err?.code !== 'timeout') throw err;
      await wait(200 + Math.floor(random() * 800));
      return timed(fn);
    }
  }

  /** Remote copy of one draft, or null when missing. An unreadable docJson counts as missing (local overwrites it). */
  async function readRemote(id) {
    const snap = await dbCall(() => collection().doc(id).get());
    if (!snap || !snap.exists) return null;
    try { return fromDb(id, snap.data()); } catch { return null; }
  }

  async function pullRemote() {
    try {
      const snap = await dbCall(() => collection().get());
      dbOk();
      const remote = new Map();
      for (const doc of snap.docs) {
        try { remote.set(doc.id, fromDb(doc.id, doc.data())); } catch { /* unreadable doc: treated as missing */ }
      }
      return remote;
    } catch (err) {
      dbFailed(err);
      return null; // offline or not allowed: stay local
    }
  }

  // ---- merge one draft against its remote copy -------------------------

  function uniqueId() {
    let id;
    do { id = newDraftId(now(), random); } while (drafts.has(id));
    return id;
  }

  /**
   * Apply `merge` for one id against `theirs` (remote copy or null).
   * Updates local state; returns whether this id must be written and which
   * conflict copies were created (they need writing too).
   */
  function reconcile(id, theirs) {
    const mine = drafts.get(id) || null;
    const result = { write: false, copies: [], changed: false };
    if (!mine && !theirs) return result;

    const { keep, conflictCopy } = merge(mine, theirs, { newId: uniqueId });
    if (conflictCopy) {
      putLocal(conflictCopy);
      result.copies.push(conflictCopy.id);
      result.changed = true;
    }

    if (keep === theirs) { // remote wins (or local missing): adopt it
      putLocal({ ...withoutTransport(theirs), syncedAt: theirs.updatedAt });
      result.changed = true;
      return result;
    }

    if (theirs && theirs.updatedAt === mine.updatedAt && sameDoc(theirs.doc, mine.doc)) {
      if (mine.syncedAt !== mine.updatedAt) putLocal({ ...mine, syncedAt: mine.updatedAt });
      return result; // db already has this version
    }

    // Local wins: base it on what the db holds now (so the same remote version is
    // never copied twice) and make sure it is strictly newer than that version.
    const updatedAt = theirs && mine.updatedAt <= theirs.updatedAt ? theirs.updatedAt + 1 : mine.updatedAt;
    putLocal({ ...mine, updatedAt, syncedAt: theirs ? theirs.updatedAt : 0 });
    result.write = true;
    return result;
  }

  // ---- writes ---------------------------------------------------------

  /** Read the remote copy, merge, then write the winner. Returns ids of conflict copies made. */
  async function writeOnce(id) {
    const before = drafts.get(id);
    if (!before || before.updatedAt === before.syncedAt) return [];
    touched.set(id, ++seq);

    let theirs;
    try {
      theirs = await readRemote(id);
    } catch (err) {
      dbFailed(err);
      return []; // keep the local copy; the next save or syncAll tries again
    }
    touched.set(id, ++seq);
    const { write, copies, changed } = reconcile(id, theirs);
    if (changed) emit();
    if (!write) { dbOk(); return copies; }

    const draft = drafts.get(id);
    const body = toDb(draft);
    if (byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) {
      dbFailed({ code: 'too_large' });
      return copies;
    }
    try {
      await dbCall(() => collection().doc(id).set(body));
    } catch (err) {
      dbFailed(err);
      return copies;
    }
    touched.set(id, ++seq);
    dbOk();
    const current = drafts.get(id);
    if (current) putLocal({ ...current, syncedAt: draft.updatedAt }); // the db now holds this version
    return copies;
  }

  /** Write now; at most one write per doc in flight, the latest state written once after it. */
  function flush(id) {
    if (timers.has(id)) { clearTimer(timers.get(id)); timers.delete(id); }
    if (!synced()) return Promise.resolve();
    if (inFlight.has(id)) {
      dirtyDuringFlight.add(id);
      return inFlight.get(id);
    }
    const run = (async () => {
      const copies = [];
      do {
        dirtyDuringFlight.delete(id);
        copies.push(...await writeOnce(id));
      } while (dirtyDuringFlight.has(id));
      inFlight.delete(id);
      await Promise.all(copies.map(flush));
    })();
    inFlight.set(id, run);
    return run;
  }

  function scheduleWrite(id) {
    if (!synced()) return;
    if (timers.has(id)) clearTimer(timers.get(id));
    timers.set(id, setTimer(() => { timers.delete(id); flush(id); }, DEBOUNCE_MS));
  }

  async function deleteRemote(id) {
    try {
      await dbCall(() => collection().doc(id).delete());
    } catch (err) {
      dbFailed(err); // retried next sync
    }
  }

  // ---- full sync ------------------------------------------------------

  async function runSync() {
    const pulledAt = seq;
    const remote = synced() ? await pullRemote() : null;
    const toWrite = new Set();

    if (remote) {
      const ids = new Set([...drafts.keys(), ...remote.keys()]);
      for (const id of ids) {
        // A write for this id ran during or after the pull: the pulled copy is stale.
        // Let flush re-read it instead of merging against old data.
        if (inFlight.has(id) || (touched.get(id) ?? -1) > pulledAt) {
          toWrite.add(id);
          continue;
        }
        const { write, copies } = reconcile(id, remote.get(id) || null);
        if (write) toWrite.add(id);
        copies.forEach((c) => toWrite.add(c));
      }
    }

    const { purge } = purgeTrash([...drafts.values()], now());
    for (const id of purge) {
      dropLocal(id);
      toWrite.delete(id);
    }
    emit();

    const work = [...toWrite].map(flush);
    if (remote) work.push(...purge.map(deleteRemote));
    await Promise.all(work);
  }

  // ---- public API -----------------------------------------------------

  const copy = (d) => (d ? { ...d } : null);

  /**
   * Writes local storage immediately; the db write follows after 1.5 s of quiet.
   * updatedAt is always stamped here (never trusted from the caller).
   */
  function save(draft) {
    const existing = drafts.get(draft.id);
    const stamp = existing ? Math.max(now(), existing.updatedAt + 1) : now();
    const saved = { ...normalize(draft, existing), updatedAt: stamp };
    putLocal(saved);
    emit();
    scheduleWrite(saved.id);
    return copy(saved);
  }

  return {
    list() {
      return [...drafts.values()].filter((d) => d.deletedAt == null)
        .sort((a, b) => b.updatedAt - a.updatedAt).map(copy);
    },
    trash() {
      return [...drafts.values()].filter((d) => d.deletedAt != null)
        .sort((a, b) => b.deletedAt - a.deletedAt).map(copy);
    },
    get(id) {
      return copy(drafts.get(id));
    },
    save,
    remove(id) {
      const d = drafts.get(id);
      if (!d) return null;
      return save({ ...d, deletedAt: now() });
    },
    restore(id) {
      const d = drafts.get(id);
      if (!d) return null;
      return save({ ...d, deletedAt: null });
    },
    /**
     * Pull the user's drafts, merge each, write winners back, purge 30-day-old trash.
     * Never rejects. A call during a run queues exactly one more run.
     */
    syncAll() {
      if (syncing) {
        rerun = true;
        return syncing;
      }
      syncing = (async () => {
        do {
          rerun = false;
          try { await runSync(); } catch { /* never reject */ }
        } while (rerun);
        syncing = null;
      })();
      return syncing;
    },
    /**
     * Start every pending (debounced) db write now, e.g. when the page is being hidden.
     * One write in flight per doc still holds: a doc mid-write writes its latest state once after.
     */
    flushAll() {
      return Promise.all([...timers.keys()].map(flush));
    },
    /**
     * Attach the db once it is known (it arrives after the page has started). The drafts in
     * memory are kept as they are, never re-read from storage; call syncAll() next.
     */
    connect(nextDb, nextUserId) {
      if (!nextDb || !nextUserId || synced()) return;
      db = nextDb;
      userId = nextUserId;
      setStatus({ state: 'synced' });
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    /**
     * Current state: {state: "synced" | "local-only" | "error", code?, localError?}.
     * localError: true while some text could not be stored in this browser (it is in memory only).
     */
    status() {
      return currentStatus();
    },
    /** cb(status) whenever the status changes. Returns an unsubscribe function. */
    onStatus(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
  };
}
