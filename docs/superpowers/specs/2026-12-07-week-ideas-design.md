# Weekly ideas from other creators — design

Date: 2026-12-07. Status: draft for Juan's approval.

## Why

Each week Juan's system needs five new ideas: Sunday's long piece, the three short posts (Mon/Wed/Fri), and the personal story (Tue). The tweets, the fire tweet and the videos all come out of those five, so they need no ideas of their own.

Juan's problem is the empty page: he sits down to plan and has nothing to say. Sunday planning (`/week-plan`) only places ideas already in Notion and never invents any, so an empty week stays empty. Notion holds about 27 unposted ideas, about two weeks of short posts. Nothing feeds the long piece or the personal story.

Juan's own answer: piggyback on Max Wellcopy and other well-known creators. Take **their topic** (he writes his own view of it) or **their format** (he fills it with his own topic). Never rewrite their post.

## What it is

A new Sunday command, `/week-ideas`. It runs after `/week-review` and before `/week-plan`. It pulls last week's posts from a short list of creators, shows Juan the strongest ones one at a time, and turns each reaction Juan gives into a new Idea row in Notion. `/week-plan` then has ideas to place.

## Goals

- Give Juan something to react to for each of the five pieces.
- Cover the five pieces (four in resource weeks), using his saved Notion ideas first, then new takes in his words.
- Keep it short: about 10–15 posts shown, one at a time.
- Each idea links back to the post that sparked it.

## Non-goals

- Ideas for tweets, the fire tweet or videos. Those come from the five pieces.
- Writing posts, scripts or drafts. That's `/content` and the content sessions.
- Picking days or looks. That's `/week-plan`.

## Anti-goals (a failure even if it runs)

- Claude supplies the take. The view and the words are always Juan's; Claude only shows the post and notes whether its topic or its format is the useful part.
- An idea that is a reworded copy of the creator's post.
- A post on a forbidden topic reaches Juan (see Constraints).
- A wall of 50 posts. Juan sees a short list, one post per message.

## Constraints

- Hard limits, from `content/wiki/content-system-decisions.md`: no Mars Men numbers, tests or implementations; no ASTEROI client names or numbers; no men's-health, hormone, testosterone or men's-supplement brands (protein and functional foods count; men's grooming and wellness too); no Meta ads, ad creative or ad-spend advice. Posts on those topics are dropped before Juan sees them. A post whose **format** is useful but whose topic is forbidden may be shown for format only, labelled that way.
- Tool budget under $60 a month in total. This command's scraping should cost a few dollars a month.
- Notion only through the Notion connector. Content table `collection://36aeedc9-595f-81f9-88f2-000b60546d69`.
- No Notion writes without Juan's yes on the exact list shown.
- Scraped raw data stays gitignored.
- Chat follows CLAUDE.md "Plain Speech": plain words, no codes; every question is one bolded sentence plus one sentence of recommendation.

## Approaches

| Way | Trade-off | Decision |
|---|---|---|
| **A paid scraping service (Apify) pulls each creator's last week of posts** | A few dollars a month; returns likes and views; already used and tested by `/content-research` | **Chosen by Juan, 2026-12-07** |
| Claude reads each profile in Juan's Chrome | Free, but slow, misses hidden numbers, breaks when sites change | Rejected |
| Reuse the saved November posts of Max | No cost, but a month old already and runs out within weeks | Rejected |

## How a session goes

0. **Saved ideas first (Juan, 2026-12-07).** Ideas already in Notion count toward the five. Query Status = Idea rows, screen them against the hard limits, and offer them for the short posts first (and for the long piece, if one fits). Juan picks or passes. Only the pieces still empty go on to the creators' posts. If all five are covered, the session ends here, with no scraping.
1. **Pull.** For each creator on the list, fetch the posts from the last 7 days on the platforms they use most. Max posts the same idea on several platforms, so drop repeats of one idea and keep the version that did best.
2. **Rank.** Score each post against that creator's own usual numbers (a post that did twice his normal beats a big account's average post). Keep the top ~15.
3. **Screen.** Drop forbidden topics. Mark format-only posts.
4. **Show, one at a time.** For each: the post's first lines and link, how it did against that creator's usual, and one line on what's useful — its topic, its format, or (for the personal story) the kind of memory it might trigger in Juan. Juan answers "skip", or gives his take in a line or two, and may say which of the five pieces it's for.
5. **Track the five.** After each take, say which of the five pieces still have no idea. Stop when all five are covered or the list runs out. If a piece is still empty, say so plainly; don't invent a fill.
6. **Write, after a yes.** Show the list of new Idea rows. On Juan's yes, create them (see below), save a short brief, and add a log entry.

### Which posts feed which piece

- **Short posts:** any post's topic or format.
- **Long piece:** a topic two or more creators covered that week, or one post Juan has a lot to say about.
- **Personal story:** a creator's personal post (a mistake, a job, a client moment) used only to jog Juan's memory of his own version.

## Creators to watch (starting list, Juan can change it)

| Creator | Use | Accounts |
|---|---|---|
| Max Wellcopy | Topic and format | x.com/maxwellcopy, tiktok.com/@wellcopymax, linkedin.com/in/maxsturtevant, his Instagram and YouTube (in `content/raw/research/max-wellcopy-2026-11/`) |
| Taylor Holiday | Topic and format | X TaylorHoliday (LinkedIn not found yet) |
| Nik Sharma | Topic and format | X mrsharma (LinkedIn not found yet) |
| Cody Plofker | Topic and format | X codyplof, LinkedIn cody-plofker |
| Carl Weische | Topic and format (added by Juan 2026-12-08) | X CarlWeische |
| Thomas Lalas | Topic and format (added by Juan 2026-12-08) | X lalasretention |
| Matthew Holman | Topic and format (added by Juan 2026-12-08) | X subscriptiondoc |
| Bryan Starck | Topic and format (added by Juan 2026-12-08) | X bryandstarck |

Barry Hott and Dara Denney (in `/content-research`) are left off: they post mostly about ads, which Juan can't cover. Juan can add them back for format only.

## What gets written

- **Notion**, one new row per take: Status = Idea; Title = Juan's take in a few words; Notes = his take as he said it, which of the five pieces it's for, "topic" or "format", and the link to the post that sparked it. Type, Format, Date and Platform stay empty: `/week-plan` sets those with Juan.
- **Brief**: `content/raw/research/week-ideas/YYYY-MM-DD.md` — posts shown, Juan's answers, skips.
- **Log**: an entry in `content/memory/log.md` (type `research`).

## Changes to existing files

- New `.claude/commands/week-ideas.md`.
- `/week-plan` step 3: mention that this week's ideas come from `/week-ideas`; if it hasn't run, suggest it.
- `.claude/slash-commands.md` and CLAUDE.md: add the command to the table and to the list of commands that write after approval.

## Calls made after the builder check (Claude's, Juan can change them)

- **No creator fills the list.** At most 5 of the ~15 posts shown come from one creator, so Max's five platforms don't crowd out the others.
- **Resource weeks need four ideas, not five**: the resource replaces one short post (`/week-plan` step 2).
- **"Against his usual" numbers.** The first run pulls about 30 older posts per creator once to set each one's usual; after that, each week's numbers are saved (gitignored) and the usual is the running median. One idea on several platforms is compared by the same score, so likes on LinkedIn and views on TikTok never meet directly.
- **Video posts.** Show the caption plus a transcript's first lines where the scraper returns one at no real extra cost; otherwise caption only, marked "video, caption only".
- **Where the target piece lives.** In Notes, as a first line "For: long piece / short post / personal story", then the source link. `/week-plan` already opens every Idea page, so it reads that line; its step 3 gets one sentence saying so.

## Left to the builder

- Which Apify actors to use per platform, how many posts to request, and keeping the monthly cost under a few dollars.
- The exact "against his usual" score.
- Whether the creator list lives in the command file or a shared file also read by `/content-research`.
