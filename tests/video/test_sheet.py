from PIL import Image

from content.scripts.video.prep.sheet import COLS, PER_PAGE, contact_sheet


def _stills(tmp_path, n):
    out = []
    for i in range(n):
        p = tmp_path / f"s{i}.png"
        Image.new("RGB", (1920, 1080), (40 * i, 100, 200)).save(p)
        out.append(p)
    return out


def test_contact_sheet_tiles_and_labels(tmp_path):
    stills = _stills(tmp_path, 5)
    labels = [f"00:0{i} — moment {i}" for i in range(5)]
    pages = contact_sheet(stills, labels, tmp_path / "sheet")
    assert [p.name for p in pages] == ["sheet-1.png"]
    im = Image.open(pages[0]).convert("RGB")
    assert COLS == 3
    tile_w = im.width // 3
    # 3 across, 2 rows: the first row's three tiles carry their still's colour
    for c in range(3):
        px = im.getpixel((c * tile_w + tile_w // 2, 120))
        assert px == (40 * c, 100, 200), (c, px)
    # second row: two tiles, then empty background
    row2 = im.height // 2 + 100
    assert im.getpixel((tile_w // 2, row2)) == (120, 100, 200)
    assert im.getpixel((2 * tile_w + tile_w // 2, row2)) != (0, 100, 200)
    # a label is drawn under each still: non-background pixels in the label strip
    label_strip = im.crop((0, 0, tile_w, im.height // 2))
    assert len(label_strip.getcolors(1 << 16)) > 3


def test_contact_sheet_pages_of_nine(tmp_path):
    stills = _stills(tmp_path, 1) * 11
    pages = contact_sheet(stills, ["x"] * 11, tmp_path / "sheet")
    assert PER_PAGE == 9
    assert [p.name for p in pages] == ["sheet-1.png", "sheet-2.png"]


def test_contact_sheet_removes_old_pages(tmp_path):
    out = tmp_path / "sheet"
    out.mkdir()
    (out / "sheet-3.png").write_bytes(b"old")
    contact_sheet(_stills(tmp_path, 2), ["a", "b"], out)
    assert not (out / "sheet-3.png").exists()
