/** Roofs: an edge, large plates and streets between them. */
import { hash01 } from "@sidereal/content/construction-grammar";
import {
  TEXELS,
  toPlan,
  type Pt2,
  type StructureRole,
  type StructureSlot,
} from "./layers";
import {
  type StructureMount,
  type StructureVolume,
  type StructureInput,
  type BuiltStructure,
  type Range,
} from "./input";
import { type Look, Pen, octagon, EDGE, lengthOf, frameOf, FACE } from "./pen";
import {
  fillTiles,
  divideAt,
  insetOutline,
  mitreOf,
  holds,
  partsIn,
} from "./outline";
import { onRidge, type Ridge, ridgeOf, roofRidge } from "./roof-ridge";

/** The edge of a roof: a round shoulder from the side of the hull up to the
 * plates, `r` texels high over the roof. */
const shoulder = (top: number, tall: boolean, out = 0): Pt2[] =>
  tall
    ? [
        [-2 - out, top - 2],
        [5 + out, top],
        [5 + out, top + 1.1],
        [4.1, top + 2 + out],
        [2.2, top + 2 + out],
        [0.2, top + 1.5 + out],
        [-1.3 - out, top + 0.3 + out],
        [-2 - out, top - 1.2],
      ]
    : [
        [-2 - out, top - 2],
        [3 + out, top],
        [3 + out, top + 0.5],
        [2.4, top + 1 + out],
        [1, top + 1 + out],
        [-1 - out, top + 0.2 + out],
        [-2 - out, top - 1],
      ];
/** Roof: an edge, large plates and streets between them. */
export function roof(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    { outline } = volume,
    top = volume.z[1],
    xs = outline.map((p) => p[0]),
    ys = outline.map((p) => p[1]),
    [x0, y0, x1, y1] = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ].map(Math.round) as [number, number, number, number],
    tall = volume.rooms,
    // As high as the hull itself: an engine block or a cargo bin, not a wing.
    pod = !tall && top - volume.z[0] >= 28,
    // What stands on this roof, not on a wing or on the hull above it.
    seats = input.mounts.filter(({ on, at: [x, y], cells: [w, d] }) => {
      if (on !== "roof") return false;
      const under = input.volumes.filter((v) =>
        holds(v.outline, x + w / 2 + 1e-4, y + d / 2 + 1e-4),
      );
      return volume === under.sort((a, b) => b.z[1] - a.z[1])[0];
    }),
    tiles: string[] = [],
    middle = (y0 + y1) / 2,
    /** Texels between the plates and the edge of the roof. */
    edge = tall ? (input.checks ? 15 : 7) : 4,
    loops = new Map([0, edge].map((by) => [by, insetOutline(outline, by)]));
  const shapeOf = (
    x: number,
    y: number,
    w: number,
    d: number,
    cut: number,
    by: number,
    inset = 0,
  ) =>
    partsIn(
      octagon(
        [x * 16 + inset, (x + w) * 16 - inset],
        [y * 16 + inset, (y + d) * 16 - inset],
        cut,
      ),
      loops.get(by)!,
    );
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++) {
      if (shapeOf(x, y, 1, 1, 0, 0).length) tiles.push(`${x},${y}`);
    }
  // Free of everything that stands on the roof.
  const taken = (x: number, y: number) =>
    seats.some(
      ({ at: [a, b], cells: [w, d] }) =>
        x + 1 > a + 0.01 &&
        x < a + w - 0.01 &&
        y + 1 > b + 0.01 &&
        y < b + d - 0.01,
    );
  const ridge =
    tall && input.front ? ridgeOf(tiles, taken, [x0, x1], middle) : undefined;
  for (const { x, y, w, d } of fillTiles(
    tiles,
    [
      [8, 8],
      [8, 4],
      [4, 4],
      [4, 2],
      [2, 2],
    ],
    "base",
  ))
    for (const shape of shapeOf(x, y, w, d, 0, 0))
      pen.prism(
        "roof.base",
        "roof",
        ridge ? "metal" : "secondary",
        "up",
        shape,
        [top - 2, top],
        // Coloured fields want a grey street between them.
        { skip: "<|", shade: ridge ? 0.32 : 1.5 },
      );
  const spine = tall && (y1 - y0) % 2 === 1 ? Math.floor(middle) : undefined,
    free = tiles.filter((k) => {
      const [x, y] = k.split(",").map(Number) as [number, number];
      return !taken(x, y) && !(ridge && onRidge(ridge, x, y + 0.5 - middle));
    }),
    half = free.filter(
      (k) =>
        Number(k.split(",")[1]) + 0.5 < middle &&
        Number(k.split(",")[1]) !== spine,
    ),
    mirrored = half.every((k) => {
      const [x, y] = k.split(",").map(Number) as [number, number];
      return free.includes(`${x},${y0 + y1 - 1 - y}`);
    }),
    wide = x1 - x0 >= 20,
    sizes = wide
      ? ([
          [6, 4],
          [4, 4],
          [4, 3],
          [3, 4],
          [4, 2],
          [3, 2],
          [2, 2],
          [2, 1],
          [1, 2],
        ] as const)
      : tall
        ? ([
            [3, 2],
            [4, 1],
            [2, 2],
            [3, 1],
            [2, 1],
            [1, 2],
          ] as const)
        : ([
            [5, 2],
            [4, 2],
            [3, 2],
            [2, 2],
            [2, 1],
            [1, 2],
          ] as const);
  const share =
    tall && input.front
      ? darkEnds(free, spine, ridge, [x0, x1], middle)
      : undefined;
  const middleX = (x0 + x1) / 2,
    /** How far out a tile lies: 0 in the middle, 1 at the edge. */
    out01 = (x: number, y: number) =>
      Math.max(
        Math.abs(x + 0.5 - middleX) / (x1 - x0),
        Math.abs(y + 0.5 - middle) / (y1 - y0),
      ) * 2;
  const laid =
      mirrored && tall
        ? half
        : free.filter((k) => Number(k.split(",")[1]) !== spine),
    /** Paint of a tile. A ship wears its colours in whole fields: a large warship
     * has wings and bow in the second colour and one broad band across in the
     * first; a small ship has a dark stern and bow, and a red plate on each side
     * of the back. Wings are dark, so that the number on them reads. Without a
     * front there is a dark ring, with a red plate in the middle of each side. */
    paintOf = (x: number, y: number): StructureSlot => {
      if (!tall) return "secondary";
      if (!share) {
        if (out01(x, y) < RING) return "primary";
        return Math.min(
          Math.abs(x + 0.5 - middleX),
          Math.abs(y + 0.5 - middle),
        ) < 1
          ? "accent"
          : "secondary";
      }
      if (!ridge) {
        const at = (x + 0.5 - x0) / (x1 - x0);
        if (at < share.stern || at > share.bow) return "secondary";
        if (at <= SMALL_BAND) return "primary";
        // On a broad back the plates stand on both sides of a dark middle.
        return y1 - y0 >= 10 && Math.abs(y + 0.5 - middle) < 2
          ? "secondary"
          : "accent";
      }
      const at = (x - x0) / (x1 - x0),
        out = Math.abs(y + 0.5 - middle) - ridge.body;
      if (at >= BAND[0] && at < BAND[1] && out < 0) return "accent";
      return out > 0 || at < share.stern || at >= share.bow
        ? "secondary"
        : "primary";
    },
    areas = (["primary", "secondary", "accent"] as const).flatMap((slot) =>
      fillTiles(
        laid.filter((k) => {
          const [x, y] = k.split(",").map(Number) as [number, number];
          return paintOf(x, y) === slot;
        }),
        sizes,
        `${input.id}:${volume.id}`,
      ).map((area) => ({ ...area, slot })),
    );
  const order: string[] = [];
  areas.forEach(({ x, y, w, d, slot }, i) => {
    const options =
      slot === "accent"
        ? ridge
          ? ["plate"]
          : ["lid"]
        : !tall && !pod
          ? ["plate"]
          : w * d >= 4
            ? ["plate", "slash", "hatch", "split"]
            : w * d >= 2
              ? ridge
                ? ["plate", "louvre"]
                : ["plate", "louvre", "hatch"]
              : ["low"];
    let kind =
      options[Math.floor(hash01(input.id, volume.id, i) * options.length)]!;
    if (kind === order.at(-1) && options.length > 1)
      kind = options[(options.indexOf(kind) + 1) % options.length]!;
    // A small roof has one red hatch. Slashes stay rare on every roof.
    if (!ridge && tall && (!wide || share) && slot === "primary" && w * d >= 4)
      kind = order.includes("hatch") ? "plate" : "hatch";
    if (kind === "slash" && order.includes("slash")) kind = "plate";
    if (kind === "hatch" && !order.includes("hatch")) kind = "red hatch";
    order.push(kind.replace("red ", ""));
    for (const from of mirrored && tall ? [y, y0 + y1 - d - y] : [y])
      for (const area of divideAt(outline, [x, from, w, d]))
        roofPlate(pen, kind, area, top, edge, shapeOf, slot);
  });
  if (ridge) roofRidge(pen, ridge, middle, top, input.id);
  if (spine !== undefined) {
    const row = free.filter((k) => Number(k.split(",")[1]) === spine);
    for (const { x, y, w } of fillTiles(
      row,
      [
        [4, 1],
        [3, 1],
        [2, 1],
      ],
      `${input.id}:spine`,
    )) {
      const [shape] = shapeOf(x, y, w, 1, 2, edge, 1);
      if (!shape) continue;
      pen.prism(
        "roof.spine",
        "plate",
        "secondary",
        "up",
        shape,
        [top, top + 1],
        { skip: "<", soft: FACE },
      );
      if (w >= 2) {
        pen.box(
          "roof.line",
          "light",
          "emit_a",
          "up",
          [x * 16 + 6, (x + w) * 16 - 6],
          [y * 16 + 7, y * 16 + 9],
          [top + 1, top + 1.3],
          { skip: "<" },
        );
        pen.lamp(x * 16 + w * 8, y * 16 + 8, top + 6, 5, "emit_a");
      }
    }
  }
  for (const {
    at: [x, y],
    cells: [w, d],
  } of seats) {
    // A hair smaller than its tiles: at the edge of a roof the hull ends there.
    const u: Range = [x * 16 + 0.1, (x + w) * 16 - 0.1],
      v: Range = [y * 16 + 0.1, (y + d) * 16 - 0.1];
    for (const [a, b, c, e] of [
      [u[0], u[1], v[0], v[0] + 2],
      [u[0], u[1], v[1] - 2, v[1]],
      [u[0], u[0] + 2, v[0] + 2, v[1] - 2],
      [u[1] - 2, u[1], v[0] + 2, v[1] - 2],
    ] as const)
      pen.box(
        "mount.frame",
        "frame",
        "trim",
        "up",
        [a, b],
        [c, e],
        [top, top + 2.2],
        { skip: "<", soft: EDGE },
      );
  }
  if (tall && input.checks) checks(out, outline, seats, top, input.checks);
  // The edge that runs round the roof.
  const n = outline.length;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % n]!,
      length = lengthOf(a, b) * TEXELS,
      [mx, my] = toPlan(frameOf(a, b), length / 2, -2);
    if (
      input.volumes.some(
        (v) =>
          v !== volume &&
          holds(v.outline, mx, my) &&
          Math.min(v.z[1], v.rooms ? (input.cut ?? Infinity) : Infinity) >= top,
      )
    )
      return;
    const side = new Pen(out, "outside", frameOf(a, b)),
      ends = mitreOf(outline, i),
      parts = Math.round(length / 80);
    side.strip(
      "roof.edge",
      "frame",
      tall || pod ? "primary" : "secondary",
      shoulder(top, tall),
      [0, length],
      ends,
      { shade: tall || pod ? 1 : 1.5 },
    );
    // A dark clamp now and then on a long edge.
    for (let k = 1; tall && k < parts; k++) {
      const u = Math.round((length * k) / parts);
      side.strip(
        "roof.clamp",
        "frame",
        "secondary",
        shoulder(top, tall, 0.4),
        [u - 2, u + 2],
        [0, 0],
        { skip: "", shade: 1.5 },
      );
    }
    // A few lines of light in the street behind the edge.
    if (tall && length > 80)
      for (let u = 36; u < length - 30; u += 80) {
        side.box(
          "roof.line",
          "light",
          "emit_a",
          "up",
          [u, u + 24],
          [edge - 0.4, edge + 0.4],
          [top, top + 0.3],
          { skip: "<" },
        );
        side.lamp(u + 12, edge + 1, top + 4, 3, "emit_a");
      }
  });
}
/** How far the dark fields at stern and bow reach, as parts of the length: far
 * enough that the ship wears its second colour as much as it always has. */
function darkEnds(
  free: readonly string[],
  spine: number | undefined,
  ridge: Ridge | undefined,
  [x0, x1]: Range,
  middle: number,
) {
  const at = free.map((k) => {
    const [x, y] = k.split(",").map(Number) as [number, number];
    return {
      at: (x + (ridge ? 0 : 0.5) - x0) / (x1 - x0),
      dark: y === spine || (ridge && Math.abs(y + 0.5 - middle) > ridge.body),
    };
  });
  // The light middle of a broad hull is a large part of its roof: the dark ends
  // reach further there.
  const broad = !!ridge && ridge.body >= 8,
    most = ridge && !broad ? 0.3 : 0.4,
    share = broad ? BROAD_DARK : DARK;
  let [stern, bow]: Range = ridge ? [0, BOW] : [STERN, SMALL_BOW];
  while (
    stern < most &&
    at.filter((t) => t.dark || t.at < stern || t.at >= bow).length <
      share * at.length
  ) {
    stern += 0.03;
    if (ridge) bow = Math.max(broad ? 0.58 : 0.66, bow - 0.02);
  }
  return { stern, bow };
}
/** A band of checks along the long sides of the roof, two rows. */
function checks(
  out: BuiltStructure,
  outline: readonly Pt2[],
  seats: readonly StructureMount[],
  top: number,
  /** One square, texels. */
  size: number,
) {
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!,
      frame = frameOf(a, b),
      n = Math.floor((lengthOf(a, b) * TEXELS - 16) / size);
    if (n * size < 80) return;
    const pen = new Pen(out, "outside", frame),
      [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)],
      // Nothing that stands on the roof is painted over.
      busy = seats.flatMap(({ at: [x, y], cells: [w, d] }): Range[] => {
        const p = [
            [x, y],
            [x + w, y],
            [x, y + d],
            [x + w, y + d],
          ].map(([u, v]) => {
            const [dx, dy] = [u! - a[0], v! - a[1]];
            return [(dx * c + dy * s) * TEXELS, (dy * c - dx * s) * TEXELS];
          }),
          along = p.map((q) => q[0]!);
        return Math.min(...p.map((q) => q[1]!)) < 5 + 2 * size
          ? [[Math.min(...along) - 1, Math.max(...along) + 1]]
          : [];
      }),
      free = (k: number) =>
        !busy.some(([u, v]) => 8 + k * size < v && 8 + (k + 1) * size > u);
    for (let k = 0; k < n; k++) {
      if (!free(k)) continue;
      let end = k;
      while (end + 1 < n && free(end + 1)) end++;
      if (end - k >= 3) {
        const at = (j: number) => 8 + j * size;
        pen.box(
          "roof.checks",
          "frame",
          "secondary",
          "up",
          [at(k), at(end + 1)],
          [5, 5 + 2 * size],
          [top, top + 2],
          { skip: "<" },
        );
        for (let j = k; j <= end; j++) {
          const row = 5 + (j % 2) * size;
          pen.box(
            "roof.check",
            "paint",
            "accent",
            "up",
            [at(j), at(j + 1)],
            [row, row + size],
            [top + 2, top + 2.06],
            { skip: "<|" },
          );
        }
      }
      k = end;
    }
  });
}
/** Where a large warship wears its colours, as parts of its length. */
const BAND = [0.36, 0.45] as const,
  BOW = 0.78,
  /** Part of a roof in the second colour, the wings not counted. */
  DARK = 0.45,
  BROAD_DARK = 0.58,
  STERN = 0.25,
  SMALL_BAND = 0.58,
  SMALL_BOW = 0.75,
  /** A roof without a front: where its dark ring begins. */
  RING = 0.7;
function roofPlate(
  pen: Pen,
  kind: string,
  [x, y, w, d]: [number, number, number, number],
  top: number,
  /** Texels between the plates and the edge of the roof. */
  edge: number,
  shapeOf: (
    x: number,
    y: number,
    w: number,
    d: number,
    cut: number,
    by: number,
    inset?: number,
  ) => Pt2[][],
  slot: StructureSlot = "primary",
) {
  const [rest, ...more] = shapeOf(x, y, w, d, 0, edge, 1);
  if (!rest) return;
  const us = rest.map((p) => p[0]),
    vs = rest.map((p) => p[1]),
    [u0, u1] = [Math.min(...us), Math.max(...us)],
    [v0, v1] = [Math.min(...vs), Math.max(...vs)],
    // Beside a straight edge of the roof a plate is smaller, but still whole.
    whole =
      !more.length &&
      rest.length === 4 &&
      rest.every(
        ([u, v]) =>
          (Math.abs(u - u0) < 0.01 || Math.abs(u - u1) < 0.01) &&
          (Math.abs(v - v0) < 0.01 || Math.abs(v - v1) < 0.01),
      ),
    shapes = whole
      ? [octagon([u0, u1], [v0, v1], 3)]
      : shapeOf(x, y, w, d, 3, edge, 1),
    m: Pt2 = [(u0 + u1) / 2, (v0 + v1) / 2],
    lay = (
      ...[part, role, paint, up, look]: [
        string,
        StructureRole,
        StructureSlot,
        Range,
        Look,
      ]
    ) => {
      for (const shape of shapes)
        pen.prism(part, role, paint, "up", shape, up, look);
    };
  if (kind === "low") {
    // A small lid with slats; a street needs no more.
    lay("roof.low", "plate", "metal", [top, top + 1], {
      skip: "<",
      soft: FACE,
      shade: 1.1,
    });
    if (whole)
      for (let u = m[0] - 3.5; u < m[0] + 3; u += 2.5)
        pen.box(
          "roof.low.slot",
          "paint",
          "dark",
          "up",
          [u, u + 1.2],
          [m[1] - 3.5, m[1] + 3.5],
          [top + 1, top + 1.05],
          { skip: "<|" },
        );
    return;
  }
  if (kind === "louvre" && whole) {
    lay("roof.frame", "frame", "secondary", [top, top + 1], {
      skip: "<",
      soft: FACE,
    });
    const [a, b, c, e] = [u0 + 3, u1 - 3, v0 + 3, v1 - 3];
    for (let u = a; u + 2 <= b; u += 3)
      pen.box(
        "roof.slat",
        "service",
        "metal",
        "up",
        [u, u + 2],
        [c, e],
        [top + 1, top + 2],
        { skip: "<", soft: [0.4, 0.8], shade: 1.3 },
      );
    return;
  }
  // Four corners and a panel need room; a small one is a plain bright plate.
  const slim = Math.min(u1 - u0, v1 - v0);
  if (kind === "lid" && whole && slim >= 13) {
    // One bright raised plate, held by dark corners, with a small lit panel.
    lay("roof.plate", "plate", "secondary", [top, top + 1], {
      skip: "<",
      soft: FACE,
    });
    pen.box(
      "roof.lid",
      "plate",
      slot,
      "up",
      [u0 + 2, u1 - 2],
      [v0 + 2, v1 - 2],
      [top + 1, top + 3],
      { skip: "<", soft: FACE, cut: 2 },
    );
    for (const u of slim < 24 ? [] : [u0 + 1, u1 - 4])
      for (const v of [v0 + 1, v1 - 4])
        pen.box(
          "roof.lid.clamp",
          "frame",
          "secondary",
          "up",
          [u, u + 3],
          [v, v + 3],
          [top + 1, top + 4],
          { skip: "<", soft: EDGE, shade: 1.5 },
        );
    if (w * d < 2) return;
    pen.box(
      "roof.lid.panel",
      "paint",
      "dark",
      "up",
      [u1 - 11, u1 - 5],
      [m[1] - 2.5, m[1] + 2.5],
      [top + 3, top + 3.1],
      { skip: "<|" },
    );
    pen.box(
      "roof.lid.light",
      "paint",
      "emit_a",
      "up",
      [u1 - 10, u1 - 6],
      [m[1] - 1.5, m[1] + 1.5],
      [top + 3.1, top + 3.2],
      { skip: "<|" },
    );
    return;
  }
  if (kind === "split" && w > 2 && whole) {
    roofPlate(pen, "plate", [x, y, w - 1, d], top, edge, shapeOf, slot);
    roofPlate(pen, "low", [x + w - 1, y, 1, d], top, edge, shapeOf);
    return;
  }
  lay("roof.plate", "plate", slot, [top, top + 1], {
    skip: "<",
    soft: FACE,
  });
  if (whole) {
    const u: Range = [u0, u1],
      v: Range = [v0, v1];
    pen.screws("up", u, v, top + 1, 1, 4);
    // A seam in a long plate.
    if (w >= 3 && kind !== "slash")
      pen.box(
        "roof.seam",
        "paint",
        "dark",
        "up",
        [m[0] - 0.25, m[0] + 0.25],
        [v[0] + 1, v[1] - 1],
        [top + 1, top + 1.05],
        { skip: "<|", shade: 1.5 },
      );
  }
  if (kind === "slash" && whole)
    for (let i = 0; i < 3; i++) {
      const u = m[0] - 14 + i * 7,
        h = Math.min(8, (v1 - v0) / 2 - 3);
      pen.prism(
        "roof.slash",
        "paint",
        "accent",
        "up",
        [
          [u, m[1] - h],
          [u + 4, m[1] - h],
          [u + 4 + h, m[1] + h],
          [u + h, m[1] + h],
        ],
        [top + 1, top + 1.06],
        { skip: "<|" },
      );
    }
  if (kind.endsWith("hatch") && whole) {
    pen.box(
      "roof.hatch",
      "service",
      kind === "red hatch" ? "accent" : "metal",
      "up",
      [m[0] - 5, m[0] + 5],
      [m[1] - 4, m[1] + 4],
      [top + 1, top + 2],
      { skip: "<", soft: FACE, cut: 2 },
    );
    pen.box(
      "roof.hatch.bar",
      "paint",
      "dark",
      "up",
      [m[0] - 3, m[0] + 3],
      [m[1] - 0.7, m[1] + 0.7],
      [top + 2, top + 2.1],
      { skip: "<" },
    );
  }
}
