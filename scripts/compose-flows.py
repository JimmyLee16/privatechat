# Ghép toàn bộ docs/flows/*.png thành 1 ảnh tổng hợp (grid + caption).
# Dùng: python scripts/compose-flows.py
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

FLOWS = Path("docs/flows")
pngs = sorted(p for p in FLOWS.glob("*.png") if p.name != "all-flows.png")

COLS = 3
CELL_W, CELL_H = 1600, 1250
CAPTION_H = 56
PAD = 16
BG = (245, 243, 250)     # light — khớp theme mermaid default
CAP_BG = (219, 228, 255)
FG = (26, 26, 46)

try:
    font = ImageFont.truetype("segoeui.ttf", 26)
    font_b = ImageFont.truetype("segoeuib.ttf", 26)
except OSError:
    font = font_b = ImageFont.load_default()

rows = (len(pngs) + COLS - 1) // COLS
canvas = Image.new("RGB", (COLS * (CELL_W + PAD) + PAD,
                          rows * (CELL_H + CAPTION_H + PAD) + PAD), BG)
d = ImageDraw.Draw(canvas)

for i, p in enumerate(pngs):
    r, c = divmod(i, COLS)
    x0 = PAD + c * (CELL_W + PAD)
    y0 = PAD + r * (CELL_H + CAPTION_H + PAD)
    # caption bar
    d.rectangle([x0, y0, x0 + CELL_W, y0 + CAPTION_H], fill=CAP_BG)
    d.text((x0 + 14, y0 + 8), p.stem, font=font_b, fill=FG)
    # image fit-to-cell
    im = Image.open(p).convert("RGB")
    im.thumbnail((CELL_W - 8, CELL_H - 8), Image.LANCZOS)
    ix = x0 + (CELL_W - im.width) // 2
    iy = y0 + CAPTION_H + (CELL_H - im.height) // 2
    canvas.paste(im, (ix, iy))

out = FLOWS / "all-flows.png"
canvas.save(out, optimize=True)
print(f"{out}  {canvas.width}x{canvas.height}  ({len(pngs)} diagrams)")
