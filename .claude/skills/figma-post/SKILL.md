---
name: figma-post
description: Use when Juan wants a carousel, an infographic or a single image for LinkedIn or X ("carrusel", "infografía", "placa", "diseño en Figma") from a post, a draft, or a topic with key points — this skill builds it IN FIGMA, as editable layers in his Contenido file. For PNGs rendered from code, use `/visual` instead (the separate code-rendered engine).
---

# /figma-post — Juan's posts, designed in Figma

Turns a post (or a topic plus points) into a carousel, infographic or single image **in Juan's own look**, on a new page of his Figma file "Contenido", editable layer by layer, in all three sizes. It ends by exporting the slides and attaching them, in order, to the piece's Notion row, so the scheduler never posts a carousel as text.

Not this skill: PDFs, setting the row to Ready, or posting; writing the caption (`/content`); video or story-only pieces; HTML-rendered PNGs (`/visual` is a separate engine).

## Talking to Juan (his plain-speech rule — always)

- Plain words. Never use a node ID, layer name, file name or code as a word. Say the thing: "the chart slide", "the purple cover".
- One question at a time: **one bolded sentence ending in "?"**, then one sentence with your recommendation. Nothing else in that block.
- Concrete first, then the point. One idea per sentence. Don't number options or findings across messages; restate a choice in full each time.
- Report what he will see, not machinery: "the carousel is ready in Figma", not "frames created".
- Chat in the language he writes in. Text on the image follows the language of his post.

## Hard rules (fail even if it "works")

1. **Purple + grey only, and purple is an accent** (Juan, 2026-10-26: "too purple"). Grey, white and black carry most of every grey slide: no full-width purple bands, no purple-filled card headers on infographics. Verde is a small accent. No other colours, gradients, glassy cards, icon libraries or centred-everything sameness (`references/style.md` → Colours).
2. **Dark means the star-field image**, never flat black. No green-heavy backgrounds.
3. **The footer says jcgiusto.com.** Never asteroi.co.
4. **Readable on a phone:** slide bodies are Archivo 40 on 4x5 and story, 50 on X. Nothing under the floor (32 on 4x5, 35 on story, 40 on X) except the footer URL. Cut words; never shrink type to fit. **Infographic exception** (Juan, 2026-10-29): an infographic carries reference-level information inside a fixed frame, so its text shrinks to fit, down to **18** on every size (built at Archivo 19; `references/style.md` → Type sizes). The frame never grows past 1000×1500 to make room.
5. **All three sizes, every time:** 1000×1250 (LinkedIn), 1300×1080 (X), 1080×1920 (story).
6. **Agree before building** (Juan, 2026-10-26): the type first; then the design + content brief; then 2–3 variants of one slide for him to pick; then the LinkedIn size alone; X and story only after he OKs its screenshot. Never skip a checkpoint.
7. **Neither dense nor empty** (Juan, 2026-10-26). Packed slides were "overly dense"; a text-only slide with a box mid-slide and empty space below had "too many open spaces". One idea per slide within the word budgets (`references/style.md` → Density), and the slide fills down to its footer: a point slide is text on top plus a visual filling the lower part; infographic cards spread between title and footer. Fill with a bigger visual or wider spacing, never with extra words.
8. **Never touch his originals.** Pages "JCG" and "Carousel" and the components on "🧩 Bloques JCG" are read-only. Build only on a new page.
9. This skill writes to Figma, screenshots and exported slides in the session scratchpad, Juan's picks appended to `references/taste.md`, and the Media field of the piece's Notion row(s) (step 8). Nothing else in Notion (never Status), no other repo files, no commits.
10. **Not done until the slides are on the Notion row** (2026-12-07: a LinkedIn carousel went out as a text post because the slides lived only in Figma and Media was empty; the scheduler now refuses such rows and marks them Failed). Step 8 is part of the job, not a follow-up.

## Before the first Figma call

1. Load the Figma tools: `ToolSearch` query `use_figma get_screenshot get_figma_skill create_session upload_assets`, max_results 8.
2. Read `skill://figma/figma-use/SKILL.md` and `skill://figma/figma-generate-design/SKILL.md` with `get_figma_skill`, and follow them.
3. `create_session` (when the tool exists) with fileKey `U2HIUwTWDYWL7EwSKCDpLd`; pass its `sessionId` on every Figma call.
4. Every `use_figma` call: that fileKey; `skillNames: "resource:figma-use,resource:figma-generate-design"`; switch page once with `await figma.setCurrentPageAsync(page)`; return only IDs and small evidence (under 48 KB). `createImageAsync` is not available.
5. Read `references/blocks.md` (block IDs, layer names, fonts) and `references/figma-recipes.md` (tested code) before writing any script.

## The steps

### 1. Read the input
A post or draft of Juan's: use it. A topic only: ask him for his text (a post, an article or a few bullets) and stop. Never draft the key points for him (Juan writes his content, 2026-11-26). Put his sentences on the slides: cut and shorten, add nothing. Take numbers and claims only from what Juan gave you, in the currency he used ($ stays $, € stays €; never convert).

### 2. Suggest the type — checkpoint
- **Carousel:** several separate points, or a story in steps.
- **Single image:** one idea — one number, one comparison, one quote.
- **Infographic:** a framework read in one look — hub, decision tree or mind map.

Ask, e.g.: **"Do you want this as a carousel?"** I'd go carousel: the post has five separate tips, one per slide.
For an infographic, name the layout in the question ("an infographic laid out as a decision tree"). Wait for his answer.

### 3. Design + content brief — checkpoint
Agree the look and the words before anything is built. One chat block; per slide (or infographic group) one line for the look — slide kind, background (dark / grey / purple), the visual (chart, screenshot to paste, big number, quote box, none) — then the exact text:

**Carrusel · 5 diapositivas · primero LinkedIn, luego X y story**
- **Portada** · oscura (estrellas) · sin imagen
  «el secreto del aov»
  que **no conocías**
- **Punto 1** · gris · captura que pegas tú, abajo
  Audiencias Amplias
  Segmentar por intereses **está comiendo tu margen**.
- **Punto 2** · gris · gráfico de barras abajo: €60.000 → €100.000 …
- **Insight** · oscura · caja de cita: «El creativo es tu verdadero targeting»
- **Cierre** · morada · reacciones
  Si te ha gustado este post,
  **¡dale a me gusta y compártelo!**

- Plain words; no layer names or IDs. Cover: dark by default; purple when the headline leads with a number or a list ("10 estrategias…"). Every point gets a visual (chart, picture or big number); text only when Juan asks for it.
- Fit happens here, never in Figma (budgets in `references/style.md` → Density): a point ≤ 25 words in ≤ 2 short paragraphs; a single image = one headline, one visual, at most one short line; an infographic = reference-level information (Juan, 2026-10-28: the thin five-card tree was "not a huge fan"): title ≤ 5 words, a subtitle, a one-line explanation under every question card, per branch a "Possible causes" and a "What you can do" list (3–5 items, ≤ ~26 characters each), and a closing check (relaunch → question → NO/YES outcomes). Layout and sizes: `references/layouts.md` → Dense decision tree. More than that → split into another slide, cut, or propose a carousel. Prefer cutting words.
- **Translate the frame into phone screens before building.** 1000×1500 is about 1.5 screens of scrolling; anything taller is three screens and gets rejected (a 1000×2800 version was, 2026-10-29: *"It should be the same size that I showed you in the examples"*). If the words don't fit 1000×1500, the text shrinks (floor 18), the frame doesn't grow.
- Mark bold with `**…**` (one phrase per paragraph). Show every big line's break (cover, quote, closing, box) as a real line break (layouts → Big text); `\n` appears only in the Figma code. Say what the X version drops.

Then ask **"Shall I build it like this?"** with one recommendation sentence. Nothing is built until he says yes. Any change he asks for: show the updated brief and wait for a yes again.

### 4. Variants to pick from — checkpoint
Juan, 2026-10-26: "Keep doing this, I feel it's very useful so you understand my taste."
1. Read `references/taste.md`. Bias the variants toward what he picked before; don't offer again what he rejected.
2. New page for the piece (recipe 2). Build 2–3 **visibly different** versions of ONE representative slide at LinkedIn size, labelled A, B, C (recipe 12): for a carousel a point slide; for an infographic or single image the whole thing. Same words in each; vary the look (visual, layout, accent).
3. Audit them (recipe 9 with `ONLY`), screenshot them side by side (recipe 12) and show Juan: **"Which one should I build the rest like?"** plus one recommendation sentence. Each option is one short sentence ("A: text on top, chart filling the bottom.").
4. Append his pick and his rejections, with his reasons in his words, to `references/taste.md`. Then build the full piece in that direction.

Skip the variants only when `taste.md` already covers this exact kind of slide and Juan says to go straight to building.

### 5. Build in Figma — LinkedIn first
1. On the piece's page (recipe 2 if you skipped the variants), the LinkedIn row only (recipe 3, `SIZES = ['4x5']`, under the variants), frames named `<n>-<kind>`; Archimoto outlines (recipe 5); blocks and text at the positions and gaps in `references/layouts.md` (recipes 4–8). Pictures: a file from Juan → upload it (recipe 7); none → leave "Pega aquí la imagen".
2. Check it (step 6, `SIZES_EXPECTED = 1`), screenshot the row (step 7) and show it to Juan: **"Does the LinkedIn version look right?"** plus one recommendation sentence. Fix what he asks and show it again.
3. Only after his OK: the X and story rows (recipe 3, `SIZES = ['x', 'story']`), same words, positions per size; then check everything again (`SIZES_EXPECTED = 3`).

### 6. Check it
1. Run the QA audit (recipe 9). It checks density (words, paragraphs, body size, gaps), the empty strip above the footer, how much purple, the old look, position, colours, a word alone on the last line of big text, and lone bullets. Fix every issue by cutting, moving or growing the visual, never by shrinking type (fixes under the recipe); only a picture placeholder left on purpose may stay.
2. Screenshot every frame inline (recipe 10) and look. Fix overlaps, badly split phrases, cramped spots, empty bands, wrong footer colour, numerals off their title line.
3. After fixes: one more audit and one more screenshot pass. Stop when both are clean.

### 7. Hand off
Screenshot each row with `get_screenshot` (the row's section, maxDimension 2400) and download it into the session scratchpad. Then tell Juan, in a few plain lines: the Figma link to the page, the screenshot file paths, which slides still need a picture, and anything you cut for X. Ask nothing unless something needs his decision. A slide still waiting for his picture can't be exported yet: say so, and run step 8 once he has pasted it.

### 8. Attach the slides to the Notion row — required
The job counts as done only when the final slides sit in the piece's Notion row, in slide order. Recipe: `references/notion-media.md`.
1. **Find the row(s).** The Content row Juan named, or the one whose Title matches the piece. A piece often has one row per platform (a LinkedIn row and an Instagram row): attach to each. No row, or more than one candidate: ask **"Which Notion post should the slides go on?"** and wait.
2. **Pick the right version.** If the page holds an older and a newer version of the design, export the one Juan approved last, and name it in the hand-back ("the second version, under the first one"). Never guess between two.
3. **Export** each slide of the row's size with `download_assets` as PNG: LinkedIn and Instagram rows get the 4x5 row at scale 1.08 (1000×1250 → 1080×1350); X rows the X row at scale 1; story rows the story row at scale 1. Check every file's pixel size before uploading.
4. **Upload and attach in one go** (upload slots expire after about 10 minutes): one upload per slide, then set the row's Media to all of them in slide order. The same uploads can go on several rows.
5. **Check it:** fetch the row and confirm Media lists every slide, in order. Leave Status alone.
6. Tell Juan in one line: "The 8 slides are on the LinkedIn and Instagram posts in Notion."

## Archimoto (numerals and cover phrases)

Figma scripts can't load the Archimoto font, so its words become vector shapes. The script needs `fonttools` (`pip install fonttools`). From the repo root:
`python .claude/skills/figma-post/scripts/archimoto_svg.py --weight bold --size 120 --color "#B084D3" -- "el secreto del aov"`
prints one SVG; insert it with the async helpers `placeSvg` / `swapNumeral` in the recipes (they also link its colour to the JCG paint style). Options go first and `--` goes last, right before the text. The letters are shapes, not text: Juan can retype them in Figma desktop if needed. No kerning is applied: if a letter pair looks loose on the screenshot, re-run with `--tracking -2` (before `--`) and compare.

## When things go wrong

- A `use_figma` error: obey `safeToRetryWithoutCanvasRead`. If false, read the frame, clear it (recipe 11) and redo only that frame.
- A block looks wrong or doesn't fit: don't edit the blocks page. Build that piece from plain shapes in his colours and tell Juan.
- Juan asks for changes later: edit the same page in place. A full rebuild goes on a new page.

## References

- `references/taste.md` — Juan's picks and rejections, dated, with his reasons. Read before proposing variants; append after each pick.
- `references/style.md` — colours (purple as an accent), fonts, type sizes, readability floor, density (budgets, gaps, no empty strip), grid per size, footer, the words.
- `references/layouts.md` — every slide kind, single-image pattern and infographic layout, with positions, gaps and word budgets per size.
- `references/figma-recipes.md` — tested `use_figma` code: page, rows, blocks, bold text, Archimoto, chart, pictures, infographic parts, QA, screenshots, fixes, variants.
- `references/notion-media.md` — export the slides from Figma and attach them to the Notion row's Media (step 8).
- `references/blocks.md` — the building-blocks page: component IDs (new infographic look and the old one not to use), layer names, fonts, measured grids.
- `references/img/` — Juan's three infographic references (structure only, never their colours).
- Design spec: `docs/superpowers/specs/2026-10-26-figma-post-design-skill-design.md`.
