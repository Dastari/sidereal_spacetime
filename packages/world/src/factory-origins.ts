/**
 * Where the goods inside a production line come from (#2463): what its belts carry and what waits in
 * its machines. A belt brings bought goods from one crate to another as well as what a machine has made,
 * and all of it goes back to the player when they take the line apart. The floor counts goods without
 * their origin, so it is worked out here from what went in and what came out.
 */
import type { Bill, Product } from "@sidereal/content/industry-core";
import { addBill } from "@sidereal/content/ship-materials";
import { recipeOf, type Floor } from "@sidereal/sim/factory-floor";
import { loadsOn } from "@sidereal/sim/conveyor-network";
import { addOrigins, noOrigins, takeLot, type Origins } from "./goods-origin";

/** What lies outside the crates, without what the machines have ready: they made all of that. */
export function insideOf({ state, net }: Floor): Bill {
  const goods: Bill = {};
  for (const { input, staged, job } of Object.values(state.plants))
    for (const bill of [input, staged?.inputs, job?.escrow])
      if (bill) addBill(goods, bill);
  for (const { product, stock } of Object.values(state.tanks))
    addBill(goods, { [product]: stock });
  for (const { product } of loadsOn(net, state.belts))
    addBill(goods, { [product]: 1 });
  return goods;
}
export function readyIn({ state }: Floor): Bill {
  const goods: Bill = {};
  for (const { output } of Object.values(state.plants)) addBill(goods, output);
  return goods;
}

/** What a line has inside besides `origins`, and what these are. */
export interface InsideGoods {
  goods: Bill;
  origins: Origins;
}
/** For a line that nobody has counted yet: what one of its machines makes was made here. */
export function firstInside(floor: Floor): InsideGoods {
  const goods = insideOf(floor),
    origins = noOrigins();
  for (const { target, job, output } of Object.values(floor.state.plants))
    for (const id of [target, job?.product ?? "", ...Object.keys(output)])
      if (goods[id]) origins.crafted[id] = goods[id]!;
  return { goods, origins };
}
/** After something was put in or taken out that did not say what it is: what is gone was bought, as far as
 * there was any, and what is new is neither. */
export function agree(inside: InsideGoods, now: Bill) {
  const { goods, origins } = inside,
    gone: Bill = {};
  for (const id of new Set([...Object.keys(goods), ...Object.keys(now)])) {
    const more = (now[id] ?? 0) - (goods[id] ?? 0);
    if (more < 0) gone[id] = -more;
    else if (more) addBill(goods, { [id]: more });
  }
  takeLot(goods, origins, gone);
}

/** While the line ran: `taken` came out of its crates, and `into` lies in each of them now that did not
 * before. Returns the origins of these. What the machines used up was bought, as far as there was any. */
export function ranOn(
  inside: InsideGoods,
  floor: Floor,
  catalog: ReadonlyMap<string, Product>,
  {
    ready,
    batches,
    taken,
    into,
  }: {
    /** `readyIn` before. */
    ready: Bill;
    batches: readonly { machine: string; count: number }[];
    taken: InsideGoods;
    into: readonly Bill[];
  },
): Origins[] {
  const { goods, origins } = inside;
  addBill(goods, taken.goods);
  addOrigins(origins, taken.origins);
  // What has left the machines on a belt.
  const left = { ...ready };
  for (const { machine, count } of batches) {
    const plant = floor.state.plants[machine]!;
    const made = (recipeOf(catalog, plant)?.output ?? 0) * count;
    if (made) addBill(left, { [plant.target]: made });
  }
  addBill(left, readyIn(floor), -1);
  const now = insideOf(floor),
    due: Bill = { ...now };
  for (const bill of into) addBill(due, bill);
  const used: Bill = {};
  for (const id of new Set([
    ...Object.keys(goods),
    ...Object.keys(left),
    ...Object.keys(due),
  ])) {
    const made = Math.max(0, left[id] ?? 0),
      spare = (goods[id] ?? 0) + made - (due[id] ?? 0);
    if (spare > 0) used[id] = spare;
    // The slag beside the goods is in no recipe output, but it too comes out of a machine.
    const crafted = made + Math.max(0, -spare);
    if (crafted) {
      addBill(goods, { [id]: crafted });
      addBill(origins.crafted, { [id]: crafted });
    }
  }
  takeLot(goods, origins, used);
  return into.map((bill) => takeLot(goods, origins, bill));
}
