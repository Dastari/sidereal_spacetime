import type { GameUIState } from "@sidereal/canvas-ui";
import type { CharacterRow, DbConnection, StationRow } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import { HELM_REACH_M } from "@sidereal/sim/construction-pilot";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import {
  visitDeckId,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { placeTheme } from "@sidereal/content/world-screens";
import { windowLooks } from "@sidereal/canvas-ui/screens";
import type { ChartedField } from "@sidereal/sim/asteroid-fields";
import type { stancesOf } from "./crew-stance";
import type { logicModelOfDocument } from "./eva";
import { questLead, type QuestLead } from "./quest-lead";
import type { QuestTarget } from "./quests";
import { batteryReading, roomPower, type ShipStores } from "./ship-stores";
import { stationScreensView } from "./station-screens";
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
import { letGoMark } from "./let-go";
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
import {
  stationWatchView,
  watchNotice,
  type StationSpot,
} from "./station-arena";
import {
  boardingAhead,
  ownShipDoor,
  type ShipInside,
} from "./station-boarding";
import {
  hangarPanelAt,
  hangarStairsFoot,
  hatchesIntoStation,
  opensHangar,
  shipIsAway,
} from "./station-docking";
import { stationRoomHere } from "./station-map-service";
import { seatOnStation } from "./station-seat";
import { brokenEquipment, stationWaysView } from "./station-ways";
import { hazardWarning, shieldNow, shieldOfDocument } from "./star-radiation";
import type { createCrewWork } from "./crew-work";
import { isShortWork, lockWorkOf } from "./crew-work";

/** Tables whose value-only updates can be delivered straight to scene, audio and
 * HUD without re-running the whole App component. Non-UI tables are included so
 * a batch pairing them with movement does not fall back unnecessarily. */
export const MOVEMENT_FAST_TABLES: ReadonlySet<string> = new Set([
  "ownShips",
  "ownCharacters",
  "currentInteriorCrew",
  "visibleCrewPresentation",
  "visibleDrones",
  "visibleStationDoors",
  "visibleStationLifts",
  "visibleStationGates",
  "ownScreenFeeds",
  "visibleScreenPeople",
  "visibleScreenLooks",
  "ownShipPropellant",
  "ownAfterburner",
  "ownAuthoredFlightActuators",
  "ownShipShields",
  "ownShipPower",
  "ownShipTanks",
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

type ShipPowerRow =
  ReturnType<DbConnection["db"]["ownShipPower"]["iter"]> extends Iterable<
    infer T
  >
    ? T
    : never;

export interface LiveMotionState {
  stationWays?: ReturnType<typeof stationWaysView>;
  stationAirlock?: ReturnType<typeof stationAirlockAction>;
  nearbyButton?: ReturnType<typeof logicButtonAction>;
  evaAction?: ReturnType<typeof logicButtonAction>;
  airlock?: ReturnType<typeof airlockReadout>;
  shipPower?: ShipPowerRow;
}

type WorldSoundArgs = Parameters<ReturnType<typeof createWorldSound>>[1];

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
  shipRadiusM: number | undefined;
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
  stationNow: CompiledStation | undefined;
  stationRoom: string | undefined;
  placeLook: string;
  windowColours: boolean;
  stationWayLit: StationGuide | undefined;
  onStationWays: boolean;
  lawStage: string | undefined;
  servicePanel: string;
  suitedForAirlock: boolean;
  hatches: ReturnType<typeof hatchesNow> | undefined;
  constructionVisit:
    | {
        characterId: string;
        instanceId: string;
        deckId: string;
        standingElevationM?: number;
      }
    | undefined;
  constructionDocumentJson: string | undefined;
  constructionInstanceRevision: bigint | undefined;
  shipPower: ShipPowerRow | undefined;
  helmStores: ShipStores | undefined;
  allStores: ShipStores | undefined;
  roomLights: ReturnType<typeof roomPower>;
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
  questTarget: QuestTarget | undefined;
  questWayRef: { current: QuestLead };
  hasBerthWay: boolean;
  chartedFields: readonly Pick<ChartedField, "name" | "at">[] | undefined;
  platform: { x: number; y: number } | undefined;
  boardingKey: string;
  lastInside: ShipInside | undefined;
  seenInside: ReadonlyMap<string, ShipInside>;
  job: { name?: string; x: number; y: number } | undefined;
  systemPlaces: SystemPlaces;
  spaceZones: SpaceRegion["zones"] | undefined;
  knownSpaceHazards: ReturnType<typeof import("./star-radiation").knownHazards>;
  radiationNoticeKey: string;
  airlockNoticeKey: string;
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
  liveMotion: { current: LiveMotionState };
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

function noticeKey(notice: unknown): string {
  return notice ? JSON.stringify(notice) : "";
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
      locationRevision: row.locationRevision,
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
      old.locationRevision !== row.locationRevision ||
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
      intentUntil: row.intentUntil,
      health: row.health,
      maxHealth: row.maxHealth,
      guard: row.guard,
      maxGuard: row.maxGuard,
      shotSequence: row.shotSequence,
      raysJson: row.raysJson,
      hitSequence: row.hitSequence,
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
        row.shotSequence !== 0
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
      old.intentUntil !== row.intentUntil ||
      old.health !== row.health ||
      old.maxHealth !== row.maxHealth ||
      old.guard !== row.guard ||
      old.maxGuard !== row.maxGuard ||
      old.shotSequence !== row.shotSequence ||
      old.raysJson !== row.raysJson ||
      old.hitSequence !== row.hitSequence ||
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

function hasSpatialAttachments(db: DbConnection["db"]): boolean {
  return (
    hasAnyRow(db.visibleShipDockingLinks) ||
    hasAnyRow(db.ownShipDockingLinks) ||
    hasAnyRow(db.visibleEvaTetherLinks) ||
    hasAnyRow(db.ownEvaTetherLinks) ||
    hasAnyRow(db.visibleEvaBodies) ||
    hasAnyRow(db.visibleMiningBeams) ||
    hasAnyRow(db.ownTractorBeamLinks) ||
    hasAnyRow(db.visibleTractorBeamLinks)
  );
}

/** Coordinates movement-only row updates so ship motion, crew footsteps, drone
 * patrols and continuous flight telemetry reach scene, audio and CanvasUI
 * directly without re-running the full App component. */
export function createMovementSync() {
  let armed = false;
  let ctx: MovementSyncContext | undefined;
  let shipsSnap = new Map<string, ShipStructure>();
  let charsSnap = new Map<string, CharacterStructure>();
  let crewSnap = new Map<string, CrewStructure>();
  let dronesSnap = new Map<string, DroneStructure>();

  function disarm() {
    armed = false;
  }

  function capture(next: MovementSyncContext) {
    ctx = next;
    if (!next.eligible || !next.connection?.isActive) {
      armed = false;
      return;
    }
    const { db } = next.connection;
    shipsSnap = snapshotShips(db);
    charsSnap = snapshotCharacters(db);
    crewSnap = snapshotCrew(db);
    dronesSnap = snapshotDrones(db);
    armed = true;
  }

  function tryHandle(tables: ReadonlySet<string>): boolean {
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
    const screenFeedChanged =
      tables.has("ownScreenFeeds") ||
      tables.has("visibleScreenPeople") ||
      tables.has("visibleScreenLooks");
    const propChanged = tables.has("ownShipPropellant");
    const burnerChanged = tables.has("ownAfterburner");
    const actuatorChanged = tables.has("ownAuthoredFlightActuators");
    const shieldChanged = tables.has("ownShipShields");
    const powerChanged = tables.has("ownShipPower");
    const tanksChanged = tables.has("ownShipTanks");

    const onStation = Boolean(ctx.stationHere && ctx.stationVisit);
    if (shipChanged && !shipsMotionOnly(db, shipsSnap)) return false;
    if (charChanged && !charactersMotionOnly(db, charsSnap)) return false;
    // On a station, crew entering/leaving sight while sprinting room-to-room
    // only affects scene crewmates, hangar panel and lazy tips.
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
    if (screenFeedChanged && !onStation) return false;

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
      (actorMoved ||
        actorSprintChanged ||
        crewChanged ||
        droneChanged ||
        stationWaysTableChanged ||
        screenFeedChanged) &&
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
    let sceneDirty = false;
    let guiDirty = false;
    let soundDirty = false;
    let tipsDirty = false;

    // 1. Own ship motion
    if (shipChanged && !ctx.stationHere) {
      const owned = db.ownShips.id.find(nextActor.shipId);
      if (Boolean(owned) !== Boolean(ctx.ownedShipId)) return false;
      if (owned) {
        if (hasSpatialAttachments(db)) return false;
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

        // Route & letGo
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
        const contactKey = selectedTarget ? ctx.selectedObject : undefined;
        const letGo =
          ctx.seated && ctx.envelope && !ap.active
            ? letGoMark(owned, ctx.envelope, {
                field: ctx.transit,
                goal:
                  ap.waypoint?.scope === ctx.routeScope
                    ? ap.waypoint
                    : selectedTarget?.kind !== "body" &&
                        contactKey &&
                        nextObserver
                      ? targetAt(db, contactKey, nextObserver, ctx.systemPlaces)
                      : undefined,
                rocks: db.nearbyFieldAsteroids.iter(),
                rockDistanceM: [...db.ownRockAhead.iter()][0]?.distanceM,
                radiusM: ctx.shipRadiusM,
              })
            : undefined;

        const nextSpeed =
          ctx.transit?.speed ??
          (ctx.staticConstruction ? 0 : Math.hypot(owned.vx, owned.vy));
        const nextHeadingDeg =
          ((((owned.heading * 180) / Math.PI) % 360) + 360) % 360;
        const nextFactions = nextUi.factions?.sentinel
          ? {
              ...nextUi.factions,
              sentinel: {
                ...nextUi.factions.sentinel,
                distanceM: Math.hypot(
                  owned.x - nextUi.factions.sentinel.x,
                  owned.y - nextUi.factions.sentinel.y,
                ),
              },
            }
          : nextUi.factions;

        const nextQuestWay = ctx.questTarget
          ? questLead({
              stations: ctx.stationRows,
              systemId: ctx.sharedSystemId,
              fields: ctx.chartedFields,
              ship: owned,
              platform: ctx.platform,
              target: ctx.questTarget,
              gates: db.visibleTransitGates.iter(),
            })
          : {};
        ctx.questWayRef.current = nextQuestWay;
        const nextObjective =
          ctx.seated && !ctx.hasBerthWay && !ctx.job
            ? nextQuestWay.space
            : nextUi.objective;

        nextUi = {
          ...nextUi,
          speed: nextSpeed,
          heading: nextHeadingDeg,
          x: owned.x,
          y: owned.y,
          letGo,
          objective: nextObjective,
          autopilot: autopilotText,
          factions: nextFactions,
          objectDetails: nextObjectDetails,
          shipHud: nextUi.shipHud
            ? {
                ...nextUi.shipHud,
                autopilot: autopilotText,
                route: shipRoute,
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

    // 2. Shields & radiation hazard check (when shields or own ship moved)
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
      if (noticeKey(nextRad?.notice) !== ctx.radiationNoticeKey) return false;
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

    // 3. Ship propellant
    if (propChanged && nextUi.shipHud && nextActor.shipId) {
      const nextProp =
        db.ownShipPropellant.shipId.find(nextActor.shipId) ?? undefined;
      const prevProp = nextUi.shipHud.propellant;
      if (
        Boolean(nextProp) !== Boolean(prevProp) ||
        (nextProp?.remainingL ?? 1) <= 0 !== (prevProp?.remainingL ?? 1) <= 0
      )
        return false;
      nextUi = {
        ...nextUi,
        shipHud: { ...nextUi.shipHud, propellant: nextProp },
      };
      guiDirty = true;
    }

    // 4. Ship afterburner
    if (burnerChanged && nextUi.shipHud && nextShip) {
      const nextBurner = [...db.ownAfterburner.iter()].find(
        (r) => r.shipId === nextShip!.id,
      );
      const prevBurner = nextUi.shipHud.afterburner;
      if (
        Boolean(nextBurner) !== Boolean(prevBurner) ||
        nextBurner?.active !== prevBurner?.active ||
        nextBurner?.locked !== prevBurner?.locked
      )
        return false;
      nextUi = {
        ...nextUi,
        shipHud: { ...nextUi.shipHud, afterburner: nextBurner },
      };
      guiDirty = true;
    }

    // 5. Ship flight actuators
    if (
      actuatorChanged &&
      nextShip &&
      ctx.authoredFlightAdmitted &&
      !ctx.stationHere
    ) {
      if (ctx.selectedObject && !selectedTarget) return false;
      const nextActuators = [...db.ownAuthoredFlightActuators.iter()].filter(
        (a) => a.shipId === nextShip!.id,
      );
      nextScene = { ...nextScene, flightActuators: nextActuators };
      sceneDirty = true;
      soundDirty = true;
    }

    // 5b. Ship tanks (only shown in component details when inspecting a ship object)
    if (tanksChanged && ctx.selectedObject && !selectedTarget) return false;

    // 5c. Ship power grid (continuous generation/demand/energy changes while flying)
    if (powerChanged && nextShip && !ctx.stationHere) {
      const shipIdNow = nextShip.id;
      const revNow = ctx.constructionInstanceRevision;
      const nextPower = [...db.ownShipPower.iter()].find(
        (row) => row.shipId === shipIdNow && row.instanceRevision === revNow,
      );
      const prevPower = ctx.shipPower;
      if (Boolean(nextPower) !== Boolean(prevPower)) return false;
      if (nextPower && prevPower) {
        if (
          nextPower.corePowered !== prevPower.corePowered ||
          nextPower.brownout !== prevPower.brownout ||
          (nextPower.generationW === 0) !== (prevPower.generationW === 0) ||
          (nextPower.energyJ === 0) !== (prevPower.energyJ === 0) ||
          roomPower(ctx.allStores, nextPower) !== ctx.roomLights
        )
          return false;
        ctx.shipPower = nextPower;
        ctx.liveMotion.current.shipPower = nextPower;
        if (nextUi.shipHud) {
          nextUi = {
            ...nextUi,
            shipHud: {
              ...nextUi.shipHud,
              grid:
                nextPower.demandW >= 0
                  ? {
                      generationW: nextPower.generationW,
                      demandW: nextPower.demandW,
                      brownout: nextPower.brownout,
                      battery: batteryReading(ctx.helmStores, nextPower),
                      capacitors: ctx.helmStores?.capacitors,
                    }
                  : undefined,
            },
          };
          guiDirty = true;
        }
        if (nextScene.shipSystems) {
          nextScene = {
            ...nextScene,
            shipSystems: {
              ...nextScene.shipSystems,
              power: {
                corePowered: nextPower.corePowered,
                brownout: nextPower.brownout,
                generationW: nextPower.generationW,
                energyJ: nextPower.energyJ,
              },
            },
          };
          sceneDirty = true;
        }
      }
    }

    // 6. Own character walk / sprint (or station doors/lifts/gates opening while sprinting)
    if (actorMoved || actorSprintChanged || stationWaysTableChanged) {
      let ownWork = nextScene.work;
      if (actorMoved || actorSprintChanged) {
        const boarding = boardingAhead(db, ctx.lastInside, ctx.seenInside);
        if ((boarding?.key ?? "") !== ctx.boardingKey) return false;

        // Check handsBusy / lastingWork state transition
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
        const nextLastingWork = !!ownWork && !isShortWork(ownWork.kind);
        if (nextLastingWork !== ctx.lastingWork) return false;
      }

      if (ctx.stationHere && ctx.stationVisit) {
        const stationHereNow = ctx.stationHere;
        const stationVisitNow = ctx.stationVisit;
        const nextSpot: StationSpot = {
          station: stationHereNow,
          deck: stationVisitNow.deck,
          x: nextActor.localX,
          y: nextActor.localY,
        };
        const nextRoom = stationRoomHere(nextSpot);
        if (nextRoom !== ctx.stationRoom) {
          if (
            ctx.stationWayLit &&
            (!nextRoom || nextRoom === ctx.stationWayLit.to)
          )
            return false;
          ctx.stationRoom = nextRoom;
          if (ctx.stationNow) {
            const nextLook = placeTheme(
              ctx.stationNow.plan,
              nextRoom ? ctx.stationNow.rooms.get(nextRoom) : undefined,
            );
            if (nextLook !== ctx.placeLook) {
              ctx.placeLook = nextLook;
              nextUi = {
                ...nextUi,
                windowLooks: ctx.windowColours
                  ? windowLooks(nextLook)
                  : undefined,
              };
            }
          }
        }

        const spotWithFoot: StationSpot = {
          ...nextSpot,
          foot: hangarStairsFoot(db, {
            x: nextActor.localX,
            y: nextActor.localY,
          }),
        };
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
                here: nextSpot,
                body: undefined,
                suited: ctx.suitedForAirlock,
              })
            : undefined;
        const nextHangar =
          ctx.onStationWays && nextWays?.hangarLock
            ? hangarPanelAt(
                db,
                stationHereNow.stationId,
                nextWays.hangarLock.padId,
                [...db.currentInteriorCrew.iter()].flatMap((row) =>
                  row.shipId === nextActor.shipId &&
                  row.characterId !== nextActor.id &&
                  row.deckId === visitDeckId(stationVisitNow) &&
                  nextWays.hangarLock!.near({ x: row.localX, y: row.localY })
                    ? [{ id: row.characterId, name: row.name }]
                    : [],
                ),
              )
            : undefined;
        const nextStationNotice = ctx.onStationWays
          ? (watchNotice(db.visibleDrones.iter()) ??
            nextWays?.notice ??
            (ctx.lawStage === "open" && ctx.servicePanel !== "law"
              ? ({ kind: "case" } as const)
              : undefined))
          : nextUi.stationNotice;

        ctx.spotNow.current.here = nextSpot;
        ctx.stationSpot.current = spotWithFoot;
        ctx.liveMotion.current.stationWays = nextWays;
        ctx.liveMotion.current.stationAirlock = nextAirlock;
        if (ctx.questTarget) {
          ctx.questWayRef.current = questLead({
            stations: ctx.stationRows,
            systemId: ctx.sharedSystemId,
            fields: ctx.chartedFields,
            ship: nextShip,
            platform: ctx.platform,
            target: ctx.questTarget,
            spot: spotWithFoot,
            ownShip: ownShipDoor(db),
            shuttle: shipIsAway(db),
            gates: db.visibleTransitGates.iter(),
          });
        }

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
                here: nextSpot,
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
        nextUi = {
          ...nextUi,
          stationLift: ctx.onStationWays ? nextWays?.lift : undefined,
          stationNotice: nextStationNotice,
          stationStaff: ctx.onStationWays ? nextWays?.staff : undefined,
          stationHangar: nextHangar,
        };
        sceneDirty = true;
        guiDirty = true;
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
        if (noticeKey(nextAirlockNotice) !== ctx.airlockNoticeKey) return false;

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
        const nextEvaAction =
          nextButton?.airlock &&
          (nextAirlock?.cycle || nextAirlock?.phase === "Cycling")
            ? undefined
            : nextButton;

        ctx.liveMotion.current.nearbyButton = nextButton;
        ctx.liveMotion.current.evaAction = nextEvaAction;
        ctx.liveMotion.current.airlock = nextAirlock;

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

        nextScene = {
          ...nextScene,
          localX: nextActor.localX,
          localY: nextActor.localY,
          sprinting: nextActor.sprinting,
          work: ownWork,
          nextView,
        };
        nextUi = {
          ...nextUi,
          airlock: nextAirlock,
        };
        sceneDirty = true;
        guiDirty = true;
        soundDirty = true;
        tipsDirty = true;
      } else {
        return false;
      }
    }

    // 7. Other interior crew movement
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
      const activeWays = ctx.liveMotion.current.stationWays;
      if (
        ctx.onStationWays &&
        ctx.stationHere &&
        ctx.stationVisit &&
        activeWays?.hangarLock &&
        !actorMoved
      ) {
        const stationVisitNow = ctx.stationVisit;
        nextUi = {
          ...nextUi,
          stationHangar: hangarPanelAt(
            db,
            ctx.stationHere.stationId,
            activeWays.hangarLock.padId,
            [...db.currentInteriorCrew.iter()].flatMap((row) =>
              row.shipId === nextActor.shipId &&
              row.characterId !== nextActor.id &&
              row.deckId === visitDeckId(stationVisitNow) &&
              activeWays.hangarLock!.near({ x: row.localX, y: row.localY })
                ? [{ id: row.characterId, name: row.name }]
                : [],
            ),
          ),
        };
        guiDirty = true;
      }
    }

    // 8. Station drone patrol movement
    if (droneChanged && ctx.deliverInterior && ctx.stationVisit) {
      nextScene = {
        ...nextScene,
        drones: [...db.visibleDrones.iter()],
      };
      if (onStation) dronesSnap = snapshotDrones(db);
      sceneDirty = true;
      soundDirty = true;
    }

    // 9. Station security camera feeds & people on screen
    if (screenFeedChanged && ctx.deliverInterior && ctx.stationVisit) {
      nextScene = {
        ...nextScene,
        ...stationScreensView(db),
      };
      sceneDirty = true;
      tipsDirty = true;
    }

    if (onStation && tables.has("currentInteriorCrew")) {
      crewSnap = snapshotCrew(db);
    }

    // Commit direct updates synchronously to live refs, renderer, audio and CanvasUI.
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

  return { capture, disarm, tryHandle };
}
