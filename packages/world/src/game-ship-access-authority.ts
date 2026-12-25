import { shipPlan } from "./ship-parts-kept";
import { t } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import {
  gameShipAccess,
  type GameShipBinding,
} from "@sidereal/sim/game-ship-access";
import {
  activeCharacterFor,
  type ActiveCharacterReadDb,
} from "./active-character";
import { shipMotionOf } from "./ship-motion";
export const GAME_OWNED_TEMPLATE_NAMESPACE = "trusted-starter-templates";
type Find<T, K = string> = { find(id: K): T | null | undefined };
type Owned = { owner: Identity };
type Actor = Owned & { id: string; shipId: string };
/** Minimal read contract shared by views and command/tick access adapters. */
export interface GameShipAccessDatabase {
  character: { by_owner: { filter(owner: Identity): Iterable<Actor> } };
  activeCharacterSession?: ActiveCharacterReadDb<Actor>["activeCharacterSession"];
  gameShipAccess: {
    shipId: Find<
      Omit<GameShipBinding, "ownerId" | "lifecycle"> &
        Owned & { lifecycle: string }
    >;
  };
  constructionInstance: {
    id: Find<
      Owned & {
        id: string;
        workspaceId: string;
        revision: bigint;
        blueprintSha256: string;
        blueprintId?: string;
      }
    >;
  };
  constructionDeck: { id: Find<{ id: string; instanceId: string }> };
  ship: { id: Find<Owned & { id: string; name: string }> };
  shipWorldMotion: { shipId: Find<{ shipId: string; systemId: string }> };
  constructionLocation: {
    characterId: Find<{
      characterId: string;
      instanceId: string;
      deckId: string;
    }>;
  };
  worldAdmission: {
    characterId: Find<
      Owned & { characterId: string; shipId: string; systemId: string }
    >;
  };
  retiredIdentity: { source: Find<unknown, Identity> };
  /** Physical EVA presence never grants private interior reads. */
  evaBody?: {
    characterId: Find<{
      characterId: string;
      exitShipId: string;
      visitId: string;
      deckId: string;
      systemId: string;
      x: number;
      y: number;
    }>;
  };
  authSession: {
    by_owner: {
      filter(
        owner: Identity,
      ): Iterable<{ game: boolean; expiresMicros: bigint }>;
    };
  };
}
export interface GameShipAccessContext {
  db: GameShipAccessDatabase;
  sender: Identity;
}
/** All facts come from private rows. Tick/reducer callers pass the real current
 * time and use the actor's verified owner; views use materialized auth expiry. */
export function ownedGameShipAccess(
  ctx: GameShipAccessContext,
  targetInstanceId: string,
  targetDeckId: string,
  nowMicros?: bigint,
) {
  return resolveOwnedAccess(
    ctx,
    targetInstanceId,
    targetDeckId,
    shipPlan(ctx.db, targetInstanceId),
    nowMicros,
  );
}

// Read the large instance row once when a view needs both the revision and
// access. Keep this local to a single read. All other facts stay live.
export function readGameShipInstance<C extends GameShipAccessContext>(
  ctx: C,
  targetInstanceId: string,
) {
  const instance = shipPlan(ctx.db, targetInstanceId) as ReturnType<
    C["db"]["constructionInstance"]["id"]["find"]
  >;
  return {
    instance,
    access: (deckId: string) =>
      resolveOwnedAccess(ctx, targetInstanceId, deckId, instance),
  };
}

export interface OwnedShipAccessPreRead {
  deck?: ReturnType<GameShipAccessDatabase["constructionDeck"]["id"]["find"]>;
  location?: ReturnType<
    GameShipAccessDatabase["constructionLocation"]["characterId"]["find"]
  >;
  admission?: ReturnType<
    GameShipAccessDatabase["worldAdmission"]["characterId"]["find"]
  >;
  characterId?: string;
  sessionVerified?: boolean;
  shipMotion?: { shipId: string; systemId: string } | null | undefined;
}
/** Reuse an already-fetched construction_instance row within the same view/step call. */
export function ownedGameShipAccessForInstance(
  ctx: GameShipAccessContext,
  targetInstanceId: string,
  targetDeckId: string,
  instance: ReturnType<
    GameShipAccessDatabase["constructionInstance"]["id"]["find"]
  >,
  nowMicros?: bigint,
  preRead?: OwnedShipAccessPreRead,
) {
  return resolveOwnedAccess(
    ctx,
    targetInstanceId,
    targetDeckId,
    instance,
    nowMicros,
    preRead,
  );
}

import { rememberedAccess } from "./access-marks";
import { hasGameReadAccess } from "./game-read-access";
const resolveOwnedAccess: typeof findOwnedAccess = (
  ctx,
  targetInstanceId,
  targetDeckId,
  instance,
  nowMicros,
  preRead,
) => {
  const find = () =>
    findOwnedAccess(
      ctx,
      targetInstanceId,
      targetDeckId,
      instance,
      nowMicros,
      preRead,
    );
  if (nowMicros !== undefined || preRead) return find();
  let denied: ReturnType<typeof find> | undefined;
  return (
    rememberedAccess(
      ctx.db,
      ctx.sender,
      `access|${targetInstanceId}|${targetDeckId}`,
      () => {
        const value = find();
        if (value.readInterior)
          return { shipId: targetInstanceId, value, keep: true };
        denied = value;
      },
    ) ?? denied!
  );
};
function findOwnedAccess(
  ctx: GameShipAccessContext,
  targetInstanceId: string,
  targetDeckId: string,
  instance: ReturnType<
    GameShipAccessDatabase["constructionInstance"]["id"]["find"]
  >,
  nowMicros?: bigint,
  preRead?: OwnedShipAccessPreRead,
) {
  const principalId = ctx.sender.toHexString();
  const denied = () => gameShipAccess({ principalId, liveGame: false });
  if (instance?.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE) return denied();
  if (
    !preRead?.sessionVerified &&
    (nowMicros === undefined
      ? !hasGameReadAccess(
          ctx.db as unknown as Parameters<typeof hasGameReadAccess>[0],
          ctx.sender,
        )
      : ctx.db.retiredIdentity.source.find(ctx.sender) ||
        ![...ctx.db.authSession.by_owner.filter(ctx.sender)].some(
          (s) => s.game && s.expiresMicros > nowMicros,
        ))
  )
    return denied();
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return denied();
  const sameActor = preRead?.characterId === actor.id;
  const binding = ctx.db.gameShipAccess.shipId.find(targetInstanceId),
    deck =
      preRead && "deck" in preRead
        ? preRead.deck
        : ctx.db.constructionDeck.id.find(targetDeckId),
    ship = ctx.db.ship.id.find(targetInstanceId),
    motion =
      preRead && "shipMotion" in preRead
        ? preRead.shipMotion
        : shipMotionOf(ctx.db, targetInstanceId),
    aboard =
      sameActor && "location" in preRead!
        ? preRead!.location
        : ctx.db.constructionLocation.characterId.find(actor.id),
    location = aboard,
    admission =
      sameActor && "admission" in preRead!
        ? preRead!.admission
        : ctx.db.worldAdmission.characterId.find(actor.id);
  if (
    !binding ||
    !deck ||
    !ship ||
    !motion ||
    !location ||
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    !["active", "suspended"].includes(binding.lifecycle)
  )
    return denied();
  const access = gameShipAccess({
    principalId,
    liveGame: true,
    actor: {
      id: actor.id,
      ownerId: actor.owner.toHexString(),
      shipId: actor.shipId,
    },
    binding: {
      ...binding,
      ownerId: binding.owner.toHexString(),
      lifecycle: binding.lifecycle as "active" | "suspended",
    },
    // Named fields: copying the row would read the ship's plan (construction-instance-head.ts).
    instance: {
      id: instance.id,
      ownerId: instance.owner.toHexString(),
      revision: instance.revision,
      blueprintSha256: instance.blueprintSha256,
      blueprintId: instance.blueprintId,
    },
    ship: { id: ship.id, ownerId: ship.owner.toHexString() },
    motion,
    deck,
    location,
    admission,
  });
  return access;
}
export const gameShipAccessProjection = t.row("GameShipAccessStatus", {
  shipId: t.string().primaryKey(),
  characterId: t.string(),
  instanceId: t.string(),
  deckId: t.string(),
  revision: t.u64(),
  templateSha256: t.string(),
});
export function ownGameShipAccess(ctx: GameShipAccessContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !location ||
    !ownedGameShipAccess(ctx, location.instanceId, location.deckId).readInterior
  )
    return [];
  const b = ctx.db.gameShipAccess.shipId.find(actor.shipId)!;
  return [
    {
      shipId: b.shipId,
      characterId: b.characterId,
      instanceId: b.instanceId,
      deckId: b.deckId,
      revision: b.instanceRevision,
      templateSha256: b.templateSha256,
    },
  ];
}
