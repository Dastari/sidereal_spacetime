/**
 * Authoring helpers for developer prefab ships. They only produce plain grammar data
 * (the same `ShipPrefabDocumentV1` the Shipyard edits), so everything built here can be
 * opened, edited and republished in the Shipyard.
 */
import type {
  LogicFacing,
  PrefabLogic,
  PrefabLogicDevice,
  PrefabLogicLink,
} from "../ship-logic";
import { AIRLOCK_INNER_STATE_PORTS } from "../ship-logic";
import {
  G,
  insidePolygon,
  placedTilePolygon,
  type EdgeTypeId,
  type FaceNormal,
  type HeightClassId,
  type MountSizeId,
  type MountTileKind,
  type Pt,
  type QuarterTurn,
  type RoomTypeId,
  type ShapeTileId,
  type ShapeTilePlacement,
  ccw,
} from "../construction-grammar";
import {
  COMMAND_POST,
  SHIP_PREFAB_SCHEMA,
  type PrefabEdge,
  type PrefabFixture,
  type PrefabFixtureDesign,
  type PrefabMount,
  type PrefabMountTile,
  type PrefabRoom,
  type PrefabSkylight,
  type PrefabVolume,
  type ShipPrefabDocumentV1,
} from "../ship-prefab";

const k = (p: Pt) =>
  `${Math.round(p[0] * 1e6) / 1e6},${Math.round(p[1] * 1e6) / 1e6}`;

/** Find the shape tile orientation whose placed polygon equals `poly` (vertex sets). */
export function matchTile(
  shape: ShapeTileId,
  poly: readonly Pt[],
): ShapeTilePlacement {
  const want = new Set(poly.map(k));
  const x = Math.floor(Math.min(...poly.map((p) => p[0])) + 1e-9);
  const y = Math.floor(Math.min(...poly.map((p) => p[1])) + 1e-9);
  for (const reflected of [false, true])
    for (const rot of [0, 1, 2, 3] as QuarterTurn[]) {
      const t: ShapeTilePlacement = { x, y, shape, rot, reflected };
      const got = placedTilePolygon(t);
      if (got.length === want.size && got.every((p) => want.has(k(p))))
        return t;
    }
  throw Error(`No ${shape} orientation matches ${JSON.stringify(poly)}`);
}

/**
 * Tiles for a lattice polygon whose edges are axis-aligned or 1:1..1:4 slopes: slope tiles
 * along each diagonal edge (on the inside), squares for every other covered cell.
 * `skip(x, y)` leaves cells empty (e.g. for arc tiles placed separately).
 */
export function polygonTiles(
  polyIn: readonly Pt[],
  skip: (x: number, y: number) => boolean = () => false,
): ShapeTilePlacement[] {
  const poly = ccw(polyIn);
  const tiles: ShapeTilePlacement[] = [];
  const claimed = new Set<string>();
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    if (dx === 0 || dy === 0) continue;
    const shallow = Math.abs(dx) >= Math.abs(dy);
    const ratio = shallow ? Math.abs(dx / dy) : Math.abs(dy / dx);
    if (!Number.isInteger(ratio) || ratio < 1 || ratio > 4)
      throw Error(`Edge ${k(p)} -> ${k(q)} is not a 1:1..1:4 slope`);
    const steps = shallow ? Math.abs(dy) : Math.abs(dx);
    const sx = dx / steps;
    const sy = dy / steps;
    for (let s = 0; s < steps; s++) {
      const a: Pt = [p[0] + sx * s, p[1] + sy * s];
      const b: Pt = [a[0] + sx, a[1] + sy];
      const c1: Pt = [a[0], b[1]];
      const c2: Pt = [b[0], a[1]];
      const cross = (c: Pt) =>
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const c = cross(c1) > 0 ? c1 : c2;
      const shape = `slope${ratio}` as ShapeTileId;
      const t = matchTile(shape, [a, b, c]);
      if (skip(t.x, t.y)) continue;
      tiles.push(t);
      const [w, h] = G.shapeTiles[shape].size;
      const [tw, th] = t.rot % 2 ? [h, w] : [w, h];
      for (let x = t.x; x < t.x + tw; x++)
        for (let yy = t.y; yy < t.y + th; yy++) claimed.add(`${x},${yy}`);
    }
  }
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x++)
    for (
      let y = Math.floor(Math.min(...ys));
      y < Math.ceil(Math.max(...ys));
      y++
    ) {
      if (claimed.has(`${x},${y}`) || skip(x, y)) continue;
      if (insidePolygon(poly, x + 0.5, y + 0.5))
        tiles.push({ x, y, shape: "square", rot: 0, reflected: false });
    }
  return tiles;
}

export type Corner = "ne" | "nw" | "se" | "sw";
/** A convex or concave quarter-arc tile rounding the given corner of an r x r box at (x, y). */
export function arcTile(
  x: number,
  y: number,
  r: 1 | 2 | 3 | 4,
  corner: Corner,
  concave = false,
): ShapeTilePlacement {
  const rot = ({ ne: 0, nw: 1, sw: 2, se: 3 } as const)[corner];
  const shape = `arc${r}${concave ? "c" : ""}` as ShapeTileId;
  if (!(shape in G.shapeTiles)) throw Error(`No ${shape} tile`);
  return {
    x,
    y,
    shape,
    rot: (concave ? (rot + 2) % 4 : rot) as QuarterTurn,
    reflected: false,
  };
}

export function rectTiles(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): ShapeTilePlacement[] {
  const out: ShapeTilePlacement[] = [];
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++)
      out.push({ x, y, shape: "square", rot: 0, reflected: false });
  return out;
}

/** Mirror tiles across the horizontal line y = axis (port/starboard symmetry). */
export function mirrorTilesY(
  tiles: readonly ShapeTilePlacement[],
  axis: number,
): ShapeTilePlacement[] {
  return tiles.map((t) =>
    matchTile(
      t.shape,
      placedTilePolygon(t).map(([x, y]) => [x, 2 * axis - y] as Pt),
    ),
  );
}

export function volume(
  id: string,
  kind: "hull" | "plate",
  height: HeightClassId,
  tiles: ShapeTilePlacement[],
  extra: Partial<Pick<PrefabVolume, "spine" | "logo" | "faceStyle">> = {},
): PrefabVolume {
  return { id, kind, height, deck: 0, tiles, ...extra };
}

export const room = (
  id: string,
  label: string,
  type: RoomTypeId,
  rect: [number, number, number, number],
): PrefabRoom => ({ id, label, type, deck: 0, rect });
/** Rooms whose furniture the plan places itself, with what sets each of them apart. */
export function furnished(
  rooms: readonly PrefabRoom[],
  finishes: Record<string, NonNullable<PrefabRoom["finish"]>>,
): PrefabRoom[] {
  for (const id of Object.keys(finishes))
    if (!rooms.some((r) => r.id === id)) throw new Error(`No room ${id}`);
  return rooms.map((r) => ({
    ...r,
    placedOnly: true as const,
    ...(finishes[r.id] && { finish: finishes[r.id] }),
  }));
}
export const door = (
  id: string,
  a: [number, number],
  b: [number, number],
  type: EdgeTypeId = "door.standard",
): PrefabEdge => ({ id, deck: 0, a, b, type });
export const edge = (
  id: string,
  a: [number, number],
  b: [number, number],
  type: EdgeTypeId,
): PrefabEdge => ({ id, deck: 0, a, b, type });
export const top = (
  id: string,
  component: string,
  at: [number, number],
): PrefabMount => ({ id, component, attach: "top", at });
export const face = (
  id: string,
  component: string,
  normal: FaceNormal,
  at: [number, number],
  z?: number,
): PrefabMount =>
  z === undefined
    ? { id, component, attach: "face", at, normal }
    : { id, component, attach: "face", at, normal, z };
/** A pair of front lights: where the port one and the starboard one stand on the sides of the hull. `more`
 * tells a second pair from the first. */
export const frontLights = (
  size: "sm" | "md",
  port: [number, number],
  starboard: [number, number],
  more = "",
): PrefabMount[] => [
  face(`front-light-p${more}`, `front-light.${size}`, "port", port),
  face(`front-light-s${more}`, `front-light.${size}`, "starboard", starboard),
];
/** The same on the roof, where the sides are taken by thrusters, the airlock and its button. */
export const roofFrontLights = (
  size: "sm" | "md",
  port: [number, number],
  starboard: [number, number],
): PrefabMount[] => [
  top("front-light-p", `front-light.${size}`, port),
  top("front-light-s", `front-light.${size}`, starboard),
];
/** The spot light on the roof, all round free to turn. */
export const spotLight = (
  size: "sm" | "md",
  at: [number, number],
): PrefabMount => top("spot-light", `spot-light.${size}`, at);
export const opening = (
  id: string,
  component: string,
  normal: FaceNormal,
  at: [number, number],
): PrefabMount => ({ id, component, attach: "edge", at, normal });
export const module = (
  id: string,
  component: string,
  at: [number, number],
  facing: FaceNormal = "fore",
): PrefabMount => ({ id, component, attach: "interior", at, normal: facing });
export const skylight = (
  id: string,
  at: [number, number],
  size: [number, number],
): PrefabSkylight => ({ id, at, size });

/** A hand-placed storage deck object (min corner `at`, opening to `facing`). */
export const fixture = (
  id: string,
  design: PrefabFixtureDesign,
  at: [number, number],
  facing: FaceNormal,
): PrefabFixture => ({ id, design, at, facing });
/**
 * The command post of a bridge: a half ring of screens round the pilot chair, open to the stern.
 * `at` is the place of the helm console, which is the middle of the curved desk.
 */
export const commandPost = ([x, y]: [number, number]): PrefabFixture[] => [
  fixture("post-front", COMMAND_POST, [x, y - 1], "aft"),
  fixture("post-s", "cabin.command.side", [x - 1.25, y - 1], "port"),
  fixture("post-p", "cabin.command.side", [x - 1.25, y + 1.5], "starboard"),
];

/** A roof mount tile with its linked items (1, 2 or 4 identical weapons or sensors). */
export interface ArmedTile {
  tile: PrefabMountTile;
  mounts: PrefabMount[];
}
/**
 * Roof mount tile carrying `count` linked `component`s. Mount ids: the tile id for a single item,
 * `<id>-a`, `<id>-b`, ... for dual and quad configurations.
 */
export function armed(
  id: string,
  kind: MountTileKind,
  size: MountSizeId,
  at: [number, number],
  facing: FaceNormal,
  component: string,
  count: 1 | 2 | 4 = 1,
): ArmedTile {
  return {
    tile: { id, kind, size, at, facing },
    mounts: Array.from({ length: count }, (_, i) => ({
      id: count === 1 ? id : `${id}-${"abcd"[i]}`,
      component,
      attach: "top" as const,
      at,
      tile: id,
    })),
  };
}

export function prefab(
  d: Omit<
    ShipPrefabDocumentV1,
    "schema" | "revision" | "decks" | "edges" | "skylights" | "mountTiles"
  > &
    Partial<Pick<ShipPrefabDocumentV1, "revision" | "edges" | "skylights">> & {
      /**
       * Roof mount tiles and their weapons/sensors. Present (even empty) = the 2026-09-29 mount
       * rules apply; omit only to rebuild a legacy document.
       */
      armed?: ArmedTile[];
    },
): ShipPrefabDocumentV1 {
  const { armed: tiles, ...rest } = d;
  return {
    schema: SHIP_PREFAB_SCHEMA,
    revision: 1,
    decks: [{ index: 0, name: "Main deck" }],
    edges: [],
    skylights: [],
    ...rest,
    ...(tiles
      ? {
          mounts: [...rest.mounts, ...tiles.flatMap((t) => t.mounts)],
          mountTiles: tiles.map((t) => t.tile),
        }
      : {}),
  };
}

// ------------------------------------------------------------------ ship logic (wiki Systems/Ship Logic)

/** A wall button on a wall line (0.25 m grid), facing the side it is pressed from. */
export const button = (
  id: string,
  at: [number, number],
  normal: LogicFacing,
): PrefabLogicDevice => ({ id, kind: "button", at, normal });
/** A door actuator on the door edge or edge mount `door`. */
export const doorActuator = (id: string, door: string): PrefabLogicDevice => ({
  id,
  kind: "door",
  door,
});
/** An airlock controller (one pressurise/depressurise stage = `cycleS`). */
export const airlockController = (
  id: string,
  cycleS?: number,
): PrefabLogicDevice => ({
  id,
  kind: "airlock-controller",
  ...(cycleS === undefined ? {} : { cycleS }),
});
/** A wire `"device.port"` -> `"device.port"`; its id is derived from both ends. */
export function wire(from: string, to: string): PrefabLogicLink {
  const split = (s: string) => {
    const i = s.lastIndexOf(".");
    return { device: s.slice(0, i), port: s.slice(i + 1) };
  };
  const f = split(from),
    t = split(to);
  return {
    id: `w.${f.device}.${f.port}.${t.device}.${t.port}`
      .toLowerCase()
      .replace(/_/g, "-"),
    from: f,
    to: t,
  };
}
/**
 * The standard airlock wiring: controller `ctl` drives door actuators `inner`/`outer` and reads
 * their states; each button pulses the controller input it names; the controller's light drives
 * every button's status light.
 */
export function airlockLogic(
  ctl: string,
  inner: string | readonly string[],
  outer: string,
  buttons: readonly [
    PrefabLogicDevice,
    "cycle" | "open_inner" | "open_outer",
  ][],
): PrefabLogicLink[] {
  const inners = typeof inner === "string" ? [inner] : inner;
  return [
    ...inners.map((door) => wire(`${ctl}.inner`, `${door}.command`)),
    wire(`${ctl}.outer`, `${outer}.command`),
    ...inners.map((door, i) =>
      wire(`${door}.state`, `${ctl}.${AIRLOCK_INNER_STATE_PORTS[i]}`),
    ),
    wire(`${outer}.state`, `${ctl}.outer_state`),
    ...buttons.flatMap(([b, input]) => [
      wire(`${b.id}.pressed`, `${ctl}.${input}`),
      wire(`${ctl}.light`, `${b.id}.light`),
    ]),
  ];
}

const MAX_LINK_ID = 60;

/** One lock: a controller, its two doors, and a button inside, on the hull and on the inner side. */
export interface LockControls {
  /** The door edges inwards (a hold has several) and the opening in the hull. */
  inner: string | readonly string[];
  outer: string;
  /** Side of the ship the opening is in. */
  normal: LogicFacing;
  /** On the hull wall: pressed from inside the lock and, on its other face, from outside. */
  hullButton: [number, number];
  /** On the inner wall, pressed from the rest of the ship. */
  hallButton: [number, number];
  hallNormal: LogicFacing;
  /** Its own button on an inner wall: where the hull wall is full, or where whoever presses would
   * stand in a door. */
  lockButton?: [number, number, LogicFacing];
  /** On the inner wall of a second room behind the lock. */
  secondHallButton?: [number, number, LogicFacing];
}
const OPPOSITE: Record<LogicFacing, LogicFacing> = {
  port: "starboard",
  starboard: "port",
  fore: "aft",
  aft: "fore",
};
export function lockControls(
  id: string,
  lock: LockControls,
): { devices: PrefabLogicDevice[]; links: PrefabLogicLink[] } {
  const [ix, iy, facing] = lock.lockButton ?? [
    ...lock.hullButton,
    OPPOSITE[lock.normal],
  ];
  const second = lock.secondHallButton;
  const inside = button(`${id}-inside`, [ix, iy], facing),
    outside = button(`${id}-outside`, lock.hullButton, lock.normal),
    halls = [
      button(`${id}-hall`, lock.hallButton, lock.hallNormal),
      ...(second
        ? [button(`${id}-hall-2`, [second[0], second[1]], second[2])]
        : []),
    ],
    inner = (typeof lock.inner === "string" ? [lock.inner] : lock.inner).map(
      (door, i) =>
        doorActuator(`${id}-inner-actuator${i ? `-${i + 1}` : ""}`, door),
    );
  return {
    devices: [
      airlockController(`${id}-controller`, 3),
      ...inner,
      doorActuator(`${id}-outer-actuator`, lock.outer),
      inside,
      outside,
      ...halls,
    ],
    links: airlockLogic(
      `${id}-controller`,
      inner.map((d) => d.id),
      `${id}-outer-actuator`,
      [
        [inside, "cycle"],
        [outside, "cycle"],
        ...halls.map((hall): [PrefabLogicDevice, "open_inner"] => [
          hall,
          "open_inner",
        ]),
      ],
    ).map((link) => ({ ...link, id: link.id.slice(0, MAX_LINK_ID) })),
  };
}
/** The logic of a ship from its locks. */
export function lockLogic(locks: Record<string, LockControls>): PrefabLogic {
  const sets = Object.entries(locks).map(([id, lock]) =>
    lockControls(id, lock),
  );
  return {
    devices: sets.flatMap(({ devices }) => devices),
    links: sets.flatMap(({ links }) => links),
  };
}
