/**
 * Shared pure format, parser, and concise summary builder for server-confirmed
 * salvage collection receipts (drones and tractor beams, #3174 / #3175).
 *
 * Carried in the existing private `own_ship_mining_notice` view without adding
 * schema or generated bindings. Holds a bounded ring buffer of recent entries
 * so simultaneous drone/beam completions in the same tick never drop a receipt.
 */

export const SALVAGE_RECEIPT_PREFIX = "salvage-receipt-v1:";
export const SALVAGE_RECEIPT_MAX_ENTRIES = 6;
/** How long an entry stays in the per-ship ring buffer before pruning. */
export const SALVAGE_RECEIPT_TTL_MICROS = 15_000_000n;

export type SalvageReceiptMethod = "drone" | "beam";
export type SalvageReceiptOutcome = "success" | "partial" | "failed";

export interface SalvageReceiptItem {
  readonly definitionId: string;
  readonly name: string;
  readonly units: number;
  readonly grade: number;
  readonly containerId: string;
  readonly containerName: string;
  readonly room?: string;
  readonly stacked?: boolean;
}

export interface SalvageReceiptLanded {
  readonly kind: "crate" | "item";
  readonly containerId: string;
  readonly label: string;
  readonly room?: string;
  readonly itemCount?: number;
  readonly besideContainerName?: string;
}

export interface SalvageReceiptEntry {
  readonly id: string;
  readonly shipId: string;
  readonly salvageId: string;
  readonly method: SalvageReceiptMethod;
  readonly outcome: SalvageReceiptOutcome;
  readonly continuing?: boolean;
  readonly atMicros: string;
  readonly sourceName: string;
  readonly title: string;
  readonly detail: string;
  readonly reason?: string;
  readonly items?: readonly SalvageReceiptItem[];
  readonly landed?: SalvageReceiptLanded;
  readonly remainingItems?: number;
}

export interface SalvageReceiptEnvelope {
  readonly v: 1;
  readonly shipId: string;
  readonly entries: readonly SalvageReceiptEntry[];
}

export function isSalvageReceiptMessage(
  message: string | undefined | null,
): message is string {
  return (
    typeof message === "string" && message.startsWith(SALVAGE_RECEIPT_PREFIX)
  );
}

export function encodeSalvageReceiptEnvelope(
  envelope: SalvageReceiptEnvelope,
): string {
  const entries = envelope.entries.slice(-SALVAGE_RECEIPT_MAX_ENTRIES);
  return (
    SALVAGE_RECEIPT_PREFIX +
    JSON.stringify({ v: 1, shipId: envelope.shipId, entries })
  );
}

function isValidItem(value: unknown): value is SalvageReceiptItem {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.definitionId === "string" &&
    typeof v.name === "string" &&
    typeof v.units === "number" &&
    Number.isFinite(v.units) &&
    v.units > 0 &&
    typeof v.grade === "number" &&
    Number.isFinite(v.grade) &&
    typeof v.containerId === "string" &&
    typeof v.containerName === "string" &&
    (v.room === undefined || typeof v.room === "string") &&
    (v.stacked === undefined || typeof v.stacked === "boolean")
  );
}

function isValidLanded(value: unknown): value is SalvageReceiptLanded {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    (v.kind === "crate" || v.kind === "item") &&
    typeof v.containerId === "string" &&
    typeof v.label === "string" &&
    (v.room === undefined || typeof v.room === "string") &&
    (v.itemCount === undefined ||
      (typeof v.itemCount === "number" && Number.isFinite(v.itemCount))) &&
    (v.besideContainerName === undefined ||
      typeof v.besideContainerName === "string")
  );
}

function isValidEntry(value: unknown): value is SalvageReceiptEntry {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    v.id.length > 0 &&
    typeof v.shipId === "string" &&
    typeof v.salvageId === "string" &&
    (v.method === "drone" || v.method === "beam") &&
    (v.outcome === "success" ||
      v.outcome === "partial" ||
      v.outcome === "failed") &&
    typeof v.atMicros === "string" &&
    typeof v.sourceName === "string" &&
    typeof v.title === "string" &&
    typeof v.detail === "string" &&
    (v.continuing === undefined || typeof v.continuing === "boolean") &&
    (v.reason === undefined || typeof v.reason === "string") &&
    (v.remainingItems === undefined ||
      (typeof v.remainingItems === "number" &&
        Number.isFinite(v.remainingItems))) &&
    (v.items === undefined ||
      (Array.isArray(v.items) && v.items.every(isValidItem))) &&
    (v.landed === undefined || isValidLanded(v.landed))
  );
}

export function parseSalvageReceiptEnvelope(
  message: string | undefined | null,
): SalvageReceiptEnvelope | undefined {
  if (!isSalvageReceiptMessage(message)) return undefined;
  try {
    const parsed = JSON.parse(
      message.slice(SALVAGE_RECEIPT_PREFIX.length),
    ) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.v !== 1 ||
      typeof parsed.shipId !== "string" ||
      !Array.isArray(parsed.entries)
    )
      return undefined;
    const entries = parsed.entries.filter(isValidEntry);
    if (!entries.length) return undefined;
    return { v: 1, shipId: parsed.shipId, entries };
  } catch {
    return undefined;
  }
}

export function latestSalvageReceipt(
  message: string | undefined | null,
): SalvageReceiptEntry | undefined {
  const envelope = parseSalvageReceiptEnvelope(message);
  return envelope?.entries[envelope.entries.length - 1];
}

export function salvageReceiptsFor(
  message: string | undefined | null,
  shipId?: string,
): readonly SalvageReceiptEntry[] {
  const envelope = parseSalvageReceiptEnvelope(message);
  if (!envelope) return [];
  if (shipId && envelope.shipId !== shipId) return [];
  return envelope.entries;
}

/** Merge a new entry into an existing envelope, pruning stale rows and capping length. */
export function appendSalvageReceiptToMessage(
  existingMessage: string | undefined | null,
  entry: SalvageReceiptEntry,
  nowMicros: bigint,
  ttlMicros = SALVAGE_RECEIPT_TTL_MICROS,
): string {
  const prior = parseSalvageReceiptEnvelope(existingMessage);
  const cutoff = nowMicros > ttlMicros ? nowMicros - ttlMicros : 0n;
  const kept =
    prior && prior.shipId === entry.shipId
      ? prior.entries.filter((row) => {
          try {
            return BigInt(row.atMicros) >= cutoff;
          } catch {
            return false;
          }
        })
      : [];
  const next = [...kept, entry].slice(-SALVAGE_RECEIPT_MAX_ENTRIES);
  return encodeSalvageReceiptEnvelope({
    v: 1,
    shipId: entry.shipId,
    entries: next,
  });
}

function formatPlace(containerName: string, room?: string): string {
  return room ? `${containerName} (${room})` : containerName;
}

function formatItemLabel(item: {
  readonly name: string;
  readonly units: number;
  readonly grade: number;
}): string {
  const grade = item.grade > 1 ? ` (G${item.grade})` : "";
  return `${item.units} ${item.name}${grade}`;
}

/** Combine identical item+grade rows going into the same destination crate. */
function groupByDestination(items: readonly SalvageReceiptItem[]) {
  const byContainer = new Map<
    string,
    {
      containerName: string;
      room?: string;
      goods: Map<string, { name: string; units: number; grade: number }>;
    }
  >();
  for (const item of items) {
    let dest = byContainer.get(item.containerId);
    if (!dest) {
      dest = {
        containerName: item.containerName,
        room: item.room,
        goods: new Map(),
      };
      byContainer.set(item.containerId, dest);
    }
    const key = `${item.definitionId}:${item.grade}`;
    const prev = dest.goods.get(key);
    if (prev) prev.units += item.units;
    else
      dest.goods.set(key, {
        name: item.name,
        units: item.units,
        grade: item.grade,
      });
  }
  return [...byContainer.values()];
}

function formatTransferDestination(
  items: readonly SalvageReceiptItem[] | undefined,
  landed: SalvageReceiptLanded | undefined,
): string {
  if (landed) {
    if (landed.kind === "crate") {
      const count =
        landed.itemCount && landed.itemCount > 0
          ? ` (${landed.itemCount} ${landed.itemCount === 1 ? "item" : "items"})`
          : "";
      const where = landed.room ? `Cargo grid (${landed.room})` : "Cargo grid";
      return `${landed.label}${count} -> ${where}`;
    }
    const beside = landed.besideContainerName
      ? `Deck beside ${formatPlace(landed.besideContainerName, landed.room)}`
      : landed.room
        ? `Deck (${landed.room})`
        : "Cargo deck";
    return `${landed.label} -> ${beside}`;
  }
  if (!items?.length) return "";
  const destinations = groupByDestination(items);
  const parts = destinations.slice(0, 2).map((dest) => {
    const goods = [...dest.goods.values()];
    const shown = goods.slice(0, 2).map(formatItemLabel).join(", ");
    const extra = goods.length > 2 ? ` +${goods.length - 2} more` : "";
    return `${shown}${extra} -> ${formatPlace(dest.containerName, dest.room)}`;
  });
  if (destinations.length > 2)
    parts.push(`+${destinations.length - 2} more crates`);
  return parts.join("; ");
}

/** Concise, truthful headline and single-line destination/reason text for HUD display. */
export function formatSalvageReceiptSummary(
  entry: Pick<
    SalvageReceiptEntry,
    | "method"
    | "outcome"
    | "continuing"
    | "sourceName"
    | "reason"
    | "items"
    | "landed"
    | "remainingItems"
  >,
): { readonly title: string; readonly detail: string } {
  const actor = entry.method === "drone" ? "Salvage drone" : "Tractor beam";
  const movedText = formatTransferDestination(entry.items, entry.landed);
  if (entry.outcome === "success") {
    const title = entry.landed
      ? entry.landed.kind === "crate"
        ? "Crate aboard"
        : "Load aboard"
      : "Salvage stored";
    return {
      title,
      detail: movedText || `${entry.sourceName || "Salvage"} stored in hold`,
    };
  }
  if (entry.outcome === "partial") {
    if (entry.continuing) {
      return {
        title: "Salvage stored · returning",
        detail: movedText
          ? `${movedText} · Returning for more`
          : "Returning for remaining salvage",
      };
    }
    const reason = entry.reason?.trim();
    const tail = reason
      ? `Remainder in space: ${reason}`
      : "Remainder left in space";
    return {
      title: "Partial salvage stored",
      detail: movedText ? `${movedText} · ${tail}` : tail,
    };
  }
  const reason = entry.reason?.trim() || "Collection interrupted";
  const source = entry.sourceName.trim();
  const title =
    entry.method === "drone" ? "Salvage drone stopped" : "Tractor beam stopped";
  const alreadyMentionsSpace = /left in space|no longer/i.test(reason);
  const detail = source
    ? alreadyMentionsSpace
      ? `${source}: ${reason}`
      : `${source} left in space: ${reason}`
    : `${actor}: ${reason}`;
  return { title, detail };
}
