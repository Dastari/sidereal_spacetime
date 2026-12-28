/**
 * The id of a mark on the long-range scanner. A mark must not tell which ship it is, not even to a
 * changed client that knows the ship's real id from meeting it. So the id is made with a key that
 * never leaves the server, and the key changes, so that a mark seen earlier means nothing later.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";

type Context = Pick<
  ReducerCtx<InferSchema<typeof world>>,
  "db" | "sender" | "connectionId" | "timestamp" | "newUuidV4"
>;

/** Private, never in a view. Row 0 gathers chance, row 1 is the key in use. */
export const scannerMarkKey = table(
  { name: "scanner_mark_key" },
  { id: t.u8().primaryKey(), value: t.string(), sinceMicros: t.u64() },
);
const POOL = 0;
const KEY = 1;
/** How long a mark keeps its id. */
export const MARK_LIFE_MICROS = 600_000_000n;

const digest = (...parts: string[]) =>
  bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(parts))));

function put(ctx: Context, id: number, ...parts: string[]) {
  const table = ctx.db.scannerMarkKey;
  const sinceMicros = ctx.timestamp.microsSinceUnixEpoch;
  const row = {
    id,
    value: digest(...parts, String(sinceMicros), ctx.newUuidV4().toString()),
    sinceMicros,
  };
  if (table.id.find(id)) table.id.update(row);
  else table.insert(row);
}

/**
 * Every new connection adds its random connection id. The server's own random numbers follow from
 * the clock, so alone they could be guessed; the ids of other players' connections cannot.
 */
export function gatherMarkChance(ctx: Context) {
  put(
    ctx,
    POOL,
    ctx.db.scannerMarkKey.id.find(POOL)?.value ?? "",
    ctx.sender.toHexString(),
    ctx.connectionId?.toHexString() ?? "",
  );
}

/** Called at every world step; writes only when the key is due. */
export function changeMarkKey(ctx: Context) {
  const table = ctx.db.scannerMarkKey;
  const key = table.id.find(KEY);
  const age = key && ctx.timestamp.microsSinceUnixEpoch - key.sinceMicros;
  if (age !== undefined && age !== null && age >= 0n && age < MARK_LIFE_MICROS)
    return;
  put(ctx, KEY, key?.value ?? "", table.id.find(POOL)?.value ?? "");
}

// Many views read the same return repeatedly during a single key period.
// Include every digest input in the cache key, even across aborted writes.
const marks = new Map<string, string>();
/** Makes the mark ids for one observer. Undefined until the first world step has made a key. */
export function scannerMarks(
  db: {
    scannerMarkKey: {
      id: { find(id: number): { value: string } | null | undefined };
    };
  },
  characterId: string,
  observerId: string,
): ((targetId: string) => string) | undefined {
  const key = db.scannerMarkKey.id.find(KEY)?.value;
  return key
    ? (targetId) => {
        const tuple = JSON.stringify([key, characterId, observerId, targetId]);
        const existing = marks.get(tuple);
        if (existing) return existing;
        const value = digest(key, characterId, observerId, targetId).slice(
          0,
          32,
        );
        if (marks.size >= 16384) marks.clear();
        marks.set(tuple, value);
        return value;
      }
    : undefined;
}
