import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findMarks, markKey, countByType, matchCase, planFix,
} from '../src/analysis/rules.js';

const types = (t) => findMarks(t).map((m) => m.type);

test('hard / veryHard thresholds with word floor', () => {
  const hard = 'Our team writes detailed reports about customer habits and shares them with sales managers every month.';
  assert.deepEqual(types(hard).filter((t) => t === 'hard'), ['hard']);
  assert.equal(types(hard).includes('veryHard'), false);
  const short = 'Organizational transformation necessitated comprehensive reconsideration.';
  assert.equal(types(short).includes('hard'), false);
  assert.equal(types(short).includes('veryHard'), false);
  const very = 'Notwithstanding organizational transformation necessitating comprehensive reconsideration, interdepartmental communication responsibilities remained fundamentally unchanged throughout implementation.';
  assert.equal(types(very).filter((t) => t === 'veryHard').length, 1);
  assert.equal(types(very).includes('hard'), false);
});

test('filler', () => {
  const m = findMarks('We really need this.');
  assert.equal(m.length, 1);
  assert.equal(m[0].type, 'filler');
  assert.equal(m[0].text, 'really');
  assert.equal(m[0].suggestion, 'Cut "really".');
  assert.equal(m[0].sentence, 'We really need this.');
});

test('passive', () => {
  const m = findMarks('The test was run by the team.');
  assert.equal(m.length, 1);
  assert.equal(m[0].type, 'passive');
  assert.equal(m[0].text, 'was run');
  assert.deepEqual(types('I was tired.'), []);
  assert.deepEqual(types('It was written and sent.').filter((t) => t === 'passive'), ['passive']);
  assert.equal(types('The plan is really done.').includes('passive'), true);
});

test('fancy', () => {
  const m = findMarks('We utilize data.');
  assert.equal(m.length, 1);
  assert.equal(m[0].type, 'fancy');
  assert.equal(m[0].suggestion, 'Try "use".');
  assert.equal(types('Call me prior to launch.')[0], 'fancy');
});

test('dash', () => {
  assert.deepEqual(types('Fast \u2014 and cheap.'), ['dash']);
  assert.deepEqual(types('Fast \u2013 cheap'), ['dash']);
  assert.deepEqual(types('Buy e-commerce tools.'), []);
});

test('corporate: leverage is corporate only', () => {
  const t = types('We leverage data to align teams.');
  assert.equal(t.filter((x) => x === 'corporate').length, 2);
  assert.equal(t.filter((x) => x === 'fancy').length, 0);
  assert.equal(types('Let us circle back and move the needle.').filter((x) => x === 'corporate').length, 2);
});

test('triplet', () => {
  assert.equal(types('It is fast, cheap, and simple.').filter((t) => t === 'triplet').length, 1);
  assert.deepEqual(types('Plus, we can test it.'), []);
});

test('never flag list', () => {
  assert.deepEqual(findMarks('Plus, these type of jobs... Conversion Rate (CR) went up.'), []);
});

test('quiet ranges suppress soft marks that would otherwise fire', () => {
  // control: same words outside any quiet range ARE flagged
  assert.deepEqual(types('We really tried.'), ['filler']);
  assert.deepEqual(types('We utilize it.'), ['fancy']);
  assert.deepEqual(types('It was written.'), ['passive']);
  // ellipsis: sentence trailing off
  assert.deepEqual(findMarks('We really tried...'), []);
  assert.deepEqual(findMarks('We really tried…'), []);
  // "these type of": no rule targets it, and the quiet range stays narrow
  assert.deepEqual(findMarks('We hate these type of jobs.'), []);
  assert.deepEqual(types('We hate these type of really bad jobs.'), ['filler']);
  // parentheses
  assert.deepEqual(findMarks('We shipped it (really, we utilize it) today.'), []);
  assert.deepEqual(types('We shipped it, really, today.'), ['filler']);
  // Capitalized Metric Name containing a flagged word
  assert.deepEqual(findMarks('We track Really Good Conversion Rate daily.'), []);
  assert.deepEqual(types('We track very good conversion rate daily.'), ['filler']);
});

test('curly quotes and nbsp keep offsets valid', () => {
  const text = '\u201CWe\u00A0really need it.\u201D';
  const [m] = findMarks(text);
  assert.equal(text.slice(m.start, m.end), 'really');
});

test('triplet covers only the list; gone and set are not passive', () => {
  const [m] = findMarks('It is fast, cheap, and simple.');
  assert.equal(m.text, 'fast, cheap, and simple');
  assert.equal(findMarks('We like red apples, green pears, and ripe plums.')[0].text, 'red apples, green pears, and ripe plums');
  assert.deepEqual(types('It was gone and is set.'), []);
});

test('sorted, markKey stable, countByType', () => {
  const text = 'We really utilize data \u2014 fast.';
  const a = findMarks(text);
  assert.deepEqual(a.map((m) => m.start), [...a.map((m) => m.start)].sort((x, y) => x - y));
  assert.equal(markKey(a[0]), markKey(findMarks(text)[0]));
  assert.equal(markKey(a[0]), `${a[0].type}|${a[0].sentence}|${a[0].text}`);
  const c = countByType(a);
  assert.equal(c.filler, 1);
  assert.equal(c.fancy, 1);
  assert.equal(c.dash, 1);
  assert.equal(c.hard, 0);
  assert.equal(c.voice, 0);
});

test('triplet without Oxford comma, and no input throws', () => {
  const [m] = findMarks('It is fast, cheap and simple.');
  assert.equal(m.type, 'triplet');
  assert.equal(m.text, 'fast, cheap and simple');
  const odd = ['', ' ', ',', 'a, b and c', 'a,  b,  and  c', 'x\ty, z\tand\tw', 'and, and and and', '...', '\u2014', '(', 'was', 'is , , and', 'Plus, fast and cheap.', 'one two three four, five, and six'];
  for (const t of odd) assert.doesNotThrow(() => findMarks(t), JSON.stringify(t));
});

// ---- ready fixes ("Use this") ----

const fixOf = (text, type) => findMarks(text).find((m) => m.type === type)?.fix;

/** Apply planFix's edits the way the editor does: in the order given. */
function applyPlan(text, mark) {
  const { edits, caret } = planFix(text, mark.start, mark.end, mark.fix);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.insert + out.slice(e.end);
  return { out, caret };
}

test('filler and fancy marks carry a fix; fancy keeps the original capitals', () => {
  assert.equal(fixOf('We really need this.', 'filler'), '');
  assert.equal(fixOf('We utilize this.', 'fancy'), 'use');
  assert.equal(fixOf('Utilize this.', 'fancy'), 'Use');
  assert.equal(fixOf('We UTILIZE this.', 'fancy'), 'USE');
  assert.equal(fixOf('We work in order to win.', 'fancy'), 'to');
  assert.equal(fixOf('In order to win, we work.', 'fancy'), 'To');
  assert.equal(fixOf('Prior to launch we test.', 'fancy'), 'Before');
  assert.equal(matchCase('Numerous', 'many'), 'Many');
  assert.equal(matchCase('a', 'b'), 'b');
});

test('every other mark type has fix null, and markKey is unchanged', () => {
  const samples = [
    'Our team writes detailed reports about customer habits and shares them with sales managers every month.',
    'Notwithstanding organizational transformation necessitating comprehensive reconsideration, interdepartmental communication responsibilities remained fundamentally unchanged throughout implementation.',
    'The test was run by the team.',
    'We ship — fast.',
    'We leverage data.',
    'It is fast, cheap and simple.',
  ];
  const seen = new Set();
  for (const text of samples) {
    for (const m of findMarks(text)) {
      seen.add(m.type);
      assert.ok(m.type === 'filler' || m.type === 'fancy' || m.fix === null, `${m.type} has fix null`);
      assert.equal(markKey(m), `${m.type}|${m.sentence}|${m.text}`);
    }
  }
  for (const t of ['hard', 'veryHard', 'passive', 'dash', 'corporate', 'triplet']) assert.ok(seen.has(t), t);
});

test('a cut takes one space with it and leaves no double space', () => {
  const run = (text) => applyPlan(text, findMarks(text).find((m) => m.type === 'filler'));
  assert.deepEqual(run('We really need this.'), { out: 'We need this.', caret: 3 });
  assert.equal(run('We need it really.').out, 'We need it.');
  assert.equal(run('We shipped it, really, today.').out, 'We shipped it, today.');
  assert.equal(run('It is good, really.').out, 'It is good.');
  assert.equal(run('Line one\nWe need it really\nNext').out, 'Line one\nWe need it\nNext');
});

test('a cut at the start of a sentence capitalizes the next word', () => {
  const run = (text) => applyPlan(text, findMarks(text).find((m) => m.type === 'filler'));
  assert.deepEqual(run('Really we need this.'), { out: 'We need this.', caret: 0 });
  assert.equal(run('Honestly, we did it.').out, 'We did it.');
  assert.equal(run('Go now. Actually the plan works.').out, 'Go now. The plan works.');
  assert.equal(run('really we need this.').out, 'we need this.', 'a lower-case start stays lower-case');
});

test('"Cut it" is offered only when the cut leaves clean punctuation', () => {
  const fillers = (text) => findMarks(text).filter((m) => m.type === 'filler');
  const cut = (text, i = 0) => applyPlan(text, fillers(text)[i]).out;
  // would leave punctuation opening a sentence: no button
  assert.equal(fixOf('Really? Yes.', 'filler'), null);
  assert.equal(fixOf('Just. Do it.', 'filler'), null);
  // cleaned up instead of left broken
  assert.equal(cut('It is very, very good.', 0), 'It is very good.');
  assert.equal(cut('It is very, very good.', 1), 'It is very good.');
  assert.equal(cut('We really, truly need it.'), 'We truly need it.');
  assert.equal(cut('It is good, really; but no.'), 'It is good; but no.');
  assert.equal(cut('Okay, just: do it.'), 'Okay: do it.');
  assert.equal(cut('"Really, we did it."'), '"We did it."', 'a quote-opened sentence still capitalizes');
  // every offered cut is clean
  const samples = ['Really? Yes.', 'Just. Do it.', 'It is very, very good.', 'We really, truly need it.',
    'It is good, really; but no.', 'Okay, just: do it.', '"Really, we did it."', 'We shipped it, really, today.',
    'Honestly, we did it.', 'It is good, really.', 'So it is, honestly!'];
  for (const text of samples) {
    for (const m of fillers(text).filter((x) => x.fix === '')) {
      const out = applyPlan(text, m).out;
      assert.doesNotMatch(out, /(^|[.!?]\s+)["']*[,.;:!?]|[,;:]\s*[,.;:!?]|[.!?]\s*[,;:]| {2}/, `${text} -> ${out}`);
    }
  }
});

test('a fancy phrase across his line break gets no fix', () => {
  assert.equal(fixOf('We work prior\nto launch.', 'fancy'), null);
  assert.equal(fixOf('We work prior to launch.', 'fancy'), 'before');
});

test('a replacement fix swaps exactly the marked words', () => {
  const text = 'We utilize this daily.';
  const m = findMarks(text).find((x) => x.type === 'fancy');
  assert.deepEqual(applyPlan(text, m), { out: 'We use this daily.', caret: 6 });
});
