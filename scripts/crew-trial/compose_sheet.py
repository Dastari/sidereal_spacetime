"""Prepare face PNGs before a Blender render round and composite the review sheet afterward."""
from __future__ import annotations

import argparse
import json
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from PIL import Image, ImageDraw
from characters import CHARACTER_PALETTES
from face_gen import render_face_image


def prep_faces(round_num: int):
    tmp_dir = f"/root/sidereal-scratch/crew-trial90/round{round_num}_frames"
    os.makedirs(tmp_dir, exist_ok=True)
    for cid in ("orange", "pink"):
        pal = CHARACTER_PALETTES[cid]
        render_face_image(cid, pal["skin"], pal["eye"], pal["hair"]).save(
            os.path.join(tmp_dir, f"face_{cid}.png")
        )


def compose(round_num: int, out_path: str):
    tmp_dir = f"/root/sidereal-scratch/crew-trial90/round{round_num}_frames"
    info = json.load(open(os.path.join(tmp_dir, "meta.json")))
    metas = info["metas"]
    rendered = info["rendered"]
    prop = info["prop"]

    w, h = 540, 720
    pad = 16
    hdr = 44
    sheet = Image.new("RGB", (w * 4 + pad * 5, h * 2 + hdr * 2 + pad * 3), (12, 18, 36))
    draw = ImageDraw.Draw(sheet)

    for row, cid in enumerate(("orange", "pink")):
        y0 = pad + row * (h + hdr + pad)
        m = metas[cid]
        title = f"ROUND {round_num} | {cid.upper()} ({prop}) | {m['triangles']} tris, {m['draws']} draws, {m['height_m']:.2f}m"
        draw.text((pad + 4, y0 + 12), title, fill=(220, 236, 255))
        for col, vname in enumerate(("front", "threeq", "back", "face")):
            x0 = pad + col * (w + pad)
            im = Image.open(rendered[cid][vname]).convert("RGB")
            sheet.paste(im, (x0, y0 + hdr))
            draw.rectangle([x0, y0 + hdr, x0 + 110, y0 + hdr + 24], fill=(10, 18, 40))
            draw.text((x0 + 8, y0 + hdr + 6), vname.upper(), fill=(130, 220, 255))

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    sheet.save(out_path)
    print(f"COMPOSED SHEET: {out_path}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["prep", "compose"])
    ap.add_argument("--round", type=int, required=True)
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    if args.cmd == "prep":
        prep_faces(args.round)
    else:
        compose(args.round, args.out)
