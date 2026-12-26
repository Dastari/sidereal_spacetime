import type { Field } from "./net";
import { clamp, hash3, noise3, smooth } from "@sidereal/sim/rock-noise";
import type { PlanMap } from "./plan";

/** From this radius on a rock is a landscape: a ship beside it must see how large it is. */
export const LARGE_M = 30;

/**
 * What lies on a large rock at the scale of a ship: craters, ridges, ledges, loose boulders and one clear
 * broken face. All of it stays away from the plane of the ships, where the outline is that of the cells.
 */
export function landscapeOf(
  seed: number,
  R: number,
  up: number,
  outline: PlanMap,
  /** The body without all this. */
  plain: Field,
) {
  const of = (i: number, k: number) => hash3(seed + 60, i, k, 0),
    /** The skin above a place, or below 0 where there is none. */
    topAt = (x: number, z: number) => {
      let y = up * 1.2;
      while (y > 0 && plain(x, y, z) < 0) y -= 0.5;
      return y;
    };
  // The broken face: from the edge of the rock a flat slope to near its top.
  const turn = of(0, 0) * 6.283,
    [cs, sn] = [Math.cos(turn), Math.sin(turn)];
  let edge = R;
  while (edge > 0.3 * R && outline(cs * edge, sn * edge) < 0) edge -= 1;
  const rise = 0.86 * up - 3,
    back = 0.55 * edge,
    long = Math.hypot(rise, back),
    [out, high] = [rise / long, back / long],
    faceFar = out * edge * 0.96 + high * 3;
  const face = (x: number, y: number, z: number) =>
    faceFar - out * (cs * x + sn * z) - high * y;
  const craters = Array.from(
    { length: 4 + Math.floor(4 * of(1, 0)) },
    (_, i) => {
      const a = of(i, 1) * 6.283,
        d = 0.68 * R * Math.sqrt(of(i, 2)),
        [x, z] = [Math.cos(a) * d, Math.sin(a) * d];
      return {
        x,
        y: topAt(x, z),
        z,
        r: R * (0.05 + 0.13 * of(i, 3) ** 2) + 1.5,
      };
    },
  ).filter(({ y }) => y > 6);
  const boulders = Array.from(
    { length: Math.round(clamp(R * 0.34, 12, 34)) },
    (_, i) => {
      const a = of(i, 4) * 6.283,
        d = 0.8 * R * Math.sqrt(of(i, 5)),
        [x, z] = [Math.cos(a) * d, Math.sin(a) * d],
        r = 1.7 + 4.2 * of(i, 6) ** 2.4;
      return {
        ...{ x, y: topAt(x, z) + 0.25 * r, z, r },
        sides: Array.from({ length: 7 }, (_, k) => {
          const t = of(i, 10 + k) * 6.283,
            h = 2 * of(i, 20 + k) - 0.8,
            f = Math.sqrt(Math.max(0, 1 - Math.min(1, h * h)));
          return [
            Math.cos(t) * f,
            Math.min(1, h),
            Math.sin(t) * f,
            0.62 + 0.3 * of(i, 30 + k),
          ] as const;
        }),
      };
    },
  ).filter(({ y }) => y > 6);
  const tilt = 0.5 * (of(2, 0) - 0.5),
    tilt2 = 0.5 * (of(3, 0) - 0.5);
  return {
    /** 0 to 1: how much of the paler, freshly broken stone lies open. */
    fresh: (x: number, y: number, z: number) =>
      smooth(1.6, 0.2, Math.abs(face(x, y, z))) * smooth(3, 7, y),
    body(x: number, y: number, z: number, v: number) {
      if (v < -9) return v;
      const free = smooth(2, 9, Math.abs(y));
      if (!free) return v;
      const ridge =
          1 -
          Math.min(
            1,
            3.2 * Math.abs(noise3(seed + 61, x / 27, y / 27, z / 27)),
          ),
        // Layers that broke off one after the other, here and there.
        layer =
          (y + tilt * x + tilt2 * z) / 7.5 +
          0.5 * noise3(seed + 62, x / 24, y / 24, z / 24),
        step = layer - Math.floor(layer),
        patch = smooth(-0.15, 0.25, noise3(seed + 63, x / 46, y / 46, z / 46));
      let to =
        v +
        2.6 * ridge * ridge -
        0.9 +
        patch * 2.6 * (smooth(0.35, 0.6, step) - step) +
        0.5 * noise3(seed + 64, x / 6, y / 6, z / 6);
      for (const { x: cx, y: cy, z: cz, r } of craters) {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
        if (d2 > 2.6 * r * r) continue;
        const d =
          Math.sqrt(d2) / r +
          0.3 * noise3(seed + 65, (1.6 * x) / r, (1.6 * y) / r, (1.6 * z) / r);
        to +=
          r *
          (0.12 * Math.exp(-(((d - 1.02) / 0.2) ** 2)) -
            0.42 * Math.max(0, 1 - d * d));
      }
      // The face is cut last, so that it is clean, with edges of the layers in it.
      const flat =
        face(x, y, z) +
        0.8 * (step - 0.5) +
        0.35 * noise3(seed + 66, x / 4, y / 4, z / 4);
      to = Math.min(to, flat);
      to = v + (to - v) * free;
      for (const b of boulders) {
        const [dx, dy, dz] = [x - b.x, y - b.y, z - b.z];
        if (dx * dx + dy * dy + dz * dz > 4 * b.r * b.r) continue;
        let inside = b.r;
        for (const [nx, ny, nz, far] of b.sides)
          inside = Math.min(inside, far * b.r - nx * dx - ny * dy - nz * dz);
        inside = Math.min(inside, 1.05 * b.r - Math.hypot(dx, dy, dz));
        to = Math.max(to, inside);
      }
      return to;
    },
  };
}
