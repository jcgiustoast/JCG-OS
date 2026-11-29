import pytest
from PIL import Image

from content.scripts.video.prep.edl import PrepError
from content.scripts.video.prep.tweet import make_tweet_card

TEXT = "Nobody buys water. They buy a story about water, and the story is what we sell every single day of the week."


def test_tweet_card_box_covers_key_line(tmp_path):
    out = tmp_path / "tweet-1.png"
    box = make_tweet_card(out, "Some Founder", "@somefounder", TEXT, "the story is what we sell")
    w, h = Image.open(out).size
    assert w == 1100
    assert box["h"] > 0 and box["w"] > 0
    assert box["x"] >= 0 and box["y"] >= 0
    assert box["x"] + box["w"] <= w and box["y"] + box["h"] <= h


def test_tweet_key_line_not_in_text_stops(tmp_path):
    with pytest.raises(PrepError):
        make_tweet_card(tmp_path / "t.png", "A", "@a", TEXT, "never said this")


def test_tweet_key_matches_whole_words(tmp_path):
    with pytest.raises(PrepError):
        make_tweet_card(tmp_path / "t.png", "A", "@a", "the story sells", "tory sell")
