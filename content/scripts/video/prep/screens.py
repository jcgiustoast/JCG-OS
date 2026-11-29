"""The edited clip's screens: key words, text-only and proof screens, one-word captions.

screens.json is hand-edited. Everything on a screen is checked against the words Juan says there.
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import ImageFont

from .captions import _clean
from .edl import CAPTION_BRIDGE, LAYOUT, PrepError
from .media import image_size
from .pictures import _key
from .title import FONT
from .words import Word

CLIP = LAYOUT["clip"]
KEY = CLIP["key"]
TEXT = CLIP["text"]
FILE = "screens.json"
SMALL_FONT = FONT.parent / "archivo-medium.ttf"


def write_stub(job: Path) -> bool:
    """Write the empty screens list. Never overwrites."""
    path = Path(job) / FILE
    if path.exists():
        return False
    path.write_text(json.dumps({"key": [], "screens": []}, indent=2) + "\n", encoding="utf-8")
    return True


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def load_screens(job: Path) -> dict:
    path = Path(job) / FILE
    if not path.exists():
        raise PrepError(f"There is no {FILE} yet.")
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as e:
        raise PrepError(f"{FILE} is not valid JSON ({e}). Check commas and quotes.") from e
    if not isinstance(data, dict) or not isinstance(data.get("key", []), list) or not isinstance(data.get("screens", []), list):
        raise PrepError(f'{FILE} must look like {{"key": [...], "screens": [...]}}.')
    key = [str(k).strip() for k in data.get("key", [])]
    if any(not k for k in key):
        raise PrepError(f"{FILE}: a key phrase is empty.")
    screens = data.get("screens", [])
    for n, s in enumerate(screens, start=1):
        if not isinstance(s, dict):
            raise PrepError(f"Screen {n} is not an object.")
        if not str(s.get("from", "")).strip() or not str(s.get("to", "")).strip():
            raise PrepError(f"Screen {n} needs “from” and “to” words.")
        show = s.get("show")
        if show == "text":
            if not str(s.get("big", "")).strip():
                raise PrepError(f"Screen {n}: a text screen needs a big line.")
            if not isinstance(s.get("small"), list):
                raise PrepError(f"Screen {n}: “small” must be a list (it can be empty).")
        elif show == "proof":
            pic = Path(job) / "pictures" / str(s.get("picture", ""))
            if not s.get("picture") or not pic.is_file():
                raise PrepError(f"Screen {n}: the picture {s.get('picture')!r} is not in the pictures folder.")
            u = s.get("underline")
            if not isinstance(u, dict) or not all(_num(u.get(k)) for k in ("x", "y", "w")):
                raise PrepError(f"Screen {n}: the underline needs numbers x, y and w.")
            w, h = image_size(pic)
            if u["x"] < 0 or u["y"] < 0 or u["w"] <= 0 or u["x"] + u["w"] > w or u["y"] >= h:
                raise PrepError(f"Screen {n}: the underline sits outside the {w}x{h} picture.")
        else:
            raise PrepError(f"Screen {n}: “show” must be “text” or “proof”, not {show!r}.")
    return {"key": key, "screens": screens}


def _tokens(text: str) -> list[str]:
    """Comparable tokens: hyphens split words; case, punctuation and apostrophes gone."""
    return [k for k in (_key(t) for t in text.replace("-", " ").replace("–", " ").split()) if k]


def _stream(words: list[Word], fixes_fn=lambda t: t) -> list[tuple[str, int]]:
    out = []
    for i, w in enumerate(words):
        for t in _tokens(fixes_fn(w.text)):
            out.append((t, i))
    return out


def _find(stream: list[tuple[str, int]], phrase: str, after: int = 0) -> tuple[int, int] | None:
    """(first, last) word index of the phrase in the token stream, from word `after`."""
    want = _tokens(phrase)
    if not want:
        return None
    toks = [t for t, _ in stream]
    for pos in range(len(stream) - len(want) + 1):
        if stream[pos][1] >= after and toks[pos : pos + len(want)] == want:
            return stream[pos][1], stream[pos + len(want) - 1][1]
    return None


def place_screens(
    kept: list[Word], times: list[tuple[float, float]], screens: dict, duration: float, fixes_fn=lambda t: t
) -> list[dict]:
    stream = _stream(kept, fixes_fn)
    placed: list[dict] = []
    after = 0
    for n, s in enumerate(screens["screens"], start=1):
        a = _find(stream, s["from"], after)
        if a is None and after > 0 and _find(stream, s["from"]) is not None:
            raise PrepError(f"Screens {n - 1} and {n} overlap or are out of order — screens must follow the order Juan speaks.")
        if a is None:
            raise PrepError(f"Screen {n}: I didn't hear “{s['from']}”")
        b = _find(stream, s["to"], a[0])
        if b is None:
            raise PrepError(f"Screen {n}: I didn't hear “{s['to']}” after “{s['from']}”")
        last = b[1]
        after = last + 1
        out_start = times[a[0]][0]
        out_end = times[last + 1][0] if last + 1 < len(kept) else duration
        if placed and out_start < placed[-1]["outEnd"] - 1e-6:
            raise PrepError(f"Screens {n - 1} and {n} overlap — move one of them.")
        if s["show"] == "text":
            spoken = [t for t, i in stream if a[0] <= i <= last]
            pos = 0
            for word in _tokens(" ".join(s["small"]) + " " + s["big"]):
                while pos < len(spoken) and spoken[pos] != word:
                    pos += 1
                if pos >= len(spoken):
                    raise PrepError(
                        f"Screen {n}: Juan doesn't say “{word}” there (in order, between “{s['from']}” and “{s['to']}”)."
                    )
                pos += 1
        placed.append({**s, "outStart": round(out_start, 3), "outEnd": round(out_end, 3)})
    return placed


def fit_key(text: str) -> int:
    limit = KEY["maxWidth"]
    for size in KEY["sizes"]:
        font = ImageFont.truetype(str(FONT), size)
        if font.getlength(text) * KEY["slack"] <= limit:
            return size
    raise PrepError(f"the key words “{text}” are too long to show big — shorten them")


def _wrap(words: list[str], font: ImageFont.FreeTypeFont) -> list[str] | None:
    limit = KEY["maxWidth"]
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}" if cur else w
        if font.getlength(trial) * KEY["slack"] <= limit:
            cur = trial
        elif cur:
            lines.append(cur)
            cur = w
            if font.getlength(cur) * KEY["slack"] > limit:
                return None
        else:
            return None
    lines.append(cur)
    return lines if len(lines) <= TEXT["maxLines"] else None


def fit_text_screen(small: list[str], big: str) -> dict:
    if len(small) > 2:
        raise PrepError(f"the text screen starting “{small[0]}” has too many small lines (at most 2)")
    small_font = ImageFont.truetype(str(SMALL_FONT), TEXT["smallSize"])
    for line in small:
        if small_font.getlength(line) * KEY["slack"] > KEY["maxWidth"]:
            raise PrepError(f"the small line “{line}” doesn't fit — shorten it")
    words = big.split()
    for size in TEXT["bigSizes"]:
        lines = _wrap(words, ImageFont.truetype(str(FONT), size)) if words else None
        if lines:
            return {
                "small": list(small),
                "smallSize": TEXT["smallSize"],
                "big": lines,
                "bigSize": size,
                "lineHeight": TEXT["lineHeight"],
            }
    raise PrepError("the big line doesn't fit — shorten it")


def caption_units(kept, times, key_phrases, fixes_fn, text_spans) -> list[dict]:
    stream = _stream(kept, fixes_fn)
    starts: dict[int, tuple[int, str]] = {}  # first word -> (last word, display text)
    after = 0
    for phrase in key_phrases:
        hit = _find(stream, phrase, after)
        if hit is None:
            raise PrepError(f"Key phrase “{phrase}” isn't in the words kept (in order).")
        starts[hit[0]] = (hit[1], phrase)
        after = hit[1] + 1
    raw: list[dict] = []
    i = 0
    while i < len(kept):
        if i in starts:
            last, text = starts[i]
            raw.append({"text": text, "key": True, "fontSize": fit_key(text), "outStart": times[i][0], "_end": times[last][1]})
            i = last + 1
            continue
        text = _clean(fixes_fn(kept[i].text))
        if text:
            raw.append(
                {"text": text, "key": False, "fontSize": CLIP["small"]["fontSize"], "outStart": times[i][0], "_end": times[i][1]}
            )
        i += 1
    raw = [u for u in raw if not any(a <= u["outStart"] < b for a, b in text_spans)]
    for k, u in enumerate(raw):
        end = u.pop("_end")
        nxt = raw[k + 1]["outStart"] if k + 1 < len(raw) else None
        out_end = nxt if nxt is not None and nxt - end <= CAPTION_BRIDGE else end
        later = [a for a, _ in text_spans if a >= u["outStart"]]
        if later:
            out_end = min(out_end, min(later))
        u["outEnd"] = round(out_end, 3)
        u["outStart"] = round(u["outStart"], 3)
    return raw
