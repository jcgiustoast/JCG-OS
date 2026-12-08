"""Pull last week's posts from the creators in creators.json, score each one
against that creator's usual, merge one idea posted on several platforms, and
write a shortlist for /week-ideas.

Raw data and the shortlist go to content/raw/research/week-ideas/data/ (gitignored).

    python pull.py --estimate                 # cost only, no runs
    python pull.py                            # this week, all creators
    python pull.py --creators max --limit 5   # small test
    python pull.py --baseline                 # also pull ~30 older posts once to set each usual
"""
import argparse
import json
import os
import re
import statistics
import sys
import time
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DATA = REPO / "content" / "raw" / "research" / "week-ideas" / "data"
HISTORY = DATA / "history.json"
API = "https://api.apify.com/v2"

# Actor, price per item in USD (read from Apify 2026-12-07).
ACTORS = {
    "x": ("apidojo~tweet-scraper", 0.0004),
    "linkedin": ("harvestapi~linkedin-profile-posts", 0.002),
    "instagram": ("apify~instagram-post-scraper", 0.0017),
    "tiktok": ("clockworks~tiktok-profile-scraper", 0.003),
    "youtube": ("streamers~youtube-scraper", 0.004),
}
HISTORY_WINDOW = 60


# ---------- shape ----------

def _n(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return 0


def _iso(v):
    if not v:
        return ""
    if isinstance(v, dict):
        v = v.get("date") or v.get("timestamp")
    if isinstance(v, (int, float)):
        return datetime.fromtimestamp(v / 1000 if v > 1e11 else v, timezone.utc).isoformat()
    s = str(v)
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        try:
            d = parsedate_to_datetime(s)
        except (TypeError, ValueError):
            return ""
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).isoformat()


def _srt_text(subs):
    if not subs:
        return ""
    first = subs[0] if isinstance(subs, list) else subs
    if isinstance(first, dict):
        srt = first.get("srt") or first.get("plaintext") or ""
    else:
        srt = str(first)
    lines = [ln.strip() for ln in srt.splitlines()
             if ln.strip() and not ln.strip().isdigit() and "-->" not in ln]
    return " ".join(lines)


def normalize(platform, item, creator):
    """One platform's raw item -> common shape, or None for posts to leave out."""
    if not isinstance(item, dict) or item.get("noResults") or item.get("error"):
        return None
    base = {"creator": creator, "platform": platform, "is_video": False,
            "metric_name": "engagement", "transcript": ""}
    if platform == "x":
        if item.get("isRetweet") or item.get("isReply"):
            return None
        metric = sum(_n(item.get(k)) for k in ("likeCount", "retweetCount", "replyCount", "quoteCount"))
        return {**base, "url": item.get("url") or item.get("twitterUrl", ""),
                "date": _iso(item.get("createdAt")), "text": item.get("fullText") or item.get("text") or "",
                "metric": metric, "views": _n(item.get("viewCount"))}
    if platform == "linkedin":
        if item.get("type") not in (None, "post"):
            return None
        e = item.get("engagement") or {}
        metric = _n(e.get("likes")) + _n(e.get("comments")) + _n(e.get("shares"))
        return {**base, "url": item.get("linkedinUrl") or item.get("url", ""),
                "date": _iso(item.get("postedAt")), "text": item.get("content") or "", "metric": metric}
    if platform == "instagram":
        video = item.get("type") == "Video"
        plays = _n(item.get("videoPlayCount") or item.get("videoViewCount"))
        if video and plays:
            metric, name = plays, "plays"
        else:
            metric, name = _n(item.get("likesCount")) + _n(item.get("commentsCount")), "engagement"
        return {**base, "url": item.get("url", ""), "date": _iso(item.get("timestamp")),
                "text": item.get("caption") or "", "metric": metric, "metric_name": name, "is_video": video}
    if platform == "tiktok":
        return {**base, "url": item.get("webVideoUrl", ""), "date": _iso(item.get("createTimeISO")),
                "text": item.get("text") or "", "metric": _n(item.get("playCount")),
                "metric_name": "plays", "is_video": True}
    if platform == "youtube":
        title, desc = item.get("title") or "", item.get("text") or ""
        return {**base, "url": item.get("url", ""), "date": _iso(item.get("date")),
                "text": f"{title}\n\n{desc}".strip(), "metric": _n(item.get("viewCount")),
                "metric_name": "views", "is_video": True, "transcript": _srt_text(item.get("subtitles"))}
    raise ValueError(f"unknown platform {platform}")


# ---------- rank ----------

def _same_kind(a, b):
    return (a["creator"], a["platform"], a["metric_name"]) == (b["creator"], b["platform"], b["metric_name"])


def score(post, history):
    """Post's number divided by the median of that creator's recent posts of the same kind."""
    if not post.get("metric"):
        return 0.0
    usual = [h["metric"] for h in history if _same_kind(h, post) and h["url"] != post["url"]]
    usual = [m for m in usual[-HISTORY_WINDOW:]]
    if not usual:
        return 1.0
    med = statistics.median(usual)
    return round(post["metric"] / med, 2) if med else float(post["metric"])


def _line_key(line):
    return " ".join(re.findall(r"[a-z0-9']+", line.lower()))


def _words(text, common=frozenset()):
    """First 40 words, leaving out lines the creator repeats under many posts (a bio, a sign-off)."""
    kept = [ln for ln in (text or "").splitlines() if _line_key(ln) and _line_key(ln) not in common]
    return set(re.findall(r"[a-z0-9']+", " ".join(kept).lower())[:40])


def _common_lines(posts):
    """Lines that appear in 3+ posts of the same creator."""
    seen = {}
    for p in posts:
        for key in {_line_key(ln) for ln in (p.get("text") or "").splitlines() if _line_key(ln)}:
            seen.setdefault((p["creator"], key), set()).add(p["url"])
    out = {}
    for (creator, key), urls in seen.items():
        if len(urls) >= 3:
            out.setdefault(creator, set()).add(key)
    return out


def merge_repeats(posts):
    """Same creator, same idea on several platforms -> keep the best-scoring one."""
    common = _common_lines(posts)
    kept = []
    for p in sorted(posts, key=lambda p: p.get("score", 0), reverse=True):
        c = frozenset(common.get(p["creator"], ()))
        w = _words(p.get("text"), c)
        for k in kept:
            kw = _words(k.get("text"), c)
            if k["creator"] == p["creator"] and w and kw and len(w & kw) / len(w | kw) >= 0.5:
                k.setdefault("also_on", []).append(p["url"])
                break
        else:
            kept.append({**p, "also_on": list(p.get("also_on", []))})
    return kept


def shortlist(posts, top=15, per_creator=5):
    out, count = [], {}
    for p in sorted(posts, key=lambda p: p.get("score", 0), reverse=True):
        if count.get(p["creator"], 0) >= per_creator:
            continue
        count[p["creator"]] = count.get(p["creator"], 0) + 1
        out.append(p)
        if len(out) >= top:
            break
    return out


# ---------- fetch ----------

def actor_input(platform, account, limit, since):
    if platform == "x":
        return {"twitterHandles": [account], "maxItems": limit, "sort": "Latest", "start": since}
    if platform == "linkedin":
        return {"targetUrls": [f"https://www.linkedin.com/in/{account}/"], "maxPosts": limit,
                "includeReposts": False, "includeQuotePosts": False}
    if platform == "instagram":
        return {"username": [account], "resultsLimit": limit, "skipPinnedPosts": True,
                "dataDetailLevel": "basicData"}
    if platform == "tiktok":
        return {"profiles": [account], "resultsPerPage": limit, "profileSorting": "latest",
                "excludePinnedPosts": True}
    if platform == "youtube":
        half = max(1, limit // 2)
        return {"startUrls": [{"url": f"https://www.youtube.com/{account}"}], "maxResults": half,
                "maxResultsShorts": limit - half or 1, "sortVideosBy": "NEWEST",
                "transcriptionAndSubtitle": "ALWAYS_SUBTITLES", "subtitlesLanguage": "en"}
    raise ValueError(platform)


def run_actor(actor, payload, token, timeout=1800):
    import requests
    r = requests.post(f"{API}/acts/{actor}/runs", params={"token": token}, json=payload, timeout=60)
    r.raise_for_status()
    run = r.json()["data"]
    start = time.time()
    while run["status"] in ("READY", "RUNNING"):
        if time.time() - start > timeout:
            raise TimeoutError(f"{actor} still running after {timeout}s")
        time.sleep(5)
        run = requests.get(f"{API}/actor-runs/{run['id']}", params={"token": token}, timeout=60).json()["data"]
    if run["status"] != "SUCCEEDED":
        raise RuntimeError(f"{actor} ended {run['status']}")
    items = requests.get(f"{API}/datasets/{run['defaultDatasetId']}/items",
                         params={"token": token, "clean": "true"}, timeout=120).json()
    cost = (run.get("usageTotalUsd") or 0)
    return items, cost


def load_history():
    return json.loads(HISTORY.read_text(encoding="utf-8")) if HISTORY.exists() else []


def save_history(history, posts):
    by_url = {h["url"]: h for h in history}
    for p in posts:
        by_url[p["url"]] = {k: p[k] for k in ("creator", "platform", "url", "date", "metric", "metric_name")}
    rows = sorted(by_url.values(), key=lambda h: h.get("date", ""))
    HISTORY.write_text(json.dumps(rows, indent=1), encoding="utf-8")


def plan_runs(creators, names, limit, baseline):
    runs = []
    for key, c in creators.items():
        if names and key not in names:
            continue
        for platform, account in c["accounts"].items():
            n = limit or c.get("per_week", {}).get(platform, 10)
            if baseline:
                n = max(n, 30)
            runs.append((key, platform, account, n))
    return runs


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--creators", help="comma list of creator keys (default: all)")
    ap.add_argument("--limit", type=int, help="posts to ask for per platform (default: per creator)")
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--baseline", action="store_true", help="ask for >=30 posts to set each usual")
    ap.add_argument("--estimate", action="store_true", help="print the cost and stop")
    ap.add_argument("--top", type=int, default=15)
    ap.add_argument("--per-creator", type=int, default=5)
    ap.add_argument("--refresh", action="store_true", help="fetch again even if today's raw file exists")
    a = ap.parse_args(argv)

    creators = json.loads((HERE / "creators.json").read_text(encoding="utf-8"))["creators"]
    names = set(a.creators.split(",")) if a.creators else set()
    runs = plan_runs(creators, names, a.limit, a.baseline)
    est = sum(ACTORS[p][1] * n for _, p, _, n in runs)
    print(f"{len(runs)} runs, up to {sum(n for *_, n in runs)} posts, about ${est:.2f}")
    if a.estimate:
        return 0
    token = os.environ.get("APIFY_API_KEY")
    if not token:
        print("APIFY_API_KEY is not set", file=sys.stderr)
        return 1

    now = datetime.now(timezone.utc)
    since = (now - timedelta(days=a.days))
    stamp = now.strftime("%Y-%m-%d")
    DATA.mkdir(parents=True, exist_ok=True)
    history = load_history()
    fresh, seen, gaps, spent = [], [], [], 0.0
    for key, platform, account, n in runs:
        actor = ACTORS[platform][0]
        raw = DATA / f"{stamp}-{key}-{platform}.json"
        if raw.exists() and not a.refresh:  # rerun the same day: reuse, don't pay twice
            items = json.loads(raw.read_text(encoding="utf-8"))
        else:
            try:
                items, cost = run_actor(actor, actor_input(platform, account, n, since.strftime("%Y-%m-%d")), token)
            except Exception as e:  # one failed scraper must not stop the rest
                gaps.append(f"{key} {platform}: {e}")
                continue
            spent += cost
            raw.write_text(json.dumps(items, indent=1), encoding="utf-8")
        posts = [p for p in (normalize(platform, i, key) for i in items) if p and p["url"]]
        if not posts:
            gaps.append(f"{key} {platform}: no posts returned")
        seen += posts
        fresh += [p for p in posts if p["date"] and datetime.fromisoformat(p["date"]) >= since]

    for p in fresh:
        p["score"] = score(p, history + seen)
    picked = shortlist(merge_repeats(fresh), top=a.top, per_creator=a.per_creator)
    save_history(history, seen)
    out = {"date": stamp, "since": since.isoformat(), "spent_usd": round(spent, 3),
           "posts_this_week": len(fresh), "gaps": gaps, "shortlist": picked}
    path = DATA / f"shortlist-{stamp}.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(fresh)} posts in the last {a.days} days, {len(picked)} kept, spent ${spent:.2f}")
    for g in gaps:
        print("gap:", g)
    print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
