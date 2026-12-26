import keystone from "./station-keystone-services.v1.json";
import keystonePlan from "./station-keystone.v1.json";
import tumbe from "./station-tumbe-services.v1.json";
import tumbeOld from "./station-tumbe-old.v1.json";
import {
  stationBaseRevision,
  stationBaseRevisionFor,
} from "./station-base-revision";
import type { StationFixture, StationPlan, StationPoint } from "./station-plan";

/**
 * What is installed in a station and how it is connected: the same components as
 * on ships, by catalogue id, and the lines between them. A list beside the plan,
 * so that new equipment or a new cable does not change the layout. Live state
 * (charge, switches, cuts) is in the database under these ids.
 */
export type StationServiceChannel =
  "power" | "data" | "coolant" | "fuel" | "ventilation";
/** Trunk sizes of the service network catalogue. */
export type StationTrunk = "SM" | "MD" | "LG" | "XL";

/** Rooms fed by one switchboard. Its breaker cuts them off from the ring. */
export interface StationSection {
  id: string;
  /** Printed on the switchboard and on the map. */
  name: string;
  wing: string;
  rooms: string[];
  board: string;
  breakerKw: number;
}
export interface StationEquipment {
  id: string;
  /** Ship component catalogue id. */
  component: string;
  name: string;
  wing: string;
  deck: number;
  room: string;
  /** hull and roof parts use the ship's mounts and stand outside. */
  mount: "floor" | "hull" | "roof";
  at: StationPoint;
  quarterTurns: 0 | 1 | 2 | 3;
  /** Width, depth and height, as in the catalogue. */
  size: [number, number, number];
  /** Height of the base it stands on, metres. The furniture brings the base. */
  raisedM?: number;
  /** Board that feeds it, or that it feeds. */
  board: string;
  /** Behind the breaker of this section instead of straight on the board. */
  section?: string;
  /** Stands on this turret arm outside the hull, and in no room. */
  arm?: string;
}
/** What stands on a turret arm of the plan (`outside`, kind "turret"). Only which
 * component stands where: what it looks like is not said here. */
export interface StationArm {
  /** The plan's id of the arm. */
  id: string;
  wing: string;
  deck: number;
  /** Board that feeds everything on it. */
  board: string;
  mounts: {
    id: string;
    /** Weapon or magazine of the ship component catalogue. */
    component: string;
    name: string;
    /** Metres to the right and ahead of the middle, looking the way it aims. */
    at: StationPoint;
  }[];
}
/** A switchboard or a junction in the layer under the floor. */
export interface StationServiceNode {
  id: string;
  kind: "main-board" | "section-board" | "junction";
  wing: string;
  deck: number;
  room: string;
  at: StationPoint;
}
export interface StationServiceRoute {
  id: string;
  channel: StationServiceChannel;
  /** Node or equipment ids. */
  from: string;
  to: string;
  trunk: StationTrunk;
  /** The coupling between two wings: the plan's joint id. */
  joint?: string;
}
export interface StationServices {
  schema: "sidereal.station-services.v1";
  planId: string;
  planRevision: number;
  revision: number;
  /** Pinned ship component catalogue. */
  catalog: string;
  sections: StationSection[];
  nodes: StationServiceNode[];
  equipment: StationEquipment[];
  routes: StationServiceRoute[];
  /** Working load of rooms that hold more than people and counters. */
  roomLoadKw: Record<string, number>;
  /** Switch panels: plan fixtures of kind "power-console". */
  consoles: StationFixture[];
  /** Turret arms. Their mounts and lines are in `equipment` and `routes` too. */
  arms?: StationArm[];
}

/** The lists with everything on the turret arms, and its lines, in them. */
export function withStationArms(
  plan: Pick<StationPlan, "outside" | "wings">,
  services: StationServices,
): StationServices {
  const equipment: StationEquipment[] = [],
    routes: StationServiceRoute[] = [];
  for (const arm of services.arms ?? []) {
    const place = plan.outside?.find(({ id }) => id === arm.id),
      wing = plan.wings.find(({ id }) => id === arm.wing);
    if (!place || !wing) continue; // stationServicesErrors says so.
    const aim = ((place.rotationDeg ?? 0) * Math.PI) / 180,
      turn = (-wing.angleDeg * Math.PI) / 180;
    for (const { at, ...mount } of arm.mounts) {
      const [side, out] = at,
        x =
          place.at[0] +
          side * Math.sin(aim) +
          out * Math.cos(aim) -
          wing.origin[0],
        y =
          place.at[1] -
          side * Math.cos(aim) +
          out * Math.sin(aim) -
          wing.origin[1];
      equipment.push({
        ...mount,
        wing: arm.wing,
        deck: arm.deck,
        room: "",
        mount: "roof",
        at: [
          x * Math.cos(turn) - y * Math.sin(turn),
          x * Math.sin(turn) + y * Math.cos(turn),
        ],
        quarterTurns: 0,
        size: [0, 0, 0],
        board: arm.board,
        arm: arm.id,
      });
      // A large mount draws more than a medium trunk carries.
      routes.push({
        id: `power:${arm.board}:${mount.id}`,
        channel: "power",
        from: arm.board,
        to: mount.id,
        trunk: "LG",
      });
    }
  }
  return {
    ...services,
    equipment: [...services.equipment, ...equipment],
    routes: [...services.routes, ...routes],
  };
}

export const KEYSTONE_SERVICES = withStationArms(
  keystonePlan as unknown as StationPlan,
  keystone as unknown as StationServices,
);
export const TUMBE_SERVICES = tumbe as unknown as StationServices;
/** The plan with landing pads: its new wing is one more section, on the ring between Freight and
 * Medical, so that it has a line from both sides. */
export const KEYSTONE_PAD_SERVICES: StationServices = {
  ...KEYSTONE_SERVICES,
  planRevision: 2,
  sections: [
    ...KEYSTONE_SERVICES.sections,
    {
      ...{ id: "hangars", name: "Hangars", wing: "main" },
      rooms: [
        ...["pad-bay-P1", "pad-bay-P2", "own-hangar-P1", "own-hangar-P2"],
        ...["hangar-way", "hangar-way-2", "hangar-lifts", "hangar-lobby"],
      ],
      ...{ board: "board-hangars", breakerKw: 600 },
    },
  ],
  nodes: [
    ...KEYSTONE_SERVICES.nodes,
    {
      ...{ id: "board-hangars", kind: "section-board", wing: "main" },
      ...{ deck: -1, room: "hangar-way", at: [66, 24] },
    },
  ],
  routes: [
    ...KEYSTONE_SERVICES.routes,
    ...(
      [
        ["power", "XL"],
        ["data", "MD"],
        ["ventilation", "LG"],
      ] as const
    ).flatMap(([channel, trunk]) =>
      (
        [
          ["board-freight", "board-hangars"],
          ["board-hangars", "board-medical"],
        ] as const
      ).map(([from, to]) => ({
        id: `${channel}:${from}:${to}`,
        ...{ channel, from, to, trunk },
      })),
    ),
  ],
};
/** With the old halls shut the hull runs along their fronts, and three emitters move out to it. */
const MOVED_EMITTERS: Record<string, StationPoint> = {
  "emitter-3": [16.5, 64.5],
  "emitter-4": [16.5, 92.5],
  "emitter-15": [217.5, 29.5],
};
/** On the roof of the large landing pad, where they reach the whole hull of both. */
const PAD_EMITTERS: StationPoint[] = [
  [0.5, -70.5],
  [40.5, -70.5],
  [0.5, -29.5],
  [40.5, -29.5],
];
const padEmitters = PAD_EMITTERS.map((at, i): StationEquipment => ({
  ...{ id: `emitter-${21 + i}`, component: "shield-emitter.lg" },
  ...{ name: `Shield emitter ${21 + i}`, wing: "main", deck: 2 },
  ...{ room: "pad-bay-P2", mount: "roof", at, quarterTurns: 0 },
  ...{ size: [3, 3, 4.14], board: "board-hangars" },
}));
/** The same machines with the old halls shut. */
export const KEYSTONE_CLOSED_SERVICES: StationServices = {
  ...KEYSTONE_PAD_SERVICES,
  planRevision: 3,
  equipment: [
    ...KEYSTONE_PAD_SERVICES.equipment.map((item) => ({
      ...item,
      at: MOVED_EMITTERS[item.id] ?? item.at,
    })),
    ...padEmitters,
  ],
  routes: [
    ...KEYSTONE_PAD_SERVICES.routes,
    ...padEmitters.flatMap(({ id }) =>
      (
        [
          ["power", "board-hangars"],
          ["data", "board-hangars"],
          ["coolant", "main-a"],
        ] as const
      ).map(([channel, from]): StationServiceRoute => ({
        id: `${channel}:${from}:${id}`,
        ...{ channel, from, to: id, trunk: "SM" },
      })),
    ),
  ],
};
const ALL = [
  KEYSTONE_SERVICES,
  KEYSTONE_PAD_SERVICES,
  KEYSTONE_CLOSED_SERVICES,
  TUMBE_SERVICES,
  // While the old repair bay still stands: see station-tumbe-old.ts.
  ...[1, 2].map((planRevision): StationServices => ({
    ...TUMBE_SERVICES,
    planRevision,
    sections: TUMBE_SERVICES.sections.map((section) =>
      section.id === "yard"
        ? {
            ...section,
            rooms:
              planRevision === 1
                ? ["workshop", "bay"]
                : [...section.rooms, "bay"],
          }
        : section,
    ),
    roomLoadKw: Object.fromEntries([
      ...Object.entries(TUMBE_SERVICES.roomLoadKw).filter(
        ([room]) => planRevision > 1 || !room.endsWith("P1"),
      ),
      ["bay", tumbeOld.loadKw],
    ]),
  })),
];

/** What ships with the game for a plan, whatever its revision. */
export const shippedStationServices = (planId: string) =>
  ALL.find((s) => s.planId === planId);
export const stationServicesOf = (
  planId: string,
  planRevision: number,
  baseRevision?: number,
) => {
  const exact = ALL.find(
    (s) => s.planId === planId && s.planRevision === planRevision,
  );
  if (exact) return exact;
  const fallback = baseRevision ?? stationBaseRevisionFor(planId, planRevision);
  if (fallback !== undefined && fallback !== planRevision) {
    return ALL.find((s) => s.planId === planId && s.planRevision === fallback);
  }
  return undefined;
};

/** Equipment on the floor and the consoles, as fixtures people walk around. */
export const stationServiceFixtures = (
  services: StationServices,
): StationFixture[] => [
  ...services.equipment
    .filter(({ mount }) => mount === "floor")
    .map(
      ({ id, wing, deck, room, at, quarterTurns, size, raisedM, component }) =>
        ({
          id,
          wing,
          deck,
          room,
          kind: `equipment:${component.split(".")[0]}`,
          at,
          rotationDeg: quarterTurns * 90,
          size,
          ...(raisedM && { raisedM }),
        }) satisfies StationFixture,
    ),
  ...services.consoles,
];

/** Radius of the platform at the end of a turret arm and its top, and half the width of the strut
 * that holds it, metres. */
export const STATION_ARM_HEAD_M = 4.6,
  STATION_ARM_HALF_M = 1.5,
  STATION_ARM_TOP_M = 1.9;
const isServiceFixture = (kind: string) =>
  kind === "power-console" || kind.startsWith("equipment:");
const duplicates = (ids: readonly string[]) =>
  ids.filter((id, i) => ids.indexOf(id) !== i);

/** Everything wrong with the lists, in words. Whether a component exists and has
 * the right ports is checked with the catalogue in sim. */
export function stationServicesErrors(
  plan: StationPlan,
  services: StationServices,
): string[] {
  const errors: string[] = [],
    rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  if (
    services.planId !== plan.id ||
    (services.planRevision !== plan.revision &&
      services.planRevision !== stationBaseRevision(plan))
  )
    errors.push("written for another plan");
  const nodes = new Map(services.nodes.map((node) => [node.id, node])),
    sections = new Set(services.sections.map(({ id }) => id)),
    ends = new Set([
      ...nodes.keys(),
      ...services.equipment.map(({ id }) => id),
    ]);
  for (const id of duplicates([
    ...services.nodes.map(({ id }) => id),
    ...services.equipment.map(({ id }) => id),
    ...services.routes.map(({ id }) => id),
    ...services.sections.map(({ id }) => id),
    ...services.consoles.map(({ id }) => id),
    ...plan.fixtures
      .filter(({ kind }) => !isServiceFixture(kind))
      .map(({ id }) => id),
  ]))
    errors.push(`${id} is used twice`);
  const fed = services.sections.flatMap((section) => section.rooms);
  for (const id of duplicates(fed)) errors.push(`${id} is in two sections`);
  for (const id of fed)
    if (!rooms.has(id)) errors.push(`a section feeds the missing room ${id}`);
  for (const { id, kind } of plan.rooms)
    if (kind !== "void" && !fed.includes(id))
      errors.push(`${id} is in no section`);
  for (const { id, board, breakerKw } of services.sections) {
    if (nodes.get(board)?.kind !== "section-board")
      errors.push(`${id} has no switchboard`);
    if (!(breakerKw > 0)) errors.push(`${id} has no breaker rating`);
  }
  for (const { id, wing, board, mounts } of services.arms ?? []) {
    if (!plan.outside?.some((o) => o.id === id && o.kind === "turret"))
      errors.push(`the plan has no turret arm ${id}`);
    if (!plan.wings.some((w) => w.id === wing))
      errors.push(`${id} is on a missing wing`);
    if (!nodes.has(board)) errors.push(`${id} is on a missing board`);
    for (const mount of mounts)
      if (Math.hypot(...mount.at) > STATION_ARM_HEAD_M)
        errors.push(`${mount.id} is beside ${id}`);
  }
  for (const item of [
    ...services.nodes,
    ...services.equipment.filter(({ arm }) => !arm),
    ...services.consoles,
  ]) {
    const room = rooms.get(item.room);
    if (!room || room.deck !== item.deck || room.wing !== item.wing) {
      errors.push(`${item.id} is in a room that is not on its deck`);
      continue;
    }
    const [x0, y0, x1, y1] = room.rect,
      [x, y] = item.at,
      turned = "quarterTurns" in item && item.quarterTurns % 2 === 1,
      size = "mount" in item && item.mount === "floor" ? item.size : [0, 0, 0],
      w = size[turned ? 1 : 0]! / 2,
      d = size[turned ? 0 : 1]! / 2;
    if (x - w < x0 || x + w > x1 || y - d < y0 || y + d > y1)
      errors.push(`${item.id} is outside ${item.room}`);
  }
  for (const { id, board, section } of services.equipment) {
    if (!nodes.has(board)) errors.push(`${id} is on a missing board`);
    if (section && !sections.has(section))
      errors.push(`${id} is in a missing section`);
  }
  for (const { id, from, to, joint } of services.routes) {
    if (!ends.has(from) || !ends.has(to) || from === to)
      errors.push(`${id} has a missing end`);
    if (joint && !plan.joints.some((j) => j.id === joint))
      errors.push(`${id} crosses a missing joint`);
    const wings = [from, to].map(
      (end) =>
        nodes.get(end)?.wing ??
        services.equipment.find((e) => e.id === end)?.wing,
    );
    if (wings[0] !== wings[1] && !joint)
      errors.push(`${id} goes to another wing without a joint`);
  }
  for (const id of Object.keys(services.roomLoadKw))
    if (!rooms.has(id)) errors.push(`load in the missing room ${id}`);
  return errors;
}
