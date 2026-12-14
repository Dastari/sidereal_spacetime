"""One shared coating atlas. Blender's numpy bakes the three linear RGBA8 planes."""

import numpy as np


def coating():
    # Sixteen cells. The UV setter keeps the outer 4 texels for mip filtering.
    size = 512
    rng = np.random.default_rng(71011)
    y, x = np.indices((size, size))
    cell = x // 128 + 4 * (y // 128)
    u, v = x % 128, y % 128
    dust = rng.normal(size=x.shape)
    wash = np.zeros_like(dust)
    for scale in (8, 16, 32, 64):
        a = rng.normal(size=(size // scale + 1,) * 2)
        i, j = y // scale, x // scale
        p, q = (y % scale) / scale, (x % scale) / scale
        wash += (1 - p) * ((1 - q) * a[i, j] + q * a[i, j + 1]) + p * (
            (1 - q) * a[i + 1, j] + q * a[i + 1, j + 1]
        )

    # Cut corners, sunken maintenance covers, vent slats and tool sockets.
    def octagon(cx, cy, w, h, cut):
        a = np.abs(u - cx) - w
        b = np.abs(v - cy) - h
        return np.maximum.reduce([a, b, (a + b + cut) * 0.7071])

    seam = np.abs(octagon(63.5, 63.5, 52, 52, 9))
    port = octagon(64, 66, 39, 30, 8)
    access = cell % 3 == 1
    seam = np.where(access, np.minimum(seam, abs(port)), seam)
    seam = np.where(cell % 5 == 3, np.minimum(seam, np.abs(u - 37)), seam)
    grille = (cell % 4 == 2) & (abs(u - 64) < 36) & (abs(v - 63) < 22)
    slit = grille & (v % 7 < 4)
    socket = np.hypot(abs(u - 63.5) - 43, abs(v - 63.5) - 43)
    groove = np.maximum.reduce(
        [
            np.clip(1 - seam / 2.25, 0, 1),
            np.clip(3.15 - socket, 0, 1),
            slit.astype(float),
        ]
    )
    height = 0.67 - 0.54 * groove - 0.12 * (access & (port < 0)) + 0.011 * dust
    height += 0.135 * (socket < 1.7)
    # Reserve two clean cabin liners. The weather seals and caution bands
    # on the outside of a hull panel should not print through to its room face.
    liner = (cell == 11) | (cell == 15)
    # Keep the central mounting field clear for real monitors, vents and
    # switches. Mould a narrow recessed edge with countersunk corner fixings.
    stud = np.hypot(abs(u - 63.5) - 40, abs(v - 63.5) - 27)
    edge_seal = abs(octagon(63.5, 63.5, 45, 32, 6))
    latch = (cell == 15) & (u >= 21) & (u < 26) & (abs(v - 64) < 9)
    recess = np.maximum.reduce([
        np.clip(1.78 - stud, 0, 1) * 0.82,
        np.clip(1.12 - edge_seal, 0, 1) * 0.34,
        latch.astype(float) * 0.76,
    ])
    height[liner] = (0.66 - recess * 0.23 + dust * 0.003)[liner]
    dy, dx = np.gradient(height)
    normals = np.stack([-dx * 3, -dy * 3, np.ones_like(dx)], axis=-1)
    normals /= np.linalg.norm(normals, axis=-1, keepdims=True)
    # Scuffed paint and distinct batches of warm and cool replacement panels.
    edge = np.minimum(abs(seam - 3), abs(socket - 3))
    wear = (edge < 1.5) & (dust + wash * 0.4 > 0.05)
    stamp = (
        (v > 102)
        & (v < 109)
        & (u > 38)
        & (u < 77)
        & ((u + v) % 9 < 6)
        & (cell % 4 == 0)
    )
    shade = (
        0.91
        - (cell * 7 % 13) * 0.022
        + wash * 0.029
        + dust * 0.023
        + wear * 0.34
        - groove * 0.42
        - grille * 0.13
        - (access & (port < 0)) * 0.16
    )
    tint = np.stack(
        [shade, shade * (1 - 0.04 * (cell % 3)), shade * (0.95 + 0.04 * (cell % 4))],
        axis=-1,
    )
    tint[stamp] = [1, 0.46, 0.09]
    ao = 1 - groove * 0.65 - np.clip(1 - seam / 5, 0, 1) * 0.21
    roughness = 0.49 + wash * 0.047 + dust * 0.038 + groove * 0.24 - wear * 0.24
    metal = 0.18 + wear * 0.66 + groove * 0.23

    ceramic = 0.82 + wash * 0.018 + dust * 0.014 - recess * 0.40
    tint[liner] = ceramic[liner, None] * [0.96, 0.97, 1.0]
    tint[latch & (abs(v - 64) < 5) & (u >= 23)] = [0.74, 0.66, 0.52]
    ao[liner] = 1 - 0.52 * recess[liner]
    roughness[liner] = 0.59 + wash[liner] * 0.025
    metal[liner] = 0.09 + 0.42 * recess[liner]

    def pack(*planes):
        return (
            np.rint(np.clip(np.stack(planes, axis=-1), 0, 1) * 255)
            .astype("uint8")
            .tobytes()
        )

    one = np.ones_like(dx)
    return (
        pack(*tint.transpose(2, 0, 1), one)
        + pack(ao, roughness, metal, one)
        + pack(*(0.5 + 0.5 * normals).transpose(2, 0, 1), height)
    )
