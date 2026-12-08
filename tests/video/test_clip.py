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


def test_cut_window_is_wide_1920x1080(tmp_path):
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
    assert (info["width"], info["height"]) == (1920, 1080)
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


# ---- v2: gentler cuts ----
def test_half_second_gap_inside_a_part_is_kept():
    words = [Word("so", 0.0, 0.3), Word("this", 0.8, 1.1), Word("works", 1.1, 1.4)]  # 0.5 s gap
    spans, _ = clip_spans(words, [[0, 1, 2]], [])
    assert len(spans) == 1


def test_gap_near_a_second_inside_a_part_is_cut():
    words = [Word("so", 0.0, 0.3), Word("this", 1.2, 1.5), Word("works", 1.5, 1.8)]  # 0.9 s gap
    spans, _ = clip_spans(words, [[0, 1, 2]], [])
    assert len(spans) == 2


def test_cut_settings_come_from_layout():
    from content.scripts.video.prep.edl import LAYOUT
    assert LAYOUT["clip"]["cut"] == {"maxGap": 0.7, "pad": 0.15}


def test_plan_finds_silences_at_the_gentler_length(tmp_path, monkeypatch):
    from content.scripts.video.prep import clip as c
    job = _job(tmp_path)
    seen = {}

    def fake(path, min_len=0.3):
        seen["min_len"] = min_len
        return []

    monkeypatch.setattr(c, "detect_silences", fake)
    c.build_clip_edl(job, words_from(TEXT))
    assert seen["min_len"] == 0.7


# ---- v2: catch the ums ----
def test_um_prompt_has_ums_and_vocab():
    from content.scripts.video.prep.clip import um_prompt
    base = um_prompt([])
    assert base.startswith("Um, so, uh, I- I think")
    with_vocab = um_prompt(["CRO", "stat sig"])
    assert with_vocab.startswith(base.rstrip("."))
    assert "CRO" in with_vocab and "stat sig" in with_vocab


def test_load_clip_reads_vocab_and_focus(tmp_path):
    from content.scripts.video.prep.clip import INHERIT
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src), "window": [0, 30], "vocab": ["CRO"], "focus": {"x": 0.25, "y": 0.4},
        "parts": [{"from": "a", "to": "b"}, {"from": "c", "to": "d", "focus": None},
                  {"from": "e", "to": "f", "focus": {"x": 0.7, "y": 0.5}}],
    }))
    spec = load_clip(tmp_path)
    assert spec.vocab == ["CRO"]
    assert spec.focus == (0.25, 0.4)
    assert [p.focus for p in spec.parts] == [INHERIT, None, (0.7, 0.5)]


def test_load_clip_defaults_no_vocab_no_focus(tmp_path):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src), "window": [0, 30], "parts": [{"from": "a", "to": "b"}]}))
    spec = load_clip(tmp_path)
    assert spec.vocab == [] and spec.focus is None


def test_load_clip_bad_focus_stops(tmp_path):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    for focus in ({"x": 1.4, "y": 0.5}, {"x": 0.5}, "middle"):
        (tmp_path / "clip.json").write_text(json.dumps({
            "source": str(src), "window": [0, 30], "focus": focus, "parts": [{"from": "a", "to": "b"}]}))
        with pytest.raises(PrepError, match="focus"):
            load_clip(tmp_path)


# ---- v2: shots (motion) ----
from content.scripts.video.prep.clip import plan_shots  # noqa: E402


def _spans_at(*outs, hard=()):
    return [{"srcStart": 0, "srcEnd": 1, "outStart": o, "hard": i in hard} for i, o in enumerate(outs)]


def _check_cover(shots, duration):
    assert shots[0]["outStart"] == 0
    assert shots[-1]["outEnd"] == pytest.approx(duration)
    for a, b in zip(shots, shots[1:]):
        assert a["outEnd"] == b["outStart"]


def test_shots_cover_the_clip_without_gaps():
    starts = [i * 0.3 for i in range(100)]
    shots = plan_shots(_spans_at(0.0), 30.0, [(0.3, 0.4)], starts)
    _check_cover(shots, 30.0)
    assert len(shots) > 4
    assert all(3.0 - 1e-6 <= s["outEnd"] - s["outStart"] <= 5.0 + 1e-6 for s in shots)
    zooms = [s["zoom"] for s in shots]
    assert zooms[0] == 1.0 and 1.6 in zooms
    assert all(a != b for a, b in zip(zooms, zooms[1:]))  # wide and close take turns
    close = next(s for s in shots if s["zoom"] > 1)
    assert (close["x"], close["y"]) == (0.3, 0.4)
    assert (shots[0]["x"], shots[0]["y"]) == (0.5, 0.5)


def test_shot_switch_lands_on_a_join_when_one_is_in_range():
    starts = [i * 0.3 for i in range(40)]
    shots = plan_shots(_spans_at(0.0, 3.55, 9.2), 12.0, [(0.3, 0.4)], starts)
    assert shots[0]["outEnd"] == pytest.approx(3.55)
    _check_cover(shots, 12.0)


def test_shot_switch_falls_back_to_a_word_start():
    starts = [0.0, 1.0, 2.0, 3.3, 4.1, 5.0, 6.0, 7.0, 8.0, 9.0]
    shots = plan_shots(_spans_at(0.0), 10.0, [(0.3, 0.4)], starts)
    assert shots[0]["outEnd"] == pytest.approx(4.1)


def test_no_focus_means_one_wide_shot():
    shots = plan_shots(_spans_at(0.0, 4.0), 20.0, [None], [i * 0.5 for i in range(40)])
    assert shots == [{"outStart": 0, "outEnd": 20.0, "zoom": 1.0, "x": 0.5, "y": 0.5}]


def test_part_without_focus_has_no_close_shots():
    # part 1: 0-10 s with a focus; part 2: 10-30 s with focus null (the host's question)
    starts = [i * 0.3 for i in range(100)]
    shots = plan_shots(_spans_at(0.0, 10.0, hard=(1,)), 30.0, [(0.3, 0.4), None], starts)
    _check_cover(shots, 30.0)
    assert any(s["zoom"] > 1 for s in shots if s["outEnd"] <= 10.0)
    assert all(s["zoom"] == 1.0 for s in shots if s["outEnd"] > 10.0)
    assert all(a != b for a, b in zip(shots, shots[1:]))  # identical neighbours merged


def test_short_tail_joins_the_shot_before():
    shots = plan_shots(_spans_at(0.0), 6.0, [(0.3, 0.4)], [i * 0.3 for i in range(20)])
    _check_cover(shots, 6.0)
    assert all(s["outEnd"] - s["outStart"] >= 3.0 - 1e-6 for s in shots)


def test_clip_edl_has_shots(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT), [])
    _check_cover(edl["shots"], edl["duration"])


# ---- v2: chart screens and screen limits ----
LEVERS = ("so the levers are free gifts and the offer and shipping and then it grew 2 million and "
          "15 % more and that was the end of it really")


def _chart_job(tmp_path, screens):
    src = tmp_path / "ep.mp4"
    src.write_bytes(b"x")
    (tmp_path / "clip.json").write_text(json.dumps({
        "source": str(src), "window": [0, 60], "parts": [{"from": "so", "to": "really"}]}))
    (tmp_path / "podcast.json").write_text(json.dumps({"window": [0, 60], "source": str(src)}))
    (tmp_path / "screens.json").write_text(json.dumps({"key": [], "screens": screens}))
    return tmp_path


def test_chart_list_screen_in_edl(tmp_path):
    job = _chart_job(tmp_path, [{"show": "chart", "from": "the levers", "to": "shipping", "title": "the levers",
                                 "chart": {"kind": "list", "items": ["free gifts", "the offer", "shipping", "pricing"]}}])
    edl = build_clip_edl(job, words_from(LEVERS), [])
    ch = edl["screens"][0]
    assert ch["show"] == "chart" and ch["title"] == "the levers"
    assert ch["box"] == {"x": 60, "y": 300, "w": 880, "h": 700}
    assert ch["captionBox"]["y"] == 300 + 700 + 40
    items = ch["chart"]["items"]
    assert ch["chart"]["kind"] == "list"
    assert [i["text"] for i in items] == ["free gifts", "the offer", "shipping", "pricing"]
    # "free gifts" is said at 1.2 s, the screen starts at "the" (0.3 s)
    assert items[0]["at"] == pytest.approx(0.9, abs=0.02)
    assert items[1]["at"] == pytest.approx(1.8, abs=0.02)
    # "pricing" is never said there: staggered after half the draw time
    assert items[3]["at"] == pytest.approx(0.75 + 3 * 0.4)
    assert edl["units"]  # captions keep running under a chart


def test_chart_bars_and_line_in_edl(tmp_path):
    job = _chart_job(tmp_path, [
        {"show": "chart", "from": "the levers", "to": "free gifts", "title": "what moves it",
         "chart": {"kind": "line", "shape": "climb", "labels": {"end": "growth"}}},
        {"show": "chart", "from": "it grew", "to": "more", "title": "2 million",
         "chart": {"kind": "bars", "items": [{"label": "before", "value": 1}, {"label": "15%", "value": 2}]}},
    ])
    edl = build_clip_edl(job, words_from(LEVERS), [])
    line, bars = edl["screens"]
    assert line["chart"] == {"kind": "line", "shape": "climb", "labels": {"end": "growth"}}
    assert [b["label"] for b in bars["chart"]["items"]] == ["before", "15%"]
    assert bars["chart"]["items"][1]["value"] == 2
    assert bars["chart"]["items"][0]["at"] == pytest.approx(0.75)  # not said: staggered
    assert bars["chart"]["items"][1]["at"] == pytest.approx(1.5, abs=0.02)  # "15 %" said 1.5 s in


def test_chart_number_not_said_stops(tmp_path):
    job = _chart_job(tmp_path, [{"show": "chart", "from": "it grew", "to": "more", "title": "3 million",
                                 "chart": {"kind": "list", "items": ["growth"]}}])
    with pytest.raises(PrepError, match="Screen 1: Juan doesn't say “3” there"):
        build_clip_edl(job, words_from(LEVERS), [])


def test_screens_covering_over_half_stop(tmp_path):
    job = _chart_job(tmp_path, [
        {"show": "chart", "from": "so", "to": "grew", "title": "levers", "chart": {"kind": "list", "items": ["gifts"]}},
        {"show": "text", "from": "2 million", "to": "end", "small": [], "big": "the end"},
    ])
    with pytest.raises(PrepError, match=r"Screens cover \d+% of the clip; keep them to half or less"):
        build_clip_edl(job, words_from(LEVERS), [])


def test_one_screen_too_long_stops(tmp_path):
    job = _chart_job(tmp_path, [{"show": "chart", "from": "the levers", "to": "million", "title": "levers",
                                 "chart": {"kind": "list", "items": ["gifts"]}}])
    with pytest.raises(PrepError, match=r"Screen 1 lasts \d+\.\d s; 9 s at most — split it or end it sooner"):
        build_clip_edl(job, words_from(LEVERS, step=0.7), [])


def test_review_lists_chart_in_plain_words(tmp_path):
    job = _chart_job(tmp_path, [{"show": "chart", "from": "the levers", "to": "shipping", "title": "the levers",
                                 "chart": {"kind": "list", "items": ["free gifts", "the offer"]}}])
    edl = build_clip_edl(job, words_from(LEVERS), [])
    write_clip_review(edl, job / "review.md")
    text = (job / "review.md").read_text(encoding="utf-8")
    assert "chart (list) at 0.3 s for 3.0 s: the levers — free gifts, the offer" in text


def test_review_shows_caption_groups(tmp_path):
    job = _job(tmp_path)
    edl = build_clip_edl(job, words_from(TEXT), [])
    write_clip_review(edl, job / "review.md")
    caps = (job / "review.md").read_text(encoding="utf-8").split("Captions as they appear")[1]
    assert " / " in caps and "POST PURCHASE" in caps
