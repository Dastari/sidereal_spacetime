/** Name, number and emblem of a ship on structure built from layers (issue #509). */
import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import { layerHolds, TEXELS } from "@sidereal/sim/structure/layers";
import type { BuiltStructure } from "@sidereal/sim/structure/build";

/** The name of a ship stands on the boards made for it, its number and its emblem on
 * the quiet field of the roof, the bow upwards. */
export function structureDecals({
  signs,
  names,
  layers,
}: Pick<BuiltStructure, "signs" | "names" | "layers">): DecalPlacement[] {
  const out: DecalPlacement[] = [];
  for (const {
    what,
    at: [x, y],
    z,
    turn,
    w,
    h,
    light,
    accent,
    flat,
    always,
  } of names) {
    // Seen from outside a side runs from left to right, counter-clockwise.
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    // A gun hoist replaces the painted plate after the hull is laid out.
    // Only draw words that still have their whole board at the printed depth.
    if (
      what === "slogan" &&
      !layers.some(({ frame, axis, skin, box, from, proud }) => {
        if (skin !== "sign" || !box || axis !== "across" || frame.turn !== turn)
          return false;
        const dx = (x - frame.x) * TEXELS,
          dy = (y - frame.y) * TEXELS;
        const along = c * dx + s * dy,
          across = c * dy - s * dx;
        return (
          Math.abs(across - from - (proud?.[0] ?? 0)) < 0.01 &&
          along - (w * TEXELS) / 2 >= box[0] &&
          along + (w * TEXELS) / 2 <= box[2] &&
          (z - h / 2) * TEXELS >= box[1] &&
          (z + h / 2) * TEXELS <= box[3]
        );
      })
    )
      continue;
    // A solar wing or landing pylon can stand in front of an intact board.
    // Probe the centre and sides of each line 10 cm out from the paint.
    // Use the same last-layer-wins rule as the structure sampler.
    if (what === "slogan") {
      let covered = false;
      scan: for (const u of [-w / 3, 0, w / 3]) {
        const px = (x + c * u + s * 0.1) * TEXELS,
          py = (y + s * u - c * 0.1) * TEXELS;
        for (const v of [-h / 4, 0, h / 4]) {
          const pz = (z + v) * TEXELS;
          for (let i = layers.length - 1; i >= 0; i--) {
            const l = layers[i];
            if (l.role === "paint" || !layerHolds(l, px, py, pz)) continue;
            if (l.role === "void") break;
            covered = true;
            break scan;
          }
        }
      }
      if (covered) continue;
    }
    out.push({
      kind: what,
      view: flat && !always ? "flight" : "both",
      ...(light && { light }),
      ...(accent && { accent }),
      normal: flat ? [0, 0, 1] : [s, -c, 0],
      corners: (
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const
      ).map(([u, v]) => [
        x + (c * u * w) / 2 + (flat ? (-s * v * h) / 2 : s * 0.004),
        y + (s * u * w) / 2 + (flat ? (c * v * h) / 2 : -c * 0.004),
        z + (flat ? 0.004 : (v * h) / 2),
      ]) as DecalPlacement["corners"],
    });
  }
  for (const {
    at: [x, y],
    z,
    w,
    d,
  } of signs) {
    const size = Math.min(2.6, d * 0.5, w * 0.58),
      flat = (
        kind: DecalPlacement["kind"],
        up: number,
        wide: number,
        high: number,
      ): DecalPlacement => ({
        kind,
        view: "flight",
        normal: [0, 0, 1],
        corners: (
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ] as const
        ).map(([u, v]) => [
          x + up + (v * high) / 2,
          y - (u * wide) / 2,
          z + 0.004,
        ]) as DecalPlacement["corners"],
      });
    out.push(
      flat("emblem", size * 0.22, size, size),
      flat("number", -size * 0.52, size * 0.9, size * 0.27),
    );
  }
  return out;
}
