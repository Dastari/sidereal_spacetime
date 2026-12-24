/** Crystals that grow on the wings of a ship: the shape language of the Synod. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2 } from "./layers";
import {
  type BuiltStructure,
  type StructureInput,
  type StructureVolume,
} from "./input";
import { Pen, frameOf, lengthOf, octagon } from "./pen";
import { holds } from "./outline";

/** Metres from one to the next, and from the edge of the wing. */
const STEP = 1.45,
  INSET = 0.8;
/** Along the free edge of a wing, where nothing is mounted. */
export function crystals(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline } = volume,
    n = outline.length,
    top = volume.z[1],
    taken = input.mounts.filter(({ on }) => on === "roof"),
    places: Pt2[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % n]!,
      frame = frameOf(a, b),
      length = lengthOf(a, b);
    // Not against the hull, and not over the drives.
    if (Math.sin(frame.turn) < -0.5) return;
    const beside = toPlan(frame, (length * TEXELS) / 2, -4);
    if (input.volumes.some((v) => v !== volume && holds(v.outline, ...beside)))
      return;
    for (let u = 0.1; u < length; u += 0.2) {
      const p = toPlan(frame, u * TEXELS, INSET * TEXELS);
      if (
        !holds(outline, ...p) ||
        places.some((q) => lengthOf(p, q) < STEP) ||
        input.volumes.some(
          (v) =>
            v !== volume &&
            v.z[1] > top &&
            ([-0.6, 0.6] as const).some(
              (d) =>
                holds(v.outline, p[0] + d, p[1]) ||
                holds(v.outline, p[0], p[1] + d),
            ),
        ) ||
        taken.some(
          ({ at: [x, y], cells: [w, d] }) =>
            p[0] > x - 0.5 &&
            p[0] < x + w + 0.5 &&
            p[1] > y - 0.5 &&
            p[1] < y + d + 0.5,
        )
      )
        continue;
      places.push(p);
    }
  });
  places.forEach(([x, y], k) => {
    const grow = (part: string) => hash01(input.id, volume.id, k, part),
      pen = new Pen(out, "outside", { x, y, turn: grow("turn") * Math.PI }),
      /** One shard: two pointed blades through each other. */
      shard = (u: number, v: number, r: number, foot: number, h: number) => {
        const blade = (m: number, wide: number, up: number): Pt2[] => [
          [m - wide * 0.8, foot],
          [m + wide * 0.8, foot],
          [m + wide, foot + up * 0.3],
          [m + wide * 0.72, foot + up * 0.76],
          [m, foot + up],
          [m - wide * 0.72, foot + up * 0.76],
          [m - wide, foot + up * 0.3],
        ];
        pen.prism(
          "crystal.shard",
          "light",
          "emit_a",
          "across",
          blade(u, r, h),
          [v - r * 0.6, v + r * 0.6],
        );
        pen.prism(
          "crystal.shard",
          "light",
          "emit_a",
          "along",
          blade(v, r, h * 0.93),
          [u - r * 0.6, u + r * 0.6],
          { glow: false },
        );
      };
    // A golden ring on a dark foot holds it.
    pen.prism(
      "crystal.foot",
      "service",
      "secondary",
      "up",
      octagon([-7, 7], [-7, 7], 4),
      [top, top + 2],
      { skip: "<", soft: [0.9, 0.9], skin: "plain" },
    );
    pen.prism(
      "crystal.ring",
      "service",
      "accent",
      "up",
      octagon([-5, 5], [-5, 5], 3),
      [top + 1, top + 4.3],
      { skip: "<", soft: [0.8, 0.9], skin: "plain" },
    );
    const h = 17 + Math.round(grow("high") * 8);
    shard(0, 0, 2.7, top + 3, h);
    shard(3.4, 2.2, 1.5, top + 3, h * 0.5);
    shard(-2.6, -3.1, 1.3, top + 3, h * 0.38);
  });
}
