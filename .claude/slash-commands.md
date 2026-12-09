## Slash Commands

Custom commands live in `.claude/commands/`. Each is a markdown prompt invoked by filename. All are READ-ONLY unless noted.

| Command | Purpose |
|---------|---------|
| `/context` | Load full state — active projects, priorities, last 7 days of logs |
| `/today` | Prioritized plan for today from recent logs + stated priorities |
| `/closeday` | End-of-day recap; writes to `memory/log.md` after approval |
| `/trace <topic>` | Timeline of how an idea evolved across the vault |
| `/connect <A> \| <B>` | Find connections between two topics via link graph |
| `/ghost <question>` | Draft a response in Juan's voice from stated beliefs |
| `/challenge <topic>` | Pressure-test positions — contradictions, weak assumptions |
| `/ideas` | Generate tools/people/topics/writing ideas grounded in the vault |
| `/graduate` | Promote log asides to standalone pages; writes after approval |
| `/drift` | Surface recurring patterns Juan hasn't labeled yet |
| `/emerge` | Clusters ready to become a project, essay, or product |
| `/schedule` | Map stated priorities to a suggested weekly shape |
| `/process-inbox` | Triage captures in `life/raw/inbox/` and file them into the wiki |
| `/content` | Create LinkedIn/X/blog posts — builds personal brand, inbound for ASTEROI |
| `/content-research` | Scrape reference creators to find what's performing; feeds `/content` |
| `/figma-post` | Design a LinkedIn/X carousel, infographic or single image in Juan's look in the Contenido Figma file, all three sizes (skill in `.claude/skills/figma-post/`). Writes to Figma (a new page, after Juan approves the type and the outline), then exports the final slides and attaches them in order to the piece's Notion row Media — not done until they're there; no repo files |
| `/video-edit` | Turn a selfie recording + one screenshot per item into a finished 1080×1920 ranking short (score badge, captions, pauses cut, safe zones; skill in `.claude/skills/video-edit/`, code in `content/scripts/video/`). Shows Juan the items and captions before rendering. Writes only to the gitignored job folder `content/video/`. Also builds the Transparent Background short (his cut-out over full-screen pictures, title box, cards); and the edited clip (a podcast/YouTube moment cut vertical: wide video with slow push-ins and close shots, 2–3-word captions, purple key words, text-only, proof and animated chart screens, gentle cuts; `--step stills` sheet — Juan approves the wording and stills before render); and the long YouTube video (one sideways 4K take → 1920×1080 with jump cuts, proof pictures, tweets, number pills and lesson cards; Claude proposes moments and fetches pictures in Chrome, Juan approves the sheet before a ~75–90 min render; lists shorts to cut later) |
| `/engage` | Daily Twitter engagement briefing — pulls 24h tweets from curated DTC targets, scores reply opportunities. LinkedIn is manual (not automated) — see engagement-targets.md |
| `/week-review` | Sunday, run first: reads last week's numbers off each platform in Chrome, compares formats and platforms, best/worst, winners to bring back, format to cut every fourth week. Writes numbers + dates to Notion and an entry to `content/memory/log.md` only after approval |
| `/week-ideas` | Sunday, run second: offers saved Notion ideas first, then shows last week's strongest posts from a few creators (Max Wellcopy, Taylor Holiday, Nik Sharma, Cody Plofker, Carl Weische, Thomas Lalas, Matthew Holman, Bryan Starck; list in `content/scripts/week-ideas/creators.json`; scraped for about $1 a month), one at a time; Juan gives his take, Claude never does. Writes new Idea rows to Notion, a brief and a log entry only after approval |
| `/week-plan` | Sunday, run third: walks Juan through next week's slots (his 2026-12-03 weekly system) one question at a time, screens every brand against the hard limits, filming list, hours, old pieces due back. Writes dates/formats and repost rows to Notion only after approval |
| `/content-sessions` | Day or week of content: decide the pieces with Juan in the main chat, then open one self-contained session per piece, all at once (skill in `.claude/skills/content-sessions/`). Writes nothing itself |

Only `/closeday`, `/graduate`, `/process-inbox`, `/week-review`, `/week-ideas` and `/week-plan` write (files or Notion), and all require explicit approval before doing so.
