/** The lower hull: one heavy body under the side armour. It closes to the armour
 * above with a short dark gap, and ends far inside in the dark. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import { type Range } from "./input";
import { type Look, type Pen, rectangle } from "./pen";
import { SMOOTH, type curveAt } from "./outline";

const HEAVY: [number, number] = [0.9, 0.95];
interface Belly {
  length: number;
  ends: Range;
  /** Underside of the deck, and how far the hull hangs under it, texels. */
  top: number;
  deep: number;
  seed: string;
  curve: ReturnType<typeof curveAt>;
  own: number;
  dark: (u: number) => boolean;
  /** Under a door or an engine it stays below the deck. */
  low: readonly Range[];
  /** Heavy armour stands before it: only the body itself. */
  bare?: boolean;
  /** Upright glass goes down to the deck over it. */
  glazed?: boolean;
  /** A golden line runs round it. */
  gilded?: boolean;
  /** How far one can go into the ship behind this side before one leaves it again,
   * texels: little in the thin tip beside a hollow curve. */
  within?: number;
  /** Keep convex curved-plate seams backed by continuous flank (#940). */
  tightSeam?: boolean;
}
/** Pieces of about four metres, cut where one has to stay low. */
function pieces(length: number, low: readonly Range[]) {
  const out: { u: Range; low: boolean }[] = [];
  let at = 0;
  const free = (to: number) => {
    // What is too short for a piece of its own belongs to the low one.
    if (to - at < 1) return;
    const n = Math.max(1, Math.round((to - at) / 62));
    for (let k = 0; k < n; k++)
      out.push({
        u: [
          Math.round(at + ((to - at) * k) / n),
          k < n - 1 ? Math.round(at + ((to - at) * (k + 1)) / n) : to,
        ],
        low: to - at < 14,
      });
  };
  for (const [a, b] of [...low].sort((p, q) => p[0] - q[0])) {
    const [u, v] = [Math.max(a, at), Math.min(b, length)];
    if (v <= u) continue;
    free(u);
    const last = out.at(-1);
    if (last?.low) last.u[1] = v;
    else out.push({ u: [u, v], low: true });
    at = v;
  }
  free(length);
  return out;
}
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
    low: stays,
    bare,
    glazed,
    gilded,
    within = 28,
    tightSeam,
  }: Belly,
) {
  const foot = top - Math.round(deep * 0.82),
    knee = top - Math.round(deep * 0.52),
    /** Closed to the armour, and under a door. */
    high = top + (glazed ? 1.4 : 5.4) - own - (curve ? 0.023 : 0),
    under = top - 5 - own,
    // Round a tight curve the sides behind each other would cross.
    reach = Math.min(curve ? 8 : 14, Math.max(3, within)),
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
    /** From the inside at the bottom, round over the top. Above the deck it stays
     * outside of the hull line. */
    flank = (
      out: number,
      up: number,
      u: Range,
      slot: StructureSlot,
      look: Look = {},
      inward = reach,
    ) =>
      strip(
        "hull.flank",
        slot,
        [
          [inward, foot + own],
          [inward, top - 5.2 - own],
          [0.05, top - 5.2 - own],
          [0.05, up],
          [2.4 - out, up],
          [-out, up - 2.4],
          // Under a door of a small hull hardly anything is left of the side.
          [-out, Math.min(knee, up - 2.6)],
          [7 - out, foot + own],
        ],
        u,
        look,
      ),
    whole: Range = [0, length];
  // What one sees in the gaps, and the keel far inside.
  const back = Math.min(12, within);
  if (back > 5)
    strip(
      "hull.throat",
      "secondary",
      [
        [back, foot + 2],
        // Below the floor: a way in runs over it.
        [back, Math.min(top + 0.5, 1.5)],
        [2.6, Math.min(top + 0.5, 1.5)],
        [2.6, foot + 6],
      ],
      whole,
      { skip: "<>" },
    );
  const keel = Math.min(28, within);
  if (keel > 14)
    strip(
      "hull.keel",
      "secondary",
      [
        [keel, top - deep],
        [keel, foot + 1],
        [9, foot + 1],
        [9, top - deep + 2],
        [11, top - deep],
      ],
      whole,
      // Its inner side shows from below: without it one looked into the ship.
      { skip: "<>", hide: [] },
    );
  if (gilded && glazed)
    strip(
      "hull.trim",
      "accent",
      rectangle([-7.6 - own, -6.8], [knee + 1.5, knee + 4]),
      whole,
      { hide: [1], skin: "plain" },
    );
  if (curve) {
    const smoothM = Math.tan(SMOOTH / 2);
    const smoothFirst = Boolean(
      tightSeam &&
      curve.first &&
      curve.plate > 0 &&
      ends[0] > 0 &&
      ends[0] < smoothM,
    );
    const smoothLast = Boolean(
      tightSeam &&
      curve.last &&
      curve.plate < curve.plates - 1 &&
      ends[1] < 0 &&
      -ends[1] < smoothM,
    );
    const sharpFirst = Boolean(
      curve.first && curve.plate === 0 && ends[0] >= 0.4 && ends[1] < 0,
    );
    const sharpLast = Boolean(
      curve.last &&
      curve.plate === curve.plates - 1 &&
      ends[1] <= -0.4 &&
      ends[0] > 0,
    );
    const u0 = !curve.first || smoothFirst || sharpFirst ? 0 : 0.3;
    const u1 = !curve.last || smoothLast || sharpLast ? length : length - 0.3;
    const skipStart = !curve.first || smoothFirst || sharpFirst ? "<" : "";
    const skipEnd = !curve.last || smoothLast || sharpLast ? ">" : "";
    const inward = sharpFirst || sharpLast ? 4 : reach;
    flank(
      7,
      high,
      [u0, u1],
      "secondary",
      { skip: `${skipStart}${skipEnd}` },
      inward,
    );
    return;
  }
  let last = "";
  pieces(length, stays).forEach(({ u: [a, b], low }, k, all) => {
    const w = b - a,
      m = Math.round((a + b) / 2),
      u: Range = [k ? a + 1 : 0, k < all.length - 1 ? b - 1 : length],
      main: StructureSlot = dark(m) ? "primary" : "secondary",
      up = low ? under : high,
      out = low ? 6 : 7 + own,
      face = Math.round(out + 2.4);
    flank(out, up, u, main, {
      // Beside a piece that stays low, also round a corner, one sees its end.
      skip: low
        ? "<>"
        : `${!k || all[k - 1]!.low ? "" : "<"}${k === all.length - 1 || all[k + 1]!.low ? "" : ">"}`,
      shade: 1 + (hash01(seed, "shade", k) - 0.5) * 0.12,
    });
    if (w < 34) return;
    if (bare && !low) return;
    const kinds = ["plate", "vent", "thruster"].filter((x) => x !== last),
      kind = low
        ? "plate"
        : kinds[Math.floor(hash01(seed, "belly", k) * kinds.length)]!,
      box = (
        part: string,
        slot: StructureSlot,
        along: Range,
        [z0, z1]: Range,
        [back, front]: Range,
        look: Look & { cut?: number } = {},
      ) =>
        pen.box(
          part,
          "service",
          slot,
          "across",
          along,
          [-front, -back],
          [z0, z1],
          { skip: ">", soft: HEAVY, ...look },
        ),
      lamp = (slot: "emit_a" | "emit_b", along: Range, z: number, at: number) =>
        pen.box(
          "hull.line",
          "light",
          slot,
          "across",
          along,
          [-at - 0.35, -at],
          [z, z + 1.2],
          { skip: ">" },
        ),
      other: StructureSlot = main === "primary" ? "secondary" : "primary";
    if (!low) last = kind;
    if (kind === "vent") {
      box(
        "hull.plate",
        "primary",
        [a + 9, b - 9],
        [knee, high - 3],
        [5, face],
        { skin: "louvre", cut: 2 },
      );
      lamp("emit_b", [b - 7, b - 3], knee + 3, out);
    } else if (kind === "thruster") {
      // Thrusters that point down, in one broad housing.
      box(
        "hull.pod",
        "primary",
        [m - 16, m + 16],
        [knee - 2, high + 1],
        [5, face],
        { skin: "plate", cut: 2.5 },
      );
      for (const c of [m - 8, m + 8])
        box(
          "hull.nozzle",
          "metal",
          [c - 5, c + 5],
          [foot - 1, knee - 2],
          [-2, 6],
        );
      lamp("emit_a", [m - 5, m + 5], knee + 0.6, face);
    } else if (!low) {
      box("hull.plate", other, [a + 7, b - 7], [knee, high - 3], [5, face], {
        skin: "panel",
        cut: 2,
      });
      lamp("emit_b", [m - 5, m + 5], knee + 1.4, face);
    }
  });
}
