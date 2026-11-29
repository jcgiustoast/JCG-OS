from PIL import Image

from content.scripts.video.prep.proof import make_offer_mock

ARGS = dict(
    title="Add this to your order?",
    lines=["Add the 14th pan for half price.", "One click. No card needed."],
    button="Yes, add it",
)


def _make(tmp_path, underline=0):
    out = tmp_path / "proof.png"
    box = make_offer_mock(out, underline_line=underline, **ARGS)
    return Image.open(out).convert("RGB"), box


def test_mock_size_and_white_card(tmp_path):
    img, _ = _make(tmp_path)
    assert img.width == 880
    assert img.height <= 880
    assert img.getpixel((0, 0)) == (255, 255, 255)


def test_underline_box_sits_under_its_line(tmp_path):
    img, box = _make(tmp_path, 1)
    assert box["w"] > 0
    assert box["x"] + box["w"] <= 880
    assert box["y"] > 0 and box["y"] < img.height
    # first line's underline sits above the second line's
    _, b0 = _make(tmp_path, 0)
    assert b0["y"] < box["y"]


def test_button_is_purple(tmp_path):
    img, _ = _make(tmp_path)
    found = [
        (x, y)
        for y in range(img.height // 2, img.height, 4)
        for x in range(0, 880, 4)
        if all(abs(a - b) <= 8 for a, b in zip(img.getpixel((x, y)), (0xB0, 0x84, 0xD3)))
    ]
    assert len(found) > 50


def test_long_line_or_button_stops(tmp_path):
    import pytest

    from content.scripts.video.prep.edl import PrepError

    with pytest.raises(PrepError, match="line 2"):
        make_offer_mock(tmp_path / "a.png", "T", ["ok", "word " * 30], "Go", 0)
    with pytest.raises(PrepError, match="button"):
        make_offer_mock(tmp_path / "b.png", "T", ["ok"], "Yes " * 30, 0)
