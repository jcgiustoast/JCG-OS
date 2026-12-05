import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge, purgeTrash, titleOf, newDraftId } from '../src/store/merge.js';

const DAY = 24 * 60 * 60 * 1000;

function para(text) {
  return { type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined };
}
function docOf(...blocks) {
  return { type: 'doc', content: blocks };
}
function draft(over = {}) {
  return {
    id: 'd-1', title: 'A', doc: docOf(para('one')), updatedAt: 100, syncedAt: 100,
    deletedAt: null, dismissed: [], voiceMarks: [], ...over,
  };
}

test('remote newer wins when local has no unsynced edits', () => {
  const local = draft({ updatedAt: 100, syncedAt: 100 });
  const remote = draft({ updatedAt: 200, doc: docOf(para('two')) });
  const r = merge(local, remote);
  assert.equal(r.keep, remote);
  assert.equal(r.conflictCopy, null);
});

test('local newer wins when remote has not changed since last sync', () => {
  const local = draft({ updatedAt: 300, syncedAt: 100, doc: docOf(para('edited')) });
  const remote = draft({ updatedAt: 100 });
  const r = merge(local, remote);
  assert.equal(r.keep, local);
  assert.equal(r.conflictCopy, null);
});

test('both changed since last sync keeps a conflict copy', () => {
  const local = draft({ title: 'Mine', updatedAt: 300, syncedAt: 100, doc: docOf(para('phone')) });
  const remote = draft({ title: 'Mine', updatedAt: 250, doc: docOf(para('computer')) });
  const r = merge(local, remote, { newId: () => 'd-copy' });
  assert.equal(r.keep, local);
  assert.ok(r.conflictCopy);
  assert.equal(r.conflictCopy.id, 'd-copy');
  assert.equal(r.conflictCopy.title, 'Mine (other copy)');
  assert.deepEqual(r.conflictCopy.doc, remote.doc);
  assert.equal(r.conflictCopy.syncedAt, 0);
});

test('conflict where remote is newer copies the local version', () => {
  const local = draft({ updatedAt: 250, syncedAt: 100, doc: docOf(para('phone')) });
  const remote = draft({ updatedAt: 300, doc: docOf(para('computer')) });
  const r = merge(local, remote);
  assert.equal(r.keep, remote);
  assert.deepEqual(r.conflictCopy.doc, local.doc);
  assert.notEqual(r.conflictCopy.id, local.id);
  assert.match(r.conflictCopy.id, /^d-[0-9a-z]+-[0-9a-z]+$/);
});

test('identical docs give no conflict copy even when both changed', () => {
  const local = draft({ updatedAt: 300, syncedAt: 100, dismissed: ['x'] });
  const remote = draft({ updatedAt: 250 });
  const r = merge(local, remote);
  assert.equal(r.keep, local);
  assert.equal(r.conflictCopy, null);
});

test('null sides are handled', () => {
  const d = draft();
  assert.deepEqual(merge(d, null), { keep: d, conflictCopy: null });
  assert.deepEqual(merge(null, d), { keep: d, conflictCopy: null });
  assert.deepEqual(merge(null, null), { keep: null, conflictCopy: null });
});

test('db that went backwards (older write landed late) keeps the remote as a conflict copy', () => {
  const local = draft({ updatedAt: 3000, syncedAt: 3000, doc: docOf(para('computer')) });
  const remote = draft({ updatedAt: 2500, baseUpdatedAt: 1000, doc: docOf(para('phone')) });
  const r = merge(local, remote, { newId: () => 'd-copy' });
  assert.equal(r.keep, local);
  assert.deepEqual(r.conflictCopy.doc, remote.doc);
  assert.equal('baseUpdatedAt' in r.conflictCopy, false);
});

test('remote written without seeing our version keeps ours as a conflict copy', () => {
  const local = draft({ updatedAt: 2000, syncedAt: 2000, doc: docOf(para('ours')) });
  const remote = draft({ updatedAt: 3000, baseUpdatedAt: 1000, doc: docOf(para('theirs')) });
  const r = merge(local, remote);
  assert.equal(r.keep, remote);
  assert.deepEqual(r.conflictCopy.doc, local.doc);
});

test('remote based on our version is a plain update', () => {
  const local = draft({ updatedAt: 2000, syncedAt: 2000, doc: docOf(para('ours')) });
  const remote = draft({ updatedAt: 3000, baseUpdatedAt: 2000, doc: docOf(para('theirs')) });
  assert.deepEqual(merge(local, remote), { keep: remote, conflictCopy: null });
});

test('exact updatedAt tie with different docs picks the same winner on both devices', () => {
  const a = draft({ updatedAt: 500, syncedAt: 100, doc: docOf(para('aaa')) });
  const b = draft({ updatedAt: 500, syncedAt: 100, doc: docOf(para('bbb')) });
  assert.deepEqual(merge(a, b).keep.doc, merge(b, a).keep.doc);
});

test('purgeTrash keeps 29-day-old trash and purges 31-day-old trash', () => {
  const now = 100 * DAY;
  const drafts = [
    draft({ id: 'live' }),
    draft({ id: 'young', deletedAt: now - 29 * DAY }),
    draft({ id: 'old', deletedAt: now - 31 * DAY }),
  ];
  const r = purgeTrash(drafts, now);
  assert.deepEqual(r.purge, ['old']);
  assert.deepEqual(r.keep.map((d) => d.id), ['live', 'young']);
});

test('titleOf uses the first heading text', () => {
  const doc = docOf(
    para('intro line'),
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'My ' }, { type: 'text', text: 'Title' }] },
  );
  assert.equal(titleOf(doc), 'My Title');
});

test('titleOf falls back to the first 60 chars of the first paragraph', () => {
  const long = 'a'.repeat(50) + ' bbbbbbbbbbbbbbbbbbbb';
  assert.equal(titleOf(docOf(para(''), para(long))), long.slice(0, 60));
});

test('titleOf reads paragraphs inside lists and turns hard breaks into spaces', () => {
  const doc = docOf({
    type: 'bullet_list',
    content: [{
      type: 'list_item',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'first' }, { type: 'hard_break' }, { type: 'text', text: 'second' }] }],
    }],
  });
  assert.equal(titleOf(doc), 'first second');
});

test('titleOf is Untitled for an empty or missing doc', () => {
  assert.equal(titleOf(docOf(para(''))), 'Untitled');
  assert.equal(titleOf(docOf({ type: 'heading', attrs: { level: 2 } }, para('  '))), 'Untitled');
  assert.equal(titleOf(null), 'Untitled');
});

test('newDraftId is path-safe and unique', () => {
  const a = newDraftId(1700000000000);
  const b = newDraftId(1700000000000);
  assert.match(a, /^d-[0-9a-z]+-[0-9a-z]+$/);
  assert.notEqual(a, b);
  assert.equal(newDraftId(36, () => 0), 'd-10-000000');
});
