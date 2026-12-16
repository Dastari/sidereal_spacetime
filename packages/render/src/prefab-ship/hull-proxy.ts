import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_KIT_SLOTS } from "@sidereal/content/ship-kit";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { rasterOutline } from "@sidereal/sim/ship-dresser";
import { meshBoxes, type TexelBox } from "./box-mesher";

/** The first sight of a distant ship must not download its native model.
 * Use only the public volume and exterior mount plan. Colour by vertex so
 * wings, roof bands and mounting pads all share a single instanced draw. */
export function proxySurface(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const volumes = doc.volumes.map(volumeGeometry);
  const boxes: TexelBox[] = [];
  const slot = (key: (typeof SHIP_KIT_SLOTS)[number]) =>
    SHIP_KIT_SLOTS.indexOf(key);
  for (const { outline, volume, z, bounds } of volumes) {
    if (!outline) continue;
    const panels = rasterOutline(
      outline,
      z,
      () => (volume.kind === "plate" ? "secondary" : "primary"),
      64,
    );
    if (volume.kind === "plate") {
      boxes.push(...panels);
      continue;
    }
    const centre = (bounds[1] + bounds[3]) * 8;
    const half = Math.min(16, Math.round((bounds[3] - bounds[1]) * 2));
    for (const [x, y, a, X, Y, b, paint] of panels) {
      let start = y;
      for (const end of [
        Math.min(Y, centre - half),
        Math.min(Y, centre + half),
        Y,
      ]) {
        if (end <= start) continue;
        boxes.push([
          x,
          start,
          a,
          X,
          end,
          b,
          start >= centre - half && start < centre + half
            ? slot("trim")
            : paint,
        ]);
        start = end;
      }
    }
  }
  if (!boxes.length) return;
  for (const mount of doc.mounts) {
    if (mount.attach !== "face" && mount.attach !== "top") continue;
    const spec = catalog.get(mount.component);
    if (!spec) continue;
    const { rect, z } = placeMount(mount, spec, volumes, doc);
    const [x, y, X, Y] = rect.map((v) => Math.round(16 * v));
    if (X <= x || Y <= y || z[1] <= z[0]) continue;
    boxes.push([
      x,
      y,
      z[0],
      X,
      Y,
      z[1],
      slot(mount.attach === "face" ? "trim" : "dark"),
    ]);
    const inset = Math.floor(Math.min(X - x, Y - y) / 4);
    if (inset)
      boxes.push([
        x + inset,
        y + inset,
        z[1],
        X - inset,
        Y - inset,
        z[1] + 1,
        slot(mount.attach === "face" ? "accent" : "metal"),
      ]);
  }
  const slots = meshBoxes(boxes, { chamfer: 0, inflation: [] }).slots;
  const vertices = slots.reduce((n, s) => n + s.positions.length / 3, 0);
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    colors = new Float32Array(vertices * 4),
    indices = new Uint32Array(slots.reduce((n, s) => n + s.indices.length, 0));
  const palette = SHIP_THEMES[doc.theme].slots;
  let base = 0,
    offset = 0;
  for (const s of slots) {
    const paint = palette[SHIP_KIT_SLOTS[s.slot]].colour;
    positions.set(s.positions, base * 3);
    normals.set(s.normals, base * 3);
    for (let i = 0; i < s.positions.length; i += 3) {
      const c =
        s.normals[i + 2] === 0 && s.slot === slot("primary")
          ? palette.trim.colour
          : paint;
      colors.set(c, base * 4);
      colors[base * 4 + 3] = 1;
      base++;
    }
    const start = base - s.positions.length / 3;
    for (const index of s.indices) indices[offset++] = start + index;
  }
  return { positions, normals, colors, indices };
}
