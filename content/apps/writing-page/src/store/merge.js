// Pure draft helpers: ids, titles, merging two copies of a draft, trash expiry.

const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const TITLE_CHARS = 60;
const COPY_SUFFIX = ' (other copy)';

/** New draft id `d-<base36 time>-<base36 random>` — safe for the db path grammar. */
export function newDraftId(now = Date.now(), random = Math.random) {
  const rand = Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  return `d-${now.toString(36)}-${rand}`;
}

function textOf(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hard_break') return ' ';
  return (node.content || []).map(textOf).join('');
}

function clean(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/** First node of `type` (depth-first, document order) whose text is not blank. */
function firstWithText(node, type) {
  if (!node) return null;
  if (node.type === type) {
    const t = clean(textOf(node));
    if (t) return t;
  }
  for (const child of node.content || []) {
    const found = firstWithText(child, type);
    if (found) return found;
  }
  return null;
}

/** Title from ProseMirror JSON: first heading, else first 60 chars of first paragraph, else "Untitled". */
export function titleOf(doc) {
  const heading = firstWithText(doc, 'heading');
  if (heading) return heading;
  const paragraph = firstWithText(doc, 'paragraph');
  if (paragraph) return paragraph.slice(0, TITLE_CHARS).trim();
  return 'Untitled';
}

function sameDoc(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Merge the local and remote copy of one draft.
 * Newer updatedAt wins (tie → local). If both changed since local.syncedAt and
 * the docs differ, the loser is returned as a conflict copy with a new id.
 */
export function merge(local, remote, { newId = () => newDraftId() } = {}) {
  if (!local || !remote) return { keep: local || remote || null, conflictCopy: null };

  const remoteWins = remote.updatedAt > local.updatedAt;
  const keep = remoteWins ? remote : local;
  const loser = remoteWins ? local : remote;
  const since = local.syncedAt || 0;
  const bothChanged = local.updatedAt > since && remote.updatedAt > since;

  if (!bothChanged || sameDoc(local.doc, remote.doc)) return { keep, conflictCopy: null };

  const conflictCopy = { ...loser, id: newId(), title: loser.title + COPY_SUFFIX, syncedAt: 0 };
  return { keep, conflictCopy };
}

/** Split drafts into those to keep and ids whose trash time is over 30 days. */
export function purgeTrash(drafts, now) {
  const keep = [];
  const purge = [];
  for (const d of drafts) {
    if (d.deletedAt != null && now - d.deletedAt > TRASH_DAYS * DAY_MS) purge.push(d.id);
    else keep.push(d);
  }
  return { keep, purge };
}
