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
const TRIPLET_RE = new RegExp(`(?<![${L}'-])${ITEM},[ \\t]+${ITEM},?[ \\t]+and[ \\t]+${ITEM}(?![${L}'-])`, 'giu');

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
  const add = (type, start, end, why, suggestion, { soft = true } = {}) => {
    if (soft && overlaps(quiet, start, end)) return;
    const sentence = sentenceAt(sentences, start);
    marks.push({
      type, start, end, sentence: sentence ? sentence.text : '', text: text.slice(start, end), why, suggestion,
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
        why: 'Very hard to read: long and dense.', suggestion: 'Split it into shorter sentences.',
      });
    } else if (grade >= HARD_ARI) {
      marks.push({
        type: 'hard', start: s.start, end: s.end, sentence: s.text, text: s.text,
        why: 'Hard to read: long and complex.', suggestion: 'Split it into two sentences.',
      });
    }
  }

  for (const [, re] of FILLER_RES) {
    for (const m of text.matchAll(re)) {
      add('filler', m.index, m.index + m[0].length, 'Filler word: adds little.', `Cut "${m[0].toLowerCase()}".`);
    }
  }
  for (const [, plain, re] of FANCY_RES) {
    for (const m of text.matchAll(re)) {
      add('fancy', m.index, m.index + m[0].length, 'Fancy word: a plainer one works.', `Try "${plain}".`);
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
    const parts = m[0].split(/,[ \t]+/);
    const wc = (t) => t.trim().split(/[ \t]+/).length;
    const yz = Math.max(wc(parts[1]), wc(parts[2].replace(/^and[ 	]+/, '')));
    const xWords = parts[0].split(/[ \t]+/);
    const lead = xWords.slice(0, Math.max(0, xWords.length - yz)).join(' ');
    const start = m.index + (lead ? lead.length + 1 : 0);
    add('triplet', start, m.index + m[0].length, 'List of three: can feel automatic.', 'Keep the strongest one or two.');
  }

  // A comma-led opener ("Plus,") is never flagged on its own: nothing above targets it.
  return marks.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function markKey(m) {
  return `${m.type}|${m.sentence}|${m.text}`;
}

export function countByType(marks) {
  const counts = Object.fromEntries(MARK_TYPES.map((t) => [t, 0]));
  for (const m of marks) counts[m.type] += 1;
  return counts;
}
