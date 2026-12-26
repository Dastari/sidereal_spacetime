/**
 * One secret of this server that never changes. Things that are hidden in the world (ore in a rock,
 * the true middle of a search area) follow from it, so that nobody can work them out from the public
 * code, a public seed or the clock. Changing the row would change all of them: nothing may write it
 * again, and a copy of the world has to carry it.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";

type Context = Pick<
  ReducerCtx<InferSchema<typeof world>>,
  "db" | "timestamp" | "newUuidV4"
>;

/** Private, never in a view. One row with the id 0. */
export const lastingSecretRow = table(
  { name: "lasting_secret" },
  { id: t.u8().primaryKey(), value: t.string(), sinceMicros: t.u64() },
);

/** Called at every world step; writes once in the life of a world. The random numbers of the server
 * follow from the clock and could be guessed, so it waits for the chance that `gatherMarkChance`
 * collects from the ids of the connections. */
export function makeLastingSecret(ctx: Context) {
  if (ctx.db.lastingSecretRow.id.find(0)) return;
  const pool = ctx.db.scannerMarkKey.id.find(0)?.value;
  if (!pool) return;
  const sinceMicros = ctx.timestamp.microsSinceUnixEpoch,
    parts = [pool, String(sinceMicros), ctx.newUuidV4().toString()];
  ctx.db.lastingSecretRow.insert({
    id: 0,
    value: bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(parts)))),
    sinceMicros,
  });
}

/** 32 bytes for one thing and one purpose, always the same. Bytes for one purpose say nothing about
 * those for another. Undefined until the first world step with somebody connected. */
export function lastingSecret(
  db: {
    lastingSecretRow: {
      id: { find(id: number): { value: string } | null | undefined };
    };
  },
  purpose: string,
  id: string,
): Uint8Array | undefined {
  const secret = db.lastingSecretRow.id.find(0)?.value;
  return secret
    ? hmac(
        sha256,
        hexToBytes(secret),
        new TextEncoder().encode(JSON.stringify([purpose, id])),
      )
    : undefined;
}

/** The seed for what lies in one wreck or crate. The rules for loot are public code, and the ids and
 * times of a wreck are in its public row: without the secret everybody could work the loot out. */
export function lootSeed(
  db: Partial<Parameters<typeof lastingSecret>[0]>,
  id: string,
): string {
  const { lastingSecretRow } = db,
    bytes = lastingSecretRow && lastingSecret({ lastingSecretRow }, "loot", id);
  return bytes ? bytesToHex(bytes) : id;
}
