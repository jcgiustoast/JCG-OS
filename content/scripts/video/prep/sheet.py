"""Approval sheet for the long video: one still per moment, 3 across, "mm:ss — what it says" under each."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT = Path(__file__).resolve().parents[2] / "visual" / "assets" / "fonts" / "archivo-medium.ttf"
COLS = 3
PER_PAGE = 9
TILE_W, TILE_H = 640, 360  # a 1920x1080 still at a third
LABEL_H = 64
PAD = 24
FONT_SIZE = 26
BG = (20, 20, 22)  # #141416
INK = (255, 255, 255)


def _fit(text: str, font: ImageFont.FreeTypeFont, limit: int) -> str:
    if font.getlength(text) <= limit:
        return text
    while text and font.getlength(text + "…") > limit:
        text = text[:-1]
    return text.rstrip() + "…"


def contact_sheet(stills: list[Path], labels: list[str], out: Path) -> list[Path]:
    """Tile the stills into out/sheet-1.png, sheet-2.png, ... (at most 9 per page). Old pages are removed."""
    if len(stills) != len(labels):
        raise ValueError("one label per still")
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("sheet-*.png"):
        old.unlink()
    font = ImageFont.truetype(str(FONT), FONT_SIZE)
    cell_w, cell_h = TILE_W + PAD, TILE_H + LABEL_H + PAD
    pages = []
    for p, first in enumerate(range(0, len(stills), PER_PAGE), start=1):
        chunk = list(zip(stills[first:first + PER_PAGE], labels[first:first + PER_PAGE]))
        rows = (len(chunk) + COLS - 1) // COLS
        page = Image.new("RGB", (COLS * cell_w, rows * cell_h), BG)
        draw = ImageDraw.Draw(page)
        for i, (still, label) in enumerate(chunk):
            x = (i % COLS) * cell_w + PAD // 2
            y = (i // COLS) * cell_h + PAD // 2
            with Image.open(still) as im:
                page.paste(im.convert("RGB").resize((TILE_W, TILE_H), Image.LANCZOS), (x, y))
            draw.text((x, y + TILE_H + 14), _fit(label, font, TILE_W), font=font, fill=INK)
        path = out / f"sheet-{p}.png"
        page.save(path)
        pages.append(path)
    return pages
