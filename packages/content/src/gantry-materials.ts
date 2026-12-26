/** What gantries and cranes are made of (#1823). One unit is one kilogram, as for ships (`ship-materials.ts`), and
 * all of it is given back when the thing is taken away. Sheet, frames, wiring, coils and glass all come from
 * factory lines, so every piece has its production chain. Looks and factions never change a cost.
 *
 * Proposed numbers, not approved by the owner. */
import {
  GANTRY_CABIN_M,
  type Crane,
  type CraneKind,
  type Gantry,
  type GantryStairKind,
} from "./gantry";
import type { Bill } from "./industry-core";
import { addBill, tunedBill } from "./add-bill";

/** Size as machines have it. */
export const CRANE_SIZE = {
  arm: "sm",
  jib: "md",
  bridge: "lg",
  dock: "xl",
} as const satisfies Record<CraneKind, string>;

const GANTRY = {
  /** One tile of grating with its beams and its share of the rail. */
  tile: tunedBill("gantry-tile", "Gantries", "Walkway tile", {
    "metal-frame": 24,
    "alloy-sheet": 8,
  }),
  /** One metre of height of a leg, with its braces and foot. */
  legM: tunedBill("gantry-legM", "Gantries", "Leg per metre", {
    "metal-frame": 12,
  }),
  bracket: tunedBill("gantry-bracket", "Gantries", "Bracket", {
    "metal-frame": 14,
  }),
  cabin: tunedBill("gantry-cabin", "Gantries", "Cabin", {
    "metal-frame": 160,
    "alloy-sheet": 220,
    glass: 90,
    wire: 10,
  }),
} as const satisfies Record<string, Bill>;
/** One metre of climb. */
const STAIR_M: Record<GantryStairKind, Bill> = {
  stair: tunedBill("gantry-stair", "Gantries", "Stairs per metre", {
    "metal-frame": 50,
    "alloy-sheet": 20,
  }),
  steep: tunedBill("gantry-steep", "Gantries", "Steep stairs per metre", {
    "metal-frame": 30,
    "alloy-sheet": 10,
  }),
  ladder: tunedBill("gantry-ladder", "Gantries", "Ladder per metre", {
    "metal-frame": 18,
  }),
};
/** Motors are coils in frames; the rope is wire. */
const CRANE: Record<CraneKind, Bill> = {
  arm: tunedBill("crane-arm", "Cranes", "Arm crane", {
    "metal-frame": 220,
    "alloy-sheet": 60,
    coil: 50,
    wire: 20,
  }),
  jib: tunedBill("crane-jib", "Cranes", "Jib crane", {
    "metal-frame": 380,
    "alloy-sheet": 90,
    coil: 40,
    wire: 30,
  }),
  bridge: tunedBill("crane-bridge", "Cranes", "Bridge crane", {
    "metal-frame": 420,
    "alloy-sheet": 160,
    coil: 120,
    wire: 80,
  }),
  dock: tunedBill("crane-dock", "Cranes", "Dock crane", {
    "metal-frame": 3600,
    "alloy-sheet": 900,
    coil: 320,
    wire: 180,
  }),
};
/** Of a bridge crane, for each metre: both runways, and both girders with their cable. */
const RUNWAY_M: Bill = tunedBill(
    "crane-runway",
    "Cranes",
    "Runways per metre",
    { "metal-frame": 70, "alloy-sheet": 10 },
  ),
  GIRDER_M: Bill = tunedBill("crane-girder", "Cranes", "Girders per metre", {
    "metal-frame": 60,
    "alloy-sheet": 24,
    wire: 2,
  }),
  PILLAR: Bill = tunedBill("crane-pillar", "Cranes", "Pillar", {
    "metal-frame": 90,
    "alloy-sheet": 20,
  });

const CABIN_FLOOR = tunedBill(
  "gantry-floor",
  "Gantries",
  "Cabin floor",
  { "alloy-sheet": 12 },
  "kg/m²",
);

const areaOf = (floors: Gantry["floors"]) => {
  // Walkways may overlap where they cross.
  const tiles = new Set<string>();
  for (const [x0, y0, x1, y1] of floors)
    for (let x = x0; x < x1; x++)
      for (let y = y0; y < y1; y++) tiles.add(`${x},${y}`);
  return tiles.size;
};
export function gantryMaterials(gantry: Gantry): Bill {
  const { floors, stairs, heightM, cabins = [], legs = [] } = gantry,
    bill = addBill({}, GANTRY.tile, areaOf(floors));
  for (const { kind } of stairs) addBill(bill, STAIR_M[kind], heightM);
  addBill(bill, GANTRY.legM, legs.length * heightM);
  addBill(bill, GANTRY.bracket, gantry.brackets?.length ?? 0);
  addBill(bill, GANTRY.cabin, cabins.length);
  // The floor of a cabin is closed.
  addBill(bill, CABIN_FLOOR, cabins.length * GANTRY_CABIN_M * GANTRY_CABIN_M);
  return bill;
}

export function craneMaterials(crane: Crane): Bill {
  const bill = addBill({}, CRANE[crane.kind]);
  if (crane.kind !== "bridge" || !crane.field) return bill;
  const [x0, y0, x1, y1] = crane.field,
    [long, span] =
      crane.along === "y" ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
  addBill(bill, RUNWAY_M, long);
  addBill(bill, GIRDER_M, span);
  return addBill(bill, PILLAR, crane.pillars?.length ?? 0);
}
