"""Hoods for the short small engines (#990): the hood of the same engine one size up, drawn in to fit the new nozzle.

The models of the larger sizes stand in `covers-r001` as they are; only the four small ones are made here."""

import json
import struct

import engines

#: Metres of the hood before and behind the end of the engine, and air round the nozzle.
BEFORE, BEHIND, AIR = 0.39, 0.42, 0.012


def small(kind, larger):
    """The bytes and triangles of the small hood, from the bytes of the MD hood of the same engine."""
    size = struct.unpack_from("<I", larger, 12)[0]
    doc, data = json.loads(larger[20 : 20 + size]), bytearray(larger[28 + size :])
    spots = [q["attributes"] for q in doc["meshes"][0]["primitives"]]
    ends = [doc["accessors"][a["POSITION"]] for a in spots]
    low, high = ([way(v[side][k] for v in ends) for k in range(3)] for way, side in ((min, "min"), (max, "max")))
    x, w, h, _, end = engines.SHORT[kind]["nozzle"]
    # glTF: X across, Y up, Z aft. The wall and its latches take a seventh of the half width, 0.12 m of the height.
    half = (w + abs(x) + AIR, (h or w) + AIR)
    scale = (half[0] / (high[0] - 0.157), half[1] / (high[1] - 0.123), (BEFORE + BEHIND) / (high[2] - low[2]))
    shift = (0, 0, end - BEFORE - low[2] * scale[2])
    for k, view in enumerate(doc["accessors"]):
        role = next((r for a in spots for r, i in a.items() if i == k), None)
        if role not in ("POSITION", "NORMAL"):
            continue
        at = doc["bufferViews"][view["bufferView"]]
        start, step = at.get("byteOffset", 0) + view.get("byteOffset", 0), at.get("byteStride", 12)
        rows = []
        for i in range(view["count"]):
            v = struct.unpack_from("<3f", data, start + i * step)
            if role == "POSITION":
                v = [a * s + d for a, s, d in zip(v, scale, shift)]
            else:
                v = [a / s for a, s in zip(v, scale)]
                size_ = sum(a * a for a in v) ** 0.5
                v = [a / size_ for a in v]
            struct.pack_into("<3f", data, start + i * step, *v)
            rows.append(struct.unpack_from("<3f", data, start + i * step))
        if role == "POSITION":
            view.update(min=[min(c) for c in zip(*rows)], max=[max(c) for c in zip(*rows)])
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(data), b"BIN\0") + data
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body, sum(doc["accessors"][q["indices"]]["count"] for q in doc["meshes"][0]["primitives"]) // 3
