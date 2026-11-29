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


# ---- Task 3: moments placed, corner box, pieces, edit list, review ----
import json as _json
import random as _random

import pytest
from PIL import Image

from content.scripts.video.prep.edl import PrepError
from content.scripts.video.prep.long import (
    build_long_edl,
    check_restarts,
    load_moments,
    pick_corner,
    split_pieces,
    write_long_review,
    write_moments_stub,
)


def _fill(n, tag="w"):
    return " ".join(f"{tag}{i}" for i in range(n))


def _job(tmp_path, moments, restarts=(), shorts=()):
    (tmp_path / "pictures").mkdir(exist_ok=True)
    (tmp_path / "moments.json").write_text(
        _json.dumps({"restarts": list(restarts), "moments": moments, "shorts": list(shorts)}), encoding="utf-8"
    )
    return tmp_path


def _png(path, size=(1600, 900), color=(240, 240, 240)):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path)


def _talk(middle, tail=100):
    """20 filler words, the middle, then `tail` filler words (0.3 s each)."""
    return words_from(f"{_fill(20, 'a')} {middle} {_fill(tail, 'z')}")


def _inside(inner, outer_x, top, bottom):
    return outer_x[0] <= inner["x"] and inner["x"] + inner["w"] <= outer_x[1] and top <= inner["y"] and inner["y"] + inner["h"] <= bottom


def _apart(a, b):
    return a["x"] + a["w"] <= b["x"] or b["x"] + b["w"] <= a["x"] or a["y"] + a["h"] <= b["y"] or b["y"] + b["h"] <= a["y"]


def test_write_moments_stub_never_overwrites(tmp_path):
    assert write_moments_stub(tmp_path) is True
    assert _json.loads((tmp_path / "moments.json").read_text(encoding="utf-8")) == {"restarts": [], "moments": [], "shorts": []}
    (tmp_path / "moments.json").write_text('{"restarts": [], "moments": [], "shorts": [], "mine": 1}', encoding="utf-8")
    assert write_moments_stub(tmp_path) is False
    assert "mine" in (tmp_path / "moments.json").read_text(encoding="utf-8")


def test_restart_words_mismatch_stops():
    w = words_from("so the the plan")
    check_restarts(w, [{"start": 0.3, "end": 0.6, "words": "The,"}])
    with pytest.raises(PrepError, match=r"restart at 0\.3 s doesn't match"):
        check_restarts(w, [{"start": 0.3, "end": 0.6, "words": "a"}])


def test_load_moments_names_the_bad_moment(tmp_path):
    _job(tmp_path, [{"show": "number", "at": "x", "text": "4"}, {"show": "proof", "at": "y", "picture": "gone.png"}])
    with pytest.raises(PrepError, match="Moment 2"):
        load_moments(tmp_path)
    _job(tmp_path, [{"show": "video", "at": "x"}])
    with pytest.raises(PrepError, match="Moment 1"):
        load_moments(tmp_path)
    _png(tmp_path / "pictures" / "t.png", (400, 200))
    _job(tmp_path, [{"show": "tweet", "at": "x", "picture": "t.png", "highlight": {"x": 300, "y": 10, "w": 200, "h": 20}}])
    with pytest.raises(PrepError, match="Moment 1"):
        load_moments(tmp_path)
    _job(tmp_path, [], restarts=[{"start": 2, "end": 1, "words": "a"}])
    with pytest.raises(PrepError, match="Restart 1"):
        load_moments(tmp_path)


def test_moment_phrase_not_heard_stops(tmp_path):
    _job(tmp_path, [{"show": "number", "at": "liquid death", "text": "40%"}])
    with pytest.raises(PrepError, match="liquid death"):
        build_long_edl(tmp_path, _talk("forty percent"), silences=[])


def test_overlapping_moments_stop(tmp_path):
    _png(tmp_path / "pictures" / "p.png")
    _job(tmp_path, [
        {"show": "proof", "at": "alpha", "until": "gamma", "picture": "p.png"},
        {"show": "number", "at": "beta", "text": "40%"},
    ])
    with pytest.raises(PrepError, match=r"Moments 1 .*and 2 .*overlap"):
        build_long_edl(tmp_path, _talk("alpha beta forty percent gamma"), silences=[])


def test_card_word_not_said_stops(tmp_path):
    _job(tmp_path, [{"show": "card", "from": "it costs", "to": "almost nothing", "small": "", "big": "almost zero"}])
    with pytest.raises(PrepError, match="zero"):
        build_long_edl(tmp_path, _talk("it costs almost nothing"), silences=[])


def test_card_is_on_at_least_two_seconds(tmp_path):
    _job(tmp_path, [{"show": "card", "from": "it costs", "to": "almost nothing", "small": "it costs", "big": "almost nothing"}])
    edl = build_long_edl(tmp_path, _talk("it costs almost nothing"), silences=[])
    (card,) = edl["moments"]
    assert abs(card["outEnd"] - card["outStart"] - 2.0) < 1e-6
    assert card["layout"]["big"] == ["almost nothing"]


def test_moment_in_last_20s_left_out(tmp_path):
    _job(tmp_path, [{"show": "number", "at": "forty percent", "text": "40%"}])
    edl = build_long_edl(tmp_path, _talk("forty percent", tail=30), silences=[])
    assert edl["moments"] == []
    assert len(edl["leftOut"]) == 1 and "end-screen" in edl["leftOut"][0]["why"]


def test_pick_corner_prefers_plain_side(tmp_path):
    rng = _random.Random(1)
    im = Image.new("L", (400, 200), 200)
    for x in range(200, 400):
        for y in range(200):
            im.putpixel((x, y), rng.randrange(256))
    im.save(tmp_path / "busy.png")
    assert pick_corner(tmp_path / "busy.png", (0, 100, 100, 100), (300, 100, 100, 100)) == "left"
    _png(tmp_path / "flat.png", (400, 200))
    assert pick_corner(tmp_path / "flat.png", (0, 100, 100, 100), (300, 100, 100, 100)) == "right"


def test_proof_box_inside_content_area_and_clear_of_face_box(tmp_path):
    _png(tmp_path / "pictures" / "home.png", (1600, 900))
    _png(tmp_path / "pictures" / "logo.png", (800, 100), (20, 20, 20))
    _job(tmp_path, [{"show": "proof", "at": "liquid death", "picture": "home.png", "logo": "logo.png",
                     "redact": [{"x": 100, "y": 100, "w": 200, "h": 50}]}])
    edl = build_long_edl(tmp_path, _talk("liquid death sells water"), silences=[])
    (p,) = edl["moments"]
    assert abs(p["outEnd"] - p["outStart"] - 5.0) < 1e-6
    area = (80, 1420) if p["corner"] == "right" else (500, 1840)
    assert _inside(p["box"], area, 70, 1080)
    assert _inside(p["logoBox"], area, 70, 1080)
    assert _apart(p["box"], p["faceBox"]) and _apart(p["logoBox"], p["faceBox"])
    assert p["faceBox"]["w"] == 422 and p["faceBox"]["h"] == 508 and p["faceBox"]["y"] == 1080 - 22 - 508
    assert p["shot"] == "job/pictures/home.png"
    r = p["redact"][0]
    assert r["x"] >= p["box"]["x"] and r["y"] >= p["box"]["y"] and r["w"] < 200


def test_tweet_highlight_sits_inside_the_tweet(tmp_path):
    _png(tmp_path / "pictures" / "t.png", (1100, 500))
    _job(tmp_path, [{"show": "tweet", "at": "he tweeted", "picture": "t.png",
                     "highlight": {"x": 40, "y": 210, "w": 900, "h": 120}}])
    edl = build_long_edl(tmp_path, _talk("he tweeted never again"), silences=[])
    (t,) = edl["moments"]
    assert abs(t["outEnd"] - t["outStart"] - 6.0) < 1e-6
    h, b = t["highlight"], t["box"]
    assert b["x"] <= h["x"] and h["x"] + h["w"] <= b["x"] + b["w"] + 1
    assert b["y"] <= h["y"] and h["y"] + h["h"] <= b["y"] + b["h"] + 1
    assert _apart(b, t["faceBox"])


def _spans(n):
    return [{"srcStart": float(i), "srcEnd": float(i + 1), "outStart": float(i), "zoom": 1.0, "hard": False} for i in range(n)]


def test_pieces_cover_all_frames_and_never_split_a_moment():
    placed = [{"show": "number", "outStart": 175.5, "outEnd": 184.5}, {"show": "card", "outStart": 358.0, "outEnd": 363.0}]
    pieces = split_pieces(_spans(600), placed, 600.0, 30)
    assert len(pieces) == 3
    assert pieces[0]["from"] == 0 and pieces[-1]["to"] == 600 * 30 - 1
    for a, b in zip(pieces, pieces[1:]):
        assert b["from"] == a["to"] + 1
        assert b["from"] % 30 == 0  # at a span start
        for m in placed:
            assert not (m["outStart"] * 30 < b["from"] < m["outEnd"] * 30)
    assert split_pieces(_spans(200), [], 200.0, 30) == [{"from": 0, "to": 5999}]


def test_short_outside_30_90_seconds_stops(tmp_path):
    _job(tmp_path, [], shorts=[{"from": "nobody buys", "to": "the trick", "why": "bold"}])
    with pytest.raises(PrepError, match="short 1 is .* keep it 30–90 s"):
        build_long_edl(tmp_path, _talk("nobody buys water that's the trick"), silences=[])


def test_long_edl_shape(tmp_path, monkeypatch):
    monkeypatch.delenv("LONG_PIECE_SECONDS", raising=False)
    _job(tmp_path, [{"show": "number", "at": "forty percent", "text": "40%"}])
    edl = build_long_edl(tmp_path, _talk("forty percent"), silences=[])
    assert (edl["format"], edl["width"], edl["height"], edl["fps"]) == ("long", 1920, 1080, 30)
    assert edl["video"] == "job/take.mp4" and edl["zoomOriginY"] == 0.4
    assert all({"srcStart", "srcEnd", "outStart", "zoom", "hard"} <= set(s) for s in edl["spans"])
    assert edl["pieces"] and edl["pieces"][0]["from"] == 0
    assert edl["look"]["bg"] == "#141416" and edl["look"]["pill"]["h"] == 170
    (n,) = edl["moments"]
    assert n["text"] == "40%" and n["fontSize"] == 120 and n["outStart"] == 6.0
    monkeypatch.setenv("LONG_PIECE_SECONDS", "10")
    assert len(build_long_edl(tmp_path, _talk("forty percent"), silences=[])["pieces"]) > 1


def test_review_lists_restarts_moments_shorts(tmp_path):
    words = words_from(f"{_fill(20, 'a')} nobody buys the the water forty percent {_fill(150, 'b')} that's the trick {_fill(30, 'z')}")
    _job(
        tmp_path,
        [{"show": "number", "at": "forty percent", "text": "40%"}, {"show": "number", "at": "b149", "text": "149"}],
        restarts=[{"start": 6.6, "end": 6.9, "words": "the"}],
        shorts=[{"from": "nobody buys", "to": "that's the trick", "why": "bold claim then a rule"}],
    )
    with pytest.raises(PrepError):  # "b149" isn't a number Juan said
        build_long_edl(tmp_path, words, silences=[])
    _job(
        tmp_path,
        [{"show": "number", "at": "forty percent", "text": "40%"}, {"show": "card", "from": "z25", "to": "z27", "small": "", "big": "z26"}],
        restarts=[{"start": 6.6, "end": 6.9, "words": "the"}],
        shorts=[{"from": "nobody buys", "to": "that's the trick", "why": "bold claim then a rule"}],
    )
    edl = build_long_edl(tmp_path, words, silences=[])
    assert edl["restarts"][0]["words"] == "the"
    write_long_review(edl, tmp_path / "review.md")
    text = (tmp_path / "review.md").read_text(encoding="utf-8")
    assert "the" in text and "00:06" in text
    assert "40%" in text and "bold claim then a rule" in text
    assert "end-screen" in text and "clip.json" in text
    s = edl["shorts"][0]
    assert 30 <= s["srcEnd"] - s["srcStart"] <= 90


# ---- fix wave: HDR and upright takes ----
from content.scripts.video.prep import long as _long_mod


def _clip(path, size="1920x1080", extra=()):
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=30:duration=1",
         "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-shortest", "-pix_fmt", "yuv420p", *extra, str(path)],
        check=True,
    )
    return path


def _transfer(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=color_transfer",
         "-of", "default=nw=1:nk=1", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    return out


HDR_TAGS = {
    trc: ["-vf", f"setparams=color_trc={trc}:color_primaries=bt2020:colorspace=bt2020nc"]
    for trc in ("arib-std-b67", "smpte2084")
}


@pytest.mark.parametrize("trc", sorted(HDR_TAGS))
def test_hdr_take_is_tone_mapped_to_sdr(tmp_path, trc):
    if not _long_mod.can_tone_map():
        pytest.skip("this ffmpeg has no zscale/tonemap")
    src = _clip(tmp_path / "hdr.mp4", extra=HDR_TAGS[trc])
    assert _transfer(src) == trc
    dst = tmp_path / "take.mp4"
    normalize_wide(src, dst)
    assert _transfer(dst) == "bt709"
    p = probe(dst)
    assert (p["width"], p["height"]) == (2560, 1440)


def test_hdr_take_stops_without_tone_map_filters(tmp_path, monkeypatch):
    monkeypatch.setattr(_long_mod, "can_tone_map", lambda: False)
    src = _clip(tmp_path / "hdr.mp4", extra=HDR_TAGS["arib-std-b67"])
    with pytest.raises(PrepError, match="filmed in HDR .* film with HDR off"):
        normalize_wide(src, tmp_path / "take.mp4")


def test_upright_take_stops(tmp_path):
    src = _clip(tmp_path / "up.mp4", size="1080x1920")
    with pytest.raises(PrepError, match="filmed upright .* phone held sideways"):
        normalize_wide(src, tmp_path / "take.mp4")
    assert not (tmp_path / "take.mp4").exists()


def test_sideways_file_rotated_upright_stops(tmp_path):
    flat = _clip(tmp_path / "flat.mp4")
    rotated = tmp_path / "rot.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-display_rotation", "90", "-i", str(flat),
                    "-c", "copy", str(rotated)], check=True)
    with pytest.raises(PrepError, match="filmed upright"):
        normalize_wide(rotated, tmp_path / "take.mp4")


# ---- fix wave: what the review shows, squeezed moments, restarts inside shorts ----
def test_review_shows_card_words_as_drawn(tmp_path):
    _job(tmp_path, [{"show": "card", "from": "it costs", "to": "almost nothing", "small": "It costs",
                     "big": "Almost nothing"}])
    edl = build_long_edl(tmp_path, _talk("it costs almost nothing"), silences=[])
    write_long_review(edl, tmp_path / "review.md")
    text = (tmp_path / "review.md").read_text(encoding="utf-8")
    assert "Almost nothing" in text and "ALMOST NOTHING" not in text


def test_moment_cut_short_by_the_next_stops(tmp_path):
    _png(tmp_path / "pictures" / "p.png")
    _job(tmp_path, [
        {"show": "proof", "at": "alpha", "picture": "p.png"},
        {"show": "number", "at": "forty percent", "text": "40%"},
    ])
    with pytest.raises(PrepError, match=r"the brand page at 00:06 would only show for 0\.9 s — "
                                        r"the number pill right after it cuts it short; move or drop one"):
        build_long_edl(tmp_path, _talk("alpha b c forty percent"), silences=[])


def test_moment_cut_short_by_the_end_screen_stops(tmp_path):
    _job(tmp_path, [{"show": "number", "at": "forty percent", "text": "40%"}])
    with pytest.raises(PrepError, match=r"the number pill at 00:06 would only show for 0\.\d s — "
                                        r"the face-only last 20 s cuts it short"):
        build_long_edl(tmp_path, _talk("forty percent", tail=66), silences=[])


def test_review_lists_restarts_inside_a_short_as_drops(tmp_path):
    words = words_from(f"{_fill(20, 'a')} nobody buys the the water {_fill(150, 'b')} that's the trick {_fill(30, 'z')}")
    _job(tmp_path, [], restarts=[{"start": 6.6, "end": 6.9, "words": "the"}],
         shorts=[{"from": "nobody buys", "to": "that's the trick", "why": "bold claim then a rule"}])
    edl = build_long_edl(tmp_path, words, silences=[])
    assert edl["shorts"][0]["drop"] == [{"words": "the", "at": 6.6}]
    write_long_review(edl, tmp_path / "review.md")
    text = (tmp_path / "review.md").read_text(encoding="utf-8")
    line = next(ln for ln in text.splitlines() if ln.lstrip().startswith("clip.json:"))
    snippet = _json.loads(line.split("clip.json:", 1)[1])
    assert snippet["source"] == str(tmp_path / "take.mp4")
    assert snippet["window"] == edl["shorts"][0]["window"]
    assert snippet["drop"] == [{"words": "the", "at": 6.6}]
    assert snippet["parts"] == [{"from": "nobody buys", "to": "that's the trick"}]
