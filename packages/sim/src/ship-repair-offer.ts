import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/**
 * What a station asks for mending a ship at one of its berths (#1442): its own drones do the work, and
 * whatever material the owner does not have here comes off the shelves at the price of the moment.
 * Pure: the view shows what the server will take.
 */
import type { Bill } from "@sidereal/content/industry-core";
import {
  addBill,
  SHIP_MATERIAL_PRICE,
  shipMaterialPrice,
  type ShipMaterial,
} from "@sidereal/content/ship-materials";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import type { BuildQueueStep } from "./ship-build-queue";
import { repairPrice } from "@sidereal/content/station-shops";
import { lackAt } from "@sidereal/content/station-trade";
import { askPrice, askSum, type Shelf } from "./station-economy";

/** Material is weighed out: priced by the ten, as for building (`ship-build-quote.ts`). */
const WEIGHED = 10;

export interface RepairShelf {
  shelf: Shelf;
  quantity: number;
}
export interface RepairOffer {
  /** What gets mended, in the order of the work. */
  steps: BuildQueueStep[];
  /** Everything the steps take, and the part of it that the station sells. */
  required: Bill;
  bought: { shelf: Shelf; quantity: number; credits: number }[];
  credits: number;
  /** Goods that the shops are short of for the rest. */
  short: string[];
  /** The exact decisions of this pass. Empty missing means the price alone exceeded the budget. */
  excluded: { step: BuildQueueStep; missing: string[] }[];
  /** Some of the rest waits only for money. */
  poor: boolean;
}

/** What the first so many units cost, with so many on the shelf. */
const pricesOf = ({ shelf, quantity }: RepairShelf) => {
  const { shop, offer } = shelf;
  let each: number;
  if (offer.definitionId in SHIP_MATERIAL_PRICE) {
    // Goods that the shops keep only for the works of the station have no price of their own.
    const price =
      repairPrice(shop, offer) || shipMaterialPrice(offer.definitionId)!;
    // The counter pays much for what the place lacks (#1441). So each unit costs a little more than the
    // one before, or a repair would be a way to buy cheaply and sell again.
    if (lackAt(shop.planId, offer.definitionId))
      return (units: number) =>
        askSum(
          { shop, offer: { ...offer, price } },
          quantity,
          units,
          SHOP_TERMS,
        );
    each =
      askPrice(
        { shop, offer: { ...offer, price: price * WEIGHED } },
        quantity,
        SHOP_TERMS,
      ) / WEIGHED;
  } else each = askPrice(shelf, quantity, SHOP_TERMS);
  return (units: number) => units * each;
};

/** A part that is lost can also be replaced by a finished one, as the drones do with one of the owner. */
export function replacementOf({ repair }: BuildQueueStep) {
  if (repair?.kind !== "component") return;
  const id = shipPartItemId(repair.componentId);
  return shipPart(id) && id;
}

/**
 * Fits in as much of the work as material and money allow. What is broken comes before what is only
 * scratched; a piece is mended whole or not at all.
 */
export function repairOffer(
  steps: readonly BuildQueueStep[],
  {
    broken,
    own,
    shelves,
    credits,
  }: {
    broken: (step: BuildQueueStep) => boolean;
    own: Readonly<Bill>;
    /** Those with material, and with parts for `replacementOf`. */
    shelves: readonly RepairShelf[];
    credits: number;
  },
): RepairOffer {
  const ownLeft: Bill = { ...own },
    stock = shelves
      .map((s) => ({ ...s, left: s.quantity, costs: pricesOf(s) }))
      .sort((a, b) => a.costs(1) - b.costs(1)),
    chosen = new Map<BuildQueueStep, Readonly<Bill>>(),
    excluded: RepairOffer["excluded"] = [],
    short = new Set<string>();
  let spent = 0,
    poor = false;
  /** What taking all of this costs, or the goods that are not there. */
  const look = (bill: Readonly<Bill>) => {
    const takes: (() => void)[] = [],
      lacks: string[] = [];
    let price = 0;
    for (const [id, needed] of Object.entries(bill)) {
      const mine = Math.min(needed, ownLeft[id] ?? 0);
      let left = needed - mine;
      if (mine) takes.push(() => (ownLeft[id]! -= mine));
      for (const s of stock) {
        const take =
          s.shelf.offer.definitionId === id ? Math.min(left, s.left) : 0;
        if (!take) continue;
        left -= take;
        const gone = s.quantity - s.left;
        price += s.costs(gone + take) - s.costs(gone);
        takes.push(() => (s.left -= take));
      }
      if (left) lacks.push(id);
    }
    return { price, lacks, take: () => takes.forEach((take) => take()) };
  };
  for (const step of [
    ...steps.filter(broken),
    ...steps.filter((s) => !broken(s)),
  ]) {
    let bill = step.materialBill,
      found = look(bill);
    const part = broken(step) && replacementOf(step);
    if (found.lacks.length && part) {
      const whole = { [part]: 1 },
        other = look(whole);
      if (!other.lacks.length) [bill, found] = [whole, other];
    }
    if (found.lacks.length) {
      excluded.push({ step, missing: found.lacks });
      for (const id of found.lacks) short.add(id);
      continue;
    }
    // Free work is always done; the rest as far as the money goes.
    if (found.price && Math.ceil(spent + found.price - 1e-6) > credits) {
      excluded.push({ step, missing: [] });
      poor = true;
      continue;
    }
    spent += found.price;
    found.take();
    chosen.set(step, bill);
  }
  const done = steps.flatMap((s) => {
    const materialBill = chosen.get(s);
    return materialBill ? [{ ...s, materialBill }] : [];
  });
  return {
    steps: done,
    required: done.reduce((sum, s) => addBill(sum, s.materialBill), {} as Bill),
    bought: stock.flatMap(({ shelf, quantity, left, costs }) =>
      left < quantity
        ? [
            {
              shelf,
              quantity: quantity - left,
              credits: costs(quantity - left),
            },
          ]
        : [],
    ),
    credits: Math.max(0, Math.ceil(spent - 1e-6)),
    excluded,
    short: [...short].sort(),
    poor,
  };
}
