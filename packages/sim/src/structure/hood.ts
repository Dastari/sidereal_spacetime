/** The glass hood of a one-seat fighter (#434). Seen from outside, the front of the hull is a low tub and
 * the hood stands on it, hinged at the edge of the tail behind the seat. It opens with the door in the
 * side of the tub: one step up, and one sits. While walking inside, the hull stays as it is planned. */
import { slope } from "./cockpit";
import {
  type BuiltStructure,
  type Range,
  type StructureInput,
  type StructureVolume,
} from "./input";
import { TEXELS, type Pt2 } from "./layers";
import { bendAt, insetOutline } from "./outline";
import { frameOf, lengthOf, octagon, Pen, turnOf } from "./pen";

export interface Hood {
  /** The tub, a hair inside its armour, counter-clockwise. */
  outline: Pt2[];
  /** Top of the tub, texels. */
  sill: number;
  /** The door that it opens with. */
  door?: string;
  /** Its hinge: a line across the ship. x in metres, height in texels. */
  hinge: Pt2;
  /** Radians it stands up when the door is open. */
  turn: number;
}
/** Height of the tub: one looks over it, sitting. */
const SILL = 17,
  /** From the sill inwards up to the glass overhead. */
  PROFILE: readonly Pt2[] = [
    [0, 0],
    [1.5, 7],
    [5, 13],
    [9.5, 17],
  ],
  PANE = 24;

/** The part of a convex outline on one side of a line across the ship. */
function cutAt(outline: readonly Pt2[], x: number, ahead: boolean): Pt2[] {
  const out: Pt2[] = [],
    keeps = (p: Pt2) => (ahead ? p[0] >= x - 1e-9 : p[0] <= x + 1e-9);
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    if (keeps(p)) out.push(p);
    if (keeps(p) !== keeps(q) && Math.abs(q[0] - p[0]) > 1e-9) {
      const t = (x - p[0]) / (q[0] - p[0]);
      if (t > 1e-6 && t < 1 - 1e-6) out.push([x, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}
/** A curve of many short sides becomes a few large panes: glass is not bent. */
function facets(outline: readonly Pt2[]): Pt2[] {
  const n = outline.length,
    short = (i: number) =>
      lengthOf(outline[(i + n) % n]!, outline[(i + 1) % n]!) * TEXELS < 9,
    first = outline.findIndex((_, i) => !short(i - 1));
  let run: Pt2[] = [];
  const out: Pt2[] = [];
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    run.push(outline[i]!);
    if (short(i) && k < n - 1) continue;
    // The corners of one curve, both ends of it among them.
    const sides = run.length - 1,
      panes = Math.min(sides, Math.max(1, Math.round(sides / 3)));
    if (!sides) out.push(run[0]!);
    else
      for (let j = 0; j <= panes; j++)
        out.push(run[Math.round((j * sides) / panes)]!);
    run = [];
  }
  return out;
}
export function withHood(
  input: StructureInput,
  volume: StructureVolume,
): StructureInput {
  const room = input.rooms.find(({ use }) => use === "cockpit");
  if (!room || input.cut !== undefined) return input;
  const x = room.rect[0],
    tub = cutAt(volume.outline, x, true),
    outline = insetOutline(tub, 1)[0]?.map(([a, b]): Pt2 => [
      a / TEXELS,
      b / TEXELS,
    ]);
  if (!outline || outline.length < 4) return input;
  const panes = facets(outline);
  return {
    ...input,
    volumes: input.volumes.flatMap((v) =>
      v === volume
        ? [
            { ...v, outline: cutAt(v.outline, x, false), glass: [] },
            {
              ...v,
              id: `${v.id}.tub`,
              outline: tub,
              z: [v.z[0], SILL] as Range,
              glass: [],
              tub: true as const,
            },
          ]
        : [v],
    ),
    hood: {
      outline: panes,
      sill: SILL,
      door: input.mounts.find(
        ({ on, at, door }) => on === "side" && door && at[0] > x,
      )?.id,
      hinge: [x + 1.2 / TEXELS, SILL + PROFILE.at(-1)![1] + 1],
      turn: 1.12,
    },
  };
}
export function hood(out: BuiltStructure, { hood, tub }: StructureInput) {
  if (!hood) return;
  const { outline, sill } = hood,
    n = outline.length,
    moving: BuiltStructure = { ...out, layers: [] },
    profile = PROFILE.map(([a, z]): Pt2 => [a, z + sill]),
    [inset, top] = profile.at(-1)!,
    xs = outline.map((p) => p[0] * TEXELS),
    ys = outline.map((p) => p[1] * TEXELS),
    [x0, x1] = [Math.min(...xs), Math.max(...xs)],
    [y0, y1] = [Math.min(...ys), Math.max(...ys)],
    middle = (y0 + y1) / 2,
    flat = (to: BuiltStructure) =>
      new Pen(to, "outside", { x: 0, y: 0, turn: 0 });
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % n]!,
      frame = frameOf(a, b),
      length = lengthOf(a, b) * TEXELS,
      ends: Range = [
        Math.tan(bendAt(outline, i) / 2),
        -Math.tan(bendAt(outline, i + 1) / 2),
      ],
      own = 0.1 * (i % 3) + 0.05,
      // The end at the tail is the strong frame with the hinge.
      aft = Math.sin(turnOf(a, b)) < -0.9,
      still = new Pen(out, "outside", frame),
      pen = new Pen(moving, "outside", frame);
    // The coaming of the tub, and the foot of the hood that shuts on it.
    still.strip(
      "nose.sill",
      "frame",
      "secondary",
      [
        [5, sill - 3],
        [5, sill + 0.2],
        [-1, sill + 0.2],
        [-1, sill - 3],
      ],
      [0, length],
      ends,
      { skin: "plain", hide: [3] },
    );
    pen.strip(
      "nose.chin",
      "plate",
      aft ? "secondary" : "accent",
      [
        [2.2, sill + 0.4],
        [2.2, sill + 2.6 + own],
        [-1.4, sill + 2.6 + own],
        [-2.6, sill + 1.6],
        [-2.6, sill + 0.4],
      ],
      [0, length],
      ends,
      { skin: "rail" },
    );
    slope(pen, {
      length,
      profile,
      ends,
      meets: ["pane", "pane"],
      pane: PANE,
      curve: undefined,
      own,
      small: true,
      ...(aft && { solid: "secondary" as const }),
    });
  });
  // Overhead: glass between two beams, with the brace of the hood over the seat.
  const over = insetOutline(outline, inset)[0];
  if (over) {
    const pen = flat(moving);
    pen.prism("nose.pane", "glass", "glass", "up", over, [top - 0.4, top], {
      skip: "<|",
    });
    const [u0, u1] = [x0 + inset, x1 - inset],
      [v0, v1] = [y0 + inset, y1 - inset];
    for (const [v, w] of [
      [v0, 1],
      [v1, -1],
    ] as const)
      pen.box(
        "nose.rib",
        "frame",
        "secondary",
        "up",
        [u0 - 1, u1 - 3],
        [
          Math.min(v - w * 1.2, v + w * 1.6),
          Math.max(v - w * 1.2, v + w * 1.6),
        ],
        [top - 1, top + 1],
        { skin: "plain", soft: [0.5, 0.5] },
      );
    for (const [at, wide] of [
      [u0 + 0.5, 3],
      [u0 + (u1 - u0) * 0.52, 1.3],
      [u1 - 1.2, 1.3],
    ] as const)
      pen.box(
        "nose.rib",
        "frame",
        "secondary",
        "up",
        [at - wide, at + wide],
        [v0 - 1, v1 + 1],
        [top - 1, top + 1.2],
        { skin: "plain", soft: [0.5, 0.5] },
      );
    // The handle, and the lamp that says it is not shut.
    pen.box(
      "nose.line",
      "light",
      "emit_a",
      "up",
      [u0 - 1, u0 + 2],
      [middle - 3, middle + 3],
      [top + 1.2, top + 1.5],
      { skip: "<" },
    );
  }
  // Inside: a tub in dark cloth, a high seat, a desk with screens round the knees.
  const pen = flat(out),
    within = insetOutline(outline, 3)[0],
    low = sill - 10;
  if (within)
    pen.prism("nose.deck", "floor", "secondary", "up", within, [low - 1, low], {
      skip: "<|",
      skin: "panel",
    });
  // The seat and the desk stand where the plan has them: the pilot sits there.
  const seat = tub ? tub.seat[0] * TEXELS - 4 : x0 + (x1 - x0) * 0.3,
    desk = tub ? tub.desk[0] * TEXELS - 4.5 : seat + 21,
    across = tub ? tub.seat[1] * TEXELS : middle;
  const block = (
      part: string,
      slot: "accent" | "secondary" | "primary" | "dark",
      along: Range,
      wide: number,
      up: Range,
      at = across,
    ) =>
      pen.box(part, "service", slot, "up", along, [at - wide, at + wide], up, {
        skip: "<",
        soft: [0.8, 0.9],
        skin: "plain",
      }),
    screen = (
      slot: "emit_a" | "emit_b",
      along: Range,
      across: Range,
      z: number,
    ) =>
      pen.box("nose.line", "light", slot, "up", along, across, [z, z + 0.3], {
        skip: "<",
      });
  block("nose.seat", "accent", [seat - 2, seat + 10], 6, [low, low + 5]);
  block("nose.seat", "accent", [seat - 6, seat - 1], 6, [low, low + 17]);
  block("nose.seat", "dark", [seat - 5.4, seat - 0.6], 3.4, [
    low + 17,
    low + 21,
  ]);
  block("nose.desk", "secondary", [desk, desk + 9], tub ? 7 : 9, [
    low,
    low + 10,
  ]);
  screen(
    "emit_a",
    [desk + 1.5, desk + 7],
    [across - 6, across - 0.5],
    low + 10,
  );
  screen(
    "emit_b",
    [desk + 1.5, desk + 7],
    [across + 0.5, across + 6],
    low + 10,
  );
  if (tub?.machine) {
    const x = tub.machine[0] * TEXELS,
      y = tub.machine[1] * TEXELS;
    block("nose.desk", "primary", [x - 5, x + 5], 6, [low, low + 9], y);
    screen("emit_a", [x - 3, x + 3], [y - 0.7, y + 0.7], low + 9);
  }
  for (const side of [-1, 1]) {
    // No shelf where the seat stands at the wall.
    if (tub && Math.sign(across - middle) === side) continue;
    const v: Range = side < 0 ? [y0 + 3, y0 + 7] : [y1 - 7, y1 - 3];
    pen.box(
      "nose.desk",
      "service",
      "secondary",
      "up",
      [seat, desk + 4],
      v,
      [low, low + 7],
      { skip: "<", soft: [0.7, 0.7], skin: "plain" },
    );
    screen("emit_a", [seat + 4, seat + 8], [v[0] + 1, v[1] - 1], low + 7);
    screen("emit_b", [seat + 11, seat + 13], [v[0] + 1, v[1] - 1], low + 7);
  }
  // The hinge on the tail.
  const [hx, hz] = [hood.hinge[0] * TEXELS, hood.hinge[1]];
  for (const v of [middle - 7, middle + 7])
    pen.prism(
      "nose.rib",
      "frame",
      "metal",
      "across",
      octagon([hx - 1.6, hx + 1.6], [hz - 1.6, hz + 1.6], 1),
      [v - 2, v + 2],
      { skin: "plain" },
    );
  out.layers.push(
    ...moving.layers.map((layer) => ({ ...layer, moves: "hood" as const })),
  );
}
