"""Crop head-and-shoulders avatars from the transparent GBP full-body art.

usage: python3 scripts/crop-portraits.py ORIGINALS_DIR OUT_DIR CONTACT_SHEET.png IDS_FILE

ORIGINALS_DIR holds <character id>.webp downloaded from the URLs in
frontend/src/assets/characters/SOURCES.md. IDS_FILE lists one character id per
line (tab-separated extra columns are ignored). Check CONTACT_SHEET.png and
tune OVERRIDES (pixels in the 1100x1400 originals) when a pose hides the face.
Needs Pillow with WebP support."""
import sys
from PIL import Image, ImageDraw

W, H = 160, 200  # 4:5
# Pose fixes found by checking the contact sheet: shift (dx, dy) or scale the auto box.
OVERRIDES = {
    'kokoro': {'dx': -200, 'dy': 210},
    'tomoe': {'dx': 60, 'dy': 100},
    'ako': {'dx': 0, 'dy': 110},
    'moca': {'dx': 70, 'dy': 20},
    'saya': {'dx': -10, 'dy': 50},
    'chu2': {'dx': 20, 'dy': 10},
}

src, out, sheet_path, ids_file = sys.argv[1:5]
ids = [line.rstrip('\n').split('\t')[0] for line in open(ids_file, encoding='utf-8') if line.strip()]
overrides = OVERRIDES

def auto_box(im):
    a = im.getchannel('A').point(lambda v: 255 if v > 40 else 0)
    x0, y0, x1, y1 = a.getbbox()
    fig_h = y1 - y0
    # Opaque-pixel centre across the upper hair/face band locates the head.
    band_top, band_bot = y0 + int(fig_h * 0.03), y0 + int(fig_h * 0.11)
    xs = []
    px = a.load()
    for y in range(band_top, band_bot, 4):
        row = [x for x in range(x0, x1, 3) if px[x, y]]
        if row:
            row.sort()
            xs.append(row[len(row) // 2])
    xs.sort()
    cx = xs[len(xs) // 2]
    w = fig_h * 0.21
    h = w * H / W
    top = y0 - fig_h * 0.01
    return [cx - w / 2, top, cx + w / 2, top + h]

def apply(box, o):
    x0, y0, x1, y1 = box
    w = (x1 - x0) * o.get('scale', 1)
    h = w * H / W
    cx = (x0 + x1) / 2 + o.get('dx', 0)
    top = y0 + o.get('dy', 0)
    return [cx - w / 2, top, cx + w / 2, top + h]

cols = 7
thumb_h = 280
cell_w = 220 + 150
rows = (len(ids) + cols - 1) // cols
sheet = Image.new('RGB', (cols * cell_w, rows * (thumb_h + 30)), (120, 120, 128))
draw = ImageDraw.Draw(sheet)
for i, cid in enumerate(ids):
    im = Image.open(f'{src}/{cid}.webp').convert('RGBA')
    box = apply(auto_box(im), overrides.get(cid, {}))
    crop = im.crop(tuple(round(v) for v in box)).resize((W, H), Image.LANCZOS)
    crop.save(f'{out}/{cid}.webp', 'WEBP', quality=76, method=6)
    # contact sheet: full figure with box, plus crop on a grey plate
    s = thumb_h / im.height
    full = im.resize((round(im.width * s), thumb_h))
    cx, cy = (i % cols) * cell_w, (i // cols) * (thumb_h + 30)
    sheet.paste(full, (cx, cy), full)
    draw.rectangle([cx + box[0] * s, cy + box[1] * s, cx + box[2] * s, cy + box[3] * s], outline=(255, 40, 40), width=2)
    small = crop.resize((144, 180))
    plate = Image.new('RGB', small.size, (60, 50, 70))
    plate.paste(small, (0, 0), small)
    sheet.paste(plate, (cx + 222, cy + 10))
    draw.text((cx + 4, cy + thumb_h + 6), cid, fill=(255, 255, 255))
sheet.save(sheet_path)
print('cropped', len(ids))
