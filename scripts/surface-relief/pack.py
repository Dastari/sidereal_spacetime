"""Packs the picture of `draw.ts` for the game: `relief-512.bin` and `relief-256.bin` (#2969).

One small WebP for each layer, its four values as four grey tiles: r g above b a. A file starts with the
version of this layout, the number of layers, the size of a tile and the bytes of each picture, all as 32-bit numbers. `relief-file.ts` reads it.
"""
import io
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

VERSION, SIZE, QUALITY = 1, 512, 88
source, target = Path(sys.argv[1]), Path(sys.argv[2])
layers = np.fromfile(source, np.uint8).reshape(-1, SIZE, SIZE, 4)
target.mkdir(parents=True, exist_ok=True)
for size in (512, 256):
    step = SIZE // size
    small = layers.reshape(len(layers), size, step, size, step, 4).mean((2, 4)).round().astype(np.uint8)
    pictures = []
    for r, g, b, a in small.transpose(0, 3, 1, 2):
        out = io.BytesIO()
        grey = Image.fromarray(np.block([[r, g], [b, a]]))
        grey.convert("RGB").save(out, "WEBP", quality=QUALITY, method=6)
        pictures.append(out.getvalue())
    file = target / f"relief-{size}.bin"
    head = struct.pack(f"<{3 + len(pictures)}I", VERSION, len(pictures), size, *map(len, pictures))
    file.write_bytes(head + b"".join(pictures))
    print(file, file.stat().st_size)
