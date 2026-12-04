// ProseMirror JSON -> Markdown for "Copy for Notion". No editor needed.

const escapeText = (s) => s.replace(/[\\*_`]/g, '\\$&');

// Escape block markers at the start of a line (after hard breaks too).
function escapeLineStarts(s) {
  return s
    .split('\n')
    .map((line) =>
      line
        .replace(/^(\s*)(#{1,6})(\s)/, '$1\\$2$3')
        .replace(/^(\s*)([-+])(\s)/, '$1\\$2$3')
        .replace(/^(\s*)(\d+)\.(\s)/, '$1$2\\.$3')
    )
    .join('\n');
}

function renderText(node) {
  const text = escapeText(node.text ?? '');
  const marks = (node.marks ?? []).map((m) => m.type);
  const strong = marks.includes('strong');
  const em = marks.includes('em');
  if (!strong && !em) return text;
  const [, lead, core, trail] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!core) return text;
  const wrap = (strong ? '**' : '') + (em ? '*' : '');
  return lead + wrap + core + wrap.split('').reverse().join('') + trail;
}

function renderInline(node) {
  return (node.content ?? [])
    .map((c) => (c.type === 'hard_break' ? '  \n' : c.type === 'text' ? renderText(c) : ''))
    .join('');
}

const indent = (s, pad) => s.split('\n').map((l) => (l ? pad + l : l)).join('\n');

function renderList(node) {
  const ordered = node.type === 'ordered_list';
  const start = ordered ? (node.attrs?.order ?? 1) : 0;
  return (node.content ?? [])
    .map((item, i) => {
      const marker = ordered ? `${start + i}. ` : '- ';
      const blocks = (item.content ?? []).map(renderBlock).filter((b) => b !== '');
      const [first = '', ...rest] = blocks;
      // First line sits on the marker; continuation lines indent by the marker width.
      const body = [first, ...rest].join('\n');
      return marker + indent(body, ' '.repeat(marker.length)).slice(marker.length);
    })
    .join('\n');
}

function renderBlock(node) {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(3, Math.max(1, node.attrs?.level ?? 1));
      return '#'.repeat(level) + ' ' + renderInline(node);
    }
    case 'paragraph':
      return escapeLineStarts(renderInline(node));
    case 'bullet_list':
    case 'ordered_list':
      return renderList(node);
    default:
      return '';
  }
}

export function toMarkdown(docJson) {
  return (docJson?.content ?? [])
    .map(renderBlock)
    .filter((b) => b !== '')
    .join('\n\n')
    .replace(/\s+$/, '');
}
