/** Doors between rooms, and those that lead outside. */
import { TEXELS } from "./layers";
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
  /** So much a post or the hull takes at both ends. */
  [first, last]: Range,
) {
  const w = lengthOf(door.a, door.b) * TEXELS,
    // Both sides of a door are alike, also where only one of them has a post.
    jamb = Math.max(w > 16 ? 6 : 2, first, last);
  // Over the way through lies a beam with a lamp: one finds every door from above.
  {
    const room = door.rooms[0] ?? door.rooms[1]!,
      pen = new Pen(out, room, frameOf(door.a, door.b), `door:${door.id}`),
      lamp = door.rooms.some(works) ? "emit_b" : "emit_a";
    pen.box(
      "door.beam",
      "doorframe",
      "secondary",
      "up",
      [jamb, w - jamb],
      [-2, 2],
      [wall - 2, wall - 0.6],
      { soft: EDGE },
    );
    pen.box(
      "door.line",
      "light",
      lamp,
      "up",
      [jamb + 1, w - jamb - 1],
      [-1, 1],
      [wall - 0.6, wall - 0.1],
      { skip: "<" },
    );
  }
  for (const [side, frame] of [
    [0, frameOf(door.a, door.b)],
    [1, behind(door.a, door.b)],
  ] as const) {
    const room = door.rooms[side] ?? door.rooms[1 - side]!,
      pen = new Pen(out, room, frame, `door:${door.id}`),
      lamp = works(room) ? "emit_b" : "emit_a",
      [near, far] = side ? [last, first] : [first, last],
      // Beside a post there is less room: sign and lamp move together, clear of it.
      tight = Math.max(near, far) > 1,
      from = tight ? 0.7 : 1,
      sign: Range = tight ? [near + 0.2, near + 1.7] : [1, 4];
    for (const [a, b, inner] of [
      [near, jamb, 1],
      [w - jamb, w - far, -1],
    ] as const) {
      pen.box(
        "door.jamb",
        "doorframe",
        "secondary",
        "up",
        [a, b],
        [0, 2],
        [floor, wall],
        // Its other half lies behind it.
        { soft: EDGE, skip: "<", hide: [0] },
      );
      if (jamb < 6) continue;
      const m = inner > 0 ? b - 1 - from : a + from;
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
        sign,
        [2, 2.3],
        [wall - 12, wall - 7],
        { skip: "<", soft: [0.3, 0.2] },
      );
      pen.box(
        "door.sign.light",
        "paint",
        lamp,
        "across",
        tight ? [sign[0] + 0.35, sign[1] - 0.35] : [1.7, 3.3],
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
      [Math.max(0, near) + 0.1, w - Math.max(0, far) - 0.1],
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
        { skip: "<", soft: [0.3, 0.3], shade: 0.96, skin: "leaf" },
      );
      pen.box(
        "door.leaf.stripe",
        "leaf",
        "accent",
        "across",
        [shown[0] + 0.3, shown[1] - 0.3],
        [0.8, 1.1],
        [floor + 9, floor + 11],
        { skip: "<" },
      );
      // A window beside the edge that leads, so that it shows in a half open door.
      const pane: Range =
        edge > 0
          ? [Math.max(b - 2.2 - Math.min(5, leaf - 4), shown[0]), b - 2.2]
          : [a + 2.2, Math.min(a + 2.2 + Math.min(5, leaf - 4), shown[1])];
      // Four bars round the pane, so that it lies deep between them.
      const [u0, u1] = [
          Math.max(pane[0] - 0.8, shown[0]),
          Math.min(pane[1] + 0.8, shown[1]),
        ],
        [z0, z1] = [floor + 15, wall - 6];
      for (const [along, up] of [
        [
          [u0, u1],
          [z0 - 0.9, z0],
        ],
        [
          [u0, u1],
          [z1, z1 + 0.9],
        ],
        [
          [u0, pane[0]],
          [z0, z1],
        ],
        [
          [pane[1], u1],
          [z0, z1],
        ],
      ] as [Range, Range][])
        pen.box(
          "door.leaf.frame",
          "leaf",
          "secondary",
          "across",
          along,
          [0.8, 1.5],
          up,
          { skip: "<" },
        );
      pen.box(
        "door.leaf.pane",
        "leaf",
        "glass",
        "across",
        pane,
        [0.8, 0.95],
        [z0, z1],
        { skip: "<|" },
      );
      // Light that falls on the glass.
      const glint = edge > 0 ? pane[0] + 0.3 : pane[1] - 0.9;
      pen.box(
        "door.leaf.glint",
        "leaf",
        "glass",
        "across",
        [glint, glint + 0.6],
        [0.95, 1],
        [z0 + 0.5, z1 - 0.5],
        { skip: "<|", shade: 3 },
      );
      pen.box(
        "door.leaf.edge",
        "leaf",
        "dark",
        "across",
        edge > 0 ? [b - 1, b] : [a, a + 1],
        [0, 1.2],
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
      [-5, 0],
      [z0 - 2, top],
      { skip: ">", soft: [0.9, 0.95], skin: "rail" },
    );
    pen.box(
      "door.line",
      "light",
      "emit_a",
      "across",
      [(u0 + u1 - 1) / 2, (u0 + u1 + 1) / 2],
      [-5.3, -5],
      [z0 + 10, Math.min(z0 + 22, top - 1.5)],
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
      [-5, 0],
      [36, top],
      { skip: ">", soft: [0.9, 0.95] },
    );
  // One long lamp over the way in; it goes with the wall that is cut away.
  if (z1 >= 36)
    pen.box(
      "door.line",
      "light",
      "emit_a",
      "across",
      [a + 8, b - 8],
      [-2.4, -1.2],
      [34.6, 35.6],
      { skip: ">" },
    );
  const h: Range = [z0, Math.min(36, z1)],
    m = (a + b) / 2;
  pen.box(
    "door.sill",
    "doorframe",
    "metal",
    "up",
    [a + 0.2, b - 0.2],
    [-6, 4],
    [floor - 1, floor + 0.3],
    { soft: [0.3, 0.3], skip: "<", skin: "rail" },
  );
  for (const [u0, u1] of [
    [a + 5, m],
    [m, b - 5],
  ] as const) {
    pen.box("gate.leaf", "leaf", "primary", "across", [u0, u1], [-1, 1], h, {
      soft: [0.4, 0.5],
      skin: "leaf",
    });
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
