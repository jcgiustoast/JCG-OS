---
title: Writing page — a quiet place to write, with Hemingway-style marks tuned to Juan
created: 2026-12-04
updated: 2026-12-04
status: approved by Juan 2026-12-04
---

# Writing page — design

## Why

Juan writes the source of all his content himself (long posts, scripts, bullets); Claude only corrects (see memory `feedback-juan-writes-claude-corrects`). Today he writes those drafts in the Claude chat box. He doesn't like it:

- no titles or subtitles (no H1, H2), no real formatting;
- the moment he sends, Claude answers, so the draft is never just his.

He could write in Notion (he already uses it for his content plan), but Notion gives him no feedback on the writing itself. The missing piece is **recommendations that make his writing better**, like the Hemingway Editor gives, plus the reading grade.

## What it is

A single page, published as a private Claude artifact, installable as a Windows app. A clean editor with formatting, a reading grade, and marks on sentences that need work. The marks follow Hemingway's general rules plus Juan's own voice rules.

```
┌──────────────────────────────────────────────┐
│ ☰ Drafts          [Write | Edit]   Grade 7   │
│                                              │
│   # Why ROAS lies to you                     │
│                                              │
│   Most brands look at ROAS and stop there.   │
│   [That's a mistake that is costing them    ]│ ← yellow: hard to read
│   [a lot of money every single month.       ]│
│   We [leverage] the data...                  │ ← purple: corporate verb
│                                              │
│                         [Check my voice]  [Copy for Notion]
└──────────────────────────────────────────────┘
```

## Goals

1. **Write mode**: a clean page. Headings (H1–H3), bold, italic, bulleted and numbered lists. No marks, no colours. Only his text shows while he types: the top bar, Copy for Notion and the drafts fade out, and come back when the mouse moves, he taps the top, or Tab reaches them; no grade in Write mode (Juan, 2026-12-05: "When I click on Write, I don't want to see any distraction").
2. **Edit mode**: the same text with marks on. Clicking a mark shows his sentence, why it's flagged, and a suggestion. He fixes it or ignores it (dismiss).
3. **Reading grade**, visible in Edit mode, updating as he types. Target for posts: 6–8 (Hemingway's ceiling is 9). Shown with a plain label ("Good", "Hard", "Very hard").
4. **Instant marks** (rule-based, computed in the page, no Claude call):
   - Hemingway's: hard-to-read sentences (yellow), very-hard sentences (red), filler/weak words like "very", "really", "actually", "just" (blue), passive voice (green), fancy words with a plain alternative, e.g. "utilize" → "use" (purple-ish / distinct colour).
   - Juan's own: long dashes (em/en dash used as a break; zero is the target for posts), corporate verbs ("leverage", "align", "optimize", "synergy", "streamline", etc.), lists of three that sound too neat (heuristic: "X, Y, and Z" triplets of similar-length items).
   - Counts per mark type shown in a small summary (like Hemingway's sidebar), only in Edit mode.
5. **Check my voice** button: sends the draft to Claude (artifact `sample` capability) and gets back judgment marks the rules can't catch — "sounds like a consulting slide", "balanced/symmetrical phrasing", "over-polished phrase". Same format as other marks: sentence, why, suggestion. Only runs when he clicks. Must leave his natural habits alone (see Constraints).
6. **Drafts**: multiple drafts, autosaved, listed in a hideable left sidebar (title = first heading or first line; last-edited date). New, rename by heading, delete (with confirm).
7. **Copy for Notion**: copies the current draft to the clipboard as Markdown, so pasting into Notion keeps headings, bold and lists.
8. **Installable** as a Windows app (artifact `desktop` capability).
9. **Works on his phone too** (Juan, 2026-12-04: "Phone too"). Opened from the same link in a phone browser, same drafts (synced via `db`). Phone layout: drafts list slides in from a menu button; a small formatting bar above the keyboard (heading, bold, list), since there are no keyboard shortcuts; tapping a mark opens a panel from the bottom with the why and the suggestion. Grade and Write/Edit toggle stay in the top bar. The editor and marks must be tested on phone keyboards (iOS Safari and Android Chrome), where editable text with drawn-over marks often breaks.

## Non-goals

- Not a Notion replacement or a content planner. No status, dates, platforms.
- No live AI while writing. Claude never speaks unless he clicks "Check my voice".
- No rewriting his text automatically. Suggestions only; he makes every change.
- Spanish analysis. English only for now (the grade formula is built for English). Spanish can come later.
- No sharing or collaboration.

## Anti-goals (would make it a failure even if it works)

- **Distracting while writing**: colours, pop-ups or counters that appear in Write mode.
- **Erasing his voice**: flagging his natural habits as errors. Leave alone: sentence fragments, comma-led openers ("Plus,", "Also,", "So,", "Meaning,"), ellipsis as a thinking turn, inline parenthetical definitions, capitalized metric names (Conversion Rate), his Spanish-English phrasing ("these type of jobs").
- **Losing a draft**: autosave must be reliable; deleting requires confirmation.

## Constraints

- Lives as a Claude artifact (private to Juan). Capabilities needed: `db` + `user` (per-person draft storage), `sample` (Check my voice), `desktop` (install as app). Confirmed available on runtime contract 0.2.101.
- Look: quiet. White page, grey text, readable serif or clean sans at a comfortable width (~680px). Juan's purple only for buttons and some marks. See memory `jcg-os-brand-spec` for exact purple and fonts.
- Voice rules source of truth: memory `writing-voice` and `~/.claude/skills/humanize/references/juan-voice.md`. The voice-check prompt should be built from those.

## Approaches considered

1. **Artifact page, installable as Windows app** — live marks while editing, drafts saved inside it, one-click copy to Notion. Trade-off: drafts live in the app, not in Notion, until copied. **Picked** by Juan ("Can't it be an artifact you create?").
2. **Keep writing in Notion, separate checker page** — paste a finished draft in to see marks. Trade-off: no marks while writing, two windows, copying back and forth. Rejected.
3. **Local program saving drafts as files in the vault** — same experience as 1, drafts as files. Trade-off: more to build and maintain for little gain. Rejected.

## What Juan decided

- Formatting (H1, H2 etc.) is a must.
- Hemingway-style recommendations are the core reason for this.
- Reading grade must be there.
- Artifact, not a local program.
- Approved the sketch above (Write/Edit toggle, grade in corner, Check my voice, Copy for Notion, drafts sidebar).
- It must work on his phone too, not only the computer.

## Claude's calls (Juan can change)

- Quiet look with purple accents only.
- English only at first.
- Grade target 6–8 for posts.
- Dismissing hides that one mark only. It stays hidden while the sentence is unchanged (saved with the draft); if he edits the sentence, the mark can come back.
- "Check my voice" marks are saved with the draft, each tied to its sentence's text. A mark disappears when its sentence changes. Running the check again replaces them.
- Saving: every change saves to the browser first, then syncs to `db`. If two copies differ (offline, or browser and app open at once), the most recently edited one wins. Writing offline works; it syncs when back online.
- Deleting a draft moves it to a trash for 30 days, restorable, on top of the confirm prompt.

## Left to the builder

- Editor technology (contenteditable vs a small editor library; must work inside the artifact sandbox).
- Exact readability formula (Automated Readability Index is what Hemingway uses; Flesch-Kincaid acceptable) and sentence-difficulty thresholds.
- Word lists for filler, fancy and corporate words; passive-voice heuristic.
- How marks are drawn over editable text without disturbing the cursor.
- Data shape for drafts in `db`.
- Prompt for the voice check and its JSON output shape.
