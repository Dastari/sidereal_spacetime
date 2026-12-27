/**
 * Changing the running world from developer mode (#876). Every change goes the same way:
 *
 * 1. `developerPlan` does the change for real inside a transaction and takes it back, so what it
 *    says will happen is what does happen.
 * 2. `developerChange` does it again, if the things it rests on (`basis`) are still the same, and
 *    keeps a receipt: who, when, what, and how to take it back.
 *
 * Undo is a change like any other, so taking back an undo does the change again. Nobody who plays
 * loses a ship, and people keep their things and IDs.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { isJumpDriveActivePhase } from "@sidereal/sim/jump-drive";
import { onPlane } from "@sidereal/sim/rock-bands";
import { resolveItemDefinition } from "@sidereal/sim/pinned-definitions";
import { prefabById } from "@sidereal/content/prefabs";
import {
  isBackdrop,
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
} from "@sidereal/content/shared-system";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  readDeveloperChange,
  STATION_STAGE_NAMES,
  turnOf,
  VESSEL_NAME_MOST,
  type DeveloperChange,
  type DeveloperDone,
  type DeveloperPlan,
  type DeveloperUnplacedItem,
  type FloorPlace,
  type SpacePlace,
  type VesselKind,
  type VesselPlacementChoice,
} from "@sidereal/sim/developer-change";
import { peopleDifference, peopleOfPlan } from "@sidereal/sim/people-draft";
import {
  DEVELOPER_STATION_WORKSPACE,
  formatStationRevision,
  parseStationPlanBlueprint,
  stationComparison,
} from "@sidereal/sim/station-draft";
import {
  PINNED_STATION_PLANS,
  stationDistanceM,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { freeDeckSpot } from "./character-death";
import { saveCharacter } from "./character-place";
import { isDead } from "./combat-damage";
import {
  currentComponentCatalog,
  effectivePrefabPin,
} from "./component-catalog";
import {
  markShipFlightDirty,
  commitFlightCharacter,
} from "./construction-flight-dirty";
import { requireDeveloper } from "./developer";
import { publishedChanges } from "./developer-published";
import {
  archivedRows,
  forgetMoments,
  putRows,
  shipRows,
  shipStateRows,
  stationRows,
  takeRows,
  type SchemaTables,
} from "./developer-rows";
import { goLive, mapBefore } from "./developer-draft-system";
import { systemMapName } from "./system-map";
import {
  changeEconomy,
  readEconomy,
  takeEconomyBack,
  type EconomyEffect,
} from "./developer-economy";
import { testItems, testGift, type GiftEffect } from "./developer-items";
import { giveMoney, type MoneyEffect } from "./developer-money";
import { setPatrol, type PatrolEffect } from "./developer-patrols";
import {
  callStation,
  openShop,
  setStock,
  type ShopEffect,
} from "./developer-shops";
import { VESSEL_BLUEPRINT_PREFIX } from "./developer-draft-vessel";
import { takeLeftCharactersAlong } from "./developer-safety";
import {
  applyPublishedShipDesign,
  findPublishedShipDesign,
  publishedShipDesigns,
  requireNoActiveShipJobs,
} from "./developer-vessel-apply";
import {
  shipsDockedTo,
  updateShipWorldPose,
  zeroShipPilotInputs,
} from "./eva-docking";
import { LINE_ABOARD } from "./factory-floor-space";
import {
  addMachine,
  takeMachine,
  undoMachine,
  type MachineEffect,
} from "./developer-machines";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { isEarlierPlan, REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";
import { prefabShipSpawners } from "./ship-assign";
import { shipPrefabBinding } from "./ship-logic";
import {
  shipMotionOf,
  shipMotionsIn,
  shipPlacesIn,
  type ShipMotionRow,
} from "./ship-motion";
import { planPins, writePins } from "./item-definition-resync";
import { registryReader } from "./item-definitions";
import { archiveJson, archiveRow, requireOperationId } from "./ship-operator";
import {
  applyPrefabReplacement,
  planPrefabReplacement,
  replacedShipName,
  type ReplacePrefabShipArgs,
} from "./ship-replace";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { berthClaimOf, isShipClamped } from "./station-berths";
import {
  clearControls,
  revisionInUse,
  placeOnStation,
  requireFree,
  returnToShip,
  stationKnownTo,
  writeStation,
} from "./station-plan-host";
import { dropStationGunStores } from "./station-gun-stores";
import { applyShipJumpDriveConfig } from "./jump-drive";
import { isShipLockedInTransit, relocateShip } from "./transit-gate";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Host = NonNullable<ReturnType<Db["stationPlanHost"]["stationId"]["find"]>>;

const KIND = "developer-live";
const fail = (why: string): never => {
  throw new SenderError(why);
};
/** What a change did, kept in its receipt; undo turns it round. */
type Effect =
  | {
      did: "moved";
      kind: VesselKind;
      id: string;
      from: SpacePlace;
      /** The change that let the ship out of its berth. */
      claimOf?: string;
    }
  | { did: "stood"; id: string; from: FloorPlace }
  | MachineEffect
  | { did: "made"; kind: VesselKind; id: string }
  | { did: "gone"; kind: VesselKind; id: string }
  | {
      did: "swapped";
      id: string;
      /** Post-swap instance revision & blueprint hash so Undo refuses if the ship changed since. */
      afterRevision?: string;
      afterSha256?: string;
    }
  | {
      did: "edited";
      id: string;
      before: Pick<Host, "name" | "stage" | "planId" | "planRevision">;
    }
  | { did: "named"; id: string; before: string }
  | { did: "charted"; id: string }
  | {
      did: "revised";
      kind: "item" | "weapon";
      id: string;
      /** The things that changed: the revision they had, the one they got, and which they are. */
      moved: [from: number, to: number, items: string[]][];
    }
  | {
      did: "jump-drive";
      id: string;
      before:
        | { installed: true; tank: "medium" | "large"; fuelL: number }
        | { installed: false };
    }
  | ShopEffect
  | GiftEffect
  | MoneyEffect
  | PatrolEffect
  | EconomyEffect;
interface Work {
  readonly ctx: Context;
  readonly schema: SchemaTables;
  readonly operationId: string;
  /** It will be taken back at once. */
  readonly trial: boolean;
  readonly lines: string[];
  readonly warnings: string[];
  /** What somebody has to tick before it happens. */
  sure?: string;
  readonly unplaced: DeveloperUnplacedItem[];
  /** What the answer rests on. Nothing that moves by itself belongs in here. */
  readonly basis: unknown[];
}

// ------------------------------------------------------------------ words

const far = (m: number) =>
  m < 1000
    ? `${m < 10 && m % 1 ? m.toFixed(1) : Math.round(m)} m`
    : `${(m / 1000).toFixed(m < 100_000 ? 1 : 0)} km`;
const counted = (n: number, one: string, more = one + "s") =>
  n === 1 ? `1 ${one}` : `${n} ${more}`;
const shipName = (db: Db, id: string) =>
  db.ship.id.find(id)?.name || "The ship without a name";
const listed = (names: string[]) =>
  names.length < 4
    ? names.join(", ")
    : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
function moveWords(from: SpacePlace, to: SpacePlace) {
  const m = Math.hypot(to.x - from.x, to.y - from.y),
    turn = Math.round((turnOf(to.heading - from.heading) * 180) / Math.PI);
  return [
    m >= 0.05 ? `moves ${far(m)}` : "",
    turn ? `turns ${Math.abs(turn)}° ${turn > 0 ? "left" : "right"}` : "",
  ]
    .filter(Boolean)
    .join(" and ");
}

// ------------------------------------------------------------------ room for it

const GAP_M = 2;
function stationReachM({ plan }: CompiledStation) {
  let reach = 0;
  for (const wing of plan.wings) {
    const [x0, y0, x1, y1] = wing.bounds;
    for (const x of [x0, x1])
      for (const y of [y0, y1])
        reach = Math.max(reach, Math.hypot(...wingToStation(wing, [x, y])));
  }
  return reach;
}
const shipRadiusM = (db: Db, id: string) =>
  shipPrefabBinding(db, id)?.eva.radiusM ?? 10;
/** Refuses a place that is nearer to something than `needM`, and says how much is missing. */
function requireGap(name: string, distanceM: number, needM: number) {
  if (distanceM < needM)
    fail(
      `${name} is in the way. ${far(Math.max(1, Math.ceil(needM - distanceM)))} more room is needed`,
    );
}
/** Nothing solid stands too near to a thing, measured by the thing itself. */
function requireRoom(
  { ctx: { db } }: Work,
  systemId: string,
  self: string,
  distance: (point: { x: number; y: number }) => number,
) {
  if (!db.worldSystem.id.find(systemId)) fail("There is no such star system");
  for (const other of shipMotionsIn<ShipMotionRow>(db, systemId))
    if (other.shipId !== self)
      requireGap(
        shipName(db, other.shipId),
        distance(other),
        shipRadiusM(db, other.shipId) + GAP_M,
      );
  for (const body of db.systemBody.by_system.filter(systemId)) {
    const at =
      !isBackdrop(body.kind) && db.bodyWorldMotion.bodyId.find(body.id);
    if (at && distance(at) < body.radius + GAP_M)
      fail("A planet, moon or star is in the way");
  }
  for (const rock of db.fieldAsteroid.by_system.filter(systemId))
    if (onPlane(rock) && distance(rock) < rock.radius + GAP_M)
      fail("An asteroid is in the way");
}
function requireRoomForShip(
  w: Work,
  id: string,
  to: SpacePlace,
  berthed = false,
) {
  const { db } = w.ctx,
    radius = shipRadiusM(db, id);
  if (berthed) return;
  requireRoom(
    w,
    to.systemId,
    id,
    (p) => Math.hypot(p.x - to.x, p.y - to.y) - radius,
  );
  for (const host of db.stationPlanHost.by_system.filter(to.systemId))
    if (host.stage !== "off")
      requireGap(
        host.name,
        stationDistanceM(host, to, stationStructureFor(db, host)),
        radius + GAP_M,
      );
}
function requireRoomForStation(w: Work, host: Omit<Host, "updatedMicros">) {
  const { db } = w.ctx,
    station =
      stationStructureFor(db, host) ??
      fail("The game does not have this station design");
  requireRoom(w, host.systemId, host.stationId, (p) =>
    stationDistanceM(host, p, station),
  );
  const reach = stationReachM(station);
  for (const other of db.stationPlanHost.by_system.filter(host.systemId)) {
    const its =
      other.stationId !== host.stationId && stationStructureFor(db, other);
    if (its)
      requireGap(
        other.name,
        Math.hypot(other.x - host.x, other.y - host.y),
        reach + stationReachM(its),
      );
  }
}

// ------------------------------------------------------------------ ships

const poseOfShip = (m: ShipMotionRow): SpacePlace => ({
  systemId: m.systemId,
  x: m.x,
  y: m.y,
  heading: m.heading,
});
const motionOf = (db: Db, id: string) =>
  shipMotionOf<ShipMotionRow>(db, id) ??
  fail("That ship is not there any more");
/** The character that this ship belongs to. */
function captainOf(db: Db, shipId: string) {
  const access = db.gameShipAccess.shipId.find(shipId);
  return access
    ? (db.character.id.find(access.characterId) ??
        fail("The character it belongs to is not there any more"))
    : undefined;
}
function aboard(db: Db, shipId: string) {
  const ids = new Set([
    ...[...db.character.by_ship.filter(shipId)].map(({ id }) => id),
    ...[...db.constructionLocation.by_instance.filter(shipId)].map(
      ({ characterId }) => characterId,
    ),
  ]);
  return [...ids].flatMap((id) => db.character.id.find(id) ?? []);
}
/** Not coupled to anything, and not travelling (the record of an ended trip stays). */
function requireLoose(db: Db, id: string) {
  const name = shipName(db, id);
  if (shipsDockedTo(db, id))
    fail(`${name} is docked to another ship. Undock it first`);
  if (db.shipTransit.shipId.find(id)?.reason === "")
    fail(`${name} is travelling fast. Wait until it has stopped`);
}
/** The ship can go to another star system, and nobody who belongs to it stays behind. */
function requireSystemChange(db: Db, id: string, systemId: string) {
  const name = shipName(db, id),
    drive = db.shipJumpDrive.shipId.find(id);
  if (
    isShipLockedInTransit(db, id) ||
    isJumpDriveActivePhase(drive?.phase ?? "")
  )
    fail(
      `${name} is on its way through a gate or a jump. Wait until it is done`,
    );
  if (db.defensePlatform.shipId.find(id))
    fail(`${name} is a gun platform that keeps its own post`);
  const captain = captainOf(db, id),
    crew = aboard(db, id),
    away = [
      ...crew.filter(
        (p) =>
          db.evaBody.characterId.find(p.id) ||
          db.stationVisitorAdmission.characterId.find(p.id),
      ),
      ...(captain && !crew.some((p) => p.id === captain.id) ? [captain] : []),
    ];
  if (away.length)
    fail(
      `${listed(away.map((p) => p.name))} would stay behind. They have to be aboard ${name}`,
    );
  // The first system counts the ships that are away as well, so this one has its place there.
  const ships = shipPlacesIn(db, systemId) + (systemId === HOME_SYSTEM ? 0 : 1);
  if (ships > SHARED_SYSTEM_MAX_TOTAL_SHIPS)
    fail(
      `That star system has its ${SHARED_SYSTEM_MAX_TOTAL_SHIPS} ships already. Remove one first`,
    );
}
/** Nobody is busy with this ship, so its rows can be exchanged. */
function requireQuiet(w: Work, id: string) {
  const { ctx } = w,
    { db } = ctx,
    name = shipName(db, id),
    captain = captainOf(db, id);
  requireNoActiveShipJobs(db, id, name);
  if (db.defensePlatform.shipId.find(id))
    fail(`${name} is a gun platform that keeps its own post`);
  const others = aboard(db, id).filter((p) => p.id !== captain?.id);
  if (others.length)
    fail(`${listed(others.map((p) => p.name))} is aboard ${name}`);
  if (!captain) return undefined;
  if (captain.connected && !captain.owner.isEqual(ctx.sender))
    fail(`${captain.name} is playing on ${name} now`);
  if (captain.shipId !== id || db.evaBody.characterId.find(captain.id))
    fail(`${captain.name} has to be aboard ${name}`);
  try {
    requireFree(ctx, captain);
  } catch {
    fail(`${captain.name} sits or is at the controls. They have to stand up`);
  }
  w.basis.push(captain.id);
  return captain;
}
const shipBasis = (db: Db, id: string) => {
  const instance = db.constructionInstance.id.find(id);
  return [id, String(instance?.revision), instance?.blueprintSha256];
};
function moveShip(
  w: Work,
  id: string,
  to: SpacePlace,
  claimOf?: string,
): Effect {
  const { ctx } = w,
    { db } = ctx,
    motion = motionOf(db, id),
    from = poseOfShip(motion),
    name = shipName(db, id),
    captain = captainOf(db, id);
  requireLoose(db, id);
  if (!db.worldSystem.id.find(to.systemId))
    fail("There is no such star system");
  const leaves = to.systemId !== from.systemId;
  if (leaves) requireSystemChange(db, id, to.systemId);
  const words = leaves
    ? `goes to another star system: ${systemMapName(ctx, to.systemId)}`
    : moveWords(from, to);
  if (!words) fail(`${name} is already there`);
  w.lines.push(`${name} ${words}`);
  const claim = berthClaimOf(db, id);
  let left: string | undefined;
  if (claim) {
    if (captain) fail(`${name} is at a berth. Undock it first`);
    w.lines.push(`${name} leaves its berth, which is free again`);
    takeRows(ctx, w.operationId, new Map([["stationBerthClaim", [claim]]]));
    left = w.operationId;
  }
  // Undo of a move out of a berth: the berth takes it back if nobody has it now.
  const old = claimOf
    ? archivedRows(ctx, w.schema, claimOf).filter(
        ({ table }) => table === "stationBerthClaim",
      )
    : [];
  requireRoomForShip(w, id, to, old.length > 0);
  putRows(ctx, old);
  if (old.length && !isShipClamped(db, id)) fail("Its berth is not free");
  const platform = db.defensePlatformBerth.shipId.find(id);
  if (platform) {
    db.defensePlatformBerth.shipId.update({
      ...platform,
      ...{ x: to.x, y: to.y, heading: to.heading },
    });
    w.lines.push(`${name} keeps its post there from now on`);
  }
  if (leaves) relocateShip(ctx, id, to.systemId, to, 0);
  else
    updateShipWorldPose(ctx, motion, {
      ...{ x: to.x, y: to.y, heading: to.heading },
      ...{ vx: 0, vy: 0, omega: 0 },
    });
  zeroShipPilotInputs(ctx, id, "The ship was moved");
  const here = aboard(db, id).filter(
    (p) => p.connected && !p.owner.isEqual(ctx.sender),
  );
  if (here.length)
    w.warnings.push(
      `${listed(here.map((p) => p.name))} is aboard and will find themself somewhere else`,
    );
  w.basis.push(id, here.map((p) => p.id).sort());
  return { did: "moved", kind: "ship", id, from, claimOf: left };
}
/** Every design that a ship in the world may have, also those of earlier plans. */
const knownDesigns = () =>
  prefabShipSpawners().flatMap(({ prefabId }) => prefabById(prefabId) ?? []);
/** Designs a ship can be given: those of today, the plans of the Watch among them. */
const shipDesigns = () => knownDesigns().filter(({ id }) => !isEarlierPlan(id));
/** Two designs can share a name, such as an old and a new Wren. */
const sharesName = (id: string, name: string) =>
  knownDesigns().some((p) => p.name === name && p.id !== id);
const designName = ({ id, name }: { id: string; name: string }) =>
  sharesName(id, name) ? `${name} (${id})` : name;
function shipDesign(db: Db, design: string) {
  return (
    findPublishedShipDesign(db, design)?.doc ??
    shipDesigns().find(({ id }) => id === design) ??
    fail(
      isEarlierPlan(design)
        ? "This is a design from before the ships of today. Choose one of today"
        : "The game does not have this ship design",
    )
  );
}
function makeShip(
  w: Work,
  design: string,
  name: string,
  to: SpacePlace,
): Effect {
  const { ctx } = w,
    prefab = shipDesign(ctx.db, design);
  const ships = shipPlacesIn(ctx.db, to.systemId) + 1;
  if (ships > SHARED_SYSTEM_MAX_TOTAL_SHIPS)
    fail(
      `This star system has its ${SHARED_SYSTEM_MAX_TOTAL_SHIPS} ships already. Remove one first`,
    );
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    { prefabId: prefab.id, name, pose: { kind: "at", ...to } },
    {
      ...{ boardActor: false, unowned: true },
      template: trustedPrefabTemplateFor(prefab, currentComponentCatalog(ctx)),
    },
  );
  requireRoomForShip(w, shipId, to);
  w.lines.push(
    `A new ship, ${name}, appears here: ${prefab.name}, size ${prefab.sizeClass}`,
    "It belongs to nobody, and nobody can board or fly it",
  );
  if (ships > SHARED_SYSTEM_MAX_TOTAL_SHIPS - 6)
    w.warnings.push(
      `The star system then has ${ships} of at most ${SHARED_SYSTEM_MAX_TOTAL_SHIPS} ships. New players need a place too`,
    );
  w.basis.push(design);
  return { did: "made", kind: "ship", id: shipId };
}
function changeShipDesign(
  w: Work,
  id: string,
  design: string,
  expectedRevision?: number,
  placements?: Readonly<Record<string, VesselPlacementChoice>>,
): Effect {
  const { ctx } = w,
    { db } = ctx;
  if (design.startsWith(VESSEL_BLUEPRINT_PREFIX)) {
    const captain = requireQuiet(w, id);
    const crew = aboard(db, id);
    const applied = applyPublishedShipDesign(ctx, {
      shipId: id,
      design,
      trial: w.trial,
      operationId: w.operationId,
      expectedRevision,
      placements,
      captain,
      crew,
      lines: w.lines,
      warnings: w.warnings,
      basis: w.basis,
      unplaced: w.unplaced,
    });
    return {
      did: "swapped",
      id,
      afterRevision: applied.afterRevision,
      afterSha256: applied.afterSha256,
    };
  }
  const prefab = shipDesign(db, design),
    name = shipName(db, id),
    motion = motionOf(db, id),
    captain = requireQuiet(w, id),
    instance =
      db.constructionInstance.id.find(id) ??
      fail("That ship is not there any more"),
    catalog = currentComponentCatalog(ctx),
    template = trustedPrefabTemplateFor(prefab, catalog);
  if (
    expectedRevision !== undefined &&
    BigInt(expectedRevision) !== instance.revision
  )
    fail(
      `${name} changed since you looked (expected revision ${expectedRevision}, now ${instance.revision})`,
    );
  if (template.snapshot.sha256 === instance.blueprintSha256)
    fail(`${name} already has this design`);
  w.basis.push(shipBasis(db, id), design);
  const old = shipPrefabBinding(db, id)?.doc;
  w.lines.push(
    `${name} changes ${old ? `from ${designName(old)} ` : ""}to ${designName(prefab)}. It keeps its name and place`,
  );
  let stored = 0;
  if (captain) {
    const pin =
      REGISTERED_PREFAB_PINS.find((p) => p.prefabId === design) ??
      fail("Players cannot have this ship");
    const target = effectivePrefabPin(pin, catalog),
      args: ReplacePrefabShipArgs = {
        operationId: w.operationId,
        dryRun: false,
        characterId: captain.id,
        shipId: id,
        expectedSourceBlueprintSha256: instance.blueprintSha256,
        expectedInstanceRevision: instance.revision,
        targetPrefabId: design,
        expectedTargetCatalogRevision: target.catalogRevision,
        expectedTargetBlueprintSha256: target.blueprintSha256,
        discardShipStorage: true,
      };
    const plan = planPrefabReplacement(ctx, args, true);
    stored = plan.items.size;
    // The server remembers a layout by ship and revision, also after a trial that was taken back.
    // So a trial stops here: everything that can go wrong has been checked.
    if (!w.trial) {
      takeRows(ctx, w.operationId, shipStateRows(ctx, id), 5_000_000);
      forgetMoments(ctx, id);
      applyPrefabReplacement(ctx, w.operationId, plan);
    }
    w.lines.push(`${captain.name} stands at its entrance afterwards`);
  } else if (!w.trial) {
    const deck = [...db.constructionDeck.by_instance.filter(id)][0],
      ship = db.ship.id.find(id)!;
    forgetMoments(ctx, id);
    takeRows(ctx, w.operationId, shipRows(ctx, id).rows);
    installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: design,
        name: replacedShipName(db, ship, design),
        pose: { kind: "at", ...poseOfShip(motion) },
      },
      {
        ...{ boardActor: false, unowned: true, template },
        reuseIds: deck ? [id, deck.id] : [id],
        instanceRevision: instance.revision + 1n,
      },
    );
  }
  if (stored)
    w.warnings.push(
      `${counted(stored, "thing")} in its storage go away. Undo brings them back`,
    );
  w.basis.push(stored);
  return {
    did: "swapped",
    id,
    afterRevision: String(instance.revision + 1n),
    afterSha256: template.snapshot.sha256,
  };
}
/** Back to the rows that an exchange took out; what is there now goes into the archive instead. */
function swapBack(
  w: Work,
  id: string,
  operationId: string,
  expectedAfter?: { afterRevision?: string; afterSha256?: string },
): Effect {
  const { ctx } = w,
    { db } = ctx,
    name = shipName(db, id),
    motion = motionOf(db, id),
    captain = requireQuiet(w, id),
    now =
      db.constructionInstance.id.find(id) ??
      fail("That ship is not there any more");
  if (
    (expectedAfter?.afterRevision &&
      String(now.revision) !== expectedAfter.afterRevision) ||
    (expectedAfter?.afterSha256 &&
      now.blueprintSha256 !== expectedAfter.afterSha256)
  ) {
    fail(
      `${name} has changed since then, so this change cannot be taken back safely`,
    );
  }
  const old = archivedRows(ctx, w.schema, operationId),
    before = old.find(({ table }) => table === "constructionInstance")?.row as
      typeof now | undefined;
  if (!before) return fail("Its old parts are not kept any more");
  w.basis.push(shipBasis(db, id));
  w.lines.push(`${name} gets the design back that it had before`);
  const current = shipRows(ctx, id, captain?.id);
  if (current.items)
    w.warnings.push(
      `${counted(current.items, "thing")} that lie in its storage now go away. Undo brings them back`,
    );
  w.basis.push(current.items);
  // As above: not in a trial.
  if (w.trial) return { did: "swapped", id };
  const had = before.revision,
    revision = now.revision + 1n,
    crewNow = aboard(db, id),
    archivedCrew = new Map(
      [...crewNow, ...(captain ? [captain] : [])].map((c) => [c.id, c]),
    ),
    places = new Map(
      [...archivedCrew.keys()].map((cid) => [
        cid,
        db.constructionLocation.characterId.find(cid),
      ]),
    ),
    admissions = new Map(
      [...archivedCrew.keys()].map((cid) => [
        cid,
        db.worldAdmission.characterId.find(cid),
      ]),
    ),
    shipRevision = db.ship.id.find(id)!.revision + 1n,
    states = new Map(
      [...archivedCrew.keys()].map((cid) => [
        cid,
        db.inventoryState.characterId.find(cid),
      ]),
    );
  forgetMoments(ctx, id);
  takeRows(ctx, w.operationId, current.rows);
  const charSeq = { next: 9_000_000 };
  for (const person of archivedCrew.values()) {
    archiveRow(db, w.operationId, charSeq, "character", "updated", person);
  }
  for (const { table, row } of old) {
    // A ship never has a number again that it had with other parts.
    if (row.instanceRevision === had) row.instanceRevision = revision;
    if (
      table === "constructionInstance" ||
      table === "constructionInstanceHead"
    )
      row.revision = revision;
    if (table === "ship") row.revision = shipRevision;
    if (table === "shipWorldMotion") row.motionId = 0;
    if (table === "shipRunningOrder") row.runId = 0;
    if (table === "constructionLocation") {
      const cid = String(row.characterId ?? "");
      row.visitId = ctx.newUuidV4().toString();
      row.revision = (places.get(cid)?.revision ?? 0n) + 1n;
    }
    if (table === "worldAdmission") {
      const cid = String(row.characterId ?? "");
      row.revision = (admissions.get(cid)?.revision ?? 0n) + 1n;
    }
  }
  putRows(ctx, old);
  updateShipWorldPose(ctx, motionOf(db, id), {
    ...{ x: motion.x, y: motion.y, heading: motion.heading },
    ...{ vx: 0, vy: 0, omega: 0 },
  });
  const stoodRows = archivedRows(ctx, w.schema, operationId, "updated")
    .filter(({ table }) => table === "character")
    .map(({ row }) => row as NonNullable<typeof captain>);
  const stoodById = new Map(stoodRows.map((r) => [r.id, r]));
  const restoreIds = new Set<string>([
    ...stoodById.keys(),
    ...(captain ? [captain.id] : []),
  ]);
  for (const cid of restoreIds) {
    const liveChar = db.character.id.find(cid);
    if (!liveChar || (liveChar.shipId !== id && cid !== captain?.id)) continue;
    const stood = stoodById.get(cid);
    commitFlightCharacter(
      ctx,
      {
        ...liveChar,
        localX: stood?.localX ?? now.spawnX,
        localY: stood?.localY ?? now.spawnY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
    clearControls(ctx, cid);
    const invState = states.get(cid) ?? db.inventoryState.characterId.find(cid);
    if (invState)
      db.inventoryState.characterId.update({
        ...invState,
        revision: invState.revision + 1n,
      });
  }
  markShipFlightDirty(ctx, id);
  markShipSystemsDirty(ctx, id, "refit");
  return {
    did: "swapped",
    id,
    afterRevision: String(revision),
    afterSha256: before.blueprintSha256,
  };
}
function removeShip(w: Work, id: string): Effect {
  const { ctx } = w,
    { db } = ctx,
    motion = motionOf(db, id),
    name = shipName(db, id),
    captain = captainOf(db, id);
  if (captain)
    fail(
      `${name} belongs to ${captain.name}. Change its design instead, or they have no ship`,
    );
  requireLoose(db, id);
  if (db.defensePlatform.shipId.find(id))
    fail(`${name} is a gun platform that keeps its own post`);
  if ([...db.factoryLine.by_instance.filter(id)].length)
    fail(LINE_ABOARD[0].toUpperCase() + LINE_ABOARD.slice(1));
  const people = aboard(db, id);
  if (people.length)
    fail(`${listed(people.map((p) => p.name))} is aboard ${name}`);
  for (const box of db.inventoryContainer.iter())
    if (box.shipId === id && box.characterId)
      fail(`Somebody has left things aboard ${name}`);
  const { rows, items } = shipRows(ctx, id);
  w.lines.push(`${name} goes away, with everything in it. Undo brings it back`);
  if (rows.has("stationBerthClaim")) w.lines.push("Its berth is free again");
  if (items)
    w.warnings.push(`${counted(items, "thing")} in its storage go away too`);
  w.basis.push(shipBasis(db, id), items, motion.systemId);
  forgetMoments(ctx, id);
  takeRows(ctx, w.operationId, rows);
  return { did: "gone", kind: "ship", id };
}
function bringShipBack(w: Work, id: string, operationId: string): Effect {
  const { db } = w.ctx,
    rows = archivedRows(w.ctx, w.schema, operationId),
    motion = rows.find(({ table }) => table === "shipWorldMotion")?.row as
      ShipMotionRow | undefined;
  if (!motion) return fail("Its parts are not kept any more");
  for (const { table, row } of rows)
    if (table === "shipWorldMotion") Object.assign(row, { motionId: 0 });
  putRows(w.ctx, rows);
  requireRoomForShip(w, id, poseOfShip(motion), isShipClamped(db, id));
  updateShipWorldPose(w.ctx, motionOf(db, id), {
    ...poseOfShip(motion),
    ...{ vx: 0, vy: 0, omega: 0 },
  });
  w.lines.push(`${shipName(db, id)} comes back where it was`);
  w.basis.push(id);
  return { did: "made", kind: "ship", id };
}

// ------------------------------------------------------------------ stations

const hostOf = (db: Db, id: string) =>
  db.stationPlanHost.stationId.find(id) ??
  fail("That station is not there any more");
const poseOfStation = ({ systemId, x, y, heading }: Host): SpacePlace => ({
  ...{ systemId, x, y, heading },
});
const withoutStamp = ({ revision: _, updatedMicros: __, ...rest }: Host) =>
  rest;
function requireEmptyStation({ ctx: { db } }: Work, host: Host) {
  const people = [...db.stationVisit.by_station.filter(host.stationId)].flatMap(
    ({ characterId }) => db.character.id.find(characterId) ?? [],
  );
  if (people.length)
    fail(`${listed(people.map((p) => p.name))} is on ${host.name}`);
  // A ship that was let go flies by itself, and its claim ends once it is away.
  const ships = [...db.stationBerthClaim.by_station.filter(host.stationId)]
    .filter(({ phase }) => phase !== "departing")
    .map(({ shipId }) => shipName(db, shipId));
  if (ships.length)
    fail(`${listed(ships)} is docked at ${host.name} or on its way there`);
}
function moveStation(w: Work, id: string, to: SpacePlace): Effect {
  const host = hostOf(w.ctx.db, id),
    from = poseOfStation(host),
    words = moveWords(from, to);
  requireEmptyStation(w, host);
  if (to.systemId !== from.systemId)
    fail("Stations cannot be moved to another star system yet");
  if (!words) fail(`${host.name} is already there`);
  requireRoomForStation(w, { ...host, ...to });
  writeStation(w.ctx, { ...withoutStamp(host), ...to });
  w.lines.push(`${host.name} ${words}`);
  if (host.stage === "public")
    w.warnings.push("Everybody sees this station, and it is on their maps");
  w.basis.push(id, String(host.revision));
  return { did: "moved", kind: "station", id, from };
}
const stationDesigns = (db: Db) => {
  const published = [
    ...(db.constructionBlueprint?.by_workspace.filter(
      DEVELOPER_STATION_WORKSPACE,
    ) ?? []),
  ]
    .sort((a, b) =>
      a.draftId === b.draftId
        ? a.sourceRevision < b.sourceRevision
          ? 1
          : -1
        : a.draftId.localeCompare(b.draftId),
    )
    .flatMap((bp) => {
      try {
        const plan = parseStationPlanBlueprint(bp.canonical);
        const rev = Number(bp.sourceRevision);
        const label = formatStationRevision(rev);
        return [
          {
            id: `${bp.draftId}@${rev}`,
            name: `${plan.name} (${label})`,
            detail: `${label} · ${plan.rooms.length} rooms · ${plan.doors.length} doors`,
            plan: { ...plan, revision: rev },
          },
        ];
      } catch {
        return [];
      }
    });
  const shipped = PINNED_STATION_PLANS.map(({ plan }) => {
    const label = formatStationRevision(plan.revision);
    return {
      id: `${plan.id}@${plan.revision}`,
      name: `${plan.name} (${label})`,
      detail: `${label} · ${plan.rooms.length} rooms · ${plan.doors.length} doors`,
      plan,
    };
  });
  return [...published, ...shipped];
};
const stationDesign = (db: Db, design: string) =>
  stationDesigns(db).find(({ id }) => id === design)?.plan ??
  fail("The game does not have this station design");
function makeStation(
  w: Work,
  design: { planId: string; planRevision: number; factionId: string },
  name: string,
  to: SpacePlace,
): Effect {
  const { db } = w.ctx,
    slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "station";
  let stationId = `${slug}-1`;
  for (let n = 2; db.stationPlanHost.stationId.find(stationId); n++)
    stationId = `${slug}-${n}`;
  const row = { ...design, ...to, stationId, name, stage: "testers" };
  requireRoomForStation(w, { ...row, revision: 0n });
  writeStation(w.ctx, row);
  w.lines.push(
    `A new station, ${name}, appears here`,
    "Only testers see it until you show it to everybody",
  );
  w.basis.push(design);
  return { did: "made", kind: "station", id: stationId };
}
function editStation(
  w: Work,
  id: string,
  next: Partial<Pick<Host, "name" | "stage" | "planId" | "planRevision">>,
): Effect {
  const host = hostOf(w.ctx.db, id),
    { name, stage, planId, planRevision } = host,
    after = { ...host, ...next };
  if (after.name !== name)
    w.lines.push(`${name} is called ${after.name} from now on`);
  const stages = STATION_STAGE_NAMES as Readonly<Record<string, string>>;
  if (after.stage !== stage) {
    if (after.stage === "off") requireEmptyStation(w, host);
    w.lines.push(
      after.stage === "off"
        ? `${after.name} is switched off: nobody sees it or can go there. Nothing on it is lost`
        : `${stages[after.stage] ?? after.stage} can see ${after.name} and go there`,
    );
    if (stage === "public" || after.stage === "public")
      w.warnings.push("Every player notices this");
  }
  if (after.planId !== planId || after.planRevision !== planRevision) {
    const other = revisionInUse(w.ctx, host, after),
      peopleOnly = !!other?.peopleOnly;
    if (other?.why) fail(other.why);
    if (other && (other.used || peopleOnly))
      w.lines.push(
        `${peopleOnly ? "Only the people change" : "Nobody is in the way"}, so everybody aboard and every docked ship can stay`,
      );
    else {
      requireEmptyStation(w, host);
      requireRoomForStation(w, after);
    }
    const plan = stationDesign(
      w.ctx.db,
      `${after.planId}@${after.planRevision}`,
    );
    const beforePlan = stationStructureFor(w.ctx.db, host)?.plan;
    w.lines.push(
      `${after.name} switches from ${formatStationRevision(planRevision)} to ${plan.name} (${formatStationRevision(plan.revision)})`,
    );
    if (beforePlan && beforePlan.id === plan.id) {
      const diff = stationComparison(beforePlan, plan);
      for (const line of diff.lines.slice(0, 10)) w.lines.push(line);
      if (diff.lines.length > 10) {
        w.lines.push(`…and ${diff.lines.length - 10} more changes`);
      }
    }
    if (host.stage === "public") {
      w.warnings.push(
        peopleOnly
          ? "Everybody sees this station, and who is there meets the new people at once"
          : "Everybody sees this station, and who is there is in the new layout at once",
      );
    }
    if (beforePlan?.id === plan.id)
      w.lines.push(
        ...peopleDifference(
          peopleOfPlan(beforePlan),
          peopleOfPlan(plan),
          plan,
        ).slice(0, 10),
      );
    w.basis.push(after.planId, String(after.planRevision));
  }
  if (!w.lines.length) fail(`${name} is like that already`);
  writeStation(w.ctx, withoutStamp(after));
  w.basis.push(id, String(host.revision));
  return {
    did: "edited",
    id,
    before: { name, stage, planId, planRevision },
  };
}
function removeStation(w: Work, id: string): Effect {
  const { db } = w.ctx,
    host = hostOf(db, id);
  requireEmptyStation(w, host);
  if (
    [...db.factoryLine.by_instance.filter(id)].length ||
    [...db.inventoryContainer.iter()].some((box) => box.shipId === id)
  )
    fail(
      `Things are stored on ${host.name}. Switch it off instead: then nobody sees it and nothing is lost`,
    );
  if (host.stage === "public")
    fail(`Everybody can see ${host.name}. Switch it off first`);
  const rows = stationRows(w.ctx, w.schema, id);
  w.lines.push(`${host.name} goes away. Undo brings it back`);
  w.basis.push(id, String(host.revision));
  takeRows(w.ctx, w.operationId, rows);
  dropStationGunStores(w.ctx, id);
  return { did: "gone", kind: "station", id };
}
function bringStationBack(w: Work, id: string, operationId: string): Effect {
  putRows(w.ctx, archivedRows(w.ctx, w.schema, operationId));
  const host = hostOf(w.ctx.db, id);
  requireRoomForStation(w, host);
  w.lines.push(`${host.name} comes back where it was`);
  w.basis.push(id);
  return { did: "made", kind: "station", id };
}

// ------------------------------------------------------------------ people

function standPerson(w: Work, id: string, to: FloorPlace): Effect {
  const { ctx } = w,
    { db } = ctx,
    person =
      db.character.id.find(id) ?? fail("That person is not there any more"),
    { name } = person,
    visit = db.stationVisit.characterId.find(id),
    host = db.stationPlanHost.stationId.find(to.vesselId);
  if (isDead(ctx, id)) fail(`${name} is dead`);
  if (db.evaBody.characterId.find(id))
    fail(`${name} is outside in a suit. They have to come in first`);
  try {
    requireFree(ctx, person);
  } catch {
    fail(`${name} sits or is at the controls. They have to stand up`);
  }
  const from: FloorPlace = {
    vesselId: person.shipId,
    deck: visit?.deck ?? 0,
    x: person.localX,
    y: person.localY,
  };
  if (host) {
    if (!stationKnownTo(db, host, person.owner))
      fail(`${name} may not see ${host.name} yet`);
    if (visit && visit.stationId !== host.stationId)
      fail(
        `${name} is on another station. Bring them back to their ship first`,
      );
    if (
      !visit &&
      (captainOf(db, person.shipId)?.id !== id ||
        shipMotionOf<ShipMotionRow>(db, person.shipId)?.systemId !==
          host.systemId)
    )
      fail(`${name} has to be aboard their own ship in this star system`);
    if (!placeOnStation(ctx, id, host.stationId, to))
      fail("There is no free floor at that spot");
  } else {
    if (captainOf(db, to.vesselId)?.id !== id)
      fail(`${name} can only stand on a station or on their own ship`);
    if (visit) {
      if (!returnToShip(ctx, id, { shipId: to.vesselId, x: to.x, y: to.y }))
        fail("There is no free floor at that spot");
    } else {
      const place = db.constructionLocation.characterId.find(id),
        instance = db.constructionInstance.id.find(to.vesselId),
        deck = place && db.constructionDeck.id.find(place.deckId);
      if (!place || !instance || !deck || person.shipId !== to.vesselId)
        return fail(`${name} is on their way. Try again in a moment`);
      const spot =
        freeDeckSpot(ctx, person, instance, deck, place, [to.x, to.y]) ??
        fail("There is no free floor at that spot");
      db.constructionLocation.characterId.update({
        ...place,
        revision: place.revision + 1n,
      });
      commitFlightCharacter(
        ctx,
        { ...person, localX: spot.x, localY: spot.y, sprinting: false },
        (row) => saveCharacter(ctx, row),
      );
      clearControls(ctx, id);
    }
  }
  const where = host?.name ?? shipName(db, to.vesselId);
  w.lines.push(
    from.vesselId === to.vesselId
      ? `${name} stands somewhere else on ${where}`
      : `${name} goes to ${where}`,
  );
  if (person.connected && !person.owner.isEqual(ctx.sender))
    w.warnings.push(`${name} is playing now and will notice it`);
  w.basis.push(id, from.vesselId, person.connected);
  return { did: "stood", id, from };
}

// ------------------------------------------------------------------ things that exist

const definitionName = (db: Db, id: string) => {
  const reader = registryReader(db),
    revision = reader.currentRevision?.("item", id) || 1n;
  return resolveItemDefinition(reader, id, revision)?.name ?? id;
};
/** Gives existing things another published revision. */
function revise(
  w: Work,
  kind: "item" | "weapon",
  id: string,
  /** What one becomes. With `from`, only while it still has that revision. */
  wanted: (itemId: string) => { from?: number; to: number } | undefined,
  back = false,
): Effect {
  const { ctx } = w,
    { db } = ctx,
    name = definitionName(db, id),
    key = kind === "item" ? "itemRevision" : "weaponRevision";
  const selected = [...db.inventoryItem.iter()].filter(
    (item) => item.definitionId === id && wanted(item.id),
  );
  const { changes, blocked } = planPins(ctx, selected, (pin, itemId) => {
    const { from, to } = wanted(itemId)!;
    // Something without weapon values stays without them.
    return (kind === "weapon" && pin.weaponRevision === 0n) ||
      (from !== undefined && pin[key] !== BigInt(from))
      ? pin
      : { ...pin, [key]: BigInt(to) };
  });
  const moved = new Map<string, [number, number, string[]]>();
  for (const { item, from, to } of changes) {
    const way = `${from[key]}>${to[key]}`;
    if (!moved.has(way))
      moved.set(way, [Number(from[key]), Number(to[key]), []]);
    moved.get(way)![2].push(item.id);
  }
  const targets = [...new Set([...moved.values()].map(([, to]) => to))].sort(
    (a, b) => a - b,
  );
  for (const revision of targets) {
    const row = db.contentDefinition.definitionRef.find(
      `${kind}:${id}@${revision}`,
    );
    // Revision 1 may still be only in the game itself.
    if (row ? !back && row.status !== "published" : revision !== 1)
      fail(`Revision ${revision} of ${name} is not published`);
  }
  if (blocked.length)
    fail(
      `${counted(new Set(blocked.map((b) => b.itemId)).size, "thing")} would no longer fit where it is: ${blocked[0]!.reason}`,
    );
  if (!changes.length)
    fail(
      back
        ? "Nothing of it is left to change back"
        : `Every ${name} has that revision already`,
    );
  writePins(ctx, changes, "developer:" + w.operationId);
  w.lines.push(
    `${name}: ${counted(changes.length, "thing")} in the world ${changes.length === 1 ? "follows" : "follow"} revision ${targets.join(" or ")} from now on`,
  );
  w.warnings.push("Players who have one notice it at once");
  // Not the things themselves: they come and go every minute.
  w.basis.push(kind, id, [...moved.keys()].sort());
  return { did: "revised", kind, id, moved: [...moved.values()] };
}

// ------------------------------------------------------------------ one change

interface Receipt {
  readonly lines: string[];
  readonly effect: Effect;
  readonly undoes?: string;
}
function receiptOf(db: Db, operationId: string) {
  const row = db.shipOperatorOperation.operationId.find(operationId);
  return row?.kind === KIND
    ? (JSON.parse(row.summaryJson) as Receipt)
    : fail("That change is not known");
}
/** The changes that a later one took back. */
function takenBack(db: Db) {
  const back = new Set<string>();
  for (const row of db.shipOperatorOperation.iter())
    if (row.kind === KIND) {
      const { undoes } = JSON.parse(row.summaryJson) as Receipt;
      if (undoes) back.add(undoes);
    }
  return back;
}
function rename(w: Work, kind: VesselKind, id: string, name: string): Effect {
  if (kind === "station") return editStation(w, id, { name });
  const { db } = w.ctx,
    ship = db.ship.id.find(id) ?? fail("That ship is not there any more");
  if (ship.name === name) fail(`${name} is its name already`);
  db.ship.id.update({ ...ship, name, revision: ship.revision + 1n });
  w.lines.push(`${ship.name || "The ship"} is called ${name} from now on`);
  w.basis.push(id, ship.name);
  return { did: "named", id, before: ship.name };
}
function configureJumpDrive(
  w: Work,
  id: string,
  installed: boolean,
  tank?: "medium" | "large",
  fuelL?: number,
): Effect {
  const { ctx } = w,
    name = shipName(ctx.db, id),
    { before, after } = applyShipJumpDriveConfig(ctx, {
      shipId: id,
      installed,
      tankSize: tank,
      fuelL,
    });
  w.basis.push(
    id,
    before ? [before.installed, before.tankSize, before.fuelL] : null,
  );
  if (after) {
    w.lines.push(
      `${name} has a tester jump drive (${after.tankSize} tank, ${Math.round(after.fuelL)}/${after.tankCapacityL} l quantum fuel)`,
    );
  } else {
    w.lines.push(`Removed the tester jump drive from ${name}`);
  }
  return {
    did: "jump-drive",
    id,
    before: before?.installed
      ? {
          installed: true,
          tank: before.tankSize === "medium" ? "medium" : "large",
          fuelL: before.fuelL,
        }
      : { installed: false },
  };
}
function undo(w: Work, operationId: string): Effect {
  const { effect } = receiptOf(w.ctx.db, operationId);
  if (takenBack(w.ctx.db).has(operationId))
    fail("That change has been taken back already");
  switch (effect.did) {
    case "moved":
      return effect.kind === "ship"
        ? moveShip(w, effect.id, effect.from, effect.claimOf)
        : moveStation(w, effect.id, effect.from);
    case "stood":
      return standPerson(w, effect.id, effect.from);
    case "machine":
      return undoMachine(w, effect);
    case "made":
      return effect.kind === "ship"
        ? removeShip(w, effect.id)
        : removeStation(w, effect.id);
    case "gone":
      return effect.kind === "ship"
        ? bringShipBack(w, effect.id, operationId)
        : bringStationBack(w, effect.id, operationId);
    case "swapped":
      return swapBack(w, effect.id, operationId, {
        afterRevision: effect.afterRevision,
        afterSha256: effect.afterSha256,
      });
    case "edited":
      return editStation(w, effect.id, effect.before);
    case "named":
      return rename(w, "ship", effect.id, effect.before);
    case "charted":
      return { did: "charted", id: mapBefore(w, operationId) };
    case "revised": {
      const had = new Map(
        effect.moved.flatMap(([to, from, items]) =>
          items.map((item) => [item, { from, to }] as const),
        ),
      );
      return revise(w, effect.kind, effect.id, (item) => had.get(item), true);
    }
    case "jump-drive":
      return effect.before.installed
        ? configureJumpDrive(
            w,
            effect.id,
            true,
            effect.before.tank,
            effect.before.fuelL,
          )
        : configureJumpDrive(w, effect.id, false);
    case "shop":
      return openShop(w, effect.before);
    case "station-state":
      return callStation(w, effect.before);
    case "stock":
      return setStock(w, effect.before);
    case "patrol":
      return setPatrol(w, effect.before);
    case "economy":
      return takeEconomyBack(w, effect.moves);
    case "gift":
      return testGift(w, effect, effect.itemId);
    case "money":
      return giveMoney(w, { ...effect, amount: -effect.amount });
  }
}
function copy(w: Work, change: DeveloperChange & { do: "copy" }): Effect {
  const { db } = w.ctx;
  if (change.kind === "station") {
    const { planId, planRevision, factionId } = hostOf(db, change.id);
    return makeStation(
      w,
      { planId, planRevision, factionId },
      change.name,
      change.to,
    );
  }
  const prefab =
    shipPrefabBinding(db, change.id)?.doc ?? fail("That ship has no design");
  const made = makeShip(w, prefab.id, change.name, change.to);
  w.lines.push("Its cargo, damage and settings are not copied");
  return made;
}
function perform(w: Work, change: DeveloperChange): Effect {
  switch (change.do) {
    case "move":
      return change.kind === "ship"
        ? moveShip(w, change.id, change.to)
        : moveStation(w, change.id, change.to);
    case "stand":
      return standPerson(w, change.id, change.to);
    case "machine":
      return addMachine(w, change);
    case "no-machine":
      return takeMachine(w, change);
    case "make": {
      if (change.kind === "ship")
        return makeShip(w, change.design, change.name, change.to);
      const { id: planId, revision: planRevision } = stationDesign(
        w.ctx.db,
        change.design,
      );
      const like = [...w.ctx.db.stationPlanHost.iter()].find(
        (s) => s.planId === planId,
      );
      return makeStation(
        w,
        { planId, planRevision, factionId: like?.factionId ?? "security" },
        change.name,
        change.to,
      );
    }
    case "copy":
      return copy(w, change);
    case "design": {
      if (change.kind === "ship")
        return changeShipDesign(
          w,
          change.id,
          change.design,
          change.expectedRevision,
          change.placements,
        );
      const plan = stationDesign(w.ctx.db, change.design);
      return editStation(w, change.id, {
        planId: plan.id,
        planRevision: plan.revision,
      });
    }
    case "name":
      return rename(w, change.kind, change.id, change.name);
    case "stage":
      return editStation(w, change.id, { stage: change.stage });
    case "remove":
      return change.kind === "ship"
        ? removeShip(w, change.id)
        : removeStation(w, change.id);
    case "revise":
      return revise(w, change.kind, change.id, () => ({ to: change.revision }));
    case "jump-drive":
      return configureJumpDrive(
        w,
        change.id,
        change.installed,
        change.tank,
        change.fuelL,
      );
    case "map":
      return {
        did: "charted",
        id: goLive(w, change.draftId, change.revision),
      };
    case "shop":
      return openShop(w, change);
    case "station-state":
      return callStation(w, change);
    case "stock":
      return setStock(w, change);
    case "patrol":
      return setPatrol(w, change);
    case "economy":
      if (change.reason) w.lines.push(change.reason);
      return changeEconomy(w, change.edits);
    case "gift":
      return testGift(w, change);
    case "money":
      return giveMoney(w, change);
    case "undo":
      return undo(w, change.operationId);
  }
}
const read = (json: string) => {
  const change = readDeveloperChange(json);
  return "wrong" in change ? fail(change.wrong) : change;
};
const workOf = (
  ctx: Context,
  schema: object,
  operationId: string,
  trial: boolean,
): Work => ({
  ...{ ctx, operationId, trial, schema: schema as SchemaTables },
  ...{ lines: [], warnings: [], unplaced: [], basis: [] },
});
const basisOf = (change: DeveloperChange, { basis, warnings }: Work) =>
  archiveJson([change, basis, warnings]);

class TakenBack extends Error {}
/** The refusals of older code say which part of the server refused. */
const reason = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Prefab replacement: ./, (s) =>
        s.slice(-1).toUpperCase(),
      )
    : "It cannot be done";

interface Asking {
  withTx<T>(body: (tx: Context) => T): T;
}
/** What a change would do. Nothing of it stays. */
export function developerPlan(
  ctx: Asking,
  args: { changeJson: string },
  schema: object,
): string {
  let plan: DeveloperPlan | undefined;
  try {
    ctx.withTx((tx) => {
      requireDeveloper(tx, "developer.edit");
      readEconomy(tx.db);
      const change = read(args.changeJson),
        w = workOf(tx, schema, "trial:" + tx.newUuidV4().toString(), true);
      try {
        perform(w, change);
        plan = {
          lines: w.lines,
          warnings: w.warnings,
          ...(w.sure && { sure: w.sure }),
          basis: basisOf(change, w),
          ...(w.unplaced.length ? { unplaced: w.unplaced } : {}),
        };
      } catch (error) {
        plan = {
          lines: [],
          warnings: [],
          basis: "",
          blocked: reason(error),
          ...(w.unplaced.length ? { unplaced: w.unplaced } : {}),
        };
      }
      throw new TakenBack();
    });
  } catch (error) {
    if (!(error instanceof TakenBack) || !plan) throw error;
  }
  return JSON.stringify(plan);
}
/** Does it, if everything is still as the plan said. */
export function developerChange(
  ctx: Context,
  args: { operationId: string; changeJson: string; basis: string },
  schema: object,
) {
  requireDeveloper(ctx, "developer.edit");
  requireOperationId(args.operationId);
  const change = read(args.changeJson),
    request = archiveJson(change),
    prior = ctx.db.shipOperatorOperation.operationId.find(args.operationId);
  if (prior) {
    // The answer was lost on the way, and it is asked again.
    if (
      prior.kind === KIND &&
      prior.request === request &&
      prior.principal.isEqual(ctx.sender)
    )
      return;
    fail("This operation ID belongs to another change");
  }
  const w = workOf(ctx, schema, args.operationId, false),
    settle = takeLeftCharactersAlong(ctx);
  let effect: Effect;
  try {
    effect = perform(w, change);
  } catch (error) {
    return fail(reason(error));
  }
  if (basisOf(change, w) !== args.basis)
    fail("Something has changed since you looked. Look at it again");
  settle();
  const receipt: Receipt = {
    ...{ lines: w.lines, effect },
    undoes: change.do === "undo" ? change.operationId : undefined,
  };
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind: KIND,
    request,
    summaryJson: archiveJson(receipt),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------------------ lists

const HISTORY_MOST = 100;
/** What was changed with this tool, and what was published, newest first. */
export function developerHistory(ctx: Context): string {
  requireDeveloper(ctx, "developer.edit");
  const { db } = ctx,
    back = takenBack(db);
  const rows = [...db.shipOperatorOperation.iter()]
    .filter(({ kind }) => kind === KIND)
    .sort((a, b) => (a.createdMicros < b.createdMicros ? 1 : -1))
    .slice(0, HISTORY_MOST);
  const live = rows.map((row): DeveloperDone => {
    const { lines, effect, undoes } = JSON.parse(row.summaryJson) as Receipt;
    return {
      operationId: row.operationId,
      micros: String(row.createdMicros),
      by: [...db.character.by_owner.filter(row.principal)][0]?.name ?? "",
      mine: row.principal.isEqual(ctx.sender),
      undone: back.has(row.operationId),
      kind: "kind" in effect ? effect.kind : KIND_OF[effect.did],
      id: effect.id,
      ...{ lines, undoes },
    };
  });
  return JSON.stringify(
    [...live, ...publishedChanges(ctx, HISTORY_MOST)]
      .sort((a, b) => Number(BigInt(b.micros) - BigInt(a.micros)))
      .slice(0, HISTORY_MOST),
  );
}
const KIND_OF: Readonly<Record<string, string>> = {
  machine: "station",
  stood: "person",
  swapped: "ship",
  named: "ship",
  edited: "station",
  "jump-drive": "ship",
  charted: "system",
  shop: "station",
  stock: "station",
  economy: "goods",
  gift: "person",
  money: "person",
};
/** Designs that can be put into the world now. */
export function developerDesigns(ctx: Context): string {
  requireDeveloper(ctx, "developer.edit");
  const published = publishedShipDesigns(ctx.db).map((p) => ({
    id: p.id,
    name: p.name.slice(0, VESSEL_NAME_MOST),
    detail: p.detail,
  }));
  const shipped = shipDesigns().map((p) => ({
    id: p.id,
    name: p.name.slice(0, VESSEL_NAME_MOST),
    detail: `${p.role} · size ${p.sizeClass}${sharesName(p.id, p.name) ? ` · ${p.id}` : ""}`,
  }));
  return JSON.stringify({
    ship: [...published, ...shipped],
    items: testItems(ctx.db),
    station: stationDesigns(ctx.db).map(({ id, name, detail }) => ({
      id,
      name,
      detail,
    })),
  });
}
