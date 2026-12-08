from PIL import Image, ImageFont

from content.scripts.video.prep.sheet import (
    COLS, FONT, FONT_SIZE, PER_PAGE, TILE_H, TILE_W, contact_sheet, wrap_label,
)


def _stills(tmp_path, n):
    out = []
    for i in range(n):
        p = tmp_path / f"s{i}.png"
        Image.new("RGB", (1920, 1080), (40 * i, 100, 200)).save(p)
        out.append(p)
    return out


def test_contact_sheet_tiles_and_labels(tmp_path):
    stills = _stills(tmp_path, 5)
    labels = [f"00:0{i} — number pill — {i}0%" for i in range(5)]
    pages = contact_sheet(stills, labels, tmp_path / "sheet")
    assert [p.name for p in pages] == ["sheet-1.png"]
    im = Image.open(pages[0]).convert("RGB")
    assert COLS == 3
    cell_w = im.width // 3
    for c in range(3):  # first row: three tiles in their still's colour
        assert im.getpixel((c * cell_w + cell_w // 2, 120)) == (40 * c, 100, 200)
    row_h = im.height // 2  # one-line labels: both rows the same height
    assert im.getpixel((cell_w // 2, row_h + 100)) == (120, 100, 200)
    assert im.getpixel((2 * cell_w + cell_w // 2, row_h + 100)) != (0, 100, 200)  # empty slot
    label_strip = im.crop((0, TILE_H + 12, cell_w, row_h))
    assert len(label_strip.getcolors(1 << 16)) > 3  # a label is drawn under the still


def test_long_label_wraps_in_full_and_grows_the_row(tmp_path):
    font = ImageFont.truetype(str(FONT), FONT_SIZE)
    text = ("00:15 — lesson card — small: the rule  big: sell the problem before the offer "
            "and never lead with the discount because nobody comes back for it")
    lines = wrap_label(text, font, TILE_W)
    assert len(lines) >= 2
    assert " ".join(lines) == " ".join(text.split())  # every word kept, nothing cut
    assert all(font.getlength(ln) <= TILE_W for ln in lines)
    short = contact_sheet(_stills(tmp_path, 1), ["00:01 — x"], tmp_path / "a")[0]
    long = contact_sheet(_stills(tmp_path, 1), [text], tmp_path / "b")[0]
    assert Image.open(long).height > Image.open(short).height


def test_contact_sheet_pages_of_nine(tmp_path):
    stills = _stills(tmp_path, 1) * 11
    pages = contact_sheet(stills, ["x"] * 11, tmp_path / "sheet")
    assert PER_PAGE == 9
    assert [p.name for p in pages] == ["sheet-1.png", "sheet-2.png"]


def test_contact_sheet_upright_tiles_for_vertical_stills(tmp_path):
    p = tmp_path / "v.png"
    Image.new("RGB", (1080, 1920), (10, 200, 30)).save(p)
    page = contact_sheet([p], ["00:01 — close shot"], tmp_path / "s", tile=(360, 640))[0]
    im = Image.open(page).convert("RGB")
    assert im.width == 3 * (360 + 24)
    assert im.getpixel((12 + 180, 12 + 600)) == (10, 200, 30)  # the tile is tall, not squashed


def test_contact_sheet_removes_old_pages(tmp_path):
    out = tmp_path / "sheet"
    out.mkdir()
    (out / "sheet-3.png").write_bytes(b"old")
    contact_sheet(_stills(tmp_path, 2), ["a", "b"], out)
    assert not (out / "sheet-3.png").exists()
