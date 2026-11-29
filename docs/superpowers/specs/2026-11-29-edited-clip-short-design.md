---
title: Edited clip short — design
created: 2026-11-29
updated: 2026-11-29
status: approved choices from Juan in chat 2026-11-28/29; builder check pending
---

# Edited clip short ("steal this" look) — design

## Intent
Third short look for `/video-edit`: turn a 30–60 s moment of a long conversation (now: Juan's Andrew Faris podcast episode; later: his own YouTube videos) into a 1080×1920 short in the style of Max Wellcopy's editor-made podcast clip (Instagram DdOyjXIRDrf). Juan doesn't film anything new for it, so it is the cheapest short in the weekly plan to make.

First clip to make with it: **the pan pack moment** (episode xy2ReKygiHw, around 30:16–31:14).

## What Max's clip does (studied frame by frame, 2026-11-28)
Switches between three screens on a black 9:16 frame:
1. **Podcast** — the wide 16:9 video full-width in the middle; below it one word at a time pops up, key words big and bold in the accent colour, others small white.
2. **Text only** — the video disappears; a short line fills the black screen, the punchline in the accent colour.
3. **Proof** — a screenshot (his: an email) fills the screen width, with a red underline on the key line; the word captions keep running below it.

## Juan's decisions (2026-11-28/29)
- **Key-word colour: purple** (Lila #B084D3). Not green (green is for buttons; also stays distinct from Max).
- **Red underline: yes** on the proof screen's key line.
- **"BAD" sticker: no.**
- **Proof screen for the pan pack: a plain mock after-checkout offer, no brand name or logo** (the brand in the episode — "I believe HexClad" — isn't certain).
- **Cut, Juan's own words, ~35 s, in this order:**
  1. Claim: "Post-purchase is huge too. I've seen it work countless times." (≈31:03, moved to the front)
  2. Example: "I believe HexClad did it one time. They were selling a 13-pan pack… they took one out and put it on the post-purchase. Conversion rate was the same, but average revenue per user increased." (≈30:20–30:44)
  3. Rule: "The good thing with post-purchase upsells especially is that the downside is almost nothing." (≈31:07–31:14)
  Drop the subscription aside in between, fillers and pauses. Post text credits Andrew Faris' podcast.
- Built in **Remotion** (already installed, pinned 4.0.547), same project as the ranking and Transparent Background looks.

## Mock-up agreed
Fonts as the other looks: Big Shoulders ExtraBold for big key words, Archivo Medium for small words. Podcast video 1080 wide (608 tall) centred around y≈560–1170; key word big below (~150 px), rest small (~60 px) under it. Text-only: small lines + big purple punchline in the middle. Proof: white card ~960 wide, red underline, captions below. All inside the safe zone (260 top / 440 bottom / 60 left / 140 right).

## Goals
- One command takes a source video + chosen time ranges + a hand-edited list of screens and makes the finished short.
- Reuse existing prep: word timing (transcribe/words), pause cutting (cuts/edl), loudness, `_require_fresh_edl`, `@remotion/media` `<Video>`.
- Hand-edited files never overwritten by any step; derived files rewritten; render refuses an out-of-date edit list (same as the other looks).

## Non-goals
- Automatic moment picking from a full episode (Claude picks with Juan in chat; the tool takes time ranges).
- Face tracking / reframing the podcast to vertical (Max keeps it wide; so do we).
- Stickers, emoji, sound effects.
- Downloading videos (done by hand with yt-dlp, Juan's yes each time).

## Anti-goals
- Looks like a copy of Max (hence purple, no sticker).
- Shows Mars Men numbers, client names, or a brand logo on an uncertain claim.
- Words on screen that don't match what Juan says.

## Approaches considered
- **A. New Remotion composition + reuse Python prep (chosen).** Prep cuts the chosen ranges from the episode, transcribes them for word timing, drops pauses; a hand-edited screens file says which time spans show the text-only line or the proof picture and which words are key words. Fits the two existing looks; nothing new to install.
- B. Cut everything in ffmpeg with burned-in captions — no word pops or screen switching without a lot of filter code; rejected.
- C. Edit by hand in a video app — not repeatable; rejected.

## Settled after the builder check (Claude's calls unless marked)
- **Answered:** source is 1080p 16:9 (`content/video/sources/andrew-faris-episode.mp4`). Inside 30:16–31:14 only Juan speaks (Andrew's question ends ≈30:14), so all captioned words are Juan's.
- **Wide video path:** the podcast is scaled to 1080×608, never cropped to fill — needs its own path, not the existing `normalize()` fill crop.
- **Joins:** ranges cut on word edges (from word timings), hard cuts between them, no crossfades.
- **Key words and screens are marked by hand** in a hand-edited screens file (which spans are text-only or proof, which words are key, which line gets the red underline). Claude drafts it per clip; **Juan approves the on-screen wording before render**, same as the ranking look shows items and captions first.
- **Captions:** word-by-word on the podcast and proof screens; no small captions on the text-only screen (the big line *is* the words). Each word replaces the previous one, centred; long key words shrink to fit inside the safe zone.
- **Proof mock:** a PNG drawn with PIL like `prep/title.py`, held in the job folder. No brand, no logo, no numbers on it (anti-goal: nothing on screen Juan didn't say). Wording like "Add this to your order?" + "One click. No card needed." + a button; shown to Juan with the screens draft.
- **Job folder:** `content/video/<date>-<slug>/` with hand-edited ranges + screens files and the proof PNG; derived word timings, edit list and review notes rewritten by steps; render refuses an edit list older than any hand-edited input.

## Left to the builder
- File names, the exact screens-file format, the job folder layout (follow `content/video/<date>-<slug>/` like the others; episode sits in `content/video/sources/`, gitignored).
- How the proof mock picture is made (a PNG the job folder holds — Juan or Claude supplies; for the pan pack Claude makes the plain mock).
- Pop-in animation details (spring/interpolate in core remotion; no new packages — any new package needs Juan's yes, pinned 4.0.547).
- Tests in `tests/video/`, same style as the other looks.
- Update the `video-edit` skill and the `/video-edit` row in `.claude/slash-commands.md` when done.
