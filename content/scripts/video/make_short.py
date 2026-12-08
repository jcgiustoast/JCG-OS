"""Raw recording in, finished ranking short out.

    python content/scripts/video/make_short.py ranking <job_dir> --step prep|render|all [--whisper-model small]

Job folder: raw/ (one recording), shots/ (1.png, 2.png, ...; optional redact.json).
prep   -> face.mp4, words.json, edl.json, review.md
render -> out/render.mp4 (Remotion), out/<job-name>.mp4 (loudness -14 LUFS, checked)

    python content/scripts/video/make_short.py transparent <job_dir> --step prep|plan|matte|render|all

prep   -> face.mp4, words.json, pictures.json (stub, never overwritten)
plan   -> edl.json, review.md (needs headline.txt and Claude's pictures.json)
matte  -> matte/*.webm (cut-out of Juan for each full-screen picture, GPU)
render -> as ranking; "all" for transparent = plan, matte, render

    python content/scripts/video/make_short.py clip <job_dir> --step prep|plan|stills|render|all [--fresh-words]

Job folder: clip.json (hand-written: source, window, parts, drop; optional vocab, focus, per-part focus),
screens.json (key words; text, proof and chart screens), pictures/, fixes.json.
prep   -> podcast.mp4 (window cut wide, 1920x1080; only re-cut when the window changes), podcast.json,
          words.json (whisper medium.en listening for ums; kept if it exists, so hand fixes stay —
          --fresh-words redoes it and keeps the old one as words-old.json), screens.json (stub, never overwritten)
plan   -> edl.json (spans, shots, caption groups, screens), review.md (needs clip.json and screens.json)
stills -> stills/still-01.png, ... and stills/sheet-1.png (every screen, a close shot, a few captions)
render -> as ranking; "all" for clip = plan, render. No matte step.

Every render reads the job's own media folder (<job>/.stage/public, passed as --public-dir).
--whisper-model defaults to medium.en for clip and small for the others.

    python content/scripts/video/make_short.py long <job_dir> --step prep|plan|sheet|render|all

Job folder: raw/ (one recording), moments.json (stub, then hand-edited), pictures/, fixes.json.
prep   -> take.mp4 (2560x1440), words.json, suggestions.json, moments.json (stub, never overwritten)
plan   -> edl.json, review.md (needs Claude's moments.json)
sheet  -> sheet/sheet-1.png, ... (one still per moment, for approval)
render -> out/pieces/ (reused when unchanged), out/<job-name>.mp4 (1920x1080, -14 LUFS, checked);
         joined.mp4 and out/bundle are deleted once the final file passes
"all" for long = plan, sheet, render. No matte step.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

VIDEO_DIR = Path(__file__).resolve().parent
REPO = VIDEO_DIR.parents[2]
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

from content.scripts.video.prep.edl import (  # noqa: E402
    PrepError,
    build_ranking_edl,
    check_pictures_usable,
    write_review,
)
from content.scripts.video.prep import screens as clip_screens  # noqa: E402
from content.scripts.video.prep.clip import (  # noqa: E402
    CLIP,
    build_clip_edl,
    cut_window,
    load_clip,
    um_prompt,
    window_note,
    write_clip_review,
)
from content.scripts.video.prep.long import (  # noqa: E402
    build_long_edl,
    normalize_wide,
    write_long_review,
    write_moments_stub,
    write_suggestions,
)
from content.scripts.video.prep import long_render  # noqa: E402
from content.scripts.video.prep.media import FPS, HEIGHT, WIDTH, normalize, probe  # noqa: E402
from content.scripts.video.prep.sheet import contact_sheet  # noqa: E402
from content.scripts.video.prep.pictures import write_stub  # noqa: E402
from content.scripts.video.prep.transparent import (  # noqa: E402
    build_transparent_edl,
    matte_jobs,
    write_transparent_review,
)
from content.scripts.video.prep.words import load_words, save_words  # noqa: E402

VIDEO_EXTS = {".mp4", ".mov", ".m4v", ".mkv", ".webm"}
CLIP_WHISPER = CLIP["whisper"]  # the edited clip listens with a bigger model, so the ums get written down
WHISPER_DEFAULT = "small"
STAGE = ".stage"  # each job's own folder Remotion reads from: <job>/.stage/public/job/...
MATTE_PY = VIDEO_DIR / ".venv-matte" / "Scripts" / "python.exe"
MATTE_MODEL = VIDEO_DIR / "models" / "rvm_resnet50_fp32.onnx"
COMPOSITIONS = {"ranking": "Ranking", "transparent": "TransparentBackground", "clip": "EditedClip"}
TARGET_LUFS = -14.0
LUFS_TOLERANCE = 1.0


class RenderError(Exception):
    """The finished file doesn't meet the output spec."""


class StepFailed(RenderError):
    """A tool (Remotion, ffmpeg) stopped part-way; the message says what to do next."""


def find_recording(job: Path) -> Path:
    raw = job / "raw"
    videos = sorted(p for p in raw.iterdir() if p.suffix.lower() in VIDEO_EXTS) if raw.is_dir() else []
    if not videos:
        raise PrepError(f"No recording found in {raw}. Put exactly one video file there.")
    if len(videos) > 1:
        names = ", ".join(p.name for p in videos)
        raise PrepError(f"Found {len(videos)} recordings in {raw} ({names}). Keep exactly one.")
    return videos[0]


def prep(job: Path, whisper_model: str = "small") -> Path:
    from content.scripts.video.prep.transcribe import transcribe  # loads whisper; keep lazy

    job = Path(job)
    recording = find_recording(job)
    face = job / "face.mp4"
    print(f"normalising {recording.name} -> face.mp4", flush=True)
    normalize(recording, face)
    print(f"transcribing (whisper {whisper_model})", flush=True)
    words = transcribe(face, model=whisper_model)
    save_words(words, job / "words.json")
    edl = build_ranking_edl(job, words)
    edl_path = job / "edl.json"
    edl_path.write_text(json.dumps(edl, indent=1, ensure_ascii=False), encoding="utf-8")
    write_review(edl, job / "review.md")
    print(f"review: {job / 'review.md'}", flush=True)
    return edl_path


def prep_transparent(job: Path, whisper_model: str = "small") -> None:
    from content.scripts.video.prep.transcribe import transcribe  # loads whisper; keep lazy

    job = Path(job)
    recording = find_recording(job)
    if (job / "shots").is_dir():
        check_pictures_usable(job / "shots")
    face = job / "face.mp4"
    print(f"normalising {recording.name} -> face.mp4", flush=True)
    normalize(recording, face)
    print(f"transcribing (whisper {whisper_model})", flush=True)
    words = transcribe(face, model=whisper_model)
    save_words(words, job / "words.json")
    # The old edit list was timed against the old recording; drop it so nothing renders from it.
    for old in ("edl.json", "review.md"):
        (job / old).unlink(missing_ok=True)
    if write_stub(job):
        print("pictures.json ready for words", flush=True)
    else:
        print("kept your pictures.json", flush=True)


def plan_transparent(job: Path) -> Path:
    job = Path(job)
    words_path = job / "words.json"
    if not words_path.exists():
        raise PrepError(f"No words.json in {job}. Run --step prep first.")
    edl = build_transparent_edl(job, load_words(words_path), None)
    edl_path = job / "edl.json"
    edl_path.write_text(json.dumps(edl, indent=1, ensure_ascii=False), encoding="utf-8")
    write_transparent_review(edl, job / "review.md")
    print(f"review: {job / 'review.md'}", flush=True)
    return edl_path


def prep_clip(job: Path, whisper_model: str = CLIP_WHISPER, fresh_words: bool = False) -> None:
    """Cut the window and listen to it — but only redo what changed: podcast.mp4 when the window or
    source changed, words.json when it's missing, the window changed, or fresh_words (Juan's hand
    fixes in words.json survive a re-run; the old file is kept as words-old.json)."""
    from content.scripts.video.prep.transcribe import transcribe  # loads whisper; keep lazy

    job = Path(job)
    spec = load_clip(job)
    podcast = job / "podcast.mp4"
    note_path = job / "podcast.json"
    words_path = job / "words.json"
    try:
        made = json.loads(note_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        made = None
    new_window = not podcast.is_file() or made != window_note(spec)
    if new_window:
        note_path.unlink(missing_ok=True)  # a half-cut file must never pass as the right window
        print(f"cutting the window {spec.window[0]:g}-{spec.window[1]:g} s -> podcast.mp4", flush=True)
        cut_window(spec.source, spec.window, podcast)
        note_path.write_text(json.dumps(window_note(spec)), encoding="utf-8")
    else:
        print("kept podcast.mp4 (the window didn't change)", flush=True)
    relisten = new_window or fresh_words or not words_path.exists()
    if relisten:
        if words_path.exists():
            shutil.copy2(words_path, job / "words-old.json")
            print("old words kept as words-old.json", flush=True)
        print(f"transcribing (whisper {whisper_model}, listening for ums)", flush=True)
        words = transcribe(podcast, model=whisper_model, condition_on_previous_text=False,
                           initial_prompt=um_prompt(spec.vocab))
        save_words(words, words_path)
    else:
        print("kept your words.json (hand fixes stay); --fresh-words to redo", flush=True)
    if new_window or relisten:  # the old edit list was timed against the old cut or words
        for old in ("edl.json", "review.md"):
            (job / old).unlink(missing_ok=True)
    if clip_screens.write_stub(job):
        print("screens.json ready", flush=True)
    else:
        print("kept your screens.json", flush=True)


def plan_clip(job: Path) -> Path:
    job = Path(job)
    words_path = job / "words.json"
    if not words_path.exists():
        raise PrepError(f"No words.json in {job}. Run --step prep first.")
    edl = build_clip_edl(job, load_words(words_path), None)
    edl_path = job / "edl.json"
    edl_path.write_text(json.dumps(edl, indent=1, ensure_ascii=False), encoding="utf-8")
    write_clip_review(edl, job / "review.md")
    print(f"review: {job / 'review.md'}", flush=True)
    return edl_path


def prep_long(job: Path, whisper_model: str = "small") -> None:
    from content.scripts.video.prep.transcribe import transcribe  # loads whisper; keep lazy

    job = Path(job)
    # Drop the old edit list first: it was timed against the old take, even if this prep fails half-way.
    for old in ("edl.json", "review.md"):
        (job / old).unlink(missing_ok=True)
    recording = find_recording(job)
    take = job / "take.mp4"
    print(f"normalising {recording.name} -> take.mp4 (2560x1440)", flush=True)
    normalize_wide(recording, take)
    print(f"transcribing (whisper {whisper_model})", flush=True)
    words = transcribe(take, model=whisper_model, condition_on_previous_text=False)
    save_words(words, job / "words.json")
    write_suggestions(job, words)
    if write_moments_stub(job):
        print("moments.json ready", flush=True)
    else:
        print("kept your moments.json", flush=True)


def plan_long(job: Path) -> Path:
    job = Path(job)
    words_path = job / "words.json"
    if not words_path.exists():
        raise PrepError(f"No words.json in {job}. Run --step prep first.")
    edl = build_long_edl(job, load_words(words_path), None)
    edl_path = job / "edl.json"
    edl_path.write_text(json.dumps(edl, indent=1, ensure_ascii=False), encoding="utf-8")
    write_long_review(edl, job / "review.md")
    print(f"review: {job / 'review.md'}", flush=True)
    return edl_path


PLAN_INPUTS = ("words.json", "pictures.json", "fixes.json", "headline.txt", "shots/redact.json")
CLIP_INPUTS = ("words.json", "clip.json", "screens.json", "fixes.json")
LONG_INPUTS = ("words.json", "moments.json", "fixes.json", "take.mp4")


def _with_pictures(job: Path, inputs: tuple[str, ...]) -> tuple[str, ...]:
    pics = job / "pictures"
    extra = sorted(f"pictures/{p.name}" for p in pics.iterdir() if p.is_file()) if pics.is_dir() else []
    return inputs + tuple(extra)


def _clip_inputs(job: Path) -> tuple[str, ...]:
    return _with_pictures(job, CLIP_INPUTS)


def _long_inputs(job: Path) -> tuple[str, ...]:
    return _with_pictures(job, LONG_INPUTS)


def _require_fresh_edl(job: Path, inputs: tuple[str, ...] | None = None) -> None:
    """Stop if the edit list is missing or older than anything it was built from."""
    inputs = inputs or PLAN_INPUTS
    edl_path = job / "edl.json"
    if not edl_path.exists():
        raise PrepError(f"No edl.json in {job}. Run --step plan first.")
    built = edl_path.stat().st_mtime
    newer = [n for n in inputs if (job / n).exists() and (job / n).stat().st_mtime > built]
    if newer:
        raise PrepError(
            f"The edit list is out of date: {', '.join(Path(n).name for n in newer)} changed after it was made. "
            "Run --step plan again."
        )


def _face_key(job: Path) -> list | None:
    """Identity of the current face.mp4, so cut-outs made from another take are never reused."""
    face = Path(job) / "face.mp4"
    if not face.exists():
        return None
    st = face.stat()
    return [st.st_mtime_ns, st.st_size]


def matte_transparent(job: Path) -> None:
    job = Path(job)
    _require_fresh_edl(job)
    edl_path = job / "edl.json"
    todo = matte_jobs(json.loads(edl_path.read_text(encoding="utf-8")))
    if todo and not (MATTE_PY.exists() and MATTE_MODEL.exists()):
        raise PrepError("Cut-out tool isn't set up — run setup_matte.ps1")
    matte_dir = job / "matte"
    matte_dir.mkdir(exist_ok=True)
    index_path = matte_dir / "index.json"
    try:
        index = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        index = {}
    face_key = _face_key(job)
    wanted = {Path(m["out"]).name for m in todo}
    for f in matte_dir.iterdir():
        if f.name != "index.json" and f.name not in wanted:
            f.unlink()
            index.pop(f.name, None)
    index = {k: v for k, v in index.items() if k in wanted}
    index_path.write_text(json.dumps(index, indent=1), encoding="utf-8")
    for m in todo:
        name = Path(m["out"]).name
        rec = {"start": m["start"], "end": m["end"], "face": face_key}
        if index.get(name) == rec and (job / m["out"]).exists():
            print(f"cut-out {name}: already done", flush=True)
            continue
        # drop the record first, so a crash can't leave a half-written clip counted as done
        index.pop(name, None)
        index_path.write_text(json.dumps(index, indent=1), encoding="utf-8")
        print(f"cutting out {name} ({m['start']:.2f}-{m['end']:.2f} s)", flush=True)
        res = subprocess.run(
            [str(MATTE_PY), "-I", str(VIDEO_DIR / "matte.py"), str(job / "face.mp4"),
             str(job / m["out"]), "--start", str(m["start"]), "--end", str(m["end"]),
             "--model", str(MATTE_MODEL)],
        )
        if res.returncode != 0:
            raise PrepError(f"The cut-out tool failed on {name} (exit {res.returncode}).")
        index[name] = rec
        index_path.write_text(json.dumps(index, indent=1), encoding="utf-8")


def _stage_media(job: Path, kind: str = "ranking") -> Path:
    """Put this job's media where Remotion reads it: <job>/.stage/public/job/. Each job has its own
    folder, so two renders at once can't trip over each other. Returns the folder to pass as --public-dir."""
    job = Path(job)
    if kind in ("ranking", "transparent") and not (job / "shots").is_dir():
        raise PrepError(f"The shots folder is missing in {job}. Put the screenshots in shots/.")
    public = job / STAGE / "public"
    staged = public / "job"
    if staged.exists():
        shutil.rmtree(staged)
    staged.mkdir(parents=True)
    for name in ("face.mp4", "podcast.mp4", "take.mp4"):  # videos can be GBs: link them, copy only if that fails
        if (job / name).is_file():
            try:
                os.link(job / name, staged / name)
            except OSError:
                shutil.copy2(job / name, staged / name)
    for name in ("shots", "matte", "pictures"):
        if (job / name).is_dir():
            shutil.copytree(job / name, staged / name)
    return public


def _npx() -> str:
    return shutil.which("npx") or ("npx.cmd" if sys.platform == "win32" else "npx")


def _loudnorm(src: Path, dst: Path) -> None:
    """Two-pass EBU R128 loudness to -14 LUFS; video stream copied untouched."""
    target = f"I={TARGET_LUFS}:TP=-1:LRA=11"
    first = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(src),
         "-af", f"loudnorm={target}:print_format=json", "-f", "null", "-"],
        check=True, capture_output=True, text=True,
    )
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", first.stderr)
    if not m:
        raise RenderError("Couldn't measure loudness (ffmpeg loudnorm gave no stats).")
    stats = json.loads(m.group())
    second = (
        f"loudnorm={target}:measured_I={stats['input_i']}:measured_TP={stats['input_tp']}"
        f":measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}"
        f":offset={stats['target_offset']}:linear=true"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-af", second,
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
         "-movflags", "+faststart", str(dst)],
        check=True,
    )


def check_output(path: Path) -> dict:
    """Size, frame rate and integrated loudness (LUFS) of a finished file."""
    info = probe(path)
    meter = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
         "-filter_complex", "ebur128", "-f", "null", "-"],
        check=True, capture_output=True, text=True,
    ).stderr
    summary = meter[meter.rfind("Summary:"):]
    m = re.search(r"I:\s*(-?[\d.]+|-inf)\s*LUFS", summary)
    if not m:
        raise RenderError(f"Couldn't read loudness of {path}.")
    lufs = float(m.group(1)) if m.group(1) != "-inf" else float("-inf")
    return {"width": info["width"], "height": info["height"], "fps": info["fps"], "lufs": lufs}


def render(job: Path, fmt: str | None = None) -> Path:
    job = Path(job).resolve()
    edl_path = job / "edl.json"
    if not edl_path.exists():
        step = "plan" if fmt in ("transparent", "clip", "long") else "prep"
        raise PrepError(f"No edl.json in {job}. Run --step {step} first.")
    edl = json.loads(edl_path.read_text(encoding="utf-8"))
    kind = edl.get("format", "ranking")
    if fmt and fmt != kind:
        raise PrepError(f"this job's edit list is a {kind} short, not {fmt}.")
    if kind == "long":
        return render_long(job)
    if kind == "clip":
        _require_fresh_edl(job, _clip_inputs(job))
    elif kind == "transparent":
        _require_fresh_edl(job)
    try:
        index = json.loads((job / "matte" / "index.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        index = {}
    for p in edl.get("pictures", []):
        m = p.get("matte")
        if not m:
            continue
        name = Path(m["file"]).name
        rec = index.get(name)
        fresh = (job / "matte" / name).exists() and rec and (rec["start"], rec["end"]) == (m["srcStart"], m["srcEnd"]) and rec.get("face") == _face_key(job)
        if not fresh:
            raise PrepError(f"Picture {p['picture']} needs its cut-out but the matte file is missing or out of date. Run --step matte.")
    public = _stage_media(job, kind)
    out_dir = job / "out"
    out_dir.mkdir(exist_ok=True)
    raw_render = out_dir / "render.mp4"

    started = time.monotonic()
    subprocess.run(
        [_npx(), "remotion", "render", "src/index.ts", COMPOSITIONS[kind], str(raw_render),
         f"--props={edl_path}", f"--public-dir={public}"],
        cwd=VIDEO_DIR, check=True,
    )
    print(f"remotion render took {time.monotonic() - started:.1f} s", flush=True)

    final = out_dir / f"{job.name}.mp4"
    _loudnorm(raw_render, final)

    info = check_output(final)
    problems = []
    if (info["width"], info["height"]) != (WIDTH, HEIGHT):
        problems.append(f"size {info['width']}x{info['height']}, want {WIDTH}x{HEIGHT}")
    if abs(info["fps"] - FPS) > 0.01:
        problems.append(f"{info['fps']} fps, want {FPS}")
    if abs(info["lufs"] - TARGET_LUFS) > LUFS_TOLERANCE:
        problems.append(f"loudness {info['lufs']} LUFS, want {TARGET_LUFS} +/- {LUFS_TOLERANCE}")
    if problems:
        raise RenderError(f"{final} is off: " + "; ".join(problems))
    print(f"done: {final} ({info['width']}x{info['height']}, {info['fps']:g} fps, "
          f"{info['lufs']} LUFS)", flush=True)
    return final


def _load_long_edl(job: Path) -> dict:
    """The long video's edit list, refused when missing, not long, or older than what it was built from."""
    job = Path(job).resolve()
    edl_path = job / "edl.json"
    if not edl_path.exists():
        raise PrepError(f"No edl.json in {job}. Run --step plan first.")
    edl = json.loads(edl_path.read_text(encoding="utf-8"))
    if edl.get("format") != "long":
        raise PrepError(f"this job's edit list is a {edl.get('format', 'ranking')} short, not long.")
    _require_fresh_edl(job, _long_inputs(job))
    _require_pictures(job, edl)
    return edl


SHOW_NAMES = {"proof": "brand page", "tweet": "tweet", "number": "number pill", "card": "lesson card"}


def _mmss(t: float) -> str:
    t = max(0, int(t))
    return f"{t // 60:02d}:{t % 60:02d}"


def _what(m: dict) -> str:
    return f"the {SHOW_NAMES.get(m['show'], m['show'])} at {_mmss(m['outStart'])}"


def _require_pictures(job: Path, edl: dict) -> None:
    """Every picture and logo the edit list shows must still be in pictures/."""
    for m in edl.get("moments", []):
        for field, thing in (("shot", "picture"), ("logo", "logo")):
            if m.get(field) and not (job / "pictures" / Path(m[field]).name).is_file():
                raise PrepError(f"the {thing} for {_what(m)} is missing — put it back or run plan again")


def _bundle_long(job: Path) -> Path:
    """Stage take.mp4 + pictures/, then build the Remotion bundle once (pieces and stills share it)."""
    job = Path(job).resolve()
    public = _stage_media(job, "long")
    bundle = job / "out" / "bundle"
    if bundle.exists():
        shutil.rmtree(bundle)
    bundle.parent.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    try:
        subprocess.run([_npx(), "remotion", "bundle", "src/index.ts", "--out-dir", str(bundle),
                        f"--public-dir={public}"],
                       cwd=VIDEO_DIR, check=True)
    except (subprocess.CalledProcessError, OSError) as e:
        raise StepFailed("couldn't prepare the video project for Remotion (the bundle step stopped) — "
                         "run the step again; if it stops again, the messages above say why") from e
    print(f"remotion bundle took {time.monotonic() - started:.1f} s", flush=True)
    return bundle


def _sheet_label(m: dict) -> str:
    """'mm:ss — what it is — what it says', in plain words (no file names) for Juan's approval."""
    mmss = _mmss(m["outStart"])
    if m["show"] == "number":
        what = f"number pill — {m['text']}"
    elif m["show"] == "card":
        lay = m["layout"]
        small = f"small: “{lay['small']}”, " if lay.get("small") else ""
        what = f"lesson card — {small}big: “{' '.join(lay['big'])}”"
    else:
        kind = "brand page" if m["show"] == "proof" else "tweet"
        what = f"{kind} — “{m['said']}”"
    return f"{mmss} — {what}"


def _mid_frame(m: dict, fps: int) -> int:
    """The moment's middle frame (half-up, as long_render.to_frame), kept inside the moment."""
    a, b = long_render.to_frame(m["outStart"], fps), long_render.to_frame(m["outEnd"], fps)
    mid = long_render.to_frame((m["outStart"] + m["outEnd"]) / 2, fps)
    return min(max(mid, a), max(a, b - 1))


def sheet_long(job: Path, bundle: Path | None = None) -> list[Path]:
    """One still per moment, tiled into sheet/sheet-1.png, ... for Juan to approve before render."""
    job = Path(job).resolve()
    edl = _load_long_edl(job)
    sheet_dir = job / "sheet"
    if sheet_dir.exists():
        shutil.rmtree(sheet_dir)
    sheet_dir.mkdir()
    moments = edl.get("moments", [])
    if not moments:
        print("no moments to show, so no sheet", flush=True)
        return []
    bundle = bundle or _bundle_long(job)
    stills, labels = [], []
    for n, m in enumerate(moments, start=1):
        still = sheet_dir / f"moment-{n:02d}.png"
        try:
            subprocess.run(
                [_npx(), "remotion", "still", str(bundle), long_render.COMPOSITION, str(still),
                 f"--props={job / 'edl.json'}", f"--frame={_mid_frame(m, edl['fps'])}"],
                cwd=VIDEO_DIR, check=True,
            )
        except (subprocess.CalledProcessError, OSError) as e:
            raise StepFailed(f"couldn't draw the still for {_what(m)} — run sheet again; "
                             "if it stops again, the messages above say why") from e
        stills.append(still)
        labels.append(_sheet_label(m))
    pages = contact_sheet(stills, labels, sheet_dir)
    for p in pages:
        print(f"sheet: {p}", flush=True)
    return pages


CLIP_SCREEN_NAMES = {"proof": "example picture"}


def _clip_screen_label(s: dict) -> str:
    if s["show"] == "text":
        return f"text-only: {' '.join(s['layout']['big']).upper()}"
    if s["show"] == "chart":
        return f"chart: {s['title']}"
    return CLIP_SCREEN_NAMES.get(s["show"], s["show"])


def clip_still_picks(edl: dict) -> list[tuple[int, str]]:
    """(frame, plain label) for the approval stills: the middle of each screen, the middle of the
    first close shot, the first big key word and two ordinary caption groups spread over the clip
    (ones not under a screen). In time order, one per frame."""
    fps = edl["fps"]
    screens = edl.get("screens", [])
    picks: list[tuple[int, str]] = []

    def add(m: dict, what: str) -> None:
        frame = _mid_frame(m, fps)
        picks.append((frame, f"{_mmss(frame / fps)} — {what}"))

    for s in screens:
        add(s, _clip_screen_label(s))
    close = next((sh for sh in edl.get("shots", []) if sh["zoom"] > 1), None)
    if close:
        add(close, "close shot")
    units = edl.get("units", [])
    key = next((u for u in units if u["key"]), None)
    if key:
        add(key, f"captions: {key['text'].upper()}")

    def bare(u: dict) -> bool:
        mid = (u["outStart"] + u["outEnd"]) / 2
        return not any(s["outStart"] <= mid < s["outEnd"] for s in screens)

    groups = [u for u in units if not u["key"] and bare(u)]
    if groups:
        for u in {id(groups[len(groups) // 3]): groups[len(groups) // 3],
                  id(groups[2 * len(groups) // 3]): groups[2 * len(groups) // 3]}.values():
            add(u, f"captions: {u['text']}")
    seen: set[int] = set()
    out = []
    for frame, label in sorted(picks):
        if frame not in seen:
            seen.add(frame)
            out.append((frame, label))
    return out


def _bundle_clip(job: Path) -> Path:
    """Stage the clip's media, then build the Remotion bundle once for all the stills."""
    public = _stage_media(job, "clip")
    bundle = job / STAGE / "bundle"
    if bundle.exists():
        shutil.rmtree(bundle)
    started = time.monotonic()
    try:
        subprocess.run([_npx(), "remotion", "bundle", "src/index.ts", "--out-dir", str(bundle),
                        f"--public-dir={public}"],
                       cwd=VIDEO_DIR, check=True)
    except (subprocess.CalledProcessError, OSError) as e:
        raise StepFailed("couldn't prepare the video project for Remotion (the bundle step stopped) — "
                         "run the step again; if it stops again, the messages above say why") from e
    print(f"remotion bundle took {time.monotonic() - started:.1f} s", flush=True)
    return bundle


def stills_clip(job: Path) -> list[Path]:
    """A few frames of the finished clip — every screen, a close shot, some captions — on a contact
    sheet in stills/, for Juan to look at before the full render."""
    job = Path(job).resolve()
    edl_path = job / "edl.json"
    if not edl_path.exists():
        raise PrepError(f"No edl.json in {job}. Run --step plan first.")
    edl = json.loads(edl_path.read_text(encoding="utf-8"))
    if edl.get("format") != "clip":
        raise PrepError(f"this job's edit list is a {edl.get('format', 'ranking')} short, not clip.")
    _require_fresh_edl(job, _clip_inputs(job))
    picks = clip_still_picks(edl)
    out = job / "stills"
    out.mkdir(exist_ok=True)
    for old in out.glob("still-*.png"):
        old.unlink()
    if not picks:
        print("nothing to show, so no stills", flush=True)
        return []
    bundle = _bundle_clip(job)
    stills, labels = [], []
    for n, (frame, label) in enumerate(picks, start=1):
        still = out / f"still-{n:02d}.png"
        try:
            subprocess.run(
                [_npx(), "remotion", "still", str(bundle), COMPOSITIONS["clip"], str(still),
                 f"--props={edl_path}", f"--frame={frame}"],
                cwd=VIDEO_DIR, check=True,
            )
        except (subprocess.CalledProcessError, OSError) as e:
            raise StepFailed(f"couldn't draw the still at {label.split(' — ')[0]} — run stills again; "
                             "if it stops again, the messages above say why") from e
        stills.append(still)
        labels.append(label)
    pages = contact_sheet(stills, labels, out, tile=(360, 640))
    for p in pages:
        print(f"stills: {p}", flush=True)
    return pages


def _timed(run):
    def timed(cmd, **kw):
        started = time.monotonic()
        res = run(cmd, **kw)
        print(f"  took {time.monotonic() - started:.1f} s", flush=True)
        return res
    return timed


def render_long(job: Path, bundle: Path | None = None) -> Path:
    """Pieces (unchanged ones reused) -> sound from the same cuts -> joined -> -14 LUFS -> checked."""
    job = Path(job).resolve()
    edl = _load_long_edl(job)
    if not (job / "take.mp4").is_file():
        raise PrepError(f"There is no take.mp4 in {job}. Run --step prep first.")
    started = time.monotonic()
    bundle = bundle or _bundle_long(job)
    count = len(edl["pieces"])
    starts = {f"--frames={p['from']}-{p['to']}": n for n, p in enumerate(edl["pieces"], start=1)}
    current = {"n": None}

    def run_piece(cmd, **kw):
        current["n"] = next((starts[c] for c in cmd if c in starts), None)
        return subprocess.run(cmd, **kw)

    try:
        pieces = long_render.render_pieces(job, edl, bundle, run=_timed(run_piece))
    except (subprocess.CalledProcessError, OSError, RuntimeError) as e:
        where = f"on chunk {current['n']} of {count}" if current["n"] else "before the first chunk"
        raise StepFailed(f"the render stopped {where} — finished chunks are kept; "
                         "run render again to continue") from e
    out_dir = job / "out"
    audio = out_dir / "audio.wav"
    final = out_dir / f"{job.name}.mp4"
    try:
        print("building the sound from take.mp4", flush=True)
        long_render.build_audio(job / "take.mp4", edl["spans"], edl["fps"], audio, edl["duration"])
        joined = out_dir / "joined.mp4"
        long_render.join(pieces, audio, joined)
        audio.unlink(missing_ok=True)
        _loudnorm(joined, final)
        print(f"long video render took {time.monotonic() - started:.1f} s", flush=True)
        info = check_output(final)
    except (subprocess.CalledProcessError, OSError) as e:
        raise StepFailed("all chunks are rendered, but adding the sound and joining them stopped — "
                         "finished chunks are kept; run render again to continue") from e
    problems = []
    want_w, want_h, want_fps = edl["width"], edl["height"], edl["fps"]
    if (info["width"], info["height"]) != (want_w, want_h):
        problems.append(f"size {info['width']}x{info['height']}, want {want_w}x{want_h}")
    if abs(info["fps"] - want_fps) > 0.01:
        problems.append(f"{info['fps']} fps, want {want_fps}")
    if abs(info["lufs"] - TARGET_LUFS) > LUFS_TOLERANCE:
        problems.append(f"loudness {info['lufs']} LUFS, want {TARGET_LUFS} +/- {LUFS_TOLERANCE}")
    if problems:
        raise RenderError(f"{final} is off: " + "; ".join(problems))
    print(f"done: {final} ({info['width']}x{info['height']}, {info['fps']:g} fps, "
          f"{info['lufs']} LUFS)", flush=True)
    # The final file passed: drop the big in-between copies (pieces stay, so a fix re-renders fast).
    joined.unlink(missing_ok=True)
    shutil.rmtree(out_dir / "bundle", ignore_errors=True)
    return final


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("format", choices=["ranking", "transparent", "clip", "long"])
    ap.add_argument("job", type=Path)
    ap.add_argument("--step", choices=["prep", "plan", "matte", "sheet", "stills", "render", "all"], default="all")
    ap.add_argument("--whisper-model", default=None,
                    help=f"speech model for prep (default: {CLIP_WHISPER} for clip, {WHISPER_DEFAULT} otherwise)")
    ap.add_argument("--fresh-words", action="store_true",
                    help="clip prep: transcribe again even though words.json exists (it is kept as words-old.json)")
    args = ap.parse_args(argv)
    model = args.whisper_model or (CLIP_WHISPER if args.format == "clip" else WHISPER_DEFAULT)

    try:
        if args.step == "sheet" and args.format != "long":
            raise PrepError(f"Only the long video has a sheet step, not the {args.format} short.")
        if args.step == "stills" and args.format != "clip":
            what = "long video" if args.format == "long" else f"{args.format} short"
            raise PrepError(f"Only the edited clip has a stills step, not the {what}.")
        if args.format == "long":
            if args.step == "matte":
                raise PrepError("The long video has no matte step. Use prep, plan, sheet or render.")
            if args.step == "prep":
                prep_long(args.job, model)
            elif args.step == "plan":
                plan_long(args.job)
            elif args.step == "sheet":
                sheet_long(args.job)
            elif args.step == "render":
                render(args.job, "long")
            else:  # all = plan, sheet, render from one bundle
                plan_long(args.job)
                _load_long_edl(args.job)
                bundle = _bundle_long(args.job)
                sheet_long(args.job, bundle)
                render_long(args.job, bundle)
            return 0
        if args.format == "ranking":
            if args.step in ("plan", "matte"):
                raise PrepError(f"The ranking short has no {args.step} step. Use prep or render.")
            if args.step in ("prep", "all"):
                prep(args.job, model)
        elif args.format == "clip":
            if args.step == "matte":
                raise PrepError("The edited clip has no matte step. Use prep, plan, stills or render.")
            if args.step == "prep":
                prep_clip(args.job, model, fresh_words=args.fresh_words)
            if args.step in ("plan", "all"):
                plan_clip(args.job)
            if args.step == "stills":
                stills_clip(args.job)
        else:
            if args.step == "prep":
                prep_transparent(args.job, model)
            if args.step in ("plan", "all"):
                plan_transparent(args.job)
            if args.step in ("matte", "all"):
                matte_transparent(args.job)
        if args.step in ("render", "all"):
            render(args.job, args.format)
    except PrepError as e:
        print(f"stopped: {e}", file=sys.stderr)
        return 2
    except StepFailed as e:
        print(f"stopped: {e}", file=sys.stderr)
        return 3
    except RenderError as e:
        print(f"render check failed: {e}", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
