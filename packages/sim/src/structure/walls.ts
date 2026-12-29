/** Walls of rooms: the ones between two rooms and the lining of the hull. */
import { hash01 } from "@sidereal/content/construction-grammar";
import {
  evenParts,
  jointKey,
  wallJoints,
  type JointOutline,
  type JointWall,
} from "../wall-joints";
import { ribs } from "./hollow";
import {
  TEXELS,
  toPlan,
  type Pt2,
  type StructureFrame,
  type StructureRole,
  type StructureSlot,
} from "./layers";
import {
  type StructureVolume,
  type StructureInput,
  type BuiltStructure,
  type Range,
  type RoomFinish,
} from "./input";
import {
  Pen,
  rectangle,
  turnOf,
  pointAt,
  EDGE,
  lengthOf,
  frameOf,
  behind,
  FACE,
} from "./pen";
import { bendAt, curveAt, mitreOf, runsOn } from "./outline";
import { equipment, NARROW_PLATE, service } from "./wall-equipment";
import { doorway } from "./doors";
import { glazingOf } from "./cockpit";

/** What a plate of one tile keeps at least where a post stands at each of its ends, texels. */
const TILE_PLATE = 15;
/** The plates that fill a run: of 4, 2 and 1 tiles, the long ones first. Where a post or the
 * hull takes something away, all of them give a little, so that none is a sliver. Where
 * people work the lamps stand between the plates: up to three plates are shorter there. */
export function wallLengths(texels: number, works = false): number[] {
  if (texels % 16) {
    // A wide one with room for equipment, a narrow one, and a lamp between them.
    if (works && texels > 25 && texels < 33) return [16, texels - 16];
    // On a fine step, so that the parts add up to the run to the last bit.
    const short = works ? Math.min(3, Math.round(texels / 20)) : 1,
      count = Math.max(short, Math.round(texels / 32)),
      out = evenParts(texels, texels / count).map(
        (w) => Math.round(w * 64) / 64,
      ),
      rest = out.slice(1).reduce((sum, w) => sum + w, 0);
    return [texels - rest, ...out.slice(1)];
  }
  const out: number[] = [];
  let left = texels;
  for (const size of [64, 48, 32, 16])
    while (left >= size && (size !== 48 || left === 48)) {
      out.push(size);
      left -= size;
    }
  return out;
}
/** High walls, as on a station, have plates in several rows. */
function coursesOf(low: number, high: number): Range[] {
  const n = Math.max(1, Math.round((high - low) / 26)),
    at = (k: number) => low + Math.round(((high - low) * k) / n);
  return Array.from({ length: n }, (_, k) => [at(k), at(k + 1)]);
}
/** One side of a room wall, `depth` texels thick from its line. */
function wallFace(
  pen: Pen,
  [from, to]: Range,
  { floor, wall }: StructureInput,
  look: {
    works: boolean;
    seed: string;
    feature: boolean;
    lamp?: RoomFinish["lamp"] | undefined;
    /** What stands around it, see `solveJoints`. */
    around: Record<"things" | "lamps", readonly Thing[]>;
  },
) {
  const { works, seed } = look,
    seenBy = (things: readonly Thing[], deep: number) =>
      seenOf(things, pen.frame, [from, to], deep),
    [forThings, forLamps] = [
      seenBy(look.around.things, THINGS),
      seenBy(look.around.lamps, LAMPS),
    ],
    top = wall - 2,
    line = floor + 3,
    belt = floor + 9,
    // The line along the floor glows like the lamps of its room.
    glow = look.lamp === "warm" ? "emit_b" : "emit_a";
  pen.box(
    "wall.core",
    "core",
    "dark",
    "across",
    [from, to],
    [0, 1],
    [floor, top],
    { skip: "<|" },
  );
  pen.box(
    "wall.kick",
    "frame",
    "secondary",
    "across",
    [from, to],
    [1, 2],
    [floor, line - 1],
    { skip: "<", soft: [0, 0.5] },
  );
  if (!works) {
    pen.box(
      "wall.line",
      "light",
      glow,
      "across",
      [from, to],
      [0, 1.15],
      [line - 1, line],
      { skip: "<" },
    );
    // The lamp sits in a groove: the cell in front of it stays free.
    for (let x = from + 8; x < to; x += 16) pen.lamp(x, 4, line, 1.4, glow);
  }
  pen.box(
    "wall.rail",
    "frame",
    "secondary",
    "up",
    [from, to],
    [0, 2],
    [top, wall],
    { soft: EDGE, skip: "<" },
  );
  let x = from,
    i = 0;
  const lengths = wallLengths(to - from, works),
    // One quiet accent in a long wall, never two in one.
    special =
      look.feature && lengths.length > 1
        ? Math.floor(hash01(seed, "at") * lengths.length)
        : -1;
  for (const w of lengths) {
    const a = x,
      b = x + w;
    pen.box(
      "wall.low",
      "plate",
      works ? "metal" : "primary",
      "across",
      [a, b],
      [1, 2],
      [line, belt],
      { skip: "<", soft: FACE, shade: works ? 1.25 : 0.94, skin: "low" },
    );
    pen.box(
      "wall.stripe",
      "plate",
      "accent",
      "across",
      [a, b],
      [1, 2],
      [belt, belt + 2],
      { skip: "<", soft: [0, 0.6] },
    );
    const key = `${seed}:${i}`,
      // Of a plate that runs on behind another wall, what one sees.
      seen: Range = [Math.max(a, forThings[0]), Math.min(b, forThings[1])],
      free = seen[1] - seen[0] > Math.max(NARROW_PLATE - 0.5, w - 5),
      kind = free ? pen.out.equipment.get(key) : undefined;
    // Beside a door there is room for one narrow thing.
    if (w >= NARROW_PLATE && free)
      pen.out.walls.push({
        key,
        room: pen.zone,
        at: toPlan(pen.frame, (a + b) / 2, 2),
        away: Math.cos(pen.frame.turn) < -0.5,
        w,
      });
    // Work lamps stand between two plates.
    const upper: Range = works
      ? [a + (i ? 2 : 0), b - (i < lengths.length - 1 ? 2 : 0)]
      : [a, b];
    // Now and then a row of lockers in the second colour.
    const lockers =
        !works && w >= 24 && w <= 34 && hash01(key, "lockers") < 0.4,
      courses = coursesOf(belt + 2, top);
    courses.forEach((z, k) => {
      const plain = (along: Range) =>
          pen.box(
            "wall.plate",
            "plate",
            lockers && !k ? "secondary" : "primary",
            "across",
            along,
            [1, 2],
            z,
            {
              skip: "<",
              soft: FACE,
              shade: works ? 0.9 : 1,
              skin: works ? "work" : lockers && !k ? "locker" : "wall",
            },
          ),
        place: Range = [
          Math.max(upper[0], seen[0]),
          Math.min(upper[1], seen[1]),
        ];
      if (k || !(kind || (i === special && w >= TILE_PLATE && free)))
        return plain(upper);
      if (kind) equipment(pen, place, z, kind);
      else service(pen, place, z, seed);
      plain([upper[0], place[0]]);
      plain([place[1], upper[1]]);
    });
    // A lamp on the plate, clear of whatever leans over its ends.
    const [start, end] = [Math.max(a, forLamps[0]), Math.min(b, forLamps[1])],
      half = w >= 24 && end - start >= 17 ? 7 : 4,
      [least, most] = [start + half + 1.5, end - half - 1.5],
      m = Math.min(most, Math.max(least, Math.round((a + b) / 2)));
    if (!works && w >= TILE_PLATE && kind !== "shelf" && least <= most) {
      // On the edge of the wall: more warm ones than cool ones.
      const lamp = (
        look.lamp ? look.lamp === "warm" : hash01(key, "lamp") < 0.6
      )
        ? "emit_b"
        : "emit_a";
      pen.box(
        "wall.lamp.back",
        "frame",
        "secondary",
        "up",
        [m - half - 1.5, m + half + 1.5],
        [1.6, 3.6],
        [top - 2, top + 1.6],
        { skip: "<", soft: EDGE },
      );
      pen.box(
        "wall.lamp",
        "light",
        lamp,
        "across",
        [m - half, m + half],
        [3.6, 4],
        [top - 1.2, top + 0.7],
        { skip: "<" },
      );
      pen.lamp(m, 7, top - 2, w >= 24 ? 7 : 5, lamp);
    }
    if (works && i) {
      pen.box(
        "wall.lamp.back",
        "frame",
        "dark",
        "across",
        [a - 2, a + 2],
        [1, 2],
        [belt + 2, top],
        { skip: "<", soft: EDGE },
      );
      pen.box(
        "wall.lamp",
        "light",
        look.lamp === "cool" ? "emit_a" : "emit_b",
        "across",
        [a - 1, a + 1],
        [2, 2.5],
        [belt + 5, top - 3],
        { skip: "<" },
      );
      pen.lamp(a, 5, belt + 6, 4, look.lamp === "cool" ? "emit_a" : "emit_b");
    }
    x = b;
    i++;
  }
}
/** A half wall with a pane: rooms that see each other. */
function glazedFace(
  pen: Pen,
  [from, to]: Range,
  { floor, wall }: StructureInput,
  works: boolean,
) {
  const sill = floor + 11;
  pen.box(
    "wall.core",
    "core",
    "dark",
    "across",
    [from, to],
    [0, 1],
    [floor, sill],
    { skip: "<|" },
  );
  pen.box(
    "wall.kick",
    "frame",
    "secondary",
    "across",
    [from, to],
    [1, 2],
    [floor, floor + 2],
    { skip: "<", soft: [0, 0.5] },
  );
  if (!works) {
    pen.box(
      "wall.line",
      "light",
      "emit_a",
      "across",
      [from, to],
      [0, 1.15],
      [floor + 2, floor + 3],
      { skip: "<" },
    );
    pen.lamp((from + to) / 2, 4, floor + 3, 2.6, "emit_a");
  }
  let x = from;
  for (const w of wallLengths(to - from)) {
    pen.box(
      "wall.low",
      "plate",
      "primary",
      "across",
      [x, x + w],
      [1, 2],
      [floor + 3, sill - 2],
      { skip: "<", soft: FACE, skin: "low" },
    );
    x += w;
  }
  pen.box(
    "wall.rail",
    "frame",
    "secondary",
    "up",
    [from, to],
    [0, 2],
    [sill - 2, sill],
    { soft: EDGE, skip: "<" },
  );
  pen.box(
    "wall.rail",
    "frame",
    "secondary",
    "up",
    [from, to],
    [0, 1],
    [wall - 1, wall],
    { soft: EDGE },
  );
  pen.box(
    "wall.pane",
    "glass",
    "glass",
    "across",
    [from, to],
    [0, 1],
    [sill, wall - 1],
    { skip: "<|" },
  );
}
/** A post stands out this far from its walls, texels. Less than half of one, so that its
 * cells, and with them every hole in it, stay those of the wall. */
const PROUD = 0.4,
  /** Half of a wall between two rooms. */
  HALF = 2,
  /** The lining of the hull reaches this far into a room. */
  LINING = 4,
  /** What hangs on a wall, and a lamp on its edge, stand out from its line by less. */
  THINGS = 7.1,
  LAMPS = 4.1,
  JOINTS = { proud: PROUD / TEXELS, reach: 0.6 };
/** A solid piece that stands upright, as thick as the walls it joins. */
function upright(
  pen: Pen,
  outline: JointOutline,
  { wall, floor }: StructureInput,
  soft?: [number, number],
) {
  pen.prism(
    "wall.post",
    "frame",
    "secondary",
    "up",
    outline.map(([x, y]) => [
      (x - pen.frame.x) * TEXELS,
      (y - pen.frame.y) * TEXELS,
    ]),
    [floor, soft ? wall + 0.35 : wall],
    // A wedge shows all of its sides: the soft end of the rail beside it opens on it.
    { skip: "<", ...(soft && { soft }) },
  );
}
/** What the walls of the rooms run into: the lining of the hull and the posts in its corners. */
function hullSolids(input: StructureInput, volume: StructureVolume) {
  const { outline } = volume;
  return outline.flatMap((a, i): JointOutline[] => {
    const b = outline[(i + 1) % outline.length]!,
      frame = frameOf(a, b),
      n = lengthOf(a, b) * TEXELS,
      corner = cornerShape(input, volume, i),
      // On a curve one side runs on into the next.
      [from, to] = mitreOf(outline, i),
      starts = runsOn(outline, i) ? from * LINING : 0,
      stops = runsOn(outline, i + 1) ? to * LINING : 0;
    return [
      [a, b, toPlan(frame, n + stops, LINING), toPlan(frame, starts, LINING)],
      ...(corner
        ? [corner.points.map(([u, v]) => toPlan(corner.frame, u, v))]
        : []),
    ];
  });
}
/** What a wall can run behind, and the rectangle of the plan around it. */
interface Thing {
  outline: JointOutline;
  box: readonly [number, number, number, number];
}
const thing = (outline: JointOutline): Thing => {
  const [xs, ys] = [outline.map(([x]) => x), outline.map(([, y]) => y)];
  return {
    outline,
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
};
/** The part of a wall, in texels along its frame, that nothing covers up to `deep` before
 * its line: slanted walls lean over its ends, and it runs on behind others. */
function seenOf(
  things: readonly Thing[],
  frame: StructureFrame,
  [from, to]: Range,
  deep: number,
): Range {
  const [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)],
    out: Range = [from, to],
    // Its face lies two texels before its line.
    [x0, y0, x1, y1] = thing(
      [
        [from, 2.05],
        [to, 2.05],
        [to, deep],
        [from, deep],
      ].map(([u, v]) => toPlan(frame, u!, v!)),
    ).box;
  for (const { outline, box } of things) {
    // A ship has hundreds of them, and most are nowhere near.
    if (box[0] > x1 || box[2] < x0 || box[1] > y1 || box[3] < y0) continue;
    let left = outline.map(([x, y]): Pt2 => {
      const [dx, dy] = [(x - frame.x) * TEXELS, (y - frame.y) * TEXELS];
      return [dx * c + dy * s, dy * c - dx * s];
    });
    for (const inside of [
      ([, v]: Pt2) => v - 2.05,
      ([, v]: Pt2) => deep - v,
      ([u]: Pt2) => u - from,
      ([u]: Pt2) => to - u,
    ])
      left = left.flatMap((p, i): Pt2[] => {
        const q = left[(i + 1) % left.length]!,
          [f, g] = [inside(p), inside(q)],
          t = f / (f - g);
        return [
          ...(f >= 0 ? [p] : []),
          ...(f * g < 0
            ? [[p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] as const]
            : []),
        ];
      });
    const us = left.map(([u]) => u),
      [low, high] = [Math.min(...us), Math.max(...us)];
    if (!(high - low > 1e-3)) continue;
    if (low + high < from + to) out[0] = Math.max(out[0], high);
    else out[1] = Math.min(out[1], low);
  }
  return out;
}
const solved = new WeakMap<StructureInput, ReturnType<typeof solveJoints>>();
/** How the walls and doors between the rooms meet each other and the hull. */
export function roomJoints(input: StructureInput) {
  let joints = solved.get(input);
  if (!joints) solved.set(input, (joints = solveJoints(input)));
  return joints;
}
function solveJoints(input: StructureInput) {
  const volume = input.volumes.find((v) => v.rooms)!,
    { outline } = volume,
    onHull = (p: Pt2) =>
      outline.some((a, i) => {
        const b = outline[(i + 1) % outline.length]!,
          l = lengthOf(a, b);
        return Math.abs(lengthOf(a, p) + lengthOf(p, b) - l) < 1e-6;
      }),
    size = { half: HALF / TEXELS, top: input.wall },
    doors = input.doors.filter(({ a, b }) => !(onHull(a) && onHull(b))),
    solids = hullSolids(input, volume),
    joints = wallJoints(
      [
        ...input.edges.map(({ a, b, kind, rooms }, i): JointWall => ({
          ...{ id: `${i}`, a, b, ...size },
          look: `${kind}:${[...rooms].sort().join()}`,
        })),
        ...doors.map(({ id, a, b }): JointWall => ({
          ...{ id: `door:${id}`, a, b, ...size },
          ...{ look: `door:${id}`, door: true },
        })),
      ],
      solids,
      JOINTS,
    ),
    still = [
      ...solids,
      ...[...joints.posts.values()].map(({ outline }) => outline),
      ...joints.runs.flatMap(({ wedges }) =>
        wedges.flatMap((wedge) => (wedge ? [wedge] : [])),
      ),
    ].map(thing),
    bands = (more: number) =>
      joints.runs.map(({ a, b, half }) => {
        const { turn } = frameOf(a, b),
          by = half + more / TEXELS,
          [x, y] = [-Math.sin(turn) * by, Math.cos(turn) * by];
        return thing([
          [a[0] - x, a[1] - y],
          [b[0] - x, b[1] - y],
          [b[0] + x, b[1] + y],
          [a[0] + x, a[1] + y],
        ]);
      }),
    [plain, wide] = [bands(0), bands(LAMPS - HALF)];
  return {
    ...joints,
    ...{ doors, solids },
    /** What stands in the way of the things on the wall `own`, and of its lamps: those keep
     * clear of the lamps on other walls too. */
    around: (own?: (typeof joints.runs)[number]) => {
      const others = (of: Thing[]) => [
        ...still,
        ...of.filter((_, i) => joints.runs[i] !== own),
      ];
      return { things: others(plain), lamps: others(wide) };
    },
  };
}
export function walls(out: BuiltStructure, input: StructureInput) {
  const { rooms } = input,
    works = (id: string | null) =>
      rooms.find((r) => r.id === id)?.works ?? false,
    { posts, runs, doors, around: aroundOf } = roomJoints(input);
  for (const { key, at, outline } of posts.values()) {
    const [x, y] = at,
      zone = (
        rooms.find(
          ({ rect: [x0, y0, x1, y1] }) =>
            x0 <= x && x1 >= x && y0 <= y && y1 >= y,
        ) ?? rooms[0]!
      ).id;
    // Of its own, as a wall between rooms: it is covered with the rooms around it.
    upright(
      new Pen(out, zone, { x, y, turn: 0 }, `post:${key}`),
      outline,
      input,
      [0.7, 0.6],
    );
  }
  const cuts = new Map<string, Range>();
  for (const run of runs) {
    const { walls: ids, a, b, start, end, wedges, door } = run,
      [from, to]: Range = [start * TEXELS, end * TEXELS];
    if (door) {
      cuts.set(ids[0]!, [from, to]);
      continue;
    }
    const around = aroundOf(run),
      first = input.edges[Number(ids[0])]!,
      // Which room lies to its left is told by its first metre, and both run the same way.
      turned = lengthOf(first.a, a) > lengthOf(first.b, a),
      sides = turned ? [first.rooms[1], first.rooms[0]] : first.rooms,
      n = lengthOf(a, b) * TEXELS,
      name = `wall:${jointKey(a)}:${jointKey(b)}`;
    out.runs.set(name, { a: [...a], b: [...b] });
    for (const wedge of wedges)
      if (wedge)
        upright(
          new Pen(
            out,
            sides[0] ?? sides[1]!,
            { x: a[0], y: a[1], turn: 0 },
            name,
          ),
          wedge,
          input,
        );
    for (const [side, frame, range] of [
      [0, frameOf(a, b), [from, n - to]],
      [1, behind(a, b), [to, n - from]],
    ] as const) {
      const room = sides[side] ?? sides[1 - side]!,
        pen = new Pen(out, room, frame, name);
      if (first.kind === "glazed")
        glazedFace(pen, [...range], input, works(room));
      else
        wallFace(pen, [...range], input, {
          works: works(room),
          lamp: rooms.find((r) => r.id === room)?.finish?.lamp,
          seed: `${name}:${side}`,
          around,
          feature: hash01(name, side) < (works(room) ? 0.8 : 0.35),
        });
    }
  }
  for (const door of doors) {
    out.runs.set(`door:${door.id}`, door);
    doorway(out, door, input, works, cuts.get(`door:${door.id}`)!);
  }
}
/** Inner side of the hull: the wall of the rooms that lie against it. */
export function lining(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline } = volume,
    between = [...input.edges, ...input.doors],
    stops = between.flatMap(({ a, b }) => [a, b]),
    around = roomJoints(input).around();
  outline.forEach((a, i) => {
    const corner = cornerShape(input, volume, i),
      next = cornerShape(input, volume, (i + 1) % outline.length);
    if (corner)
      new Pen(out, corner.room, corner.frame).prism(
        "wall.post",
        "frame",
        "secondary",
        "up",
        corner.points,
        [input.floor, input.wall + 0.35],
        { soft: EDGE, skip: "<" },
      );
    if (volume.glass.includes(i)) return glassLining(out, input, volume, i);
    const n = outline.length,
      b = outline[(i + 1) % n]!,
      frame = frameOf(a, b),
      length = lengthOf(a, b) * TEXELS,
      alongOf = (p: Pt2) => {
        const c = Math.cos(frame.turn),
          s = Math.sin(frame.turn),
          dx = p[0] - a[0],
          dy = p[1] - a[1];
        return Math.abs(dy * c - dx * s) < 1e-6
          ? (dx * c + dy * s) * TEXELS
          : -1;
      },
      doors = input.doors
        .map((d) => [alongOf(d.a), alongOf(d.b)] as const)
        .filter(([p, q]) => p >= 0 && q >= 0)
        .map(([p, q]): Range => [Math.min(p, q), Math.max(p, q)])
        // Another side of the hull can lie on the same line.
        .filter(([, q]) => q < length + 0.01),
      inDoor = (u: number) => doors.some(([p, q]) => u > p && u < q),
      cuts = [
        ...new Set([
          // In a corner stands a post; on a curve the wall runs on.
          runsOn(outline, i) ? 0 : (corner?.reach ?? LINING),
          length - (runsOn(outline, i + 1) ? 0 : (next?.reach ?? LINING)),
          ...stops
            .map(alongOf)
            .filter(
              (u) =>
                u > (corner?.reach ?? LINING) &&
                u < length - (next?.reach ?? LINING),
            ),
          ...doors.flat(),
        ]),
      ].sort((p, q) => p - q);
    // The lining starts where the hull's own two texels end.
    const inner = { ...frame, ...pointAt(frame, 0, 2) },
      curve = curveAt(outline, i);
    for (let k = 1; k < cuts.length; k++) {
      // Two posts can stand side by side.
      if (cuts[k]! - cuts[k - 1]! < 0.5) continue;
      const [u, v] = [cuts[k - 1]!, cuts[k]!],
        [px, py] = toPlan(frame, (u + v) / 2, 10),
        room = input.rooms.find(
          ({ rect: [x0, y0, x1, y1] }) =>
            px > x0 && px < x1 && py > y0 && py < y1,
        );
      if (inDoor((u + v) / 2)) continue;
      if (!room) {
        // No room lies here: the bare inner side of the hull.
        // There is no post either: it runs on into the corner.
        const starts = k === 1,
          stops = k === cuts.length - 1,
          [from, to] = mitreOf(outline, i);
        new Pen(out, "outside", frame).strip(
          "hull.back",
          "core",
          "secondary",
          rectangle([0.2, 2.2], [input.floor, input.wall - 2]),
          [starts ? 0 : u, stops ? length : v],
          [starts ? from : 0, stops ? to : 0],
          { hide: [0, 2, 3], skin: "panel" },
        );
        if (input.front)
          ribs(
            new Pen(out, "outside", frame),
            [starts ? 0 : u, stops ? length : v],
            [starts ? from : 0, stops ? to : 0],
            input,
          );
        continue;
      }
      if (curve) {
        curvedWall(new Pen(out, room.id, inner), [u, v], input, room.works, {
          curve,
          length,
          ends: mitreOf(outline, i),
        });
        continue;
      }
      wallFace(new Pen(out, room.id, inner), [u, v], input, {
        works: room.works,
        lamp: room.finish?.lamp,
        seed: `${i}:${k}`,
        around,
        feature: hash01(input.id, i, k) < (room.works ? 0.8 : 0.5),
      });
    }
  });
}
/** The post in a corner of the hull, seen from the room. It reaches over the ends
 * of both walls, whatever the angle between them. */
function cornerShape(
  input: StructureInput,
  { outline, glass }: StructureVolume,
  i: number,
) {
  const n = outline.length,
    before = (i + n - 1) % n;
  if (runsOn(outline, i) || (glass.includes(i) && glass.includes(before)))
    return undefined;
  const a = outline[i]!,
    frame = frameOf(a, outline[(i + 1) % n]!),
    [px, py] = toPlan(frame, 12, 12),
    room = input.rooms.find(
      ({ rect: [x0, y0, x1, y1] }) => px > x0 && px < x1 && py > y0 && py < y1,
    );
  if (!room) return undefined;
  const by = bendAt(outline, i),
    [c, s] = [Math.cos(by), Math.sin(by)],
    slope = Math.tan(by / 2),
    [back, face] = [2, 4.6],
    // Between two corners that lie close together, each post takes its half.
    short = Math.min(
      lengthOf(outline[before]!, a),
      lengthOf(a, outline[(i + 1) % n]!),
    ),
    reach = Math.max(
      Math.min(face, (short * TEXELS) / 2),
      Math.abs(slope) * face + 0.6,
    ),
    /** A place along the wall before the corner, in the frame of the next. */
    prior = (across: number): Pt2 => [
      -reach * c + across * s,
      reach * s + across * c,
    ];
  return {
    ...{ frame, room: room.id },
    /** So far along both walls: they stop there. */
    reach,
    points: [
      [back * slope, back],
      [reach, back],
      [reach, face],
      ...(by < 0 ? [[face * slope, face] as const] : []),
      prior(face),
      prior(back),
    ] satisfies Pt2[],
  };
}
/** A wall along one short side of a curve: the same bands as `wallFace`, in strips
 * that meet the next side. A plate goes on over several sides. */
function curvedWall(
  pen: Pen,
  [from, to]: Range,
  { floor, wall }: StructureInput,
  works: boolean,
  {
    curve: { first, last },
    length,
    ends,
  }: {
    curve: NonNullable<ReturnType<typeof curveAt>>;
    length: number;
    ends: Range;
  },
) {
  const [starts, stops] = [from < 0.01, to > length - 0.01],
    // The frame lies two texels inside the hull line.
    meet: Range = [starts ? ends[0] : 0, stops ? ends[1] : 0],
    along: Range = [from + 2 * meet[0], to + 2 * meet[1]],
    [top, belt] = [wall - 2, floor + 9],
    band = (
      part: string,
      role: StructureRole,
      slot: StructureSlot,
      across: Range,
      up: Range,
      shade = 1,
    ) =>
      // Its back lies against the hull.
      pen.strip(part, role, slot, rectangle(across, up), along, meet, {
        shade,
        hide: part === "wall.rail" ? [3] : [0, 2, 3],
      }),
    // A soft edge above and below; at its ends a plate leaves a dark gap.
    plate = (slot: StructureSlot, [z0, z1]: Range, shade: number) => {
      const [a, b] = [first || !starts, last || !stops];
      pen.strip(
        "wall.plate",
        "plate",
        slot,
        [
          [0, z0],
          [1.2, z0],
          [2, z0 + 0.6],
          [2, z1 - 0.6],
          [1.2, z1],
          [0, z1],
        ],
        [along[0] + (a ? 0.4 : 0), along[1] - (b ? 0.4 : 0)],
        [a ? 0 : meet[0], b ? 0 : meet[1]],
        {
          shade,
          hide: [5],
          skip: `${a ? "" : "<"}${b ? "" : ">"}`,
          skin: z1 - z0 < 12 ? "low" : works ? "work" : "wall",
        },
      );
    };
  band("wall.core", "core", "dark", [0, 1], [floor, top]);
  band("wall.kick", "frame", "secondary", [1, 2], [floor, floor + 2]);
  if (!works) {
    band("wall.line", "light", "emit_a", [1, 1.15], [floor + 2, floor + 3]);
    pen.out.layers.at(-1)!.glow = false;
    pen.lamp((from + to) / 2, 4, floor + 3, 0.6, "emit_a");
  }
  plate(works ? "metal" : "primary", [floor + 3, belt], works ? 1.25 : 0.94);
  band("wall.stripe", "plate", "accent", [1, 2], [belt, belt + 2]);
  plate("primary", [belt + 2, top], works ? 0.9 : 1);
  band("wall.rail", "frame", "secondary", [0, 2], [top, wall]);
}
/** Under a window: a low wall with one line of light. */
function glassLining(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
  i: number,
) {
  const { outline, nose } = volume,
    a = outline[i]!,
    b = outline[(i + 1) % outline.length]!,
    frame = frameOf(a, b),
    length = lengthOf(a, b) * TEXELS,
    [px, py] = toPlan(frame, length / 2, 10),
    room = input.rooms.find(
      ({ rect: [x0, y0, x1, y1] }) => px > x0 && px < x1 && py > y0 && py < y1,
    );
  if (!room) return;
  const n = outline.length,
    // Where the linings of two sides meet.
    meet = (p: Pt2, q: Pt2, r: Pt2) => {
      const by = turnOf(q, r) - turnOf(p, q);
      return 4 * Math.tan(Math.atan2(Math.sin(by), Math.cos(by)) / 2);
    },
    // A post in the corner ends it, as it ends any wall.
    [first, last] = [i, (i + 1) % n].map((k) => cornerShape(input, volume, k)),
    from = first?.reach ?? meet(outline[(i + n - 1) % n]!, a, b),
    to = length - (last?.reach ?? meet(a, b, outline[(i + 2) % n]!));
  const pen = new Pen(out, room.id, { ...frame, ...pointAt(frame, 0, 2) }),
    { floor } = input,
    // Up to the sill.
    glazing = glazingOf(nose, i),
    rise = glazing ? glazing.profile[0]![1] - floor : 11;
  const curve = curveAt(outline, i),
    ends: Range = curve ? mitreOf(outline, i) : [0, 0],
    // Where the curve ends in a corner with a post, so does the wall.
    shape: Range = [first ? 0 : ends[0], last ? 0 : ends[1]],
    along: Range = curve
      ? [
          first ? first.reach : 2 * ends[0],
          last ? length - last.reach : length + 2 * ends[1],
        ]
      : [from, to];
  pen.strip(
    "wall.core",
    "core",
    "dark",
    rectangle([0, 1], [floor, floor + rise - 2]),
    along,
    shape,
    { hide: [0, 2, 3] },
  );
  pen.strip(
    "wall.kick",
    "frame",
    "secondary",
    rectangle([1, 2], [floor, floor + 2]),
    along,
    shape,
    { hide: [0, 3] },
  );
  pen.box(
    "wall.line",
    "light",
    "emit_a",
    "across",
    curve ? [along[0] + shape[0], along[1] + shape[1]] : along,
    [0, 1.15],
    [floor + 2, floor + 3],
    { skip: "<", ...(curve && { glow: false }) },
  );
  // Upright glass stands on the line of light itself.
  if (rise > 6)
    pen.strip(
      "wall.low",
      "plate",
      "primary",
      [
        [0, floor + 3],
        [1.3, floor + 3],
        [2, floor + 3.6],
        [2, floor + rise - 1.6],
        [1.3, floor + rise - 1],
        [0, floor + rise - 1],
      ],
      along,
      shape,
      { hide: [5] },
    );
  if (curve) {
    pen.lamp(length / 2, 4, floor + 3, 0.6, "emit_a");
    return;
  }
  for (let x = from + 8; x < to; x += 16)
    pen.lamp(x, 4, floor + 3, 1.4, "emit_a");
  if (room.use === "bridge" && rise > 10 && to - from > 40)
    // In a sharp corner two of them would run into each other.
    sillDesk(
      pen,
      [
        Math.max(from + 6, 9 * Math.tan(bendAt(outline, i) / 2) + 1),
        Math.min(
          to - 6,
          length - 9 * Math.tan(bendAt(outline, (i + 1) % n) / 2) - 1,
        ),
      ],
      floor + rise,
    );
}
/** Under the windows of a bridge runs a narrow desk, full of screens. */
function sillDesk(pen: Pen, [a, b]: Range, top: number) {
  pen.box(
    "wall.shelf",
    "service",
    "secondary",
    "up",
    [a, b],
    [1, 7],
    [top - 5, top - 1],
    { skip: "<", soft: [0.8, 0.9], skin: "plain" },
  );
  const n = Math.max(2, Math.round((b - a) / 11)),
    w = (b - a) / n;
  for (let k = 0; k < n; k++) {
    const u = a + w * k + 1.4,
      cool = k % 3 !== 1,
      lit = (along: Range, across: Range, slot: "emit_a" | "emit_b") =>
        pen.box(
          "wall.lamp",
          "light",
          slot,
          "up",
          along,
          across,
          [top - 1, top - 0.8],
          { skip: "<" },
        );
    if (cool) lit([u, u + w - 2.8], [2.4, 5.8], "emit_a");
    else
      for (let j = 0; j < 3; j++)
        lit(
          [u + j * 2.6, u + j * 2.6 + 1.5],
          [3, 4.6],
          j === 1 ? "emit_a" : "emit_b",
        );
  }
  pen.lamp((a + b) / 2, 9, top, 5, "emit_a");
}
