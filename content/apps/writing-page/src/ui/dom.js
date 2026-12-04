// Tiny DOM helpers. Text always goes in as text nodes / textContent, never as HTML.

/**
 * h('button', {class: 'btn', text: 'Save', onclick: fn, 'aria-label': 'Save'}, ...children)
 * `text` sets textContent; on* keys add listeners; null/false values are skipped.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A small line icon from SVG path data (stroke = currentColor), hidden from screen readers. */
export function icon(paths, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/**
 * In-page modal (the sandbox refuses alert/confirm/prompt). build(close) returns the dialog's
 * children; close(value) removes it and resolves the promise. Escape and a scrim click close
 * with `undefined`. Focus returns to where it was.
 */
export function openModal(host, label, build) {
  const before = document.activeElement;
  return new Promise((resolve) => {
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      scrim.remove();
      before?.focus?.({ preventScroll: true });
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close(undefined);
      }
    };
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': label });
    box.append(...build(close));
    const scrim = h('div', { class: 'modal-scrim' }, box);
    scrim.addEventListener('pointerdown', (event) => {
      if (event.target === scrim) close(undefined);
    });
    document.addEventListener('keydown', onKey, true);
    host.append(scrim);
    (box.querySelector('[data-autofocus]') || box.querySelector('button'))?.focus?.();
  });
}
