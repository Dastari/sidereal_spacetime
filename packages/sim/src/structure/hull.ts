/** Sides of the hull, seen from space. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import {
  POD_HEIGHT,
  type StructureVolume,
  type StructureInput,
  type BuiltStructure,
  type Range,
} from "./input";
import {
  type Look,
  Pen,
  rectangle,
  turnOf,
  EDGE,
  lengthOf,
  frameOf,
  bevelled,
  depthOf,
  octagon,
} from "./pen";
import {
  bendAt,
  curveAt,
  mitreOf,
  roomBehind,
  sideNumbers,
  SMOOTH,
  holds,
} from "./outline";
import { hullDoor } from "./doors";
import { belly } from "./belly";
import { engineHouse, HOUSE_NEEDS } from "./engine-house";
import {
  ARMOUR,
  armourBay,
  armourBays,
  armourChin,
  GREAT_SIDE,
  PLATE_NEEDS,
} from "./armour";
import { cutRim, CUT_RIM } from "./rim";
import { glazingOf, noseSide } from "./cockpit";

const HEAVY: [number, number] = [0.9, 0.95];
interface Block {
  kind: string;
  w: number;
}
/** Bays along a side of the hull, each two to three metres: never the same one
 * twice in a row, so that a long side has a rhythm and no pattern. */
export function hullBlocks(
  texels: number,
  seed: string,
  /** Which of the strong parts a long run starts with. */
  first = 0,
): Block[] {
  const kinds: [string, number][] = [
      ["panel", 42],
      ["louvre", 36],
      ["service", 36],
      ["step", 44],
      ["lid", 30],
      ["pod", 32],
    ],
    // A long free side gets fewer and larger parts, the strong ones first.
    large = texels >= 64,
    strong = ["lid", "louvre", "pod"],
    out: Block[] = [],
    used: Record<string, number> = {};
  let left = Math.round(texels),
    last = "",
    i = 0;
  while (left >= 24) {
    const pick = kinds
      .map(([kind, w], k) => ({
        kind,
        w: Math.min(large ? w + 10 : w, left),
        rank:
          (used[kind] ?? 0) * 2 +
          hash01(seed, i, k) * 1.6 +
          (large && i < 2 && kind === strong[(first + i) % 3] ? -4 : 0.1 * k),
      }))
      .filter(({ kind }) => kind !== last)
      .sort((a, b) => a.rank - b.rank)[0]!;
    // No sliver at the end.
    const w = left - pick.w < 24 ? left : pick.w;
    out.push({ kind: pick.kind, w });
    used[pick.kind] = (used[pick.kind] ?? 0) + 1;
    last = pick.kind;
    left -= w;
    i++;
  }
  if (left > 0) out.push({ kind: "panel", w: left });
  // Two short bays instead of one that is stretched.
  return out.flatMap(({ kind, w }) =>
    w > 64
      ? [
          { kind, w: Math.floor(w / 2) },
          {
            kind: kind === "panel" ? "louvre" : "panel",
            w: Math.ceil(w / 2),
          },
        ]
      : [{ kind, w }],
  );
}
/** Heights of a side, texels: the foot of the hull, the bays, and where the walls
 * are cut while walking. A bay keeps its shape when it is cut. */
interface Belt {
  foot: number;
  low: number;
  high: number;
  cut: number;
  /** A bay has its small box on the foot of the hull. */
  hangs: boolean;
}
/** One bay of the side, in three depths: a recess, the plate, and a proud block.
 * The hull line is across 0, space is below it. */
function hullBlock(
  pen: Pen,
  { kind }: Block,
  [a, b]: Range,
  { foot, low, high, cut, hangs }: Belt,
  seed: string,
  /** One lid of a side wears the strong colour. */
  bright: boolean,
  /** Bays near the ends of a ship are dark. */
  dark: boolean,
) {
  const w = b - a,
    h = high - low,
    at = (share: number) => low + Math.round(h * share),
    main: StructureSlot = dark ? "secondary" : "primary",
    other: StructureSlot = dark ? "primary" : "secondary",
    shade = 1 + (hash01(seed, "tone") - 0.5) * 0.12,
    /** A block from one depth to another, cut off where the wall is. */
    block = (
      part: string,
      slot: StructureSlot,
      u: Range,
      v: Range,
      [back, face]: Range,
      look: Look & { cut?: number } = {},
    ) => {
      // What stands further out ends a hair lower: no two tops share a plane.
      const top = Math.min(v[1], cut) - 0.03 * face,
        foot = v[0] + 0.03 * face;
      if (top - foot < 1.5) return;
      pen.box(
        part,
        part === "hull.plate" ? "plate" : "service",
        slot,
        "across",
        u,
        [-face, -back],
        [foot, top],
        {
          skip: ">",
          ...(top - foot > 2 && { soft: HEAVY }),
          ...(look.skin && { box: [u[0], v[0], u[1], v[1]] }),
          shade,
          ...look,
        },
      );
    },
    lamp = (slot: "emit_a" | "emit_b", u: Range, v: Range, depth: number) => {
      if (v[1] > cut) return;
      pen.box(
        "hull.line",
        "light",
        slot,
        "across",
        u,
        [-depth - 0.35, -depth],
        v,
        { skip: ">" },
      );
      pen.lamp((u[0] + u[1]) / 2, -depth - 2, (v[0] + v[1]) / 2, 3, slot);
    },
    pipe = (z: number, r: number, u: Range, depth: number) => {
      if (z + r < cut)
        pen.strip(
          "hull.pipe",
          "service",
          "metal",
          octagon([-depth - r, r - depth], [z - r, z + r], r),
          u,
          [0, 0],
        );
    },
    /** A box under the bay, on the foot of the hull. */
    under = (u: Range, slot: "emit_a" | "emit_b") => {
      if (!hangs) return;
      block("hull.post", "secondary", u, [foot - 1, foot + 5], [2, 6]);
      const c = (u[0] + u[1]) / 2;
      lamp(slot, [c - 2.5, c + 2.5], [foot + 1.4, foot + 2.6], 6);
    },
    m = Math.round((a + b) / 2),
    all: Range = [low, high],
    // Between two bays one sees the hull behind them.
    whole: Range = [a + 0.6, b - 0.6],
    back: Range = [a + 1.3, b - 1.3];
  if (h < 9 || w < 20)
    return block("hull.plate", main, whole, all, [0, 3], { skin: "rail" });
  switch (kind) {
    case "step": {
      // Armour that hangs over a recess with a line of light.
      block("hull.plate", main, whole, [at(0.46), high], [0, 8], {
        skin: "panel",
      });
      block("hull.deep", "secondary", back, [low, at(0.46)], [0, 1], {
        skin: "bay",
      });
      pipe(at(0.13), 1.55, [a + 1, b - 1], 3);
      pipe(at(0.28), 1.1, [a + 1, b - 1], 2.8);
      for (const u of [a + 5, b - 10])
        block("hull.post", "secondary", [u, u + 5], [foot, at(0.46)], [0, 6]);
      lamp("emit_a", [a + 13, b - 13], [at(0.38) + 0.4, at(0.38) + 1.5], 1);
      under([m - 7, m + 7], "emit_b");
      break;
    }
    case "louvre":
      // A vent box in a recess, under a strong lintel.
      block("hull.deep", "secondary", back, all, [0, 1], { skin: "panel" });
      block(
        "hull.plate",
        "primary",
        [a + 3, b - 3],
        [at(0.08), at(0.78)],
        [1, 7],
        {
          skin: "louvre",
          cut: 2,
        },
      );
      block("hull.plate", other, [a + 1, b - 1], [at(0.86), high], [1, 8], {
        skin: "rail",
      });
      lamp("emit_b", [m - 6, m + 6], [at(0.8), at(0.8) + 1.1], 1);
      under([a + 5, a + 17], "emit_a");
      break;
    case "lid":
      // A hatch between two posts.
      block("hull.deep", "secondary", back, all, [0, 1]);
      for (const u of [a + 0.6, b - 4.6])
        block("hull.post", "secondary", [u, u + 4], [foot, high], [0, 7], {
          skin: "rail",
        });
      block(
        "hull.plate",
        bright ? "accent" : "primary",
        [a + 5.4, b - 5.4],
        [at(0.04), at(0.82)],
        [1, 6],
        { skin: "lid", cut: 2 },
      );
      block("hull.plate", main, [a + 3, b - 3], [at(0.88), high], [1, 8]);
      lamp("emit_b", [m - 4, m + 4], [at(0.83) + 0.2, at(0.83) + 1], 1);
      break;
    case "service": {
      // An open bay: pipes and a box deep in the hull.
      block("hull.bay", "metal", back, all, [0, 1], {
        skin: "bay",
        soft: undefined,
      });
      for (const u of [a + 0.6, b - 6.6]) {
        block("hull.plate", other, [u, u + 6], [foot + 1, high], [0, 8], {
          skin: "rail",
        });
        lamp("emit_b", [u + 2.3, u + 3.7], [at(0.24), at(0.62)], 8);
      }
      for (const [z, r] of [
        [at(0.16), 1.7],
        [at(0.36), 1.2],
      ] as const)
        pipe(z, r, [a + 6.6, b - 6.6], 3.4);
      const side = hash01(seed, "box") < 0.5 ? a + 9 : b - 21;
      block("hull.plate", main, [side, side + 12], [at(0.5), at(0.8)], [1, 5], {
        skin: "plate",
      });
      block("hull.plate", main, [a + 4, b - 4], [at(0.87), high], [1, 6], {
        skin: "rail",
      });
      lamp("emit_a", [m - 5, m + 5], [at(0.84) - 0.4, at(0.84) + 0.6], 1);
      break;
    }
    case "pod": {
      // A strong box that stands far out, with its cable and its bracket.
      block("hull.deep", "secondary", back, all, [0, 2], { skin: "panel" });
      block(
        "hull.pod",
        "primary",
        [a + 5, b - 5],
        [at(0.26), at(0.88)],
        [2, 9.8],
        {
          cut: 2.5,
          skin: "plate",
        },
      );
      block(
        "hull.post",
        "secondary",
        [a + 3, b - 3],
        [at(0.46), at(0.62)],
        [2, 8],
      );
      for (const u of [a + 8, b - 14])
        block("hull.post", "secondary", [u, u + 6], [foot, at(0.26)], [0, 6]);
      lamp("emit_a", [m - 1, m + 1], [at(0.36), at(0.7)], 9.8);
      break;
    }
    default:
      // A plate with a second one bolted on it.
      block("hull.plate", main, whole, all, [0, 4], { skin: "panel" });
      block(
        "hull.plate",
        dark || hash01(seed, "two") < 0.3 ? other : main,
        [a + 5, b - 5],
        [at(0.24), at(0.76)],
        [4, 8],
        { skin: "plate", cut: 3 },
      );
      for (const u of [a + 8, b - 14])
        block("hull.post", "secondary", [u, u + 6], [foot, at(0.24)], [0, 7]);
      lamp("emit_b", [m - 5, m + 5], [at(0.83), at(0.83) + 1.1], 4);
  }
}
/** Where wings grow out of this side, along it. */
function wingsOn(
  input: StructureInput,
  volume: StructureVolume,
  a: Pt2,
  b: Pt2,
): Range[] {
  const frame = frameOf(a, b),
    length = lengthOf(a, b) * TEXELS,
    out: Range[] = [];
  for (let u = 4; u < length; u += 8) {
    const beside = toPlan(frame, u, -8);
    if (
      !input.volumes.some(
        (v) =>
          v !== volume && v.z[1] > volume.z[0] && holds(v.outline, ...beside),
      )
    )
      continue;
    const last = out.at(-1);
    if (last && last[1] >= u - 4) last[1] = u + 4;
    else out.push([u - 4, u + 4]);
  }
  return out;
}
/** Starboard or port, by the way a side looks. */
const halfOf = (a: Pt2, b: Pt2) =>
  Math.cos(frameOf(a, b).turn) > 0 ? "s" : "p";
/** What is mounted on this side, along it; `below`: only what reaches down there. */
function sideMounts(
  { mounts }: StructureInput,
  a: Pt2,
  b: Pt2,
  below = Infinity,
) {
  const { turn } = frameOf(a, b),
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    length = lengthOf(a, b) * TEXELS;
  return mounts.flatMap(({ on, at, cells, door, z }): Range[] => {
    if (on !== "side" || !(door || below > 1e3 || (z && z[0] < below)))
      return [];
    const [dx, dy] = [at[0] - a[0], at[1] - a[1]],
      along = (dx * c + dy * s) * TEXELS,
      half = (cells[0] * TEXELS) / 2 + 1;
    return Math.abs(dy * c - dx * s) * TEXELS < 1 &&
      along > -1 &&
      along < length + 1
      ? [[along - half, along + half]]
      : [];
  });
}
/** Where the name board stands on a side: in the middle of its longest free part. */
function boardOn(
  length: number,
  letters: number,
  low: readonly Range[],
): Range | undefined {
  const most = letters * 9 + 14;
  let at = 0,
    best: Range = [0, 0];
  for (const [a, b] of [
    ...[...low].sort((p, q) => p[0] - q[0]),
    [length, length] as Range,
  ]) {
    if (a - at > best[1] - best[0]) best = [at, a];
    at = Math.max(at, b);
  }
  const least = letters * 4.2 + 12,
    free = best[1] - best[0],
    // A short side gives the board a little more of its length.
    w = Math.min(most, free - 10 < least ? free - 8 : free - 10);
  if (w < least) return undefined;
  const m = (best[0] + best[1]) / 2;
  return [Math.round(m - w / 2), Math.round(m + w / 2)];
}
/** The name stands once on each half of a ship, on the free side nearest to the bow
 * that does not look straight ahead. */
function nameSides(
  input: StructureInput,
  volume: StructureVolume,
  covered: readonly boolean[],
) {
  const { outline } = volume,
    out = new Map<number, Range>();
  if (!input.name || !input.belly || !volume.rooms) return out;
  for (const half of [-1, 1]) {
    let best = -1,
      far = -Infinity;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!,
        turn = turnOf(a, b),
        x = (a[0] + b[0]) / 2;
      if (
        covered[i] ||
        curveAt(outline, i) ||
        // It looks to starboard (-1) or to port.
        -Math.cos(turn) * half < 0.3 ||
        x <= far ||
        !boardOn(lengthOf(a, b) * TEXELS, input.name!, [
          ...sideMounts(input, a, b),
          ...wingsOn(input, volume, a, b),
        ])
      )
        return;
      [best, far] = [i, x];
    });
    if (best >= 0) {
      const a = outline[best]!,
        b = outline[(best + 1) % outline.length]!;
      out.set(
        best,
        boardOn(lengthOf(a, b) * TEXELS, input.name, [
          ...sideMounts(input, a, b),
          ...wingsOn(input, volume, a, b),
        ])!,
      );
    }
  }
  return out;
}
export function hullSides(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline, nose } = volume,
    // Wings keep their height: only what stands over a room is cut away.
    cut = volume.rooms ? (input.cut ?? Infinity) : Infinity,
    [z0, full] = volume.z,
    z1 = Math.min(full, cut),
    tall = full - z0 >= 24,
    skirt = tall ? 7 : 3,
    open = cut < full,
    rim = tall ? (open ? CUT_RIM : 6) : 3,
    xs = outline.map((p) => p[0]),
    [west, east] =
      volume.rooms && input.baseBox
        ? [input.baseBox[0], input.baseBox[2]]
        : [Math.min(...xs), Math.max(...xs)],
    /** A ship is dark at its stern and at its bow. */
    darkAt = (x: number) =>
      !!input.front &&
      ((x - west) / (east - west) < 0.2 || (x - west) / (east - west) > 0.84),
    turns = outline.map((a, i) =>
      turnOf(a, outline[(i + 1) % outline.length]!),
    ),
    /** Another part of the ship stands right behind this side. */
    covered = outline.map((a, i) => {
      const b = outline[(i + 1) % outline.length]!,
        [x, y] = toPlan(frameOf(a, b), (lengthOf(a, b) * TEXELS) / 2, -2);
      return input.volumes.some(
        (v) =>
          v !== volume &&
          v.z[0] <= z0 &&
          v.z[1] >= full &&
          holds(v.outline, x, y),
      );
    });
  const named = nameSides(input, volume, covered),
    numbers = sideNumbers(
      outline,
      volume.rooms ? input.baseOutline : undefined,
    ),
    /** How many sides the plan of this ship has. */
    planned = (volume.rooms && input.baseOutline ? input.baseOutline : outline)
      .length,
    /** Tall blocks of armour, from the lower hull to the rim. */
    pod = !volume.rooms && full - z0 >= POD_HEIGHT,
    heavy = !!input.belly && (volume.rooms || pod) && tall,
    /** Once on each half of a ship: the red door and the number. */
    seen = new Set<string>(),
    /** Ordinary bays of a half that has no plate with emblem and number yet. */
    waiting: { half: string; w: number; draw: (marked: boolean) => void }[] =
      [],
    depth = depthOf(input),
    /** One place for a tall block at most on this half: the red door takes it. */
    lonely = (half: string) =>
      outline.flatMap((a, i) => {
        const b = outline[(i + 1) % outline.length]!;
        if (
          covered[i] ||
          named.has(i) ||
          curveAt(outline, i) ||
          halfOf(a, b) !== half
        )
          return [];
        let at = 0;
        const length = lengthOf(a, b) * TEXELS,
          taken = [...sideMounts(input, a, b), ...wingsOn(input, volume, a, b)]
            .sort((p, q) => p[0] - q[0])
            .concat([[length, length]]);
        return taken.filter(([u, v]) => {
          const free = u - at;
          at = Math.max(at, v);
          return free >= 42;
        });
      }).length < 2;
  outline.forEach((a, i) => {
    const n = outline.length,
      b = outline[(i + 1) % n]!,
      length = lengthOf(a, b) * TEXELS,
      frame = frameOf(a, b),
      pen = new Pen(out, "outside", frame, undefined, depth),
      { nr, seed: sideSeed } = numbers[i]!;
    if (covered[i]) {
      // While walking the other part is cut lower: its neighbour shows a side.
      const free = input.cut ?? full;
      if (free < full && !volume.rooms)
        pen.box(
          "hull.brow",
          "plate",
          "secondary",
          "across",
          [0, length],
          [-1.2, 0],
          [free, full - 1],
          { skip: ">" },
        );
      return;
    }
    // Beside a covered side a strip ends square, against the other part.
    const ends = mitreOf(outline, i).map((by, k) =>
        covered[(i + (k ? 1 : n - 1)) % n] ? 0 : by,
      ) as Range,
      curve = curveAt(outline, i),
      /** Ends of a strip that covers part of this side. */
      endsOf = (u: number, v: number): Range => [
        u < 0.01 ? ends[0] : 0,
        v > length - 0.01 ? ends[1] : 0,
      ],
      glass = volume.glass.includes(i) && tall,
      slanted = glazingOf(nose, i),
      /** Upright glass goes down to the floor. */
      foot = slanted?.upright ? 2.5 : skirt,
      // Sides that meet in an inner corner cross: none has the height of the next.
      own =
        0.1 +
        0.1 * (nr === planned - 1 && planned % 3 === 1 ? 3 : nr % 3) +
        0.05 * (Math.floor(nr / 3) % 2) +
        0.017 * (Math.floor(nr / 6) % 3) +
        (curve ? 0.047 + 0.013 * (nr % 7) : 0) +
        0.037 * input.volumes.indexOf(volume),
      // Nothing hangs under an engine pod.
      knee = pod ? z0 : z0 - Math.round((input.belly ?? 0) * 0.52) - 3,
      half = halfOf(a, b),
      /** It looks along the ship: a plate there is not one for this half. */
      end = Math.abs(Math.cos(frame.turn)) < 0.5,
      plate = `sign:${half}${end ? ":end" : ""}`,
      belt: Range = [
        z0 + skirt + 1 + own,
        z1 - rim - (open && tall ? 0 : 1) - own,
      ],
      bays: Belt = {
        // A lower hull closes to the armour: nothing hangs under a bay.
        foot: input.belly ? belt[0] : z0 + 1 + own,
        hangs: !input.belly,
        low: belt[0],
        high: tall ? full - 7 - own : belt[1],
        cut: belt[1],
      },
      sill = slanted
        ? slanted.profile[0]![1]
        : Math.min(input.floor + 11, belt[1]);
    const mounts = input.mounts
      .filter((m) => m.on === "side")
      .map((m) => {
        const c = Math.cos(frame.turn),
          s = Math.sin(frame.turn),
          dx = m.at[0] - a[0],
          dy = m.at[1] - a[1];
        return {
          m,
          along: (dx * c + dy * s) * TEXELS,
          off: (dy * c - dx * s) * TEXELS,
        };
      })
      .filter(
        ({ along, off }) =>
          Math.abs(off) < 1 && along > -1 && along < length + 1,
      )
      .sort((p, q) => p.along - q.along);
    /** The side without its doorways: those are open from the floor up. */
    const closed: Range[] = [];
    let start = 0;
    for (const { m, along } of mounts) {
      if (!m.door) continue;
      closed.push([start, along - m.cells[0] * 8]);
      start = along + m.cells[0] * 8;
      pen.box(
        "hull.core",
        "core",
        "dark",
        "across",
        [along - m.cells[0] * 8, start],
        [0, 2],
        [0, input.floor - 1],
        { skip: ">|", shade: 0.9 },
      );
      // Over the door, seen from outside.
      if (!open)
        pen.box(
          "hull.core",
          "core",
          "dark",
          "across",
          [along - m.cells[0] * 8, start],
          [0, 2],
          [36, z1],
          { skip: ">|", shade: 0.9 },
        );
    }
    closed.push([start, length]);
    for (const [u, v] of closed) {
      if (v - u < 1) continue;
      // The hull behind everything; a room has its own lining inside.
      pen.box(
        "hull.core",
        "core",
        "dark",
        "across",
        [u, v],
        [0.1, 2],
        [volume.rooms ? 0 : z0, glass ? sill : z1],
        { skip: ">|", shade: 0.9 },
      );
      pen.strip(
        "hull.skirt",
        "plate",
        glass && !slanted?.upright ? "primary" : "secondary",
        [
          [0, z0 + foot],
          [-3, z0 + foot],
          [-3, z0 + foot / 2],
          [-1, z0],
          [0, z0],
        ],
        [u, v],
        endsOf(u, v),
        { hide: [4], skin: "foot" },
      );
      if (!open || glass) continue;
      // The top of the cut wall.
      pen.box(
        "hull.rail",
        "frame",
        "secondary",
        "up",
        [u, v],
        [-2.4, 2],
        [z1 - 2, z1 + 0.1],
        { soft: EDGE, skip: "<" },
      );
    }
    if (input.belly && volume.rooms)
      belly(pen, {
        length,
        ends,
        top: z0,
        deep: input.belly,
        seed: `${input.id}:${volume.id}:${sideSeed}`,
        curve,
        // Many sides of a curve reach under the ship at one place.
        own: own + (curve ? 0.0011 * nr : 0),
        low: sideMounts(input, a, b, z0 + 8),
        within: roomBehind(
          input.volumes.map((v) => v.outline),
          outline,
          i,
          ends,
          28,
        ),
        bare: heavy,
        ...(slanted?.upright && { glazed: true, gilded: !!input.crystals }),
        ...(heavy &&
          !glass &&
          !input.crystals &&
          curve &&
          curve.plates <= 3 && { tightSeam: true }),
        dark: (u) => darkAt(a[0] + (Math.cos(frame.turn) * u) / TEXELS),
      });
    // The armour stays as thick as it is when the roof is open.
    if (open && tall && !glass)
      cutRim(pen, {
        length,
        ends,
        top: z1,
        seed: `${input.id}:${volume.id}:rim:${sideSeed}`,
        curve,
        // Its edges are thin: the heights differ by less there.
        own: own * 0.7,
        closed,
      });
    const top: Range = glass ? [belt[0], sill - 1] : belt;
    let from = 0,
      afterDoor = false,
      runs = 0;
    if (slanted) {
      noseSide(pen, volume, slanted, i, {
        length,
        chin: [input.belly ? z0 + 6 : z0 + 1, sill - 2],
        ends,
        own,
        cut,
        dark: !heavy && darkAt((a[0] + b[0]) / 2),
      });
      if (heavy && !curve) {
        const board = named.get(i),
          high = Math.min(sill - 2.5, cut),
          // Boards that meet round a corner keep a hand of air between them.
          air = ends.map((by) => 2 + Math.abs(by) * ARMOUR) as Range;
        if (board)
          armourChin(
            pen,
            board,
            { z: [knee, high], own, gilded: !!input.crystals },
            "name",
          );
        else
          armourChin(pen, [air[0], length - air[1]], {
            z: [knee, Math.min(high, 14)],
            own,
          });
      }
      return;
    }
    if (curve) {
      const [low, high] = top;
      // Glass and gold have smooth curves; a large round corner of any other ship
      // is built as strongly as its straight sides.
      if (heavy && !glass && !input.crystals && curve.plates > 3 && high > 30)
        roundCorner(pen, length, ends, curve, [knee, high], own);
      else
        curvedSide(
          pen,
          length,
          ends,
          curve,
          [low, high],
          bays,
          heavy ? knee : undefined,
          Boolean(heavy && !glass && !input.crystals && curve.plates <= 3),
        );
    }
    const bay = {
        z: [knee, full - 6.6] as Range,
        cut: open ? belt[1] : Infinity,
        own,
        patched: input.patched,
        steel: input.works === "heavy",
        checks: !!input.checks && !input.small,
        gilded: !!input.crystals,
        pod,
      },
      /** Heavy blocks from one mount or corner to the next. */
      armour = (from: number, to: number) => {
        // In an inner corner the blocks of both sides would cross.
        const lo =
            from < 0.01
              ? Math.max(1.37, -ends[0] * ARMOUR + 1.37)
              : from + 1.37,
          hi =
            to > length - 0.01
              ? length - Math.max(1.41, ends[1] * ARMOUR + 1.41)
              : to - 1.41,
          board = named.get(i),
          wings = wingsOn(input, volume, a, b),
          /** Seen from beside the ship: it looks astern, or a wing or a pod is before it. */
          hidden = (u: number) =>
            Math.sin(frame.turn) < -0.5 ||
            [2, 4, 6].some((out) => {
              const [x, y] = toPlan(frame, u, -out * TEXELS);
              return input.volumes.some((o) => holds(o.outline, x, y));
            }),
          run = (u: number, v: number, seed: string) => {
            if (v - u < 7) return;
            // Behind a wing stands nothing that one should see.
            const wing = wings.find(([p, q]) => p < v - 1 && q > u + 1);
            const [p, q] = wing
                ? [Math.max(wing[0], u), Math.min(wing[1], v)]
                : [u, v],
              under: Range = [p - u >= 7 ? p : u, v - q >= 7 ? q : v],
              whole = under[0] === u && under[1] === v;
            if (p - u >= 7) run(u, p, `${seed}:a`);
            const written =
              !!wing &&
              under[1] - under[0] >= (input.small ? 28 : 60) &&
              ((input.patched && !whole) || (input.small && input.front)) &&
              !["sign", "slogan"].some((kind) => seen.has(`${kind}:${half}`)) &&
              lonely(half);
            if (written) {
              // The large number of a raider or a shuttle under its wing, where this half has no
              // other board.
              seen.add(`slogan:${half}`).add(`number:${half}`);
              armourChin(
                pen,
                [under[0] + 3, under[1] - 3],
                { z: [knee, 14.5], own, gilded: !!input.crystals },
                "number",
              );
              armourBay(pen, "over", under, { ...bay, seed: `${seed}:w` });
            } else if (wing && !whole) run(...under, `${seed}:w`);
            if (wing && (written || !whole)) {
              if (v - q >= 7) run(q, v, `${seed}:b`);
              return;
            }
            const long = !wing && v - u >= 76,
              want = {
                pod,
                great: length >= GREAT_SIDE,
                cargo: !wing && v - u >= 44 && !seen.has(`cargo:${half}`),
                sign: long && !!input.front && !seen.has(plate),
                slogan:
                  !wing &&
                  v - u >= 38 &&
                  !!input.front &&
                  !seen.has(`slogan:${half}`),
              };
            let at = u;
            for (const { kind, w } of armourBays(v - u, seed, want)) {
              if (["cargo", "sign", "slogan"].includes(kind))
                seen.add(kind === "sign" ? plate : `${kind}:${half}`);
              const place: Range = [at, at + w],
                look = {
                  ...bay,
                  seed: seed + at,
                  afterDoor: afterDoor && at === lo && input.words,
                };
              at += w;
              if (
                input.front &&
                volume.rooms &&
                !wing &&
                !end &&
                w >= PLATE_NEEDS &&
                kind !== "sign" &&
                (kind !== "slogan" || !input.words) &&
                !seen.has(plate)
              )
                waiting.push({
                  half,
                  // A board without words of its own shows the number already: there the whole
                  // plate loses nothing. Where nothing else is left in plain sight the red door
                  // carries both itself, or else the plate over the name. A great slab stays.
                  w:
                    kind === "slab"
                      ? 0
                      : hidden(at - w / 2)
                        ? 0.2
                        : kind === "slogan"
                          ? 60
                          : kind === "cargo"
                            ? 1
                            : Math.min(w, 56),
                  draw: (marked) =>
                    kind === "cargo"
                      ? armourBay(pen, kind, place, { ...look, marked })
                      : armourBay(pen, marked ? "sign" : kind, place, look),
                });
              else armourBay(pen, kind, place, look);
            }
          },
          name = `${input.id}:${volume.id}:${sideSeed}:${from}`;
        if (board && board[0] >= from && board[1] <= to) {
          run(lo, board[0] - 3, name);
          armourChin(
            pen,
            board,
            { z: [knee, 14.5], own, gilded: !!input.crystals },
            "name",
          );
          const over = (marked: boolean) =>
            armourBay(pen, "over", board, { ...bay, seed: name, marked });
          if (
            input.front &&
            !end &&
            board[1] - board[0] >= 36 &&
            !seen.has(plate)
          )
            waiting.push({ half, w: 0.5, draw: over });
          else over(false);
          run(board[1] + 3, hi, `${name}:b`);
        } else run(lo, hi, name);
      };
    const plates = (to: number) => {
      if (curve) return;
      if (to - from < 1) return;
      if (heavy && !glass) {
        armour(from, to);
        from = to;
        return;
      }
      let u = from;
      const blocks = hullBlocks(
        to - from,
        `${input.id}:${volume.id}:${sideSeed}:${from}`,
        to - from >= 64 ? runs++ : 0,
      );
      blocks.forEach((block, k) => {
        const range: Range = [u, u + block.w];
        hullBlock(
          pen,
          block,
          range,
          glass ? { ...bays, high: top[1], cut: top[1] } : bays,
          `${input.id}:${sideSeed}:${k}`,
          blocks.findIndex(({ kind }) => kind === "lid") === k,
          darkAt(a[0] + (Math.cos(frame.turn) * (u + block.w / 2)) / TEXELS),
        );
        u += block.w;
      });
      from = to;
    };
    for (const { m, along } of mounts) {
      const half = (m.cells[0] * TEXELS) / 2,
        lo = Math.max(0, Math.round(along - half)),
        hi = Math.min(length, Math.round(along + half));
      if (from < lo) plates(lo);
      from = hi;
      afterDoor = !!m.door;
      if (m.door)
        hullDoor(
          new Pen(out, "outside", frame, `door:${m.id}`),
          [lo, hi],
          [input.floor, z1],
          input,
        );
      else mountFrame(pen, [lo, hi], m.z ?? belt, belt);
      // One small engine in the middle of a stern gets a house of its own.
      if (
        m.engine &&
        heavy &&
        mounts.length === 1 &&
        lo >= HOUSE_NEEDS &&
        length - hi >= HOUSE_NEEDS
      )
        engineHouse(
          pen,
          [lo, hi],
          m.z ?? belt,
          [0, length],
          input,
          open ? belt[1] : Infinity,
          own,
        );
    }
    plates(length);
    if (glass) {
      const high = open ? z1 - 2 : z1 - rim;
      pen.strip(
        "glass.sill",
        "frame",
        "secondary",
        bevelled([-2, 3], [sill - 1, sill + 1]),
        [0, length],
        ends,
      );
      pen.box(
        "glass.pane",
        "glass",
        "glass",
        "across",
        [0, length],
        [0, 1],
        [sill + 1, high],
        { skip: "|" },
      );
      const panes = Math.max(1, Math.round(length / 24));
      for (let k = 0; k <= panes; k++) {
        // On a curve one rib for each plate below it.
        if (
          curve &&
          !(k === 0 && curve.first) &&
          !(k === panes && ends[1] <= -Math.tan(SMOOTH / 2))
        )
          continue;
        const u = Math.min(
          Math.max(Math.round((k / panes) * length), 1),
          Math.floor(length) - 1,
        );
        pen.box(
          "glass.rib",
          "frame",
          "secondary",
          "up",
          [u - 1, u + 1],
          [-1, 2],
          [sill + 1, high],
          { skip: "<>" },
        );
      }
      if (open)
        pen.strip(
          "glass.rail",
          "frame",
          "secondary",
          bevelled([-1, 3], [z1 - 2, z1]),
          [0, length],
          ends,
        );
    }
    // The band under the edge of the roof.
    if (!open)
      pen.strip(
        "hull.brow",
        "plate",
        glass ? "primary" : "secondary",
        rectangle([-1.2, 0], [z1 - rim - 1.2, z1 - 2]),
        [0, length],
        ends,
        { hide: [1] },
      );
    // What two sides leave open at an outer corner.
    const next = turns[(i + 1) % n]!,
      by = bendAt(outline, i + 1);
    if (by >= SMOOTH && !covered[(i + 1) % n]) {
      const at = new Pen(out, "outside", { x: b[0], y: b[1], turn: turns[i]! }),
        reach = Math.tan(by / 2);
      // On a player-added 1 m acute slope tip (e.g. slope1 135°), chamfer the corner cap instead
      // of extending a needle post far out into space (#940).
      const sharpShort =
        heavy &&
        volume.rooms &&
        by > 2.0 &&
        Math.min(lengthOf(a, b), lengthOf(b, outline[(i + 2) % n]!)) <= 1.5;
      // One strong post round the corner, as deep as the plates beside it.
      const r = (heavy ? 9.4 : tall ? 6.4 : 3.4) * depth,
        arm = reach * r + (heavy ? 4.5 : tall ? 7 : 3),
        pad = 2.5,
        cap = Math.min(reach, 0.75) * r,
        [c, s] = [Math.cos(by), Math.sin(by)];
      at.prism(
        "hull.corner",
        "frame",
        (!heavy && darkAt(b[0])) || (heavy && input.works === "heavy")
          ? "secondary"
          : "primary",
        "up",
        sharpShort
          ? [
              [-pad, 0],
              [-pad, -r],
              [cap, -r],
              [s * r - c * cap, -c * r - s * cap],
              [c * pad + s * r, s * pad - c * r],
              [c * pad, s * pad],
              [0, 0],
            ]
          : [
              [-(arm - reach * r), 0],
              [-(arm - reach * r), -r],
              [reach * r, -r],
              [c * (arm - reach * r) + s * r, s * (arm - reach * r) - c * r],
              [c * (arm - reach * r), s * (arm - reach * r)],
              [0, 0],
            ],
        [heavy ? knee - 1 : z0 + 2, z1 - (open && !tall ? 0 : rim - 0.4)],
        {
          soft: tall ? HEAVY : [0.3, 0.5],
          skip: "<",
          hide: sharpShort ? [5, 6] : [4, 5],
          skin: "plain",
        },
      );
    }
  });
  // Lamps, doors and nozzles leave some sides no long free stretch: then the plate with
  // emblem and number takes the best ordinary bay that is left on its half (#1876).
  for (const half of new Set(waiting.map((bay) => bay.half))) {
    const bays = waiting.filter((bay) => bay.half === half),
      best = Math.max(...bays.map(({ w }) => w)),
      taken =
        best && !seen.has(`sign:${half}`) && !seen.has(`number:${half}`)
          ? bays.find(({ w }) => w === best)
          : undefined;
    for (const bay of bays) bay.draw(bay === taken);
  }
}
/** One short side of a curve. Its plate runs on into the next side; only where a
 * plate ends there is a gap, as between the plates of a straight side. */
function curvedSide(
  pen: Pen,
  length: number,
  ends: Range,
  { plate, plates, first, last }: NonNullable<ReturnType<typeof curveAt>>,
  [low, high]: Range,
  { high: full }: Belt,
  /** The armour starts down there, on the lower hull. */
  knee?: number,
  tightSeam = false,
) {
  // Under a window there is only the foot.
  if (high - low < 1) return;
  // Thin seams: all plates together are one armoured corner.
  const smoothM = Math.tan(SMOOTH / 2),
    smoothFirst = Boolean(
      tightSeam && first && plate > 0 && ends[0] > 0 && ends[0] < smoothM,
    ),
    smoothLast = Boolean(
      tightSeam &&
      last &&
      plate < plates - 1 &&
      ends[1] < 0 &&
      -ends[1] < smoothM,
    ),
    gap = knee === undefined ? 0.3 : 0.5,
    span: Range = [
      first ? (smoothFirst ? 0.25 : gap) : 0,
      last ? length - (smoothLast ? 0.25 : gap) : length,
    ],
    foot = knee ?? low,
    meet: Range = [
      first && !smoothFirst ? 0 : ends[0],
      last && !smoothLast ? 0 : ends[1],
    ],
    tall = full - low >= 12,
    step = low + (full - low) * 0.55;
  pen.strip(
    "hull.plate",
    "plate",
    tall ? "primary" : "secondary",
    tall && step + 4 < high
      ? [
          [0, low],
          [0, high],
          [1.2 - 8, high],
          [-8, high - 1.2],
          ...(knee === undefined
            ? ([
                [-8, step],
                [-5, step - 2],
                [-5, low + 1],
                [-4, low],
              ] as Pt2[])
            : ([
                [-8, step - 5],
                [-11, step - 7],
                [-11, foot + 2],
                [-9, foot],
                [-6, foot],
                [-6, low],
              ] as Pt2[])),
        ]
      : [
          [0, low],
          [0, high],
          [-4, high],
          [-5, high - 1],
          [-5, low + 1],
          [-4, low],
        ],
    span,
    meet,
    { skip: `${first ? "" : "<"}${last ? "" : ">"}`, skin: "rail", hide: [0] },
  );
  // A lamp low in every second plate.
  if (tall && plate % 2 && !first && !last && length > 5)
    pen.box(
      "hull.line",
      "light",
      "emit_b",
      "across",
      [0.8, length - 0.8],
      [-5.35, -5],
      [low + 4, low + 5.4],
      { skip: ">" },
    );
}
/** One short side of a large round corner: heavy plates at its ends, open machinery
 * between them, and a dark column with a lamp where two of them meet. */
function roundCorner(
  pen: Pen,
  length: number,
  ends: Range,
  { plate, plates, nth, first, last }: NonNullable<ReturnType<typeof curveAt>>,
  [low, high]: Range,
  own: number,
) {
  const spanOf = (gap: number): Range => [
      first ? gap : 0,
      last ? length - gap : length,
    ],
    span = spanOf(0.5),
    meet: Range = [first ? 0 : ends[0], last ? 0 : ends[1]],
    skip = `${first ? "" : "<"}${last ? "" : ">"}`,
    band = (
      part: string,
      slot: StructureSlot,
      out: number,
      [a, b]: Range,
      skin?: string,
    ) =>
      pen.strip(
        part,
        "plate",
        slot,
        [
          [0, a],
          [0, b],
          [1.2 - out, b],
          [-out, b - 1.2],
          [-out, a + 1.2],
          [1.2 - out, a],
        ],
        // What lies behind ends a hair earlier: no two ends share a plane.
        part === "hull.deep" ? spanOf(0.9) : span,
        meet,
        { skip, hide: [0], ...(skin && { skin }) },
      ),
    line = (slot: "emit_a" | "emit_b", out: number, z: number) =>
      pen.strip(
        "hull.line",
        "light",
        slot,
        rectangle([-out - 0.4, -out], [z, z + 1.3]),
        span,
        meet,
        { hide: [1] },
      ),
    pipe = (slot: StructureSlot, r: number, z: number) =>
      pen.strip(
        "hull.pipe",
        "service",
        slot,
        octagon([-4.5 - r, r - 4.5], [z - r, z + r], r * 0.6),
        [0, length],
        ends,
      ),
    box = (
      part: string,
      slot: StructureSlot,
      out: number,
      z: Range,
      skin = "",
    ) =>
      pen.box(
        part,
        "service",
        slot,
        "across",
        [0.6, length - 0.6],
        [-out - own * 0.3, -4],
        z,
        { skip: ">", soft: HEAVY, ...(skin && { skin }) },
      ),
    solid = plate === 0 || plate === plates - 1;
  band("hull.plate", "primary", 12, [low, low + 11], "rail");
  band("hull.plate", "primary", 11, [high - 8, high], "rail");
  band("hull.deep", "secondary", solid ? 5 : 2, [low + 10, high - 7]);
  if (solid) {
    line("emit_b", 5, low + 12.4);
    band("hull.plate", "primary", 9.5, [low + 15, high - 11], "rail");
    line("emit_a", 5, high - 10);
    if (nth === 1)
      box("hull.pod", "secondary", 11, [low + 18, high - 14], "louvre");
  } else {
    pipe("metal", 2.4, low + 15);
    pipe("accent", 1.6, low + 21);
    pipe("primary", 2.4, low + 27);
    line("emit_a", 2, high - 9.6);
    if (nth === 1)
      box("hull.pod", "secondary", 9, [low + 12, high - 9], "vent");
  }
  if (last && plate < plates - 1) {
    // A strong column over the seam.
    pen.box(
      "hull.post",
      "service",
      "secondary",
      "across",
      [length - 2.6, length + 2.6],
      [-13.4 - own * 0.3, -1],
      [low + 3, high - 3],
      { skip: ">", soft: HEAVY, skin: "rail" },
    );
    pen.box(
      "hull.line",
      "light",
      "emit_b",
      "across",
      [length - 1.1, length + 1.1],
      [-13.8 - own * 0.3, -13.4 - own * 0.3],
      [low + 15, low + 27],
      { skip: ">" },
    );
  }
}
/** Frame and socket for a part on the side of the hull, flush with its tiles. */
function mountFrame(pen: Pen, [a, b]: Range, z: Range, belt: Range) {
  // What hangs under the hull has no frame on its side.
  const under = Math.min(z[1], belt[1]) - Math.max(z[0], belt[0]) < 5,
    z0 = under ? belt[1] : Math.max(z[0], belt[0]),
    z1 = under ? belt[1] : Math.min(z[1], belt[1]);
  for (const [v0, v1] of [
    [belt[0], z0],
    [z1, belt[1]],
  ] as const)
    if (v1 > v0)
      pen.box(
        "hull.plate",
        "plate",
        "secondary",
        "across",
        [a + 0.5, b - 0.5],
        [-3, 0],
        [v0, v1],
        {
          skip: ">",
          // A low strip has no room for soft corners.
          ...(v1 - v0 > 2 && { soft: HEAVY }),
          skin: "rail",
        },
      );
  if (under) return;
  // A hair smaller than its tiles, and a hair prouder than the ribs.
  for (const [u0, u1, v0, v1] of [
    [a + 0.1, b - 0.1, z0 + 0.1, z0 + 2],
    [a + 0.1, b - 0.1, z1 - 2, z1 - 0.1],
    [a + 0.1, a + 2, z0 + 2, z1 - 2],
    [b - 2, b - 0.1, z0 + 2, z1 - 2],
  ] as const)
    pen.box(
      "mount.frame",
      "frame",
      "secondary",
      "across",
      [u0, u1],
      [-5, 0],
      [v0, v1],
      { skip: ">", soft: HEAVY },
    );
  pen.box(
    "mount.socket",
    "service",
    "metal",
    "across",
    [a + 2, b - 2],
    [-1, 0],
    [z0 + 2, z1 - 2.2],
    { skip: ">", skin: "bay" },
  );
  // Two lamps show the socket in the dark.
  for (const u of [a + 1, b - 2])
    pen.box(
      "hull.line",
      "light",
      "emit_a",
      "across",
      [u - 0.3, u + 1.3],
      [-5.3, -5],
      [(z0 + z1) / 2 - 3, (z0 + z1) / 2 + 3],
      { skip: ">" },
    );
}
