/** The bite of a raider: teeth and red light where two sides of its hull face each
 * other, and heavy horns before them. */
import { TEXELS, type Pt2 } from "./layers";
import {
  type BuiltStructure,
  type Range,
  type StructureInput,
  type StructureVolume,
} from "./input";
import { holds, insetOutline } from "./outline";
import { Pen, frameOf, lengthOf, pointAt } from "./pen";

const HEAVY: [number, number] = [0.9, 0.95];
/** How far a mouth opens at most, metres. */
const WIDE = 12;

/** Distance from a place to the nearest side of a hull in one direction. */
function ahead(volumes: readonly StructureVolume[], [x, y]: Pt2, [c, s]: Pt2) {
  let near = Infinity;
  for (const { outline } of volumes)
    outline.forEach(([a, b], i) => {
      const [p, q] = outline[(i + 1) % outline.length]!,
        [dx, dy] = [p - a, q - b],
        det = dx * s - dy * c;
      if (Math.abs(det) < 1e-9) return;
      const t = (dx * (b - y) - dy * (a - x)) / det,
        k = (c * (b - y) - s * (a - x)) / det;
      if (t > 0.05 && k >= 0 && k <= 1) near = Math.min(near, t);
    });
  return near;
}
/** A horn: it stands before the hull. */
export const isHorn = (
  input: StructureInput,
  { rooms, outline, z }: StructureVolume,
) =>
  !!input.patched &&
  !rooms &&
  z[1] - z[0] < 28 &&
  Math.min(...outline.map((p) => p[0])) >
    0.7 *
      Math.max(
        ...input.volumes
          .filter((v) => v.rooms)
          .flatMap((v) => v.outline.map((p) => p[0])),
      );
/** How much heavier a horn is than its volume, texels. */
export const HORN = 9;

/** The emblem on the plate over a horn, as large as the plate allows. */
function skull(out: BuiltStructure, texels: readonly Pt2[], z: number) {
  const plate = texels.map(([x, y]): Pt2 => [x / TEXELS, y / TEXELS]),
    xs = plate.map((p) => p[0]),
    ys = plate.map((p) => p[1]),
    slab = insetOutline(plate, 1.5).map((loop) =>
      loop.map(([x, y]): Pt2 => [x / TEXELS, y / TEXELS]),
    ),
    fits = (x: number, y: number, r: number) =>
      [-r, r].every((u) =>
        [-r, r].every((v) => slab.some((loop) => holds(loop, x + u, y + v))),
      );
  for (let size = 2.4; size > 0.7; size -= 0.1)
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.125)
      for (let y = Math.min(...ys); y < Math.max(...ys); y += 0.125)
        if (fits(x, y, size / 2)) {
          out.names.push({
            what: "emblem",
            flat: true,
            always: true,
            at: [x, y],
            turn: -Math.PI / 2,
            z: z / TEXELS,
            w: size * 0.92,
            h: size * 0.92,
          });
          return;
        }
}
export function jaws(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline, z } = volume,
    horn = isHorn(input, volume);
  if (horn) {
    const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
      x0 = Math.min(...outline.map((p) => p[0])),
      base = outline.filter((p) => p[0] < x0 + 0.01).map((p) => p[1]),
      m = base.reduce((sum, y) => sum + y, 0) / base.length,
      by = (k: number) =>
        outline.map(([x, y]): Pt2 => [
          (x0 + (x - x0) * k) * TEXELS,
          (m + (y - m) * k) * TEXELS,
        ]);
    // One thick slab over it and one under it, so that it is as heavy as the hull.
    pen.prism(
      "horn.plate",
      "plate",
      "secondary",
      "up",
      by(0.86),
      [z[1], z[1] + HORN],
      { skip: "<", soft: HEAVY, skin: "deck" },
    );
    pen.prism(
      "horn.plate",
      "plate",
      "primary",
      "up",
      by(0.8),
      [z[0] - 9, z[0]],
      { skip: ">", soft: HEAVY },
    );
    skull(out, by(0.86), z[1] + HORN);
  }
  if (!horn && !volume.rooms) return;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!,
      frame = frameOf(a, b),
      length = lengthOf(a, b) * TEXELS,
      // It looks to the right of a to b.
      look: Pt2 = [Math.sin(frame.turn), -Math.cos(frame.turn)];
    if (length < 28) return;
    const pen = new Pen(out, "outside", frame),
      // Heavy armour covers the foot of a tooth.
      foot = horn ? -1 : -11,
      [low, high] = horn ? [z[0] + 3, z[1] - 5] : [15, 29],
      busy = input.mounts
        .filter(({ on }) => on === "side")
        .map(({ at: [x, y], cells: [w] }): Range | undefined => {
          const [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)],
            u = (x - a[0]) * c + (y - a[1]) * s,
            off = (y - a[1]) * c - (x - a[0]) * s;
          return Math.abs(off) < 0.2
            ? [(u - w / 2) * TEXELS - 4, (u + w / 2) * TEXELS + 4]
            : undefined;
        })
        .filter((r) => !!r),
      step = 20,
      n = Math.floor((length - 10) / step);
    for (let k = 0; k < n; k++) {
      const u = (length - n * step) / 2 + k * step + step / 2,
        at = pointAt(frame, u, 0);
      if (busy.some(([p, q]) => u + 8 > p && u - 8 < q)) continue;
      const far = ahead(input.volumes, [at.x, at.y], look);
      if (far > WIDE || far < 4) continue;
      const long = k % 2 ? 15 : 21;
      pen.prism(
        "horn.tooth",
        "plate",
        "metal",
        "up",
        [
          [u - 8, foot],
          [u, foot - long],
          [u + 8, foot],
        ],
        [low + (k % 2 ? 2 : 0), high - (k % 2 ? 2 : 0)],
        { soft: HEAVY, shade: 2.2, skin: "plain" },
      );
      // The light hangs on the heavy armour. With the deck open the armour of the
      // hull is cut away, and the light with it.
      if (!horn && input.cut !== undefined) continue;
      pen.box(
        "horn.line",
        "light",
        "emit_b",
        "across",
        [u - 7, u + 7],
        [foot - 3.4, foot - 3],
        [high + 1.5, high + 3],
        { skip: ">" },
      );
    }
  });
}
