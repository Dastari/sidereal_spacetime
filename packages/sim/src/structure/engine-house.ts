/** Armour round a single engine at the stern: without it a small engine sits on a
 * bare wall. The engine itself, its mount and its way out stay as they are. */
import { type Range, type StructureInput } from "./input";
import { type StructureSlot } from "./layers";
import { type Look, type Pen, octagon } from "./pen";

const HEAVY: [number, number] = [0.95, 0.95];
/** Free wall that the house needs on each side of the engine, texels. */
export const HOUSE_NEEDS = 20;

/** `u`, `z`: the tiles of the mount. `walls`: how far the free wall reaches. */
export function engineHouse(
  pen: Pen,
  [a, b]: Range,
  [z0, z1]: Range,
  walls: Range,
  { works, crystals }: Pick<StructureInput, "works" | "crystals">,
  /** Where walls are cut while walking. */
  cut: number,
  own: number,
) {
  const clean = works === "clean",
    heavy = works === "heavy",
    chamfer = clean ? 5 : 2.5,
    main: StructureSlot = heavy ? "secondary" : "primary",
    trim: StructureSlot = heavy ? "primary" : "secondary",
    /** A block from the hull out to a depth, square to the stern. */
    block = (
      part: string,
      slot: StructureSlot,
      u: Range,
      v: Range,
      out: number,
      look: Look & { cut?: number } = {},
    ) => {
      // Where walls are cut, the lid of the lamp lies a hair under the block round it.
      const top = Math.min(v[1], cut - (slot === "accent" ? 0.4 : 0));
      if (top - v[0] < 1) return;
      pen.box(
        part,
        part === "hull.plate" ? "plate" : "service",
        slot,
        "across",
        u,
        [-out - own * 0.3, 0],
        [v[0], top],
        {
          skip: ">",
          soft: HEAVY,
          ...(look.skin && { box: [u[0], v[0], u[1], v[1]] as const }),
          ...look,
        },
      );
    },
    light = (slot: "emit_a" | "emit_b", u: Range, v: Range, out: number) => {
      if (v[1] > cut) return;
      const at = out + own * 0.3;
      pen.box("hull.line", "light", slot, "across", u, [-at - 0.4, -at], v, {
        skip: ">",
      });
    };
  // Four heavy blocks, each at its own depth; the cheeks stand out the most.
  block("hull.plate", trim, [a - 11, b + 11], [z1 + 1.2, z1 + 8], 21, {
    cut: chamfer,
    skin: "rail",
  });
  block("hull.plate", trim, [a - 11, b + 11], [z0 - 9, z0 - 1.2], 20, {
    cut: chamfer,
    skin: "rail",
  });
  for (const side of [-1, 1] as const) {
    const at = (near: number, far: number): Range =>
      side < 0 ? [a - far, a - near] : [b + near, b + far];
    block("hull.plate", main, at(1.2, 12), [z0 - 5, z1 + 4.4], 25, {
      cut: chamfer,
      skin: "panel",
    });
    // A step down to the wall beside it, as far as there is wall.
    const room = side < 0 ? a - walls[0] : walls[1] - b,
      end = Math.min(room - 3.4, 20);
    if (end > 13)
      block("hull.pod", trim, at(11, end), [z0 - 1, z1 + 0.6], 17, {
        cut: 2,
        skin: "louvre",
      });
    // The glow of the engine on the inside of the cheek.
    light("emit_a", at(0.2, 1.1), [z0 + 1, z1 - 1], 13);
    if (clean) {
      // One long lamp in a smooth cover, with a rim of gold or crystal.
      block("hull.pod", "accent", at(3.4, 9.8), [z0 + 0.6, z1 - 1.2], 26.2, {
        cut: 3,
      });
      light("emit_a", at(5.6, 7.6), [z0 + 3, z1 - 3.6], 26.2);
    } else {
      // Ribs that give off heat.
      const n = heavy ? 3 : 4,
        step = (z1 - z0 + 4) / n;
      for (let k = 0; k < n; k++)
        block(
          "hull.pod",
          heavy ? "accent" : "metal",
          at(2.4, 10.8),
          [
            z0 - 3 + k * step,
            z0 - 3 + k * step + (heavy ? step * 0.62 : step * 0.45),
          ],
          27,
        );
    }
  }
  // Pipes from the engine up over the lintel, and a lamp between them.
  const m = (a + b) / 2;
  if (z1 + 12 < cut) {
    for (const [c, r] of [
      [m - 5, 1.7],
      [m + 5, 1.7],
    ] as const)
      pen.prism(
        "hull.pipe",
        "service",
        crystals ? "accent" : "metal",
        "up",
        octagon([c - r, c + r], [-15 - r, -15 + r], r * 0.6),
        [z1 + 7, z1 + 13],
        { skip: "<" },
      );
    light(
      // One colour round a clean engine; miners like their green signal.
      clean ? "emit_a" : "emit_b",
      [m - 7, m + 7],
      [z1 + 3.6, z1 + 5.2],
      21,
    );
  }
}
