import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import { saveCharacter } from "./character-place";
import {
  settlePassengerAshore,
  resumePassenger,
} from "./construction-passenger-authority";
import type world from "./index";
import { LAB_BODIES } from "@sidereal/content/space";
import { activeCharacterFor } from "./active-character";
import * as combat from "./combat";
import * as combatDamage from "./combat-damage";
import * as eva from "./eva";
import { fitLockersOf } from "./gun-lockers";
import { migrateFixedCratesOfOwner } from "./migrate-fixed-crates";
import * as inputControl from "./input-control";
import * as interactions from "./interactions";
import * as inventory from "./inventory";
import * as lifecycle from "./lifecycle";
import { alignPilotLayout } from "./pilot-layout";
import { giveStarterClothing } from "./personal-kit";
import { moveWornNeckwear } from "./neckwear";
import { isAwaitingShip } from "./ship-policy";
import { leaveTalk } from "./rules/dialogues";
import { leaveReactions } from "./rules/reactions";
import { leaveScene } from "./rules/scenes";
import { releaseTractorBeamForCharacter } from "./tractor-beam";
import { endAreaReady } from "./ship-area";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type CharacterRow = NonNullable<
  ReturnType<Context["db"]["character"]["id"]["find"]>
>;

const OPERATION_ID_RE = /^[a-zA-Z0-9:_-]{1,80}$/;
const MAX_SELECTION_RECEIPTS_PER_OWNER = 256;

function seedLegacyLabBodies(ctx: Context, shipId: string) {
  if (shipMotionOf(ctx.db, shipId)) return;
  const keys = new Set(
    [...ctx.db.spaceBody.by_ship.filter(shipId)].map((b) => b.key),
  );
  for (const body of LAB_BODIES) {
    if (!keys.has(body.key)) {
      ctx.db.spaceBody.insert({
        ...body,
        id: ctx.newUuidV4().toString(),
        shipId,
        vx: 0,
        vy: 0,
        heading: 0,
        omega: 0,
        tick: 0n,
      });
    }
  }
}

/** Upsert the account's active character pointer and monotonically bump its revision. */
export function upsertActiveCharacterSession(
  ctx: Context,
  owner: Identity,
  characterId: string,
): bigint {
  const current = ctx.db.activeCharacterSession.owner.find(owner);
  const nextRevision = (current?.revision ?? 0n) + 1n;
  const row = {
    owner,
    characterId,
    revision: nextRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (current && current.characterId !== characterId)
    endAreaReady(ctx.db, current.characterId);
  if (current) ctx.db.activeCharacterSession.owner.update(row);
  else ctx.db.activeCharacterSession.insert(row);
  return nextRevision;
}

/** Ensure an active character session row exists pointing at `characterId` (used on legacy re-entry). */
export function ensureActiveCharacterSession(
  ctx: Context,
  owner: Identity,
  characterId: string,
): void {
  const current = ctx.db.activeCharacterSession.owner.find(owner);
  if (current?.characterId === characterId) {
    // Refresh entry grace on a real reconnect only. A repeated enter command while aboard
    // must not confer immunity or change the roster revision.
    if (!ctx.db.character.id.find(characterId)?.connected)
      ctx.db.activeCharacterSession.owner.update({
        ...current,
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    return;
  }
  upsertActiveCharacterSession(ctx, owner, characterId);
}

/** Validate that `actor` may be safely detached for a character switch/creation. Throws with zero mutations. */
export function assertSafeToDetachForSwitch(
  ctx: Context,
  actor: Pick<CharacterRow, "id" | "shipId">,
): void {
  const inPilotSeat = !!ctx.db.constructionPilotSeat?.characterId.find(
    actor.id,
  );
  const inStation =
    !!actor.shipId &&
    ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id;
  if (inPilotSeat || inStation)
    throw new SenderError("Leave the seat before switching characters");
  if (
    ctx.db.combatAction &&
    combat.isStunned(ctx, actor.id, ctx.timestamp.microsSinceUnixEpoch)
  ) {
    throw new SenderError("Cannot switch characters while stunned");
  }
}

/** Cleanly detach an outgoing character: clear controls/inputs/aim/couch/tractor and disconnect. */
export function detachCharacterForSwitch(
  ctx: Context,
  actor: Pick<CharacterRow, "id" | "shipId">,
): void {
  const input = ctx.db.input?.characterId.find(actor.id);
  if (input) {
    ctx.db.input.characterId.update({
      ...input,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      brake: false,
    });
  }
  inputControl.releaseInputControlForCharacter(ctx, actor.id);
  if (ctx.db.combatAim) combat.clearAim(ctx, actor.id);
  if (ctx.db.couchSeat) interactions.leaveCouch(ctx, actor.id, "disconnect");
  releaseTractorBeamForCharacter(ctx, actor.id);
  leaveTalk(ctx, actor.id);
  leaveReactions(ctx, actor.id);
  leaveScene(ctx, actor.id);
  const fresh = ctx.db.character.id.find(actor.id);
  if (fresh && (fresh.connected || fresh.sprinting)) {
    saveCharacter(ctx, {
      ...fresh,
      connected: false,
      sprinting: false,
    });
  }
}

/** Validate and detach any currently active/connected characters owned by `ctx.sender` (excluding `keepId`). */
export function detachOtherOwnedCharacters(
  ctx: Context,
  keepId?: string,
): void {
  const targets = new Map<string, CharacterRow>();
  const active = activeCharacterFor(ctx.db, ctx.sender);
  if (active && active.id !== keepId) targets.set(active.id, active);
  for (const row of ctx.db.character.by_owner.filter(ctx.sender)) {
    if (row.id !== keepId && row.connected) targets.set(row.id, row);
  }
  // Validate every target before mutating anything so failures leave zero partial state.
  for (const target of targets.values()) {
    assertSafeToDetachForSwitch(ctx, target);
  }
  for (const target of targets.values()) {
    detachCharacterForSwitch(ctx, target);
  }
}

/** Safe re-entry hydration shared by `enterLab` and `selectCharacter`. Never overwrites position/ship/inventory/appearance. */
export function hydrateAndConnectCharacter(
  ctx: Context,
  target: CharacterRow,
  causationPrefix: "enter" | "select",
): void {
  lifecycle.recordLifecycleEvent(
    ctx,
    {
      objectId: target.id,
      objectKind: "character",
      frameId: target.shipId,
      adoptAs: combatDamage.isDead(ctx, target.id) ? "disabled" : "active",
    },
    "object.restored",
    {
      causationId: `${causationPrefix}:${target.id}@${ctx.timestamp.microsSinceUnixEpoch}`,
      actorId: target.id,
    },
    { connected: target.connected },
  );
  // First: nothing else may change the inventory while a worn item is in the wrong slot.
  moveWornNeckwear(ctx, target.id);
  giveStarterClothing(ctx, target.id);
  fitLockersOf(ctx, target.owner);
  migrateFixedCratesOfOwner(ctx, target.owner);
  settlePassengerAshore(ctx, target.id);
  if (
    !target.connected &&
    ctx.db.constructionPassengerVisit?.characterId.find(target.id)
  ) {
    saveCharacter(ctx, { ...target, connected: true });
    resumePassenger(ctx, target.id);
    return;
  }
  if (isAwaitingShip(target)) {
    if (!target.connected) saveCharacter(ctx, { ...target, connected: true });
    return;
  }
  if (
    ctx.db.constructionLocation.characterId.find(target.id) ||
    ctx.db.stationVisit?.characterId.find(target.id) ||
    eva.isInEva(ctx.db, target.id)
  ) {
    if (!target.connected) saveCharacter(ctx, { ...target, connected: true });
    return;
  }
  inventory.seedStorage(ctx, target.id);
  inventory.seedCharacterUniforms(ctx, target.id);
  alignPilotLayout(ctx, target.shipId);
  seedLegacyLabBodies(ctx, target.shipId);
  interactions.seedInteractions(ctx, target.shipId);
  saveCharacter(ctx, {
    ...ctx.db.character.id.find(target.id)!,
    connected: true,
  });
}

/** Public filtered view `own_active_character`: returns the caller's selected character (or sole legacy character). */
export function ownActiveCharacter(ctx: ReadContext) {
  const owned = [...ctx.db.character.by_owner.filter(ctx.sender)];
  if (owned.length === 0) return [];
  const session = ctx.db.activeCharacterSession.owner.find(ctx.sender);
  if (session) {
    const target = owned.find((c) => c.id === session.characterId);
    if (!target) return [];
    return [
      {
        characterId: session.characterId,
        revision: session.revision,
        updatedMicros: session.updatedMicros,
      },
    ];
  }
  if (owned.length === 1) {
    return [
      {
        characterId: owned[0]!.id,
        revision: 0n,
        updatedMicros: 0n,
      },
    ];
  }
  return [];
}

/**
 * Authoritative reducer `select_character`: atomically switches the caller's active character
 * with CAS revision checking, idempotent operation receipts, and safety guards on the outgoing character.
 */
export function selectCharacter(
  ctx: Context,
  args: {
    characterId: string;
    expectedRevision: bigint;
    operationId: string;
  },
): void {
  if (!OPERATION_ID_RE.test(args.operationId)) {
    throw new SenderError("Invalid character selection operation ID");
  }
  const characterId = args.characterId.trim();
  if (!characterId) {
    throw new SenderError("Character ID required");
  }
  if (args.expectedRevision < 0n) {
    throw new SenderError("Invalid expected revision");
  }

  const key = `${ctx.sender.toHexString()}:${args.operationId}`;
  const requestJson = JSON.stringify({
    characterId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const prior = ctx.db.characterSelectionReceipt.key.find(key);
  if (prior) {
    if (!prior.owner.isEqual(ctx.sender) || prior.requestJson !== requestJson) {
      throw new SenderError("Operation ID reused with a different request");
    }
    return;
  }

  const currentSession = ctx.db.activeCharacterSession.owner.find(ctx.sender);
  const currentRevision = currentSession?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision) {
    throw new SenderError("Character selection revision conflict");
  }

  const target = ctx.db.character.id.find(characterId);
  if (!target || !target.owner.isEqual(ctx.sender)) {
    throw new SenderError("Character not found");
  }

  detachOtherOwnedCharacters(ctx, target.id);

  const nextRevision = upsertActiveCharacterSession(ctx, ctx.sender, target.id);
  const freshTarget = ctx.db.character.id.find(target.id)!;
  hydrateAndConnectCharacter(ctx, freshTarget, "select");

  const receipts = [
    ...ctx.db.characterSelectionReceipt.by_owner.filter(ctx.sender),
  ].sort((a, b) =>
    a.revision < b.revision
      ? -1
      : a.revision > b.revision
        ? 1
        : a.createdMicros < b.createdMicros
          ? -1
          : 1,
  );
  while (receipts.length >= MAX_SELECTION_RECEIPTS_PER_OWNER) {
    ctx.db.characterSelectionReceipt.key.delete(receipts.shift()!.key);
  }
  ctx.db.characterSelectionReceipt.insert({
    key,
    owner: ctx.sender,
    requestJson,
    characterId: target.id,
    revision: nextRevision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
