import test from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown } from '../src/export/markdown.js';

const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((m) => ({ type: m })) } : {}) });
const p = (...c) => ({ type: 'paragraph', content: c });
const doc = (...c) => ({ type: 'doc', content: c });
const li = (...c) => ({ type: 'list_item', content: c });
const ul = (...c) => ({ type: 'bullet_list', content: c });
const ol = (order, ...c) => ({ type: 'ordered_list', attrs: { order }, content: c });

test('heading + paragraph with bold', () => {
  const d = doc({ type: 'heading', attrs: { level: 1 }, content: [t('Title')] }, p(t('Some '), t('bold', 'strong'), t(' text')));
  assert.equal(toMarkdown(d), '# Title\n\nSome **bold** text');
});

test('heading levels 2 and 3, italic', () => {
  const d = doc({ type: 'heading', attrs: { level: 2 }, content: [t('A')] }, { type: 'heading', attrs: { level: 3 }, content: [t('B', 'em')] });
  assert.equal(toMarkdown(d), '## A\n\n### *B*');
});

test('empty doc', () => {
  assert.equal(toMarkdown(doc()), '');
  assert.equal(toMarkdown({ type: 'doc' }), '');
  assert.equal(toMarkdown(doc({ type: 'paragraph' })), '');
});

test('ordered list numbering honours start', () => {
  assert.equal(toMarkdown(doc(ol(1, li(p(t('a'))), li(p(t('b')))))), '1. a\n2. b');
  assert.equal(toMarkdown(doc(ol(3, li(p(t('a'))), li(p(t('b')))))), '3. a\n4. b');
  assert.equal(toMarkdown(doc(ol(undefined, li(p(t('a')))))), '1. a');
});

test('bullet list and nested bullet with 2-space indent', () => {
  const d = doc(ul(li(p(t('one')), ul(li(p(t('inner'))))), li(p(t('two')))));
  assert.equal(toMarkdown(d), '- one\n  - inner\n- two');
});

test('asterisk is escaped', () => {
  assert.equal(toMarkdown(doc(p(t('2 * 3 = 6')))), '2 \* 3 = 6');
});

test('underscore and line-start markers are escaped', () => {
  assert.equal(toMarkdown(doc(p(t('snake_case')))), 'snake\_case');
  assert.equal(toMarkdown(doc(p(t('# not a heading')))), '\# not a heading');
  assert.equal(toMarkdown(doc(p(t('- not a list')))), '\- not a list');
  assert.equal(toMarkdown(doc(p(t('1. not a list')))), '1\. not a list');
});

test('hard break becomes two spaces + newline', () => {
  assert.equal(toMarkdown(doc(p(t('a'), { type: 'hard_break' }, t('b')))), 'a  \nb');
});

test('whitespace stays outside marks', () => {
  assert.equal(toMarkdown(doc(p(t('x '), t(' bold ', 'strong'), t('y')))), 'x  **bold** y');
});

test('bold and italic together', () => {
  assert.equal(toMarkdown(doc(p(t('both', 'strong', 'em')))), '***both***');
});

test('no trailing blank line', () => {
  assert.ok(!toMarkdown(doc(p(t('a')), p(t('b')))).endsWith('\n'));
  assert.equal(toMarkdown(doc(p(t('a')), p(t('b')))), 'a\n\nb');
});
