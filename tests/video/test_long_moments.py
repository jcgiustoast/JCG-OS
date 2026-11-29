import pytest

from content.scripts.video.prep.edl import PrepError
from content.scripts.video.prep.long_moments import check_pill, fit_card, pill_value, spoken_number

from .helpers import words_from


@pytest.mark.parametrize(
    "tokens,want",
    [
        (["40%"], "40"),
        (["$4.2"], "4.2"),
        (["1,200"], "1200"),
        (["4k"], "4000"),
        (["forty", "percent"], "40"),
        (["two", "hundred", "thousand"], "200000"),
        (["one", "point", "two", "million"], "1200000"),
        (["1.2", "million"], "1200000"),
        (["twenty-five"], "25"),
        (["fourteen", "percent"], "14"),
        (["twenty", "five"], "25"),
        (["three", "hundred", "forty", "five", "thousand"], "345000"),
        (["two", "thousand", "twenty", "four"], "2024"),
        (["a", "hundred"], "100"),
        (["a", "million"], "1000000"),
        (["half", "a", "million"], "500000"),
        (["3.5x"], "3.5"),
        (["10x"], "10"),
        (["ten", "x"], "10"),
        (["ten", "times"], "10"),
        (["the"], None),
        (["and", "forty"], None),
    ],
)
def test_spoken_number_words_and_digits(tokens, want):
    assert spoken_number(tokens) == want


def test_pill_value():
    assert pill_value("$1.2M") == "1200000"
    assert pill_value("40%") == "40"


def test_pill_must_match_spoken_number():
    kept = words_from("so about fourteen percent of them leave")
    with pytest.raises(PrepError) as e:
        check_pill(kept, 0, "40%")
    assert "40%" in str(e.value) and "fourteen percent" in str(e.value)


def test_pill_matches_digits_from_whisper():
    check_pill(words_from("so about 40% of them leave"), 0, "40%")


def test_pill_no_number_stops():
    with pytest.raises(PrepError):
        check_pill(words_from("so about nothing at all"), 0, "40%")


def test_fit_card_wraps_within_1500():
    c = fit_card("the rule", "sell the problem before the offer")
    assert c["small"] == "the rule" and c["smallSize"] == 56
    assert 1 <= len(c["big"]) <= 3 and c["bigSize"] in (150, 130, 110, 96)
    from PIL import ImageFont
    from content.scripts.video.prep.title import FONT
    f = ImageFont.truetype(str(FONT), c["bigSize"])
    assert all(f.getlength(l) <= 1500 for l in c["big"])


def test_fit_card_too_long_stops():
    with pytest.raises(PrepError, match="doesn't fit"):
        fit_card("", " ".join(["sell the problem before the offer"] * 5))


def test_pill_twenty_five_rejects_20_accepts_25():
    kept = words_from("about twenty five percent of them")
    with pytest.raises(PrepError):
        check_pill(kept, 0, "20%")
    check_pill(kept, 0, "25%")


def test_pill_skips_lone_one():
    check_pill(words_from("no one pays 40% here"), 0, "40%")


def test_find_numbers_skips_lone_one():
    from content.scripts.video.prep.long_moments import find_numbers
    assert [n["value"] for n in find_numbers(words_from("no one paid twenty five"))] == ["25"]


# ---- fix wave: the pill's unit must be the one Juan said ----
@pytest.mark.parametrize("said, pill", [
    ("we grew forty dollars there", "40%"),
    ("we grew forty times there", "40%"),
    ("we grew forty percent there", "$40"),
    ("we grew 40% there", "$40"),
])
def test_pill_unit_must_be_said(said, pill):
    with pytest.raises(PrepError) as e:
        check_pill(words_from(said), 2, pill)
    msg = str(e.value)
    assert pill in msg and ("forty" in msg or "40%" in msg)


@pytest.mark.parametrize("said, pill", [
    ("we grew forty percent there", "40%"),
    ("we grew 40% there", "40%"),
    ("we grew forty dollars there", "$40"),
    ("we grew $40 there", "$40"),
    ("we grew forty million dollars there", "$40M"),
    ("we grew forty thousand customers", "40K"),
])
def test_pill_unit_said_passes(said, pill):
    check_pill(words_from(said), 2, pill)


def test_pill_percent_as_its_own_word_passes():
    check_pill(words_from("sales went up 40 % in one month."), 3, "40%")  # whisper writes "40", "%"
    check_pill(words_from("it cost $ 40 there"), 2, "$40")
