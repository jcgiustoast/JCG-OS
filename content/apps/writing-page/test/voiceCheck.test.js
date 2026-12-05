import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_RULES } from '../src/voice/voiceRules.js';
import {
  buildVoicePrompt, parseVoiceResult, anchorVoiceMarks, runVoiceCheck, voiceFix,
} from '../src/voice/voiceCheck.js';

const item = (sentence, phrase = 'cheap', why = 'Too balanced.', suggestion = 'Say it plainly.') => ({
  sentence, phrase, why, suggestion,
});

test('prompt contains draft, voice rules and the never-flag list', () => {
  const draft = '# Title\n\nConversion Rate is having a bad reputation lately.';
  const p = buildVoicePrompt(draft);
  assert.ok(p.includes(draft));
  assert.ok(p.includes(VOICE_RULES));
  for (const s of ['fragments', 'Plus,', 'Also,', 'So,', 'Meaning,', 'Sure,', 'ellipsis', 'parenthe', 'Conversion Rate', 'these type of']) {
    assert.ok(VOICE_RULES.includes(s), `never-flag list mentions ${s}`);
  }
  for (const s of ['not X but Y', 'closer', 'symmetrical', 'consulting']) {
    assert.ok(VOICE_RULES.includes(s), `flag list mentions ${s}`);
  }
  assert.match(p, /JSON array/);
  assert.match(p, /\[\]/);
  assert.match(p, /8/);
});

test('drops marks whose sentence is not in the doc', () => {
  const blocks = ['It is fast, not slow.', 'Second block here.'];
  const r = parseVoiceResult([item('It is fast, not slow.', 'not slow'), item('A sentence Claude made up.')], blocks);
  assert.equal(r.ok, true);
  assert.equal(r.marks.length, 1);
  assert.equal(r.marks[0].sentence, 'It is fast, not slow.');
});

test('invalid json returns error result', () => {
  const r = parseVoiceResult('oops', ['Anything.']);
  assert.equal(r.ok, false);
  assert.equal(typeof r.message, 'string');
  assert.ok(r.message.length > 0);
  for (const junk of [null, undefined, 42, { nothing: 'here' }, '{"marks": 3}']) {
    assert.equal(parseVoiceResult(junk, ['x']).ok, false);
  }
});

test('accepts a JSON string, a wrapped array and an empty array', () => {
  const blocks = ['It is fast, not slow.'];
  const arr = [item('It is fast, not slow.', 'not slow')];
  assert.equal(parseVoiceResult(JSON.stringify(arr), blocks).marks.length, 1);
  assert.equal(parseVoiceResult({ marks: arr }, blocks).marks.length, 1);
  assert.equal(parseVoiceResult(JSON.stringify({ items: arr }), blocks).marks.length, 1);
  assert.deepEqual(parseVoiceResult([], blocks), { ok: true, marks: [] });
});

test('drops items missing fields and caps at 8', () => {
  const s = 'It is fast, not slow.';
  const r = parseVoiceResult([
    { sentence: s, phrase: 'x', why: 'w' }, // no suggestion
    { sentence: s, phrase: 'x', why: 5, suggestion: 's' },
    'just a string',
    null,
    ...Array.from({ length: 12 }, () => item(s, 'not slow')),
  ], [s]);
  assert.equal(r.ok, true);
  assert.equal(r.marks.length, 8);
  assert.deepEqual(Object.keys(r.marks[0]).sort(), ['phrase', 'sentence', 'suggestion', 'v', 'why']);
});

test('sentence matches after normalize and without markdown symbols', () => {
  const blocks = ['It’s cheap and fast.', 'A list item that is really good.'];
  const r = parseVoiceResult([
    item("It's cheap and fast."),
    item('- A list item that is **really** good.', 'really good'),
  ], blocks);
  assert.equal(r.marks.length, 2);
  assert.equal(r.marks[1].sentence, 'A list item that is really good.');
});

test('anchor finds phrase range in the original text', () => {
  const block = 'Intro here. It’s fast, not slow. End.';
  const [m] = anchorVoiceMarks([item("It's fast, not slow.", 'not slow')], block);
  assert.equal(m.type, 'voice');
  assert.equal(block.slice(m.start, m.end), 'not slow');
  assert.equal(m.text, 'not slow');
  assert.equal(m.sentence, "It's fast, not slow.");
  assert.equal(m.why, 'Too balanced.');
  assert.equal(m.suggestion, 'Say it plainly.');
});

test('anchor falls back to the whole sentence when the phrase is gone', () => {
  const block = 'Intro. It is fast, not slow.';
  const [m] = anchorVoiceMarks([item('It is fast, not slow.', 'quick and cheap')], block);
  assert.equal(block.slice(m.start, m.end), 'It is fast, not slow.');
});

test('anchor on edited sentence gives nothing', () => {
  const marks = anchorVoiceMarks([item('It is fast, not slow.', 'not slow')], 'It is fast, and I mean fast.');
  assert.deepEqual(marks, []);
});

test('voice fix: quotes and a leading "Try:" are stripped, empty gives null', () => {
  assert.equal(voiceFix('fast'), 'fast');
  assert.equal(voiceFix('"fast"'), 'fast');
  assert.equal(voiceFix('“fast and cheap”'), 'fast and cheap');
  assert.equal(voiceFix("'fast'"), 'fast');
  assert.equal(voiceFix('‘fast’'), 'fast');
  assert.equal(voiceFix('Try: fast'), 'fast');
  assert.equal(voiceFix('try: "fast".'), 'fast');
  assert.equal(voiceFix("it's fast"), "it's fast", 'an apostrophe inside is kept');
  assert.equal(voiceFix(''), null);
  assert.equal(voiceFix('   '), null);
  assert.equal(voiceFix('""'), null);
  assert.equal(voiceFix('Try:'), null);
  assert.equal(voiceFix(undefined), null);
});

test('anchored voice marks carry the cleaned fix; a whole-sentence fallback has none', () => {
  const [m] = anchorVoiceMarks([{ ...item('It is fast, not slow.', 'not slow', 'w', 'Try: "and cheap"'), v: 2 }], 'It is fast, not slow.');
  assert.equal(m.fix, 'and cheap');
  const [whole] = anchorVoiceMarks([{ ...item('It is fast, not slow.', 'gone', 'w', 'cheap'), v: 2 }], 'It is fast, not slow.');
  assert.equal(whole.fix, null);
  const [empty] = anchorVoiceMarks([{ ...item('It is fast, not slow.', 'not slow', 'w', '""'), v: 2 }], 'It is fast, not slow.');
  assert.equal(empty.fix, null);
});

const fixFor = (sentence, phrase, suggestion, extra = { v: 2 }) => anchorVoiceMarks(
  [{ ...item(sentence, phrase, 'w', suggestion), ...extra }], sentence,
)[0].fix;

test('voice fix matches the phrase edges: case and end punctuation', () => {
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'And cheap.'), 'and cheap', 'mid-sentence: lower-case, no period');
  assert.equal(fixFor('It is fast, not slow.', 'not slow.', 'and cheap'), 'and cheap.', 'phrase ends the sentence: one period');
  assert.equal(fixFor('It is fast, not slow.', 'not slow.', 'and cheap!!'), 'and cheap.');
  assert.equal(fixFor('It is fast, not slow.', 'It is fast', 'it flies'), 'It flies', 'sentence start: capital');
  assert.equal(fixFor('It is fast, not slow.', 'not slow', "I'm sure"), "I'm sure", '"I\'m" keeps its capital');
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'I think'), 'I think');
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'AOV went up'), 'AOV went up', 'acronym kept');
  assert.equal(fixFor('We like Shopify a lot.', 'Shopify a lot', 'Shopify more'), 'Shopify more', 'a name from the phrase kept');
});

test('voice fix mid-sentence: only everyday words lose their capital, names keep it', () => {
  const mid = (suggestion) => fixFor('It is fast, not slow.', 'not slow', suggestion);
  assert.equal(mid('Meta ads'), 'Meta ads');
  assert.equal(mid('Shopify speed'), 'Shopify speed');
  assert.equal(mid('And cheap'), 'and cheap');
  assert.equal(mid('The cheap one'), 'the cheap one');
  assert.equal(mid('It flies'), 'it flies');
  assert.equal(mid('I think'), 'I think');
});

test('voice fix: old unstamped marks and instruction-like suggestions get no button', () => {
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'and cheap', {}), null, 'saved before the prompt change');
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'Say it plainly.'), null);
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'Cut the hedge'), null);
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'Try saying cheap'), null);
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'use'), 'use', 'one word is a replacement, not an instruction');
  assert.equal(fixFor('It is fast, not slow.', 'not slow', 'and cheap, which matters a lot to every buyer'), null, 'far longer than the phrase');
  const r = parseVoiceResult([item('It is fast, not slow.', 'not slow')], ['It is fast, not slow.']);
  assert.equal(r.marks[0].v, 2, 'new runs are stamped');
});

test('prompt asks for a plain replacement suggestion and keeps the rest', () => {
  const p = buildVoicePrompt('x');
  assert.match(p, /"suggestion": "<a short fix for that phrase only, in his voice: the plain replacement words that go in place of the phrase, with no quotes and no commentary>"/);
  assert.match(p, /"why": "<why it does not sound like him, 12 words or fewer>"/);
});

const fakeSample = (impl) => {
  const calls = [];
  return { calls, json: async (...args) => { calls.push(args); return impl(...args); } };
};

test('runVoiceCheck maps rate_limited to the busy message, called exactly once', async () => {
  const sample = fakeSample(() => { throw { code: 'rate_limited', message: 'slow down' }; });
  const ctrl = new AbortController();
  const r = await runVoiceCheck(sample, 'It is fast, not slow.', ['It is fast, not slow.'], ctrl.signal);
  assert.deepEqual(r, { ok: false, message: 'Claude is busy. Try again in a minute.' });
  assert.equal(sample.calls.length, 1);
  const [prompt, opts] = sample.calls[0];
  assert.equal(prompt, buildVoicePrompt('It is fast, not slow.'));
  assert.deepEqual(opts, { modelTier: 'default', signal: ctrl.signal, cache: false });
});

test('runVoiceCheck maps not_granted and other errors', async () => {
  const off = await runVoiceCheck(fakeSample(() => { throw { code: 'not_granted', message: '' }; }), 'x', ['x']);
  assert.deepEqual(off, { ok: false, message: 'Voice check is turned off for this page.' });
  const other = await runVoiceCheck(fakeSample(() => { throw new Error('boom'); }), 'x', ['x']);
  assert.deepEqual(other, { ok: false, message: "Couldn't check right now." });
});

test('runVoiceCheck returns parsed marks on success', async () => {
  const s = 'It is fast, not slow.';
  const sample = fakeSample(() => ({ marks: [item(s, 'not slow'), item('Not in the draft.')] }));
  const r = await runVoiceCheck(sample, s, [s]);
  assert.equal(r.ok, true);
  assert.equal(r.marks.length, 1);
  assert.equal(sample.calls.length, 1);
});

test('runVoiceCheck is quiet when aborted', async () => {
  const ctrl = new AbortController();
  const sample = fakeSample(() => {
    ctrl.abort();
    const e = new Error('aborted');
    e.name = 'AbortError';
    throw e;
  });
  const r = await runVoiceCheck(sample, 'x', ['x'], ctrl.signal);
  assert.equal(r.ok, false);
  assert.equal(r.message, '');
  assert.equal(sample.calls.length, 1);
});
