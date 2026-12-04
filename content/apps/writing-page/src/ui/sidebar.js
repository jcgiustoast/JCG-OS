// The drafts sidebar: New draft, the list, Trash (restore, days left), and a quiet footer
// with the sync status and the Install button. Titles come from the db: textContent only.
import { h, icon, openModal } from './dom.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TRASH_DAYS = 30;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "edited just now" / "edited 5m ago" / "edited 2h ago" / "edited 3d ago" / "edited 4 Dec". */
export function timeAgo(then, now) {
  const ago = Math.max(0, now - then);
  if (ago < MINUTE) return 'edited just now';
  if (ago < HOUR) return `edited ${Math.floor(ago / MINUTE)}m ago`;
  if (ago < DAY) return `edited ${Math.floor(ago / HOUR)}h ago`;
  if (ago < 7 * DAY) return `edited ${Math.floor(ago / DAY)}d ago`;
  const date = new Date(then);
  return `edited ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** Whole days until a trashed draft is purged (30 days after deletedAt), never below 0. */
export function daysLeft(deletedAt, now) {
  return Math.max(0, Math.ceil((deletedAt + TRASH_DAYS * DAY - now) / DAY));
}

export function daysLeftText(deletedAt, now) {
  const n = daysLeft(deletedAt, now);
  if (n === 0) return 'deleted today';
  return `${n} ${n === 1 ? 'day' : 'days'} left`;
}

const TRASH_ICON = ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'];
const CLOSE_ICON = ['M6 6l12 12', 'M18 6L6 18'];

/** Ask before moving a draft to the trash. Resolves true only on "Move to trash". */
export function confirmDelete(host, title) {
  return openModal(host, 'Delete draft', (close) => [
    h('p', { class: 'modal-title', text: `Move “${title}” to the trash?` }),
    h('p', { class: 'modal-body', text: 'You can restore it from Trash for 30 days.' }),
    h(
      'div',
      { class: 'modal-actions' },
      h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => close(false) }),
      h('button', {
        type: 'button', class: 'btn primary', text: 'Move to trash', 'data-autofocus': true, onclick: () => close(true),
      }),
    ),
  ]).then((value) => value === true);
}

/**
 * createSidebar({onNew, onOpen(id), onDelete(id), onRestore(id), onInstall, onClose})
 * render({drafts, trash, openId, pending, now}): `pending` is the open draft not saved yet
 * (shown as "Untitled" until he types).
 */
export function createSidebar({
  onNew, onOpen, onDelete, onRestore, onInstall, onClose,
}) {
  const list = h('ul', { class: 'sb-list' });
  const trashList = h('ul', { class: 'sb-list sb-trash-list' });
  const trashCount = h('span', { class: 'sb-count' });
  const trash = h('details', { class: 'sb-trash' }, h('summary', {}, 'Trash', trashCount), trashList);
  const status = h('span', { class: 'sync-status', role: 'status' });
  const install = h('button', {
    type: 'button', class: 'btn small', text: 'Install app', hidden: true, onclick: () => onInstall?.(),
  });

  const el = h(
    'aside',
    { class: 'sidebar', 'aria-label': 'Drafts', id: 'drafts' },
    h(
      'div',
      { class: 'sb-head' },
      h('button', { type: 'button', class: 'btn primary sb-new', text: 'New draft', onclick: () => onNew?.() }),
      h('button', {
        type: 'button', class: 'icon-btn sb-close', 'aria-label': 'Hide drafts', onclick: () => onClose?.(),
      }, icon(CLOSE_ICON)),
    ),
    h('nav', { class: 'sb-scroll', 'aria-label': 'Draft list' }, list, trash),
    h('footer', { class: 'sb-foot' }, status, install),
  );

  function draftRow(d, { openId, now }) {
    const active = d.id === openId;
    const title = d.title || 'Untitled';
    return h(
      'li',
      { class: active ? 'row active' : 'row' },
      h(
        'button',
        {
          type: 'button', class: 'row-open', 'aria-current': active ? 'page' : null, onclick: () => onOpen?.(d.id),
        },
        h('span', { class: 'row-title', text: title }),
        h('span', { class: 'row-meta', text: timeAgo(d.updatedAt, now) }),
      ),
      h('button', {
        type: 'button', class: 'icon-btn row-del', 'aria-label': `Delete ${title}`, title: 'Delete', onclick: () => onDelete?.(d.id),
      }, icon(TRASH_ICON, 18)),
    );
  }

  function trashRow(d, { now }) {
    return h(
      'li',
      { class: 'row' },
      h(
        'div',
        { class: 'row-open static' },
        h('span', { class: 'row-title', text: d.title || 'Untitled' }),
        h('span', { class: 'row-meta', text: daysLeftText(d.deletedAt, now) }),
      ),
      h('button', {
        type: 'button', class: 'btn small row-restore', text: 'Restore', onclick: () => onRestore?.(d.id),
      }),
    );
  }

  return {
    el,
    render({
      drafts = [], trash: trashed = [], openId = null, pending = false, now = Date.now(),
    }) {
      const rows = drafts.map((d) => draftRow(d, { openId, now }));
      if (pending) {
        rows.unshift(h(
          'li',
          { class: 'row active' },
          h(
            'button',
            { type: 'button', class: 'row-open', 'aria-current': 'page' },
            h('span', { class: 'row-title', text: 'Untitled' }),
            h('span', { class: 'row-meta', text: 'new' }),
          ),
        ));
      }
      list.replaceChildren(...rows);
      trashList.replaceChildren(...trashed.map((d) => trashRow(d, { now })));
      trashCount.textContent = trashed.length ? `· ${trashed.length}` : '';
      trash.hidden = trashed.length === 0;
    },
    setStatus(text) {
      status.textContent = text;
    },
    setInstall(show) {
      install.hidden = !show;
    },
  };
}
