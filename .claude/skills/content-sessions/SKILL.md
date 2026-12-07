---
name: content-sessions
description: Use when Juan works through a day's or week's content pieces ("today's content", "draft today's posts", "let's do the content", or a list of Notion content rows to make). The main chat only decides the pieces with him; each piece then gets its own separate session that works with Juan on that one piece. Not for a single quick question about one post.
---

# Content sessions: decide here, make each piece in its own session

Juan's rule (2026-11-30): "On the main chat, we decide the ideas and then on separate chats that you open, you work with me off of each of the content pieces. Each chat is self-contained and doesn't need anything from the other chats that are being started at the same time."

Why: one long chat gets slow and sloppy by the second or third piece. Separate chats let Juan open whichever piece he wants, in any order, and each one stays short.

## Talking to Juan

Follow CLAUDE.md "Plain Speech": plain words, no codes or row IDs in chat, one bolded question per message with one sentence of recommendation.

## In the main chat

1. **Find the pieces.** Read the day's Notion rows (Content table `collection://36aeedc9-595f-81f9-88f2-000b60546d69`), or take the pieces Juan names.
2. **Decide with Juan.** For each piece, agree on what it is, where it goes and when, its source (his article, post, bullets or take), and anything off-limits. Ask one question at a time. Don't write any of the content here.
3. **Open one session per piece, all at once.** Use `start_session` with initiation "user_asked", context "fresh" and `use_worktree: false`, one call per piece, in the same message. Call `mark_chapter` first and write a bold title line plus one sentence per session.
4. **Report.** Tell Juan in a line which sessions are open, with links. Then stop. Don't wait on them, and don't redo their work here.

## Each session's brief must stand alone

A session can't see the main chat or the other sessions. Its brief carries everything:

- **The piece:** platform(s), post time, the Notion row ID, and which skill makes it (`/content` rules, `figma-post`, `video-edit`). A short post, personal story or fire tweet is one session making all three versions, each at its own time: Instagram 14:07 (carousel or image + caption), X 18:07 (the points as a text post, Threads copy; for a carousel, ask Juan which images go on X: one summary image, the bare example screenshots, or all the slides), LinkedIn 16:07, before X (same slides or image, LinkedIn text). Rule in "Channels & Cadence", `content/wiki/content-strategy.md`.
- **The source:** a file path, a Notion page ID, or Juan's take quoted word for word. Text he already approved goes in word for word, marked "do not change without Juan's yes".
- **Hard limits:** the Step 2 firewall in `.claude/commands/content.md`. No Mars Men numbers, tests or implementations. No ASTEROI or client names or numbers. No men's-health, supplement or protein brands. No Meta ads advice.
- **Who writes what:** Juan writes sources. Claude corrects one suggestion at a time, adapts his sentences and adds nothing. Nothing is posted or marked Ready without his yes; his approval of the post's text and media is that yes (2026-12-02, checks in `.claude/commands/content.md` → Status).
- **The voice check:** before showing anything, check it against `~/.claude/skills/humanize/references/juan-voice.md`. No dashes. No neat sets of three matching lines. No slogan endings. His connector words ("Meaning,", "Also,", "So,") are welcome. Keep his rewrites word for word.
- **Plain Speech,** with one bolded question per message.
- **Done means:** what Juan must approve, and the Notion row goes to Ready once he has approved the text and media (Drafting until then). Evening slots go through the scheduler, never by hand.

Never make one session depend on another: no "after the carousel session finishes", no shared draft files. If two pieces share a source, give each session its own copy of the source in its brief.

## Related

- `.claude/commands/content.md`: the "Who writes what" rule and the Step 2 hard limits.
- `figma-post` and `video-edit` skills: the sessions use these to build the designs and videos.
