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
  type createWaypointEta,
} from "./autopilot";
import { jumpTravelStatus } from "./jump-gate";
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
import { shipShieldHazards } from "./shield-hazard-load";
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
  onError?: (error: unknown) => void;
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
  stationPromptKey: string | null;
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
  radiationNoticeKey: string | null;
  shipPromptKey: string | null;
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
  etaOf?: ReturnType<typeof createWaypointEta>;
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
  intentUntil: string;
  health: number;
  maxHealth: number;
  guard: number;
  maxGuard: number;
  shotSequence: string;
  raysJson: string;
  hitSequence: string;
  paint: string;
  signal: string;
  notice: string;
}

const KEY_ABORT = Symbol("fast-path-key-abort");

function isIdentityLike(value: object): value is { toHexString(): string } {
  return typeof (value as { toHexString?: unknown }).toHexString === "function";
}

function identityHex(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && isIdentityLike(value)) {
    return value.toHexString();
  }
  return "";
}

function encodeKeyValue(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "undefined":
      return "u";
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (Number.isNaN(value)) return "NaN";
      if (value === Infinity) return "Inf";
      if (value === -Infinity) return "-Inf";
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "bigint":
      return `n:${value.toString()}`;
    case "string":
      return `s:${JSON.stringify(value)}`;
    case "function":
    case "symbol":
      throw KEY_ABORT;
  }
  if (seen.has(value)) throw KEY_ABORT;
  if (isIdentityLike(value)) {
    const hex = value.toHexString();
    if (typeof hex !== "string") throw KEY_ABORT;
    return `id:${JSON.stringify(hex)}`;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (let i = 0; i < value.length; i++) {
        items.push(encodeKeyValue(value[i], seen));
      }
      return `[${items.join(",")}]`;
    }
    if (value instanceof Date) {
      const time = value.getTime();
      return `D:${Number.isNaN(time) ? "NaN" : time}`;
    }
    if (value instanceof Set) {
      const items: string[] = [];
      for (const entry of value) {
        items.push(encodeKeyValue(entry, seen));
      }
      items.sort();
      return `S[${items.join(",")}]`;
    }
    if (value instanceof Map) {
      const entries: [string, string][] = [];
      for (const [k, v] of value) {
        entries.push([encodeKeyValue(k, seen), encodeKeyValue(v, seen)]);
      }
      entries.sort((a, b) =>
        a[0] < b[0]
          ? -1
          : a[0] > b[0]
            ? 1
            : a[1] < b[1]
              ? -1
              : a[1] > b[1]
                ? 1
                : 0,
      );
      return `M[${entries.map(([k, v]) => `${k}=>${v}`).join(",")}]`;
    }
    const proto = Object.getPrototypeOf(value);
    const isPlain = proto === Object.prototype || proto === null;
    const keys = Object.keys(value).sort();
    if (!isPlain && keys.length === 0) throw KEY_ABORT;
    const pairs: string[] = [];
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      pairs.push(`${JSON.stringify(key)}:${encodeKeyValue(record[key], seen)}`);
    }
    return `{${pairs.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

/** Deterministic, non-throwing key serializer shared by every fast-path key.
 * Handles bigint, undefined, NaN/Infinity, Map, Set, Date, and Identity safely.
 * Returns null if a key cannot be made (cycle, function, symbol, throwing
 * getter, or unsupported exotic object), which always forces a full App run. */
export function fastPathKey(value: unknown): string | null {
  try {
    return encodeKeyValue(value, new Set());
  } catch {
    return null;
  }
}

/** Two fast-path keys match only when both keys were built cleanly and equal. */
export function fastPathKeysMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return typeof a === "string" && typeof b === "string" && a === b;
}

/** Shared key for radiation / space-hazard notices on the helm HUD. */
export function radiationNoticeKey(
  notice: NonNullable<ReturnType<typeof hazardWarning>>["notice"] | undefined,
): string | null {
  if (!notice) return "null";
  return fastPathKey(notice);
}

function tipOfferKey(
  offer:
    | {
        id?: string;
        verb?: string;
        label?: string;
        distanceM: number;
        reachM: number;
        blocked?: boolean;
        refusal?: string;
        outside?: boolean;
        clickOnly?: boolean;
        passage?: boolean;
        run?: unknown;
      }
    | undefined,
) {
  if (!offer) return null;
  return {
    id: offer.id ?? null,
    verb: offer.verb ?? null,
    label: offer.label ?? null,
    inReach: offer.distanceM <= offer.reachM,
    blocked: offer.blocked ?? false,
    refusal: offer.refusal ?? null,
    outside: offer.outside ?? false,
    clickOnly: offer.clickOnly ?? false,
    passage: offer.passage ?? false,
    run: offer.run ?? null,
  };
}

/** Captures every station-side prompt, lift, staff, hangar, door, call-button
 * and airlock UI edge so any change under E or docking falls back to a full
 * App run immediately. Never throws; returns null on failure (-> full App). */
export function stationPromptKey(
  ways: ReturnType<typeof stationWaysView>,
  airlock: ReturnType<typeof stationAirlockAction>,
): string | null {
  try {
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
    return fastPathKey({
      lift: ways?.lift ?? null,
      staff: ways?.staff ?? null,
      hangarPad: ways?.hangarLock?.padId ?? null,
      notice: ways?.notice ?? null,
      airlock: airlock ?? null,
      near,
      calls,
      doors,
    });
  } catch {
    return null;
  }
}

/** Captures every ship-side prompt, airlock notice/readout and helm-reach edge
 * so any change under E or airlock falls back to a full App run immediately.
 * Never throws; returns null on failure (-> full App). */
export function shipPromptKey(
  notice: ReturnType<typeof airlockNotice>,
  button: ReturnType<typeof logicButtonAction>,
  airlock: ReturnType<typeof airlockReadout>,
  nextView: SceneState["nextView"],
): string | null {
  try {
    return fastPathKey({
      notice: notice
        ? {
            title: notice.title,
            lines: notice.lines,
            short: notice.short ?? null,
            icon: notice.icon ?? null,
            tone: notice.tone ?? null,
            rank: notice.rank ?? null,
            seconds: notice.seconds ?? null,
            folds: notice.folds ?? null,
            knownS: notice.knownS ?? null,
            action: notice.action
              ? {
                  id: notice.action.id,
                  label: notice.action.label,
                  note: notice.action.note ?? null,
                }
              : null,
          }
        : null,
      button: button
        ? {
            kind: button.kind,
            shipId: button.shipId,
            deviceId: button.deviceId,
            label: button.label,
            step: button.step ?? null,
            cycle: button.cycle ?? null,
            cycleSide: button.cycleSide ?? null,
            door: button.door ?? null,
            airlock: button.airlock ?? null,
            hullButton: button.hull?.button ?? null,
          }
        : null,
      airlock: airlock ?? null,
      nextView: nextView ?? null,
    });
  } catch {
    return null;
  }
}

function snapshotShips(db: DbConnection["db"]): Map<string, ShipStructure> {
  const map = new Map<string, ShipStructure>();
  for (const row of db.ownShips.iter()) {
    map.set(row.id, {
      ownerHex: identityHex(row.owner),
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
      old.ownerHex !== identityHex(row.owner) ||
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
      ownerHex: identityHex(row.owner),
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
      old.ownerHex !== identityHex(row.owner) ||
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
      intentUntil: String(row.intentUntil),
      health: row.health,
      maxHealth: row.maxHealth,
      guard: row.guard,
      maxGuard: row.maxGuard,
      shotSequence: String(row.shotSequence),
      raysJson: row.raysJson,
      hitSequence: String(row.hitSequence),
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
        String(row.shotSequence) !== "0"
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
      old.intentUntil !== String(row.intentUntil) ||
      old.health !== row.health ||
      old.maxHealth !== row.maxHealth ||
      old.guard !== row.guard ||
      old.maxGuard !== row.maxGuard ||
      old.shotSequence !== String(row.shotSequence) ||
      old.raysJson !== row.raysJson ||
      old.hitSequence !== String(row.hitSequence) ||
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

function hasAnyRow(
  table:
    { iter(): Iterable<unknown>; count?: () => bigint | number } | undefined,
): boolean {
  if (!table) return false;
  if (typeof table.count === "function") return Number(table.count()) > 0;
  for (const _ of table.iter()) return true;
  return false;
}

const EMPTY_SHIELDS: readonly (ReturnType<
  DbConnection["db"]["ownShipShields"]["iter"]
> extends Iterable<infer T>
  ? T
  : never)[] = [];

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
  if (db.visibleShipSalvageDrones && hasAnyRow(db.visibleShipSalvageDrones)) {
    for (const row of db.visibleShipSalvageDrones.iter()) {
      if (row.shipId === shipId) return true;
    }
  }
  if (db.visibleSalvageContainers && hasAnyRow(db.visibleSalvageContainers)) {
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
  const onError =
    options?.onError ??
    ((error: unknown) => {
      console.error(
        "[movement-sync] fast path error; falling back to full update",
        error,
      );
    });

  let armed = false;
  let loggedError = false;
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
    try {
      shipsSnap = snapshotShips(db);
      charsSnap = snapshotCharacters(db);
      crewSnap = snapshotCrew(db);
      dronesSnap = snapshotDrones(db);
      armed = true;
    } catch (error) {
      armed = false;
      clearSnapshots();
      if (!loggedError) {
        loggedError = true;
        onError(error);
      }
    }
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
        const nextEta =
          nextUi.tactical?.waypoint && ctx.etaOf
            ? ctx.etaOf({
                waypoint: nextUi.tactical.waypoint,
                ship: nextPose,
                shipRoute,
                active: ap.active,
                stage: ap.stage,
                envelope: ctx.envelope,
                transit: ctx.transit,
                jumpStatus: jumpTravelStatus(db, owned.id),
                onStation: Boolean(ctx.stationHere),
              })
            : nextUi.tactical?.eta;
        nextUi = {
          ...nextUi,
          speed: nextSpeed,
          heading: nextHeadingDeg,
          x: owned.x,
          y: owned.y,
          autopilot: autopilotText,
          objectDetails: nextObjectDetails,
          tactical:
            nextUi.tactical && nextEta !== nextUi.tactical.eta
              ? { ...nextUi.tactical, eta: nextEta }
              : nextUi.tactical,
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
      let nextShields = EMPTY_SHIELDS;
      if (hasAnyRow(db.ownShipShields)) {
        const list: (typeof EMPTY_SHIELDS)[number][] = [];
        for (const row of db.ownShipShields.iter()) {
          if (row.shipId === nextActor.shipId) list.push(row);
        }
        if (list.length) nextShields = list;
      }
      let radRow:
        | (ReturnType<
            DbConnection["db"]["ownShipRadiation"]["iter"]
          > extends Iterable<infer T>
            ? T
            : never)
        | undefined;
      if (hasAnyRow(db.ownShipRadiation)) {
        for (const row of db.ownShipRadiation.iter()) {
          if (row.shipId === nextActor.shipId) {
            radRow = row;
            break;
          }
        }
      }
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
      if (
        !fastPathKeysMatch(
          radiationNoticeKey(nextRad?.notice),
          ctx.radiationNoticeKey,
        )
      )
        return false;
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
      if (radRow || nextScene.shieldHazards?.length) {
        const nextHazards = radRow
          ? shipShieldHazards({
              row: radRow,
              hazards: ctx.knownSpaceHazards,
              bodies: ctx.systemPlaces.bodies,
              zones: nextScene.spaceRegion?.zones,
              ship: nextShip,
              shields: nextShields,
              piloted: ctx.seated,
            })
          : undefined;
        if (nextHazards || nextScene.shieldHazards) {
          nextScene = { ...nextScene, shieldHazards: nextHazards };
          sceneDirty = true;
        }
      }
      if (shieldChanged) {
        nextUi = {
          ...nextUi,
          shipHud: nextUi.shipHud
            ? { ...nextUi.shipHud, shields: nextShields }
            : undefined,
        };
        guiDirty = true;
        nextScene = {
          ...nextScene,
          shieldUp: nextShields.some((r) => r.powered && r.chargeHp > 0),
          shipSystems: nextScene.shipSystems
            ? { ...nextScene.shipSystems, shields: nextShields }
            : undefined,
        };
        sceneDirty = true;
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
      let nextBurner:
        | (ReturnType<
            DbConnection["db"]["ownAfterburner"]["iter"]
          > extends Iterable<infer T>
            ? T
            : never)
        | undefined;
      if (hasAnyRow(db.ownAfterburner)) {
        for (const r of db.ownAfterburner.iter()) {
          if (r.shipId === nextShip.id) {
            nextBurner = r;
            break;
          }
        }
      }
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
      const nextActuators: (ReturnType<
        DbConnection["db"]["ownAuthoredFlightActuators"]["iter"]
      > extends Iterable<infer T>
        ? T
        : never)[] = [];
      if (hasAnyRow(db.ownAuthoredFlightActuators)) {
        for (const a of db.ownAuthoredFlightActuators.iter()) {
          if (a.shipId === nextShip.id) nextActuators.push(a);
        }
      }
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

        let isStaff = false;
        for (const row of db.ownStationRole.iter()) {
          if (
            row.stationId === stationHereNow.stationId &&
            row.role === "staff"
          ) {
            isStaff = true;
            break;
          }
        }
        const nextWays = stationWaysView({
          characterId: nextActor.id,
          station: stationHereNow,
          visit: stationVisitNow,
          at: { x: nextActor.localX, y: nextActor.localY },
          doors: db.visibleStationDoors.iter(),
          lifts: db.visibleStationLifts.iter(),
          gates: db.visibleStationGates.iter(),
          staff: isStaff,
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
        if (
          !fastPathKeysMatch(
            stationPromptKey(nextWays, nextAirlock),
            ctx.stationPromptKey,
          )
        )
          return false;

        let ownWork = nextScene.work;
        if (actorMoved || actorSprintChanged) {
          let firstLock:
            | (ReturnType<
                DbConnection["db"]["ownLockPanel"]["iter"]
              > extends Iterable<infer T>
                ? T
                : never)
            | undefined;
          for (const row of db.ownLockPanel.iter()) {
            firstLock = row;
            break;
          }
          ownWork = ctx.handsBusy.read(
            ctx.deckHere
              ? { x: nextActor.localX, y: nextActor.localY }
              : undefined,
            !!ctx.servicePanel || ctx.isGuiBlocked(),
            lockWorkOf(firstLock),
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
          !fastPathKeysMatch(
            shipPromptKey(nextAirlockNotice, nextButton, nextAirlock, nextView),
            ctx.shipPromptKey,
          )
        )
          return false;

        let ownWork = nextScene.work;
        if (actorMoved || actorSprintChanged) {
          let firstLock:
            | (ReturnType<
                DbConnection["db"]["ownLockPanel"]["iter"]
              > extends Iterable<infer T>
                ? T
                : never)
            | undefined;
          for (const row of db.ownLockPanel.iter()) {
            firstLock = row;
            break;
          }
          ownWork = ctx.handsBusy.read(
            ctx.deckHere
              ? { x: nextActor.localX, y: nextActor.localY }
              : undefined,
            !!ctx.servicePanel || ctx.isGuiBlocked(),
            lockWorkOf(firstLock),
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
        const outsideCrew: (ReturnType<
          DbConnection["db"]["currentInteriorCrew"]["iter"]
        > extends Iterable<infer T>
          ? T
          : never)[] = [];
        for (const row of db.currentInteriorCrew.iter()) {
          if (row.shipId !== nextActor.shipId) outsideCrew.push(row);
        }
        nextScene = {
          ...nextScene,
          stationPeople: crewmatesFromViews(
            outsideCrew,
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
        const sameCrew: (ReturnType<
          DbConnection["db"]["currentInteriorCrew"]["iter"]
        > extends Iterable<infer T>
          ? T
          : never)[] = [];
        for (const row of db.currentInteriorCrew.iter()) {
          if (row.shipId === nextActor.shipId) sameCrew.push(row);
        }
        nextScene = {
          ...nextScene,
          crewmates: crewmatesFromViews(
            sameCrew,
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
      if (!loggedError) {
        loggedError = true;
        onError(error);
      }
      if (changed > captured) armBound();
      return false;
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
