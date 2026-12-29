import { extendOrePier } from "./station-nelcynda-pier";
import type { Technology } from "./technology";
import type { StationFurnish } from "./station-furnish";
import { NELCYNDA_PEOPLE_V2, type StationPeople } from "./station-posts";
import type { Crane, Gantry } from "./gantry";
import type { CameraLook } from "./camera-looks";
import type { ScreenTheme } from "./world-screens";
import keystone from "./station-keystone.v1.json";
import { LANDING_PAD, landingPadSize } from "./landing-pads";
import { recordStationBaseRevision } from "./station-base-revision";
import tumbe from "./station-tumbe.v1.json";
import nelcynda from "./station-nelcynda.v1.json";
import {
  KEYSTONE_SERVICES,
  stationServiceFixtures,
  TUMBE_SERVICES,
  NELCYNDA_SERVICES,
  NELCYNDA_SERVICES_V2,
  type StationServices,
} from "./station-services";

export {
  recordStationBaseRevision,
  stationBaseRevision,
  stationBaseRevisionFor,
} from "./station-base-revision";

/**
 * A station as data: wings joined at any angle, each with its own 1 m grid.
 * Metres; +X east and +Y north in the wing frame. The layout is fixed content
 * shipped as a file. Live state (doors, lifts, stock, people) stays in the
 * database and refers to the ids used here.
 */
export type StationPoint = [x: number, y: number];
export type StationRect = [x0: number, y0: number, x1: number, y1: number];
export type StationAccess = "public" | "staff";
export type StationDoorKind =
  | "arch" // no leaves, always open
  | "window" // glass, never passable, can be seen through
  | "counter" // open serving front, passable
  | "glass"
  | "sliding"
  | "staff"
  | "cargo"
  | "blast"
  | "airlock";
/** Compass side in the wing frame: n is +Y, e is +X. */
export type StationSide = "n" | "e" | "s" | "w";
/** Part of an outer wall that is not plain plate. */
export interface StationOuterEdge {
  side: StationSide;
  /** Along the wall in the wing frame. The whole side when left out. */
  from?: number;
  to?: number;
  skin: "glass";
}
export type StationLinkKind = "stair" | "lift" | "goods-lift" | "hoist";

export interface StationDistrict {
  id: string;
  letter: string;
  color: string;
  name: string;
}
export interface StationWing {
  id: string;
  /** Outside shape. Rooms inside always stay on the wing's square grid. */
  shape: "rect" | "arc" | "hub";
  /** Where the wing's (0, 0) sits in the station frame, and its turn. */
  origin: StationPoint;
  angleDeg: number;
  bounds: StationRect;
  decks: number[];
  /** Who built this part, when it was bought from somebody else than the rest:
   * its hull wears that paint. It gives no rights. */
  factionId?: string;
}
/** The one standard connection between two wings. */
export interface StationJoint {
  id: string;
  deck: number;
  width: number;
  a: { wing: string; room: string; at: StationPoint };
  b: { wing: string; room: string; at: StationPoint };
}
export interface StationRoom {
  id: string;
  wing: string;
  deck: number;
  rect: StationRect;
  /** bay: open to space behind a force curtain. void: open to the deck below. */
  kind: "room" | "bay" | "void";
  district: string;
  /** Who runs this room, when it is not the faction of the station: a post of
   * the Common Watch, say. The inside of the room wears that faction's paint.
   * It gives no rights. */
  factionId?: string;
  /** Its screens and signs look different from those of the station. */
  screenTheme?: ScreenTheme;
  name: string;
  /** Printed on the door plate, for example 2-M1. */
  code: string;
  access: StationAccess;
  /** Omitted on legacy staff facilities such as sealed hangars. */
  area?: "public" | "private" | "restricted";
  /** Distance from a doorway to the painted boundary, in metres. */
  entries?: Record<string, { method: string; grade?: number }>;
  lockers?: Record<string, { grade: number; stock: string }>;
  computers?: Record<string, { grade: number; controls: string }>;
  lockGrade?: number;
  jobId?: string;
  questId?: string;
  lineM?: number;
  /** On no public map, sign or way: people know of it only once they have found it. The plan itself is
   * in the files of the game, so this keeps a room out of what the game says, not out of its files. */
  secret?: boolean;
  /** Stands inside the hull that the station is built onto: it has no walls or roof of its own outside. */
  within?: true;
  storeys: number;
  /** Glass in the outer walls. Every other outer wall is plate. */
  outer?: StationOuterEdge[];
  /** Glass instead of a closed roof: a dome or a skylight. */
  roof?: "glass";
  /** What people outside see through the glass of this room. "glow", the
   * default: light and no more. "open": from close by the real room and the
   * people in it, never what is behind its doors. */
  glassMode?: "glow" | "open";
  /** The landing pad in this bay is made of plates of many old ships, each in
   * the colour that it came with. */
  floor?: "patched";
  /** Nobody looks after this room; without it a room is lit and clean. */
  mood?: StationMood;
}
/** A room in a place that nobody maintains: it stands in the light of its own few
 * lamps, and everything in it has aged. */
export interface StationMood {
  /** Even light besides the lamps; clean rooms have about 0.5. */
  ambient: number;
  /** Colour of the light lines on doors and posts. */
  lamp: MoodLamp;
  /** rock: bare rock between steel ribs. patched: old plates, some missing. */
  wall: "rock" | "patched";
  /** Without it plates of all kinds; grate: one looks through it. */
  floor?: "grate";
  /** How badly its circuit holds: 1 dips now and then, 2 often. */
  flicker?: 1 | 2;
}
export const MOOD_LAMPS = [
  "red",
  "teal",
  "green",
  "cold",
  "amber",
  "violet",
] as const;
export type MoodLamp = (typeof MOOD_LAMPS)[number];
export interface StationDoor {
  id: string;
  wing: string;
  deck: number;
  a: string;
  b: string;
  /** Direction the opening runs along. `at` is its centre on the shared wall. */
  axis: "x" | "y";
  at: StationPoint;
  width: number;
  kind: StationDoorKind;
  /** Airlock only: length of the lock inside room `b`. A second set of leaves
   * stands at its far end; the two never open together. */
  chamber?: number;
  /** The leaves are glass: people see through it while it is shut. */
  glazed?: boolean;
}
export interface StationLink {
  id: string;
  name: string;
  wing: string;
  kind: StationLinkKind;
  rect: StationRect;
  /** Lifts and hoists: the side the door is on may differ from deck to deck. */
  stops: { deck: number; room: string; side?: StationSide }[];
  /** Stairs: the side they climb towards. People step on at the other end. */
  up?: StationSide;
  /** Stairs: flat metres at the top, inside `rect`. */
  landing?: number;
  /** Stairs: the side people step off at the top; the end itself if absent. */
  exit?: StationSide;
}
export interface StationBerth {
  id: string;
  wing: string;
  room: string;
  /**
   * collar and gate: a tube to the ship's airlock. cargo: the ship stops in front, and the station's tractor beams move crates through its cargo door. eva: people in suits.
   * pad: the ship flies in over a pad, which sinks with it into the hangar below.
   */
  kind: "collar" | "gate" | "cargo" | "eva" | "pad";
  at: StationPoint;
  /** Unit vector pointing away from the station. */
  normal: StationPoint;
  maxClass: "S" | "M" | "L" | "XL";
  lane: string;
  /** Rows of lamps lead in from the lane. Only large cargo bays have them (owner, 2026-12-23). */
  approachLights?: boolean;
  /** Pads: the room below. Each ship has it for itself: its people see nobody else's ship or people. */
  hangar?: string;
}
/** The whole side of the room is open to space, behind a force curtain. */
export const berthOpensToSpace = (kind: StationBerth["kind"]) =>
  kind === "cargo" || kind === "pad";
/** A large cargo bay: beams between a waiting ship and the landing zone, lifts down to the store. */
export interface StationCargoBay {
  id: string;
  berth: string;
  /** Marked floor where crates come down, in the berth's room. */
  landing: StationRect;
  /** Goods lifts (`links`) that take crates between the landing zone and the store. */
  lifts: string[];
  /** Where crates are kept. */
  store: { room: string; rect: StationRect };
  /** Tractor projectors, the same component as on ships, under the ceiling at the mouth. */
  emitters: {
    id: string;
    component: string;
    at: StationPoint;
    /** Height of its lens above the floor (m). */
    upM: number;
  }[];
}
export interface StationLane {
  id: string;
  district: string;
  width: number;
  oneWay: boolean;
  points: StationPoint[];
}
export interface StationRoute {
  id: string;
  district: string;
  /** Left out on a station with one wing. */
  wing?: string;
  deck: number;
  points: StationPoint[];
}
export interface StationFixture {
  /** Shop, service, lift or machine type of a working fixture. */
  connection?: string;
  id: string;
  wing: string;
  deck: number;
  room: string;
  kind: string;
  at: StationPoint;
  rotationDeg: number;
  size?: [number, number, number];
  /** Stands on a base of this height, metres. */
  raisedM?: number;
  material?: string;
  group?: string;
  /** What a sign or a neon says, when it is not simply the room's name. */
  text?: string;
  /** A drawn shape beside the text, for example "bowl". */
  icon?: string;
  color?: string;
  /** Where the posts of an overhead sign stand; `stationFloor` works them out. */
  posts?: StationPoint[];
}
/** Things in space around the station, in the station frame. */
export interface StationOutsideItem {
  id: string;
  /** mooring: a ship may be parked here for good, clear of every lane. */
  kind: "turret" | "shield-pylon" | "hold" | "mooring";
  at: StationPoint;
  /** On a strut: where that meets the hull. A turret without it stands on the
   * roof at `at`, on whole tiles, which is the normal case. */
  mount?: StationPoint;
  /** Turrets: the aim, counter-clockwise from +x. */
  rotationDeg?: number;
  /** Turrets: lanes, ships held at berths, and moorings with the way from their airlock, that no shot may cross. */
  holdFire?: { lanes?: string[]; berths?: string[]; moorings?: string[] };
  /** Moorings: the airlock (berth of kind eva) people come and go by. */
  airlock?: string;
  /** Hold rings: the lane they belong to. */
  lane?: string;
}
/** A place in or on the rock of a station: where, how wide, and at what height (over the dock deck). */
export type StationRockSpot = [x: number, y: number, r: number, z: number];
/** A lamp that lights the stone round it: where, how high, its colour, and metres that it reaches. */
export type StationRockLamp = [
  x: number,
  y: number,
  z: number,
  color: "red" | "green" | "warm" | "cold",
  reachM: number,
];
/** The rock that a station was built into. Ships, people and shots meet its masses; the picture is made
 * from the same lines, so that nobody flies through stone or into nothing (`station-rock.ts`). */
export interface StationRock {
  seed: number;
  /** Where it is as high as ships and higher: convex, counter-clockwise, side by side or over each
   * other. A room under one keeps its roof free. */
  masses: { id: string; topM: number; outline: StationPoint[] }[];
  /** All other stone lies lower than ships hang: under this height, and so far round the masses. */
  foot: { topM: number; reachM: number };
  /** Stone that lies on roofs. */
  covers?: StationRockSpot[];
  /** Level ground, for what stands on it. */
  flats?: StationRockSpot[];
  /** Open pits: benches that wind down to the floor. */
  pits?: { at: StationPoint; r: number; topM: number; floorM: number }[];
  /** Cuts for ways and tunnels. The floor is level, or climbs from `z` at `a` to `end` at `b`. */
  cuts?: {
    a: StationPoint;
    b: StationPoint;
    halfM: number;
    z: number;
    end?: number;
  }[];
  /** Funnels where the ground fell in; the height is that of the bottom. */
  holes?: StationRockSpot[];
  /** Heaps of broken stone; the height is that of the top. */
  heaps?: StationRockSpot[];
  lamps?: StationRockLamp[];
}
/** In the text of a sign: the name of this one station, not of its plan. */
export const STATION_NAME = "{station}";
export interface StationPlan {
  /** Finish of the plant and lifting gear. Omitted on the original stations. */
  plantTechnology?: Technology;
  schema: "sidereal.station-plan.v1";
  id: string;
  revision: number;
  /** For developer-published revisions, the shipped authored revision this draft came from (fallback for services, cameras, furnishing). */
  baseRevision?: number;
  name: string;
  /** A player built it: plain walls outside, and the name that its owner gave it on the roof and
   * wherever a sign says `STATION_NAME`. */
  home?: true;
  /** The look of its screens and signs. A room or a device may differ. */
  screenTheme?: ScreenTheme;
  /** The look of its camera pictures, when it is not the one of its faction. */
  cameraLook?: CameraLook;
  status: string;
  districts: StationDistrict[];
  deckPitchM: number;
  clearHeightM: number;
  wings: StationWing[];
  joints: StationJoint[];
  rooms: StationRoom[];
  doors: StationDoor[];
  links: StationLink[];
  berths: StationBerth[];
  lanes: StationLane[];
  routes: StationRoute[];
  fixtures: StationFixture[];
  outside?: StationOutsideItem[];
  cargoBays?: StationCargoBay[];
  /** Raised walkways and cranes (#1823). */
  gantries?: Gantry[];
  cranes?: Crane[];
  /** The service "docking control": it flies a ship with a berth in, when its pilot asks. Read it
   * through `hasDockingControl`. */
  dockingControl?: boolean;
  /** Small parts on every plate of the roofs: for a small station, which is seen from near. */
  detailedOutside?: boolean;
  /** Nobody maintains it unless it breaks: about this often the light of the whole station sags for
   * some seconds and comes back room by room; see `@sidereal/sim/station-failing-power`. */
  failingPower?: { dipEveryS: number };
  rock?: StationRock;
  /** Who works and sits here, when it was changed in the game (#876); see `stationPeople`. */
  people?: StationPeople;
  /** Rooms whose furniture was changed in the game (#876), in place of what ships
   * with the plan; see `furnishOf` in `@sidereal/sim/station-structure`. */
  furnish?: Pick<
    StationFurnish,
    "rooms" | "blockers" | "hung" | "high" | "goods"
  >;
}

/** A layout, with the machines and consoles of its services standing in it. */
const withServices = (
  layout: StationPlan,
  services: StationServices,
): StationPlan => ({
  ...layout,
  fixtures: [...layout.fixtures, ...stationServiceFixtures(services)],
});
export const KEYSTONE_PLAN = withServices(
  keystone as unknown as StationPlan,
  KEYSTONE_SERVICES,
);
/** The small outpost at the wild gate: fuel, repairs and one trader. */
export const TUMBE_PLAN = withServices(
  tumbe as unknown as StationPlan,
  TUMBE_SERVICES,
);
/** An ore works in a small rock that was given up, and what free traders and
 * raiders made of it. */
export const NELCYNDA_V2 = withServices(
  { ...(nelcynda as unknown as StationPlan), people: NELCYNDA_PEOPLE_V2 },
  NELCYNDA_SERVICES_V2,
);
export const NELCYNDA_PLAN = withServices(
  extendOrePier(nelcynda as unknown as StationPlan),
  NELCYNDA_SERVICES,
);
/** Every station that ships with the game. */
export const STATION_PLANS: readonly StationPlan[] = [
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  NELCYNDA_PLAN,
];

/** What a pilot reads of a berth, the same at the helm, on the map and in the list. */
export const berthName = ({
  id,
  kind,
}: Pick<StationBerth, "id"> & Partial<Pick<StationBerth, "kind">>) =>
  `${kind === "pad" ? "Pad" : "Berth"} ${id}`;
/** The rooms that each ship has for itself, and the pad above each. */
export const stationHangars = (
  plan: Pick<StationPlan, "berths">,
): ReadonlyMap<string, StationBerth> =>
  new Map(
    plan.berths.flatMap((berth) =>
      berth.hangar ? [[berth.hangar, berth] as const] : [],
    ),
  );

/** The service belongs to the station. A plan published before it existed keeps what the plan that
 * ships with the game says; any other plan has it only when it says so. */
export const hasDockingControl = (
  plan: Pick<StationPlan, "id" | "dockingControl">,
): boolean =>
  plan.dockingControl ??
  ((plan.id === KEYSTONE_PLAN.id && !!KEYSTONE_PLAN.dockingControl) ||
    (plan.id === TUMBE_PLAN.id && !!TUMBE_PLAN.dockingControl));

/** Doors a person can walk through when they are open. */
export const stationDoorPassable = (kind: StationDoorKind) => kind !== "window";

/** Doors people see through while they are shut. */
export const stationDoorGlazed = (door: Pick<StationDoor, "kind" | "glazed">) =>
  door.kind === "glass" || door.kind === "window" || !!door.glazed;

const inside = ([x, y]: StationPoint, [x0, y0, x1, y1]: StationRect) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1;

/** The opening people use to step on or off a link at one of its stops. */
export function stationLinkOpening(
  link: StationLink,
  deck: number,
): { side: StationSide; a: StationPoint; b: StationPoint } | undefined {
  const stop = link.stops.find((s) => s.deck === deck);
  if (!stop) return;
  const [x0, y0, x1, y1] = link.rect;
  const edge = (side: StationSide, from = 0, to = Infinity) => {
    const vertical = side === "e" || side === "w";
    const [lo, hi] = vertical ? [y0, y1] : [x0, x1];
    const at = { n: y1, e: x1, s: y0, w: x0 }[side];
    const p = Math.max(lo, from),
      q = Math.min(hi, to);
    return {
      side,
      a: (vertical ? [at, p] : [p, at]) as StationPoint,
      b: (vertical ? [at, q] : [q, at]) as StationPoint,
    };
  };
  if (link.kind !== "stair") return stop.side && edge(stop.side);
  if (!link.up) return;
  const opposite = { n: "s", e: "w", s: "n", w: "e" } as const;
  if (deck === Math.min(...link.stops.map((s) => s.deck)))
    return edge(opposite[link.up]);
  const exit = link.exit ?? link.up,
    landing = link.landing ?? 0;
  if (exit === link.up) return edge(exit);
  const top = { n: y1, e: x1, s: y0, w: x0 }[link.up];
  return link.up === "n" || link.up === "e"
    ? edge(exit, top - landing, top)
    : edge(exit, top, top + landing);
}

export function stationRoomAt(
  plan: StationPlan,
  wing: string,
  deck: number,
  at: StationPoint,
) {
  return plan.rooms.find(
    (room) =>
      room.wing === wing &&
      room.deck === deck &&
      room.kind !== "void" &&
      inside(at, room.rect),
  );
}

/** Metres of a stair that climb; the rest is its flat landing. */
export function stationStairRun(link: StationLink) {
  const [x0, y0, x1, y1] = link.rect;
  return (
    (link.up === "e" || link.up === "w" ? x1 - x0 : y1 - y0) -
    (link.landing ?? 0)
  );
}

/** The first metre outside an opening is floor of the room the stop names. */
function stationOpeningClear(
  plan: StationPlan,
  link: StationLink,
  stop: StationLink["stops"][number],
  open: NonNullable<ReturnType<typeof stationLinkOpening>>,
) {
  const room = plan.rooms.find(({ id }) => id === stop.room);
  if (!room) return false;
  const [nx, ny] = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] }[open.side];
  const length = Math.hypot(open.b[0] - open.a[0], open.b[1] - open.a[1]);
  for (let along = 0.5; along < length; along++) {
    const t = along / length;
    const at: StationPoint = [
      open.a[0] + (open.b[0] - open.a[0]) * t + nx! / 2,
      open.a[1] + (open.b[1] - open.a[1]) * t + ny! / 2,
    ];
    if (
      !inside(at, room.rect) ||
      plan.rooms.some(
        (r) =>
          r.kind === "void" &&
          r.wing === link.wing &&
          r.deck === stop.deck &&
          inside(at, r.rect),
      ) ||
      plan.links.some(
        (other) =>
          other !== link &&
          other.wing === link.wing &&
          other.stops.some(({ deck }) => deck === stop.deck) &&
          inside(at, other.rect),
      )
    )
      return false;
  }
  return true;
}

/** Everything wrong with a plan, in words. Empty means it can be built. */
export function stationPlanErrors(plan: StationPlan): string[] {
  const errors: string[] = [];
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  for (const [name, list] of Object.entries({
    room: plan.rooms,
    door: plan.doors,
    link: plan.links,
    berth: plan.berths,
    fixture: plan.fixtures,
    outside: plan.outside ?? [],
    "cargo bay": plan.cargoBays ?? [],
    gantry: plan.gantries ?? [],
    crane: plan.cranes ?? [],
    emitter: (plan.cargoBays ?? []).flatMap(({ emitters }) => emitters),
  }))
    if (new Set(list.map(({ id }) => id)).size !== list.length)
      errors.push(`duplicate ${name} id`);
  const within = ([x0, y0, x1, y1]: StationRect, roomId: string) => {
    const r = rooms.get(roomId)?.rect;
    return !!r && x0 >= r[0] && y0 >= r[1] && x1 <= r[2] && y1 <= r[3];
  };
  for (const { id, room, floors, stairs, cabins = [] } of plan.gantries ?? []) {
    const boxes = [
      ...floors,
      ...stairs.map(({ rect }) => rect),
      ...cabins.map(({ at: [x, y] }): StationRect => [x, y, x + 3, y + 3]),
    ];
    if (boxes.some((box) => box.some((v) => !Number.isInteger(v))))
      errors.push(`${id} is off the 1 m grid`);
    if (boxes.some((box) => !within(box, room)))
      errors.push(`${id} leaves its room`);
    if (!stairs.length) errors.push(`nobody gets up to ${id}`);
  }
  for (const { id, room, kind, field, at } of plan.cranes ?? []) {
    const box: StationRect | undefined =
      kind === "bridge" || kind === "dock"
        ? field
        : at && [at[0], at[1], at[0], at[1]];
    if (!box) errors.push(`${id} has no place`);
    // The rails of a dock crane run along the quay, its boom over the ship.
    else if (!within(box, room)) errors.push(`${id} leaves its room`);
  }
  const solid = plan.rooms.filter(({ kind }) => kind !== "void");
  solid.forEach((a, i) => {
    if (a.rect.some((v) => !Number.isInteger(v)))
      errors.push(`${a.id} is off the 1 m grid`);
    for (const b of solid.slice(i + 1))
      if (
        a.wing === b.wing &&
        a.deck === b.deck &&
        Math.min(a.rect[2], b.rect[2]) > Math.max(a.rect[0], b.rect[0]) &&
        Math.min(a.rect[3], b.rect[3]) > Math.max(a.rect[1], b.rect[1])
      )
        errors.push(`${a.id} overlaps ${b.id}`);
  });
  for (const room of plan.rooms) {
    const [x0, y0, x1, y1] = room.rect;
    if (
      room.roof === "glass" &&
      plan.rooms.some(
        ({ wing, deck, rect: r }) =>
          wing === room.wing &&
          deck === room.deck + 1 &&
          Math.min(r[2], x1) > Math.max(r[0], x0) &&
          Math.min(r[3], y1) > Math.max(r[1], y0),
      )
    )
      errors.push(`${room.id} has a glass roof under another room`);
    for (const { side, from, to } of room.outer ?? []) {
      const along = side === "n" || side === "s" ? 0 : 1,
        start = from ?? room.rect[along],
        end = to ?? room.rect[along + 2]!;
      let outside =
        end > start &&
        start >= room.rect[along] &&
        end <= room.rect[along + 2]!;
      for (let u = start + 0.5; outside && u < end; u++)
        outside = !stationRoomAt(
          plan,
          room.wing,
          room.deck,
          {
            n: [u, y1 + 0.5],
            s: [u, y0 - 0.5],
            e: [x1 + 0.5, u],
            w: [x0 - 0.5, u],
          }[side] as StationPoint,
        );
      if (!outside)
        errors.push(`${room.id} has glass on side ${side} without space there`);
    }
  }
  const next = new Map<string, Set<string>>();
  const join = (a: string, b: string) => {
    next.set(a, (next.get(a) ?? new Set()).add(b));
    next.set(b, (next.get(b) ?? new Set()).add(a));
  };
  for (const door of plan.doors) {
    const a = rooms.get(door.a),
      b = rooms.get(door.b);
    if (!a || !b || a.deck !== door.deck || b.deck !== door.deck) {
      errors.push(`${door.id} joins rooms that are not on its deck`);
      continue;
    }
    // along: index of the axis the opening runs on; across: the wall position.
    const along = door.axis === "x" ? 0 : 1,
      across = 1 - along,
      wall = door.at[across],
      half = door.width / 2;
    const shared =
      (a.rect[across + 2] === wall && b.rect[across] === wall) ||
      (b.rect[across + 2] === wall && a.rect[across] === wall);
    if (
      !shared ||
      door.at[along] - half < Math.max(a.rect[along], b.rect[along]) ||
      door.at[along] + half > Math.min(a.rect[along + 2], b.rect[along + 2])
    )
      errors.push(`${door.id} is not on the wall its rooms share`);
    if (stationDoorPassable(door.kind)) join(door.a, door.b);
  }
  for (const joint of plan.joints) {
    if (rooms.has(joint.a.room) && rooms.has(joint.b.room))
      join(joint.a.room, joint.b.room);
    else errors.push(`${joint.id} joins a missing room`);
  }
  for (const link of plan.links) {
    link.stops.forEach((stop, i) => {
      if (rooms.get(stop.room)?.deck !== stop.deck)
        errors.push(
          `${link.id} stops at a room that is not on deck ${stop.deck}`,
        );
      if (i && link.kind !== "hoist") join(link.stops[i - 1]!.room, stop.room);
      const open = stationLinkOpening(link, stop.deck);
      if (!open || Math.hypot(open.a[0] - open.b[0], open.a[1] - open.b[1]) < 1)
        errors.push(`${link.id} has no way on or off at deck ${stop.deck}`);
      else if (!stationOpeningClear(plan, link, stop, open))
        errors.push(`${link.id} opens onto no floor at deck ${stop.deck}`);
    });
    if (link.kind === "stair" && link.up) {
      const run = stationStairRun(link),
        rise =
          plan.deckPitchM *
          Math.abs(link.stops.at(-1)!.deck - link.stops[0]!.deck);
      if (link.stops.length !== 2 || !(run > 0) || rise / run > 0.75)
        errors.push(`${link.id} is too steep to walk`);
    }
  }
  for (const item of [...plan.fixtures, ...plan.berths])
    if (!rooms.has(item.room)) errors.push(`${item.id} is in a missing room`);
  for (const berth of plan.berths) {
    if (berth.kind !== "pad") continue;
    const bay = rooms.get(berth.room),
      hangar = rooms.get(berth.hangar ?? "");
    if (!bay || !hangar) {
      errors.push(`${berth.id} has no hangar`);
      continue;
    }
    join(bay.id, hangar.id);
    if (
      hangar.wing !== bay.wing ||
      hangar.deck + hangar.storeys !== bay.deck ||
      !inside([bay.rect[0], bay.rect[1]], hangar.rect) ||
      !inside([bay.rect[2], bay.rect[3]], hangar.rect)
    )
      errors.push(`${berth.id} is not right above ${hangar.id}`);
    const size = landingPadSize(berth.maxClass);
    if (!size) {
      errors.push(`${berth.id} is for ships that dock at collars only`);
      continue;
    }
    const least = (
      room: StationRoom,
      [long, wide]: readonly [number, number],
      storeys: number,
    ) => {
      const [x0, y0, x1, y1] = room.rect,
        east = Math.abs(berth.normal[0]) > 0.5,
        [l, w] = east ? [x1 - x0, y1 - y0] : [y1 - y0, x1 - x0];
      if (l < long || w < wide || room.storeys < storeys)
        errors.push(
          `${room.id} is too small for ships of size ${berth.maxClass}`,
        );
    };
    least(bay, size.bayM, LANDING_PAD.bayStoreys);
    least(hangar, size.hangarM, LANDING_PAD.hangarStoreys);
  }
  for (const fixture of plan.fixtures) {
    const room = rooms.get(fixture.room);
    if (room && !inside(fixture.at, room.rect))
      errors.push(`${fixture.id} is outside ${room.id}`);
  }
  for (const { id, holdFire } of plan.outside ?? [])
    for (const [known, asked] of [
      [plan.lanes, holdFire?.lanes ?? []],
      [plan.berths, holdFire?.berths ?? []],
      [
        plan.outside!.filter(({ kind }) => kind === "mooring"),
        holdFire?.moorings ?? [],
      ],
    ] as const)
      for (const other of asked)
        if (!known.some((k) => k.id === other))
          errors.push(`${id} holds fire for unknown ${other}`);
  for (const { id, lane } of plan.outside ?? [])
    if (lane && !plan.lanes.some((l) => l.id === lane))
      errors.push(`${id} belongs to a missing lane`);
  for (const { id, kind, airlock } of plan.outside ?? [])
    if (
      kind === "mooring" &&
      !plan.berths.some((b) => b.id === airlock && b.kind === "eva")
    )
      errors.push(`${id} has no airlock`);
  for (const bay of plan.cargoBays ?? []) {
    const berth = plan.berths.find(({ id }) => id === bay.berth),
      room = berth && rooms.get(berth.room),
      store = rooms.get(bay.store.room);
    if (berth?.kind !== "cargo" || !room || !store) {
      errors.push(`${bay.id} is not at a cargo berth`);
      continue;
    }
    const within = (r: StationRect, of: StationRoom) =>
      inside([r[0], r[1]], of.rect) && inside([r[2], r[3]], of.rect);
    if (!within(bay.landing, room))
      errors.push(`${bay.id} has its landing zone outside ${room.id}`);
    if (!within(bay.store.rect, store))
      errors.push(`${bay.id} has its store outside ${store.id}`);
    for (const { id, at } of bay.emitters)
      if (!inside(at, room.rect)) errors.push(`${id} is outside ${room.id}`);
    for (const id of bay.lifts) {
      const lift = plan.links.find((link) => link.id === id);
      if (!lift?.stops.some((stop) => stop.room === room.id))
        errors.push(`${bay.id} uses ${id}, which does not stop there`);
      else if (
        Math.min(lift.rect[2], bay.landing[2]) >
          Math.max(lift.rect[0], bay.landing[0]) &&
        Math.min(lift.rect[3], bay.landing[3]) >
          Math.max(lift.rect[1], bay.landing[1])
      )
        errors.push(`${bay.id} lands crates on ${id}`);
    }
  }
  const seen = new Set<string>(),
    queue = [plan.berths[0]?.room].filter((id): id is string => !!id);
  for (let id = queue.pop(); id; id = queue.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(next.get(id) ?? []));
  }
  for (const { id, outline } of plan.rock?.masses ?? [])
    if (
      outline.some(([x, y], i) => {
        const [ax, ay] = outline[(i + 1) % outline.length]!,
          [bx, by] = outline[(i + 2) % outline.length]!;
        return (ax - x) * (by - ay) - (ay - y) * (bx - ax) <= 0;
      })
    )
      errors.push(`the rock ${id} is not convex and counter-clockwise`);
  // Without any berth nobody goes in: only its outside is there, like a jump gate's.
  for (const { id } of plan.berths.length ? solid : [])
    if (!seen.has(id)) errors.push(`${id} cannot be reached from a berth`);
  return errors;
}

/** The inside of a door, and whether it is shut to visitors. Whoever is inside may always come out.
 * The one rule for the doors themselves and for the ways out of a station. */
export function stationDoorSides(
  door: Pick<StationDoor, "a" | "b" | "kind">,
  a: StationRoom,
  b: StationRoom,
): { inner: string; staffOnly: boolean } {
  // The staff side is the inside; between equals it is room b.
  const room =
    a.area === "restricted" ||
    (b.area !== "restricted" && a.access === "staff" && b.access !== "staff")
      ? a
      : b;
  return {
    inner: room.id,
    staffOnly: room.area
      ? room.area === "restricted"
      : door.kind === "staff" || room.access === "staff",
  };
}
