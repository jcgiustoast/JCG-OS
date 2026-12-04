import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, splitSentences, countWords, countLetters, ari, gradeLabel } from '../src/analysis/text.js';

test('splits two sentences with correct offsets', () => {
  const s = splitSentences("Most brands stop there. That's a mistake!");
  assert.equal(s.length, 2);
  assert.equal(s[1].start, 24);
  assert.equal(s[0].text, 'Most brands stop there.');
  assert.equal(s[1].end, 41);
});

test('does not split on decimals or abbreviations', () => {
  assert.equal(splitSentences('We saw 2.5x lift, e.g. on PDPs. Done.').length, 2);
  assert.equal(splitSentences('It is i.e. fine vs. the U.S. rest. Ok.').length, 2);
});

test('ellipsis ends a sentence only before space or end', () => {
  assert.equal(splitSentences('Well... maybe. Yes…').length, 3);
  assert.equal(splitSentences('wait...what').length, 1);
});

test('empty text grade is null', () => {
  assert.equal(ari(''), null);
  assert.equal(gradeLabel(null), '–');
  assert.deepEqual(splitSentences('  '), []);
});

test('ari is low for simple and high for long complex sentences', () => {
  assert.ok(ari('The cat sat on the mat.') <= 2);
  const long = Array(40).fill('organization').join(' ') + '.';
  assert.ok(ari(long) >= 14);
  assert.ok(ari('Hello there') >= 0);
});

test('counts words and letters', () => {
  assert.equal(countWords("It's 2.5x better"), 3);
  assert.equal(countLetters('ab 12, c!'), 5);
});

test('grade labels', () => {
  assert.equal(gradeLabel(6), 'Good');
  assert.equal(gradeLabel(8), 'OK');
  assert.equal(gradeLabel(9), 'Hard');
  assert.equal(gradeLabel(10), 'Very hard');
  assert.equal(gradeLabel(0), 'Good');
});

test('normalizes smart quotes and nbsp', () => {
  const input = '“Hi” there’s ‘x’\u00a0y';
  const out = normalize(input);
  assert.equal(out, '"Hi" there\'s \'x\' y');
  assert.equal(out.length, input.length);
});
