/**
 * What a factory machine does with, as developer mode can change it without a release (#876): power,
 * heat, fuel, room and speed. The shipped numbers stand in `industry-core` and `factory`; the server
 * and every browser put the published ones over them. The size of a machine, what it makes and the
 * bills of the recipes are not among them, and prices do not follow.
 */
import { FACTORY_PROFILES } from "./factory";
import { FACILITIES, type Facility, type Recipe } from "./industry-core";

export interface MachineNumbers {
  /** Drawn while it works. */
  readonly powerKw: number;
  /** What the coolant takes away while it works. */
  readonly heatKw: number;
  readonly fuelKw: number;
  /** What lies in it at most, once for what goes in and once for what comes out. */
  readonly bufferUnits: number;
  /** 2: every batch takes half as long. */
  readonly speed: number;
}
/** The least and the most of each. */
export const MACHINE_LIMITS = {
  powerKw: [1, 5000],
  heatKw: [0, 5000],
  fuelKw: [0, 5000],
  bufferUnits: [1, 100_000],
  speed: [0.1, 10],
} as const satisfies Record<keyof MachineNumbers, readonly [number, number]>;

export const FACILITY_IDS = Object.keys(FACILITIES) as Facility[];
export const isFacility = (id: string): id is Facility =>
  Object.hasOwn(FACILITIES, id);

const SHIPPED = Object.fromEntries(
  FACILITY_IDS.map((id) => {
    const { heatKw, fuelKw, bufferUnits } = FACTORY_PROFILES[id];
    return [
      id,
      { powerKw: FACILITIES[id][0], heatKw, fuelKw, bufferUnits, speed: 1 },
    ];
  }),
) as Readonly<Record<Facility, MachineNumbers>>;
export const shippedMachineNumbers = (id: Facility) => SHIPPED[id];

let current = SHIPPED;
export const machineNumbers = (id: Facility) => current[id];
/** What is not named works as it was shipped. */
export function setMachineNumbers(
  published: Readonly<Partial<Record<Facility, MachineNumbers>>>,
) {
  current = { ...SHIPPED, ...published };
}
/** How long one batch takes in such a machine today. Machines work by the second. */
export const batchSeconds = ({
  facility,
  seconds,
}: Pick<Recipe, "facility" | "seconds">) =>
  Math.max(1, Math.round(seconds / machineNumbers(facility).speed));
