import { SKILL_RANKS } from "@sidereal/content/progression";
/**
 * Server authority for hull plan licences, crafted trial deliveries, unlocks, and ship size changes (#987).
 *
 * Rules & conditions:
 * - XS and S are owned by every character at the start.
 * - The numbers live in `@sidereal/content/hull-plans` (owner decision 2026-12-25). Every plan is open
 *   to everybody; `HULL_PLANS_TESTER_ONLY_ABOVE_S` would close those above S to all but testers.
 * - An owner who already owns a ship larger than their plan keeps it and may repair or change it
 *   within its own size class; only a new ship or a size-up requires the larger plan.
 * - XP credit flows through a single hook in `progression.ts` (`writePay`), starting from 0 at release.
 * - Trial deliveries accept ONLY crafted production-chain ship materials (`SHIP_GOODS` with
 *   `CRAFTED_ITEM_SOURCE`), never bought shop goods sent in a circle.
 */
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { isShipGoods, SHIP_GOODS } from "@sidereal/content/factory-goods";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import { validateShipPrefab } from "@sidereal/content/ship-prefab";
import {
  HULL_PLANS_TESTER_ONLY_ABOVE_S,
  HULL_PLAN_REQUIREMENTS,
  canUseHullPlanSize,
  hullPlanProgress,
  hullPlanSpec,
  isHullPlanId,
  nextHullPlan,
  normalizeHighestPlan,
  type BerthedShipPlanInfo,
  type BerthedShipPlanOption,
  type HullPlanId,
  type HullPlanStatus,
  type HullPlanTrialStock,
  type HullPlanTrialStockItem,
} from "@sidereal/sim/hull-plans";
import type { HullPlanWay } from "@sidereal/content/hull-plans";
import { skillProgress } from "@sidereal/sim/progression";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { shipFacts } from "@sidereal/sim/ship-facts";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { activeCharacterFor } from "./active-character";
import { connectedActor } from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { gridStorageOf } from "./grid-storage";
import { settleAmmoStores } from "./ship-ammo-stores";
import type { ownHullPlansProjection } from "./hull-plan-tables";
import {
  matchStorage,
  moveStorage,
  nextRevision,
  rebuild,
  settleStorage,
  shipInBerth,
} from "./ship-build";
import { shipBuildId } from "./ship-feature-qualification";
import { shipPrefabBinding } from "./ship-logic";
import { isShipOperator } from "./ship-operator";
import { publishedShipExterior } from "./shared-world-views";
import { craftedFreight, freightRow, takeFreight } from "./station-freight";
import { requireOpen, servedAt, stationOfShopInView } from "./station-shops";
import { fleetOf } from "./station-yard";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<
  ViewCtx<InferSchema<typeof world>>,
  "db" | "sender" | "env"
>;
type Db = Context["db"];
type Actor = ReturnType<typeof connectedActor>;
type HullPlansViewRow = Infer<typeof ownHullPlansProjection>;

const COMMON = "common";
const MAX_HULL_PLAN_RECEIPTS = 128;

function fail(message: string): never {
  throw new SenderError(message);
}

/** Same tester/operator gate as jump gates while `HULL_PLANS_TESTER_ONLY_ABOVE_S` is enabled. */
export function canUsePlansAboveS(
  ctx: Pick<ReadContext, "db" | "sender">,
): boolean {
  if (!HULL_PLANS_TESTER_ONLY_ABOVE_S) return true;
  return isShipOperator(ctx) || !!ctx.db.stationTester?.owner.find(ctx.sender);
}

function planRowOf(db: ReadContext["db"], characterId: string) {
  return (
    db.characterHullPlan?.characterId.find(characterId) ?? {
      characterId,
      highestPlan: "S",
      planXpSinceUnlock: 0n,
      trialDeliveredKg: 0n,
      researchDelivered: 0n,
      revision: 0n,
      updatedMicros: 0n,
      waysJson: "{}",
      madeKg: 0n,
    }
  );
}

type Ways = Partial<Record<HullPlanWay, number>>;
const waysOf = (row: { waysJson: string }): Ways => JSON.parse(row.waysJson);

function savePlanRow(ctx: Context, row: ReturnType<typeof planRowOf>) {
  if (ctx.db.characterHullPlan.characterId.find(row.characterId)) {
    ctx.db.characterHullPlan.characterId.update(row);
  } else {
    ctx.db.characterHullPlan.insert(row);
  }
}

/** Single server XP hook called from `progression.ts` (`writePay`).
 * Credits non-daily-bonus earned XP toward the next hull plan (starting from 0 at release,
 * continuing past level 50, stopping once XL is owned). */
export function creditHullPlanXp(
  ctx: Context,
  characterId: string,
  earned: number,
  way: HullPlanWay,
) {
  if (!ctx.db.characterHullPlan || !(earned >= 1)) return;
  const row = planRowOf(ctx.db, characterId);
  const highest = normalizeHighestPlan(row.highestPlan);
  if (!nextHullPlan(highest)) return;
  savePlanRow(ctx, {
    ...row,
    highestPlan: highest,
    planXpSinceUnlock: row.planXpSinceUnlock + BigInt(Math.floor(earned)),
    waysJson: JSON.stringify({
      ...waysOf(row),
      [way]: (waysOf(row)[way] ?? 0) + Math.floor(earned),
    }),
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Machines finished goods to the orders of this character. */
export function noteShipGoodsMade(
  ctx: Context,
  characterId: string,
  definitionId: string,
  units: number,
) {
  if (!ctx.db.characterHullPlan || !isShipGoods(definitionId) || units < 1)
    return;
  const row = planRowOf(ctx.db, characterId);
  if (!nextHullPlan(normalizeHighestPlan(row.highestPlan))) return;
  savePlanRow(ctx, {
    ...row,
    madeKg: row.madeKg + BigInt(units * kgOf(definitionId)),
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
const kgOf = (definitionId: string) =>
  Math.max(1, Math.round(inventoryDefinition(definitionId).massKg || 1));

/** Finished research counts toward the shipyard work of the next hull plan (#465). */
export function creditHullPlanResearch(
  ctx: Context,
  characterId: string,
  data: number,
) {
  if (!ctx.db.characterHullPlan) return;
  const row = planRowOf(ctx.db, characterId),
    highest = normalizeHighestPlan(row.highestPlan);
  if (!nextHullPlan(highest)) return;
  savePlanRow(ctx, {
    ...row,
    highestPlan: highest,
    researchDelivered: row.researchDelivered + BigInt(data),
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function skillRanksOf(db: ReadContext["db"], characterId: string): number[] {
  if (!db.characterSkill) return [];
  return [...db.characterSkill.by_character.filter(characterId)].map(
    (s) => skillProgress(Number(s.experience), SKILL_RANKS).rank,
  );
}

function hullPlanStatusFromRow(
  ctx: Pick<ReadContext, "db" | "sender">,
  characterId: string,
  row: ReturnType<typeof planRowOf>,
): HullPlanStatus {
  return hullPlanProgress({
    highestPlan: normalizeHighestPlan(row.highestPlan),
    xpSinceUnlock: Number(row.planXpSinceUnlock),
    trialDeliveredKg: Number(row.trialDeliveredKg),
    researchDelivered: Number(row.researchDelivered),
    ways: waysOf(row),
    skillRanks: skillRanksOf(ctx.db, characterId),
    canUseAboveS: canUsePlansAboveS(ctx),
  });
}

/** Computes the authoritative `HullPlanStatus` for an actor (respecting tester gate). */
export function hullPlanStatusFor(
  ctx: Pick<ReadContext, "db" | "sender">,
  characterId: string,
): HullPlanStatus {
  return hullPlanStatusFromRow(
    ctx,
    characterId,
    planRowOf(ctx.db, characterId),
  );
}

/** Why somebody cannot have a ship of that size: they have not earned its hull plan. */
export function shipSizeProblem(
  ctx: Pick<ReadContext, "db" | "sender">,
  characterId: string,
  currentSizeClass: HullPlanId | undefined,
  targetSizeClass: HullPlanId,
): string | undefined {
  const row = planRowOf(ctx.db, characterId);
  const check = canUseHullPlanSize({
    currentSizeClass,
    targetSizeClass,
    highestPlan: normalizeHighestPlan(row.highestPlan),
    canUseAboveS: canUsePlansAboveS(ctx),
  });
  return check.ok ? undefined : check.reason;
}
/** Enforces hull plan licence rules: edits keeping the ship's size class are always allowed;
 * only a new ship or sizing UP requires the larger plan (and tester gate above S). */
export function assertShipSizeAllowed(
  ...args: Parameters<typeof shipSizeProblem>
) {
  const problem = shipSizeProblem(...args);
  if (problem) fail(problem);
}

// ------------------------------------------------------------------ receipts

function checkHullPlanReceipt(
  ctx: Context,
  characterId: string,
  operationId: string,
  request: string,
): { id: string; replay: boolean } {
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(operationId)) fail("Invalid operation ID");
  const id = JSON.stringify([characterId, operationId]);
  const prior = ctx.db.hullPlanReceipt.id.find(id);
  if (prior) {
    if (prior.request !== request)
      fail("Operation ID reused with a different request");
    return { id, replay: true };
  }
  return { id, replay: false };
}

function writeHullPlanReceipt(
  ctx: Context,
  receipt: {
    id: string;
    characterId: string;
    operationId: string;
    kind: string;
    request: string;
    summaryJson: string;
  },
) {
  const rows = [
    ...ctx.db.hullPlanReceipt.by_character.filter(receipt.characterId),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (rows.length >= MAX_HULL_PLAN_RECEIPTS)
    ctx.db.hullPlanReceipt.id.delete(rows.shift()!.id);
  ctx.db.hullPlanReceipt.insert({
    ...receipt,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------------------ crafted trial delivery

const madeText = (madeKg: bigint) =>
  `Only what machines made to your own orders counts. ${madeKg ? `That is ${madeKg.toLocaleString("en-US")} kg so far.` : "You have made nothing yet."}`;

function isCraftedItem(db: ReadContext["db"], itemId: string): boolean {
  return (
    db.inventoryItemPin.itemId.find(itemId)?.source === CRAFTED_ITEM_SOURCE ||
    db.itemRoll?.itemId.find(itemId)?.source === CRAFTED_ITEM_SOURCE
  );
}

export function bumpShipContainer(ctx: Context, containerId: string) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
  const cargo = ctx.db.shipCargoContainer.id.find(containerId);
  const nextRev =
    (scope && cargo
      ? scope.revision > cargo.revision
        ? scope.revision
        : cargo.revision
      : (scope?.revision ?? cargo?.revision ?? 0n)) + 1n;
  if (cargo)
    ctx.db.shipCargoContainer.id.update({
      ...cargo,
      revision: nextRev,
      updatedMicros: now,
    });
  if (scope)
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: nextRev,
    });
}

type OwnedDockedShip = {
  ship: NonNullable<ReturnType<Db["ship"]["id"]["find"]>>;
  claim: NonNullable<ReturnType<Db["stationBerthClaim"]["shipId"]["find"]>>;
};

/** Actor-owned ships docked at this station. Queries `ship.by_owner` + PK on
 * `station_berth_claim` so unrelated ships docking/undocking at the same station
 * never scan or invalidate `own_hull_plans`. */
function ownDockedShipsAt(
  db: ReadContext["db"],
  actor: Pick<Actor, "owner">,
  stationId: string,
): OwnedDockedShip[] {
  const byOwner = db.ship?.by_owner;
  const out: OwnedDockedShip[] = [];
  if (byOwner && db.stationBerthClaim) {
    for (const ship of byOwner.filter(actor.owner)) {
      const claim = db.stationBerthClaim.shipId.find(ship.id);
      if (claim?.stationId === stationId && claim.phase === "docked") {
        out.push({ ship, claim });
      }
    }
  } else {
    for (const claim of db.stationBerthClaim.by_station.filter(stationId)) {
      if (claim.phase !== "docked") continue;
      const ship = db.ship.id.find(claim.shipId);
      if (ship?.owner.isEqual(actor.owner)) out.push({ ship, claim });
    }
  }
  out.sort((a, b) => a.ship.id.localeCompare(b.ship.id));
  return out;
}

function trialContainers(
  db: ReadContext["db"],
  actor: Pick<Actor, "id" | "owner">,
  stationId: string,
  docked?: readonly OwnedDockedShip[],
): { id: string; shipId?: string }[] {
  const seen = new Set<string>();
  const out: { id: string; shipId?: string }[] = [];
  const push = (id: string, shipId?: string) => {
    if (seen.has(id)) return;
    const c = db.inventoryContainer.id.find(id);
    if (!c || c.kind !== "grid") return;
    seen.add(id);
    out.push({ id, shipId });
  };
  // Docked ships owned by this actor at this station (their cargo grids, #1241).
  const dockedShips = (docked ?? ownDockedShipsAt(db, actor, stationId))
    .map((entry) => entry.ship.id)
    .sort();
  for (const shipId of dockedShips) {
    for (const { container } of gridStorageOf(db, shipId))
      push(container.id, shipId);
  }
  // Personal pockets & equipped bags.
  for (const c of db.inventoryContainer.by_character.filter(actor.id))
    push(c.id, undefined);
  return out;
}

export interface DeliverHullPlanTrialArgs {
  definitionId: string;
  quantity: number;
  operationId: string;
}

/**
 * Accepts crafted production-chain ship materials (`SHIP_GOODS` with `CRAFTED_ITEM_SOURCE`)
 * at the Ship Hall counter toward the character's next hull plan trial. Bought shop goods are
 * refused so credits alone cannot buy a plan. Delivered material is kept by the yard.
 */
export function deliverHullPlanTrial(
  ctx: Context,
  args: DeliverHullPlanTrialArgs,
) {
  const actor = connectedActor(ctx);
  if (!canUsePlansAboveS(ctx))
    fail("Hull plans above S are currently only open to testers");
  const { definitionId, quantity } = args;
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    fail("Deliver at least 1 unit");
  if (!isShipGoods(definitionId))
    fail(
      "Only real ship materials from production chains count toward a hull plan trial",
    );

  const operationId = `hull-plan-trial:${args.operationId}`;
  const request = JSON.stringify([definitionId, quantity]);
  const receipt = checkHullPlanReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  const { stationId } = place;

  const row = planRowOf(ctx.db, actor.id);
  const highest = normalizeHighestPlan(row.highestPlan);
  const next = nextHullPlan(highest);
  if (!next) fail("You already own every hull plan");
  const req = HULL_PLAN_REQUIREMENTS[next];
  const remainingKg = Math.max(0, req.trialKg - Number(row.trialDeliveredKg));
  if (remainingKg <= 0)
    fail(`Trial material for plan ${next} is already complete`);

  const def = inventoryDefinition(definitionId);
  const unitMassKg = kgOf(definitionId);
  const maxUnitsNeeded = Math.ceil(remainingKg / unitMassKg);
  const want = Math.min(quantity, maxUnitsNeeded);

  // Count crafted vs non-crafted available so we give an unambiguous error when only bought goods exist.
  const containers = trialContainers(ctx.db, actor, stationId);
  let craftedHave = 0;
  let uncraftedHave = 0;

  const freight = freightRow(ctx, actor.id, stationId, definitionId, COMMON);
  if (freight && freight.quantity > 0) {
    craftedHave = craftedFreight(ctx.db, freight);
    uncraftedHave = freight.quantity - craftedHave;
  }
  for (const { id: containerId } of containers) {
    for (const item of ctx.db.inventoryItem.by_container.filter(containerId)) {
      if (item.definitionId !== definitionId || item.equipmentSlot) continue;
      if ([...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length)
        continue;
      const qty = item.quantity ?? 1;
      if (isCraftedItem(ctx.db, item.id)) craftedHave += qty;
      else uncraftedHave += qty;
    }
  }

  if (craftedHave <= 0) {
    if (uncraftedHave > 0)
      fail(
        "Only materials made in production chains count toward a hull plan trial",
      );
    fail(`You have no crafted ${def.name} here`);
  }
  if (craftedHave < want) {
    fail(`You only have ${craftedHave} crafted ${def.name} here`);
  }

  if (row.madeKg < BigInt(want * unitMassKg)) fail(madeText(row.madeKg));

  // Atomically deduct `want` units from crafted sources only.
  let left = want;
  const touchedShipContainers = new Set<string>();
  const touchedShips = new Set<string>();
  let touchedPersonal = false;

  const waiting = freight ? craftedFreight(ctx.db, freight) : 0;
  if (freight && waiting) {
    const take = Math.min(left, waiting);
    takeFreight(ctx, freight, take, take);
    left -= take;
  }
  for (const { id: containerId, shipId } of containers) {
    if (left <= 0) break;
    const items = [...ctx.db.inventoryItem.by_container.filter(containerId)]
      .filter(
        (i) =>
          i.definitionId === definitionId &&
          !i.equipmentSlot &&
          isCraftedItem(ctx.db, i.id) &&
          ![...ctx.db.inventoryContainer.by_parent_item.filter(i.id)].length,
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const item of items) {
      if (left <= 0) break;
      const have = item.quantity ?? 1;
      const take = Math.min(left, have);
      if (take < have) {
        ctx.db.inventoryItem.id.update({ ...item, quantity: have - take });
      } else {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
        ctx.db.inventoryItemPin.itemId.delete(item.id);
      }
      left -= take;
      if (shipId) {
        touchedShipContainers.add(containerId);
        touchedShips.add(shipId);
      } else {
        touchedPersonal = true;
      }
    }
  }
  if (left > 0) fail(`You only have ${want - left} crafted ${def.name} here`);

  for (const cid of touchedShipContainers) bumpShipContainer(ctx, cid);
  for (const sid of touchedShips) markShipFlightDirty(ctx, sid);
  if (touchedPersonal) {
    const st = ctx.db.inventoryState.characterId.find(actor.id);
    if (st)
      ctx.db.inventoryState.characterId.update({
        ...st,
        revision: st.revision + 1n,
      });
  }

  const deliveredKg = BigInt(want * unitMassKg);
  savePlanRow(ctx, {
    ...row,
    highestPlan: highest,
    trialDeliveredKg: row.trialDeliveredKg + deliveredKg,
    madeKg: row.madeKg - deliveredKg,
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeHullPlanReceipt(ctx, {
    id: receipt.id,
    characterId: actor.id,
    operationId,
    kind: "trial",
    request,
    summaryJson: JSON.stringify({
      nextPlan: next,
      definitionId,
      units: want,
      deliveredKg: Number(deliveredKg),
    }),
  });
}

// ------------------------------------------------------------------ claim plan

export function claimHullPlan(ctx: Context, args: { operationId: string }) {
  const actor = connectedActor(ctx);
  if (!canUsePlansAboveS(ctx))
    fail("Hull plans above S are currently only open to testers");
  const operationId = `hull-plan-claim:${args.operationId}`;
  const request = JSON.stringify([actor.id]);
  const receipt = checkHullPlanReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);

  const status = hullPlanStatusFor(ctx, actor.id);
  if (!status.next) fail("You already own every hull plan");
  if (!status.next.canClaim) fail(status.next.missing[0] ?? "Not ready yet");

  const row = planRowOf(ctx.db, actor.id);
  savePlanRow(ctx, {
    characterId: actor.id,
    highestPlan: status.next.plan,
    planXpSinceUnlock: 0n,
    waysJson: "{}",
    trialDeliveredKg: 0n,
    researchDelivered: 0n,
    madeKg: row.madeKg,
    revision: row.revision + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeHullPlanReceipt(ctx, {
    id: receipt.id,
    characterId: actor.id,
    operationId,
    kind: "claim",
    request,
    summaryJson: JSON.stringify({
      unlocked: status.next.plan,
      previous: status.highestPlan,
    }),
  });
}

// ------------------------------------------------------------------ resize ship plan

export interface ResizeShipPlanArgs {
  shipId: string;
  expectedInstanceRevision: bigint;
  targetSizeClass: string;
  operationId: string;
}

/**
 * Moves a berthed ship's hull plan up (when its owner holds that plan) or down (when it fits),
 * keeping ship UUID, name, parts, containers, and items in place (#987).
 */
export function resizeShipPlan(ctx: Context, args: ResizeShipPlanArgs) {
  const { db } = ctx;
  const actor = connectedActor(ctx);
  const { shipId, targetSizeClass } = args;
  if (!isHullPlanId(targetSizeClass))
    fail(`Unknown hull plan size: ${targetSizeClass}`);

  const operationId = `ship-resize-plan:${args.operationId}`;
  const request = JSON.stringify([
    shipId,
    args.expectedInstanceRevision.toString(),
    targetSizeClass,
  ]);
  const receipt = checkHullPlanReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;

  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  const { stationId } = place;

  const berthed = shipInBerth(ctx, actor, stationId, shipId);
  if (db.shipBuildQueue?.shipId.find(shipId))
    fail("A build queue is already running on this ship");
  const { design, catalog, instance } = berthed;
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Your ship has changed since. Open it again");
  if (design.sizeClass === targetSizeClass)
    fail(`Your ship is already size ${targetSizeClass}`);

  assertShipSizeAllowed(ctx, actor.id, design.sizeClass, targetSizeClass);

  const after = { ...design, sizeClass: targetSizeClass };
  const errors = validateShipPrefab(after, catalog).filter(
    (i) => i.severity === "error",
  );
  if (errors.length) fail(errors[0]!.message);

  const storage = matchStorage(ctx, berthed, after);
  const revision = nextRevision(instance, request);
  moveStorage(ctx, berthed, storage);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  settleAmmoStores(ctx, shipId);

  db.shipBuild.insert({
    id: shipBuildId(shipId, revision),
    shipId,
    blueprintSha256: built.blueprintSha256,
    stationId,
    characterId: actor.id,
    operationId,
    commands: "[]",
    parts: JSON.stringify({ own: {}, bought: [], back: {} }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    credits: 0n,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeHullPlanReceipt(ctx, {
    id: receipt.id,
    characterId: actor.id,
    operationId,
    kind: "resize",
    request,
    summaryJson: JSON.stringify({
      shipId,
      from: design.sizeClass,
      to: targetSizeClass,
      revision: revision.toString(),
    }),
  });
}

// ------------------------------------------------------------------ view helpers

function trialStockAtStation(
  ctx: ReadContext,
  actor: Pick<Actor, "id" | "owner">,
  stationId: string,
  status: HullPlanStatus,
  made: bigint,
  docked: readonly OwnedDockedShip[],
): HullPlanTrialStock | undefined {
  const { db } = ctx;
  const next = status.next;
  if (!next) return undefined;
  const remainingKg = Math.max(0, next.trialKgNeed - next.trialKgHave);
  if (next.shipyardWorkDone || remainingKg === 0) {
    return {
      items: [],
      totalCraftedKg: 0,
      totalBoughtOnlyKg: 0,
      remainingKg: 0,
      emptyReason: "Shipyard work for this plan is complete.",
    };
  }
  const containers = trialContainers(db, actor, stationId, docked);
  const craftedByDef = new Map<string, number>();
  const boughtByDef = new Map<string, number>();
  for (const defId of SHIP_GOODS) {
    const freight = freightRow(ctx, actor.id, stationId, defId, COMMON);
    if (freight && freight.quantity > 0) {
      const madeFreight = craftedFreight(db, freight);
      craftedByDef.set(defId, madeFreight);
      boughtByDef.set(defId, freight.quantity - madeFreight);
    }
  }
  for (const container of containers) {
    for (const item of db.inventoryItem.by_container.filter(container.id)) {
      if (!isShipGoods(item.definitionId) || item.equipmentSlot) continue;
      const def = inventoryDefinition(item.definitionId);
      if (
        (!def || def.storage || def.reservoir) &&
        [...db.inventoryContainer.by_parent_item.filter(item.id)].length
      )
        continue;
      const qty = item.quantity ?? 1;
      if (qty <= 0) continue;
      if (isCraftedItem(db, item.id)) {
        craftedByDef.set(
          item.definitionId,
          (craftedByDef.get(item.definitionId) ?? 0) + qty,
        );
      } else {
        boughtByDef.set(
          item.definitionId,
          (boughtByDef.get(item.definitionId) ?? 0) + qty,
        );
      }
    }
  }
  const madeKg = Number(made);
  const items: HullPlanTrialStockItem[] = [];
  let totalCraftedKg = 0;
  let totalBoughtOnlyKg = 0;
  for (const defId of SHIP_GOODS) {
    const craftedKg = craftedByDef.get(defId) ?? 0;
    const boughtKg = boughtByDef.get(defId) ?? 0;
    totalCraftedKg += craftedKg;
    totalBoughtOnlyKg += boughtKg;
    if (craftedKg > 0) {
      items.push({
        definitionId: defId,
        name: inventoryDefinition(defId)?.name ?? defId,
        craftedKg,
        deliverKg: Math.min(craftedKg, remainingKg, madeKg),
      });
    }
  }
  let emptyReason: string | undefined;
  if (items.length === 0) {
    emptyReason =
      totalBoughtOnlyKg > 0
        ? `Only crafted ship material counts. You have ${totalBoughtOnlyKg.toLocaleString("en-US")} kg of bought shop goods here, which cannot be used.`
        : "No crafted ship material here. Bring crafted alloy sheets, frames, seals, wire, paint or glass in your pack, hold, crates or station freight.";
  } else if (!madeKg) emptyReason = madeText(made);
  return {
    items,
    totalCraftedKg,
    totalBoughtOnlyKg,
    remainingKg,
    emptyReason,
  };
}

type Binding = NonNullable<ReturnType<typeof shipPrefabBinding>>;
const sizeProblems = new WeakMap<object, Map<HullPlanId, string>>();
/** Why this ship does not fit a size, or "". Checked once for each design, which is a slow check. */
function sizeProblem({ doc, catalog }: Binding, sizeClass: HullPlanId) {
  let known = sizeProblems.get(doc);
  if (!known) sizeProblems.set(doc, (known = new Map()));
  let problem = known.get(sizeClass);
  if (problem === undefined) {
    problem =
      validateShipPrefab({ ...doc, sizeClass }, catalog).find(
        (i) => i.severity === "error",
      )?.message ?? "";
    known.set(sizeClass, problem);
  }
  return problem;
}

function berthedShipsAtStation(
  ctx: ReadContext,
  status: HullPlanStatus,
  docked: readonly OwnedDockedShip[],
): BerthedShipPlanInfo[] {
  const { db } = ctx;
  const out: BerthedShipPlanInfo[] = [];
  for (const { ship, claim } of docked) {
    const inst = db.constructionInstance?.id.find(claim.shipId);
    const binding = shipPrefabBinding(db, claim.shipId);
    if (!inst || !binding) continue;
    const current = binding.doc.sizeClass as HullPlanId;
    const outside = publishedShipExterior(db, claim.shipId);
    const queueRunning = !!db.shipBuildQueue?.shipId.find(claim.shipId);
    const options: BerthedShipPlanOption[] = [];
    for (const owned of status.owned) {
      if (owned.id === current) continue;
      const spec = hullPlanSpec(owned.id);
      if (queueRunning) {
        options.push({
          plan: owned.id,
          label: spec.label,
          maxLengthM: spec.maxLengthM,
          maxWidthM: spec.maxWidthM,
          maxMount: spec.maxMount,
          ok: false,
          reason: "A build queue is already running on this ship",
        });
        continue;
      }
      const allowed = canUseHullPlanSize({
        currentSizeClass: current,
        targetSizeClass: owned.id,
        highestPlan: status.highestPlan,
        canUseAboveS: !status.gatedAboveS,
      });
      if (!allowed.ok) {
        options.push({
          plan: owned.id,
          label: spec.label,
          maxLengthM: spec.maxLengthM,
          maxWidthM: spec.maxWidthM,
          maxMount: spec.maxMount,
          ok: false,
          reason: allowed.reason,
        });
        continue;
      }
      const problem = sizeProblem(binding, owned.id);
      options.push({
        plan: owned.id,
        label: spec.label,
        maxLengthM: spec.maxLengthM,
        maxWidthM: spec.maxWidthM,
        maxMount: spec.maxMount,
        ok: !problem,
        reason: problem || undefined,
      });
    }
    out.push({
      shipId: ship.id,
      name: ship.name || binding.doc.name || "Ship",
      currentSizeClass: current,
      instanceRevision: inst.revision.toString(),
      options,
      facts: shipFacts(binding.doc, binding.catalog),
      exterior: {
        asset: outside.publishedExteriorAssetId,
        revision: Number(outside.appearanceRevision),
      },
    });
  }
  return out;
}

// ------------------------------------------------------------------ view

/** Actor-scoped filtered view: exposes only the active character's own hull plans and progress. */
export function ownHullPlans(ctx: ReadContext): HullPlansViewRow[] {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const row = planRowOf(ctx.db, actor.id);
  const base = hullPlanStatusFromRow(ctx, actor.id, row);
  // Room check uses `station_seen`, so adjacent-room sight changes do not wake
  // this view; stock and berthed ships are only read while in the Ship Hall.
  const stationId = stationOfShopInView(ctx, SHIP_BUILD_SHOP_ID);
  let status: HullPlanStatus = base;
  if (stationId) {
    const docked = ownDockedShipsAt(ctx.db, actor, stationId);
    status = {
      ...base,
      trialStock: trialStockAtStation(
        ctx,
        actor,
        stationId,
        base,
        row.madeKg,
        docked,
      ),
      berthedShips: berthedShipsAtStation(ctx, base, docked),
      fleet: fleetOf(ctx.db, actor),
    };
  }
  return [
    {
      characterId: actor.id,
      highestPlan: status.highestPlan,
      canUseAboveS: !status.gatedAboveS,
      planXpSinceUnlock: row.planXpSinceUnlock,
      trialDeliveredKg: row.trialDeliveredKg,
      researchDelivered: row.researchDelivered,
      summaryJson: JSON.stringify(status),
      revision: row.revision,
    },
  ];
}
