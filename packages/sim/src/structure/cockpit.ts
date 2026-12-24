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
import { type Look, Pen, frameOf, lengthOf, octagon, turnOf } from "./pen";
import { bendAt, curveAt, insetOutline, partsIn } from "./outline";

export type CockpitKind =
  "canopy" | "dome" | "strip" | "side" | "bridge" | "bubble";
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

/** The glass of a hull: which sides of its outline, and how they meet. */
export interface Nose {
  profile: readonly Pt2[];
  pane: number;
  panes: readonly number[];
  /** Short pieces of the sides beside it, cut off by the slope of the glass. */
  cheeks: readonly number[];
  /** Outline of the roof behind the glass, and its sides beside the end of the glass:
   * a shoulder of the hull stands there. */
  roof: Pt2[];
  steps: readonly number[];
}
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
    return Math.abs(dy * c - dx * s) < 0.1 && u > -half && u < length + half
      ? [[u - half, u + half]]
      : [];
  });
}
/** Where the glass goes on the hull with the rooms, or on its roof. */
export function withCockpit(input: StructureInput): StructureInput {
  const kind = input.cockpit,
    volume = input.volumes.find((v) => v.rooms);
  if (!kind || !volume) return input;
  if (!isBow(kind)) return withHouse(input, volume, kind);
  const nose = noseOf(input, volume, kind);
  if (!nose) return input;
  const next: StructureVolume = {
    ...volume,
    outline: nose.outline,
    glass: [...nose.panes, ...nose.cheeks],
    nose,
  };
  return {
    ...input,
    volumes: input.volumes.map((v) => (v === volume ? next : v)),
  };
}
function noseOf(
  input: StructureInput,
  volume: StructureVolume,
  kind: keyof typeof BOW,
): (Nose & { outline: Pt2[] }) | undefined {
  const { pane } = BOW[kind],
    rise = volume.z[1] - 43,
    base = BOW[kind].profile.map(([a, z], k, all): Pt2 => [
      a,
      k === all.length - 1 ? z + rise : z,
    ]);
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
  const n = size(),
    bend = (i: number) => bendAt(outline, i),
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
    cheekAt = (corner: number, side: number, ends: 0 | 1) => {
      const by = bend(corner);
      if (by < 0.6) return;
      const long = top / Math.sin(by),
        l = lengthOf(at(side), at(side + 1)) * TEXELS,
        taken = takenOn(input, outline, ((side % n) + n) % n);
      return long < 44 &&
        long < l * 0.8 &&
        taken.every(([a, b]) => (ends ? b < l - long - 1 : a > long + 1))
        ? long / l
        : undefined;
    },
    before = cheekAt(0, -1, 1),
    after = cheekAt(count, count, 0),
    between = (p: Pt2, q: Pt2, t: number): Pt2 => [
      p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t,
    ],
    inwards = (i: number, by: number): Pt2 => {
      const { turn } = frameOf(at(i), at(i + 1));
      return [-Math.sin(turn) * by, Math.cos(turn) * by];
    },
    /** The edge of the roof: every glass side moved in by the slope. */
    edge: Pt2[] = Array.from({ length: count + 1 }, (_, i): Pt2 => {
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
    head = before === undefined ? [] : [between(at(-1), at(0), 1 - before)],
    tail =
      after === undefined ? [] : [between(at(count), at(count + 1), after)],
    corners = outline.slice(0, count + 1),
    rest = outline.slice(count + 1),
    lead = head.length;
  const roof = [
    ...(lead ? head : [corners[0]!, edge[0]!]),
    ...edge.slice(1, -1),
    ...(tail.length ? tail : [edge.at(-1)!, corners.at(-1)!]),
    ...rest,
  ];
  return {
    pane,
    profile,
    outline: [...head, ...corners, ...tail, ...rest],
    panes: Array.from({ length: count }, (_, i) => i + lead),
    cheeks: [...(lead ? [0] : []), ...(tail.length ? [lead + count] : [])],
    roof,
    steps: [
      ...(lead ? [] : [0]),
      ...(tail.length ? [] : [roof.length - rest.length - 2]),
    ],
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
      area = whole.reduce(
        (sum, p) =>
          sum +
          p.reduce((s, [a, b], i) => {
            const [c, e] = p[(i + 1) % p.length]!;
            return s + (a * e - c * b) / 2;
          }, 0),
        0,
      );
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
  /** The rail stands here instead of a bar. */
  cut?: number;
  solid?: StructureSlot;
}
/** Glass and frames of one side, along its cross-section. */
function slope(
  pen: Pen,
  {
    length,
    profile,
    ends,
    meets,
    pane,
    curve,
    own,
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
        [out + own * 0.4, 1],
        [u - half, u + half],
        [lean, lean],
        { skip: "", skin: "plain" },
      ),
    thick = Math.min(2.2, length * 0.06),
    smooth = (k: 0 | 1) => !!curve && !(k ? curve.last : curve.first);
  // Thick pillars where two sides meet, and where the glass ends.
  if (!smooth(0))
    rib(
      thick,
      thick,
      ends[0],
      meets[0] === "end" ? "primary" : "secondary",
      2.8,
    );
  if (!smooth(1))
    rib(
      length - thick,
      thick,
      ends[1],
      meets[1] === "end" ? "primary" : "secondary",
      2.8,
    );
  const n = curve ? 1 : Math.max(1, Math.round(length / pane));
  // Light of the sky on the glass, a broad and a thin streak on a pane.
  if (!curve && length > 26)
    for (let k = 0; k < n; k++)
      for (const [at, half] of [
        [0.34, 2.6],
        [0.52, 0.8],
      ] as const) {
        const t = (k + at) / n,
          lean = ends[0] * (1 - t) + ends[1] * t + 0.35;
        bars(
          "nose.glint",
          "glass",
          "glass",
          [0.12, 0],
          [length * t - half, length * t + half],
          [lean, lean],
          { hide: [0, 1, 2], shade: 3 },
        );
      }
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
  // A bar at every bend.
  profile
    .slice(1, -1)
    .filter(([, z]) => z < cut - 5)
    .forEach(([a, z]) =>
      pen.strip(
        "nose.rib",
        "frame",
        "secondary",
        octagon([a - 2, a + 1.8], [z - 1.8 + own * 0.3, z + 2], 1.2),
        [0, length],
        ends,
        { skin: "plain" },
      ),
    );
}
/** Everything above the foot of one glass side of a hull. */
export function noseSide(
  pen: Pen,
  volume: StructureVolume & { nose: Nose },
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
  const { outline, nose } = volume,
    { panes, cheeks } = nose,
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
      role: "plate" | "frame",
      slot: StructureSlot,
      points: Pt2[],
      look: Look = {},
    ) => pen.strip(part, role, slot, points, whole, ends, look);
  // The chin: armour that carries the glass.
  if (high - low > 2) {
    const out = high - low > 7 ? 7.6 : 5.6,
      step = Math.min(4, (high - low) / 2.5);
    strip(
      "nose.chin",
      "plate",
      dark ? "secondary" : "primary",
      [
        [0, low + own],
        [0, high],
        [-3, high],
        [-out, high - step],
        [-out, low + own + 1.4],
        [1.4 - out, low + own],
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
    if (!closed) return;
    pen.prism(
      "nose.cheek",
      "plate",
      "primary",
      "along",
      // A hair lower than the roof.
      [...below(profile, top - 0.4), [0, top - 0.4]],
      k ? [length - 3, length] : [0, 3],
      { skin: "plain" },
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
  if (!curve || curve.plate % 2)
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
/** What one sees through the glass from outside: a deck, desks with screens, a
 * bulkhead with lamps. In the rooms stands the real equipment. */
export function noseInside(
  out: BuiltStructure,
  input: StructureInput,
  { outline, nose, z }: StructureVolume & { nose: Nose },
) {
  const { panes, cheeks } = nose,
    n = outline.length,
    run = [...panes, ...cheeks].flatMap((i) => [
      outline[i]!,
      outline[(i + 1) % n]!,
    ]),
    [x0, x1, y0, y1] = [
      Math.min(...run.map((p) => p[0])) - 1.5,
      Math.max(...run.map((p) => p[0])),
      Math.min(...run.map((p) => p[1])) - 0.5,
      Math.max(...run.map((p) => p[1])) + 0.5,
    ],
    flat = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    loops = insetOutline(outline, 2),
    { floor } = input;
  for (const part of partsIn(
    octagon([x0 * 16, x1 * 16], [y0 * 16, y1 * 16], 0),
    loops,
  ))
    flat.prism(
      "nose.deck",
      "floor",
      "secondary",
      "up",
      part,
      [floor - 1, floor],
      {
        skip: "<|",
        skin: "panel",
      },
    );
  // The bulkhead looks to the bow.
  const wall = new Pen(out, "outside", { x: x0, y: y1, turn: -Math.PI / 2 }),
    w = (y1 - y0) * 16;
  wall.box(
    "nose.back",
    "plate",
    "primary",
    "across",
    [0, w],
    [0, 1],
    [floor, z[1] - 2],
    { skip: "<|", skin: "panel" },
  );
  for (let u = 10; u < w - 18; u += 26)
    wall.box(
      "nose.line",
      "light",
      (u / 26) % 2 < 1 ? "emit_a" : "emit_b",
      "across",
      [u, u + 9],
      [1, 1.3],
      [floor + 17, floor + 23],
      { skip: "<" },
    );
  for (const i of panes) {
    const a = outline[i]!,
      b = outline[(i + 1) % n]!,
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
        { skip: "<", skin: "plain", soft: [0.8, 0.9] },
      );
      pen.box(
        "nose.line",
        "light",
        "emit_a",
        "up",
        [u + 3, u + 13],
        [12, 16.4],
        [floor + 11, floor + 11.3],
        { skip: "<" },
      );
      pen.box(
        "nose.line",
        "light",
        "emit_b",
        "up",
        [u + 15, u + 19],
        [12, 14],
        [floor + 11, floor + 11.3],
        { skip: "<" },
      );
    }
    if (length >= 48 && Math.abs(turnOf(a, b) - Math.PI / 2) < 0.8) {
      const m = length / 2;
      chair(pen, m, 32, floor);
    }
  }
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
