// Draft store: browser storage first (synchronous, never loses a draft), then the
// artifact db so the same drafts show on every device.
import { merge, purgeTrash, titleOf, newDraftId } from './merge.js';

export { merge, purgeTrash, titleOf, newDraftId };

const DEBOUNCE_MS = 1500;
const INDEX_KEY = 'wp:index';
const draftKey = (id) => `wp:draft:${id}`;

/** Draft → db body. The doc goes in as a JSON string (dodges the db depth cap); syncedAt stays local. */
export function toDb(draft) {
  return {
    title: draft.title,
    docJson: JSON.stringify(draft.doc),
    updatedAt: draft.updatedAt,
    deletedAt: draft.deletedAt,
    dismissed: draft.dismissed,
    voiceMarks: draft.voiceMarks,
  };
}

/** db body → Draft. Throws if docJson is unreadable. A remote copy is in sync with itself. */
export function fromDb(id, data) {
  const updatedAt = Number(data.updatedAt) || 0;
  return {
    id,
    title: typeof data.title === 'string' ? data.title : '',
    doc: JSON.parse(data.docJson),
    updatedAt,
    syncedAt: updatedAt,
    deletedAt: data.deletedAt ?? null,
    dismissed: Array.isArray(data.dismissed) ? data.dismissed : [],
    voiceMarks: Array.isArray(data.voiceMarks) ? data.voiceMarks : [],
  };
}

/** Local storage wrapper: every call is try/catch'd so a throwing Storage falls back to memory. */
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
    write(key, value) { attempt(() => storage.setItem(key, JSON.stringify(value))); },
    remove(key) { attempt(() => storage.removeItem(key)); },
  };
}

function normalize(draft, existing, now) {
  const doc = draft.doc ?? existing?.doc ?? { type: 'doc', content: [] };
  return {
    id: draft.id,
    title: draft.title ?? titleOf(doc),
    doc,
    updatedAt: draft.updatedAt ?? now,
    syncedAt: existing?.syncedAt ?? 0, // store-managed: callers can't reset it
    deletedAt: 'deletedAt' in draft ? draft.deletedAt ?? null : existing?.deletedAt ?? null,
    dismissed: draft.dismissed ?? existing?.dismissed ?? [],
    voiceMarks: draft.voiceMarks ?? existing?.voiceMarks ?? [],
  };
}

export function createStore({
  local = null,
  db = null,
  userId = null,
  now = Date.now,
  setTimeout: setTimer = globalThis.setTimeout,
  clearTimeout: clearTimer = globalThis.clearTimeout,
  random = Math.random,
} = {}) {
  const storage = safeStorage(local);
  const drafts = new Map();
  const listeners = new Set();
  const timers = new Map(); // id -> debounce timer
  const inFlight = new Map(); // id -> promise of the running write loop
  const dirtyDuringFlight = new Set();
  let syncing = null;

  const synced = () => Boolean(db && userId);
  const collection = () => db.collection('data/users/' + userId);

  // ---- local ----------------------------------------------------------

  for (const id of storage.read(INDEX_KEY) || []) {
    const d = storage.read(draftKey(id));
    if (d && d.id === id && d.doc) drafts.set(id, { ...normalize(d, null, 0), syncedAt: d.syncedAt || 0 });
  }

  function writeIndex() {
    storage.write(INDEX_KEY, [...drafts.keys()]);
  }

  function putLocal(draft) {
    const isNew = !drafts.has(draft.id);
    drafts.set(draft.id, draft);
    storage.write(draftKey(draft.id), draft);
    if (isNew) writeIndex();
  }

  function dropLocal(id) {
    drafts.delete(id);
    storage.remove(draftKey(id));
    writeIndex();
    if (timers.has(id)) { clearTimer(timers.get(id)); timers.delete(id); }
  }

  function emit() {
    for (const cb of listeners) {
      try { cb(); } catch { /* a broken listener must not stop saving */ }
    }
  }

  // ---- db -------------------------------------------------------------

  const wait = (ms) => new Promise((resolve) => setTimer(resolve, ms));

  /** Run a db call; on `unavailable` retry once after a short random delay. Other errors rethrow. */
  async function withRetry(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err?.code !== 'unavailable') throw err;
      await wait(200 + Math.floor(random() * 800));
      return fn();
    }
  }

  async function writeOnce(id) {
    const draft = drafts.get(id);
    if (!draft || draft.updatedAt <= draft.syncedAt) return; // only write real changes
    try {
      await withRetry(() => collection().doc(id).set(toDb(draft)));
    } catch {
      return; // keep the local copy; the next syncAll tries again
    }
    const current = drafts.get(id);
    if (current && draft.updatedAt > current.syncedAt) {
      putLocal({ ...current, syncedAt: draft.updatedAt });
    }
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
      do {
        dirtyDuringFlight.delete(id);
        await writeOnce(id);
      } while (dirtyDuringFlight.has(id));
      inFlight.delete(id);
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
    try { await withRetry(() => collection().doc(id).delete()); } catch { /* retried next sync */ }
  }

  async function pullRemote() {
    try {
      const snap = await withRetry(() => collection().get());
      const remote = new Map();
      for (const doc of snap.docs) {
        try { remote.set(doc.id, fromDb(doc.id, doc.data())); } catch { /* unreadable doc: skip */ }
      }
      return remote;
    } catch {
      return null; // offline or not allowed: stay local
    }
  }

  function uniqueId() {
    let id;
    do { id = newDraftId(now(), random); } while (drafts.has(id));
    return id;
  }

  async function runSync() {
    const remote = synced() ? await pullRemote() : null;
    const toWrite = new Set();

    if (remote) {
      const ids = new Set([...drafts.keys(), ...remote.keys()]);
      for (const id of ids) {
        const mine = drafts.get(id) || null;
        const theirs = remote.get(id) || null;
        const { keep, conflictCopy } = merge(mine, theirs, { newId: uniqueId });
        if (keep === theirs && keep !== mine) {
          putLocal({ ...theirs, syncedAt: theirs.updatedAt });
        } else if (!theirs || keep.updatedAt > theirs.updatedAt) {
          toWrite.add(id);
        } else if (keep.updatedAt > keep.syncedAt) {
          putLocal({ ...keep, syncedAt: keep.updatedAt }); // db already has this version
        }
        if (conflictCopy) {
          putLocal(conflictCopy);
          toWrite.add(conflictCopy.id);
        }
      }
    }

    const { purge } = purgeTrash([...drafts.values()], now());
    for (const id of purge) {
      dropLocal(id);
      toWrite.delete(id);
    }
    emit();

    const work = [...toWrite].map(flush);
    if (synced() && remote) work.push(...purge.map(deleteRemote));
    await Promise.all(work);
  }

  // ---- public API -----------------------------------------------------

  const copy = (d) => (d ? { ...d } : null);

  /** Writes local storage immediately; the db write follows after 1.5 s of quiet. */
  function save(draft) {
    const saved = normalize(draft, drafts.get(draft.id), now());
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
      const t = now();
      return save({ ...d, deletedAt: t, updatedAt: t });
    },
    restore(id) {
      const d = drafts.get(id);
      if (!d) return null;
      return save({ ...d, deletedAt: null, updatedAt: now() });
    },
    /** Pull the user's drafts, merge each, write winners back, purge 30-day-old trash. Never rejects. */
    syncAll() {
      if (!syncing) {
        syncing = runSync().catch(() => {}).finally(() => { syncing = null; });
      }
      return syncing;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
