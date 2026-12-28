/** Walls of rooms: the ones between two rooms and the lining of the hull. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { ribs } from "./hollow";
import {
  TEXELS,
  toPlan,
  type Pt2,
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
import { bendAt, curveAt, mitreOf, smoothAt } from "./outline";
import { equipment, NARROW_PLATE, service } from "./wall-equipment";
import { doorway } from "./doors";
import { glazingOf } from "./cockpit";

/** Lengths of 4, 2 and 1 tiles that fill a run, the long ones first. */
export function wallLengths(texels: number): number[] {
  const out: number[] = [];
  let left = texels;
  for (const size of [64, 48, 32, 16])
    while (left >= size && (size !== 48 || left === 48)) {
      out.push(size);
      left -= size;
    }
  // What a post takes away goes off the last plate, never a sliver.
  if (left > 0) {
    if (left < 10 && out.length) out[out.length - 1]! += left;
    else out.push(left);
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
  },
) {
  const { works, seed } = look,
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
    [floor, wall],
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
  const lengths = wallLengths(to - from),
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
      kind = pen.out.equipment.get(key);
    // Beside a door there is room for one narrow thing.
    if (w >= NARROW_PLATE)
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
    const lockers = !works && w === 32 && hash01(key, "lockers") < 0.4,
      courses = coursesOf(belt + 2, top);
    courses.forEach((z, k) => {
      if (kind && !k) equipment(pen, upper, z, kind);
      else if (i === special && w >= 16 && !k) service(pen, upper, z, seed);
      else
        pen.box(
          "wall.plate",
          "plate",
          lockers && !k ? "secondary" : "primary",
          "across",
          upper,
          [1, 2],
          z,
          {
            skip: "<",
            soft: FACE,
            shade: works ? 0.9 : 1,
            skin: works ? "work" : lockers && !k ? "locker" : "wall",
          },
        );
    });
    if (!works && w >= 16 && kind !== "shelf") {
      // A lamp on the edge of the wall: more warm ones than cool ones.
      const m = Math.round((a + b) / 2),
        lamp = (look.lamp ? look.lamp === "warm" : hash01(key, "lamp") < 0.6)
          ? "emit_b"
          : "emit_a",
        half = w >= 32 ? 7 : 4;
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
      pen.lamp(m, 7, top - 2, w >= 32 ? 7 : 5, lamp);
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
function post(pen: Pen, wall: number, floor: number) {
  pen.box(
    "wall.post",
    "frame",
    "secondary",
    "up",
    // A hair wider than the walls and higher than the rails that end in it.
    [-2.15, 2.15],
    [-2.15, 2.15],
    [floor, wall + 0.2],
    { soft: EDGE, skip: "<", cut: 1 },
  );
}
export function walls(out: BuiltStructure, input: StructureInput) {
  const { floor, wall, rooms, doors } = input,
    works = (id: string | null) =>
      rooms.find((r) => r.id === id)?.works ?? false,
    outline = input.volumes.find((v) => v.rooms)!.outline;
  // Straight walls between two corners, joins or doors.
  const key = (p: Pt2) => `${p[0]},${p[1]}`,
    ends = new Map<
      string,
      { kinds: Set<string>; dirs: Set<string>; door: boolean }
    >(),
    note = (p: Pt2, q: Pt2, kind: string, door = false) => {
      let e = ends.get(key(p));
      if (!e)
        ends.set(
          key(p),
          (e = { kinds: new Set(), dirs: new Set(), door: false }),
        );
      e.kinds.add(kind);
      e.dirs.add(`${Math.sign(q[0] - p[0])},${Math.sign(q[1] - p[1])}`);
      e.door ||= door;
    };
  const onHull = (p: Pt2) =>
    outline.some((a, i) => {
      const b = outline[(i + 1) % outline.length]!,
        l = lengthOf(a, b);
      return Math.abs(lengthOf(a, p) + lengthOf(p, b) - l) < 1e-6;
    });
  for (const { a, b, kind, rooms: r } of input.edges) {
    const name = `${kind}:${[...r].sort().join()}`;
    note(a, b, name);
    note(b, a, name);
  }
  for (const { a, b, id } of doors) {
    if (onHull(a) && onHull(b)) continue;
    note(a, b, `door:${id}`, true);
    note(b, a, `door:${id}`, true);
  }
  const joint = (p: Pt2) => {
    const e = ends.get(key(p))!;
    return (
      e.kinds.size > 1 ||
      e.dirs.size !== 2 ||
      [...e.dirs][0] !==
        [...e.dirs][1]!
          .split(",")
          .map((n) => String(-Number(n) + 0))
          .join()
    );
  };
  const posts = new Set<string>();
  for (const [k, e] of ends) {
    const p = k.split(",").map(Number) as unknown as Pt2;
    if (
      !onHull(p) &&
      joint(p) &&
      !(
        e.door &&
        e.dirs.size === 2 &&
        e.kinds.size === 2 &&
        [...e.dirs][0]!.replace("-", "") === [...e.dirs][1]!.replace("-", "")
      )
    ) {
      posts.add(k);
      post(
        new Pen(
          out,
          (
            input.rooms.find(
              (r) =>
                r.rect[0] <= p[0] &&
                r.rect[2] >= p[0] &&
                r.rect[1] <= p[1] &&
                r.rect[3] >= p[1],
            ) ?? input.rooms[0]!
          ).id,
          { x: p[0], y: p[1], turn: 0 },
          // Of its own, as a wall between rooms: it is covered with the rooms around it.
          `post:${k}`,
        ),
        wall,
        floor,
      );
    }
  }
  const left = [...input.edges],
    same = (p: Pt2, q: Pt2) => key(p) === key(q);
  while (left.length) {
    const first = left.shift()!;
    let { a, b } = first;
    for (let grown = true; grown;) {
      grown = false;
      for (let i = 0; i < left.length; i++) {
        const e = left[i]!;
        if (
          e.kind !== first.kind ||
          Math.abs(Math.sin(turnOf(e.a, e.b) - turnOf(a, b))) > 1e-6
        )
          continue;
        if (same(e.a, b) && !joint(b)) b = e.b;
        else if (same(e.b, a) && !joint(a)) a = e.a;
        else continue;
        left.splice(i, 1);
        grown = true;
        break;
      }
    }
    const trim = (p: Pt2) =>
        onHull(p)
          ? 4
          : joint(p) &&
              !(ends.get(key(p))!.door && ends.get(key(p))!.dirs.size === 2)
            ? 2
            : 0,
      n = lengthOf(a, b) * TEXELS,
      name = `wall:${key(a)}:${key(b)}`;
    out.runs.set(name, { a, b });
    for (const [side, frame, range] of [
      [0, frameOf(a, b), [trim(a), n - trim(b)]],
      [1, behind(a, b), [trim(b), n - trim(a)]],
    ] as const) {
      const room = first.rooms[side] ?? first.rooms[1 - side]!,
        pen = new Pen(out, room, frame, name);
      if (first.kind === "glazed")
        glazedFace(pen, [...range], input, works(room));
      else
        wallFace(pen, [...range], input, {
          works: works(room),
          lamp: rooms.find((r) => r.id === room)?.finish?.lamp,
          seed: `${name}:${side}`,
          feature: hash01(name, side) < (works(room) ? 0.8 : 0.35),
        });
    }
  }
  for (const door of doors) {
    if (onHull(door.a) && onHull(door.b)) continue;
    out.runs.set(`door:${door.id}`, door);
    doorway(out, door, input, works, (p) => posts.has(key(p)));
  }
}
/** Inner side of the hull: the wall of the rooms that lie against it. */
export function lining(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const { outline } = volume,
    stops = [
      ...input.edges.flatMap(({ a, b }) => [a, b]),
      ...input.doors.flatMap(({ a, b }) => [a, b]),
    ];
  outline.forEach((a, i) => {
    cornerPost(out, input, volume, i);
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
          smoothAt(outline, i) ? 0 : 4,
          smoothAt(outline, i + 1) ? length : length - 4,
          ...stops.map(alongOf).filter((u) => u > 4 && u < length - 4),
          ...doors.flat(),
        ]),
      ].sort((p, q) => p - q);
    // The lining starts where the hull's own two texels end.
    const inner = { ...frame, ...pointAt(frame, 0, 2) },
      curve = curveAt(outline, i);
    for (let k = 1; k < cuts.length; k++) {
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
        feature: hash01(input.id, i, k) < (room.works ? 0.8 : 0.5),
      });
    }
  });
}
/** The post in a corner of the hull, seen from the room. It reaches over the ends
 * of both walls, whatever the angle between them. */
function cornerPost(
  out: BuiltStructure,
  input: StructureInput,
  { outline, glass }: StructureVolume,
  i: number,
) {
  const n = outline.length,
    before = (i + n - 1) % n;
  if (smoothAt(outline, i) || (glass.includes(i) && glass.includes(before)))
    return;
  const a = outline[i]!,
    frame = frameOf(a, outline[(i + 1) % n]!),
    [px, py] = toPlan(frame, 12, 12),
    room = input.rooms.find(
      ({ rect: [x0, y0, x1, y1] }) => px > x0 && px < x1 && py > y0 && py < y1,
    );
  if (!room) return;
  const by = bendAt(outline, i),
    [c, s] = [Math.cos(by), Math.sin(by)],
    slope = Math.tan(by / 2),
    [back, face] = [2, 4.6],
    reach = Math.max(face, slope * face + 0.6),
    /** A place along the wall before the corner, in the frame of the next. */
    prior = (across: number): Pt2 => [
      -reach * c + across * s,
      reach * s + across * c,
    ];
  new Pen(out, room.id, frame).prism(
    "wall.post",
    "frame",
    "secondary",
    "up",
    [
      [back * slope, back],
      [reach, back],
      [reach, face],
      ...(by < 0 ? [[face * slope, face] as const] : []),
      prior(face),
      prior(back),
    ],
    [input.floor, input.wall + 0.2],
    { soft: EDGE, skip: "<" },
  );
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
  { outline, nose }: StructureVolume,
  i: number,
) {
  const a = outline[i]!,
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
    from = meet(outline[(i + n - 1) % n]!, a, b),
    to = length - meet(a, b, outline[(i + 2) % n]!);
  const pen = new Pen(out, room.id, { ...frame, ...pointAt(frame, 0, 2) }),
    { floor } = input,
    // Up to the sill.
    glazing = glazingOf(nose, i),
    rise = glazing ? glazing.profile[0]![1] - floor : 11;
  const curve = curveAt(outline, i),
    ends: Range = curve ? mitreOf(outline, i) : [0, 0],
    along: Range = curve ? [2 * ends[0], length + 2 * ends[1]] : [from, to];
  pen.strip(
    "wall.core",
    "core",
    "dark",
    rectangle([0, 1], [floor, floor + rise - 2]),
    along,
    ends,
    { hide: [0, 2, 3] },
  );
  pen.strip(
    "wall.kick",
    "frame",
    "secondary",
    rectangle([1, 2], [floor, floor + 2]),
    along,
    ends,
    { hide: [0, 3] },
  );
  pen.box(
    "wall.line",
    "light",
    "emit_a",
    "across",
    curve ? [along[0] + ends[0], along[1] + ends[1]] : along,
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
      ends,
      { hide: [5] },
    );
  if (curve) {
    pen.lamp(length / 2, 4, floor + 3, 0.6, "emit_a");
    return;
  }
  for (let x = from + 8; x < to; x += 16)
    pen.lamp(x, 4, floor + 3, 1.4, "emit_a");
  if (room.use === "bridge" && rise > 10 && to - from > 40)
    sillDesk(pen, [from + 6, to - 6], floor + rise);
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
