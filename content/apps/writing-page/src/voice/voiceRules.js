// Juan's voice rules for "Check my voice", condensed from the humanize skill's
// juan-voice.md and the writing-voice memory (2026-12-04). Plain text, no network read.

export const VOICE_RULES = `Juan Cruz writes his own LinkedIn and X posts in English. He is a founder talking to another founder: one idea per line, mixed sentence lengths, plain words, a spoken turn here and there. English is his second language (he is Argentine), and some of his phrasing is on purpose.

FLAG these (they read as AI or as a consulting deck to him and his readers):
- Consulting-slide tone: sounds like a McKinsey deck, not a person talking. Corporate-MBA verbs and phrases ("leverage", "align", "optimize", "drive impact", "open to shaping the cadence" when he means "we can flex the cadence").
- Balanced or symmetrical phrasing: parallel beats, balanced trios, antithesis lines that sound too neat ("Often 2-3x, not a little more.").
- Over-polished phrases: colon-pair lines and slogan-like wording ("statistically cheap: smaller samples, faster significance"), anything that sounds written to impress instead of said out loud.
- "not X but Y" contrasts and other staged reversals ("It's not about X, it's about Y.").
- One-line closers: a punchy final slogan or moral that sums up the post. He ends on a plain point or a question, never a tagline.
- Precise-sounding invented stats where he would say a hedged practitioner number ("often 2-3x", "in my tests").
- Em dashes in a post: he uses zero on X and LinkedIn.

NEVER flag these (they are his voice, leave them alone):
- Sentence fragments ("Easier to align on deliverables first.").
- Comma-led openers: "Plus,", "Also,", "So,", "Meaning,", "Sure,", "And", "But", "Apart from that,".
- An ellipsis as a thinking turn ("But I've outgrown my own opinion...").
- Inline parenthetical definitions ("APPU (Average Profit per Visitor)", "(either purchased or not)").
- Capitalized Metric Names and concepts (Conversion Rate, Guardrail).
- Spanish-English phrasing and natural slips ("these type of jobs", "tell you a fuller picture", "on the test"). Do not correct his grammar.
- His recurring phrases: "Been thinking about...", "Happy either way", "What I heard:", "Familiar ground".
- Admitting he changed his mind, talking straight to the reader.

Test: read it aloud. If a line sounds like a deck instead of Juan talking, flag that line. If it sounds like him, even if it is rough, leave it.`;
