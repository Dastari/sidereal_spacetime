/**
 * The storage of the weapons of a ship or a station, opened on a spacewalk. The hull has no deck out there, so the world
 * step writes down which of them an arm reaches (`character_cargo_reach`, on the deck `outside`), and
 * everything else is the one inventory of `scoped-inventory-authority.ts`.
 */
import { stationStaff } from "./station-staff";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { worldToShip } from "@sidereal/sim/eva";
import { evaBodyModel } from "@sidereal/sim/structure/skin";
import {
  ammoSockets,
  outsideReachM,
  reachesFromOutside,
  type AmmoSocket,
} from "@sidereal/sim/ship-ammo-places";
import {
  gunsOfStation,
  OUTSIDE_DECK,
  stationGunsId,
} from "@sidereal/sim/ship-ammo-store";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { ammoBoxes } from "./ship-ammo-stores";
import { readShipArmament } from "./ship-mount-activation";
import { shipMotionOf } from "./ship-motion";
import { stationGunSockets } from "./station-gun-parts";
import { distanceToStation, stationKnownTo } from "./station-near";
import { poseOf } from "./station-plan-host";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = ViewCtx<InferSchema<typeof world>>["db"];
type Body = NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>;

/** Ships whose owner gave this person the right to the cargo. Without `nowMicros` the world step
 * takes the old ones away. */
function* friendsShips(db: Db, characterId: string, nowMicros = 0n) {
  const owner = db.character.id.find(characterId)?.owner;
  if (!owner) return;
  for (const g of db.shipInventoryGrant.by_grantee.filter(owner))
    if (
      g.granteeId === characterId &&
      g.capability === "inventory.transfer" &&
      !g.revoked &&
      (!nowMicros || g.expiresMicros > nowMicros)
    )
      yield g.shipId;
}

/** The ship whose weapons somebody on a spacewalk reaches, and their containers. It does not read
 * where they float, so a view on it runs only when that changes. */
export function outsideReach(db: Db, characterId: string) {
  const row = db.characterCargoReach?.id.find(characterId);
  if (
    row?.deckId !== OUTSIDE_DECK ||
    db.constructionLocation.characterId.find(characterId)
  )
    return undefined;
  const visit = {
      characterId,
      visitId: `outside:${characterId}`,
      instanceId: row.instanceId,
      deckId: OUTSIDE_DECK,
    },
    containerIds = JSON.parse(row.rootsJson) as string[],
    stationId = gunsOfStation(row.instanceId);
  if (stationId) {
    const owner = db.character.id.find(characterId)?.owner;
    return (
      owner && {
        visit,
        containerIds,
        station: { stationId, lifecycle: "active" },
        admission: {
          ...{ stationId, constructionInstanceId: row.instanceId, owner },
          ...{ visitId: visit.visitId, characterId },
          // Testers count as staff until stations have staff.
          role: stationStaff(db, owner)
            ? ("staff" as const)
            : ("visitor" as const),
          admittedVia: "dock" as const,
        },
      }
    );
  }
  const access = db.gameShipAccess.shipId.find(row.instanceId);
  if (
    access?.lifecycle !== "active" ||
    (access.characterId !== characterId &&
      ![...friendsShips(db, characterId)].includes(row.instanceId))
  )
    return undefined;
  return { visit, containerIds, station: undefined, admission: undefined };
}

/** Out there everybody is at one point, and so is what they reach: the rules for a deck hold. */
export const OUTSIDE_POINT = [0, 0, 0] as const;
export const outsideFrame = (shipId: string): DeckCollisionFrame => ({
  shipId,
  deckId: OUTSIDE_DECK,
  fingerprint: OUTSIDE_DECK,
  elevationM: 0,
  floors: [
    [
      [-2, -2],
      [2, -2],
      [2, 2],
      [-2, 2],
    ],
  ],
  obstacles: [],
  segments: [],
});

type Weapon = AmmoSocket & { reachM: number };
const socketsOf = new WeakMap<object, Weapon[]>();
/** After the bodies moved. */
export function stepOutsideReach({ db }: Context, now: bigint) {
  if (!stepStarts(now, 200_000n)) return;
  for (const body of db.evaBody.iter()) {
    const row = reachOf(db, body, now),
      old = db.characterCargoReach.id.find(body.characterId);
    if (!row) {
      if (old?.deckId === OUTSIDE_DECK)
        db.characterCargoReach.id.delete(body.characterId);
    } else if (!old) db.characterCargoReach.insert(row);
    else if (
      old.instanceId !== row.instanceId ||
      old.deckId !== row.deckId ||
      old.rootsJson !== row.rootsJson
    )
      db.characterCargoReach.id.update(row);
  }
}
function reachOf(db: Db, body: Body, nowMicros: bigint) {
  const own = [...db.gameShipAccess.by_owner.filter(body.owner)].flatMap(
    ({ shipId, characterId }) =>
      characterId === body.characterId ? [shipId] : [],
  );
  for (const shipId of [
    ...own,
    ...friendsShips(db, body.characterId, nowMicros),
  ]) {
    const pose = shipMotionOf(db, shipId);
    if (pose?.systemId !== body.systemId) continue;
    const rig =
      Math.hypot(pose.x - body.x, pose.y - body.y) < 200 &&
      readShipArmament({ db }, shipId);
    if (!rig) continue;
    let sockets = socketsOf.get(rig);
    if (!sockets) {
      sockets = ammoSockets(rig.doc, rig.catalog, rig.installed).flatMap((s) =>
        s.outside
          ? [
              {
                ...s,
                reachM: outsideReachM(
                  evaBodyModel(rig.doc, rig.catalog).hull,
                  s,
                ),
              },
            ]
          : [],
      );
      socketsOf.set(rig, sockets);
    }
    const at = worldToShip(pose, [body.x, body.y]),
      boxes = ammoBoxes(db, shipId),
      ids = sockets.flatMap((s) =>
        reachesFromOutside(s, at, s.reachM) && boxes.has(s.mountId)
          ? [boxes.get(s.mountId)!]
          : [],
      );
    if (ids.length)
      return {
        id: body.characterId,
        instanceId: shipId,
        deckId: OUTSIDE_DECK,
        stamp: "",
        rootsJson: JSON.stringify(ids),
      };
  }
  return stationReachOf(db, body);
}
/** Farther from the rooms than any gun of a station is reached from: some stand on long struts. */
const STATION_NEAR_M = 60;
function stationReachOf(db: Db, body: Body) {
  for (const host of db.stationPlanHost.by_system.filter(body.systemId)) {
    if (
      host.stage === "off" ||
      !stationKnownTo(db, host, body.owner) ||
      distanceToStation(db, host, body) > STATION_NEAR_M
    )
      continue;
    const at = worldToShip(poseOf(host), [body.x, body.y]),
      instanceId = stationGunsId(host.stationId),
      boxes = ammoBoxes(db, instanceId),
      ids = stationGunSockets(db, host).flatMap((s) =>
        reachesFromOutside(s, at, s.reachM) && boxes.has(s.mountId)
          ? [boxes.get(s.mountId)!]
          : [],
      );
    if (ids.length)
      return {
        ...{ id: body.characterId, instanceId, deckId: OUTSIDE_DECK },
        ...{ stamp: "", rootsJson: JSON.stringify(ids) },
      };
  }
  return undefined;
}
