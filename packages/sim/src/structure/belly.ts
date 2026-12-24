/** The lower hull: what hangs under the deck. Side armour stands over it; below that
 * it steps in, with pipes, tanks, vents and thrusters, and ends in the dark. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type Pt2, type StructureSlot } from "./layers";
import { type Range } from "./input";
import { type Look, Pen, octagon } from "./pen";
import { type curveAt } from "./outline";

const HEAVY: [number, number] = [0.9, 0.95];
export function belly(
  pen: Pen,
  {
    length,
    ends,
    top,
    deep,
    seed,
    curve,
    own,
    dark,
  }: {
    length: number;
    ends: Range;
    /** Underside of the deck, and how far the hull hangs under it, texels. */
    top: number;
    deep: number;
    seed: string;
    curve: ReturnType<typeof curveAt>;
    own: number;
    dark: (u: number) => boolean;
  },
) {
  const low = top - Math.round(deep * 0.8),
    knee = top - Math.round(deep * 0.62),
    high = top - 4 - own - (curve ? 0.023 : 0),
    strip = (
      part: string,
      slot: StructureSlot,
      points: Pt2[],
      [u, v]: Range,
      look: Look = {},
    ) =>
      pen.strip(
        part,
        "plate",
        slot,
        points,
        [u, v],
        [u < 0.01 ? ends[0] : 0, v > length - 0.01 ? ends[1] : 0],
        { skin: "rail", hide: [0], ...look },
      ),
    /** From the inside at the bottom, round over the top. */
    flank = (out: number, u: Range, slot: StructureSlot, look: Look = {}) =>
      strip(
        "hull.flank",
        slot,
        [
          [14, low + own],
          [14, high],
          [out + 1.4, high],
          [out, high - 1.4],
          [out, knee],
          [out + 6, low + own],
        ],
        u,
        look,
      ),
    round = (r: number, across: number, up: number): Pt2[] =>
      octagon([across - r, across + r], [up - r, up + r], r);
  const whole: Range = [0, length];
  // A dark throat under the armour, with its pipes.
  strip(
    "hull.throat",
    "secondary",
    [
      [12, high - 1],
      [12, top + 0.5],
      [5, top + 0.5],
      [5, high - 1],
    ],
    whole,
    { skip: "<>" },
  );
  for (const [across, up, r, slot] of [
    [2.6, top - 1.7, 1.3, "metal"],
    [4.4, top - 2.9, 0.8, "accent"],
  ] as const)
    pen.strip(
      "hull.pipe",
      "service",
      slot,
      round(r, across, up - own),
      whole,
      ends,
      {},
    );
  // The keel, far inside and dark.
  strip(
    "hull.keel",
    "secondary",
    [
      [26, top - deep],
      [26, low + 1],
      [9, low + 1],
      [9, top - deep + 3],
      [12, top - deep],
    ],
    whole,
    { skip: "<>" },
  );
  if (curve) {
    flank(
      -5.5,
      [curve.first ? 0.3 : 0, length - (curve.last ? 0.3 : 0)],
      "primary",
      {
        skip: `${curve.first ? "" : "<"}${curve.last ? "" : ">"}`,
      },
    );
    return;
  }
  const n = Math.max(1, Math.round(length / 52));
  let last = "";
  for (let k = 0; k < n; k++) {
    const a = Math.round((length * k) / n),
      b = Math.round((length * (k + 1)) / n),
      u: Range = [k ? a + 1 : 0, k < n - 1 ? b - 1 : length],
      m = Math.round((a + b) / 2),
      w = b - a,
      kinds = ["plate", "tank", "vent", "thruster"].filter((x) => x !== last),
      kind =
        w < 36
          ? "plate"
          : kinds[Math.floor(hash01(seed, "belly", k) * kinds.length)]!,
      main: StructureSlot = dark(m) ? "primary" : "secondary",
      box = (
        part: string,
        slot: StructureSlot,
        along: Range,
        up: Range,
        [back, face]: Range,
        look: Look & { cut?: number } = {},
      ) =>
        pen.box(part, "service", slot, "across", along, [-face, -back], up, {
          skip: ">",
          soft: HEAVY,
          ...look,
        }),
      lamp = (slot: "emit_a" | "emit_b", along: Range, up: Range, at: number) =>
        pen.box(
          "hull.line",
          "light",
          slot,
          "across",
          along,
          [-at - 0.35, -at],
          up,
          { skip: ">" },
        );
    last = kind;
    if (kind === "tank") {
      // A long tank in the open, in two straps.
      flank(-1, u, "secondary");
      pen.strip(
        "hull.tank",
        "service",
        "primary",
        round(5.4, -3.6, knee + 3),
        [a + 6, b - 6],
        [0, 0],
        { skip: "", skin: "rail" },
      );
      for (const c of [a + 13, b - 17])
        pen.strip(
          "hull.post",
          "service",
          "secondary",
          round(6.1, -3.6, knee + 3),
          [c, c + 4],
          [0, 0],
          { skip: "" },
        );
      continue;
    }
    flank(kind === "plate" ? -6 - own : -4, u, main, {
      shade: 1 + (hash01(seed, "shade", k) - 0.5) * 0.12,
    });
    if (kind === "vent") {
      box(
        "hull.plate",
        "primary",
        [m - 17, m + 17],
        [knee - 1, high - 1],
        [3, 9],
        { skin: "louvre", cut: 1.5 },
      );
      lamp("emit_b", [m + 19, m + 23], [knee + 2, knee + 3.3], 4);
    } else if (kind === "thruster") {
      // A thruster that points down, in its housing.
      box(
        "hull.pod",
        "primary",
        [m - 10, m + 10],
        [knee - 2, high + 1],
        [3, 10],
        { skin: "plate", cut: 2 },
      );
      box(
        "hull.post",
        "secondary",
        [m - 7, m + 7],
        [low - 1, knee - 2],
        [-6, 5],
      );
      box("hull.nozzle", "metal", [m - 5, m + 5], [low - 4, low - 1], [-6, 4]);
      lamp("emit_a", [m - 4, m + 4], [knee + 1, knee + 2.3], 10);
    } else if (w >= 36) {
      box("hull.plate", main, [m - 14, m + 14], [knee, high - 1.5], [5, 9], {
        skin: "plate",
        cut: 1.5,
      });
      lamp("emit_b", [m - 3, m + 3], [knee + 2, knee + 3.2], 9);
    }
  }
}
