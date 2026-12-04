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

export function sameDoc(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Merge the local and remote copy of one draft.
 * Newer updatedAt wins; an exact tie with different docs is broken the same way
 * on every device (larger doc JSON wins), otherwise a tie keeps local.
 * Conflict (docs differ and the remote moved away from local.syncedAt) when:
 *  - both changed since local.syncedAt, or
 *  - the db went backwards (remote older than local.syncedAt: an older write landed late), or
 *  - the remote was written without seeing local.syncedAt (remote.baseUpdatedAt older than it).
 * The loser is then returned as a conflict copy with a new id.
 */
export function merge(local, remote, { newId = () => newDraftId() } = {}) {
  if (!local || !remote) return { keep: local || remote || null, conflictCopy: null };

  const docsDiffer = !sameDoc(local.doc, remote.doc);
  const remoteWins = remote.updatedAt > local.updatedAt
    || (remote.updatedAt === local.updatedAt && docsDiffer
      && JSON.stringify(remote.doc) > JSON.stringify(local.doc));
  const keep = remoteWins ? remote : local;
  const loser = remoteWins ? local : remote;

  const since = local.syncedAt || 0;
  const remoteChanged = remote.updatedAt !== since;
  const localChanged = local.updatedAt > since;
  const wentBack = remote.updatedAt < since;
  const missedOurs = remote.baseUpdatedAt != null && remote.baseUpdatedAt < since;
  const conflict = docsDiffer && remoteChanged && (localChanged || wentBack || missedOurs);

  if (!conflict) return { keep, conflictCopy: null };

  const { baseUpdatedAt: _base, ...plain } = loser; // transport-only field from the db
  const conflictCopy = { ...plain, id: newId(), title: loser.title + COPY_SUFFIX, syncedAt: 0 };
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
