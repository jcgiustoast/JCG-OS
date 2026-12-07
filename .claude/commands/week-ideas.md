---
description: Sunday ideas for next week — saved Notion ideas first, then last week's strongest posts from a few creators, one at a time; Juan gives his take; new Idea rows in Notion only after approval
updated: 2026-12-07
---

Weekly ideas for the five-platform content system. Run it on Sunday, AFTER `/week-review` and BEFORE `/week-plan`. READ-ONLY until Juan approves a shown list of writes. Design: `docs/superpowers/specs/2026-12-07-week-ideas-design.md`.

**What it's for.** Each week needs five new ideas: Sunday's long piece, three short posts (Mon/Wed/Fri) and the personal story (Tue). In a resource week it needs four, because the resource post replaces one short post. Tweets, the fire tweet and videos come out of those five and need no ideas of their own.

**The one rule.** The view and the words are always Juan's. Claude shows a post and says whether its topic or its format is the useful part. Claude never suggests a take, an angle, a hook or a reworded version of the post. If Juan asks "what would I say about this?", ask him a question back instead of answering.

**Talk in plain words.** Follow CLAUDE.md "Plain Speech": "the long piece", "Wednesday's short post", never a code or a file name. One post per message. Every question is one bolded sentence ending in "?", then one sentence of recommendation.

Today is {{date}}. "Next week" = the next Monday to Sunday (Madrid time).

## Before you start

- Notion ONLY through the Notion connector (`notion-*` MCP tools; load with ToolSearch). Content table: `collection://36aeedc9-595f-81f9-88f2-000b60546d69`.
- Read "Weekly system" and "Resources and keywords" in `content/wiki/content-system-decisions.md`. Work out whether next week is a resource week the way `/week-plan` step 2 does (last row with Format = Resource; every second week). Not sure? Ask Juan.
- Creators and their accounts: `content/scripts/week-ideas/creators.json`. Juan can add or remove people; edit that file when he asks.

## Hard limits (screen every saved idea and every post)

- no Mars Men numbers, tests or implementations;
- no ASTEROI client names or numbers;
- no men's-health, hormone, testosterone or men's-supplement brands; protein and functional foods count; so do men's grooming and men's wellness brands;
- no Meta ads, ad creative or ad-spend advice.

A post on a forbidden topic never reaches Juan. If its **format** is useful (a list shape, a story shape, a before/after), show it for format only and say so: "format only — the topic is off-limits for you". If you aren't sure what a brand sells, look it up.

## Steps

0. **Saved ideas first.** Query Status = Idea rows and fetch each page. Screen them against the hard limits. Offer the cleared ones one at a time for the short posts first, and for the long piece if one fits: its title, one line from its notes, and which piece it could fill. Juan picks it, passes, or names another piece. Picked saved ideas get a "For:" line in their Notes (see the write list). Count what's covered. **If all pieces are covered, stop here: no scraping.**
1. **Pull.** Only for the pieces still empty. First print the cost and say it in one line:
   `python content/scripts/week-ideas/pull.py --estimate`
   Usually about 20–25 cents. If it says more than $1, ask Juan before running. Then:
   `python content/scripts/week-ideas/pull.py`
   On the very first run (no `content/raw/research/week-ideas/data/history.json` yet) add `--baseline`, once, so each creator's usual is set (about 55 cents). The script fetches last week's posts on every platform in `creators.json`, scores each against that creator's usual (2.0 = twice his normal post on that platform), merges one idea posted on several platforms into its best version (`also_on` lists the others), keeps at most 5 per creator and 15 in all. It writes `content/raw/research/week-ideas/data/shortlist-YYYY-MM-DD.json`. Read that file. If a scraper failed or a creator posted nothing, say so in one line and carry on.
2. **Screen.** Drop forbidden topics. Mark format-only posts. Drop plain promos (a launch link, a discount, "link in bio") unless the format is useful.
3. **Show, one at a time.** Best score first, but alternate creators where the scores are close. Each message:
   - **who, where, when** — "Taylor Holiday on LinkedIn, Tuesday";
   - **the first two or three lines**, quoted, and the link (plus "also on X and Instagram" when merged);
   - **how it did against his usual** — "about 3× his normal LinkedIn post"; a score of 1.0 on a first run means "no usual yet";
   - for a video: "video, caption only", or the transcript's first lines when there is one;
   - **one line on what's useful**: its topic, its format, or (for a personal post) the kind of memory it might bring back for Juan. Describe; never suggest his view.
   - the question: **"Skip, or what's your take?"** He may also say which piece it's for. If he doesn't, ask once, in plain words, with your recommendation (a topic two creators covered, or one he had a lot to say about, suits the long piece; a creator's mistake/job/client story suits the personal story; anything else suits a short post).
4. **Track the pieces.** After each take, one line: which pieces still have no idea. Stop when all are covered or the list runs out. If a piece is still empty, say so plainly ("the personal story is still empty"); never invent a fill. Juan may stop early.
5. **The write list.** Show it in one message:
   - each NEW row: Title = Juan's take in a few words (his words); Notes = first line `For: long piece` / `For: short post` / `For: personal story`, then his take exactly as he said it, then `Topic` or `Format`, then `Sparked by: <link>`;
   - each PICKED saved idea: the `For:` line added at the top of its Notes;
   - the brief and the log entry (below).
   Type, Format, Date and Platform stay empty: `/week-plan` sets them with Juan. Ask: **"Write these to Notion?"**
6. **On Juan's yes.** Create the rows (Status = Idea), add the `For:` lines, then:
   - brief: `content/raw/research/week-ideas/YYYY-MM-DD.md` — posts shown (creator, platform, link, score), Juan's answer to each, skips, pieces left empty;
   - log: an entry at the top of `content/memory/log.md`:
     ```markdown
     ## [YYYY-MM-DD] research | Weekly ideas
     - Saved ideas used: N. New ideas: N (long piece / short posts / personal story)
     - Posts shown: N from <creators>; skipped N
     - Empty: <pieces still empty, or none>
     - Cost: $X
     - Brief: content/raw/research/week-ideas/YYYY-MM-DD.md
     ```
   - report what was written, with Notion links, and say `/week-plan` is next.

## Rules

- Never write to Notion or any file without a yes on the exact list shown. Scraped data in `content/raw/research/week-ideas/data/` is gitignored and is the only thing written before that yes.
- An idea is never a reworded copy of a creator's post. If Juan's take repeats the post, say so and ask what he'd add.
- About 10–15 posts at most. Never a wall of posts.
- Never scrape Juan's own accounts. Never post, like or reply on anyone's account.
- Keep each message short: one post, one question.

Changelog: 2026-12-07 — created from the approved design.
