/** What lies between the rooms and the hull: frames, pipes and machinery. One looks
 * down on it when the roof is off, and there a hull shows how thick it is. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, type Pt2 } from "./layers";
import type { BuiltStructure, Range, StructureInput } from "./input";
import { Pen, lengthOf, octagon } from "./pen";
import { areaOf, fillTiles, insetOutline, partsIn } from "./outline";

/** Frames and pipes on the inner side of the hull reach this far in, texels. */
const RIBS = 6;
/** Tiles along each side of a room of middle size. */
const ROOM = [0, 1, 2, 3];
type Slot = Parameters<Pen["box"]>[2];
/** A slot and how much lighter or darker it is laid on. */
type Paint = readonly [slot: Slot, shade: number];
interface Style {
  /** Pipes that run round the ship: height over the floor, radius. */
  pipes: readonly (readonly [up: number, radius: number, slot: Slot])[];
  /** Rings round the pipes, about every so many texels. */
  rings?: { every: number; paint: Paint };
  /** Frames: half their width. Under a cover nobody sees any. */
  frame?: { half: number; paint: Paint };
  /** A smooth cover instead of open pipes, with a line along its top. */
  cover?: { plate: Paint; line: Paint };
  /** Plates bolted over holes. */
  patch?: Paint;
  tank: { body: Paint; band: Paint };
  duct: { side: Paint; lid: Paint };
  cabinet: { low: Paint; high: Paint; lid: Paint };
}
const STYLES: Record<NonNullable<StructureInput["works"]> | "plain", Style> = {
  plain: {
    pipes: [
      [6, 2, "metal"],
      [12.5, 1.3, "accent"],
      [19, 1.8, "primary"],
    ],
    frame: { half: 1.5, paint: ["metal", 0.55] },
    tank: { body: ["primary", 1], band: ["secondary", 1.5] },
    duct: { side: ["secondary", 1.4], lid: ["primary", 1] },
    cabinet: {
      low: ["primary", 1],
      high: ["secondary", 1.5],
      lid: ["accent", 1],
    },
  },
  // Raiders: nothing matches, and what leaks gets a plate.
  rough: {
    pipes: [
      [5.5, 1.8, "metal"],
      [11, 1.4, "trim"],
      [18, 2.2, "accent"],
    ],
    rings: { every: 31, paint: ["metal", 0.6] },
    frame: { half: 1.5, paint: ["secondary", 1.6] },
    patch: ["trim", 0.95],
    tank: { body: ["metal", 0.9], band: ["accent", 1] },
    duct: { side: ["secondary", 1.8], lid: ["primary", 1] },
    cabinet: {
      low: ["accent", 0.9],
      high: ["primary", 1],
      lid: ["trim", 1],
    },
  },
  // Aurelian and crystal ships: all of it behind smooth covers.
  clean: {
    pipes: [],
    cover: { plate: ["primary", 1], line: ["accent", 1] },
    tank: { body: ["primary", 1], band: ["accent", 1] },
    duct: { side: ["secondary", 1.4], lid: ["primary", 1] },
    cabinet: {
      low: ["secondary", 1.5],
      high: ["primary", 1],
      lid: ["accent", 1],
    },
  },
  // Miners: few parts, all of them thick.
  heavy: {
    pipes: [
      [6.5, 3, "primary"],
      [17.3, 3, "metal"],
    ],
    rings: { every: 22, paint: ["secondary", 1.5] },
    frame: { half: 2.5, paint: ["secondary", 1.2] },
    tank: { body: ["primary", 1], band: ["secondary", 1.3] },
    duct: { side: ["primary", 0.9], lid: ["metal", 0.8] },
    cabinet: {
      low: ["secondary", 1.6],
      high: ["primary", 1],
      lid: ["metal", 0.9],
    },
  },
};
const styleOf = ({ works }: StructureInput) => STYLES[works ?? "plain"];
/** Along a bare part of the hull. `ends`: how it meets the next side. */
export function ribs(
  pen: Pen,
  [u, v]: Range,
  ends: Range,
  input: StructureInput,
) {
  const { floor, wall } = input,
    { pipes, rings, frame, cover, patch } = styleOf(input),
    seed = `${input.id}:${pen.frame.x}:${pen.frame.y}:${u}`,
    along = (count: number) => (k: number) =>
      Math.round(u + ((v - u) * (k + 0.5)) / count);
  for (const [up, r, slot] of pipes) {
    const z = floor + up;
    if (z + r > wall - 4) continue;
    pen.strip(
      "hollow.pipe",
      "service",
      slot,
      octagon([4.4 - r, 4.4 + r], [z - r, z + r], r * 0.6),
      [u, v],
      ends,
    );
    if (!rings) continue;
    const n = Math.floor((v - u - 8) / rings.every),
      at = along(n);
    for (let k = 0; k < n; k++)
      pen.prism(
        "hollow.ring",
        "service",
        rings.paint[0],
        "along",
        octagon([3.8 - r, 5 + r], [z - r - 0.6, z + r + 0.6], r * 0.6),
        [at(k) + 5, at(k) + 8],
        { soft: [0.3, 0.3], shade: rings.paint[1] },
      );
  }
  if (cover) {
    const top = Math.min(wall - 8, floor + 17);
    pen.strip(
      "hollow.cover",
      "service",
      cover.plate[0],
      [
        [2, floor],
        [6.6, floor],
        [6.6, top - 5],
        [4, top],
        [2, top],
      ],
      [u, v],
      ends,
      { shade: cover.plate[1], skin: "panel", hide: [0, 4] },
    );
    pen.strip(
      "hollow.cover",
      "service",
      cover.line[0],
      octagon([2, 3.6], [top, top + 1.4], 0.4),
      [u, v],
      ends,
      { shade: cover.line[1], hide: [0, 6] },
    );
  }
  if (!frame) return;
  const n = Math.floor((v - u - 6) / 18),
    at = along(n);
  for (let k = 0; k < n; k++) {
    const c = at(k);
    pen.box(
      "hollow.frame",
      "frame",
      frame.paint[0],
      "across",
      [c - frame.half, c + frame.half],
      [2, RIBS + 1],
      // Not higher than the pipes they carry, or they stand up over the edge.
      [floor, Math.min(wall - 8, floor + 16)],
      { skip: "<", soft: [0.4, 0.4], shade: frame.paint[1] },
    );
    if (patch && hash01(seed, "patch", k) < 0.45) {
      const low = floor + 2 + Math.floor(hash01(seed, "low", k) * 6);
      pen.box(
        "hollow.patch",
        "service",
        patch[0],
        "across",
        [c + 3, c + 11],
        [RIBS, RIBS + 1],
        [low, low + 8],
        { skip: "<", soft: [0.3, 0.3], shade: patch[1], skin: "patched" },
      );
    }
  }
}
type Box = readonly [Range, Range];
/** Straight and wide enough for a machine? Then its two sides. */
function boxOf(shape: readonly Pt2[]): Box | undefined {
  const [us, vs] = [shape.map((p) => p[0]), shape.map((p) => p[1])],
    u: Range = [Math.ceil(Math.min(...us)), Math.floor(Math.max(...us))],
    v: Range = [Math.ceil(Math.min(...vs)), Math.floor(Math.max(...vs))],
    size = (Math.max(...us) - u[0]) * (Math.max(...vs) - v[0]);
  return areaOf(shape) > size - 3 && u[1] - u[0] >= 6 && v[1] - v[0] >= 6
    ? [u, v]
    : undefined;
}
/** A lying tank, a duct, a cabinet or a stack of pipes, with its top just under the
 * edge of the walls. */
function machine(
  pen: Pen,
  [u, v]: Box,
  kind: "tank" | "duct" | "cabinet",
  input: StructureInput,
  seed: string,
) {
  const long = u[1] - u[0] >= v[1] - v[0],
    [a, b] = long ? u : v,
    [c, d] = long ? v : u,
    { floor, wall, works } = input,
    style = styleOf(input),
    top = Math.min(wall - 5, floor + 23),
    tone = 0.94 + 0.12 * hash01(seed, "tone"),
    /** Along the long side, across it, up. */
    box = (
      slot: Slot,
      along: Range,
      across: Range,
      up: Range,
      look: Parameters<Pen["box"]>[7] = {},
    ) =>
      pen.box(
        "hollow.machine",
        slot.startsWith("emit") ? "light" : "service",
        slot,
        "up",
        ...((long ? [along, across] : [across, along]) as [Range, Range]),
        up,
        { skip: "<", shade: slot.startsWith("emit") ? 1 : tone, ...look },
      );
  switch (kind) {
    case "tank": {
      // On two feet, with coloured bands and a valve.
      const r = Math.min(8, Math.floor((d - c) / 2)),
        m = (c + d) / 2,
        z = top - r,
        ring = (grow: number) =>
          octagon(
            [m - r - grow, m + r + grow],
            [z - r - grow, z + r + grow],
            (r + grow) * 0.58,
          ),
        lie = (slot: Slot, shape: Pt2[], along: Range, shade = 1) =>
          pen.prism(
            "hollow.machine",
            "service",
            slot,
            long ? "along" : "across",
            shape,
            along,
            { soft: [0.5, 0.6], shade },
          );
      const { body, band } = style.tank,
        broad = works === "heavy" ? 5 : 3;
      lie(body[0], ring(-0.8), [a + 1, b - 1], body[1]);
      for (const at of b - a > 22
        ? [a + 4, b - 4 - broad]
        : [Math.round((a + b - broad) / 2)])
        lie(band[0], ring(0), [at, at + broad], band[1]);
      for (const at of [a + 5, b - 8])
        // Never level with a band, or the two flicker.
        box("metal", [at + 0.3, at + 1.7], [c + 1, d - 1], [floor, z - r + 2], {
          shade: 0.7,
        });
      break;
    }
    case "duct": {
      const { side, lid } = style.duct;
      box(side[0], [a, b], [c, d], [floor, top - 6], { shade: side[1] });
      box(lid[0], [a + 1, b - 1], [c + 1, d - 1], [top - 6, top], {
        soft: [0.7, 0.8],
        skin: works === "clean" ? "panel" : "louvre",
        cut: works === "clean" ? 2.5 : 1,
        shade: lid[1],
      });
      // Not in the middle: it lies where the hole was.
      if (style.patch && b - a >= 14 && d - c >= 9)
        box(style.patch[0], [a + 2, a + 10], [c + 2, d - 2], [top, top + 1], {
          soft: [0.3, 0.3],
          skin: "patched",
          shade: style.patch[1],
        });
      break;
    }
    case "cabinet": {
      const m = Math.round((a + b) / 2),
        { low, high, lid } = style.cabinet;
      box(low[0], [a, m - 1], [c, d], [floor, top - 3], {
        soft: [0.7, 0.8],
        skin: "plate",
        shade: low[1],
      });
      box(high[0], [m, b], [c, d], [floor, top], {
        soft: [0.7, 0.8],
        skin: "panel",
        shade: high[1],
      });
      if (d - c >= 8)
        box(lid[0], [m + 2, b - 2], [c + 2, d - 2], [top, top + 1], {
          soft: [0.4, 0.4],
          shade: lid[1],
        });
      box(
        works === "clean" ? "emit_a" : "emit_b",
        [a + 2, m - 3],
        [c + 1.4, c + 2.6],
        [top - 3, top - 2],
      );
    }
  }
}
/** Machinery on the places that belong to no room. */
export function hollows(
  out: BuiltStructure,
  input: StructureInput,
  /** Tiles of the hull without a room. */
  free: readonly string[],
) {
  const volume = input.volumes.find((v) => v.rooms)!,
    { outline } = volume,
    { floor, wall } = input,
    pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    inner = insetOutline(outline, RIBS + 2),
    seen = [
      ...volume.glass.map(
        (i) => [outline[i]!, outline[(i + 1) % outline.length]!] as const,
      ),
      ...input.doors.map(({ a, b }) => [a, b] as const),
    ],
    // Not in front of a window or a door.
    clear = (x: number, y: number) =>
      seen.every(([a, b]) => {
        const l = lengthOf(a, b),
          t = Math.max(
            0,
            Math.min(
              1,
              ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) /
                (l * l),
            ),
          );
        return (
          Math.hypot(
            x - a[0] - t * (b[0] - a[0]),
            y - a[1] - t * (b[1] - a[1]),
          ) > 1.4
        );
      }),
    empty = new Set(free),
    walled = (x: number, y: number) => !empty.has(`${x},${y}`),
    // Where a room still fits, as in a hull that somebody has just begun, the
    // floor stays free: one builds there.
    roomy = (x: number, y: number) =>
      ROOM.some((dx) =>
        ROOM.some((dy) =>
          ROOM.every((i) => ROOM.every((j) => !walled(x - dx + i, y - dy + j))),
        ),
      ),
    open = new Set(
      free.filter((k) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return clear(x + 0.5, y + 0.5) && !roomy(x, y);
      }),
    ),
    kinds = ["tank", "duct", "cabinet"] as const;
  let last = -1;
  for (const { x, y, w, d } of fillTiles(
    open,
    [
      [3, 1],
      [1, 3],
      [2, 1],
      [1, 2],
      [1, 1],
    ],
    `${input.id}:hollow`,
  )) {
    const cells = (dx: number, dy: number) =>
        Array.from({ length: dx ? d : w }, (_, k) =>
          dx
            ? walled(x + (dx > 0 ? w : -1), y + k)
            : walled(x + k, y + (dy > 0 ? d : -1)),
        ).some(Boolean)
          ? 4
          : 1,
      place = octagon(
        [x * TEXELS + cells(-1, 0), (x + w) * TEXELS - cells(1, 0)],
        [y * TEXELS + cells(0, -1), (y + d) * TEXELS - cells(0, 1)],
        0,
      ),
      seed = `${input.id}:${x}:${y}`;
    for (const shape of partsIn(place, inner)) {
      const box = boxOf(shape);
      if (box) {
        let kind = Math.floor(hash01(seed, "kind") * 3);
        if (kind === last) kind = (kind + 1) % 3;
        last = kind;
        machine(pen, box, kinds[kind]!, input, seed);
      } else if (areaOf(shape) > 40)
        // In a slanted corner the frame of the hull itself, stepped up.
        pen.prism(
          "hollow.frame",
          "service",
          hash01(seed, "slot") < 0.5 ? "metal" : "primary",
          "up",
          shape,
          [floor, Math.min(wall - 8, floor + 9 + Math.floor(hash01(seed) * 8))],
          { skip: "<", soft: [0.7, 0.8], skin: "panel" },
        );
    }
  }
}
