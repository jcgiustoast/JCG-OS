"""The edited clip's screens: key words, text-only, proof and chart screens, captions in 2–3 word groups.

screens.json is hand-edited. Everything on a screen is checked against the words Juan says there.
"""
from __future__ import annotations

import json
import re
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
GROUPS = CLIP["groups"]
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
        elif show == "chart":
            _check_chart(n, s)
        else:
            raise PrepError(f"Screen {n}: “show” must be “text”, “proof” or “chart”, not {show!r}.")
    return {"key": key, "screens": screens}


SHAPES = ("climb", "spike", "swing", "drop")
MAX_ITEMS = 5


def _text(v) -> bool:
    return isinstance(v, str) and bool(v.strip())


def _check_chart(n: int, s: dict) -> None:
    """A chart screen: a title, and a line (shape), bars (label + value) or a list (short lines)."""
    if not _text(s.get("title")):
        raise PrepError(f"Screen {n}: a chart needs a title.")
    c = s.get("chart")
    if not isinstance(c, dict):
        raise PrepError(f"Screen {n}: “chart” must say what to draw, e.g. {{\"kind\": \"list\", \"items\": [...]}}.")
    kind = c.get("kind")
    if kind == "line":
        if c.get("shape") not in SHAPES:
            raise PrepError(f"Screen {n}: a line chart's shape must be one of {', '.join(SHAPES)}, not {c.get('shape')!r}.")
        labels = c.get("labels", {})
        if not isinstance(labels, dict) or any(k not in ("target", "end") or not _text(v) for k, v in labels.items()):
            raise PrepError(f"Screen {n}: a line chart's labels can only be “target” and “end”, each some words.")
        return
    if kind not in ("bars", "list"):
        raise PrepError(f"Screen {n}: a chart's kind must be line, bars or list, not {kind!r}.")
    items = c.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_ITEMS:
        raise PrepError(f"Screen {n}: a {kind} chart needs 1 to {MAX_ITEMS} items.")
    for item in items:
        if kind == "list":
            if not _text(item):
                raise PrepError(f"Screen {n}: a list item is empty.")
            continue
        if not isinstance(item, dict) or not _text(item.get("label")):
            raise PrepError(f"Screen {n}: every bar needs a label.")
        if not _num(item.get("value")) or item["value"] <= 0:
            raise PrepError(f"Screen {n}: the bar “{item['label']}” needs a value above 0.")


NUMBER = re.compile(r"\d+(?:[.,]\d+)?")


def _chart_texts(s: dict) -> list[str]:
    """Every piece of text a chart screen shows."""
    c = s["chart"]
    texts = [s["title"]] + list(c.get("labels", {}).values())
    if c["kind"] == "bars":
        texts += [i["label"] for i in c["items"]]
    elif c["kind"] == "list":
        texts += list(c["items"])
    return texts


def _tokens(text: str) -> list[str]:
    """Comparable tokens: hyphens split words; case, punctuation and apostrophes gone; "%" is "percent"."""
    text = text.replace("%", " percent ").replace("-", " ").replace("–", " ")
    return [k for k in (_key(t) for t in text.split()) if k]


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
        extra = {}
        if s["show"] == "chart":
            spoken_nums = {m for t, i in stream if a[0] <= i <= last for m in NUMBER.findall(t)}
            for text in _chart_texts(s):
                for num in NUMBER.findall(text):
                    if num not in spoken_nums:
                        raise PrepError(
                            f"Screen {n}: Juan doesn't say “{num}” there (between “{s['from']}” and “{s['to']}”) "
                            "— a chart only shows numbers he says."
                        )
            extra["chart"] = _timed_chart(s["chart"], stream, times, a[0], last, out_start)
        placed.append({**s, **extra, "outStart": round(out_start, 3), "outEnd": round(out_end, 3)})
    return placed


def _timed_chart(chart: dict, stream, times, first: int, last: int, out_start: float) -> dict:
    """The chart for the edit list: each bar / list item gets `at`, seconds into the screen when it
    appears — when Juan says it inside the stretch, else one after another after the first draw."""
    if chart["kind"] == "line":
        return dict(chart)
    ch = CLIP["chart"]
    items = []
    for i, item in enumerate(chart["items"]):
        said = item["label"] if chart["kind"] == "bars" else item
        hit = _find(stream, said, first)
        if hit is not None and hit[1] <= last:
            at = max(0.0, times[hit[0]][0] - out_start)
        else:
            at = ch["drawSeconds"] / 2 + i * ch["stagger"]
        timed = {"label": item["label"], "value": item["value"]} if chart["kind"] == "bars" else {"text": item}
        items.append({**timed, "at": round(at, 3)})
    return {"kind": chart["kind"], "items": items}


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


def caption_units(kept, times, key_phrases, fixes_fn, text_spans, breaks=()) -> list[dict]:
    """Captions in the order they appear: each key phrase alone (big), every other word in groups of
    2–3 that fit one line. A group ends after , . ? !, at a pause, before a key phrase and at every
    time in `breaks` (screen edges); it shows from its first word until the next unit starts."""
    stream = _stream(kept, fixes_fn)
    starts: dict[int, tuple[int, str]] = {}  # first word -> (last word, display text)
    after = 0
    for phrase in key_phrases:
        hit = _find(stream, phrase, after)
        if hit is None:
            raise PrepError(f"Key phrase “{phrase}” isn't in the words kept (in order).")
        starts[hit[0]] = (hit[1], phrase)
        after = hit[1] + 1
    cuts = sorted(set(breaks) | {t for span in text_spans for t in span})
    font = ImageFont.truetype(str(SMALL_FONT), CLIP["small"]["fontSize"])
    raw: list[dict] = []
    group: list[tuple[str, int]] = []  # (shown text, word index)

    def glued(t: str) -> bool:
        """Whisper's lone "%" and "-purchase" belong to the word before: "15%", "post-purchase"."""
        return t == "%" or t.startswith("-")

    def shown(entries) -> str:
        return "".join(t if glued(t) or k == 0 else " " + t for k, (t, _) in enumerate(entries))

    def close() -> None:
        if group:
            raw.append({
                "text": shown(group), "key": False, "fontSize": CLIP["small"]["fontSize"],
                "outStart": times[group[0][1]][0], "_end": times[group[-1][1]][1],
            })
            group.clear()

    def starts_anew(i: int, text: str) -> bool:
        """Word i can't join the group: full, too wide, after a pause, or across a screen's edge."""
        prev = group[-1][1]
        trial = shown(group + [(text, i)])
        return (
            len([t for t, _ in group if not glued(t)]) >= GROUPS["maxWords"]
            or font.getlength(trial) * KEY["slack"] > KEY["maxWidth"]
            or times[i][0] - times[prev][1] > GROUPS["gap"]
            or any(times[prev][0] < b <= times[i][0] for b in cuts)
        )

    i = 0
    while i < len(kept):
        if i in starts:
            close()
            last, text = starts[i]
            raw.append({"text": text, "key": True, "fontSize": fit_key(text), "outStart": times[i][0], "_end": times[last][1]})
            i = last + 1
            continue
        said = fixes_fn(kept[i].text)
        text = _clean(said)
        if text and said.strip().startswith("-") and text != "%":
            text = "-" + text
        if text and glued(text):
            if group:
                group.append((text, i))
            elif raw:
                raw[-1]["text"] += text
                raw[-1]["_end"] = times[i][1]
        elif text:
            if group and starts_anew(i, text):
                close()
            group.append((text, i))
        if text and said.rstrip("\"')”’").endswith((",", ".", "?", "!")):
            close()
        i += 1
    close()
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
