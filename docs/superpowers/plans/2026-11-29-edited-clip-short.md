# Edited Clip Short Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third look in the short-video maker: a stretch of a long 16:9 conversation (Juan's Andrew Faris podcast episode) + a hand-written list of the parts to keep and the screens to show → a finished 1080×1920 "edited clip" short: wide video in the middle with one-word-at-a-time captions (key words big purple), text-only screens, and a proof screen (picture + red underline).

**Architecture:** Reuses the ranking/Transparent Background prep (whisper words, `keep_spans` pause removal, silences, `fixes.json`, loudness, `render()` checks, `_require_fresh_edl`) and the same Remotion project. New: `clip.json` (hand-written: source file, window to cut, parts to keep in play order, phrases to drop) → `prep` cuts the window wide (1080×608) into `podcast.mp4` and transcribes it; `screens.json` (hand-written: key phrases, text-only and proof screens, by Juan's spoken words) → `plan` builds `edl.json` + `review.md`; an `EditedClip` Remotion composition draws it. A small PIL tool draws the plain proof mock.

**Tech Stack:** Python 3.13 (faster-whisper, Pillow, pytest — global, as today); ffmpeg 8; Remotion 4.0.547 (pinned, unchanged; **no new npm packages**), React 19, TypeScript.

**Spec:** `docs/superpowers/specs/2026-11-29-edited-clip-short-design.md`. Patterns: `docs/superpowers/plans/2026-11-27-transparent-background-short.md`.

## Global Constraints

- Name: "edited clip" in copy; `clip` in code (CLI format `clip`, `edl.format == "clip"`), composition id `EditedClip`.
- Output: 1080×1920, 30 fps, H.264 + AAC, −14 LUFS (±1), no music, no sound effects, no stickers, no emoji — existing `_loudnorm` + `check_output`.
- Podcast video: scaled to **1080×608, never cropped** (own ffmpeg path, not `normalize()`), drawn at x 0, y 560 (layout `clip.video`).
- Key-word colour **#B084D3** (layout `badge.purple`). Red underline **#E5322D**, 10 px tall, rounded. Big words: Big Shoulders ExtraBold (`TITLE_FONT`); small words: Archivo Medium (`CAPTION_FONT`). White small text on black.
- Safe zone 260 top / 440 bottom / 60 left / 140 right → all text and the proof card inside x 60–940, y 260–1480. Proof card 880 wide (spec's "~960" clipped to the safe width), x 60.
- Captions: one unit at a time (a word, or a whole key phrase), centred in the caption box; each replaces the previous; a unit stays until the next starts if the gap ≤ 0.4 s (`CAPTION_BRIDGE`). Key units big purple (150 px, shrink to fit 880 wide, floor 90); others small white 60 px. No captions on text-only screens. Pop-in: scale 0.85→1 and opacity 0→1 over 4 frames (core `interpolate`).
- Joins between parts are hard cuts (no blend); pause cuts inside a part keep the existing 2-frame blend.
- Fillers dropped automatically inside parts: `um`, `uh`, `er`, `ah`, `erm`, `hmm` (normalised token match).
- Job folder `content/video/<date>-<slug>/` (gitignored). **Hand-edited, never written by any step once they exist:** `clip.json`, `screens.json`, `fixes.json`, `pictures/*`. **Derived, rewritten every run:** `podcast.mp4`, `podcast.json`, `words.json`, `edl.json`, `review.md`, `out/`.
- Anti-goals checked in code: every word on a text-only screen must be a word Juan says on that screen, in order; key phrases must be found in the kept words. No brand names/logos/numbers on the proof mock (Claude checks in review, not code).

## Review Focus

- `clip.json` window edited after prep → plan stops: "the window changed — run --step prep again" (Task 4 test `test_plan_stops_when_window_changed`).
- A part's `from` phrase found after its `to` phrase, or not heard → plan stops naming the part and the phrase (Task 1 test).
- Text-only line with a word Juan doesn't say there → plan stops quoting the word (Task 2 test).
- Two screens overlapping in time → plan stops naming both (Task 2 test).
- Parts played out of source order (claim moved to the front) → audio and picture stay in step and the join is a hard cut (Task 1 test `test_reordered_parts_lay_out_in_given_order`, Task 5 still check).

---

### Task 1: Clip source — clip.json, wide cut, parts → spans

**Files:**
- Create: `content/scripts/video/prep/clip.py`
- Modify: `content/scripts/video/layout.json` (add `"clip"` block below)
- Test: `tests/video/test_clip.py`

**Interfaces:**
- Consumes: `Word`, `keep_spans`, `Span`, `to_out`, `total`, `PrepError`, `LAYOUT`, `pictures.find_phrase(words, phrase, after) -> int`, `scores.normalize`.
- `layout.json` adds: `"clip": {"video": {"y": 560, "w": 1080, "h": 608}, "caption": {"y": 1200, "h": 280}, "key": {"sizes": [150, 140, 130, 120, 110, 100, 90], "maxWidth": 880, "slack": 1.04}, "small": {"fontSize": 60}, "text": {"smallSize": 64, "bigSizes": [170, 150, 130, 110, 96], "maxLines": 3, "lineHeight": 1.0}, "proof": {"x": 60, "y": 300, "w": 880, "maxH": 880, "radius": 18, "underline": {"h": 10, "colour": "#E5322D"}}, "fillers": ["um", "uh", "er", "ah", "erm", "hmm"], "popFrames": 4}`
- Produces in `clip.py`:
  - `@dataclass(frozen=True) Part(start: str, end: str)` (from/to phrases)
  - `@dataclass(frozen=True) ClipSpec(source: Path, window: tuple[float, float], parts: list[Part], drop: list[str])`
  - `load_clip(job: Path) -> ClipSpec` — reads `clip.json` `{"source": "<abs path>", "window": [s, e], "parts": [{"from": "...", "to": "..."}], "drop": ["..."]}`; PrepError if missing/invalid JSON, window not s<e, no parts, empty phrase, or source file missing.
  - `cut_window(source: Path, window: tuple[float, float], dst: Path) -> None` — ffmpeg `-ss s -to e -i source`, `-vf scale=1080:608:force_original_aspect_ratio=decrease,pad=1080:608:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p,setsar=1`, libx264 crf 18, AAC 192k 48 kHz stereo, faststart.
  - `select_parts(words: list[Word], spec: ClipSpec, fixes_fn=lambda t: t) -> list[list[int]]` — per part, word indices from the `from` phrase's first word to the `to` phrase's last word (search `to` from the `from` hit), minus fillers and minus every `drop` phrase hit inside the part. Parts may be in any source order; each part's search starts at 0. PrepError: "Part N: I didn't hear “<phrase>”" / "Part N: “<to>” comes before “<from>”".
  - `clip_spans(words, parts_idx, silences) -> tuple[list[dict], dict[int, tuple[float, float]]]` — per part: `keep_spans([words[i] for i in idx], silences=silences clipped to the part)`, shifted by the running out total; returns span dicts `{"srcStart","srcEnd","outStart","hard": bool}` (`hard` True on the first span of every part after the first) and `{word_index: (outStart, outEnd)}` for each kept word (via `to_out` over that part's own spans + offset). Rounded to 3 decimals.

- [ ] **Step 1: Failing tests** (`helpers.words_from`, step 0.3):
  - `test_load_clip_reads_parts_and_window`; `test_load_clip_missing_source_stops` (PrepError mentions the path).
  - `test_select_parts_from_to_inclusive`: "a b c d e f" parts `[{"from":"b","to":"d"}]` → `[[1,2,3]]`.
  - `test_select_parts_drops_fillers_and_drop_phrases`: "so um this pan pan pack works" part so→works, drop `["pan pan"]` → tokens kept `so this pack works`.
  - `test_part_not_heard_stops`, `test_part_to_before_from_stops` → PrepError text has the part number and phrase.
  - `test_reordered_parts_lay_out_in_given_order`: parts [late, early] → first span srcStart > second span srcStart; out times continuous (span[k+1].outStart == span[k].outStart + len); second part's first span `hard is True`; all word out times of part 1 < part 2's.
  - `test_filler_inside_part_becomes_a_cut`: a dropped 0.6 s filler → two spans in that part, the second `hard is False`.
  - `test_cut_window_is_wide_1080x608` (`slow` not needed — ffmpeg `testsrc2` 1920×1080 4 s → window [1,3] → `probe` 1080×608, 30 fps, duration 2.0±0.1).
- [ ] **Step 2:** `python -m pytest tests/video/test_clip.py -v` → FAIL (no module).
- [ ] **Step 3: Implement** `clip.py` + layout block.
- [ ] **Step 4:** same command → PASS; `python -m pytest tests/video -q -m "not slow and not gpu"` → all pass.
- [ ] **Step 5: Commit** `add edited clip source — keep parts by Juan's words, wide cut, hard joins`

### Task 2: Screens — key words, text-only and proof screens, caption units

**Files:**
- Create: `content/scripts/video/prep/screens.py`
- Test: `tests/video/test_screens.py`

**Interfaces:**
- Consumes: Task 1 word out-times map and kept-word order; `find_phrase`, `normalize`, `PrepError`, `LAYOUT["clip"]`, `title.FONT` (Big Shoulders path), Archivo font path `content/scripts/visual/assets/fonts/archivo-medium.ttf`, `image_size`.
- `screens.json` format (hand-edited):
  ```json
  {"key": ["post-purchase", "countless times", "13 pan pack"],
   "screens": [
     {"show": "text", "from": "the downside", "to": "almost nothing", "small": ["the downside is"], "big": "almost nothing"},
     {"show": "proof", "from": "took out one", "to": "increased", "picture": "proof.png", "underline": {"x": 80, "y": 410, "w": 620}}
   ]}
  ```
- Produces in `screens.py`:
  - `write_stub(job: Path) -> bool` — writes `{"key": [], "screens": []}` only if `screens.json` missing.
  - `load_screens(job: Path) -> dict` — validates shape; `show` ∈ text/proof; text needs `big` (non-empty) and `small` (list, may be empty); proof needs `picture` existing in `job/pictures/` and `underline` with numeric x/y/w inside the image. PrepError naming the screen number.
  - `place_screens(kept: list[Word], times: list[tuple[float,float]], screens: dict, duration: float) -> list[dict]` — `kept` = kept words in play order, `times` their out times. Each screen → `{"show","from","to","outStart","outEnd", ...fields}`; `outStart` = from-word start, `outEnd` = next kept word's start after the `to` word (or `duration`). Screens must be in time order and not overlap (PrepError naming both). Text screen: every token of `small`+`big` must appear among the screen's spoken tokens as an in-order subsequence (PrepError quoting the first missing word).
  - `fit_key(text: str) -> int` — biggest `clip.key.sizes` whose Big Shoulders width × slack ≤ 880; floor 90 (never errors).
  - `fit_text_screen(small: list[str], big: str) -> dict` — `{"small": [...], "smallSize": 64, "big": [lines], "bigSize": int, "lineHeight": 1.0}`; big wrapped greedily, biggest size with ≤ 3 lines inside 880; PrepError "the big line doesn't fit — shorten it".
  - `caption_units(kept, times, key_phrases, fixes_fn, text_spans) -> list[dict]` — `{"text","key": bool,"fontSize","outStart","outEnd"}`; key phrases matched in order over `kept` (each phrase once, searched after the previous hit; PrepError if not found); matched words form one unit; other words one unit each, text lowercased and cleaned like `captions._clean`, key units keep display casing as written in `screens.json`; units starting inside a text screen are dropped; `outEnd` = next unit's start when gap ≤ 0.4 else word end.
- [ ] **Step 1: Failing tests:**
  - `test_write_stub_never_overwrites`.
  - `test_key_phrase_is_one_big_unit`: words "post purchase is huge" key `["post purchase"]` → first unit text "post purchase", `key True`, fontSize 150; "is" key False, fontSize 60.
  - `test_long_key_word_shrinks_but_fits`: `fit_key("countlesscountlesscountless")` < 150 and ≥ 90.
  - `test_key_phrase_not_heard_stops`.
  - `test_units_replace_each_other`: unit k `outEnd` == unit k+1 `outStart` when words touch.
  - `test_no_units_on_text_screen`.
  - `test_text_screen_word_not_said_stops`: big "almost zero" over spoken "almost nothing" → PrepError contains "zero".
  - `test_overlapping_screens_stop`.
  - `test_proof_underline_outside_picture_stops`.
  - `test_fit_text_screen_wraps_big_within_880_three_lines_max`.
- [ ] **Step 2:** `python -m pytest tests/video/test_screens.py -v` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `add edited clip screens — key words, text-only and proof screens, checked against Juan's words`

### Task 3: Proof mock picture

**Files:**
- Create: `content/scripts/video/prep/proof.py`
- Test: `tests/video/test_proof.py`

**Interfaces:**
- Produces: `make_offer_mock(out: Path, title: str, lines: list[str], button: str, underline_line: int) -> dict` → writes an 880×(≤880) PNG: white card, dark text (Archivo for body, Big Shoulders for title), one purple (#B084D3) button with white text, no logo/brand/numbers; returns the underline box `{"x","y","w"}` in image px under line `underline_line` (index into `lines`). CLI: `python -m content.scripts.video.prep.proof <job> --title ... --line ... --line ... --button ... --underline 0` → writes `<job>/pictures/proof.png`, prints the box as JSON (to paste into `screens.json`).
- [ ] **Step 1: Failing tests:** `test_mock_size_and_white_card` (880 wide, ≤ 880 tall, corner pixel white); `test_underline_box_sits_under_its_line` (y below the line's text top, w > 0, x+w ≤ 880); `test_button_is_purple` (a pixel inside the button ≈ #B084D3 ±8).
- [ ] **Step 2:** `python -m pytest tests/video/test_proof.py -v` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `add plain proof mock picture for the edited clip`

### Task 4: Edit list, review sheet, runner steps

**Files:**
- Modify: `content/scripts/video/prep/clip.py` (add `build_clip_edl`, `write_clip_review`)
- Modify: `content/scripts/video/make_short.py`
- Test: `tests/video/test_clip.py` (edl tests), `tests/video/test_make_short.py`

**Interfaces:**
- Consumes: Tasks 1–2; `load_fixes`/`apply_fixes`; `SAFE`, `FPS`, `WIDTH`, `HEIGHT`, `probe`, `detect_silences`.
- Produces:
  - `build_clip_edl(job: Path, words: list[Word], silences=None) -> dict` → `{"format": "clip", "fps", "width", "height", "video": "job/podcast.mp4", "videoBox": {"x":0,"y":560,"w":1080,"h":608}, "duration", "safe", "caption": {"x":60,"y":1200,"w":880,"h":280}, "spans": [... with "hard"], "units": [...], "screens": [text: {..., "layout": fit_text_screen(...)}, proof: {..., "shot": "job/pictures/<name>", "imgW","imgH", "box": {"x":60,"y":300,"w":880,"h":scaled ≤ 880}, "underline": scaled to box px}]}`. Captions during a proof screen move to `{"y": box.y+box.h+40, "h": 1480-that}`: add `"captionBox"` on the proof screen. Reads `podcast.json` (`{"window": [s,e], "source": str}` written by prep) and stops if it differs from `clip.json` ("the window changed — run --step prep again").
  - `write_clip_review(edl, path)` — plain sheet: length; the words kept, part by part; the key words in order; each screen: "text-only at N.N s for N.N s: small … / BIG …" or "proof picture <name> at … with the red line"; the caption units as one line of text with key words in CAPS.
  - `make_short.py`: format `clip`; `prep_clip(job, whisper_model)`: `load_clip` → `cut_window` → `transcribe` → `save_words` → write `podcast.json` → delete old `edl.json`/`review.md` → `screens.write_stub` ("screens.json ready" / "kept your screens.json"). `plan_clip(job)` writes `edl.json` + `review.md`. `PLAN_INPUTS` per format: clip = `words.json, clip.json, screens.json, fixes.json` + every file in `pictures/`; `_require_fresh_edl(job, inputs)`. `render()` composition map gains `"clip": "EditedClip"`, freshness check for clip too; `_stage_media` copies whichever of `face.mp4`, `podcast.mp4`, `shots/`, `matte/`, `pictures/` exist. `all` for clip = plan → render. `matte` with clip → exit 2.
- [ ] **Step 1: Failing tests** (tmp job, `silences=[]`, fake `podcast.json` matching `clip.json`):
  - `test_clip_edl_shape`: format `clip`, `videoBox.h == 608`, units non-empty, spans have `hard`.
  - `test_proof_box_and_underline_scaled`: 1760×1000 picture → box w 880 h 500; underline x/y/w halved.
  - `test_plan_stops_when_window_changed`.
  - `test_review_lists_parts_keys_and_screens`.
  - make_short: `test_clip_prep_writes_stub_once_and_no_edl` (monkeypatch `transcribe`, `cut_window`); `test_clip_render_refuses_stale_edl` (touch `screens.json` after plan → exit 2); `test_clip_rejects_matte_step` → 2; existing ranking/transparent tests unchanged.
- [ ] **Step 2:** `python -m pytest tests/video/test_clip.py tests/video/test_make_short.py -v` → new FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS; `python -m pytest tests/video -q -m "not slow and not gpu"` → all pass.
- [ ] **Step 5: Commit** `add edited clip steps to the video maker — prep, plan, render; hand-edited files kept`

### Task 5: Remotion look — EditedClip

**Files:**
- Create: `content/scripts/video/src/EditedClip.tsx`, `src/parts/WordPop.tsx`, `src/parts/TextScreen.tsx`, `src/parts/ProofScreen.tsx`, `sample/edl.clip.sample.json`
- Modify: `src/edl.ts` (types), `src/Root.tsx`, `src/parts/FaceTrack.tsx` (honour `span.hard`), `sample/make_sample.py` (`clip` argument: 1080×608 sample podcast video with burned timestamp + sample proof PNG), `package.json` (`"still:clip": "remotion still src/index.ts EditedClip"`)

**Interfaces:**
- `edl.ts`: `Span` gains optional `hard?: boolean`; `Unit = {text; key: boolean; fontSize; outStart; outEnd}`; `TextLayout = {small: string[]; smallSize; big: string[]; bigSize; lineHeight}`; `ClipScreen = {show: "text"; outStart; outEnd; layout: TextLayout} | {show: "proof"; outStart; outEnd; shot; imgW; imgH; box: Box; underline: {x; y; w}; captionBox: Box}`; `ClipEdl = {format: "clip"; fps; width; height; video; videoBox: Box; duration; safe: Box; caption: Box; spans: Span[]; units: Unit[]; screens: ClipScreen[]}`; `ClipProps = ClipEdl & Record<string, unknown>`.
- `FaceTrack`: `blendInto` returns 0 when `b.hard`. Ranking/Transparent output unchanged.
- Layers (bottom → top): black → podcast `FaceTrack` inside a div at `videoBox` (audio always on) → per proof screen: black full frame, `ProofScreen` (picture at `box`, radius 18, red underline bar at `underline`) → per text screen: black full frame, `TextScreen` (small lines white Archivo, big lines purple Big Shoulders, centred in the safe area, whole screen pops in) → `WordPop` per unit (box = the proof screen's `captionBox` if the unit starts inside a proof screen, else `edl.caption`; key: purple Big Shoulders weight 800; else white Archivo 500; soft shadow; pop-in `popFrames`).
- [ ] **Step 1:** `python content/scripts/video/sample/make_sample.py clip` → `public/job/podcast.mp4`, `public/job/pictures/proof.png`.
- [ ] **Step 2:** `cd content/scripts/video; npx tsc --noEmit` → fails first (types missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** typecheck clean.
- [ ] **Step 5: Stills, look at each:** `npx remotion still src/index.ts EditedClip out/clip-pod.png --props=sample/edl.clip.sample.json --frame=<podcast frame>` → wide video middle, small white word below; a key-unit frame → big purple word; a text frame → black, small white + big purple; a proof frame → card + red underline, word below it; a frame right after a `hard` span → no double image.
- [ ] **Step 6: Others unchanged** — regenerate ranking + transparent sample stills and compare to fresh renders from `master`'s code with ffmpeg `psnr` > 40 dB (or re-render both samples before/after the FaceTrack change).
- [ ] **Step 7: Commit** `add edited clip look to the Remotion project — wide video, word pops, text and proof screens`

### Task 6: End-to-end test

**Files:** Modify `tests/video/test_e2e.py` (reuse `_speak` and the synthetic video builder).

- [ ] **Step 1:** `test_e2e_clip` (`@pytest.mark.slow`): SAPI speaks three sentences into a 1920×1080 synthetic video (source); `clip.json` window = whole file, two parts in reversed order, one key phrase, one text screen, one proof screen with a `make_offer_mock` picture; `prep` → write `screens.json` → `--step all`. Asserts: exit 0; 1080×1920, 30 fps, LUFS −14 ± 1; at a podcast frame rows y < 540 are black (mean luma < 10) and the video band is not; during the text screen the video band is black.
- [ ] **Step 2:** `python -m pytest tests/video/test_e2e.py -v -m slow -k clip` → PASS.
- [ ] **Step 3:** `python -m pytest tests/video -q` → all pass (gpu tests pass or skip).
- [ ] **Step 4: Commit** `add end-to-end test for the edited clip short`

### Task 7 (lead, after Juan's first clip): Skill docs

- Modify `.claude/skills/video-edit/SKILL.md` (edited clip section: what Juan hands over — nothing new to film; Claude picks the moment with him, writes `clip.json`, preps, writes `screens.json` + proof mock, shows the wording and pictures, renders after his yes; post text credits the source show) and the `/video-edit` row in `.claude/slash-commands.md`.
- Commit `update video-edit skill — edited clip short built`.

---

## Self-review

- **Spec coverage:** three screens → Tasks 2, 5; purple key words / red underline / no sticker → Global, 3, 5; Juan's cut in his order with fillers and aside dropped → 1; wide not cropped → 1, 5; hard joins → 1, 5; hand-marked screens, Juan approves wording → 2, 4, 7; proof mock without brand → 3; job folder, hand-edited vs derived, stale edit list refused → 4; Remotion, no new packages → 5; tests → all; skill docs → 7.
- **Type consistency:** span `hard` (Task 1) → edl (4) → `Span.hard` (5); `units`/`screens` keys (2, 4) → `Unit`/`ClipScreen` (5); `podcast.json` written in 4's prep, read in 4's plan.
