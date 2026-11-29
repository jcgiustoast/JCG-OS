"""A plain after-checkout offer card, used as the proof picture in the edited clip.

White card, dark grey text, one rounded purple button. No logo, brand or numbers.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .edl import LAYOUT, PrepError
from .title import FONT as TITLE_FONT

BODY_FONT = TITLE_FONT.with_name("archivo-medium.ttf")
WIDTH = 880
PAD = 64
PURPLE = LAYOUT["badge"]["purple"]
INK = (51, 51, 56)
TITLE_SIZE, BODY_SIZE, BUTTON_SIZE = 84, 40, 40
BUTTON_H = 104


def _wrap(text: str, font: ImageFont.FreeTypeFont, limit: int) -> list[str]:
    lines, cur = [], ""
    for w in text.split():
        trial = f"{cur} {w}".strip()
        if cur and font.getlength(trial) > limit:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    return lines + [cur] if cur else lines


def make_offer_mock(out: Path, title: str, lines: list[str], button: str, underline_line: int) -> dict:
    if not 0 <= underline_line < len(lines):
        raise PrepError(f"--underline {underline_line} is out of range: there are {len(lines)} lines.")
    tf = ImageFont.truetype(str(TITLE_FONT), TITLE_SIZE)
    bf = ImageFont.truetype(str(BODY_FONT), BODY_SIZE)
    btf = ImageFont.truetype(str(BODY_FONT), BUTTON_SIZE)
    limit = WIDTH - 2 * PAD
    title_lines = _wrap(title, tf, limit)
    for i, ln in enumerate(lines):
        if bf.getlength(ln) > limit:
            raise PrepError(f"line {i + 1} is too long for the card — shorten it")
    if btf.getlength(button) + 2 * 56 > limit:
        raise PrepError("the button text is too long for the card — shorten it")
    body_h = round(BODY_SIZE * 1.5)
    h = PAD + len(title_lines) * round(TITLE_SIZE * 1.1) + 36 + len(lines) * body_h + 56 + BUTTON_H + PAD
    if h > WIDTH:
        raise PrepError("The offer card is too tall â€” shorten the text.")
    img = Image.new("RGB", (WIDTH, h), "white")
    d = ImageDraw.Draw(img)
    y = PAD
    for ln in title_lines:
        d.text((PAD, y), ln, font=tf, fill=INK)
        y += round(TITLE_SIZE * 1.1)
    y += 36
    box = {"x": PAD, "y": 0, "w": 0}
    for i, ln in enumerate(lines):
        d.text((PAD, y), ln, font=bf, fill=INK, anchor="la")
        if i == underline_line:
            base = y + bf.getmetrics()[0]
            box = {"x": PAD, "y": base + 8, "w": round(bf.getlength(ln))}
        y += body_h
    y += 56
    bw = round(btf.getlength(button)) + 2 * 56
    d.rounded_rectangle((PAD, y, PAD + bw, y + BUTTON_H), radius=BUTTON_H // 2, fill=PURPLE)
    d.text((PAD + bw / 2, y + BUTTON_H / 2), button, font=btf, fill="white", anchor="mm")
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    return box


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="proof")
    p.add_argument("job", type=Path)
    p.add_argument("--title", required=True)
    p.add_argument("--line", action="append", required=True, dest="lines")
    p.add_argument("--button", required=True)
    p.add_argument("--underline", type=int, default=0)
    a = p.parse_args(argv)
    try:
        box = make_offer_mock(a.job / "pictures" / "proof.png", a.title, a.lines, a.button, a.underline)
    except PrepError as e:
        print(e, file=sys.stderr)
        return 2
    print(json.dumps(box))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
