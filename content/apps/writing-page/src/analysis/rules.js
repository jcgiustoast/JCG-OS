// Rule marks: Hemingway-style flags on a block of text. Suggestions only.
import { normalize, splitSentences, ari, countWords } from './text.js';
import {
  FILLER, FANCY, CORPORATE, BE_FORMS, IRREGULAR_PARTICIPLES, STATE_ADJECTIVES, NOT_PARTICIPLES,
} from './wordlists.js';

export const MARK_TYPES = ['hard', 'veryHard', 'filler', 'passive', 'fancy', 'dash', 'corporate', 'triplet', 'voice'];

const HARD_ARI = 10;
const VERY_HARD_ARI = 14;
const WORD_FLOOR = 14;

const L = '\\p{L}\\p{N}';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole-word, case-insensitive phrase matcher; spaces in a phrase match any whitespace run. */
function phraseRegex(phrase) {
  const body = phrase.split(' ').map(escapeRe).join('\\s+');
  return new RegExp(`(?<![${L}-])${body}(?![${L}-])`, 'giu');
}

const FILLER_RES = FILLER.map((w) => [w, phraseRegex(w)]);
const FANCY_RES = Object.entries(FANCY).map(([w, plain]) => [w, plain, phraseRegex(w)]);
const CORPORATE_RES = CORPORATE.map((w) => [w, phraseRegex(w)]);

const BE_RE = BE_FORMS.join('|');
const PASSIVE_RE = new RegExp(
  `(?<![${L}'-])(?:${BE_RE})\\s+(?:[${L}]+ly\\s+)?([${L}]+)(?![${L}'-])`, 'giu',
);
const IRREGULAR = new Set(IRREGULAR_PARTICIPLES);
const STATE = new Set(STATE_ADJECTIVES);
const NOT_PART = new Set(NOT_PARTICIPLES);

const ITEM = `[${L}'-]+(?:[ \\t]+[${L}'-]+){0,2}`;
const TRIPLET_RE = new RegExp(`(?<![${L}'-])(${ITEM}),[ \\t]+(${ITEM}),?[ \\t]+and[ \\t]+(${ITEM})(?![${L}'-])`, 'giu');

const OPENERS = new Set(['plus', 'also', 'so', 'meaning', 'sure']);

/** Ranges where soft rules stay quiet: parentheses, ellipsis, "these type of", Capitalized Metric Names. */
function quietRanges(text) {
  const ranges = [];
  for (const re of [/\([^)]*\)/g, /\.{2,}|\u2026/g, /\bthese type of\b/gi]) {
    for (const m of text.matchAll(re)) ranges.push([m.index, m.index + m[0].length]);
  }
  // two or more Capitalized words in a row, not at a sentence start
  const cap = /(?<=[a-z0-9,;:)] )(?:[A-Z][\w-]*)(?: [A-Z][\w-]*)+/g;
  for (const m of text.matchAll(cap)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

const overlaps = (ranges, s, e) => ranges.some(([a, b]) => s < b && e > a);

function sentenceAt(sentences, pos) {
  return sentences.find((s) => pos >= s.start && pos < s.end) || sentences[sentences.length - 1];
}

export function findMarks(blockText) {
  const text = normalize(blockText);
  const sentences = splitSentences(text);
  const quiet = quietRanges(text);
  // a sentence trailing off in an ellipsis is an unfinished thought: stay quiet
  for (const s of sentences) if (/(?:\.{2,}|…)["')\]]*$/.test(s.text)) quiet.push([s.start, s.end]);
  const marks = [];
  const add = (type, start, end, why, suggestion, { soft = true, fix = null } = {}) => {
    if (soft && overlaps(quiet, start, end)) return;
    const sentence = sentenceAt(sentences, start);
    marks.push({
      type, start, end, sentence: sentence ? sentence.text : '', text: text.slice(start, end), why, suggestion, fix,
    });
  };

  // Hard sentences: at most one of hard / veryHard per sentence.
  for (const s of sentences) {
    if (countWords(s.text) < WORD_FLOOR) continue;
    const grade = ari(s.text);
    if (grade === null) continue;
    if (grade >= VERY_HARD_ARI) {
      marks.push({
        type: 'veryHard', start: s.start, end: s.end, sentence: s.text, text: s.text,
        why: 'Very hard to read: long and dense.', suggestion: 'Split it into shorter sentences.', fix: null,
      });
    } else if (grade >= HARD_ARI) {
      marks.push({
        type: 'hard', start: s.start, end: s.end, sentence: s.text, text: s.text,
        why: 'Hard to read: long and complex.', suggestion: 'Split it into two sentences.', fix: null,
      });
    }
  }

  for (const [, re] of FILLER_RES) {
    for (const m of text.matchAll(re)) {
      const end = m.index + m[0].length;
      add('filler', m.index, end, 'Filler word: adds little.', `Cut "${m[0].toLowerCase()}".`, {
        fix: cutIsClean(text, m.index, end) ? '' : null,
      });
    }
  }
  for (const [, plain, re] of FANCY_RES) {
    for (const m of text.matchAll(re)) {
      add('fancy', m.index, m.index + m[0].length, 'Fancy word: a plainer one works.', `Try "${plain}".`, {
        fix: /[^\S ]/.test(m[0]) ? null : matchCase(m[0], plain), // never swallow his line break
      });
    }
  }
  for (const [, re] of CORPORATE_RES) {
    for (const m of text.matchAll(re)) {
      add('corporate', m.index, m.index + m[0].length, 'Corporate buzzword: vague.', 'Say what you actually mean.');
    }
  }
  for (const m of text.matchAll(PASSIVE_RE)) {
    const word = m[1].toLowerCase();
    if (STATE.has(word) || NOT_PART.has(word)) continue;
    const isParticiple = IRREGULAR.has(word) || (word.length >= 4 && word.endsWith('ed'));
    if (!isParticiple) continue;
    add('passive', m.index, m.index + m[0].length, 'Passive voice: hides who does the action.', 'Say who does it: "Someone ran the test."');
  }
  for (const m of text.matchAll(/[\u2014\u2013]/g)) {
    const prev = text[m.index - 1];
    const next = text[m.index + 1];
    if (/\d/.test(prev || '') && /\d/.test(next || '')) continue; // number range
    add('dash', m.index, m.index + 1, 'Dash: often a lazy pause.', 'Use a full stop or a comma.');
  }
  for (const m of text.matchAll(TRIPLET_RE)) {
    const first = m[0].split(/[ \t,]/)[0].toLowerCase();
    if (OPENERS.has(first) && m[0].toLowerCase().startsWith(`${first},`)) continue;
    // keep only the list: X is trimmed to as many words as the longer of Y and Z
    const [, x, y, z] = m;
    const wc = (t) => t.split(/[ \t]+/).length;
    const drop = Math.max(0, wc(x) - Math.max(wc(y), wc(z)));
    const lead = drop ? x.match(new RegExp(`^(?:\\S+[ \\t]+){${drop}}`))[0] : '';
    const start = m.index + lead.length;
    add('triplet', start, m.index + m[0].length, 'List of three: can feel automatic.', 'Keep the strongest one or two.');
  }

  // A comma-led opener ("Plus,") is never flagged on its own: nothing above targets it.
  return marks.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** `plain` in the case of `original`: "Utilize" -> "Use", "UTILIZE" -> "USE", "utilize" -> "use". */
export function matchCase(original, plain) {
  if (/\p{Lu}/u.test(original) && original === original.toUpperCase() && original.length > 1) {
    return plain.toUpperCase();
  }
  if (/^\p{Lu}/u.test(original)) return plain.charAt(0).toUpperCase() + plain.slice(1);
  return plain;
}

const SPACE = /[ \t]/;

/**
 * The text edits that put `fix` in place of text[start, end) in one block: [{start, end, insert}],
 * last edit first so each can be applied without moving the others, plus `caret` (where the cursor
 * goes after all of them). A cut (fix "") also takes one space with it, a comma left dangling
 * ("Honestly, we" / "it, really, today"), and capitalizes the next word when the cut word
 * opened the sentence with a capital.
 */
export function planFix(text, start, end, fix) {
  if (fix !== '') return { edits: [{ start, end, insert: fix }], caret: start + fix.length };
  const opensSentence = splitSentences(text)
    .some((x) => x.start + x.text.match(/^["'“‘(\[]*/)[0].length === start);
  const before = text.slice(0, start);
  const afterComma = before.endsWith(', ');
  const repeated = afterComma && before.slice(0, -2).match(/[\p{L}\p{N}'-]+$/u)?.[0].toLowerCase()
    === text.slice(start, end).toLowerCase();
  let s = start;
  let e = end;
  if (repeated && text[e] !== ',') {
    s -= 2; // "very, very good" -> "very good"
  } else {
    if (text[e] === ',') e += 1; // "We really, truly" -> "We truly"
    if (SPACE.test(text[e] ?? '')) e += 1;
    else if (afterComma && /^[.!?;:…]/.test(text.slice(e))) s -= 2; // "good, really; but" -> "good; but"
    else if (SPACE.test(text[s - 1] ?? '')) s -= 1;
  }
  const edits = [];
  const next = text[e] ?? '';
  if (opensSentence && /^\p{Lu}/u.test(text.slice(start)) && /\p{Ll}/u.test(next)) {
    edits.push({ start: e, end: e + 1, insert: next.toUpperCase() });
  }
  edits.push({ start: s, end: e, insert: '' });
  return { edits, caret: s };
}

// Signs of broken punctuation: punctuation opening a sentence, a comma/semicolon/colon right
// before more punctuation, a sentence end right before a comma, and a double space.
const BROKEN = [
  /(?:^|[.!?…]["')\]”’]*\s+|\n)["'(\[“‘]*[,.;:!?…]/g,
  /[,;:]\s*[,.;:!?…]/g,
  /[.!?…]\s*[,;:]/g,
  / {2}/g,
];
const brokenCount = (t) => BROKEN.reduce((n, re) => n + (t.match(re)?.length ?? 0), 0);

/** Would cutting text[start, end) leave clean text? No new broken punctuation, nothing emptied. */
export function cutIsClean(text, start, end) {
  const { edits } = planFix(text, start, end, '');
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.insert + out.slice(e.end);
  return out.trim() !== '' && brokenCount(out) <= brokenCount(text);
}

export function markKey(m) {
  return `${m.type}|${m.sentence}|${m.text}`;
}

export function countByType(marks) {
  const counts = Object.fromEntries(MARK_TYPES.map((t) => [t, 0]));
  for (const m of marks) counts[m.type] += 1;
  return counts;
}
