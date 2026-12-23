/** Sides of the hull, seen from space. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import {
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
} from "./pen";
import { bendAt, curveAt, mitreOf, SMOOTH, holds } from "./outline";
import { hullDoor } from "./doors";

const HEAVY: [number, number] = [0.9, 0.95];
/** Thickness of the plate that carries the name, texels. */
export const NAME = 4;
interface Block {
  kind: string;
  w: number;
}
/** Bays along a side of the hull, each two to four metres: never the same one twice
 * in a row, so that a long side has a rhythm and no pattern. */
export function hullBlocks(texels: number, seed: string): Block[] {
  const kinds: [string, number][] = [
      ["panel", texels >= 200 ? 64 : 48],
      ["louvre", 40],
      ["service", 40],
      ["step", 48],
      ["lid", 32],
    ],
    out: Block[] = [],
    used: Record<string, number> = {};
  let left = Math.round(texels),
    last = "",
    i = 0;
  while (left >= 24) {
    const pick = kinds
      .map(([kind, w], k) => ({
        kind,
        w: Math.min(w, left),
        rank: (used[kind] ?? 0) * 2 + hash01(seed, i, k) * 1.6 + (k ? 0.2 : 0),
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
    w > 76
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
/** One bay of the side. The hull line is across 0, space is below it. */
function hullBlock(
  pen: Pen,
  { kind }: Block,
  [a, b]: Range,
  [z0, z1]: Range,
  seed: string,
  /** One lid of a side wears the strong colour. */
  bright: boolean,
  /** Bays near the ends of a ship are dark. */
  dark: boolean,
) {
  const w = b - a,
    h = z1 - z0,
    main: StructureSlot = dark ? "secondary" : "primary",
    shade = 1 + (hash01(seed, "tone") - 0.5) * 0.12,
    plate = (
      u: Range,
      v: Range,
      deep: number,
      slot: StructureSlot,
      skin: string,
    ) =>
      pen.box(
        "hull.plate",
        "plate",
        slot,
        "across",
        [u[0] + 0.5, u[1] - 0.5],
        [-deep, 0],
        v,
        { skip: ">", soft: HEAVY, skin, shade },
      );
  if (h < 9 || w < 20) return plate([a, b], [z0, z1], 3, main, "rail");
  switch (kind) {
    case "step": {
      const s = z0 + Math.round(h * 0.42);
      plate([a, b], [s, z1], 6, main, "rail");
      plate([a, b], [z0, s - 0.6], 3, dark ? "primary" : "secondary", "rail");
      break;
    }
    case "louvre":
      plate([a, b], [z0, z1], 4, main, "louvre");
      break;
    case "lid":
      plate([a, b], [z0, z1], 5, bright ? "accent" : "secondary", "lid");
      break;
    case "service": {
      // An open bay between two posts: its ducts lie deep in the hull.
      pen.box(
        "hull.bay",
        "service",
        "metal",
        "across",
        [a, b],
        [-1, 0],
        [z0, z1],
        { skip: ">|", skin: "bay" },
      );
      for (const [u, v] of [
        [a, a + 6],
        [b - 6, b],
      ] as const) {
        pen.box(
          "hull.post",
          "frame",
          "secondary",
          "across",
          [u + 0.4, v - 0.4],
          [-5, 0],
          [z0 - 0.75, z1 + 0.4],
          { skip: ">", soft: HEAVY, skin: "rail" },
        );
        pen.box(
          "hull.line",
          "light",
          "emit_b",
          "across",
          [(u + v) / 2 - 0.7, (u + v) / 2 + 0.7],
          [-5.3, -5],
          [z0 + h * 0.3, z0 + h * 0.75],
          { skip: ">" },
        );
      }
      const m = hash01(seed, "box") < 0.5 ? a + 9 : b - 21;
      plate([a + 6, b - 6], [z1 - 5, z1], 4, main, "rail");
      if (w >= 34)
        pen.box(
          "hull.box",
          "service",
          main,
          "across",
          [m, m + 12],
          [-4, -1],
          [z0 + 2, z0 + h * 0.55],
          { skip: ">", soft: HEAVY, skin: "plate" },
        );
      break;
    }
    default:
      plate([a, b], [z0, z1], 4, main, "panel");
      if (w >= 32 && h >= 18 && hash01(seed, "pod") < 0.7)
        hullPod(pen, [a, b], [z0, z1], seed, dark ? "primary" : "secondary");
  }
}
/** A strong box bolted on a plate, with its cable and an amber lamp. */
function hullPod(
  pen: Pen,
  [a, b]: Range,
  [z0, z1]: Range,
  seed: string,
  slot: StructureSlot,
) {
  const w = 14,
    m = hash01(seed, "side") < 0.5 ? a + 5 : b - 5 - w,
    low = z0 + Math.round((z1 - z0) * 0.34),
    high = z1 - 2;
  pen.box(
    "hull.pod",
    "service",
    slot,
    "across",
    [m, m + w],
    [-9.8, -4],
    [low, high],
    { skip: ">", soft: HEAVY, cut: 2, skin: "lid" },
  );
  pen.box(
    "hull.pod",
    "service",
    "metal",
    "across",
    [m + 4, m + w - 4],
    [-7, -4],
    [z0 - 1, low],
    { skip: ">", soft: HEAVY },
  );
  pen.box(
    "hull.line",
    "light",
    "emit_b",
    "across",
    [m + w / 2 - 3, m + w / 2 + 3],
    [-10.3, -10],
    [high - 4.4, high - 3],
    { skip: ">" },
  );
  pen.lamp(m + w / 2, -11, high - 4, 2, "emit_b");
}
export function hullSides(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline } = volume,
    // Wings keep their height: only what stands over a room is cut away.
    cut = volume.rooms ? (input.cut ?? Infinity) : Infinity,
    [z0, full] = volume.z,
    z1 = Math.min(full, cut),
    tall = full - z0 >= 24,
    skirt = tall ? 7 : 3,
    rim = tall ? (cut < full ? 3 : 6) : 3,
    xs = outline.map((p) => p[0]),
    [west, east] = [Math.min(...xs), Math.max(...xs)],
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
  outline.forEach((a, i) => {
    const n = outline.length,
      b = outline[(i + 1) % n]!,
      length = lengthOf(a, b) * TEXELS,
      frame = frameOf(a, b),
      pen = new Pen(out, "outside", frame);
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
          [-1, 0],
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
      // Sides that meet in an inner corner cross: none has the height of the next.
      own = 0.1 + 0.1 * (i % 3),
      belt: Range = [
        z0 + skirt + 1 + own,
        z1 - rim - (cut < full ? 0 : 1) - own,
      ],
      sill = Math.min(input.floor + 11, belt[1]);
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
      if (cut >= full)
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
        glass ? "primary" : "secondary",
        [
          [0, z0 + skirt],
          [-3, z0 + skirt],
          [-3, z0 + skirt / 2],
          [-1, z0],
          [0, z0],
        ],
        [u, v],
        endsOf(u, v),
        { hide: [4], skin: "foot" },
      );
      if (cut >= full || glass) continue;
      // The top of the cut wall.
      pen.box(
        "hull.rail",
        "frame",
        "secondary",
        "up",
        [u, v],
        [-2, 2],
        [z1 - 2, z1 + 0.1],
        { soft: EDGE, skip: "<" },
      );
      if (tall)
        pen.box(
          "hull.band",
          "frame",
          "secondary",
          "across",
          [u, v],
          [-1, 0],
          [z1 - rim + 0.25, z1 - 2],
          { skip: ">" },
        );
    }
    const busy = (u: number, v: number) =>
      mounts.some(
        ({ m, along }) =>
          along - m.cells[0] * 8 < v && along + m.cells[0] * 8 > u,
      );
    // One line of light low on the hull, not in every plate.
    if (tall && length > 40)
      for (let u = 24; u < length - 16; u += 64) {
        if (busy(u - 2, u + 16)) continue;
        pen.box(
          "hull.line",
          "light",
          "emit_a",
          "across",
          [u, u + 14],
          [-3.4, -3],
          [z0 + skirt - 2.4, z0 + skirt - 1.2],
          { skip: ">" },
        );
        pen.lamp(u + 7, -5, z0 + skirt, 5, "emit_a");
      }
    const top: Range = glass ? [belt[0], sill - 1] : belt;
    let from = 0;
    if (curve)
      curvedSide(pen, length, ends, curve, top, darkAt((a[0] + b[0]) / 2));
    const plates = (to: number) => {
      if (curve) return;
      if (to - from < 1) return;
      const named = (input.marks ?? [])
        .map(({ at, metres }) => {
          const x = (at[0] - a[0]) * TEXELS,
            y = (at[1] - a[1]) * TEXELS,
            c = Math.cos(frame.turn),
            s = Math.sin(frame.turn),
            half = Math.ceil((metres * TEXELS) / 2) + 2,
            m = Math.round(x * c + y * s);
          return Math.abs(y * c - x * s) < 6
            ? ([m - half, m + half] as Range)
            : undefined;
        })
        .find((r) => r && r[0] >= from && r[1] <= to);
      if (named) {
        plates(named[0]);
        // A dark plate for the name, so that its letters read.
        pen.box(
          "hull.plate",
          "plate",
          "secondary",
          "across",
          [named[0] + 0.5, named[1] - 0.5],
          [-NAME, 0],
          top,
          { skip: ">", soft: HEAVY, skin: "sign" },
        );
        from = named[1];
        if (to - from < 1) return;
      }
      let u = from;
      const blocks = hullBlocks(
        to - from,
        `${input.id}:${volume.id}:${i}:${from}`,
      );
      blocks.forEach((block, k) => {
        const range: Range = [u, u + block.w];
        hullBlock(
          pen,
          block,
          range,
          top,
          `${input.id}:${i}:${k}`,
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
      if (m.door)
        hullDoor(
          new Pen(out, "outside", frame, `door:${m.id}`),
          [lo, hi],
          [input.floor, z1],
          input,
        );
      else mountFrame(pen, [lo, hi], m.z ?? belt, belt);
    }
    plates(length);
    if (glass) {
      const high = cut < full ? z1 - 2 : z1 - rim;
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
      if (cut < full)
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
    if (cut >= full)
      pen.strip(
        "hull.brow",
        "plate",
        glass ? "primary" : "secondary",
        rectangle([-1, 0], [z1 - rim - 1, z1 - 2]),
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
      // One strong post round the corner, as deep as the plates beside it.
      const r = tall ? 4.6 : 3.4,
        arm = reach * r + (tall ? 7 : 3),
        [c, s] = [Math.cos(by), Math.sin(by)];
      at.prism(
        "hull.corner",
        "frame",
        darkAt(b[0]) ? "secondary" : "primary",
        "up",
        [
          [-(arm - reach * r), 0],
          [-(arm - reach * r), -r],
          [reach * r, -r],
          [c * (arm - reach * r) + s * r, s * (arm - reach * r) - c * r],
          [c * (arm - reach * r), s * (arm - reach * r)],
          [0, 0],
        ],
        [z0 + 2, z1 - (cut < full ? 0 : rim - 0.4)],
        {
          soft: tall ? HEAVY : [0.3, 0.5],
          skip: "<",
          hide: [4, 5],
          skin: "plain",
        },
      );
    }
  });
}
/** One short side of a curve. Its plate runs on into the next side; only where a
 * plate ends there is a gap, as between the plates of a straight side. */
function curvedSide(
  pen: Pen,
  length: number,
  ends: Range,
  { plate, first, last }: NonNullable<ReturnType<typeof curveAt>>,
  [low, high]: Range,
  dark: boolean,
) {
  // Under a window there is only the foot.
  if (high - low < 1) return;
  const span: Range = [first ? 0.5 : 0, last ? length - 0.5 : length],
    meet: Range = [first ? 0 : ends[0], last ? 0 : ends[1]],
    thick = plate % 2 ? 3 : 6;
  pen.strip(
    "hull.plate",
    "plate",
    (plate % 2 === 0) !== dark ? "primary" : "secondary",
    [
      [0, low],
      [0, high],
      [1 - thick, high],
      [-thick, high - 1],
      [-thick, low + 1],
      [1 - thick, low],
    ],
    span,
    meet,
    { skip: `${first ? "" : "<"}${last ? "" : ">"}`, skin: "rail" },
  );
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
