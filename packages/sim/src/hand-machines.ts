/**
 * Small machines that somebody puts on the floor of a station, one at a time (#876). Each is a line
 * of its own with nothing but its hand slots, for everybody, as the benches of Keystone. Its design is
 * worked out from its ID, so nothing has to be kept for it. Pure.
 */
import { technologyLimit, type Technology } from "@sidereal/content/technology";
import {
  machineLayout,
  machineName,
  machineTechnology,
} from "@sidereal/content/factory";
import type { Facility } from "@sidereal/content/industry-core";
import type { StationPoint } from "@sidereal/content/station-plan";
import { emptyLayout, fixtures } from "./factory-floor-demo";
import type { LineDesign } from "./factory-line-designs";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

/** The kinds that work by hand, each with something it can make. */
const MAKES: Partial<Record<Facility, string>> = {
  smelter: "iron-ingot",
  advanced_alloy_forge: "alloy-sheet",
  chemical_refinery: "phase-quartz-lattice",
  polymer_plant: "polymer-resin",
  composite_fabricator: "armor-liner",
  fabricator_sm: "patch-kit",
  fabricator_md: "component:quantum-tank.md",
  fabricator_lg: "component:quantum-tank.lg",
  recycler: "iron-ingot",
};
export const HAND_MACHINES = Object.keys(MAKES) as readonly Facility[];
export const isHandMachine = (v: unknown): v is Facility =>
  typeof v === "string" && Object.hasOwn(MAKES, v);
export const handMachineName = (facility: Facility) =>
  machineName(facility, "sm");

export type HandTurns = 0 | 1 | 2 | 3;
/** Free cells of the layout round the machine. */
const EDGE_M = 2;
export function handMachineSize(facility: Facility, turns: number) {
  const { widthM, depthM } = machineLayout(facility, "sm");
  return turns % 2 ? ([depthM, widthM] as const) : ([widthM, depthM] as const);
}
/** Centre the belt on a row. Odd-depth machines already have a half-cell centre. */
function offGrid(facility: Facility, turns: number) {
  const offset = machineLayout(facility, "sm").depthM % 2 ? 0 : 0.5;
  return turns % 2 ? ([offset, 0] as const) : ([0, offset] as const);
}
const ID =
  /^hand:([a-z_]+):([a-z0-9-]+):([a-z0-9-]+):(-?\d{1,4}):(-?\d{1,4}):([0-3])(?::t([2-5]))?$/;
export const isHandDesign = (id: string) => ID.test(id);
const known = new Map<string, LineDesign>();
export function handDesign(id: string): LineDesign | undefined {
  const old = known.get(id);
  if (old) return old;
  const [, facility, planId, room, x, y, turn, level] = ID.exec(id) ?? [];
  if (!isHandMachine(facility) || !planId || !room) return undefined;
  const technology = Number(level ?? 1) as Technology;
  if (machineTechnology(facility, technology) !== technology) return undefined;
  const turns = Number(turn) as HandTurns,
    [w, d] = handMachineSize(facility, turns),
    [ox, oy] = offGrid(facility, turns),
    layout = emptyLayout(
      Math.ceil(w + ox) + 2 * EDGE_M,
      Math.ceil(d + oy) + 2 * EDGE_M,
    );
  layout.machines = [
    {
      ...{ id: facility, facility, size: "sm", turns },
      ...(level && { technology }),
      ...{ x: EDGE_M + ox + w / 2, y: EDGE_M + oy + d / 2 },
    },
  ];
  const design: LineDesign = {
    ...{
      id,
      name: handMachineName(facility) + (level ? " T" + level : ""),
      place: { planId, room },
    },
    origin: [Number(x) - EDGE_M, Number(y) - EDGE_M],
    layout: fixtures(layout),
    orders: { [facility]: MAKES[facility]! },
    ...{ crates: [], public: true },
  };
  known.set(id, design);
  return design;
}

export interface HandPlace {
  readonly designId: string;
  readonly room: string;
  /** Its middle on the station, on the grid of the wing. */
  readonly at: StationPoint;
}
/** Where such a machine stands when somebody points at this spot of the floor. */
export function handPlace(
  station: CompiledStation,
  facility: Facility,
  { deck, x, y }: { deck: number; x: number; y: number },
  turns: HandTurns,
  technology: Technology = 1,
): HandPlace | { readonly wrong: string } {
  if (
    technology > technologyLimit() ||
    machineTechnology(facility, technology) !== technology
  )
    return { wrong: "That machine technology is unavailable" };
  const room = station.roomAt(deck, x, y),
    wing = station.plan.wings.find((w) => w.id === room?.wing);
  if (!room || !wing || room.id.startsWith("joint:"))
    return { wrong: "There is no floor there" };
  if (wing.angleDeg)
    return { wrong: "Machines stand in wings that are not turned" };
  const [w, d] = handMachineSize(facility, turns),
    [ox, oy] = offGrid(facility, turns),
    [px, py] = stationToWing(wing, [x, y]),
    corner = [
      Math.round(px - w / 2 - ox),
      Math.round(py - d / 2 - oy),
    ] as const;
  return {
    designId:
      `hand:${facility}:${station.plan.id}:${room.id}:${corner.join(":")}:${turns}` +
      (technology === 1 ? "" : ":t" + technology),
    room: room.id,
    at: wingToStation(wing, [corner[0] + ox + w / 2, corner[1] + oy + d / 2]),
  };
}
