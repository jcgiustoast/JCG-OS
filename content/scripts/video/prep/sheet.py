"""Approval sheet for the long video: one still per moment, 3 across, "mm:ss — what it says" under each.

Labels are wrapped onto as many lines as they need (never cut short); a row grows to its tallest label."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT = Path(__file__).resolve().parents[2] / "visual" / "assets" / "fonts" / "archivo-medium.ttf"
COLS = 3
PER_PAGE = 9
TILE_W, TILE_H = 640, 360  # a 1920x1080 still at a third
PAD = 24
LABEL_GAP = 14  # still -> first label line
FONT_SIZE = 26
LINE_H = 36
BG = (20, 20, 22)  # #141416
INK = (255, 255, 255)


def wrap_label(text: str, font: ImageFont.FreeTypeFont, limit: int) -> list[str]:
    """Greedy word wrap to `limit` px. Every word kept; a word wider than the limit is split by letters."""
    lines: list[str] = []
    cur = ""
    for word in text.split():
        trial = f"{cur} {word}" if cur else word
        if font.getlength(trial) <= limit:
            cur = trial
            continue
        if cur:
            lines.append(cur)
        cur = ""
        while font.getlength(word) > limit:  # a single over-long word: break it
            cut = len(word)
            while cut > 1 and font.getlength(word[:cut]) > limit:
                cut -= 1
            lines.append(word[:cut])
            word = word[cut:]
        cur = word
    if cur:
        lines.append(cur)
    return lines or [""]


def contact_sheet(stills: list[Path], labels: list[str], out: Path,
                  tile: tuple[int, int] = (TILE_W, TILE_H)) -> list[Path]:
    """Tile the stills into out/sheet-1.png, sheet-2.png, ... (at most 9 per page). Old pages are removed.
    `tile` is each still's size on the sheet: (360, 640) for the vertical shorts."""
    tile_w, tile_h = tile
    if len(stills) != len(labels):
        raise ValueError("one label per still")
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("sheet-*.png"):
        old.unlink()
    font = ImageFont.truetype(str(FONT), FONT_SIZE)
    cell_w = tile_w + PAD
    pages = []
    for p, first in enumerate(range(0, len(stills), PER_PAGE), start=1):
        chunk = [(s, wrap_label(lb, font, tile_w))
                 for s, lb in zip(stills[first:first + PER_PAGE], labels[first:first + PER_PAGE])]
        rows = [chunk[i:i + COLS] for i in range(0, len(chunk), COLS)]
        heights = [tile_h + LABEL_GAP + max(len(ls) for _, ls in row) * LINE_H + PAD for row in rows]
        page = Image.new("RGB", (COLS * cell_w, sum(heights)), BG)
        draw = ImageDraw.Draw(page)
        top = 0
        for row, h in zip(rows, heights):
            for c, (still, lines) in enumerate(row):
                x, y = c * cell_w + PAD // 2, top + PAD // 2
                with Image.open(still) as im:
                    page.paste(im.convert("RGB").resize((tile_w, tile_h), Image.LANCZOS), (x, y))
                for k, line in enumerate(lines):
                    draw.text((x, y + tile_h + LABEL_GAP + k * LINE_H), line, font=font, fill=INK)
            top += h
        path = out / f"sheet-{p}.png"
        page.save(path)
        pages.append(path)
    return pages
