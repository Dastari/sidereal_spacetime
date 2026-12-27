import { CONTACTS as factions } from "@sidereal/content/backgrounds";
import { activeCharacterFor } from "./active-character";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { WATCH_SHIPS, WATCH_SHIP_SUCCESSORS } from "@sidereal/content/prefabs";
import { TRUSTED_PREFAB_BLUEPRINT_PREFIX } from "@sidereal/sim/game-ship-access";
import { requireShipOperator } from "./ship-operator";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const faction = (id: string) => "f:" + id;
const person = (id: string) => "p:" + id;
const neutral = { standing: 0, atWar: false };
function relation(db: Reader["db"], from: string, to: string) {
  const a = db.factionStance.key.find(from + "/" + to) ?? neutral;
  const b = db.factionStance.key.find(to + "/" + from) ?? neutral;
  return {
    yours: a.standing,
    theirs: b.standing,
    yourWar: a.atWar,
    theirWar: b.atWar,
    hostile: a.atWar || b.atWar || Math.min(a.standing, b.standing) <= -75,
  };
}
function character(ctx: Reader) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (actor?.connected) return actor;
}
function write(
  ctx: Context,
  from: string,
  to: string,
  patch: { standing?: number; atWar?: boolean },
) {
  const key = from + "/" + to;
  const old = ctx.db.factionStance.key.find(key);
  const row = { key, ...(old ?? neutral), ...patch };
  if (!Number.isInteger(row.standing) || Math.abs(row.standing) > 100)
    throw new SenderError("Standing must be between -100 and 100");
  if (!row.standing && !row.atWar) {
    if (old) ctx.db.factionStance.key.delete(key);
  } else if (old) ctx.db.factionStance.key.update(row);
  else ctx.db.factionStance.insert(row);
}
/** Initial goodwill is one-way. The character has no stance or war. */
export function introduceCharacter(
  ctx: Context,
  characterId: string,
  factionId: string,
  standing: number,
) {
  write(ctx, faction(factionId), person(characterId), { standing });
}
export function setDisposition(
  ctx: Context,
  args: { factionId: string; standing?: number; atWar?: boolean },
) {
  const actor = character(ctx);
  if (!actor || !factions.has(args.factionId))
    throw new SenderError("Active character and known faction required");
  const patch =
    args.atWar === undefined
      ? { standing: args.standing }
      : { atWar: args.atWar };
  write(ctx, person(actor.id), faction(args.factionId), patch);
}
export function setFactionPolicy(
  ctx: Context,
  args: {
    factionId: string;
    targetId: string;
    standing: number;
    atWar: boolean;
  },
) {
  requireShipOperator(ctx);
  const { factionId, targetId, standing, atWar } = args;
  if (!factions.has(factionId) || factionId === targetId)
    throw new SenderError("Unknown or duplicate faction");
  const target = factions.has(targetId)
    ? faction(targetId)
    : ctx.db.character.id.find(targetId)
      ? person(targetId)
      : undefined;
  if (!target) throw new SenderError("Unknown faction or character");
  write(ctx, faction(factionId), target, { standing, atWar });
}
export function ownFactions(ctx: Reader) {
  const actor = character(ctx);
  if (!actor) return [];
  // Sentinel broadcasts its location openly. Never reveal other ships or control data.
  const station = ctx.db.defensePlatform.id.find("sentinel");
  const beacon = station && shipMotionOf(ctx.db, station.shipId);
  return [...factions].map(([id, name]) => {
    const point = station?.factionId === id ? beacon : undefined;
    return {
      id,
      name,
      ...relation(ctx.db, person(actor.id), faction(id)),
      beaconSystem: point?.systemId ?? "",
      beaconX: point?.x ?? 0,
      beaconY: point?.y ?? 0,
    };
  });
}
/** Whether the counters of a faction serve this character: not while either side is at war. */
export const factionDeals = (
  ctx: Pick<Reader, "db">,
  characterId: string,
  factionId: string,
) => !relation(ctx.db, person(characterId), faction(factionId)).hostile;
export function enemyShip(ctx: Context, source: string, shipId: string) {
  const platform = ctx.db.defensePlatform.shipId.find(shipId);
  if (platform)
    return (
      source !== platform.factionId &&
      relation(ctx.db, faction(source), faction(platform.factionId)).hostile
    );
  const access = ctx.db.gameShipAccess.shipId.find(shipId);
  if (!access || access.lifecycle !== "active") return false;
  const actor = ctx.db.character.id.find(access.characterId);
  // Only the active, occupied hull represents a player. Parked alternate ships are neutral.
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    !access.owner.isEqual(actor.owner) ||
    ctx.db.evaBody.characterId.find(actor.id) ||
    ctx.db.constructionLocation.characterId.find(actor.id)?.instanceId !==
      shipId ||
    ctx.db.worldAdmission.characterId.find(actor.id)?.shipId !== shipId
  )
    return false;
  return relation(ctx.db, faction(source), person(actor.id)).hostile;
}

/** Its designs of today and those that a ship in the world may still have. */
const blueprints = [
  ...WATCH_SHIPS.map(({ id }) => id),
  ...WATCH_SHIP_SUCCESSORS.keys(),
].map((id) => `${TRUSTED_PREFAB_BLUEPRINT_PREFIX}${id}:`);
/** One of the Watch's own ships, whoever put it there. */
export function isWatchShip(
  ctx: {
    db: {
      constructionInstance: {
        id: { find(id: string): { blueprintId: string } | null | undefined };
      };
    };
  },
  shipId: string,
) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  return (
    !!instance && blueprints.some((b) => instance.blueprintId.startsWith(b))
  );
}

// A manufacturer is not an allegiance. Only registered platforms and the ships
// of the Common Watch represent a faction. Independent pilots can still trigger return fire.
export function scannerDisposition(
  ctx: Reader,
  actorId: string,
  shipId: string,
  attacked: boolean,
) {
  const platform = ctx.db.defensePlatform.shipId.find(shipId);
  if (!platform && isWatchShip(ctx, shipId))
    return {
      ...stationDisposition(ctx, actorId, "security"),
      platform: false,
    };
  // Whoever comes near one is its prey (#1224).
  if (!platform && ctx.db.pirateShip?.shipId.find(shipId))
    return { faction: "Pirate", hostile: true, atWar: false, platform: false };
  if (!platform)
    return {
      faction: "Independent",
      hostile: attacked,
      atWar: false,
      platform: false,
    };
  return stationDisposition(ctx, actorId, platform.factionId);
}
export function stationDisposition(
  ctx: Reader,
  actorId: string,
  factionId: string,
) {
  const stance = relation(ctx.db, person(actorId), faction(factionId));
  return {
    faction: factions.get(factionId) ?? "Unknown",
    hostile: stance.hostile,
    atWar: stance.yourWar || stance.theirWar,
    platform: true,
  };
}
