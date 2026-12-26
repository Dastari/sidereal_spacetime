/** What every piece of a ship is made of (#940, owner decisions of 2026-12-24): each piece costs
 * material, the builder gives all of it back, and a price in credits follows from the material.
 * One unit is one kilogram, as everywhere in the factory. The table is on the wiki page
 * "Art/Art Bible/Production Costs".
 *
 * - What is built in place (hull, walls, doors, glass, furniture) costs by its size, on the scale
 *   of `build-prices.ts`.
 * - A part (engine, gun, reactor) costs its weight. Its kind says which materials.
 *
 * Looks and factions never change a cost. */
import { addBill, tunedBill } from "./add-bill";
import { HOLD_CRANE, HOLD_GANTRY } from "./gantry";
import { craneMaterials, gantryMaterials } from "./gantry-materials";
export { addBill } from "./add-bill";
import { buildPrice } from "./build-prices";
import {
  CARGO_CONTAINER_SPECS,
  type CargoContainerSizeClass,
} from "./cargo-containers";
import { factorOf, hundredths, tunedRow } from "./economy-factors";
import { SHIP_GOODS_PRICE } from "./goods-prices";
import type { Bill } from "./industry-core";
import { isJumpDrivePart } from "./jump-parts";
import { mountTileSpec } from "./ship-mount-tiles";
import {
  deriveInterior,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "./ship-prefab";
import { plainPartId, technologyBill, technologyOf } from "./technology";

/** One more whenever a number or a material below changes. What a player has built is recorded with
 * the revision it was paid by. */
export const SHIP_MATERIALS_REVISION = 5;

/** The few materials that ships are built from, with the credits for one unit: what a shop asks,
 * at least 1.25 times the ore and energy in it (`goods-prices.ts`). Hull, walls and floors are made
 * of the six goods; metal and resin are what taking a part to pieces gives. */
export const SHIP_MATERIAL_PRICE = {
  "iron-ingot": 4,
  "copper-cathode": 4,
  "nickel-ingot": 4,
  "polymer-resin": 7,
  // The jump drive and crane use coils. No shop sells these (#1203).
  coil: 4,
  "heat-exchanger": 4,
  "phase-quartz-lattice": 95,
  ...SHIP_GOODS_PRICE,
} as const;
export type ShipMaterial = keyof typeof SHIP_MATERIAL_PRICE;
/** That price as it is now. Undefined: no ship is built from it. */
export const shipMaterialPrice = (id: string): number | undefined => {
  const price = SHIP_MATERIAL_PRICE[id as ShipMaterial] as number | undefined;
  return price && hundredths(price * factorOf(id, "price"));
};
type Mix = Partial<Record<ShipMaterial, number>>;

/** Shares of what is built in place (#1045). */
const shares = (id: string, name: string, bill: Mix) =>
  tunedBill("structure-" + id, "Structure", name, bill, "parts");
const SHELL = shares("hull", "Hull and roof", {
  "alloy-sheet": 6,
  "metal-frame": 3,
  "pressure-seal": 1,
});
const HALF = shares("wall", "Walls and doors", {
  "alloy-sheet": 1,
  "metal-frame": 1,
});
const FLOOR = shares("floor", "Floor", { "alloy-sheet": 6, "metal-frame": 4 });
const WINDOW = shares("window", "Window", { glass: 1, "metal-frame": 1 });
const GLASS = shares("glass", "Roof and bridge glass", {
  glass: 9,
  "pressure-seal": 1,
});
const TURRET = shares("turret", "Turret mount", { "metal-frame": 8, wire: 2 });
const FURNITURE = shares("furniture", "Furniture", {
  "alloy-sheet": 1,
  "metal-frame": 1,
});
const CRATE = shares("crate", "Empty crate", {
  "alloy-sheet": 1,
  "metal-frame": 1,
});
const DOOR = tunedBill("structure-door", "Structure", "Door motor", {
  wire: 1,
});
/** Furniture that needs power and is glass in a frame. */
const SCREENS: readonly string[] = ["cabin.screen.wall", "cabin.camera"];
const PANE = shares("screen", "Screens and cameras", {
  "metal-frame": 1,
  glass: 1,
});
/** Authored factory recipe basis, 200 kg in 6.5 t. The recipe editor changes
 * kilograms per batch independently of the shipyard shares below. */
const CRYSTAL_PARTS = 2,
  JUMP_DRIVE_PARTS = 65;
export const jumpDriveCrystalKg = (massKg: number) =>
  Math.floor((massKg * CRYSTAL_PARTS) / JUMP_DRIVE_PARTS);
/** Tenths of the weight, by what the part does. */
const MIX = {
  jump: {
    "metal-frame": 21,
    coil: 21,
    "heat-exchanger": 21,
    "phase-quartz-lattice": CRYSTAL_PARTS,
  },
  drive: { "iron-ingot": 5, "nickel-ingot": 3, "copper-cathode": 2 },
  power: { "iron-ingot": 4, "copper-cathode": 5, "nickel-ingot": 1 },
  cooling: { "copper-cathode": 5, "nickel-ingot": 3, "iron-ingot": 2 },
  tank: { "iron-ingot": 6, "nickel-ingot": 2, "polymer-resin": 2 },
  gun: { "iron-ingot": 7, "nickel-ingot": 2, "copper-cathode": 1 },
  lens: { "iron-ingot": 4, "copper-cathode": 3, glass: 3 },
  hatch: { "iron-ingot": 8, "copper-cathode": 1, "polymer-resin": 1 },
  plate: { "iron-ingot": 6, "nickel-ingot": 4 },
  soft: { "iron-ingot": 5, "polymer-resin": 5 },
} as const satisfies Record<string, Mix>;
const KINDS: Record<keyof typeof MIX, string> = {
  jump: "warp-drive",
  drive: "ion-drive thrust-block resonance-drive rcs vtol-thruster",
  power:
    "reactor battery capacitor aux-generator shield-generator shield-emitter gravity-unit tractor-projector",
  cooling: "radiator coolant-pump heat-sink",
  tank: "fuel-tank quantum-tank oxygen-tank life-support air-filter hydroponics",
  gun: "autocannon flak-cannon side-cannon point-defense railgun plasma-turret missile-pod torpedo-launcher magazine salvage-arm docking-clamp drone-bay",
  lens: "laser-cannon mining-laser solar-array sensor-dish radar-array scanner-mast relay-beacon computer-core console front-light spot-light outside-camera",
  hatch: "airlock hatch cargo-door docking-port",
  plate: "armor-plate",
  soft: "crew-bunk",
};
const materialMix = (name: string, mix: Mix): Mix =>
  tunedBill("mix-" + name, "Ship materials", name, mix, "parts");
const mixOf = new Map(
  (Object.keys(KINDS) as (keyof typeof MIX)[]).flatMap((mix) => {
    const materials = materialMix(mix, MIX[mix]);
    return KINDS[mix].split(" ").map((kind) => [kind, materials] as const);
  }),
);

/** Whole units that add up to `units`; what is left over goes to the first material. */
function split(units: number, mix: Mix): Bill {
  const shares = Object.entries(mix);
  const whole = shares.reduce((sum, [, share]) => sum + share, 0);
  const bill: Bill = {};
  let left = units;
  for (const [id, share] of shares.slice(1)) {
    const n = Math.floor((units * share) / whole);
    if (n) bill[id] = n;
    left -= n;
  }
  return { [shares[0][0]]: left, ...bill };
}

/** A part from the catalogue, `reactor.md`: its weight, in the materials of its kind. */
export function partMaterials(componentId: string, massKg: number): Bill {
  const mix = mixOf.get(componentId.split(".")[0]);
  if (!mix) throw Error(`No material for ${componentId}`);
  return technologyBill(
    split(Math.max(1, Math.round(massKg)), mix),
    technologyOf(componentId),
  );
}

/** What patching a damaged part takes, for all of its health. A jump drive takes metal frames, or a scratch would need crystals, and a better technology the
 * metals of the plain part. */
export function repairPartMaterials(componentId: string, massKg: number): Bill {
  const bill = partMaterials(plainPartId(componentId), massKg);
  return isJumpDrivePart(componentId)
    ? { "metal-frame": Object.values(bill).reduce((sum, n) => sum + n, 0) }
    : bill;
}

const WALL_M = 0.25,
  WALL_HEIGHT_M = 2.31,
  SLAB_M = 0.19,
  /** The outer wall with the armour on it is a whole tile thick. */
  HULL_M = 1,
  /** Square metres of outer skin that one unit of paint covers. */
  paint = tunedRow(
    "skin",
    "Building",
    { area: 8 },
    { area: ["Area covered by paint", "m²/kg", 1, 100, 2] },
    true,
  );
const structure = (volumeM3: number) =>
  buildPrice("structure", volumeM3)["iron-ingot"];
const wall = (lengthM: number) => structure(lengthM * WALL_HEIGHT_M * WALL_M);

/** What is built in place. Lengths and areas in metres; one tile is 1. */
export const STRUCTURE_MATERIALS = {
  hullEdge: (lengthM: number, heightM: number): Bill =>
    split(structure(lengthM * heightM * HULL_M), SHELL),
  roof: (areaM2: number): Bill => split(structure(areaM2 * SLAB_M), SHELL),
  floor: (areaM2: number): Bill => split(structure(areaM2 * SLAB_M), FLOOR),
  wall: (lengthM: number): Bill => split(wall(lengthM), HALF),
  /** As a wall, half of it glass. */
  window: (lengthM: number): Bill => split(wall(lengthM), WINDOW),
  /** As a wall, with wiring for the drive. */
  door: (lengthM: number): Bill => ({ ...split(wall(lengthM), HALF), ...DOOR }),
  /** Glass in the roof or in front of the bridge, on top of the hull around it. */
  glass: (areaM2: number): Bill => split(structure(areaM2 * SLAB_M), GLASS),
  furniture: (volumeM3: number, design = ""): Bill => {
    const screen = SCREENS.includes(design),
      price = buildPrice("machine", volumeM3, screen),
      bill = split(price["iron-ingot"], screen ? PANE : FURNITURE);
    // The copper of what needs power is its wiring.
    return screen ? { ...bill, wire: price["copper-cathode"] } : bill;
  },
  mount: (kind: "fixed" | "turret", massKg: number): Bill =>
    split(massKg, kind === "turret" ? TURRET : { "metal-frame": 1 }),
  paint: (areaM2: number): Bill => ({
    "hull-paint": Math.ceil(areaM2 / paint.area),
  }),
} as const;

/** An empty crate: its weight, half sheet and half frame. */
export const crateMaterials = (sizeClass: CargoContainerSizeClass): Bill =>
  split(CARGO_CONTAINER_SPECS[sizeClass].tareMassKg, CRATE);

/** One metre of a line under the floor, whether it is laid at a console or by the ship builder.
 * What a line takes is the sum over all lines of a ship, rounded up. */
export const LINE_MATERIALS_PER_M = {
  power: tunedBill(
    "service-power",
    "Service lines",
    "Power line",
    { wire: 1 },
    "kg/m",
  ),
  data: tunedBill(
    "service-data",
    "Service lines",
    "Data line",
    { wire: 0.5 },
    "kg/m",
  ),
  fluid: tunedBill(
    "service-fluid",
    "Service lines",
    "Fluid pipe",
    { "alloy-sheet": 1, "pressure-seal": 0.1 },
    "kg/m",
  ),
  life_support: tunedBill(
    "service-life_support",
    "Service lines",
    "Life support pipe",
    { "alloy-sheet": 1 },
    "kg/m",
  ),
} as const satisfies Record<string, Mix>;
/** A pipe between two decks is as long as a deck is high, floor included. */
export const DECK_LINE_M = 3;

/** The ordinary roof is already paid for. Raise the four edges one deck
 * and add the glazing, the overhead machinery and its service walk. */
export function tallHoldMaterials() {
  const bill = STRUCTURE_MATERIALS.hullEdge(2 * (20 + 9), DECK_LINE_M);
  addBill(bill, STRUCTURE_MATERIALS.glass(17.42 * 4.2));
  addBill(bill, gantryMaterials(HOLD_GANTRY));
  return addBill(bill, craneMaterials(HOLD_CRANE));
}

/** All material in a ship. What a change costs is the bill after it minus the bill before, so what
 * is taken away comes back whole, and going round in circles never earns anything. */
export function shipMaterials(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const built: Bill = {},
    parts: Bill = {};
  let skinM2 = 0;
  if (ship.rooms.some((r) => r.tallHold)) {
    // No mount is ordered for the bridge. It is built with the hold, so
    // include it once in drydock inputs, construction quotes and refunds.
    addBill(built, tallHoldMaterials());
    skinM2 += 2 * (20 + 9) * DECK_LINE_M;
  }
  const rate = STRUCTURE_MATERIALS;
  const length = (e: { a: readonly number[]; b: readonly number[] }) =>
    Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1]);
  for (const { outline, area, z } of ship.volumes.map(volumeGeometry)) {
    if (!outline) continue;
    const heightM = (z[1] - z[0]) / 16;
    const around = [outline.outer, ...outline.holes].reduce(
      (sum, loop) =>
        sum +
        loop.reduce(
          (m, a, i) => m + length({ a, b: loop[(i + 1) % loop.length] }),
          0,
        ),
      0,
    );
    addBill(built, rate.hullEdge(around, heightM));
    addBill(built, rate.roof(area));
    skinM2 += area + around * heightM;
  }
  for (const { index } of ship.decks) {
    const inside = deriveInterior(ship, index, catalog);
    const floor = inside.floors.reduce(
      (sum, { extentM }) => sum + (extentM ? extentM[0] * extentM[1] : 1),
      0,
    );
    if (floor) addBill(built, rate.floor(floor));
    for (const e of inside.partitions)
      addBill(
        built,
        e.type === "window" || e.type === "wall.glazed"
          ? rate.window(length(e))
          : rate.wall(length(e)),
      );
    for (const d of inside.doors)
      if (!d.exterior) addBill(built, rate.door(length(d)));
    for (const s of inside.sockets)
      // Crates are goods, not a part of the ship.
      if (!s.designId.startsWith("cargo."))
        addBill(
          built,
          rate.furniture(
            (s.size[0] * s.size[1] * s.heightTexels) / 16,
            s.designId,
          ),
        );
  }
  for (const e of ship.edges)
    if (e.type.startsWith("canopy"))
      addBill(built, rate.glass(length(e) * WALL_HEIGHT_M));
  for (const s of ship.skylights)
    addBill(built, rate.glass(s.size[0] * s.size[1]));
  for (const t of ship.mountTiles ?? [])
    addBill(
      built,
      rate.mount(t.kind, mountTileSpec(t.kind, t.size)?.massKg ?? 0),
    );
  for (const m of ship.mounts) {
    const part = catalog.get(m.component);
    if (!part) throw Error(`Unknown part ${m.component}`);
    addBill(parts, partMaterials(part.id, part.massKg));
  }
  addBill(built, rate.paint(skinM2));
  return { built, parts };
}

/** Credits for the material alone. */
export const materialCredits = (bill: Readonly<Bill>) =>
  Object.entries(bill).reduce((sum, [id, n]) => {
    const price = shipMaterialPrice(id);
    if (price === undefined) throw Error(`${id} is no ship material`);
    return sum + price * n;
  }, 0);
