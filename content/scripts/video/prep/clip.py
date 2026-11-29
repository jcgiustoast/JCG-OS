"""The edited clip's source: which parts of a long conversation to keep, found by Juan's words."""
from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass, replace
from pathlib import Path

from .cuts import Span, keep_spans, to_out, total
from . import screens as scr
from .edl import LAYOUT, SAFE, PrepError
from .fixes import apply_fixes, load_fixes
from .media import FPS, HEIGHT, WIDTH, detect_silences, image_size
from .pictures import _key, find_phrase
from .words import Word

CLIP = LAYOUT["clip"]
VIDEO_W, VIDEO_H = CLIP["video"]["w"], CLIP["video"]["h"]
FILLERS = set(CLIP["fillers"])


@dataclass(frozen=True)
class Part:
    start: str  # first words of the part
    end: str  # last words of the part


@dataclass(frozen=True)
class ClipSpec:
    source: Path
    window: tuple[float, float]  # seconds of the source to cut out
    parts: list[Part]  # kept, in the order they play
    drop: list  # phrases to cut out of any part; {"words", "at"} cuts only the copy said at `at` source seconds


def load_clip(job: Path) -> ClipSpec:
    """Read clip.json from the job folder; stop with a plain message if anything is off."""
    path = Path(job) / "clip.json"
    if not path.exists():
        raise PrepError(f"No clip.json in {job}. Write it first (source, window, parts).")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        s, e = (float(x) for x in data["window"])
        parts = [Part(str(p["from"]).strip(), str(p["to"]).strip()) for p in data["parts"]]
        source = Path(data["source"])
        drop = [
            {"words": str(d["words"]).strip(), "at": float(d["at"])} if isinstance(d, dict) else str(d).strip()
            for d in data.get("drop", [])
        ]
    except (ValueError, KeyError, TypeError) as err:
        raise PrepError(f"clip.json is not valid ({err}). It needs source, window [start, end] and parts.") from err
    if not s < e:
        raise PrepError(f"clip.json: the window {s}–{e} must start before it ends.")
    if not parts:
        raise PrepError("clip.json has no parts to keep.")
    if any(not p.start or not p.end for p in parts) or any(not (d["words"] if isinstance(d, dict) else d) for d in drop):
        raise PrepError("clip.json has an empty phrase.")
    if not source.exists():
        raise PrepError(f"clip.json: the source file is missing: {source}")
    return ClipSpec(source, (s, e), parts, drop)


def cut_window(source: Path, window: tuple[float, float], dst: Path) -> None:
    """Cut the window out of the source at 1080x608, 30 fps — scaled to fit, never cropped."""
    vf = (
        f"scale={VIDEO_W}:{VIDEO_H}:force_original_aspect_ratio=decrease,"
        f"pad={VIDEO_W}:{VIDEO_H}:(ow-iw)/2:(oh-ih)/2,fps={FPS},format=yuv420p,setsar=1"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-ss", str(window[0]), "-to", str(window[1]), "-i", str(source),
            "-vf", vf,
            "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart",
            str(dst),
        ],
        check=True,
    )


def _hit(words: list[Word], phrase: str, after: int) -> tuple[int, int] | None:
    """(first, last) word index of the phrase, searching from `after`; None if absent."""
    first = find_phrase(words, phrase, after)
    if first < 0:
        return None
    left = len([k for k in (_key(t) for t in phrase.split()) if k])
    seen = 0
    for i in range(first, len(words)):
        if _key(words[i].text):
            seen += 1
            if seen == left:
                return first, i
    return None


TIMED_DROP_SLACK = 0.75  # seconds a timed drop may sit from where the words are heard


def _timed_drop(words: list[Word], drop: dict, first: int, last: int, offset: float) -> range:
    """The one copy of drop["words"] said nearest drop["at"] (source seconds) inside this part."""
    local = drop["at"] - offset
    if not words[first].start - TIMED_DROP_SLACK <= local <= words[last].end + TIMED_DROP_SLACK:
        return range(0)  # said outside this part: nothing to cut here
    best = None
    at = first
    while (h := _hit(words, drop["words"], at)) is not None and h[1] <= last:
        gap = abs(words[h[0]].start - local)
        if gap <= TIMED_DROP_SLACK and (best is None or gap < best[0]):
            best = (gap, h)
        at = h[0] + 1
    if best is None:
        raise PrepError(f"drop “{drop['words']}” at {drop['at']:g} s: I didn't hear those words there")
    return range(best[1][0], best[1][1] + 1)


def select_parts(words: list[Word], spec: ClipSpec) -> list[list[int]]:
    """Per part, the word indices to keep: from the `from` phrase to the `to` phrase, minus fillers and drops."""
    heard = words
    out: list[list[int]] = []
    for n, part in enumerate(spec.parts, start=1):
        a = _hit(heard, part.start, 0)
        if a is None:
            raise PrepError(f"Part {n}: I didn't hear “{part.start}”")
        b = _hit(heard, part.end, a[0])
        if b is None:
            if _hit(heard, part.end, 0) is not None:
                raise PrepError(f"Part {n}: “{part.end}” comes before “{part.start}”")
            raise PrepError(f"Part {n}: I didn't hear “{part.end}”")
        first, last = a[0], b[1]
        gone: set[int] = set()
        for phrase in spec.drop:
            if isinstance(phrase, dict):
                gone.update(_timed_drop(heard, phrase, first, last, spec.window[0]))
                continue
            at = first
            while (h := _hit(heard, phrase, at)) is not None and h[1] <= last:
                gone.update(range(h[0], h[1] + 1))
                at = h[1] + 1
        kept = [i for i in range(first, last + 1) if i not in gone and _key(heard[i].text) not in FILLERS]
        if not kept:
            raise PrepError(f"Part {n}: every word was dropped, nothing left to keep")
        out.append(kept)
    return out


def _runs(idx: list[int]) -> list[list[int]]:
    """Split word indices into runs of neighbours; a gap means a word was dropped there."""
    runs: list[list[int]] = []
    for i in idx:
        if runs and i == runs[-1][-1] + 1:
            runs[-1].append(i)
        else:
            runs.append([i])
    return runs


def _run_spans(words: list[Word], run: list[int], silences) -> list[Span]:
    """Spans for one run of kept words; the padding never reaches into the word next door."""
    chosen = [words[i] for i in run]
    lo, hi = chosen[0].start, chosen[-1].end
    quiet = [(max(a, lo), min(b, hi)) for a, b in silences if b > lo and a < hi]
    spans = keep_spans(chosen, silences=quiet)
    if not spans:
        return spans
    if run[0] > 0:
        floor = (words[run[0] - 1].end + chosen[0].start) / 2
        spans[0] = replace(spans[0], src_start=max(spans[0].src_start, round(floor, 4)))
    if run[-1] + 1 < len(words):
        ceil = (chosen[-1].end + words[run[-1] + 1].start) / 2
        spans[-1] = replace(spans[-1], src_end=min(spans[-1].src_end, round(ceil, 4)))
    out = 0.0
    for k, sp in enumerate(spans):  # lengths may have changed: lay them end to end again
        spans[k] = replace(sp, out_start=round(out, 4))
        out += sp.src_end - sp.src_start
    return spans


def clip_spans(
    words: list[Word], parts_idx: list[list[int]], silences: list[tuple[float, float]]
) -> tuple[list[dict], dict[int, tuple[float, float]]]:
    """Lay the parts end to end. Returns the spans (hard=True where a part starts after the first)
    and each kept word's start/end in the finished video. A dropped word is always cut."""
    spans_out: list[dict] = []
    times: dict[int, tuple[float, float]] = {}
    offset = 0.0
    for n, idx in enumerate(parts_idx):
        if not idx:
            raise PrepError(f"Part {n + 1}: every word was dropped, nothing left to keep")
        first_emitted = True
        for run in _runs(idx):
            spans = _run_spans(words, run, silences)
            if not spans:
                continue
            for sp in spans:
                spans_out.append({
                    "srcStart": round(sp.src_start, 3),
                    "srcEnd": round(sp.src_end, 3),
                    "outStart": round(offset + sp.out_start, 3),
                    "hard": n > 0 and first_emitted,
                })
                first_emitted = False
            for i in run:
                w = words[i]
                times[i] = (round(offset + to_out(w.start, spans), 3), round(offset + to_out(w.end, spans), 3))
            offset += total(spans)
    return spans_out, times


def merge_fixes(words: list[Word], fixes: dict[str, str]) -> list[Word]:
    """Apply fixes.json; a fix whose key is several words merges those words into one."""
    multi = sorted(
        ((k.split(), v) for k, v in fixes.items() if len([t for t in k.split() if _key(t)]) > 1),
        key=lambda kv: -len(kv[0]),
    )
    out: list[Word] = []
    i = 0
    while i < len(words):
        for key, value in multi:
            n = len(key)
            chunk = words[i : i + n]
            if len(chunk) == n and all(_key(w.text) == _key(k) for w, k in zip(chunk, key)):
                out.append(Word(value, chunk[0].start, chunk[-1].end))
                i += n
                break
        else:
            out.append(Word(apply_fixes(words[i].text, fixes), words[i].start, words[i].end))
            i += 1
    return out


def _join(tokens: list[str]) -> str:
    text = ""
    for t in tokens:
        text += t if text and t.startswith("-") else (" " + t if text else t)
    return text


def window_note(spec: ClipSpec) -> dict:
    """What prep writes to podcast.json, so plan can tell the cut still matches clip.json."""
    return {"window": [spec.window[0], spec.window[1]], "source": str(spec.source)}


def _proof(job: Path, s: dict) -> dict:
    img_w, img_h = image_size(job / "pictures" / s["picture"])
    pr = CLIP["proof"]
    scale = min(pr["w"] / img_w, pr["maxH"] / img_h)
    w, h = round(img_w * scale), round(img_h * scale)
    box = {"x": pr["x"] + (pr["w"] - w) // 2, "y": pr["y"], "w": w, "h": h}
    u = s["underline"]
    cap_y = box["y"] + h + 40
    return {
        "shot": f"job/pictures/{s['picture']}",
        "imgW": img_w,
        "imgH": img_h,
        "box": box,
        "underline": {"x": round(u["x"] * scale, 1), "y": round(u["y"] * scale, 1), "w": round(u["w"] * scale, 1)},
        "captionBox": {"x": 60, "y": cap_y, "w": 880, "h": SAFE["y"] + SAFE["h"] - cap_y},
    }


def build_clip_edl(job: Path, words: list[Word], silences=None) -> dict:
    job = Path(job)
    spec = load_clip(job)
    try:
        made = json.loads((job / "podcast.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        made = None
    if made != window_note(spec):
        raise PrepError("the window changed — run --step prep again")
    if silences is None:
        silences = detect_silences(job / "podcast.mp4")
    fixes = load_fixes(job)
    words = merge_fixes(words, fixes)
    parts_idx = select_parts(words, spec)
    spans, times = clip_spans(words, parts_idx, silences)
    order = [i for idx in parts_idx for i in idx if i in times]
    kept = [Word(words[i].text, words[i].start, words[i].end) for i in order]
    ktimes = [times[i] for i in order]
    duration = round(max((s["outStart"] + s["srcEnd"] - s["srcStart"] for s in spans), default=0.0), 3)
    sc = scr.load_screens(job)
    placed = scr.place_screens(kept, ktimes, sc, duration)
    screens = []
    for p in placed:
        base = {"show": p["show"], "outStart": p["outStart"], "outEnd": p["outEnd"]}
        if p["show"] == "text":
            base["layout"] = scr.fit_text_screen(p["small"], p["big"])
        else:
            base.update(_proof(job, p))
        screens.append(base)
    text_spans = [(s["outStart"], s["outEnd"]) for s in screens if s["show"] == "text"]
    units = scr.caption_units(kept, ktimes, sc["key"], lambda t: t, text_spans)
    parts = [_join([words[i].text for i in idx if i in times]) for idx in parts_idx]
    v = CLIP["video"]
    c = CLIP["caption"]
    return {
        "format": "clip",
        "fps": FPS,
        "width": WIDTH,
        "height": HEIGHT,
        "video": "job/podcast.mp4",
        "videoBox": {"x": 0, "y": v["y"], "w": v["w"], "h": v["h"]},
        "duration": duration,
        "safe": SAFE,
        "caption": {"x": 60, "y": c["y"], "w": 880, "h": c["h"]},
        "spans": spans,
        "units": units,
        "screens": screens,
        "parts": parts,
        "keys": list(sc["key"]),
    }


def write_clip_review(edl: dict, path: Path) -> None:
    """Plain sheet for Juan: the words kept, the key words, each screen, the captions."""
    lines = ["# Edited clip — check before render", "", f"Length: {edl['duration']:.1f} s", "", "## Words kept, part by part", ""]
    for n, text in enumerate(edl["parts"], start=1):
        lines.append(f"{n}. {text}")
    lines += ["", "## Key words (big and purple), in order", ""]
    lines += [f"- {k}" for k in edl["keys"]] or ["- none"]
    lines += ["", "## Screens", ""]
    for s in edl["screens"]:
        at = f"at {s['outStart']:.1f} s for {s['outEnd'] - s['outStart']:.1f} s"
        if s["show"] == "text":
            lay = s["layout"]
            small = " / ".join(lay["small"]) or "nothing"
            lines.append(f"- text-only {at}: small: {small}; BIG: {' '.join(lay['big']).upper()}")
        else:
            lines.append(f"- proof picture {Path(s['shot']).name} {at}, with the red line under the marked words")
    if not edl["screens"]:
        lines.append("- none")
    out = []
    for u in edl["units"]:
        out.append(u["text"].upper() if u["key"] else u["text"])
    lines += ["", "## Captions as they appear", "", " ".join(out), ""]
    Path(path).write_text(chr(10).join(lines), encoding="utf-8")
