"""Long video render: pieces rendered one by one (unchanged ones reused), the sound
built from take.mp4 with the same cuts as the picture, then everything joined.

Frame maths copies src/parts/FaceTrack.tsx and src/edl.ts exactly: span i plays the
source from toFrame(srcStart) for toFrame(next.outStart) - toFrame(outStart) frames;
the last span runs to longFrames(duration). toFrame is JS Math.round (half up).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import sys
import wave
from array import array
from pathlib import Path

from .edl import LAYOUT

VIDEO_DIR = Path(__file__).resolve().parents[1]
SRC_DIR = VIDEO_DIR / "src"
LAYOUT_FILE = VIDEO_DIR / "layout.json"
REMOTION_CONFIG = VIDEO_DIR / "remotion.config.ts"
PACKAGE_LOCK = VIDEO_DIR / "package-lock.json"
FONTS_DIR = VIDEO_DIR.parent / "visual" / "assets" / "fonts"  # imported by src/fonts.ts
COMPOSITION = "LongVideo"
PART_SUFFIX = ".part.mp4"  # temp name while Remotion writes a piece; renamed when complete
SAMPLE_RATE = 48000
FADE_SECONDS = 0.005
BLEND = LAYOUT["cut"]["blendFrames"]
BLEND_MAX_REMOVED = LAYOUT["cut"]["blendMaxRemoved"]
# edl fields every piece depends on (spans, moments and the length are handled per piece)
GLOBAL_FIELDS = ("format", "fps", "width", "height", "video", "zoomOriginY", "look")


def to_frame(seconds: float, fps: int) -> int:
    """JS Math.round(seconds * fps): halves round up, not to even."""
    return math.floor(seconds * fps + 0.5)


def long_frames(duration: float, fps: int) -> int:
    """Video length in frames, as edl.ts longFrames and long.split_pieces count it."""
    return max(1, math.ceil(round(duration * fps, 6)))


def _span_frames(spans: list[dict], fps: int, total: int) -> list[tuple[int, int]]:
    """(first output frame, frames owned) per span, as FaceTrack lays them out."""
    out = []
    for i, s in enumerate(spans):
        start = to_frame(s["outStart"], fps)
        until = to_frame(spans[i + 1]["outStart"], fps) if i + 1 < len(spans) else total
        out.append((start, max(1, until - start)))
    return out


def audio_plan(spans: list[dict], fps: int, duration: float) -> list[tuple[int, int]]:
    """Per span: (source start frame, frame count). Counts sum to long_frames(duration)."""
    total = long_frames(duration, fps)
    return [(to_frame(s["srcStart"], fps), own) for s, (_, own) in zip(spans, _span_frames(spans, fps, total))]


def _samples(frame: int, fps: int) -> int:
    """Frame -> sample position at 48 kHz, rounded half up, integer maths."""
    return (2 * frame * SAMPLE_RATE + fps) // (2 * fps)


def _fade(data: array, channels: int, n: int, fade_in: bool, fade_out: bool) -> None:
    length = min(int(SAMPLE_RATE * FADE_SECONDS), n // 2)
    if length <= 0:
        return
    for j in range(length):
        g = j / length
        for c in range(channels):
            if fade_in:
                k = j * channels + c
                data[k] = int(data[k] * g)
            if fade_out:
                k = (n - 1 - j) * channels + c
                data[k] = int(data[k] * g)


def build_audio(take: Path, spans: list[dict], fps: int, dst: Path, duration: float) -> None:
    """take.mp4's sound cut like the picture: 48 kHz s16 stereo WAV, 5 ms fades at each join."""
    take, dst = Path(take), Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    src = dst.with_name(dst.stem + ".source.wav")
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(take), "-map", "0:a:0", "-vn",
         "-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", "-f", "wav", str(src)],
        check=True,
    )
    plan = audio_plan(spans, fps, duration)
    try:
        with wave.open(str(src), "rb") as r, wave.open(str(dst), "wb") as w:
            channels, width = r.getnchannels(), r.getsampwidth()
            w.setnchannels(channels)
            w.setsampwidth(width)
            w.setframerate(SAMPLE_RATE)
            have = r.getnframes()
            done = 0  # output frames written so far
            for i, (start, own) in enumerate(plan):
                n = _samples(done + own, fps) - _samples(done, fps)
                pos = _samples(start, fps)
                chunk = b""
                if pos < have:
                    r.setpos(pos)
                    chunk = r.readframes(n)
                chunk += b"\0" * (n * channels * width - len(chunk))  # past the end of the take: silence
                data = array("h", chunk)
                if sys.byteorder == "big":
                    data.byteswap()
                _fade(data, channels, n, fade_in=i > 0, fade_out=i < len(plan) - 1)
                if sys.byteorder == "big":
                    data.byteswap()
                w.writeframes(data.tobytes())
                done += own
    finally:
        src.unlink(missing_ok=True)


def _blends(a: dict | None, b: dict | None) -> bool:
    return bool(a and b and not b.get("hard") and a.get("zoom") == b.get("zoom")
                and b["srcStart"] - a["srcEnd"] <= BLEND_MAX_REMOVED)


def _hash_file(h, path: Path, name: str) -> None:
    h.update(name.encode() + b"\0")
    h.update(path.read_bytes() if path.is_file() else b"<missing>")
    h.update(b"\0")


def _take_key(job: Path) -> list | None:
    """Identity of job/take.mp4 (mtime_ns + size, like make_short._face_key): a re-prepped
    take never reuses pieces drawn from the old one. Hashing the bytes would be too slow."""
    take = Path(job) / "take.mp4"
    if not take.exists():
        return None
    st = take.stat()
    return [st.st_mtime_ns, st.st_size]


def piece_key(edl: dict, piece: dict, job: Path) -> str:
    """sha256 of everything a piece's frames depend on: its frame range, the spans and
    moments on screen in it, the pictures they show, layout.json and every file in src/."""
    fps = edl["fps"]
    a, b = piece["from"], piece["to"]
    spans = edl["spans"]
    total = long_frames(edl["duration"], fps)
    touching: set[int] = set()
    for i, (start, own) in enumerate(_span_frames(spans, fps, total)):
        tail = BLEND if _blends(spans[i], spans[i + 1] if i + 1 < len(spans) else None) else 0
        if start <= b and start + own - 1 + tail >= a:
            touching.update(j for j in (i - 1, i, i + 1) if 0 <= j < len(spans))  # neighbours set fades and lengths
    moments = [m for m in edl.get("moments", [])
               if to_frame(m["outStart"], fps) <= b and to_frame(m["outEnd"], fps) >= a]
    h = hashlib.sha256()
    record = {
        "range": [a, b],
        "global": {k: edl.get(k) for k in GLOBAL_FIELDS},
        "end": total if b >= total - 1 else None,
        "spans": [spans[j] for j in sorted(touching)],
        "moments": moments,
        "take": _take_key(job),
    }
    h.update(json.dumps(record, sort_keys=True).encode())
    for m in moments:
        for field in ("shot", "logo"):
            if m.get(field):
                name = Path(m[field]).name
                _hash_file(h, Path(job) / "pictures" / name, f"pictures/{name}")
    for f in _render_files():
        _hash_file(h, f, _label(f))
    return h.hexdigest()


def _label(f: Path) -> str:
    """Path relative to content/scripts, so the key doesn't depend on where the repo sits."""
    try:
        return f.resolve().relative_to(VIDEO_DIR.parent).as_posix()
    except ValueError:
        return f.name


def _render_files() -> list[Path]:
    """Files every piece is drawn with: layout, render settings, locked package versions,
    the brand fonts src/fonts.ts imports (whole folder), and every file under src/."""
    fixed = [LAYOUT_FILE, REMOTION_CONFIG, PACKAGE_LOCK]
    fonts = sorted(p for p in FONTS_DIR.rglob("*") if p.is_file()) if FONTS_DIR.is_dir() else []
    src = sorted(p for p in SRC_DIR.rglob("*") if p.is_file())
    return fixed + fonts + src


def _npx() -> str:
    import shutil
    return shutil.which("npx") or ("npx.cmd" if sys.platform == "win32" else "npx")


def _write_index(path: Path, index: dict) -> None:
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(index, indent=1, sort_keys=True), encoding="utf-8")
    os.replace(tmp, path)


def render_pieces(job: Path, edl: dict, bundle: Path, run=subprocess.run) -> list[Path]:
    """Render each piece muted from one pre-built bundle; reuse a piece whose key and file
    match out/pieces/index.json. A piece counts only once Remotion finished and it was renamed."""
    job = Path(job)
    edl_path = job / "edl.json"
    pieces_dir = job / "out" / "pieces"
    pieces_dir.mkdir(parents=True, exist_ok=True)
    index_path = pieces_dir / "index.json"
    try:
        index = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        index = {}
    count = len(edl["pieces"])
    for f in pieces_dir.iterdir():  # leftovers: a crashed render's temp file, pieces past the end
        if f.name.endswith(PART_SUFFIX):
            f.unlink()
        elif f.suffix == ".mp4" and f.stem.isdigit() and not 1 <= int(f.stem) <= count:
            f.unlink()
    index = {k: v for k, v in index.items() if k.isdigit() and 1 <= int(k) <= count}
    _write_index(index_path, index)
    out: list[Path] = []
    for n, piece in enumerate(edl["pieces"], start=1):
        name = f"{n:03d}"
        final = pieces_dir / f"{name}.mp4"
        key = piece_key(edl, piece, job)
        if index.get(str(n)) == key and final.exists():
            print(f"piece {n}/{count}: unchanged, reused", flush=True)
            out.append(final)
            continue
        if str(n) in index or final.exists():  # stale: forget it before rendering over it
            index.pop(str(n), None)
            _write_index(index_path, index)
            final.unlink(missing_ok=True)
        tmp = pieces_dir / f"{name}{PART_SUFFIX}"
        print(f"piece {n}/{count}: rendering frames {piece['from']}-{piece['to']}", flush=True)
        try:
            run(
                [_npx(), "remotion", "render", str(bundle), COMPOSITION, str(tmp),
                 f"--props={edl_path}", f"--frames={piece['from']}-{piece['to']}", "--muted"],
                cwd=VIDEO_DIR, check=True,
            )
            if not tmp.exists():
                raise RuntimeError(f"Remotion finished piece {n} but wrote no {tmp.name}.")
            os.replace(tmp, final)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
        index[str(n)] = key
        _write_index(index_path, index)
        out.append(final)
    return out


def join(pieces: list[Path], audio: Path, dst: Path) -> None:
    """Pieces end to end (video copied, not re-encoded) with the audio as AAC 192k."""
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    listing = dst.with_name(dst.stem + ".concat.txt")
    lines = []
    for p in pieces:
        path = Path(p).resolve().as_posix().replace("'", r"'\''")
        lines.append(f"file '{path}'")
    listing.write_text("\n".join(lines) + "\n", encoding="utf-8")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing),
             "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
             "-c:a", "aac", "-b:a", "192k", "-ar", str(SAMPLE_RATE), "-movflags", "+faststart", str(dst)],
            check=True,
        )
    finally:
        listing.unlink(missing_ok=True)
