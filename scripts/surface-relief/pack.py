"""Packs the picture of `draw.ts` for the game: `relief-512.bin`, `relief-256.bin` and `marks-256.bin` (#2969).
The last one holds only the marks of use, which are the last layers. Prints the mean of each layer for `RELIEF_MEANS`.

One small WebP for each layer, its four values as four grey tiles: r g above b a. A file starts with the
version of this layout, the number of layers, the size of a tile and the bytes of each picture, all as 32-bit numbers. `relief-file.ts` reads it.
"""
import io
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

VERSION, SIZE, QUALITY, MARKS = 1, 512, 88, 5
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
    kinds = {"relief": pictures} | ({"marks": pictures[-MARKS:]} if size == 256 else {})
    for kind, layer in kinds.items():
        file = target / f"{kind}-{size}.bin"
        head = struct.pack(f"<{3 + len(layer)}I", VERSION, len(layer), size, *map(len, layer))
        file.write_bytes(head + b"".join(layer))
        print(file, file.stat().st_size)
print(layers.mean((1, 2)).round().astype(int).tolist())
