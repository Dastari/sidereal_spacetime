/**
 * Server-authoritative salvage transfer and abort receipts (#3174, #3175).
 *
 * Writes bounded, structured `salvage-receipt-v1:` entries into the existing
 * private `ship_mining_notice` table (projected by `own_ship_mining_notice`)
 * only when the server actually commits a transfer or terminates a collection
 * job. Shared by salvage drones, tractor beams, and routed cargo-door delivery.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { crateNames } from "@sidereal/sim/cargo-containers";
import {
  SALVAGE_RECEIPT_TTL_MICROS,
  appendSalvageReceiptToMessage,
  formatSalvageReceiptSummary,
  type SalvageReceiptEntry,
  type SalvageReceiptItem,
  type SalvageReceiptLanded,
  type SalvageReceiptMethod,
  type SalvageReceiptOutcome,
} from "@sidereal/sim/salvage-receipt";
import type world from "./index";
import { roomOfContainer } from "./grid-storage";
import { itemDefinitions } from "./item-definitions";
import type { CollectPileDetailedResult } from "./salvage";

type Context = ReducerCtx<InferSchema<typeof world>>;

let lastReceiptMicros = -1n;
let receiptSeq = 0;

function nextReceiptId(now: bigint): string {
  if (now !== lastReceiptMicros) {
    lastReceiptMicros = now;
    receiptSeq = 0;
  }
  receiptSeq += 1;
  return `${now.toString()}:${receiptSeq}`;
}

function publicSalvageId(salvageId: string): string {
  return salvageId.startsWith("floor:") ? salvageId.slice(6) : salvageId;
}

function resolveCrateDisplay(
  ctx: Context,
  shipId: string,
  containerId: string,
  names: ReadonlyMap<string, string>,
): { containerName: string; room?: string } {
  const crate = ctx.db.shipCargoContainer?.id.find(containerId);
  const container = ctx.db.inventoryContainer?.id.find(containerId);
  const containerName =
    names.get(containerId) || crate?.label || container?.name || "Cargo crate";
  let room: string | undefined;
  if (container && ctx.db.constructionInstance) {
    try {
      room = roomOfContainer(ctx.db, shipId, container) || undefined;
    } catch {
      room = undefined;
    }
  }
  return { containerName, room };
}

function writeReceipt(ctx: Context, entry: SalvageReceiptEntry, now: bigint) {
  const table = ctx.db.shipMiningNotice;
  if (!table) return;
  const existing = table.shipId.find(entry.shipId);
  const message = appendSalvageReceiptToMessage(existing?.message, entry, now);
  const row = {
    shipId: entry.shipId,
    message,
    updatedMicros: now,
    expiresMicros: now + SALVAGE_RECEIPT_TTL_MICROS,
  };
  if (existing) table.shipId.update(row);
  else table.insert(row);
}

/**
 * Record an authoritative private receipt after `collectPileDetailed` commits.
 * Emits `success`, `partial`, or `failed` strictly from committed DB transfers.
 */
export function recordSalvageTransferReceipt(
  ctx: Context,
  input: {
    readonly shipId: string;
    readonly salvageId: string;
    readonly method: SalvageReceiptMethod;
    readonly sourceName: string;
    readonly delivery: CollectPileDetailedResult;
    readonly stopReason?: string;
    readonly continuing?: boolean;
    readonly now?: bigint;
  },
): SalvageReceiptEntry {
  const now = input.now ?? ctx.timestamp.microsSinceUnixEpoch;
  const { shipId, method, sourceName, delivery, stopReason, continuing } =
    input;
  const names = ctx.db.shipCargoContainer?.by_ship
    ? crateNames(ctx.db.shipCargoContainer.by_ship.filter(shipId))
    : new Map<string, string>();
  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;

  const items: SalvageReceiptItem[] | undefined = delivery.transfers.length
    ? delivery.transfers.map((t) => {
        const def = defs?.find({ id: t.itemId, definitionId: t.definitionId });
        const { containerName, room } = resolveCrateDisplay(
          ctx,
          shipId,
          t.containerId,
          names,
        );
        return {
          definitionId: t.definitionId,
          name: def?.name ?? t.definitionId,
          units: t.units,
          grade: t.grade,
          containerId: t.containerId,
          containerName,
          ...(room ? { room } : {}),
          ...(t.stacked ? { stacked: true } : {}),
        };
      })
    : undefined;

  let landed: SalvageReceiptLanded | undefined;
  if (delivery.landed) {
    if (delivery.landed.kind === "crate") {
      const { containerName, room } = resolveCrateDisplay(
        ctx,
        shipId,
        delivery.landed.containerId,
        names,
      );
      landed = {
        kind: "crate",
        containerId: delivery.landed.containerId,
        label: containerName || delivery.landed.label,
        ...(room ? { room } : {}),
        itemCount: delivery.landed.itemCount,
      };
    } else {
      const beside = delivery.landed.besideContainerId
        ? resolveCrateDisplay(
            ctx,
            shipId,
            delivery.landed.besideContainerId,
            names,
          )
        : undefined;
      landed = {
        kind: "item",
        containerId: delivery.landed.containerId,
        label: delivery.landed.label,
        ...(beside?.room ? { room: beside.room } : {}),
        ...(beside?.containerName
          ? { besideContainerName: beside.containerName }
          : {}),
      };
    }
  }

  const outcome: SalvageReceiptOutcome =
    delivery.moved === 0
      ? "failed"
      : delivery.remainingItems > 0 || continuing || stopReason
        ? "partial"
        : "success";

  const reason =
    outcome === "success"
      ? undefined
      : stopReason ||
        (outcome === "failed" ? "Could not store salvage" : undefined);

  const summary = formatSalvageReceiptSummary({
    method,
    outcome,
    continuing: outcome === "partial" ? Boolean(continuing) : undefined,
    sourceName,
    reason,
    items,
    landed,
    remainingItems: delivery.remainingItems,
  });

  const entry: SalvageReceiptEntry = {
    id: nextReceiptId(now),
    shipId,
    salvageId: publicSalvageId(input.salvageId),
    method,
    outcome,
    ...(outcome === "partial" && continuing ? { continuing: true } : {}),
    atMicros: now.toString(),
    sourceName,
    title: summary.title,
    detail: summary.detail,
    ...(reason ? { reason } : {}),
    ...(items ? { items } : {}),
    ...(landed ? { landed } : {}),
    ...(delivery.remainingItems > 0
      ? { remainingItems: delivery.remainingItems }
      : {}),
  };

  writeReceipt(ctx, entry, now);
  return entry;
}

/**
 * Record an authoritative private refusal/abort receipt when a salvage drone or
 * tractor beam stops without committing a transfer.
 */
export function recordSalvageAbortReceipt(
  ctx: Context,
  input: {
    readonly shipId: string;
    readonly salvageId: string;
    readonly method: SalvageReceiptMethod;
    readonly sourceName: string;
    readonly reason: string;
    readonly now?: bigint;
  },
): SalvageReceiptEntry {
  const now = input.now ?? ctx.timestamp.microsSinceUnixEpoch;
  const summary = formatSalvageReceiptSummary({
    method: input.method,
    outcome: "failed",
    sourceName: input.sourceName,
    reason: input.reason,
  });
  const entry: SalvageReceiptEntry = {
    id: nextReceiptId(now),
    shipId: input.shipId,
    salvageId: publicSalvageId(input.salvageId),
    method: input.method,
    outcome: "failed",
    atMicros: now.toString(),
    sourceName: input.sourceName,
    title: summary.title,
    detail: summary.detail,
    reason: input.reason,
  };
  writeReceipt(ctx, entry, now);
  return entry;
}
