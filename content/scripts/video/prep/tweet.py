"""A drawn tweet card for the long video: white card, name, handle, text. No avatar, logo or counts."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .edl import PrepError
from .title import FONT as TITLE_FONT

BODY_FONT = TITLE_FONT.with_name("archivo-medium.ttf")
_BOLD = TITLE_FONT.with_name("archivo-bold.ttf")
NAME_FONT = _BOLD if _BOLD.exists() else TITLE_FONT
WIDTH = 1100
PAD = 56
NAME_SIZE, HANDLE_SIZE, BODY_SIZE = 44, 34, 44
LINE_H = round(BODY_SIZE * 1.4)
INK = (20, 20, 22)
GREY = (110, 110, 120)


def _wrap(text: str, font: ImageFont.FreeTypeFont, limit: int) -> list[tuple[str, int, int]]:
    """Lines as (text, start offset, end offset) into the whitespace-normalised text."""
    lines: list[tuple[str, int, int]] = []
    cur, cur_start, pos = "", 0, 0
    for w in text.split():
        start = pos
        pos += len(w) + 1
        trial = f"{cur} {w}" if cur else w
        if cur and font.getlength(trial) > limit:
            lines.append((cur, cur_start, start - 1))
            cur, cur_start = w, start
        else:
            if not cur:
                cur_start = start
            cur = trial
    if cur:
        lines.append((cur, cur_start, pos - 1))
    return lines


def make_tweet_card(out: Path, name: str, handle: str, text: str, key_line: str) -> dict:
    flat = " ".join(text.split())
    key = " ".join(key_line.split())
    m = re.search(rf"(?<!\w){re.escape(key)}(?!\w)", flat, re.I) if key else None
    at = m.start() if m else -1
    if at < 0:
        raise PrepError(f"the key line “{key_line}” is not in the tweet text")
    end = at + len(key)
    bf = ImageFont.truetype(str(BODY_FONT), BODY_SIZE)
    nf = ImageFont.truetype(str(NAME_FONT), NAME_SIZE)
    hf = ImageFont.truetype(str(BODY_FONT), HANDLE_SIZE)
    limit = WIDTH - 2 * PAD
    lines = _wrap(flat, bf, limit)
    top = PAD + NAME_SIZE + 10 + HANDLE_SIZE + 40
    h = top + len(lines) * LINE_H + PAD
    img = Image.new("RGB", (WIDTH, h), "white")
    d = ImageDraw.Draw(img)
    d.text((PAD, PAD), name, font=nf, fill=INK)
    d.text((PAD, PAD + NAME_SIZE + 10), handle, font=hf, fill=GREY)
    hit = []
    for i, (ln, a, b) in enumerate(lines):
        d.text((PAD, top + i * LINE_H), ln, font=bf, fill=INK)
        if a < end and b > at:
            hit.append(i)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    return {"x": PAD - 12, "y": top + hit[0] * LINE_H, "w": limit + 24, "h": (hit[-1] - hit[0] + 1) * LINE_H}


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="tweet")
    p.add_argument("job", type=Path)
    p.add_argument("--name", required=True)
    p.add_argument("--handle", required=True)
    p.add_argument("--text", required=True)
    p.add_argument("--key", required=True)
    p.add_argument("--out", default="tweet-1.png")
    p.add_argument("--force", action="store_true", help="replace a picture that is already there")
    a = p.parse_args(argv)
    out = a.job / "pictures" / a.out
    if out.exists() and not a.force:
        print(f"pictures/{a.out} is already there — pick another --out name, or add --force to replace it",
              file=sys.stderr)
        return 2
    try:
        box = make_tweet_card(out, a.name, a.handle, a.text, a.key)
    except PrepError as e:
        print(e, file=sys.stderr)
        return 2
    print(json.dumps(box))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
