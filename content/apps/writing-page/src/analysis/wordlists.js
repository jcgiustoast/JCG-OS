// Word lists for rule marks. All lower-case.

export const FILLER = [
  'very', 'really', 'actually', 'just', 'basically', 'literally',
  'quite', 'simply', 'totally', 'extremely', 'definitely', 'honestly',
];

// fancy word -> plain word. "leverage" is reported as corporate only.
export const FANCY = {
  utilize: 'use',
  facilitate: 'help',
  commence: 'start',
  endeavor: 'try',
  numerous: 'many',
  'prior to': 'before',
  'in order to': 'to',
  approximately: 'about',
  demonstrate: 'show',
  assist: 'help',
  purchase: 'buy',
};

export const CORPORATE = [
  'leverage', 'align', 'alignment', 'optimize', 'synergy', 'synergies',
  'streamline', 'holistic', 'robust', 'seamless', 'empower', 'unlock',
  'game-changer', 'best-in-class', 'stakeholders', 'circle back', 'move the needle',
];

export const BE_FORMS = ['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being'];

export const IRREGULAR_PARTICIPLES = [
  'run', 'done', 'made', 'given', 'taken', 'written', 'seen', 'built', 'sent',
  'paid', 'found', 'known', 'shown', 'chosen', 'held', 'kept', 'told', 'sold',
  'brought', 'bought', 'caught', 'led', 'left', 'lost', 'met', 'put', 'read',
  'set', 'won', 'broken', 'driven', 'spoken', 'stolen', 'begun', 'gone',
];

// -ed words that describe a state, not an action; "I was tired" is not passive.
export const STATE_ADJECTIVES = [
  'tired', 'bored', 'excited', 'interested', 'worried', 'scared', 'pleased',
  'surprised', 'confused', 'married', 'supposed', 'used', 'tied',
];

// Words ending in "ed" that are not participles.
export const NOT_PARTICIPLES = ['need', 'speed', 'indeed', 'seed', 'feed', 'bleed', 'breed', 'weed', 'deed', 'red', 'bed'];
