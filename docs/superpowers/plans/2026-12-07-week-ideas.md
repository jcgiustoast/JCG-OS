# Weekly ideas from other creators — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Sunday command, `/week-ideas`, that offers Juan's saved Notion ideas first, then shows him the strongest posts of last week from four creators, one at a time, and turns each of his takes into a new Idea row in Notion after his yes.

**Architecture:** A small Python script does the mechanical part (call the scraping service per creator and platform, save raw data, turn every platform's post into one common shape, score each post against that creator's usual, merge one idea posted on several platforms, cap any creator at 5, keep the top 15). The command file holds everything that needs judgment: the saved-ideas pass, the topic screen, the one-at-a-time session, the writes.

**Tech Stack:** Python 3.13 + `requests` + pytest; Apify REST API (`APIFY_API_KEY`); Notion connector (MCP).

**Spec:** `docs/superpowers/specs/2026-12-07-week-ideas-design.md`

## Global Constraints

- Hard limits (content-system-decisions): no Mars Men numbers/tests/implementations; no ASTEROI client names or numbers; no men's-health, hormone, testosterone or men's-supplement brands (protein, functional foods, men's grooming and wellness count); no Meta ads, ad creative or ad-spend advice.
- Scraping costs "a few dollars a month" at most; whole tool budget is under $60/month.
- Notion only through the connector; content table `collection://36aeedc9-595f-81f9-88f2-000b60546d69`; no write without Juan's yes on the exact list.
- Scraped raw data stays gitignored.
- Chat follows "Plain Speech": plain words, one bolded question + one sentence of recommendation.
- Claude never supplies the take.

## Actors (picked 2026-12-07, prices read from Apify that day)

| Platform | Actor | Price | Per week |
|---|---|---|---|
| X | `apidojo/tweet-scraper` (already used) | $0.0004 / tweet | 4 creators × ~30 = ~$0.05 |
| LinkedIn | `harvestapi/linkedin-profile-posts` (used for Max's November scrape; cheaper than `apimaestro`, $0.005) | $0.002 / post | 4 × ~10 = ~$0.08 |
| Instagram | `apify/instagram-post-scraper` | $0.0017 / post | Max ~10 = ~$0.02 |
| TikTok | `clockworks/tiktok-profile-scraper` (no paid transcripts: $0.048/min) | $0.003 / video | Max ~10 = ~$0.03 |
| YouTube | `streamers/youtube-scraper` (subtitles only if free) | $0.004 / video | Max ~8 = ~$0.03 |

About $0.25 a week, ~$1 a month, plus a one-off ~$0.60 for the first run's "usual" baseline.

## Review Focus

- A scraper fails or returns nothing for one creator → the others still run; the summary names the gap.
- A creator posted nothing last week → no posts from them, no crash.
- First run, no history yet → baseline pull sets the usual; a post never divides by zero.
- Same idea on X, LinkedIn and Instagram → shown once, the best-scoring version, with the other links listed.
- A post with zero engagement or missing numbers → score 0, not an error.

---

### Task 1: Pull-and-rank script

**Files:**
- Create: `content/scripts/week-ideas/creators.json` — creators, accounts per platform, posts to ask for.
- Create: `content/scripts/week-ideas/pull.py`
- Create: `content/scripts/week-ideas/test_pull.py`
- Modify: `.gitignore` — add `content/raw/research/week-ideas/data/`

**Interfaces (produces):**
- `normalize(platform: str, item: dict, creator: str) -> dict | None` → `{creator, platform, url, date (ISO), text, is_video, metric (int), metric_name}`
- `score(post: dict, history: list[dict]) -> float` — metric ÷ median metric of that creator on that platform (last 60 in history); 1.0 when no history; 0 when metric 0.
- `merge_repeats(posts: list[dict]) -> list[dict]` — same creator, word overlap ≥ 0.5 on the first 40 words → keep best score, add `also_on: [urls]`.
- `shortlist(posts, top=15, per_creator=5) -> list[dict]`
- CLI: `python pull.py [--creators max] [--limit N] [--days 7] [--baseline] [--estimate]` → writes raw JSON + `shortlist-YYYY-MM-DD.json` in `content/raw/research/week-ideas/data/`; prints a cost estimate first.

- [ ] Write tests for `normalize` (one sample item per platform), `score` (no history, zero metric, 2× median), `merge_repeats`, `shortlist` cap — run, see them fail.
- [ ] Implement until `pytest content/scripts/week-ideas -q` passes.
- [ ] Commit.

### Task 2: The command and the wiring

**Files:**
- Create: `.claude/commands/week-ideas.md` — the session, from the spec's "How a session goes".
- Modify: `.claude/commands/week-plan.md` step 3 — one sentence: ideas come from `/week-ideas` (suggest it if it hasn't run); read the "For:" line in Notes.
- Modify: `.claude/slash-commands.md` — table row + "writes after approval" list.
- Modify: `CLAUDE.md` — Hard rule 7 list of writing commands.

- [ ] Write the command; check every spec section maps to a step.
- [ ] Commit.

### Task 3: Dry run on Max

- [ ] `python pull.py --creators max --limit 5 --baseline` (cost under $0.20).
- [ ] Check raw data is ignored: `git status --short` shows nothing under `week-ideas/data/`.
- [ ] Show Juan a sample session with 2–3 real posts. No Notion writes.
- [ ] Merge to master, commit.
