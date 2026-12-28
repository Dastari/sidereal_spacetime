import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/**
 * What a change of a ship costs, and where everything for it comes from (#985). Pure, so that the
 * window shows exactly what the server will take.
 */
import type {
  PrefabComponentCatalog,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  addBill,
  partMaterials,
  shipMaterialPrice,
  type ShipMaterial,
} from "@sidereal/content/ship-materials";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import type { DroneQuality } from "@sidereal/content/drone-rules";
import type { ShipContents } from "./ship-build-contents";
import type { HullPlanStatus } from "./hull-plans";
import type { ShipBuildMode } from "./ship-build-queue";
import type { ShipDesignUpdate } from "./ship-design-upgrade";
import type { CrateAboard } from "./ship-crates-aboard";
import type { ShipLock } from "./ship-refit-locks";
import type { ShipOrder } from "./ship-order";
import type { VesselCommand } from "./vessel-edit";
import {
  askPrice,
  planShelves,
  shelfNow,
  type Shelf,
  type ShelfRow,
} from "./station-economy";

/** The counter where a ship is changed. */
export const SHIP_BUILD_SHOP_ID = "ship-hall";

export interface ShipQuoteLine {
  definitionId: string;
  quantity: number;
  credits: number;
  /** Undefined for material that no shop has a shelf for. */
  shelf?: Shelf;
}
export interface ShipQuote {
  credits: number;
  /** Taken from what already waits for this player at the Freight exchange: costs nothing. */
  own: Record<string, number>;
  bought: ShipQuoteLine[];
  /** All of it goes to the Freight exchange. */
  back: Record<string, number>;
  /** What the shops do not have now. The order is refused as long as there is one. */
  missing: { definitionId: string; name: string; quantity: number }[];
}

const COMMON = "common";
/** Material is weighed out: priced by the ten, and rounded once for the whole order. */
const WEIGHED = 10;

export function quoteShipOrder(
  order: ShipOrder,
  {
    catalog,
    planId,
    shelfOf,
    ownOf,
    nowMicros,
  }: {
    catalog: PrefabComponentCatalog;
    planId: string;
    shelfOf: (shopId: string, definitionId: string) => ShelfRow | undefined;
    ownOf: (definitionId: string) => number;
    nowMicros: bigint;
  },
): ShipQuote {
  const parts: Record<string, number> = {},
    names = new Map<string, string>(),
    back = { ...order.left };
  for (const { kind, what, name } of order.goesIn) {
    if (kind === "furniture") continue;
    addBill(parts, { [shipPartItemId(what)]: 1 });
    names.set(shipPartItemId(what), name);
  }
  for (const piece of order.comesOut) {
    if (piece.kind === "furniture") continue;
    const item = shipPartItemId(piece.what);
    // A part that is no goods comes back as what it is made of.
    addBill(
      back,
      shipPart(item)
        ? { [item]: 1 }
        : partMaterials(piece.what, catalog.get(piece.what)?.massKg ?? 0),
    );
  }
  // Only what is made of parts can be needed and left over at the same time.
  const needs = { ...parts, ...order.needs };
  for (const id of Object.keys(needs)) {
    const both = Math.min(needs[id]!, back[id] ?? 0);
    if (!both) continue;
    addBill(needs, { [id]: both }, -1);
    addBill(back, { [id]: both }, -1);
  }

  const quote: ShipQuote = {
    credits: 0,
    own: {},
    bought: [],
    back,
    missing: [],
  };
  let material = 0;
  for (const [definitionId, needed] of Object.entries(needs)) {
    const own = Math.min(needed, ownOf(definitionId));
    if (own) quote.own[definitionId] = own;
    let left = needed - own;
    const loose = shipMaterialPrice(definitionId);
    const shelves = planShelves(planId)
      .filter(
        ({ shop, offer }) =>
          offer.definitionId === definitionId &&
          offer.quality === COMMON &&
          !shop.faction,
      )
      .map((shelf) => {
        const { quantity } = shelfNow(
          shelfOf(shelf.shop.id, definitionId),
          shelf,
          nowMicros,
          SHOP_TERMS,
        );
        const { offer } = shelf;
        const each =
          loose === undefined
            ? askPrice(shelf, quantity, SHOP_TERMS)
            : askPrice(
                { ...shelf, offer: { ...offer, price: offer.price * WEIGHED } },
                quantity,
                SHOP_TERMS,
              ) / WEIGHED;
        return { shelf, quantity, each };
      })
      .sort((a, b) => a.each - b.each);
    const buy = (quantity: number, each: number, shelf?: Shelf) => {
      if (!quantity) return;
      left -= quantity;
      const credits = quantity * each;
      if (loose === undefined) quote.credits += credits;
      else material += credits;
      quote.bought.push({ definitionId, quantity, credits, shelf });
    };
    for (const { shelf, quantity, each } of shelves)
      buy(Math.min(left, quantity), each, shelf);
    // The yard orders by itself what no shop of the station sells yet.
    if (!shelves.length && loose !== undefined) buy(left, loose);
    if (left)
      quote.missing.push({
        definitionId,
        name:
          parts[definitionId] === undefined
            ? inventoryDefinition(definitionId).name
            : names.get(definitionId)!,
        quantity: left,
      });
  }
  quote.credits += Math.ceil(material - 1e-6);
  return quote;
}

/** Authoritative per-source quantities available to build a ship (#986). */
export interface MaterialSourceBreakdown {
  readonly station: number;
  /** On the cargo grid of the ship. */
  readonly crates: number;
  readonly inventory: number;
  /** Aboard, but not on the cargo grid, so the drones leave it (#1241). */
  readonly elsewhere?: number;
  /** Where that is and what to do about it, in words for the player. */
  readonly elsewhereAt?: string;
}

/** A production line as it stands aboard, with what it does at this moment. */
export interface LineAboard {
  id: string;
  designId: string;
  name: string;
  x: number;
  y: number;
  layoutJson: string;
  stateJson: string;
  stockJson: string;
  savedMicros: string;
}

/** The answer as the window reads it; whole numbers that may be long are text. */
export interface ShipsAtCounter {
  selectedShipId?: string;
  stationId: string;
  planId: string;
  nowMicros: string;
  /** Server switch (#986): "queue" (default: drones build over time) or "instant" (dev/tester). */
  buildMode?: ShipBuildMode;
  /** True when the caller is a developer/tester allowed to use instant refit. */
  canInstantBuild?: boolean;
  /** Character's hull plan licences and next-plan progress (#987). */
  hullPlans?: HullPlanStatus;
  ships: {
    shipId: string;
    name: string;
    revision: string;
    documentJson: string;
    pad?: { bill: Record<string, number>; kw: number; problem: string };
    stationThemes?: ShipThemeId[];
    stationPlan?: HullPlanStatus["highestPlan"];
    deckId: string;
    floorM: number;
    x: number;
    y: number;
    heading: number;
    contents: ShipContents;
    /** Present when a newer revision of this ship's prefab design exists (#1065). */
    designUpdate?: ShipDesignUpdate;
    /** Per-definition material quantities across station storage, ship hold, crates, and inventory (#986). */
    materialSources?: Record<string, MaterialSourceBreakdown>;
    /** The free ship of a further character: what it came with stays with it (#988). */
    keepsMaterial?: boolean;
    /** Number of drones available to build this ship here (4 basic at station dock, #986). */
    droneCount?: number;
    /** Where the build drones come from ("station" when docked, "bay" otherwise). */
    droneSource?: "station" | "bay";
    /** Quality of the active build drones ("station" or RPG quality). */
    droneQuality?: DroneQuality;
    /** Item level of the active build drones (1 for station basic, 1..60 for player drones). */
    droneLevel?: number;
    /** What has to stay as it is, because lines of the player are there (#1492). */
    locks?: ShipLock[];
    /** Crates that stand on its main deck. */
    crates?: CrateAboard[];
    /** Its production lines, so that the picture shows them. */
    lines?: LineAboard[];
    /** Why it cannot be changed now, in words for the player. */
    problem: string;
  }[];
  shelves: {
    shopId: string;
    definitionId: string;
    quantity: number;
    sinceMicros: string;
  }[];
  /** Goods on ships that are on their way. */
  coming: { definitionId: string; arrivesMicros: string }[];
  /** A ship from the bare hull of a plan (#1491), or the one that the drones build now. */
  newShip?: {
    /** A private console uses its own loaded fleet and offers learned hulls only. */
    home?: {
      droneCount: number;
      droneQuality: DroneQuality;
      droneLevel: number;
      fleet: import("./drone-rules").DroneSpec[];
    };
    x: number;
    y: number;
    heading: number;
    /** Component catalogue of new ships. */
    catalog: string;
    materialSources: Record<string, MaterialSourceBreakdown>;
    /** Why none can be begun now, in words for the player. */
    problem: string;
    building?: {
      shipId: string;
      startId: string;
      name: string;
      /** What stands already: `VesselCommand[]` on the bare hull. */
      done: VesselCommand[];
    };
  };
}
