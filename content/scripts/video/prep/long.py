"""Long video prep: a sharp 2560x1440 working copy, pauses and fillers cut, restarts found, jump-cut zoom."""
from __future__ import annotations

import json
import subprocess
from dataclasses import replace
from pathlib import Path

from .clip import _runs
from .cuts import keep_spans, total
from .edl import LAYOUT
from .pictures import _key
from .long_moments import find_numbers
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


def normalize_wide(src: Path, dst: Path) -> None:
    """Rotate per phone metadata, fill + centre-crop to 2560x1440, 30 fps, H.264/AAC."""
    vf = (
        f"scale={TAKE_W}:{TAKE_H}:force_original_aspect_ratio=increase,"
        f"crop={TAKE_W}:{TAKE_H},fps={FPS},format=yuv420p,setsar=1"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
            "-vf", vf,
            "-c:v", "libx264", "-preset", "medium", "-crf", "18",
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


def long_spans(words: list[Word], restarts: list[dict], silences: list[tuple[float, float]]) -> list[dict]:
    """Cut fillers, approved restarts and pauses over 0.5 s; lay what is left end to end; add the zoom."""
    gone = set()
    for i, w in enumerate(words):
        if _key(w.text) in FILLERS:
            gone.add(i)
        elif any(r["start"] - 0.001 <= w.start < r["end"] - 0.001 for r in restarts):
            gone.add(i)
    kept = [i for i in range(len(words)) if i not in gone]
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
