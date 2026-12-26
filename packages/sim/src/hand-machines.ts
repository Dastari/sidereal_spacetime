/**
 * Small machines that somebody puts on the floor of a station, one at a time (#876). Each is a line
 * of its own with nothing but its hand slots, for everybody, as the benches of Keystone. Its design is
 * worked out from its ID, so nothing has to be kept for it. Pure.
 */
import { machineLayout, machineName } from "@sidereal/content/factory";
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
/** Belts run through the middle of a machine, so the middle lies in a row of cells and not on the
 * line between two: across the belts its edges stand half a metre off the grid. */
const offGrid = (turns: number) =>
  turns % 2 ? ([0.5, 0] as const) : ([0, 0.5] as const);
const ID =
  /^hand:([a-z_]+):([a-z0-9-]+):([a-z0-9-]+):(-?\d{1,4}):(-?\d{1,4}):([0-3])$/;
export const isHandDesign = (id: string) => ID.test(id);
const known = new Map<string, LineDesign>();
export function handDesign(id: string): LineDesign | undefined {
  const old = known.get(id);
  if (old) return old;
  const [, facility, planId, room, x, y, turn] = ID.exec(id) ?? [];
  if (!isHandMachine(facility) || !planId || !room) return undefined;
  const turns = Number(turn) as HandTurns,
    [w, d] = handMachineSize(facility, turns),
    [ox, oy] = offGrid(turns),
    layout = emptyLayout(
      Math.ceil(w + ox) + 2 * EDGE_M,
      Math.ceil(d + oy) + 2 * EDGE_M,
    );
  layout.machines = [
    {
      ...{ id: facility, facility, size: "sm", turns },
      ...{ x: EDGE_M + ox + w / 2, y: EDGE_M + oy + d / 2 },
    },
  ];
  const design: LineDesign = {
    ...{ id, name: handMachineName(facility), place: { planId, room } },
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
): HandPlace | { readonly wrong: string } {
  const room = station.roomAt(deck, x, y),
    wing = station.plan.wings.find((w) => w.id === room?.wing);
  if (!room || !wing || room.id.startsWith("joint:"))
    return { wrong: "There is no floor there" };
  if (wing.angleDeg)
    return { wrong: "Machines stand in wings that are not turned" };
  const [w, d] = handMachineSize(facility, turns),
    [ox, oy] = offGrid(turns),
    [px, py] = stationToWing(wing, [x, y]),
    corner = [
      Math.round(px - w / 2 - ox),
      Math.round(py - d / 2 - oy),
    ] as const;
  return {
    designId: `hand:${facility}:${station.plan.id}:${room.id}:${corner.join(":")}:${turns}`,
    room: room.id,
    at: wingToStation(wing, [corner[0] + ox + w / 2, corner[1] + oy + d / 2]),
  };
}
