import { CREDITS, startingCredits } from "@sidereal/content/currencies";
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { insertCharacter } from "./character-place";
import type world from "./index";
import { clean as plainText } from "./plain-text";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { issuePersonalKit } from "./personal-kit";
import {
  boardPrefabShip,
  prefabShipSpawner,
  requireSpawner,
} from "./ship-assign";
import { MAX_CHARACTERS_PER_ACCOUNT } from "./active-character";
import { recordLifecycleEvent } from "./lifecycle";
import { isEarlierPlan } from "./prefab-ship-pins";
import { beginFirstQuests } from "./rules/quests";
import { changeMoney } from "./wallet";
import { noteShipIssue } from "./ship-kept-material";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadDb = {
  shipPolicy: {
    id: {
      find(
        id: string,
      ): { starterPrefabId: string; revision: bigint } | null | undefined;
    };
  };
};

export const SHIP_POLICY_ID = "global";

/** Configured starter prefab, or "" (the default, also when no policy row
 * exists): new characters never receive a legacy Wayfarer and wait for an
 * operator-assigned ship. */
export function starterPrefabId(ctx: { db: ReadDb }) {
  return ctx.db.shipPolicy.id.find(SHIP_POLICY_ID)?.starterPrefabId ?? "";
}

/** Legacy starter configured (isolated legacy regression only). */
export function legacyStarterConfigured(ctx: { db: ReadDb }) {
  const id = starterPrefabId(ctx);
  return !!id && !!prefabShipSpawner(id)?.legacy;
}

/** A character that exists without any ship: after a wipe, or created while no
 * starter prefab is configured. No frame, no flight input, until boarded. */
export function isAwaitingShip(actor: { shipId: string }) {
  return actor.shipId === "";
}

export function setStarterPrefab(
  ctx: Context,
  args: {
    operationId: string;
    prefabId: string;
    expectedCatalogRevision: string;
    allowLegacy: boolean;
  },
) {
  requireShipOperator(ctx);
  const request = JSON.stringify({
    prefabId: args.prefabId,
    expectedCatalogRevision: args.expectedCatalogRevision,
    allowLegacy: args.allowLegacy,
  });
  if (
    priorOperation(
      ctx.db,
      ctx.sender,
      args.operationId,
      "starter-policy",
      request,
    )
  )
    return;
  if (args.prefabId) {
    requireSpawner(
      args.prefabId,
      args.expectedCatalogRevision,
      args.allowLegacy,
    );
    // Regression tests may still ask for one (#509).
    if (isEarlierPlan(args.prefabId) && !args.allowLegacy)
      throw new SenderError(
        `${args.prefabId} is an earlier plan. No new captain gets one`,
      );
  }
  const prior = ctx.db.shipPolicy.id.find(SHIP_POLICY_ID);
  const row = {
    id: SHIP_POLICY_ID,
    starterPrefabId: args.prefabId,
    revision: (prior?.revision ?? 0n) + 1n,
    operationId: args.operationId,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (prior) ctx.db.shipPolicy.id.update(row);
  else ctx.db.shipPolicy.insert(row);
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind: "starter-policy",
    request,
    summaryJson: archiveJson({
      starterPrefabId: args.prefabId,
      previous: prior ? prior.starterPrefabId : null,
      revision: row.revision,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** More than any new character needs, with its kit, ship and visit. */
const IDS_PER_CHARACTER = 1024;
/**
 * An id nobody has. SpacetimeDB seeds a transaction's random numbers with its
 * timestamp alone, so two characters made in the same microsecond draw the same ids
 * in the same order (#557). Then this one starts behind everything the other drew.
 */
function freshCharacterId(ctx: Context) {
  for (let others = 0; others < 8; others++) {
    const id = ctx.newUuidV4().toString();
    if (!ctx.db.character.id.find(id) && !ctx.db.inventoryItem.id.find(id))
      return id;
    for (let i = 0; i < IDS_PER_CHARACTER; i++) ctx.newUuidV4();
  }
  throw new SenderError("Fresh character UUID required");
}

/** Persistent character with its personal carried kit, its first credits and no ship. */
export function createShiplessCharacter(
  ctx: Context,
  name: string,
  options: { allowAdditional?: boolean } = {},
) {
  const clean = plainText(name);
  if (clean.length < 2 || clean.length > 40)
    throw new SenderError("Use a character name between 2 and 40 characters");
  const ownedCount = [...ctx.db.character.by_owner.filter(ctx.sender)].length;
  if (!options.allowAdditional && ownedCount > 0)
    throw new SenderError("Account already has a character");
  if (ownedCount >= MAX_CHARACTERS_PER_ACCOUNT)
    throw new SenderError("Maximum character slots reached");
  const id = freshCharacterId(ctx);
  insertCharacter(ctx, {
    id,
    owner: ctx.sender,
    name: clean,
    shipId: "",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  recordLifecycleEvent(
    ctx,
    { objectId: id, objectKind: "character" },
    "object.created",
    { causationId: `create:${id}`, actorId: id },
    { name: clean },
  );
  issuePersonalKit(ctx, id);
  changeMoney(
    ctx,
    { id, owner: ctx.sender },
    {
      currency: CREDITS,
      delta: BigInt(startingCredits()),
      reason: "new-character",
      operationId: `create:${id}`,
    },
  );
  return id;
}

/** New-account onboarding. With no starter prefab (the default) the character
 * waits for an operator-assigned ship. */
export function onboardNewCharacter(
  ctx: Context,
  name: string,
  options: {
    allowAdditional?: boolean;
    starterPort?: "keystone" | "nelcynda";
  } = {},
) {
  const prefabId = starterPrefabId(ctx);
  const spawner = prefabId ? prefabShipSpawner(prefabId) : undefined;
  const characterId = createShiplessCharacter(ctx, name, options);
  beginFirstQuests(ctx, characterId, options.starterPort === "nelcynda");
  if (!spawner) return characterId; // No (or unregistered) starter: wait for a ship.
  const actor = ctx.db.character.id.find(characterId)!;
  boardPrefabShip(
    ctx,
    actor,
    spawner,
    { pose: { kind: "berth", starterPort: options.starterPort }, name: "" },
    `starter:${characterId}`,
    { next: 0 },
  );
  // The material of one free ship counts for each account (#988).
  if ([...ctx.db.character.by_owner.filter(ctx.sender)].length > 1)
    noteShipIssue(ctx, ctx.db.character.id.find(characterId)!.shipId);
  return characterId;
}
