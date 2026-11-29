# Long YouTube Video (talking head) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fourth look in the video maker: one long sideways talking-head take → a finished 1920×1080 YouTube video with jump cuts, approved restart cuts, proof pictures, tweets, number pills and lesson cards, rendered in pieces and joined, plus a list of moments worth a short.

**Architecture:** Reuses whisper words, `keep_spans`, silences, `fixes.json`, `find_phrase`, the text-screen word check, `_loudnorm`, `check_output` and `_require_fresh_edl`. New: `prep` makes a 2560×1440 working copy (`take.mp4`) so the 115% zoom stays sharp, transcribes, and writes `suggestions.json` (restart candidates, numbers heard). Claude writes `moments.json` (hand-edited: approved restarts, moments, shorts). `plan` builds `edl.json` (spans with zoom, moments placed in output time, pieces) + `review.md`; `sheet` renders one still per moment into a contact sheet for Juan; `render` renders each piece muted with `--frames`, reuses unchanged pieces, builds the audio in Python from the same spans and frame maths, joins, loudness-normalises and checks. A `LongVideo` Remotion composition draws it.

**Tech Stack:** Python 3.13 (faster-whisper, Pillow, pytest — already installed); ffmpeg 8; Remotion 4.0.547 (pinned; `@remotion/media` `<Video>`; **no new npm or Python packages, no downloads**), React 19, TypeScript.

**Spec:** `docs/superpowers/specs/2026-11-29-long-video-design.md`. Study: `docs/superpowers/specs/2026-11-26-max-video-edits-research.md` ("Long YouTube videos"). Pattern: `docs/superpowers/plans/2026-11-29-edited-clip-short.md`.

## Global Constraints

- Name: "long video" in copy; `long` in code (CLI format `long`, `edl.format == "long"`), composition id `LongVideo`, module `prep/long.py` (+ `prep/long_moments.py`, `prep/long_render.py`, `prep/tweet.py`).
- Output: **1920×1080, 30 fps**, H.264 + AAC, **−14 LUFS ±1**. No captions, no music, no sound effects, no stickers, no emoji.
- Working copy `take.mp4`: 2560×1440, 30 fps (fill + centre-crop like `normalize`, phone rotation honoured), AAC 48 kHz stereo. Remotion scales it into 1920×1080.
- Pauses: `keep_spans(max_gap=0.5)` with measured silences. Fillers dropped: `LAYOUT["clip"]["fillers"]`.
- Jump cuts: zoom alternates **1.0 / 1.15**, changing only at a span boundary, never sooner than **2.0 s** after the last change; a stretch longer than **4.0 s** with no boundary is split at the word gap nearest 3.0 s in (zero time removed). Every zoom change is a hard cut (`hard: true`, no blend). Zoom origin 50% x, 40% y.
- Brand: purple **#B084D3**; Big Shoulders ExtraBold (`title.FONT`), Archivo Medium (`archivo-medium.ttf`). Background of picture/tweet/card screens: **#141416**; card small text **#B9B9C2**; big text white.
- Face corner box (proof and tweet only): **422×508** (22% w × 47% h), **38 px / 22 px** margin (2%), bottom-left or bottom-right, whichever corner of the picture area is emptier (lower pixel spread). Content area = frame minus the box column: box right → x 80–1420, box left → x 500–1840.
- Number pill: purple, white Big Shoulders 120 px, height 170, radius 85, padX 56, centred at x 480 y 300 (left third, off the face); on **2.5 s** or until the next moment, whichever first; pop 0.6→1 scale + fade over 6 frames.
- Lesson card: full frame #141416, big text white Big Shoulders (sizes 150/130/110/96, ≤3 lines, width ≤1500), optional small line Archivo 56 px grey above it; on from its first to its last spoken word, min **2.0 s**, max **6.0 s**.
- **Last 20 s: face only.** Moments starting after `duration − 20` are left out and listed in the review as "not shown — end-screen stretch".
- Words on screen: pill figure = the number Juan said (value check); card words = in-order subsequence of his words in that stretch (reuse `screens.place_screens` text check); tweet text on a drawn card is the tweet's own text (Claude checks, not code). Nothing else is ever drawn.
- Pieces: target **180 s**, split only at a span boundary where no moment is on screen, frame-aligned; each piece rendered `--muted --frames=a-b` from one pre-built bundle; unchanged pieces (same key) are reused; a piece is written to a temp name and renamed only when complete.
- Audio: built in Python from `take.mp4`'s audio using the same frame maths as `FaceTrack` (span k plays source from `frame(srcStart)` for `frame(next.outStart) − frame(outStart)` frames), 5 ms fades at each join.
- Job folder `content/video/<date>-<slug>/` (gitignored). **Hand-edited, never written once they exist:** `moments.json`, `fixes.json`, `pictures/*`. **Derived, rewritten every run:** `take.mp4`, `words.json`, `suggestions.json`, `edl.json`, `review.md`, `sheet/`, `out/` (pieces kept by key). `render` refuses an edit list older than `words.json`, `moments.json`, `fixes.json` or any file in `pictures/`.
- Hard limits (no Mars Men numbers, no ASTEROI client names, no men's-health brands, no Meta ads advice, no paid tool deals; personal data blacked out) are screened by Claude on the sheet, as in the shorts; `redact` boxes per picture are drawn black.

## `moments.json` (hand-edited by Claude, approved by Juan)

```json
{"restarts": [{"start": 12.30, "end": 13.10, "words": "the thing is"}],
 "moments": [
  {"show": "proof",  "at": "liquid death", "until": "sells water", "picture": "liquid-death.png", "logo": "liquid-death-logo.png", "redact": []},
  {"show": "tweet",  "at": "he tweeted",   "until": "never again", "picture": "tweet-1.png", "highlight": {"x": 40, "y": 210, "w": 900, "h": 120}},
  {"show": "number", "at": "forty percent", "text": "40%"},
  {"show": "card",   "from": "the rule is", "to": "before the offer", "small": "the rule", "big": "sell the problem before the offer"}
 ],
 "shorts": [{"from": "nobody buys water", "to": "that's the whole trick", "why": "bold claim, one example with a number, a rule"}]}
```
Times in `restarts` are source seconds from `words.json`; everything else is anchored on Juan's words (searched in order, after the previous moment). `until` is optional (default: proof 5 s, tweet 6 s, capped by the next moment).

## Review Focus

- `moments.json` restart whose `words` no longer match the words at those times (take re-prepped) → plan stops naming the time (Task 3 `test_restart_words_mismatch_stops`).
- Two moments overlapping, or a moment's phrase not heard after the previous one → plan stops naming both / the phrase (Task 3 `test_overlapping_moments_stop`, `test_moment_phrase_not_heard_stops`).
- A pill figure that isn't the number said ("40%" over "fourteen percent") → plan stops quoting both (Task 2 `test_pill_must_match_spoken_number`).
- A fix re-renders only the piece it touches; a crash mid-piece leaves no piece counted as done (Task 5 `test_changed_card_rerenders_one_piece`, `test_failed_piece_not_recorded`).
- Audio and picture stay in step across piece joins and zoom cuts on a long take (Task 5 `test_audio_plan_matches_video_frames`, Task 7 sync check).

---

### Task 1: Prep — working copy, pauses, jump-cut zoom, suggestions

**Files:**
- Create: `content/scripts/video/prep/long.py`
- Modify: `content/scripts/video/layout.json` (add `"long"` block)
- Test: `tests/video/test_long.py`

**Interfaces:**
- Consumes: `Word`, `keep_spans`, `Span`, `to_out`, `total`, `PrepError`, `LAYOUT`, `detect_silences`, `scores.normalize`, `pictures._key`.
- `layout.json` adds: `"long": {"frame": {"width": 1920, "height": 1080, "fps": 30}, "take": {"w": 2560, "h": 1440}, "maxGap": 0.5, "zoom": {"in": 1.15, "minHold": 2.0, "maxHold": 4.0, "splitAt": 3.0, "originY": 0.4}, "faceBox": {"w": 422, "h": 508, "mx": 38, "my": 22}, "content": {"right": [80, 1420], "left": [500, 1840], "top": 70, "pictureMaxH": 760, "logoY": 870, "logoMaxH": 140, "logoMaxW": 600, "tweetMaxH": 900}, "pill": {"cx": 480, "cy": 300, "h": 170, "radius": 85, "padX": 56, "fontSize": 120, "seconds": 2.5, "popFrames": 6}, "card": {"bigSizes": [150, 130, 110, 96], "maxW": 1500, "maxLines": 3, "smallSize": 56, "minOn": 2.0, "maxOn": 6.0}, "bg": "#141416", "grey": "#B9B9C2", "highlightAlpha": 0.45, "proofSeconds": 5.0, "tweetSeconds": 6.0, "endScreen": 20.0, "pieceSeconds": 180.0}`
- Produces in `long.py`:
  - `normalize_wide(src: Path, dst: Path) -> None` — like `media.normalize` at 2560×1440.
  - `find_restarts(words: list[Word]) -> list[dict]` — `{"start","end","words","kept"}`: a run of n ≥ 1 normalised tokens repeated right after itself ("the the"), or n ≥ 2 tokens whose second copy starts within 8 words and 6 s of the first (a restart); proposes cutting from the first copy's start to the second copy's start (keep the last version). `start`/`end` source seconds (3 dp), `words` the removed text, `kept` the next 6 words after.
  - `long_spans(words, restarts, silences) -> list[dict]` — drop fillers and approved restart words, `keep_spans(max_gap=0.5)` per run of neighbouring kept words (as `clip._run_spans`), laid end to end; then `assign_zoom(spans, words)`. Span dict: `{"srcStart","srcEnd","outStart","zoom","hard"}`.
  - `assign_zoom(spans: list[dict], words: list[Word]) -> list[dict]` — the Global jump-cut rule; returns new span list (splits inserted).
  - `write_suggestions(job, words) -> None` — `suggestions.json`: `{"restarts": find_restarts(words), "numbers": [{"at": source s, "said": text, "value": str}]}` (numbers via Task 2's `spoken_number` over each word window).
- [ ] **Step 1: Failing tests** (`helpers.words_from`):
  - `test_stutter_is_a_restart`: "so the the plan" → one restart covering the first "the".
  - `test_restart_keeps_last_version`: "the best brands the best brands win" → removed words "the best brands", `kept` starts "the best brands win".
  - `test_no_restart_for_far_repeat`: same 3 words 20 words apart → none.
  - `test_long_spans_cut_half_second_pauses`: 0.6 s gap → two spans; 0.4 s gap → one.
  - `test_approved_restart_is_cut`: restart start/end removed from the spans; out time shrinks by its length (±0.2).
  - `test_zoom_alternates_and_changes_are_hard`: spans every 2.5 s → zooms 1.0, 1.15, 1.0…; each change `hard is True`.
  - `test_zoom_holds_at_least_two_seconds`: boundaries 1 s apart → no change sooner than 2.0 s after the last.
  - `test_long_stretch_is_split_for_zoom`: one 9 s span with word gaps → split so no zoom hold > 4.0 s; total out time unchanged.
  - `test_normalize_wide_is_2560x1440` (ffmpeg `testsrc2` 1920×1080 2 s → probe 2560×1440, 30 fps).
- [ ] **Step 2:** `python -m pytest tests/video/test_long.py -v` → FAIL (no module).
- [ ] **Step 3: Implement** `long.py` + layout block.
- [ ] **Step 4:** same → PASS; `python -m pytest tests/video -q -m "not slow and not gpu"` → all pass.
- [ ] **Step 5: Commit** `add long video prep — sharp working copy, pauses, restarts, jump-cut zoom`

### Task 2: Moment words — numbers said, card words, tweet card picture

**Files:**
- Create: `content/scripts/video/prep/long_moments.py` (number and card checks), `content/scripts/video/prep/tweet.py` (drawn tweet card)
- Test: `tests/video/test_long_moments.py`, `tests/video/test_tweet.py`

**Interfaces:**
- Produces in `long_moments.py`:
  - `spoken_number(tokens: list[str]) -> str | None` — value of the number starting at tokens[0], as a plain decimal string: digits ("40%", "$4.2", "1,200", "4k" → "4000"), words ("forty" → "40", "two hundred thousand" → "200000", "one point two million" → "1200000", "1.2 million" → "1200000"); None if tokens[0] isn't a number.
  - `pill_value(text: str) -> str` — same value from the pill text ("$1.2M" → "1200000", "40%" → "40").
  - `check_pill(kept: list[Word], at_idx: int, text: str) -> None` — the first number in the 6 words from `at_idx` must equal `pill_value(text)`; PrepError “the pill says “40%” but Juan said “fourteen percent””.
  - `fit_card(small: str, big: str) -> dict` — `{"small": str, "smallSize": 56, "big": [lines], "bigSize": int}` biggest of the card sizes fitting ≤3 lines in 1500 px (Big Shoulders); PrepError "the card's big line doesn't fit — shorten it".
- Produces in `tweet.py`: `make_tweet_card(out: Path, name: str, handle: str, text: str, key_line: str) -> dict` → writes a 1100-wide PNG (white card, name bold Archivo, grey handle, body Archivo 44 px wrapped; no avatar, no logo, no counts) and returns the highlight box `{"x","y","w","h"}` around the wrapped lines containing `key_line` (PrepError if not in `text`). CLI `python -m content.scripts.video.prep.tweet <job> --name --handle --text --key --out tweet-1.png` prints the box.
- [ ] **Step 1: Failing tests:** `test_spoken_number_words_and_digits` (table above); `test_pill_must_match_spoken_number` (pill "40%" over "fourteen percent" → PrepError naming both); `test_pill_matches_digits_from_whisper` ("40%" over "40%"); `test_fit_card_wraps_within_1500`; `test_tweet_card_box_covers_key_line` (box inside image, h > 0); `test_tweet_key_line_not_in_text_stops`.
- [ ] **Step 2:** `python -m pytest tests/video/test_long_moments.py tests/video/test_tweet.py -v` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `add long video moment checks — numbers as said, card words, drawn tweet card`

### Task 3: Plan — moments placed, corner box, pieces, edit list, review

**Files:**
- Modify: `content/scripts/video/prep/long.py` (add `load_moments`, `write_moments_stub`, `place_moments`, `pick_corner`, `split_pieces`, `build_long_edl`, `write_long_review`)
- Test: `tests/video/test_long.py`

**Interfaces:**
- Consumes: Tasks 1–2; `merge_fixes` (clip), `screens.place_screens` (text check), `find_phrase`, `image_size`, `load_fixes`.
- Produces:
  - `write_moments_stub(job) -> bool` — `{"restarts": [], "moments": [], "shorts": []}` only if missing.
  - `load_moments(job) -> dict` — validates shape; `show` ∈ proof/tweet/number/card; proof needs `picture` (+ optional `logo`) in `pictures/`; tweet needs `picture` + `highlight` inside the image; restarts need start < end and `words`. PrepError names the moment number.
  - `check_restarts(words, restarts) -> None` — words inside each restart's times must equal its `words` (normalised); PrepError “the restart at 12.3 s doesn't match the words any more”.
  - `pick_corner(picture: Path, box_in_picture_left: tuple, box_in_picture_right: tuple) -> str` — "left"|"right": the picture region that would sit under each corner box has the lower pixel standard deviation (Pillow `ImageStat`, greyscale); ties → "right".
  - `place_moments(kept, times, moments, duration, job) -> tuple[list[dict], list[dict]]` → (placed, left_out). Placed: `{"show","outStart","outEnd", ...}` — proof: `shot`, `logo?`, `box` (fit into content area), `logoBox?`, `faceBox`, `corner`, `redact` scaled; tweet: `shot`, `box`, `highlight` scaled, `faceBox`, `corner`; number: `text`, `fontSize`; card: `layout` (fit_card). Moments in order, no overlaps (PrepError naming both), moments starting after `duration − 20` go to left_out.
  - `split_pieces(spans, placed, duration, fps, target=180.0) -> list[dict]` — `{"from": frame, "to": frame}` inclusive ranges covering `[0, ceil(duration·fps)−1]`, each boundary at a span `outStart` frame where no placed moment is on screen, nearest each multiple of `target`; one piece if shorter than 1.5 × target.
  - `build_long_edl(job, words, silences=None) -> dict` → `{"format": "long", "fps": 30, "width": 1920, "height": 1080, "video": "job/take.mp4", "duration", "spans", "moments", "pieces", "leftOut", "shorts": [{"from","to","srcStart","srcEnd","outStart","outEnd","why"}], "zoomOriginY": 0.4}`. Shorts: phrases found in kept words; source length 30–90 s else PrepError "short N is 120 s — keep it 30–90 s".
  - `write_long_review(edl, path)` — plain sheet: length; restarts cut (time + words); each moment by time (mm:ss) with what shows and its words; left-out moments; shorts with times, length and why, each with the ready `clip.json` window in source seconds.
- [ ] **Step 1: Failing tests** (tmp job, `silences=[]`, small PNGs):
  - `test_write_moments_stub_never_overwrites`.
  - `test_restart_words_mismatch_stops`.
  - `test_moment_phrase_not_heard_stops`; `test_overlapping_moments_stop`.
  - `test_card_word_not_said_stops` (big "almost zero" over "almost nothing" → PrepError contains "zero").
  - `test_moment_in_last_20s_left_out`.
  - `test_pick_corner_prefers_plain_side` (picture busy noise on the right half, flat left → "left").
  - `test_proof_box_inside_content_area_and_clear_of_face_box`.
  - `test_pieces_cover_all_frames_and_never_split_a_moment` (synthetic 600 s spans; 3 pieces; contiguous; no boundary inside a moment).
  - `test_short_outside_30_90_seconds_stops`.
  - `test_long_edl_shape` (format long, 1920×1080, spans have zoom/hard, pieces non-empty).
  - `test_review_lists_restarts_moments_shorts`.
- [ ] **Step 2:** `python -m pytest tests/video/test_long.py -v` → new FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS; fast suite all pass.
- [ ] **Step 5: Commit** `add long video plan — moments by Juan's words, face corner, pieces, review sheet`

### Task 4: Remotion look — LongVideo

**Files:**
- Create: `src/LongVideo.tsx`, `src/parts/LongFace.tsx`, `src/parts/ProofPage.tsx`, `src/parts/TweetPage.tsx`, `src/parts/NumberPill.tsx`, `src/parts/LessonCard.tsx`, `sample/edl.long.sample.json`
- Modify: `src/edl.ts` (types), `src/Root.tsx` (composition 1920×1080), `src/parts/FaceTrack.tsx` (optional per-span zoom via `span.zoom`, origin prop), `sample/make_sample.py` (`long` argument: 2560×1440 sample take with burned timestamp, sample proof/logo/tweet PNGs), `package.json` (`"still:long"`)

**Interfaces:**
- `edl.ts`: `Span` gains optional `zoom?: number`; `LongMoment` union (proof: `shot, box, logo?, logoBox?, faceBox, redact`; tweet: `shot, box, highlight, faceBox`; number: `text, fontSize`; card: `layout`), all with `outStart, outEnd`; `LongEdl`, `LongProps`.
- `FaceTrack`: when `span.zoom` set, wraps the `<Video>` in `transform: scale(zoom)` with origin `50% <originY*100>%`; other looks unchanged (no zoom field → no wrapper change).
- Layers: `#141416` → `LongFace` (FaceTrack, full frame; during proof/tweet the same element moves into `faceBox`, rounded 16, hard switch, zIndex 2) → proof/tweet pages (zIndex 1: bg, picture at `box`, logo, black redact boxes; tweet highlight = purple rect at `highlightAlpha`, `mixBlendMode: multiply`) → card (zIndex 3, full frame) → pill (zIndex 4, pop-in).
- [ ] **Step 1:** `python content/scripts/video/sample/make_sample.py long`.
- [ ] **Step 2:** `npx tsc --noEmit` → fails (types missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** typecheck clean.
- [ ] **Step 5: Stills, look at each** (`npx remotion still src/index.ts LongVideo out/long-<n>.png --props=sample/edl.long.sample.json --frame=<f>`): face at 100%; face at 115%; proof page with face box bottom-right; tweet with highlight and face box bottom-left; pill over face; lesson card.
- [ ] **Step 6: Others unchanged** — ranking, transparent and clip sample stills before/after the FaceTrack change, ffmpeg `psnr` > 40 dB.
- [ ] **Step 7: Commit** `add long video look to the Remotion project — jump zoom, proof, tweet, pill, card`

### Task 5: Render in pieces, audio, join

**Files:**
- Create: `content/scripts/video/prep/long_render.py`
- Test: `tests/video/test_long_render.py`

**Interfaces:**
- Consumes: edl `spans`, `pieces`, `moments`; `_loudnorm`, `check_output` (moved/parametrised: `check_output` unchanged, size check takes the edl's width/height).
- Produces:
  - `audio_plan(spans, fps) -> list[tuple[int, int]]` — per span (source start frame, frame count), same maths as FaceTrack.
  - `build_audio(take: Path, spans, fps, dst: Path) -> None` — ffmpeg decodes take audio to 48 kHz s16 stereo WAV once; Python `wave` writes the slices end to end with 5 ms fades at each join.
  - `piece_key(edl, piece, job) -> str` — sha256 of the piece's frame range + the spans and moments that touch it + the bytes of pictures they use + `layout.json` + every file under `src/`.
  - `render_pieces(job, edl, bundle: Path, run=subprocess.run) -> list[Path]` — `out/pieces/index.json` maps piece number → key; reuse when key and file match; else render to `NNN.tmp.mp4` with `npx remotion render <bundle> LongVideo ... --props=edl.json --frames=a-b --muted`, rename, then record. Index written after each piece.
  - `join(pieces: list[Path], audio: Path, dst: Path) -> None` — concat demuxer `-c:v copy`, mux audio AAC 192k.
- [ ] **Step 1: Failing tests:** `test_audio_plan_matches_video_frames` (frame counts sum to `ceil(duration·fps)`, each start = `round(srcStart·fps)`); `test_build_audio_length_matches` (sine take 10 s, spans → WAV length = frames/fps ±1 ms); `test_unchanged_piece_is_reused` (fake `run` counts calls: second render → 0 calls); `test_changed_card_rerenders_one_piece` (edit one card's big text → 1 call); `test_failed_piece_not_recorded` (fake run raises → index lacks it, no `NNN.mp4`); `test_join_concats_frames` (two 1 s testsrc pieces + 2 s audio → 2.0 s, 60 frames).
- [ ] **Step 2:** `python -m pytest tests/video/test_long_render.py -v` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `add long video render in pieces — reuse unchanged pieces, audio from the same cuts, join`

### Task 6: Runner steps and approval sheet

**Files:**
- Modify: `content/scripts/video/make_short.py`
- Create: `content/scripts/video/prep/sheet.py`
- Test: `tests/video/test_make_short.py`, `tests/video/test_sheet.py`

**Interfaces:**
- `make_short.py`: format `long`; steps `prep|plan|sheet|render|all`. `prep_long(job, model)`: `find_recording` → `normalize_wide` → `transcribe` → `save_words` → `write_suggestions` → delete old `edl.json`/`review.md` → `write_moments_stub` ("moments.json ready" / "kept your moments.json"). `plan_long(job)` → `edl.json` + `review.md`. `sheet_long(job)`: fresh-edl check; `remotion still` per moment at its middle frame (from the same bundle) into `sheet/`; `sheet.contact_sheet(stills, labels, out)` tiles them 3 across with "mm:ss — what it says" under each into `sheet/sheet-1.png`, … (≤ 9 per page). `render` for long: `_require_fresh_edl(job, LONG_INPUTS + pictures)`, stage media, bundle once (`npx remotion bundle src/index.ts --out-dir out/bundle`), `render_pieces`, `build_audio`, `join` → `out/joined.mp4`, `_loudnorm` → `out/<job>.mp4`, `check_output` against 1920×1080. `all` for long = plan → sheet → render. `matte` with long → exit 2.
- [ ] **Step 1: Failing tests:** `test_long_prep_writes_stub_once_and_no_edl` (monkeypatch transcribe/normalize_wide); `test_long_render_refuses_stale_edl` (touch `moments.json` after plan → exit 2); `test_long_rejects_matte_step` → 2; `test_contact_sheet_tiles_and_labels` (5 stills → one page, 3 across); existing tests unchanged.
- [ ] **Step 2:** run → new FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** → PASS; fast suite all pass.
- [ ] **Step 5: Commit** `add long video steps to the video maker — prep, plan, sheet, render`

### Task 7: End-to-end on a short sideways sample

**Files:** Modify `tests/video/test_e2e.py`.

- [ ] **Step 1:** `test_e2e_long` (`@pytest.mark.slow`): SAPI speaks ~45 s with one restart ("the best brands the best brands win"), a number ("forty percent") and a rule, over a 1920×1080 synthetic face video with a burned frame counter; `moments.json` = the suggested restart, one proof (sample homepage + logo), one tweet (`make_tweet_card`), one number, one card, one short; `pieceSeconds` overridden to 15 s via env `LONG_PIECE_SECONDS` so it renders ≥ 2 pieces. Asserts: exit 0; 1920×1080, 30 fps, −14 ± 1 LUFS; ≥ 2 pieces in `out/pieces/`; during the proof the face-box region differs from the page background; last 20 s has no moment; audio length = video length ±1 frame; re-running render with one card word changed re-renders exactly one piece.
- [ ] **Step 2:** `python -m pytest tests/video/test_e2e.py -v -m slow -k long` → PASS.
- [ ] **Step 3:** `python -m pytest tests/video -q` → all pass.
- [ ] **Step 4: Commit** `add end-to-end test for the long video`

### Task 8 (lead): Skill doc

- Modify `.claude/skills/video-edit/SKILL.md` (long video section: what Juan films — phone sideways, 4K, own sound; Claude preps, reads the transcript, proposes moments and restarts at Max-like density (about one moment every 30–60 s, not every sentence), fetches homepages/logos/tweets in Juan's Chrome — cookie banners declined, no sign-ins, crop to the tweet, find the key line's box with the page's own layout, fall back to `tweet.py` — writes `moments.json`, runs plan + sheet, screens hard limits, shows Juan the sheet pictures and the wording and the shorts list, renders after his yes, fixes by time re-render one piece) and the `/video-edit` row in `.claude/slash-commands.md`.
- Commit `update video-edit skill — long video built`.

---

## Self-review

- **Spec coverage:** five moves → jump cuts T1/T4, proof T3/T4, tweet T2/T3/T4, number T2/T4, card T2/T4; restart cuts approved → T1 suggestions, T3 check, T8; Claude fetches, Juan approves stills → T6 sheet, T8; shorts list → T3 review; render in pieces, crash loses one piece, fix re-renders one → T5; 4K → sharp zoom → T1 working copy; 1920×1080 30 fps −14 LUFS → T5/T6; pauses ≥0.5 s → T1; no captions/music → Global; last 20 s → T3; nothing he didn't say → T2/T3; hand-edited never overwritten, stale list refused → T3/T6; no new packages → Global; test with a sample → T7; delivery in job folder → T6/T8.
- **Type consistency:** span `zoom`/`hard` (T1) → edl (T3) → `Span.zoom` (T4) → `audio_plan` (T5); `pieces` `{from,to}` (T3) → `render_pieces` (T5); `moments` placed keys (T3) → `LongMoment` (T4).
