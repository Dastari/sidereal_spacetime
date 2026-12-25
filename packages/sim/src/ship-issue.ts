import { addBill, partMaterials } from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";

type Bill = Record<string, number>;

/** What finished parts and loose material are made of, together. */
export function rawBill(bill: Readonly<Bill>): Bill {
  const raw: Bill = {};
  for (const [id, n] of Object.entries(bill)) {
    const part = shipPart(id);
    addBill(raw, part ? partMaterials(part.id, part.massKg) : { [id]: 1 }, n);
  }
  return raw;
}

/** The free ship of a further character (#988). What it came with never leaves it: it is either
 * built into it, or lies ready for its next change. */
export interface ShipIssue {
  /** Material the ship came with and still has. */
  readonly issued: Readonly<Bill>;
  /** The part of it that is not built in now: material and finished parts. */
  readonly kept: Readonly<Bill>;
}

/**
 * Divides what a change gives back. `built` is the material of the ship after the change, `reserved`
 * what drones have set aside for it. Own material that replaces what is kept sets it free, and what
 * was shot off is no longer owed.
 */
export function settleShipIssue(
  { issued, kept }: ShipIssue,
  now: {
    built: Readonly<Bill>;
    reserved: Readonly<Bill>;
    back: Readonly<Bill>;
  },
): ShipIssue & { back: Bill } {
  const back = { ...now.back },
    stays = { ...kept },
    owed: Bill = {},
    inUse = addBill({ ...now.built }, rawBill(now.reserved));
  for (const [id, n] of Object.entries(issued))
    owed[id] = Math.max(0, n - (inUse[id] ?? 0));
  const has = rawBill(stays);
  /** Moves up to `n` of these from one bill to the other. */
  const move = (from: Bill, to: Bill, id: string, n: number, of: Bill) => {
    if (n <= 0) return;
    addBill(from, { [id]: n }, -1);
    addBill(to, { [id]: n });
    addBill(has, of, to === stays ? n : -n);
  };
  const partsFirst = (bill: Bill) =>
    Object.keys(bill).sort((a, b) => +!shipPart(a) - +!shipPart(b));
  for (const id of partsFirst(back)) {
    const of = rawBill({ [id]: 1 });
    while ((back[id] ?? 0) > 0) {
      const short = Object.keys(of).filter(
        (m) => (owed[m] ?? 0) > (has[m] ?? 0),
      );
      if (!short.length) break;
      // Loose material in one go; a part as a whole.
      const n = shipPart(id)
        ? 1
        : Math.min(back[id]!, (owed[id] ?? 0) - (has[id] ?? 0));
      move(back, stays, id, n, of);
    }
  }
  for (const id of partsFirst(stays)) {
    const of = Object.entries(rawBill({ [id]: 1 }));
    const n = Math.min(
      stays[id]!,
      ...of.map(([m, per]) =>
        Math.floor(((has[m] ?? 0) - (owed[m] ?? 0)) / per),
      ),
    );
    move(stays, back, id, n, Object.fromEntries(of));
  }
  const left: Bill = {};
  for (const [id, n] of Object.entries(issued)) {
    const gone = Math.max(0, owed[id]! - (has[id] ?? 0));
    if (n > gone) left[id] = n - gone;
  }
  return { issued: left, kept: stays, back };
}
