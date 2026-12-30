import { SenderError } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import { saveCharacter } from "./character-place";
import { releaseAllControls } from "./input-release";
import {
  activeCharacterFor,
  type ActiveCharacterReadDb,
} from "./active-character";

export interface InputControlLease {
  characterId: string;
  owner: Identity;
  connectionId: string;
  sequence: bigint;
}
interface Actor {
  id: string;
  owner: Identity;
  connected: boolean;
  sprinting: boolean;
  shipId?: string;
}
interface Motion {
  characterId: string;
  sequence: bigint;
  throttle: number;
  turn: number;
  dx: number;
  dy: number;
  sprint: boolean;
  brake?: boolean;
  updatedMicros: bigint;
  walkFloorId?: string;
  walkDueMicros?: bigint;
  walkOwedMicros?: bigint;
}
interface Index<K, R> {
  find(key: K): R | null | undefined;
  update(row: R): unknown;
  delete(key: K): unknown;
}
/** Structural context keeps this adapter independent of shared schema registration. */
export interface InputControlContext {
  sender: Identity;
  connectionId: { toHexString(): string } | null;
  timestamp: { microsSinceUnixEpoch: bigint };
  db: {
    inputControl: {
      characterId: Index<string, InputControlLease>;
      by_connection: { filter(id: string): Iterable<InputControlLease> };
      insert(row: InputControlLease): unknown;
    };
    inputControlCursor: {
      connectionId: Index<string, InputControlLease>;
      insert(row: InputControlLease): unknown;
    };
    character: {
      id: Pick<Index<string, Actor>, "find" | "update">;
      by_owner: { filter(owner: Identity): Iterable<Actor> };
    };
    activeCharacterSession?: ActiveCharacterReadDb<Actor>["activeCharacterSession"];
    input: { characterId: Pick<Index<string, Motion>, "find" | "update"> };
    gameplayClient?: {
      owner: {
        find(owner: Identity): { connectionId: string } | null | undefined;
      };
    };
    connectionPresence: {
      connectionId: {
        find(id: string): { owner: Identity } | null | undefined;
      };
    };
    authSession: {
      connectionId: {
        find(
          id: string,
        ):
          | { owner: Identity; game: boolean; expiresMicros: bigint }
          | null
          | undefined;
      };
    };
    retiredIdentity: { source: { find(owner: Identity): unknown } };
  };
}
const same = (a: Identity, b: Identity) => a.isEqual(b);
function live(ctx: InputControlContext, owner: Identity, connectionId: string) {
  const client = ctx.db.gameplayClient?.owner.find(owner);
  if (client && client.connectionId !== connectionId) return false;
  const presence = ctx.db.connectionPresence.connectionId.find(connectionId);
  const session = ctx.db.authSession.connectionId.find(connectionId);
  return !!(
    presence &&
    same(presence.owner, owner) &&
    session &&
    same(session.owner, owner) &&
    session.game &&
    session.expiresMicros > ctx.timestamp.microsSinceUnixEpoch &&
    !ctx.db.retiredIdentity.source.find(owner)
  );
}
function caller(ctx: InputControlContext): Actor | null {
  const connectionId = ctx.connectionId?.toHexString();
  if (!connectionId || !live(ctx, ctx.sender, connectionId)) return null;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor?.connected && same(actor.owner, ctx.sender) ? actor : null;
}
function clearMotion(
  ctx: InputControlContext,
  characterId: string,
  sequence?: bigint,
) {
  const motion = ctx.db.input.characterId.find(characterId);
  releaseAllControls(
    ctx.db,
    characterId,
    motion
      ? {
          sequence: sequence ?? motion.sequence,
          walkDueMicros: 0n,
          walkOwedMicros: 0n,
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        }
      : undefined,
    Boolean(motion) && sequence !== undefined,
  );
  const actor = ctx.db.character.id.find(characterId);
  if (actor?.sprinting) saveCharacter(ctx, { ...actor, sprinting: false });
}
/** The last message accepted under a lease. While somebody steers, only their `input` row counts it
 * (#558); the lease and the cursor hold the number from when the lease began. */
function lastSequence(
  ctx: Pick<InputControlContext, "db">,
  lease: InputControlLease,
) {
  const sequence = ctx.db.input.characterId.find(lease.characterId)?.sequence;
  return sequence !== undefined && sequence > lease.sequence
    ? sequence
    : lease.sequence;
}
/** Before a lease ends: its connection keeps the number, so an old message stays old. */
function park(ctx: Pick<InputControlContext, "db">, lease: InputControlLease) {
  const cursors = ctx.db.inputControlCursor.connectionId,
    cursor = cursors.find(lease.connectionId),
    sequence = lastSequence(ctx, lease);
  if (cursor && same(cursor.owner, lease.owner) && cursor.sequence < sequence)
    cursors.update({ ...cursor, sequence });
}
/** Explicit focus/user intent only; idle setIntent must never call this. */
export function claimInputControl(ctx: InputControlContext): InputControlLease {
  const actor = caller(ctx);
  if (!actor) throw new SenderError("Connected game character required");
  const connectionId = ctx.connectionId!.toHexString();
  const prior = ctx.db.inputControl.characterId.find(actor.id);
  if (
    prior &&
    same(prior.owner, ctx.sender) &&
    prior.connectionId === connectionId
  )
    return { ...prior, sequence: lastSequence(ctx, prior) };
  if (prior) park(ctx, prior);
  for (const held of ctx.db.inputControl.by_connection.filter(connectionId))
    park(ctx, held);
  const cursor = ctx.db.inputControlCursor.connectionId.find(connectionId);
  if (cursor && !same(cursor.owner, ctx.sender))
    throw new SenderError("Connection character changed; reconnect required");
  if (cursor && cursor.characterId !== actor.id) {
    for (const stale of ctx.db.inputControl.by_connection.filter(
      connectionId,
    )) {
      if (same(stale.owner, ctx.sender) && stale.characterId !== actor.id) {
        ctx.db.inputControl.characterId.delete(stale.characterId);
        clearMotion(ctx, stale.characterId);
      }
    }
  }
  const lease: InputControlLease = {
    characterId: actor.id,
    owner: ctx.sender,
    connectionId,
    sequence: cursor?.sequence ?? 0n,
  };
  if (!cursor) ctx.db.inputControlCursor.insert(lease);
  else if (cursor.characterId !== actor.id)
    ctx.db.inputControlCursor.connectionId.update(lease);
  clearMotion(ctx, actor.id, lease.sequence);
  const motion = ctx.db.input.characterId.find(actor.id);
  // Whoever connects now, perhaps with an older client, says anew whose directions it uses.
  if (motion?.walkFloorId && cursor?.characterId !== actor.id)
    ctx.db.input.characterId.update({ ...motion, walkFloorId: "" });
  if (prior) ctx.db.inputControl.characterId.update(lease);
  else ctx.db.inputControl.insert(lease);
  return lease;
}
/** Check before expensive gameplay guards; background/stale packets are no-ops. */
export function canRecordInput(
  ctx: InputControlContext,
  characterId: string,
  sequence: bigint,
  /** The rows read by setIntent at the beginning of this transaction. */
  current?: { actor: Actor; command: Motion },
): boolean {
  if (
    typeof sequence !== "bigint" ||
    sequence <= 0n ||
    sequence > 18446744073709551615n
  )
    return false;
  const connectionId = ctx.connectionId?.toHexString();
  const lease = ctx.db.inputControl.characterId.find(characterId);
  const actor = current?.actor ?? ctx.db.character.id.find(characterId);
  if (
    current &&
    (current.actor.id !== characterId ||
      current.command.characterId !== characterId)
  )
    return false;
  return !!(
    connectionId &&
    lease &&
    actor?.connected &&
    same(actor.owner, ctx.sender) &&
    same(lease.owner, ctx.sender) &&
    lease.connectionId === connectionId &&
    sequence > lease.sequence &&
    sequence > (current?.command.sequence ?? lastSequence(ctx, lease)) &&
    live(ctx, ctx.sender, connectionId)
  );
}
/** Call after station/traversal/couch validation in the same reducer transaction.
 * A later exception rolls back both this sequence and the motion update. */
export function recordInput(
  ctx: InputControlContext,
  characterId: string,
  sequence: bigint,
): boolean {
  if (!canRecordInput(ctx, characterId, sequence)) return false;
  const motion = ctx.db.input.characterId.find(characterId);
  if (motion) ctx.db.input.characterId.update({ ...motion, sequence });
  else {
    const lease = ctx.db.inputControl.characterId.find(characterId)!;
    ctx.db.inputControl.characterId.update({ ...lease, sequence });
  }
  return true;
}
/** Release any input-control lease held for a specific character (used on character switch). */
export function releaseInputControlForCharacter(
  ctx: Pick<InputControlContext, "db" | "timestamp">,
  characterId: string,
): boolean {
  const lease = ctx.db.inputControl?.characterId?.find(characterId);
  if (!lease) return false;
  park(ctx, lease);
  ctx.db.inputControl.characterId.delete(characterId);
  clearMotion(ctx as InputControlContext, characterId);
  return true;
}
/** Explicit release or disconnect. Old sockets cannot clear the new holder. */
export function releaseInputControl(ctx: InputControlContext): number {
  const connectionId = ctx.connectionId?.toHexString();
  if (!connectionId) return 0;
  let released = 0;
  for (const lease of ctx.db.inputControl.by_connection.filter(connectionId)) {
    if (!same(lease.owner, ctx.sender)) continue;
    park(ctx, lease);
    ctx.db.inputControl.characterId.delete(lease.characterId);
    clearMotion(ctx, lease.characterId);
    released++;
  }
  return released;
}
/** Call on actual socket disconnect, before or after deleting presence/session. */
export function disconnectInputControl(ctx: InputControlContext): number {
  const released = releaseInputControl(ctx);
  const connectionId = ctx.connectionId?.toHexString();
  if (connectionId) {
    const cursor = ctx.db.inputControlCursor.connectionId.find(connectionId);
    if (cursor && same(cursor.owner, ctx.sender))
      ctx.db.inputControlCursor.connectionId.delete(connectionId);
  }
  return released;
}
/** Tick consumption checks the exact holder, even if another tab remains admitted.
 * Returns false and clears only invalid existing leases; never grants a lease. */
export function consumeInputControl(
  ctx: InputControlContext,
  characterId: string,
): boolean {
  const lease = ctx.db.inputControl.characterId.find(characterId);
  if (!lease) return false;
  const actor = ctx.db.character.id.find(characterId);
  if (
    actor?.connected &&
    same(actor.owner, lease.owner) &&
    live(ctx, lease.owner, lease.connectionId)
  )
    return true;
  park(ctx, lease);
  ctx.db.inputControl.characterId.delete(characterId);
  clearMotion(ctx, characterId);
  return false;
}
