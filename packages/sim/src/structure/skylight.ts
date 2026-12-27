/** A window in the roof (#2528): panes between bars, and the lit room under it, as behind the glass of
 * a bow. What really stands in the room is drawn only with the deck open. */
import type {
  BuiltStructure,
  Range,
  StructureInput,
  StructureMount,
} from "./input";
import type { StructureVolume } from "./input";
import { EDGE, Pen, octagon } from "./pen";
import { insetOutline, partsIn } from "./outline";
import { TEXELS, type Pt2 } from "./layers";

/** The frame round the glass and a bar between two panes, texels. */
const FRAME = 2,
  BAR = 1.2,
  /** The room goes on so far beyond the glass. */
  BEYOND = 10;
/** The tiles under a window: no roof lies there. */
export const underGlass = (seats: readonly StructureMount[], [x, y]: Pt2) =>
  seats.some(
    ({ glazed, at: [a, b], cells: [w, d] }) =>
      glazed && x >= a && x < a + w && y >= b && y < b + d,
  );

export function skylights(
  out: BuiltStructure,
  input: StructureInput,
  { outline, z: [, top] }: StructureVolume,
  seats: readonly StructureMount[],
) {
  const windows = seats.filter(({ glazed }) => glazed);
  if (!windows.length) return;
  const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    { floor } = input,
    hull = insetOutline(outline, 5),
    ceiling = top - 2,
    rects = windows.map(({ at: [x, y], cells: [w, d] }) => ({
      u: [x * TEXELS, (x + w) * TEXELS] as Range,
      v: [y * TEXELS, (y + d) * TEXELS] as Range,
    })),
    /** Seen through another window: no wall stands there. */
    open = (u: number, v: number, own: number) =>
      rects.some(
        (r, i) =>
          i !== own &&
          u > r.u[0] - BEYOND - 1 &&
          u < r.u[1] + BEYOND + 1 &&
          v > r.v[0] - BEYOND - 1 &&
          v < r.v[1] + BEYOND + 1,
      );
  rects.forEach(({ u, v }, own) => {
    const [cells, rows] = windows[own]!.cells,
      room = {
        u: [u[0] - BEYOND, u[1] + BEYOND] as Range,
        v: [v[0] - BEYOND, v[1] + BEYOND] as Range,
      },
      part = (
        name: string,
        slot: "primary" | "secondary" | "accent",
        at: { u: Range; v: Range },
        height: Range,
        shade: number,
      ) => {
        for (const shape of partsIn(octagon(at.u, at.v, 0), hull))
          pen.prism(name, "floor", slot, "up", shape, height, {
            ...{ skip: "<|", skin: "panel", shade },
          });
      };
    part("sky.floor", "primary", room, [floor - 1, floor], 0.62);
    // A path across it gives the eye the depth.
    const m = (v[0] + v[1]) / 2;
    part(
      "sky.path",
      "secondary",
      { u: room.u, v: [m - 7, m + 7] },
      [floor, floor + 0.4],
      0.9,
    );
    // A table with a bench on both sides, along the window.
    const across = rows > cells,
      mid = (u[0] + u[1]) / 2,
      reach = (across ? v[1] - v[0] : u[1] - u[0]) / 2 - 7,
      thing = (slot: "accent" | "secondary", off: Range, up: Range) => {
        const run: Range = across
            ? [m - reach, m + reach]
            : [mid - reach, mid + reach],
          side: Range = across
            ? [mid + off[0], mid + off[1]]
            : [m + off[0], m + off[1]];
        for (const shape of partsIn(
          octagon(
            ...(across ? ([side, run] as const) : ([run, side] as const)),
            0.5,
          ),
          hull,
        ))
          pen.prism(
            "sky.seat",
            "service",
            slot,
            "up",
            shape,
            [floor + up[0], floor + up[1]],
            {
              ...{ skip: "<", soft: [0.8, 0.9], skin: "plain" },
            },
          );
      };
    thing("secondary", [-5, 5], [1, 11]);
    thing("accent", [-13, -7], [1, 7]);
    thing("accent", [7, 13], [1, 7]);
    // The walls of the room, each with one long lamp.
    for (const [axis, line, back] of [
      ["u", room.v[0], 1],
      ["u", room.v[1], -1],
      ["v", room.u[0], 1],
      ["v", room.u[1], -1],
    ] as const) {
      const run = room[axis],
        centre = (run[0] + run[1]) / 2,
        at = (along: Range, across: Range): [Range, Range] =>
          axis === "u" ? [along, across] : [across, along],
        depth = (from: number, to: number): Range =>
          back > 0 ? [line + from, line + to] : [line - to, line - from];
      if (axis === "u" ? open(centre, line, own) : open(line, centre, own))
        continue;
      const wall = partsIn(octagon(...at(run, depth(0, 2)), 0), hull);
      for (const shape of wall)
        pen.prism(
          "sky.wall",
          "plate",
          "primary",
          "up",
          shape,
          [floor, ceiling],
          {
            ...{ skip: "<", skin: "panel", shade: 1 },
          },
        );
      if (!wall.length) continue;
      const lamp = at([run[0] + 14, run[1] - 14], depth(2, 2.6));
      if (partsIn(octagon(...lamp, 0), hull).length)
        pen.box(
          "sky.line",
          "light",
          axis === "u" ? "emit_a" : "emit_b",
          "up",
          ...lamp,
          [ceiling - 12, ceiling - 10],
          { skip: "<" },
        );
    }
    // The glass, and a bar at every whole tile.
    const inner = {
      u: [u[0] + FRAME, u[1] - FRAME] as Range,
      v: [v[0] + FRAME, v[1] - FRAME] as Range,
    };
    pen.box(
      ...(["sky.pane", "glass", "glass", "up"] as const),
      inner.u,
      inner.v,
      [top, top + 1],
      { skip: "<|" },
    );
    const long = cells >= rows;
    for (let k = 1; k < (long ? cells : rows); k++) {
      const at = (long ? u : v)[0] + k * TEXELS,
        bar: Range = [at - BAR / 2, at + BAR / 2];
      pen.box(
        ...(["sky.bar", "frame", "trim", "up"] as const),
        ...(long ? ([bar, inner.v] as const) : ([inner.u, bar] as const)),
        [top, top + 2.4],
        { skip: "<", soft: EDGE },
      );
    }
    // Light of the sky on the glass: one narrow streak over each pane.
    for (let k = 0; k < (long ? cells : rows); k++) {
      const at = (long ? u : v)[0] + (k + 0.32) * TEXELS,
        streak: Range = [at - 1.4, at + 1.4];
      pen.box(
        ...(["sky.sheen", "glass", "glass", "up"] as const),
        ...(long ? ([streak, inner.v] as const) : ([inner.u, streak] as const)),
        [top + 1, top + 1.1],
        { skip: "<|" },
      );
    }
  });
}
