import json
import subprocess
from pathlib import Path

import pytest

from content.scripts.video.prep.clip import (
    ClipSpec,
    Part,
    clip_spans,
    cut_window,
    load_clip,
    select_parts,
)
from content.scripts.video.prep.edl import PrepError
from content.scripts.video.prep.media import probe
from content.scripts.video.prep.words import Word
from tests.video.helpers import words_from


def _spec(parts, drop=(), source=Path("x.mp4")):
    return ClipSpec(source, (0.0, 60.0), [Part(a, b) for a, b in parts], list(drop))


def _tokens(words, idx):
    return " ".join(words[i].text for i in idx)


def test_load_clip_reads_parts_and_window(tmp_path):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src),
        "window": [10, 70.5],
        "parts": [{"from": "so", "to": "works"}, {"from": "later", "to": "end"}],
        "drop": ["pan pan"],
    }))
    spec = load_clip(tmp_path)
    assert spec.source == src
    assert spec.window == (10.0, 70.5)
    assert spec.parts == [Part("so", "works"), Part("later", "end")]
    assert spec.drop == ["pan pan"]


def test_load_clip_missing_source_stops(tmp_path):
    gone = tmp_path / "nope.mp4"
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(gone), "window": [0, 5], "parts": [{"from": "a", "to": "b"}],
    }))
    with pytest.raises(PrepError, match="nope.mp4"):
        load_clip(tmp_path)


def test_load_clip_bad_window_or_parts_stop(tmp_path):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    base = {"source": str(src), "window": [0, 5], "parts": [{"from": "a", "to": "b"}]}
    for patch in ({"window": [5, 5]}, {"parts": []}, {"parts": [{"from": " ", "to": "b"}]}):
        (tmp_path / "clip.json").write_text(json.dumps({**base, **patch}))
        with pytest.raises(PrepError):
            load_clip(tmp_path)
    (tmp_path / "clip.json").write_text("{nope")
    with pytest.raises(PrepError):
        load_clip(tmp_path)
    (tmp_path / "clip.json").unlink()
    with pytest.raises(PrepError):
        load_clip(tmp_path)


def test_select_parts_from_to_inclusive():
    words = words_from("a b c d e f")
    assert select_parts(words, _spec([("b", "d")])) == [[1, 2, 3]]


def test_select_parts_drops_fillers_and_drop_phrases():
    words = words_from("so um this pan pan pack works")
    idx = select_parts(words, _spec([("so", "works")], drop=["pan pan"]))
    assert _tokens(words, idx[0]) == "so this pack works"


def test_part_not_heard_stops():
    with pytest.raises(PrepError, match=r"Part 2.*zebra"):
        select_parts(words_from("a b c"), _spec([("a", "b"), ("zebra", "c")]))


def test_part_to_before_from_stops():
    with pytest.raises(PrepError, match=r"Part 1.*comes before"):
        select_parts(words_from("a b c d"), _spec([("c", "a")]))


def test_reordered_parts_lay_out_in_given_order():
    words = words_from("one two three four five six seven eight")
    idx = select_parts(words, _spec([("seven", "eight"), ("one", "two")]))
    spans, times = clip_spans(words, idx, [])
    assert len(spans) == 2
    assert spans[0]["srcStart"] > spans[1]["srcStart"]
    length0 = spans[0]["srcEnd"] - spans[0]["srcStart"]
    assert spans[1]["outStart"] == pytest.approx(spans[0]["outStart"] + length0, abs=0.002)
    assert spans[0]["hard"] is False and spans[1]["hard"] is True
    assert max(times[i][1] for i in idx[0]) <= min(times[i][0] for i in idx[1]) + 1e-6
    assert set(times) == set(idx[0]) | set(idx[1])


def test_filler_inside_part_becomes_a_cut():
    words = [Word("so", 0.0, 0.3), Word("um", 0.3, 0.9), Word("it", 0.9, 1.2), Word("works", 1.2, 1.5)]
    idx = select_parts(words, _spec([("so", "works")]))
    assert idx == [[0, 2, 3]]
    spans, times = clip_spans(words, idx, [])
    assert len(spans) == 2
    assert spans[1]["hard"] is False
    assert 1 not in times


def test_cut_window_is_wide_1080x608(tmp_path):
    src, dst = tmp_path / "in.mp4", tmp_path / "podcast.mp4"
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=25:duration=4",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(src),
        ],
        check=True,
    )
    cut_window(src, (1.0, 3.0), dst)
    info = probe(dst)
    assert (info["width"], info["height"]) == (1080, 608)
    assert info["fps"] == pytest.approx(30, abs=0.01)
    assert info["duration"] == pytest.approx(2.0, abs=0.1)
    assert info["has_audio"]


def test_short_filler_is_cut_not_left_audible():
    words = [Word("so", 0.0, 0.3), Word("um", 0.3, 0.5), Word("it", 0.5, 0.8), Word("works", 0.8, 1.1)]
    idx = select_parts(words, _spec([("so", "works")]))
    spans, _ = clip_spans(words, idx, [])
    assert not any(s["srcStart"] < 0.4 < s["srcEnd"] for s in spans)
    assert all(s["hard"] is False for s in spans)


def test_pad_never_reaches_into_dropped_word():
    words = [Word("so", 0.0, 0.3), Word("um", 0.3, 0.5), Word("it", 0.5, 0.8), Word("works", 0.8, 1.1)]
    idx = select_parts(words, _spec([("so", "works")]))
    spans, _ = clip_spans(words, idx, [])
    for s in spans:
        assert not (s["srcStart"] < 0.4 < s["srcEnd"])
    # outside the part too: the word before "it" is not entered by a part starting at "it"
    spans, _ = clip_spans(words, [[2, 3]], [])
    assert spans[0]["srcStart"] >= 0.5 - 1e-6


def test_part_with_every_word_dropped_stops():
    words = words_from("a um b")
    with pytest.raises(PrepError, match="Part 1"):
        select_parts(words, _spec([("um", "um")]))
    with pytest.raises(PrepError, match="Part 2"):
        clip_spans(words, [[0], []], [])


def test_part_whose_first_run_is_silent_still_gets_a_hard_join():
    words = words_from("one two three four")
    # the whole first run of part 2 is silent, so it yields no spans; its next run must carry the hard join
    idx = [[0, 1], [2, 3]]
    sil = [(0.6, 0.9)]
    spans, _ = clip_spans(words, [idx[0], [2, 3]], sil)
    assert spans[0]["hard"] is False
    assert [s["hard"] for s in spans].count(True) == 1
    first_of_part2 = next(s for s in spans if s["srcStart"] >= 0.55)
    assert first_of_part2["hard"] is True


def test_hard_goes_on_first_emitted_span_when_first_run_has_none(monkeypatch):
    from content.scripts.video.prep import clip as c
    words = words_from("a b c d e")
    real = c._run_spans
    calls = {"n": 0}

    def fake(ws, run, sil):
        calls["n"] += 1
        return [] if calls["n"] == 2 else real(ws, run, sil)

    monkeypatch.setattr(c, "_run_spans", fake)
    # part 1 = run [0]; part 2 = runs [2] (no spans) and [4]
    spans, _ = c.clip_spans(words, [[0], [2, 4]], [])
    assert len(spans) == 2
    assert spans[1]["hard"] is True


# ---- edit list and review sheet ----
from PIL import Image  # noqa: E402

from content.scripts.video.prep.clip import build_clip_edl, write_clip_review  # noqa: E402

TEXT = "so um this pan pack is the post purchase thing and the downside is almost nothing then it increased sales a lot"


def _job(tmp_path, img=(1760, 1000), window=(0.0, 60.0)):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src), "window": list(window),
        "parts": [{"from": "so", "to": "increased"}], "drop": [],
    }))
    (tmp_path / "podcast.json").write_text(json.dumps({"window": list(window), "source": str(src)}))
    (tmp_path / "pictures").mkdir()
    Image.new("RGB", img, "white").save(tmp_path / "pictures" / "proof.png")
    (tmp_path / "screens.json").write_text(json.dumps({
        "key": ["post purchase"],
        "screens": [
            {"show": "text", "from": "the downside", "to": "almost nothing",
             "small": ["the downside is"], "big": "almost nothing"},
            {"show": "proof", "from": "then it", "to": "increased", "picture": "proof.png",
             "underline": {"x": 100, "y": 400, "w": 600}},
        ],
    }))
    return tmp_path


def test_clip_edl_shape(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT), [])
    assert edl["format"] == "clip"
    assert edl["videoBox"] == {"x": 0, "y": 560, "w": 1080, "h": 608}
    assert edl["units"] and all("hard" in s for s in edl["spans"])
    assert edl["parts"] and edl["keys"] == ["post purchase"]
    assert edl["caption"] == {"x": 60, "y": 1200, "w": 880, "h": 280}
    assert [s["show"] for s in edl["screens"]] == ["text", "proof"]
    assert " ".join(edl["screens"][0]["layout"]["big"]) == "almost nothing"
    assert edl["duration"] > 0


def test_proof_box_and_underline_scaled(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT), [])
    pr = edl["screens"][1]
    assert (pr["box"]["w"], pr["box"]["h"]) == (880, 500)
    assert pr["underline"] == {"x": 50, "y": 200, "w": 300}
    assert (pr["imgW"], pr["imgH"]) == (1760, 1000)
    assert pr["shot"] == "job/pictures/proof.png"
    assert pr["captionBox"]["y"] == pr["box"]["y"] + pr["box"]["h"] + 40


def test_plan_stops_when_window_changed(tmp_path):
    job = _job(tmp_path)
    (job / "podcast.json").write_text(json.dumps({"window": [5.0, 60.0], "source": str(job / "ep.mp4")}))
    with pytest.raises(PrepError, match="run --step prep again"):
        build_clip_edl(job, words_from(TEXT), [])


def test_review_lists_parts_keys_and_screens(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT), [])
    write_clip_review(edl, job / "review.md")
    text = (job / "review.md").read_text(encoding="utf-8")
    assert "post purchase" in text and "POST PURCHASE" in text
    assert "text-only" in text and "almost nothing" in text.lower()
    assert "proof.png" in text and "red line" in text
    assert "um" not in text.split("Words kept")[1].split("Key words")[0].split()


def test_two_word_fix_merges_words():
    from content.scripts.video.prep.clip import merge_fixes
    words = words_from("sell Hexclub app Sales now")
    out = merge_fixes(words, {"Hexclub": "HexClad", "app sales": "upsells"})
    assert [w.text for w in out] == ["sell", "HexClad", "upsells", "now"]
    assert out[2].start == words[2].start and out[2].end == words[3].end


def test_review_joins_dash_tokens(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT.replace("post purchase", "post -purchase")), [])
    write_clip_review(edl, job / "review.md")
    assert "post-purchase" in (job / "review.md").read_text(encoding="utf-8")


# ---- fix wave: a timed drop cuts only the copy said at that time ----
def test_timed_drop_cuts_only_that_copy():
    words = words_from("so the the plan is the best")  # second "the" at 0.6, "the best" at 1.5
    spec = ClipSpec(Path("x.mp4"), (10.0, 70.0), [Part("so", "best")], [{"words": "the", "at": 10.3}])
    assert select_parts(words, spec) == [[0, 2, 3, 4, 5, 6]]


def test_timed_drop_not_heard_there_stops():
    words = words_from("so the the plan is the best")
    spec = ClipSpec(Path("x.mp4"), (10.0, 70.0), [Part("so", "best")], [{"words": "best", "at": 10.3}])
    with pytest.raises(PrepError, match="best"):
        select_parts(words, spec)


def test_load_clip_reads_timed_drop(tmp_path):
    src = tmp_path / "take.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src), "window": [10, 70], "parts": [{"from": "a", "to": "b"}],
        "drop": ["um yeah", {"words": "the", "at": 12.5}],
    }), encoding="utf-8")
    assert load_clip(tmp_path).drop == ["um yeah", {"words": "the", "at": 12.5}]
