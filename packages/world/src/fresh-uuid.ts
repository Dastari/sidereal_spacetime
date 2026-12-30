import { SenderError } from "spacetimedb/server";

type UuidSource = { newUuidV4(): { toString(): string } };

/** Cap extra draws so even a large permanent table stays bounded on a stuck stream. */
const MAX_EXTRA_UUID_DRAWS = 4096n;

/**
 * SpacetimeDB 2.19 seeds each reducer's random stream from its microsecond timestamp.
 * Different callers in the same microsecond can draw identical UUID sequences (#3019, #3228).
 * Probe shared primary keys inside the transaction; the common path takes one lookup and skips
 * counting existing rows. Extra draws are bounded by the relevant table counts.
 */
export function tryFreshUuid(
  ctx: UuidSource,
  used: (id: string) => boolean,
  maxExtra: () => bigint,
): string | undefined {
  let id = ctx.newUuidV4().toString();
  if (!used(id)) return id;
  const extra = maxExtra();
  const limit = extra < MAX_EXTRA_UUID_DRAWS ? extra : MAX_EXTRA_UUID_DRAWS;
  for (let left = limit; left > 0n; left--) {
    id = ctx.newUuidV4().toString();
    if (!used(id)) return id;
  }
  return undefined;
}

/** Same bounded probe, refusing the transaction with `SenderError` if the stream is exhausted. */
export function freshUuid(
  ctx: UuidSource,
  used: (id: string) => boolean,
  maxExtra: () => bigint,
  errorMessage: string,
): string {
  const id = tryFreshUuid(ctx, used, maxExtra);
  if (!id) throw new SenderError(errorMessage);
  return id;
}
