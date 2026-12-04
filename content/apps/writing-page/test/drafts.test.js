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
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

/** Mirrors the artifact db shape: collection(path).doc(id).set/get/delete, collection get(). */
function fakeDb({ manual = false } = {}) {
  const docs = new Map(); // `${path}/${id}` -> data
  const writes = [];
  const deletes = [];
  const gate = []; // manual mode: resolvers for pending set() calls
  let failNext = [];
  const db = {
    docs, writes, deletes, gate,
    failWith(...codes) { failNext = codes; },
    collection(path) {
      return {
        doc(id) {
          const key = `${path}/${id}`;
          return {
            async set(obj) {
              writes.push({ path, id, data: JSON.parse(JSON.stringify(obj)) });
              if (failNext.length) {
                const code = failNext.shift();
                throw { code, message: code };
              }
              if (manual) await new Promise((r) => gate.push(r));
              docs.set(key, JSON.parse(JSON.stringify(obj)));
            },
            async get() {
              const has = docs.has(key);
              return { id, exists: has, data: () => (has ? JSON.parse(JSON.stringify(docs.get(key))) : undefined) };
            },
            async delete() { deletes.push(id); docs.delete(key); },
          };
        },
        async get() {
          const list = [...docs.entries()]
            .filter(([k]) => k.startsWith(path + '/'))
            .map(([k, v]) => ({ id: k.slice(path.length + 1), exists: true, data: () => JSON.parse(JSON.stringify(v)) }));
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

function setup(opts = {}) {
  const timers = fakeTimers();
  let t = opts.start ?? 1000;
  const now = () => t;
  const local = 'local' in opts ? opts.local : memoryStorage();
  const db = 'db' in opts ? opts.db : fakeDb(opts.dbOpts);
  const store = createStore({
    local, db, userId: 'userId' in opts ? opts.userId : 'u1', now,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, random: () => 0.5,
  });
  return { store, timers, local, db, tick: (ms) => { t += ms; }, setNow: (v) => { t = v; } };
}

function remoteData(over = {}) {
  return { title: 'Remote', docJson: JSON.stringify(para('remote text')), updatedAt: 500, deletedAt: null, dismissed: [], voiceMarks: [], ...over };
}

// ---- tests -------------------------------------------------------------

test('save writes local storage synchronously', () => {
  const { store, local } = setup();
  store.save({ id: 'd-a', doc: para('Hello there'), updatedAt: 1000 });
  const stored = JSON.parse(local.getItem('wp:draft:d-a'));
  assert.equal(stored.title, 'Hello there');
  assert.deepEqual(stored.doc, para('Hello there'));
  assert.deepEqual(JSON.parse(local.getItem('wp:index')), ['d-a']);
  assert.equal(store.get('d-a').title, 'Hello there');
});

test('drafts survive a reload from local storage', () => {
  const { local } = setup();
  const first = createStore({ local, db: null, userId: null, now: () => 1 });
  first.save({ id: 'd-a', doc: para('kept'), updatedAt: 5 });
  const second = createStore({ local, db: null, userId: null, now: () => 2 });
  assert.equal(second.get('d-a').title, 'kept');
  assert.equal(second.list().length, 1);
});

test('two saves within 1500 ms make one db write with the latest doc in docJson', async () => {
  const { store, timers, db } = setup();
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(800);
  store.save({ id: 'd-a', doc: para('two'), updatedAt: 1800 });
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
});

test('successful db write sets syncedAt to the written updatedAt', async () => {
  const { store, timers, local } = setup();
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(1500);
  assert.equal(store.get('d-a').syncedAt, 1000);
  assert.equal(JSON.parse(local.getItem('wp:draft:d-a')).syncedAt, 1000);
});

test('save ignores a caller-supplied syncedAt', async () => {
  const { store, timers } = setup();
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(1500);
  store.save({ id: 'd-a', doc: para('two'), updatedAt: 2000, syncedAt: 0 });
  assert.equal(store.get('d-a').syncedAt, 1000);
});

test('one write in flight per doc; saves during the flight write the latest once after', async () => {
  const { store, timers, db } = setup({ dbOpts: { manual: true } });
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  store.save({ id: 'd-a', doc: para('two'), updatedAt: 2000 });
  await timers.advance(1500);
  store.save({ id: 'd-a', doc: para('three'), updatedAt: 3000 });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1, 'no second write while the first is in flight');
  db.gate.shift()();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.deepEqual(JSON.parse(db.writes[1].data.docJson), para('three'));
  db.gate.shift()();
  await settle();
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, 3000);
});

test('unavailable is retried once after a short delay', async () => {
  const { store, timers, db } = setup();
  db.failWith('unavailable');
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
  await timers.advance(2000);
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, 1000);
});

test('other errors keep the local copy and do not loop', async () => {
  const { store, timers, db, local } = setup();
  db.failWith('quota_exceeded');
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(1500);
  await timers.advance(60000);
  assert.equal(db.writes.length, 1);
  assert.equal(timers.pending(), 0);
  assert.equal(store.get('d-a').syncedAt, 0);
  assert.equal(JSON.parse(local.getItem('wp:draft:d-a')).doc.content[0].content[0].text, 'one');
});

test('unavailable twice gives up after one retry', async () => {
  const { store, timers, db } = setup();
  db.failWith('unavailable', 'unavailable');
  store.save({ id: 'd-a', doc: para('one'), updatedAt: 1000 });
  await timers.advance(60000);
  assert.equal(db.writes.length, 2);
  assert.equal(store.get('d-a').syncedAt, 0);
});

test('local === null still works in memory', async () => {
  const { store, timers, db } = setup({ local: null });
  store.save({ id: 'd-a', doc: para('memory only'), updatedAt: 1000 });
  assert.equal(store.list()[0].title, 'memory only');
  await timers.advance(1500);
  assert.equal(db.writes.length, 1);
});

test('storage that throws falls back to memory without crashing', () => {
  const { store } = setup({ local: throwingStorage() });
  assert.doesNotThrow(() => store.save({ id: 'd-a', doc: para('still here'), updatedAt: 1000 }));
  assert.equal(store.get('d-a').title, 'still here');
  assert.doesNotThrow(() => store.remove('d-a'));
  assert.equal(store.trash().length, 1);
});

test('db === null works local-only', async () => {
  const { store, timers, local } = setup({ db: null });
  store.save({ id: 'd-a', doc: para('offline'), updatedAt: 1000 });
  await timers.advance(5000);
  assert.ok(local.getItem('wp:draft:d-a'));
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.list().length, 1);
});

test('remove hides from list and shows in trash; restore brings it back', () => {
  const { store, tick } = setup();
  store.save({ id: 'd-a', doc: para('keep me'), updatedAt: 1000 });
  store.save({ id: 'd-b', doc: para('bin me'), updatedAt: 1001 });
  tick(10);
  store.remove('d-b');
  assert.deepEqual(store.list().map((d) => d.id), ['d-a']);
  assert.deepEqual(store.trash().map((d) => d.id), ['d-b']);
  assert.equal(store.get('d-b').deletedAt, 1010);
  assert.equal(store.get('d-b').updatedAt, 1010);
  store.restore('d-b');
  assert.deepEqual(store.list().map((d) => d.id), ['d-b', 'd-a']);
  assert.deepEqual(store.trash(), []);
});

test('list is newest first', () => {
  const { store } = setup();
  store.save({ id: 'd-old', doc: para('old'), updatedAt: 1 });
  store.save({ id: 'd-new', doc: para('new'), updatedAt: 9 });
  store.save({ id: 'd-mid', doc: para('mid'), updatedAt: 5 });
  assert.deepEqual(store.list().map((d) => d.id), ['d-new', 'd-mid', 'd-old']);
});

test('onChange fires on save and can be unsubscribed', () => {
  const { store } = setup();
  let calls = 0;
  const off = store.onChange(() => { calls++; });
  store.save({ id: 'd-a', doc: para('x'), updatedAt: 1 });
  off();
  store.save({ id: 'd-a', doc: para('y'), updatedAt: 2 });
  assert.equal(calls, 1);
});

test('syncAll pulls remote drafts that are missing or newer locally', async () => {
  const { store, db } = setup();
  db.docs.set(`${PATH}/d-r`, remoteData());
  await store.syncAll();
  const d = store.get('d-r');
  assert.equal(d.title, 'Remote');
  assert.deepEqual(d.doc, para('remote text'));
  assert.equal(d.syncedAt, 500);
  assert.equal(db.writes.length, 0);
});

test('syncAll writes local drafts that are newer or missing remotely', async () => {
  const { store, db } = setup();
  store.save({ id: 'd-l', doc: para('local only'), updatedAt: 1000 });
  await store.syncAll();
  assert.equal(db.writes.length, 1);
  assert.equal(db.writes[0].id, 'd-l');
  assert.equal(store.get('d-l').syncedAt, 1000);
});

test('syncAll keeps a conflict copy when both sides changed', async () => {
  const { store, timers, db } = setup();
  store.save({ id: 'd-a', doc: para('base'), updatedAt: 1000 });
  await timers.advance(1500); // synced at 1000
  db.docs.set(`${PATH}/d-a`, remoteData({ title: 'Plan', docJson: JSON.stringify(para('from computer')), updatedAt: 2000 }));
  store.save({ id: 'd-a', title: 'Plan', doc: para('from phone'), updatedAt: 3000 });
  await store.syncAll();
  const titles = store.list().map((d) => d.title).sort();
  assert.deepEqual(titles, ['Plan', 'Plan (other copy)']);
  assert.deepEqual(store.get('d-a').doc, para('from phone'));
  const copy = store.list().find((d) => d.id !== 'd-a');
  assert.deepEqual(copy.doc, para('from computer'));
  assert.ok(db.docs.has(`${PATH}/${copy.id}`), 'conflict copy written to db');
  assert.deepEqual(JSON.parse(db.docs.get(`${PATH}/d-a`).docJson), para('from phone'));
});

test('syncAll purges trash older than 30 days locally and in db', async () => {
  const { store, db, local, setNow } = setup({ start: 0 });
  store.save({ id: 'd-gone', doc: para('gone'), updatedAt: 0 });
  store.remove('d-gone');
  db.docs.set(`${PATH}/d-remote-gone`, remoteData({ deletedAt: 1, updatedAt: 1 }));
  store.save({ id: 'd-fresh', doc: para('fresh'), updatedAt: 0 });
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
  store.save({ id: 'd-a', doc: para('safe'), updatedAt: 1 });
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.get('d-a').title, 'safe');
});

test('syncAll skips remote docs with unreadable docJson', async () => {
  const { store, db } = setup();
  db.docs.set(`${PATH}/d-bad`, remoteData({ docJson: '{nope' }));
  await assert.doesNotReject(store.syncAll());
  assert.equal(store.get('d-bad'), null);
});
