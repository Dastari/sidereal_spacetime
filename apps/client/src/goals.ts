/**
 * One thing worth saving for next (#1550), when no quest needs attention. Each one can be reached and
 * used with what they have now, and is gone once they have it: a better gun, a mining laser with the
 * cooling it needs, the plan for medium ships. Only words: prices and rules stay where they are.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import { npcId, npcProfile } from "@sidereal/content/npcs";
import {
  CHIT_FACTIONS,
  chitsOf,
  CREDITS,
  moneyText,
} from "@sidereal/content/currencies";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabStats } from "@sidereal/content/ship-prefab";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  shopOffers,
  STATION_SHOPS,
  wareKey,
  type StationShop,
} from "@sidereal/content/station-shops";
import {
  itemRollOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import type { QuestView } from "@sidereal/canvas-ui/talk";
import type { DbConnection } from "@sidereal/net";
import type { HullPlanStatus } from "@sidereal/sim/hull-plans";
import { miningLasers } from "@sidereal/sim/mining";
import {
  askPrice,
  shelfNow,
  type ShelfRow,
} from "@sidereal/sim/station-economy";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { HAUL_QUEST } from "@sidereal/content/station-hauls";
import { plannedControls, SMALL_CORE } from "./ship-builder/controls";
import { atWarWith, purse } from "./wallet-service";

export interface Means {
  readonly stations: readonly { planId: string; name?: string }[];
  readonly credits: number;
  /** Of the faction whose counter sells guns; without it that counter does not serve them. */
  readonly chits?: { readonly balance: number; readonly earned: number };
  /** A gun better than common is at hand. */
  readonly betterGun: boolean;
  /** The ship they fly. Unknown while the server does not show it. */
  readonly ship?: {
    readonly doc: ShipPrefabDocumentV1;
    readonly catalog: PrefabComponentCatalog;
  };
  readonly plans?: Pick<HullPlanStatus, "highestPlan" | "next">;
  /** What stands on the shelves, where the player sees them. An emptier shelf asks more. */
  readonly shelves?: readonly (ShelfRow & {
    readonly shopId: string;
    readonly definitionId: string;
    readonly quality: string;
  })[];
}
const LASER = "mining-laser.sm",
  RADIATOR = "radiator.sm";
const quartermaster = STATION_SHOPS.find((s) => s.faction);
/** The cheapest gun that is not common, in the money of the counter. */
const gun =
  quartermaster &&
  shopOffers(quartermaster)
    .filter((o) => o.section === "Guns" && !o.opensAt)
    .sort((a, b) => a.price - b.price)[0];
const hall = STATION_SHOPS.find((s) => s.id === SHIP_BUILD_SHOP_ID);

/** What a part costs on the station of the Ship Hall, where it is bought and fitted in one step. */
const priceOf = (part: string, shelves: Means["shelves"]) =>
  Math.min(
    ...STATION_SHOPS.filter(
      (s: StationShop) => s.planId === hall?.planId && !s.faction,
    ).flatMap((shop) =>
      shopOffers(shop)
        .filter((o) => o.definitionId === shipPartItemId(part))
        .map((offer) => {
          const row = shelves?.find(
            (s) => s.shopId === shop.id && wareKey(s) === wareKey(offer),
          );
          if (!row) return offer.price;
          const now = BigInt(Date.now()) * 1000n,
            at = { shop, offer };
          return askPrice(
            at,
            shelfNow(row, at, now, SHOP_TERMS).quantity,
            SHOP_TERMS,
          );
        }),
    ),
  );

const needs = new WeakMap<ShipPrefabDocumentV1, readonly string[]>();
/** Mining equipment in reverse purchase order, including any cooling and spare controls needed. */
export function miningParts({
  doc,
  catalog,
}: NonNullable<Means["ship"]>): readonly string[] {
  let parts = needs.get(doc);
  if (!parts) {
    const free = -prefabStats(doc, catalog).heatBalanceW / 1000;
    parts =
      (shipPart(shipPartItemId(LASER))?.heat.activeKw ?? 0) > free
        ? [LASER, RADIATOR]
        : [LASER];
    const { add } = plannedControls(doc, catalog.revision, parts);
    if (add) parts = [...parts, ...Array<string>(add).fill(SMALL_CORE)];
    needs.set(doc, parts);
  }
  return parts;
}
const count = (n: number) => n.toLocaleString("en-AU");
/** "1,300 of 4,400 cr". */
const of = (have: number, price: number, money: string) =>
  `${count(have)} of ${moneyText(money, price)}`;

export function nextGoal(at: Means): string | undefined {
  const arms = at.stations.find((s) => s.planId === quartermaster?.planId);
  if (
    gun &&
    quartermaster &&
    arms &&
    at.chits &&
    !at.betterGun &&
    // Whoever paid that much here has bought something, wherever it lies now.
    at.chits.earned - at.chits.balance < gun.price
  ) {
    const keeper = npcProfile(npcId(quartermaster.planId, quartermaster.id));
    // The box follows the player to every station, so it says which one.
    const who =
      nameText(keeper?.name ?? quartermaster.name) +
      (arms.name ? ` on ${nameText(arms.name)}` : "");
    return at.chits.balance < gun.price
      ? `Next goal: a better gun, ${of(at.chits.balance, gun.price, chitsOf(quartermaster.faction!))} from ${CHIT_FACTIONS[quartermaster.faction!].name} jobs · Ask ${who}.`
      : `You can pay for a better gun. Ask ${who}.`;
  }
  // Before the ship is known there is no telling what it lacks.
  if (!at.ship || !hall || !at.stations.some((s) => s.planId === hall.planId))
    return undefined;
  if (!at.ship.doc.authoredGameplay && !miningLasers(at.ship.doc).length) {
    const parts = miningParts(at.ship),
      first = parts[parts.length - 1]!,
      price = priceOf(first, at.shelves),
      name =
        first === SMALL_CORE
          ? "a small computer core for the mining laser"
          : first === RADIATOR
            ? "a radiator for the mining laser"
            : "a mining laser";
    return at.credits < price
      ? `Next goal: ${name}, ${of(at.credits, price, CREDITS)}.`
      : `You can pay for ${name}. The ${nameText(hall.name)} fits it to your ship.`;
  }
  const next = at.plans?.highestPlan === "S" ? at.plans.next : undefined;
  if (!next) return undefined;
  if (next.canClaim)
    return `The plan for medium ships is ready for you at the ${nameText(hall.name)}.`;
  return next.xpHave < next.xpNeed
    ? `Next goal: the plan for medium ships, ${count(next.xpHave)} of ${count(next.xpNeed)} experience.`
    : `Next goal: the plan for medium ships. The ${nameText(hall.name)} says what is missing.`;
}

/** What the player has, from the rows that the server shows them. */
export function readMeans(
  c: Pick<DbConnection, "db">,
  items: readonly { readonly id: string; readonly definitionId: string }[],
  ship: Means["ship"],
  stations: Means["stations"],
): Means {
  const faction = quartermaster?.faction,
    [plans] = c.db.ownHullPlans.iter();
  return {
    stations,
    credits: purse(c, CREDITS)?.balance ?? 0,
    chits:
      faction && !atWarWith(c, faction)
        ? purse(c, chitsOf(faction))
        : undefined,
    betterGun: items.some((item) => {
      const mode = weaponDefinitionOf(item)?.mode;
      return (
        mode &&
        mode !== "melee" &&
        mode !== "thrown" &&
        (itemRollOf(item)?.quality ?? "common") !== "common"
      );
    }),
    ship,
    shelves: [...(c.db.visibleShopShelves?.iter() ?? [])],
    plans: plans && (JSON.parse(plans.summaryJson) as HullPlanStatus),
  };
}

/** The goal stands under an idea and under "Find more work", and beside a crate in transit. */
export function withGoal(
  quests: readonly QuestView[],
  goal: string | undefined,
): readonly QuestView[] {
  return !goal ||
    quests.some(
      (q) =>
        !q.idea &&
        !q.id.startsWith("work:") &&
        !(
          q.id.startsWith(HAUL_QUEST) &&
          !q.ready &&
          !q.failed &&
          (q.leftS === undefined || q.leftS >= 3600)
        ),
    )
    ? quests
    : [
        ...quests,
        {
          ...{ id: "goal", name: "", giver: "", place: "", level: 1 },
          ...{ parts: [], steps: [{ text: goal, done: false }], idea: true },
          ...{ reward: { money: [], items: [] }, ready: false },
          ...{ tracked: true, way: false },
        },
      ];
}
