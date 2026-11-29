"""Long video moments: the number Juan said vs the pill, and the lesson card fit."""
from __future__ import annotations

import re
from decimal import Decimal

from PIL import ImageFont

from .edl import LAYOUT, PrepError
from .title import FONT
from .words import Word

CARD = LAYOUT["long"]["card"]
SMALL_FONT = FONT.with_name("archivo-medium.ttf")
LOOK_AHEAD = 6

_UNITS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13,
    "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
}
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70,
         "eighty": 80, "ninety": 90}
_SCALES = {"thousand": 10**3, "million": 10**6, "billion": 10**9}
_SUFFIX = {"k": 10**3, "m": 10**6, "b": 10**9}
_DIGITS = re.compile(r"^\$?(\d[\d,]*(?:\.\d+)?|\.\d+)(%|k|m|b|x)?$")
_PERCENT = {"percent", "%", "x", "times"}


def _clean(token: str) -> str:
    return re.sub(r"^[^\w$.]+|[^\w%]+$", "", token.lower().replace("’", "'")).strip()


def _plain(d: Decimal) -> str:
    s = format(d, "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def _digits(toks: list[str]) -> tuple[Decimal, int] | None:
    m = _DIGITS.match(toks[0])
    if not m:
        return None
    value = Decimal(m.group(1).replace(",", ""))
    used = 1
    if m.group(2) in _SUFFIX:
        value *= _SUFFIX[m.group(2)]
    elif m.group(2) is None and len(toks) > 1 and toks[1] in _SCALES:
        value *= _SCALES[toks[1]]
        used = 2
    return value, used


def _words(toks: list[str]) -> tuple[Decimal, int] | None:
    big = {"hundred", *_SCALES}
    if len(toks) > 2 and toks[0] == "half" and toks[1] == "a" and toks[2] in _SCALES:
        return Decimal("0.5") * _SCALES[toks[2]], 3
    if len(toks) > 1 and toks[0] == "a" and toks[1] in big:
        toks = ["one", *toks[1:]]
    total = current = 0
    i = 0
    seen = False
    frac = ""
    while i < len(toks):
        t = toks[i].replace("-", " ").split()
        if len(t) == 2 and t[0] in _TENS and t[1] in _UNITS and 0 < _UNITS[t[1]] < 10:
            current += _TENS[t[0]] + _UNITS[t[1]]
        elif len(t) == 1 and t[0] in _UNITS and (current % 100 == 0 or (current % 100 >= 20 and current % 10 == 0)):
            current += _UNITS[t[0]]
        elif len(t) == 1 and t[0] in _TENS and current % 100 == 0:
            current += _TENS[t[0]]
        elif len(t) == 1 and t[0] == "hundred" and seen:
            current *= 100
        elif len(t) == 1 and t[0] in _SCALES and seen:
            total += (current or 1) * _SCALES[t[0]]
            current = 0
        elif t == ["point"] and seen:
            j = i + 1
            while j < len(toks) and toks[j] in _UNITS and _UNITS[toks[j]] < 10:
                frac += str(_UNITS[toks[j]])
                j += 1
            if not frac:
                break
            i = j - 1
        elif t == ["and"] and seen and i + 1 < len(toks) and toks[i + 1] in {**_UNITS, **_TENS}:
            pass
        else:
            break
        seen = True
        i += 1
        if frac:
            break
    while seen and i > 0 and toks[i - 1] == "and":
        i -= 1
    if not seen:
        return None
    value = Decimal(total + current) + (Decimal("0." + frac) if frac else 0)
    if frac and i < len(toks) and toks[i] in _SCALES:
        value *= _SCALES[toks[i]]
        i += 1
    return value, i


def _parse(tokens: list[str]) -> tuple[str, int] | None:
    toks = [_clean(t) for t in tokens]
    if not toks or not toks[0]:
        return None
    hit = _digits(toks) or _words(toks)
    if hit is None:
        return None
    value, used = hit
    if used < len(toks) and toks[used] in _PERCENT:
        used += 1
    return _plain(value), used


def spoken_number(tokens: list[str]) -> str | None:
    """Value of the number starting at tokens[0] as a plain decimal string; None if there isn't one."""
    hit = _parse(tokens)
    return hit[0] if hit else None


def _lone_one(toks: list[str], used: int) -> bool:
    return used == 1 and _clean(toks[0]) == "one"


def find_numbers(words: list[Word]) -> list[dict]:
    """Every number Juan says: source second, the words as said, the plain value (a lone "one" is skipped)."""
    toks = [w.text for w in words]
    found: list[dict] = []
    i = 0
    while i < len(toks):
        hit = _parse(toks[i:])
        if hit is None:
            i += 1
            continue
        value, used = hit
        if _lone_one(toks[i:], used):
            i += 1
            continue
        found.append({
            "at": round(words[i].start, 3),
            "said": " ".join(toks[i : i + used]),
            "value": value,
        })
        i += used
    return found


def pill_value(text: str) -> str:
    v = spoken_number(text.split())
    if v is None:
        raise PrepError(f"the pill “{text}” isn't a number")
    return v


_DOLLARS = {"dollar", "dollars"}


def _check_unit(text: str, toks: list[str], said: str) -> None:
    """A "%" pill needs "percent"/"%" said there; a "$" pill needs "dollars"/"$" (toks = the number and one word
    either side; whisper may write "40", "%" or "$", "40" as separate words)."""
    clean = [_clean(t) for t in toks] + [t.strip() for t in toks]
    if "%" in text and not any("%" in t or t == "percent" for t in clean):
        raise PrepError(f"the pill says “{text}” but Juan said “{said}” — no percent there")
    if "$" in text and not any("$" in t or t in _DOLLARS for t in clean):
        raise PrepError(f"the pill says “{text}” but Juan said “{said}” — no dollars there")


def check_pill(kept: list[Word], at_idx: int, text: str) -> None:
    """The first number in the 6 words from at_idx must be the one on the pill."""
    want = pill_value(text)
    window = [w.text for w in kept[at_idx : at_idx + LOOK_AHEAD]]
    for i in range(len(window)):
        hit = _parse(window[i:])
        if hit is None:
            continue
        value, used = hit
        if _lone_one(window[i:], used) and want != "1":
            continue
        said = " ".join(window[i : i + used])
        if value != want:
            raise PrepError(f"the pill says “{text}” but Juan said “{said}”")
        _check_unit(text, window[max(0, i - 1) : i + used + 1], said)
        return
    raise PrepError(f"the pill says “{text}” but Juan said no number there (“{' '.join(window)}”)")


def _wrap(words: list[str], font: ImageFont.FreeTypeFont) -> list[str] | None:
    lines: list[str] = []
    cur = ""
    for w in words:
        trial = f"{cur} {w}" if cur else w
        if font.getlength(trial) <= CARD["maxW"]:
            cur = trial
        elif cur:
            lines.append(cur)
            cur = w
            if font.getlength(cur) > CARD["maxW"]:
                return None
        else:
            return None
    lines.append(cur)
    return lines if len(lines) <= CARD["maxLines"] else None


def fit_card(small: str, big: str) -> dict:
    if small and ImageFont.truetype(str(SMALL_FONT), CARD["smallSize"]).getlength(small) > CARD["maxW"]:
        raise PrepError(f"the card's small line “{small}” doesn't fit — shorten it")
    words = big.split()
    for size in CARD["bigSizes"]:
        lines = _wrap(words, ImageFont.truetype(str(FONT), size)) if words else None
        if lines:
            return {"small": small, "smallSize": CARD["smallSize"], "big": lines, "bigSize": size}
    raise PrepError("the card's big line doesn't fit — shorten it")
