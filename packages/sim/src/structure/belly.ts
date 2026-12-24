/** The lower hull: one heavy body under the side armour. It closes to the armour
 * above with a short dark gap, and ends far inside in the dark. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import { type Range } from "./input";
import { type Look, type Pen } from "./pen";
import { type curveAt } from "./outline";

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
  /** Letters of the name that this side carries. */
  name?: number;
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
/** Where the name stands on a side: in the middle of its longest free part. */
export function signOf(
  length: number,
  low: readonly Range[],
  letters: number,
): Range | undefined {
  const w = Math.round(letters * 5.6 + 9);
  let at = 0,
    best: Range = [0, 0];
  for (const [a, b] of [
    ...[...low].sort((p, q) => p[0] - q[0]),
    [length, length],
  ]) {
    if (a! - at > best[1] - best[0]) best = [at, a!];
    at = Math.max(at, b!);
  }
  const m = Math.round((best[0] + best[1]) / 2);
  return best[1] - best[0] >= w + 8
    ? [m - Math.floor(w / 2), m + Math.ceil(w / 2)]
    : undefined;
}
export function belly(
  pen: Pen,
  { length, ends, top, deep, seed, curve, own, dark, low: stays, name }: Belly,
) {
  const foot = top - Math.round(deep * 0.82),
    knee = top - Math.round(deep * 0.52),
    /** Closed to the armour, and under a door. */
    high = top + 5.4 - own - (curve ? 0.023 : 0),
    under = top - 5 - own,
    // Round a tight curve the sides behind each other would cross.
    reach = curve ? 8 : 14,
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
    ) =>
      strip(
        "hull.flank",
        slot,
        [
          [reach, foot + own],
          [reach, top - 5.2 - own],
          [0.05, top - 5.2 - own],
          [0.05, up],
          [2.4 - out, up],
          [-out, up - 2.4],
          [-out, knee],
          [7 - out, foot + own],
        ],
        u,
        look,
      ),
    whole: Range = [0, length];
  // What one sees in the gaps, and the keel far inside.
  strip(
    "hull.throat",
    "secondary",
    [
      [12, foot + 2],
      // Below the floor: a way in runs over it.
      [12, Math.min(top + 0.5, 1.5)],
      [2.6, Math.min(top + 0.5, 1.5)],
      [2.6, foot + 6],
    ],
    whole,
    { skip: "<>" },
  );
  strip(
    "hull.keel",
    "secondary",
    [
      [28, top - deep],
      [28, foot + 1],
      [9, foot + 1],
      [9, top - deep + 2],
      [11, top - deep],
    ],
    whole,
    { skip: "<>" },
  );
  if (curve) {
    flank(
      7,
      high,
      [curve.first ? 0.3 : 0, length - (curve.last ? 0.3 : 0)],
      "secondary",
      { skip: `${curve.first ? "" : "<"}${curve.last ? "" : ">"}` },
    );
    return;
  }
  const sign = name ? signOf(length, stays, name) : undefined;
  if (sign) {
    // A dark plate for the name, so that its letters read.
    const [z0, z1] = [knee - 1, Math.floor(high) - 1],
      face = 10;
    pen.box(
      "hull.plate",
      "service",
      "secondary",
      "across",
      sign,
      [-face, -5],
      [z0, z1],
      {
        skip: ">",
        soft: HEAVY,
        cut: 2,
        skin: "sign",
      },
    );
    const m = (sign[0] + sign[1]) / 2;
    pen.out.names.push({
      at: toPlan(pen.frame, m, -face),
      turn: pen.frame.turn,
      z: (z0 + z1) / 2 / TEXELS,
      w: (sign[1] - sign[0] - 8) / TEXELS,
      h: (z1 - z0 - 5) / TEXELS,
    });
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
    if (sign && sign[0] < b && sign[1] > a) return;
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
