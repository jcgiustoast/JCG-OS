import json
import math
import subprocess
import wave
from pathlib import Path

import pytest

from content.scripts.video.prep.long_render import (
    PART_SUFFIX,
    audio_plan,
    build_audio,
    join,
    long_frames,
    piece_key,
    render_pieces,
    to_frame,
)
from content.scripts.video.prep.media import probe

FPS = 30


def _spans():
    # three kept stretches with pauses removed between them; outStart values that
    # land on .5 frames check the half-up rounding
    return [
        {"srcStart": 0.0, "srcEnd": 2.0, "outStart": 0.0, "zoom": 1.0, "hard": False},
        {"srcStart": 2.6, "srcEnd": 5.05, "outStart": 2.05, "zoom": 1.15, "hard": True},
        {"srcStart": 6.0, "srcEnd": 9.0, "outStart": 4.5, "zoom": 1.0, "hard": True},
    ]


def test_to_frame_rounds_half_up():
    assert to_frame(1.25, 2) == 3  # exactly 2.5 -> 3, like JS Math.round; Python's round gives 2
    assert to_frame(0.75, 2) == 2  # 1.5 -> 2
    assert to_frame(0.0833333, FPS) == 2  # 2.499999 -> 2


def test_audio_plan_matches_video_frames():
    spans = _spans()
    duration = 7.51
    plan = audio_plan(spans, FPS, duration)
    assert len(plan) == len(spans)
    assert sum(n for _, n in plan) == math.ceil(duration * FPS)
    for (start, _), s in zip(plan, spans):
        assert start == math.floor(s["srcStart"] * FPS + 0.5)
    # each span owns the frames up to the next span's first frame
    assert plan[0][1] == to_frame(2.05, FPS) - 0
    assert plan[1][1] == to_frame(4.5, FPS) - to_frame(2.05, FPS)
    assert plan[2][1] == long_frames(duration, FPS) - to_frame(4.5, FPS)


def test_long_frames_matches_edl_ts():
    assert long_frames(10.1, 30) == 303
    assert long_frames(0.0, 30) == 1


def _sine_take(path: Path, seconds: float = 10.0) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", f"testsrc=size=320x180:rate={FPS}:duration={seconds}",
         "-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=48000:duration={seconds}",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "2", "-shortest", str(path)],
        check=True,
    )


def test_build_audio_length_matches(tmp_path):
    take = tmp_path / "take.mp4"
    _sine_take(take)
    dst = tmp_path / "audio.wav"
    duration = 7.51
    build_audio(take, _spans(), FPS, dst, duration)
    with wave.open(str(dst), "rb") as w:
        assert w.getframerate() == 48000
        assert w.getnchannels() == 2
        assert w.getsampwidth() == 2
        seconds = w.getnframes() / w.getframerate()
    frames = sum(n for _, n in audio_plan(_spans(), FPS, duration))
    assert abs(seconds - frames / FPS) <= 0.001


def _edl(job: Path) -> dict:
    pics = job / "pictures"
    pics.mkdir(parents=True, exist_ok=True)
    (pics / "a.png").write_bytes(b"picture a")
    return {
        "format": "long", "fps": FPS, "width": 1920, "height": 1080,
        "video": "job/take.mp4", "duration": 12.0,
        "spans": [
            {"srcStart": 0.0, "srcEnd": 4.0, "outStart": 0.0, "zoom": 1.0, "hard": False},
            {"srcStart": 4.5, "srcEnd": 8.5, "outStart": 4.0, "zoom": 1.15, "hard": True},
            {"srcStart": 9.0, "srcEnd": 13.0, "outStart": 8.0, "zoom": 1.0, "hard": True},
        ],
        "moments": [
            {"show": "proof", "outStart": 1.0, "outEnd": 3.0, "said": "x", "shot": "job/pictures/a.png"},
            {"show": "card", "outStart": 5.0, "outEnd": 7.0, "said": "y",
             "layout": {"small": "", "smallSize": 56, "big": ["sell the problem"], "bigSize": 150}},
            {"show": "number", "outStart": 9.0, "outEnd": 10.0, "said": "z", "text": "40%"},
        ],
        "pieces": [{"from": 0, "to": 119}, {"from": 120, "to": 239}, {"from": 240, "to": 359}],
        "leftOut": [], "shorts": [], "restarts": [],
        "zoomOriginY": 0.4, "look": {"bg": "#141416"},
    }


class FakeRun:
    def __init__(self, fail=False):
        self.calls = []
        self.fail = fail

    def __call__(self, cmd, cwd=None, check=False, **kw):
        self.calls.append(cmd)
        out = Path(cmd[5])
        if self.fail:
            out.write_bytes(b"half")
            raise subprocess.CalledProcessError(1, cmd)
        out.write_bytes(b"video " + cmd[7].encode())
        return subprocess.CompletedProcess(cmd, 0)


def _write(job: Path, edl: dict) -> None:
    (job / "edl.json").write_text(json.dumps(edl), encoding="utf-8")


def test_render_command_shape(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    run = FakeRun()
    out = render_pieces(job, edl, tmp_path / "bundle", run=run)
    assert [p.name for p in out] == ["001.mp4", "002.mp4", "003.mp4"]
    cmd = run.calls[1]
    assert cmd[1:5] == ["remotion", "render", str(tmp_path / "bundle"), "LongVideo"]
    assert cmd[5].endswith("002" + PART_SUFFIX)
    assert cmd[6] == f"--props={job / 'edl.json'}"
    assert cmd[7] == "--frames=120-239"
    assert cmd[8] == "--muted"
    assert not list((job / "out" / "pieces").glob("*" + PART_SUFFIX))


def test_unchanged_piece_is_reused(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    first = FakeRun()
    render_pieces(job, edl, tmp_path / "bundle", run=first)
    assert len(first.calls) == 3
    second = FakeRun()
    out = render_pieces(job, edl, tmp_path / "bundle", run=second)
    assert second.calls == []
    assert all(p.exists() for p in out)


def test_changed_card_rerenders_one_piece(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    render_pieces(job, edl, tmp_path / "bundle", run=FakeRun())
    edl["moments"][1]["layout"]["big"] = ["sell the pain"]
    _write(job, edl)
    run = FakeRun()
    render_pieces(job, edl, tmp_path / "bundle", run=run)
    assert len(run.calls) == 1
    assert run.calls[0][7] == "--frames=120-239"


def test_changed_picture_rerenders_its_piece(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    k1 = piece_key(edl, edl["pieces"][0], job)
    k2 = piece_key(edl, edl["pieces"][1], job)
    (job / "pictures" / "a.png").write_bytes(b"picture a, new")
    assert piece_key(edl, edl["pieces"][0], job) != k1
    assert piece_key(edl, edl["pieces"][1], job) == k2


def test_missing_file_is_rerendered(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    out = render_pieces(job, edl, tmp_path / "bundle", run=FakeRun())
    out[2].unlink()
    run = FakeRun()
    render_pieces(job, edl, tmp_path / "bundle", run=run)
    assert len(run.calls) == 1 and run.calls[0][7] == "--frames=240-359"


def test_failed_piece_not_recorded(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    with pytest.raises(subprocess.CalledProcessError):
        render_pieces(job, edl, tmp_path / "bundle", run=FakeRun(fail=True))
    pieces = job / "out" / "pieces"
    index = json.loads((pieces / "index.json").read_text(encoding="utf-8")) if (pieces / "index.json").exists() else {}
    assert "1" not in index
    assert not (pieces / "001.mp4").exists()
    assert not (pieces / ("001" + PART_SUFFIX)).exists()


def test_failed_rerender_drops_old_record(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    render_pieces(job, edl, tmp_path / "bundle", run=FakeRun())
    edl["moments"][1]["layout"]["big"] = ["sell the pain"]
    _write(job, edl)
    with pytest.raises(subprocess.CalledProcessError):
        render_pieces(job, edl, tmp_path / "bundle", run=FakeRun(fail=True))
    pieces = job / "out" / "pieces"
    index = json.loads((pieces / "index.json").read_text(encoding="utf-8"))
    assert "1" in index and "2" not in index
    assert not (pieces / "002.mp4").exists()


def _piece(path: Path, seconds: float, colour: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi",
         "-i", f"testsrc=size=320x180:rate={FPS}:duration={seconds}",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", str(path)],
        check=True,
    )


def test_join_concats_frames(tmp_path):
    a, b = tmp_path / "001.mp4", tmp_path / "002.mp4"
    _piece(a, 1.0, "red")
    _piece(b, 1.0, "blue")
    audio = tmp_path / "audio.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi",
         "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-ac", "2", "-c:a", "pcm_s16le", str(audio)],
        check=True,
    )
    dst = tmp_path / "joined.mp4"
    join([a, b], audio, dst)
    info = probe(dst)
    assert info["has_audio"]
    assert abs(info["duration"] - 2.0) < 0.05
    frames = subprocess.run(
        ["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
         "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(dst)],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    assert int(frames) == 60


def test_new_take_rerenders_every_piece(tmp_path):
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    take = job / "take.mp4"
    take.write_bytes(b"take one")
    render_pieces(job, edl, tmp_path / "bundle", run=FakeRun())
    take.write_bytes(b"take two, re-prepped")
    run = FakeRun()
    render_pieces(job, edl, tmp_path / "bundle", run=run)
    assert len(run.calls) == 3


def test_changed_render_settings_rerender_every_piece(tmp_path, monkeypatch):
    from content.scripts.video.prep import long_render

    config = tmp_path / "remotion.config.ts"
    config.write_text("Config.setConcurrency(4);", encoding="utf-8")
    monkeypatch.setattr(long_render, "REMOTION_CONFIG", config)
    job = tmp_path / "job"
    edl = _edl(job)
    _write(job, edl)
    render_pieces(job, edl, tmp_path / "bundle", run=FakeRun())
    config.write_text("Config.setConcurrency(4); Config.setCrf(18);", encoding="utf-8")
    run = FakeRun()
    render_pieces(job, edl, tmp_path / "bundle", run=run)
    assert len(run.calls) == 3


def test_key_covers_fonts_and_lockfile():
    from content.scripts.video.prep import long_render

    names = {p.name for p in long_render._render_files()}
    assert {"bigshoulders-extrabold.ttf", "archivo-medium.ttf", "package-lock.json", "remotion.config.ts", "layout.json"} <= names
