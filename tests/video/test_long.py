import subprocess

from content.scripts.video.prep.long import (
    assign_zoom,
    find_restarts,
    long_spans,
    normalize_wide,
    write_suggestions,
)
from content.scripts.video.prep.media import probe
from content.scripts.video.prep.words import Word

from .helpers import words_from


def test_stutter_is_a_restart():
    r = find_restarts(words_from("so the the plan"))
    assert len(r) == 1
    assert r[0]["words"] == "the"
    assert r[0]["start"] == 0.3 and r[0]["end"] == 0.6


def test_restart_keeps_last_version():
    r = find_restarts(words_from("the best brands the best brands win"))
    assert len(r) == 1
    assert r[0]["words"] == "the best brands"
    assert r[0]["kept"].startswith("the best brands win")
    assert r[0]["start"] == 0.0 and r[0]["end"] == 0.9


def test_no_restart_for_far_repeat():
    filler = " ".join(f"w{i}" for i in range(20))
    assert find_restarts(words_from(f"the best brands {filler} the best brands")) == []


def _gap_words(spec):
    """spec: list of (text, start, end)"""
    return [Word(t, s, e) for t, s, e in spec]


def test_long_spans_cut_half_second_pauses():
    w = _gap_words([("a", 0.0, 0.3), ("b", 0.3, 0.6), ("c", 1.2, 1.5), ("d", 1.5, 1.8)])
    assert len(long_spans(w, [], [])) == 2
    w = _gap_words([("a", 0.0, 0.3), ("b", 0.3, 0.6), ("c", 1.0, 1.3), ("d", 1.3, 1.6)])
    assert len(long_spans(w, [], [])) == 1


def test_approved_restart_is_cut():
    w = words_from("so the best brands the best brands win every time")
    base = long_spans(w, [], [])
    r = find_restarts(w)
    cut = long_spans(w, r, [])
    out = lambda sp: sp[-1]["outStart"] + sp[-1]["srcEnd"] - sp[-1]["srcStart"]
    assert abs((out(base) - out(cut)) - (r[0]["end"] - r[0]["start"])) < 0.2
    for s in cut:
        assert not (s["srcStart"] < r[0]["end"] - 0.1 and s["srcEnd"] > r[0]["start"] + 0.1 and s["srcStart"] >= r[0]["start"])


def _span(a, b, out):
    return {"srcStart": a, "srcEnd": b, "outStart": out, "zoom": 1.0, "hard": False}


def test_zoom_alternates_and_changes_are_hard():
    w = words_from("x " * 30)
    spans = [_span(0, 2.5, 0), _span(2.5, 5, 2.5), _span(5, 7.5, 5)]
    z = assign_zoom(spans, w)
    assert [s["zoom"] for s in z] == [1.0, 1.15, 1.0]
    assert [s["hard"] for s in z] == [False, True, True]


def test_zoom_holds_at_least_two_seconds():
    w = words_from("x " * 30)
    spans = [_span(i, i + 1, i) for i in range(8)]
    z = assign_zoom(spans, w)
    last, prev = 0.0, z[0]["zoom"]
    for s in z[1:]:
        if s["zoom"] != prev:
            assert s["outStart"] - last >= 2.0 - 1e-6
            assert s["hard"] is True
            last, prev = s["outStart"], s["zoom"]
    assert len({s["zoom"] for s in z}) == 2


def test_long_stretch_is_split_for_zoom():
    w = [Word(f"w{i}", i * 0.5, i * 0.5 + 0.4) for i in range(18)]
    z = assign_zoom([_span(0, 9, 0)], w)
    assert len(z) > 1
    bounds = [s["outStart"] for s in z] + [9.0]
    assert all(b - a <= 4.0 + 1e-6 for a, b in zip(bounds, bounds[1:]))
    assert abs(sum(s["srcEnd"] - s["srcStart"] for s in z) - 9.0) < 1e-6
    assert all(s["hard"] for s in z[1:])


def test_write_suggestions(tmp_path):
    write_suggestions(tmp_path, words_from("so the the plan"))
    import json
    d = json.loads((tmp_path / "suggestions.json").read_text(encoding="utf-8"))
    assert len(d["restarts"]) == 1 and d["numbers"] == []


def test_normalize_wide_is_2560x1440(tmp_path):
    src, dst = tmp_path / "s.mp4", tmp_path / "t.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=25:duration=2",
         "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-shortest", "-pix_fmt", "yuv420p", str(src)],
        check=True,
    )
    normalize_wide(src, dst)
    p = probe(dst)
    assert (p["width"], p["height"]) == (2560, 1440)
    assert round(p["fps"]) == 30


def test_split_never_leaves_hold_over_four_seconds():
    w = [Word("a", 0.0, 1.4), Word("b", 1.6, 4.7), Word("c", 4.9, 8.0)]
    z = assign_zoom([_span(0, 8, 0)], w)
    bounds = [s["outStart"] for s in z] + [8.0]
    assert all(b - a <= 4.0 + 1e-6 for a, b in zip(bounds, bounds[1:]))


def test_split_with_only_a_late_gap_accepts_overrun():
    w = [Word("a", 0.0, 4.7), Word("b", 4.9, 9.0)]
    z = assign_zoom([_span(0, 9, 0)], w)
    assert len(z) == 2


def test_stutter_across_a_filler_is_a_restart():
    r = find_restarts(words_from("so the um the plan"))
    assert len(r) == 1
    assert r[0]["words"] == "the um"


def test_write_suggestions_lists_numbers(tmp_path):
    import json
    write_suggestions(tmp_path, words_from("about forty percent of them paid 4k for 1.2 million"))
    d = json.loads((tmp_path / "suggestions.json").read_text(encoding="utf-8"))
    assert [n["value"] for n in d["numbers"]] == ["40", "4000", "1200000"]
    assert d["numbers"][0] == {"at": 0.3, "said": "forty percent", "value": "40"}
