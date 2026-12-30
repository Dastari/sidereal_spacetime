"""High-craft 32x32 pixel-art face generator (nearest-neighbor, recolourable by skin/eye/hair tints).

Round 3 polish:
- Calibrated warm skin values (never blows out against white sclera!)
- Bold, focused heroic male eyes & angled eyebrows (orange)
- Big, sparkling, warm lashed female eyes & coral blush (pink)
- Rich cheek/jaw contour shading, crisp nose shadow, confident grin / warm smile
"""
from __future__ import annotations

from PIL import Image


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return (
        max(0, min(255, int(round(a[0] * (1 - t) + b[0] * t)))),
        max(0, min(255, int(round(a[1] * (1 - t) + b[1] * t)))),
        max(0, min(255, int(round(a[2] * (1 - t) + b[2] * t)))),
    )


def scale_rgb(c: tuple[int, int, int], f: float) -> tuple[int, int, int]:
    return (
        max(0, min(255, int(round(c[0] * f)))),
        max(0, min(255, int(round(c[1] * f)))),
        max(0, min(255, int(round(c[2] * f)))),
    )


def render_face_image(
    style: str,
    skin_hex: str,
    eye_hex: str,
    hair_hex: str,
    size: int = 32,
) -> Image.Image:
    """Render a crisp 32x32 face canvas. Row 0 = top, col 0 = viewer's left (character's right)."""
    skin = hex_rgb(skin_hex)
    eye = hex_rgb(eye_hex)
    hair = hex_rgb(hair_hex)

    skin_hi = mix(skin, (255, 240, 226), 0.12)
    skin_mid = skin
    skin_warm = mix(skin, (190, 96, 56), 0.16)
    skin_sh1 = mix(skin, (112, 52, 30), 0.20)
    skin_sh2 = mix(skin, (78, 34, 18), 0.34)
    skin_fore = mix(skin, (92, 44, 24), 0.14)
    blush = mix(skin, (238, 86, 108), 0.46)
    blush_soft = mix(skin, (232, 106, 122), 0.24)

    brow_dark = scale_rgb(hair, 0.36)
    brow_mid = scale_rgb(hair, 0.52)
    lash = (20, 14, 18)
    sclera = (252, 252, 255)
    sclera_sh = (212, 218, 232)
    iris_pupil = (24, 14, 10)
    iris_dark = scale_rgb(eye, 0.44)
    iris_mid = scale_rgb(eye, 0.92)
    iris_light = mix(eye, (244, 194, 126), 0.38)
    glint = (255, 255, 255)
    mouth_col = mix(skin, (148, 58, 48), 0.58)
    mouth_dark = mix(skin, (98, 34, 28), 0.76)
    lip_sh = mix(skin, (114, 52, 36), 0.25)

    img = Image.new("RGBA", (size, size), (*skin_mid, 255))
    px = img.load()

    def rect(x0, y0, x1, y1, col):
        for y in range(max(0, y0), min(size, y1)):
            for x in range(max(0, x0), min(size, x1)):
                px[x, y] = (*col, 255)

    def put(x, y, col):
        if 0 <= x < size and 0 <= y < size:
            px[x, y] = (*col, 255)

    # Soft sculptural face shading
    rect(0, 0, 32, 6, skin_fore)
    rect(0, 6, 32, 8, mix(skin_mid, skin_fore, 0.45))
    # Subtle side-of-cheek contour
    rect(0, 0, 2, 32, skin_sh1)
    rect(30, 0, 32, 32, skin_sh1)
    # Soft jaw & chin underside framing
    rect(0, 26, 5, 32, skin_sh1)
    rect(27, 26, 32, 32, skin_sh1)
    rect(4, 29, 28, 32, skin_sh1)
    rect(9, 30, 23, 32, skin_sh2)
    # Center bridge highlight
    rect(12, 8, 20, 20, skin_hi)

    if style == "orange":
        # HEROIC CONFIDENT MALE FACE (strong expressive dark brows, focused dark-brown eyes
        # with crisp white sclera & sparkle glint, subtle nose shadow, sculpted cheeks, confident grin)
        # Brows: bold, angled slightly downward toward center for strong character
        # Viewer-left brow (x 4..13, y 10..13)
        rect(4, 10, 10, 12, brow_dark)
        rect(7, 11, 13, 13, brow_dark)
        rect(5, 10, 11, 11, brow_mid)
        # Viewer-right brow (x 19..28, y 10..13)
        rect(22, 10, 28, 12, brow_dark)
        rect(19, 11, 25, 13, brow_dark)
        rect(21, 10, 27, 11, brow_mid)
        # Subtle under-brow socket shadow
        rect(5, 13, 13, 14, skin_sh1)
        rect(19, 13, 27, 14, skin_sh1)

        # Eyes (crisp 8x5, y 14..19): fuller dark iris (5px wide) + clean white sclera + crisp glint
        # Viewer-left eye (x 5..13)
        rect(4, 14, 13, 15, lash)
        rect(5, 15, 13, 19, sclera)
        rect(5, 15, 13, 16, sclera_sh)
        # Rich bold iris (x 7..12, y 15..19)
        rect(7, 15, 12, 19, iris_mid)
        rect(8, 15, 11, 18, iris_pupil)
        rect(8, 18, 11, 19, iris_light)
        # Crisp bright glint
        put(7, 15, glint)
        put(8, 15, glint)
        put(7, 16, glint)
        rect(6, 19, 12, 20, skin_sh1)

        # Viewer-right eye (x 19..27)
        rect(19, 14, 28, 15, lash)
        rect(19, 15, 27, 19, sclera)
        rect(19, 15, 27, 16, sclera_sh)
        # Rich bold iris (x 20..25, y 15..19)
        rect(20, 15, 25, 19, iris_mid)
        rect(21, 15, 24, 18, iris_pupil)
        rect(21, 18, 24, 19, iris_light)
        put(20, 15, glint)
        put(21, 15, glint)
        put(20, 16, glint)
        rect(20, 19, 26, 20, skin_sh1)

        # Sculpted nose shadow (subtle side shadow + underside shadow)
        rect(15, 15, 17, 21, skin_hi)
        rect(15, 21, 18, 22, skin_sh2)
        rect(14, 22, 18, 23, skin_sh1)

        # Warm sculpted cheek/jaw contour
        rect(3, 20, 9, 24, skin_warm)
        rect(23, 20, 29, 24, skin_warm)

        # Confident slight smile
        rect(11, 25, 21, 26, mouth_dark)
        put(21, 24, mouth_col)
        put(11, 25, mouth_col)
        rect(14, 27, 18, 28, lip_sh)

    else:
        # ADORABLE EXPRESSIVE FEMALE FACE (clean soft brows, BIG bright sparkling eyes with
        # curved dark lashes, rich dark-brown iris + double glint, coral cheek blush, warm smile)
        # Soft brows (clean & unobscured below side-parted bangs)
        rect(5, 9, 12, 11, brow_dark)
        rect(6, 9, 11, 10, brow_mid)
        rect(20, 9, 27, 11, brow_dark)
        rect(21, 9, 26, 10, brow_mid)

        # BIG sparkling eyes (8x7, y 13..20!)
        # Viewer-left eye (x 5..13)
        rect(4, 13, 13, 15, lash)       # lush dark upper lash
        put(3, 13, lash)                # cute outer lash wing
        put(4, 14, lash)
        put(4, 15, lash)                # curved outer lash side
        rect(5, 15, 13, 20, sclera)
        rect(5, 15, 13, 16, sclera_sh)
        # Big tall warm dark iris (x 6..12, y 15..20 -> 6x5!)
        rect(6, 15, 12, 20, iris_mid)
        rect(7, 15, 11, 19, iris_pupil)
        rect(7, 18, 11, 20, iris_light)
        # Big sparkling top-left glint + lower right sparkle
        rect(6, 15, 8, 17, glint)
        put(10, 18, glint)
        put(11, 18, glint)
        # Subtle lower lash rim
        rect(6, 20, 12, 21, mix(skin_sh1, lash, 0.25))

        # Viewer-right eye (x 19..27)
        rect(19, 13, 28, 15, lash)
        put(28, 13, lash)
        put(27, 14, lash)
        put(27, 15, lash)
        rect(19, 15, 27, 20, sclera)
        rect(19, 15, 27, 16, sclera_sh)
        # Big tall warm dark iris (x 20..26, y 15..20)
        rect(20, 15, 26, 20, iris_mid)
        rect(21, 15, 25, 19, iris_pupil)
        rect(21, 18, 25, 20, iris_light)
        rect(20, 15, 22, 17, glint)
        put(24, 18, glint)
        put(25, 18, glint)
        rect(20, 20, 26, 21, mix(skin_sh1, lash, 0.25))

        # Cute dainty nose
        rect(15, 18, 17, 21, skin_hi)
        put(15, 21, skin_sh1)
        put(16, 21, skin_sh2)

        # Crisp rosy blush blocks right beneath outer eyes
        rect(3, 21, 9, 24, blush)
        rect(3, 21, 4, 24, blush_soft)
        rect(8, 21, 9, 24, blush_soft)
        rect(23, 21, 29, 24, blush)
        rect(23, 21, 24, 24, blush_soft)
        rect(28, 21, 29, 24, blush_soft)

        # Sweet warm smile
        put(12, 25, mouth_col)
        rect(13, 26, 19, 27, mouth_dark)
        put(19, 25, mouth_col)
        rect(14, 25, 18, 26, mix(skin_mid, mouth_col, 0.30))
        rect(15, 28, 17, 29, lip_sh)

    return img
