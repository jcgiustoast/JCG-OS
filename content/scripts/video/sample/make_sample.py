"""Build the media that sample/edl.sample.json points at, inside public/job/.

    python content/scripts/video/sample/make_sample.py              (ranking)
    python content/scripts/video/sample/make_sample.py transparent  (Transparent Background)
    python content/scripts/video/sample/make_sample.py clip         (edited clip: 1080x608 podcast + proof picture)
    python content/scripts/video/sample/make_sample.py long         (long video: 2560x1440 take, pictures, and
                                                                     sample/edl.long.sample.json from prep/long.py)
    cd content/scripts/video
    npx remotion still src/index.ts Ranking out/still.png --props=sample/edl.sample.json --frame=45
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

VIDEO_DIR = Path(__file__).resolve().parents[1]
JOB = VIDEO_DIR / "public" / "job"


def fake_email(path: Path, w: int, h: int) -> None:
    """A cream 'order email': header bar, text lines, a card, an address block."""
    im = Image.new("RGB", (w, h), (253, 246, 236))
    d = ImageDraw.Draw(im)
    d.rectangle([w * 0.3, 40, w * 0.7, 90], fill=(40, 40, 40))
    d.rectangle([w * 0.1, 150, w * 0.9, 230], fill=(20, 20, 20))
    y = 300
    while y < h - 120:
        d.rounded_rectangle([60, y, w - 60, y + 300], radius=20, outline=(60, 60, 60), width=4)
        for k in range(4):
            d.rectangle([100, y + 40 + k * 60, w * (0.85 - 0.1 * k), y + 70 + k * 60], fill=(120, 120, 120))
        y += 380
    d.rectangle([60, 1200, 460, 1310], fill=(150, 150, 150))  # 'address' (redacted in sample)
    im.save(path)


def alpha_webm(path: Path, src_start: float, seconds: float) -> None:
    """See-through clip standing in for the cut-out: a white circle whose x follows
    the SOURCE time (src_start + t) plus that time as text, so a still shows whether
    it is in step with the timestamp burned into face.mp4."""
    path.parent.mkdir(parents=True, exist_ok=True)
    src_t = f"({src_start}+T)"
    font = r"C\:/Windows/Fonts/arial.ttf"
    vf = (
        f"color=c=black@0.0:s=1080x1920:r=30:d={seconds},format=rgba,"
        f"geq=r='255':g='255':b='255':a='if(lt(hypot(X-(100+120*{src_t}),Y-1300),200),255,0)',"
        rf"drawtext=fontfile='{font}':text='src %{{eif\:{src_start}+t\:d}}.%{{eif\:mod(({src_start}+t)*10\,10)\:d}}':"
        "fontsize=90:fontcolor=red:box=1:boxcolor=black:x=300:y=1000,"
        "format=yuva420p"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", vf,
         "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", str(path)],
        check=True,
    )


def clip_media() -> None:
    """1080x608 'podcast' with the source time burned in, plus a proof picture."""
    sys.path.insert(0, str(VIDEO_DIR))
    from prep.proof import make_offer_mock

    font = r"C\:/Windows/Fonts/arial.ttf"
    vf = (
        "testsrc2=size=1080x608:rate=30:duration=16,"
        rf"drawtext=fontfile='{font}':text='src %{{eif\:t\:d}}.%{{eif\:mod(t*10\,10)\:d}}':"
        "fontsize=80:fontcolor=white:box=1:boxcolor=black:x=40:y=40"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", vf,
         "-f", "lavfi", "-i", "sine=frequency=330:duration=16",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
         str(JOB / "podcast.mp4")],
        check=True,
    )
    box = make_offer_mock(
        JOB / "pictures" / "proof.png", "Your order is confirmed",
        ["Add the 13 pan pack to your order", "Free shipping on this order"],
        "Add to order", 0,
    )
    print("proof underline (image px):", box)


LONG_SCRIPT = [
    # (text, pause in seconds after it). Words are 0.3 s each; the pause is cut.
    ("today i want to show you three things that changed how i think about selling online", 0.0),
    ("look at liquid death they put water in a can and people pay more for it than for beer"
     " because the whole brand sells water", 0.0),
    ("then the founder he tweeted that they would never again run a discount and it worked", 1.5),
    ("their repeat rate went up forty percent in one year", 0.0),
    ("so the rule is simple you sell the problem before the offer every time", 0.0),
    ("and that is the part most stores skip they lead with the discount and wonder why nobody comes back"
     " next week i will show you how we test this on a real store and what the numbers looked like"
     " after a month of running it the same way every single day", 0.0),
    ("if you want the checklist it is linked below and if this helped you subscribe because the next"
     " one goes deeper into how we write the page that sells the problem first and how we know it worked"
     " thanks for watching and i will see you in the next one", 0.0),
]

LONG_MOMENTS = {
    "restarts": [],
    "moments": [
        {"show": "proof", "at": "liquid death", "until": "sells water", "picture": "proof.png",
         "logo": "logo.png", "redact": [{"x": 900, "y": 300, "w": 520, "h": 60}]},
        {"show": "tweet", "at": "he tweeted", "until": "never again", "picture": "tweet.png",
         "highlight": {"x": 40, "y": 190, "w": 1120, "h": 80}},
        {"show": "number", "at": "forty percent", "text": "40%"},
        {"show": "card", "from": "the rule is", "to": "before the offer", "small": "the rule",
         "big": "sell the problem before the offer"},
    ],
    "shorts": [],
}


def long_words():
    sys.path.insert(0, str(VIDEO_DIR))
    from prep.words import Word

    words, silences, t = [], [], 1.0
    for text, pause in LONG_SCRIPT:
        for token in text.split():
            words.append(Word(token, round(t, 3), round(t + 0.27, 3)))
            t += 0.3
        if pause:
            silences.append((round(t - 0.03 + 0.05, 3), round(t + pause - 0.05, 3)))
            t += pause
    return words, silences, t + 1.0


def store_page(path: Path) -> None:
    """A 'store page': busy left half (product grid), plain right side at the bottom."""
    w, h = 1600, 1000
    im = Image.new("RGB", (w, h), (246, 246, 248))
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, w, 90], fill=(25, 25, 30))
    for k in range(5):
        d.rectangle([60 + k * 180, 30, 200 + k * 180, 60], fill=(200, 200, 210))
    d.rectangle([60, 140, 840, 600], fill=(120, 190, 230))
    d.ellipse([300, 220, 600, 520], fill=(250, 250, 250))
    d.rectangle([900, 160, 1500, 230], fill=(30, 30, 30))
    d.rectangle([900, 300, 1420, 360], fill=(110, 110, 110))  # 'customer email' (redacted)
    d.rectangle([900, 420, 1200, 500], fill=(40, 180, 90))
    for r in range(3):  # product grid along the bottom-left
        for c in range(4):
            x, y = 60 + c * 190, 640 + r * 115
            d.rectangle([x, y, x + 160, y + 95], fill=((c * 70) % 255, (r * 90 + 60) % 255, 160))
            d.line([x, y, x + 160, y + 95], fill=(0, 0, 0), width=6)
    im.save(path)


def logo(path: Path) -> None:
    from PIL import ImageFont
    font = ImageFont.truetype(r"C:/Windows/Fonts/arialbd.ttf", 150)
    x0, y0, x1, y1 = font.getbbox("SAMPLE CO")
    im = Image.new("RGBA", (x1 - x0 + 40, y1 - y0 + 40), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((20 - x0, 20 - y0), "SAMPLE CO", font=font, fill=(255, 255, 255, 255))
    im.save(path)


def tweet_card(path: Path) -> None:
    """A light tweet: avatar, name, two text lines, a busy stats row on the right at the bottom."""
    from PIL import ImageFont
    w, h = 1200, 640
    im = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(im)
    big = ImageFont.truetype(r"C:/Windows/Fonts/arial.ttf", 46)
    bold = ImageFont.truetype(r"C:/Windows/Fonts/arialbd.ttf", 40)
    d.ellipse([40, 40, 140, 140], fill=(176, 132, 211))
    d.text((165, 50), "Sample Founder", font=bold, fill=(15, 20, 25))
    d.text((165, 98), "@samplefounder", font=big, fill=(110, 118, 125))
    d.text((40, 200), "We will never again run a discount.", font=big, fill=(15, 20, 25))
    d.text((40, 270), "Best decision we made this year.", font=big, fill=(15, 20, 25))
    for k in range(6):  # stats / buttons, bottom right
        x = 640 + k * 90
        d.rectangle([x, 470, x + 60, 600], fill=((k * 50) % 255, 90, 200 - k * 30))
        d.line([x, 470, x + 60, 600], fill=(0, 0, 0), width=5)
    im.save(path)


def long_media() -> None:
    """2560x1440 take with the source time burned in, the pictures, moments.json, and the sample edit list."""
    sys.path.insert(0, str(VIDEO_DIR))
    from prep.long import build_long_edl

    words, silences, seconds = long_words()
    font = r"C\:/Windows/Fonts/arial.ttf"
    vf = (
        f"testsrc2=size=2560x1440:rate=30:duration={seconds:.2f},"
        rf"drawtext=fontfile='{font}':text='src %{{eif\:t\:d}}.%{{eif\:mod(t*10\,10)\:d}}':"
        "fontsize=160:fontcolor=white:box=1:boxcolor=black:x=(w-tw)/2:y=(h-th)*0.4"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", vf,
         "-f", "lavfi", "-i", f"sine=frequency=330:duration={seconds:.2f}",
         "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest",
         str(JOB / "take.mp4")],
        check=True,
    )
    pics = JOB / "pictures"
    pics.mkdir(parents=True, exist_ok=True)
    store_page(pics / "proof.png")
    logo(pics / "logo.png")
    tweet_card(pics / "tweet.png")
    (JOB / "moments.json").write_text(json.dumps(LONG_MOMENTS, indent=1), encoding="utf-8")
    edl = build_long_edl(JOB, words, silences=silences)
    out = VIDEO_DIR / "sample" / "edl.long.sample.json"
    out.write_text(json.dumps(edl, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"edit list written to {out} ({edl['duration']} s)")
    for m in edl["moments"]:
        print(f"  {m['show']:6} {m['outStart']:6.2f}-{m['outEnd']:6.2f} frames "
              f"{round(m['outStart'] * 30)}-{round(m['outEnd'] * 30)} {m.get('corner', '')}")
    for s in edl["spans"]:
        print(f"  span out {s['outStart']:6.2f} zoom {s['zoom']} hard {s['hard']}")


def main() -> None:
    transparent = "transparent" in sys.argv[1:]
    clip = "clip" in sys.argv[1:]
    long = "long" in sys.argv[1:]
    if JOB.exists():
        shutil.rmtree(JOB)
    (JOB / "shots").mkdir(parents=True)
    if clip:
        clip_media()
        print(f"sample media written to {JOB}")
        return
    if long:
        long_media()
        print(f"sample media written to {JOB}")
        return
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30:duration=8",
            "-f", "lavfi", "-i", "sine=frequency=330:duration=8",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
            str(JOB / "face.mp4"),
        ],
        check=True,
    )
    fake_email(JOB / "shots" / "1.png", 1080, 1800)
    fake_email(JOB / "shots" / "2.png", 1080, 6000)
    if transparent:
        alpha_webm(JOB / "matte" / "2.webm", src_start=5.0, seconds=2.5)
    print(f"sample media written to {JOB}")


if __name__ == "__main__":
    main()
