import { SenderError } from "spacetimedb/server";

/** Persistent SpacetimeDB 2.19 database environment key overriding the deployment
 * operator identity (optional 64-lowercase-hex non-zero SpacetimeDB identity). */
export const OPERATOR_IDENTITY_ENV_KEY = "SIDEREAL_OPERATOR_IDENTITY" as const;

/** The default production deployment identity that owns the database and is the
 * only principal allowed to run ship maintenance when SIDEREAL_OPERATOR_IDENTITY
 * is unset. Game accounts, including construction admins, can never invoke these
 * reducers. */
export const DEFAULT_SHIP_OPERATOR =
  "c2005c42b5bdfffcfba7f99d5313dc8b1a3a3db7b8ba5453cc010c39d50387be";

/** Backwards-compatible export for the default production operator identity. */
export const SHIP_OPERATOR = DEFAULT_SHIP_OPERATOR;

const CANONICAL_IDENTITY_HEX = /^[0-9a-f]{64}$/;
const ZERO_IDENTITY_HEX = "0".repeat(64);
const INVALID_OPERATOR_CONFIG_MESSAGE =
  "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration";
const TEST_UTILS_UNSUPPORTED_ENV_GET =
  "Unsupported SpacetimeDB host syscall in module unit test: env_get";

export type WorldOperatorEnv = {
  readonly [OPERATOR_IDENTITY_ENV_KEY]?: string | null;
};

export type OperatorEnvContext = {
  env?: WorldOperatorEnv;
};

export type OperatorContext = OperatorEnvContext & {
  sender: { toHexString(): string };
};

export type OperatorIdentityResolution =
  | { ok: true; identity: string; source: "default" | "env" }
  | { ok: false; reason: string };

export function isCanonicalOperatorIdentity(value: string): boolean {
  return CANONICAL_IDENTITY_HEX.test(value) && value !== ZERO_IDENTITY_HEX;
}

export function parseOperatorIdentity(
  raw: unknown,
): OperatorIdentityResolution {
  if (raw === undefined || raw === null)
    return { ok: true, identity: DEFAULT_SHIP_OPERATOR, source: "default" };
  if (typeof raw !== "string" || !isCanonicalOperatorIdentity(raw))
    return { ok: false, reason: INVALID_OPERATOR_CONFIG_MESSAGE };
  return { ok: true, identity: raw, source: "env" };
}

function readOperatorIdentityEnv(ctx?: OperatorEnvContext): unknown {
  if (!ctx?.env) return undefined;
  try {
    return ctx.env[OPERATOR_IDENTITY_ENV_KEY];
  } catch (error) {
    // SpacetimeDB 2.19 spacetimedbModuleTestPlugin stubs `env_get` as unsupported
    // in Vitest module-harness tests; real SpacetimeDB hosts never throw this.
    if (
      error instanceof Error &&
      error.message === TEST_UTILS_UNSUPPORTED_ENV_GET
    )
      return undefined;
    throw error;
  }
}

export function resolveShipOperator(
  ctx?: OperatorEnvContext,
): OperatorIdentityResolution {
  return parseOperatorIdentity(readOperatorIdentityEnv(ctx));
}

/** Validate the effective deployment operator configuration, throwing SenderError
 * (failing closed) if SIDEREAL_OPERATOR_IDENTITY is set to an invalid value. */
export function validateShipOperatorConfig(ctx?: OperatorEnvContext): string {
  const resolved = resolveShipOperator(ctx);
  if (!resolved.ok) throw new SenderError(resolved.reason);
  return resolved.identity;
}

/** Returns true iff `ctx.sender` matches the active deployment operator identity.
 * Fails closed (returns false) whenever SIDEREAL_OPERATOR_IDENTITY is invalid. */
export function isShipOperator(ctx: OperatorContext): boolean {
  const resolved = resolveShipOperator(ctx);
  if (!resolved.ok) return false;
  return ctx.sender.toHexString() === resolved.identity;
}

export function requireShipOperator(ctx: OperatorContext) {
  const operatorIdentity = validateShipOperatorConfig(ctx);
  if (ctx.sender.toHexString() !== operatorIdentity)
    throw new SenderError("Deployment operator required for ship maintenance");
}

const OPERATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
export function requireOperationId(operationId: string) {
  if (!OPERATION_ID.test(operationId))
    throw new SenderError(
      "Operation ID must be 8-128 characters of letters, digits, '.', '_', ':' or '-'",
    );
}

/** Deterministic JSON for archive rows: bigint and identities become tagged
 * strings so the offline restore tooling can round-trip them exactly. */
export function archiveJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === "bigint") return { $bigint: v.toString() };
    if (
      v &&
      typeof v === "object" &&
      typeof (v as { toHexString?: unknown }).toHexString === "function"
    )
      return { $identity: (v as { toHexString(): string }).toHexString() };
    if (v instanceof Uint8Array)
      return {
        $bytes: [...v].map((b) => b.toString(16).padStart(2, "0")).join(""),
      };
    return v;
  });
}

export type OperationLedger = {
  shipOperatorOperation: {
    operationId: {
      find(id: string):
        | {
            operationId: string;
            principal: { toHexString(): string };
            kind: string;
            request: string;
            summaryJson: string;
            createdMicros: bigint;
          }
        | null
        | undefined;
    };
    insert(row: {
      operationId: string;
      principal: unknown;
      kind: string;
      request: string;
      summaryJson: string;
      createdMicros: bigint;
    }): unknown;
  };
};

/** Returns true when this exact operation already committed (replay no-op).
 * Throws when the operation ID was used for a different request. */
export function priorOperation(
  db: OperationLedger,
  sender: { toHexString(): string },
  operationId: string,
  kind: string,
  request: string,
) {
  requireOperationId(operationId);
  const prior = db.shipOperatorOperation.operationId.find(operationId);
  if (!prior) return false;
  if (
    prior.principal.toHexString() !== sender.toHexString() ||
    prior.kind !== kind ||
    prior.request !== request
  )
    throw new SenderError(
      "Operation ID already used for a different ship maintenance request",
    );
  return true;
}

type ArchiveDb = {
  shipWipeArchive: {
    insert(row: {
      id: string;
      operationId: string;
      tableName: string;
      action: string;
      rowJson: string;
    }): unknown;
  };
};

/** Records a before-image in the private archive under a per-operation sequence. */
export function archiveRow(
  db: ArchiveDb,
  operationId: string,
  sequence: { next: number },
  table: string,
  action: "deleted" | "updated",
  row: unknown,
) {
  db.shipWipeArchive.insert({
    id: `${operationId}:${String(sequence.next++).padStart(7, "0")}`,
    operationId,
    tableName: table,
    action,
    rowJson: archiveJson(row),
  });
}

/** Map/system/Genesis state. Never written by ship maintenance; counted before
 * and after every mutating operation so evidence shows it unchanged. */
export const PRESERVED_MAP_TABLES = [
  "worldSystem",
  "systemBody",
  "bodyWorldMotion",
  "celestialMigrationReceipt",
  "systemZone",
  "systemMapDefinition",
  "fieldAsteroid",
  "systemMapEdit",
] as const;

export function countRows(db: unknown, table: string) {
  let count = 0;
  const handle = (
    db as Record<string, { iter?(): Iterable<unknown> } | undefined>
  )[table];
  for (const _ of handle?.iter?.() ?? []) count++;
  return count;
}

export function mapRowCounts(db: unknown) {
  const counts: Record<string, number> = {};
  for (const table of PRESERVED_MAP_TABLES)
    counts[table] = countRows(db, table);
  return counts;
}
