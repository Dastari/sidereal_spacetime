import keystone from "./station-keystone-services.v1.json";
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
export type StationTrunk = "SM" | "MD" | "LG";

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
  /** Board that feeds it, or that it feeds. */
  board: string;
  /** Behind the breaker of this section instead of straight on the board. */
  section?: string;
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
}

export const KEYSTONE_SERVICES = keystone as unknown as StationServices;
const ALL = [KEYSTONE_SERVICES];

export const stationServicesOf = (planId: string, planRevision: number) =>
  ALL.find((s) => s.planId === planId && s.planRevision === planRevision);

/** Equipment on the floor and the consoles, as fixtures people walk around. */
export const stationServiceFixtures = (
  services: StationServices,
): StationFixture[] => [
  ...services.equipment
    .filter(({ mount }) => mount === "floor")
    .map(
      ({ id, wing, deck, room, at, quarterTurns, size, component }) =>
        ({
          id,
          wing,
          deck,
          room,
          kind: `equipment:${component.split(".")[0]}`,
          at,
          rotationDeg: quarterTurns * 90,
          size,
        }) satisfies StationFixture,
    ),
  ...services.consoles,
];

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
  if (services.planId !== plan.id || services.planRevision !== plan.revision)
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
  for (const item of [
    ...services.nodes,
    ...services.equipment,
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
