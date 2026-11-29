---
title: Long YouTube video (talking head) — design
created: 2026-11-29
updated: 2026-11-29
status: choices approved by Juan in chat 2026-11-29; builder check done; awaiting Juan's approval of this document
---

# Long YouTube video, talking-head kind — design

## Intent
Fourth look for `/video-edit`, and the first one that isn't a short. Juan's YouTube is weekly (two videos per topic, his own channel from week four of the plan; see memory `weekly-content-v2`). He films one long talking-head take; the tool turns it into a finished 16:9 video edited the way Max Wellcopy edits his brand-study videos, without Juan opening an editor. It also hands back a list of moments that would make good shorts, which feed the existing edited-clip look.

Source study: `docs/superpowers/specs/2026-11-26-max-video-edits-research.md`, section "Long YouTube videos". Juan saw one still per move from Max's three long videos (2026-11-29) before choosing.

## Juan's decisions (2026-11-29, in chat)
- **Two kinds eventually; build talking head first.** Mostly his face, pictures covering the rest (Max's brand-study kind). The screen-recording tutorial kind (circle face cam over a moving screen) is later, separate work.
- **Five moves, no more for now:**
  1. Jump cuts on his face — alternate normal and a bit closer every few seconds; pauses cut.
  2. Proof picture — a brand's homepage, its logo/wordmark under it, shown when he says the brand's name.
  3. Tweet — a founder tweet with the key line highlighted, his face in a corner box.
  4. Big number — a pill with the figure, popping in when he says it.
  5. Lesson card — a plain card with the rule he just said, in big type.
  Not now: the recurring map diagram (later, once videos have clear sections), opening brand footage (he doesn't own it), red critique boxes (belongs to the screen kind), numbered title card (tutorial kind).
- **Claude fetches the pictures, Juan approves.** Claude opens each homepage and tweet in Juan's browser and captures them; Juan approves every still before any render.
- **Suggest short-worthy moments as a list.** Never cut automatically; Juan picks, then the existing edited-clip look makes the short.
- **Render in pieces** (approach below).
- **Feedback page later.** For the first video Juan gives corrections in chat by time ("at 4:30 the number is wrong"). A local review page (each added moment as a still + a note box → fix list) is built after the first video, shaped by the corrections he actually made.

- **The take:** filmed on his phone, held sideways (16:9), in 4K; sound from the phone (no separate mic file). Output stays 1920×1080, so the ~115% jump-cut zoom crops from 4K and stays sharp. Builder: downscale to a 1080p working copy for speed where it doesn't cost the zoom quality.

- **Restarts and repeated lines are cut, each one approved by Juan.** Claude marks every restart/repeat in the transcript (keep the last clean version by default) and lists them on the approval sheet with the words removed; Juan approves each. These cuts are settled before pieces are rendered, so later fixes still only touch one piece.

## Claude's calls, told to Juan and not objected to
- Output 1920×1080, 30 fps, −14 LUFS like the shorts.
- Pauses ≥0.5 s cut (Max has none); filler cuts follow the shorts' existing rules.
- Jump-cut framing: alternate 100% and ~115% (Max: 110–125%) every 2–4 s, on cut boundaries only.
- Proof pictures and tweets fill the frame with his face in a corner box (Max: rectangle ~22% w × 47% h, bottom corner, 2% margin, moves to the emptier corner). Tweet key line highlighted in brand purple.
- Numbers: purple pill #B084D3, Big Shoulders ExtraBold. Lesson cards: plain card, Big Shoulders big text, Archivo Medium small text. Not Max's green, no copying his stickers.
- No running captions (Max uses none on long videos). No music.
- Last 20 s: face only, nothing on screen, so YouTube end-screen buttons have room.
- The opening is not restructured — the edit follows what Juan says; nothing appears on screen he didn't say.

## Flow
1. **Prep:** transcribe the take (existing whisper step), cut pauses/fillers into an edit list (existing cut logic), assign jump-cut framing.
2. **Plan:** Claude reads the transcript and proposes every moment: brand names → proof picture, tweets he mentions → tweet, figures → number pill, rules → lesson card, plus the short-worthy list (30–90 s, bold claim or puzzle → one concrete example with a number → a rule; no "as I showed earlier"). Claude fetches homepages/tweets in Chrome.
3. **Approve:** one page/sheet showing each still, each card's wording and each proposed restart cut, with its time. Juan approves or changes. Hard-limit screen (below) runs here.
4. **Render in pieces**, join, loudness-normalise, check.
5. **Fix:** Juan's corrections by time; only the affected piece re-renders.

## Constraints (carry over from the shorts — must hold)
- Hand-edited files are never overwritten by any step; derived files are rewritten every run; render refuses an out-of-date edit list (same rule as `_require_fresh_edl`).
- `@remotion/media` `<Video>`, never `OffthreadVideo`. Remotion pinned 4.0.547. **Any new npm or Python package needs Juan's yes first.** Downloads (models, wheels) need his yes each time.
- Brand: purple #B084D3, Big Shoulders ExtraBold, Archivo Medium. A 16:9 set of layout numbers (safe areas, corner box, pill and card positions) lives in `layout.json` alongside the vertical ones.
- Hard limits on screen: no Mars Men numbers, no ASTEROI client names, no men's-health brands, no Meta ads advice, no paid tool deals; personal data blacked out in fetched screenshots; nothing on screen Juan didn't say.
- Fetching uses Juan's own Chrome (Claude in Chrome). Cookie banners declined; no sign-ins; anything with personal data (his own account names, DMs) blacked out or not used.
- Juan is not a developer: everything he reviews is stills and plain wording, never files.

## Goals
- One long talking-head take in → finished 16:9 video out, with Juan's only work being filming and approving stills/wording.
- A fix to one card or picture costs minutes, not a full re-render.
- A list of short-worthy moments, each with times and a one-line why.

## Non-goals
- Screen-recording tutorials (circle face cam, zoom/pan on screens) — later.
- The recurring map diagram, chapter title cards, intro previews, music — later or never.
- The feedback page — after the first video.
- Cutting the shorts automatically. Thumbnails. Uploading to YouTube.

## Anti-goals (would be a failure even if it works)
- Anything on screen Juan didn't say, or anything breaking the hard limits.
- A fetched screenshot with a pop-up, cookie banner or personal data slipping through unapproved.
- Looking like a copy of Max (his green, his stickers, his exact cards).
- A crash 50 minutes into a render losing everything.

## Approaches considered
- **Whole video in one render.** Simplest; ~an hour per render, and every fix re-renders everything.
- **Render in pieces, then join (picked).** Each stretch of a few minutes renders on its own; a fix re-renders only its piece; a crash loses one piece. A bit more to build (splitting at cut boundaries so joins are invisible, joining, one loudness pass over the whole).
- **Cut the face video with plain ffmpeg, draw only the picture moments in Remotion.** Fastest render, but two systems that must line up to the frame; most likely to break in odd ways.
Juan picked pieces because he'll fix wording after seeing the video and each fix should cost minutes.

## Settled after the builder check (Claude's calls)
- **Tweets:** Claude finds each tweet Juan mentions (search on X in his Chrome); if it can't be pinned down, it asks Juan for the link at the approval step. Captures are cropped to the tweet itself so Juan's own account never shows. If X won't show it, fallback is a plain tweet card drawn from the tweet's text (same approach as the edited clip's proof mock) — Juan sees which it is on the approval sheet.
- **Words on cards and pills:** numbers exactly as said. Lesson cards may drop words from Juan's sentence but never add any; a check matches every card word to the transcript nearby (like the edited clip's text screens). Juan approves the final wording.
- **Logo under the homepage:** cropped from the site header; if that looks poor, the site's own logo image is captured instead. Juan sees it on the approval sheet either way.
- **Delivery:** the full-quality file lands in the job folder (gitignored) and opens for Juan; he uploads to YouTube himself. No Drive, no phone copy.

## Left to the builder
- Piece length and where pieces split (at cut boundaries, never mid-overlay).
- How the approval sheet is shown (contact-sheet image like the shorts, or a simple local page).
- How Claude decides which numbers and rules deserve a pill/card (density target: Max-like, not every sentence).
- Corner face-box corner choice logic, and how the tweet's key line is located for highlighting.
- Exact jump-cut zoom and timing within the ranges above.
- Test shape (fast tests for planning/splitting/joining logic; one end-to-end render on a short sample).
