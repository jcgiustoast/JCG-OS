"""Fast checks on the runner (the full pipeline is in test_e2e.py)."""
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
MAKE_SHORT = REPO / "content" / "scripts" / "video" / "make_short.py"


def _run(*args):
    return subprocess.run(
        [sys.executable, str(MAKE_SHORT), *args], cwd=REPO, capture_output=True, text=True
    )


def test_prep_without_recording_exits_2(tmp_path):
    job = tmp_path / "job"
    (job / "raw").mkdir(parents=True)
    (job / "shots").mkdir()
    result = _run("ranking", str(job), "--step", "prep")
    assert result.returncode == 2
    assert "raw" in (result.stdout + result.stderr)


def test_prep_with_two_recordings_exits_2(tmp_path):
    job = tmp_path / "job"
    (job / "raw").mkdir(parents=True)
    (job / "raw" / "a.mp4").write_bytes(b"")
    (job / "raw" / "b.MOV").write_bytes(b"")
    result = _run("ranking", str(job), "--step", "prep")
    assert result.returncode == 2
    assert "a.mp4" in result.stdout + result.stderr


def test_check_output_reads_size_fps_loudness(tmp_path):
    from content.scripts.video.make_short import check_output

    clip = tmp_path / "c.mp4"
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=gray:s=1080x1920:r=30:d=3",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(clip),
        ],
        check=True,
    )
    info = check_output(clip)
    assert (info["width"], info["height"]) == (1080, 1920)
    assert info["fps"] == pytest.approx(30, abs=0.01)
    assert -40 < info["lufs"] < 0  # ffmpeg's sine is ~-21 LUFS


# ---- Transparent Background steps -------------------------------------------

import json  # noqa: E402

from PIL import Image  # noqa: E402

from content.scripts.video import make_short  # noqa: E402
from tests.video.helpers import words_from  # noqa: E402


def _tjob(tmp_path):
    job = tmp_path / "job"
    (job / "raw").mkdir(parents=True)
    (job / "raw" / "rec.mp4").write_bytes(b"x")
    (job / "shots").mkdir()
    Image.new("RGB", (1080, 3000), "white").save(job / "shots" / "1.png")
    Image.new("RGB", (800, 600), "white").save(job / "shots" / "2.png")
    (job / "headline.txt").write_text("Seven emails that sell")
    return job


def _fake_prep(monkeypatch, words_text="so here is the first page and then the long page"):
    import content.scripts.video.prep.transcribe as tr

    monkeypatch.setattr(make_short, "normalize", lambda src, dst: Path(dst).write_bytes(b"face"))
    monkeypatch.setattr(tr, "transcribe", lambda face, model="small": words_from(words_text, step=0.5))


def test_transparent_prep_writes_stub_once(tmp_path, monkeypatch):
    job = _tjob(tmp_path)
    _fake_prep(monkeypatch)
    make_short.prep_transparent(job)
    (job / "fixes.json").write_text('{"a": "b"}')
    pics = job / "pictures.json"
    pics.write_text('[{"picture": "1.png", "words": "first page", "show": "card"}]')
    before = {n: (job / n).read_bytes() for n in ("pictures.json", "fixes.json", "headline.txt")}
    make_short.prep_transparent(job)
    after = {n: (job / n).read_bytes() for n in before}
    assert before == after


def test_transparent_prep_does_not_write_edl(tmp_path, monkeypatch):
    job = _tjob(tmp_path)
    _fake_prep(monkeypatch)
    make_short.prep_transparent(job)
    assert (job / "pictures.json").exists()
    assert (job / "words.json").exists()
    assert not (job / "edl.json").exists()


def test_transparent_plan_with_empty_words_exits_2(tmp_path, monkeypatch, capsys):
    job = _tjob(tmp_path)
    _fake_prep(monkeypatch)
    make_short.prep_transparent(job)  # stub has empty words
    assert make_short.main(["transparent", str(job), "--step", "plan"]) == 2
    assert "1.png" in capsys.readouterr().err


def test_transparent_render_without_matte_exits_2(tmp_path, monkeypatch, capsys):
    job = _tjob(tmp_path)
    (job / "face.mp4").write_bytes(b"face")
    edl = {"format": "transparent", "pictures": [
        {"picture": "1.png", "show": "full", "matte": {"file": "job/matte/1.webm"}},
        {"picture": "2.png", "show": "card", "matte": None},
    ]}
    (job / "edl.json").write_text(json.dumps(edl))
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "matte" in capsys.readouterr().err


def test_matte_without_venv_exits_2(tmp_path, monkeypatch, capsys):
    job = _tjob(tmp_path)
    edl = {"format": "transparent", "pictures": [
        {"picture": "1.png", "show": "full",
         "matte": {"file": "job/matte/1.webm", "srcStart": 1.0, "srcEnd": 4.0}},
    ]}
    (job / "edl.json").write_text(json.dumps(edl))
    monkeypatch.setattr(make_short, "MATTE_PY", tmp_path / "nope" / "python.exe")
    monkeypatch.setattr(make_short, "MATTE_MODEL", tmp_path / "nope" / "m.onnx")
    assert make_short.main(["transparent", str(job), "--step", "matte"]) == 2
    assert "setup_matte" in capsys.readouterr().err


def test_ranking_rejects_plan_step(tmp_path, capsys):
    assert make_short.main(["ranking", str(tmp_path), "--step", "plan"]) == 2
    assert make_short.main(["ranking", str(tmp_path), "--step", "matte"]) == 2


def _matte_setup(tmp_path, monkeypatch, clips):
    """Job with a planned edl of full pictures; the cut-out tool is faked (never the GPU)."""
    job = _tjob(tmp_path)
    (job / "face.mp4").write_bytes(b"face")
    pics = [{"picture": f"{i}.png", "show": "full",
             "matte": {"file": f"job/matte/{i}.webm", "srcStart": s, "srcEnd": e}}
            for i, (s, e) in enumerate(clips, start=1)]
    (job / "edl.json").write_text(json.dumps({"format": "transparent", "pictures": pics}))
    py, model = tmp_path / "py.exe", tmp_path / "m.onnx"
    py.write_bytes(b"")
    model.write_bytes(b"")
    monkeypatch.setattr(make_short, "MATTE_PY", py)
    monkeypatch.setattr(make_short, "MATTE_MODEL", model)
    calls = []

    def fake_run(cmd, **kw):
        out = Path(cmd[cmd.index("--start") - 1])
        calls.append(out.name)
        if out.name in fail_on:
            return subprocess.CompletedProcess(cmd, 1)
        out.write_bytes(b"webm")
        return subprocess.CompletedProcess(cmd, 0)

    fail_on = set()
    monkeypatch.setattr(make_short.subprocess, "run", fake_run)
    return job, calls, fail_on


def test_matte_skips_when_nothing_changed(tmp_path, monkeypatch):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)
    make_short.matte_transparent(job)
    assert calls == ["1.webm"]


def test_matte_redoes_when_times_change(tmp_path, monkeypatch):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)
    edl = json.loads((job / "edl.json").read_text())
    edl["pictures"][0]["matte"]["srcEnd"] = 5.0
    (job / "edl.json").write_text(json.dumps(edl))
    make_short.matte_transparent(job)
    assert calls == ["1.webm", "1.webm"]


def test_matte_redoes_when_face_changes(tmp_path, monkeypatch):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)
    (job / "face.mp4").write_bytes(b"a different take")
    make_short.matte_transparent(job)
    assert calls == ["1.webm", "1.webm"]


def test_matte_deletes_unlisted_files(tmp_path, monkeypatch):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    (job / "matte").mkdir()
    (job / "matte" / "old.webm").write_bytes(b"x")
    make_short.matte_transparent(job)
    assert not (job / "matte" / "old.webm").exists()
    assert (job / "matte" / "1.webm").exists()


def test_matte_failing_second_clip_keeps_first_recorded(tmp_path, monkeypatch, capsys):
    job, calls, fail_on = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0), (6.0, 9.0)])
    fail_on.add("2.webm")
    assert make_short.main(["transparent", str(job), "--step", "matte"]) == 2
    index = json.loads((job / "matte" / "index.json").read_text())
    assert list(index) == ["1.webm"]
    fail_on.clear()
    make_short.matte_transparent(job)
    assert calls == ["1.webm", "2.webm", "2.webm"]


def test_render_rejects_stale_matte(tmp_path, monkeypatch, capsys):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)
    edl = json.loads((job / "edl.json").read_text())
    edl["pictures"][0]["matte"]["srcEnd"] = 5.0
    (job / "edl.json").write_text(json.dumps(edl))
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "--step matte" in capsys.readouterr().err


def test_render_rejects_matte_from_another_take(tmp_path, monkeypatch, capsys):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)
    (job / "face.mp4").write_bytes(b"a re-recorded take")
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "--step matte" in capsys.readouterr().err


def test_render_passes_matte_check_after_fresh_matte(tmp_path, monkeypatch):
    job, calls, _ = _matte_setup(tmp_path, monkeypatch, [(1.0, 4.0)])
    make_short.matte_transparent(job)

    class Reached(Exception):
        pass

    def stop(cmd, **kw):
        raise Reached

    monkeypatch.setattr(make_short.subprocess, "run", stop)
    with pytest.raises(Reached):  # got past the matte check, up to the Remotion call
        make_short.render(job)


# ---- out-of-date edit list ---------------------------------------------------

import os  # noqa: E402


class _Reached(Exception):
    pass


def _stop(cmd, **kw):
    raise _Reached


def _planned_job(tmp_path, monkeypatch):
    """Job that went through prep, got a filled-in pictures.json, and was planned (edl written)."""
    job = _tjob(tmp_path)
    _fake_prep(monkeypatch)
    make_short.prep_transparent(job)
    (job / "pictures.json").write_text(json.dumps([
        {"picture": "1.png", "words": "first page", "show": "card"},
        {"picture": "2.png", "words": "long page", "show": "card"}]))
    monkeypatch.setattr(make_short, "build_transparent_edl",
                        lambda j, w, s=None: {"format": "transparent", "pictures": []})
    monkeypatch.setattr(make_short, "write_transparent_review", lambda e, p: Path(p).write_text("r"))
    make_short.plan_transparent(job)
    monkeypatch.setattr(make_short.subprocess, "run", _stop)  # never a real render
    return job


def _newer(path, seconds=10):
    st = path.stat()
    os.utime(path, (st.st_atime, st.st_mtime + seconds))


def test_prep_removes_old_edl_and_review(tmp_path, monkeypatch):
    job = _planned_job(tmp_path, monkeypatch)
    assert (job / "edl.json").exists() and (job / "review.md").exists()
    make_short.prep_transparent(job)
    assert not (job / "edl.json").exists()
    assert not (job / "review.md").exists()


def test_render_after_new_prep_says_run_plan(tmp_path, monkeypatch, capsys):
    job = _planned_job(tmp_path, monkeypatch)
    make_short.prep_transparent(job)
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_render_after_editing_pictures_says_run_plan(tmp_path, monkeypatch, capsys):
    job = _planned_job(tmp_path, monkeypatch)
    _newer(job / "pictures.json")
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    err = capsys.readouterr().err
    assert "--step plan" in err and "pictures.json" in err


@pytest.mark.parametrize("name", ["words.json", "fixes.json", "headline.txt"])
def test_render_after_editing_other_inputs_says_run_plan(tmp_path, monkeypatch, capsys, name):
    job = _planned_job(tmp_path, monkeypatch)
    if not (job / name).exists():
        (job / name).write_text("{}")
    _newer(job / name)
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_render_after_editing_redact_says_run_plan(tmp_path, monkeypatch, capsys):
    job = _planned_job(tmp_path, monkeypatch)
    (job / "shots" / "redact.json").write_text("{}")
    _newer(job / "shots" / "redact.json")
    assert make_short.main(["transparent", str(job), "--step", "render"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_matte_after_editing_pictures_says_run_plan(tmp_path, monkeypatch, capsys):
    job = _planned_job(tmp_path, monkeypatch)
    _newer(job / "pictures.json")
    assert make_short.main(["transparent", str(job), "--step", "matte"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_render_after_plan_passes_the_check(tmp_path, monkeypatch):
    job = _planned_job(tmp_path, monkeypatch)
    (job / "face.mp4").write_bytes(b"face")
    with pytest.raises(_Reached):
        make_short.render(job)


def test_ranking_missing_edl_still_says_prep(tmp_path, capsys):
    assert make_short.main(["ranking", str(tmp_path), "--step", "render"]) == 2
    assert "--step prep" in capsys.readouterr().err


def test_transparent_render_with_no_edl_says_plan(tmp_path, capsys):
    assert make_short.main(["transparent", str(tmp_path), "--step", "render"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_step_all_passes_the_freshness_checks(tmp_path, monkeypatch):
    job = _planned_job(tmp_path, monkeypatch)
    (job / "face.mp4").write_bytes(b"face")
    old = job / "edl.json"
    st = old.stat()
    os.utime(old, (st.st_atime, st.st_mtime - 60))  # an out-of-date edit list; "all" plans again first
    with pytest.raises(_Reached):  # got through plan and matte up to the Remotion call
        make_short.main(["transparent", str(job), "--step", "all"])


# ---- edited clip ----
def _cjob(tmp_path):
    job = tmp_path / "cjob"
    job.mkdir()
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (job / "clip.json").write_text(json.dumps({
        "source": str(src), "window": [0, 30], "parts": [{"from": "so", "to": "works"}]}))
    return job


def _fake_clip_prep(monkeypatch):
    import content.scripts.video.prep.transcribe as tr
    monkeypatch.setattr(tr, "transcribe", lambda *a, **k: words_from("so this pan works"))
    monkeypatch.setattr(make_short, "cut_window", lambda s, w, d: Path(d).write_bytes(b"v"))


def test_clip_prep_writes_stub_once_and_no_edl(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    (job / "edl.json").write_text("{}")
    make_short.prep_clip(job)
    assert not (job / "edl.json").exists()
    assert (job / "podcast.json").exists() and (job / "words.json").exists()
    (job / "screens.json").write_text('{"key": ["x"], "screens": []}')
    make_short.prep_clip(job)
    assert json.loads((job / "screens.json").read_text())["key"] == ["x"]


def test_clip_render_refuses_stale_edl(tmp_path, monkeypatch, capsys):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "edl.json").write_text(json.dumps({"format": "clip"}))
    _newer(job / "screens.json")
    assert make_short.main(["clip", str(job), "--step", "render"]) == 2
    err = capsys.readouterr().err
    assert "--step plan" in err and "screens.json" in err


def test_clip_rejects_matte_step(tmp_path, capsys):
    assert make_short.main(["clip", str(tmp_path), "--step", "matte"]) == 2
    assert "matte" in capsys.readouterr().err


def test_clip_edit_in_pictures_makes_edl_stale(tmp_path, monkeypatch, capsys):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "pictures").mkdir()
    (job / "pictures" / "p.png").write_bytes(b"x")
    (job / "edl.json").write_text(json.dumps({"format": "clip"}))
    _newer(job / "pictures" / "p.png")
    assert make_short.main(["clip", str(job), "--step", "render"]) == 2
    assert "p.png" in capsys.readouterr().err


def _counting_clip_prep(monkeypatch, text="so this pan works"):
    import content.scripts.video.prep.transcribe as tr
    calls = {"cut": 0, "words": []}

    def fake_tx(path, **k):
        calls["words"].append(k)
        return words_from(text)

    def fake_cut(s, w, d):
        calls["cut"] += 1
        Path(d).write_bytes(b"v")

    monkeypatch.setattr(tr, "transcribe", fake_tx)
    monkeypatch.setattr(make_short, "cut_window", fake_cut)
    return calls


def test_clip_prep_listens_for_ums_with_the_bigger_model(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    data = json.loads((job / "clip.json").read_text())
    (job / "clip.json").write_text(json.dumps({**data, "vocab": ["CRO", "stat sig"]}))
    calls = _counting_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    k = calls["words"][0]
    assert k["model"] == "medium.en"
    assert k["condition_on_previous_text"] is False
    assert k["initial_prompt"].startswith("Um, so, uh") and "stat sig" in k["initial_prompt"]


def test_clip_prep_keeps_hand_fixed_words(tmp_path, monkeypatch, capsys):
    job = _cjob(tmp_path)
    calls = _counting_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "words.json").write_text('[{"text": "fixed", "start": 0, "end": 1}]')
    capsys.readouterr()
    make_short.prep_clip(job)
    assert calls["cut"] == 1 and len(calls["words"]) == 1  # nothing redone
    assert "fixed" in (job / "words.json").read_text()
    out = capsys.readouterr().out
    assert "kept your words.json (hand fixes stay); --fresh-words to redo" in out


def test_clip_prep_fresh_words_backs_up_the_old_ones(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    calls = _counting_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "words.json").write_text('[{"text": "fixed", "start": 0, "end": 1}]')
    make_short.prep_clip(job, fresh_words=True)
    assert calls["cut"] == 1 and len(calls["words"]) == 2  # window kept, words redone
    assert "fixed" in (job / "words-old.json").read_text()
    assert "fixed" not in (job / "words.json").read_text()


def test_clip_prep_new_window_recuts_and_relistens(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    calls = _counting_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "words.json").write_text('[{"text": "fixed", "start": 0, "end": 1}]')
    data = json.loads((job / "clip.json").read_text())
    (job / "clip.json").write_text(json.dumps({**data, "window": [5, 30]}))
    make_short.prep_clip(job)
    assert calls["cut"] == 2 and len(calls["words"]) == 2
    assert "fixed" in (job / "words-old.json").read_text()
    assert json.loads((job / "podcast.json").read_text())["window"] == [5.0, 30.0]


def test_clip_prep_recuts_when_podcast_is_missing(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    calls = _counting_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "podcast.mp4").unlink()
    make_short.prep_clip(job)
    assert calls["cut"] == 2


def test_whisper_model_default_depends_on_the_format(tmp_path, monkeypatch):
    seen = {}
    monkeypatch.setattr(make_short, "prep_clip", lambda job, model, fresh_words=False: seen.update(clip=(model, fresh_words)))
    monkeypatch.setattr(make_short, "prep_long", lambda job, model: seen.update(long=model))
    monkeypatch.setattr(make_short, "prep", lambda job, model: seen.update(ranking=model))
    make_short.main(["clip", str(tmp_path), "--step", "prep"])
    make_short.main(["long", str(tmp_path), "--step", "prep"])
    make_short.main(["ranking", str(tmp_path), "--step", "prep"])
    assert seen == {"clip": ("medium.en", False), "long": "small", "ranking": "small"}
    make_short.main(["clip", str(tmp_path), "--step", "prep", "--whisper-model", "small", "--fresh-words"])
    assert seen["clip"] == ("small", True)


# ---- edited clip: stills for approval ----
def _clip_edl_for_stills():
    return {
        "format": "clip", "fps": 30, "duration": 30.0,
        "screens": [
            {"show": "text", "outStart": 6.0, "outEnd": 8.0,
             "layout": {"small": ["the downside is"], "big": ["almost", "nothing"]}},
            {"show": "chart", "outStart": 12.0, "outEnd": 16.0, "title": "the levers",
             "chart": {"kind": "list", "items": [{"text": "free gifts", "at": 0.5}]}},
            {"show": "proof", "outStart": 20.0, "outEnd": 24.0, "shot": "job/pictures/cart.png"},
        ],
        "shots": [{"outStart": 0, "outEnd": 4.0, "zoom": 1.0, "x": 0.5, "y": 0.5},
                  {"outStart": 4.0, "outEnd": 9.0, "zoom": 1.6, "x": 0.3, "y": 0.4},
                  {"outStart": 9.0, "outEnd": 30.0, "zoom": 1.0, "x": 0.5, "y": 0.5}],
        "units": [
            {"text": "so we tried", "key": False, "outStart": 0.0, "outEnd": 1.0},
            {"text": "free gifts", "key": True, "outStart": 1.0, "outEnd": 2.0},
            {"text": "and the offer", "key": False, "outStart": 2.0, "outEnd": 3.0},
            {"text": "then shipping", "key": False, "outStart": 9.0, "outEnd": 10.0},
            {"text": "and pricing", "key": False, "outStart": 17.0, "outEnd": 18.0},
            {"text": "really worth it", "key": False, "outStart": 26.0, "outEnd": 27.0},
        ],
    }


def test_clip_still_picks_cover_screens_close_shot_and_captions():
    picks = make_short.clip_still_picks(_clip_edl_for_stills())
    frames = [f for f, _ in picks]
    labels = [lb for _, lb in picks]
    assert frames == sorted(frames) and len(set(frames)) == len(frames)
    assert (210, "00:07 — text-only: ALMOST NOTHING") in picks
    assert (420, "00:14 — chart: the levers") in picks
    assert (660, "00:22 — example picture") in picks
    assert (195, "00:06 — close shot") in picks
    assert (45, "00:01 — captions: FREE GIFTS") in picks
    caps = [lb for lb in labels if "captions:" in lb and "FREE GIFTS" not in lb]
    assert len(caps) == 2
    assert all(".png" not in lb for lb in labels)


def test_clip_still_picks_without_screens_or_close_shots():
    edl = {"format": "clip", "fps": 30, "duration": 5.0, "screens": [],
           "shots": [{"outStart": 0, "outEnd": 5.0, "zoom": 1.0, "x": 0.5, "y": 0.5}],
           "units": [{"text": "just words", "key": False, "outStart": 0.0, "outEnd": 1.0}]}
    assert make_short.clip_still_picks(edl) == [(15, "00:00 — captions: just words")]


def test_stills_step_only_for_clip(tmp_path, capsys):
    for fmt in ("ranking", "transparent", "long"):
        assert make_short.main([fmt, str(tmp_path), "--step", "stills"]) == 2
    assert "Only the edited clip has a stills step" in capsys.readouterr().err


def test_stills_refuse_stale_edl(tmp_path, monkeypatch, capsys):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "edl.json").write_text(json.dumps(_clip_edl_for_stills()))
    _newer(job / "screens.json")
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    assert make_short.main(["clip", str(job), "--step", "stills"]) == 2
    assert "--step plan" in capsys.readouterr().err


def test_stills_bundle_once_and_draw_each_pick(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "edl.json").write_text(json.dumps(_clip_edl_for_stills()))
    _newer(job / "edl.json", 60)
    cmds = []

    def run(cmd, **kw):
        cmds.append(cmd)
        if "still" in cmd:
            Image.new("RGB", (108, 192), "white").save(cmd[5])
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(make_short.subprocess, "run", run)
    assert make_short.main(["clip", str(job), "--step", "stills"]) == 0
    public = job.resolve() / ".stage" / "public"
    bundles = [c for c in cmds if "bundle" in c]
    stills = [c for c in cmds if "still" in c]
    assert len(bundles) == 1 and f"--public-dir={public}" in bundles[0]
    picks = make_short.clip_still_picks(_clip_edl_for_stills())
    assert len(stills) == len(picks)
    assert stills[0][3] == str(job.resolve() / ".stage" / "bundle") and stills[0][4] == "EditedClip"
    assert f"--frame={picks[0][0]}" in stills[0]
    assert (job / "stills" / "still-01.png").exists() and (job / "stills" / "sheet-1.png").exists()


def test_stills_failure_is_plain(tmp_path, monkeypatch, capsys):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "edl.json").write_text(json.dumps(_clip_edl_for_stills()))
    _newer(job / "edl.json", 60)

    def run(cmd, **kw):
        if "still" in cmd:
            raise subprocess.CalledProcessError(1, cmd)
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(make_short.subprocess, "run", run)
    assert make_short.main(["clip", str(job), "--step", "stills"]) == 3
    err = capsys.readouterr().err
    assert "couldn't draw the still" in err and "Traceback" not in err


def test_ranking_cli_on_clip_job_exits_2(tmp_path, capsys):
    (tmp_path / "edl.json").write_text(json.dumps({"format": "clip"}))
    assert make_short.main(["ranking", str(tmp_path), "--step", "render"]) == 2
    assert "clip short, not ranking" in capsys.readouterr().err


def test_ranking_render_without_shots_folder_exits_2(tmp_path, monkeypatch, capsys):
    job = tmp_path / "job"
    job.mkdir()
    (job / "edl.json").write_text(json.dumps({"format": "ranking"}))
    (job / "face.mp4").write_bytes(b"f")
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    assert make_short.main(["ranking", str(job), "--step", "render"]) == 2
    assert "shots folder" in capsys.readouterr().err


# ---- long video ----
def _ljob(tmp_path):
    job = tmp_path / "ljob"
    (job / "raw").mkdir(parents=True)
    (job / "raw" / "rec.mp4").write_bytes(b"x")
    return job


def _fake_long_prep(monkeypatch):
    import content.scripts.video.prep.transcribe as tr
    monkeypatch.setattr(tr, "transcribe", lambda *a, **k: words_from("so this pan works forty percent"))
    monkeypatch.setattr(make_short, "normalize_wide", lambda s, d: Path(d).write_bytes(b"v"))


def test_long_prep_writes_stub_once_and_no_edl(tmp_path, monkeypatch, capsys):
    job = _ljob(tmp_path)
    _fake_long_prep(monkeypatch)
    (job / "edl.json").write_text("{}")
    (job / "review.md").write_text("r")
    make_short.prep_long(job)
    assert not (job / "edl.json").exists() and not (job / "review.md").exists()
    for name in ("take.mp4", "words.json", "suggestions.json", "moments.json"):
        assert (job / name).exists(), name
    assert "moments.json ready" in capsys.readouterr().out
    (job / "moments.json").write_text('{"restarts": [], "moments": [{"keep": 1}], "shorts": []}')
    make_short.prep_long(job)
    assert json.loads((job / "moments.json").read_text())["moments"] == [{"keep": 1}]
    assert "kept your moments.json" in capsys.readouterr().out


def test_long_render_refuses_stale_edl(tmp_path, monkeypatch, capsys):
    job = _ljob(tmp_path)
    _fake_long_prep(monkeypatch)
    make_short.prep_long(job)
    monkeypatch.setattr(make_short, "build_long_edl", lambda j, w, s=None: {"format": "long"})
    monkeypatch.setattr(make_short, "write_long_review", lambda e, p: Path(p).write_text("r"))
    make_short.plan_long(job)
    assert (job / "edl.json").exists() and (job / "review.md").exists()
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    _newer(job / "moments.json")
    assert make_short.main(["long", str(job), "--step", "render"]) == 2
    err = capsys.readouterr().err
    assert "moments.json" in err and "--step plan" in err


def test_long_render_refuses_edited_picture(tmp_path, monkeypatch, capsys):
    job = _ljob(tmp_path)
    (job / "edl.json").write_text(json.dumps({"format": "long"}))
    (job / "pictures").mkdir()
    (job / "pictures" / "p.png").write_bytes(b"x")
    _newer(job / "pictures" / "p.png")
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    assert make_short.main(["long", str(job), "--step", "sheet"]) == 2
    assert make_short.main(["long", str(job), "--step", "render"]) == 2
    assert "p.png" in capsys.readouterr().err


def test_long_rejects_matte_step(tmp_path, capsys):
    assert make_short.main(["long", str(tmp_path), "--step", "matte"]) == 2
    assert "matte" in capsys.readouterr().err


def test_sheet_step_only_for_long(tmp_path):
    for fmt in ("ranking", "transparent", "clip"):
        assert make_short.main([fmt, str(tmp_path), "--step", "sheet"]) == 2


def test_stage_long_links_take_and_pictures(tmp_path, monkeypatch):
    job = _ljob(tmp_path)
    (job / "take.mp4").write_bytes(b"take")
    (job / "pictures").mkdir()
    (job / "pictures" / "p.png").write_bytes(b"png")
    public = make_short._stage_media(job, "long")
    assert public == job / ".stage" / "public"
    pub = public / "job"
    assert (pub / "take.mp4").read_bytes() == b"take"
    assert (pub / "pictures" / "p.png").read_bytes() == b"png"
    assert os.path.samefile(pub / "take.mp4", job / "take.mp4")  # linked, not copied


def test_stage_is_per_job_and_wipes_only_its_own_folder(tmp_path):
    job = tmp_path / "cjob"
    job.mkdir()
    (job / "podcast.mp4").write_bytes(b"pod")
    (job / "face.mp4").write_bytes(b"face")
    old = job / ".stage" / "public" / "job" / "stale.txt"
    old.parent.mkdir(parents=True)
    old.write_text("old")
    keep = job / ".stage" / "bundle" / "keep.txt"
    keep.parent.mkdir(parents=True)
    keep.write_text("k")
    public = make_short._stage_media(job, "clip")
    assert not old.exists() and keep.exists()
    assert os.path.samefile(public / "job" / "podcast.mp4", job / "podcast.mp4")
    assert os.path.samefile(public / "job" / "face.mp4", job / "face.mp4")
    assert not hasattr(make_short, "PUBLIC_JOB")


def test_stage_copies_when_linking_fails(tmp_path, monkeypatch):
    job = tmp_path / "cjob"
    job.mkdir()
    (job / "podcast.mp4").write_bytes(b"pod")

    def no_link(a, b):
        raise OSError("no links here")

    monkeypatch.setattr(make_short.os, "link", no_link)
    public = make_short._stage_media(job, "clip")
    assert (public / "job" / "podcast.mp4").read_bytes() == b"pod"


def test_render_points_remotion_at_the_jobs_own_folder(tmp_path, monkeypatch):
    job = _cjob(tmp_path)
    _fake_clip_prep(monkeypatch)
    make_short.prep_clip(job)
    (job / "edl.json").write_text(json.dumps({"format": "clip"}))
    _newer(job / "edl.json", 60)
    seen = []

    def run(cmd, **kw):
        seen.append(cmd)
        raise _Reached

    monkeypatch.setattr(make_short.subprocess, "run", run)
    with pytest.raises(_Reached):
        make_short.render(job, "clip")
    assert f"--public-dir={job.resolve() / '.stage' / 'public'}" in seen[0]


def test_long_bundle_points_at_the_jobs_own_folder(tmp_path, monkeypatch):
    job = _long_edl_job(tmp_path)
    seen = []

    def run(cmd, **kw):
        seen.append(cmd)
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(make_short.subprocess, "run", run)
    make_short._bundle_long(job)
    assert seen[0][1:3] == ["remotion", "bundle"]
    assert f"--public-dir={job.resolve() / '.stage' / 'public'}" in seen[0]


def test_sheet_labels_plain_words_no_file_names():
    proof = {"show": "proof", "outStart": 65.2, "outEnd": 70, "said": "liquid death sells water",
             "shot": "job/pictures/liquid-death.png"}
    tweet = {"show": "tweet", "outStart": 5, "outEnd": 9, "said": "he tweeted never again",
             "shot": "job/pictures/tweet-1.png"}
    pill = {"show": "number", "outStart": 14, "outEnd": 16, "said": "forty percent", "text": "40%"}
    card = {"show": "card", "outStart": 15.8, "outEnd": 19, "said": "x",
            "layout": {"small": "the rule", "big": ["sell the problem before", "the offer"]}}
    assert make_short._sheet_label(proof) == "01:05 — brand page — “liquid death sells water”"
    assert make_short._sheet_label(tweet) == "00:05 — tweet — “he tweeted never again”"
    assert make_short._sheet_label(pill) == "00:14 — number pill — 40%"
    assert make_short._sheet_label(card) == (
        "00:15 — lesson card — small: “the rule”, big: “sell the problem before the offer”")
    assert ".png" not in make_short._sheet_label(proof) + make_short._sheet_label(tweet)


# ---- long video: stale take, missing pictures, plain errors ----
def test_long_prep_drops_edl_before_anything_else(tmp_path, monkeypatch):
    job = _ljob(tmp_path)
    (job / "edl.json").write_text("{}")
    (job / "review.md").write_text("r")

    def boom(src, dst):
        raise RuntimeError("normalise crashed")

    monkeypatch.setattr(make_short, "normalize_wide", boom)
    with pytest.raises(RuntimeError):
        make_short.prep_long(job)
    assert not (job / "edl.json").exists() and not (job / "review.md").exists()


def test_long_render_refuses_new_take(tmp_path, monkeypatch, capsys):
    job = _ljob(tmp_path)
    _fake_long_prep(monkeypatch)
    make_short.prep_long(job)
    monkeypatch.setattr(make_short, "build_long_edl", lambda j, w, s=None: {"format": "long"})
    monkeypatch.setattr(make_short, "write_long_review", lambda e, p: Path(p).write_text("r"))
    make_short.plan_long(job)
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    _newer(job / "take.mp4")
    assert make_short.main(["long", str(job), "--step", "render"]) == 2
    assert "--step plan" in capsys.readouterr().err


def _long_edl_job(tmp_path, moments=(), pieces=({"from": 0, "to": 29},)):
    job = tmp_path / "ljob"
    (job / "pictures").mkdir(parents=True)
    (job / "take.mp4").write_bytes(b"take")
    edl = {"format": "long", "fps": 30, "width": 1920, "height": 1080, "video": "job/take.mp4",
           "duration": len(pieces) * 1.0,
           "spans": [{"srcStart": 0, "srcEnd": len(pieces), "outStart": 0, "zoom": 1.0, "hard": False}],
           "moments": list(moments), "pieces": list(pieces)}
    (job / "edl.json").write_text(json.dumps(edl))
    return job


@pytest.mark.parametrize("step", ["sheet", "render"])
def test_long_missing_picture_stops_in_plain_words(tmp_path, monkeypatch, capsys, step):
    proof = {"show": "proof", "outStart": 65.2, "outEnd": 70, "said": "liquid death",
             "shot": "job/pictures/liquid-death.png", "logo": "job/pictures/logo.png"}
    job = _long_edl_job(tmp_path, [proof])
    (job / "pictures" / "logo.png").write_bytes(b"x")
    _newer(job / "edl.json", 60)
    monkeypatch.setattr(make_short.subprocess, "run", _stop)
    assert make_short.main(["long", str(job), "--step", step]) == 2
    err = capsys.readouterr().err
    assert "the picture for the brand page at 01:05 is missing — put it back or run plan again" in err
    (job / "pictures" / "liquid-death.png").write_bytes(b"x")
    (job / "pictures" / "logo.png").unlink()
    _newer(job / "edl.json", 60)
    assert make_short.main(["long", str(job), "--step", step]) == 2
    assert "the logo for the brand page at 01:05 is missing" in capsys.readouterr().err


def _fake_remotion(fail_on):
    def run(cmd, **kw):
        if "bundle" in cmd:
            if "bundle" in fail_on:
                raise subprocess.CalledProcessError(1, cmd)
            return subprocess.CompletedProcess(cmd, 0)
        frames = next((c for c in cmd if c.startswith("--frames=")), None)
        if frames in fail_on:
            raise subprocess.CalledProcessError(1, cmd)
        if "still" in cmd and "still" in fail_on:
            raise subprocess.CalledProcessError(1, cmd)
        Path(cmd[5]).write_bytes(b"mp4")
        return subprocess.CompletedProcess(cmd, 0)
    return run


def test_long_render_failure_mid_piece_is_plain(tmp_path, monkeypatch, capsys):
    pieces = [{"from": 0, "to": 29}, {"from": 30, "to": 59}, {"from": 60, "to": 89}]
    job = _long_edl_job(tmp_path, pieces=pieces)
    monkeypatch.setattr(make_short.subprocess, "run", _fake_remotion({"--frames=30-59"}))
    assert make_short.main(["long", str(job), "--step", "render"]) == 3
    err = capsys.readouterr().err
    assert "the render stopped on chunk 2 of 3 — finished chunks are kept; run render again to continue" in err
    assert "Traceback" not in err
    assert (job / "out" / "pieces" / "001.mp4").exists()


def test_long_bundle_failure_is_plain(tmp_path, monkeypatch, capsys):
    job = _long_edl_job(tmp_path)
    monkeypatch.setattr(make_short.subprocess, "run", _fake_remotion({"bundle"}))
    assert make_short.main(["long", str(job), "--step", "render"]) == 3
    assert "couldn't prepare the video project" in capsys.readouterr().err


def test_long_sheet_still_failure_is_plain(tmp_path, monkeypatch, capsys):
    pill = {"show": "number", "outStart": 14, "outEnd": 16, "said": "forty percent", "text": "40%"}
    job = _long_edl_job(tmp_path, [pill])
    monkeypatch.setattr(make_short.subprocess, "run", _fake_remotion({"still"}))
    assert make_short.main(["long", str(job), "--step", "sheet"]) == 3
    assert "couldn't draw the still for the number pill at 00:14" in capsys.readouterr().err


def test_long_sound_failure_is_plain(tmp_path, monkeypatch, capsys):
    job = _long_edl_job(tmp_path)
    monkeypatch.setattr(make_short.subprocess, "run", _fake_remotion(set()))

    def bad_audio(*a, **k):
        raise subprocess.CalledProcessError(1, ["ffmpeg"])

    monkeypatch.setattr(make_short.long_render, "build_audio", bad_audio)
    assert make_short.main(["long", str(job), "--step", "render"]) == 3
    err = capsys.readouterr().err
    assert "finished chunks are kept; run render again" in err and "Traceback" not in err


# ---- fix wave: disk, whisper on long audio ----
def _fake_finish(monkeypatch, lufs):
    def run(cmd, **kw):
        if "bundle" in cmd:
            Path(cmd[cmd.index("--out-dir") + 1]).mkdir(parents=True, exist_ok=True)
            (Path(cmd[cmd.index("--out-dir") + 1]) / "take.mp4").write_bytes(b"copy")
            return subprocess.CompletedProcess(cmd, 0)
        Path(cmd[5]).write_bytes(b"mp4")
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(make_short.subprocess, "run", run)
    monkeypatch.setattr(make_short.long_render, "build_audio", lambda *a, **k: Path(a[3]).write_bytes(b"wav"))
    monkeypatch.setattr(make_short.long_render, "join", lambda pieces, audio, out: Path(out).write_bytes(b"j"))
    monkeypatch.setattr(make_short, "_loudnorm", lambda src, dst: Path(dst).write_bytes(b"final"))
    monkeypatch.setattr(make_short, "check_output",
                        lambda p: {"width": 1920, "height": 1080, "fps": 30.0, "lufs": lufs})


def test_long_render_clears_joined_and_bundle_after_checks(tmp_path, monkeypatch):
    job = _long_edl_job(tmp_path)
    _fake_finish(monkeypatch, -14.0)
    assert make_short.main(["long", str(job), "--step", "render"]) == 0
    out = job / "out"
    assert (out / "ljob.mp4").exists() and (out / "pieces" / "001.mp4").exists()
    assert not (out / "joined.mp4").exists() and not (out / "bundle").exists()


def test_long_render_keeps_joined_when_the_check_fails(tmp_path, monkeypatch):
    job = _long_edl_job(tmp_path)
    _fake_finish(monkeypatch, -20.0)
    assert make_short.main(["long", str(job), "--step", "render"]) != 0
    assert (job / "out" / "joined.mp4").exists()


def test_long_prep_turns_off_whisper_carry_over(tmp_path, monkeypatch):
    import content.scripts.video.prep.transcribe as tr
    seen = {}

    def fake(*a, **k):
        seen.update(k)
        return words_from("so this pan works")

    monkeypatch.setattr(tr, "transcribe", fake)
    monkeypatch.setattr(make_short, "normalize_wide", lambda s, d: Path(d).write_bytes(b"v"))
    make_short.prep_long(_ljob(tmp_path))
    assert seen.get("condition_on_previous_text") is False


def test_transcribe_passes_carry_over_to_whisper(tmp_path, monkeypatch):
    import sys
    import types

    import content.scripts.video.prep.transcribe as tr
    calls = []

    class FakeModel:
        def __init__(self, *a, **k):
            pass

        def transcribe(self, audio, **k):
            calls.append(k)
            return [], None

    monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=FakeModel))
    monkeypatch.setattr(tr, "load_audio", lambda p: [])
    tr.transcribe(tmp_path / "a.mp4")
    tr.transcribe(tmp_path / "a.mp4", condition_on_previous_text=False)
    assert calls[0]["condition_on_previous_text"] is True
    assert calls[1]["condition_on_previous_text"] is False
    assert calls[0]["initial_prompt"] is None
    tr.transcribe(tmp_path / "a.mp4", initial_prompt="Um, so, uh")
    assert calls[2]["initial_prompt"] == "Um, so, uh"
