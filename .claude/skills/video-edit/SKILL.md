---
name: video-edit
description: Four looks. Use when Juan hands over a selfie recording and wants a finished short ("edit my video", "make the ranking short", "rank these", a phone video plus screenshots) — turns the raw recording and one screenshot per item into a ready-to-post 1080×1920 MP4 in Max Wellcopy's ranking layout, or in the Transparent Background look (title box, pictures as cards or full-screen with Juan cut out on top), in Juan's brand. Triggers for Transparent Background: "transparent background", "cut-out short", a recording plus pictures plus a headline. Also the long YouTube video (talking head): one sideways 4K take of him talking, edited 16:9 with jump cuts, proof pictures, tweets, number pills and lesson cards — triggers: "long video", "YouTube video", "edit my take". Also the edited clip: a 20–60 s moment of a long conversation (his podcast guest spots, later his YouTube videos) cut into a vertical short with word pops, text-only and proof screens — triggers: "edited clip", "clip this moment", "short from the podcast".
---

# Video edit — the ranking short, Transparent Background, the edited clip and the long video

Four looks. The ranking short is below. Transparent Background, the edited clip and the long video each have their own section further down.

Raw selfie recording + one screenshot per item in, finished vertical video out. Juan gets the finished file, not a CapCut project.

The look: his face full screen with his **real room behind him** (no cut-out, no blur), each screenshot in a column on the left, a black badge with the white score and a purple "/10" sitting on that screenshot's top-right corner (never on his face), small white lowercase captions right of the screenshot, low on his chest. Everything stays inside the area Instagram and TikTok leave clear of their buttons and text (260 px from the top, 440 from the bottom, 60 left, 140 right; numbers in `content/scripts/video/layout.json`). Pauses over 0.3 s removed, including silences whisper hides inside stretched words; small cuts blend over 2 frames so they don't stutter. Loudness −14 LUFS. No music, no sound effects.

Design: `docs/superpowers/specs/2026-11-26-short-video-skills-design.md`. Code: `content/scripts/video/` (Python prep + Remotion look + `make_short.py`). Tests: `python -m pytest tests/video -q`.

## What Juan hands over

- **One phone recording, ~30 s.** Tidy, well-lit spot, phone at eye level. No plain wall needed. He says a score out loud for every item: "Bloom's product page, seven out of ten."
- **The original file from the phone** (cable, Google Drive, email as a file). WhatsApp shrinks video to about 480×850 and it looks soft at 1080×1920. If WhatsApp is all there is, render it, but say once that the original would be sharper.
- **One screenshot per item**, named 1, 2, 3… in the order he speaks. Phone-size page screenshots work best; very long full-page ones are fine (the top part shows).

## Steps

1. **Job folder:** `content/video/<YYYY-MM-DD>-<slug>/` (gitignored). Copy the recording into `raw/` (exactly one video there) and screenshots into `shots/`.
2. **Prep:** `python content/scripts/video/make_short.py ranking <job> --step prep`. It normalises the video, transcribes it, finds each spoken score and writes `edl.json` + `review.md`.
   - If it stops (exit 2), it says which scores it heard and which screenshots it found. Tell Juan in plain words what doesn't line up. Never force a render.
   - If he spoke items but no scores ("number one, number two"), it can't place anything: ask him to re-record with a score per item.
3. **Look at every screenshot** (Read tool). Black out names, emails, addresses, order numbers or anything personal by writing `shots/redact.json` → `{"2.png": [[x, y, w, h]]}` in image pixels, then re-run prep.
4. **Screen the hard limits** — no Mars Men numbers, no ASTEROI client names, no men's-health brands, no Meta ads advice, no paid tool deals. Also check each screenshot actually matches what he says about that item.
5. **Show Juan the review** in chat: each item with its brand, score and the caption words under it. Fix transcription slips in `edl.json` captions (brand names especially: "I am 8" → "im8"). Wait for his OK.
6. **Render:** `python content/scripts/video/make_short.py ranking <job> --step render` (~1 min per 10 s of video). It checks size, fps and loudness itself (exit 3 if off).
7. **Watch it before sending:** pull one frame per item plus one caption change (`ffmpeg -ss <t> -i <job>/out/<name>.mp4 -frames:v 1 frame.png`) and look at each. Badge right score, right screenshot, on the screenshot's corner not his face, captions readable and not over the screenshot, nothing outside the safe area. Prep overwrites `edl.json`, so caption fixes have to be redone after any re-prep.
8. **Send** `<job>/out/<job-name>.mp4` with SendUserFile.

## Talking to Juan

Plain-speech rules from his global CLAUDE.md apply to every message: say the brand, not "item 2"; no file names, IDs or numbered lists of findings; a question is one bold sentence plus one sentence recommending an answer. Report what he'll see, not the machinery.

# Transparent Background short

Recording + pictures + a headline in, finished vertical video out. The headline shows in a black box for the first 3 seconds. After that each picture shows when Juan says its words: either a card in the top half (his room behind him) or full screen, with Juan cut out of his room and standing on top of the picture. Same captions, pause cuts, loudness (−14 LUFS) and safe zones as the ranking short. During full-screen pictures the cut-out is shown at 60% size in the bottom-left, with his body running off the bottom edge and his face inside the safe zone (Juan's call 2026-11-27, matching his own past shorts; numbers in `layout.json` `transparent.cutout`). Captions are white text with a strong soft shadow, no box (Juan, 2026-11-28 — like Max, but strong enough to read on white pages). Always call it Transparent Background, nothing else.

Code format name is `transparent`. Design: same spec as above.

## What Juan hands over

- **The original recording** from the phone, not a WhatsApp copy (same reason as ranking).
- **Pictures named 1, 2, 3…** in the order he speaks them.
- **The headline in his words.** Shown exactly as he writes it.
- Full-screen moments cut him out best against a plain, evenly lit wall. A busy wall (paintings) gives rough edges. A plain white wall cut him out cleanly on 2026-11-27 (hair, hands, shirt edges).
- **Framing for cards:** cards sit in the top half (y 300–920). If he's framed in the middle, his face is under the cards. Before filling `pictures.json`, grab one frame of `face.mp4` and check where his face is. If it's in the top half, tell him and recommend making every picture full-screen for this video, and framing lower next time (chest at the bottom edge, head below the middle).

## Steps

1. **Job folder:** `content/video/<YYYY-MM-DD>-<slug>/`. Recording into `raw/` (exactly one video), pictures into `shots/`, his headline into `headline.txt`.
2. **Prep:** `python content/scripts/video/make_short.py transparent <job> --step prep`. Normalises and transcribes, and writes a `pictures.json` stub. It never overwrites a `pictures.json` that exists.
3. **Fill `pictures.json`.** One row per picture: `{"picture": "1.png", "words": "...", "show": "card"}`. `words` = the exact 2–6 words Juan says where the picture should appear, copied from `words.json`. `show` is `"card"` or `"full"`; the stub guesses full for very tall page screenshots, card otherwise. To switch a picture, change `show` in its row. Pictures must follow the order he speaks.
4. **Look at every picture** (Read tool). Black out names, emails, addresses, order numbers or anything personal in `shots/redact.json` → `{"2.png": [[x, y, w, h]]}` in image pixels. Screen the hard limits: no Mars Men numbers, no ASTEROI client names, no men's-health brands, no Meta ads advice, no paid tool deals. Check each picture matches what he says there.
5. **Plan:** `python content/scripts/video/make_short.py transparent <job> --step plan`. Writes `edl.json` and `review.md`. If it stops (exit 2) it names the picture and the words that don't work: words not heard, out of order, too close together, too near the end. Fix `pictures.json` and re-run. Never force it.
6. **Show Juan the check list in chat.** The headline, then each picture by what it shows, the words where it appears, card or full screen, and the captions under it. Wait for his answers.
7. **Apply his changes:** switch card/full or change words in `pictures.json`; fix caption slips in `fixes.json` → `{"what whisper heard": "what Juan means"}` (brand names especially). Re-run `--step plan` until it comes out clean. Never hand-edit `edl.json`; plan rewrites it every time, and caption fixes in `fixes.json` survive re-runs.
8. **Cut-out:** `python content/scripts/video/make_short.py transparent <job> --step matte`. Only runs over the full-screen moments, on the GPU. Needs the cut-out tool set up once: `powershell content/scripts/video/setup_matte.ps1` (downloads about 2 GB plus a 107 MB model). Ask Juan before installing. If he records again, run matte again: the render refuses a cut-out made from an older recording.
9. **Render:** `python content/scripts/video/make_short.py transparent <job> --step render`. Checks size, fps and loudness itself (exit 3 if off). `--step all` runs plan, matte and render in one go.
10. **Watch it before sending:** one frame per picture plus the title (`ffmpeg -ss <t> -i <job>/out/<name>.mp4 -frames:v 1 frame.png`). Title inside the safe area, right picture at the right words, cut-out edges clean (hair, hands), captions on top and readable.
11. **Send** `<job>/out/<job-name>.mp4` with SendUserFile.

For a first video on a new wall, run the matte step on the first full-screen moment before showing Juan the list and look at three frames (hair, hands, edge). If rough, say so in one line and recommend a plain wall next time. Render only if he accepts the look.

Talking to Juan: same plain-speech rules as above.

# Edited clip short

A moment of a long 16:9 conversation in, finished vertical video out. Juan films nothing new. The wide video sits in the middle of a black frame, uncropped (1080×608). Under it his words pop up one at a time: small white, except the key words, which are big and purple (#B084D3, Big Shoulders). Two other screens can take over for a few seconds while the voice keeps running: **text-only** (video gone, a small white line plus a big purple punchline — no small captions) and **proof** (a picture card with a red underline on the key line, word pops under it). No stickers, no emoji, no music. Juan's choices 2026-11-28/29 (spec `docs/superpowers/specs/2026-11-29-edited-clip-short-design.md`). Code format name is `clip`, composition `EditedClip`. First one: the pan pack moment of the Andrew Faris episode (job `content/video/2026-11-29-pan-pack/`).

## What Juan hands over

- Nothing new. The long video sits in `content/video/sources/` (gitignored; downloads with yt-dlp only on Juan's yes).
- Claude picks the moment with him in chat (from the transcript), in his own words, and agrees the order of the pieces.

## Steps

1. **Job folder** `content/video/<YYYY-MM-DD>-<slug>/` with a hand-written `clip.json`: `{"source": "<full path>", "window": [start_s, end_s], "parts": [{"from": "first words", "to": "last words"}], "drop": ["words to cut inside a part"]}`. Window = a stretch a little wider than the moment. Parts play in the order listed (the claim can move to the front); joins between parts are hard cuts. "um", "uh" and pauses are cut by themselves.
2. **Prep:** `python content/scripts/video/make_short.py clip <job> --step prep` → cuts the window wide, transcribes, writes a `screens.json` stub (never overwrites). Change the window → run prep again (plan stops otherwise).
3. Read `words.json`, fix the parts; whisper slips go in `fixes.json` (two-word keys work, e.g. `{"app sales": "upsells"}`).
4. **Proof picture** if the moment needs one, in `pictures/`. A plain mock: `python -m content.scripts.video.prep.proof <job> --title "…" --line "…" --line "…" --button "…" --underline 0` prints the red-line box to paste. No brand, no logo, no numbers Juan didn't say.
5. **Fill `screens.json`:** `{"key": ["phrases", "in order"], "screens": [{"show": "proof", "from": "…", "to": "…", "picture": "proof.png", "underline": {"x","y","w"}}, {"show": "text", "from": "…", "to": "…", "small": ["line"], "big": "punchline"}]}`. Text screens may only use words he says there, in order (plan checks).
6. **Plan:** `--step plan` → `edl.json` + `review.md`. Stops (exit 2) naming the part, screen or phrase that doesn't work.
7. **Show Juan** the wording (parts in order, key words, each screen) and stills of each screen (`npx remotion still src/index.ts EditedClip <png> --props=<job>/edl.json --frame=N` after staging, or render first frames). Render only after his yes.
8. **Render:** `--step render` (or `all` = plan + render). Refuses an out-of-date edit list. Phone copy for Juan: `ffmpeg -i out/<name>.mp4 -c:v libx264 -crf 26 -c:a copy <name>-phone.mp4`, under 30 MB, SendUserFile.
9. Post text credits the show it came from (Andrew Faris' podcast for the pan pack).

# Long video (talking head)

One long take of Juan talking in, finished 1920×1080 YouTube video out, edited the way Max Wellcopy edits his brand studies (study: `docs/superpowers/specs/2026-11-26-max-video-edits-research.md`). Five moves only: jump cuts on his face (closer / normal every few seconds, pauses cut), proof picture (homepage + logo), tweet (key line highlighted, his face in a corner box), number pill, lesson card. No captions, music, stickers or emoji. Last 20 s face only (end screen). Spec `docs/superpowers/specs/2026-11-29-long-video-design.md`. Code format name is `long`, composition `LongVideo`. Output −14 LUFS, checked.

## What Juan hands over

- **One take**, phone held sideways, 4K, its own sound (no separate mic). Original file, dropped into `<job>/raw/` (exactly one video).
- Nothing else. Claude finds the pictures and tweets and proposes every moment. Juan approves.

## Steps

1. **Job folder** `content/video/<YYYY-MM-DD>-<slug>/` (gitignored). Take into `raw/`.
2. **Prep:** `python content/scripts/video/make_short.py long <job> --step prep`. Writes `take.mp4` (working copy), `words.json`, `suggestions.json` (restarts found, numbers he said) and a `moments.json` stub that is never overwritten.
3. **Read the transcript** (`words.json`) and fill `moments.json` at Max-like density: about one moment every 30–60 s, not every sentence. Format in the design spec. Everything is anchored on his words, in order.
   - Brand name → `proof` (homepage picture + logo).
   - A tweet he mentions → `tweet`, with the key line's box.
   - A figure → `number`, text = the exact figure he said.
   - A rule → `card`: only his words, may drop words, never add. Optional small line above.
4. **Restarts:** start from `suggestions.json`. Some are false repeats (he says a phrase twice on purpose). Only put real restarts in `moments.json` → `restarts`. Keep the last clean version. Juan approves each.
5. **Shorts list:** `shorts` = 30–90 s stretches: bold claim or puzzle → one concrete example with a number → a rule. Must stand alone: no "as I showed earlier". One-line why each.
6. **Fetch pictures** in Juan's Chrome (Claude in Chrome), into `<job>/pictures/`:
   - **Homepage:** screenshot, logo cropped from the header (or the site's own logo image if the crop looks poor). Decline cookie banners. No sign-ins. Black out personal data with the moment's `redact` boxes.
   - **Tweet:** search X for it, crop to the tweet only so his own account never shows, get the key line's box from the page's own layout. If X won't show it, draw it: `python -m content.scripts.video.prep.tweet <job> --name "…" --handle "@…" --text "…" --key "the key line" --out tweet-1.png` (prints the highlight box). Tell Juan it's a drawn copy. If the tweet can't be pinned down, ask Juan for the link at approval.
7. **Plan:** `--step plan` → `edl.json` + `review.md`. Stops (exit 2) with a plain message naming the moment, phrase or time that doesn't work (phrase not heard, overlap, pill figure not the number said, restart words changed). Fix `moments.json`, re-run. Never force.
8. **Sheet:** `--step sheet` → `sheet/` picture pages. Show Juan with SendUserFile, plus in chat: each restart with the words removed, card and pill wording, the shorts list with times, anything left out (end-screen stretch). Say if a tweet is drawn, not captured.
9. **Screen the hard limits** on the sheet: no Mars Men numbers, no ASTEROI client names, no men's-health brands, no Meta ads advice, no paid tool deals, personal data blacked out, nothing on screen he didn't say.
10. **Render only after his yes:** `--step render` (or `all` = plan, sheet, render). Runs about 5–6 frames per second: roughly 75–90 min for a 15-min video the first time. Tell him, and run it in the background. Pieces of ~180 s render one by one.
11. **Fixes** come by time ("at 4:30 the number is wrong"). Edit `moments.json` → plan → render. Only the touched piece re-renders. If it crashes, finished pieces are kept: re-run render to continue.
12. **Deliver:** `<job>/out/<job-name>.mp4`, opened for Juan. He uploads to YouTube himself. No phone copy.
13. **A chosen short:** make it with the edited clip look. `clip.json` window = the one in `review.md` for that short.

Talking to Juan: same plain-speech rules as above (no file names, one bolded question at a time). Say "the number at 4:30", not a moment number.
