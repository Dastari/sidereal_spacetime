/**
 * One secret of the server that never changes, for what is hidden and has to stay in its place: the middle
 * of a search area, for example. Whoever knows the code and the clock still cannot work it out. The key of
 * the scanner marks (scanner-marks.ts) is another one: that changes every ten minutes.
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
  "db" | "timestamp" | "newUuidV4"
>;

/** Private, never in a view. One row, written once. */
export const lastingSecretTable = table(
  { name: "lasting_secret", public: false },
  { id: t.u8().primaryKey(), value: t.string(), sinceMicros: t.u64() },
);
const ONLY = 0;
/** The row where the scanner marks gather chance from the connections of players. */
const POOL = 0;

const digest = (...parts: string[]) =>
  sha256(new TextEncoder().encode(JSON.stringify(parts)));

/** Called at every world step; writes one time only, as soon as there is chance to make it from. */
export function keepLastingSecret(ctx: Context) {
  const { lastingSecret: secrets, scannerMarkKey } = ctx.db;
  if (secrets.id.find(ONLY)) return;
  const pool = scannerMarkKey.id.find(POOL)?.value;
  if (!pool) return;
  const sinceMicros = ctx.timestamp.microsSinceUnixEpoch;
  secrets.insert({
    id: ONLY,
    value: bytesToHex(
      digest(pool, String(sinceMicros), ctx.newUuidV4().toString()),
    ),
    sinceMicros,
  });
}

/** 32 bytes that are always the same for this purpose and id. Undefined until the secret is made. */
export function lastingSecret(
  db: {
    lastingSecret?: {
      id: { find(id: number): { value: string } | null | undefined };
    };
  },
  purpose: string,
  id: string,
): Uint8Array | undefined {
  const value = db.lastingSecret?.id.find(ONLY)?.value;
  return value ? digest(value, purpose, id) : undefined;
}
/** Numbers from 0 to 1 from it, as many as somebody asks for. */
export function lastingChance(
  db: Parameters<typeof lastingSecret>[0],
  purpose: string,
  id: string,
): (() => number) | undefined {
  if (!lastingSecret(db, purpose, id)) return undefined;
  let bytes = new DataView(new ArrayBuffer(0)),
    at = 0,
    block = 0;
  return () => {
    if (at === bytes.byteLength) {
      const next = lastingSecret(db, purpose, `${id}|${block++}`)!;
      bytes = new DataView(next.buffer, next.byteOffset, next.byteLength);
      at = 0;
    }
    at += 4;
    return bytes.getUint32(at - 4) / 2 ** 32;
  };
}
