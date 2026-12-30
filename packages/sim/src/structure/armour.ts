/** The heavy side of a hull: blocks of armour from the lower hull up to the rim, a
 * hand apart and stepped in themselves, with dark gaps, pipes and lamps between. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type StructureSlot } from "./layers";
import { type Range } from "./input";
import { type Look, type Pen, octagon } from "./pen";

const HEAVY: [number, number] = [0.95, 0.95];
/** How far the thickest block stands out of the hull line, texels. */
export const ARMOUR = 15;
export type ArmourKind =
  | "vent"
  | "cargo"
  | "pipes"
  | "sign"
  | "slogan"
  | "step"
  | "pylon"
  | "hatch"
  | "post"
  | "over"
  | "slab";
/** A side this long needs something great on it, or it falls apart into small blocks. */
export const GREAT_SIDE = 18 * TEXELS;
/** The narrowest bay that can carry the emblem and the number of a ship. */
export const PLATE_NEEDS = 21;
const PLAIN: readonly ArmourKind[] = [
  "vent",
  "step",
  "pipes",
  "hatch",
  "pylon",
];
/** Two ordinary bays beside each other become one great slab, and then one stays small. */
function greatBays(bays: { kind: ArmourKind; w: number }[]) {
  const plain = ({ kind }: { kind: ArmourKind }) => PLAIN.includes(kind),
    first = bays.findIndex(plain),
    last = bays.map(plain).lastIndexOf(true),
    list = [...bays];
  // The red door between two of them moves aside.
  if (
    first >= 0 &&
    last > first &&
    !bays.some((b, i) => plain(b) && bays[i + 1] && plain(bays[i + 1]!))
  )
    list.splice(first + 1, 0, ...list.splice(last, 1));
  const out: typeof bays = [];
  for (let i = 0; i < list.length; i++) {
    const [a, b] = [list[i]!, list[i + 1]];
    if (b && plain(a) && plain(b) && out.at(-1)?.kind !== "slab") {
      out.push({ kind: "slab", w: a.w + b.w });
      i++;
    } else out.push(a);
  }
  return out;
}

/** Bays of three to four metres along a free length of a side: strong ones first,
 * never the same one twice in a row. */
export function armourBays(
  length: number,
  seed: string,
  {
    cargo,
    sign,
    slogan,
    pod,
    great,
  }: {
    cargo: boolean;
    sign: boolean;
    slogan?: boolean;
    pod?: boolean;
    great?: boolean;
  },
): { kind: ArmourKind; w: number }[] {
  if (length < 30) return [{ kind: "post", w: length }];
  const n = Math.max(1, Math.round(length / 54)),
    used: Partial<Record<ArmourKind, number>> = {},
    out: { kind: ArmourKind; w: number }[] = [];
  // The great door is wider than what stands beside it.
  const door = cargo ? Math.floor((n - 1) / 2) : -1,
    more = n > 1 && cargo ? Math.min(18, (length / n - 34) * (n - 1)) : 0,
    at = (k: number) =>
      Math.round(
        k <= door
          ? (k * (length - more)) / n
          : (k * (length - more)) / n + (door < 0 ? 0 : more),
      );
  let last: ArmourKind | undefined;
  for (let i = 0; i < n; i++) {
    const [a, b] = [at(i), at(i + 1)],
      w = b - a,
      kinds: ArmourKind[] = pod ? ["vent", "step"] : [...PLAIN],
      middle = i === Math.floor((n - 1) / 2);
    if (cargo && middle && w >= 40) kinds.splice(0, 9, "cargo");
    else if (sign && w >= 34 && i === (n > 2 ? n - 2 : n - 1))
      kinds.splice(0, 9, "sign");
    else if (slogan && w >= 38 && i === (cargo && n > 1 ? n - 1 : 0))
      kinds.splice(0, 9, "slogan");
    const kind = kinds
      .filter((k) => k !== last || kinds.length === 1)
      .map((k, j) => ({
        k,
        rank: (used[k] ?? 0) * 2 + hash01(seed, i, j) * 1.7,
      }))
      .sort((p, q) => p.rank - q.rank)[0]!.k;
    used[kind] = (used[kind] ?? 0) + 1;
    last = kind;
    out.push({ kind, w });
  }
  return great ? greatBays(out) : out;
}
interface Bay {
  /** Bottom and top of the armour, and where walls are cut while walking. */
  z: Range;
  cut: number;
  seed: string;
  /** Every side of a hull has its own height, see `hullSides`. */
  own: number;
  /** The ship is put together from parts of others. */
  patched?: boolean;
  /** Feet and heads of the armour are bare steel, with warning stripes. */
  steel?: boolean;
  /** Feet of the armour carry the white squares of the faction. */
  checks?: boolean;
  /** A golden line runs along its foot, as round the glass towers. */
  gilded?: boolean;
  /** The side of an engine pod: lower than a hull, with nothing under it. */
  pod?: boolean;
  /** This bay carries the emblem and the number: its side has no plate for them. */
  marked?: boolean;
  /** The door to the left carries its button on this board. */
  afterDoor?: boolean;
}
/** One bay of the side. The hull line is across 0, space lies below it. */
export function armourBay(
  pen: Pen,
  kind: ArmourKind,
  [a, b]: Range,
  {
    z: [low, high],
    cut,
    seed,
    own,
    patched,
    steel,
    checks,
    gilded,
    pod,
    marked,
    afterDoor,
  }: Bay,
) {
  const m = Math.round((a + b) / 2),
    shade = 1 + (hash01(seed, "tone") - 0.5) * 0.14,
    /** A block from the hull out to a depth; it ends where the wall is cut. */
    block = (
      part: string,
      slot: StructureSlot,
      u: Range,
      v: Range,
      out: number,
      look: Look & { cut?: number; back?: number } = {},
    ) => {
      const { back = 0, ...rest } = look,
        // No two tops, bottoms or faces share a plane.
        top = Math.min(v[1], cut) - 0.03 * out - own * 0.2,
        foot = v[0] + 0.03 * out + own * 0.2;
      if (top - foot < 2 || u[1] - u[0] < 1.5) return;
      pen.box(
        part,
        part === "hull.plate" ? "plate" : "service",
        slot,
        "across",
        u,
        [-out - own * 0.3, -back],
        [foot, top],
        {
          skip: ">",
          ...(top - foot > 3 && u[1] - u[0] > 3 && { soft: HEAVY }),
          ...(rest.skin && { box: [u[0], v[0], u[1], v[1]] as const }),
          shade,
          ...rest,
        },
      );
    },
    lamp = (slot: "emit_a" | "emit_b", u: Range, v: Range, out: number) => {
      if (v[1] > cut) return;
      const at = out + own * 0.3;
      pen.box("hull.line", "light", slot, "across", u, [-at - 0.4, -at], v, {
        skip: ">",
      });
      pen.lamp((u[0] + u[1]) / 2, -at - 2, (v[0] + v[1]) / 2, 3, slot);
    },
    pipe = (z: number, r: number, u: Range, out: number, slot: StructureSlot) =>
      z + r < cut &&
      pen.strip(
        "hull.pipe",
        "service",
        slot,
        octagon([-out - r, r - out], [z - r, z + r], r * 0.6),
        u,
        [0, 0],
      ),
    /** A column from the lowest to the highest point, with a lamp. */
    column = (
      u: Range,
      out: number,
      slot: StructureSlot,
      light?: "emit_a" | "emit_b",
      tall: Range = [low, high],
    ) => {
      block("hull.post", slot, u, tall, out, { skin: "rail" });
      if (light) {
        const c = (u[0] + u[1]) / 2;
        lamp(light, [c - 1.2, c + 1.2], [6, 17], out);
      }
    },
    head = (
      u: Range,
      out: number,
      slot: StructureSlot = steel ? "secondary" : "primary",
    ) => block("hull.plate", slot, u, [high - 8, high], out, { skin: "rail" }),
    foot = (u: Range, out: number, slot: StructureSlot = "primary") => {
      block("hull.plate", steel ? "secondary" : slot, u, [low, low + 11], out, {
        skin: "rail",
        cut: 2,
      });
      if (steel) stripes(u, [low + 2.2, low + 8.8], out);
      if (checks) squares(u, low + 2.6, out);
      if (gilded && u[1] - u[0] > 9 && low + 5 < cut)
        pen.box(
          "hull.trim",
          "plate",
          "accent",
          "across",
          [u[0] + 2, u[1] - 2],
          [-out - 0.45, 2 - out],
          [low + 2.4, low + 4],
          { skip: ">", skin: "plain" },
        );
    },
    /** The emblem or the number of the ship on the face of a block. */
    mark = (
      what: "emblem" | "number",
      u: number,
      z: number,
      [w, h]: Range,
      out: number,
    ) => {
      if (cut > high)
        pen.out.names.push({
          what,
          at: toPlan(pen.frame, u, pen.before(-out - own * 0.3)),
          turn: pen.frame.turn,
          z: z / TEXELS,
          w: w / TEXELS,
          h: h / TEXELS,
        });
    },
    /** Two rows of white squares, in the middle of a block. */
    squares = ([u0, u1]: Range, v: number, out: number) => {
      const face = -out - own * 0.3,
        side = 3.2,
        n = Math.min(12, Math.floor((u1 - u0 - 5) / side)),
        from = (u0 + u1 - n * side) / 2;
      if (v + 2 * side > cut || n < 4) return;
      for (let k = 0; k < n; k++)
        pen.box(
          "hull.check",
          "paint",
          "accent",
          "across",
          [from + k * side, from + (k + 1) * side],
          [face - 0.14, face],
          [v + (k % 2) * side, v + ((k % 2) + 1) * side],
          { skip: ">|" },
        );
    },
    /** Slanting stripes in the strong colour on a block of steel. */
    stripes = (u: Range, [v0, v1]: Range, out: number) => {
      const face = -out - own * 0.3,
        n = Math.floor((u[1] - u[0] - 6) / 8),
        from = (u[0] + u[1] - n * 8) / 2;
      if (v1 > cut) return;
      for (let k = 0; k < n; k++) {
        const c = from + k * 8;
        pen.prism(
          "hull.stripe",
          "paint",
          "primary",
          "across",
          [
            [c, v0],
            [c + 4, v0],
            [c + 8, v1],
            [c + 4, v1],
          ],
          [face - 0.12, face],
          { skip: ">|", shade: 1.15 },
        );
      }
    };
  /** What one sees from close by: a rail to hold on to, or a small box with its
   * cable. */
  const small = (u: Range, z: Range, out: number, key: string) => {
    if (u[1] - u[0] < 14 || z[1] > cut) return;
    const at = u[0] + 2.5 + hash01(seed, key) * (u[1] - u[0] - 13),
      // Beside a hull the covers of a hangar leave 15.5 texels: on the proudest
      // plates these small things sit a little into the plate.
      sunk = Math.max(0, out + own * 0.3 + 1.7 - 15.3),
      thing = (
        slot: StructureSlot,
        along: Range,
        up: Range,
        [back, front]: Range,
      ) =>
        pen.box(
          "hull.small",
          "paint",
          slot,
          "across",
          along,
          [-out - own * 0.3 - front + sunk, -out - own * 0.3 - back + sunk],
          up,
          { skip: ">" },
        );
    if (hash01(seed, key, "what") < 0.5) {
      const top = z[1] - 2.4;
      thing("accent", [at, at + 8], [top, top + 0.9], [0.9, 1.7]);
      for (const c of [at + 0.4, at + 6.7])
        thing("metal", [c, c + 0.9], [top + 0.05, top + 0.85], [0, 0.95]);
    } else {
      thing("secondary", [at, at + 5], [z[1] - 5.6, z[1] - 1.6], [0, 1.4]);
      thing("emit_b", [at + 1, at + 2.4], [z[1] - 3, z[1] - 2.2], [1.4, 1.5]);
      thing("metal", [at + 3, at + 3.8], [z[0], z[1] - 5.6], [0, 0.7]);
      thing("metal", [at + 1.2, at + 2], [z[0], z[1] - 5.6], [0, 0.6]);
    }
  };
  switch (kind) {
    case "post":
      if (patched && b - a >= 12) {
        // No plate fitted: a dark hole with pipes, and what was at hand over it.
        const vent = hash01(seed, "post") < 0.5,
          [u, v] = [a + 1.4, b - 1.4];
        block(
          "hull.deep",
          "secondary",
          [u + 0.4, v - 0.4],
          [low + 4, high - 2],
          4,
        );
        block("hull.plate", "primary", [a + 1, b - 1], [low, low + 9], 11, {
          skin: "panel",
          cut: 2,
        });
        block(
          "hull.plate",
          "primary",
          [a + 1.6, b - 1.6],
          [high - 9, high],
          9,
          {
            skin: "rail",
          },
        );
        lamp("emit_a", [m - 3, m + 3], [high - 11, high - 9.6], 4);
        if (vent) {
          block("hull.post", "trim", [u, u + 2.6], [low + 7, high - 7], 11.6);
          block("hull.post", "trim", [v - 2.6, v], [low + 7, high - 7], 11.6);
          block(
            "hull.pod",
            "primary",
            [u + 3.2, v - 3.2],
            [low + 12, high - 13],
            8.6,
            { skin: "louvre", cut: 1 },
          );
        } else {
          for (const [z, r, slot] of [
            [low + 14, 2.3, "metal"],
            [low + 20, 1.7, "accent"],
            [low + 26, 2.3, "metal"],
          ] as const)
            pipe(z, r, [u, v], 6.5, slot);
          block("hull.pod", "trim", [m - 3, m + 3], [low + 11, low + 29], 10, {
            cut: 1,
          });
          lamp("emit_b", [m - 1, m + 1], [low + 15, low + 25], 10);
        }
        break;
      }
      // A short side: one plate over the whole height, stepped once.
      block(
        "hull.plate",
        steel ? "secondary" : "primary",
        [a + 1, b - 1],
        [low, 14],
        11,
        {
          skin: "panel",
          cut: 2,
        },
      );
      if (steel) stripes([a + 1, b - 1], [low + 3, low + 11], 11);
      block("hull.plate", "primary", [a + 1.6, b - 1.6], [15.5, high], 8.5, {
        skin: "plate",
      });
      if (b - a >= 12) {
        lamp("emit_a", [m - 3, m + 3], [14.2, 15.4], 3);
        lamp("emit_b", [m - 2.5, m + 2.5], [high - 5, high - 3.6], 8.5);
      }
      break;
    case "over": {
      // Over the board with the name.
      block("hull.plate", "primary", [a, b], [16.5, high], 10, {
        skin: "panel",
        cut: 2,
      });
      if (marked) {
        const half = Math.min(23, (b - a) / 2 - 2),
          z = (18 + high - 1.5) / 2,
          size = Math.min(14, high - 22.5);
        block(
          "hull.plate",
          "secondary",
          [m - half, m + half],
          [18, high - 1.5],
          12,
          {
            skin: "sign",
            cut: 2,
          },
        );
        mark("emblem", m - half + 2 + size / 2, z, [size, size], 12);
        const w = 2 * half - size - 5;
        mark("number", m + half - 2 - w / 2, z, [w, 8], 12);
      } else
        block("hull.pod", "primary", [m - 12, m + 12], [20, high - 6], 12, {
          skin: "louvre",
          cut: 1,
        });
      lamp("emit_a", [a + 6, b - 6], [15, 16.2], 3);
      break;
    }
    case "vent": {
      // A great vent, sunk between four heavy bars.
      const [u, v] = [a + 2.5, b - 2.5];
      foot([u + 2, v - 2], 11);
      column([u, u + 8], 13, "primary", undefined, [low + 6, high - 4]);
      column([v - 8, v], 13, "primary", "emit_b", [low + 6, high - 4]);
      block("hull.plate", "primary", [u + 8, v - 8], [low + 11, low + 17], 12, {
        skin: "rail",
      });
      block(
        "hull.plate",
        "primary",
        [u + 8, v - 8],
        [high - 11, high - 4.3],
        12,
        {
          skin: "rail",
        },
      );
      block("hull.pod", "primary", [u + 7, v - 7], [low + 16, high - 10], 9, {
        skin: "louvre",
      });
      head([u + 3, v - 3], 9);
      lamp("emit_b", [u + 5, u + 12], [low + 4, low + 5.5], 11);
      lamp("emit_a", [m - 7, m + 7], [high - 9.5, high - 8.2], 12);
      small([u + 4, v - 4], [low + 1, low + 10], 11, "foot");
      break;
    }
    case "cargo": {
      // A strong red door between dark posts, over a step with a hazard strip.
      const [u, v] = [a + 2.5, b - 2.5];
      column([u, u + 7], 12, "secondary", "emit_b");
      column([v - 7, v], 12, "secondary", "emit_b");
      block(
        "hull.plate",
        "accent",
        [u + 7.5, v - 7.5],
        [low + 12, high - 10],
        10,
        {
          skin: "lid",
          cut: 2.5,
        },
      );
      if (marked) {
        const z: Range = [low + 13.5, high - 11.5],
          size = Math.min(z[1] - z[0], v - u - 18);
        block(
          "hull.plate",
          "secondary",
          [m - size / 2, m + size / 2],
          z,
          11.6,
          {
            skin: "sign",
            cut: 3,
          },
        );
        mark("emblem", m, (z[0] + z[1]) / 2, [size - 3, size - 3], 11.6);
        mark("number", m, low + 5.5, [v - u - 16, 7], 13.4);
      } else
        block(
          "hull.plate",
          "accent",
          [u + 13, v - 13],
          [low + 17, high - 18],
          11.6,
          {
            skin: "block",
            cut: 2,
          },
        );
      block(
        "hull.plate",
        marked ? "secondary" : "primary",
        [u + 5, v - 5],
        [low, low + 11],
        13.4,
        {
          skin: "foot",
          cut: 2,
        },
      );
      head([u + 5, v - 5], 13.4);
      lamp("emit_a", [m - 8, m + 8], [high - 9.6, high - 8.4], 6);
      if (!marked) small([u + 7, v - 7], [low + 1, low + 10], 13.4, "foot");
      break;
    }
    case "pipes": {
      // Open machinery between two white columns.
      const [u, v] = [a + 2, b - 2],
        inner: Range = [u + 9, v - 9];
      column([u, u + 9], 13, "primary", "emit_b");
      column([v - 9, v], 13, "primary", "emit_b");
      block("hull.bay", "metal", inner, [low + 6, high], 2, {
        skin: "bay",
        soft: undefined,
      });
      for (const [z, r, slot] of [
        [4.5, 2.6, "primary"],
        [11, 1.9, "metal"],
        [16, 1.5, "accent"],
      ] as const)
        pipe(z, r, inner, 5.5, slot);
      for (const c of [m - 6.4, m + 3.7])
        block("hull.post", "secondary", [c, c + 3], [1, 19], 9);
      block("hull.pod", "primary", [m - 9, m + 9], [20.5, high - 7.5], 10, {
        skin: "plate",
        cut: 2,
      });
      lamp("emit_a", [m - 5, m + 5], [18.6, 19.8], 3);
      lamp("emit_b", [m - 4, m + 4], [high - 4.6, high - 3.2], 9);
      foot([u + 6, v - 6], 9, "secondary");
      head([u + 6, v - 6], 9);
      break;
    }
    case "sign": {
      // A dark board, a red stripe at its edge; on a narrow one the stripe lies below.
      const narrow = b - a < 34,
        side = narrow ? 1 : 2.5,
        [u, v] = [a + side, b - side];
      foot([u, v], 13);
      block("hull.plate", "secondary", [u, v], [low + 12, high - 7], 11.5, {
        skin: "sign",
        cut: 2,
      });
      block(
        "hull.pod",
        "accent",
        narrow ? [u + 2, v - 2] : [v - 9, v - 4],
        [low + 12.4, narrow ? low + 15.8 : high - 7.4],
        12.6,
      );
      head([u, v], 13);
      // The white squares need the whole foot: there the lamp sits in the head.
      lamp(
        "emit_b",
        [u + 5, u + 15],
        checks ? [high - 4.6, high - 3] : [low + 4, low + 5.6],
        13,
      );
      const w = v - u - (narrow ? 3 : 12),
        c = u + (narrow ? 1.5 : 1) + w / 2,
        z = (low + 12 + high - 7) / 2 + (narrow ? 1 : 0),
        size = narrow ? 15 : 17;
      mark("emblem", c, z + (narrow ? 5 : 4.5), [size, size], 11.5);
      if (narrow) mark("number", c, z - 5.8, [w, 6], 11.5);
      else mark("number", c, z - 8, [w * 0.84, 7], 11.5);
      break;
    }
    case "slogan": {
      // A tall quiet board for a few words, under a red line.
      const [u, v] = [a + 2.5, b - 2.5];
      block("hull.plate", "secondary", [u, v], [low + 2, high - 4], 11.5, {
        skin: "sign",
        cut: 2,
      });
      block("hull.pod", "accent", [u + 3, v - 3], [high - 8.5, high - 6], 12.4);
      for (const c of [u + 1.5, v - 6.5])
        block("hull.post", "primary", [c, c + 5], [low, low + 6], 13);
      lamp("emit_b", [m - 6, m + 6], [low + 3, low + 4.4], 11.5);
      if (cut > high) {
        // Leave the first letter clear of the button half a tile past the jamb.
        // Move the left edge 4.5 texels, borrowing 1.5 from the right margin.
        const [z0, z1] = [low + 7, high - 10],
          inset = afterDoor ? 3 : 0;
        pen.out.names.push({
          what: "slogan",
          at: toPlan(pen.frame, m + inset, pen.before(-11.5 - own * 0.3)),
          turn: pen.frame.turn,
          z: (z0 + z1) / 2 / TEXELS,
          w: (v - u - 7 - inset) / TEXELS,
          h: (z1 - z0) / TEXELS,
        });
      }
      break;
    }
    case "step": {
      // Two thick slabs, one over the other, with a line of light in the notch.
      const [u, v] = [a + 2.5, b - 2.5],
        turn = hash01(seed, "turn") < 0.5,
        /** Where the slabs meet. */
        d = pod ? 5 : 0;
      block("hull.plate", "primary", [u, v], [low, 11 + d], 14, {
        skin: "panel",
        cut: 3,
      });
      lamp(
        "emit_b",
        turn ? [u + 5, u + 12] : [v - 12, v - 5],
        pod ? [low + 2, low + 3.6] : [-1, 0.6],
        14,
      );
      block("hull.deep", "secondary", [u + 1, v - 1], [10 + d, 17 + d], 5);
      lamp("emit_a", [u + 6, v - 6], [12.8 + d, 14.2 + d], 5);
      block("hull.plate", "primary", [u + 1, v - 1], [15.5 + d, high], 10.5, {
        skin: "plate",
        cut: 2,
      });
      block(
        "hull.pod",
        "secondary",
        turn ? [u + 5, m - 1] : [m + 1, v - 5],
        pod ? [22.5, high - 2] : [19, high - 6],
        12,
        { skin: "louvre", cut: 1 },
      );
      lamp(
        "emit_b",
        turn ? [m + 6, v - 5] : [u + 5, m - 6],
        [21 + d, 22.6 + d],
        10.5,
      );
      small([u + 3, v - 3], [low + 3, 9.5 + d], 14, "low");
      break;
    }
    case "slab": {
      // One great slab over two bays, held by two buttresses: calm and heavy from
      // far away, and from close by as rich as the bays that it takes the place of.
      const [u, v] = [a + 2.5, b - 2.5],
        left = hash01(seed, "turn") < 0.5,
        [p, q]: Range = left ? [u + 13, m + 6] : [m - 6, v - 13],
        [r, s]: Range = left ? [m + 12, v - 13] : [u + 13, m - 12];
      block("hull.deep", "secondary", [u + 1, v - 1], [low + 3, high - 2], 5);
      for (const [c, d] of [
        [u, u + 9],
        [v - 9, v],
      ] as const) {
        column([c, d], 14.6, "primary");
        block(
          "hull.post",
          "secondary",
          [c + 1.5, d - 1.5],
          [high - 13, high - 5],
          15.3,
        );
        lamp("emit_b", [c + 3.6, d - 3.6], [low + 8, low + 20], 14.6);
      }
      foot([u + 10, v - 10], 14);
      pipe(low + 13.6, 1.5, [u + 9, v - 9], 6.4, "metal");
      lamp("emit_a", [u + 14, v - 14], [low + 16, low + 17.3], 5);
      block(
        "hull.plate",
        "primary",
        [u + 10, v - 10],
        [low + 18.5, high],
        10.6,
        {
          skin: "panel",
          cut: 3,
        },
      );
      // Clamps hold the slab on its foot.
      for (let k = 1; k < 4; k++) {
        const c = u + 10 + ((v - u - 20) * k) / 4;
        block(
          "hull.post",
          "secondary",
          [c - 2.2, c + 2.2],
          [low + 9.5, low + 22],
          15,
          { cut: 1 },
        );
      }
      block("hull.plate", "primary", [p, q], [low + 23.5, high - 3.5], 13, {
        skin: "panel",
        cut: 3,
      });
      // Cooling ribs in a dark frame.
      block("hull.pod", "secondary", [r, s], [low + 23.5, high - 5.5], 12, {
        cut: 1.5,
      });
      const ribs = Math.max(3, Math.round((s - r - 5) / 5));
      for (let k = 0; k < ribs; k++) {
        const c = r + 2.5 + ((s - r - 5) * (k + 0.5)) / ribs;
        block(
          "hull.pod",
          "metal",
          [c - 1.2, c + 1.2],
          [low + 25, high - 7],
          13.2,
        );
      }
      lamp(
        "emit_b",
        [(r + s) / 2 - 5, (r + s) / 2 + 5],
        [high - 3.9, high - 2.6],
        10.6,
      );
      small([p + 2, q - 2], [low + 25, high - 6], 13, "slab");
      small([u + 12, m - 6], [low + 1, low + 9.4], 14, "foot");
      small([m + 6, v - 12], [low + 1, low + 9.4], 14, "foot2");
      break;
    }
    case "pylon": {
      // A strong box far out on its bracket, between dark plates.
      const [u, v] = [a + 2, b - 2],
        r = Math.min(13, (v - u) / 2 - 7);
      block("hull.plate", "secondary", [u, v], [low + 7, high - 6], 6, {
        skin: "panel",
      });
      for (const side of [-1, 1] as const) {
        const c = side < 0 ? u + (m - r - u) / 2 : v - (v - m - r) / 2;
        lamp("emit_b", [c - 1.1, c + 1.1], [8, 20], 6);
      }
      block("hull.post", "secondary", [m - r - 2, m + r + 2], [9, 16], 12);
      block("hull.pod", "primary", [m - r, m + r], [-3, high - 12], ARMOUR, {
        skin: "plate",
        cut: 3,
      });
      block(
        "hull.pod",
        "primary",
        [m - r + 2, m + r - 2],
        [high - 11, high - 3],
        12,
        {
          skin: "rail",
          cut: 1,
        },
      );
      lamp("emit_a", [m - 1.2, m + 1.2], [4, 17], ARMOUR);
      foot([u + 2, v - 2], 10);
      lamp("emit_b", [m - 5, m + 5], [high - 7.6, high - 6.2], 12);
      head([u + 0.4, m - r - 1], 9);
      head([m + r + 1, v - 0.4], 9);
      small([m - r + 1, m + r - 1], [-1, high - 14], ARMOUR, "box");
      break;
    }
    case "hatch": {
      // One tall slab with a deep hatch on it, between low lamps.
      const [u, v] = [a + 2.5, b - 2.5];
      block("hull.plate", "primary", [u, v], [low + 5, high], 10, {
        skin: "panel",
        cut: 3,
      });
      block("hull.pod", "primary", [m - 11, m + 11], [4, high - 9], 12.6, {
        skin: "lid",
        cut: 2.5,
      });
      foot([u + 4, v - 4], 12.6, "secondary");
      lamp("emit_a", [m - 6, m + 6], [low + 4, low + 5.4], 12.6);
      for (const c of [u + 4, v - 4])
        lamp("emit_b", [c - 1.3, c + 1.3], [9, 16], 10);
      block(
        "hull.pod",
        "accent",
        [m - 6, m + 6],
        [high - 6.5, high - 2.5],
        11.4,
      );
      small([u + 1, m - 11], [13, high - 8], 10, "side");
      break;
    }
  }
}
/** The armour under the glass of a bow or a bay: a thick board, over the whole height
 * below the sill. On the bow it carries the name of the ship. */
export function armourChin(
  pen: Pen,
  [a, b]: Range,
  { z: [low, high], own, gilded }: Omit<Bay, "cut" | "seed">,
  written?: "name" | "number",
) {
  const board = (
    slot: StructureSlot,
    u: Range,
    v: Range,
    out: number,
    look: Look & { cut?: number } = {},
  ) =>
    pen.box(
      "hull.plate",
      "plate",
      slot,
      "across",
      u,
      [-out - own * 0.3, -2],
      [v[0] + own * 0.2, v[1] - own * 0.2],
      { skip: ">", soft: HEAVY, box: [u[0], v[0], u[1], v[1]], ...look },
    );
  if (b - a < 16) return;
  if (written) {
    board("primary", [a, b], [low + 1, high], 13, { cut: 3, skin: "plain" });
    for (const u of [a - 2, b - 3])
      board("secondary", [u, u + 5], [low - 1, high + 1], 14.2, {
        skin: "plain",
      });
    if (gilded)
      pen.box(
        "hull.trim",
        "plate",
        "accent",
        "across",
        [a + 4, b - 4],
        [-13 - own * 0.3 - 0.45, -11],
        [low + 2, low + 3.3],
        { skip: ">", skin: "plain" },
      );
    pen.out.names.push({
      what: written,
      light: true,
      at: toPlan(pen.frame, (a + b) / 2, pen.before(-13 - own * 0.3)),
      turn: pen.frame.turn,
      z: (low + 1 + high) / 2 / TEXELS,
      w: (b - a - 11) / TEXELS,
      h: (high - low - 6) / TEXELS,
    });
    return;
  }
  const n = Math.max(1, Math.round((b - a) / 44));
  for (let k = 0; k < n; k++) {
    const u: Range = [
        a + ((b - a) * k) / n + (k ? 1 : 0),
        a + ((b - a) * (k + 1)) / n - (k < n - 1 ? 1 : 0),
      ],
      m = (u[0] + u[1]) / 2,
      strong = k % 2 === 0;
    board("primary", u, [low, high - 1], strong ? 12 : 10.4, {
      cut: 3,
      // A number would lie half under the vent.
      skin: u[1] - u[0] < 26 ? "panel" : "plain",
    });
    if (u[1] - u[0] < 26) continue;
    board(
      strong ? "secondary" : "primary",
      [m - 9, m + 9],
      [low + 6, high - 7],
      strong ? 13 : 12,
      { skin: "louvre", cut: 1 },
    );
    pen.box(
      "hull.line",
      "light",
      strong ? "emit_b" : "emit_a",
      "across",
      [u[1] - 8, u[1] - 4],
      [
        -(strong ? 12 : 10.4) - own * 0.3 - 0.4,
        -(strong ? 12 : 10.4) - own * 0.3,
      ],
      [low + 7, low + 9],
      { skip: ">" },
    );
  }
}
