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
  FACE,
  bevelled,
} from "./pen";
import { bendAt, curveAt, mitreOf, SMOOTH, holds } from "./outline";
import { hullDoor } from "./doors";

interface Block {
  kind: string;
  w: number;
}
/** Blocks along a side of the hull: larger on longer sides, never the same one
 * twice in a row, the largest at most three times. */
export function hullBlocks(texels: number, seed: string): Block[] {
  const tiles = texels / 16,
    large = tiles >= 20 ? 96 : tiles >= 10 ? 64 : tiles >= 5 ? 48 : 32,
    kinds: [string, number][] = [
      ["plate", large],
      ["split", large * 0.75],
      ["louvre", 32],
      ["tiers", Math.max(32, large * 0.5)],
      ["hatch", 32],
      ["slash", 32],
      ["service", Math.max(32, large * 0.5)],
    ],
    out: Block[] = [],
    used: Record<string, number> = {};
  let left = Math.round(texels),
    last = "",
    i = 0;
  while (left >= 24) {
    const order = kinds
        .map(([kind, w], k) => ({
          kind,
          w: Math.round(w / 8) * 8,
          rank: (used[kind] ?? 0) * 2 + hash01(seed, i, k) + (k ? 0.35 : 0),
        }))
        .filter(
          ({ kind, w }) =>
            kind !== last &&
            w <= left &&
            !(kind === "plate" && (used.plate ?? 0) > 2),
        )
        .sort((a, b) => a.rank - b.rank),
      pick = order[0];
    if (!pick) {
      out.push({ kind: last === "plate" ? "tiers" : "plate", w: left });
      left = 0;
      break;
    }
    // No sliver at the end.
    const w = left - pick.w < 14 ? left : pick.w;
    out.push({ kind: pick.kind, w });
    used[pick.kind] = (used[pick.kind] ?? 0) + 1;
    last = pick.kind;
    left -= w;
    i++;
  }
  if (left > 0) {
    if (out.length) out[out.length - 1]!.w += left;
    else out.push({ kind: "plate", w: left });
  }
  return out;
}
/** One block of hull plates. The hull line is across 0, space is below it. */
function hullBlock(
  pen: Pen,
  { kind }: Block,
  [a, b]: Range,
  [z0, z1]: Range,
  seed: string,
  /** One hatch of a side wears the faction's colour. */
  bright: boolean,
) {
  const w = b - a,
    h = z1 - z0,
    plate = (
      u: Range,
      v: Range,
      look: Partial<Look> & {
        slot?: StructureSlot;
        cut?: number;
        deep?: number;
      } = {},
    ) => {
      const { slot = "primary", deep = 2, ...rest } = look;
      pen.box("hull.plate", "plate", slot, "across", u, [-deep, 0], v, {
        skip: ">",
        soft: FACE,
        cut: Math.min(
          2,
          Math.floor((v[1] - v[0]) / 4),
          Math.floor((u[1] - u[0]) / 4),
        ),
        ...rest,
      });
    };
  const slats = (u: Range, v: Range) => {
    pen.box("hull.recess", "service", "dark", "across", u, [-1, 0], v, {
      skip: ">",
    });
    for (let z = v[0] + 1; z < v[1]; z += 2)
      pen.box(
        "hull.slat",
        "service",
        "metal",
        "across",
        [u[0] + 1, u[1] - 1],
        [-2, -1],
        [z + 0.1, z + 1.1],
        { skip: ">", soft: [0.3, 0.7], shade: 1.3 },
      );
  };
  const m = Math.round((a + b) / 2),
    third = Math.round(h / 3);
  if (h < 9 || w < 20) return plate([a, b], [z0, z1]);
  switch (kind) {
    case "split": {
      const s = a + Math.round(w * (hash01(seed) < 0.5 ? 0.36 : 0.64));
      plate([a, s], [z0, z1]);
      plate([s, b], [z0, z1], { shade: 0.94 });
      break;
    }
    case "tiers":
      plate([a, b], [z0 + third, z1]);
      plate([a, b], [z0, z0 + third], { slot: "secondary", shade: 1.2 });
      break;
    case "louvre":
      plate([a, a + 5], [z0, z1], { cut: 1 });
      plate([b - 5, b], [z0, z1], { cut: 1 });
      plate([a + 5, b - 5], [z1 - 4, z1], { cut: 0 });
      plate([a + 5, b - 5], [z0, z0 + 4], { cut: 0 });
      slats([a + 5, b - 5], [z0 + 4, z1 - 4]);
      break;
    case "hatch":
      plate([a, b], [z0, z1]);
      pen.box(
        "hull.hatch",
        "plate",
        bright ? "accent" : "primary",
        "across",
        [m - 8, m + 8],
        [-3, -2],
        [z0 + 4, z1 - 3],
        { skip: ">", soft: [0.5, 0.7], cut: 2, shade: 0.92 },
      );
      pen.box(
        "hull.handle",
        "paint",
        bright ? "primary" : "accent",
        "across",
        [m - 3, m + 3],
        [-3.35, -3],
        [z0 + 6, z0 + 7.5],
        { skip: ">", soft: [0.2, 0.2] },
      );
      break;
    case "slash":
      plate([a, b], [z0, z1]);
      for (let i = 0; i < 3; i++) {
        const u = a + 6 + i * 5,
          lean = Math.min(6, h - 6);
        pen.prism(
          "hull.slash",
          "paint",
          "accent",
          "across",
          [
            [u, z0 + 4],
            [u + 3, z0 + 4],
            [u + 3 + lean, z0 + 4 + lean],
            [u + lean, z0 + 4 + lean],
          ],
          [-2.06, -2],
          { skip: ">|" },
        );
      }
      break;
    case "service": {
      plate([a, b], [z0 + third * 2, z1]);
      pen.box(
        "hull.recess",
        "service",
        "secondary",
        "across",
        [a, b],
        [-1, 0],
        [z0, z0 + third * 2],
        { skip: ">" },
      );
      for (let z = z0 + 2, k = 0; z < z0 + third * 2 - 2; z += 4, k++)
        pen.box(
          "hull.pipe",
          "service",
          k % 2 ? "accent" : "trim",
          "across",
          [a + 2, b - 2],
          [-3, -1],
          [z, z + 2],
          { skip: ">", soft: [0.7, 0.9] },
        );
      for (let u = a + 6; u < b - 4; u += 14)
        pen.box(
          "hull.clamp",
          "frame",
          "secondary",
          "across",
          [u, u + 2],
          [-4, -1],
          [z0, z0 + third * 2],
          { skip: ">", soft: EDGE },
        );
      break;
    }
    default:
      plate([a, b], [z0, z1]);
      pen.screws("across", [a, b], [z0, z1], -2, -1);
  }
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
    rim = tall ? (cut < full ? 3 : 4) : 3,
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
      belt: Range = [z0 + skirt + 1, z1 - rim - (cut < full ? 0 : 1)],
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
          [-2, z0 + skirt],
          [-2, z0 + skirt - 2],
          [0, z0],
        ],
        [u, v],
        endsOf(u, v),
        { shade: glass ? 1 : 1.5, hide: [3] },
      );
      // The stripe of the faction, all along the foot of the plates.
      pen.strip(
        "hull.stripe",
        "plate",
        "accent",
        rectangle([-1, 0], [z0 + skirt, z0 + skirt + 0.9]),
        [u, v],
        endsOf(u, v),
        { hide: [0, 1] },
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
          [z1 - rim, z1 - 2],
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
          [-2.4, -2],
          [z0 + skirt - 2, z0 + skirt - 1],
          { skip: ">" },
        );
        pen.lamp(u + 7, -5, z0 + skirt, 5, "emit_a");
      }
    const top: Range = glass ? [belt[0], sill - 1] : belt;
    let from = 0;
    if (curve) curvedSide(pen, length, ends, curve, top, z0 + skirt, tall);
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
          named,
          [-2, 0],
          top,
          {
            skip: ">",
            soft: FACE,
            cut: 2,
            shade: 1.2,
          },
        );
        pen.screws("across", named, top, -2, -1, 2);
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
          `${i}:${k}`,
          blocks.findIndex(({ kind }) => kind === "hatch") === k,
        );
        // A dark rib where two large blocks meet.
        if (k && tall && !glass && blocks[k - 1]!.w + block.w >= 64)
          pen.box(
            "hull.rib",
            "frame",
            "secondary",
            "across",
            [u - 2.1, u + 2.1],
            [-3.1, 0],
            [z0 + skirt - 0.1, z1 - 3.1],
            { skip: ">", soft: [0.6, 0.9] },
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
        rectangle([-2, 0], [z1 - rim, z1 - 2]),
        [0, length],
        ends,
        { hide: [1] },
      );
    // What two sides leave open at an outer corner.
    const next = turns[(i + 1) % n]!,
      by = bendAt(outline, i + 1);
    if (by >= SMOOTH && !covered[(i + 1) % n]) {
      const at = new Pen(out, "outside", { x: b[0], y: b[1], turn: turns[i]! }),
        reach = Math.tan(by / 2),
        wedge = (r: number): Pt2[] => {
          const e: Pt2 = [Math.sin(by) * r, -Math.cos(by) * r];
          return [[0, 0], [0, -r], [reach * r, -r], e];
        };
      at.prism(
        "hull.corner",
        "frame",
        "secondary",
        "up",
        wedge(2),
        [z0 + skirt, z1 - (cut < full ? 0 : rim)],
        // Its two inner sides lie against the ends of the plates.
        { soft: [0.3, 0.5], skip: "<", hide: [0, 3] },
      );
      if (tall && !(glass && volume.glass.includes((i + 1) % n)))
        for (const [turn, x] of [
          [turns[i]!, -1],
          [next, 0],
        ] as const)
          new Pen(out, "outside", { x: b[0], y: b[1], turn }).box(
            "hull.rib",
            "frame",
            "secondary",
            "across",
            x ? [-3.1, reach * 2 + 0.1] : [-reach * 2 - 0.1, 3.1],
            [-3.1, -1],
            [z0 + skirt - 2.1, z1 - (cut < full ? 0.1 : 3)],
            { skip: ">", soft: [0.6, 0.9] },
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
  foot: number,
  tall: boolean,
) {
  const span: Range = [first ? 0.4 : 0, last ? length - 0.4 : length],
    meet: Range = [first ? 0 : ends[0], last ? 0 : ends[1]];
  // Under a window there is only the foot.
  if (high - low > 1)
    pen.strip(
      "hull.plate",
      "plate",
      "primary",
      [
        [0, low],
        [0, high],
        [-1.2, high],
        [-2, high - 0.7],
        [-2, low + 0.7],
        [-1.2, low],
      ],
      span,
      meet,
      { skip: `${first ? "" : "<"}${last ? "" : ">"}` },
    );
  if (!tall || plate % 2) return;
  pen.box(
    "hull.line",
    "light",
    "emit_a",
    "across",
    span,
    [-2.4, -2],
    [foot - 2, foot - 1],
    { skip: ">", glow: false },
  );
  pen.lamp(length / 2, -5, foot, 1.6, "emit_a");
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
        "primary",
        "across",
        [a, b],
        [-2, 0],
        [v0, v1],
        {
          skip: ">",
          // A low strip has no room for soft corners.
          ...(v1 - v0 > 2 && { soft: FACE, cut: 1 }),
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
      [-3.2, 0],
      [v0, v1],
      { skip: ">", soft: [0.5, 0.8] },
    );
  pen.box(
    "mount.socket",
    "service",
    "metal",
    "across",
    [a + 2, b - 2],
    [-1, 0],
    [z0 + 2, z1 - 2],
    { skip: ">" },
  );
}
