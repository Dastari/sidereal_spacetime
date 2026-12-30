/**
 * Pure deterministic salvage limits, reachability, and server-only loot roller (issue #186).
 *
 * Consumes the `LOOT_TABLE_KIND` JSON schema (`content-definition-x3.ts`) using a
 * SHA-256 seeded deterministic PRNG derived strictly from server-side entropy
 * (server UUID / tick timestamp), never client-supplied seeds.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

/** A drone stays assigned across trips. Minimise the estimated time to clear
 * the selected pile, then break ties independently of equipment iteration order. */
export function choosePickupDrone<
  T extends {
    mountId: string;
    slot: number;
    loadItems: number;
    startMicros: bigint;
    returnMicros: bigint;
  },
>(available: readonly T[], stacks: number): T | undefined {
  let best: T | undefined;
  let fastest = 0n;
  for (const drone of available) {
    const trips = Math.ceil(Math.max(stacks, 1) / drone.loadItems);
    const duration = (drone.returnMicros - drone.startMicros) * BigInt(trips);
    if (
      !best ||
      duration < fastest ||
      (duration === fastest &&
        (drone.mountId < best.mountId ||
          (drone.mountId === best.mountId && drone.slot < best.slot)))
    ) {
      best = drone;
      fastest = duration;
    }
  }
  return best;
}

/** The same refusals on a pilot's offers, at contact and when a collector starts. */
export const HOLD_REFUSAL = {
  missing: "No crate on grid. Use Cargo manager.",
  ammo: "Ammo crates only. Add a cargo crate.",
  weight: "Too heavy. Unload a crate.",
  space: "No space left. Empty a crate.",
} as const;

export const SALVAGE_LIMITS = {
  /** Corpse salvage container lifetime (seconds). */
  corpseTtlSeconds: 1800,
  /** Ship wreck salvage container lifetime (seconds). */
  shipWreckTtlSeconds: 3600,
  /** Corpse salvage container lifetime (microseconds). */
  corpseTtlMicros: 1_800_000_000n,
  /** Ship wreck salvage container lifetime (microseconds). */
  shipWreckTtlMicros: 3_600_000_000n,
  /** Scrap that was shot off a ship (#981). */
  scrapTtlMicros: 1_800_000_000n,
  /** Maximum reach distance to loot salvage aboard a ship deck (metres). */
  maxReachAboardM: 3.5,
  /** Maximum reach distance to loot salvage while in EVA (metres). */
  maxReachEvaM: 6,
  /** Hard cap on distinct item instances inside one salvage container. */
  maxItemsPerSalvage: 64,
  /** Room inside: columns and rows, and kilograms. */
  gridWidth: 8,
  gridHeight: 8,
  maxMassKg: 2000,
  /** Maximum rolls allowed per loot table evaluation (matches LOOT_TABLE_KIND). */
  maxLootRolls: 16,
  /** Maximum entries allowed in a loot table (matches LOOT_TABLE_KIND). */
  maxLootEntries: 64,
  /** Maximum item quantity per rolled entry (matches LOOT_TABLE_KIND). */
  maxEntryQuantity: 999,
} as const;

export const SALVAGE_KINDS = ["corpse", "ship_wreck", "scrap"] as const;

export type SalvageKind = (typeof SALVAGE_KINDS)[number];

export function isSalvageKind(value: string): value is SalvageKind {
  return (SALVAGE_KINDS as readonly string[]).includes(value);
}

/** Single weighted entry matching `LOOT_TABLE_KIND` (`content-definition-x3.ts`). */
export interface LootTableEntry {
  readonly itemId: string;
  readonly weight: number;
  readonly minQuantity: number;
  readonly maxQuantity: number;
}

/** Validated `LOOT_TABLE_KIND` document payload. */
export interface LootTableDocument {
  readonly name?: string;
  readonly rolls: number;
  readonly emptyWeight: number;
  readonly entries: readonly LootTableEntry[];
  readonly notes?: string;
}

export interface RolledLootItem {
  readonly itemId: string;
  readonly quantity: number;
}

export interface RollLootOptions {
  readonly rolls?: number;
  readonly emptyWeight?: number;
  readonly maxItems?: number;
}

function validateLootEntry(entry: unknown, index: number): LootTableEntry {
  if (!entry || typeof entry !== "object")
    throw new Error(`Invalid loot entry at index ${index}`);
  const raw = entry as Record<string, unknown>;
  if (typeof raw.itemId !== "string" || raw.itemId.trim().length === 0)
    throw new Error(`Loot entry ${index} requires a non-empty itemId`);
  const weight = Number(raw.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 1e6)
    throw new Error(`Loot entry ${index} weight must be finite and > 0`);
  const minQuantity = Number(raw.minQuantity);
  const maxQuantity = Number(raw.maxQuantity);
  if (
    !Number.isInteger(minQuantity) ||
    !Number.isInteger(maxQuantity) ||
    minQuantity < 1 ||
    maxQuantity < minQuantity ||
    maxQuantity > SALVAGE_LIMITS.maxEntryQuantity
  )
    throw new Error(
      `Loot entry ${index} quantity range must be integers 1..${SALVAGE_LIMITS.maxEntryQuantity} with min <= max`,
    );
  return {
    itemId: raw.itemId.trim(),
    weight,
    minQuantity,
    maxQuantity,
  };
}

/** Parse and validate a `LOOT_TABLE_KIND` JSON document. */
export function parseLootTableJson(json: string): LootTableDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("Invalid loot table JSON");
  }
  if (!parsed || typeof parsed !== "object")
    throw new Error("Loot table must be a JSON object");
  const doc = parsed as Record<string, unknown>;
  const rolls = Number(doc.rolls ?? 1);
  if (
    !Number.isInteger(rolls) ||
    rolls < 1 ||
    rolls > SALVAGE_LIMITS.maxLootRolls
  )
    throw new Error(
      `Loot table rolls must be an integer 1..${SALVAGE_LIMITS.maxLootRolls}`,
    );
  const emptyWeight = Number(doc.emptyWeight ?? 0);
  if (!Number.isFinite(emptyWeight) || emptyWeight < 0 || emptyWeight > 1e6)
    throw new Error("Loot table emptyWeight must be finite and >= 0");
  if (!Array.isArray(doc.entries) || doc.entries.length === 0)
    throw new Error("Loot table entries must be a non-empty array");
  if (doc.entries.length > SALVAGE_LIMITS.maxLootEntries)
    throw new Error(
      `Loot table entries cannot exceed ${SALVAGE_LIMITS.maxLootEntries}`,
    );
  const entries = doc.entries.map((e, i) => validateLootEntry(e, i));
  return {
    name: typeof doc.name === "string" ? doc.name : undefined,
    rolls,
    emptyWeight,
    entries,
    notes: typeof doc.notes === "string" ? doc.notes : undefined,
  };
}

/**
 * Deterministic 32-bit xoshiro128** PRNG seeded from SHA-256(seedHex).
 * Produces uniform doubles in [0, 1) identically across every JS runtime.
 */
export function createSeededPrng(seedHex: string): () => number {
  const digest = sha256(utf8ToBytes(seedHex));
  const view = new DataView(
    digest.buffer,
    digest.byteOffset,
    digest.byteLength,
  );
  let s0 = view.getUint32(0, false);
  let s1 = view.getUint32(4, false);
  let s2 = view.getUint32(8, false);
  let s3 = view.getUint32(12, false);
  if ((s0 | s1 | s2 | s3) === 0) s0 = 0x9e3779b9;

  const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;
  return () => {
    const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result / 0x1_0000_0000;
  };
}

/**
 * Deterministically roll a server-side loot table from a server-generated seed.
 * Accepts either a raw `LootTableEntry[]` array or a full `LootTableDocument`.
 */
export function rollLootTable(
  seedHex: string,
  entriesOrDoc: readonly LootTableEntry[] | LootTableDocument,
  options: RollLootOptions = {},
): RolledLootItem[] {
  if (typeof seedHex !== "string" || seedHex.trim().length === 0)
    throw new Error("Server loot seed must be a non-empty string");

  const isArray = Array.isArray(entriesOrDoc);
  const rawEntries = isArray
    ? entriesOrDoc
    : (entriesOrDoc as LootTableDocument).entries;
  const rolls =
    options.rolls ?? (isArray ? 1 : (entriesOrDoc as LootTableDocument).rolls);
  const emptyWeight =
    options.emptyWeight ??
    (isArray ? 0 : (entriesOrDoc as LootTableDocument).emptyWeight);
  const maxItems = Math.min(
    options.maxItems ?? SALVAGE_LIMITS.maxItemsPerSalvage,
    SALVAGE_LIMITS.maxItemsPerSalvage,
  );

  if (
    !Number.isInteger(rolls) ||
    rolls < 0 ||
    rolls > SALVAGE_LIMITS.maxLootRolls
  )
    throw new Error(
      `Loot rolls must be an integer 0..${SALVAGE_LIMITS.maxLootRolls}`,
    );
  if (!Number.isFinite(emptyWeight) || emptyWeight < 0)
    throw new Error("Loot emptyWeight must be finite and >= 0");
  if (!Array.isArray(rawEntries) || rawEntries.length === 0 || rolls === 0)
    return [];
  if (rawEntries.length > SALVAGE_LIMITS.maxLootEntries)
    throw new Error(
      `Loot table entries cannot exceed ${SALVAGE_LIMITS.maxLootEntries}`,
    );

  const entries = rawEntries.map((e, i) => validateLootEntry(e, i));
  let totalWeight = emptyWeight;
  for (const entry of entries) totalWeight += entry.weight;
  if (!(totalWeight > 0)) return [];

  const nextUnit = createSeededPrng(seedHex);
  const rolled: RolledLootItem[] = [];

  for (let roll = 0; roll < rolls && rolled.length < maxItems; roll++) {
    const pick = nextUnit() * totalWeight;
    const qtyDraw = nextUnit();
    if (pick < emptyWeight) continue;

    let cursor = emptyWeight;
    let chosen = entries[entries.length - 1]!;
    for (const entry of entries) {
      cursor += entry.weight;
      if (pick < cursor) {
        chosen = entry;
        break;
      }
    }

    const span = chosen.maxQuantity - chosen.minQuantity + 1;
    const quantity = chosen.minQuantity + Math.floor(qtyDraw * span);
    rolled.push({
      itemId: chosen.itemId,
      quantity: Math.min(
        chosen.maxQuantity,
        Math.max(chosen.minQuantity, quantity),
      ),
    });
  }

  return rolled;
}

/** Check whether an actor at `actorPos` is within looting reach of `salvagePos`. */
export function isSalvageReachable(
  actorPos: { readonly x: number; readonly y: number },
  salvagePos: { readonly x: number; readonly y: number },
  inEva: boolean,
): boolean {
  if (
    !Number.isFinite(actorPos.x) ||
    !Number.isFinite(actorPos.y) ||
    !Number.isFinite(salvagePos.x) ||
    !Number.isFinite(salvagePos.y)
  )
    return false;
  const maxReach = inEva
    ? SALVAGE_LIMITS.maxReachEvaM
    : SALVAGE_LIMITS.maxReachAboardM;
  return (
    Math.hypot(salvagePos.x - actorPos.x, salvagePos.y - actorPos.y) <=
    maxReach + 1e-6
  );
}
