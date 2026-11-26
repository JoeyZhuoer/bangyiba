"""Shrink official full-body art into the faded backgrounds of the home entry cards.

usage: python3 scripts/standing-art.py ORIGINALS_DIR OUT_DIR ID [ID ...]

ORIGINALS_DIR holds <character id>.webp with a transparent background, downloaded
from the URLs in frontend/src/assets/standing/SOURCES.md. Each figure is trimmed to
its visible pixels, cut to the upper 70 % (the cards only show the upper body),
and scaled to 520 px tall. Needs Pillow with WebP support."""
import sys
from PIL import Image

HEIGHT = 520
KEEP = 0.7
src, out, *ids = sys.argv[1:]
for cid in ids:
    im = Image.open(f'{src}/{cid}.webp').convert('RGBA')
    x0, y0, x1, y1 = im.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()
    im = im.crop((x0, y0, x1, y0 + round((y1 - y0) * KEEP)))
    width = round(im.width * HEIGHT / im.height)
    im.resize((width, HEIGHT), Image.LANCZOS).save(f'{out}/{cid}.webp', 'WEBP', quality=58, method=6)
    print(cid, width, HEIGHT)
