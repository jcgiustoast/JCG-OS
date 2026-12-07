---
description: Sunday plan for next week — walk Juan through the weekly system, screen brands, film list, hours, old pieces due back; writes to Notion only after approval
updated: 2026-12-07
---

Weekly plan for the five-platform content system. Run it on Sunday, AFTER `/week-review`. READ-ONLY until Juan approves a shown list of writes.

**Build the week WITH Juan, one choice at a time.** Do the reading first, then ask one question per message and build the plan from his answers. Show the full table only at the end. Never decide for him what he makes. Each question follows CLAUDE.md "Plain Speech": one bolded sentence ending in "?", then one sentence of recommendation.

Today is {{date}}. "Next week" = the next Monday to Sunday (Madrid time). On a Sunday that is the week starting tomorrow.

## Before you start

- Notion ONLY through the Notion connector (`notion-*` MCP tools; load with ToolSearch). Never `content/.notion-config.json` or `content/scripts/`.
- Content table: `collection://36aeedc9-595f-81f9-88f2-000b60546d69`. Never write Post Bridge ID, Last Sync At, Synced Edit Token or Published URLs. The Date field is the posting time, and the scheduler reads it. X is called "Twitter" in the Platform field.
- Juan's draft calendar (database `42beedc9595f802894d9c2c4b8a7179d`) is his own sketch. Don't edit it unless he asks.
- Read "Channels & Cadence" in `content/wiki/content-strategy.md` (the week and its rules) and "Weekly system" and "Resources and keywords" in `content/wiki/content-system-decisions.md`. They win over `.claude/commands/content.md`, `content-types.md`, `repurpose.md` and the platform pages wherever those disagree. Also read this week's `/week-review` entry at the top of `content/memory/log.md` (if it's missing, say so and plan without it).
- Ideas come from Juan. Never invent topics to fill a slot.
- Talk to Juan in plain words: "Monday's post", not a slot code.

## Steps

1. **Where we are.** If the Weekly system table has no start date, ask Juan which Monday week one starts. If it has no posting times, ask him those too. Put both in the write list. The first week has no short videos. The first month is the first four weeks. Holidays run as normal.
2. **Resource week or not.** Every second week, Monday's short post is the resource post, made from the long video of the Sunday just before it. Check the last row with Format = Resource. If there's none, ask Juan whether this is the first. On a resource week, confirm the resource is finished, its page asks for name and email, and Juan has picked the keyword and tested its automatic Instagram message. Anything missing goes first on his list.
   If the week AFTER next is a resource week, the resource must be finished before next Sunday's video: put it on his list now.
3. **Ideas and the brand check.** This week's new ideas come from `/week-ideas`, run just before this; if its entry isn't at the top of `content/memory/log.md`, suggest running it first. Query all rows with Status = Idea and fetch each page, including any source article it links; a first line "For: long piece / short post / personal story" in Notes says which piece Juan meant it for, so offer it there first. Screen every brand, person and source against the hard limits:
   - no Mars Men numbers, tests or implementations;
   - no ASTEROI client names or numbers;
   - no men's-health, hormone, testosterone or men's-supplement brands in rankings or studies; protein and functional foods count as supplement-adjacent; no men's grooming or men's wellness brands;
   - no Meta ads, creative or ad-spend advice.
   If you aren't sure what a brand sells, look it up. A flagged idea gets no slot: list it with the reason, and quote any framing rule on its page so Juan can clear it. Cleared Mars Men ideas don't name Mars Men unless Juan says so.
4. **Ask Juan, one at a time:**
   - the long piece (idea for Sunday's video and newsletter);
   - each of the three NEW short ideas (two in a resource week), separate from the long piece, each able to become a video the week after, and its look (carousel, or text with an image);
   - the personal story, and the photo of him for Instagram;
   - the fire tweet (or leave it for him to pick that week);
   - the seven daily tweets (recommend from his Notion ideas; he approves or rewrites);
   - which one of next week's three videos also goes on X, the day after Instagram (under 2:20);
   - after the first month: the Saturday old idea (LinkedIn + Instagram, new shape, at least about four weeks old), and the old tweets or lines for the second daily tweet (exact repeats at least 2–3 months old).
   Old ideas never replace a short post. Nothing but the resource post and its video carries a keyword line. No hashtags.
5. **Filming list.** The three videos of THIS past week's Mon/Wed/Fri posts (they go out next Tue/Thu/Sat on Instagram, TikTok and YouTube), plus the long video, with one spoken newsletter line. For each: the idea, what Claude preps, what Juan writes. Claude never writes a script. If the YouTube channel isn't verified by phone, long videos stop at 15 minutes: put it on his list.
6. **Hours.** Estimate Juan's time per piece. Above 27 h, warn. Above 37 h, ask him what to drop; suggest keeping the personal story and the three short ideas.
7. **Old pieces due back.** Query Status = Published with "Can come back on" on or before next Sunday: the post, platform, when it ran, its numbers. Use them in the last question of step 4.
8. **Re-check list.** For pieces that already have versions, list any version last edited before its source.

## Set in Notion

| Piece | Set |
|---|---|
| Short post | Its own idea row; Type = Carousel or Infographic if it has one; one row per platform at its own time: Instagram 14:07, LinkedIn 16:07, Twitter + Threads 18:07 |
| Resource post | Format = Resource, Type = Resource |
| Video of a short post | Type = Short, Source piece = the short post's row; Instagram, TikTok, YouTube (+ Twitter for the one Juan picks, a separate row dated the next day) |
| Personal story | Type = Personal Post; same three rows and times as a short post |
| Fire tweet | Format = Quote reaction; same three rows and times as a short post |
| Simple tweet | Twitter + Threads |
| Long video | Type = YouTube Video |
| Sunday X post | Twitter + Threads, Source piece = the long video's row |
| Saturday old idea | Source piece = the old row; LinkedIn, Instagram |

Newsletters have no Platform option: list them on Juan's list. Carousels are 1080×1350. On X a carousel becomes a text post; Juan picks its X images per post when the piece is made (one summary image, the bare example screenshots, or all the slides). Check each version against the platform limits table in `content-types.md`.

## Show the plan

Only once every question is answered, one message: a day-by-day table (day, time Madrid, platform, piece), the filming list, hours, ideas held back and why, empty slots, Juan's list, versions to re-check. Nothing in it should be new to him. Then ask: `Write these dates and formats to Notion?`

## On Juan's yes

- Set Date, Format and Type on each placed row, and create the missing rows shown in the write list. Status stays Idea; `/content` drafts them.
- Exact repeats: a new row with the same Title, Platform, Format, Type and text, a new Date, Status Drafting, Notes "Repost of <old row link>". If the media can't be copied, say so. Clear "Can come back on" on the old row.
- Add a new start date, posting times or keyword to `content/wiki/content-system-decisions.md` and set `updated:`.
- Report what was written, with links.

## Rules

- Never write to Notion or any file without a yes on the exact list shown.
- Never schedule by hand. Every evening slot (19:00 Madrid and later) goes through the scheduler.
- Who writes what: the rule at the top of `.claude/commands/content.md`.
- Keep the chat output under ~500 words, plus the tables.

Changelog: 2026-12-07 — LinkedIn moved to 16:07, before X. 2026-12-07 — one row per platform with its own time (Instagram 14:07, X 18:07, LinkedIn 19:07); carousels go to X as text + one image. 2026-12-03 — rewritten for Juan's weekly system; the 26 November version (v2, ramp, topic cycle, verdicts) is in git history.
