"""Packs the pictures of `draw.ts` for the game: `marks-256.bin` and `marks-128.bin` (#3024), laid out like the
relief files of the surfaces (scripts/surface-relief/pack.py). `surface-marks/store.ts` reads them.

    pack.py TARGET_DIR RAW [RAW ...]     several parts of `draw.ts` are put together
"""
import io
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

VERSION, SIZE, QUALITY = 1, 256, 86
target, parts = Path(sys.argv[1]), sys.argv[2:]
layers = sum(np.fromfile(part, np.uint8).astype(np.uint16) for part in parts)
layers = layers.astype(np.uint8).reshape(-1, SIZE, SIZE, 4)
target.mkdir(parents=True, exist_ok=True)
for size in (256, 128):
    step = SIZE // size
    small = layers.reshape(len(layers), size, step, size, step, 4).mean((2, 4)).round().astype(np.uint8)
    pictures = []
    for r, g, b, a in small.transpose(0, 3, 1, 2):
        out = io.BytesIO()
        grey = Image.fromarray(np.block([[r, g], [b, a]]))
        grey.convert("RGB").save(out, "WEBP", quality=QUALITY, method=6)
        pictures.append(out.getvalue())
    file = target / f"marks-{size}.bin"
    head = struct.pack(f"<{3 + len(pictures)}I", VERSION, len(pictures), size, *map(len, pictures))
    file.write_bytes(head + b"".join(pictures))
    print(file, file.stat().st_size)
