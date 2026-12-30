/** Doors between rooms, and those that lead outside. */
import { TEXELS, type StructureSlot } from "./layers";
import {
  type StructureDoor,
  type StructureInput,
  type BuiltStructure,
  type Range,
} from "./input";
import { Pen, EDGE, lengthOf, frameOf, behind, FACE, type Look } from "./pen";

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
    if (door.slide !== undefined) {
      singleLeaf(pen, [jamb, w - jamb], [floor, wall], {
        // Seen from the other side, left and right change places.
        slide: side ? -door.slide : door.slide,
        open: doorsOpen,
        seals: door.seals,
      });
      continue;
    }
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
/** One side of the leaf of a door one tile wide: one window, one handle at the edge
 * that leads, and stripes on a door that seals. */
function singleLeaf(
  pen: Pen,
  [from, to]: Range,
  [floor, wall]: Range,
  {
    slide,
    open,
    seals,
  }: { slide: number; open: number; seals: StructureDoor["seals"] },
) {
  const w = to - from,
    top = wall - 1,
    lifts = !slide,
    board = (
      part: string,
      slot: StructureSlot,
      /** From the edge that leads, or from the left of a leaf that lifts. */
      [d0, d1]: Range,
      across: Range,
      [z0, z1]: Range,
      look: Look = {},
    ) => {
      const [u0, u1] = slide < 0 ? [to - d1, to - d0] : [from + d0, from + d1],
        by = open * w * slide,
        up = lifts ? open * (top - floor) : 0;
      // What has passed the frame is not drawn.
      pen.box(
        part,
        "leaf",
        slot,
        "across",
        [Math.max(from, u0 + by), Math.min(to, u1 + by)],
        across,
        [z0 + up, Math.min(top, z1 + up)],
        { skip: "<", ...look },
      );
    },
    /** The window, clear of the handle. */
    pane: Range = lifts
      ? [w / 2 - 3, w / 2 + 3]
      : [4.6, Math.min(9.9, w - 1.6)],
    /** A blast door has only a slit. */
    [z0, z1]: Range = [floor + (seals === "blast" ? 19.5 : 15), wall - 6];
  board("door.leaf", "primary", [0, w], [0, 0.8], [floor, wall - 1.5], {
    soft: [0.3, 0.3],
    shade: 0.96,
    skin: "leaf",
  });
  board(
    "door.leaf.stripe",
    "accent",
    [0, w],
    [0.8, 1.1],
    [floor + 9, floor + 11],
  );
  for (const [along, up] of [
    [
      [pane[0] - 0.8, pane[1] + 0.8],
      [z0 - 0.9, z0],
    ],
    [
      [pane[0] - 0.8, pane[1] + 0.8],
      [z1, z1 + 0.9],
    ],
    [
      [pane[0] - 0.8, pane[0]],
      [z0, z1],
    ],
    [
      [pane[1], pane[1] + 0.8],
      [z0, z1],
    ],
  ] as [Range, Range][])
    board("door.leaf.frame", "secondary", along, [0.8, 1.5], up);
  board("door.leaf.pane", "glass", pane, [0.8, 0.95], [z0, z1], {
    skip: "<|",
  });
  // Light that falls on the glass.
  board(
    "door.leaf.glint",
    "glass",
    [pane[0] + 0.5, pane[0] + 1.1],
    [0.95, 1],
    [z0 + 0.5, z1 - 0.5],
    { skip: "<|", shade: 3 },
  );
  // The seal of the edge that leads, and the handle beside it.
  const m = w / 2,
    [plate, bar]: [[Range, Range], [Range, Range]] = lifts
      ? [
          [
            [m - 2.6, m + 2.6],
            [floor + 3.2, floor + 5.6],
          ],
          [
            [m - 1.9, m + 1.9],
            [floor + 4, floor + 4.8],
          ],
        ]
      : [
          [
            [1.3, 3.1],
            [floor + 12.2, floor + 18.6],
          ],
          [
            [1.8, 2.6],
            [floor + 13, floor + 17.8],
          ],
        ];
  board(
    "door.leaf.edge",
    "dark",
    lifts ? [0, w] : [0, 0.7],
    [0, 1.2],
    lifts ? [floor, floor + 0.7] : [floor, top],
  );
  board("door.leaf.lock", "dark", plate[0], [0.8, 1.2], plate[1]);
  board("door.leaf.handle", "metal", bar[0], [1.2, 1.85], bar[1], {
    shade: 1.3,
  });
  if (!seals) return;
  // Stripes under the band: behind this door the air or a fight may be another one.
  const stripes: Range = [floor + 6.3, floor + 8.3],
    start = lifts ? 0 : 0.7,
    one = (w - start) / 9;
  board("door.leaf.warning", "dark", [start, w], [0.8, 0.95], stripes);
  for (let k = 1; k < 9; k += 2)
    board(
      "door.leaf.warning",
      "trim",
      [start + k * one, start + (k + 1) * one],
      [0.95, 1.1],
      stripes,
    );
  if (seals === "blast")
    board(
      "door.leaf.bolt",
      "metal",
      [pane[0] - 0.8, pane[1] + 0.8],
      [0.8, 1.6],
      [floor + 13.4, floor + 15.6],
    );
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
