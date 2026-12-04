import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store/drafts.js';

const DAY = 24 * 60 * 60 * 1000;
const PATH = 'data/users/u1';

// ---- fakes -------------------------------------------------------------

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

function throwingStorage() {
  const fail = () => { throw new Error('QuotaExceededError'); };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

function fakeTimers() {
  let clock = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, ms) { const id = nextId++; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async advance(ms) {
      const target = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].fn();
        await settle();
      }
      clock = target;
      await settle();
    },
    pending: () => timers.size,
  };
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const unavailable = () => ({ code: 'unavailable', message: 'offline' });

/**
 * Mirrors the artifact db shape: collection(path).doc(id).set/get/delete, collection get().
 * Pass the same `docs` map to two fakes to model two devices on one db.
 */
function fakeDb({ docs = new Map(), manual = false, manualGet = false } = {}) {
  const writes = [];
  const deletes = [];
  const gate = []; // manual: resolvers for pending set() calls
  const getGate = []; // manualGet: resolvers for pending collection get() calls
  let failNext = [];
  const db = {
    docs, writes, deletes, gate, getGate,
    offline: false, // every call rejects with `unavailable`
    failSets: null, // every set() rejects with this code
    hangSets: false, // every set() never settles
    failWith(...codes) { failNext = codes; },
    collection(path) {
      return {
        doc(id) {
          const key = `${path}/${id}`;
          return {
            async set(obj) {
              writes.push({ path, id, data: clone(obj) });
              if (db.offline) throw unavailable();
              if (failNext.length) {
                const code = failNext.shift();
                throw { code, message: code };
              }
              if (db.failSets) throw { code: db.failSets, message: db.failSets };
              if (db.hangSets) await new Promise(() => {});
              if (manual) await new Promise((r) => gate.push(r));
              docs.set(key, clone(obj));
            },
            async get() {
              if (db.offline) throw unavailable();
              const has = docs.has(key);
              return { id, exists: has, data: () => (has ? clone(docs.get(key)) : undefined) };
            },
            async delete() {
              if (db.offline) throw unavailable();
              deletes.push(id);
              docs.delete(key);
            },
          };
        },
        async get() {
          if (db.offline) throw unavailable();
          const list = [...docs.entries()]
            .filter(([k]) => k.startsWith(path + '/'))
            .map(([k, v]) => ({ id: k.slice(path.length + 1), exists: true, data: () => clone(v) }));
          if (manualGet) await new Promise((r) => getGate.push(r));
          return { docs: list, size: list.length, empty: list.length === 0 };
        },
      };
    },
  };
  return db;
}

function para(text) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}
const textOf = (d) => d.doc.content[0].content[0].text;

function setup(opts = {}) {
  const timers = fakeTimers();
  const clock = opts.clock ?? { t: opts.start ?? 1000 };
  const now = () => clock.t;
  const local = 'local' in opts ? opts.local : memoryStorage();
  const db = 'db' in opts ? opts.db : fakeDb(opts.dbOpts);
  const store = createStore({
    local, db, userId: 'userId' in opts ? opts.userId : 'u1', now,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, random: () => opts.rand ?? 0.5,
  });
  return {
    store, timers, local, db, clock,
    tick: (ms) => { clock.t += ms; },
    setNow: (v) => { clock.t = v; },
  };
}

/** Two devices (own storage, timers, ids) sharing one db and one wall clock. */
function twoDevices({ phoneDb = {}, computerDb = {} } = {}) {
  const docs = new Map();
  const clock = { t: 1000 };
  const computer = setup({ clock, db: fakeDb({ docs, ...computerDb }), rand: 0.25 });
  const phone = setup({ clock, db: fakeDb({ docs, ...phoneDb }), rand: 0.75 });
  return { docs, clock, computer, phone };
}

const texts = (store) => store.list().map(textOf).sort();

function remoteData(over = {}) {
  return { title: 'Remote', docJson: JSON.stringify(para('remote text')), updatedAt: 500, deletedAt: null, dismissed: [], voiceMarks: [], ...over };
}

// ---- local storage -----------------------------------------------------

test('save writes local storage synchronously', () => {
  const { store, local } = setup();
  store.save({ id: 'd-a', doc: para('Hello there') });
  const stored = JSON.parse(local.getItem('wp:draft:d-a'));
  assert.equal(stored.title, 'Hello there');
  assert.deepEqual(stored.doc, para('Hello there'));
  assert.deepEqual(JSON.parse(local.getItem('wp:index')), ['d-a']);
  assert.equal(store.get('d-a').title, 'Hello there');
});

test('drafts survive a reload from local storage', () => {
  const { local } = setup();
  const first = createStore({ local, db: null, userId: null, now: () => 1 });
  first.save({ id: 'd-a', doc: para('kept') });
  const second = createStore({ local, db: null, userId: null, now: () => 2 });
  assert.equal(second.get('d-a').title, 'kept');
  assert.equal(second.list().length, 1);
});

test('local === null still works in memory', async () => {
  const { store, timers, db } = setup({ local: null });
  store.save({ id: 'd-a', doc: para('memory only') });
  assert.equal(store.list()[0].title, 'memory only');
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
});

test('storage that throws falls back to memory without crashing', () => {
  const { store } = setup({ local: throwingStorage() });
  assert.doesNotThrow(() => store.save({ id: 'd-a', doc: para('still here') }));
  assert.equal(store.get('d-a').title, 'still here');
  assert.doesNotThrow(() => store.remove('d-a'));
  assert.equal(store.trash().length, 1);
});

test('db === null works local-only', async () => {
  const { store, timers, local } = setup({ db: null });
  store.save({ id: 'd-a', doc: para('offline') });
  await timers.advance(5000);
  assert.ok(local.getItem('wp:draft:d-a'));
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.list().length, 1);
  assert.deepEqual(store.status(), { state: 'local-only' });
});

// ---- save / list / trash -------------------------------------------------

test('save stamps updatedAt itself so save({...get(id), doc}) reaches the db', async () => {
  const { store, timers, db, tick } = setup();
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 5 });
  assert.equal(store.get('d-a').updatedAt, 1000, 'caller updatedAt ignored');
  await timers.advance(1500);
  tick(500);
  store.save({ ...store.get('d-a'), doc: para('edited') });
  assert.equal(store.get('d-a').updatedAt, 1500);
  await timers.advance(1500);
  assert.equal(db.writes.length, 2);
  assert.deepEqual(JSON.parse(db.writes[1].data.docJson), para('edited'));
});

test('save keeps updatedAt increasing when the clock does not move', () => {
  const { store } = setup();
  store.save({ id: 'd-a', doc: para('one') });
  store.save({ id: 'd-a', doc: para('two') });
  assert.equal(store.get('d-a').updatedAt, 1001);
});

test('save ignores a caller-supplied syncedAt', async () => {
  const { store, timers } = setup();
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  store.save({ id: 'd-a', doc: para('two'), syncedAt: 0 });
  assert.equal(store.get('d-a').syncedAt, 1000);
});

test('remove hides from list and shows in trash; restore brings it back', () => {
  const { store, tick } = setup();
  store.save({ id: 'd-a', doc: para('keep me') });
  tick(1);
  store.save({ id: 'd-b', doc: para('bin me') });
  tick(10);
  store.remove('d-b');
  assert.deepEqual(store.list().map((d) => d.id), ['d-a']);
  assert.deepEqual(store.trash().map((d) => d.id), ['d-b']);
  assert.equal(store.get('d-b').deletedAt, 1011);
  assert.equal(store.get('d-b').updatedAt, 1011);
  store.restore('d-b');
  assert.deepEqual(store.list().map((d) => d.id), ['d-b', 'd-a']);
  assert.deepEqual(store.trash(), []);
});

test('list is newest first', () => {
  const { store, tick } = setup();
  store.save({ id: 'd-old', doc: para('old') });
  tick(5);
  store.save({ id: 'd-new', doc: para('new') });
  tick(-2);
  store.save({ id: 'd-mid', doc: para('mid') });
  assert.deepEqual(store.list().map((d) => d.id), ['d-new', 'd-mid', 'd-old']);
});

test('onChange fires on save and can be unsubscribed', () => {
  const { store } = setup();
  let calls = 0;
  const off = store.onChange(() => { calls++; });
  store.save({ id: 'd-a', doc: para('x') });
  off();
  store.save({ id: 'd-a', doc: para('y') });
  assert.equal(calls, 1);
});

// ---- debounced db writes -------------------------------------------------

test('two saves within 1500 ms make one db write with the latest doc in docJson', async () => {
  const { store, timers, db } = setup();
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(800);
  store.save({ id: 'd-a', doc: para('two') });
  await timers.advance(1499);
  assert.equal(db.writes.length, 0);
  await timers.advance(1);
  assert.equal(db.writes.length, 1);
  const w = db.writes[0];
  assert.equal(w.path, PATH);
  assert.equal(w.id, 'd-a');
  assert.equal(typeof w.data.docJson, 'string');
  assert.deepEqual(JSON.parse(w.data.docJson), para('two'));
  assert.equal(w.data.doc, undefined);
  assert.equal(w.data.syncedAt, undefined);
  assert.equal(w.data.baseUpdatedAt, 0);
});

test('successful db write sets syncedAt to the written updatedAt', async () => {
  const { store, timers, local } = setup();
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  assert.equal(store.get('d-a').syncedAt, 1000);
  assert.equal(JSON.parse(local.getItem('wp:draft:d-a')).syncedAt, 1000);
  assert.deepEqual(store.status(), { state: 'synced' });
});

test('one write in flight per doc; saves during the flight write the latest once after', async () => {
  const { store, timers, db } = setup({ dbOpts: { manual: true } });
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  store.save({ id: 'd-a', doc: para('two') });
  await timers.advance(1500);
  store.save({ id: 'd-a', doc: para('three') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1, 'no second write while the first is in flight');
  db.gate.shift()();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.deepEqual(JSON.parse(db.writes[1].data.docJson), para('three'));
  db.gate.shift()();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, store.get('d-a').updatedAt);
});

test('unavailable is retried once after a short delay', async () => {
  const { store, timers, db } = setup();
  db.failWith('unavailable');
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  await timers.advance(2000);
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, 1000);
});

test('other errors keep the local copy, report status, and do not loop', async () => {
  const { store, timers, db, local } = setup();
  const seen = [];
  store.onStatus((s) => seen.push(s));
  db.failWith('quota_exceeded');
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  await timers.advance(60000);
  assert.equal(db.writes.length, 1);
  assert.equal(timers.pending(), 0);
  assert.equal(store.get('d-a').syncedAt, 0);
  assert.equal(JSON.parse(local.getItem('wp:draft:d-a')).doc.content[0].content[0].text, 'one');
  assert.deepEqual(seen, [{ state: 'error', code: 'quota_exceeded' }]);
  assert.deepEqual(store.status(), { state: 'error', code: 'quota_exceeded' });
});

test('unavailable twice gives up after one retry', async () => {
  const { store, timers, db } = setup();
  db.failWith('unavailable', 'unavailable');
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(60000);
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, 0);
});

test('a db call that never settles times out, retries once, then frees the doc', async () => {
  const { store, timers, db, tick } = setup();
  db.hangSets = true;
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  await timers.advance(14999);
  assert.equal(db.writes.length, 1, 'still waiting before 15 s');
  await timers.advance(1 + 1000);
  assert.equal(db.writes.length, 2, 'timeout treated like unavailable: one retry');
  await timers.advance(15000);
  assert.deepEqual(store.status(), { state: 'error', code: 'timeout' });
  assert.equal(timers.pending(), 0);
  db.hangSets = false;
  tick(10);
  store.save({ id: 'd-a', doc: para('two') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 3, 'the doc is not stuck in flight');
  assert.deepEqual(store.status(), { state: 'synced' });
});

test('a body over 256 KiB is not sent and reports too_large', async () => {
  const { store, timers, db } = setup();
  store.save({ id: 'd-a', doc: para('x'.repeat(270 * 1024)) });
  await timers.advance(1500);
  assert.equal(db.writes.length, 0);
  assert.deepEqual(store.status(), { state: 'error', code: 'too_large' });
  assert.ok(store.get('d-a'));
});

// ---- syncAll ---------------------------------------------------------------

test('syncAll pulls remote drafts that are missing or newer locally', async () => {
  const { store, db } = setup();
  db.docs.set(`${PATH}/d-r`, remoteData());
  await store.syncAll();
  const d = store.get('d-r');
  assert.equal(d.title, 'Remote');
  assert.deepEqual(d.doc, para('remote text'));
  assert.equal(d.syncedAt, 500);
  assert.equal('baseUpdatedAt' in d, false);
  assert.equal(db.writes.length, 0);
});

test('syncAll writes local drafts that are newer or missing remotely', async () => {
  const { store, db } = setup();
  store.save({ id: 'd-l', doc: para('local only') });
  await store.syncAll();
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].id, 'd-l');
  assert.equal(store.get('d-l').syncedAt, 1000);
});

test('a second syncAll makes no extra writes or copies', async () => {
  const { store, db } = setup();
  store.save({ id: 'd-l', doc: para('local only') });
  db.docs.set(`${PATH}/d-r`, remoteData());
  await store.syncAll();
  const writes = db.writes.length;
  await store.syncAll();
  assert.equal(db.writes.length, writes);
  assert.equal(store.list().length, 2);
});

test('syncAll keeps a conflict copy when both sides changed', async () => {
  const { store, timers, db, setNow } = setup();
  store.save({ id: 'd-a', doc: para('base') });
  await timers.advance(1500); // synced at 1000
  db.docs.set(`${PATH}/d-a`, remoteData({ title: 'Plan', docJson: JSON.stringify(para('from computer')), updatedAt: 2000, baseUpdatedAt: 1000 }));
  setNow(3000);
  store.save({ id: 'd-a', title: 'Plan', doc: para('from phone') });
  await store.syncAll();
  const titles = store.list().map((d) => d.title).sort();
  assert.deepEqual(titles, ['Plan', 'Plan (other copy)']);
  assert.deepEqual(store.get('d-a').doc, para('from phone'));
  const copy = store.list().find((d) => d.id !== 'd-a');
  assert.deepEqual(copy.doc, para('from computer'));
  assert.ok(db.docs.has(`${PATH}/${copy.id}`), 'conflict copy written to db');
  assert.deepEqual(JSON.parse(db.docs.get(`${PATH}/d-a`).docJson), para('from phone'));
});

test('repeated syncAll with failing writes keeps exactly one conflict copy', async () => {
  const { store, timers, db, setNow } = setup();
  store.save({ id: 'd-a', title: 'Plan', doc: para('base') });
  await timers.advance(1500);
  db.docs.set(`${PATH}/d-a`, remoteData({ title: 'Plan', docJson: JSON.stringify(para('from computer')), updatedAt: 2000, baseUpdatedAt: 1000 }));
  setNow(3000);
  store.save({ id: 'd-a', title: 'Plan', doc: para('from phone') });
  db.failSets = 'quota_exceeded';
  await store.syncAll();
  await store.syncAll();
  await store.syncAll();
  const copies = store.list().filter((d) => d.title.endsWith('(other copy)'));
  assert.equal(copies.length, 1);
  assert.deepEqual(copies[0].doc, para('from computer'));
  assert.deepEqual(store.get('d-a').doc, para('from phone'));
  db.failSets = null;
  await store.syncAll();
  assert.equal(store.list().filter((d) => d.title.endsWith('(other copy)')).length, 1);
  assert.deepEqual(JSON.parse(db.docs.get(`${PATH}/d-a`).docJson), para('from phone'));
});

test('a syncAll call during a run causes one more run that sees new remote drafts', async () => {
  const { store, db } = setup({ dbOpts: { manualGet: true } });
  const first = store.syncAll(); // pull starts: db is empty
  await settle();
  db.docs.set(`${PATH}/d-new`, remoteData({ title: 'New on computer' }));
  const second = store.syncAll(); // arrives mid-run
  db.getGate.shift()();
  await settle();
  assert.equal(db.getGate.length, 1, 'a second pull started');
  db.getGate.shift()();
  await Promise.all([first, second]);
  assert.equal(store.get('d-new').title, 'New on computer');
  assert.equal(db.getGate.length, 0, 'no third run');
});

test('syncAll purges trash older than 30 days locally and in db', async () => {
  const { store, db, local, setNow } = setup({ start: 0 });
  store.save({ id: 'd-gone', doc: para('gone') });
  store.remove('d-gone');
  db.docs.set(`${PATH}/d-remote-gone`, remoteData({ deletedAt: 1, updatedAt: 1 }));
  store.save({ id: 'd-fresh', doc: para('fresh') });
  setNow(31 * DAY);
  store.remove('d-fresh');
  await store.syncAll();
  assert.equal(store.get('d-gone'), null);
  assert.equal(store.get('d-remote-gone'), null);
  assert.equal(local.getItem('wp:draft:d-gone'), null);
  assert.ok(!JSON.parse(local.getItem('wp:index')).includes('d-gone'));
  assert.ok(db.deletes.includes('d-gone'));
  assert.ok(db.deletes.includes('d-remote-gone'));
  assert.ok(!db.docs.has(`${PATH}/d-remote-gone`));
  assert.deepEqual(store.trash().map((d) => d.id), ['d-fresh']);
});

test('syncAll survives a db that is unreachable', async () => {
  const db = fakeDb();
  db.collection = () => ({ async get() { throw { code: 'revoked', message: 'no' }; }, doc: () => ({}) });
  const { store } = setup({ db });
  store.save({ id: 'd-a', doc: para('safe') });
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.get('d-a').title, 'safe');
  assert.deepEqual(store.status(), { state: 'error', code: 'revoked' });
});

test('syncAll skips remote docs with unreadable docJson', async () => {
  const { store, db } = setup();
  db.docs.set(`${PATH}/d-bad`, remoteData({ docJson: '{nope' }));
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.get('d-bad'), null);
});

// ---- two devices -------------------------------------------------------------

test('typing after reconnecting, before any syncAll, keeps the other device\'s edit', async () => {
  const { docs, clock, computer, phone } = twoDevices();
  computer.store.save({ id: 'd-a', title: 'Plan', doc: para('base') });
  await computer.timers.advance(1500);
  await phone.store.syncAll();

  // Phone goes offline and edits; its write fails.
  phone.db.offline = true;
  clock.t = 2500;
  phone.store.save({ ...phone.store.get('d-a'), doc: para('phone offline') });
  await phone.timers.advance(5000);
  assert.equal(phone.store.status().state, 'error');

  // Computer edits and writes.
  clock.t = 3000;
  computer.store.save({ ...computer.store.get('d-a'), doc: para('computer') });
  await computer.timers.advance(1500);

  // Phone reconnects and the user keeps typing; the debounced write fires first.
  phone.db.offline = false;
  clock.t = 4000;
  phone.store.save({ ...phone.store.get('d-a'), doc: para('phone offline + more') });
  await phone.timers.advance(1500);
  assert.deepEqual(phone.store.status(), { state: 'synced' });

  await computer.store.syncAll();
  assert.deepEqual(texts(phone.store), ['computer', 'phone offline + more']);
  assert.deepEqual(texts(computer.store), ['computer', 'phone offline + more']);
  assert.equal(docs.size, 2);
  assert.deepEqual(JSON.parse(docs.get(`${PATH}/d-a`).docJson), para('phone offline + more'));
});

test('an older write landing after a newer one does not leave devices different', async () => {
  const { docs, clock, computer, phone } = twoDevices({ phoneDb: { manual: true } });
  computer.store.save({ id: 'd-a', title: 'Plan', doc: para('base') });
  await computer.timers.advance(1500);
  await phone.store.syncAll();

  // Both read the base version; the phone's (older) write lands last.
  clock.t = 2500;
  phone.store.save({ ...phone.store.get('d-a'), doc: para('phone') });
  await phone.timers.advance(1500); // read done, set held
  clock.t = 3000;
  computer.store.save({ ...computer.store.get('d-a'), doc: para('computer') });
  await computer.timers.advance(1500);
  phone.db.gate.shift()();
  await settle();
  assert.deepEqual(JSON.parse(docs.get(`${PATH}/d-a`).docJson), para('phone'), 'db went backwards');

  await computer.store.syncAll();
  await phone.store.syncAll();
  assert.deepEqual(texts(computer.store), ['computer', 'phone']);
  assert.deepEqual(texts(phone.store), ['computer', 'phone']);
  assert.deepEqual(JSON.parse(docs.get(`${PATH}/d-a`).docJson), para('computer'));
  assert.equal(docs.size, 2);
  assert.deepEqual(textOf(phone.store.get('d-a')), 'computer');
});

// ---- final review: storage failure, late db, flush on hide ----------------------

/** Storage that works until `full` is set, then refuses every write (quota exceeded). */
function fillableStorage() {
  const storage = memoryStorage();
  const setItem = storage.setItem;
  storage.full = false;
  storage.setItem = (k, v) => {
    if (storage.full) throw new Error('QuotaExceededError');
    setItem(k, v);
  };
  return storage;
}

test('a refused local write shows in the status and clears once a write succeeds', () => {
  const local = fillableStorage();
  const { store } = setup({ local, db: null });
  const seen = [];
  store.onStatus((s) => seen.push(s));
  store.save({ id: 'd-a', doc: para('one') });
  assert.deepEqual(store.status(), { state: 'local-only' });
  local.full = true;
  store.save({ id: 'd-a', doc: para('two') });
  assert.deepEqual(store.status(), { state: 'local-only', localError: true });
  assert.equal(textOf(store.get('d-a')), 'two', 'the text is still held in memory');
  local.full = false;
  store.save({ id: 'd-a', doc: para('three') });
  assert.deepEqual(store.status(), { state: 'local-only' });
  assert.deepEqual(seen, [{ state: 'local-only', localError: true }, { state: 'local-only' }]);
});

test('a new draft whose index write is refused stays flagged until the index is stored', () => {
  const local = fillableStorage();
  const { store } = setup({ local, db: null });
  local.full = true;
  store.save({ id: 'd-a', doc: para('one') });
  assert.equal(store.status().localError, true);
  local.full = false;
  store.save({ id: 'd-a', doc: para('two') });
  assert.equal(store.status().localError, undefined);
  assert.deepEqual(JSON.parse(local.getItem('wp:index')), ['d-a'], 'index written on the retry');
});

test('connect keeps text that storage refused, and syncs it to the db', async () => {
  const local = fillableStorage();
  const db = fakeDb();
  const { store, timers } = setup({ local, db: null });
  store.save({ id: 'd-a', doc: para('one') });
  local.full = true;
  store.save({ id: 'd-a', doc: para('two') }); // only in memory now
  // what a store rebuilt from storage would see: the older text
  assert.equal(textOf(createStore({ local, now: () => 1 }).get('d-a')), 'one');

  store.connect(db, 'u1');
  assert.deepEqual(store.status(), { state: 'synced', localError: true });
  assert.equal(textOf(store.get('d-a')), 'two');
  const sync = store.syncAll();
  await timers.advance(0);
  await sync;
  assert.deepEqual(JSON.parse(db.docs.get(`${PATH}/d-a`).docJson), para('two'));
});

test('a store connected later writes like one created with the db', async () => {
  const db = fakeDb();
  const { store, timers } = setup({ db: null });
  store.save({ id: 'd-a', doc: para('before') });
  await timers.advance(5000);
  assert.equal(db.writes.length, 0);
  assert.deepEqual(store.status(), { state: 'local-only' });
  store.connect(db, 'u1');
  store.connect(fakeDb(), 'u2'); // a second connect is ignored
  await store.syncAll();
  assert.equal(db.writes.length, 1);
  store.save({ id: 'd-a', doc: para('after') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 2);
  assert.deepEqual(JSON.parse(db.writes[1].data.docJson), para('after'));
  assert.ok(db.writes.every((w) => w.path === PATH));
});

test('flushAll starts pending writes now instead of after the 1.5 s wait', async () => {
  const { store, timers, db } = setup();
  store.save({ id: 'd-a', doc: para('a') });
  store.save({ id: 'd-b', doc: para('b') });
  await timers.advance(100);
  assert.equal(db.writes.length, 0);
  await store.flushAll();
  assert.deepEqual(db.writes.map((w) => w.id).sort(), ['d-a', 'd-b']);
  assert.equal(timers.pending(), 0, 'the debounce timers are gone');
  await timers.advance(5000);
  assert.equal(db.writes.length, 2, 'nothing written twice');
});

test('flushAll keeps one write in flight per doc and writes the latest once after', async () => {
  const { store, timers, db } = setup({ dbOpts: { manual: true } });
  store.save({ id: 'd-a', doc: para('one') });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  store.save({ id: 'd-a', doc: para('two') });
  const flushing = store.flushAll();
  await settle();
  assert.equal(db.writes.length, 1, 'no second write while the first is in flight');
  db.gate.shift()();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.deepEqual(JSON.parse(db.writes[1].data.docJson), para('two'));
  db.gate.shift()();
  await flushing;
  assert.equal(store.get('d-a').syncedAt, store.get('d-a').updatedAt);
});

test('flushAll with nothing pending and no db does nothing', async () => {
  const { store } = setup({ db: null });
  store.save({ id: 'd-a', doc: para('a') });
  await assert.doesNotReject(store.flushAll());
});
