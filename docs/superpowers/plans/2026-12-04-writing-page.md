# Writing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A private Claude artifact where Juan writes with headings and lists, sees a live reading grade, and in Edit mode sees Hemingway-style marks plus his own voice marks; drafts sync between computer and phone.

**Architecture:** Pure analysis and storage logic lives in small ES modules tested with `node --test`. The editor is ProseMirror (marks drawn as decorations, so the cursor is never disturbed), bundled locally with esbuild into one `app.js` next to `index.html`. Both files are published with `publish_files`; capabilities `db`, `user`, `sample`, `desktop` are declared after the first publish.

**Tech Stack:** Node 22, `node:test`, esbuild, prosemirror-state / -view / -model / -schema-basic / -schema-list / -commands / -keymap / -history / -inputrules (exact versions pinned in package.json), plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-04-writing-page-design.md`

## Global Constraints

- Project folder: `content/apps/writing-page/`. `node_modules/` and `dist/` are gitignored.
- English analysis only. Grade = Automated Readability Index: `4.71*(letters/words) + 0.5*(words/sentences) - 21.43`, rounded, floor 0.
- Grade labels: ≤ 6 "Good", 7–8 "OK", 9 "Hard", ≥ 10 "Very hard". Target for posts 6–8 (shown as hint text "Aim for 6–8").
- Sentence marks: sentence ARI ≥ 10 and ≥ 14 words → `hard` (yellow); ARI ≥ 14 and ≥ 14 words → `veryHard` (red). One sentence gets at most one of the two.
- Write mode shows no marks, no counts, no pop-ups. Only the grade.
- Never flag: sentence fragments, comma-led openers ("Plus,", "Also,", "So,", "Meaning,", "Sure,"), ellipsis, inline parentheses, Capitalized Metric Names, "these type of".
- Suggestions only; the page never changes his text on its own.
- Look: white page `#fff`, ink `#1d1d1f`, grey UI `#E7E5E6`, purple `#B084D3` for buttons and the voice marks. Body font Archivo (Google Fonts), 18px, column max 680px. Dark theme supported (viewer sets `data-theme`). Mark colours: hard `#fff3b0`, veryHard `#ffc9c9`, filler `#cfe3ff`, passive `#d3f5d3`, fancy `#ead9f5`, dash/corporate/triplet/voice: underline in `#B084D3`.
- All text from Claude or db is set with `textContent`, never as HTML.
- Trash keeps deleted drafts 30 days.

## Review Focus

1. **Typing fast in Edit mode on a phone keyboard** (autocorrect, swipe typing): the cursor must not jump and marks must not eat characters. → Task 6 test `decorations never change doc text` + Task 9 manual phone check.
2. **Offline, then back online with the other device having edited the same draft**: newer `updatedAt` wins, the losing version is not silently lost — it is kept as a "conflict copy" draft when both sides changed since last sync. → Task 4 test `both changed since last sync keeps a conflict copy`.
3. **Empty or one-word draft**: grade shows "–", no divide-by-zero, no marks. → Task 2 test `empty text grade is null`.
4. **Pasting a long article from Notion or Google Docs** (rich HTML, odd characters, smart quotes, non-breaking spaces): pasted into the schema without breaking, analysis handles curly quotes and ` `. → Task 2 test `normalizes smart quotes and nbsp`, Task 6 test `paste of foreign HTML keeps only schema nodes`.
5. **Claude voice check returns junk** (non-JSON, a sentence not in the draft, a rate limit): show a calm one-line message, keep existing marks, never loop. → Task 7 tests `drops marks whose sentence is not in the doc`, `invalid json returns error result`.

---

### Task 1: Project scaffold and build

**Files:**
- Create: `content/apps/writing-page/package.json`, `build.mjs`, `src/index.html`, `src/styles.css`, `src/main.js`, `test/smoke.test.js`
- Modify: `.gitignore` (add `content/apps/writing-page/node_modules/` and `content/apps/writing-page/dist/`)

**Interfaces:**
- Produces: `npm test` runs `node --test test/`; `npm run build` writes `dist/index.html` (copied from `src/index.html` with `styles.css` inlined) and `dist/app.js` (esbuild bundle of `src/main.js`, format `iife`, target `es2020`, minified).

- [ ] **Step 1:** Write `test/smoke.test.js` asserting that after `await import('../build.mjs')`'s exported `build()` runs, `dist/index.html` contains `<script src="app.js">` and `dist/app.js` exists.
- [ ] **Step 2:** Run `npm test` → FAIL (no build.mjs).
- [ ] **Step 3:** Create package.json (`"type":"module"`, deps pinned exactly, devDep esbuild), `build.mjs` exporting `build()`, minimal `src/index.html` (doctype, viewport meta, `<title>Writing page</title>`, Archivo Google Fonts link, `<div id="app">`, `<script src="app.js">` last in body), `src/main.js` that renders "Loading…".
- [ ] **Step 4:** `npm install && npm test` → PASS.
- [ ] **Step 5:** Commit `add writing page scaffold`.

### Task 2: Text analysis — sentences and reading grade

**Files:**
- Create: `src/analysis/text.js`, `test/text.test.js`

**Interfaces:**
- Produces:
  - `normalize(text: string): string` — curly quotes → straight, ` ` → space, keeps length identical (1:1 char replacement only, so offsets stay valid).
  - `splitSentences(text: string): Array<{text: string, start: number, end: number}>` — splits on `.`, `!`, `?`, `…` followed by space/end; does not split on decimals (`2.5x`), `e.g.`, `i.e.`, `vs.`, `U.S.`.
  - `countWords(text): number`, `countLetters(text): number` (letters and digits).
  - `ari(text: string): number | null` — null when 0 words.
  - `gradeLabel(grade: number | null): "Good"|"OK"|"Hard"|"Very hard"|"–"`.

- [ ] **Step 1:** Write tests:
  - `splitSentences("Most brands stop there. That's a mistake!")` → 2 sentences, second `start === 24`.
  - `splitSentences("We saw 2.5x lift, e.g. on PDPs. Done.")` → 2 sentences.
  - `empty text grade is null`: `ari("") === null`, `gradeLabel(null) === "–"`.
  - `ari("The cat sat on the mat.")` ≤ 2; a 40-word sentence of 3-syllable words ≥ 14.
  - `gradeLabel(6)==="Good"`, `(8)==="OK"`, `(9)==="Hard"`, `(10)==="Very hard"`.
  - `normalizes smart quotes and nbsp`: `normalize("“Hi” there’s")` → `"\"Hi\" there's"`, same length.
- [ ] **Step 2:** Run `node --test test/text.test.js` → FAIL.
- [ ] **Step 3:** Implement in `src/analysis/text.js`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `add sentence split and reading grade`.

### Task 3: Rule marks

**Files:**
- Create: `src/analysis/wordlists.js`, `src/analysis/rules.js`, `test/rules.test.js`

**Interfaces:**
- Consumes: `normalize`, `splitSentences`, `ari`, `countWords` from Task 2.
- Produces:
  - `type MarkType = "hard"|"veryHard"|"filler"|"passive"|"fancy"|"dash"|"corporate"|"triplet"|"voice"`
  - `type Mark = {type: MarkType, start: number, end: number, sentence: string, why: string, suggestion: string}` (offsets within the given block text)
  - `findMarks(blockText: string): Mark[]` — sorted by start.
  - `markKey(m: Mark): string` — `${type}|${sentence}|${blockText.slice(start,end)}` — used for dismissals.
  - `countByType(marks: Mark[]): Record<MarkType, number>`.
- Word lists (exported arrays, lower-case): filler `very, really, actually, just, basically, literally, quite, simply, totally, extremely, definitely, honestly`; fancy map `utilize→use, leverage→use, facilitate→help, commence→start, endeavor→try, numerous→many, prior to→before, in order to→to, approximately→about, demonstrate→show, assist→help, purchase→buy`; corporate `leverage, align, alignment, optimize, synergy, synergies, streamline, holistic, robust, seamless, empower, unlock, game-changer, best-in-class, stakeholders, circle back, move the needle`.
- `leverage` is reported as `corporate` only (not also `fancy`).

- [ ] **Step 1:** Write tests:
  - hard/veryHard thresholds from Global Constraints; a 10-word sentence with long words is NOT marked (word floor 14).
  - `findMarks("We really need this.")` → one `filler` covering `really`, suggestion `Cut "really".`
  - passive: `"The test was run by the team."` → `passive` over `was run`; `"I was tired."` → none (no past participle); irregular participles list includes `run, done, made, given, taken, written, seen, built, sent, paid, found`.
  - fancy: `"We utilize data."` → `fancy`, suggestion `Try "use".`
  - dash: `"Fast — and cheap."` and `"Fast – cheap"` → `dash`; hyphenated `"e-commerce"` → none.
  - corporate: `"We leverage data to align teams."` → 2 `corporate`, 0 `fancy`.
  - triplet: `"It is fast, cheap, and simple."` → `triplet`; `"Plus, we can test it."` → none.
  - never-flag: `"Plus, these type of jobs... Conversion Rate (CR) went up."` → `[]`.
  - `markKey` stable for same input.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Passive heuristic: form of *be* (`am|is|are|was|were|be|been|being`) followed within one optional adverb by a word ending in `ed` or in the irregular list. Triplet heuristic: `X, Y,? and Z` where X, Y, Z are 1–3 words each.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `add rule marks`.

### Task 4: Draft storage and sync

**Files:**
- Create: `src/store/drafts.js`, `src/store/merge.js`, `test/merge.test.js`, `test/drafts.test.js`

**Interfaces:**
- Produces:
  - `type Draft = {id: string, title: string, doc: object /* ProseMirror JSON */, updatedAt: number, syncedAt: number, deletedAt: number|null, dismissed: string[], voiceMarks: VoiceMark[]}` (`VoiceMark` from Task 7: `{sentence, phrase, why, suggestion}`)
  - `merge(local: Draft|null, remote: Draft|null): {keep: Draft, conflictCopy: Draft|null}` — newer `updatedAt` wins; if both `updatedAt > local.syncedAt` and docs differ, the loser becomes `conflictCopy` with new id and title suffixed ` (other copy)`.
  - `purgeTrash(drafts: Draft[], now: number): {keep: Draft[], purge: string[]}` — purge where `deletedAt` older than 30 days.
  - `titleOf(doc): string` — first heading text, else first 60 chars of first paragraph, else `"Untitled"`.
  - `createStore({local: Storage|null, db: DbNamespace|null, userId: string|null, now: () => number}): Store` with `list(): Draft[]` (not deleted, newest first), `trash(): Draft[]`, `get(id)`, `save(draft)` (writes local immediately; db write debounced 1500 ms, one write in flight per doc), `remove(id)` (sets `deletedAt`), `restore(id)`, `syncAll(): Promise<void>`, `onChange(cb)`.
  - db path: `db.collection("data/users/" + userId).doc(draftId)`. Local keys: `wp:draft:<id>`, `wp:index`.
- [ ] **Step 1:** Write tests (merge.test.js, pure): remote newer wins; local newer wins; `both changed since last sync keeps a conflict copy`; identical docs → no copy; `null` sides handled; purgeTrash at 29 and 31 days; `titleOf` cases.
- [ ] **Step 2:** Write tests (drafts.test.js) with an in-memory `local` stub and a fake `db` object recording writes: save writes local synchronously; two saves within 1500 ms → one db write; `local === null` (storage throws) still works in memory; `db === null` works local-only; `remove` hides from `list()` and shows in `trash()`.
- [ ] **Step 3:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 4:** Commit `add draft storage with offline sync and trash`.

### Task 5: Markdown export

**Files:**
- Create: `src/export/markdown.js`, `test/markdown.test.js`

**Interfaces:**
- Produces: `toMarkdown(docJson: object): string` — works on ProseMirror JSON (no editor needed). Handles heading 1–3 (`#`..`###`), paragraph, bold `**`, italic `*`, bullet list `- `, ordered list `1. `, nested lists (2-space indent), hard break, blank line between blocks.
- [ ] **Step 1:** Tests: heading + paragraph with bold → `"# Title\n\nSome **bold** text"`; ordered list numbering; nested bullet; empty doc → `""`; text containing `*` is escaped `\*`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `add markdown export`.

### Task 6: Editor with modes and mark decorations

**Files:**
- Create: `src/editor/schema.js`, `src/editor/editor.js`, `src/editor/marksPlugin.js`, `test/editor.test.js`

**Interfaces:**
- Consumes: `findMarks`, `markKey` (Task 3); `Draft.dismissed`, `Draft.voiceMarks` (Task 4); `anchorVoiceMarks` (Task 7 — until Task 7 lands, pass `[]`).
- Produces:
  - `schema` — basic schema nodes (doc, paragraph, heading levels 1–3, text, hard_break) + bullet_list/ordered_list/list_item; marks strong, em. No images, code, links, tables.
  - `createEditor(mount: HTMLElement, {doc, mode, dismissed, voiceMarks, onChange(docJson), onMarkClick(mark, rect)}): Editor`
  - `Editor`: `setMode("write"|"edit")`, `setDismissed(string[])`, `setVoiceMarks(VoiceMark[])`, `getDoc(): object`, `plainBlocks(): string[]`, `exec(cmd: "h1"|"h2"|"h3"|"bold"|"italic"|"bullet"|"ordered"|"undo"|"redo")`, `destroy()`.
  - `computeDecorations(doc, {mode, dismissed, voiceMarks}): Array<{from, to, mark: Mark}>` — exported pure function; returns `[]` in write mode. Runs `findMarks` per textblock, maps block offsets to doc positions, drops dismissed keys.
  - Mark spans get class `m-<type>` and `data-key`. Clicks on them call `onMarkClick`.
  - Keymap: Mod-b, Mod-i, Mod-z, Mod-Shift-z; input rules `# `, `## `, `### `, `- `, `1. `.
  - Analysis re-runs only on changed blocks, debounced 150 ms.
- [ ] **Step 1:** Tests (node, using prosemirror-model + state without a view): `computeDecorations` empty in write mode; in edit mode finds the `filler` in `"We really need this."` with correct doc positions (`from` = 1 + offset); dismissed key removes it; `decorations never change doc text` (apply plugin state through 20 random insertions, assert `doc.textContent` equals the inserted string); `paste of foreign HTML keeps only schema nodes` (parse `<table><tr><td>Hi</td></tr></table><h4>x</h4><img>` with `DOMParser.fromSchema` using a minimal DOM stub — linkedom devDependency — → only paragraphs with "Hi" and "x").
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `add editor with write/edit modes and mark decorations`.

### Task 7: Check my voice

**Files:**
- Create: `src/voice/voiceRules.js`, `src/voice/voiceCheck.js`, `test/voiceCheck.test.js`

**Interfaces:**
- Produces:
  - `VOICE_RULES: string` — condensed from `~/.claude/skills/humanize/references/juan-voice.md` and memory `writing-voice`: what to flag (consulting-slide tone, balanced/symmetrical phrasing, over-polished phrases, "not X but Y" contrasts, one-line closers) and the never-flag list from Global Constraints. Copy the rules as text into the file; no network read.
  - `buildVoicePrompt(markdown: string): string` — instructions + VOICE_RULES + draft + exact output format: JSON array of `{sentence: string /* copied exactly from the draft */, phrase: string, why: string /* ≤ 12 words */, suggestion: string}`, max 8 items, empty array if nothing.
  - `parseVoiceResult(value: unknown, blocks: string[]): {ok: true, marks: VoiceMark[]} | {ok: false, message: string}` — keeps only items whose `sentence` appears in some block after `normalize`.
  - `anchorVoiceMarks(voiceMarks: VoiceMark[], blockText: string): Mark[]` — type `voice`, range = `phrase` inside `sentence` if found, else whole sentence. Marks whose sentence no longer appears produce nothing (that is how they disappear after edits).
  - `runVoiceCheck(sample, markdown, blocks, signal): Promise<parse result>` — calls `sample.json(buildVoicePrompt(markdown), {modelTier: "default", signal, cache: false})`; maps `rate_limited` to message "Claude is busy. Try again in a minute.", `not_granted` to "Voice check is turned off for this page.", other errors to "Couldn't check right now."
- [ ] **Step 1:** Tests: prompt contains draft and the never-flag list; `drops marks whose sentence is not in the doc`; `invalid json returns error result` (string `"oops"` → `ok:false`); anchor finds phrase range; anchor on edited sentence → `[]`; `runVoiceCheck` with fake sample rejecting `{code:"rate_limited"}` → the busy message, called exactly once.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `add voice check`.

### Task 8: App shell — UI wiring, desktop and phone layouts

**Files:**
- Create: `src/ui/app.js`, `src/ui/sidebar.js`, `src/ui/markPanel.js`, `src/ui/toolbar.js`
- Modify: `src/main.js`, `src/index.html`, `src/styles.css`

**Interfaces:**
- Consumes: everything above. `claude.use("db")`, `claude.use("user")`, `claude.use("sample")`, `claude.use("desktop")` — each may resolve `null`; the page must work fully with all four null (local-only, no voice button, no install button).
- Produces the screen from the spec sketch:
  - Top bar: menu button (drafts), `Write | Edit` toggle, grade number + label (`title` attribute "Aim for 6–8"). Toggle remembered in localStorage.
  - Edit mode only: a counts strip under the top bar ("3 hard · 1 very hard · 2 filler · …", zero counts hidden) and the bottom-right buttons `Check my voice` (hidden if sample null; shows "Checking…" and disables while running; result message in a single line under the counts strip) and `Copy for Notion` (both modes; `navigator.clipboard.writeText(toMarkdown(doc))` in the click handler; shows "Copied" for 2 s; on refusal shows a textarea with the markdown selected).
  - Sidebar (left, 280px, hideable on desktop; full-height slide-in overlay below 700px): `New draft`, list (title, "edited 2h ago"), `Trash` section (restore, days left). Delete asks with an in-page confirm dialog (no `confirm()`), then calls `store.remove`.
  - Mark panel: desktop = popover beside the mark; below 700px = bottom sheet. Shows the sentence, `why`, `suggestion`, and a `Dismiss` button (adds `markKey` to `draft.dismissed`, saves).
  - Phone formatting bar (below 700px only, both modes): H1, H2, Bold, List, Numbered, Undo — fixed to the bottom of `window.visualViewport` so it rides above the keyboard (update on `visualViewport` `resize`/`scroll`). 44px targets.
  - Install button in the sidebar footer when `await desktop?.install.state() === "available"`.
  - Autosave: `onChange` → `store.save` with new `updatedAt`, title from `titleOf`. On load and on `online` event → `store.syncAll()`; db `onSnapshot` on the user's collection updates other open copies through `merge`.
  - Empty state: first visit creates one empty draft with placeholder "Start writing…".
  - Style block opens with the five-line comment the artifact guide asks for (VOICE quiet/clinical, IDEA a clean manuscript page, PICTURE the page itself, COLOUR/TYPE from Global Constraints, LAYOUT single 680px column).
- [ ] **Step 1:** `npm run build`, open `dist/index.html` with the built-in browser preview (`preview_start` with a file URL or a tiny static server). With no `claude` object present the page must load local-only.
- [ ] **Step 2:** Check by hand and with `read_page`: type a title with `# `, a long sentence, "really", "leverage", an em dash → Write mode shows only the grade; Edit mode shows each mark colour and counts; click a mark → panel with Dismiss; dismiss hides only that mark; reload → draft and dismissal persist (localStorage).
- [ ] **Step 3:** `resize_window` mobile preset: sidebar slides in, mark panel is a bottom sheet, formatting bar visible, nothing wider than 360px. Dark theme via `colorScheme: dark`.
- [ ] **Step 4:** `read_console_messages` shows no errors. Commit `add writing page app shell`.

### Task 9: Publish, declare capabilities, verify live

**Files:** none new.

- [ ] **Step 1:** `npm test && npm run build` → all pass.
- [ ] **Step 2:** `publish_files` with `dist/index.html` as `index.html` and `dist/app.js` as `app.js`, title `Writing page`, icon `pen`. Record slug in `content/apps/writing-page/README.md` (one paragraph: what it is, slug, how to rebuild and republish).
- [ ] **Step 3:** `declare_capabilities` with `{db:{}, user:{}, sample:{}, desktop:{}}`. Data lives under `data/users/<id>/` so no rules needed.
- [ ] **Step 4:** Ask Juan to open the link on his computer: write a short draft, Check my voice (first call shows a consent prompt), Copy for Notion and paste into Notion (headings survive), Install as app. Then on his phone: same draft appears, type in Edit mode with autocorrect on, cursor stays put, tap a mark → bottom sheet.
- [ ] **Step 5:** Commit README; tell Juan the link.
