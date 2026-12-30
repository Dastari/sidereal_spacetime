import { rebindSurfaces } from "./surface-damage";
import { restoreAmmoGrid } from "./ammo-cargo";
import { fitFirstCrate } from "./first-cargo";
import {
  isFixedCrateSocket,
  isMigratedCrateTombstonesOnly,
  promotedCrateName,
  SMALL_CRATE_CLASS,
} from "./migrate-fixed-crates";
import { crateOnGrid } from "./ship-stores-fit";
import { ammoStore, ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import {
  planReplacementStorage,
  moveReplacementStorage,
} from "./ship-upgrade-storage";
import { issueMissingStorage } from "./ship-cargo-operator";
import { ammoBoxes, fitAmmoStores } from "./ship-ammo-stores";
import { readShipArmament } from "./ship-mount-activation";
import { reseatInBerth } from "./ship-berth-seat";
import { GATE_HOLD_TEXT, isShipLockedInTransit } from "./gate-hold";
import { settleBuiltJumpDrive } from "./jump-drive-parts";
import { berthClaimOf } from "./station-berths";
import { forgetShipPrefabs } from "./ship-logic";
import {
  accountFaults,
  followRevision,
  moveRounds,
  partsWithSomething,
  planPeople,
  planRounds,
  settlePeople,
  shipAccount,
} from "./ship-upgrade-contents";
import {
  isWayfarerHullAccessProfile,
  HULL_ACCESS_DOORS,
} from "@sidereal/content/hull-access-profile";
/**
 * Operator-only in-place prefab upgrade (deployment identity, like the ship-wipe reducers).
 *
 * Replaces the prefab revision of ONE game-owned prefab ship (e.g. a live Wren r2/r3 -> the
 * registered r4) without losing anything the players own:
 * - kept: ship/instance id, deck id, owner, name, world pose, zone state, every ship container
 *   and item (same UUIDs, same contents and grid positions), personal inventory;
 * - rebuilt: the instance document/blueprint/id map, doors, flight binding/fittings/compiled
 *   state, pilot station and game-ship access, through the same trusted install path as
 *   `operator_assign_prefab_ship`, at the NEXT instance revision (revision-keyed caches never
 *   see the old layout);
 * - rebound: storage-socket containers move to the equivalent socket (same `<room>/<design>`
 *   key) with a freshly qualified standing approach; ground drops stay where a body can still
 *   stand, otherwise they move to the spawn point;
 * - new: the lockers and benches that only the newer plan has, empty;
 * - moved (#1605): the rounds of a magazine that the newer plan has no more go into the weapons, then
 *   into the crates on the cargo grid, then into new ammunition crates there;
 * - the owner may be anywhere. Whoever is aboard stays where they stand, or on the nearest free floor.
 * `shipAccount` counts everything of worth before and after, damage included: one difference and
 * nothing has happened. Unsafe cases are refused before anything changes: a ship that a player
 * changed, a moving or piloted ship, a running autopilot, pending traversals or reviews, native
 * airlock or cargo-grid structure, a container without an equivalent socket, or any other
 * ship-held container the upgrade does not understand. Every deleted or updated row is archived
 * (`ship_wipe_archive`) under the operation ID and the plan/result is recorded in the operator
 * ledger. A dry run records the plan only.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { LINE_ABOARD } from "./factory-floor-space";
import {
  prefabOrigin,
  readShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerCollision,
  cargoContainerSpec,
  cargoFootprintForRotation,
  effectiveDeckClearHeightM,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  verticallyDisjointCargoObstacleIds,
  type DeckCargoGridBounds,
} from "@sidereal/sim/cargo-containers";

import { BASTION_REPAIR_FIT, prefabById } from "@sidereal/content/prefabs";
import { isWayfarerGameplay } from "@sidereal/content/wayfarer-authored-gameplay";
import {
  isWayfarerAccessProfile,
  WAYFARER_ACCESS_FURNISHING_SHIFTS,
  WAYFARER_ACCESS_DOORS,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import {
  effectiveWayfarerObjects,
  type FurnishingOverrides,
  type FurnishingOverride,
} from "@sidereal/content/wayfarer-furnishings";
import {
  deckRouteGroups,
  validateFurnishingPlacement,
} from "@sidereal/sim/ship-furnishings";
import { prefabBedSeats, qualifyPrefabBed } from "@sidereal/sim/prefab-seats";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import { furnishingState } from "./ship-furnishings-tables";
import {
  PREFAB_DECK_ID,
  isPrefabConstruction,
  prefabToShipMetres,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import {
  prefabConstructionSpawnPreference,
  prefabShipObjects,
  prefabDeckBlockers,
} from "@sidereal/sim/prefab-deck-objects";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import {
  PREFAB_FLIGHT_DEFINITION,
  prefabFlightModel,
} from "@sidereal/sim/prefab-flight";
import {
  prefabPilotPose,
  canApproachPilot,
} from "@sidereal/sim/construction-pilot";
import { TRUSTED_PREFAB_BLUEPRINT_PREFIX } from "@sidereal/sim/game-ship-access";
import {
  archiveJson,
  archiveRow,
  mapRowCounts,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import {
  installPrefabShip,
  trustedPrefabTemplate,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import {
  currentComponentCatalog,
  catalogOf,
  currentComponentSnapshot,
  effectivePrefabPin,
} from "./component-catalog";
import {
  FED_BASTION_PIN,
  FED_BASTION_REPAIR_PIN,
  PREFAB_UPGRADE_SOURCES,
  REGISTERED_PREFAB_PINS,
  type PinnedPrefabShip,
} from "./prefab-ship-pins";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import {
  resolveShipLocalCargoPlacement,
  standingCrates,
} from "./cargo-containers";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { WIPED_SHIP_TABLES } from "./ship-wipe";
import {
  floorGoodsBlockedOnFrame,
  floorGoodsOnDeck,
  inSomeonesArms,
  polygonsOverlapFloorGoods,
} from "./cargo-in-beam";
import { withLines } from "@sidereal/sim/factory-line-designs";
import { isQuantumTankSize } from "@sidereal/sim/jump-drive";
import { jumpDriveDeckObstacles } from "@sidereal/sim/jump-drive-place";
import { rebindFloorIntakes } from "./salvage-intake";
import { replayShipOrders, publishExterior } from "./ship-build";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import { catalogAfterBuild } from "@sidereal/sim/prefab-catalog";
import { flightDefinitionCatalogHash } from "@sidereal/sim/flight-definition";
import { builtShipCatalog } from "./component-catalog";
import { shipBuildId } from "./ship-feature-qualification";
import { dropCompactShown, settleShip } from "./ship-running";
import { settleShipMotion, shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Row = Record<string, unknown>;

/** Prefab walking datum: native floor top above the deck elevation (see prefab-ship-authority). */
const PREFAB_STANDING_OFFSET_M = 6 / 32;
/** The ship must be at rest: the reinstall keeps the pose and starts from zero velocity. */
const REST_SPEED_MS = 0.05;
const REST_OMEGA_RADS = 0.01;
const ROW_BUDGET = 20_000;

/**
 * Ship-scoped rows the upgrade archives and deletes before the trusted reinstall writes fresh
 * ones. `[table, column]`: rows whose column equals the ship (= instance) id. Extend this list
 * when a new per-ship table must be reset by a refit (e.g. component damage state).
 */
export const UPGRADE_REBUILT_SHIP_TABLES = [
  ["ship", "id"],
  ["station", "shipId"],
  ["shipWorldMotion", "shipId"],
  ["shipPlace", "shipId"],
  ["shipCell", "shipId"],
  ["shipArea", "shipId"],
  ["spaceContacts", "observerId"],
  ["shipVicinity", "shipId"],
  ["constructionInstance", "id"],
  ["constructionInstanceHead", "id"],
  ["shipExterior", "shipId"],
  ["constructionDeck", "instanceId"],
  ["gameShipAccess", "shipId"],
  ["constructionFlightBinding", "shipId"],
  ["constructionFlightStation", "shipId"],
  ["constructionFlightFitting", "shipId"],
  ["constructionFlightCompiled", "shipId"],
  ["constructionFlightDirty", "shipId"],
  ["constructionFlightDamageEvent", "shipId"],
  ["shipComponentDamage", "shipId"],
  ["surfaceDamage", "shipId"],
  ["shipVoxelDamage", "shipId"],
  ["shipWound", "shipId"],
  ["handRepair", "shipId"],
  ["shipPieceShed", "shipId"],
  ["scrapPending", "shipId"],
  ["shipSalvageBeam", "shipId"],
  ["salvageIntake", "shipId"],
  ["salvageDoor", "shipId"],
  ["shipSalvageDrone", "shipId"],
  ["shipSystemsState", "shipId"],
  ["shipSystemsDirty", "shipId"],
  ["shipPowerState", "shipId"],
  ["shipPowerLevel", "shipId"],
  ["shipRest", "shipId"],
  ["shipRunning", "shipId"],
  ["shipCharge", "shipId"],
  ["shipInstruments", "shipId"],
  ["shipRunningOrder", "shipId"],
  ["shipBurnerShown", "shipId"],
  ["shipFuelShown", "shipId"],
  ["shipTanksShown", "shipId"],
  ["shipJetsShown", "shipId"],
  ["shipEnginesShown", "shipId"],
  // The new design can have other guns. The next shot writes them again.
  ["shipMountTrace", "shipId"],
  ["shipTraceTold", "shipId"],
  ["shipBarrelTold", "shipId"],
  ["scannerSight", "observerId"],
  ["actuatorOutput", "shipId"],
  ["pilotLayoutReceipt", "shipId"],
  ["constructionDoor", "instanceId"],
  ["deckAutoDoors", "instanceId"],
  ["constructionInteractionBinding", "instanceId"],
  ["interactionObject", "shipId"],
  // Ship logic & compartment atmosphere restart from the new revision's initial state.
  ["shipLogicState", "shipId"],
  ["shipLogicTimer", "shipId"],
  ["prefabCompartmentAtmosphere", "shipId"],
] as const satisfies readonly (readonly [keyof Db, string])[];

/** Of those above, damage: an upgrade is no free repair, so it stays (`partsWithSomething`). */
const DAMAGE_TABLES = new Set<string>([
  "surfaceDamage",
  "shipComponentDamage",
  "shipVoxelDamage",
  "shipWound",
  "shipPieceShed",
]);

/**
 * Ship-scoped rows that make an in-place upgrade unsafe: someone is seated, moving between
 * decks, reviewing, or the ship has structure a prefab reinstall cannot carry over.
 * `deck` columns hold a deck id of the ship.
 */
export const UPGRADE_REFUSED_SHIP_TABLES = [
  ["constructionPilotSeat", "shipId"],
  ["constructionStairLink", "instanceId"],
  ["constructionStairWalk", "instanceId"],
  ["constructionStairReservation", "instanceId"],
  ["constructionTraversalLink", "instanceId"],
  ["constructionTraversal", "instanceId"],
  ["constructionTraversalReservation", "instanceId"],
  ["constructionFlightReview", "instanceId"],
  ["constructionReviewOrigin", "instanceId"],
  ["wayfarerRefitAttachment", "instanceId"],
  ["constructionCargoAssembly", "instanceId"],
  ["constructionCargoGrid", "instanceId"],
  ["constructionCargoPlacement", "instanceId"],
  ["shipBuildQueue", "shipId"],
  ["factoryLoad", "shipId"],
  ["constructionAtmosphere", "id"],
  ["constructionAirlock", "deck"],
  ["constructionNativePressure", "deck"],
] as const satisfies readonly (readonly [keyof Db, string])[];

/** Per-ship rows the upgrade leaves untouched (the ship id and pose are kept). */
export const UPGRADE_KEPT_SHIP_TABLES = [
  "hullMarksShown",
  // The carrier keeps the load through the upgrade.
  "crewCarry",
  "crewCarryStep",
  // Guests stay, and invitations follow the ship (`followRevision`).
  "constructionPassengerGrant",
  "constructionPassengerVisit",
  "shipInventoryGrant",
  "shipCover",
  "shipRunningDark",
  "shipRepairBay",
  "shipNewestWake",
  "hangarGuest",
  "patrolShip",
  "pirateShip",
  "freighter",
  "shipScreen",
  "shipWitness",
  "shipJumpDrive",
  "shipIssue",
  "shipRockAhead",
  "shipPowerDevice",
  "shipDeviceSwitch",
  "shipLamps",
  "shipLampAim",
  "shipLampWish",
  "shipReactorStart",
  "shipPowerInstallation",
  "shipGravityState",
  "shipZoneState",
  "spaceBody",
  "legacyBodyAlias",
  "instanceInventoryBinding",
  // Only with a row in `factoryLine`, which refuses the upgrade.
  "factoryRun",
  "factoryStore",
  "factoryWake",
  "factoryOrder",
  "factoryBuild",
  "factoryCrane",
] as const satisfies readonly (keyof Db)[];

/** Cold instance customization and placed cargo are retained only after target geometry qualification. */
export const UPGRADE_QUALIFIED_SHIP_TABLES = [
  "salvageContainer",
  "shipFurnishingState",
  "shipCargoContainer",
] as const satisfies readonly (keyof Db)[];

/**
 * Presence rows of the character aboard: updated in place (new visit, spawn position, zero input)
 * by the trusted reinstall, not deleted. Couch seats are refused through their interaction objects.
 */
export const UPGRADE_PRESENCE_TABLES = [
  "constructionLocation",
  "worldAdmission",
  "input",
  "couchSeat",
] as const satisfies readonly (keyof Db)[];

/** Scrap that becomes a pile outside in the next moment would be gone with its row. */
const WAIT_FOR = ["scrapPending", "shipSalvageBeam"] as const;

const UPGRADE_CLASSIFIED_TABLES = new Set<string>([
  // One that flies refuses, one that ended goes.
  "shipAutopilot",
  ...UPGRADE_REBUILT_SHIP_TABLES.map(([t]) => t),
  ...UPGRADE_REFUSED_SHIP_TABLES.map(([t]) => t),
  "factoryLine",
  ...UPGRADE_KEPT_SHIP_TABLES,
  ...UPGRADE_QUALIFIED_SHIP_TABLES,
  ...UPGRADE_PRESENCE_TABLES,
]);

export interface UpgradePrefabShipArgs {
  operationId: string;
  dryRun: boolean;
  shipId: string;
  expectedSourceBlueprintSha256: string;
  expectedInstanceRevision: bigint;
  targetPrefabId: string;
  expectedTargetBlueprintSha256: string;
  fromDryRunOperationId?: string;
}

function fail(message: string): never {
  throw new SenderError("Prefab upgrade: " + message);
}

function rowsWhere(db: Db, table: keyof Db, test: (row: Row) => boolean) {
  const out: Row[] = [];
  let seen = 0;
  for (const row of (
    db[table] as unknown as { iter(): Iterable<Row> }
  ).iter()) {
    if (++seen > 1_000_000) fail(`${String(table)} scan budget exceeded`);
    if (test(row)) {
      out.push(row);
      if (out.length > ROW_BUDGET) fail(`${String(table)} row budget exceeded`);
    }
  }
  return out;
}

type Point = [number, number];
const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** Revision1 overrides are relative to the original authored prop positions.
 * Revision2 adds code-owned displacements after user transforms. Rebase existing
 * keys so those user placements remain absolute; never synthesize reset overrides. */
function migrateFurnishingOverrides(
  source: ShipPrefabDocumentV1,
  target: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  state: ReturnType<typeof furnishingState>,
) {
  const overrides: Record<string, FurnishingOverride> = { ...state.overrides };
  const rebasedKeys: string[] = [];
  const relocatedKeys: string[] = [];
  const audit: { sourceObjectId: string; reason: string }[] = [];
  if (!isWayfarerGameplay(target) && Object.keys(overrides).length) {
    // Another plan may have default cargo sockets at a different wall (Bastion r5).
    // Preserve player placements in ship metres, including both crates of a stack.
    // When fixed crates are retired in the target plan, prune their overrides cleanly.
    const beforeAll = prefabCargoSockets(source, 0, catalog);
    const before = prefabCargoSockets(source, 0, catalog, state.overrides);
    const after = prefabCargoSockets(target, 0, catalog);
    for (const [id, pose] of Object.entries(state.overrides)) {
      const sourceCrate = beforeAll.find(
        (s) => s.sourceId === id && s.designId === "cargo.standard.medium",
      );
      const old = before.find(
        (s) => s.sourceId === id && s.designId === "cargo.standard.medium",
      );
      const next = after.find(
        (s) => s.sourceId === id && s.key === (old ?? sourceCrate)?.key,
      );
      if (sourceCrate && !next) {
        delete overrides[id];
        rebasedKeys.push(id);
        audit.push({
          sourceObjectId: id,
          reason: "retire-removed-fixed-crate-override",
        });
        continue;
      }
      if (!old || !next) continue;
      const dx = round(old.centreM[1] - next.centreM[1]),
        dy = round(next.centreM[0] - old.centreM[0]);
      if (Math.hypot(dx - pose.dx, dy - pose.dy) < 1e-5) continue;
      overrides[id] = { ...pose, dx, dy };
      rebasedKeys.push(id);
      audit.push({
        sourceObjectId: id,
        reason: "preserve-crate-absolute-placement",
      });
    }
  }
  if (
    source.authoredGameplay?.revision === 1 &&
    (isWayfarerAccessProfile(target) || isWayfarerHullAccessProfile(target))
  ) {
    for (const [id, pose] of Object.entries(state.overrides)) {
      const shift = WAYFARER_ACCESS_FURNISHING_SHIFTS[id];
      if (!shift || (!shift[0] && !shift[1])) continue;
      overrides[id] = {
        ...pose,
        dx: round(pose.dx - shift[0]),
        dy: round(pose.dy - shift[1]),
      };
      rebasedKeys.push(id);
      audit.push({
        sourceObjectId: id,
        reason: "preserve-authored-absolute-placement",
      });
    }
  }
  // The r2 cargo sidewall can occupy this one legacy planter destination.
  // Preserve it first. If unsupported/intersecting, choose the nearest qualified
  // 1/16m-lattice displacement within .5m, with deterministic axis tie-breaking.
  const planterId = "Hydroponics_planter_row";
  const planter = overrides[planterId];
  if (
    source.authoredGameplay?.revision === 1 &&
    isWayfarerAccessProfile(target) &&
    planter &&
    !planter.deleted
  ) {
    const fits = (candidate: FurnishingOverrides) => {
      try {
        const frame = prefabWalkFrame(target, catalog, candidate);
        qualifyFurnishingGeometry(target, candidate, frame);
        return true;
      } catch (error) {
        if (error instanceof Error && error.constructor === Error) return false;
        throw error;
      }
    };
    if (!fits(overrides)) {
      const candidates: { x: number; y: number; distance2: number }[] = [];
      for (let x = -8; x <= 8; x++)
        for (let y = -8; y <= 8; y++)
          if (x * x + y * y <= 64 && (x || y))
            candidates.push({ x, y, distance2: x * x + y * y });
      candidates.sort(
        (a, b) => a.distance2 - b.distance2 || a.x - b.x || a.y - b.y,
      );
      for (const delta of candidates) {
        const pose = {
          ...planter,
          dx: round(planter.dx + delta.x / 16),
          dy: round(planter.dy + delta.y / 16),
        };
        if (!fits({ ...overrides, [planterId]: pose })) continue;
        overrides[planterId] = pose;
        relocatedKeys.push(planterId);
        audit.push({
          sourceObjectId: planterId,
          reason: "nearest-qualified-r2-sidewall-clearance",
        });
        break;
      }
    }
  }
  const changed = rebasedKeys.length > 0 || relocatedKeys.length > 0;
  return {
    revision: state.revision + (changed ? 1n : 0n),
    overrides,
    overridesJson: changed ? JSON.stringify(overrides) : state.overridesJson,
    rebasedKeys,
    relocatedKeys,
    audit,
    changed,
  };
}

/** Candidate search checks physical placement and native leaf travel only.
 * Route connectivity is qualified once after selecting the nearest geometry-valid pose. */
function qualifyFurnishingGeometry(
  doc: ShipPrefabDocumentV1,
  overrides: FurnishingOverrides,
  frame: DeckCollisionFrame,
) {
  if (!isWayfarerGameplay(doc))
    throw Error("Furnishing carry-over requires an authored Wayfarer");
  const hullAccess = isWayfarerHullAccessProfile(doc);
  const access = isWayfarerAccessProfile(doc) || hullAccess;
  for (const id of Object.keys(overrides))
    validateFurnishingPlacement(id, overrides, frame, [], doc);
  if (access) {
    const objects = wayfarerAccessObjects(
      effectiveWayfarerObjects(overrides),
    ).filter((o) => Object.hasOwn(overrides, o.object));
    const variants = (hullAccess ? HULL_ACCESS_DOORS : WAYFARER_ACCESS_DOORS)
      .variants as unknown as readonly {
      id: string;
      sweepBounds: { min: number[]; max: number[]; clearanceM: number };
    }[];
    for (const module of [
      { id: "cargo", center: -7 },
      { id: "personnel", center: 3 },
    ])
      for (const [side, y, sign] of [
        ...(!hullAccess ? [["inner", 3, -1] as const] : []),
        ["outer", hullAccess ? 6.5 : 7, 1],
      ] as const) {
        const variant = variants.find(
          (v) =>
            v.id ===
            (module.id === "cargo"
              ? "cargo.4m"
              : side === "inner"
                ? "personnel.reverse"
                : "personnel"),
        )!;
        const sweep = variant.sweepBounds;
        const xs = [sweep.min[0], sweep.max[0]].map(
          (x) => module.center + sign * x,
        );
        const ys = [sweep.min[1], sweep.max[1]].map((dy) => y + sign * dy);
        for (const object of objects)
          if (
            object.min[0] < Math.max(...xs) + sweep.clearanceM &&
            object.max[0] > Math.min(...xs) - sweep.clearanceM &&
            object.min[1] < Math.max(...ys) + sweep.clearanceM &&
            object.max[1] > Math.min(...ys) - sweep.clearanceM &&
            object.min[2] < 0.1875 + sweep.max[2] &&
            object.max[2] > 0.1875 + sweep.min[2]
          )
            throw Error(
              `Furnishing ${object.object} obstructs ${module.id}-${side} leaf travel`,
            );
      }
  }
}

/** Qualify a source instance's overrides in the target's effective placement frame.
 * Ordinary furnishing edits do not reserve routes; crossing a prefab revision does. */
function qualifyFurnishingCarryOver(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  overrides: FurnishingOverrides,
  frame: DeckCollisionFrame,
  spawn: Point,
) {
  if (!isWayfarerGameplay(doc)) {
    const crates = prefabShipObjects(doc, catalog, overrides).filter(
      (o) => o.kind === "furniture" && o.designId === "cargo.standard.medium",
    );
    const blockers = prefabDeckBlockers(doc, catalog, 0, overrides);
    for (const [id, pose] of Object.entries(overrides)) {
      const crate = crates.find((o) => o.sourceId === id);
      if (pose.deleted) continue;
      if (!crate) throw Error("Missing deck crate");
      if (pose.lift) {
        if (
          !crates.some(
            (c) =>
              c !== crate &&
              Math.abs(c.max[2] - crate.min[2]) < 1e-6 &&
              Math.hypot(c.min[0] - crate.min[0], c.min[1] - crate.min[1]) <
                1e-6,
          )
        )
          throw Error("Missing stacked crate support");
      } else if (!blockers.some((b) => b.objectId === crate.id && !b.trimmed)) {
        throw Error("Crate blocks a door approach");
      }
      validateFurnishingPlacement(id, overrides, frame, [], doc, catalog);
    }
  } else qualifyFurnishingGeometry(doc, overrides, frame);
  const beds = prefabBedSeats(doc, catalog, overrides);
  for (const bed of beds)
    if (!qualifyPrefabBed(frame, bed))
      throw Error(`Furnishing blocks berth ${bed.placementId}`);
  const pilot = prefabFlightModel(doc, catalog).station;
  if (!pilot) throw Error("Furnishing target pilot station is missing");
  const pilotPose = prefabPilotPose(pilot);
  if (
    !canApproachPilot(
      frame,
      pilotPose.position[0],
      pilotPose.position[1],
      pilotPose,
    )
  )
    throw Error("Furnishing blocks the pilot seat/approach sweep");
  const routes = deckRoutes(doc, catalog, overrides, frame, spawn, 0.1);
  if (!routes) throw Error("Furnishing target spawn has no supported route");
  const approaches = new Map<string, Point>();
  for (const { kind, id, reached } of routes)
    if (kind === "storage") {
      if (!reached) throw Error(`Furnishing disconnects storage ${id}`);
      approaches.set(id, reached);
    } else if (!reached)
      throw Error(
        kind === "room"
          ? `Furnishing disconnects standing space in ${id}`
          : "Furnishing disconnects a berth or interior control",
      );
  return approaches;
}

/** What people have to get to on this deck, each with the first of its places that one can walk to from
 * the entrance. Undefined: nobody can stand at the entrance. */
function deckRoutes(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  overrides: FurnishingOverrides,
  frame: DeckCollisionFrame,
  spawn: Point,
  step: 0.25 | 0.1,
  more: readonly {
    kind: "crate" | "floor";
    id: string;
    points: Point[];
  }[] = [],
) {
  const toShip = prefabToShipMetres(doc),
    pilot = prefabFlightModel(doc, catalog).station;
  const goals: {
    kind: string;
    id: string;
    points: readonly (readonly [number, number])[];
  }[] = [
    ...(pilot
      ? [{ kind: "helm", id: "", points: [prefabPilotPose(pilot).approach] }]
      : []),
    ...(shipLogicModel(doc, catalog)?.panels ?? [])
      .filter((p) => p.side === "interior")
      .map((p) => ({ kind: "panel", id: p.deviceId, points: [p.front] })),
    ...prefabBedSeats(doc, catalog, overrides).map((b) => ({
      ...{ kind: "bed", id: b.placementId },
      points: [[b.approachX, b.approachY] as Point],
    })),
    ...prefabCargoSockets(doc, 0, catalog, overrides)
      .filter((s) => s.designId !== "extinguisher-holder")
      .map((s) => ({
        ...{ kind: "storage", id: s.key, points: s.approachesM },
      })),
    ...doc.rooms
      .filter(
        (r) =>
          r.deck === 0 && !["cargo_service", "utility_service"].includes(r.id),
      )
      .map(({ id, rect }) => {
        const points: Point[] = [];
        for (let x = rect[0] + 0.125; x < rect[2]; x += 0.25)
          for (let y = rect[1] + 0.125; y < rect[3]; y += 0.25)
            points.push(toShip([x, y]));
        return { kind: "room", id, points };
      }),
    ...more,
  ];
  const [group, ...groups] = deckRouteGroups(
    frame,
    [spawn, ...goals.flatMap((g) => g.points)],
    step,
  );
  if (group! < 0) return undefined;
  let offset = 0;
  return goals.map(({ kind, id, points }) => {
    const reached = points.find((_, i) => groups[offset + i] === group);
    offset += points.length;
    return { kind, id, reached: reached && ([...reached] as Point) };
  });
}

/** Plans the upgrade from current rows. Pure reads; throws only on malformed identity. */
export function planPrefabUpgrade(
  ctx: Context,
  args: UpgradePrefabShipArgs,
  fleet = false,
) {
  const refusals: string[] = [];
  const refuse = (reason: string) => refusals.push(reason);
  const S = args.shipId;
  const ship = ctx.db.ship.id.find(S);
  const instance = ctx.db.constructionInstance.id.find(S);
  const motion = shipMotionOf(ctx.db, S);
  const access = ctx.db.gameShipAccess.shipId.find(S);
  if (
    !ship ||
    !instance ||
    !motion ||
    (!access && !(fleet && ship.owner.isEqual(ctx.databaseIdentity)))
  )
    fail("Ship, construction instance, motion and game-ship access required");
  if (
    instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE ||
    !instance.blueprintId.startsWith(TRUSTED_PREFAB_BLUEPRINT_PREFIX)
  )
    fail("Only game-owned trusted prefab ships can be upgraded");
  const document = JSON.parse(instance.documentJson) as unknown;
  if (!isPrefabConstruction(document)) fail("Prefab construction required");
  const sourcePrefab = readShipPrefab(document.prefab.document);
  const sourceCatalog = prefabComponentCatalogFor(document.prefab.catalog);

  // Source and target pins. X-3b: a ship spawned on a registry-composed component catalogue is a
  // known source when its prefab is a registered pin's prefab derived with that catalogue; the
  // target is the registered pin derived with the CURRENT catalogue (the component resync path).
  const source: PinnedPrefabShip | undefined =
    PREFAB_UPGRADE_SOURCES.find(
      (p) =>
        p.blueprintSha256 === instance.blueprintSha256 &&
        p.prefabId === sourcePrefab.id,
    ) ??
    // The registered revision itself on its own or a composed catalogue (component resync).
    REGISTERED_PREFAB_PINS.filter((p) => p.prefabId === sourcePrefab.id).find(
      (p) =>
        effectivePrefabPin(p, sourceCatalog).blueprintSha256 ===
        instance.blueprintSha256,
    );
  // Opt-in by exact target hash. Only the tested, unmodified r5 mount layout
  // has clearance for this bay. Keep the ordinary fleet spawn pin unchanged.
  const repairFit =
    args.expectedTargetBlueprintSha256 ===
    FED_BASTION_REPAIR_PIN.blueprintSha256;
  if (repairFit) {
    if (
      args.targetPrefabId !== FED_BASTION_PIN.prefabId ||
      instance.blueprintSha256 !== FED_BASTION_PIN.blueprintSha256 ||
      currentComponentCatalog(ctx).revision !== FED_BASTION_PIN.catalogRevision
    )
      fail("Repair bay requires the pinned Bastion r5");
    if ([...ctx.db.shipMountSlot.by_ship.filter(S)].length)
      refuse("Custom mount slots require separate clearance review");
    if (
      [...ctx.db.shipComponentDamage.by_ship.filter(S)].length ||
      [...ctx.db.shipVoxelDamage.by_ship.filter(S)].length
    )
      refuse("Repair existing damage before refitting");
  }
  const registered = repairFit
    ? FED_BASTION_REPAIR_PIN
    : REGISTERED_PREFAB_PINS.find((p) => p.prefabId === args.targetPrefabId);
  let target =
    registered &&
    effectivePrefabPin(
      registered,
      fleet
        ? catalogOf(currentComponentSnapshot(ctx.db))
        : currentComponentCatalog(ctx),
    );
  const custom =
    !source &&
    ctx.db.shipBuild?.id.find(shipBuildId(S, instance.revision))
      ?.blueprintSha256 === instance.blueprintSha256;
  const replacing =
    fleet && ((!source && !custom) || sourcePrefab.id !== args.targetPrefabId);
  if (!source && !(fleet && custom && access)) {
    // An archived family without a source pin still has its canonical construction document.
    if (
      !replacing ||
      custom ||
      trustedPrefabTemplateFor(sourcePrefab, sourceCatalog).snapshot.sha256 !==
        instance.blueprintSha256
    )
      refuse(
        custom
          ? `a player changed this ship (design ${sourcePrefab.id} r${sourcePrefab.revision}); its owner takes the newer plan at the Ship Hall`
          : `instance blueprint ${instance.blueprintSha256} is not a known upgradable pin`,
      );
  }
  if (instance.blueprintSha256 !== args.expectedSourceBlueprintSha256)
    refuse("source blueprint differs from the expected pin");
  if (instance.revision !== args.expectedInstanceRevision)
    refuse(
      `instance revision is ${instance.revision}, not ${args.expectedInstanceRevision}`,
    );
  if (!target) fail(`${args.targetPrefabId} is not a registered prefab`);
  if (!replacing && target.prefabId !== sourcePrefab.id)
    refuse("target is a different prefab");
  if (target.blueprintSha256 !== args.expectedTargetBlueprintSha256)
    refuse(
      `target blueprint differs from the registered pin (current target ${target.blueprintSha256})`,
    );
  if (target.blueprintSha256 === instance.blueprintSha256)
    refuse("ship already has the target revision");
  const standard = trustedPrefabTemplate(target.prefabId);
  const baseTemplate = repairFit
    ? trustedPrefabTemplateFor(BASTION_REPAIR_FIT, sourceCatalog)
    : standard;
  if (
    baseTemplate.snapshot.sha256 !== registered!.blueprintSha256 ||
    baseTemplate.catalogRevision !== registered!.catalogRevision
  )
    fail("Module prefab differs from its registered pin");
  let template =
    target.catalogRevision === registered!.catalogRevision
      ? baseTemplate
      : trustedPrefabTemplateFor(
          baseTemplate.prefab,
          prefabComponentCatalogFor(target.catalogRevision),
        );
  const familyPin = target;
  const edits =
    fleet && custom && access
      ? replayShipOrders(ctx.db, S, template.prefab, target.catalogRevision)
      : undefined;
  if (edits) {
    const catalog = catalogAfterBuild(target.catalogRevision, edits.design);
    template = trustedPrefabTemplateFor(edits.design, catalog);
    target = {
      ...target,
      blueprintSha256: template.snapshot.sha256,
      catalogRevision: catalog.revision,
      flightDefinitionSha256: flightDefinitionCatalogHash(
        prefabFlightModel(edits.design, catalog).catalog,
      ),
    };
  }
  const targetPrefab: ShipPrefabDocumentV1 = template.prefab;
  const targetCatalog: PrefabComponentCatalog = prefabComponentCatalogFor(
    target.catalogRevision,
  );

  const furnishingRow = ctx.db.shipFurnishingState.shipId.find(S);
  const sourceFurnishings = furnishingState(ctx.db, S);
  const furnishingBefore = archiveJson(furnishingRow ?? null);

  // Deck, pose, crew.
  const decks = [...ctx.db.constructionDeck.by_instance.filter(S)];
  const deck = decks.find((d) => d.sourceDeckId === PREFAB_DECK_ID);
  if (!deck || decks.length !== 1) fail("Exactly one prefab deck required");
  if (
    Math.hypot(motion.vx, motion.vy) > REST_SPEED_MS ||
    Math.abs(motion.omega) > REST_OMEGA_RADS
  )
    refuse("ship is moving; bring it to rest first");
  const station = ctx.db.station.shipId.find(S);
  if (station?.occupantId) refuse("the pilot station is occupied");
  const actor = access
    ? (ctx.db.character.id.find(access.characterId) ?? undefined)
    : undefined;
  if (access && !actor) fail("Access character not found");
  if (actor && actor.owner.toHexString() !== ship.owner.toHexString())
    refuse("ship owner and access character owner differ");
  if (access && access.lifecycle !== "active")
    refuse("game-ship access is not active");
  if (ctx.db.shipAutopilot?.shipId.find(S)?.active)
    refuse("the autopilot is flying the ship; stop it first");
  if (isShipLockedInTransit(ctx.db, S)) refuse(GATE_HOLD_TEXT);
  const berth = berthClaimOf(ctx.db, S);
  if (berth && berth.phase !== "docked")
    refuse("the ship is on its way into or out of a berth");
  for (const table of WAIT_FOR)
    if (
      rowsWhere(
        ctx.db,
        table,
        (r) =>
          r.shipId === S &&
          // A routed load is still an intact space pile. Rebuilding drops the claim and cycle.
          !(
            table === "shipSalvageBeam" &&
            ctx.db.salvageIntake.salvageId.find(String(r.salvageId))
          ),
      ).length
    )
      refuse("scrap is on its way out of or into the ship; try again shortly");
  for (const slot of ctx.db.shipMountSlot.by_ship.filter(S))
    if (
      sourcePrefab.mounts.find((m) => m.id === slot.mountId)?.component !==
      targetPrefab.mounts.find((m) => m.id === slot.mountId)?.component
    )
      refuse(`a player changed the part on ${slot.mountId}`);
  for (const reason of partsWithSomething(
    ctx,
    S,
    sourcePrefab,
    targetPrefab,
    target.catalogRevision,
  ))
    refuse(reason);
  const objects = new Set(
    rowsWhere(ctx.db, "interactionObject", (r) => r.shipId === S).map(
      (r) => r.id as string,
    ),
  );
  if (
    rowsWhere(ctx.db, "couchSeat", (r) => objects.has(r.objectId as string))
      .length
  )
    refuse("a seat is occupied");
  const deckIds = new Set(decks.map((d) => d.id));
  if ([...(ctx.db.factoryLine?.by_instance.filter(S) ?? [])].length)
    refuse(LINE_ABOARD);
  for (const [table, column] of UPGRADE_REFUSED_SHIP_TABLES) {
    const n = rowsWhere(ctx.db, table, (r) =>
      column === "deck" ? deckIds.has(r.deckId as string) : r[column] === S,
    ).length;
    if (n) refuse(`${table} has ${n} row(s) for this ship`);
  }
  // A per-ship table added to the wipe list later (e.g. component damage) but not yet classified
  // here is never silently kept or dropped: rows for this ship refuse the upgrade.
  for (const table of WIPED_SHIP_TABLES) {
    if (UPGRADE_CLASSIFIED_TABLES.has(table)) continue;
    const n = rowsWhere(
      ctx.db,
      table,
      (r) => r.shipId === S || r.instanceId === S,
    ).length;
    if (n) refuse(`unclassified per-ship table ${table} has ${n} row(s)`);
  }

  const furnishings = refusals.length
    ? {
        ...sourceFurnishings,
        rebasedKeys: [] as string[],
        relocatedKeys: [] as string[],
        audit: [] as { sourceObjectId: string; reason: string }[],
        changed: false,
      }
    : migrateFurnishingOverrides(
        sourcePrefab,
        targetPrefab,
        targetCatalog,
        sourceFurnishings,
      );

  // Target geometry (pure prefab walk frame; the apply step re-qualifies on the installed one).
  const pureFrame = prefabWalkFrame(
    targetPrefab,
    targetCatalog,
    furnishings.overrides,
  );
  const installedDrive = ctx.db.shipJumpDrive?.shipId.find(S);
  const driveObstacles =
    installedDrive?.installed && isQuantumTankSize(installedDrive.tankSize)
      ? jumpDriveDeckObstacles(
          targetPrefab,
          targetCatalog,
          installedDrive.tankSize,
          0,
        )
      : [];
  const baseFrame: DeckCollisionFrame = {
    ...pureFrame,
    shipId: S,
    deckId: deck.id,
  };
  const frame: DeckCollisionFrame = driveObstacles.length
    ? withLines(baseFrame, driveObstacles)
    : baseFrame;
  const z = deck.elevation + PREFAB_STANDING_OFFSET_M;
  const targetOriginM = prefabOrigin(targetPrefab);
  const targetClearHeightM = effectiveDeckClearHeightM(deck.ceiling, true);
  const targetBounds = targetCargoGridBounds(targetPrefab, deck.elevation);
  const targetProtectedOpenings = constructionProtectedOpenings(
    { id: S, documentJson: template.snapshot.canonical },
    PREFAB_DECK_ID,
  );
  const displaced = new Map<string, string | undefined>();
  const existing = standingCrates(ctx, S);
  if (replacing) for (const c of existing) displaced.set(c.id, undefined);
  const allPlacedCargo = (replacing ? [] : existing).sort(
    (a, b) => a.baseZM - b.baseZM || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const placedCargoOnDeck = allPlacedCargo.filter((c) => c.deckId === deck.id);
  const effectiveFrame = placedCargoOnDeck.length
    ? cargoContainerCollision(frame, placedCargoOnDeck, targetOriginM)
    : frame;
  const standable = (p: Point) =>
    canOccupyDeck(
      effectiveFrame,
      { shipId: S, deckId: deck.id, position: p },
      0.3,
    );
  const spawns = prefabConstructionSpawnPreference({
    prefab: { document: targetPrefab, catalog: target.catalogRevision },
  });
  const spawn = spawns.find(standable) ?? spawns[0];
  if (!spawn) fail("Target prefab spawn is not defined");
  if (!standable(spawn)) refuse("target prefab spawn is not standable");
  const targetSockets = new Map(
    prefabCargoSockets(
      targetPrefab,
      0,
      targetCatalog,
      furnishings.overrides,
    ).map((s) => [s.key, s]),
  );
  const sourceSockets = new Map(
    prefabCargoSockets(
      sourcePrefab,
      0,
      sourceCatalog,
      sourceFurnishings.overrides,
    ).map((s) => [s.key, s]),
  );

  // Qualify placed cargo containers (crates, stacks, lockers, tanks) bottom-up on target geometry (#432).
  const placedCargo: {
    containerId: string;
    sizeClass: string;
    label: string;
    x: number;
    y: number;
    baseZM: number;
    quarterTurns: number;
    supportingIds: string[];
    fromCentreM: Point;
    toCentreM: Point;
    fromAccessM: [number, number, number];
    toAccessM: [number, number, number];
    hasSlotPolicy: boolean;
    nestedContainerIds: string[];
    itemIds: string[];
  }[] = [];
  if (allPlacedCargo.length) {
    const validatedCargo: typeof placedCargoOnDeck = [];
    for (const cargo of allPlacedCargo) {
      if (cargo.deckId !== deck.id) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}) is on unknown deck ${cargo.deckId}`,
        );
        continue;
      }
      const container = ctx.db.inventoryContainer.id.find(cargo.id);
      const scope = ctx.db.inventoryContainerScope.containerId.find(cargo.id);
      const expectedPlacedId = `cargo:${cargo.id}`;
      if (
        !container ||
        container.shipId !== S ||
        !scope ||
        scope.rootKind !== "instance" ||
        scope.instanceId !== S ||
        scope.deckId !== deck.id ||
        scope.placedObjectId !== expectedPlacedId ||
        scope.rootContainerId !== cargo.id ||
        scope.lifecycle !== "active"
      ) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}) inventory container or scope is incomplete`,
        );
        continue;
      }
      const slotPolicy = ctx.db.inventoryContainerSlotPolicy?.containerId.find(
        cargo.id,
      );
      if (slotPolicy && slotPolicy.instanceId !== S) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}) slot policy belongs to another ship`,
        );
        continue;
      }
      const gridCheck = validateCargoGridPlacement({
        containerId: cargo.id,
        deckId: deck.id,
        sizeClass: cargo.sizeClass,
        x: cargo.x,
        y: cargo.y,
        quarterTurns: cargo.quarterTurns,
        bounds: targetBounds,
        existing: validatedCargo,
        deckClearHeightM: targetClearHeightM,
      });
      if (!gridCheck.ok) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}): ${gridCheck.message}`,
        );
        continue;
      }
      if (Math.abs(gridCheck.baseZM - cargo.baseZM) > 1e-6) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}): support stack is not preserved on target layout`,
        );
        continue;
      }
      const projected = projectCargoFootprintToShipLocal({
        x: cargo.x,
        y: cargo.y,
        width: gridCheck.footprint.width,
        height: gridCheck.footprint.height,
        quarterTurns: cargo.quarterTurns,
        prefabOriginM: targetOriginM,
      });
      const ignoreObstacleIds = verticallyDisjointCargoObstacleIds({
        containerId: cargo.id,
        deckId: deck.id,
        baseZM: cargo.baseZM,
        heightM: gridCheck.spec.heightM,
        existing: placedCargoOnDeck,
      });
      const deckCheck = validateCargoDeckPlacement({
        containerId: cargo.id,
        ignoreObstacleIds,
        cellPolygonM: projected.cellPolygonM,
        polygonM: projected.polygonM,
        approachesM: projected.approachesM,
        frame: effectiveFrame,
        supportHeightM: z,
        crewPositionsM: [spawn],
        protectedSegments: targetProtectedOpenings,
      });
      if (!deckCheck.ok) {
        refuse(
          `placed cargo ${cargo.label} (${cargo.id}): ${deckCheck.message}`,
        );
        continue;
      }
      validatedCargo.push(cargo);
      const nested = rowsWhere(
        ctx.db,
        "inventoryContainerScope",
        (r) => r.rootContainerId === cargo.id,
      );
      const nestedIds = nested
        .map((r) => r.containerId as string)
        .filter((id) => id !== cargo.id)
        .sort();
      const itemIds = [
        ...ctx.db.inventoryItemMembership.by_root.filter(cargo.id),
      ]
        .map((m) => m.itemId)
        .sort();
      placedCargo.push({
        containerId: cargo.id,
        sizeClass: cargo.sizeClass,
        label: cargo.label,
        x: cargo.x,
        y: cargo.y,
        baseZM: cargo.baseZM,
        quarterTurns: cargo.quarterTurns,
        supportingIds: [...gridCheck.supportingIds].sort(),
        fromCentreM: [container.localX, container.localY],
        toCentreM: [projected.centreM[0], projected.centreM[1]],
        fromAccessM: [scope.accessX, scope.accessY, scope.accessZ],
        toAccessM: [
          deckCheck.accessPointM[0],
          deckCheck.accessPointM[1],
          deckCheck.accessPointM[2],
        ],
        hasSlotPolicy: Boolean(slotPolicy),
        nestedContainerIds: nestedIds,
        itemIds,
      });
    }
    const targetPilot = prefabFlightModel(targetPrefab, targetCatalog).station;
    if (targetPilot) {
      const pilotPose = prefabPilotPose(targetPilot);
      if (
        !canApproachPilot(
          effectiveFrame,
          pilotPose.position[0],
          pilotPose.position[1],
          pilotPose,
        )
      )
        refuse("placed cargo obstructs the target pilot seat/approach sweep");
    }
  }

  const hasRemainingFurnishings =
    !!furnishingRow && Object.keys(furnishings.overrides).length > 0;
  let furnishingApproaches: Map<string, Point> | undefined;
  if (hasRemainingFurnishings && !refusals.length) {
    try {
      furnishingApproaches = qualifyFurnishingCarryOver(
        targetPrefab,
        targetCatalog,
        furnishings.overrides,
        effectiveFrame,
        spawn,
      );
    } catch (error) {
      if (error instanceof Error && error.constructor === Error)
        refuse(`furnishing carry-over unsafe: ${error.message}`);
      else throw error;
    }
  }

  // Ship-held inventory.
  const prefix = `${S}:${deck.id}:`;
  const bindings = [...ctx.db.instanceInventoryBinding.by_instance.filter(S)];
  const boundRoots = new Map<string, (typeof bindings)[number]>();
  const sockets: {
    containerId: string;
    socketKey: string;
    placedObjectId: string;
    fromCentreM: Point;
    toCentreM: Point;
    fromAccessM: [number, number, number];
    toAccessM: [number, number, number] | null;
    nestedContainerIds: string[];
    itemIds: string[];
  }[] = [];
  const assigned = new Set(
    bindings
      .map((b) => b.placedObjectId.slice(prefix.length))
      .filter((key) => targetSockets.has(key)),
  );
  for (const b of bindings) {
    boundRoots.set(b.containerId, b);
    // Rounds go along with their gun or magazine, or where `planRounds` says.
    if (ammoStoreMount(b.placedObjectId)) continue;
    const key = b.placedObjectId.startsWith(prefix)
      ? b.placedObjectId.slice(prefix.length)
      : "";
    const container = ctx.db.inventoryContainer.id.find(b.containerId);
    const scope = ctx.db.inventoryContainerScope.containerId.find(
      b.containerId,
    );
    if (!container || !scope || b.deckId !== deck.id || !key) {
      refuse(`storage binding ${b.placedObjectId} is incomplete`);
      continue;
    }
    let destination = key;
    if (replacing && !targetSockets.has(key)) {
      // Move the whole locker, including policies, nested bags and every UUID.
      const suit =
        key === "hold/shipyard.equipment.wall-locker" &&
        sourcePrefab.id === "fed.s.wren";
      const candidates = [...targetSockets.values()].filter(
        (s) =>
          !assigned.has(s.key) &&
          (suit
            ? s.designId === "cabin.locker.suit"
            : s.designId === sourceSockets.get(key)?.designId),
      );
      destination = candidates[0]?.key ?? key;
      assigned.add(destination);
    }
    const to = targetSockets.get(destination);
    const fromSocket = sourceSockets.get(key);
    if (
      !to &&
      fromSocket &&
      (replacing || isFixedCrateSocket(sourcePrefab, fromSocket))
    ) {
      displaced.set(b.containerId, b.placedObjectId);
      continue;
    }
    if (!to || !sourceSockets.has(key)) {
      refuse(`storage socket ${key} has no equivalent in the target revision`);
      continue;
    }
    const nested = rowsWhere(
      ctx.db,
      "inventoryContainerScope",
      (r) => r.rootContainerId === b.containerId,
    );
    const found =
      hasRemainingFurnishings && to.designId !== "extinguisher-holder"
        ? furnishingApproaches?.get(destination)
        : to.approachesM.find((p) => standable(p));
    // Not looked for when something else is in the way already.
    if (!found && !(hasRemainingFurnishings && refusals.length))
      refuse(`storage socket ${key} has no standing approach`);
    const nestedIds = nested
      .map((r) => r.containerId as string)
      .filter((id) => id !== b.containerId)
      .sort();
    const itemIds = [
      ...ctx.db.inventoryItemMembership.by_root.filter(b.containerId),
    ]
      .map((m) => m.itemId)
      .sort();
    sockets.push({
      containerId: b.containerId,
      socketKey: destination,
      placedObjectId: b.placedObjectId,
      fromCentreM: [container.localX, container.localY],
      toCentreM: to.centreM,
      fromAccessM: [scope.accessX, scope.accessY, scope.accessZ],
      toAccessM: found ? [found[0], found[1], z] : null,
      nestedContainerIds: nestedIds,
      itemIds,
    });
  }
  const nestedOfBound = new Set(sockets.flatMap((s) => s.nestedContainerIds));
  const placedCargoRoots = new Set(placedCargo.map((c) => c.containerId));
  const nestedOfPlacedCargo = new Set(
    placedCargo.flatMap((c) => c.nestedContainerIds),
  );
  const placedCratePolys = placedCargo.flatMap((c) => {
    const spec = cargoContainerSpec(c.sizeClass);
    const size = spec && cargoFootprintForRotation(spec, c.quarterTurns);
    if (!size) return [];
    return [
      projectCargoFootprintToShipLocal({
        x: c.x,
        y: c.y,
        width: size.width,
        height: size.height,
        quarterTurns: c.quarterTurns,
        prefabOriginM: targetOriginM,
      }).polygonM,
    ];
  });
  const parcels = new Map(
    [...ctx.db.salvageContainer.by_ship.filter(S)]
      .filter((p) => p.id.startsWith("floor:"))
      .map((p) => [p.containerId, p]),
  );
  const groundDrops: {
    parcelId?: string;
    containerId: string;
    itemIds: string[];
    fromM: Point;
    toM: Point;
    moved: boolean;
  }[] = [];
  const shipContainers = [...ctx.db.inventoryContainer.iter()].filter(
    (c) => c.shipId === S,
  );
  for (const c of shipContainers) {
    if (
      boundRoots.has(c.id) ||
      nestedOfBound.has(c.id) ||
      placedCargoRoots.has(c.id) ||
      nestedOfPlacedCargo.has(c.id)
    )
      continue;
    const scope = ctx.db.inventoryContainerScope.containerId.find(c.id);
    if (
      scope &&
      (displaced.has(scope.rootContainerId) ||
        inSomeonesArms(ctx.db, scope.rootContainerId))
    )
      continue;
    if (scope?.rootKind === "instance") {
      refuse(`container ${c.id} is bound to an unknown ship object`);
      continue;
    }
    const ground = [...ctx.db.storageBinding.iter()].find(
      (b) => b.containerId === c.id && b.placementId.startsWith("ground:"),
    );
    const parcel = parcels.get(c.id);
    if (ground || parcel) {
      const from: Point = parcel ? [parcel.x, parcel.y] : [c.localX, c.localY];
      const reachableFromSpawn = (p: Point) => {
        const [g0, g1] = deckRouteGroups(effectiveFrame, [spawn, p], 0.25);
        return g0 !== undefined && g0 >= 0 && g1 === g0;
      };
      const keep = parcel
        ? canOccupyDeck(
            effectiveFrame,
            { shipId: S, deckId: deck.id, position: from },
            0.25,
          ) &&
          !polygonsOverlapFloorGoods(placedCratePolys, [from]) &&
          reachableFromSpawn(from)
        : standable(from);
      let toM: Point = keep ? from : [round(spawn[0]), round(spawn[1])];
      if (parcel && !keep) {
        // Keep floor parcels on clear, reachable deck space: prefer their
        // intake chamber (so deliverFreight stays on the entry side of inner
        // doors), then spawn, then any deck-0 cargo grid.
        const toShip = prefabToShipMetres(targetPrefab);
        const candidates: Point[] = [];
        const targetLogic = shipLogicModel(targetPrefab, targetCatalog);
        const job = ctx.db.salvageIntake?.salvageId.find(parcel.id);
        const jobController = job?.transfer
          ? (JSON.parse(job.transfer) as { controllerId?: string }).controllerId
          : undefined;
        const preferredChamber =
          targetLogic?.chambers.find((c) => c.controllerId === jobController) ??
          targetLogic?.chambers[0];
        if (preferredChamber) {
          const [x0, y0, x1, y1] = preferredChamber.bounds;
          for (let x = x0 + 0.5; x <= x1 - 0.5; x += 1)
            for (let y = y0 + 0.5; y <= y1 - 0.5; y += 1)
              candidates.push([x, y]);
        }
        candidates.push(spawn);
        for (const room of targetPrefab.rooms) {
          if (room.deck !== 0 || !room.cargoGrid) continue;
          const [x0, y0, x1, y1] = room.cargoGrid;
          for (let x = x0 + 0.5; x <= x1 - 0.5; x += 1)
            for (let y = y0 + 0.5; y <= y1 - 0.5; y += 1)
              candidates.push(toShip([x, y]));
        }
        const taken = groundDrops.filter((g) => g.parcelId).map((g) => g.toM);
        const fits = (p: Point, radius: number) =>
          canOccupyDeck(
            effectiveFrame,
            { shipId: S, deckId: deck.id, position: p },
            radius,
          ) &&
          !polygonsOverlapFloorGoods(placedCratePolys, [p]) &&
          !taken.some(
            (t) => Math.abs(t[0] - p[0]) < 1 && Math.abs(t[1] - p[1]) < 1,
          ) &&
          reachableFromSpawn(p);
        const clearSpot =
          candidates.find((p) => fits(p, 0.5)) ??
          candidates.find((p) => fits(p, 0.25));
        if (clearSpot) toM = [round(clearSpot[0]), round(clearSpot[1])];
      }
      groundDrops.push({
        ...(parcel ? { parcelId: parcel.id } : {}),
        containerId: c.id,
        itemIds: [...ctx.db.inventoryItem.iter()]
          .filter((i) => i.containerId === c.id)
          .map((i) => i.id)
          .sort(),
        fromM: from,
        toM,
        moved: !keep,
      });
      continue;
    }
    // Personal inventory (carried pockets, equipped bags) follows the character, not the deck.
    if (actor && c.characterId === actor.id && (c.carried || c.parentItemId))
      continue;
    if (
      scope?.rootKind === "character" &&
      actor &&
      scope.rootCharacterId === actor.id
    )
      continue;
    refuse(`ship-held container ${c.id} has no known upgrade mapping`);
  }

  // The rounds of what goes, and then the people, who must not stand in a new crate.
  const upgradeDeck = {
    ...{ shipId: S, deckId: deck.id, target: targetPrefab },
    ...{ catalogRevision: target.catalogRevision, bounds: targetBounds },
    ...{ clearHeightM: targetClearHeightM, floorZM: z },
    protectedSegments: targetProtectedOpenings,
    ...{ frame, crates: placedCargoOnDeck },
    otherCrates: sockets
      .filter((x) => x.socketKey.includes("/cargo.standard."))
      .map((x) => x.containerId),
    people: [
      spawn,
      ...[...ctx.db.character.by_ship.filter(S)].map((c): Point => [
        c.localX,
        c.localY,
      ]),
    ],
    floorGoods: groundDrops.filter((g) => g.parcelId).map((g) => g.toM),
    reached: (at: DeckCollisionFrame, crates: typeof placedCargoOnDeck) =>
      new Set(
        deckRoutes(
          targetPrefab,
          targetCatalog,
          furnishings.overrides,
          at,
          spawn,
          0.25,
          [
            ...crates.map((c) => {
              const { width, height } = cargoFootprintForRotation(
                cargoContainerSpec(c.sizeClass)!,
                c.quarterTurns,
              )!;
              return {
                ...{ kind: "crate" as const, id: c.id },
                points: projectCargoFootprintToShipLocal({
                  ...{ x: c.x, y: c.y, width, height },
                  quarterTurns: c.quarterTurns,
                  prefabOriginM: targetOriginM,
                }).approachesM.map(([x, y]): Point => [x, y]),
              };
            }),
            ...groundDrops
              .filter((g) => g.parcelId)
              .map((g) => ({
                kind: "floor" as const,
                id: g.parcelId!,
                points: [g.toM],
              })),
          ],
        )?.flatMap((g) => (g.reached ? [`${g.kind} ${g.id}`] : [])),
      ),
  };
  const rounds = refusals.length
    ? undefined
    : planRounds(ctx, sourcePrefab, upgradeDeck);
  for (const reason of rounds?.refusals ?? []) refuse(reason);
  const moves =
    rounds && displaced.size
      ? planReplacementStorage(ctx, upgradeDeck, rounds.taken, displaced)
      : [];
  const people = planPeople(
    ctx,
    S,
    deck.id,
    cargoContainerCollision(
      frame,
      rounds?.taken ?? placedCargoOnDeck,
      targetOriginM,
    ),
    [round(spawn[0]), round(spawn[1])],
  );

  const boundKeys = new Set(
    bindings
      .filter((b) => b.placedObjectId.startsWith(prefix))
      .map((b) => b.placedObjectId.slice(prefix.length)),
  );
  const unboundRetiredCrateRooms = [...sourceSockets.values()]
    .filter(
      (s) =>
        isFixedCrateSocket(sourcePrefab, s) &&
        !targetSockets.has(s.key) &&
        !boundKeys.has(s.key),
    )
    .map((s) => s.room);
  const rebuilt: Record<string, number> = {};
  for (const [table, column] of UPGRADE_REBUILT_SHIP_TABLES)
    rebuilt[table] = rowsWhere(ctx.db, table, (r) => r[column] === S).length;
  return {
    refusals,
    ship,
    instance,
    motion,
    actor,
    deck,
    sourcePrefab,
    targetPrefab,
    target,
    template,
    rounds,
    moves,
    unboundRetiredCrateRooms,
    familyPin,
    edits,
    people,
    furnishings,
    furnishingBefore,
    furnishingAfter: archiveJson(
      hasRemainingFurnishings
        ? {
            ...furnishingRow,
            revision: furnishings.revision,
            overridesJson: furnishings.overridesJson,
          }
        : null,
    ),
    summary: {
      shipId: S,
      shipName: ship.name,
      familyPin: familyPin.blueprintSha256,
      owner: ship.owner.toHexString(),
      characterId: actor?.id ?? "",
      characterName: actor?.name ?? "",
      characterConnected: actor?.connected ?? false,
      deckId: deck.id,
      pose: {
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        heading: motion.heading,
      },
      source: {
        prefabId: sourcePrefab.id,
        prefabRevision: sourcePrefab.revision,
        catalogRevision: document.prefab.catalog,
        blueprintSha256: instance.blueprintSha256,
        instanceRevision: instance.revision,
      },
      target: {
        prefabId: target.prefabId,
        prefabRevision: targetPrefab.revision,
        catalogRevision: target.catalogRevision,
        blueprintSha256: target.blueprintSha256,
        flightDefinitionSha256: target.flightDefinitionSha256,
        instanceRevision: instance.revision + 1n,
      },
      spawnM: spawn,
      furnishingState: {
        present: !!furnishingRow,
        sourceRevision: sourceFurnishings.revision,
        targetRevision: furnishings.revision,
        overrideCount: Object.keys(furnishings.overrides).length,
        sourceOverridesJson: sourceFurnishings.overridesJson,
        targetOverridesJson: furnishings.overridesJson,
        rebasedKeys: furnishings.rebasedKeys,
        relocatedKeys: furnishings.relocatedKeys,
        audit: furnishings.audit,
        qualified: !hasRemainingFurnishings || !!furnishingApproaches,
        preservedUnchanged: !furnishings.changed,
      },
      sockets,
      placedCargo,
      groundDrops,
      overflow: moves.flatMap(({ store, crate, containers }) =>
        store ? [{ ...store, containerId: crate.id, containers }] : [],
      ),
      inventoryBefore: shipInventory(ctx, S),
      ownerAboard: actor?.shipId === S,
      people,
      rounds: rounds && {
        from: rounds.from,
        intoParts: rounds.parts,
        intoCrates: rounds.inCrates.map((op) => ({
          containerId: op.containerId,
          definitionId: op.definitionId,
          quantity: op.kind === "merge" ? op.add : op.quantity,
        })),
        newCrates: rounds.newCrates.map(({ row, inside }) => ({
          ...{ label: row.label, sizeClass: row.sizeClass },
          ...{ x: row.x, y: row.y, quarterTurns: row.quarterTurns },
          rounds: inside.items.map(({ definitionId, quantity }) => ({
            ...{ definitionId, quantity },
          })),
        })),
      },
      parts: {
        goes: partsOnlyIn(sourcePrefab, targetPrefab),
        comes: partsOnlyIn(targetPrefab, sourcePrefab),
      },
      account: { before: shipAccount(ctx, S, actor?.id ?? "") },
      rebuiltRows: rebuilt,
      refusals,
    },
  };
}

const hasLedgerOnly = (ctx: Context, shipId: string) => {
  const boxes = ammoBoxes(ctx.db, shipId),
    rig = readShipArmament(ctx, shipId);
  return !!rig?.mounts.some(({ id }) => {
    const part = rig.installed(id);
    return part && ammoStore(part) && !boxes.has(id);
  });
};
const partsOnlyIn = (a: ShipPrefabDocumentV1, b: ShipPrefabDocumentV1) =>
  a.mounts.flatMap(({ id, component }) =>
    b.mounts.some((m) => m.id === id && m.component === component)
      ? []
      : [`${id}: ${component}`],
  );

/** Plans and (unless dryRun) commits the upgrade. Throws, rolling back, on any failed check. */
export function upgradePrefabShip(
  ctx: Context,
  args: UpgradePrefabShipArgs,
  fleet = false,
) {
  try {
    runUpgrade(ctx, args, fleet);
  } catch (error) {
    forgetShipPrefabs();
    throw error;
  }
}
function runUpgrade(ctx: Context, args: UpgradePrefabShipArgs, fleet: boolean) {
  if (!fleet || !ctx.sender.isEqual(ctx.databaseIdentity))
    requireShipOperator(ctx);
  if (fleet) currentComponentCatalog(ctx);
  const kind = args.dryRun ? "upgrade-prefab-dry-run" : "upgrade-prefab";
  const baseRequest = JSON.stringify({
    shipId: args.shipId,
    expectedSourceBlueprintSha256: args.expectedSourceBlueprintSha256,
    expectedInstanceRevision: args.expectedInstanceRevision.toString(),
    targetPrefabId: args.targetPrefabId,
    expectedTargetBlueprintSha256: args.expectedTargetBlueprintSha256,
  });
  const request = args.fromDryRunOperationId
    ? JSON.stringify({
        ...JSON.parse(baseRequest),
        fromDryRunOperationId: args.fromDryRunOperationId,
      })
    : baseRequest;
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  let plan = planPrefabUpgrade(ctx, args, fleet);
  const record = (summary: unknown) =>
    ctx.db.shipOperatorOperation.insert({
      operationId: args.operationId,
      principal: ctx.sender,
      kind,
      request,
      summaryJson: archiveJson(summary),
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  if (args.dryRun) {
    record({ mode: kind, ...plan.summary });
    return;
  }
  if (plan.refusals.length) fail(plan.refusals.join("; "));
  const hasUserFurnishings =
    plan.furnishingAfter !== "null" &&
    !isMigratedCrateTombstonesOnly(
      plan.targetPrefab,
      prefabComponentCatalogFor(plan.target.catalogRevision),
      plan.furnishings.overrides,
    );
  if ((!fleet && hasUserFurnishings) || args.fromDryRunOperationId) {
    const prior =
      args.fromDryRunOperationId &&
      ctx.db.shipOperatorOperation.operationId.find(args.fromDryRunOperationId);
    if (
      !prior ||
      prior.kind !== "upgrade-prefab-dry-run" ||
      !prior.principal.isEqual(ctx.sender) ||
      prior.request !== baseRequest
    )
      fail(
        "Furnishing carry-over requires the chosen matching operator dry-run",
      );
    const summary = JSON.parse(prior.summaryJson);
    if (
      summary.refusals?.length ||
      archiveJson(summary.furnishingState) !==
        archiveJson(JSON.parse(archiveJson(plan.summary.furnishingState)))
    )
      fail("Furnishing state changed since the chosen dry-run");
    for (const field of [
      "source",
      "target",
      "spawnM",
      "sockets",
      "placedCargo",
      "groundDrops",
      "inventoryBefore",
    ] as const)
      if (
        archiveJson(summary[field]) !==
        archiveJson(JSON.parse(archiveJson(plan.summary[field])))
      )
        fail("Upgrade target effects changed since the chosen dry-run");
  }
  // Rounds that only the ledger of a magazine knows become goods first, as in every ship that flies.
  if (plan.actor && hasLedgerOnly(ctx, args.shipId)) {
    fitAmmoStores(ctx, args.shipId);
    plan = planPrefabUpgrade(ctx, args, fleet);
    if (plan.refusals.length) fail(plan.refusals.join("; "));
  }
  const S = args.shipId;
  const { actor, deck, ship, motion, instance } = plan;
  const op = args.operationId;
  const sequence = { next: 0 };
  const mapBefore = archiveJson(mapRowCounts(ctx.db));
  // The chosen dry run was checked against the persisted layout. Restore
  // dry roots before taking the identity/position baseline for the reinstall.
  for (const pc of plan.summary.placedCargo)
    restoreAmmoGrid(ctx, pc.containerId);
  const inventoryBefore = shipInventory(ctx, S);
  const transfers = new Map(
    [...ctx.db.salvageIntake.by_ship.filter(S)]
      .filter((r) => r.salvageId.startsWith("floor:"))
      .map((r) => [r.salvageId, r]),
  );
  const flightIdentityBySource = new Map(
    [...ctx.db.constructionFlightFitting.by_ship.filter(S)].map((row) => [
      row.sourceDeviceId,
      row.id,
    ]),
  );
  const accountBefore = shipAccount(ctx, S, actor?.id ?? "");
  const oldStation = ctx.db.station.shipId.find(S);
  if (oldStation) flightIdentityBySource.set("station", oldStation.id);

  // The kept tanks and batteries get their contents back before the small rows go.
  settleShip(ctx.db, S);
  dropCompactShown(ctx.db, S);
  settleShipMotion(ctx.db, S);
  // 1. Archive and delete the rebuilt ship rows (containers, items and bindings stay).
  for (const [table, column] of [
    ...UPGRADE_REBUILT_SHIP_TABLES.filter(([t]) => !DAMAGE_TABLES.has(t)),
    ["shipAutopilot", "shipId"] as const,
  ])
    for (const row of rowsWhere(ctx.db, table, (r) => r[column] === S)) {
      archiveRow(ctx.db, op, sequence, table, "deleted", row);
      (ctx.db[table] as unknown as { delete(row: Row): boolean }).delete(row);
    }
  for (const { characterId } of plan.people)
    archiveRow(
      ctx.db,
      op,
      sequence,
      "character",
      "updated",
      ctx.db.character.id.find(characterId)!,
    );

  // Audit the explicit, qualified cold-state migration under this same atomic
  // operation. Install and all subsequent socket/frame reads see the target state.
  const furnishingRow = ctx.db.shipFurnishingState.shipId.find(S);
  if (archiveJson(furnishingRow ?? null) !== plan.furnishingBefore)
    fail("Furnishing state changed during upgrade");
  if (furnishingRow && plan.furnishings.changed) {
    if (!Object.keys(plan.furnishings.overrides).length) {
      archiveRow(
        ctx.db,
        op,
        sequence,
        "shipFurnishingState",
        "deleted",
        furnishingRow,
      );
      ctx.db.shipFurnishingState.shipId.delete(S);
    } else {
      archiveRow(
        ctx.db,
        op,
        sequence,
        "shipFurnishingState",
        "updated",
        furnishingRow,
      );
      ctx.db.shipFurnishingState.shipId.update({
        ...furnishingRow,
        revision: plan.furnishings.revision,
        overridesJson: plan.furnishings.overridesJson,
      });
    }
  }

  moveReplacementStorage(ctx, plan.moves, ship.owner, op, sequence);
  // Flight compilation during install resolves each payload against its new shell.
  for (const s of plan.summary.sockets) {
    const bound = ctx.db.instanceInventoryBinding.placedObjectId.find(
      s.placedObjectId,
    );
    if (
      !bound ||
      bound.containerId !== s.containerId ||
      bound.instanceId !== S ||
      bound.deckId !== deck.id
    )
      fail(`storage binding ${s.placedObjectId} changed`);
    const placedObjectId = `${S}:${deck.id}:${s.socketKey}`;
    if (bound.placedObjectId !== placedObjectId) {
      archiveRow(
        ctx.db,
        op,
        sequence,
        "instanceInventoryBinding",
        "deleted",
        bound,
      );
      ctx.db.instanceInventoryBinding.placedObjectId.delete(
        bound.placedObjectId,
      );
      ctx.db.instanceInventoryBinding.insert({ ...bound, placedObjectId });
      const scope = ctx.db.inventoryContainerScope.containerId.find(
        s.containerId,
      );
      if (!scope || scope.placedObjectId !== bound.placedObjectId)
        fail("Storage scope changed");
      archiveRow(
        ctx.db,
        op,
        sequence,
        "inventoryContainerScope",
        "updated",
        scope,
      );
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        placedObjectId,
      });
    }
  }
  // 2. Trusted reinstall with the same ship and deck ids at the next instance revision.
  const revision = instance.revision + 1n;
  if (plan.edits)
    builtShipCatalog(ctx, plan.familyPin.catalogRevision, plan.edits.design);
  const installed = installPrefabShip(
    ctx,
    actor,
    {
      prefabId: plan.target.prefabId,
      pose: {
        kind: "at",
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        heading: motion.heading,
      },
      name: ship.name,
    },
    {
      template: plan.template,
      reuseIds: [S, deck.id],
      instanceRevision: revision,
      flightIdentityBySource,
      boardActor: false,
      unowned: !actor,
    },
  );
  if (installed.shipId !== S || installed.deckId !== deck.id)
    fail("Reinstall did not keep the ship and deck ids");
  const next = ctx.db.constructionInstance.id.find(S);
  const binding = ctx.db.constructionFlightBinding.shipId.find(S);
  if (
    !next ||
    next.revision !== revision ||
    next.blueprintSha256 !== plan.target.blueprintSha256 ||
    binding?.definitionId !== PREFAB_FLIGHT_DEFINITION ||
    binding.definitionSha256 !== plan.target.flightDefinitionSha256 ||
    binding.lifecycle !== "active"
  )
    fail("Reinstalled ship drifted from the target pin");
  rebindSurfaces(
    ctx,
    S,
    plan.sourcePrefab,
    prefabComponentCatalogFor(plan.summary.source.catalogRevision),
    false,
    (row, action) =>
      archiveRow(ctx.db, op, sequence, "surfaceDamage", action, row),
  );
  if (plan.edits && actor) {
    publishExterior(ctx, S, plan.edits.design);
    ctx.db.shipBuild.insert({
      id: shipBuildId(S, revision),
      shipId: S,
      blueprintSha256: next.blueprintSha256,
      stationId: berthClaimOf(ctx.db, S)?.stationId ?? "",
      characterId: actor.id,
      operationId: "ship-design-upgrade:" + op,
      commands: JSON.stringify(plan.edits.commands),
      parts: JSON.stringify({ own: {}, bought: [], back: {} }),
      materialsRevision: SHIP_MATERIALS_REVISION,
      credits: 0n,
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  const newShip = ctx.db.ship.id.find(S)!;
  if (newShip.revision <= ship.revision)
    ctx.db.ship.id.update({ ...newShip, revision: ship.revision + 1n });

  // 3. Rebind storage containers to the equivalent sockets on the installed collision frame.
  const installedFrame = constructionCollision(ctx, next, deck.id);
  for (const s of plan.summary.sockets) {
    const placedObjectId = `${S}:${deck.id}:${s.socketKey}`;
    const socket = prefabCargoSockets(
      plan.targetPrefab,
      0,
      prefabComponentCatalogFor(plan.target.catalogRevision),
      plan.furnishings.overrides,
    ).find((x) => x.key === s.socketKey)!;
    const z = deck.elevation + PREFAB_STANDING_OFFSET_M;
    const scopeAt = (p: Point) => ({
      kind: "instance" as const,
      instanceId: S,
      deckId: deck.id,
      placedObjectId,
      instanceRevision: revision,
      accessPointM: [p[0], p[1], z] as [number, number, number],
    });
    const geometry = {
      instanceRevision: revision,
      frame: installedFrame,
      supportHeightAt: () => z,
    };
    const found = socket.approachesM.find(
      (p) =>
        (!plan.summary.furnishingState.present ||
          (p[0] === s.toAccessM?.[0] && p[1] === s.toAccessM?.[1])) &&
        qualifyCargoAccessPoint(scopeAt(p), geometry),
    );
    if (!found) fail(`storage socket ${s.socketKey} has no qualified approach`);
    const container = ctx.db.inventoryContainer.id.find(s.containerId)!;
    archiveRow(
      ctx.db,
      op,
      sequence,
      "inventoryContainer",
      "updated",
      container,
    );
    ctx.db.inventoryContainer.id.update({
      ...container,
      localX: socket.centreM[0],
      localY: socket.centreM[1],
    });
    for (const id of [s.containerId, ...s.nestedContainerIds]) {
      const scope = ctx.db.inventoryContainerScope.containerId.find(id);
      if (!scope || scope.rootContainerId !== s.containerId)
        fail(`container scope ${id} changed`);
      archiveRow(
        ctx.db,
        op,
        sequence,
        "inventoryContainerScope",
        "updated",
        scope,
      );
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        instanceId: S,
        deckId: deck.id,
        placedObjectId,
        instanceRevision: revision,
        accessX: found[0],
        accessY: found[1],
        accessZ: z,
        lifecycle: "active",
        revision: scope.revision + 1n,
      });
    }
  }
  // Relocate ground drops and floor parcels before re-qualifying crates so crate placement checks
  // see their target deck positions and floor parcels remain clear and reachable.
  for (const g of plan.summary.groundDrops) {
    if (g.parcelId) {
      const pile = ctx.db.salvageContainer.id.find(g.parcelId)!;
      archiveRow(ctx.db, op, sequence, "salvageContainer", "updated", pile);
      ctx.db.salvageContainer.id.update({
        ...pile,
        deckId: deck.id,
        x: g.toM[0],
        y: g.toM[1],
        revision: pile.revision + 1n,
      });
    }
    if (!g.moved) continue;
    const container = ctx.db.inventoryContainer.id.find(g.containerId)!;
    archiveRow(
      ctx.db,
      op,
      sequence,
      "inventoryContainer",
      "updated",
      container,
    );
    ctx.db.inventoryContainer.id.update({
      ...container,
      localX: g.toM[0],
      localY: g.toM[1],
    });
  }
  rebindFloorIntakes(ctx, S, [...transfers.values()]);
  const toQualify = [
    ...plan.summary.placedCargo,
    ...plan.moves.flatMap(({ store, crate, containers }) =>
      store
        ? []
        : [
            {
              ...crate,
              containerId: crate.id,
              nestedContainerIds: containers.filter((id) => id !== crate.id),
            },
          ],
    ),
  ];
  const placedCargoOnDeckAfter = toQualify.length
    ? standingCrates(ctx, S).filter((c) => c.deckId === deck.id)
    : [];
  for (const pc of toQualify) {
    const cargoRow = ctx.db.shipCargoContainer.id.find(pc.containerId);
    if (
      !cargoRow ||
      cargoRow.shipId !== S ||
      cargoRow.deckId !== deck.id ||
      cargoRow.sizeClass !== pc.sizeClass ||
      cargoRow.x !== pc.x ||
      cargoRow.y !== pc.y ||
      cargoRow.baseZM !== pc.baseZM ||
      cargoRow.quarterTurns !== pc.quarterTurns
    )
      fail(`placed cargo ${pc.containerId} changed during upgrade`);
    const gridSpec = validateCargoGridPlacement({
      containerId: cargoRow.id,
      deckId: deck.id,
      sizeClass: cargoRow.sizeClass,
      x: cargoRow.x,
      y: cargoRow.y,
      quarterTurns: cargoRow.quarterTurns,
      bounds: targetCargoGridBounds(plan.targetPrefab, deck.elevation),
      existing: placedCargoOnDeckAfter.filter(
        (c) => c.id !== cargoRow.id && c.baseZM <= cargoRow.baseZM,
      ),
      deckClearHeightM: effectiveDeckClearHeightM(deck.ceiling, true),
    });
    if (!gridSpec.ok || Math.abs(gridSpec.baseZM - cargoRow.baseZM) > 1e-6)
      fail(
        `placed cargo ${pc.containerId} support stack failed after reinstall`,
      );
    const resolved = resolveShipLocalCargoPlacement(ctx, {
      containerId: cargoRow.id,
      shipId: S,
      deckId: deck.id,
      x: cargoRow.x,
      y: cargoRow.y,
      width: gridSpec.footprint.width,
      height: gridSpec.footprint.height,
      baseZM: cargoRow.baseZM,
      heightM: gridSpec.spec.heightM,
      quarterTurns: cargoRow.quarterTurns,
      existingOnDeck: placedCargoOnDeckAfter,
    });
    if (resolved.instanceRevision !== revision)
      fail(`placed cargo ${pc.containerId} resolved against stale revision`);
    const container = ctx.db.inventoryContainer.id.find(pc.containerId);
    if (!container || container.shipId !== S)
      fail(`placed cargo container ${pc.containerId} missing`);
    if (
      container.localX !== resolved.centreM[0] ||
      container.localY !== resolved.centreM[1]
    ) {
      archiveRow(
        ctx.db,
        op,
        sequence,
        "inventoryContainer",
        "updated",
        container,
      );
      ctx.db.inventoryContainer.id.update({
        ...container,
        localX: resolved.centreM[0],
        localY: resolved.centreM[1],
      });
    }
    const expectedPlacedId = `cargo:${pc.containerId}`;
    for (const id of [pc.containerId, ...pc.nestedContainerIds]) {
      const scope = ctx.db.inventoryContainerScope.containerId.find(id);
      if (!scope || scope.rootContainerId !== pc.containerId)
        fail(`placed cargo container scope ${id} changed`);
      archiveRow(
        ctx.db,
        op,
        sequence,
        "inventoryContainerScope",
        "updated",
        scope,
      );
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        instanceId: S,
        deckId: deck.id,
        placedObjectId: expectedPlacedId,
        instanceRevision: revision,
        accessX: resolved.accessPointM[0],
        accessY: resolved.accessPointM[1],
        accessZ: resolved.accessPointM[2],
        lifecycle: "active",
        revision: scope.revision + 1n,
      });
    }
  }
  if (actor || ammoBoxes(ctx.db, S).size)
    moveRounds(ctx, actor, next, plan.rounds!);

  settleBuiltJumpDrive(ctx, S, plan.sourcePrefab, plan.targetPrefab);
  reseatInBerth(
    ctx,
    S,
    plan.sourcePrefab,
    plan.targetPrefab,
    prefabComponentCatalogFor(plan.target.catalogRevision),
  );
  followRevision(ctx, next);
  settlePeople(ctx, plan.people);
  const firstCrate = fleet && actor ? fitFirstCrate(ctx, S) : undefined;
  for (const room of plan.unboundRetiredCrateRooms) {
    const piece = [{ sizeClass: SMALL_CRATE_CLASS, label: "Small crate" }];
    const rooms = room ? [room] : undefined;
    crateOnGrid(ctx, S, piece, false, true, rooms, true) ??
      crateOnGrid(ctx, S, piece, true, true, rooms, true);
  }
  markShipFlightDirty(ctx, S);

  if (
    archiveJson(ctx.db.shipFurnishingState.shipId.find(S) ?? null) !==
    plan.furnishingAfter
  )
    fail("Furnishing state changed during upgrade");

  // 4. Verify: everything of worth is there, and all that was stored is where it was; people on
  // their feet, access active at the new revision, map state untouched.
  const stored = new Set(plan.summary.overflow.flatMap((m) => m.containers));
  const accountAfter = shipAccount(ctx, S, actor?.id ?? "", stored),
    faults = accountFaults(accountBefore, accountAfter);
  if (faults.length)
    fail(`the account differs, so nothing was changed: ${faults.join("; ")}`);
  const after = shipInventory(ctx, S, stored),
    took = new Set(plan.rounds!.inCrates.map((op) => op.containerId)),
    // A crate on the grid that took some of the rounds has a new revision, and nothing else.
    seen = (row: object) =>
      archiveJson(
        "id" in row && "revision" in row && took.has(row.id as string)
          ? { ...row, revision: 0n }
          : row,
      );
  for (const kind of [
    "containers",
    "items",
    "placedCargo",
    "slotPolicies",
  ] as const) {
    const now = new Set<string>(after[kind].map(seen));
    for (const row of inventoryBefore[kind]) {
      if (
        kind === "placedCargo" &&
        "id" in row &&
        plan.moves.some((m) => m.crate.id === row.id)
      )
        continue;
      if (
        kind === "containers" &&
        "id" in row &&
        plan.moves.some((m) => m.socket && m.crate.id === row.id)
      ) {
        const prev = row as unknown as (typeof after.containers)[number];
        const nextBox = after.containers.find((c) => c.id === prev.id);
        if (
          nextBox &&
          nextBox.kind === prev.kind &&
          nextBox.parentItemId === prev.parentItemId &&
          nextBox.characterId === prev.characterId &&
          nextBox.capacityLitres === prev.capacityLitres &&
          nextBox.amountLitres === prev.amountLitres &&
          nextBox.liquidType === prev.liquidType &&
          nextBox.width >= prev.width &&
          nextBox.height >= prev.height &&
          nextBox.maxMassKg >= prev.maxMassKg &&
          (nextBox.name === prev.name ||
            nextBox.name === promotedCrateName(prev.name))
        )
          continue;
      }
      if (!now.has(seen(row)) && !wasFilledUp(row, plan.rounds!.inCrates))
        fail(
          `Ship inventory changed during the upgrade: ${kind} ${archiveJson(row)}`,
        );
    }
  }
  const access = ctx.db.gameShipAccess.shipId.find(S);
  const finalFrame = constructionCollision(ctx, next, deck.id);
  for (const { characterId } of plan.people) {
    const c = ctx.db.character.id.find(characterId);
    if (
      c?.shipId !== S ||
      !canOccupyDeck(
        finalFrame,
        { shipId: S, deckId: deck.id, position: [c.localX, c.localY] },
        0.3,
      )
    )
      fail(`${characterId} would not stand on free floor`);
  }
  const floorGoodsAfter = floorGoodsOnDeck(ctx.db, S, deck.id);
  if (floorGoodsAfter.length) {
    if (floorGoodsBlockedOnFrame(ctx.db, S, deck.id, finalFrame, 0.25))
      fail("goods waiting on the floor would be obstructed");
    const [spawnGroup, ...parcelGroups] = deckRouteGroups(
      finalFrame,
      [plan.summary.spawnM, ...floorGoodsAfter.map((p): Point => [p.x, p.y])],
      0.25,
    );
    if (
      spawnGroup === undefined ||
      spawnGroup < 0 ||
      parcelGroups.some((g) => g !== spawnGroup)
    )
      fail("goods waiting on the floor would be unreachable");
  }
  if (
    actor
      ? !access ||
        access.characterId !== actor.id ||
        access.lifecycle !== "active" ||
        access.instanceRevision !== revision ||
        access.templateSha256 !== plan.target.blueprintSha256
      : !!access || !newShip.owner.isEqual(ship.owner)
  )
    fail("Upgraded ship has no active access for its owner");
  if (archiveJson(mapRowCounts(ctx.db)) !== mapBefore)
    fail("Upgrade would change map state; aborted");
  // New safety stock is a one-time grant, after reconciling all existing goods.
  if (actor) issueMissingStorage(ctx, S);
  record({
    mode: kind,
    ...plan.summary,
    refusals: [],
    account: { before: accountBefore, after: accountAfter },
    archivedRows: sequence.next,
    firstCrate,
    inventory: after,
  });
}

/** Derive target deck integer cell bounds for cargo validation (matches `deckCargoGridBounds`). */
function targetCargoGridBounds(
  prefab: ShipPrefabDocumentV1,
  deckElevation: number,
): DeckCargoGridBounds {
  const deckIndex = Math.max(0, Math.round(deckElevation / 3));
  const rooms = prefab.rooms.filter((r) => r.deck === deckIndex);
  const pool = rooms.length > 0 ? rooms : prefab.rooms;
  if (!pool.length) return { minX: 0, minY: 0, maxX: 16, maxY: 16 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const room of pool) {
    minX = Math.min(minX, Math.floor(room.rect[0]));
    minY = Math.min(minY, Math.floor(room.rect[1]));
    maxX = Math.max(maxX, Math.ceil(room.rect[2]));
    maxY = Math.max(maxY, Math.ceil(room.rect[3]));
  }
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    minX >= maxX ||
    minY >= maxY
  )
    return { minX: 0, minY: 0, maxX: 16, maxY: 16 };
  return { minX, minY, maxX, maxY };
}

/** A stack in a crate on the grid that took some of the rounds. */
const wasFilledUp = (
  row: object,
  ops: NonNullable<ReturnType<typeof planPrefabUpgrade>["rounds"]>["inCrates"],
) =>
  ops.some((op) => op.kind === "merge" && "id" in row && op.itemId === row.id);

/** Ship containers, placed cargo, policies and items: identities, nesting, fluids and grid positions.
 * Without the rounds in guns and magazines: those are in the account. */
function shipInventory(
  ctx: Context,
  shipId: string,
  stored = new Set<string>(),
) {
  const rounds = new Set(ammoBoxes(ctx.db, shipId).values());
  const containers = [...ctx.db.inventoryContainer.iter()]
    .filter(
      (c) => (c.shipId === shipId || stored.has(c.id)) && !rounds.has(c.id),
    )
    .map((c) => ({
      id: c.id,
      characterId: c.characterId,
      parentItemId: c.parentItemId,
      kind: c.kind,
      name: c.name,
      width: c.width,
      height: c.height,
      maxMassKg: c.maxMassKg,
      capacityLitres: c.capacityLitres,
      amountLitres: c.amountLitres,
      liquidType: c.liquidType,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const ids = new Set(containers.map((c) => c.id));
  const items = [...ctx.db.inventoryItem.iter()]
    .filter((i) => ids.has(i.containerId))
    .map((i) => ({
      id: i.id,
      definitionId: i.definitionId,
      containerId: i.containerId,
      x: i.x,
      y: i.y,
      rotated: i.rotated,
      quantity: i.quantity ?? 1,
      equipmentSlot: i.equipmentSlot,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const placedCargo = standingCrates(ctx, shipId)
    .map((c) => ({
      id: c.id,
      deckId: c.deckId,
      sizeClass: c.sizeClass,
      x: c.x,
      y: c.y,
      baseZM: c.baseZM,
      quarterTurns: c.quarterTurns,
      label: c.label,
      revision: c.revision,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const slotPolicies = [
    ...(ctx.db.inventoryContainerSlotPolicy?.by_instance.filter(shipId) ?? []),
    ...[...stored].flatMap((id) => {
      const policy = ctx.db.inventoryContainerSlotPolicy.containerId.find(id);
      return policy ? [{ ...policy, instanceId: shipId }] : [];
    }),
  ]
    .filter((p) => !rounds.has(p.containerId))
    .map((p) => ({
      containerId: p.containerId,
      instanceId: p.instanceId,
      fixtureKind: p.fixtureKind,
      policyJson: p.policyJson,
      revision: p.revision,
    }))
    .sort((a, b) => (a.containerId < b.containerId ? -1 : 1));
  return { containers, items, placedCargo, slotPolicies };
}

/** Registered target of an upgrade, for tooling. */
export function prefabUpgradeTargets() {
  return REGISTERED_PREFAB_PINS.filter((p) =>
    PREFAB_UPGRADE_SOURCES.some((s) => s.prefabId === p.prefabId),
  ).map((p) => ({
    ...p,
    prefabRevision: prefabById(p.prefabId)?.revision ?? 0,
    sources: PREFAB_UPGRADE_SOURCES.filter((s) => s.prefabId === p.prefabId),
  }));
}
