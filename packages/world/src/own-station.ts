import { freshPassengerGrantId } from "./construction-passenger-session";
/**
 * Stations that players own, as far as the rest of the server has to know them: which vessel is one,
 * that it never moves, that others only break what can be mended, and whom its owner lets in. Deployment and
 * selling is in `own-station-trade.ts`.
 *
 * It is a vessel like every ship, with the same rights, storage, machines and power. Only it is not in
 * the solver: ships meet it as a fixed body, like the big stations, so it costs a step nothing.
 */
import { SenderError } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { OWN_STATION } from "@sidereal/content/own-station";
import { contactOutline, type RigidBody } from "@sidereal/sim/collision";
import { stationPartBreaks } from "@sidereal/sim/own-station";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { clean } from "./plain-text";
import { activeCharacterFor } from "./active-character";
import { connectedActor } from "./cargo-containers";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import type { SpaceMover } from "./shared-world-physics";
import { visibleShipIds } from "./shared-world-views";
import { foundKey } from "./station-near";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** The small databases of older tests have no such table. */
type StationDb = Partial<Pick<ReadContext["db"], "ownStation">>;

export const isOwnStation = (db: StationDb, shipId: string) =>
  !!db.ownStation?.shipId.find(shipId);
export const ownStationOf = (db: StationDb, characterId: string) =>
  db.ownStation?.characterId.find(characterId) ?? undefined;
export const STAYS_TEXT = "A station stays where it is";
/** For every order that would move a vessel. */
export function requireMovable(db: StationDb, shipId: string) {
  if (isOwnStation(db, shipId)) throw new SenderError(STAYS_TEXT);
}

/** Every station of a system with its place. There is one for each player at most, so all are read. */
export function* ownStationsIn(
  db: ReadContext["db"],
  systemId?: string,
  only: (shipId: string) => boolean = () => true,
) {
  for (const row of db.ownStation?.iter() ?? []) {
    if (!only(row.shipId)) continue;
    const motion = shipMotionOf(db, row.shipId);
    if (motion && (systemId === undefined || motion.systemId === systemId))
      yield { ...row, motion };
  }
}
export const ownStationRadiusM = (db: ReadContext["db"], shipId: string) =>
  shipPrefabBinding(db, shipId)?.eva.radiusM ?? 30;

/** Anything a ship meets is a feather to it. */
const MASS_KG = 1e12;
/** Farther than any ship or rock goes in one step. */
const NEAR_M = 400;
/** What moves near one of them meets a wall. */
export function ownStationBodies(
  db: ReadContext["db"],
  systemId: string,
  movers: readonly SpaceMover[],
): RigidBody[] {
  if (!db.ownStation?.count()) return [];
  const bodies: RigidBody[] = [];
  for (const { shipId, motion } of ownStationsIn(db, systemId)) {
    if (
      !movers.some((m) => Math.hypot(m.x - motion.x, m.y - motion.y) < NEAR_M)
    )
      continue;
    const model = shipPrefabBinding(db, shipId)?.eva,
      outline = model && contactOutline(model);
    if (!outline) continue;
    const c = Math.cos(motion.heading),
      s = Math.sin(motion.heading),
      radius = Math.hypot(outline.halfX, outline.halfY);
    bodies.push({
      id: shipId,
      x: motion.x + outline.x * c - outline.y * s,
      y: motion.y + outline.x * s + outline.y * c,
      ...{ vx: 0, vy: 0, omega: 0, heading: motion.heading },
      ...{ massKg: MASS_KG, inertia: MASS_KG * radius ** 2 },
      ...{ radius, halfLength: 0, outline },
      ...{ lateralOffset: -outline.x, longitudinalOffset: -outline.y },
    });
  }
  return bodies;
}

/** The least health that a hit leaves this part. Shields, guns and scanners can break; the rest holds,
 * so nobody loses a station while they are away. */
export const leastHealth = (
  db: StationDb,
  shipId: string,
  part: { id: string; hp: number },
) =>
  isOwnStation(db, shipId) && !stationPartBreaks(part.id)
    ? part.hp * OWN_STATION.holdsShare
    : 0;

/** The owner, or somebody with the owner's pass. */
export function welcomeAt(
  db: Pick<ReadContext["db"], "ship" | "constructionPassengerGrant">,
  shipId: string,
  actor: { id: string; owner: Identity },
) {
  if (db.ship.id.find(shipId)?.owner.isEqual(actor.owner)) return true;
  for (const grant of db.constructionPassengerGrant.by_ship.filter(shipId))
    if (grant.granteeId === actor.id) return true;
  return false;
}
/** The stations of players that let this character in: their own, and those they have a pass for. */
export function* openStations(
  ctx: ReadContext,
  characterId: string,
): Generator<string> {
  const own = ownStationOf(ctx.db, characterId);
  if (own) yield own.shipId;
  for (const grant of ctx.db.constructionPassengerGrant.by_grantee.filter(
    ctx.sender,
  ))
    if (grant.granteeId === characterId && isOwnStation(ctx.db, grant.shipId))
      yield grant.shipId;
}
export const unfoldingCore = (db: ReadContext["db"], shipId: string) =>
  db.shipBuildQueue?.shipId
    .find(shipId)
    ?.operationId.startsWith("station-core:") ?? false;

/** The same invitation and deployment rules apply to hand and automatic docking. */
export function requireOpenCollar(
  db: ReadContext["db"],
  shipId: string,
  actor: Parameters<typeof welcomeAt>[2],
) {
  if (!welcomeAt(db, shipId, actor))
    throw new SenderError(refusedAtLock(db, shipId));
  if (unfoldingCore(db, shipId))
    throw new SenderError("Wait for the station core to unfold");
}

/** Said at the lock to people who are not let in. */
export function refusedAtLock(db: ReadContext["db"], shipId: string) {
  const row = db.ownStation.shipId.find(shipId)!;
  return `${db.ship.id.find(shipId)?.name ?? "This station"} belongs to ${row.ownerName}, who has not let you in yet. Ask them for a pass`;
}

// ------------------------------------------------------------------------ guests

/** A pass that the owner takes back does not end by itself. */
const FOR_GOOD_MICROS = 100n * 365n * 86_400_000_000n;
const cargoGrantId = (shipId: string, characterId: string) =>
  `${shipId}:${characterId}:inventory.transfer`;
const nameKey = (name: string) => clean(name).toLowerCase();

/** The owner names somebody who may come in, and whether they may use what is there; or takes it back.
 * These are the same rows as the passes and the cargo right of ships, only without an end. */
export function setStationGuest(
  ctx: Context,
  args: { name: string; allow: boolean; uses: boolean },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    own = ownStationOf(db, actor.id);
  if (!own) throw new SenderError("You have no station of your own");
  const { shipId } = own,
    wanted = nameKey(args.name),
    found = wanted
      ? [...db.character.iter()].filter(({ name }) => nameKey(name) === wanted)
      : [];
  if (!found.length)
    throw new SenderError(`Nobody is called ${args.name.trim() || "that"}`);
  const passes = [...db.constructionPassengerGrant.by_ship.filter(shipId)],
    // Of two people with one name the guest is meant when a pass is taken back.
    guest = args.allow
      ? found[0]!
      : found.find(({ id }) => passes.some((p) => p.granteeId === id));
  if (!guest) throw new SenderError(`${found[0]!.name} has no pass`);
  if (args.allow && found.length > 1)
    throw new SenderError(
      `More than one person is called ${guest.name}. Nobody can tell them apart`,
    );
  if (guest.owner.isEqual(actor.owner))
    throw new SenderError("You need no pass for your own station");
  const instance = db.constructionInstance.id.find(shipId)!,
    pass = passes.find((p) => p.granteeId === guest.id),
    cargoId = cargoGrantId(shipId, guest.id),
    cargo = db.shipInventoryGrant.id.find(cargoId);
  if (!args.allow) {
    // Whoever is inside is set down beside it by the rules of ships (`expireShipPassengers`).
    if (pass) db.constructionPassengerGrant.id.delete(pass.id);
    if (cargo) db.shipInventoryGrant.id.delete(cargoId);
    return;
  }
  if (!pass && passes.length >= OWN_STATION.guests)
    throw new SenderError(`${OWN_STATION.guests} guests are the most`);
  const expiresMicros = ctx.timestamp.microsSinceUnixEpoch + FOR_GOOD_MICROS,
    people = {
      ...{ shipId, owner: actor.owner, granteeId: guest.id },
      granteeOwner: guest.owner,
    };
  if (!pass || pass.instanceRevision !== instance.revision) {
    if (pass) db.constructionPassengerGrant.id.delete(pass.id);
    db.constructionPassengerGrant.insert({
      rights: 0,
      oneVisit: false,
      endWithOwner: false,
      accepted: false,
      ...{ id: freshPassengerGrantId(ctx), ...people },
      deckId: instance.spawnDeckId,
      ...{ instanceRevision: instance.revision, expiresMicros, revision: 1n },
    });
  }
  if (args.uses && !cargo)
    db.shipInventoryGrant.insert({
      ...{ id: cargoId, ...people, capability: "inventory.transfer" },
      ...{ expiresMicros, revoked: false, revision: 1n },
    });
  if (!args.uses && cargo) db.shipInventoryGrant.id.delete(cargoId);
}

// ------------------------------------------------------------------ who knows it

/** Does this account know where it stands? The owner and whoever has a pass from anywhere; others once
 * they have been in sight of it (`findOwnStations`). */
export function ownStationKnownTo(
  db: Pick<ReadContext["db"], "ship" | "constructionPassengerGrant"> &
    Partial<Pick<ReadContext["db"], "stationFound">>,
  shipId: string,
  owner: Identity,
) {
  if (
    db.ship.id.find(shipId)?.owner.isEqual(owner) ||
    db.stationFound?.key.find(foundKey(owner, shipId))
  )
    return true;
  for (const grant of db.constructionPassengerGrant.by_ship.filter(shipId))
    if (grant.granteeOwner.isEqual(owner)) return true;
  return false;
}
/** World step, once a second: whoever has one in sight keeps it on their map. It never moves. */
export function findOwnStations(ctx: Context) {
  const { db } = ctx;
  for (const { shipId, motion } of ownStationsIn(db)) {
    const near = new Map<string, Identity>();
    const see = (person?: {
      connected: boolean;
      id: string;
      owner: Identity;
    }) => person?.connected && near.set(person.id, person.owner);
    for (const ship of shipMotionsIn<ShipMotionRow>(db, motion.systemId))
      if (withinSpaceDiscovery(ship, motion))
        for (const person of db.character.by_ship.filter(ship.shipId))
          see(person);
    for (const body of db.evaBody.iter())
      if (
        body.systemId === motion.systemId &&
        withinSpaceDiscovery(body, motion)
      )
        see(db.character.id.find(body.characterId) ?? undefined);
    for (const owner of near.values()) {
      if (db.ship.id.find(shipId)?.owner.isEqual(owner)) continue;
      const key = foundKey(owner, shipId);
      if (!db.stationFound.key.find(key))
        db.stationFound.insert({
          ...{ key, stationId: shipId },
          foundMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    }
  }
}

// ------------------------------------------------------------------------- views

/** Those that the caller knows, or has in sight now. A sensor shows the others as a mark without a
 * name, like any ship. */
export function visibleOwnStations(ctx: ReadContext) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor || !db.ownStation.count()) return [];
  const inSight = new Set(visibleShipIds(ctx));
  return [
    ...ownStationsIn(
      db,
      undefined,
      (shipId) =>
        inSight.has(shipId) || ownStationKnownTo(db, shipId, ctx.sender),
    ),
  ].map(({ shipId, characterId, ownerName, motion }) => ({
    ...{ shipId, name: db.ship.id.find(shipId)?.name ?? "" },
    ownerName,
    ...{ systemId: motion.systemId, x: motion.x, y: motion.y },
    ...{ heading: motion.heading, mine: characterId === actor.id },
    welcome: welcomeAt(db, shipId, actor),
  }));
}
export function ownStationGuests(ctx: ReadContext) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    own = actor && ownStationOf(db, actor.id);
  return own
    ? [...db.constructionPassengerGrant.by_ship.filter(own.shipId)].map(
        ({ granteeId }) => ({
          characterId: granteeId,
          name: db.character.id.find(granteeId)?.name ?? "",
          uses: !!db.shipInventoryGrant.id.find(
            cargoGrantId(own.shipId, granteeId),
          ),
        }),
      )
    : [];
}
