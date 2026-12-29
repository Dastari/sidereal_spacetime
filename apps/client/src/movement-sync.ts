import { isEditableTarget, type GameUIState } from "@sidereal/canvas-ui";
import { shipTankNeedL } from "@sidereal/canvas-ui/ship-refuel";
import { spareFuelL } from "@sidereal/content/ship-fuel";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { brakeStopDistanceM } from "@sidereal/sim/space-brake";
import type { CharacterRow, DbConnection, StationRow } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { HELM_REACH_M } from "@sidereal/sim/construction-pilot";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import type { stancesOf } from "./crew-stance";
import type { logicModelOfDocument } from "./eva";
import { airlockReadout } from "./airlock-readout";
import {
  routeLine,
  type ShipOrder,
  type createAutopilot,
  type createShipRoute,
} from "./autopilot";
import { activeCharacter } from "./character-roster";
import { crewmatesFromViews } from "./crewmates";
import { airlockNotice, logicButtonAction } from "./eva";
import type { createWorldSound } from "./game-audio-events";
import { crewWithMedkit } from "./medkit-use";
import { goalPlaces } from "./places";
import { prefabSeatPresentation } from "./seated-presentation";
import {
  readTargetId,
  targetAt,
  targetDetails,
  type Observer,
  type SystemPlaces,
} from "./space-targets";
import {
  airlockCycleNow,
  stationAirlockAction,
  type hatchesNow,
} from "./station-airlock";
import { stationWatchView, type StationSpot } from "./station-arena";
import { boardingAhead, type ShipInside } from "./station-boarding";
import {
  hangarStairsFoot,
  hatchesIntoStation,
  opensHangar,
} from "./station-docking";
import { stationRoomHere } from "./station-map-service";
import { seatOnStation } from "./station-seat";
import { brokenEquipment, stationWaysView } from "./station-ways";
import { hazardWarning, shieldNow, shieldOfDocument } from "./star-radiation";
import type { createCrewWork } from "./crew-work";
import { isShortWork, lockWorkOf } from "./crew-work";

/** Hard upper bound (ms) between the first swallowed fast-path change and a
 * full App run. Guarantees no derived state can stay stale longer than this. */
export const FULL_SYNC_BOUND_MS = 250;

/** Tables whose value-only ticks can feed scene, audio and helm motion
 * directly between full App runs (bounded by FULL_SYNC_BOUND_MS). Alarms,
 * vitals, air, power, tanks, shops, chat, trade and map discovery always
 * trigger a full App run immediately. */
export const MOVEMENT_FAST_TABLES: ReadonlySet<string> = new Set([
  "ownShips",
  "ownCharacters",
  "currentInteriorCrew",
  "visibleCrewPresentation",
  "visibleDrones",
  "visibleStationDoors",
  "visibleStationLifts",
  "visibleStationGates",
  "ownShipPropellant",
  "ownAfterburner",
  "ownAuthoredFlightActuators",
  "ownShipShields",
  "visibleShipExhaust",
  "nearbyFieldAsteroids",
]);

type ShipPose = {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  omega: number;
};

type WorldSoundArgs = Parameters<ReturnType<typeof createWorldSound>>[1];

export interface MovementSyncOptions {
  boundMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onFlush?: () => void;
}

export interface MovementSyncContext {
  eligible: boolean;
  connection: DbConnection | null;
  actor: CharacterRow | undefined;
  ownedShipId: string | undefined;
  ship:
    | {
        id: string;
        name: string;
        x: number;
        y: number;
        vx: number;
        vy: number;
        heading: number;
        omega: number;
        tick?: bigint;
        serverTick?: bigint;
      }
    | undefined;
  staticConstruction: boolean;
  deliverInterior: boolean;
  seated: boolean;
  sitting: boolean;
  crouched: boolean;
  combatEnabled: boolean;
  selectedObject: string | undefined;
  routeScope: string | undefined;
  shipOrder: ShipOrder | undefined;
  envelope: FlightEnvelope | undefined;
  transit: { speed: number; ending: string } | undefined;
  stationRows: ReturnType<
    DbConnection["db"]["visibleStations"]["iter"]
  > extends Iterable<infer T>
    ? readonly T[]
    : never;
  sharedSystemId: string | undefined;
  stationHere:
    | (ReturnType<
        DbConnection["db"]["visibleStations"]["iter"]
      > extends Iterable<infer T>
        ? T
        : never)
    | undefined;
  stationVisit:
    | (ReturnType<
        DbConnection["db"]["ownStationVisit"]["iter"]
      > extends Iterable<infer T>
        ? T
        : never)
    | undefined;
  stationRoom: string | undefined;
  stationWayLit: StationGuide | undefined;
  onStationWays: boolean;
  servicePanel: string;
  suitedForAirlock: boolean;
  hatches: ReturnType<typeof hatchesNow> | undefined;
  stationPromptKey: string;
  constructionVisit:
    | {
        characterId: string;
        instanceId: string;
        deckId: string;
        standingElevationM?: number;
      }
    | undefined;
  constructionDocumentJson: string | undefined;
  logicModel: ReturnType<typeof logicModelOfDocument>;
  logicShipId: string | undefined;
  logicRows: readonly (ReturnType<
    DbConnection["db"]["visibleShipLogic"]["iter"]
  > extends Iterable<infer T>
    ? T
    : never)[];
  helmStation: StationRow | undefined;
  helmHere: boolean;
  authoredFlightAdmitted: boolean;
  hasFires: boolean;
  hasTroubles: boolean;
  hasAbilityCues: boolean;
  hasBerthWay: boolean;
  boardingKey: string;
  lastInside: ShipInside | undefined;
  seenInside: ReadonlyMap<string, ShipInside>;
  job: { name?: string; x: number; y: number } | undefined;
  systemPlaces: SystemPlaces;
  knownSpaceHazards: ReturnType<typeof import("./star-radiation").knownHazards>;
  radiationNoticeKey: string;
  shipPromptKey: string;
  lastingWork: boolean;
  deckHere: string | undefined;
  prefabSeatSource: Parameters<typeof prefabSeatPresentation>[0];
  stances: ReturnType<typeof stancesOf>;
  works: ReadonlyMap<string, unknown>;
  loads: ReadonlyMap<string, unknown>;
  kneeling: ReadonlySet<string>;
  medkitUsers: ReadonlyMap<string, unknown>;
  autopilot: ReturnType<typeof createAutopilot>;
  routeOf: ReturnType<typeof createShipRoute>;
  handsBusy: ReturnType<typeof createCrewWork>;
  worldSound: ReturnType<typeof createWorldSound>;
  worldSoundOptions: WorldSoundArgs | undefined;
  live: {
    current: {
      actor: CharacterRow | undefined;
      ship: MovementSyncContext["ship"];
      evaShipPose: ShipPose | undefined;
      shipHeading: number;
      observer: Observer | undefined;
      uiState: GameUIState;
      tipsHere: () => unknown;
    };
  };
  stationSpot: { current: StationSpot | undefined };
  spotNow: { current: { here: StationSpot | undefined; ahead: unknown } };
  sceneState: { current: SceneState };
  updateView: (scene: SceneState) => void;
  updateGui: (ui: GameUIState) => void;
  baseTipsHere: () => unknown;
  isGuiBlocked: () => boolean;
}

interface ShipStructure {
  ownerHex: string;
  name: string;
  revision: bigint;
}

interface CharacterStructure {
  ownerHex: string;
  name: string;
  shipId: string;
  connected: boolean;
}

interface CrewStructure {
  name: string;
  shipId: string;
  deckId: string;
  visitId: string;
  locationRevision: string;
  connected: boolean;
  dead: boolean;
  operatorPoseState: string;
  operatorSnapshot: string | undefined;
}

interface DroneStructure {
  droneType: string;
  level: number;
  deck: number;
  ducked: boolean;
  intent: string;
  intentUntil: number;
  health: number;
  maxHealth: number;
  guard: number;
  maxGuard: number;
  shotSequence: number;
  raysJson: string;
  hitSequence: number;
  paint: string;
  signal: string;
  notice: string;
}

function stableKey(value: unknown): string {
  return value ? JSON.stringify(value) : "";
}

function tipOfferKey(
  offer:
    | {
        id?: string;
        label?: string;
        distanceM: number;
        reachM: number;
        refusal?: string;
        run?: unknown;
      }
    | undefined,
) {
  if (!offer) return null;
  return {
    id: offer.id ?? null,
    label: offer.label ?? null,
    inReach: offer.distanceM <= offer.reachM,
    refusal: offer.refusal ?? null,
    run: offer.run ?? null,
  };
}

/** Captures every station-side prompt, lift, staff, hangar, door, call-button
 * and airlock UI edge so any change under E or docking falls back to a full
 * App run immediately. */
export function stationPromptKey(
  ways: ReturnType<typeof stationWaysView>,
  airlock: ReturnType<typeof stationAirlockAction>,
): string {
  const near = (ways?.near ?? []).map(({ sort, id }) => {
    const baseId = id.replace(/~b$/, "");
    const offer = sort === "link" ? ways?.call(baseId) : ways?.door(baseId);
    return { sort, id, offer: tipOfferKey(offer) };
  });
  const liftIds = new Set<string>();
  for (const row of ways?.scene?.lifts ?? []) liftIds.add(row.liftId);
  const doorIds = new Set<string>();
  for (const row of ways?.scene?.doors ?? []) {
    doorIds.add(row.wayId.replace(/~b$/, ""));
  }
  if (airlock?.hatchId) doorIds.add(airlock.hatchId.replace(/~b$/, ""));
  const calls = [...liftIds]
    .sort()
    .map((id) => [id, tipOfferKey(ways?.call(id))]);
  const doors = [...doorIds]
    .sort()
    .map((id) => [id, tipOfferKey(ways?.door(id))]);
  return JSON.stringify({
    lift: ways?.lift ?? null,
    staff: ways?.staff ?? null,
    hangarPad: ways?.hangarLock?.padId ?? null,
    notice: ways?.notice ?? null,
    airlock: airlock ?? null,
    near,
    calls,
    doors,
  });
}

/** Captures every ship-side prompt, airlock notice/readout and helm-reach edge
 * so any change under E or airlock falls back to a full App run immediately. */
export function shipPromptKey(
  notice: ReturnType<typeof airlockNotice>,
  button: ReturnType<typeof logicButtonAction>,
  airlock: ReturnType<typeof airlockReadout>,
  nextView: SceneState["nextView"],
): string {
  return JSON.stringify({
    notice: notice ?? null,
    button: button ?? null,
    airlock: airlock ?? null,
    nextView: nextView ?? null,
  });
}

function snapshotShips(db: DbConnection["db"]): Map<string, ShipStructure> {
  const map = new Map<string, ShipStructure>();
  for (const row of db.ownShips.iter()) {
    map.set(row.id, {
      ownerHex: row.owner.toHexString(),
      name: row.name,
      revision: row.revision,
    });
  }
  return map;
}

function shipsMotionOnly(
  db: DbConnection["db"],
  prev: Map<string, ShipStructure>,
): boolean {
  let count = 0;
  for (const row of db.ownShips.iter()) {
    count++;
    const old = prev.get(row.id);
    if (
      !old ||
      old.ownerHex !== row.owner.toHexString() ||
      old.name !== row.name ||
      old.revision !== row.revision
    )
      return false;
  }
  return count === prev.size;
}

function snapshotCharacters(
  db: DbConnection["db"],
): Map<string, CharacterStructure> {
  const map = new Map<string, CharacterStructure>();
  for (const row of db.ownCharacters.iter()) {
    map.set(row.id, {
      ownerHex: row.owner.toHexString(),
      name: row.name,
      shipId: row.shipId,
      connected: row.connected,
    });
  }
  return map;
}

function charactersMotionOnly(
  db: DbConnection["db"],
  prev: Map<string, CharacterStructure>,
): boolean {
  let count = 0;
  for (const row of db.ownCharacters.iter()) {
    count++;
    const old = prev.get(row.id);
    if (
      !old ||
      old.ownerHex !== row.owner.toHexString() ||
      old.name !== row.name ||
      old.shipId !== row.shipId ||
      old.connected !== row.connected
    )
      return false;
  }
  return count === prev.size;
}

function snapshotCrew(db: DbConnection["db"]): Map<string, CrewStructure> {
  const map = new Map<string, CrewStructure>();
  for (const row of db.currentInteriorCrew.iter()) {
    map.set(row.characterId, {
      name: row.name,
      shipId: row.shipId,
      deckId: row.deckId,
      visitId: row.visitId,
      locationRevision: String(row.locationRevision),
      connected: row.connected,
      dead: row.dead,
      operatorPoseState: row.operatorPoseState,
      operatorSnapshot: row.operatorSnapshot,
    });
  }
  return map;
}

function crewMotionOnly(
  db: DbConnection["db"],
  prev: Map<string, CrewStructure>,
): boolean {
  let count = 0;
  for (const row of db.currentInteriorCrew.iter()) {
    count++;
    const old = prev.get(row.characterId);
    if (
      !old ||
      old.name !== row.name ||
      old.shipId !== row.shipId ||
      old.deckId !== row.deckId ||
      old.visitId !== row.visitId ||
      old.locationRevision !== String(row.locationRevision) ||
      old.connected !== row.connected ||
      old.dead !== row.dead ||
      old.operatorPoseState !== row.operatorPoseState ||
      old.operatorSnapshot !== row.operatorSnapshot
    )
      return false;
  }
  return count === prev.size;
}

function snapshotDrones(db: DbConnection["db"]): Map<string, DroneStructure> {
  const map = new Map<string, DroneStructure>();
  for (const row of db.visibleDrones.iter()) {
    map.set(row.id, {
      droneType: row.droneType,
      level: row.level,
      deck: row.deck,
      ducked: row.ducked,
      intent: row.intent,
      intentUntil: Number(row.intentUntil),
      health: row.health,
      maxHealth: row.maxHealth,
      guard: row.guard,
      maxGuard: row.maxGuard,
      shotSequence: Number(row.shotSequence),
      raysJson: row.raysJson,
      hitSequence: Number(row.hitSequence),
      paint: row.paint,
      signal: row.signal,
      notice: row.notice,
    });
  }
  return map;
}

function dronesMotionOnly(
  db: DbConnection["db"],
  prev: Map<string, DroneStructure>,
  allowQuietMembershipChange: boolean,
): boolean {
  let count = 0;
  for (const row of db.visibleDrones.iter()) {
    count++;
    const old = prev.get(row.id);
    if (!old) {
      if (
        !allowQuietMembershipChange ||
        row.notice !== "" ||
        row.signal !== "" ||
        Number(row.shotSequence) !== 0
      )
        return false;
      continue;
    }
    if (
      old.droneType !== row.droneType ||
      old.level !== row.level ||
      old.deck !== row.deck ||
      old.ducked !== row.ducked ||
      old.intent !== row.intent ||
      old.intentUntil !== Number(row.intentUntil) ||
      old.health !== row.health ||
      old.maxHealth !== row.maxHealth ||
      old.guard !== row.guard ||
      old.maxGuard !== row.maxGuard ||
      old.shotSequence !== Number(row.shotSequence) ||
      old.raysJson !== row.raysJson ||
      old.hitSequence !== Number(row.hitSequence) ||
      old.paint !== row.paint ||
      old.signal !== row.signal ||
      old.notice !== row.notice
    )
      return false;
  }
  if (count !== prev.size) {
    if (!allowQuietMembershipChange) return false;
    const present = new Set<string>();
    for (const row of db.visibleDrones.iter()) present.add(row.id);
    for (const [id, old] of prev) {
      if (!present.has(id) && (old.notice !== "" || old.signal !== ""))
        return false;
    }
  }
  return true;
}

function hasAnyRow(table: { iter(): Iterable<unknown> } | undefined): boolean {
  if (!table) return false;
  for (const _ of table.iter()) return true;
  return false;
}

/** Attachments whose scene geometry depends on the ship's live pose (docking
 * links, tethers, EVA bodies, mining/tractor beams, active salvage drones and
 * pulled salvage containers). When present, ship motion runs full App. */
function hasSpatialAttachments(
  db: DbConnection["db"],
  shipId: string,
): boolean {
  if (
    hasAnyRow(db.visibleShipDockingLinks) ||
    hasAnyRow(db.ownShipDockingLinks) ||
    hasAnyRow(db.visibleEvaTetherLinks) ||
    hasAnyRow(db.ownEvaTetherLinks) ||
    hasAnyRow(db.visibleEvaBodies) ||
    hasAnyRow(db.visibleMiningBeams) ||
    hasAnyRow(db.ownTractorBeamLinks) ||
    hasAnyRow(db.visibleTractorBeamLinks)
  )
    return true;
  if (db.visibleShipSalvageDrones) {
    for (const row of db.visibleShipSalvageDrones.iter()) {
      if (row.shipId === shipId) return true;
    }
  }
  if (db.visibleSalvageContainers) {
    for (const row of db.visibleSalvageContainers.iter()) {
      if (row.pulledBy === shipId) return true;
    }
  }
  return false;
}

/** Delivers movement-only row ticks straight to scene, audio and helm between
 * full App runs, with a hard upper bound (FULL_SYNC_BOUND_MS) so no derived
 * value in App can ever stay stale longer than 250 ms. */
export function createMovementSync(
  onBoundDue?: () => void,
  options?: MovementSyncOptions,
) {
  const boundMs = options?.boundMs ?? FULL_SYNC_BOUND_MS;
  const now = options?.now ?? (() => Date.now());
  const setTimer =
    options?.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimer =
    options?.clearTimer ??
    ((handle) =>
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const onFlush = options?.onFlush;

  let armed = false;
  let changed = 0;
  let captured = 0;
  let oldestPendingAt: number | undefined;
  let boundTimer: unknown = undefined;
  let rendering = false;
  let renderResetQueued = false;
  let effectDepth = 0;
  let microtaskQueued = false;
  let ctx: MovementSyncContext | undefined;
  let shipsSnap = new Map<string, ShipStructure>();
  let charsSnap = new Map<string, CharacterStructure>();
  let crewSnap = new Map<string, CrewStructure>();
  let dronesSnap = new Map<string, DroneStructure>();

  function cancelBound() {
    if (boundTimer !== undefined) {
      clearTimer(boundTimer);
      boundTimer = undefined;
    }
  }

  function armBound() {
    if (changed <= captured) {
      cancelBound();
      oldestPendingAt = undefined;
      return;
    }
    if (oldestPendingAt === undefined) oldestPendingAt = now();
    if (boundTimer !== undefined || !onBoundDue) return;
    const remaining = Math.max(0, boundMs - (now() - oldestPendingAt));
    boundTimer = setTimer(() => {
      boundTimer = undefined;
      armed = false;
      onBoundDue();
    }, remaining);
  }

  function clearSnapshots() {
    shipsSnap = new Map();
    charsSnap = new Map();
    crewSnap = new Map();
    dronesSnap = new Map();
  }

  /** Called at the start of App render to read the swallowed-change counter
   * alongside the data App renders from and mark the render lifecycle active. */
  function beginRender(): number {
    rendering = true;
    if (!renderResetQueued) {
      renderResetQueued = true;
      queueMicrotask(() => {
        renderResetQueued = false;
        rendering = false;
      });
    }
    return changed;
  }

  function endRender() {
    rendering = false;
  }

  function enterEffect() {
    effectDepth++;
  }

  function leaveEffect() {
    if (effectDepth > 0) effectDepth--;
  }

  function inLifecycle() {
    return rendering || effectDepth > 0;
  }

  /** Stops future fast-path ticks without clearing any pending bound. */
  function disarm() {
    armed = false;
  }

  /** Early-return states (paused, practice): fast path is off so nothing is
   * swallowed and nothing stays pending; leaving runs a full update. */
  function suspend() {
    armed = false;
    captured = changed;
    oldestPendingAt = undefined;
    cancelBound();
    clearSnapshots();
  }

  /** Pulls waiting swallowed changes forward immediately (e.g. before player
   * input or when a hidden tab becomes visible). Never calls flushSync inside a
   * React render or effect: schedules a microtask update instead. */
  function flush(): boolean {
    if (changed <= captured) return false;
    armed = false;
    if (inLifecycle()) {
      armBound();
      if (!microtaskQueued && onBoundDue) {
        microtaskQueued = true;
        queueMicrotask(() => {
          microtaskQueued = false;
          if (changed > captured) onBoundDue();
        });
      }
      return true;
    }
    cancelBound();
    try {
      (onFlush ?? onBoundDue)?.();
    } finally {
      if (changed > captured) armBound();
    }
    return true;
  }

  function dispose() {
    armed = false;
    captured = changed;
    oldestPendingAt = undefined;
    cancelBound();
    ctx = undefined;
    clearSnapshots();
  }

  /** Records that the main layout effect took in all changes up to `token`
   * (read at render start). Clears the bound only when `token === changed`;
   * an older render committing after a newer swallowed change keeps the timer
   * armed and immediately requests a full update. */
  function capture(next: MovementSyncContext, token = changed) {
    captured = Math.max(captured, Math.min(token, changed));
    if (captured < changed) {
      armed = false;
      armBound();
      onBoundDue?.();
      return;
    }
    oldestPendingAt = undefined;
    cancelBound();
    ctx = next;
    if (!next.eligible || !next.connection?.isActive) {
      armed = false;
      clearSnapshots();
      return;
    }
    const { db } = next.connection;
    shipsSnap = snapshotShips(db);
    charsSnap = snapshotCharacters(db);
    crewSnap = snapshotCrew(db);
    dronesSnap = snapshotDrones(db);
    armed = true;
  }

  function tryHandleInner(tables: ReadonlySet<string>): boolean {
    if (!armed || !ctx || !ctx.eligible) return false;
    const c = ctx.connection;
    if (!c?.isActive) return false;
    for (const table of tables) {
      if (!MOVEMENT_FAST_TABLES.has(table)) return false;
    }

    const { db } = c;
    const shipChanged = tables.has("ownShips");
    const charChanged = tables.has("ownCharacters");
    const crewChanged =
      tables.has("currentInteriorCrew") ||
      tables.has("visibleCrewPresentation");
    const droneChanged = tables.has("visibleDrones");
    const stationWaysTableChanged =
      tables.has("visibleStationDoors") ||
      tables.has("visibleStationLifts") ||
      tables.has("visibleStationGates");
    const propChanged = tables.has("ownShipPropellant");
    const burnerChanged = tables.has("ownAfterburner");
    const actuatorChanged = tables.has("ownAuthoredFlightActuators");
    const shieldChanged = tables.has("ownShipShields");

    const onStation = Boolean(ctx.stationHere && ctx.stationVisit);
    if (shipChanged && onStation) return false;
    if (shipChanged && !shipsMotionOnly(db, shipsSnap)) return false;
    if (charChanged && !charactersMotionOnly(db, charsSnap)) return false;
    if (
      tables.has("currentInteriorCrew") &&
      !onStation &&
      !crewMotionOnly(db, crewSnap)
    )
      return false;
    if (tables.has("visibleCrewPresentation") && !onStation) return false;
    if (droneChanged && !dronesMotionOnly(db, dronesSnap, onStation))
      return false;
    if (stationWaysTableChanged && !onStation) return false;

    const prevActor = ctx.live.current.actor ?? ctx.actor;
    if (!prevActor || !prevActor.connected) return false;

    let nextActor = prevActor;
    let actorMoved = false;
    let actorSprintChanged = false;
    if (charChanged) {
      const candidate = activeCharacter(db) as CharacterRow | undefined;
      if (!candidate || candidate.id !== prevActor.id || !candidate.connected)
        return false;
      actorMoved =
        candidate.localX !== prevActor.localX ||
        candidate.localY !== prevActor.localY;
      actorSprintChanged = candidate.sprinting !== prevActor.sprinting;
      nextActor = candidate;
    }

    const selectedTarget = readTargetId(ctx.selectedObject);
    if (
      (shipChanged ||
        actorMoved ||
        actorSprintChanged ||
        crewChanged ||
        droneChanged ||
        stationWaysTableChanged ||
        actuatorChanged) &&
      ctx.selectedObject &&
      !selectedTarget
    )
      return false;

    if ((actorMoved || actorSprintChanged) && (ctx.seated || ctx.sitting))
      return false;

    if ((actorMoved || crewChanged) && ctx.hasAbilityCues) return false;

    let nextShip = ctx.live.current.ship ?? ctx.ship;
    let nextPose = ctx.live.current.evaShipPose;
    let nextObserver = ctx.live.current.observer;
    let ownShipMoved = false;
    let nextUi: GameUIState = ctx.live.current.uiState;
    let nextScene: SceneState = ctx.sceneState.current;
    let nextSoundOpts: WorldSoundArgs | undefined = ctx.worldSoundOptions;
    let nextSpot: StationSpot | undefined;
    let nextSpotWithFoot: StationSpot | undefined;
    let sceneDirty = false;
    let guiDirty = false;
    let soundDirty = false;
    let tipsDirty = false;

    // 1. Own ship motion (positions for scene/audio; speed, target distance & route on helm)
    if (shipChanged && !ctx.stationHere) {
      const owned = db.ownShips.id.find(nextActor.shipId);
      if (Boolean(owned) !== Boolean(ctx.ownedShipId)) return false;
      if (owned) {
        if (ctx.hasBerthWay) return false;
        if (hasSpatialAttachments(db, owned.id)) return false;
        const boarding = boardingAhead(db, ctx.lastInside, ctx.seenInside);
        if ((boarding?.key ?? "") !== ctx.boardingKey) return false;

        ownShipMoved = true;
        nextShip = owned;
        nextPose = {
          id: owned.id,
          x: owned.x,
          y: owned.y,
          vx: owned.vx,
          vy: owned.vy,
          heading: owned.heading,
          omega: Number(owned.omega) || 0,
        };
        if (nextObserver) {
          nextObserver = {
            ...nextObserver,
            x: owned.x,
            y: owned.y,
            vx: owned.vx,
            vy: owned.vy,
            heading: owned.heading,
          };
        }

        // Space target validity & live distance card
        let nextObjectDetails = nextUi.objectDetails;
        if (selectedTarget && ctx.selectedObject && nextObserver) {
          const inSpace = !!targetAt(
            db,
            ctx.selectedObject,
            nextObserver,
            ctx.systemPlaces,
          );
          if (
            !inSpace &&
            !(
              selectedTarget.kind === "salvage" &&
              !!db.visibleSalvageContainers.id.find(selectedTarget.id)
            )
          )
            return false;
          if (inSpace) {
            nextObjectDetails = targetDetails(
              c,
              ctx.selectedObject,
              nextObserver,
              ctx.systemPlaces,
            );
          }
        }

        // Autopilot follow — bail out to full App on stage/active/waypoint transition.
        const ap = ctx.autopilot;
        const prevActive = ap.active;
        const prevStage = ap.stage;
        const prevGaveUp = ap.gaveUp;
        const prevWpX = ap.waypoint?.x;
        const prevWpY = ap.waypoint?.y;
        const prevWpScope = ap.waypoint?.scope;
        ap.follow(ctx.routeScope ?? "", ctx.shipOrder, nextPose);
        if (
          ap.active !== prevActive ||
          ap.stage !== prevStage ||
          ap.gaveUp !== prevGaveUp ||
          ap.waypoint?.x !== prevWpX ||
          ap.waypoint?.y !== prevWpY ||
          ap.waypoint?.scope !== prevWpScope
        )
          return false;

        const shipRoute =
          ctx.shipOrder?.active && nextPose
            ? ctx.routeOf(
                ctx.shipOrder,
                nextPose,
                [
                  ...goalPlaces(
                    {
                      stations: ctx.stationRows,
                      gates: db.visibleTransitGates.iter(),
                      owned: db.visibleOwnStations.iter(),
                    },
                    ctx.sharedSystemId ?? "",
                  ),
                  ...(ctx.job?.name
                    ? [ctx.job as { name: string; x: number; y: number }]
                    : []),
                ],
                ctx.envelope,
                !!ctx.transit,
              )
            : undefined;
        const autopilotText = shipRoute ? routeLine(shipRoute) : ap.gaveUp;
        const nextSpeed =
          ctx.transit?.speed ??
          (ctx.staticConstruction ? 0 : Math.hypot(owned.vx, owned.vy));
        const nextHeadingDeg =
          ((((owned.heading * 180) / Math.PI) % 360) + 360) % 360;

        const nextBrake =
          nextUi.shipHud?.brake && ctx.envelope
            ? {
                ...nextUi.shipHud.brake,
                stopM: brakeStopDistanceM(
                  owned,
                  ctx.envelope,
                  nextUi.shipHud.brake.mode,
                  PREFAB_FLIGHT_PROFILE,
                ),
              }
            : nextUi.shipHud?.brake;
        nextUi = {
          ...nextUi,
          speed: nextSpeed,
          heading: nextHeadingDeg,
          x: owned.x,
          y: owned.y,
          autopilot: autopilotText,
          objectDetails: nextObjectDetails,
          shipHud: nextUi.shipHud
            ? {
                ...nextUi.shipHud,
                autopilot: autopilotText,
                route: shipRoute,
                brake: nextBrake,
              }
            : undefined,
        };
        guiDirty = true;

        nextScene = {
          ...nextScene,
          flightStamp:
            !ctx.staticConstruction && ctx.routeScope
              ? { scope: ctx.routeScope, tick: owned.tick }
              : undefined,
          omega: ctx.staticConstruction ? 0 : owned.omega,
          vx: ctx.staticConstruction ? 0 : owned.vx,
          vy: ctx.staticConstruction ? 0 : owned.vy,
          heading: ctx.staticConstruction ? 0 : owned.heading,
          x: ctx.staticConstruction ? 0 : owned.x,
          y: ctx.staticConstruction ? 0 : owned.y,
        };
        sceneDirty = true;
        soundDirty = true;
        if (ctx.seated) tipsDirty = true;
      }
    }

    // 2. Shields & radiation hazard edge check
    if (
      (shieldChanged || ownShipMoved) &&
      !ctx.stationHere &&
      nextShip &&
      nextShip.id === nextActor.shipId
    ) {
      const nextShields = [...db.ownShipShields.iter()].filter(
        (row) => row.shipId === nextActor.shipId,
      );
      const radRow = [...db.ownShipRadiation.iter()].find(
        (row) => row.shipId === nextActor.shipId,
      );
      const nextRad = hazardWarning(
        radRow,
        ctx.knownSpaceHazards,
        nextShip,
        shieldNow(
          nextShields,
          ctx.constructionDocumentJson
            ? shieldOfDocument(ctx.constructionDocumentJson)
            : undefined,
        ),
      );
      if (stableKey(nextRad?.notice) !== ctx.radiationNoticeKey) return false;
      if (nextSoundOpts) {
        let shieldRatio = nextSoundOpts.shield;
        if (shieldChanged) {
          const cap = nextShields.reduce((s, b) => s + b.capacityHp, 0);
          shieldRatio = cap
            ? nextShields.reduce(
                (s, b) => s + (b.powered ? b.chargeHp : 0),
                0,
              ) / cap
            : undefined;
        }
        nextSoundOpts = {
          ...nextSoundOpts,
          radiation: nextRad,
          shield: shieldRatio,
        };
        soundDirty = true;
      }
      if (shieldChanged) {
        nextUi = {
          ...nextUi,
          shipHud: nextUi.shipHud
            ? { ...nextUi.shipHud, shields: nextShields }
            : undefined,
        };
        guiDirty = true;
        if (nextScene.shipSystems) {
          nextScene = {
            ...nextScene,
            shipSystems: { ...nextScene.shipSystems, shields: nextShields },
          };
          sceneDirty = true;
        }
      }
    }

    // 3. Ship propellant (helm fuel bar; deletion, empty, full<->non-full and
    // spare-fuel edges run full App immediately so refuel shortcuts stay current)
    if (propChanged && nextActor.shipId) {
      const nextProp =
        db.ownShipPropellant.shipId.find(nextActor.shipId) ?? undefined;
      const prevHudProp = nextUi.shipHud?.propellant;
      const prevFuel = nextUi.inventory?.shipFuel;
      const prevProp = prevHudProp ?? prevFuel;
      if (
        !nextProp ||
        (nextUi.shipHud && !prevHudProp) ||
        (!nextUi.shipHud && !prevFuel?.hasTank)
      )
        return false;
      if ((nextProp.remainingL ?? 1) <= 0 !== (prevProp?.remainingL ?? 1) <= 0)
        return false;
      const refuelCanShow = !ctx.seated || Boolean(prevFuel);
      if (refuelCanShow && prevProp) {
        const tankSpec = {
          hasTank: prevFuel?.hasTank ?? true,
          tankDestroyed: prevFuel?.tankDestroyed ?? false,
        };
        const prevFull =
          shipTankNeedL({
            ...tankSpec,
            capacityL: prevProp.capacityL,
            remainingL: prevProp.remainingL,
          }) <= 1e-6;
        const nextFull =
          shipTankNeedL({
            ...tankSpec,
            capacityL: nextProp.capacityL,
            remainingL: nextProp.remainingL,
          }) <= 1e-6;
        if (prevFull !== nextFull) return false;
        const prevSpare =
          spareFuelL(prevProp.capacityL, prevProp.remainingL) > 1e-6;
        const nextSpare =
          spareFuelL(nextProp.capacityL, nextProp.remainingL) > 1e-6;
        if (prevSpare !== nextSpare) return false;
      }
      if (nextUi.shipHud) {
        nextUi = {
          ...nextUi,
          shipHud: { ...nextUi.shipHud, propellant: nextProp },
        };
        guiDirty = true;
      }
    }

    // 4. Ship afterburner (helm heat bar; active/locked toggle falls back immediately)
    if (burnerChanged && nextUi.shipHud && nextShip) {
      const nextBurner = [...db.ownAfterburner.iter()].find(
        (r) => r.shipId === nextShip!.id,
      );
      const prevBurner = nextUi.shipHud.afterburner;
      if (
        Boolean(nextBurner) !== Boolean(prevBurner) ||
        nextBurner?.active !== prevBurner?.active ||
        nextBurner?.locked !== prevBurner?.locked ||
        nextBurner?.brakeMode !== prevBurner?.brakeMode
      )
        return false;
      nextUi = {
        ...nextUi,
        shipHud: { ...nextUi.shipHud, afterburner: nextBurner },
      };
      guiDirty = true;
    }

    // 5. Ship flight actuators (thruster plumes & flight audio)
    if (
      actuatorChanged &&
      nextShip &&
      ctx.authoredFlightAdmitted &&
      !ctx.stationHere
    ) {
      const nextActuators = [...db.ownAuthoredFlightActuators.iter()].filter(
        (a) => a.shipId === nextShip!.id,
      );
      nextScene = { ...nextScene, flightActuators: nextActuators };
      sceneDirty = true;
      soundDirty = true;
    }

    // 6. Own character walk / sprint & station doors/lifts/gates (pure checks first!)
    if (actorMoved || actorSprintChanged || stationWaysTableChanged) {
      if (actorMoved || actorSprintChanged) {
        const boarding = boardingAhead(db, ctx.lastInside, ctx.seenInside);
        if ((boarding?.key ?? "") !== ctx.boardingKey) return false;
      }

      if (ctx.stationHere && ctx.stationVisit) {
        const stationHereNow = ctx.stationHere;
        const stationVisitNow = ctx.stationVisit;
        const spot: StationSpot = {
          station: stationHereNow,
          deck: stationVisitNow.deck,
          x: nextActor.localX,
          y: nextActor.localY,
        };
        const nextRoom = stationRoomHere(spot);
        if (nextRoom !== ctx.stationRoom) return false;

        const nextWays = stationWaysView({
          characterId: nextActor.id,
          station: stationHereNow,
          visit: stationVisitNow,
          at: { x: nextActor.localX, y: nextActor.localY },
          doors: db.visibleStationDoors.iter(),
          lifts: db.visibleStationLifts.iter(),
          gates: db.visibleStationGates.iter(),
          staff: [...db.ownStationRole.iter()].some(
            (row) =>
              row.stationId === stationHereNow.stationId &&
              row.role === "staff",
          ),
          hangar: opensHangar(db, stationHereNow.stationId),
          sections: db.visibleStationSections.iter(),
          batteries: db.visibleStationBatteries.iter(),
          machines: db.visibleStationMachines.iter(),
          brokenEquipment: brokenEquipment(db, stationHereNow.stationId),
          cranes: db.visibleStationCranes.iter(),
          way: ctx.stationWayLit,
        });
        const nextAirlock =
          ctx.onStationWays && ctx.hatches
            ? stationAirlockAction({
                stations: ctx.stationRows,
                hatches: ctx.hatches,
                here: spot,
                body: undefined,
                suited: ctx.suitedForAirlock,
              })
            : undefined;
        // Any prompt/lift/staff/hangar/notice/airlock change under E runs full App at once.
        if (stationPromptKey(nextWays, nextAirlock) !== ctx.stationPromptKey)
          return false;

        let ownWork = nextScene.work;
        if (actorMoved || actorSprintChanged) {
          ownWork = ctx.handsBusy.read(
            ctx.deckHere
              ? { x: nextActor.localX, y: nextActor.localY }
              : undefined,
            !!ctx.servicePanel || ctx.isGuiBlocked(),
            lockWorkOf([...db.ownLockPanel.iter()][0]),
            ctx.works.get(nextActor.id) as Parameters<
              ReturnType<typeof createCrewWork>["read"]
            >[3],
          );
          if ((!!ownWork && !isShortWork(ownWork.kind)) !== ctx.lastingWork)
            return false;
        }

        nextSpot = spot;
        nextSpotWithFoot = {
          ...spot,
          foot: hangarStairsFoot(db, {
            x: nextActor.localX,
            y: nextActor.localY,
          }),
        };
        nextScene = {
          ...nextScene,
          localX: nextActor.localX,
          localY: nextActor.localY,
          sprinting: nextActor.sprinting,
          work: ownWork,
          stationWays: ctx.deliverInterior ? nextWays?.scene : undefined,
          airlockCycle: ctx.hatches
            ? airlockCycleNow({
                stations: ctx.stationRows,
                hatches: ctx.hatches,
                here: spot,
                body: undefined,
              })
            : null,
          watch:
            ctx.deliverInterior && actorSprintChanged
              ? stationWatchView(db, {
                  sprinting: nextActor.sprinting,
                  armed: ctx.combatEnabled,
                  crouched: ctx.crouched,
                })
              : nextScene.watch,
        };
        sceneDirty = true;
        soundDirty = true;
        tipsDirty = true;
      } else if (ctx.constructionVisit) {
        if (ctx.hasFires || ctx.hasTroubles) return false;
        const aboardPoint = [nextActor.localX, nextActor.localY] as const;
        const nextAirlockNotice = airlockNotice(
          ctx.logicRows,
          ctx.logicShipId,
          ctx.logicModel,
          aboardPoint,
        );
        const nextButton = logicButtonAction({
          shipId: ctx.logicShipId,
          logic: ctx.logicModel,
          aboard: aboardPoint,
          rows: ctx.logicRows,
        });
        const nextAirlock = airlockReadout({
          visit: ctx.constructionVisit,
          actor: nextActor,
          body: undefined,
          action: nextButton,
          logic: ctx.logicModel,
          rows: ctx.logicRows,
          atmosphere: db.ownShipAtmosphere.iter(),
          intoStation: hatchesIntoStation(db, nextActor.shipId),
          native: db.ownNativeAirlocks.iter(),
        });
        const nextView =
          nextAirlock || nextButton?.airlock
            ? "eva"
            : ctx.helmHere &&
                ctx.helmStation &&
                Math.hypot(
                  nextActor.localX - ctx.helmStation.localX,
                  nextActor.localY - ctx.helmStation.localY,
                ) <= HELM_REACH_M
              ? "helm"
              : undefined;
        // Any button/airlock/helm prompt change under E runs full App at once.
        if (
          shipPromptKey(
            nextAirlockNotice,
            nextButton,
            nextAirlock,
            nextView,
          ) !== ctx.shipPromptKey
        )
          return false;

        let ownWork = nextScene.work;
        if (actorMoved || actorSprintChanged) {
          ownWork = ctx.handsBusy.read(
            ctx.deckHere
              ? { x: nextActor.localX, y: nextActor.localY }
              : undefined,
            !!ctx.servicePanel || ctx.isGuiBlocked(),
            lockWorkOf([...db.ownLockPanel.iter()][0]),
            ctx.works.get(nextActor.id) as Parameters<
              ReturnType<typeof createCrewWork>["read"]
            >[3],
          );
          if ((!!ownWork && !isShortWork(ownWork.kind)) !== ctx.lastingWork)
            return false;
        }

        nextScene = {
          ...nextScene,
          localX: nextActor.localX,
          localY: nextActor.localY,
          sprinting: nextActor.sprinting,
          work: ownWork,
          nextView,
        };
        sceneDirty = true;
        soundDirty = true;
        tipsDirty = true;
      } else {
        return false;
      }
    }

    // 7. Other interior crew movement (same crewmatesFromViews / seat / medkit helpers)
    if (crewChanged) {
      if (!ctx.stationHere && ctx.stationRows.length) {
        nextScene = {
          ...nextScene,
          stationPeople: crewmatesFromViews(
            [...db.currentInteriorCrew.iter()].filter(
              (row) => row.shipId !== nextActor.shipId,
            ),
            db.visibleCrewPresentation.iter(),
            nextActor.id,
          ).map(({ shipId, ...mate }) => {
            const seat = mate.seated
              ? seatOnStation(
                  ctx!.stationRows.find((row) => row.stationId === shipId),
                  mate.elevation,
                  mate.localX,
                  mate.localY,
                )
              : undefined;
            return {
              ...mate,
              ...ctx!.stances.get(mate.id),
              work: ctx!.works.get(mate.id) as SceneState["work"],
              load: ctx!.loads.get(mate.id) as SceneState["load"],
              kneeling: ctx!.kneeling.has(mate.id),
              stationId: shipId,
              seatFacing: seat?.facing,
              seatContact: seat,
            };
          }),
        };
        sceneDirty = true;
      }
      if (ctx.deliverInterior) {
        nextScene = {
          ...nextScene,
          crewmates: crewmatesFromViews(
            [...db.currentInteriorCrew.iter()].filter(
              (row) => row.shipId === nextActor.shipId,
            ),
            db.visibleCrewPresentation.iter(),
            nextActor.id,
          ).map((mate) => {
            const mateSeat = mate.seated
              ? ctx!.stationHere
                ? seatOnStation(
                    ctx!.stationHere,
                    mate.elevation,
                    mate.localX,
                    mate.localY,
                  )
                : prefabSeatPresentation(
                    ctx!.prefabSeatSource,
                    mate.localX,
                    mate.localY,
                  )
              : undefined;
            return {
              ...crewWithMedkit(
                mate,
                ctx!.medkitUsers as Parameters<typeof crewWithMedkit>[1],
              ),
              ...ctx!.stances.get(mate.id),
              work: ctx!.works.get(mate.id) as SceneState["work"],
              load: ctx!.loads.get(mate.id) as SceneState["load"],
              kneeling: ctx!.kneeling.has(mate.id),
              seatFacing: mateSeat?.facing,
              seatContact: mateSeat,
            };
          }),
        };
        sceneDirty = true;
        soundDirty = true;
        tipsDirty = true;
      }
    }

    // 8. Station drone patrol movement
    if (droneChanged && ctx.deliverInterior && ctx.stationVisit) {
      nextScene = {
        ...nextScene,
        drones: [...db.visibleDrones.iter()],
      };
      sceneDirty = true;
      soundDirty = true;
    }

    // All checks passed — increment the swallowed-change counter and arm the
    // 250 ms bound BEFORE mutating anything or invoking callbacks that can throw.
    changed++;
    armBound();
    if (nextSpot && nextSpotWithFoot) {
      ctx.spotNow.current.here = nextSpot;
      ctx.stationSpot.current = nextSpotWithFoot;
    }
    if (onStation && tables.has("currentInteriorCrew")) {
      crewSnap = snapshotCrew(db);
    }
    if (droneChanged && onStation) {
      dronesSnap = snapshotDrones(db);
    }

    ctx.live.current.actor = nextActor;
    ctx.live.current.ship = nextShip;
    ctx.live.current.evaShipPose = nextPose;
    ctx.live.current.shipHeading = nextPose?.heading ?? 0;
    ctx.live.current.observer = nextObserver;
    ctx.live.current.uiState = nextUi;
    if (tipsDirty) {
      const base = ctx.baseTipsHere;
      ctx.live.current.tipsHere = () => base();
    }
    if (nextSoundOpts) ctx.worldSoundOptions = nextSoundOpts;

    if (sceneDirty) {
      ctx.sceneState.current = nextScene;
      ctx.updateView(nextScene);
    }
    if (soundDirty && ctx.worldSoundOptions) {
      ctx.worldSound(ctx.sceneState.current, ctx.worldSoundOptions);
    }
    if (guiDirty) {
      ctx.updateGui(nextUi);
    }
    return true;
  }

  function tryHandle(tables: ReadonlySet<string>): boolean {
    try {
      return tryHandleInner(tables);
    } catch (error) {
      armed = false;
      if (changed <= captured) changed++;
      armBound();
      throw error;
    }
  }

  return {
    beginRender,
    endRender,
    enterEffect,
    leaveEffect,
    capture,
    disarm,
    suspend,
    dispose,
    flush,
    tryHandle,
  };
}

const HELD_MOVEMENT_ACTIONS: ReadonlySet<string> = new Set([
  "forward",
  "back",
  "left",
  "right",
  "up",
  "down",
  "sprint",
  "afterburner",
  "spin",
]);

const DEFAULT_MOVEMENT_CODES: ReadonlySet<string> = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ShiftLeft",
  "ShiftRight",
]);

const DEFAULT_MOVEMENT_KEYS: ReadonlySet<string> = new Set([
  "w",
  "a",
  "s",
  "d",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "shift",
]);

/** Returns true when a keyboard event maps exclusively to held movement keys. */
export function isMovementKeyEvent(
  event: { code?: string; key?: string },
  forKey?: (code: string) => readonly string[],
): boolean {
  if (forKey && event.code) {
    const ids = forKey(event.code);
    if (ids.length > 0) return ids.every((id) => HELD_MOVEMENT_ACTIONS.has(id));
  }
  if (event.code && DEFAULT_MOVEMENT_CODES.has(event.code)) return true;
  if (event.key && DEFAULT_MOVEMENT_KEYS.has(event.key.toLowerCase()))
    return true;
  return false;
}

export interface BindMovementSyncFlushOptions {
  win?: Pick<Window, "addEventListener" | "removeEventListener">;
  doc?: Pick<
    Document,
    "addEventListener" | "removeEventListener" | "hidden" | "activeElement"
  >;
  isMovementKey?: (event: KeyboardEvent) => boolean;
}

/** Flushes any waiting swallowed fast-path change synchronously at the entrance
 * of discrete player input (non-repeat non-movement keys outside text fields,
 * clicks, context actions) and when a hidden tab returns to visible. */
export function bindMovementSyncFlush(
  sync: Pick<ReturnType<typeof createMovementSync>, "flush">,
  options: BindMovementSyncFlushOptions = {},
): () => void {
  const win = options.win ?? window;
  const doc = options.doc ?? document;
  const isMove = options.isMovementKey ?? ((e) => isMovementKeyEvent(e));
  const onKeyDown = (event: Event) => {
    const keyEvent = event as KeyboardEvent;
    if (keyEvent.repeat) return;
    if (
      isEditableTarget(keyEvent.target) ||
      isEditableTarget(doc.activeElement)
    )
      return;
    if (isMove(keyEvent)) return;
    sync.flush();
  };
  const onPointer = () => {
    sync.flush();
  };
  const onVisibility = () => {
    if (!doc.hidden) sync.flush();
  };
  win.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("pointerup", onPointer, true);
  win.addEventListener("click", onPointer, true);
  win.addEventListener("contextmenu", onPointer, true);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("pointerup", onPointer, true);
    win.removeEventListener("click", onPointer, true);
    win.removeEventListener("contextmenu", onPointer, true);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
