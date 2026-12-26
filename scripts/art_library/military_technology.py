"""Recoil sleeves on the original barrel carrier, retaining the frame, grip and brake."""

from hand_technology import P, S, M, Dk, A


def carriage(i, a, b, z, r, kind, part="barrel"):
    t = i.t
    length = b - a
    mid = (a + b) * 0.5
    i.node = i.vent_parent = part
    i.tube(0.59 * r, a - 0.18, b + 0.19, z, M + "@core")
    shell = S if t == 2 else P
    # Each cooler travels with its own carrier. The bore stays seated when its cover lifts.
    i.bar(0.91 * r, a, b - 0.11, z + 0.62 * r, z + 1.18 * r, shell, 0.18)
    i.build[-1][0] = "vent"
    if t == 2:
        i.bar(r, a, b, z - 1.14 * r, z - 0.09 * r, P, 0.31)
        if not i.lod:
            for y in (a + 0.19, b - 1.23):
                i.bar(r + 0.13, y, y + 0.94, z - 1.18 * r, z + 1.17 * r, S, 0.21)
            i.rib(r + 0.03, a + 1.14, z - 0.83 * r, length - 2.34, 0.46, 0.14, M)
    elif t == 3:
        i.profile(
            [
                (a, z - r),
                (b, z - r),
                (b, z - 0.49 * r),
                (a + 0.38 * length, z - 0.49 * r),
                (a + 0.24 * length, z + 0.83 * r),
                (a, z + 0.83 * r),
            ],
            -r,
            r,
            P,
        )
        if not i.lod:
            i.tube(0.94 * r, b - 1.18, b - 0.36, z, S)
            i.rib(r + 0.09, a + 0.14, z - 0.43 * r, 0.91, 0.83, 0.21, M)
    elif kind == "rail":
        i.bar(0.89 * r, a, b, z - 1.04 * r, z - 0.61 * r, S, 0)
        if not i.lod:
            for h in (-0.69, 0.61):
                i.rib(
                    r + 0.11, a + 0.05, z + h * r - 0.16, length - 0.15, 0.38, 0.04, M
                )
            for y in (a + 0.23, b - 1.1):
                i.tube(r, y, y + 0.73, z, A if t == 5 else S)
    elif kind == "rib":
        i.bar(0.93 * r, a, b, z - r, z - 0.56 * r, P, 0)
        for j in range(1 if i.lod else t):
            y = mid if i.lod else a + 0.21 + j * (length - 0.52) / t
            i.tube(
                0.92 * r,
                y,
                y + (0.58 if i.lod else min(0.61, length / (2 * t))),
                z,
                A if t == 5 and j == 0 else S,
            )
    elif kind == "bridge":
        i.bar(0.98 * r, a, b, z - 1.14 * r, z - 0.56 * r, S, 0)
        if not i.lod:
            for y in [a + 0.31, b - 1.43]:
                i.cheek(
                    r + 0.18,
                    0.42,
                    [
                        (y, z - 0.91 * r),
                        (y + 0.72, z - 0.91 * r),
                        (y + 1.09, z + 0.89 * r),
                        (y + 0.38, z + 0.89 * r),
                    ],
                    P,
                )
            if t == 5:
                i.tube(0.88 * r, mid - 0.44, mid + 0.44, z, A)
    else:
        i.bar(0.72 * r, a, b, z - r, z - 0.61 * r, P, 0.11)
        if not i.lod:
            i.tube(1.12 * r, a + 0.12, a + length * 0.27, z, S)
            i.tube(0.9 * r, b - length * 0.34, b - 0.22, z, P)
            if t == 5:
                for y in [mid - 0.75, mid + 0.36]:
                    i.tube(0.81 * r, y, y + 0.29, z, M)
    i.node = "body"


def jacket_solid(n, m, a, b, c, d, lo, hi, z, r, carrier="barrel"):
    if m in ("heat", "glass", "emit_a", "emit_b"):
        return False
    if not (a >= lo - 0.56 and b < hi + 0.46 and c > z - r - 1.16 and d < z + r + 1.33):
        return False
    if n == carrier:
        return True
    # Leave the front frame and paint band in place and retain the gas block at the muzzle.
    return n == "body" and (b - a > 2.66 or b < hi - 1.19) and m != A


def fit(i, a, b, z, r, kind, *, replace=(), part="barrel", custom=None):
    carriage(i, a, b, z, r, kind, part)

    def keep(n, m, y, h, x, y0, y1, z0, z1):
        if n in replace:
            return None
        if jacket_solid(n, m, y0, y1, z0, z1, a, b, z, r, part):
            return None
        if m == "heat" and n == part:
            return m + "@core"
        if custom:
            return custom(n, m, y, h, x, y0, y1, z0, z1)
        return m

    i.write(keep)
