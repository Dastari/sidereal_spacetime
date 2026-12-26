/**
 * Predefined stamped rooms for the player Ship Builder (#940, owner decision 2026-10-11).
 *
 * Every room here comes from the approved ship plans (`SHIP_PLANS`) and the wiki room catalogue
 * (`Ships/Catalogue/Rooms`), using only existing room types and existing furniture/part models
 * (no new art, no invented names). Rooms lock onto whole 1 m hull tiles, carry fixed furniture
 * layouts with door clearance along their open sides, and receive automatic doors where they
 * meet neighbouring rooms.
 */
import type {
  EdgeTypeId,
  FaceNormal,
  RoomTypeId,
} from "./construction-grammar";
import type { Bill } from "./industry-core";
import { addBill, partMaterials, STRUCTURE_MATERIALS } from "./ship-materials";
import {
  fixtureDesignTexels,
  fixtureSize,
  placeMount,
  type PrefabComponentCatalog,
  type PrefabFixture,
  type PrefabFixtureDesign,
  type PrefabMount,
  type PrefabRoom,
  type RoomFinish,
} from "./ship-prefab";
import { bridgeStamp } from "./ship-starts";

export interface RoomStampFixture {
  readonly suffix: string;
  readonly design: PrefabFixtureDesign;
  /** Low-corner [x, y] in metres within [0..size[0], 0..size[1]] in unrotated ("fore") orientation. */
  readonly at: readonly [number, number];
  readonly facing: FaceNormal;
}

export interface RoomStampMount {
  readonly suffix: string;
  readonly component: string;
  /** Low-corner [x, y] in whole metres within [0..size[0], 0..size[1]] in unrotated ("fore") orientation. */
  readonly at: readonly [number, number];
  readonly facing: FaceNormal;
}

export interface ShipRoomStamp {
  readonly id: string;
  /** Plain name matching approved ship plans and the wiki room catalogue. */
  readonly name: string;
  /** Uppercase room label on the deck plan. */
  readonly label: string;
  readonly type: RoomTypeId;
  /** Width × depth in whole 1 m tiles [widthX, depthY] when unrotated ("fore"). */
  readonly size: readonly [number, number];
  readonly finish?: Partial<RoomFinish>;
  readonly fixtures: readonly RoomStampFixture[];
  readonly mounts: readonly RoomStampMount[];
  /** The bridge of one hull (`ship-starts.ts`): it fills the bow and stands nowhere else. */
  readonly bow?: {
    readonly hull: string;
    /** Low corner on the plan of that hull. */
    readonly at: readonly [number, number];
    /** Windows along the outline of the hull, from the low corner. */
    readonly glass: readonly {
      readonly type: EdgeTypeId;
      readonly a: readonly [number, number];
      readonly b: readonly [number, number];
    }[];
  };
  /** An airlock: its low side (y = 0, unrotated) is a side of the hull and holds the door to the
   * outside; the door to the ship is in another wall, where it meets a room. */
  readonly lock?: {
    readonly outer: string;
    /** Middle of the outer door, and of the button beside it, along that side. */
    readonly outerAt: number;
    readonly buttonAt: number;
  };
}

const LOCKER: PrefabFixtureDesign = "shipyard.equipment.wall-locker";
const MED_BED: PrefabFixtureDesign = "shipyard.equipment.medical-bed";
const WORKBENCH: PrefabFixtureDesign = "pale-studless.console.standard";

export const SHIP_ROOM_STAMPS: readonly ShipRoomStamp[] = [
  {
    id: "room.corridor.2x2",
    name: "Corridor S",
    label: "CORRIDOR",
    type: "corridor",
    size: [2, 2],
    fixtures: [],
    mounts: [],
  },
  {
    id: "room.corridor.3x2",
    name: "Corridor",
    label: "CORRIDOR",
    type: "corridor",
    size: [3, 2],
    fixtures: [],
    mounts: [],
  },
  {
    id: "room.washroom.2x3",
    name: "Washroom",
    label: "WASHROOM",
    type: "corridor",
    size: [2, 3],
    finish: { use: "washroom" },
    fixtures: [
      {
        suffix: "shower",
        design: "cabin.shower",
        at: [0.95, 1.95],
        facing: "starboard",
      },
      {
        suffix: "toilet",
        design: "cabin.toilet",
        at: [0.2, 2.05],
        facing: "starboard",
      },
      {
        suffix: "basin",
        design: "cabin.basin",
        at: [1.3, 0.95],
        facing: "aft",
      },
    ],
    mounts: [],
  },
  {
    id: "room.cabin.s",
    name: "Cabin",
    label: "CABIN",
    type: "quarters",
    size: [3, 3],
    fixtures: [
      {
        suffix: "bed",
        design: "cabin.bed",
        at: [0.2, 1.85],
        facing: "fore",
      },
      {
        suffix: "locker",
        design: LOCKER,
        at: [2.3, 2.0],
        facing: "aft",
      },
      {
        suffix: "table",
        design: "cabin.table.wall",
        at: [2.1, 1.05],
        facing: "aft",
      },
    ],
    mounts: [],
  },
  {
    id: "room.quarters.m",
    name: "Crew cabin",
    label: "CREW CABIN",
    type: "quarters",
    size: [4, 4],
    finish: { tone: "secondary" },
    fixtures: [
      {
        suffix: "locker-a",
        design: LOCKER,
        at: [0.2, 1.1],
        facing: "fore",
      },
      {
        suffix: "locker-b",
        design: LOCKER,
        at: [3.3, 1.1],
        facing: "aft",
      },
    ],
    mounts: [
      {
        suffix: "bunk-a",
        component: "crew-bunk.sm",
        at: [0, 3],
        facing: "starboard",
      },
      {
        suffix: "bunk-b",
        component: "crew-bunk.sm",
        at: [2, 3],
        facing: "starboard",
      },
    ],
  },
  {
    id: "room.galley.s",
    name: "Galley",
    label: "GALLEY",
    type: "galley",
    size: [3, 3],
    fixtures: [
      {
        suffix: "sink",
        design: "cabin.sink",
        at: [0.2, 2.15],
        facing: "starboard",
      },
      {
        suffix: "stove",
        design: "cabin.stove",
        at: [1.25, 2.15],
        facing: "starboard",
      },
      {
        suffix: "cold-store",
        design: "cabin.cold-store",
        at: [2.3, 2.15],
        facing: "starboard",
      },
    ],
    mounts: [],
  },
  {
    id: "room.lounge.s",
    name: "Lounge",
    label: "LOUNGE",
    type: "lounge",
    size: [3, 4],
    fixtures: [
      {
        suffix: "sofa",
        design: "cabin.sofa.2",
        at: [0.5, 2.95],
        facing: "starboard",
      },
      {
        suffix: "table",
        design: "cabin.low-table.1",
        at: [1.0, 1.8],
        facing: "starboard",
      },
    ],
    mounts: [],
  },
  {
    id: "room.medbay.s",
    name: "Sickbay",
    label: "SICKBAY",
    type: "medbay",
    size: [3, 3],
    fixtures: [
      {
        suffix: "medbed",
        design: MED_BED,
        at: [0.25, 1.75],
        facing: "starboard",
      },
      {
        suffix: "basin",
        design: "cabin.basin",
        at: [2.3, 1.75],
        facing: "aft",
      },
    ],
    mounts: [],
  },
  {
    id: "room.cargo.s",
    name: "Cargo hold S",
    label: "HOLD",
    type: "cargo",
    size: [2, 3],
    fixtures: [],
    mounts: [],
  },
  {
    id: "room.cargo.m",
    name: "Cargo hold M",
    label: "HOLD",
    type: "cargo",
    size: [3, 4],
    fixtures: [],
    mounts: [],
  },
  {
    // The least floor for a production line with any small machine: a crate, a belt, the machine, a
    // belt and another crate, and the way past them.
    id: "room.cargo.l",
    name: "Cargo hold L",
    label: "HOLD",
    type: "cargo",
    size: [6, 8],
    fixtures: [],
    mounts: [],
  },
  {
    id: "room.workshop.s",
    name: "Workshop",
    label: "WORKSHOP",
    type: "workshop",
    size: [3, 3],
    fixtures: [
      {
        suffix: "bench",
        design: WORKBENCH,
        at: [0.2, 2.15],
        facing: "starboard",
      },
      {
        suffix: "locker",
        design: LOCKER,
        at: [1.95, 2.25],
        facing: "starboard",
      },
    ],
    mounts: [],
  },
  {
    id: "room.hydro.s",
    name: "Plant room",
    label: "PLANT ROOM",
    type: "hydro",
    size: [3, 3],
    fixtures: [
      {
        suffix: "locker",
        design: LOCKER,
        at: [1.1, 2.25],
        facing: "starboard",
      },
    ],
    mounts: [],
  },
  {
    id: "room.engineering.s",
    name: "Machine room",
    label: "MACHINE ROOM",
    type: "engineering",
    size: [3, 3],
    fixtures: [],
    mounts: [],
  },
];

/** Rooms that only a new ship takes from the shelf (#1491): a ship that flies has its airlock. */
export const SHIP_LOCK_STAMPS: readonly ShipRoomStamp[] = [
  {
    id: "room.airlock.3x3",
    name: "Airlock",
    label: "AIRLOCK",
    type: "airlock",
    size: [3, 3],
    fixtures: [
      {
        suffix: "suits",
        design: "cabin.locker.suit",
        at: [2.3, 1],
        facing: "aft",
      },
    ],
    mounts: [],
    lock: { outer: "airlock.exterior.md", outerAt: 2, buttonAt: 0.5 },
  },
  {
    id: "room.airlock.3x2",
    name: "Airlock S",
    label: "AIRLOCK",
    type: "airlock",
    size: [3, 2],
    fixtures: [],
    mounts: [],
    lock: { outer: "airlock.exterior.md", outerAt: 2, buttonAt: 0.5 },
  },
];

const BY_ID = new Map(
  [...SHIP_ROOM_STAMPS, ...SHIP_LOCK_STAMPS].map((s) => [s.id, s]),
);

export const shipRoomStamp = (id: string): ShipRoomStamp | undefined =>
  BY_ID.get(id) ?? bridgeStamp(id);

const TURNS: readonly FaceNormal[] = ["fore", "port", "aft", "starboard"];

export function turnQuarterSteps(turn: FaceNormal): 0 | 1 | 2 | 3 {
  const idx = TURNS.indexOf(turn);
  return (idx >= 0 ? idx : 0) as 0 | 1 | 2 | 3;
}

export function rotateFaceNormal(
  facing: FaceNormal,
  quarterCCW: number,
): FaceNormal {
  const idx = TURNS.indexOf(facing);
  return TURNS[((idx >= 0 ? idx : 0) + ((quarterCCW % 4) + 4)) % 4]!;
}

/** Rotated [widthX, depthY] of a room stamp in whole 1 m tiles. */
export function roomStampSize(
  stamp: Pick<ShipRoomStamp, "size">,
  turn: FaceNormal = "fore",
): [number, number] {
  const q = turnQuarterSteps(turn);
  return q % 2 === 1
    ? [stamp.size[1], stamp.size[0]]
    : [stamp.size[0], stamp.size[1]];
}

const clean = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
const snapFixtureCoord = (val: number, min: number, max: number) => {
  const lo = Math.ceil(min * 20 - 1e-6) / 20;
  const hi = Math.floor(max * 20 + 1e-6) / 20;
  const snapped = Math.round(val * 20) / 20;
  return clean(Math.max(lo, Math.min(hi, snapped)));
};

/** Rotates a local rectangle [x0, y0, x1, y1] inside [0..w, 0..h] by `q` quarter turns CCW. */
export function rotateLocalRect(
  rect: readonly [number, number, number, number],
  w: number,
  h: number,
  q: 0 | 1 | 2 | 3,
): [number, number, number, number] {
  const [x0, y0, x1, y1] = rect;
  const pt = (x: number, y: number): [number, number] => {
    switch (q) {
      case 0:
        return [x, y];
      case 1:
        return [h - y, x];
      case 2:
        return [w - x, h - y];
      case 3:
        return [y, w - x];
    }
  };
  const corners = [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return [
    clean(Math.min(...xs)),
    clean(Math.min(...ys)),
    clean(Math.max(...xs)),
    clean(Math.max(...ys)),
  ];
}

/** Instantiates a stamped room, its fixtures, and its mounts at `[x0, y0]` with orientation `turn`. */
export function buildStampedRoom(
  stamp: ShipRoomStamp,
  roomId: string,
  at: readonly [number, number],
  turn: FaceNormal,
  catalog: PrefabComponentCatalog,
): {
  room: PrefabRoom;
  fixtures: PrefabFixture[];
  mounts: PrefabMount[];
} {
  const q = turnQuarterSteps(turn);
  const [w, h] = stamp.size;
  const [rw, rh] = roomStampSize(stamp, turn);
  const [ox, oy] = at;
  const room: PrefabRoom = {
    id: roomId,
    label: stamp.label,
    type: stamp.type,
    deck: 0,
    rect: [ox, oy, ox + rw, oy + rh],
    placedOnly: true,
    ...(stamp.finish ? { finish: { ...stamp.finish } } : {}),
    stamp: stamp.id,
    stampTurn: turn,
  };
  const fixtures: PrefabFixture[] = stamp.fixtures.map((f) => {
    const [fw, fd] = fixtureSize({ design: f.design, facing: f.facing });
    const [lx0, ly0, lx1, ly1] = rotateLocalRect(
      [f.at[0], f.at[1], f.at[0] + fw, f.at[1] + fd],
      w,
      h,
      q,
    );
    const rwF = lx1 - lx0;
    const rhF = ly1 - ly0;
    return {
      id: `${roomId}-f-${f.suffix}`,
      design: f.design,
      at: [
        clean(ox + snapFixtureCoord(lx0, 0.2, rw - 0.2 - rwF)),
        clean(oy + snapFixtureCoord(ly0, 0.2, rh - 0.2 - rhF)),
      ],
      facing: rotateFaceNormal(f.facing, q),
    };
  });
  const mounts: PrefabMount[] = stamp.mounts.map((m) => {
    const spec = catalog.get(m.component);
    const placed = placeMount(
      {
        id: m.suffix,
        component: m.component,
        attach: "interior",
        at: [m.at[0], m.at[1]],
        normal: m.facing,
      },
      spec,
      [],
    );
    const [lx0, ly0] = rotateLocalRect(placed.rect, w, h, q);
    return {
      id: `${roomId}-m-${m.suffix}`,
      component: m.component,
      attach: "interior",
      at: [clean(ox + lx0), clean(oy + ly0)],
      normal: rotateFaceNormal(m.facing, q),
    };
  });
  return { room, fixtures, mounts };
}

/**
 * Estimates the building materials (floor, typical interior partition walls, 1 door, and built-in
 * furniture) and included mounts of a room stamp, for shelf display before placement.
 * Actual order pricing is always derived by `shipMaterials(after) - shipMaterials(before)`.
 */
export function roomStampEstimate(
  stamp: ShipRoomStamp,
  catalog: PrefabComponentCatalog,
): { built: Bill; mounts: readonly string[]; rawTotal: Bill } {
  const [w, h] = stamp.size;
  const built: Bill = {};
  addBill(built, STRUCTURE_MATERIALS.floor(w * h));
  // Typical interior perimeter added when stamping against one existing wall + 1 m door.
  const wallLen = Math.max(1, w + h - 1);
  addBill(built, STRUCTURE_MATERIALS.wall(wallLen));
  addBill(built, STRUCTURE_MATERIALS.door(1));
  for (const f of stamp.fixtures) {
    const [tw, td, th] = fixtureDesignTexels(f.design);
    addBill(
      built,
      STRUCTURE_MATERIALS.furniture((tw * td * th) / 16 ** 3, f.design),
    );
  }
  const rawTotal: Bill = { ...built };
  const mounts = stamp.mounts.map((m) => m.component);
  for (const component of mounts) {
    const massKg = catalog.get(component)?.massKg ?? 0;
    addBill(rawTotal, partMaterials(component, massKg));
  }
  return { built, mounts, rawTotal };
}
