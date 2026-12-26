/**
 * What lies in a machine, as the places of a storage (#565, owner 2026-12-25). The state of the line
 * counts the goods; this lays them out for the storage window: the goods of the recipe first, then
 * what the machine has made. By hand a small machine is filled, and the tank of a larger one.
 * Everything can be taken out.
 */
import { besideProduct, type Bill } from "@sidereal/content/industry-core";
import { lanesOf, recipeOf, tanksOf, type Floor } from "./factory-floor";
import { handRoom, handStock } from "./factory-orders";
import {
  buildPlacesPolicy,
  MACHINE_BOX_KIND,
  type ContainerSlotPolicy,
  type PlaceSpec,
} from "./inventory-slot-policy";

export type BoxSide = "in" | "out";
export interface BoxGoods {
  readonly name: string;
  /** What kind of goods it is, as a filter says it. */
  readonly tag: string;
  readonly width: number;
  readonly height: number;
  readonly massKg: number;
  readonly maxStack?: number;
}
export interface MachineBox {
  readonly width: number;
  readonly height: number;
  readonly maxMassKg: number;
  readonly policy: ContainerSlotPolicy;
  /** The stacks in it, each in a place of its own. */
  readonly holds: readonly {
    readonly side: BoxSide;
    readonly id: string;
    readonly quantity: number;
    readonly x: number;
    readonly y: number;
  }[];
}

const MARK = "/box/";
export const machineBoxId = (lineId: string, machineId: string) =>
  lineId + MARK + machineId;
/** Whose box this is, or nothing for any other storage. */
export function readMachineBoxId(containerId: string) {
  const at = containerId.lastIndexOf(MARK);
  return at > 0
    ? {
        lineId: containerId.slice(0, at),
        machineId: containerId.slice(at + MARK.length),
      }
    : undefined;
}
export const isMachineBox = (containerId: string) =>
  !!readMachineBoxId(containerId);
/** The side of a place, by its name in the policy. */
export const boxSide = (slotId: string): BoxSide =>
  slotId.startsWith("out") ? "out" : "in";

const ACROSS = 4;
/** What does not fit lies behind it and comes forward when something is taken. */
const MOST = { in: 16, out: 8 };

/** The places of a machine now. `goodsOf`: nothing for what no person can hold, such as a gas. */
export function machineBox(
  floor: Floor,
  machineId: string,
  goodsOf: (id: string) => BoxGoods | undefined,
): MachineBox | undefined {
  const plant = floor.state.plants[machineId];
  if (!plant) return undefined;
  const small = plant.size === "sm";
  const tanks = new Set(
    tanksOf(floor.state, machineId).map(({ product }) => product),
  );
  const rows: PlaceSpec[][] = [];
  const sides: BoxSide[][] = [];
  const stacks: (Omit<MachineBox["holds"][number], "x" | "y"> | undefined)[] =
    [];
  let maxMassKg = 0;
  const lay = (side: BoxSide, wanted: readonly string[]) => {
    const held: Bill = handStock(floor, machineId, side);
    const ids = [...new Set([...wanted, ...Object.keys(held)])].filter(goodsOf);
    const places: PlaceSpec[] = [];
    for (const id of ids) {
      const { name, tag, width, height, massKg, maxStack = 1 } = goodsOf(id)!;
      const most = Math.max(1, Math.floor(MOST[side] / ids.length));
      const open = side === "in" && handRoom(floor, machineId, id).room > 0;
      const full = Math.ceil((held[id] ?? 0) / maxStack);
      const shown = Math.min(full, most - (open ? 1 : 0));
      const count = Math.max(1, shown + (open ? 1 : 0));
      for (let i = 0; i < count; i++) {
        const left = (held[id] ?? 0) - i * maxStack;
        stacks.push(
          i < shown
            ? { side, id, quantity: Math.min(left, maxStack) }
            : undefined,
        );
        maxMassKg += maxStack * massKg;
        places.push({
          width,
          height,
          name,
          ...(side === "in" && (small || tanks.has(id))
            ? { allowedTags: [tag] }
            : { takeOnly: true }),
        });
      }
    }
    for (let i = 0; i < places.length; i += ACROSS) {
      rows.push(places.slice(i, i + ACROSS));
      sides.push(places.slice(i, i + ACROSS).map(() => side));
    }
  };
  const lanes = lanesOf(floor.state, machineId).map((id) => {
    const lane = floor.state.plants[id]!;
    return { lane, recipe: recipeOf(floor.catalog, lane) };
  });
  lay("in", [
    ...lanes.flatMap(({ recipe }) => Object.keys(recipe?.inputs ?? {})),
    ...tanks,
  ]);
  lay(
    "out",
    lanes.flatMap(({ lane, recipe }) => [
      lane.target,
      ...besideProduct(recipe, lane.size).map(([id]) => id),
    ]),
  );
  if (!rows.length) return undefined;
  const { width, height, policy } = buildPlacesPolicy(
    MACHINE_BOX_KIND,
    rows,
    999,
  );
  const side = sides.flat();
  const slots = policy.slots.map((slot, i) => ({
    ...slot,
    slotId: `${side[i]}-${i + 1}`,
  }));
  return {
    width,
    height,
    maxMassKg,
    policy: { ...policy, slots },
    holds: stacks.flatMap((stack, i) =>
      stack ? [{ ...stack, x: slots[i]!.x, y: slots[i]!.y }] : [],
    ),
  };
}
