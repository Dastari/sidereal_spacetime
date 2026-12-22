/** Which pieces fill a length, a floor or an opening. Pure: the same numbers
 * always give the same wall, so every player sees the same station. */
import type { StationKit } from "./kit-file";

/** What a room is for: decides floor and wall equipment. */
export type StationRoomStyle =
  "public" | "works" | "medical" | "garden" | "bay";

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

/** 4, 2 and 1 m pieces of one kind, the long ones first. */
export function plainRun(prefix: string, length: number): KitRun[] {
  const ids: [string, number][] = [];
  let left = metres(length);
  for (const n of [4, 2, 1])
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
): KitRun[] {
  const random = kitRandom(seed),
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
    if (calm && left >= 5 && random() < share) {
      const free = EQUIPMENT[style].filter(
        (id) => !ids.slice(-3).some(([old]) => old === id),
      );
      add(free[Math.floor(random() * free.length)] ?? "face.wall.service.2", 2);
    } else if (calm && left >= 4 && random() < 0.4)
      add("face.wall.service.2", 2);
    else if (calm && left >= 5 && random() < 0.5) {
      add("face.rib.1", 1);
    } else {
      const n = left >= 6 && random() < 0.6 ? 4 : left >= 2 ? 2 : 1;
      add(`face.wall.${n}`, n);
    }
  }
  return laid(length, ids);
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
): KitTile[] {
  const random = kitRandom(seed),
    out: KitTile[] = [],
    free = new Uint8Array(w * d).fill(1),
    sizes = style === "garden" ? [2] : [4, 2, 1];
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
    for (let y = 0; y + n <= d; y += n)
      for (let x = 0; x + n <= w; x += n)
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
];

/**
 * An outer wall: calm plates, then a short busy stretch, a rib between them.
 * No panel comes back within three places. `glass` turns the calm stretches
 * into windows, for a lounge or a gallery.
 */
export function hullRun(length: number, seed: number, glass = false): KitRun[] {
  const random = kitRandom(seed),
    out: HullPanel[] = [];
  let left = metres(length);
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
