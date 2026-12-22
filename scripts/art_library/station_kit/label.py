"""Label a parts sheet rendered by sheet.py: name, size in metres, triangle count.

python3 label.py SHEET.png OUT.png"""

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONTS = Path(__file__).resolve().parents[3] / "packages/canvas-ui/src/fonts"
font = lambda size, face="Rajdhani-Bold.ttf": ImageFont.truetype(str(FONTS / face), size)


def main():
    src, out = map(Path, sys.argv[1:3])
    info = json.loads(src.with_suffix(".json").read_text())
    cell, head, top = info["cell"], 40, 90
    starts = {r: name for r, name in info["heads"]}
    y_of, y = [], top
    for r in range(info["rows"]):
        y += head if r in starts else 0
        y_of.append(y)
        y += cell
    pieces = Image.open(src).convert("RGBA")
    sheet = Image.new("RGB", (info["columns"] * cell, y + 20), "#10141f")
    d = ImageDraw.Draw(sheet)
    total = sum(c["triangles"] for c in info["cells"])
    d.text((24, 20), "KEYSTONE STATION KIT", font=font(46), fill="#eef3fb")
    d.text((560, 36), f"look sample, not approved   {len(info['cells'])} pieces   {total:,} triangles in all   sizes in metres: wide x deep x high", font=font(24), fill="#8fa0ba")
    for r, name in starts.items():
        d.text((24, y_of[r] - head + 6), name.upper(), font=font(26), fill="#f0b01c")
    for c in info["cells"]:
        x, y = c["c"] * cell, y_of[c["r"]]
        d.rounded_rectangle((x + 4, y + 4, x + cell - 4, y + cell - 4), 8, fill="#232a39")
        crop = pieces.crop((x, c["r"] * cell, x + cell, (c["r"] + 1) * cell))
        sheet.paste(crop, (x, y), crop)
        lo, hi = c["bounds"]
        size = " x ".join(f"{round(b - a, 1):g}" for a, b in zip(lo, hi))
        s = 19
        while font(s).getlength(c["id"]) > cell - 20:
            s -= 1
        d.text((x + 11, y + cell - 47), c["id"], font=font(s), fill="#eef3fb")
        d.text((x + 11, y + cell - 26), size, font=font(15), fill="#9fb0ca")
        d.text((x + cell - 11, y + cell - 26), f"{c['triangles']:,}", font=font(15), fill="#f0b01c", anchor="ra")
    sheet.save(out)


if __name__ == "__main__":
    main()
