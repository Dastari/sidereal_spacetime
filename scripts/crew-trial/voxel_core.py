"""True culled-surface voxel mesher with 3D corner AO, AO-preserving 1D/2D greedy merge,
3D face UV projection, and smooth T-pose joint-band skinning onto crew_rig v2 (32 bones).
"""
from __future__ import annotations

import math
from collections import defaultdict
from typing import Callable

FACES = [
    ("+X", (1, 0, 0), (0, 1, 0), (0, 0, 1), ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1))),
    ("-X", (-1, 0, 0), (0, -1, 0), (0, 0, 1), ((0, 1, 0), (0, 0, 0), (0, 0, 1), (0, 1, 1))),
    ("+Y", (0, 1, 0), (-1, 0, 0), (0, 0, 1), ((1, 1, 0), (0, 1, 0), (0, 1, 1), (1, 1, 1))),
    ("-Y", (0, -1, 0), (1, 0, 0), (0, 0, 1), ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1))),
    ("+Z", (0, 0, 1), (1, 0, 0), (0, 1, 0), ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1))),
    ("-Z", (0, 0, -1), (1, 0, 0), (0, -1, 0), ((0, 1, 0), (1, 1, 0), (1, 0, 0), (0, 0, 0))),
]

CORNER_UV_SIGNS = ((-1, -1), (1, -1), (1, 1), (-1, 1))

DIR_SHADE = {
    "+Z": 1.03,
    "-Z": 0.84,
    "+Y": 1.00,
    "-Y": 0.96,
    "+X": 0.98,
    "-X": 0.98,
}

# Crisp soft corner shading curve (0, 1, 2, 3 occluders)
AO_CURVE = (1.00, 0.89, 0.78, 0.67)


class VoxelVolume:
    """Sparse 3D voxel grid storing (slot, shade, tag) per integer cell."""

    def __init__(self, vox_m: float, origin: tuple[float, float, float] = (0.0, 0.0, 0.0)):
        self.vox = float(vox_m)
        self.origin = tuple(float(c) for c in origin)
        self.cells: dict[tuple[int, int, int], tuple[str, float, str]] = {}

    def world_to_idx(self, x: float, y: float, z: float) -> tuple[int, int, int]:
        ox, oy, oz = self.origin
        v = self.vox
        return (
            int(math.floor((x - ox) / v + 1e-6)),
            int(math.floor((y - oy) / v + 1e-6)),
            int(math.floor((z - oz) / v + 1e-6)),
        )

    def idx_center_m(self, ix: int, iy: int, iz: int) -> tuple[float, float, float]:
        ox, oy, oz = self.origin
        v = self.vox
        return (ox + (ix + 0.5) * v, oy + (iy + 0.5) * v, oz + (iz + 0.5) * v)

    def set(self, ix: int, iy: int, iz: int, slot: str, shade: float = 1.0, tag: str = "body"):
        self.cells[(ix, iy, iz)] = (slot, float(shade), tag)

    def clear(self, ix: int, iy: int, iz: int):
        self.cells.pop((ix, iy, iz), None)

    def paint(self, ix: int, iy: int, iz: int, slot: str | None = None, shade: float | None = None,
              shade_mul: float | None = None, tag_filter: str | None = None):
        k = (ix, iy, iz)
        if k not in self.cells:
            return
        oslot, oshade, otag = self.cells[k]
        if tag_filter is not None and otag != tag_filter:
            return
        nslot = slot if slot is not None else oslot
        nshade = shade if shade is not None else oshade
        if shade_mul is not None:
            nshade *= shade_mul
        self.cells[k] = (nslot, max(0.35, min(1.08, nshade)), otag)

    def fill_box_m(
        self,
        x0: float, y0: float, z0: float,
        x1: float, y1: float, z1: float,
        slot: str,
        shade: float = 1.0,
        tag: str = "body",
        noise_fn: Callable[[int, int, int], float] | None = None,
        overwrite: bool = True,
    ):
        ox, oy, oz = self.origin
        v = self.vox
        ix0 = int(math.floor((min(x0, x1) - ox) / v + 0.001))
        ix1 = int(math.ceil((max(x0, x1) - ox) / v - 0.001))
        iy0 = int(math.floor((min(y0, y1) - oy) / v + 0.001))
        iy1 = int(math.ceil((max(y0, y1) - oy) / v - 0.001))
        iz0 = int(math.floor((min(z0, z1) - oz) / v + 0.001))
        iz1 = int(math.ceil((max(z0, z1) - oz) / v - 0.001))
        for ix in range(ix0, ix1):
            for iy in range(iy0, iy1):
                for iz in range(iz0, iz1):
                    if not overwrite and (ix, iy, iz) in self.cells:
                        continue
                    sh = shade + (noise_fn(ix, iy, iz) if noise_fn else 0.0)
                    self.cells[(ix, iy, iz)] = (slot, max(0.4, min(1.08, sh)), tag)

    def clear_box_m(self, x0: float, y0: float, z0: float, x1: float, y1: float, z1: float, tag_filter: str | None = None):
        ox, oy, oz = self.origin
        v = self.vox
        ix0 = int(math.floor((min(x0, x1) - ox) / v + 0.001))
        ix1 = int(math.ceil((max(x0, x1) - ox) / v - 0.001))
        iy0 = int(math.floor((min(y0, y1) - oy) / v + 0.001))
        iy1 = int(math.ceil((max(y0, y1) - oy) / v - 0.001))
        iz0 = int(math.floor((min(z0, z1) - oz) / v + 0.001))
        iz1 = int(math.ceil((max(z0, z1) - oz) / v - 0.001))
        for ix in range(ix0, ix1):
            for iy in range(iy0, iy1):
                for iz in range(iz0, iz1):
                    k = (ix, iy, iz)
                    if k in self.cells:
                        if tag_filter is None or self.cells[k][2] == tag_filter:
                            del self.cells[k]

    def paint_box_m(
        self,
        x0: float, y0: float, z0: float,
        x1: float, y1: float, z1: float,
        slot: str | None = None,
        shade: float | None = None,
        shade_mul: float | None = None,
        tag_filter: str | None = None,
    ):
        ox, oy, oz = self.origin
        v = self.vox
        ix0 = int(math.floor((min(x0, x1) - ox) / v + 0.001))
        ix1 = int(math.ceil((max(x0, x1) - ox) / v - 0.001))
        iy0 = int(math.floor((min(y0, y1) - oy) / v + 0.001))
        iy1 = int(math.ceil((max(y0, y1) - oy) / v - 0.001))
        iz0 = int(math.floor((min(z0, z1) - oz) / v + 0.001))
        iz1 = int(math.ceil((max(z0, z1) - oz) / v - 0.001))
        for ix in range(ix0, ix1):
            for iy in range(iy0, iy1):
                for iz in range(iz0, iz1):
                    self.paint(ix, iy, iz, slot=slot, shade=shade, shade_mul=shade_mul, tag_filter=tag_filter)

    def fill_rounded_column_m(
        self,
        cx_fn: Callable[[float], float],
        cy_fn: Callable[[float], float],
        rx_fn: Callable[[float], float],
        ry_fn: Callable[[float], float],
        z0: float,
        z1: float,
        slot: str,
        shade: float = 1.0,
        tag: str = "body",
        power: float = 3.0,
        noise_fn: Callable[[int, int, int], float] | None = None,
        overwrite: bool = True,
    ):
        ox, oy, oz = self.origin
        v = self.vox
        iz0 = int(math.floor((z0 - oz) / v + 0.001))
        iz1 = int(math.ceil((z1 - oz) / v - 0.001))
        for iz in range(iz0, iz1):
            zc = oz + (iz + 0.5) * v
            t = max(0.0, min(1.0, (zc - z0) / max(1e-6, z1 - z0)))
            cx = cx_fn(t)
            cy = cy_fn(t)
            rx = max(v * 0.45, rx_fn(t))
            ry = max(v * 0.45, ry_fn(t))
            ix0 = int(math.floor((cx - rx - ox) / v)) - 1
            ix1 = int(math.ceil((cx + rx - ox) / v)) + 1
            iy0 = int(math.floor((cy - ry - oy) / v)) - 1
            iy1 = int(math.ceil((cy + ry - oy) / v)) + 1
            for ix in range(ix0, ix1 + 1):
                xc = ox + (ix + 0.5) * v
                dx = abs(xc - cx) / rx
                if dx > 1.05:
                    continue
                for iy in range(iy0, iy1 + 1):
                    yc = oy + (iy + 0.5) * v
                    dy = abs(yc - cy) / ry
                    if dy > 1.05:
                        continue
                    if (dx ** power + dy ** power) <= 1.0:
                        if not overwrite and (ix, iy, iz) in self.cells:
                            continue
                        sh = shade + (noise_fn(ix, iy, iz) if noise_fn else 0.0)
                        self.cells[(ix, iy, iz)] = (slot, max(0.4, min(1.08, sh)), tag)

    def fill_rounded_beam_x_m(
        self,
        cy_fn: Callable[[float], float],
        cz_fn: Callable[[float], float],
        ry_fn: Callable[[float], float],
        rz_fn: Callable[[float], float],
        x0: float,
        x1: float,
        slot: str,
        shade: float = 1.0,
        tag: str = "body",
        power: float = 3.2,
        noise_fn: Callable[[int, int, int], float] | None = None,
        overwrite: bool = True,
    ):
        """Fill a superelliptical tapered horizontal beam along X (for T-pose arms!)."""
        ox, oy, oz = self.origin
        v = self.vox
        xa, xb = min(x0, x1), max(x0, x1)
        ix0 = int(math.floor((xa - ox) / v + 0.001))
        ix1 = int(math.ceil((xb - ox) / v - 0.001))
        for ix in range(ix0, ix1):
            xc = ox + (ix + 0.5) * v
            # t=0 at x0 (shoulder), t=1 at x1 (wrist)
            t = max(0.0, min(1.0, (xc - x0) / (x1 - x0))) if abs(x1 - x0) > 1e-6 else 0.0
            cy = cy_fn(t)
            cz = cz_fn(t)
            ry = max(v * 0.45, ry_fn(t))
            rz = max(v * 0.45, rz_fn(t))
            iy0 = int(math.floor((cy - ry - oy) / v)) - 1
            iy1 = int(math.ceil((cy + ry - oy) / v)) + 1
            iz0 = int(math.floor((cz - rz - oz) / v)) - 1
            iz1 = int(math.ceil((cz + rz - oz) / v)) + 1
            for iy in range(iy0, iy1 + 1):
                dy = abs(oy + (iy + 0.5) * v - cy) / ry
                if dy > 1.05:
                    continue
                for iz in range(iz0, iz1 + 1):
                    dz = abs(oz + (iz + 0.5) * v - cz) / rz
                    if dz > 1.05:
                        continue
                    if (dy ** power + dz ** power) <= 1.0:
                        if not overwrite and (ix, iy, iz) in self.cells:
                            continue
                        sh = shade + (noise_fn(ix, iy, iz) if noise_fn else 0.0)
                        self.cells[(ix, iy, iz)] = (slot, max(0.4, min(1.08, sh)), tag)

    def fill_ellipsoid_m(
        self,
        cx: float, cy: float, cz: float,
        rx: float, ry: float, rz: float,
        slot: str,
        shade: float = 1.0,
        tag: str = "body",
        power: float = 2.4,
        noise_fn: Callable[[int, int, int], float] | None = None,
        overwrite: bool = True,
    ):
        ox, oy, oz = self.origin
        v = self.vox
        ix0 = int(math.floor((cx - rx - ox) / v)) - 1
        ix1 = int(math.ceil((cx + rx - ox) / v)) + 1
        iy0 = int(math.floor((cy - ry - oy) / v)) - 1
        iy1 = int(math.ceil((cy + ry - oy) / v)) + 1
        iz0 = int(math.floor((cz - rz - oz) / v)) - 1
        iz1 = int(math.ceil((cz + rz - oz) / v)) + 1
        for ix in range(ix0, ix1 + 1):
            dx = abs(ox + (ix + 0.5) * v - cx) / max(1e-6, rx)
            if dx > 1.05:
                continue
            for iy in range(iy0, iy1 + 1):
                dy = abs(oy + (iy + 0.5) * v - cy) / max(1e-6, ry)
                if dy > 1.05:
                    continue
                for iz in range(iz0, iz1 + 1):
                    dz = abs(oz + (iz + 0.5) * v - cz) / max(1e-6, rz)
                    if dz > 1.05:
                        continue
                    if (dx ** power + dy ** power + dz ** power) <= 1.0:
                        if not overwrite and (ix, iy, iz) in self.cells:
                            continue
                        sh = shade + (noise_fn(ix, iy, iz) if noise_fn else 0.0)
                        self.cells[(ix, iy, iz)] = (slot, max(0.4, min(1.08, sh)), tag)


def hash_noise(ix: int, iy: int, iz: int, seed: int = 0) -> float:
    h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = h ^ (h >> 16)
    return (h / 2147483648.0) - 1.0


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 <= edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


# Seamless welding groups: T-pose arms weld cleanly into torso shoulders!
WELD_GROUPS: dict[str, str] = {
    "torso": "core",
    "torso_detail": "core",
    "neck": "core",
    "arm_R": "core",
    "hand_R": "core",
    "arm_L": "core",
    "hand_L": "core",
    "leg_R": "leg_R",
    "leg_L": "leg_L",
    "head": "head_grp",
    "hair": "head_grp",
    "hair_tail": "head_grp",
}


class MeshData:
    def __init__(self):
        self.positions: list[tuple[float, float, float]] = []
        self.normals: list[tuple[float, float, float]] = []
        self.uvs: list[tuple[float, float]] = []
        self.colors: list[float] = []
        self.tags: list[str] = []
        self.triangles: list[tuple[int, int, int]] = []
        self.tri_slots: list[str] = []

    def tri_count(self) -> int:
        return len(self.triangles)

    def slots_used(self) -> list[str]:
        seen = []
        for s in self.tri_slots:
            if s not in seen:
                seen.append(s)
        return seen


def mesh_volumes(
    volumes: list[VoxelVolume],
    face_uv_bounds: tuple[float, float, float, float] | None = None,
    joint_keep_z: list[float] | None = None,
    joint_keep_x: list[float] | None = None,
    greedy: bool = True,
) -> MeshData:
    """Convert one or more VoxelVolumes into a culled, AO-shaded, AO-greedy-merged MeshData."""
    mesh = MeshData()

    def has_world_occ(wx: float, wy: float, wz: float, own_vol: VoxelVolume) -> bool:
        for vol in volumes:
            if vol is own_vol:
                continue
            if vol.world_to_idx(wx, wy, wz) in vol.cells:
                return True
        return False

    joint_zs = joint_keep_z or []
    joint_xs = joint_keep_x or []

    def is_near_joint(xm: float, zm: float, tag: str) -> bool:
        if tag in ("torso", "leg_R", "leg_L"):
            for jz in joint_zs:
                if abs(zm - jz) < 0.032:
                    return True
        if tag in ("arm_R", "arm_L"):
            axm = abs(xm)
            for jx in joint_xs:
                if abs(axm - jx) < 0.056:
                    return True
        return False

    for vol in volumes:
        cells = vol.cells
        v = vol.vox
        ox, oy, oz = vol.origin

        def occ(ix: int, iy: int, iz: int) -> bool:
            if (ix, iy, iz) in cells:
                return True
            if len(volumes) > 1:
                return has_world_occ(ox + (ix + 0.5) * v, oy + (iy + 0.5) * v, oz + (iz + 0.5) * v, vol)
            return False

        for fname, (nx, ny, nz), (ux, uy, uz), (vx_, vy_, vz_), corners in FACES:
            d_shade = DIR_SHADE[fname]
            slices: dict[int, dict[tuple[int, int], tuple]] = defaultdict(dict)

            p_ax = 0 if nx else (1 if ny else 2)
            u_ax = 0 if ux else (1 if uy else 2)
            v_ax = 0 if vx_ else (1 if vy_ else 2)
            u_sgn = ux or uy or uz
            v_sgn = vx_ or vy_ or vz_

            for (ix, iy, iz), (slot, shade, tag) in cells.items():
                nb = cells.get((ix + nx, iy + ny, iz + nz))
                if nb is not None:
                    if WELD_GROUPS.get(tag, tag) == WELD_GROUPS.get(nb[2], nb[2]):
                        continue

                eff_slot = "skin" if (slot == "face" and fname != "+Y") else slot

                aos = []
                for du, dv in CORNER_UV_SIGNS:
                    s1 = 1 if occ(ix + nx + ux * du, iy + ny + uy * du, iz + nz + uz * du) else 0
                    s2 = 1 if occ(ix + nx + vx_ * dv, iy + ny + vy_ * dv, iz + nz + vz_ * dv) else 0
                    c1 = 1 if occ(ix + nx + ux * du + vx_ * dv, iy + ny + uy * du + vy_ * dv, iz + nz + uz * du + vz_ * dv) else 0
                    occ1 = 3 if (s1 and s2) else (s1 + s2 + c1)
                    ao = AO_CURVE[occ1]

                    # Subtle 2-step cavity AO
                    if occ(ix + 2 * nx + ux * du + vx_ * dv, iy + 2 * ny + uy * du + vy_ * dv, iz + 2 * nz + uz * du + vz_ * dv):
                        ao *= 0.94
                    s2a = occ(ix + nx + 2 * ux * du, iy + ny + 2 * uy * du, iz + nz + 2 * uz * du)
                    s2b = occ(ix + nx + 2 * vx_ * dv, iy + ny + 2 * vy_ * dv, iz + nz + 2 * vz_ * dv)
                    if s2a and s2b:
                        ao *= 0.93
                    elif s2a or s2b:
                        ao *= 0.97

                    if eff_slot == "face":
                        ao = 0.62 + 0.38 * ao

                    q_sh = round((ao * d_shade * shade) * 40.0) / 40.0
                    aos.append(q_sh)

                ao_t = (aos[0], aos[1], aos[2], aos[3])
                xm = ox + (ix + 0.5) * v
                zm = oz + (iz + 0.5) * v
                keep_joint = is_near_joint(xm, zm, tag)
                if not greedy or keep_joint or tag in ("hand_R", "hand_L"):
                    merge_mode = 0
                elif ao_t[0] == ao_t[1] == ao_t[2] == ao_t[3]:
                    merge_mode = 3
                elif ao_t[0] == ao_t[1] and ao_t[3] == ao_t[2]:
                    merge_mode = 1
                elif ao_t[0] == ao_t[3] and ao_t[1] == ao_t[2]:
                    merge_mode = 2
                else:
                    merge_mode = 0

                coord = (ix, iy, iz)
                p = coord[p_ax]
                u = coord[u_ax] * u_sgn
                vv = coord[v_ax] * v_sgn
                slices[p][(u, vv)] = (ix, iy, iz, eff_slot, tag, ao_t, merge_mode)

            for p, grid in slices.items():
                visited = set()
                for (u0, v0) in sorted(grid.keys()):
                    if (u0, v0) in visited:
                        continue
                    ix0, iy0, iz0, eff_slot, tag, ao_t, merge_mode = grid[(u0, v0)]
                    w = 1
                    h = 1
                    if merge_mode in (1, 3):
                        key_match = (eff_slot, tag, ao_t, merge_mode)
                        while (u0 + w, v0) in grid and (u0 + w, v0) not in visited:
                            g = grid[(u0 + w, v0)]
                            if (g[3], g[4], g[5], g[6]) == key_match:
                                w += 1
                            else:
                                break
                    if merge_mode in (2, 3):
                        key_match = (eff_slot, tag, ao_t, merge_mode)
                        ok = True
                        while ok:
                            for du in range(w):
                                k2 = (u0 + du, v0 + h)
                                if k2 not in grid or k2 in visited:
                                    ok = False
                                    break
                                g = grid[k2]
                                if (g[3], g[4], g[5], g[6]) != key_match:
                                    ok = False
                                    break
                            if ok:
                                h += 1
                    for du in range(w):
                        for dv in range(h):
                            visited.add((u0 + du, v0 + dv))

                    c0 = corners[0]
                    pts_grid = (
                        (ix0 + c0[0], iy0 + c0[1], iz0 + c0[2]),
                        (ix0 + c0[0] + ux * w, iy0 + c0[1] + uy * w, iz0 + c0[2] + uz * w),
                        (ix0 + c0[0] + ux * w + vx_ * h, iy0 + c0[1] + uy * w + vy_ * h, iz0 + c0[2] + uz * w + vz_ * h),
                        (ix0 + c0[0] + vx_ * h, iy0 + c0[1] + vy_ * h, iz0 + c0[2] + vz_ * h),
                    )
                    base_idx = len(mesh.positions)
                    for ci, (gx, gy, gz) in enumerate(pts_grid):
                        wx = ox + gx * v
                        wy = oy + gy * v
                        wz = oz + gz * v
                        mesh.positions.append((wx, wy, wz))
                        mesh.normals.append((float(nx), float(ny), float(nz)))
                        if eff_slot == "face" and face_uv_bounds is not None:
                            fx0, fx1, fz0, fz1 = face_uv_bounds
                            uu = max(0.0, min(1.0, (fx1 - wx) / max(1e-6, fx1 - fx0)))
                            vv_uv = max(0.0, min(1.0, (wz - fz0) / max(1e-6, fz1 - fz0)))
                            mesh.uvs.append((uu, vv_uv))
                        else:
                            mesh.uvs.append((0.0, 0.0))
                        mesh.colors.append(max(0.32, min(1.0, ao_t[ci])))
                        mesh.tags.append(tag)

                    if ao_t[0] + ao_t[2] >= ao_t[1] + ao_t[3]:
                        mesh.triangles.append((base_idx, base_idx + 1, base_idx + 2))
                        mesh.triangles.append((base_idx, base_idx + 2, base_idx + 3))
                    else:
                        mesh.triangles.append((base_idx, base_idx + 1, base_idx + 3))
                        mesh.triangles.append((base_idx + 1, base_idx + 2, base_idx + 3))
                    mesh.tri_slots.append(eff_slot)
                    mesh.tri_slots.append(eff_slot)

    return mesh


def compute_bone_weights(
    mesh: MeshData,
    prop_name: str,
) -> dict[str, list[tuple[int, float]]]:
    """Compute smooth, hole-free T-pose joint weights onto crew_rig v2 (32 bones)."""
    from proportions import PROPORTIONS
    P = PROPORTIONS[prop_name]

    ankle = P["ankle"]
    knee = P["knee"]
    hip = P["hip"]
    spine = P["spine"]
    chest = P["chest"]
    shoulder = P["shoulder"]
    neck = P["neck"]
    head = P["head"]

    ax = P["arm_x"]
    elbow_x = ax + P["upper_arm_len"]
    wrist_x = elbow_x + P["forearm_len"]
    ls = P["limb_scale"]

    groups: dict[str, list[tuple[int, float]]] = defaultdict(list)

    def add_w(vi: int, wmap: dict[str, float]):
        tot = sum(w for w in wmap.values() if w > 1e-4)
        if tot <= 1e-6:
            groups["pelvis"].append((vi, 1.0))
            return
        for bn, w in wmap.items():
            if w > 1e-4:
                groups[bn].append((vi, w / tot))

    for vi, ((x, y, z), tag) in enumerate(zip(mesh.positions, mesh.tags)):
        if tag in ("head", "hair"):
            add_w(vi, {"head": 1.0})
        elif tag == "hair_tail":
            t1 = smoothstep(head + P["head_h"] * 0.40, head + P["head_h"] * 0.08, z)
            t2 = smoothstep(head + P["head_h"] * 0.12, head - 0.04, z)
            w_h2 = 0.72 * t2
            w_h1 = max(0.0, 0.80 * t1 - w_h2 * 0.5)
            w_head = max(0.18, 1.0 - w_h1 - w_h2)
            add_w(vi, {"head": w_head, "hair.1": w_h1, "hair.2": w_h2})
        elif tag == "neck":
            t_head = smoothstep(head - 0.025, head + 0.015, z)
            t_chest = smoothstep(neck + 0.025, neck - 0.020, z)
            w_neck = max(0.0, 1.0 - t_head - t_chest)
            add_w(vi, {"head": t_head, "neck": w_neck, "chest": t_chest})
        elif tag in ("torso", "torso_detail"):
            if z < spine:
                t = smoothstep(spine - 0.040, spine + 0.040, z)
                add_w(vi, {"pelvis": 1.0 - t, "spine": t})
            elif z < chest:
                t_lo = smoothstep(spine + 0.040, spine - 0.040, z)
                t_hi = smoothstep(chest - 0.042, chest + 0.042, z)
                w_sp = max(0.0, 1.0 - t_lo - t_hi)
                add_w(vi, {"pelvis": t_lo, "spine": w_sp, "chest": t_hi})
            else:
                t_lo = smoothstep(chest + 0.042, chest - 0.042, z)
                t_nk = smoothstep(neck - 0.018, neck + 0.025, z) if abs(x) < 0.075 else 0.0
                # Outer shoulder corner smoothly follows shoulder.*
                t_sh = 0.0
                side = "R" if x >= 0 else "L"
                if abs(x) > ax - 0.055 and z > shoulder - 0.065:
                    t_sh = 0.45 * smoothstep(ax - 0.055, ax + 0.015, abs(x))
                w_ch = max(0.0, 1.0 - t_lo - t_nk - t_sh)
                add_w(vi, {"spine": t_lo, "chest": w_ch, "neck": t_nk, f"shoulder.{side}": t_sh})
        elif tag in ("leg_R", "leg_L"):
            side = "R" if tag.endswith("R") else "L"
            if z > hip - 0.048:
                t_pelv = smoothstep(hip - 0.048, hip + 0.042, z)
                add_w(vi, {"pelvis": t_pelv, f"thigh.{side}": 1.0 - t_pelv})
            elif z > knee - 0.045:
                t_shin = smoothstep(knee + 0.045, knee - 0.045, z)
                add_w(vi, {f"thigh.{side}": 1.0 - t_shin, f"shin.{side}": t_shin})
            elif z > ankle - 0.032:
                t_foot = smoothstep(ankle + 0.032, ankle - 0.028, z)
                add_w(vi, {f"shin.{side}": 1.0 - t_foot, f"foot.{side}": t_foot})
            else:
                t_toe = smoothstep(0.082, 0.112, y)
                add_w(vi, {f"foot.{side}": 1.0 - t_toe, f"toe.{side}": t_toe})
        elif tag in ("arm_R", "arm_L"):
            side = "R" if tag.endswith("R") else "L"
            ax_d = abs(x)
            if ax_d < ax + 0.062:
                # Wide smooth T-pose shoulder joint transition (zero crack/pinch when arms lower!)
                t_ua = smoothstep(ax - 0.045, ax + 0.058, ax_d)
                t_ch = smoothstep(ax - 0.005, ax - 0.065, ax_d)
                w_sh = max(0.0, 1.0 - t_ua - t_ch)
                add_w(vi, {"chest": t_ch, f"shoulder.{side}": w_sh, f"upper_arm.{side}": t_ua})
            elif ax_d < elbow_x + 0.048:
                t_fa = smoothstep(elbow_x - 0.048, elbow_x + 0.048, ax_d)
                add_w(vi, {f"upper_arm.{side}": 1.0 - t_fa, f"forearm.{side}": t_fa})
            else:
                t_h = smoothstep(wrist_x - 0.028, wrist_x + 0.022, ax_d)
                add_w(vi, {f"forearm.{side}": 1.0 - t_h, f"hand.{side}": t_h})
        elif tag in ("hand_R", "hand_L"):
            side = "R" if tag.endswith("R") else "L"
            ax_d = abs(x)
            dx_w = ax_d - wrist_x
            # T-pose hand: wrist -> palm -> thumb (+Y forward) / index (+Y forward) / fingers (-Y back)
            if y > 0.034 * ls and dx_w < 0.088 * ls:
                t_th = smoothstep(0.030 * ls, 0.046 * ls, y)
                add_w(vi, {f"hand.{side}": 1.0 - t_th, f"thumb.{side}": t_th})
            elif dx_w > 0.068 * ls:
                t_fg = smoothstep(0.062 * ls, 0.086 * ls, dx_w)
                if y > 0.016 * ls:
                    add_w(vi, {f"hand.{side}": 1.0 - t_fg, f"index.{side}": t_fg})
                else:
                    add_w(vi, {f"hand.{side}": 1.0 - t_fg, f"fingers.{side}": t_fg})
            else:
                t_fa = smoothstep(0.014, -0.018, dx_w)
                add_w(vi, {f"hand.{side}": 1.0 - t_fa, f"forearm.{side}": t_fa})
        else:
            add_w(vi, {"pelvis": 1.0})

    return groups
