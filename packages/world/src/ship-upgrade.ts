import { ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import { settleAmmoStores } from "./ship-ammo-stores";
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
 *   stand, otherwise they move to the spawn point; the character aboard stands at the spawn.
 * Unsafe cases are refused before anything changes: an unknown source pin, a moving or piloted
 * ship, other characters or visitors aboard, pending traversals/passengers/reviews, native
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
import { resolveShipLocalCargoPlacement } from "./cargo-containers";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { WIPED_SHIP_TABLES } from "./ship-wipe";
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
  ["shipVoxelDamage", "shipId"],
  ["shipWound", "shipId"],
  ["handRepair", "shipId"],
  ["shipPieceShed", "shipId"],
  ["scrapPending", "shipId"],
  ["shipSalvageBeam", "shipId"],
  ["shipSalvageDrone", "shipId"],
  ["shipSystemsState", "shipId"],
  ["shipSystemsDirty", "shipId"],
  ["shipPowerState", "shipId"],
  ["shipPowerLevel", "shipId"],
  ["shipRest", "shipId"],
  ["shipRunning", "shipId"],
  ["shipCharge", "shipId"],
  ["shipRunningOrder", "shipId"],
  ["shipBurnerShown", "shipId"],
  ["shipFuelShown", "shipId"],
  ["shipTanksShown", "shipId"],
  ["shipJetsShown", "shipId"],
  ["shipEnginesShown", "shipId"],
  ["scannerSight", "observerId"],
  ["actuatorOutput", "shipId"],
  ["pilotLayoutReceipt", "shipId"],
  ["constructionDoor", "instanceId"],
  ["constructionInteractionBinding", "instanceId"],
  ["interactionObject", "shipId"],
  // Ship logic & compartment atmosphere restart from the new revision's initial state.
  ["shipLogicState", "shipId"],
  ["shipLogicTimer", "shipId"],
  ["prefabCompartmentAtmosphere", "shipId"],
] as const satisfies readonly (readonly [keyof Db, string])[];

/**
 * Ship-scoped rows that make an in-place upgrade unsafe: someone is seated, moving between
 * decks, visiting, reviewing, or the ship has structure a prefab reinstall cannot carry over.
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
  ["constructionPassengerGrant", "shipId"],
  ["constructionPassengerVisit", "shipId"],
  ["shipInventoryGrant", "shipId"],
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
  "shipIssue",
  "shipPowerDevice",
  "shipDeviceSwitch",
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
] as const satisfies readonly (keyof Db)[];

/** Cold instance customization and placed cargo are retained only after target geometry qualification. */
export const UPGRADE_QUALIFIED_SHIP_TABLES = [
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

const UPGRADE_CLASSIFIED_TABLES = new Set<string>([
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
  if (
    source.id === "fed.l.bastion" &&
    source.revision === 4 &&
    target.id === source.id &&
    target.revision === 5 &&
    Object.keys(overrides).length
  ) {
    // The new wing door moves default cargo sockets to a different wall.
    // Preserve player placements in ship metres, including both crates of a stack.
    const before = prefabCargoSockets(source, 0, catalog, state.overrides);
    const after = prefabCargoSockets(target, 0, catalog);
    for (const [id, pose] of Object.entries(state.overrides)) {
      const old = before.find(
        (s) => s.sourceId === id && s.designId === "cargo.standard.medium",
      );
      const next = after.find((s) => s.sourceId === id && s.key === old?.key);
      if (!old || !next) continue;
      overrides[id] = {
        ...pose,
        dx: round(old.centreM[1] - next.centreM[1]),
        dy: round(next.centreM[0] - old.centreM[0]),
      };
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
  if (
    doc.id === "fed.l.bastion" &&
    (doc.revision === 5 || doc.revision === 6)
  ) {
    const crates = prefabShipObjects(doc, catalog, overrides).filter(
      (o) => o.kind === "furniture" && o.designId === "cargo.standard.medium",
    );
    const blockers = prefabDeckBlockers(doc, catalog, 0, overrides);
    for (const [id, pose] of Object.entries(overrides)) {
      const crate = crates.find((o) => o.sourceId === id);
      if (!crate || pose.deleted) throw Error("Missing deck crate");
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
  const sockets = prefabCargoSockets(doc, 0, catalog, overrides);
  const beds = prefabBedSeats(doc, catalog, overrides);
  for (const bed of beds)
    if (!qualifyPrefabBed(frame, bed))
      throw Error(`Furnishing blocks berth ${bed.placementId}`);
  const panels =
    shipLogicModel(doc, catalog)?.panels.filter((p) => p.side === "interior") ??
    [];
  const pilot = prefabFlightModel(doc, catalog).station;
  if (!pilot) throw Error("Furnishing target pilot station is missing");
  const pilotPose = prefabPilotPose(pilot);
  const pilotApproach = pilotPose.approach;
  if (
    !canApproachPilot(
      frame,
      pilotPose.position[0],
      pilotPose.position[1],
      pilotPose,
    )
  )
    throw Error("Furnishing blocks the pilot seat/approach sweep");
  const toShip = prefabToShipMetres(doc);
  const rooms = doc.rooms
    .filter(
      (r) =>
        r.deck === 0 && !["cargo_service", "utility_service"].includes(r.id),
    )
    .map((room) => {
      const points: Point[] = [];
      for (let x = room.rect[0] + 0.125; x < room.rect[2]; x += 0.25)
        for (let y = room.rect[1] + 0.125; y < room.rect[3]; y += 0.25)
          points.push(toShip([x, y]));
      return { id: room.id, points };
    });
  const points = [
    spawn,
    pilotApproach,
    ...panels.map((p) => p.front),
    ...beds.map((b) => [b.approachX, b.approachY] as Point),
    ...sockets.flatMap((s) => s.approachesM),
    ...rooms.flatMap((r) => r.points),
  ];
  const groups = deckRouteGroups(frame, points, 0.1);
  const group = groups[0];
  if (group < 0) throw Error("Furnishing target spawn has no supported route");
  const fixed = 1 + panels.length + beds.length;
  if (groups.slice(1, 1 + fixed).some((g) => g !== group))
    throw Error("Furnishing disconnects a berth or interior control");
  let offset = 1 + fixed;
  const approaches = new Map<string, Point>();
  for (const socket of sockets) {
    const found = socket.approachesM.find(
      (_, i) => groups[offset + i] === group,
    );
    offset += socket.approachesM.length;
    if (!found) throw Error(`Furnishing disconnects storage ${socket.key}`);
    approaches.set(socket.key, found);
  }
  for (const room of rooms) {
    if (!groups.slice(offset, offset + room.points.length).includes(group))
      throw Error(`Furnishing disconnects standing space in ${room.id}`);
    offset += room.points.length;
  }
  return approaches;
}

/** Plans the upgrade from current rows. Pure reads; throws only on malformed identity. */
export function planPrefabUpgrade(ctx: Context, args: UpgradePrefabShipArgs) {
  const refusals: string[] = [];
  const refuse = (reason: string) => refusals.push(reason);
  const S = args.shipId;
  const ship = ctx.db.ship.id.find(S);
  const instance = ctx.db.constructionInstance.id.find(S);
  const motion = shipMotionOf(ctx.db, S);
  const access = ctx.db.gameShipAccess.shipId.find(S);
  if (!ship || !instance || !motion || !access)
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
  const target =
    registered && effectivePrefabPin(registered, currentComponentCatalog(ctx));
  if (!source) {
    const custom =
      ctx.db.shipBuild?.id.find(shipBuildId(S, instance.revision))
        ?.blueprintSha256 === instance.blueprintSha256;
    refuse(
      custom
        ? `player-modified ship (design ${sourcePrefab.id} r${sourcePrefab.revision}): owner must review or apply the newer design at the Ship Hall`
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
  if (target.prefabId !== sourcePrefab.id)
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
  const template =
    target.catalogRevision === registered!.catalogRevision
      ? baseTemplate
      : trustedPrefabTemplateFor(
          baseTemplate.prefab,
          prefabComponentCatalogFor(target.catalogRevision),
        );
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
  const actor = ctx.db.character.id.find(access.characterId);
  if (!actor) fail("Access character not found");
  if (actor.owner.toHexString() !== ship.owner.toHexString())
    refuse("ship owner and access character owner differ");
  if (access.lifecycle !== "active") refuse("game-ship access is not active");
  if (actor.shipId !== S) refuse("the owner's character is not aboard");
  const aboard = [...ctx.db.character.by_ship.filter(S)].map((c) => c.id);
  if (aboard.some((id) => id !== actor.id))
    refuse("other characters are aboard");
  const visitors = rowsWhere(
    ctx.db,
    "constructionLocation",
    (r) => r.instanceId === S && r.characterId !== actor.id,
  );
  if (visitors.length) refuse("other characters are visiting the ship");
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
  const frame: DeckCollisionFrame = {
    ...pureFrame,
    shipId: S,
    deckId: deck.id,
  };
  const z = deck.elevation + PREFAB_STANDING_OFFSET_M;
  const targetOriginM = prefabOrigin(targetPrefab);
  const targetClearHeightM = effectiveDeckClearHeightM(deck.ceiling, true);
  const targetBounds = targetCargoGridBounds(targetPrefab, deck.elevation);
  const targetProtectedOpenings = constructionProtectedOpenings(
    { id: S, documentJson: template.snapshot.canonical },
    PREFAB_DECK_ID,
  );
  const allPlacedCargo = [...ctx.db.shipCargoContainer.by_ship.filter(S)].sort(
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

  let furnishingApproaches: Map<string, Point> | undefined;
  if (furnishingRow && !refusals.length) {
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
  for (const b of bindings) {
    boundRoots.set(b.containerId, b);
    // Rounds go along with their gun or magazine (`settleAmmoStores`), where that stays.
    const mountId = ammoStoreMount(b.placedObjectId);
    if (mountId) {
      const partOf = (doc: ShipPrefabDocumentV1) =>
        doc.mounts.find((m) => m.id === mountId)?.component;
      if (
        partOf(sourcePrefab) !== partOf(targetPrefab) &&
        rowsWhere(
          ctx.db,
          "inventoryItem",
          (r) => r.containerId === b.containerId,
        ).length
      )
        refuse(
          `${mountId} has rounds in it and is not in the target revision; take them out first`,
        );
      continue;
    }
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
    const to = targetSockets.get(key);
    if (!to || !sourceSockets.has(key)) {
      refuse(`storage socket ${key} has no equivalent in the target revision`);
      continue;
    }
    const nested = rowsWhere(
      ctx.db,
      "inventoryContainerScope",
      (r) => r.rootContainerId === b.containerId,
    );
    const found = furnishingRow
      ? furnishingApproaches?.get(key)
      : to.approachesM.find((p) => standable(p));
    if (!found) refuse(`storage socket ${key} has no standing approach`);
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
      socketKey: key,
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
  const groundDrops: {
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
    if (scope?.rootKind === "instance") {
      refuse(`container ${c.id} is bound to an unknown ship object`);
      continue;
    }
    const ground = [...ctx.db.storageBinding.iter()].find(
      (b) => b.containerId === c.id && b.placementId.startsWith("ground:"),
    );
    if (ground) {
      const from: Point = [c.localX, c.localY];
      const keep = standable(from);
      groundDrops.push({
        containerId: c.id,
        itemIds: [...ctx.db.inventoryItem.iter()]
          .filter((i) => i.containerId === c.id)
          .map((i) => i.id)
          .sort(),
        fromM: from,
        toM: keep ? from : [round(spawn[0]), round(spawn[1])],
        moved: !keep,
      });
      continue;
    }
    // Personal inventory (carried pockets, equipped bags) follows the character, not the deck.
    if (c.characterId === actor.id && (c.carried || c.parentItemId)) continue;
    if (scope?.rootKind === "character" && scope.rootCharacterId === actor.id)
      continue;
    refuse(`ship-held container ${c.id} has no known upgrade mapping`);
  }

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
    furnishings,
    furnishingBefore,
    furnishingAfter: archiveJson(
      furnishingRow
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
      owner: ship.owner.toHexString(),
      characterId: actor.id,
      characterName: actor.name,
      characterConnected: actor.connected,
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
        qualified: !furnishingRow || !!furnishingApproaches,
        preservedUnchanged: !furnishings.changed,
      },
      sockets,
      placedCargo,
      groundDrops,
      inventoryBefore: shipInventory(ctx, S),
      rebuiltRows: rebuilt,
      refusals,
    },
  };
}

/** Plans and (unless dryRun) commits the upgrade. Throws, rolling back, on any failed check. */
export function upgradePrefabShip(ctx: Context, args: UpgradePrefabShipArgs) {
  requireShipOperator(ctx);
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
  const plan = planPrefabUpgrade(ctx, args);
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
  if (plan.summary.furnishingState.present || args.fromDryRunOperationId) {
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
  const S = args.shipId;
  const { actor, deck, ship, motion, instance } = plan;
  const op = args.operationId;
  const sequence = { next: 0 };
  const mapBefore = archiveJson(mapRowCounts(ctx.db));
  const inventoryBefore = shipInventory(ctx, S);
  const flightIdentityBySource = new Map(
    [...ctx.db.constructionFlightFitting.by_ship.filter(S)].map((row) => [
      row.sourceDeviceId,
      row.id,
    ]),
  );
  const oldStation = ctx.db.station.shipId.find(S);
  if (oldStation) flightIdentityBySource.set("station", oldStation.id);

  // The kept tanks and batteries get their contents back before the small rows go.
  settleShip(ctx.db, S);
  dropCompactShown(ctx.db, S);
  settleShipMotion(ctx.db, S);
  // 1. Archive and delete the rebuilt ship rows (containers, items and bindings stay).
  for (const [table, column] of UPGRADE_REBUILT_SHIP_TABLES)
    for (const row of rowsWhere(ctx.db, table, (r) => r[column] === S)) {
      archiveRow(ctx.db, op, sequence, table, "deleted", row);
      (ctx.db[table] as unknown as { delete(row: Row): boolean }).delete(row);
    }
  for (const table of [
    "character",
    "constructionLocation",
    "worldAdmission",
    "input",
  ] as const) {
    const row =
      table === "character"
        ? ctx.db.character.id.find(actor.id)
        : (
            ctx.db[table] as unknown as {
              characterId: { find(id: string): Row | undefined };
            }
          ).characterId.find(actor.id);
    if (row) archiveRow(ctx.db, op, sequence, table, "updated", row);
  }

  // Audit the explicit, qualified cold-state migration under this same atomic
  // operation. Install and all subsequent socket/frame reads see the target state.
  const furnishingRow = ctx.db.shipFurnishingState.shipId.find(S);
  if (archiveJson(furnishingRow ?? null) !== plan.furnishingBefore)
    fail("Furnishing state changed during upgrade");
  if (furnishingRow && plan.furnishings.changed) {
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

  // 2. Trusted reinstall with the same ship and deck ids at the next instance revision.
  const revision = instance.revision + 1n;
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
  const newShip = ctx.db.ship.id.find(S)!;
  if (newShip.revision <= ship.revision)
    ctx.db.ship.id.update({ ...newShip, revision: ship.revision + 1n });

  // 3. Rebind storage containers to the equivalent sockets on the installed collision frame.
  const installedFrame = constructionCollision(ctx, next, deck.id);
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
      placedObjectId: s.placedObjectId,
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
        placedObjectId: s.placedObjectId,
        instanceRevision: revision,
        accessX: found[0],
        accessY: found[1],
        accessZ: z,
        lifecycle: "active",
        revision: scope.revision + 1n,
      });
    }
  }
  const placedCargoOnDeckAfter = plan.summary.placedCargo.length
    ? [...ctx.db.shipCargoContainer.by_ship.filter(S)].filter(
        (c) => c.deckId === deck.id,
      )
    : [];
  for (const pc of plan.summary.placedCargo) {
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
  for (const g of plan.summary.groundDrops) {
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
  markShipFlightDirty(ctx, S);

  if (
    archiveJson(ctx.db.shipFurnishingState.shipId.find(S) ?? null) !==
    plan.furnishingAfter
  )
    fail("Furnishing state changed during upgrade");

  // 4. Verify: same containers and items (ids, containers, grid positions), crew standing,
  // access active at the new revision, map state untouched.
  const after = shipInventory(ctx, S);
  if (archiveJson(after) !== archiveJson(inventoryBefore))
    fail("Ship inventory changed during the upgrade");
  const boarded = ctx.db.character.id.find(actor.id);
  const access = ctx.db.gameShipAccess.shipId.find(S);
  if (
    !boarded ||
    boarded.shipId !== S ||
    !canOccupyDeck(
      installedFrame,
      {
        shipId: S,
        deckId: deck.id,
        position: [boarded.localX, boarded.localY],
      },
      0.3,
    ) ||
    !access ||
    access.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    access.instanceRevision !== revision ||
    access.templateSha256 !== plan.target.blueprintSha256
  )
    fail("Upgraded ship did not board the owner with active access");
  if (archiveJson(mapRowCounts(ctx.db)) !== mapBefore)
    fail("Upgrade would change map state; aborted");
  settleAmmoStores(ctx, S);
  record({
    mode: kind,
    ...plan.summary,
    refusals: [],
    characterM: [boarded.localX, boarded.localY],
    archivedRows: sequence.next,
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

/** Ship containers, placed cargo, policies and items: identities, nesting, fluids and grid positions. */
function shipInventory(ctx: Context, shipId: string) {
  const containers = [...ctx.db.inventoryContainer.iter()]
    .filter((c) => c.shipId === shipId)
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
  const placedCargo = [...ctx.db.shipCargoContainer.by_ship.filter(shipId)]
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
  ]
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
