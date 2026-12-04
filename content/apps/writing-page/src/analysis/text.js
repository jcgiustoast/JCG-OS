// Pure text analysis: sentence splitting and reading grade (ARI).

const QUOTE_MAP = { '\u2019': "'", '\u2018': "'", '\u201C': '"', '\u201D': '"', '\u00A0': ' ' };

/** Straighten smart quotes, nbsp -> space. 1:1 replacement, so offsets stay valid. */
export function normalize(text) {
  return text.replace(/[\u2018\u2019\u201C\u201D\u00A0]/g, (c) => QUOTE_MAP[c]);
}

const ABBREVIATIONS = new Set(['e.g', 'i.e', 'vs', 'etc', 'mr', 'mrs', 'dr', 'u.s', 'u.k']);
const CLOSERS = new Set(['"', "'", ')', ']', '\u201D', '\u2019']);

function isSpace(c) {
  return c !== undefined && /\s/.test(c);
}

function isAbbreviation(text, periodIndex) {
  let i = periodIndex;
  while (i > 0 && !isSpace(text[i - 1])) i--;
  const token = text.slice(i, periodIndex).replace(/^[("'\[]+/, '').toLowerCase();
  return ABBREVIATIONS.has(token);
}

/** Split into sentences; each has trimmed text and [start, end) offsets into `text`. */
export function splitSentences(text) {
  const result = [];
  let from = 0;
  const push = (to) => {
    let s = from;
    let e = to;
    while (s < e && isSpace(text[s])) s++;
    while (e > s && isSpace(text[e - 1])) e--;
    if (e > s) result.push({ text: text.slice(s, e), start: s, end: e });
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '.' || c === '!' || c === '?' || c === '\u2026') {
      let j = i;
      while (j + 1 < text.length && '.!?\u2026'.includes(text[j + 1])) j++;
      let k = j + 1;
      while (k < text.length && CLOSERS.has(text[k])) k++;
      const atBoundary = k >= text.length || isSpace(text[k]);
      const abbrev = c === '.' && j === i && isAbbreviation(text, i);
      if (atBoundary && !abbrev) {
        push(k);
        from = k;
      }
      i = k;
    } else if (c === '\n') {
      push(i);
      from = i + 1;
      i++;
    } else {
      i++;
    }
  }
  push(text.length);
  return result;
}

const WORD_RE = /[\p{L}\p{N}]+(?:(?:['\u2019-]|(?<=\p{N})[.,](?=\p{N}))[\p{L}\p{N}]+)*/gu;

export function countWords(text) {
  return (text.match(WORD_RE) || []).length;
}

/** Letters and digits only. */
export function countLetters(text) {
  return (text.match(/[\p{L}\p{N}]/gu) || []).length;
}

/** Automated Readability Index, rounded, floor 0. null when there are no words. */
export function ari(text) {
  const words = countWords(text);
  if (words < 2) return null; // one word is not enough to grade
  const sentences = Math.max(1, splitSentences(text).filter((s) => countWords(s.text) > 0).length);
  const grade = 4.71 * (countLetters(text) / words) + 0.5 * (words / sentences) - 21.43;
  return Math.max(0, Math.round(grade));
}

export function gradeLabel(grade) {
  if (grade === null || grade === undefined) return '\u2013';
  if (grade <= 6) return 'Good';
  if (grade <= 8) return 'OK';
  if (grade === 9) return 'Hard';
  return 'Very hard';
}
