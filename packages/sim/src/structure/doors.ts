/** Doors between rooms, and those that lead outside. */
import { TEXELS, type Pt2 } from "./layers";
import {
  type StructureDoor,
  type StructureInput,
  type BuiltStructure,
  type Range,
} from "./input";
import { Pen, EDGE, lengthOf, frameOf, behind, FACE } from "./pen";

/** A door as high as its wall, one or two tiles wide. */
export function doorway(
  out: BuiltStructure,
  door: StructureDoor,
  { floor, wall, doorsOpen = 0.55 }: StructureInput,
  works: (room: string | null) => boolean,
  /** Is there a post at this end of the door? */
  posts: (p: Pt2) => boolean,
) {
  const w = lengthOf(door.a, door.b) * TEXELS,
    jamb = w > 16 ? 6 : 2;
  for (const [side, frame] of [
    [0, frameOf(door.a, door.b)],
    [1, behind(door.a, door.b)],
  ] as const) {
    const room = door.rooms[side] ?? door.rooms[1 - side]!,
      pen = new Pen(out, room, frame, `door:${door.id}`),
      lamp = works(room) ? "emit_b" : "emit_a";
    for (const [a, b, inner] of [
      [posts(side ? door.b : door.a) ? 2 : 0, jamb, 1],
      [w - jamb, posts(side ? door.a : door.b) ? w - 2 : w, -1],
    ] as const) {
      pen.box(
        "door.jamb",
        "doorframe",
        "secondary",
        "up",
        [a, b],
        [0, 2],
        [floor, wall],
        { soft: EDGE, skip: "<" },
      );
      if (jamb < 6) continue;
      const m = inner > 0 ? b - 2 : a + 1;
      // One line of light on each side, and a plate for the sign.
      pen.box(
        "door.line",
        "light",
        lamp,
        "across",
        [m, m + 1],
        [2, 2.4],
        [floor + 6, wall - 5],
        { skip: "<" },
      );
      pen.lamp(m, 5, floor + 14, 3, lamp);
    }
    if (jamb >= 6) {
      pen.box(
        "door.sign",
        "paint",
        "dark",
        "across",
        [1, 4],
        [2, 2.3],
        [wall - 12, wall - 7],
        { skip: "<", soft: [0.3, 0.2] },
      );
      pen.box(
        "door.sign.light",
        "paint",
        lamp,
        "across",
        [1.7, 3.3],
        [2.3, 2.4],
        [wall - 10, wall - 9],
        { skip: "<" },
      );
    }
    pen.box(
      "door.sill",
      "paint",
      "metal",
      "up",
      [0.1, w - 0.1],
      [0, 3],
      [floor, floor + 0.3],
      { soft: [0.3, 0.2], skip: "<", shade: 0.8, hide: [0] },
    );
    // Each leaf slides into the wall beside it.
    const leaf = w / 2 - jamb,
      open = leaf * doorsOpen;
    for (const [a, b, edge] of [
      [jamb - open, w / 2 - open, 1],
      [w / 2 + open, w - jamb + open, -1],
    ] as const) {
      const shown: Range =
        edge > 0 ? [Math.max(a, jamb), b - 1] : [a + 1, Math.min(b, w - jamb)];
      pen.box(
        "door.leaf",
        "leaf",
        "primary",
        "across",
        shown,
        [0, 0.8],
        [floor, wall - 1.5],
        { skip: "<", soft: [0.3, 0.3], shade: 0.96 },
      );
      pen.box(
        "door.leaf.stripe",
        "leaf",
        "accent",
        "across",
        [shown[0] + 0.3, shown[1] - 0.3],
        [0.8, 0.95],
        [floor + 9, floor + 11],
        { skip: "<" },
      );
      // A window beside the edge that leads, so that it shows in a half open door.
      const pane: Range =
        edge > 0
          ? [Math.max(b - 2.2 - Math.min(5, leaf - 4), shown[0]), b - 2.2]
          : [a + 2.2, Math.min(a + 2.2 + Math.min(5, leaf - 4), shown[1])];
      pen.box(
        "door.leaf.frame",
        "leaf",
        "secondary",
        "across",
        [Math.max(pane[0] - 0.7, shown[0]), Math.min(pane[1] + 0.7, shown[1])],
        [0.8, 0.95],
        [floor + 14.3, wall - 5.3],
        { skip: "<" },
      );
      pen.box(
        "door.leaf.pane",
        "leaf",
        "glass",
        "across",
        pane,
        [0.95, 1.05],
        [floor + 15, wall - 6],
        { skip: "<|" },
      );
      pen.box(
        "door.leaf.edge",
        "leaf",
        "dark",
        "across",
        edge > 0 ? [b - 1, b] : [a, a + 1],
        [0, 0.95],
        [floor, wall - 1],
        { skip: "<" },
      );
    }
  }
}
/** A door to the outside. Its leaves are called `gate`, to tell them from those of
 * a room door: they move by their own rules and wear the paint of the hull. */
export function hullDoor(
  pen: Pen,
  [a, b]: Range,
  [z0, z1]: Range,
  { floor }: StructureInput,
) {
  const top = Math.min(z1, 40);
  for (const [u0, u1] of [
    [a, a + 5],
    [b - 5, b],
  ] as const) {
    pen.box(
      "door.jamb",
      "doorframe",
      "primary",
      "across",
      [u0, u1],
      [-3, 0],
      [z0 - 2, top],
      { skip: ">", soft: FACE, cut: 1 },
    );
    pen.box(
      "door.line",
      "light",
      "emit_a",
      "across",
      [(u0 + u1 - 1) / 2, (u0 + u1 + 1) / 2],
      [-3.4, -3],
      [z0 + 8, z0 + 20],
      { skip: ">" },
    );
  }
  pen.lamp((a + b) / 2, -8, z0 + 14, 9, "emit_a");
  // Every hull that is higher than its door has a piece over it: without it one
  // looks into the dark behind the plates.
  if (z1 > 36)
    pen.box(
      "door.header",
      "doorframe",
      "secondary",
      "across",
      [a + 5, b - 5],
      [-3, 0],
      [36, top],
      { skip: ">", soft: FACE, shade: 1.3 },
    );
  const h: Range = [z0, Math.min(36, z1)],
    m = (a + b) / 2;
  pen.box(
    "door.sill",
    "doorframe",
    "metal",
    "up",
    [a + 0.1, b - 0.1],
    [-4, 4],
    [floor - 1, floor + 0.3],
    { soft: [0.3, 0.3], skip: "<" },
  );
  for (const [u0, u1] of [
    [a + 5, m],
    [m, b - 5],
  ] as const) {
    pen.box("gate.leaf", "leaf", "primary", "across", [u0, u1], [-1, 1], h, {
      soft: [0.4, 0.5],
      shade: 0.94,
    });
    for (const [c0, c1] of [
      [-1.2, -1],
      [1, 1.2],
    ] as const) {
      pen.box(
        "gate.leaf.stripe",
        "leaf",
        "accent",
        "across",
        [u0 + 0.6, u1 - 0.6],
        [c0, c1],
        [z0 + 9, z0 + 11],
        { skip: c0 < 0 ? ">" : "<" },
      );
      pen.box(
        "gate.leaf.pane",
        "leaf",
        "glass",
        "across",
        [(u0 + u1) / 2 - 2, (u0 + u1) / 2 + 2],
        [c0, c1],
        [z0 + 17, z0 + 24],
        { skip: c0 < 0 ? ">" : "<", soft: [0.3, 0.1] },
      );
    }
  }
  // The inside of the frame, in the wall's own colours.
  for (const [u0, u1] of [
    [a, a + 5],
    [b - 5, b],
  ] as const)
    pen.box(
      "door.jamb",
      "doorframe",
      "secondary",
      "up",
      [u0, u1],
      [0, 4],
      [floor, z1],
      { soft: EDGE, skip: "<" },
    );
}
