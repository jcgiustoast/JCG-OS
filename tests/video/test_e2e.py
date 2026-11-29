"""Whole pipeline: a spoken recording + three screenshots in, a finished short out."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parents[2]
MAKE_SHORT = REPO / "content" / "scripts" / "video" / "make_short.py"
KEEP_COPY = REPO / "content" / "scripts" / "video" / "out" / "e2e.mp4"

SENTENCES = [
    "this is a zero out of ten email.",
    "this one is a seven out of ten.",
    "and this is a ten out of ten.",
]


def _speak(wav: Path) -> None:
    """Windows SAPI voice reading the three sentences with 0.8 s pauses."""
    parts = ["$p = New-Object System.Speech.Synthesis.PromptBuilder",
             "$p.AppendBreak([TimeSpan]::FromMilliseconds(600))"]
    for s in SENTENCES:
        parts.append(f"$p.AppendText('{s}')")
        parts.append("$p.AppendBreak([TimeSpan]::FromMilliseconds(800))")
    script = "; ".join([
        "Add-Type -AssemblyName System.Speech",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
        "$s.Rate = -1",
        *parts,
        f"$s.SetOutputToWaveFile('{wav}')",
        "$s.Speak($p)",
        "$s.Dispose()",
    ])
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True)


def _shot(path: Path, w: int, h: int, colour) -> None:
    im = Image.new("RGB", (w, h), (253, 246, 236))
    d = ImageDraw.Draw(im)
    d.rectangle([w * 0.1, 40, w * 0.9, 140], fill=colour)
    for y in range(200, h - 100, 120):
        d.rectangle([60, y, w * 0.8, y + 50], fill=(140, 140, 140))
    im.save(path)


def _make_job(root: Path) -> Path:
    job = root / "2026-11-26-e2e"
    (job / "raw").mkdir(parents=True)
    (job / "shots").mkdir()
    wav = root / "speech.wav"
    _speak(wav)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=0x8a7f74:s=1080x1920:r=30",
            "-i", str(wav),
            "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            str(job / "raw" / "recording.mp4"),
        ],
        check=True,
    )
    _shot(job / "shots" / "1.png", 1080, 1800, (200, 40, 40))   # tall
    _shot(job / "shots" / "2.png", 1600, 1000, (40, 120, 200))  # wide
    _shot(job / "shots" / "3.png", 1080, 6000, (40, 160, 80))   # very tall -> cropped
    return job


@pytest.mark.slow
@pytest.mark.skipif(sys.platform != "win32", reason="uses Windows SAPI speech")
def test_e2e_ranking(tmp_path):
    from content.scripts.video.make_short import check_output
    from content.scripts.video.prep.media import probe

    job = _make_job(tmp_path)
    result = subprocess.run(
        [sys.executable, str(MAKE_SHORT), "ranking", str(job), "--step", "all",
         "--whisper-model", "base"],
        cwd=REPO, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-3000:]

    edl = json.loads((job / "edl.json").read_text(encoding="utf-8"))
    assert [i["score"] for i in edl["items"]] == [0, 7, 10]
    assert (job / "review.md").exists()

    final = job / "out" / f"{job.name}.mp4"
    assert final.exists()
    info = check_output(final)
    assert (info["width"], info["height"]) == (1080, 1920)
    assert info["fps"] == pytest.approx(30, abs=0.01)
    assert -15 <= info["lufs"] <= -13

    assert probe(final)["duration"] < probe(job / "raw" / "recording.mp4")["duration"]

    KEEP_COPY.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(final, KEEP_COPY)
    shutil.copy2(job / "edl.json", KEEP_COPY.with_suffix(".edl.json"))


T_SENTENCES = [
    "so today i will show you three pages that are worth stealing right now.",
    "first, look at this pricing page with the big bold headline and the clear button.",
    "second, this landing page puts the proof right under the offer.",
    "third, this long sales page walks you through every single objection.",
    "and that is why it keeps selling for them day after day.",
]
T_PHRASES = ["pricing page", "landing page", "sales page"]
MATTE_PY = REPO / "content" / "scripts" / "video" / ".venv-matte" / "Scripts" / "python.exe"
MATTE_MODEL = REPO / "content" / "scripts" / "video" / "models" / "rvm_resnet50_fp32.onnx"
T_KEEP_COPY = REPO / "content" / "scripts" / "video" / "out" / "e2e-transparent.mp4"


def _speak_transparent(wav: Path) -> None:
    parts = ["$p = New-Object System.Speech.Synthesis.PromptBuilder"]
    for s in T_SENTENCES:
        parts.append(f"$p.AppendText('{s}')")
        parts.append("$p.AppendBreak([TimeSpan]::FromMilliseconds(1200))")
    script = "; ".join([
        "Add-Type -AssemblyName System.Speech",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
        "$s.Rate = -1",
        *parts,
        f"$s.SetOutputToWaveFile('{wav}')",
        "$s.Speak($p)",
        "$s.Dispose()",
    ])
    subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True)


def _page(path: Path, w: int, h: int, colour) -> None:
    im = Image.new("RGB", (w, h), (253, 246, 236))
    d = ImageDraw.Draw(im)
    d.rectangle([w * 0.1, 40, w * 0.9, 140], fill=colour)
    for y in range(200, h - 100, 120):
        d.rectangle([60, y, w * 0.8, y + 50], fill=(140, 140, 140))
    im.save(path)


def _frame_luma(video: Path, t: float, crop: str | None = None) -> float:
    vf = (crop + "," if crop else "") + "scale=1:1:flags=area,format=gray"
    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(t), "-i", str(video), "-frames:v", "1",
         "-vf", vf, "-f", "rawvideo", "-"],
        capture_output=True, check=True,
    ).stdout
    return out[0]


@pytest.mark.slow
@pytest.mark.skipif(sys.platform != "win32", reason="uses Windows SAPI speech")
def test_e2e_transparent(tmp_path):
    if not (MATTE_PY.exists() and MATTE_MODEL.exists()):
        pytest.skip("the cut-out tool isn't set up (run content/scripts/video/setup_matte.ps1)")
    from content.scripts.video.make_short import check_output

    job = tmp_path / "2026-11-27-e2e-transparent"
    (job / "raw").mkdir(parents=True)
    (job / "shots").mkdir()
    wav = tmp_path / "speech.wav"
    _speak_transparent(wav)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", "color=c=0x8a7f74:s=1080x1920:r=30",
         "-i", str(wav), "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
         str(job / "raw" / "recording.mp4")],
        check=True)
    _page(job / "shots" / "1.png", 1600, 1000, (40, 120, 200))
    _page(job / "shots" / "2.png", 1500, 1000, (200, 40, 40))
    _page(job / "shots" / "3.png", 1080, 4000, (40, 160, 80))
    (job / "headline.txt").write_text("Steal These Three Pages", encoding="utf-8")

    def run(step):
        return subprocess.run(
            [sys.executable, str(MAKE_SHORT), "transparent", str(job), "--step", step,
             "--whisper-model", "base"],
            cwd=REPO, capture_output=True, text=True)

    r = run("prep")
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    import re
    heard = [re.sub(r"[^a-z0-9']", "", w["text"].lower())
             for w in json.loads((job / "words.json").read_text(encoding="utf-8"))]
    stub = json.loads((job / "pictures.json").read_text(encoding="utf-8"))
    assert [p["show"] for p in stub] == ["card", "card", "full"]
    rows = [{"picture": p["picture"], "words": T_PHRASES[i], "show": p["show"]}
            for i, p in enumerate(stub)]
    for phrase in T_PHRASES:
        w = phrase.split()
        assert any(heard[k:k + len(w)] == w for k in range(len(heard))), (phrase, heard)
    (job / "pictures.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")

    result = run("all")
    noise = ("Rendered ", "Encoded ", "Bundling ")
    shown = chr(10).join(ln for ln in result.stdout.splitlines() if not ln.startswith(noise))
    assert result.returncode == 0, shown[-4000:] + result.stderr[:3000]

    final = job / "out" / f"{job.name}.mp4"
    assert final.exists()
    info = check_output(final)
    assert (info["width"], info["height"]) == (1080, 1920)
    assert info["fps"] == pytest.approx(30, abs=0.01)
    assert -15 <= info["lufs"] <= -13

    # title box: empty corner of the box (right of the short last line) is black at 1.5 s
    assert _frame_luma(final, 1.5, "crop=180:80:700:470") < 40

    edl = json.loads((job / "edl.json").read_text(encoding="utf-8"))
    starts = [p["outStart"] for p in edl["pictures"]]
    assert starts == sorted(set(starts)) and len(starts) == 3
    assert starts[0] >= 3.0

    # a card frame differs from the plain face in the card region
    card_t = starts[0] + 0.5
    card = _frame_luma(final, card_t, "crop=800:620:100:300")
    face = _frame_luma(final, 2.9, "crop=800:620:100:300")
    assert abs(card - face) > 5

    # the tall page goes full-screen with a cut-out that crosses a removed pause
    full = edl["pictures"][2]
    assert full["show"] == "full" and full["matte"]
    matte_file = job / "matte" / Path(full["matte"]["file"]).name
    assert matte_file.exists()
    pr = json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=codec_name:stream_tags=alpha_mode", "-of", "json", str(matte_file)],
        capture_output=True, text=True, check=True).stdout)["streams"][0]
    assert pr["codec_name"] == "vp9" and pr["tags"]["alpha_mode"] == "1"
    assert len(full["matte"]["spans"]) >= 2
    # a frame inside the full page is far from the plain face: the page covers the frame
    page = _frame_luma(final, starts[2] + 1.0)
    assert abs(page - face) > 40, (page, face)

    T_KEEP_COPY.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(final, T_KEEP_COPY)
    shutil.copy2(job / "edl.json", T_KEEP_COPY.with_suffix(".edl.json"))
    shutil.copy2(job / "words.json", T_KEEP_COPY.with_suffix(".words.json"))


@pytest.mark.slow
@pytest.mark.skipif(sys.platform != "win32", reason="uses Windows SAPI speech")
def test_e2e_clip(tmp_path):
    from content.scripts.video.make_short import check_output
    from content.scripts.video.prep.proof import make_offer_mock

    job = tmp_path / "2026-11-29-e2e-clip"
    (job / "pictures").mkdir(parents=True)
    wav = tmp_path / "speech.wav"
    _speak(wav)
    source = tmp_path / "source.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", "color=c=0x8a7f74:s=1920x1080:r=30",
         "-i", str(wav), "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
         str(source)],
        check=True)
    dur = float(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(source)],
        capture_output=True, text=True, check=True).stdout)

    # two parts, played in reversed order
    (job / "clip.json").write_text(json.dumps({
        "source": str(source),
        "window": [0, round(dur, 2)],
        "parts": [
            {"from": "and this is", "to": "out of"},
            {"from": "this is a", "to": "email"},
        ],
        "drop": [],
    }), encoding="utf-8")
    underline = make_offer_mock(job / "pictures" / "proof.png", "Your order is ready",
                                ["Free shipping on this order", "Add one more item today"], "Add it now", 0)

    def run(step):
        return subprocess.run(
            [sys.executable, str(MAKE_SHORT), "clip", str(job), "--step", step,
             "--whisper-model", "base"],
            cwd=REPO, capture_output=True, text=True)

    r = run("prep")
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    (job / "screens.json").write_text(json.dumps({
        "key": ["email"],
        "screens": [
            {"from": "and this is", "to": "out of", "show": "text",
             "small": ["and"], "big": "this is"},
            {"from": "out of", "to": "email", "show": "proof", "picture": "proof.png",
             "underline": underline},
        ],
    }), encoding="utf-8")

    result = run("all")
    noise = ("Rendered ", "Encoded ", "Bundling ")
    shown = chr(10).join(ln for ln in result.stdout.splitlines() if not ln.startswith(noise))
    assert result.returncode == 0, shown[-4000:] + result.stderr[:3000]

    final = job / "out" / f"{job.name}.mp4"
    assert final.exists()
    info = check_output(final)
    assert (info["width"], info["height"]) == (1080, 1920)
    assert info["fps"] == pytest.approx(30, abs=0.01)
    assert -15 <= info["lufs"] <= -13

    edl = json.loads((job / "edl.json").read_text(encoding="utf-8"))
    text, proof = edl["screens"]
    assert text["show"] == "text" and proof["show"] == "proof"
    # a podcast frame: just after the text screen, before the proof screen
    t = (text["outEnd"] + proof["outStart"]) / 2
    assert proof["outStart"] - text["outEnd"] > 0.1
    assert _frame_luma(final, t, "crop=1080:540:0:0") < 10
    assert _frame_luma(final, t, "crop=1080:500:0:620") > 40
    # during the text screen the video band is black
    assert _frame_luma(final, (text["outStart"] + text["outEnd"]) / 2, "crop=1080:500:0:620") < 10
