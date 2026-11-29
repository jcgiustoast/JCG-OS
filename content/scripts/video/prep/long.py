"""Long video prep: a sharp 2560x1440 working copy, pauses and fillers cut, restarts found, jump-cut zoom."""
from __future__ import annotations

import json
import math
import os
import subprocess
from dataclasses import replace
from pathlib import Path

from PIL import Image, ImageFont, ImageOps, ImageStat

from . import screens as scr
from .clip import _runs, merge_fixes
from .cuts import keep_spans, total
from .edl import LAYOUT, PrepError
from .fixes import load_fixes
from .long_moments import check_pill, find_numbers, fit_card
from .media import detect_silences, image_size
from .pictures import _key
from .title import FONT
from .words import Word

LONG = LAYOUT["long"]
FILLERS = set(LAYOUT["clip"]["fillers"])
TAKE_W, TAKE_H = LONG["take"]["w"], LONG["take"]["h"]
FPS = LONG["frame"]["fps"]
MAX_GAP = LONG["maxGap"]
ZOOM = LONG["zoom"]
EPS = 1e-6
RESTART_WORDS = 8  # a restart's second copy starts within this many words ...
RESTART_SECONDS = 6.0  # ... and this many seconds of the first


HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}  # HLG, PQ: what phones write when HDR video is on
HDR_STOP = ("this take was filmed in HDR — film with HDR off (Settings › Camera › Formats) "
            "or I can't keep the colours right")
UPRIGHT_STOP = "this take was filmed upright — the long video needs the phone held sideways"


def _take_info(src: Path) -> dict:
    """Picture size as shown (phone rotation applied) and the colour transfer of the video stream."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-print_format", "json", "-show_streams", str(src)],
        check=True, capture_output=True, text=True,
    ).stdout
    v = json.loads(out)["streams"][0]
    rot = 0.0
    for sd in v.get("side_data_list", []):
        if "rotation" in sd:
            rot = float(sd["rotation"])
    rot = float(v.get("tags", {}).get("rotate", rot))
    w, h = int(v["width"]), int(v["height"])
    if round(abs(rot)) % 180 == 90:
        w, h = h, w
    return {"width": w, "height": h, "transfer": v.get("color_transfer", "")}


def can_tone_map() -> bool:
    """True if this ffmpeg has the two filters that turn an HDR picture into a standard one."""
    out = subprocess.run(["ffmpeg", "-hide_banner", "-filters"], check=True, capture_output=True, text=True).stdout
    names = {line.split()[1] for line in out.splitlines() if len(line.split()) > 2}
    return {"zscale", "tonemap"} <= names


def _tone_map(transfer: str) -> str:
    """HDR (HLG or PQ, bt2020) -> standard bt709, so the face doesn't come out grey."""
    return (
        f"zscale=tin={transfer}:pin=bt2020:min=bt2020nc:t=linear:npl=100,format=gbrpf32le,"
        "zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
    )


def normalize_wide(src: Path, dst: Path) -> None:
    """Rotate per phone metadata, fill + centre-crop to 2560x1440, 30 fps, H.264/AAC (HDR tone-mapped to bt709)."""
    info = _take_info(src)
    if info["height"] > info["width"]:
        raise PrepError(UPRIGHT_STOP)
    hdr = info["transfer"] in HDR_TRANSFERS
    if hdr and not can_tone_map():
        raise PrepError(HDR_STOP)
    vf = (
        (_tone_map(info["transfer"]) if hdr else "")
        + f"scale={TAKE_W}:{TAKE_H}:force_original_aspect_ratio=increase,"
        f"crop={TAKE_W}:{TAKE_H},fps={FPS},format=yuv420p,setsar=1"
    )
    tags = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"] if hdr else []
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
            "-vf", vf,
            "-c:v", "libx264", "-preset", "medium", "-crf", "18", *tags,
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart",
            str(dst),
        ],
        check=True,
    )


def _text(words: list[Word]) -> str:
    return " ".join(w.text for w in words)


def find_restarts(words: list[Word]) -> list[dict]:
    """Places where Juan said something twice. Proposes cutting the first copy (keep the last version)."""
    idx = [i for i, w in enumerate(words) if _key(w.text) and _key(w.text) not in FILLERS]
    keys = [_key(words[i].text) for i in idx]
    found: list[dict] = []
    p = 0
    while p < len(keys):
        hit = None
        for n in range(RESTART_WORDS, 0, -1):
            first = keys[p : p + n]
            if len(first) < n:
                continue
            reach = [p + n] if n == 1 else range(p + n, min(p + RESTART_WORDS, len(keys) - n) + 1)
            for q in reach:
                if q + n > len(keys) or keys[q : q + n] != first:
                    continue
                if n >= 2 and words[idx[q]].start - words[idx[p]].start > RESTART_SECONDS:
                    continue
                hit = (n, q)
                break
            if hit:
                break
        if not hit:
            p += 1
            continue
        _, q = hit
        a, b = idx[p], idx[q]
        found.append({
            "start": round(words[a].start, 3),
            "end": round(words[b].start, 3),
            "words": _text(words[a:b]),
            "kept": _text(words[b : b + 6]),
        })
        p = q
    return found


def _run_spans(words: list[Word], run: list[int], silences) -> list:
    """Spans for one run of kept words; padding never reaches into the word next door."""
    chosen = [words[i] for i in run]
    lo, hi = chosen[0].start, chosen[-1].end
    quiet = [(max(a, lo), min(b, hi)) for a, b in silences if b > lo and a < hi]
    spans = keep_spans(chosen, max_gap=MAX_GAP, silences=quiet)
    if not spans:
        return spans
    if run[0] > 0:
        floor = (words[run[0] - 1].end + chosen[0].start) / 2
        spans[0] = replace(spans[0], src_start=max(spans[0].src_start, round(floor, 4)))
    if run[-1] + 1 < len(words):
        ceil = (chosen[-1].end + words[run[-1] + 1].start) / 2
        spans[-1] = replace(spans[-1], src_end=min(spans[-1].src_end, round(ceil, 4)))
    out = 0.0
    for k, sp in enumerate(spans):
        spans[k] = replace(sp, out_start=round(out, 4))
        out += sp.src_end - sp.src_start
    return spans


def _in_restart(w: Word, r: dict) -> bool:
    return r["start"] - 0.001 <= w.start < r["end"] - 0.001


def _kept_indices(words: list[Word], restarts: list[dict]) -> list[int]:
    """Words that stay: not a filler, not inside an approved restart."""
    return [
        i for i, w in enumerate(words)
        if _key(w.text) not in FILLERS and not any(_in_restart(w, r) for r in restarts)
    ]


def long_spans(words: list[Word], restarts: list[dict], silences: list[tuple[float, float]]) -> list[dict]:
    """Cut fillers, approved restarts and pauses over 0.5 s; lay what is left end to end; add the zoom."""
    kept = _kept_indices(words, restarts)
    spans: list[dict] = []
    offset = 0.0
    for run in _runs(kept):
        part = _run_spans(words, run, silences)
        for sp in part:
            spans.append({
                "srcStart": round(sp.src_start, 3),
                "srcEnd": round(sp.src_end, 3),
                "outStart": round(offset + sp.out_start, 3),
                "zoom": 1.0,
                "hard": False,
            })
        offset += total(part)
    return assign_zoom(spans, words)


def _split_point(span: dict, words: list[Word], last: float) -> float | None:
    """Source time of the word gap to split at. Prefer the gap nearest splitAt after the last change
    that keeps the hold within maxHold (and at least minHold); else the latest gap inside maxHold;
    else the gap nearest splitAt (overrun accepted); None if the span has no word gap."""
    gaps = []
    for a, b in zip(words, words[1:]):
        s = round((a.end + b.start) / 2, 3)
        if not (span["srcStart"] + EPS < s < span["srcEnd"] - EPS):
            continue
        if a.end > span["srcEnd"] or b.start < span["srcStart"]:
            continue
        out = span["outStart"] + (s - span["srcStart"])
        if out > last + EPS:
            gaps.append((s, out - last))
    if not gaps:
        return None
    good = [g for g in gaps if ZOOM["minHold"] - EPS <= g[1] <= ZOOM["maxHold"] + EPS]
    if good:
        return min(good, key=lambda g: abs(g[1] - ZOOM["splitAt"]))[0]
    inside = [g for g in gaps if g[1] <= ZOOM["maxHold"] + EPS]
    if inside:
        return max(inside, key=lambda g: g[1])[0]
    return min(gaps, key=lambda g: abs(g[1] - ZOOM["splitAt"]))[0]


def assign_zoom(spans: list[dict], words: list[Word]) -> list[dict]:
    """Jump-cut zoom: alternate 1.0 / 1.15 at span boundaries, never sooner than minHold after the last
    change; a stretch over maxHold with no boundary is split at the word gap nearest splitAt."""
    zin, lo_hold, hi_hold = ZOOM["in"], ZOOM["minHold"], ZOOM["maxHold"]
    out: list[dict] = []
    zoom, last = 1.0, 0.0
    for n, sp in enumerate(spans):
        cur = dict(sp)
        if n > 0 and cur["outStart"] - last >= lo_hold - EPS:
            zoom = zin if zoom == 1.0 else 1.0
            last = cur["outStart"]
            cur["hard"] = True
        else:
            cur["hard"] = False
        cur["zoom"] = zoom
        while True:
            end_out = cur["outStart"] + cur["srcEnd"] - cur["srcStart"]
            if end_out - last <= hi_hold + EPS:
                break
            s = _split_point(cur, words, last)
            if s is None:
                break
            cut_out = cur["outStart"] + (s - cur["srcStart"])
            nxt = {**cur, "srcStart": s, "outStart": round(cut_out, 3)}
            cur["srcEnd"] = s
            out.append(cur)
            zoom = zin if zoom == 1.0 else 1.0
            last = nxt["outStart"]
            nxt["zoom"], nxt["hard"] = zoom, True
            cur = nxt
        out.append(cur)
    return out


def write_suggestions(job: Path, words: list[Word]) -> None:
    """suggestions.json: restarts to approve and the numbers Juan said (to check pills against)."""
    data = {"restarts": find_restarts(words), "numbers": find_numbers(words)}
    (Path(job) / "suggestions.json").write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


# ---- the plan: moments placed on Juan's words, face corner, pieces, edit list, review ----

MOMENTS_FILE = "moments.json"
SHOWS = ("proof", "tweet", "number", "card")
FRAME_W, FRAME_H = LONG["frame"]["width"], LONG["frame"]["height"]
FACE = LONG["faceBox"]
CONTENT = LONG["content"]
PILL = LONG["pill"]
CARD = LONG["card"]
PURPLE = LAYOUT["badge"]["purple"]
SHORT_MIN, SHORT_MAX = 30.0, 90.0
SHORT_PAD = 0.5  # the clip.json window starts/ends this far outside the short's words
END_NOTE = "not shown — end-screen stretch"


def write_moments_stub(job: Path) -> bool:
    """Write the empty moments list. Never overwrites."""
    path = Path(job) / MOMENTS_FILE
    if path.exists():
        return False
    path.write_text(json.dumps({"restarts": [], "moments": [], "shorts": []}, indent=2) + "\n", encoding="utf-8")
    return True


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _text_ok(v) -> bool:
    return isinstance(v, str) and bool(v.strip())


def _box_in(b, w: int, h: int) -> bool:
    if not isinstance(b, dict) or not all(_num(b.get(k)) for k in ("x", "y", "w", "h")):
        return False
    return b["x"] >= 0 and b["y"] >= 0 and b["w"] > 0 and b["h"] > 0 and b["x"] + b["w"] <= w and b["y"] + b["h"] <= h


def _picture(job: Path, n: int, name, what: str = "picture") -> Path:
    pic = Path(job) / "pictures" / str(name or "")
    if not name or not pic.is_file():
        raise PrepError(f"Moment {n}: the {what} {name!r} is not in the pictures folder.")
    return pic


def _check_moment(job: Path, n: int, m) -> None:
    if not isinstance(m, dict):
        raise PrepError(f"Moment {n} is not an object.")
    show = m.get("show")
    if show not in SHOWS:
        raise PrepError(f"Moment {n}: “show” must be proof, tweet, number or card, not {show!r}.")
    if show == "card":
        for k in ("from", "to", "big"):
            if not _text_ok(m.get(k)):
                raise PrepError(f"Moment {n}: a card needs “from”, “to” and “big”.")
        if not isinstance(m.get("small", ""), str):
            raise PrepError(f"Moment {n}: the card's “small” must be a line of text (it can be empty).")
        return
    if not _text_ok(m.get("at")):
        raise PrepError(f"Moment {n}: it needs “at” — the words Juan says when it shows.")
    if "until" in m and not _text_ok(m["until"]):
        raise PrepError(f"Moment {n}: “until” is empty — remove it or write the words.")
    if show == "number":
        if not _text_ok(m.get("text")):
            raise PrepError(f"Moment {n}: a number needs “text” (what the pill says).")
        return
    pic = _picture(job, n, m.get("picture"))
    w, h = image_size(pic)
    if show == "proof":
        if m.get("logo"):
            _picture(job, n, m["logo"], "logo")
        redact = m.get("redact", [])
        if not isinstance(redact, list) or not all(_box_in(r, w, h) for r in redact):
            raise PrepError(f"Moment {n}: every redact box needs x, y, w, h inside the {w}x{h} picture.")
    elif not _box_in(m.get("highlight"), w, h):
        raise PrepError(f"Moment {n}: the highlight needs x, y, w, h inside the {w}x{h} picture.")


def load_moments(job: Path) -> dict:
    """Read moments.json; stop with a plain message naming the restart, moment or short that is off."""
    job = Path(job)
    path = job / MOMENTS_FILE
    if not path.exists():
        raise PrepError(f"There is no {MOMENTS_FILE} yet.")
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as e:
        raise PrepError(f"{MOMENTS_FILE} is not valid JSON ({e}). Check commas and quotes.") from e
    lists = {k: data.get(k, []) if isinstance(data, dict) else None for k in ("restarts", "moments", "shorts")}
    if not all(isinstance(v, list) for v in lists.values()):
        raise PrepError(f'{MOMENTS_FILE} must look like {{"restarts": [...], "moments": [...], "shorts": [...]}}.')
    for n, r in enumerate(lists["restarts"], start=1):
        if not isinstance(r, dict) or not _num(r.get("start")) or not _num(r.get("end")) or not r["start"] < r["end"]:
            raise PrepError(f"Restart {n}: it needs a start before its end (seconds).")
        if not _text_ok(r.get("words")):
            raise PrepError(f"Restart {n}: it needs the words it cuts.")
    for n, m in enumerate(lists["moments"], start=1):
        _check_moment(job, n, m)
    for n, s in enumerate(lists["shorts"], start=1):
        if not isinstance(s, dict) or not all(_text_ok(s.get(k)) for k in ("from", "to", "why")):
            raise PrepError(f"Short {n}: it needs “from”, “to” and “why”.")
    return lists


def check_restarts(words: list[Word], restarts: list[dict]) -> None:
    """The words inside each approved restart must still be the ones it names (the take may have been re-prepped)."""
    for r in restarts:
        heard = scr._tokens(" ".join(w.text for w in words if _in_restart(w, r)))
        if heard != scr._tokens(r["words"]):
            raise PrepError(f"the restart at {r['start']:.1f} s doesn't match the words any more")


def pick_corner(picture: Path, box_in_picture_left: tuple, box_in_picture_right: tuple) -> str:
    """'left' or 'right': the corner whose stretch of the picture is plainer (lower grey spread). Ties: right."""
    with Image.open(picture) as im:
        grey = ImageOps.exif_transpose(im).convert("L")

        def spread(box) -> float:
            x, y, w, h = (round(v) for v in box)
            return ImageStat.Stat(grey.crop((x, y, x + w, y + h))).stddev[0]

        return "left" if spread(box_in_picture_left) < spread(box_in_picture_right) else "right"


def _corner_regions(img_w: int, img_h: int) -> tuple[tuple, tuple]:
    """Where the face box would sit on the picture if it filled the frame: (left, right) as x, y, w, h."""
    w, h = FACE["w"] / FRAME_W * img_w, FACE["h"] / FRAME_H * img_h
    mx, my = FACE["mx"] / FRAME_W * img_w, FACE["my"] / FRAME_H * img_h
    y = img_h - my - h
    return (mx, y, w, h), (img_w - mx - w, y, w, h)


def _face_box(corner: str) -> dict:
    x = FACE["mx"] if corner == "left" else FRAME_W - FACE["mx"] - FACE["w"]
    return {"x": x, "y": FRAME_H - FACE["my"] - FACE["h"], "w": FACE["w"], "h": FACE["h"]}


def _scaled(b: dict, s: float, box: dict) -> dict:
    """A box drawn on the picture, in frame pixels."""
    return {"x": round(box["x"] + b["x"] * s, 1), "y": round(box["y"] + b["y"] * s, 1),
            "w": round(b["w"] * s, 1), "h": round(b["h"] * s, 1)}


def _page(job: Path, m: dict, max_h: int, centre: bool) -> tuple[dict, float, tuple[int, int]]:
    """Picture fitted into the content area beside the face box."""
    pic = Path(job) / "pictures" / m["picture"]
    iw, ih = image_size(pic)
    corner = pick_corner(pic, *_corner_regions(iw, ih))
    x0, x1 = CONTENT[corner]
    s = min((x1 - x0) / iw, max_h / ih)
    w, h = round(iw * s), round(ih * s)
    y = CONTENT["top"] + ((max_h - h) // 2 if centre else 0)
    box = {"x": x0 + (x1 - x0 - w) // 2, "y": y, "w": w, "h": h}
    out = {"shot": f"job/pictures/{m['picture']}", "imgW": iw, "imgH": ih, "box": box,
           "faceBox": _face_box(corner), "corner": corner}
    return out, s, (x0, x1)


def _proof(job: Path, m: dict) -> dict:
    out, s, (x0, x1) = _page(job, m, CONTENT["pictureMaxH"], centre=False)
    out["redact"] = [_scaled(r, s, out["box"]) for r in m.get("redact", [])]
    if m.get("logo"):
        lw, lh = image_size(Path(job) / "pictures" / m["logo"])
        ls = min(CONTENT["logoMaxW"] / lw, CONTENT["logoMaxH"] / lh)
        w, h = round(lw * ls), round(lh * ls)
        out["logo"] = f"job/pictures/{m['logo']}"
        out["logoBox"] = {"x": x0 + (x1 - x0 - w) // 2, "y": CONTENT["logoY"], "w": w, "h": h}
    return out


def _tweet(job: Path, m: dict) -> dict:
    out, s, _ = _page(job, m, CONTENT["tweetMaxH"], centre=True)
    out["highlight"] = _scaled(m["highlight"], s, out["box"])
    return out


def _pill(text: str) -> dict:
    font = ImageFont.truetype(str(FONT), PILL["fontSize"])
    return {"text": text, "fontSize": PILL["fontSize"], "w": round(font.getlength(text)) + 2 * PILL["padX"]}


def _check_card_words(kept: list[Word], times: list, a: int, last: int, m: dict, n: int) -> None:
    """Every card word is said, in order, between its first and last word (the edited clip's text check)."""
    screen = {"show": "text", "from": m["from"], "to": m["to"], "small": [m["small"]] if m.get("small") else [],
              "big": m["big"]}
    try:
        scr.place_screens(kept[a : last + 1], times[a : last + 1], {"screens": [screen]}, times[last][1])
    except PrepError as e:
        raise PrepError(f"Moment {n}: {str(e).removeprefix('Screen 1: ')}") from e


def _anchor(m: dict) -> str:
    return m["from"] if m["show"] == "card" else m["at"]


MIN_ON = 1.5  # a moment on screen for less than this is a flash, not a moment
MOMENT_NAMES = {"proof": "the brand page", "tweet": "the tweet", "number": "the number pill", "card": "the lesson card"}


def place_moments(kept: list[Word], times: list[tuple[float, float]], moments: list[dict], duration: float,
                  job: Path) -> tuple[list[dict], list[dict]]:
    """Each moment on screen from Juan's words; returns (placed, left out in the end-screen stretch)."""
    stream = scr._stream(kept)
    found: list[tuple[int, dict, float, float, int, int]] = []  # n, moment, start, end, first, last word
    after = 0
    for n, m in enumerate(moments, start=1):
        phrase = _anchor(m)
        a = scr._find(stream, phrase, after)
        if a is None:
            if n > 1 and scr._find(stream, phrase) is not None:
                prev = _anchor(moments[n - 2])
                raise PrepError(f"Moments {n - 1} (“{prev}”) and {n} (“{phrase}”) overlap or are out of order"
                                " — moments must follow the order Juan speaks.")
            raise PrepError(f"Moment {n}: I didn't hear “{phrase}”" + (" after the moment before it" if n > 1 else ""))
        start, last = times[a[0]][0], a[1]
        show = m["show"]
        until = m["to"] if show == "card" else m.get("until")
        if until:
            b = scr._find(stream, until, a[0])
            if b is None:
                raise PrepError(f"Moment {n}: I didn't hear “{until}” after “{phrase}”")
            last = max(last, b[1])
        end = times[last][1]
        if show == "card":
            _check_card_words(kept, times, a[0], last, m, n)
            end = min(max(end, start + CARD["minOn"]), start + CARD["maxOn"])
        elif show == "number":
            try:
                check_pill(kept, a[0], m["text"])
            except PrepError as e:
                raise PrepError(f"Moment {n}: {e}") from e
            end = start + PILL["seconds"]
        elif not until:
            end = start + (LONG["proofSeconds"] if show == "proof" else LONG["tweetSeconds"])
        found.append((n, m, start, end, a[0], last))
        after = last + 1
    end_cut = duration - LONG["endScreen"]
    placed: list[dict] = []
    left_out: list[dict] = []
    for k, (n, m, start, end, first, last) in enumerate(found):
        said = " ".join(w.text for w in kept[first : last + 1])
        if start > end_cut + EPS:
            left_out.append({"show": m["show"], "outStart": round(start, 3), "said": said, "why": END_NOTE})
            continue
        nxt = found[k + 1][2] if k + 1 < len(found) else duration
        out_end = min(end, nxt, end_cut)
        if out_end - start < MIN_ON - EPS:
            name = MOMENT_NAMES[m["show"]]
            if out_end == nxt and nxt < end:
                why = f"{MOMENT_NAMES[found[k + 1][1]['show']]} right after it cuts it short; move or drop one"
            else:
                why = "the face-only last 20 s cuts it short; move it earlier or drop it"
            raise PrepError(f"{name} at {_mmss(start)} would only show for {max(0.0, out_end - start):.1f} s — {why}")
        item = {"show": m["show"], "outStart": round(start, 3), "outEnd": round(out_end, 3), "said": said}
        if m["show"] == "proof":
            item.update(_proof(job, m))
        elif m["show"] == "tweet":
            item.update(_tweet(job, m))
        elif m["show"] == "number":
            item.update(_pill(m["text"]))
        else:
            item["layout"] = fit_card(m.get("small", ""), m["big"])
        placed.append(item)
    return placed, left_out


def split_pieces(spans: list[dict], placed: list[dict], duration: float, fps: int, target: float = 180.0) -> list[dict]:
    """Inclusive frame ranges covering the video; each join at a span start with no moment on screen,
    nearest each multiple of `target` seconds. One piece if shorter than 1.5 x target."""
    frames = max(1, math.ceil(round(duration * fps, 6)))
    if duration < 1.5 * target:
        return [{"from": 0, "to": frames - 1}]
    busy = [(round(m["outStart"] * fps), round(m["outEnd"] * fps)) for m in placed]
    joins = sorted({round(s["outStart"] * fps) for s in spans})
    joins = [f for f in joins if 0 < f < frames and not any(a < f < b for a, b in busy)]
    bounds: list[int] = []
    k = 1
    while k * target <= duration - 0.5 * target + EPS:
        aim = k * target * fps
        later = [f for f in joins if f > (bounds[-1] if bounds else 0)]
        if not later:
            break
        bounds.append(min(later, key=lambda f: (abs(f - aim), f)))
        k += 1
    edges = [0, *bounds, frames]
    return [{"from": a, "to": b - 1} for a, b in zip(edges, edges[1:])]


def _out_time(t: float, spans: list[dict], duration: float) -> float:
    """Source second -> finished-video second; a time in a cut pause maps to the next kept stretch."""
    for s in spans:
        if t < s["srcStart"]:
            return s["outStart"]
        if t <= s["srcEnd"]:
            return s["outStart"] + t - s["srcStart"]
    return duration


def _shorts(kept: list[Word], times: list, shorts: list[dict], restarts: list[dict]) -> list[dict]:
    stream = scr._stream(kept)
    out = []
    for n, s in enumerate(shorts, start=1):
        a = scr._find(stream, s["from"])
        if a is None:
            raise PrepError(f"Short {n}: I didn't hear “{s['from']}”")
        b = scr._find(stream, s["to"], a[0])
        if b is None:
            raise PrepError(f"Short {n}: I didn't hear “{s['to']}” after “{s['from']}”")
        src_start, src_end = kept[a[0]].start, kept[b[1]].end
        length = src_end - src_start
        window = [round(max(0.0, src_start - SHORT_PAD), 2), round(src_end + SHORT_PAD, 2)]
        if not SHORT_MIN <= length <= SHORT_MAX:
            raise PrepError(f"short {n} is {length:.0f} s — keep it 30–90 s")
        out.append({
            "from": s["from"], "to": s["to"],
            "srcStart": round(src_start, 3), "srcEnd": round(src_end, 3),
            "outStart": times[a[0]][0], "outEnd": times[b[1]][1],
            "why": s["why"],
            "window": window,
            # approved restarts said inside the window: ready timed drops for the short's clip.json
            "drop": [{"words": r["words"], "at": r["start"]} for r in restarts
                     if window[0] <= r["start"] < window[1]],
        })
    return out


def _look() -> dict:
    """Everything the Remotion look needs to draw, so it reads it from props and looks nothing up."""
    return {
        "bg": LONG["bg"], "grey": LONG["grey"], "purple": PURPLE, "highlightAlpha": LONG["highlightAlpha"],
        "pill": {k: PILL[k] for k in ("h", "radius", "padX", "cx", "cy", "popFrames", "fontSize")},
        "card": {k: CARD[k] for k in ("bigSizes", "maxW", "maxLines", "smallSize")},
        "faceBox": {k: FACE[k] for k in ("w", "h", "mx", "my")},
    }


def build_long_edl(job: Path, words: list[Word], silences=None) -> dict:
    """The long video's edit list: spans with zoom, moments in frame pixels, pieces, shorts."""
    job = Path(job)
    plan = load_moments(job)
    check_restarts(words, plan["restarts"])
    if silences is None:
        take = job / "take.mp4"
        if not take.exists():
            raise PrepError("There is no take.mp4 yet — run --step prep first.")
        silences = detect_silences(take)
    words = merge_fixes(words, load_fixes(job))
    spans = long_spans(words, plan["restarts"], silences)
    duration = round(max((s["outStart"] + s["srcEnd"] - s["srcStart"] for s in spans), default=0.0), 3)
    kept = [words[i] for i in _kept_indices(words, plan["restarts"])]
    times = [(round(_out_time(w.start, spans, duration), 3), round(_out_time(w.end, spans, duration), 3)) for w in kept]
    placed, left_out = place_moments(kept, times, plan["moments"], duration, job)
    env = os.environ.get("LONG_PIECE_SECONDS")
    target = float(env) if env else float(LONG["pieceSeconds"])
    return {
        "format": "long",
        "fps": FPS,
        "width": FRAME_W,
        "height": FRAME_H,
        "video": "job/take.mp4",
        "duration": duration,
        "spans": spans,
        "moments": placed,
        "pieces": split_pieces(spans, placed, duration, FPS, target),
        "leftOut": left_out,
        "shorts": _shorts(kept, times, plan["shorts"], plan["restarts"]),
        "restarts": [{"start": r["start"], "end": r["end"], "words": r["words"]} for r in plan["restarts"]],
        "zoomOriginY": ZOOM["originY"],
        "look": _look(),
    }


def _mmss(t: float) -> str:
    t = max(0, int(t))
    return f"{t // 60:02d}:{t % 60:02d}"


def _moment_line(m: dict) -> str:
    at = f"{_mmss(m['outStart'])} for {m['outEnd'] - m['outStart']:.1f} s"
    said = f" — he says “{m['said']}”"
    if m["show"] == "proof":
        logo = f" with the logo {Path(m['logo']).name}" if m.get("logo") else ""
        redact = f", {len(m['redact'])} box(es) blacked out" if m["redact"] else ""
        what = f"proof picture {Path(m['shot']).name}{logo}, face box bottom-{m['corner']}{redact}"
    elif m["show"] == "tweet":
        what = f"tweet {Path(m['shot']).name} with the key line highlighted, face box bottom-{m['corner']}"
    elif m["show"] == "number":
        what = f"number pill “{m['text']}”"
    else:
        lay = m["layout"]
        small = f"small: {lay['small']}; " if lay["small"] else ""
        what = f"lesson card — {small}big: {' '.join(lay['big'])}"
    return f"- {at}: {what}{said}"


def write_long_review(edl: dict, path: Path) -> None:
    """Plain sheet for Juan: length, restarts cut, each moment, what's left out, the shorts."""
    lines = ["# Long video — check before render", "", f"Length: {_mmss(edl['duration'])} ({edl['duration']:.1f} s)", ""]
    lines += ["## Restarts cut (times in the recording)", ""]
    lines += [f"- {_mmss(r['start'])} ({r['start']:.1f}–{r['end']:.1f} s): “{r['words']}”" for r in edl["restarts"]]
    lines += [] if edl["restarts"] else ["- none"]
    lines += ["", "## Moments, in order (times in the finished video)", ""]
    lines += [_moment_line(m) for m in edl["moments"]] or ["- none"]
    lines += ["", "## Left out", ""]
    lines += [f"- {_mmss(m['outStart'])}: {m['show']} — he says “{m['said']}” — {m['why']}" for m in edl["leftOut"]]
    lines += [] if edl["leftOut"] else ["- none"]
    lines += ["", "## Shorts to cut later (each one is a ready clip.json window)", ""]
    for n, s in enumerate(edl["shorts"], start=1):
        length = s["srcEnd"] - s["srcStart"]
        lines.append(
            f"- Short {n}: {_mmss(s['outStart'])}–{_mmss(s['outEnd'])} in the video, {length:.0f} s"
            f" — “{s['from']}” … “{s['to']}” — why: {s['why']}."
            f" clip.json window (recording seconds): [{s['window'][0]}, {s['window'][1]}]"
            + (f"; restarts to drop: " + ", ".join(f"“{d['words']}” at {d['at']:g} s" for d in s["drop"])
               if s["drop"] else "")
        )
        snippet = {"source": str(Path(path).parent / "take.mp4"), "window": s["window"],
                   "parts": [{"from": s["from"], "to": s["to"]}], "drop": s["drop"]}
        lines.append(f"  clip.json: {json.dumps(snippet, ensure_ascii=False)}")
    lines += [] if edl["shorts"] else ["- none"]
    lines += ["", f"Pieces: {len(edl['pieces'])}", ""]
    Path(path).write_text("\n".join(lines), encoding="utf-8")
