import json

import pytest
from PIL import Image

from content.scripts.video.prep.edl import PrepError
from content.scripts.video.prep.screens import (
    caption_units,
    fit_key,
    fit_text_screen,
    load_screens,
    place_screens,
    write_stub,
)
from content.scripts.video.prep.words import Word
from tests.video.helpers import words_from


def times_of(words):
    return [(w.start, w.end) for w in words]


def test_write_stub_never_overwrites(tmp_path):
    assert write_stub(tmp_path) is True
    assert json.loads((tmp_path / "screens.json").read_text()) == {"key": [], "screens": []}
    (tmp_path / "screens.json").write_text('{"key": ["x"], "screens": []}')
    assert write_stub(tmp_path) is False
    assert json.loads((tmp_path / "screens.json").read_text())["key"] == ["x"]


def test_key_phrase_is_one_big_unit():
    w = words_from("big deal is huge")
    units = caption_units(w, times_of(w), ["big deal"], lambda t: t, [])
    assert [u["text"] for u in units] == ["big deal", "is huge"]
    assert units[0]["key"] is True and units[0]["fontSize"] == 150
    assert units[1]["key"] is False and units[1]["fontSize"] == 60
    assert units[0]["outStart"] == 0.0 and units[0]["outEnd"] == units[1]["outStart"]


def test_hyphenated_key_matches_spoken_either_way():
    for spoken in ("a post-purchase b", "a post purchase b"):
        w = words_from(spoken)
        units = caption_units(w, times_of(w), ["post-purchase"], lambda t: t, [])
        assert [u["text"] for u in units if u["key"]] == ["post-purchase"]


def test_long_key_word_shrinks_but_fits():
    assert 90 <= fit_key("countlesscountless") < 150


def test_key_phrase_not_heard_stops():
    w = words_from("one two three")
    with pytest.raises(PrepError, match="countless"):
        caption_units(w, times_of(w), ["countless times"], lambda t: t, [])


def test_units_replace_each_other():
    w = words_from("one two three four five six seven")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["one two three", "four five six", "seven"]
    assert units[0]["outEnd"] == units[1]["outStart"]
    assert units[1]["outEnd"] == units[2]["outStart"]
    assert units[2]["outEnd"] == w[-1].end


def test_group_held_until_its_last_word_ends():
    w = words_from("one two") + [Word("three", 3.0, 3.3)]
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert units[0] == {"text": "one two", "key": False, "fontSize": 60, "outStart": 0.0, "outEnd": 0.6}


def test_group_breaks_after_punctuation():
    w = words_from("free gifts, and the offer. Then shipping?")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["free gifts", "and the offer", "then shipping"]


def test_group_breaks_at_a_spoken_gap():
    w = [Word("free", 0.0, 0.3), Word("gifts", 0.3, 0.6), Word("and", 0.9, 1.1), Word("more", 1.1, 1.4)]
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["free gifts", "and more"]


def test_group_breaks_before_a_key_phrase():
    w = words_from("so we tried free gifts again")
    units = caption_units(w, times_of(w), ["free gifts"], lambda t: t, [])
    assert [u["text"] for u in units] == ["so we tried", "free gifts", "again"]
    w = words_from("we tried free gifts")
    units = caption_units(w, times_of(w), ["free gifts"], lambda t: t, [])
    assert [u["text"] for u in units] == ["we tried", "free gifts"]


def test_group_never_wider_than_one_line():
    w = words_from("internationalisation subscriptions advertorials")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    from PIL import ImageFont
    from content.scripts.video.prep.screens import SMALL_FONT
    font = ImageFont.truetype(str(SMALL_FONT), 60)
    assert len(units) >= 2
    assert all(font.getlength(u["text"]) * 1.04 <= 880 for u in units)


def test_group_breaks_at_a_screen_boundary():
    w = words_from("a b c d e f")
    units = caption_units(w, times_of(w), [], lambda t: t, [], breaks=[0.6])
    assert [u["text"] for u in units] == ["a b", "c d e", "f"]
    units = caption_units(w, times_of(w), [], lambda t: t, [], breaks=[0.5])  # mid-word: next word starts anew
    assert [u["text"] for u in units] == ["a b", "c d e", "f"]


def test_lone_percent_joins_the_number():
    w = words_from("it grew 15 % fast")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert " ".join(u["text"] for u in units) == "it grew 15% fast"
    w = words_from("it grew by 15 %")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["it grew by", "15%"]
    # a pause before the % would start a new group; the % still sticks to its number
    w = [Word("it", 0.0, 0.3), Word("grew", 0.3, 0.6), Word("15.", 0.6, 0.9), Word("%", 1.3, 1.5)]
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["it grew 15%"]
    assert units[0]["outEnd"] == 1.5
    w = words_from("so 15%, yes")
    assert caption_units(w, times_of(w), [], lambda t: t, [])[0]["text"] == "so 15%"


def test_dash_word_sticks_to_the_word_before():
    w = words_from("the thing with post -purchase upsells")
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert [u["text"] for u in units] == ["the thing with", "post-purchase upsells"]


def test_percent_matches_either_way_on_screens():
    for spoken, big in (("it grew 15% fast", "15 percent"), ("it grew 15 percent fast", "15%"),
                        ("it grew 15 % fast", "15%")):
        w = words_from(spoken)
        screens = {"key": [], "screens": [{"show": "text", "from": "grew", "to": "fast", "small": [], "big": big}]}
        place_screens(w, times_of(w), screens, 3.0)


def test_gap_over_bridge_ends_at_word_end():
    w = words_from("one") + [type(words_from("x")[0])("two", 2.0, 2.3)]
    units = caption_units(w, times_of(w), [], lambda t: t, [])
    assert units[0]["outEnd"] == 0.3


def test_fixes_and_cleaning_applied():
    w = words_from("Hello, Whirl")
    units = caption_units(w, times_of(w), [], lambda t: t.replace("Whirl", "world"), [])
    assert [u["text"] for u in units] == ["hello", "world"]  # the comma ends a group
    w = words_from("Hello Whirl")
    units = caption_units(w, times_of(w), [], lambda t: t.replace("Whirl", "world"), [])
    assert [u["text"] for u in units] == ["hello world"]


def test_no_units_on_text_screen():
    w = words_from("a b c d e f")
    units = caption_units(w, times_of(w), [], lambda t: t, [(0.6, 1.2)])
    assert [u["text"] for u in units] == ["a b", "e f"]


def test_text_screen_word_not_said_stops():
    w = words_from("so the downside is almost nothing really")
    screens = {"key": [], "screens": [
        {"show": "text", "from": "the downside", "to": "almost nothing", "small": ["the downside is"], "big": "almost zero"}]}
    with pytest.raises(PrepError, match="zero"):
        place_screens(w, times_of(w), screens, 3.0)


def test_text_screen_places_times():
    w = words_from("so the downside is almost nothing really")
    screens = {"key": [], "screens": [
        {"show": "text", "from": "the downside", "to": "almost nothing", "small": ["the downside is"], "big": "almost nothing"}]}
    out = place_screens(w, times_of(w), screens, 3.0)
    assert out[0]["outStart"] == 0.3
    assert out[0]["outEnd"] == pytest.approx(1.8)
    assert out[0]["show"] == "text"


def test_last_screen_ends_at_duration():
    w = words_from("one two three")
    screens = {"key": [], "screens": [{"show": "text", "from": "two", "to": "three", "small": [], "big": "three"}]}
    assert place_screens(w, times_of(w), screens, 2.5)[0]["outEnd"] == 2.5


def test_overlapping_screens_stop():
    w = words_from("a b c d e f")
    screens = {"key": [], "screens": [
        {"show": "text", "from": "a", "to": "c", "small": [], "big": "b"},
        {"show": "text", "from": "b", "to": "e", "small": [], "big": "d"}]}
    with pytest.raises(PrepError, match="1.*2|overlap"):
        place_screens(w, times_of(w), screens, 3.0)


def _job(tmp_path, screen):
    (tmp_path / "pictures").mkdir()
    Image.new("RGB", (800, 400), "white").save(tmp_path / "pictures" / "proof.png")
    (tmp_path / "screens.json").write_text(json.dumps({"key": [], "screens": [screen]}))
    return tmp_path


def test_proof_underline_outside_picture_stops(tmp_path):
    job = _job(tmp_path, {"show": "proof", "from": "a", "to": "b", "picture": "proof.png",
                          "underline": {"x": 500, "y": 100, "w": 400}})
    with pytest.raises(PrepError, match="Screen 1"):
        load_screens(job)


def test_proof_ok_and_missing_picture(tmp_path):
    good = {"show": "proof", "from": "a", "to": "b", "picture": "proof.png", "underline": {"x": 80, "y": 100, "w": 400}}
    assert load_screens(_job(tmp_path, good))["screens"][0]["picture"] == "proof.png"
    (tmp_path / "screens.json").write_text(json.dumps({"key": [], "screens": [{**good, "picture": "nope.png"}]}))
    with pytest.raises(PrepError, match="Screen 1"):
        load_screens(tmp_path)


def test_text_screen_needs_big(tmp_path):
    (tmp_path / "screens.json").write_text(json.dumps(
        {"key": [], "screens": [{"show": "text", "from": "a", "to": "b", "small": [], "big": ""}]}))
    with pytest.raises(PrepError, match="Screen 1"):
        load_screens(tmp_path)


def test_fit_text_screen_wraps_big_within_880_three_lines_max():
    r = fit_text_screen(["the downside is"], "almost nothing at all really truly")
    assert r["smallSize"] == 64 and r["lineHeight"] == 1.0
    assert 1 <= len(r["big"]) <= 3 and r["small"] == ["the downside is"]
    from PIL import ImageFont
    from content.scripts.video.prep.title import FONT
    f = ImageFont.truetype(str(FONT), r["bigSize"])
    assert all(f.getlength(line) <= 880 for line in r["big"])
    with pytest.raises(PrepError, match="shorten"):
        fit_text_screen([], " ".join(["wordwordword"] * 30))


def test_key_too_long_even_at_floor_stops():
    with pytest.raises(PrepError, match="too long"):
        fit_key("countless " * 12)
    w = words_from("a " + "countless " * 12)
    with pytest.raises(PrepError, match="too long"):
        caption_units(w, times_of(w), ["countless " * 12], lambda t: t, [])


def test_small_line_too_long_stops():
    with pytest.raises(PrepError, match="the downside"):
        fit_text_screen(["the downside " * 12], "nothing")


def test_underline_y_at_picture_height_stops(tmp_path):
    job = _job(tmp_path, {"show": "proof", "from": "a", "to": "b", "picture": "proof.png",
                          "underline": {"x": 80, "y": 400, "w": 100}})
    with pytest.raises(PrepError, match="Screen 1"):
        load_screens(job)


def test_screens_searched_in_order():
    w = words_from("go go stop go")
    screens = {"key": [], "screens": [
        {"show": "text", "from": "go", "to": "go", "small": [], "big": "go"},
        {"show": "text", "from": "go", "to": "stop", "small": [], "big": "stop"}]}
    out = place_screens(w, times_of(w), screens, 3.0)
    assert out[1]["outStart"] == pytest.approx(0.3)


def test_place_screens_uses_fixes_for_spoken_words():
    w = words_from("so Whirl is big")
    screens = {"key": [], "screens": [{"show": "text", "from": "so", "to": "big", "small": [], "big": "world is big"}]}
    with pytest.raises(PrepError, match="world"):
        place_screens(w, times_of(w), screens, 3.0)
    place_screens(w, times_of(w), screens, 3.0, fixes_fn=lambda t: t.replace("Whirl", "world"))


def test_caption_never_runs_past_next_text_screen():
    w = words_from("a b c d")  # b runs 0.3-0.6
    span_start = 0.5  # text screen starts while b is still being said
    units = caption_units(w, times_of(w), [], lambda x: x, [(span_start, 1.5)])
    b = next(u for u in units if "b" in u["text"].split())
    assert b["outEnd"] <= span_start
    assert all(u["outStart"] < span_start or u["outStart"] >= 1.5 for u in units)


def test_text_screen_with_three_small_lines_stops():
    with pytest.raises(PrepError, match="too many small lines"):
        fit_text_screen(["one", "two", "three"], "nothing")


# ---- v2: chart screens ----
def _chart(tmp_path, chart, title="the levers"):
    screen = {"show": "chart", "from": "a", "to": "b", "title": title, "chart": chart}
    (tmp_path / "screens.json").write_text(json.dumps({"key": [], "screens": [screen]}))
    return tmp_path


@pytest.mark.parametrize("chart", [
    {"kind": "line", "shape": "climb"},
    {"kind": "line", "shape": "drop", "labels": {"target": "significance", "end": "tens of millions"}},
    {"kind": "bars", "items": [{"label": "$2M", "value": 2}, {"label": "$5M", "value": 5.5}]},
    {"kind": "list", "items": ["the offer", "shipping", "more products"]},
])
def test_chart_screens_load(tmp_path, chart):
    assert load_screens(_chart(tmp_path, chart))["screens"][0]["chart"] == chart


@pytest.mark.parametrize("chart,title,words", [
    ({"kind": "list", "items": ["x"]}, "", "title"),
    ({"kind": "pie", "items": ["x"]}, "t", "kind"),
    ({"kind": "line", "shape": "wobble"}, "t", "shape"),
    ({"kind": "line", "shape": "climb", "labels": {"end": 5}}, "t", "label"),
    ({"kind": "bars", "items": []}, "t", "1 to 5"),
    ({"kind": "bars", "items": [{"label": "a", "value": 0}]}, "t", "value"),
    ({"kind": "bars", "items": [{"label": "", "value": 1}]}, "t", "label"),
    ({"kind": "bars", "items": [{"label": str(i), "value": 1} for i in range(6)]}, "t", "1 to 5"),
    ({"kind": "list", "items": ["a", " "]}, "t", "empty"),
    ({"kind": "list", "items": "a, b"}, "t", "1 to 5"),
    ("nope", "t", "chart"),
])
def test_bad_chart_screens_stop_in_plain_words(tmp_path, chart, title, words):
    with pytest.raises(PrepError, match=f"Screen 1.*{words}"):
        load_screens(_chart(tmp_path, chart, title))


def test_chart_number_must_be_said_in_its_stretch():
    w = words_from("so it grew 2 million and then 15 % later on")
    ok = {"show": "chart", "from": "it grew", "to": "later", "title": "grew 2 million",
          "chart": {"kind": "bars", "items": [{"label": "15%", "value": 1}, {"label": "$2M", "value": 2}]}}
    place_screens(w, times_of(w), {"key": [], "screens": [ok]}, 4.0)
    bad = {**ok, "chart": {"kind": "list", "items": ["up 20%"]}}
    with pytest.raises(PrepError, match="Screen 1: Juan doesn't say “20” there"):
        place_screens(w, times_of(w), {"key": [], "screens": [bad]}, 4.0)
    outside = {**ok, "from": "and then", "title": "2 million"}  # "2" is said, but before this stretch
    with pytest.raises(PrepError, match="“2”"):
        place_screens(w, times_of(w), {"key": [], "screens": [outside]}, 4.0)
