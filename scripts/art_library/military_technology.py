"""Fitted barrel groups. All dimensions are on the original item grid."""

from hand_technology import P, S, A, M, Dk


def sleeve(i, start, end, z, r, style):
    t = i.t
    length = end - start
    center = (start + end) * 0.5
    i.tube(0.53 * r, start - 0.09, end + 0.05, z, M + "@core")
    if t == 2:
        i.bar(r, start, end, z - r, z - 0.11 * r, S, 0.24)
        i.bar(0.93 * r, start, end, z + 0.53 * r, z + r, P)
        i.build[-1][0] = "vent"
        if not i.lod:
            for y in (start + 0.16, end - 1.01):
                i.bar(r + 0.13, y, y + 0.82, z - r - 0.11, z + 0.93 * r, P, 0.16)
            i.rib(r + 0.11, start + 1.05, z - r * 0.49, length - 2.4, 0.44, 0.12, M)
    else:
        if t == 3 and not i.lod:
            i.profile(
                [
                    (start, z - r),
                    (end, z - r),
                    (end, z - 0.56 * r),
                    (start + 0.4 * length, z - 0.56 * r),
                    (start + 0.23 * length, z + 0.75 * r),
                    (start, z + 0.75 * r),
                ],
                -r,
                r,
                P,
            )
        else:
            i.bar(r, start, end, z - r, z - 0.55 * r, P, 0.13)
        i.bar(
            r * (0.85 if t == 5 else 1),
            start,
            end,
            z + 0.53 * r,
            z + 1.05 * r,
            S if t == 4 else A if i.lod and t == 5 and style == "drum" else P,
            0.16,
        )
        i.build[-1][0] = "vent"
        if i.lod:
            if t >= 4 and style != "drum":
                i.bar(
                    r + 0.03,
                    center - 0.5,
                    center + 0.5,
                    z - 0.76 * r,
                    z + 0.72 * r,
                    A,
                    0,
                )
            return
        if t == 3:
            i.pivot(r + 0.13, start + 0.14 * length, z, 0.46 * r, A)
            i.tube(0.94 * r, end - 0.91, end - 0.23, z, S)
        elif t == 4:
            for y in (start + 0.18, end - 0.95):
                i.bar(r + 0.06, y, y + 0.77, z - 0.91 * r, z + 0.85 * r, P, 0.22)
            if style in ("drum", "choke", "rotor"):
                i.tube(0.86 * r, center - 0.6, center + 0.6, z, A)
            else:
                i.rib(
                    r + 0.07, start + 0.48, z - 0.72 * r, length - 1.14, 0.39, 0.15, A
                )
                i.rib(
                    r + 0.07, start + 0.48, z + 0.44 * r, length - 1.14, 0.36, 0.15, M
                )
        elif style in ("drum", "choke", "rotor"):
            for y in (start + 0.12, center - 0.34, end - 0.87):
                i.tube(0.93 * r, y, y + 0.67, z, A if y != center - 0.34 else S)
            i.rib(r + 0.04, start + 0.31, z + 0.53 * r, length - 0.67, 0.42, 0, M)
        elif style in ("rail", "scope", "sled"):
            for y in (start + 0.24, end - 1.08):
                i.tube(r, y, y + 0.78, z, A)
            for dz in (-0.67, 0.68):
                i.rib(r + 0.1, start - 0.03, z + r * dz - 0.17, length, 0.37, 0, M)
            i.tube(0.72 * r, center - 0.38, center + 0.38, z, S)
        else:
            for y in (start + 0.17, end - 1.04):
                i.bar(r + 0.04, y, y + 0.86, z - 0.93 * r, z + 0.91 * r, S, 0.25)
            i.cheek(
                r + 0.16,
                0.28,
                [
                    (start + 0.24, z - 0.84 * r),
                    (start + 1.1, z - 0.84 * r),
                    (center + 0.27, z + 0.83 * r),
                    (center - 0.6, z + 0.83 * r),
                ],
                A,
            )
            i.tube(0.77 * r, end - 1.66, end - 1.06, z, M)
