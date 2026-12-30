/** Cockpits: slanted glass in thick frames (issue #509). One kind is a cross-section,
 * from the sill inwards up to the roof. It runs along the sides of any bow, or round
 * a small house on the roof, so it fits every width on the 1 m grid. The floor plan
 * and the hull line stay as they are: only what stands above the sill leans in. */
import { TEXELS, type Pt2, type StructureSlot } from "./layers";
import {
  type BuiltStructure,
  type Range,
  type StructureInput,
  type StructureVolume,
} from "./input";
import { withHood } from "./hood";
import { type Look, Pen, frameOf, lengthOf, octagon, turnOf } from "./pen";
import {
  areaOf,
  bendAt,
  curveAt,
  insetOutline,
  partsIn,
  sideNumbers,
} from "./outline";

export type CockpitKind =
  | "canopy"
  | "dome"
  | "strip"
  | "side"
  | "upright"
  | "bridge"
  | "bubble"
  | "hood";
interface Shape {
  /** (inwards, up), texels: from the sill to the edge of the roof. A standing person
   * fits below: at most 8 inwards at a height of 31. */
  profile: readonly Pt2[];
  /** Length of one pane along a side. */
  pane: number;
}
/** On the bow: heights over the deck datum, the last one is the roof. */
const BOW: Record<"canopy" | "dome" | "strip" | "side", Shape> = {
  // Two rows of large panes.
  canopy: {
    profile: [
      [0, 18],
      [7, 31],
      [25, 43],
    ],
    pane: 40,
  },
  // Three rows of facets, far back into the roof.
  dome: {
    profile: [
      [0, 16],
      [5, 28],
      [18, 38],
      [38, 43],
    ],
    pane: 36,
  },
  // One low band of glass over a high armoured chin.
  strip: {
    profile: [
      [0, 26],
      [17, 43],
    ],
    pane: 30,
  },
  side: {
    profile: [
      [0, 18],
      [7, 31],
      [23, 43],
    ],
    pane: 28,
  },
};
/** The canopy for one seat, on a bow of two to four metres: a short slope, small panes
 * and a finer frame, with glass on the first metre of both sides. */
const SMALL: Shape = {
    profile: [
      [0, 16],
      [5, 30],
      [16, 43],
    ],
    pane: 26,
  },
  SMALL_BOW = 4,
  SHOULDER_M = 0.5;
/** A front of glass that stands upright, from the floor to the edge of the roof,
 * with one bar across: panes as wide as the plates of a curve. */
const UPRIGHT: Shape = {
  profile: [
    [0, 8],
    [0, 29],
    [0, 43],
  ],
  pane: 26,
};
/** The line of light over the upright glass, under the edge of the roof. */
const LINTEL = 38.5;
/** On the roof: heights over the roof. */
const HOUSE: Record<"bridge" | "bubble", Shape & { band: number }> = {
  bridge: {
    band: 7,
    profile: [
      [0, 7],
      [11, 20],
    ],
    pane: 26,
  },
  bubble: {
    band: 4,
    profile: [
      [0, 4],
      [3, 12],
      [10, 17],
    ],
    pane: 30,
  },
};
const isBow = (kind: CockpitKind): kind is keyof typeof BOW => kind in BOW;

/** One run of glass along sides of a hull: its bow, or a bay window. */
export interface Glazing {
  profile: readonly Pt2[];
  pane: number;
  panes: readonly number[];
  /** Short pieces of the sides beside it, cut off by the slope of the glass. */
  cheeks: readonly number[];
  /** A place to sit behind it, no desks. */
  bay: boolean;
  /** It stands upright: the roof keeps its edge over it. */
  upright?: true;
  /** For one seat. */
  small?: true;
}
export interface Nose {
  runs: readonly Glazing[];
  /** Outline of the roof behind the glass. */
  roof: Pt2[];
  /** Its sides beside the end of the glass: a shoulder of the hull stands there. */
  steps: readonly number[];
  /** Its sides over the glass. */
  brows: readonly number[];
}
/** The glass over this side of the hull, or beside it. */
export const glazingOf = (nose: Nose | undefined, i: number) =>
  nose?.runs.find(
    ({ panes, cheeks }) => panes.includes(i) || cheeks.includes(i),
  );
export interface House {
  outline: Pt2[];
  shape: Shape & { band: number };
  /** Sides with glass; the others are armour. */
  glass: readonly number[];
}

/** The part of a cross-section below `z`. */
function below(profile: readonly Pt2[], z: number): Pt2[] {
  const out: Pt2[] = [];
  profile.forEach((p, i) => {
    if (p[1] <= z) return out.push(p);
    const q = profile[i - 1];
    if (q && q[1] < z)
      out.push([q[0] + ((p[0] - q[0]) * (z - q[1])) / (p[1] - q[1]), z]);
    return;
  });
  return out;
}
const cot = (by: number) => 1 / Math.tan(by);

/** A place between the ends of side `i` where a mount or a door is, texels from its
 * start; those stay out of the glass. */
function takenOn(input: StructureInput, outline: readonly Pt2[], i: number) {
  const a = outline[i]!,
    { turn } = frameOf(a, outline[(i + 1) % outline.length]!),
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    length = lengthOf(a, outline[(i + 1) % outline.length]!) * TEXELS;
  return input.mounts.flatMap(({ on, at, cells }): Range[] => {
    if (on !== "side") return [];
    const [dx, dy] = [at[0] - a[0], at[1] - a[1]],
      u = (dx * c + dy * s) * TEXELS,
      half = cells[0] * 8;
    // One that ends at the corner only touches the first side of a curve.
    return Math.abs(dy * c - dx * s) < 0.1 &&
      u > 0.5 - half &&
      u < length + half - 0.5
      ? [[u - half, u + half]]
      : [];
  });
}
/** Where the glass goes on the hull with the rooms, or on its roof. A changed hull is
 * compared with its plan as that looks with the same glass. */
export function withCockpit(input: StructureInput): StructureInput {
  const made = withGlass(input),
    base = input.baseOutline;
  if (!base || made === input) return made;
  const { baseOutline: _, ...plain } = input,
    volume = input.volumes.find((v) => v.rooms)!,
    numbers = sideNumbers(volume.outline, base),
    glass = volume.glass.flatMap((i) =>
      numbers[i]!.nr < base.length ? [numbers[i]!.nr] : [],
    ),
    plan = withGlass({
      ...plain,
      volumes: input.volumes.map((v) =>
        v === volume ? { ...v, outline: [...base], glass } : v,
      ),
    }).volumes.find((v) => v.rooms)!;
  return {
    ...made,
    baseOutline: plan.outline,
    baseRoof: plan.nose?.roof ?? plan.outline,
  };
}
function withGlass(input: StructureInput): StructureInput {
  const kind = input.cockpit,
    volume = input.volumes.find((v) => v.rooms);
  if (!kind || !volume) return input;
  if (kind === "hood") return withHood(input, volume);
  const nose =
    kind === "upright"
      ? uprightOf(input, volume)
      : isBow(kind)
        ? noseOf(input, volume, kind)
        : undefined;
  if (!nose && kind !== "upright" && !isBow(kind))
    return withHouse(input, volume, kind);
  if (!nose) return input;
  const next: StructureVolume = {
    ...volume,
    outline: nose.outline,
    glass: nose.runs.flatMap(({ panes, cheeks }) => [...panes, ...cheeks]),
    nose,
  };
  return {
    ...input,
    volumes: input.volumes.map((v) => (v === volume ? next : v)),
  };
}
/** Upright glass: every free side that looks ahead, and the whole of a curve there.
 * The hull line and the roof keep their shape. */
function uprightOf(
  input: StructureInput,
  volume: StructureVolume,
): (Nose & { outline: Pt2[] }) | undefined {
  const { outline } = volume,
    n = outline.length,
    rise = volume.z[1] - 43,
    clear = outline.map((a, i) => {
      const planned = volume.glass.includes(i),
        ahead = Math.sin(turnOf(a, outline[(i + 1) % n]!));
      return (
        !takenOn(input, outline, i).length &&
        (planned || ahead > (curveAt(outline, i) ? 0.02 : 0.25))
      );
    });
  const start = clear.findIndex((is, i) => is && !clear[(i + n - 1) % n]);
  if (start < 0) return;
  const runs: number[][] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (!clear[i]) continue;
    if (k && clear[(i + n - 1) % n]) runs.at(-1)!.push(i);
    else runs.push([i]);
  }
  const front = (run: readonly number[]) =>
      Math.max(...run.map((i) => outline[i]![0])),
    bow = Math.max(...runs.map(front));
  return {
    outline,
    runs: runs.map((panes) => ({
      profile: UPRIGHT.profile.map(([a, z], k): Pt2 => [
        a,
        k === UPRIGHT.profile.length - 1 ? z + rise : z,
      ]),
      pane: UPRIGHT.pane,
      panes,
      cheeks: [],
      bay: front(panes) < bow - 0.01,
      upright: true,
    })),
    roof: outline,
    steps: [],
    brows: [],
  };
}
function noseOf(
  input: StructureInput,
  volume: StructureVolume,
  kind: keyof typeof BOW,
): (Nose & { outline: Pt2[] }) | undefined {
  const rise = volume.z[1] - 43;
  let outline = [...volume.outline];
  const size = () => outline.length,
    at = (i: number) => outline[((i % size()) + size()) % size()]!,
    ahead = (i: number) => Math.sin(turnOf(at(i), at(i + 1))),
    free = (i: number) =>
      !takenOn(input, outline, ((i % size()) + size()) % size()).length;
  // The side that lies farthest ahead, and those beside it that look ahead too.
  let first = -1,
    far = -Infinity;
  outline.forEach((a, i) => {
    const x = (a[0] + at(i + 1)[0]) / 2;
    if (ahead(i) > 0.25 && free(i) && x > far) [first, far] = [i, x];
  });
  if (first < 0) return;
  let last = first;
  while (
    last - first < size() - 2 &&
    ahead(first - 1) > 0.25 &&
    free(first - 1)
  )
    first--;
  while (last - first < size() - 2 && ahead(last + 1) > 0.25 && free(last + 1))
    last++;
  // From here on the run starts at the first corner of the list.
  outline = outline.map((_, i) => at(first + i));
  let count = last - first + 1;
  const small =
    kind === "canopy" && at(count)[1] - at(0)[1] <= SMALL_BOW + 0.01;
  if (small) {
    // The pilot looks out to both sides as well.
    const part = (p: Pt2, q: Pt2): Pt2 | undefined => {
      const t = 1 / lengthOf(p, q);
      return t < 0.6
        ? [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
        : undefined;
    };
    const tail = part(at(count), at(count + 1)),
      head = part(at(0), at(-1)),
      clear = (side: number, from: number, to: number) =>
        takenOn(input, outline, side).every(
          ([a, b]) => b <= from + 0.5 || a >= to - 0.5,
        ),
      behind = lengthOf(at(-1), at(0)) * TEXELS;
    if (tail && clear(count, 0, 16)) outline.splice(++count, 0, tail);
    if (head && clear(size() - 1, behind - 16, behind)) {
      outline.unshift(head);
      count++;
    }
  }
  if (kind === "side") {
    // One half of the bow, and three metres of the side behind it.
    const ys = volume.outline.map((p) => p[1]),
      middle = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
    let k = 0;
    while (k < count && at(k + 1)[1] <= middle + 0.01) k++;
    if (k < count && at(k)[1] < middle - 0.99) {
      const [a, b] = [at(k), at(k + 1)],
        t = (middle - a[1]) / (b[1] - a[1]);
      outline.splice(k + 1, 0, [a[0] + (b[0] - a[0]) * t, middle]);
      k++;
    }
    if (k) count = k;
    const [p, q] = [at(-1), at(0)],
      l = lengthOf(p, q),
      stop = Math.max(
        0,
        ...takenOn(input, outline, size() - 1).map(([, b]) => b / TEXELS),
      ),
      back = Math.min(3, Math.floor(l - stop - 0.3));
    if (back >= 1) {
      const t = 1 - back / l;
      outline.unshift([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      count++;
    }
  }
  // Glass that the plan has farther back: bay windows.
  const planned = new Set(volume.glass.map((i) => volume.outline[i]!)),
    runs = [{ from: 0, count }];
  for (let i = count + 1; i < size() - 1; i++) {
    let k = i;
    while (k < size() - 1 && planned.has(outline[k]!) && free(k)) k++;
    if (k === i) continue;
    if (lengthOf(at(i), at(k)) >= 2) runs.push({ from: i, count: k - i });
    i = k;
  }
  const n = size(),
    ends = runs.map(({ from, count }) => [
      (from + n - 1) % n,
      (from + count) % n,
    ]),
    glazed = runs.map((run) => {
      const kindOf =
        small && !run.from
          ? SMALL
          : BOW[run.from && kind === "dome" ? "canopy" : kind];
      return {
        ...run,
        pane: kindOf.pane,
        ...glaze(
          input,
          outline,
          run,
          kindOf.profile.map(([a, z], k, all): Pt2 => [
            a,
            k === all.length - 1 ? z + rise : z,
          ]),
          // Two runs share the side between them.
          (side) =>
            ends.flat().filter((k) => k === side).length > 1 ? 0.4 : 0.8,
        ),
      };
    });
  const sides: { p: Pt2; run?: number; cheek?: true }[] = [],
    roof: { p: Pt2; step?: true; brow?: true }[] = [];
  /** Where the glass ends against a side that goes straight back, without room for a slope there: half
   * a metre of the bow stays roof. Without it the edge of the roof would run out and back on one
   * line, and the roof is lost. */
  const shoulder = (p: Pt2, edge: Pt2, bow: Pt2, side: Pt2): Pt2[] => {
    const [u, v] = [
      [edge[0] - p[0], edge[1] - p[1]],
      [side[0] - p[0], side[1] - p[1]],
    ] as [Pt2, Pt2];
    if (
      Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.02 ||
      u[0] * v[0] + u[1] * v[1] < 0
    )
      return [edge];
    const l = lengthOf(p, bow),
      in_ = ([x, y]: Pt2): Pt2 => [
        x + ((bow[0] - p[0]) / l) * SHOULDER_M,
        y + ((bow[1] - p[1]) / l) * SHOULDER_M,
      ];
    return [in_(edge), in_(p)];
  };
  for (let i = 0; i < n; i++) {
    const p = at(i),
      run = glazed.findIndex(
        ({ from, count }) => i >= from && i < from + count,
      );
    if (run >= 0) {
      const { from, edge, head } = glazed[run]!;
      sides.push({ p, run });
      if (i > from) roof.push({ p: edge[i - from]!, brow: true });
      else if (!head) {
        const [first, foot] = shoulder(p, edge[0]!, at(i + 1), at(i - 1));
        if (foot) roof.push({ p });
        roof.push({ p: foot ?? p, step: true }, { p: first!, brow: true });
      }
      continue;
    }
    const before = glazed.findIndex(({ from, count }) => from + count === i),
      after = glazed.findIndex(({ from }) => from === (i + 1) % n),
      { tail, edge } = glazed[before] ?? {},
      { head } = glazed[after] ?? {};
    if (tail) sides.push({ p, run: before, cheek: true }, { p: tail });
    else sides.push({ p });
    if (edge && !tail) {
      const [last, foot] = shoulder(p, edge.at(-1)!, at(i - 1), at(i + 1));
      roof.push({ p: last!, step: true });
      if (foot) roof.push({ p: foot });
    }
    roof.push({ p: tail ?? p });
    if (head) {
      sides.push({ p: head, run: after, cheek: true });
      roof.push({ p: head, brow: true });
    }
  }
  const where = <T>(list: readonly T[], is: (one: T) => boolean) =>
    list.flatMap((one, i) => (is(one) ? [i] : []));
  return {
    outline: sides.map(({ p }) => p),
    runs: glazed.map(({ profile, pane, from }, k) => ({
      profile,
      pane,
      bay: from > 0,
      ...(small && !from && { small }),
      panes: where(sides, ({ run, cheek }) => run === k && !cheek),
      cheeks: where(sides, ({ run, cheek }) => run === k && !!cheek),
    })),
    roof: roof.map(({ p }) => p),
    steps: where(roof, ({ step }) => !!step),
    brows: where(roof, ({ brow }) => !!brow),
  };
}
/** Fits the slope of the glass to its sides, and finds how it ends beside them. */
function glaze(
  input: StructureInput,
  outline: readonly Pt2[],
  { from, count }: { from: number; count: number },
  base: readonly Pt2[],
  room: (side: number) => number,
) {
  const n = outline.length,
    at = (i: number) => outline[(from + i + n) % n]!,
    bend = (i: number) => bendAt(outline, (from + i + n) % n),
    deepest = base.at(-1)![0];
  // Short sides of a tight bow leave less room for the slope.
  let scale = 1;
  for (let i = 0; i < count; i++) {
    const by =
      (i ? Math.tan(bend(i) / 2) : 0) +
      (i < count - 1 ? Math.tan(bend(i + 1) / 2) : 0);
    if (by > 0)
      scale = Math.min(
        scale,
        (0.86 * lengthOf(at(i), at(i + 1)) * TEXELS) / by / deepest,
      );
  }
  const profile = base.map(([a, z]): Pt2 => [a * scale, z]),
    top = profile.at(-1)![0],
    /** The side beside the glass is cut off by its slope, when it has room. */
    cheekAt = (corner: number, k: number, last: boolean) => {
      const by = bend(corner);
      if (by < 0.6) return;
      const side = (from + k + n) % n,
        long = top / Math.sin(by),
        l = lengthOf(at(k), at(k + 1)) * TEXELS,
        taken = takenOn(input, outline, side);
      if (
        long >= 44 ||
        long >= l * room(side) ||
        !taken.every(([a, b]) => (last ? b < l - long - 1 : a > long + 1))
      )
        return;
      const [p, q] = [at(k), at(k + 1)],
        t = last ? 1 - long / l : long / l;
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] as Pt2;
    },
    inwards = (i: number, by: number): Pt2 => {
      const { turn } = frameOf(at(i), at(i + 1));
      return [-Math.sin(turn) * by, Math.cos(turn) * by];
    };
  return {
    profile,
    head: cheekAt(0, -1, true),
    tail: cheekAt(count, count, false),
    /** The edge of the roof: every glass side moved in by the slope. */
    edge: Array.from({ length: count + 1 }, (_, i): Pt2 => {
      const [x, y] = at(i),
        by = top / TEXELS;
      if (!i || i === count) {
        const v = inwards(i ? i - 1 : 0, by);
        return [x + v[0], y + v[1]];
      }
      const [u, v] = [inwards(i - 1, by), inwards(i, by)],
        d = 1 + Math.cos(bend(i));
      return [x + (u[0] + v[0]) / d, y + (u[1] + v[1]) / d];
    }),
  };
}
/** A small house on the roof, over the front rooms, where nothing else stands. */
function withHouse(
  input: StructureInput,
  { outline }: StructureVolume,
  kind: keyof typeof HOUSE,
): StructureInput {
  const xs = outline.map((p) => p[0]),
    ys = outline.map((p) => p[1]),
    [y0, y1] = [Math.min(...ys), Math.max(...ys)],
    wide = Math.round(y1 - y0),
    want = kind === "bubble" ? 2 : Math.max(3, Math.min(8, wide * 0.45)),
    // It stands in the middle, on whole tiles.
    d = Math.round((want - (wide % 2)) / 2) * 2 + (wide % 2),
    l = kind === "bubble" ? 4 : Math.max(3, Math.round(d * 0.65)),
    y = Math.round((y0 + y1 - d) / 2),
    roof = insetOutline(outline, 10);
  for (let x = Math.floor(Math.max(...xs)) - l; x > Math.min(...xs) + 2; x--) {
    const whole = partsIn(
        octagon([x * 16, (x + l) * 16], [y * 16, (y + d) * 16], 0),
        roof,
      ),
      area = whole.reduce((sum, p) => sum + Math.abs(areaOf(p)), 0);
    if (area < l * d * 256 - 4) continue;
    if (
      input.mounts.some(
        ({ on, at: [a, b], cells: [w, e] }) =>
          on === "roof" && a < x + l && a + w > x && b < y + d && b + e > y,
      )
    )
      continue;
    const nose = kind === "bubble" ? 0.7 : Math.min(1.5, d / 4),
      tail = kind === "bubble" ? 0.6 : 0.4,
      [u0, u1, v0, v1] = [x + 0.15, x + l - 0.15, y + 0.15, y + d - 0.15],
      shape: Pt2[] = [
        [u0 + tail, v0],
        [u1 - nose * 1.3, v0],
        [u1, v0 + nose],
        [u1, v1 - nose],
        [u1 - nose * 1.3, v1],
        [u0 + tail, v1],
        [u0, v1 - tail],
        [u0, v0 + tail],
      ];
    return {
      ...input,
      mounts: [
        ...input.mounts,
        { id: "cockpit", on: "roof", at: [x, y], cells: [l, d] },
      ],
      house: {
        outline: shape,
        shape: HOUSE[kind],
        glass: kind === "bubble" ? [0, 1, 2, 3, 4, 5, 6, 7] : [1, 2, 3],
      },
    };
  }
  return input;
}

interface Slope {
  length: number;
  profile: readonly Pt2[];
  /** How far each end moves for a texel inwards, and what lies there. */
  ends: Range;
  meets: ["pane" | "end", "pane" | "end"];
  pane: number;
  curve: ReturnType<typeof curveAt>;
  own: number;
  small?: boolean;
  /** The rail stands here instead of a bar. */
  cut?: number;
  solid?: StructureSlot;
}
/** Glass and frames of one side, along its cross-section. */
export function slope(
  pen: Pen,
  {
    length,
    profile,
    ends,
    meets,
    pane,
    curve,
    own,
    small,
    cut = Infinity,
    solid,
  }: Slope,
) {
  const bars = (
    part: string,
    role: "glass" | "frame" | "plate",
    slot: StructureSlot,
    [out, into]: Range,
    [u, v]: Range,
    lean: Range,
    look: Look = {},
  ) => {
    for (let k = 1; k < profile.length; k++) {
      const [p, q] = [profile[k - 1]!, profile[k]!],
        l = Math.hypot(q[0] - p[0], q[1] - p[1]),
        [nx, nz] = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l],
        off = ([a, z]: Pt2, by: number): Pt2 => [a + nx * by, z + nz * by];
      pen.strip(
        part,
        role,
        slot,
        [off(p, out), off(p, -into), off(q, -into), off(q, out)],
        [u, v],
        lean,
        { hide: [0, 2], ...look },
      );
    }
  };
  if (solid) {
    bars("nose.plate", "plate", solid, [1.4, 1], [0, length], ends, {
      skin: "rail",
    });
    return;
  }
  bars("nose.pane", "glass", "glass", [0, 0.8], [0, length], ends, {
    hide: [0, 1, 2],
  });
  const rib = (
      u: number,
      half: number,
      lean: number,
      slot: StructureSlot,
      out: number,
    ) =>
      bars(
        "nose.rib",
        "frame",
        slot,
        [out + own * 0.4, 0.7],
        [u - half, u + half],
        [lean, lean],
        { skip: "", skin: "plain" },
      ),
    /** Behind the glass the frame is wider and dark: it has a depth. */
    seal = (u: Range, lean: number) =>
      bars("nose.seal", "frame", "dark", [-0.9, 3.4], u, [lean, lean], {
        skip: "",
        skin: "plain",
      }),
    thick = small ? 1.1 : Math.min(2.2, length * 0.06),
    /** How much wider the frame is behind the glass. */
    more = small ? 0.7 : 1.6,
    proud = small ? 2.2 : 2.8,
    [bar, under] = small ? [1.4, 1.3] : [2, 1.8],
    smooth = (k: 0 | 1) => !!curve && !(k ? curve.last : curve.first);
  // Thick pillars where two sides meet, and where the glass ends.
  if (!smooth(0))
    rib(
      thick,
      thick,
      ends[0],
      meets[0] === "end" ? "primary" : "secondary",
      proud,
    );
  if (!smooth(1))
    rib(
      length - thick,
      thick,
      ends[1],
      meets[1] === "end" ? "primary" : "secondary",
      proud,
    );
  const n = curve ? 1 : Math.max(1, Math.round(length / pane));
  // Light of the sky: one soft streak on a pane, brightest along its middle.
  if (!curve && length > (small ? 14 : 26))
    for (let k = 0; k < n; k++) {
      const t = (k + 0.36) / n,
        m = length * t,
        wide = Math.min(7, (length / n) * 0.2),
        lean = ends[0] * (1 - t) + ends[1] * t + 0.35;
      for (const [part, along] of [
        ["nose.glint.in", [m - wide, m]],
        ["nose.glint.out", [m, m + wide]],
      ] as [string, Range][])
        bars(part, "glass", "glass", [0.12, 0], along, [lean, lean], {
          hide: [0, 1, 2],
        });
    }
  // On a curve it runs over two short sides in the middle of a pane.
  if (curve && (curve.nth === 1 || curve.nth === 2))
    bars(
      curve.nth === 1 ? "nose.glint.in" : "nose.glint.out",
      "glass",
      "glass",
      [0.12, 0],
      [0, length],
      ends,
      { hide: [0, 1, 2] },
    );
  for (let k = 1; k < n; k++) {
    const t = k / n;
    rib(
      length * t,
      thick * 0.6,
      ends[0] * (1 - t) + ends[1] * t,
      "secondary",
      2,
    );
  }
  if (!curve) {
    seal([0.2, thick * 2 + more], ends[0]);
    seal([length - thick * 2 - more, length - 0.2], ends[1]);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      seal(
        [length * t - thick * 0.6 - 1.3, length * t + thick * 0.6 + 1.3],
        ends[0] * (1 - t) + ends[1] * t,
      );
    }
  }
  // A bar at every bend.
  profile
    .slice(1, -1)
    .filter(([, z]) => z < cut - 5)
    .forEach(([a, z]) =>
      pen.strip(
        "nose.rib",
        "frame",
        "secondary",
        octagon(
          [a - bar, a + under],
          [z - under + own * 0.3, z + bar],
          bar * 0.6,
        ),
        [0, length],
        ends,
        { skin: "plain" },
      ),
    );
}
/** Behind upright glass one sees the whole room: a bright bulkhead with a golden
 * sun over its door, tall panels of light, a ring of light in the floor, and the
 * seat of the pilot. `wall` stands on the bulkhead, across it lies the room. */
function bridgeBehind(
  wall: Pen,
  w: number,
  floor: number,
  roof: number,
  deep: number,
) {
  const m = w / 2,
    light = (slot: "emit_a" | "emit_b", u: Range, v: Range, out = 2) =>
      wall.box("nose.line", "light", slot, "across", u, [out, out + 0.4], v, {
        skip: "<",
      }),
    block = (
      slot: StructureSlot,
      u: Range,
      across: Range,
      v: Range,
      look: Look & { cut?: number } = {},
    ) =>
      wall.box("nose.desk", "service", slot, "up", u, across, v, {
        skip: "<",
        skin: "plain",
        soft: [0.8, 0.9],
        ...look,
      });
  // Tall panels of light on both sides of the door, between dark posts.
  const n = Math.max(1, Math.round((m - 16) / 15));
  for (const side of [-1, 1])
    for (let k = 0; k < n; k++) {
      const a = 15 + ((m - 18) * k) / n,
        b = 15 + ((m - 18) * (k + 1)) / n - 3,
        u: Range = side < 0 ? [m - b, m - a] : [m + a, m + b];
      light("emit_a", u, [floor + 3, roof - 11], 1);
      block("accent", u, [1, 5], [floor, floor + 2]);
    }
  for (const u of [m - 13, m + 10])
    block("accent", [u, u + 3], [1, 4], [floor, roof - 6]);
  // The sun over the door.
  wall.prism(
    "nose.desk",
    "service",
    "accent",
    "across",
    octagon([m - 8, m + 8], [roof - 25, roof - 9], 5),
    [1, 3],
    { skip: "<", skin: "plain" },
  );
  wall.prism(
    "nose.line",
    "light",
    "emit_a",
    "across",
    octagon([m - 5.5, m + 5.5], [roof - 22.5, roof - 11.5], 3.5),
    [3, 3.5],
    { skip: "<" },
  );
  // A ring in the floor round the pilot.
  const at = deep * 0.56,
    r = Math.min(deep * 0.34, m * 0.5),
    ring = (k: number, by: number): Pt2 => [
      m + Math.cos((k * Math.PI) / 8) * by,
      at + Math.sin((k * Math.PI) / 8) * by,
    ];
  for (let k = 0; k < 16; k++)
    wall.prism(
      "nose.line",
      "light",
      k % 4 ? "emit_a" : "emit_b",
      "up",
      [ring(k, r), ring(k, r + 1.6), ring(k + 0.8, r + 1.6), ring(k + 0.8, r)],
      [floor, floor + 0.3],
      { skip: "<" },
    );
  // Rays of gold from there to the glass.
  for (let k = 0; k < 16; k += 2)
    wall.prism(
      "nose.ray",
      "paint",
      "accent",
      "up",
      [
        ring(k + 0.28, r + 4),
        ring(k + 0.34, r + 12),
        ring(k + 0.46, r + 12),
        ring(k + 0.52, r + 4),
      ],
      [floor, floor + 0.1],
      { skip: "<" },
    );
  // Desk with screens, and a seat that looks out.
  block("secondary", [m - 14, m + 14], [at + 9, at + 17], [floor, floor + 11]);
  for (const [slot, a, b] of [
    ["emit_b", -12, -3],
    ["emit_a", -1.5, 4],
    ["emit_b", 6, 12],
  ] as const)
    wall.box(
      "nose.line",
      "light",
      slot,
      "up",
      [m + a, m + b],
      [at + 10.5, at + 15],
      [floor + 11, floor + 11.4],
      { skip: "<" },
    );
  block("accent", [m - 5, m + 5], [at - 6, at + 4], [floor + 3, floor + 8]);
  block("primary", [m - 5, m + 5], [at - 9, at - 6], [floor + 3, floor + 21]);
  // Low benches along the glass.
  for (const side of [-1, 1]) {
    const u = m + side * (m - 26);
    block("accent", [u - 9, u + 9], [12, 21], [floor + 1, floor + 7]);
  }
}
/** Everything above the foot of one glass side of a hull. */
export function noseSide(
  pen: Pen,
  { outline }: StructureVolume,
  nose: Glazing,
  i: number,
  {
    length,
    chin: [low, high],
    ends,
    own,
    cut,
    dark,
  }: {
    length: number;
    /** Room for the armour under the glass. */
    chin: Range;
    ends: Range;
    own: number;
    /** Walls are cut here. */
    cut: number;
    dark: boolean;
  },
) {
  const { panes, cheeks } = nose,
    n = outline.length,
    before = (i + n - 1) % n,
    after = (i + 1) % n,
    sill = nose.profile[0]![1],
    profile = below(nose.profile, cut),
    [inset, top] = profile.at(-1)!,
    curve = curveAt(outline, i),
    whole: Range = [0, length],
    strip = (
      part: string,
      role: "plate" | "frame" | "light",
      slot: StructureSlot,
      points: Pt2[],
      look: Look = {},
    ) => pen.strip(part, role, slot, points, whole, ends, look);
  // The chin: armour that carries the glass.
  if (high - low > 2) {
    const out = high - low > 7 ? 7.6 : 5.6,
      step = Math.min(4, (high - low) / 2.5),
      foot = Math.min(1.4, (high - low - own) / 3);
    strip(
      "nose.chin",
      "plate",
      dark ? "secondary" : "primary",
      [
        [0, low + own],
        [0, high],
        [-3, high],
        [-out, high - step],
        [-out, low + own + foot],
        [foot - out, low + own],
      ],
      {
        skin: "rail",
        hide: [0],
        skip: `${panes.includes(before) || cheeks.includes(before) ? "<" : ""}${panes.includes(after) || cheeks.includes(after) ? ">" : ""}`,
      },
    );
  }
  if (cheeks.includes(i)) {
    const first = panes.includes(after),
      by = Math.sin(bendAt(outline, first ? i + 1 : i)),
      edge = profile.map(([a, z]): Pt2 => [
        first ? length - a / by : a / by,
        z,
      ]),
      end = first ? 0 : length;
    // What is left of the wall behind the slope of the glass.
    pen.prism(
      "nose.cheek",
      "plate",
      dark ? "secondary" : "primary",
      "across",
      first
        ? [
            [end, sill],
            ...edge,
            ...(edge.at(-1)![0] > 0.05 ? [[end, top] as Pt2] : []),
          ]
        : [
            [end, sill],
            ...(edge.at(-1)![0] < length - 0.05 ? [[end, top] as Pt2] : []),
            ...[...edge].reverse(),
          ],
      [-4, 2],
      { skin: "plain" },
    );
    return;
  }
  const lean = (k: 0 | 1) => {
      const side = k ? after : before,
        by = bendAt(outline, i + k);
      return (
        (k ? -1 : 1) *
        (panes.includes(side)
          ? Math.tan(by / 2)
          : cheeks.includes(side)
            ? -cot(by)
            : 0)
      );
    },
    leans: Range = [lean(0), lean(1)],
    closes = [before, after].map(
      (side) => !panes.includes(side) && !cheeks.includes(side),
    );
  // A shoulder closes the side of the slope against the hull behind it.
  closes.forEach((closed, k) => {
    if (!closed || nose.upright) return;
    pen.prism(
      "nose.cheek",
      "plate",
      nose.small ? "accent" : dark ? "secondary" : "primary",
      "along",
      // A hair lower than the roof.
      [...below(profile, top - 0.4), [0, top - 0.4]],
      // Its end stands a hair before the end of the frame.
      k ? [length - 3, length + 0.2] : [-0.2, 3],
      { skin: nose.small ? "panel" : "plain" },
    );
  });
  // The sill, with a line of light.
  strip(
    "nose.sill",
    "frame",
    "secondary",
    [
      [2, sill - 2],
      [2, sill + 0.4 + own * 0.5],
      [-1.6, sill + 0.4 + own * 0.5],
      [-3.4, sill - 1.2],
      [-3.4, sill - 2],
    ],
    { hide: [4], skin: "plain" },
  );
  if (nose.upright) {
    // One line of light under the glass and one over it, whole round the bow.
    const line = (z: number, out: number) =>
      pen.box(
        "hull.line",
        "light",
        "emit_a",
        "across",
        [-0.15, length + 0.15],
        [-out - own * 0.2, -3],
        [z, z + 1.7],
        { skip: ">" },
      );
    line(sill - 1.6, 5.4);
    if (cut > LINTEL + 4) {
      line(LINTEL - 1.7, 4.4);
      strip(
        "nose.sill",
        "frame",
        "secondary",
        [
          [1.6, LINTEL - 2],
          [1.6, LINTEL + 3],
          [-3.4, LINTEL + 3],
          [-3.4, LINTEL - 2],
        ],
        { hide: [1], skin: "plain" },
      );
    }
  } else if (!curve || curve.plate % 2)
    pen.box(
      "hull.line",
      "light",
      "emit_a",
      "across",
      curve ? [1, length - 1] : [length * 0.2, length * 0.8],
      [-3.8, -3.4],
      [sill - 2 - 0.9, sill - 2 + 0.3],
      { skip: ">" },
    );
  slope(pen, {
    length,
    profile,
    ends: leans,
    cut,
    meets: [before, after].map((side) =>
      panes.includes(side) ? "pane" : "end",
    ) as Slope["meets"],
    pane: nose.pane,
    small: nose.small,
    curve,
    own,
  });
  // Where the glass is cut while walking, a rail.
  if (cut < nose.profile.at(-1)![1])
    pen.strip(
      "nose.rib",
      "frame",
      "secondary",
      octagon(
        [inset - 3.4, inset + 1.6],
        [top - 3.4, top + 0.1 + own * 0.3],
        1.1,
      ),
      whole,
      leans,
      { skin: "plain" },
    );
}
/** What one sees through the glass from outside: a deck, a lit bulkhead, and desks
 * with screens or a place to sit. The real equipment is drawn only with the deck open. */
export function noseInside(
  out: BuiltStructure,
  input: StructureInput,
  { outline, z }: StructureVolume,
  { panes, cheeks, bay, upright, small }: Glazing,
) {
  const n = outline.length,
    side = (i: number) => [outline[i]!, outline[(i + 1) % n]!] as const,
    // It looks out over its longest side, fore or to one side of the ship.
    main = panes.reduce((a, b) =>
      lengthOf(...side(b)) > lengthOf(...side(a)) + 0.01 ? b : a,
    ),
    quarter = bay
      ? Math.round((turnOf(...side(main)) - Math.PI / 2) / (Math.PI / 2))
      : 0,
    face = (quarter * Math.PI) / 2,
    [c, s] = [Math.round(Math.cos(face)), Math.round(Math.sin(face))],
    /** (depth, along) as it looks out, and back. */
    turned = ([x, y]: Pt2): Pt2 => [x * c + y * s, y * c - x * s],
    back = ([d, w]: Pt2): Pt2 => [d * c - w * s, d * s + w * c],
    run = [...panes, ...cheeks].flatMap((i) => side(i).map(turned)),
    [backEdge, d1, w0, w1] = [
      // A bridge behind upright glass is one room, up to its door.
      Math.min(...run.map((p) => p[0])) -
        (upright && !bay ? 0.1 : small ? 1 : 1.5),
      Math.max(...run.map((p) => p[0])),
      Math.min(...run.map((p) => p[1])) - 0.5,
      Math.max(...run.map((p) => p[1])) + 0.5,
    ],
    flat = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    { floor } = input;
  // The decorative cabin behind sloping glass extends aft of the panes.
  // Stop its floor, wall and lights at the forward jamb of a side hatch.
  let d0 = backEdge;
  if (!bay && !upright && !small)
    for (const {
      door,
      at: [x, y],
      cells: [span],
    } of input.mounts) {
      if (!door || y < w0 || y > w1 || x - span / 2 > backEdge) continue;
      d0 = Math.max(d0, Math.min(x + span / 2, backEdge + 1.5));
    }
  for (const part of partsIn(
    octagon([d0 * 16, d1 * 16], [w0 * 16, w1 * 16], 0).map(back),
    insetOutline(outline, 2),
  ))
    flat.prism(
      "nose.deck",
      "floor",
      "primary",
      "up",
      part,
      [floor - 1, floor],
      {
        skip: "<|",
        skin: "panel",
        shade: upright ? 1.3 : 0.62,
      },
    );
  // The wall behind ends at the hull, which may be narrower there than the glass.
  const inside = partsIn(
      octagon([d0 * 16, d0 * 16 + 1.3], [w0 * 16, w1 * 16], 0).map(back),
      insetOutline(outline, 2),
    ).flatMap((part) => part.map((p) => turned(p)[1] / 16)),
    [left, right] = inside.length
      ? [Math.min(...inside), Math.max(...inside)]
      : [w0, w1],
    [x, y] = back([d0, right]),
    wall = new Pen(out, "outside", { x, y, turn: face - Math.PI / 2 }),
    w = (right - left) * 16,
    warm = bay ? "emit_b" : "emit_a";
  wall.box(
    "nose.back",
    "plate",
    "primary",
    "across",
    [0, w],
    [0, 1],
    [floor, z[1] - 2],
    {
      skip: "<|",
      skin: "panel",
      shade: 1.25,
    },
  );
  if (upright && !bay)
    return bridgeBehind(wall, w, floor, z[1], (d1 - d0) * 16);
  // One long lamp under the roof lights the room, small ones stand in the wall.
  wall.box(
    "nose.line",
    "light",
    warm,
    "across",
    [w * 0.12, w * 0.88],
    [1, 1.3],
    [z[1] - 8, z[1] - 6.6],
    {
      skip: "<",
    },
  );
  for (let u = 12; u < w - 20; u += 30)
    wall.box(
      "nose.line",
      "light",
      bay ? "emit_b" : (u / 30) % 2 < 1 ? "emit_a" : "emit_b",
      "across",
      [u, u + 9],
      [1, 1.3],
      [floor + 17, floor + 22],
      { skip: "<" },
    );
  if (bay) {
    // A sofa along the wall, and a low table before it.
    const seat = (u: Range, v: Range, up: Range, slot: StructureSlot) =>
      wall.box("nose.seat", "service", slot, "up", u, v, up, {
        skip: "<",
        soft: [0.8, 0.9],
        skin: "plain",
      });
    seat([w * 0.16, w * 0.84], [5, 14], [floor + 2, floor + 7], "accent");
    seat([w * 0.16, w * 0.84], [1.6, 5], [floor + 2, floor + 14], "accent");
    seat([w * 0.36, w * 0.64], [20, 28], [floor + 1, floor + 6], "secondary");
    return;
  }
  if (small) return pilotSeat(wall, w, floor, (d1 - d0) * 16);
  for (const i of panes) {
    const [a, b] = side(i),
      length = lengthOf(a, b) * TEXELS;
    if (length < 40 || curveAt(outline, i)) continue;
    const pen = new Pen(out, "outside", frameOf(a, b)),
      from = 15;
    for (let u = from; u + 22 <= length - from + 1; u += 25) {
      pen.box(
        "nose.desk",
        "service",
        "secondary",
        "up",
        [u, u + 22],
        [9, 18],
        [floor, floor + 11],
        {
          skip: "<",
          skin: "plain",
          soft: [0.8, 0.9],
        },
      );
      for (const [slot, v, across] of [
        ["emit_a", [u + 3, u + 13], [12, 16.4]],
        ["emit_b", [u + 15, u + 19], [12, 14]],
      ] as [StructureSlot, Range, Range][])
        pen.box(
          "nose.line",
          "light",
          slot,
          "up",
          v,
          across,
          [floor + 11, floor + 11.3],
          {
            skip: "<",
          },
        );
    }
    if (length >= 48 && Math.abs(turnOf(a, b) - Math.PI / 2) < 0.8)
      chair(pen, length / 2, 32, floor);
  }
}
/** The closed half of a bow beside a side cockpit: a sensor block on its edge, with
 * a dark visor, so that the ship looks out of both halves. */
export function noseMate(
  out: BuiltStructure,
  input: StructureInput,
  { outline, nose, z: [, top] }: StructureVolume,
) {
  if (input.cockpit !== "side" || !nose) return;
  const n = outline.length,
    side = (i: number) => [outline[i % n]!, outline[(i + 1) % n]!] as const,
    long = (i: number) => lengthOf(...side(i)) * TEXELS,
    ahead = (i: number) => Math.sin(turnOf(...side(i))) > 0.25;
  // The first side ahead that has room for it.
  let i = Math.max(...nose.runs[0]!.panes, ...nose.runs[0]!.cheeks) + 1;
  while (ahead(i) && long(i) < 30) i++;
  if (!ahead(i)) return;
  const [a, b] = side(i),
    length = long(i);
  const pen = new Pen(out, "outside", frameOf(a, b)),
    [u, v]: Range = [5, length - 5],
    block = (
      part: string,
      slot: StructureSlot,
      along: Range,
      across: Range,
      up: Range,
      look: Look & { cut?: number } = {},
    ) =>
      pen.box(part, "service", slot, "across", along, across, up, {
        skip: "",
        soft: [0.8, 0.9],
        skin: "plain",
        ...look,
      });
  block("nose.mate", "primary", [u, v], [-8, 15], [top - 9, top + 11], {
    cut: 3,
  });
  // The visor stands proud of it, with a line of light and two eyes.
  block("nose.visor", "dark", [u + 3, v - 3], [-10, -8], [top - 5, top + 6]);
  pen.box(
    "nose.line",
    "light",
    "emit_a",
    "across",
    [u + 5, v - 5],
    [-10.3, -10],
    [top + 2.6, top + 3.8],
    { skip: ">" },
  );
  for (const m of [u + 7, v - 11])
    pen.box(
      "nose.line",
      "light",
      "emit_b",
      "across",
      [m, m + 4],
      [-10.3, -10],
      [top - 2.6, top - 0.2],
      { skip: ">" },
    );
  // Strong feet hold it on the roof.
  for (const m of [u + 2, v - 7])
    block("nose.foot", "secondary", [m, m + 5], [12, 19], [top, top + 8]);
}
function chair(pen: Pen, m: number, across: number, floor: number) {
  pen.box(
    "nose.seat",
    "service",
    "accent",
    "up",
    [m - 5, m + 5],
    [across - 5, across + 5],
    [floor + 4, floor + 8],
    { skip: "<", soft: [0.8, 0.9], skin: "plain" },
  );
  pen.box(
    "nose.seat",
    "service",
    "primary",
    "up",
    [m - 4.8, m + 4.8],
    [across + 4, across + 7],
    [floor + 4, floor + 20],
    { skip: "<", soft: [0.8, 0.9], skin: "plain" },
  );
}
/** The place of one pilot, as wide as the bow: a seat with arms on a foot, and a desk
 * with three screens under the glass. `wall` is the wall behind it. */
function pilotSeat(wall: Pen, w: number, floor: number, deep: number) {
  const m = w / 2,
    at = deep - 24,
    block = (
      slot: StructureSlot,
      u: Range,
      across: Range,
      v: Range,
      look: Look = {},
    ) =>
      wall.box("nose.seat", "service", slot, "up", u, across, v, {
        skip: "<",
        soft: [0.8, 0.9],
        skin: "plain",
        ...look,
      });
  block("dark", [m - 3, m + 3], [at - 3, at + 3], [floor, floor + 4]);
  block("accent", [m - 5.5, m + 5.5], [at - 5, at + 6], [floor + 4, floor + 8]);
  block(
    "primary",
    [m - 5.5, m + 5.5],
    [at - 9, at - 5],
    [floor + 4, floor + 21],
  );
  block(
    "accent",
    [m - 3.5, m + 3.5],
    [at - 5, at - 4],
    [floor + 9, floor + 18],
  );
  for (const u of [m - 8, m + 5.5])
    block("primary", [u, u + 2.5], [at - 5, at + 4], [floor + 8, floor + 11]);
  block("secondary", [m - 9, m + 9], [at + 12, at + 19], [floor, floor + 11]);
  for (const [slot, a, b] of [
    ["emit_b", -7.5, -3.5],
    ["emit_a", -2.5, 2.5],
    ["emit_b", 3.5, 7.5],
  ] as const)
    wall.box(
      "nose.line",
      "light",
      slot,
      "up",
      [m + a, m + b],
      [at + 13, at + 17.5],
      [floor + 11, floor + 11.4],
      { skip: "<" },
    );
}
/** The house on the roof of a bridge, or the bubble over a pilot. */
export function house(
  out: BuiltStructure,
  input: StructureInput,
  roof: number,
) {
  if (!input.house) return;
  const { outline, shape, glass } = input.house,
    n = outline.length,
    profile = shape.profile.map(([a, z]): Pt2 => [a, z + roof]),
    [inset, top] = profile.at(-1)!,
    flat = new Pen(out, "outside", { x: 0, y: 0, turn: 0 });
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % n]!,
      pen = new Pen(out, "outside", frameOf(a, b)),
      length = lengthOf(a, b) * TEXELS,
      ends: Range = [
        Math.tan(bendAt(outline, i) / 2),
        -Math.tan(bendAt(outline, i + 1) / 2),
      ],
      own = 0.1 * (i % 3) + 0.05,
      clear = glass.includes(i);
    // The armoured foot.
    pen.strip(
      "nose.chin",
      "plate",
      "primary",
      [
        [2, roof],
        [2, roof + shape.band + 0.4],
        [-1, roof + shape.band + 0.4],
        [-3.4, roof + shape.band - 2],
        [-3.4, roof + 1],
        [-2.4, roof],
      ],
      [0, length],
      ends,
      { skin: "rail", hide: [5] },
    );
    if (clear && length > 20)
      pen.box(
        "hull.line",
        "light",
        "emit_a",
        "across",
        [length * 0.25, length * 0.75],
        [-3.8, -3.4],
        [roof + 2, roof + 3.1],
        { skip: ">" },
      );
    slope(pen, {
      length,
      profile,
      ends,
      meets: ["pane", "pane"],
      pane: shape.pane,
      curve: undefined,
      own,
      ...(!clear && { solid: "primary" as const }),
    });
  });
  // The lid, thick over the front windows.
  for (const part of insetOutline(outline, inset - 1.6))
    flat.prism(
      "nose.lid",
      "plate",
      "primary",
      "up",
      part,
      [Math.round(top) - 1, Math.round(top) + 3],
      {
        skip: "<",
        soft: [0.9, 0.95],
        skin: "panel",
      },
    );
  for (const part of insetOutline(outline, 1))
    flat.prism(
      "nose.deck",
      "floor",
      "secondary",
      "up",
      part,
      [roof, roof + 1],
      {
        skip: "<|",
        skin: "plain",
      },
    );
  // A desk behind the front window, and a seat.
  const front = outline.findIndex(
    (a, i) => Math.abs(turnOf(a, outline[(i + 1) % n]!) - Math.PI / 2) < 0.01,
  );
  if (front < 0) return;
  const a = outline[front]!,
    b = outline[(front + 1) % n]!,
    pen = new Pen(out, "outside", frameOf(a, b)),
    length = lengthOf(a, b) * TEXELS;
  pen.box(
    "nose.desk",
    "service",
    "secondary",
    "up",
    [2, length - 2],
    [6, 13],
    [roof + 1, roof + 6],
    { skip: "<", skin: "plain" },
  );
  pen.box(
    "nose.line",
    "light",
    "emit_a",
    "up",
    [length * 0.2, length * 0.8],
    [8, 11],
    [roof + 6, roof + 6.3],
    { skip: "<" },
  );
  if (glass.length === n)
    pen.box(
      "nose.seat",
      "service",
      "accent",
      "up",
      [length / 2 - 5, length / 2 + 5],
      [24, 34],
      [roof + 1, roof + 8],
      { skip: "<", soft: [0.8, 0.9], skin: "plain" },
    );
}
