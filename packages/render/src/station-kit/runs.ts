/** Which pieces fill a length, a floor or an opening. Pure: the same numbers
 * always give the same wall, so every player sees the same station. */
import type { StationRoomStyle } from "../station/layout";
import type { StationKit } from "./kit-file";

/** A small repeatable random source (mulberry32). */
export function kitRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface KitRun {
  id: string;
  /** Start and length along the run, metres. */
  at: number;
  length: number;
  /** Stretch that makes whole metres fit the run. */
  stretch: number;
}
/** Lays pieces `[id, metres]` end to end over exactly `length` metres. */
function laid(length: number, ids: [string, number][]): KitRun[] {
  const total = ids.reduce((sum, [, n]) => sum + n, 0),
    stretch = length / total;
  let at = 0;
  return ids.map(([id, n]) => {
    const run = { id, at, length: n * stretch, stretch };
    at += n * stretch;
    return run;
  });
}
const metres = (length: number) => Math.max(1, Math.round(length));

/** Pieces of one kind, the long ones first; the shortest closes a rest. */
export function plainRun(
  prefix: string,
  length: number,
  sizes: readonly number[] = [4, 2, 1],
): KitRun[] {
  const ids: [string, number][] = [],
    least = sizes.at(-1)!;
  let left = Math.max(least, metres(length));
  for (const n of sizes)
    for (; left >= n; left -= n) ids.push([`${prefix}.${n}`, n]);
  return laid(length, ids);
}

const EQUIPMENT: Record<StationRoomStyle, string[]> = {
  public: ["bay.screen.2", "bay.vent.2", "bay.fire.2"],
  medical: ["bay.fire.2", "bay.screen.2", "bay.vent.2"],
  garden: ["bay.vent.2"],
  works: [
    "bay.pipes.2",
    "bay.power.2",
    "bay.riser.2",
    "bay.vent.2",
    "bay.battery.2",
    "bay.fire.2",
  ],
  bay: ["bay.pipes.2", "bay.fire.2", "bay.riser.2", "bay.vent.2"],
};

/**
 * A wall of calm wide plates with service plates, pilasters and equipment
 * between them. Never two pieces of equipment side by side, never the same twice
 * running, and the ends stay plain because a door or a corner may stand there.
 */
export function wallRun(
  length: number,
  seed: number,
  style: StationRoomStyle = "public",
  /** Spans with furniture or a room code: flat plates only. */
  plain: readonly (readonly [number, number])[] = [],
): KitRun[] {
  const random = kitRandom(seed),
    whole = metres(length),
    /** May something that stands out or needs a hand fill the next n metres? */
    free = (n: number) => {
      const from = ((whole - left) * length) / whole,
        to = from + (n * length) / whole;
      return !plain.some(([a, b]) => a < to && b > from);
    },
    share = style === "works" || style === "bay" ? 0.6 : 0.3,
    ids: [string, number][] = [];
  let left = metres(length),
    last = "";
  const add = (id: string, n: number) => {
    ids.push([id, n]);
    left -= n;
    last = id;
  };
  while (left > 0) {
    const calm = /^face\.wall\.\d/.test(last);
    if (calm && left >= 5 && random() < share && free(2)) {
      const kinds = EQUIPMENT[style].filter(
        (id) => !ids.slice(-3).some(([old]) => old === id),
      );
      add(
        kinds[Math.floor(random() * kinds.length)] ?? "face.wall.service.2",
        2,
      );
    } else if (calm && left >= 4 && random() < 0.4 && free(2))
      add("face.wall.service.2", 2);
    else if (calm && left >= 5 && random() < 0.5 && free(1)) {
      add("face.rib.1", 1);
    } else {
      const n = left >= 6 && random() < 0.6 ? 4 : left >= 2 ? 2 : 1;
      add(`face.wall.${n}`, n);
    }
  }
  return laid(length, ids);
}

/** The pale plates of a wall piece `[from, to, squares]`, metres from its left
 * end, flat from 1.6 to 2.2 m up. None: the piece carries no band. */
const BAND_PLATES: Record<
  string,
  readonly (readonly [number, number, number])[]
> = {
  "face.wall.1": [[0.07, 0.93, 4]],
  "face.wall.2": [[0.07, 1.93, 8]],
  "face.wall.4": [[0.07, 3.93, 16]],
  "face.wall.service.2": [
    [0.07, 1.31, 5],
    [1.41, 1.93, 2],
  ],
};
/** Squares of a checker band: 0.25 m high, two rows, their lower edge at `from`. */
export const CHECKER_BAND = { cell: 0.25, rows: 2, from: 1.62 };
export interface KitCheck {
  /** Left edge and width in the piece's own frame, metres. */
  x: number;
  w: number;
  row: number;
  dark: boolean;
}
/**
 * The band over one piece of a wall, `first` squares after the start of the
 * wall. Only whole squares: they give a little to end where the plate ends.
 */
export function checkerBand(id: string, first = 0): KitCheck[] {
  let column = first;
  return (BAND_PLATES[id] ?? []).flatMap(([from, to, count]) => {
    const w = (to - from) / count;
    return Array.from({ length: count }, (_, i) => {
      const at = column++;
      return Array.from({ length: CHECKER_BAND.rows }, (_, row) => ({
        x: from + i * w,
        w,
        row,
        dark: (at + row) % 2 === 1,
      }));
    }).flat();
  });
}

export interface KitTile {
  id: string;
  x: number;
  y: number;
  size: number;
}
const FLOORS: Record<StationRoomStyle, string> = {
  public: "floor.deck",
  works: "floor.works",
  medical: "floor.medical",
  garden: "floor.garden",
  bay: "floor.hangar",
};
/** Floor plates of 4, 2 and 1 m over a rectangle of whole metres. */
export function floorTiles(
  w: number,
  d: number,
  style: StationRoomStyle,
  seed = 1,
  /** Cells that something else fills, and where the large plates start. */
  taken: (x: number, y: number) => boolean = () => false,
  from = 0,
): KitTile[] {
  const random = kitRandom(seed),
    out: KitTile[] = [],
    free = new Uint8Array(w * d),
    sizes = style === "garden" ? [2] : [4, 2, 1];
  for (let y = 0; y < d; y++)
    for (let x = 0; x < w; x++) free[y * w + x] = taken(x, y) ? 0 : 1;
  const open = (x: number, y: number, n: number) => {
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) if (!free[(y + j) * w + x + i]) return false;
    return true;
  };
  const lay = (id: string, x: number, y: number, n: number) => {
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) free[(y + j) * w + x + i] = 0;
    out.push({ id, x, y, size: n });
  };
  for (const n of sizes)
    for (let y = from % n; y + n <= d; y += n)
      for (let x = from % n; x + n <= w; x += n)
        if (open(x, y, n))
          lay(
            style === "public" && n === 4 && random() < 0.12
              ? "floor.deck.4b"
              : `${FLOORS[style]}.${n}`,
            x,
            y,
            n,
          );
  // Gardens have no 1 m plate: the last odd strip is plain deck.
  if (style === "garden")
    for (let y = 0; y < d; y++)
      for (let x = 0; x < w; x++)
        if (open(x, y, 1)) lay("floor.deck.1", x, y, 1);
  return out;
}

/** Metres of a floor's edge with a wall on them, or with a door. Side 0 is
 * y = 0, then x = w, y = d and x = 0; each runs with the floor to its left. */
export interface KitFloorWall {
  side: 0 | 1 | 2 | 3;
  from: number;
  to: number;
  door?: boolean;
}
export interface KitFloorPart extends KitRun {
  y: number;
  /** Quarter turns about Z. */
  turn: 0 | 1 | 2 | 3;
}
/**
 * What borders a floor. A street has a drain and a light line along its walls,
 * gratings beside them here and there and a yellow line round the walkway; a
 * shop only the light line; a works floor only gratings and the yellow line.
 * In front of a door the floor is plain and the line becomes a keep-clear band.
 */
export function floorBorder(
  w: number,
  d: number,
  kind: "street" | "shop" | "works",
  walls: readonly KitFloorWall[],
  seed: number,
): { parts: KitFloorPart[]; taken: (x: number, y: number) => boolean } {
  const random = kitRandom(seed + 4_111),
    parts: KitFloorPart[] = [],
    used = new Set<number>(),
    band = kind !== "works",
    // The yellow line runs this far from the wall.
    line = kind === "street" ? 2 : kind === "works" ? 1 : 0,
    long = (side: number) => (side % 2 ? d : w),
    /** Metres along a side and away from it, as metres of the floor. */
    at = (side: number, u: number, v: number): [number, number] =>
      side === 0
        ? [u, v]
        : side === 1
          ? [w - v, u]
          : side === 2
            ? [w - u, d - v]
            : [v, d - u],
    cell = (side: number, u: number, v: number) => {
      const [x, y] = at(side, u + 0.5, v + 0.5);
      return Math.floor(y) * w + Math.floor(x);
    },
    whole = walls
      .map(({ side, from, to, door }) => ({
        side,
        door,
        from: Math.max(0, Math.ceil(from - 0.01)),
        to: Math.min(long(side), Math.floor(to + 0.01)),
      }))
      .filter(({ from, to }) => to > from),
    /** Does another wall start where this one ends? */
    meets = (side: number, end: boolean) => {
      const next = (side + (end ? 1 : 3)) % 4;
      return whole.some(
        (wall) =>
          wall.side === next &&
          (end ? wall.from === 0 : wall.to === long(next)),
      );
    },
    put = (
      prefix: string,
      side: number,
      from: number,
      to: number,
      away: number,
    ) => {
      if (to > from)
        for (const run of plainRun(prefix, to - from)) {
          const [x, y] = at(side, from + run.at, away);
          parts.push({ ...run, at: x, y, turn: side as 0 });
        }
    };
  for (const { side, from, to, door } of whole) {
    const first = from === 0 && meets(side, false),
      last = to === long(side) && meets(side, true);
    if (band && !door) {
      const start = from + (first ? 1 : 0),
        end = to - (last ? 1 : 0);
      put("floor.edge", side, start, end, 0);
      for (let u = start; u < end; u++) used.add(cell(side, u, 0));
      if (first) {
        const [x, y] = at(side, 0, 0);
        used.add(cell(side, 0, 0));
        parts.push({
          id: "floor.edge.corner",
          at: x,
          y,
          length: 1,
          stretch: 1,
          turn: side,
        });
      }
    }
    if (line)
      put(
        door ? "floor.mark.hazard" : "floor.mark.line",
        side,
        from + (first ? line : 0),
        to - (last ? line : 0),
        line,
      );
    // Gratings of 4 m, never at the end of a wall: a door may follow.
    if (kind !== "shop" && !door)
      for (let u = from + 3; u + 7 <= to; u += 4)
        if (random() < (kind === "street" ? 0.5 : 0.35)) {
          put("floor.grate.run", side, u, u + 4, 1);
          for (let k = 0; k < 4; k++) used.add(cell(side, u + k, 1));
          u += 4;
        }
  }
  return { parts, taken: (x, y) => used.has(y * w + x) };
}

/** Openings of the plan that have no frame of their own. */
const FRAMES: Record<string, string> = {
  counter: "arch",
  joint: "arch",
  berth: "airlock",
};
/** The frame made for this width, or the nearest one stretched to it. */
export function portalFor(kit: StationKit, kind: string, width: number) {
  const prefix = `face.portal.${FRAMES[kind] ?? kind}.`,
    widths = kit
      .ids()
      .filter((id) => id.startsWith(prefix))
      .map((id) => Number(id.slice(prefix.length)));
  if (!widths.length) return undefined;
  const nearest = widths.reduce((best, w) =>
    Math.abs(Math.log(w / width)) < Math.abs(Math.log(best / width)) ? w : best,
  );
  return { id: prefix + nearest, width: nearest, stretch: width / nearest };
}

export interface KitPanel {
  id: string;
  /** Across the wall, metres from its middle: panels of one half pass each other. */
  y: number;
  /** Closed: distance of the panel's near edge from the meeting line. */
  from: number;
  width: number;
  /** Metres it slides away from the meeting line until the door is open. */
  travel: number;
}
/** The moving panels of one half of a door. Two halves meet in the middle. */
export function leafPanels(
  kit: StationKit,
  kind: string,
  width: number,
): KitPanel[] {
  const portal = portalFor(kit, kind, width);
  if (!portal) return [];
  const middle = portal.width / 2;
  return (kit.piece(portal.id)?.leaves ?? [])
    .filter(({ turned }) => !turned)
    .map(({ piece, at: [x, y], travel }) => ({
      id: piece,
      y,
      from: (x - middle) * portal.stretch,
      width: Number(piece.replace(/^leaf\.[a-z]+\./, "")) * portal.stretch,
      travel: travel * portal.stretch,
    }));
}

// ---- outside ----------------------------------------------------------------
type HullPanel = [name: string, width: number];
const CALM: HullPanel[] = [
  // Twice, because the wide plate carries the big prints.
  ["plate", 4],
  ["plate", 4],
  ["plate", 3],
  ["split", 4],
  ["raised", 4],
  ["notch", 3],
  ["split", 2],
  ["plate", 2],
  ["raised", 3],
  ["tiles", 2],
  ["notch", 4],
];
const BUSY: HullPanel[] = [
  ["vent", 2],
  ["pipes", 2],
  ["hatch", 2],
  ["radiator", 2],
  ["box", 2],
  ["patch", 2],
  ["dark", 1],
  ["vent", 1],
  ["box", 1],
  ["ladder", 1],
  ["window", 1],
  ["window", 2],
  ["pipes", 4],
  ["radiator", 4],
  ["dark", 2],
];
const GLASS: HullPanel[] = [
  ["glass", 4],
  ["strip", 4],
  ["glass", 3],
  ["lean", 4],
  ["strip", 3],
  ["window", 2],
  ["glass", 2],
  ["brace", 4],
  ["blind", 4],
  ["oriel", 4],
  ["band", 4],
  ["blind", 2],
  ["band", 2],
];

/** Seen from afar: one section number, then something large every 20 to 30 m. */
const NUMBER: HullPanel = ["number", 8];
const FAR: HullPanel[] = [
  ["alcove", 6],
  ["tanks", 6],
  ["armour", 6],
  ["array", 6],
];

/**
 * An outer wall: calm plates, then a short busy stretch, a rib between them.
 * No panel comes back within three places. `glass` turns the calm stretches
 * into windows, for rooms open to the public. `number` keeps one field for a
 * section number.
 */
export function hullRun(
  length: number,
  seed: number,
  glass = false,
  number = true,
): KitRun[] {
  const random = kitRandom(seed),
    out: HullPanel[] = [],
    whole = metres(length);
  let left = whole,
    due = whole < 14 ? Infinity : 3 + Math.floor(random() * 8),
    turn = Math.floor(random() * FAR.length),
    far = number ? NUMBER : FAR[turn]!;
  const pick = (options: HullPanel[]): HullPanel => {
    const free = options.filter(
      (option) =>
        option[1] <= left &&
        !out
          .slice(-3)
          .some(([name, n]) => name === option[0] && n === option[1]),
    );
    return (
      free[Math.floor(random() * free.length)] ?? ["plate", Math.min(left, 4)]
    );
  };
  for (let busy = false; left > 0; busy = !busy) {
    if (whole - left >= due && left > far[1]) {
      due = whole - left + 20 + Math.floor(random() * 10);
      out.push(far, ["rib", 1]);
      left -= far[1] + 1;
      // Never the same one twice running.
      if (far !== NUMBER)
        turn =
          (turn + 1 + Math.floor(random() * (FAR.length - 1))) % FAR.length;
      far = FAR[turn]!;
    }
    const count = 2 + Math.floor(random() * 2);
    for (let i = 0; i < count && left > 0; i++) {
      const panel = pick(busy ? BUSY : glass ? GLASS : CALM);
      out.push(panel);
      left -= panel[1];
    }
    if (left >= 3) {
      out.push(["rib", 1]);
      left -= 1;
    }
  }
  return laid(
    length,
    out.map(([name, n]) => [`hull.${name}.${n}`, n]),
  );
}

const UNSTRIPED =
  /^hull\.(window|glass|strip|lean|brace|oriel|blind|band|fin|control|emitter|number|alcove|tanks|armour|array|ladder|rib)\./;
/** One long rail in the faction's colour, broken by windows and ribs only. */
export const hullStripe = (run: readonly KitRun[]): KitRun[] =>
  run
    .filter(({ id }) => !UNSTRIPED.test(id))
    .flatMap(({ at, length }) =>
      plainRun("hull.stripe", length).map((part) => ({
        ...part,
        at: at + part.at,
      })),
    );

/** What each calm panel may carry, by its width. */
const DECALS: Record<string, string[]> = {
  "hull.plate.4": [
    "decal.slashes",
    "decal.lines",
    "decal.chevrons",
    "decal.block",
    "decal.hazard.4",
    "decal.text.load",
    "decal.arrow",
    "decal.stain",
    "decal.scuff",
  ],
  "hull.plate.3": ["decal.text.step", "decal.stain", "decal.scuff"],
  "hull.split.4": ["decal.text.power", "decal.scuff", "decal.stain"],
};
/** Print on every wide plate and on about half of the other calm panels; never
 * the same one twice running. */
export function hullDecals(run: readonly KitRun[], seed: number): KitRun[] {
  const random = kitRandom(seed + 90_001),
    out: KitRun[] = [];
  for (const { id, at, stretch } of run) {
    const options = (DECALS[id] ?? []).filter(
      (name) => name !== out.at(-1)?.id,
    );
    if (!options.length || (random() > 0.55 && id !== "hull.plate.4")) continue;
    out.push({
      id: options[Math.floor(random() * options.length)]!,
      at: at + 0.35 * stretch,
      length: 0,
      stretch: 1,
    });
  }
  return out;
}

/** An outer wall that leaves room for given panels, such as emitter mounts. */
export function hullRunWith(
  length: number,
  seed: number,
  fixed: readonly { id: string; at: number; width: number }[],
  glass = false,
  number = true,
): KitRun[] {
  const out: KitRun[] = [];
  let from = 0;
  const fill = (to: number, i: number) => {
    if (to - from > 0.01)
      for (const run of hullRun(
        to - from,
        seed + i * 101,
        glass,
        number && !out.some(({ id }) => id === "hull.number.8"),
      ))
        out.push({ ...run, at: run.at + from });
  };
  [...fixed]
    .sort((a, b) => a.at - b.at)
    .forEach(({ id, at, width }, i) => {
      if (at < from - 1e-6 || at + width > length + 1e-6)
        throw new Error(`Hull panel ${id} at ${at} does not fit`);
      fill(at, i);
      out.push({ id, at, length: width, stretch: 1 });
      from = at + width;
    });
  fill(length, fixed.length);
  return out;
}

/** A cut wall: plain lengths with a lamp, a grille or a mark now and then. */
export function lowRun(length: number, seed: number): KitRun[] {
  const random = kitRandom(seed),
    ids: [string, number][] = [];
  let left = metres(length),
    last = "";
  while (left > 0) {
    const special = ["lamp", "vent", "lamp", "mark", "case"].filter(
      (kind) => kind !== last,
    );
    if (left >= 2 && ids.length % 2 === 1 && random() < 0.75) {
      last = special[Math.floor(random() * special.length)]!;
      ids.push([`face.low.${last}.2`, 2]);
      left -= 2;
    } else {
      const n = left >= 4 && random() < 0.6 ? 4 : left >= 2 ? 2 : 1;
      ids.push([`face.low.${n}`, n]);
      left -= n;
    }
  }
  return laid(length, ids);
}

/** A wall of glass: panes of up to 4 m, with a rib after every second one. */
/** Bays of a wall of glass, 4 m each. Those that stand out keep clear of the
 * ends of a wall, where another one may meet it. */
const FLAT_BAYS = ["glass", "brace", "blind", "band"];
const DEEP_BAYS = ["oriel", "lean"];
/** A wall of glass in sections of two or three equal bays, with a rib or a
 * blade in the faction's colour between them. No section is like the last. */
export function glassRun(length: number, seed = 0): KitRun[] {
  const random = kitRandom(seed + 40_009),
    ids: [string, number][] = [],
    whole = metres(length);
  let left = whole,
    last = "";
  while (left >= 4) {
    const bays = Math.min(Math.floor(left / 4), 2 + Math.floor(random() * 2)),
      inside = left < whole && left - bays * 4 >= 4,
      kinds = (inside ? [...DEEP_BAYS, ...FLAT_BAYS] : FLAT_BAYS).filter(
        (kind) => kind !== last,
      );
    last = kinds[Math.floor(random() * kinds.length)]!;
    for (let i = 0; i < bays; i++) ids.push([`hull.${last}.4`, 4]);
    left -= bays * 4;
    if (left > 1) {
      ids.push([random() < 0.5 ? "hull.fin.1" : "hull.rib.1", 1]);
      left -= 1;
    }
  }
  if (left > 0) ids.push([`hull.glass.${left}`, left]);
  return laid(length, ids);
}

/**
 * A roof of w by d metres, deck at 0: large calm plates, and one or two compact
 * groups of machines or skylights in its corners. What is left over at the far
 * edges is bare deck.
 * `bay` gives the broad low plates of a hangar, clear for a number.
 */
export interface KitRoofTile {
  id: string;
  x: number;
  y: number;
  z: number;
  stretch: [number, number, number];
}
const ROOF_PLANT = [
  "roof.machine.4x4",
  "roof.radiator.4x4",
  "vents",
  "roof.tanks.4x4",
  "pipes",
  "roof.radiator.4x4",
];
export function roofTiles(
  w: number,
  d: number,
  seed: number,
  bay = false,
  /** Fields for a name to be read from space: low plates, no machines. */
  clear: readonly (readonly [number, number, number, number])[] = [],
): KitRoofTile[] {
  const random = kitRandom(seed),
    out: KitRoofTile[] = [],
    put = (id: string, x: number, y: number, z = 0) =>
      out.push({ id, x, y, z, stretch: [1, 1, 1] }),
    // Room for the lip of the outer wall on every side.
    edge = Math.min(w, d) >= 6 ? 1 : 0,
    columns = Math.floor((w - 2 * edge) / 4),
    rows = Math.floor((d - 2 * edge) / 4);
  if (!columns || !rows) {
    out.push({
      id: "roof.deck.4",
      x: 0,
      y: 0,
      z: 0,
      stretch: [w / 4, d / 4, 1],
    });
    return out;
  }
  const x0 = (w - columns * 4) / 2,
    y0 = (d - rows * 4) / 2;
  if (bay) {
    const fit: [number, number, number] = [
      (w - 2 * edge) / columns / 4,
      (d - 2 * edge) / rows / 4,
      1,
    ];
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++)
        out.push({
          id: "roof.bay.4x4",
          x: edge + i * 4 * fit[0],
          y: edge + j * 4 * fit[1],
          z: 0,
          stretch: fit,
        });
    return out;
  }
  const used = new Set<number>(),
    take = (i: number, j: number, n: number, m: number) => {
      if (i + n > columns || j + m > rows) return false;
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++)
          if (used.has((j + b) * columns + i + a)) return false;
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++) used.add((j + b) * columns + i + a);
      return true;
    };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const x = x0 + i * 4,
        y = y0 + j * 4;
      if (
        clear.some(([a, b, c, e]) => a < x + 4 && c > x && b < y + 4 && e > y)
      ) {
        take(i, j, 1, 1);
        put("roof.bay.4x4", x, y);
      }
    }
  const cells = columns * rows,
    first = Math.floor(random() * 4),
    groups = cells < 6 ? 0 : cells < 48 ? 1 : 2;
  for (let k = 0; k < groups; k++) {
    const lights = random() < 0.35,
      cw = Math.min(columns, 2 + Math.floor(random() * 2)),
      ch = lights
        ? 1
        : Math.min(Math.max(1, rows - 1), 1 + Math.floor(random() * 2)),
      corner = (first + 2 * k) % 4,
      ci = corner === 1 || corner === 2 ? columns - cw : 0,
      cj = corner > 1 ? rows - ch : 0,
      start = Math.floor(random() * ROOF_PLANT.length);
    if (!take(ci, cj, cw, ch)) continue;
    for (let n = 0; n < cw * ch; n++) {
      const x = x0 + (ci + (n % cw)) * 4,
        y = y0 + (cj + Math.floor(n / cw)) * 4,
        kind = lights
          ? "roof.skylight.4x4"
          : ROOF_PLANT[(start + n) % ROOF_PLANT.length]!;
      if (kind === "vents") {
        put("roof.deck.4", x, y);
        put("roof.vent.2", x, y, 0.02);
        put("roof.vent.2", x + 2, y, 0.02);
        put("roof.vent.2", x, y + 2, 0.02);
        put("roof.hatch.2", x + 2, y + 2, 0.02);
      } else if (kind === "pipes") {
        put("roof.deck.4", x, y);
        put("roof.trench.4", x, y + 1);
        put("roof.pipe.4", x, y + 2.2);
      } else put(kind, x, y);
    }
  }
  // A long strip gets a skylight, a hatch or a vent group after every few plates.
  if (rows === 1 && columns >= 4)
    for (
      let i = 2 + (first % 2), n = first;
      i < columns - 1;
      i += 4 + (n % 2), n++
    ) {
      if (!take(i, 0, 1, 1)) continue;
      const x = x0 + i * 4,
        kind = ["roof.skylight.4x4", "vents", "roof.radiator.4x4"][n % 3]!;
      if (kind !== "vents") put(kind, x, y0);
      else {
        put("roof.deck.4", x, y0);
        put("roof.vent.2", x, y0 + 1, 0.02);
        put("roof.hatch.2", x + 2, y0 + 1, 0.02);
      }
    }
  // The rest stays calm: the largest plates first, small ones only where
  // nothing else fits.
  for (const [id, n, m] of [
    ["roof.armour.8x8", 2, 2],
    ["roof.armour.8x4", 2, 1],
    ["roof.armour.4x8", 1, 2],
  ] as const)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++)
        if (take(i, j, n, m)) put(id, x0 + i * 4, y0 + j * 4);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      if (!take(i, j, 1, 1)) continue;
      const roll = random();
      put(
        roll < 0.5
          ? "roof.armour.4x4"
          : roll < 0.75
            ? "roof.sheet.4x4"
            : roll < 0.9
              ? "roof.armour.split.4x4"
              : "roof.repair.4x4",
        x0 + i * 4,
        y0 + j * 4,
      );
    }
  return out;
}
