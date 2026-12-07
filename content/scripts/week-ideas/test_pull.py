import pull


X_ITEM = {"type": "tweet", "url": "https://x.com/a/status/1", "text": "Short tweet here",
          "likeCount": 10, "retweetCount": 2, "replyCount": 3, "quoteCount": 1,
          "viewCount": 900, "createdAt": "Wed Nov 25 04:18:03 +0000 2026",
          "isReply": False, "isRetweet": False}
LI_ITEM = {"type": "post", "linkedinUrl": "https://www.linkedin.com/posts/a_1", "content": "A LinkedIn post",
           "postedAt": {"date": "2026-11-24T18:55:19.987Z"},
           "engagement": {"likes": 190, "comments": 40, "shares": 2}}
IG_REEL = {"type": "Video", "caption": "Cool emails", "url": "https://www.instagram.com/p/X/",
           "likesCount": 259, "commentsCount": 7, "videoPlayCount": 13262,
           "timestamp": "2026-11-24T11:17:29.000Z", "isPinned": False}
IG_IMAGE = {"type": "Image", "caption": "6 reasons", "url": "https://www.instagram.com/p/Y/",
            "likesCount": 64, "commentsCount": 3, "timestamp": "2026-11-24T15:05:46.000Z"}
TT_ITEM = {"text": "tiktok caption", "webVideoUrl": "https://www.tiktok.com/@a/video/1",
           "createTimeISO": "2026-11-20T10:00:00.000Z", "playCount": 5000, "diggCount": 100,
           "isPinned": False}
YT_ITEM = {"title": "My video", "text": "description", "url": "https://www.youtube.com/watch?v=1",
           "date": "2026-11-21T10:00:00.000Z", "viewCount": 1200, "type": "video",
           "subtitles": [{"srt": "1\n00:00:00,000 --> 00:00:02,000\nHello there\n\n2\n00:00:02,000 --> 00:00:04,000\nfolks"}]}


def test_normalize_x():
    p = pull.normalize("x", X_ITEM, "max")
    assert p["metric"] == 16 and p["metric_name"] == "engagement"
    assert p["date"].startswith("2026-11-25") and p["url"] == X_ITEM["url"]
    assert p["is_video"] is False


def test_normalize_x_skips_replies_and_retweets():
    assert pull.normalize("x", {**X_ITEM, "isRetweet": True}, "max") is None
    assert pull.normalize("x", {**X_ITEM, "isReply": True}, "max") is None


def test_normalize_linkedin():
    p = pull.normalize("linkedin", LI_ITEM, "max")
    assert p["metric"] == 232 and p["date"].startswith("2026-11-24")


def test_normalize_instagram_video_uses_plays_image_uses_likes():
    reel = pull.normalize("instagram", IG_REEL, "max")
    img = pull.normalize("instagram", IG_IMAGE, "max")
    assert reel["metric"] == 13262 and reel["metric_name"] == "plays" and reel["is_video"]
    assert img["metric"] == 67 and img["metric_name"] == "engagement"


def test_normalize_tiktok_and_youtube():
    tt = pull.normalize("tiktok", TT_ITEM, "max")
    yt = pull.normalize("youtube", YT_ITEM, "max")
    assert tt["metric"] == 5000 and tt["is_video"]
    assert yt["metric"] == 1200 and yt["text"].startswith("My video")
    assert yt["transcript"].startswith("Hello there folks")


def test_date_only_and_bad_dates_are_safe():
    p = pull.normalize("youtube", {**YT_ITEM, "date": "2026-11-10"}, "max")
    assert p["date"] == "2026-11-10T00:00:00+00:00"
    assert pull.normalize("x", {**X_ITEM, "createdAt": "not a date"}, "max")["date"] == ""


def test_normalize_missing_numbers_is_zero():
    p = pull.normalize("x", {**X_ITEM, "likeCount": None, "retweetCount": "", "replyCount": None,
                             "quoteCount": None}, "max")
    assert p["metric"] == 0


def _post(url, metric, creator="max", platform="x", name="engagement"):
    return {"creator": creator, "platform": platform, "url": url, "metric": metric, "metric_name": name}


def test_score_no_history_is_one():
    assert pull.score(_post("u", 50), []) == 1.0


def test_score_zero_metric_is_zero():
    assert pull.score(_post("u", 0), [_post("a", 10)]) == 0.0


def test_score_against_median_of_same_creator_platform_and_metric():
    history = [_post("a", 10), _post("b", 20), _post("c", 30),
               _post("d", 9999, creator="taylor"), _post("e", 9999, platform="linkedin"),
               _post("f", 9999, name="plays")]
    assert pull.score(_post("u", 40), history) == 2.0


def test_score_ignores_the_post_itself_in_history():
    assert pull.score(_post("u", 40), [_post("u", 40), _post("a", 20)]) == 2.0


def test_merge_repeats_keeps_best_and_lists_other_links():
    text = "six reasons why I share everything publicly it is the type of content I love"
    a = {**_post("x1", 1), "text": text, "score": 1.5}
    b = {**_post("li1", 1, platform="linkedin"), "text": text + " to read", "score": 3.0}
    c = {**_post("x2", 1), "text": "a totally different idea about email flows", "score": 2.0}
    merged = pull.merge_repeats([a, b, c])
    assert len(merged) == 2
    best = next(p for p in merged if p["url"] == "li1")
    assert best["also_on"] == ["x1"]


def test_merge_repeats_ignores_a_sign_off_every_caption_shares():
    bio = "\nYo! I'm Max. 5 years ago I got into ecommerce through running my own online store and loved it"
    hooks = ["Our highest open rates this year came from these", "10 videos I'd watch to build a brand",
             "The welcome flow nobody talks about", "Why I stopped sending newsletters"]
    posts = [{**_post(f"ig{i}", 1, platform="instagram"), "text": h + bio, "score": 1 + i} for i, h in enumerate(hooks)]
    assert len(pull.merge_repeats(posts)) == 4


def test_merge_repeats_never_merges_different_creators():
    a = {**_post("x1", 1), "text": "same words here", "score": 1}
    b = {**_post("x2", 1, creator="taylor"), "text": "same words here", "score": 2}
    assert len(pull.merge_repeats([a, b])) == 2


def test_shortlist_caps_per_creator_and_total():
    posts = [{**_post(f"m{i}", 1), "score": 10 - i * 0.1} for i in range(10)]
    posts += [{**_post(f"t{i}", 1, creator="taylor"), "score": 1 - i * 0.01} for i in range(10)]
    out = pull.shortlist(posts, top=8, per_creator=5)
    assert len(out) == 8
    assert sum(p["creator"] == "max" for p in out) == 5
    assert out[0]["url"] == "m0"


def test_shortlist_empty():
    assert pull.shortlist([]) == []
