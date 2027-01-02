import { hasCrewBerth, openShipRights, roleOf } from "./ship-rights";
import { SHIP_RIGHT } from "@sidereal/sim/passenger-admission";
import { HOME_SYSTEM, STAR_SYSTEMS } from "@sidereal/content/star-systems";
import { watchDocking } from "./docking-history";
import { chatInbox } from "./player-chat";
import { createFrameReport } from "./frame-report";
import { usePolledState } from "./polled-state";
import {
  bindMovementSyncFlush,
  createMovementSync,
  isMovementKeyEvent,
  radiationNoticeKey,
  shipPromptKey,
  stationPromptKey,
} from "./movement-sync";
import { constructionInstances } from "@sidereal/net/visited-ship";
import { contactVitals, observeIntel, targetIntel } from "./space-selection";
import {
  FLY,
  commsContacts,
  DOCK_LOCK,
  GATE_OPEN,
  GATE_STOP,
  attackers,
  listTargets,
  placeAtPoint,
  placeSphere,
  readTargetId,
  stepTarget,
  STATION_GUESTS,
  UNDOCK_LOCK,
  linkAtLock,
  STOP_FLIGHT,
  targetAt,
  targetCourse,
  targetDetails,
  targetNear,
  targetReadings,
  targetView,
  type Observer,
  type SystemPlaces,
} from "./space-targets";
import { createPickupQueue } from "./pickup-queue";
import { createHelmTap, enemyNear } from "./helm-tap";
import { flushSync } from "react-dom";
import { chartView } from "./chart-view";
import { targetWindowChoice } from "./target-window-choice";
import { openOwnStationService, ownStationsHere } from "./own-station-service";
import { bodyEndsSupercruise, letGoMark } from "./let-go";
import { planOf } from "./station-plan";
import { createStarChart, createStarCourse } from "./star-chart";
import { placeRows, courseTo, goalPlaces, placeAt, placesOf } from "./places";
import { createSceneHold, RESUME_MS } from "./scene-hold";
import { useDeveloperMode } from "./developer/hook";
import { useShipBuilder } from "./ship-builder/hook";
import {
  benchWork,
  buyStationRepair,
  openBenchRepair,
  stationRepairOffer,
  watchRepairResults,
} from "./station-repair";
import { droneSelection, type DroneBox } from "./drone-box";
import { queueRepairBays } from "./ship-builder/queue-bays";
import { observeCrateDrag } from "./furnishing-drag";
import { useNetworkDiagnostics } from "./network-diagnostics";
import { flightReading } from "./flight-diagnostics";
import { defaults, gameAudio } from "./game-audio";
import type { LiveGraphics } from "./entry-settings";
import { onSettingsChanged } from "./settings-news";
import {
  lessMotion,
  saveLessMotion,
  savedFloorDirections,
  saveFloorDirections,
} from "@sidereal/canvas-ui/settings";
import { HELM_REACH_M } from "@sidereal/sim/construction-pilot";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { shipPartIcon } from "@sidereal/content/item-models";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { lockerSound, lockerDesign } from "./fitting-audio";
import { musicContacts } from "./combat-music";
import { workReadings } from "./train-audio";
import { skillAim } from "./skill-aim";
import { soundOnSuccess } from "./skill-audio";
import { createWorldSound, playTargetChange } from "./game-audio-events";
import { createSensorPingView, hostileContacts } from "./sensor-ping-view";
import {
  controls,
  type WeaponGroupTelemetry,
  assignment as assignedGroup,
  toggleGroup,
  validGroup,
  darkTimerFromRow,
  groupReadouts,
  pingTimerFromRow,
  readBindings,
  readGroupModes,
  saveGroupMode,
  weaponReadings,
} from "./fire-control";
import { chartHull, publishedChartHull } from "@sidereal/render/chart-hull";
import {
  attackTargetSpaceKey,
  buildAttackQueueHud,
  eligibleAttackCandidates,
  hitTestAttackBox,
} from "./attack-queue";
import { sentinelApproach } from "./faction-navigation";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import type { MissileVariant } from "@sidereal/sim/ship-defense";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import {
  isRackContainer,
  rackContainerId,
  stationRacks,
} from "@sidereal/sim/station-racks";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import {
  hasStationPlan,
  hostedStation,
  nameHomeStations,
  visitDeckId,
} from "@sidereal/sim/station-structure";
import { addStationRooms } from "./station-room-loader";
import {
  stationKept,
  stationReader,
  syncVisibleStationPlans,
} from "./station-plan-loader";
import {
  helmLayout,
  helmTrigger,
  groupIntent,
  type GroupIntent,
  mountShots,
  type FireSource,
} from "./helm-mounts";
import {
  enterOnFreshPower,
  isDamageUpdate,
  isSeatRefused,
  isStalePower,
  pressOnFreshPower,
  SEAT_NEWS_MS,
} from "./pilot-power";
import {
  createShipRoute,
  createWaypointEta,
  routeLine,
  createAutopilot,
  createAutopilotNotice,
  flightInput,
} from "./autopilot";
import {
  canNavigate,
  cruiseSpeed,
  parseFlightEnvelope,
} from "@sidereal/sim/autopilot";
import { canDockItself } from "@sidereal/sim/dock-pilot";
import { openExploration } from "./exploration";
import {
  assignmentPresentation,
  awaitingDeckPresentation,
  createDeckViewRestoration,
  OUTSIDE_VIEW_HINT,
  allowsOutsideView,
  closesOutsideView,
  dockedCrossing,
  scheduleDeckLoading,
  viewSwitch,
} from "./vessel-view";
import { createEvaPointer, evaSteering } from "./steering";
import {
  evaHelp,
  guardFlightReturn,
  listenForPlayer,
  playerControls,
} from "./player-input";
import {
  itemDefinitionOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { openShipSystemsService } from "./ship-systems-service";
import { refillHere, suppliesAt } from "./ship-supplies";
import { bodyLamps } from "@sidereal/content/body-lamps";
import {
  createSpotAim,
  helmLamps,
  lampsAreSeen,
  shipLampStates,
} from "./ship-lamps";
import { buildShipFuelState, runRefuelShipFromCanister } from "./ship-refuel";
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import type { EntryActions, EntryState } from "@sidereal/canvas-ui/entry";
import { nameText } from "@sidereal/canvas-ui/kit";
import { playerTrade, tradeTargets, tradeCard } from "./player-trade";
import { equipmentAppearance } from "./inventory";
import { deathChoices } from "@sidereal/canvas-ui/rescue-panel";
import { rescueLook, rescueState, strandedBy } from "./rescue";
import {
  createAbilityClock,
  beaconToComeBack,
  skillOffer,
  shipsNote,
  findsOnChart,
  mapOffer,
  skillNote,
  progressState,
  shipSkillParts,
  pushedParts,
} from "./progress";
import { createEffectClock } from "./item-effects";
import { createMedkitClock, crewWithMedkit, medkitInHand } from "./medkit-use";
import {
  createHandRepairClock,
  droneRepair,
  shipTroubles,
} from "./ship-trouble";
import { actorShipLocalPos } from "./ship-repair-fit";
import type { ObjectPlacementState } from "@sidereal/canvas-ui";
import {
  FurnishingPlacement,
  createPlacementReader,
} from "./FurnishingPlacement";
import {
  furnishingRequest,
  type FurnishingRequest,
} from "./furnishing-command";
import {
  authoredFlightPresentation,
  passengerFlightAdmitted,
  authoredExhaustTelemetry,
} from "./construction-flight-presentation";
import {
  readCargo,
  cargoFailure,
  planCargoEquip,
  planOutfitSwap,
  usesScopedCargo,
  usesScopedContainers,
  moveScopedCargo,
  rackShortcutsOf,
  runStorageShortcut,
  shortcutsOf,
  moveCargoBatch,
} from "./scoped-cargo";
import {
  evaSuitCheck,
  isNightGoggles,
  isVisoredHelmet,
} from "@sidereal/content/crew-wardrobe";
import { useSharedWorldEntry } from "./use-shared-world-entry";
import { remoteExhaustByShip, remoteRedlineShips } from "./remote-exhaust";
import { createDeliveryShips, keepStationTime } from "./delivery-ships";
import {
  buildConstructionDoors,
  createModulePreloader,
  createVersionedCache,
  createWorldLifecycleGuard,
} from "./shared-world-bridge";
import {
  sharedBodyPresentation,
  bodyDestinations,
} from "./shared-body-presentation";
import {
  PREFAB_OBJECT_PREFIX,
  prefabObjectDetails,
  bayAction,
  HAND_START,
  deviceSwitchAction,
  prefabObjectName,
  prefabShipOf,
} from "./prefab-objects";
import { constructionPresentation } from "./construction-presentation";
import { groundItemsForScene } from "./ground-items";
import { createMovementControl } from "./movement-control";
import { createIntentTransmitter } from "./intent-transmitter";
import { createWalkFloor } from "./walk-floor";
import { createFlightTicker } from "./flight-ticker";
import {
  createCruiseControl,
  createHelmContinuity,
  createKeyHandover,
  retainsHeldInput,
  createAfterburnerControl,
  createSpaceBrakeControl,
  DIRECTIONS,
} from "./flight-controls";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { brakeStopDistanceM } from "@sidereal/sim/space-brake";
import { shipComponentIntegrity } from "./ship-hud";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { LAB_STORAGE_FIXTURES } from "@sidereal/content/storage-fixtures";
import {
  goodsOnShow,
  openStationShopService,
  shopOfPanel,
  shopThings,
  shopStock,
  shopsInReach,
} from "./station-shop-service";
import {
  contrabandPrompt,
  createSubstanceClock,
  openContrabandService,
  openLawService,
} from "./contraband-service";
import type { DockFloor } from "./dock-crane-plan";
import { craneAtBerth, openDockCrane } from "./dock-crane";
import { openCraneService } from "./crane-service";
import { openResearchService } from "./research-service";
import { jobObjective } from "./station-jobs";
import { hasWallet, openWalletService } from "./wallet-service";
import { PILOT_LAYOUT } from "@sidereal/content/pilot-layout";
import { downloads } from "@sidereal/render/asset-downloads";
import { loadProgress } from "@sidereal/render/load-progress";
import { failureText } from "./entry-progress";
import { accountSummary, openAccountService } from "./account-service";
import { openInventoryOperations } from "./inventory-operations";
import {
  openCargoService,
  shipCargoRows,
  type CargoServiceHost,
} from "./cargo-service";
import { cargoDragTarget } from "./deck-cargo";
import { openAtmosphereService } from "./atmosphere-service";
import { openEvaLinksService } from "./eva-links-service";
import {
  atStationBerth,
  SHIP_AWAY_NOTICE,
  shipIsAway,
  cratesInBeams,
  berthLead,
  createDockingCommands,
  dockingReply,
  dockingPanel,
  hangarPanelAt,
  hangarStairsFoot,
  inHangar,
  insideStation,
  opensHangar,
  hatchesIntoStation,
  stationDockingScene,
  serverMicrosToLocalMs,
  serverNowMs,
  serverSeconds,
  ownShipAt,
} from "./station-docking";
import {
  createGateCommand,
  gateState,
  jumpDriveHud,
  jumpGateScene,
  jumpInProgress,
  jumpTravelStatus,
  leavesSystem,
  setKeepsGuns,
} from "./jump-gate";
import {
  dockingKey,
  type DockingPanelState,
} from "@sidereal/canvas-ui/docking-panel";
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import type { CommsContact } from "@sidereal/canvas-ui/comms-window";
import type { ContextNotice } from "@sidereal/canvas-ui";
import type { TargetHint, TargetView } from "@sidereal/canvas-ui/target-window";
import { createErrorNote } from "./error-note";
import { mountStuckNotice } from "./stuck-notice";
import { createEvaSuitInput } from "./eva-suit-input";
import { evaDockingForScene, evaTethersForScene } from "./eva-tether-scene";
import { airlockReadout, pressureWarnings } from "./airlock-readout";
import { openEvaSuitService } from "./eva-suit-service";
import {
  REFILL_SUIT_PROPELLANT,
  refillSuitPropellant,
  suitPropellantSource,
} from "./suit-propellant";
import { openFurnishingConfirmation } from "./furnishing-service";
import {
  createConnectionSession,
  type GameAuthentication,
} from "./connection-session";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  connect,
  GAMEPLAY_BUSY,
  gameplayPageKey,
  createSharedWorldPresentation,
  getDomainRevisionHandle,
  getDomainRevisions,
  getSharedWorldBinding,
  scannerBearings,
  type DbConnection,
  type RevisionDomain,
  type CharacterRow,
  type StationRow,
  type SpaceBodyRow,
  type SharedWorldStore,
} from "@sidereal/net";

const UI_REACTIVE_DOMAINS: readonly RevisionDomain[] = [
  "admission",
  "flight",
  "inventory",
  "shipLogic",
  "appearance",
  "world",
  "combat",
  "eva",
];
import { DEFAULT_SPACE_VISTA } from "@sidereal/content";
import { LAB_BODIES } from "@sidereal/content/space";
import { arrivalReader } from "./arrival-scenery";
import { rockLook } from "@sidereal/content/star-systems";
import { LAB_INTERACTIONS } from "@sidereal/content/interactions";
import { isOwnersStorage } from "@sidereal/sim/fitted-storage";
import {
  containerSelection,
  containerSelectionForShip,
  prefabStorageSocketKey,
  storageObjectDetails,
} from "./container-selection";
import { interiorScopeFor } from "./interior-scope";
import { prefabSeatPresentation } from "./seated-presentation";
import { stancesOf } from "./crew-stance";
import {
  carriedTip,
  stationCrateTips,
  carryCommand,
  createCarry,
  liftCrateOffers,
  loadsOf,
  ownLoad,
} from "./crew-carry";
import { createStepUp } from "./step-up";
import {
  addBenchWork,
  createCrewWork,
  isShortWork,
  lockWorkOf,
  worksOf,
} from "./crew-work";
import { seatOnStation, ownSeat } from "./station-seat";
import {
  factionName,
  STATION_THING_PREFIX,
  groundItemDetails,
  stationObjectDetails,
  shipLineDetails,
  stationOutsideDetails,
} from "./station-objects";
import {
  boxAt,
  hasTipArea,
  ownSeatObject,
  personalTip,
  pointerOffers,
  projectedTips,
  readObjectTip,
  shownAction,
  type ObjectTip,
  type TipInput,
  type TipObject,
  type TipOffer,
} from "./object-tip";
import { fieldRecipe } from "@sidereal/content/field-bench";
import { fieldWorkDone } from "./field-bench";
import { heldFor, onePress } from "./one-press";
import { REACTOR_HAND_START_MS } from "@sidereal/sim/ship-power";
import {
  batteryReading,
  NO_POWER_NOTICE,
  powerNews,
  restingParts,
  roomPower,
  useShipStores,
} from "./ship-stores";
import { shipFuelGauges } from "./ship-fuel-gauges";
import {
  groundTips,
  shipTips,
  spaceTips,
  weaponStorageTips,
} from "./ship-tips";
import { stationGunTips } from "./station-gun-tips";
import { gunsOfStation } from "@sidereal/sim/ship-ammo-store";
import {
  readStationThingId,
  stationPieceRows,
  stationThingText,
} from "@sidereal/content/station-things";
import {
  beamForScene,
  pilesForScene,
  SALVAGE_DRONE_ENEMY_RADIUS_M,
  salvageDroneBays,
  salvageDronesForScene,
  salvageProjectors,
  shipSalvageBeams,
  shipSalvageTips,
  oreCollector,
  beamOf,
  deckSalvageTips,
  letGo,
  pilesInSpace,
  pullIn,
  salvageOnDeck,
  salvageTips,
} from "./salvage";
import { miningLasers } from "@sidereal/sim/mining";
import { activeMiningNotice, shipMiningTips } from "./mining";
import { tractorForScene, tractorNotice } from "./tractor-scene";
import { minedFind, miningForScene } from "./mining-scene";
import { TRACTOR_BEAM_LIMITS } from "@sidereal/sim/tractor-beam";
import {
  carriedCrate,
  crateTractorOffers,
  engagePersonalTractor,
  ownTractorLink,
  pullPersonalTractorCloser,
  isCrateStackedAbove,
  knownCrateContentsMassKg,
  releasePersonalTractor,
  rotatePersonalTractor,
  snapPersonalTractorToGrid,
  tractorBeamsForScene,
  tractorLanding,
} from "./tractor-beam-service";
import { BENCH_PANEL, READ_PANEL, stationTips } from "./station-tips";
import {
  consoleSiblings,
  createPageScreens,
  nearestLookedGlass,
  nextConsoleGlass,
  type PageOptions,
  pageScreenDetails,
  pageScreenThing,
  pageScreenTip,
  withGlasses,
  readPageThing,
  readScreenPanel,
  screenPanelFor,
  screenTitleOf,
  type ScreenStand,
} from "./page-screens";
import {
  stationSignKit,
  type ScreenSource,
  windowLooks,
} from "@sidereal/canvas-ui/screens";
import {
  brokenScreensFromRows,
  isScreenIdBroken,
  NO_BROKEN_SCREENS,
  pieceScreenIds,
  SCREEN_BROKEN_NOTICE,
} from "@sidereal/sim/broken-screens";
import { readableOn } from "@sidereal/content/station-readables";
import {
  machineScreens,
  type PageScreenPlace,
  shipPageScreens,
  stationPageScreens,
} from "@sidereal/sim/page-screens";
import { usableFromHere } from "@sidereal/content/screen-fit";
import { cargoCard, salvageHold, shipPlan } from "./grid-storage";
import type { BodyPose } from "@sidereal/sim/object-actions";
import { shipSeatPose } from "@sidereal/sim/prefab-seats";
import { stationHatches } from "@sidereal/sim/station-airlock";
import { stationSeatAt } from "@sidereal/sim/station-seats";
import { openComponentControlService } from "./component-control-service";
import { isCrewHere } from "./component-control-ship";
import { shipWindowOf } from "./ship-window";
import {
  openStationMap,
  remembersStation,
  roomsSeen,
  shipWayTo,
  stationMapOfPanel,
  stationMapPanel,
  stationRoomHere,
  stationWayTo,
  wayIsDone,
} from "./station-map-service";
import { roomStatesHere } from "./station-room-states";
import { reactionWarning } from "./reactions";
import { evacuationWarning } from "./station-evacuation";
import { LET_GO } from "@sidereal/sim/supercruise";
import { characterEffects, levelStart } from "@sidereal/sim/progression";
import {
  bodyOnScreen,
  chosenLead,
  questLead,
  shownFrom,
  type QuestLead,
} from "./quest-lead";
import { createKnowledge, type Knowledge } from "./knowledge";
import { createQuests, type QuestTarget } from "./quests";
import { createScenePlayer } from "./scene-player";
import { talkOfPanel } from "./npc-talk";
import { createTalk, type TalkMusicStep } from "./talk";
import {
  droneName,
  openDroneService,
  type FixtureAction,
  type StationSpot,
  stationWatchView,
  watchNotice,
} from "./station-arena";
import { shipPanelCameras, shipWirableCameras } from "./ship-screens";
import {
  screenFeedsOf,
  shipScreensView,
  stationPanelCameras,
  stationScreensView,
} from "./station-screens";
import { openBuildLineService } from "./build-line";
import {
  lineStores,
  machineTips,
  lookAtFactory,
  openMachineService,
  watchFactory,
} from "./station-factory";
import {
  airlockBearings,
  airlockCycleNow,
  hatchesNow,
  stationAirlockAction,
  stationHatchCues,
} from "./station-airlock";
import { createPanelPages } from "./panel-pages";
import { createServiceDesk } from "./service-desk";
import { stationBerthsNow } from "./station-berth-board";
import { stationSuppliesNow } from "./station-supply-board";
import { brokenEquipment, stationWaysView } from "./station-ways";
import {
  radioChart,
  radioSuffix,
  radioReply,
  radioResponse,
  radioNotice,
} from "./flight-calls";
import { pirateMark, pirateNotice } from "./pirate-notice";
import { stationAttackNotice, stationAttackReport } from "./station-attack";
import {
  chartedHarms,
  createHarmQuestion,
  hazardWarning,
  knownHazards,
  shieldNow,
  shieldOfDocument,
  shipLightning,
} from "./star-radiation";
import { shipShieldHazards } from "./shield-hazard-load";
import { inventoryView, inventoryAppearance } from "./inventory";
import { createCombatInput } from "./combat-input";
import { createOperationId } from "./operation-id";
import { readReducedFlash, writeReducedFlash } from "./reduced-flash";
import {
  createBodyEffects,
  isElectronics,
  nightVisionReady,
  readEffectAmount,
  writeEffectAmount,
  type BodyReading,
} from "./screen-effects";
import { readWindowColours, writeWindowColours } from "./window-colours";
import { factionTheme, placeTheme } from "@sidereal/content/world-screens";
import { readStationChatter, writeStationChatter } from "./station-chatter";
import { ideaInSpace, readIdeas, writeIdeas, type Idea } from "./ideas";
import { nextGoal, readMeans, withGoal } from "./goals";
import {
  activeAppearance,
  activeCharacter,
  CHARACTER_SLOTS,
  createCharacterSelector,
  createRosterReader,
  plainError,
} from "./character-roster";
import { carriedStacks } from "./carried-goods";
import { EXTINGUISHER, FIRE } from "@sidereal/sim/ship-fire";
import { combatNote, createReloadClock } from "./combat-status";
import { resolveWorldStart } from "./world-start";
import {
  objectDetails,
  interactionAction,
  interactionLabel,
  type EquipmentCatalog,
} from "./objects";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { SceneState, SpaceBodyState } from "@sidereal/render";
import {
  asPrepared,
  boardingAhead,
  ownShipAhead,
  ownShipDoor,
  type ShipInside,
} from "./station-boarding";
import {
  actionsInSight,
  combatActionsFromView,
  crewmatesFromViews,
  presentationLook,
} from "./crewmates";
import {
  evaBodiesForScene,
  evaModelOfDocument,
  hullBeside,
  hullPlanOfDocument,
  exteriorButtonAction,
  exteriorHatches,
  doorReadings,
  doorPanelCommands,
  exteriorLogicPresentation,
  evaScene,
  evaReserves,
  evaStatusLabel,
  breathSeconds,
  suitWarning,
  visorClosedItself,
  localAimAngle,
  airlockNotice,
  logicButtonAction,
  logicDoorStates,
  logicModelOfDocument,
  logicPanelLights,
  publishedExteriorModels,
  worldAimAngle,
} from "./eva";
import { deckWalkSpeeds } from "./walk-speeds";
import {
  createGameUI,
  carriedRefills,
  isEditableTarget,
  type ActionPress,
  type ObjectDetailsState,
  type GameUIState,
  type MenuService,
} from "@sidereal/canvas-ui";
/** Shooter feedback labels for structure hits (components use their catalogue name). */
const IMPACT_LABELS: Record<string, string> = {
  camera: "Security camera",
  character: "Crewmate",
  wall: "Wall",
  glass: "Glass",
  hull: "Hull",
  hatch: "Hatch",
  ship: "Ship hull",
};
const renderModulePreloader = createModulePreloader(
  () => import("@sidereal/render"),
);
export type GamePresentation = {
  state: EntryState;
  leaveGame?: () => Promise<void>;
  enter: (departing?: boolean, holdWorld?: boolean) => void;
  departed?: () => void;
  arrive?: () => void;
  moving?: () => boolean;
  cancel: (reason?: string) => void;
  /** These resolve to whether the server accepted the change. */
  select: (id: string) => Promise<boolean>;
  create: EntryActions["create"];
  customize: (look: CrewAppearance) => Promise<boolean>;
  /** In the world the connection dropped, or gave up for good. */
  outage?: "reconnecting" | "stopped";
  account: () => void;
  service: () => CanvasServiceView | undefined;
  /** The picture of the world that is loaded, for the settings before the game. */
  graphics: () => LiveGraphics | undefined;
  /** Flying, fighting, outside the ship or in a window: no moment for a message. */
  busy: () => boolean;
};
export default function App({
  canvasElement,
  onPresentation,
  onCanvasInvalidate,
  auth,
  accountName = "Development character",
  onSignOut = () => {},
}: {
  canvasElement: HTMLCanvasElement;
  onPresentation: (presentation: GamePresentation) => void;
  onCanvasInvalidate: () => void;
  auth?: GameAuthentication;
  accountName?: string;
  onSignOut?: () => void;
}) {
  const [frames] = useState(createFrameReport);
  const readArrival = useMemo(arrivalReader, []);
  const appStarted = frames.active ? performance.now() : undefined;
  const [sharedReview] = useState(() =>
    new URLSearchParams(location.search).has("sharedWorldReview"),
  );
  const [sharedEnabled] = useState(true);
  const [sharedPresentation] = useState(() => createSharedWorldPresentation());
  const sharedStore = sharedPresentation.store;
  const subscribeAdmission = useCallback(
    (listener: () => void) => sharedStore.subscribeTable("admission", listener),
    [sharedStore],
  );
  const getAdmission = useCallback(
    () => sharedStore.getTableSnapshot("admission"),
    [sharedStore],
  );
  const sharedAdmission = useSyncExternalStore(
    subscribeAdmission,
    getAdmission,
  )[0];
  const localShipId = useRef<string | undefined>(undefined);
  const crateGesture = useRef<ReturnType<typeof observeCrateDrag> | undefined>(
    undefined,
  );
  /** Whose map the player just took: said for a moment, and not offered again by the same sign. */
  const [takenMap, setTakenMap] = useState<{
    sign: string;
    name: string;
    news: boolean;
  }>();
  const [selectedObject, setSelectedObject] = useState<string>();
  const [objectMenuAt, setObjectMenuAt] =
    useState<GameUIState["objectMenuAt"]>();

  const [furnishingEdit, setFurnishingEdit] = useState<{
    placementId: string;
    name: string;
    mode: "move" | "delete";
    drag?: { press: PointerEvent; current: PointerEvent };
  }>();
  const [placementState, setPlacementState] = useState<ObjectPlacementState>();
  const placementAction = useRef<((action: string) => void) | undefined>(
    undefined,
  );
  const furnishingCancel = useRef<(() => void) | undefined>(undefined);
  const [localStanceActive, setLocalStanceActive] = useState(false);
  /** Asked for and not answered yet. */
  const [crouchWish, setCrouchWish] = useState<boolean>();
  const [vaultHere, setVaultHere] = usePolledState<boolean>(false);
  const [combatEnabled, setCombatEnabled] = useState(false);
  const [weaponGroup, setWeaponGroup] = useState(1);
  const [bindingChange, invalidateBindings] = useState(0);
  const [variant, setVariant] = useState<MissileVariant>("standard");
  const [warhead, setWarhead] = useState<"he" | "emp" | "cluster">("he");
  const [trigger] = useState(helmTrigger);
  const stopHelmFire = useRef<() => void>(undefined);
  const [autopilot] = useState(createAutopilot);
  const [starsOf] = useState(createStarChart);
  const [starCourse] = useState(createStarCourse);
  const [autopilotNotice] = useState(createAutopilotNotice);
  const [routeOf] = useState(createShipRoute);
  const [etaOf] = useState(createWaypointEta);
  const [worldSound] = useState(() => createWorldSound());
  const [pingView] = useState(createSensorPingView);
  useEffect(
    () => () => {
      gameAudio.setQuestMusic(undefined);
      gameAudio.update();
    },
    [],
  );
  const [cruise] = useState(createCruiseControl);
  const [continuity] = useState(createHelmContinuity);
  const [burner] = useState(createAfterburnerControl);
  const [spaceBrake] = useState(createSpaceBrakeControl);
  /** The canvas service panel opened from the system menu ("" when none). */
  const [servicePanel, setServicePanel] = useState(""),
    openPanel = servicePanel;
  /** What the player wears, for trying clothes on in a shop. */
  /** For the thanks of whoever sold it (#877). */
  const shopPurchase = useRef({ shopId: "", count: 0 });
  const shopLook = useRef({ look: {} as CrewAppearance, reducedMotion: false });
  /** On a hosted station: where the character stands, and what it opened. */
  /** The machine that the control window opens at. */
  const controlFocus = useRef("");
  /** The screen glass that opened a fixture panel (e.g. a station power console). */
  const panelScreen = useRef("");
  const dockFloor = useRef<DockFloor | undefined>(undefined);
  const stationSpot = useRef<StationSpot | undefined>(undefined),
    fixture = useRef<FixtureAction | undefined>(undefined);
  const servicePanelOpen = useRef("");
  const developerOpen = useRef(false),
    developerBuilt = useRef<() => string | undefined>(() => undefined);
  servicePanelOpen.current = furnishingEdit
    ? "furnishing-editor"
    : servicePanel || (developerOpen.current ? "developer" : "");
  const serviceDisplay = useRef<CanvasServiceView | undefined>(undefined);
  type InventoryRequest = Parameters<typeof openInventoryOperations>[3];
  const supplyRequest = useRef<InventoryRequest>(undefined);
  /** The way a map kiosk lit on the floor, for this player only. */
  const [stationWayLit, setStationWayLit] = useState<StationGuide>();
  const stationWayRef = useRef<StationGuide>(undefined);
  stationWayRef.current = stationWayLit;
  /** The way that a followed quest lit. Any other one is a destination of the player. */
  const jobWayRef = useRef<StationGuide>(undefined);
  /** A held world-view press that opens the cargo service straight into a move. */
  const cargoDrag = useRef<CargoServiceHost["drag"]>(undefined);
  const closeServicePanel = useCallback(() => {
    supplyRequest.current = undefined;
    cargoDrag.current = undefined;
    panelScreen.current = "";
    setServicePanel("");
  }, []);
  /** Pages of wall panels that no window has. */
  const panelPages = useRef<ReturnType<typeof createPanelPages>>(undefined);
  /** A large screen near the player that is usable from where they stand. */
  const [screenHere, setScreenHere] = usePolledState<string>(""),
    screenHereRef = useRef(""),
    dismissedScreenHere = useRef(""),
    keyboardGlass = useRef<string | undefined>(undefined),
    /** The screens on this deck, and in which of the two ways the one above is used. */
    screenPlaces = useRef<readonly PageScreenPlace[]>([]),
    brokenScreensRef = useRef<ReadonlySet<string>>(NO_BROKEN_SCREENS),
    screenStand = useRef<ScreenStand>("window"),
    screenDisplay = useRef(false);
  screenHereRef.current = screenHere;
  const pageScreens = useMemo(
    () =>
      createPageScreens({
        view: () => view.current ?? undefined,
        leave: () => {
          if (servicePanelOpen.current) {
            closeServicePanel();
            return;
          }
          const hereId = readScreenPanel(screenHereRef.current)?.id ?? "";
          if (hereId) {
            dismissedScreenHere.current = hereId;
            screenStand.current = "window";
            setScreenHere("");
          }
        },
        heard: (sound, id, text) =>
          worldSound.screen(
            sound,
            screenPlaces.current.find((p) => p.id === id),
            text,
          ),
        goods: (shopId) => goodsOnShow(connection.current ?? undefined, shopId),
        own: (id, page) => panelPages.current?.(id, page),
        reducedMotion: () => sceneState.current.reducedMotion ?? false,
      }),
    [closeServicePanel, worldSound, setScreenHere],
  );
  const shownPanel = openPanel || screenHere;
  const openDeveloper = useRef<() => unknown>(() => {});
  const openBuilder = useRef(async () => {});
  /** A ship stands on the bench of the ship builder: nothing of the world around it is drawn. */
  const onBench = useRef(false);
  const closeFurnishingPlacement = useCallback(() => {
    setFurnishingEdit(undefined);
    setPlacementState(undefined);
  }, []);
  const [status, setStatus] = useState("connecting"),
    [error, showError] = useState("");
  const [errorNote] = useState(() =>
      createErrorNote(showError, () => !live.current.ready),
    ),
    setError = errorNote.say;
  useEffect(() => errorNote.dispose, [errorNote]);
  const openServicePanel = useCallback(
    (name: string, supplyId?: InventoryRequest) => {
      if (name === "developer") return void openDeveloper.current();
      if (name === "training") {
        window.open(
          location.pathname + "?training=station&from=game",
          "_blank",
          "noopener,noreferrer",
        );
        return;
      }
      const person = talkOfPanel(name);
      if (person) return talk.start(person);
      const screenOpen = readScreenPanel(name);
      if (screenOpen) {
        if (isScreenIdBroken(brokenScreensRef.current, screenOpen.id)) {
          setError(SCREEN_BROKEN_NOTICE);
          return;
        }
        dismissedScreenHere.current = "";
        keyboardGlass.current = undefined;
      }
      if (
        name === "component-control" &&
        panelScreen.current &&
        isScreenIdBroken(brokenScreensRef.current, panelScreen.current)
      ) {
        panelScreen.current = "";
        setError(SCREEN_BROKEN_NOTICE);
        return;
      }
      supplyRequest.current = supplyId;
      cargoDrag.current = undefined;
      furnishingCancel.current?.();
      setFurnishingEdit(undefined);
      setPlacementState(undefined);
      if (name === "cargo" || name === "build-line") setInterior(true);
      setServicePanel(name);
    },
    [],
  );
  const onSignOutRef = useRef(onSignOut);
  onSignOutRef.current = onSignOut;
  // Legacy stock-ship inspection catalog is retired with its assets (see below).
  const [equipmentCatalog] = useState<EquipmentCatalog>();
  const appearanceWrites = useRef(Promise.resolve());
  const [line, setLine] = useState<Extract<EntryState, { kind: "waiting" }>>();
  const [harmQuestion] = useState(() => createHarmQuestion());
  const [revision, refresh] = useState(0),
    [interior, setInterior] = useState(true),
    [outsideViewHint, setOutsideViewHint] = useState(false);
  const [movementSync] = useState(() =>
    createMovementSync(() => refresh((v) => v + 1), {
      onFlush: () => flushSync(() => refresh((v) => v + 1)),
    }),
  );
  const syncToken = movementSync.beginRender();
  const movementSyncCaptured = useRef(false);
  // Registered before createGameUI and listenForPlayer so capture-phase input
  // flushes run before any UI or game handler reads state.
  useEffect(
    () =>
      bindMovementSyncFlush(movementSync, {
        isMovementKey: (event) =>
          isMovementKeyEvent(event, (code) =>
            playerControls.bindings.forKey(code, playerControls.situation()),
          ),
      }),
    [movementSync],
  );
  const [vistaId, setVistaId] = useState(() => DEFAULT_SPACE_VISTA);
  const [reducedMotion, setReducedMotion] = useState(lessMotion);
  const [flashChoice, setFlashChoice] = useState(readReducedFlash);
  const reducedFlash = flashChoice ?? reducedMotion;
  const [effectAmount, setEffectAmount] = useState(readEffectAmount);
  const helmNightVision = useRef(false);
  const bodyReading = useRef<BodyReading | undefined>(undefined);
  const [bodyEffects] = useState(() =>
    createBodyEffects(
      () => bodyReading.current,
      () => helmNightVision.current,
    ),
  );
  const [windowColours, setWindowColours] = useState(readWindowColours);
  const [floorDirections, setFloorDirections] = useState(savedFloorDirections);
  const [chatter, setChatter] = useState(readStationChatter);
  const [ideas, setIdeas] = useState(readIdeas);
  // The pages before the game have the same settings.
  useEffect(
    () =>
      onSettingsChanged(() => {
        setReducedMotion(lessMotion());
        setFlashChoice(readReducedFlash());
        setEffectAmount(readEffectAmount());
        setWindowColours(readWindowColours());
        setChatter(readStationChatter());
        setFloorDirections(savedFloorDirections());
        setIdeas(readIdeas());
        gui.current?.settingsChanged();
        refresh((v) => v + 1);
      }),
    [],
  );
  const spaceIdea = useRef<Idea | undefined>(undefined);
  const goal = useRef<string | undefined>(undefined);
  /** On a station the server does not send the inside of the own ship: what it was there still counts. */
  const goalShip = useRef<Parameters<typeof readMeans>[2]>(undefined);
  const skillShip = useRef<{
    characterId: string;
    parts: ReturnType<typeof shipSkillParts>;
  }>(undefined);
  const [loadedSceneKey, setLoadedSceneKey] = useState<string>();
  const [worldReady, setWorldReady] = useState(false);
  /** The ship or station whose rooms are built and on the picture. */
  const [shownDeck, setShownDeck] = useState<string>();
  const [loadFailure, setLoadFailure] = useState<string>();
  const loadingRef = useRef(true);
  const [enteredWorld, setEnteredWorld] = useState(false);
  /** Play was pressed; the world opens once it has loaded. */
  const [entering, setEntering] = useState<{
    id: string;
    departing: boolean;
    holdWorld: boolean;
  }>();
  const [entryBusy, setEntryBusy] = useState<"select" | "create" | "save">();
  const [entryError, setEntryError] = useState("");
  const [roster] = useState(createRosterReader);
  const lastCreation = useRef({ request: "", operationId: "" });
  const wasReady = useRef(false);
  const entryBlocked = useRef(true);
  entryBlocked.current = !enteredWorld;
  const enteringRef = useRef(false);
  enteringRef.current = !!entering;
  const pausedRef = useRef(false);
  // HUD-only reload label timing (see combat-status.ts).
  const reloadClock = useRef(createReloadClock());
  const medkitClock = useRef(createMedkitClock());
  const abilityClock = useRef(createAbilityClock());
  const repairClock = useRef(createHandRepairClock());
  const effectClock = useRef(createEffectClock());
  const substanceClock = useRef(createSubstanceClock());
  const [modelStatus, setModelStatus] = useState("Loading vessel"),
    [pending, setPending] = useState(false);
  const connection = useRef<DbConnection | null>(null);
  const [deliveryShips] = useState(() =>
    createDeliveryShips(sharedStore, () => connection.current),
  );
  const connectionEpoch = useRef(0);
  const combatInputRef = useRef<ReturnType<typeof createCombatInput> | null>(
    null,
  );
  const [rejoinTry, setRejoinTry] = useState(0);
  const rejoinInFlight = useRef<{
    conn: DbConnection;
    connectionId: string;
    actorId: string;
  } | null>(null);
  const clearControlsRef = useRef<() => void>(() => {});
  const fieldBodiesCache = useMemo(
    () =>
      createVersionedCache((conn: DbConnection | null) => {
        if (!conn) return [];
        const veins = new Map(
          [...(conn.db.nearbyFieldRockVeins?.iter() ?? [])].map((v) => [
            v.rockId,
            v.veinAppearance,
          ]),
        );
        const skins = new Map(
          [...(conn.db.nearbyRockShapes?.iter() ?? [])].map(
            ({ rockId, skin }) => [rockId, skin],
          ),
        );
        return [...conn.db.nearbyFieldAsteroids.iter()].map((r) => {
          const veinLook = veins.get(r.id);
          return {
            id: r.id,
            key: r.id,
            shipId: "",
            kind: "asteroid",
            fieldRock: true,
            appearance:
              veinLook && veinLook !== "none" ? veinLook : rockLook(r.systemId),
            skin: skins.get(r.id),
            x: r.x,
            y: r.y,
            height: r.height,
            radius: r.radius,
            seed: r.seed,
            vx: 0,
            vy: 0,
            heading: 0,
            omega: 0,
            massKg: 0,
            tick: 0n,
          };
        });
      }),
    [],
  );
  const remoteExhaustCache = useMemo(
    () =>
      createVersionedCache((conn: DbConnection | null) =>
        remoteExhaustByShip(conn?.db.visibleShipExhaust.iter() ?? []),
      ),
    [],
  );
  const remoteRedlineCache = useMemo(
    () =>
      createVersionedCache((conn: DbConnection | null) =>
        remoteRedlineShips(conn?.db.visibleShipExhaust.iter() ?? []),
      ),
    [],
  );
  const runningDarkCache = useMemo(
    () =>
      createVersionedCache(
        (conn: DbConnection | null) =>
          new Set(
            Array.from(
              conn?.db.visibleShipsRunningDark.iter() ?? [],
              (row) => row.shipId,
            ),
          ),
      ),
    [],
  );
  const shipLampsCache = useMemo(
    () =>
      createVersionedCache((conn: DbConnection | null) =>
        shipLampStates(
          conn?.db.visibleShipLamps.iter() ?? [],
          conn?.db.visibleShipLampAims.iter() ?? [],
        ),
      ),
    [],
  );
  const shipCoversCache = useMemo(
    () =>
      createVersionedCache(
        (conn: DbConnection | null) =>
          new Map(
            Array.from(
              conn?.db.visibleShipCovers.iter() ?? [],
              (row) => [row.shipId, row.kinds] as const,
            ),
          ),
      ),
    [],
  );
  const shipWoundsCache = useMemo(
    () =>
      createVersionedCache(
        (conn: DbConnection | null) =>
          new Map(
            Array.from(
              conn?.db.visibleShipWounds.iter() ?? [],
              (row) => [row.shipId, row.wounds] as const,
            ),
          ),
      ),
    [],
  );
  const exteriorLogicCache = useMemo(
    () =>
      createVersionedCache((conn: DbConnection | null) =>
        exteriorLogicPresentation(
          conn?.db.visibleShipDescriptions.iter() ?? [],
          conn?.db.visibleShipLogic.iter() ?? [],
        ),
      ),
    [],
  );
  useEffect(() => {
    // From here on the way in waits for the server and not for the program.
    void renderModulePreloader.load().then(
      () => loadProgress.end("program"),
      () => undefined,
    );
  }, []);
  const movementControl = useRef<ReturnType<
    typeof createMovementControl<DbConnection>
  > | null>(null);
  /** Movement commands sent so far, to know whether an answer is the newest one's. */
  const walkOrder = useRef(0);
  const [attackQueueNotice, setAttackQueueNotice] = useState("");
  const attackQueueNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const showAttackQueueNotice = (text: string) => {
    if (attackQueueNoticeTimer.current) {
      clearTimeout(attackQueueNoticeTimer.current);
      attackQueueNoticeTimer.current = null;
    }
    setAttackQueueNotice(text);
    if (text) {
      attackQueueNoticeTimer.current = setTimeout(() => {
        attackQueueNoticeTimer.current = null;
        setAttackQueueNotice("");
      }, 4000);
    }
  };
  useEffect(
    () => () => {
      if (attackQueueNoticeTimer.current) {
        clearTimeout(attackQueueNoticeTimer.current);
      }
    },
    [],
  );
  const walkFloor = useRef(
    createWalkFloor<DbConnection>({
      now: () => performance.now(),
      tell: (c, floorId) => c.reducers.setWalkFloor({ floorId }),
    }),
  );
  useEffect(() => {
    const control = createMovementControl<DbConnection>({
      claim: (c) => c.reducers.claimInputControl({}),
      release: (c) =>
        c.isActive ? c.reducers.releaseInputControl({}) : Promise.resolve(),
      onError: (e) => setError(cargoFailure(e)),
      onSilent: (c) => c.disconnect(),
    });
    movementControl.current = control;
    return () => {
      control.dispose();
      movementControl.current = null;
    };
  }, []);
  const session = useRef<ReturnType<
    typeof createConnectionSession<DbConnection>
  > | null>(null);
  const canvas = useRef<HTMLCanvasElement>(canvasElement);
  const view = useRef<Awaited<
    ReturnType<(typeof import("@sidereal/render"))["createWorld"]>
  > | null>(null);
  const gui = useRef<ReturnType<typeof createGameUI> | null>(null);
  const [talk] = useState(() =>
    createTalk({
      connection: () => connection.current,
      spot: () => stationSpot.current,
      guide(room) {
        const spot = stationSpot.current;
        if (spot) setStationWayLit(stationWayTo(spot, room));
      },
      openShop: (panel) => openServicePanel(panel),
      closeShop: () => closeServicePanel(),
      failed: (reason) => setError(cargoFailure(reason)),
      asked: () => setError(""),
      reply: (body) => {
        const owner = live.current.actor?.id,
          sentMicros = BigInt(Date.now()) * 1000n;
        return () => {
          if (owner && live.current.actor?.id === owner)
            gui.current?.chatNote({ name: "You", body, sentMicros });
        };
      },
      still: () => sceneState.current.reducedMotion ?? false,
      changed: () => gui.current?.invalidate(),
      // The music player that can do this comes with the soundplan.
      music: (step) =>
        (
          gameAudio as { setTalkMusic?(step?: TalkMusicStep): void }
        ).setTalkMusic?.(step),
    }),
  );
  useEffect(() => () => talk.dispose(), [talk]);
  const questMusicRef = useRef<string | undefined>(undefined);
  const questWayRef = useRef<QuestLead>({});
  const chosenLeadRef = useRef<QuestLead["deck"]>(undefined);
  /** Where something of a quest lies in space, wherever the player is now. */
  const questInSpaceRef = useRef<(target: QuestTarget) => QuestLead["space"]>(
    () => undefined,
  );
  const sceneMusicRef = useRef<string | undefined>(undefined);
  const syncStoryMusic = () => {
    gameAudio.setQuestMusic(sceneMusicRef.current ?? questMusicRef.current);
  };
  const [quests] = useState(() =>
    createQuests({
      connection: () => connection.current,
      spot: () => stationSpot.current,
      guide(room) {
        const spot = stationSpot.current,
          way = spot && stationWayTo(spot, room);
        if (way) setStationWayLit((jobWayRef.current = way));
        return !!way;
      },
      ownWay: () =>
        !!stationWayRef.current && stationWayRef.current !== jobWayRef.current,
      chart(target) {
        const place = questInSpaceRef.current(target);
        return (
          !!place &&
          !!gui.current?.showOnChart({ x: place.x, y: place.y, across: 6000 })
        );
      },
      who: () => {
        const c = connection.current;
        return c?.isActive ? activeCharacter(c.db)?.id : undefined;
      },
      newcomer: () => {
        const [row] = connection.current?.db.ownProgress.iter() ?? [];
        // The first jobs alone lead to level 3, and there is more work than those.
        return !!row && Number(row.experience) < levelStart(5);
      },
      idea: () => spaceIdea.current,
      knowledge: (): Knowledge => knowledge,
      setMusic(track) {
        questMusicRef.current = track;
        syncStoryMusic();
      },
      failed: (reason) => setError(cargoFailure(reason)),
      changed: () => gui.current?.invalidate(),
    }),
  );
  const systemIdRef = useRef<string | undefined>(undefined);
  const [knowledge] = useState(() =>
    createKnowledge({
      connection: () => connection.current,
      who: () => {
        const c = connection.current;
        return c?.isActive ? activeCharacter(c.db)?.id : undefined;
      },
      plan: () => stationSpot.current?.station.planId,
      systemId: () => systemIdRef.current,
      follows: (topic): boolean => quests.followsLead(topic),
      chart: ({ x, y, radiusM }) =>
        !!gui.current?.showOnChart({ x, y, across: radiusM * 3 }),
      onEvent(event) {
        if (event.kind === "fact")
          quests.announce("You learned something", event.text);
        else if (event.kind === "lead")
          quests.announce(
            `New lead: ${event.name}`,
            "There is an area to search on your map",
          );
        gui.current?.invalidate();
      },
      failed: (reason) => setError(cargoFailure(reason)),
    }),
  );
  const [scenePlayer] = useState(() =>
    createScenePlayer({
      connection: () => connection.current,
      spot: () => stationSpot.current,
      guide(room) {
        const spot = stationSpot.current;
        if (spot) setStationWayLit(stationWayTo(spot, room));
      },
      playerName: () => {
        const cNow = connection.current;
        return (cNow && activeCharacter(cNow.db)?.name) || "Visitor";
      },
      playerOrigin: () => {
        const st = sceneState.current;
        const spot = stationSpot.current;
        if (!spot) return undefined;
        return {
          x: st.localX,
          y: st.localY,
          deck: spot.deck,
          facing: view.current?.playerFacing() ?? 0,
        };
      },
      reducedMotion: () => sceneState.current.reducedMotion ?? false,
      setMusic(track) {
        sceneMusicRef.current = track;
        syncStoryMusic();
      },
      failed: (reason) => setError(cargoFailure(reason)),
      changed: () => gui.current?.invalidate(),
    }),
  );
  useEffect(() => () => scenePlayer.dispose(), [scenePlayer]);
  const questLogOpen = useRef(false);
  /** Where the log opens the next time. */
  const questLogAt = useRef<Parameters<typeof quests.open>[1]>(undefined);
  useEffect(
    () => (shopOfPanel(servicePanel) ? () => talk.goodsClosed() : undefined),
    [talk, servicePanel],
  );
  const sceneState = useRef<SceneState>({
    vx: 0,
    vy: 0,
    flightActuators: [],
    heading: 0,
    x: 0,
    y: 0,
    localX: 0,
    localY: PILOT_LAYOUT.station.y,
    interior: false,
    inspect: false,
    grid: false,
    seated: false,
    sprinting: false,
    vistaId,
    reducedMotion,
    reducedFlash,
    bodies: [] as SpaceBodyRow[],
  });
  const connectionError = useRef("");
  const installedSceneKey = useRef<string | undefined>(undefined);
  const deckViewRestoration = useRef(createDeckViewRestoration());
  const acceptedSceneKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    const pageKey = gameplayPageKey();
    const active = createConnectionSession(
      (change, onStatus, sessionAuth) => {
        let created: ReturnType<typeof connect> | undefined;
        created = connect(
          (domains, tables) => {
            // Remote exhaust and asteroid field rows are read only by the renderer
            // via domain-versioned caches, so skip React/CanvasUI refreshes for them.
            if (
              !domains ||
              UI_REACTIVE_DOMAINS.some((domain) => domains.has(domain))
            ) {
              if (!created || created !== connection.current) {
                change();
                return;
              }
              if (tables && movementSync.tryHandle(tables)) return;
              movementSync.disarm();
              change();
            }
          },
          onStatus,
          sessionAuth,
          pageKey,
        );
        return created;
      },
      (c) => {
        if (connection.current !== c) {
          movementSync.disarm();
          clearControlsRef.current();
        }
        connection.current = c;
        sharedPresentation.select(
          sharedEnabled ? getSharedWorldBinding(c)?.store : undefined,
        );
      },
      (s, e, waiting) => {
        setLine(
          waiting
            ? {
                kind: "waiting",
                place: waiting.place,
                total: waiting.total,
                paused: waiting.paused,
                cancel: () => {
                  const leave = () => onSignOutRef.current();
                  void waiting.cancel().then(leave, leave);
                },
              }
            : undefined,
        );
        if (s !== "ready") {
          movementSync.disarm();
          clearControlsRef.current();
        }
        setStatus(s);
        if (e) {
          connectionError.current = e;
          setError(e);
        } else if (s === "ready") {
          const gone = connectionError.current;
          setError((previous) =>
            previous === gone || previous === "Connection lost."
              ? ""
              : previous,
          );
        }
      },
      () => {
        refresh((v) => v + 1);
      },
      auth,
    );
    session.current = active;
    return () => {
      session.current = null;
      movementSync.dispose();
      active.dispose();
      // Detach the old socket. Fast Refresh can re-run this effect while keeping
      // its state object; permanently disposing that object would hide all contacts.
      sharedPresentation.select(undefined);
    };
  }, []);
  useEffect(() => {
    if (connectionError.current !== GAMEPLAY_BUSY)
      session.current?.authenticate(auth);
  }, [auth?.token]);
  const signedIn = !!auth?.token;
  useEffect(() => {
    if (!signedIn && status !== "ready") return;
    // The server still has to say where the player stands; these files are needed anywhere.
    void renderModulePreloader.load().then(
      ({ fetchWorldFiles }) => fetchWorldFiles(),
      () => undefined,
    );
  }, [signedIn, status === "ready"]);
  const c = connection.current;
  // Keep heavy 3D world creation off the main thread while browsing the roster
  // and while the departure beam plays: non-blocking file prefetches and
  // off-thread hashing stay active meanwhile, and building starts once the beam
  // finishes (or immediately when reduced motion skips it) and then outlives
  // connection drops until the account changes.
  const worldKey = c?.identity?.toHexString();
  const startedKey = useRef<string | undefined>(undefined);
  const { nextStartedKey, worldStarted } = resolveWorldStart({
    status,
    worldKey,
    startedKey: startedKey.current,
    entering: !!entering,
    departing: !!entering?.holdWorld,
    enteredWorld,
  });
  startedKey.current = nextStartedKey;
  useEffect(() => {
    if (!c) return;
    // The page of a screen is a window of the player's on a glass in the world.
    const onScreen = readScreenPanel(shownPanel),
      servicePanel = onScreen?.panel ?? shownPanel,
      machine =
        onScreen?.page === "machine"
          ? readStationThingId(onScreen.id)?.id
          : undefined;
    const invalidate = () => {
      gui.current?.invalidate();
      if (onScreen) pageScreens.changed();
      onCanvasInvalidate();
    };
    const options = {
      close: closeServicePanel,
      invalidate,
      error: setError,
      canvas: () => canvas.current,
    };
    /** The deck under the pointer, for placing things on it. */
    const deck = {
      canvas: canvas.current,
      renderer: () =>
        live.current.canDeck &&
        live.current.uiState.interior &&
        !entryBlocked.current &&
        !loadingRef.current
          ? (view.current ?? undefined)
          : undefined,
      blocked: () => gui.current?.pointerBlocked() ?? true,
    };
    function openService(connection: NonNullable<typeof c>) {
      if (
        servicePanel === "ship-rights" ||
        servicePanel.startsWith("ship-rights/")
      )
        return openShipRights(
          connection,
          closeServicePanel,
          invalidate,
          servicePanel.split("/")[1],
        );
      const map = stationMapOfPanel(servicePanel);
      if (map)
        return openStationMap({
          ...map,
          db: () => connection.db,
          spot: () => stationSpot.current,
          take: (fixtureId) =>
            connection.reducers.takeStationMap({ fixtureId }),
          guiding: () => stationWayRef.current,
          questPins: () => quests.pins(),
          states: () => roomStatesHere(connection.db, stationSpot.current),
          ownShip: () =>
            ownShipAt(connection.db, stationSpot.current?.station.stationId),
          guide: (room, ship) => {
            const spot = stationSpot.current,
              { db } = connection,
              stationId = spot?.station.stationId,
              seen =
                stationId === undefined ? undefined : roomsSeen(db, stationId),
              berth = ship ? ownShipAt(db, stationId)?.berth : undefined;
            setStationWayLit(
              !room || !spot || !seen
                ? undefined
                : berth
                  ? shipWayTo(spot, berth, seen)
                  : stationWayTo(spot, room, seen),
            );
            invalidate();
          },
          space: () => {
            closeServicePanel();
            serviceDisplay.current = undefined;
            gui.current?.openChart();
          },
          close: closeServicePanel,
          reducedMotion: () => sceneState.current.reducedMotion ?? false,
        });
      const shop = shopOfPanel(servicePanel);
      if (shop)
        return openStationShopService(connection, shop.shopId, {
          definitionId: shop.definitionId,
          spot: () => stationSpot.current,
          bought: (shopId) => {
            const { count } = shopPurchase.current;
            shopPurchase.current = { shopId, count: count + 1 };
          },
          close: closeServicePanel,
          talk: () => talk.behind(shop.shopId),
          service: (shopId) =>
            shopId === SHIP_BUILD_SHOP_ID
              ? {
                  label: "Change your ship",
                  short: "Your ship",
                  run: () => openBuilder.current(),
                }
              : undefined,
          invalidate,
          inventory: () => inventoryView(connection, live.current.ready),
          look: () => shopLook.current.look,
          reducedMotion: () => shopLook.current.reducedMotion,
        });
      if (servicePanel.startsWith(READ_PANEL))
        return {
          display: knowledge.open(
            servicePanel.slice(READ_PANEL.length),
            closeServicePanel,
            () => openServicePanel("quests"),
          ),
          dispose: () => knowledge.stop(),
        };
      if (servicePanel.startsWith("own-station:"))
        return openOwnStationService(
          connection,
          closeServicePanel,
          invalidate,
          () => openBuilder.current(),
          { shipId: servicePanel.slice("own-station:".length) },
        );
      switch (servicePanel) {
        case "inventory-operations":
          return openInventoryOperations(
            connection,
            closeServicePanel,
            invalidate,
            supplyRequest.current,
          );
        case "cargo": {
          const drag = cargoDrag.current;
          cargoDrag.current = undefined;
          return openCargoService(connection, closeServicePanel, invalidate, {
            ...deck,
            drag,
            reject: setError,
            buildLine: () => setServicePanel("build-line"),
            openStorage: (id) => gui.current?.openContainer(id) ?? false,
          });
        }
        case "build-line":
          return openBuildLineService(
            connection,
            closeServicePanel,
            invalidate,
            deck,
          );
        case "place-station-core":
          return openOwnStationService(
            connection,
            closeServicePanel,
            invalidate,
            () => openBuilder.current(),
            { mode: "place" },
          );
        case "own-station":
          return openOwnStationService(
            connection,
            closeServicePanel,
            invalidate,
            () => openBuilder.current(),
          );
        case "atmosphere":
          return openAtmosphereService(
            connection,
            closeServicePanel,
            invalidate,
          );
        case BENCH_PANEL:
          return openBenchRepair(
            connection,
            stationSpot.current?.station.stationId ?? "",
            { close: closeServicePanel, invalidate },
          );
        case "contraband":
          return openContrabandService(connection, {
            close: closeServicePanel,
            invalidate,
            inventory: () => inventoryView(connection, live.current.ready),
          });
        case "dock-load":
        case "dock-unload":
          return openDockCrane(
            connection,
            servicePanel === "dock-load",
            closeServicePanel,
            invalidate,
            (floor) => {
              dockFloor.current = floor;
            },
          );
        case "crane": {
          const station = () =>
            stationSpot.current && hostedStation(stationSpot.current.station);
          return openCraneService(connection, fixture.current!.id, {
            close: closeServicePanel,
            invalidate,
            station,
          });
        }
        case "research":
          return openResearchService(connection, {
            close: closeServicePanel,
            invalidate,
            inventory: () => inventoryView(connection, live.current.ready),
          });
        case "law":
          return openLawService(connection, {
            close: closeServicePanel,
            invalidate,
            inventory: () => inventoryView(connection, live.current.ready),
            here: () => {
              const spot = stationSpot.current;
              return (
                spot && {
                  planId: spot.station.planId,
                  room: hostedStation(spot.station)?.roomAt(
                    spot.deck,
                    spot.x,
                    spot.y,
                  )?.id,
                }
              );
            },
          });
        case "component-control":
          return openComponentControlService(connection, {
            close: closeServicePanel,
            invalidate,
            onStation: !!stationSpot.current,
            station: () => stationSpot.current,
            focus: controlFocus.current,
          });
        case "eva-links":
          return openEvaLinksService(
            connection,
            closeServicePanel,
            invalidate,
            (body) => gui.current?.chatNote({ name: "You", body }),
          );
        case "eva-suit":
          return openEvaSuitService(connection, closeServicePanel, invalidate);
        case "ship-systems":
          return openShipSystemsService(connection, {
            ...options,
            rights: () => openServicePanel("ship-rights"),
            services() {
              closeServicePanel();
              gui.current?.openMenu("Ship");
            },
            openRepairStock: (deviceId) => {
              closeServicePanel();
              gui.current?.openRepairStock(deviceId);
            },
          });
        case "drones":
          return openDroneService(
            connection,
            closeServicePanel,
            invalidate,
            onScreen?.page === "scores" ||
              (!onScreen && fixture.current?.label === "Damage board")
              ? "board"
              : "setup",
            () =>
              String(
                inventoryView(connection, live.current.ready)?.revision ?? 0,
              ),
          );
        case "machine":
          return openMachineService(
            connection,
            closeServicePanel,
            () => machine ?? fixture.current?.id ?? "",
            Date.now,
            async (containerId) => {
              await untilOpen(containerId);
              closeServicePanel();
            },
          );
        case "account":
          return openAccountService(connection, {
            name: accountName,
            oidc: !!auth,
            close: closeServicePanel,
            signOut: () => onSignOutRef.current(),
            invalidate,
          });
        case "wallet":
          return openWalletService(connection, closeServicePanel);
        case "quests":
          questLogOpen.current = true;
          return {
            display: quests.open(closeServicePanel, questLogAt.current),
            dispose: () => {
              questLogOpen.current = false;
              questLogAt.current = undefined;
            },
          };
      }
    }
    const panel = onScreen && panelPages.current?.(onScreen.id, onScreen.page),
      service = panel
        ? { display: undefined, page: () => panel, dispose() {} }
        : openService(c);
    if (!service) {
      if (stationMapOfPanel(servicePanel)) closeServicePanel();
      return;
    }
    const source =
      onScreen && "page" in service
        ? (service.page as (options: PageOptions) => ScreenSource | undefined)({
            jobsOnly: onScreen.page === "jobs",
            window: () =>
              machine
                ? openFixture({ id: machine, service: "machine", label: "" })
                : setServicePanel(onScreen.panel),
            change: invalidate,
          })
        : undefined;
    screenDisplay.current = !!source;
    if (source) {
      const here = tipsOnce(),
        siblings = consoleSiblings(screenPlaces.current, onScreen!.id).filter(
          (place) =>
            place.id === onScreen!.id ||
            !!readPageThing(here?.object(pageScreenThing(place.id)))?.usable,
        ),
        next =
          siblings.length > 1
            ? nextConsoleGlass(siblings, onScreen!.id, 1)
            : undefined,
        switchTo = (target: PageScreenPlace | undefined) => {
          if (
            target &&
            readPageThing(tipsOnce()?.object(pageScreenThing(target.id)))
              ?.usable
          )
            openServicePanel(screenPanelFor(target));
        };
      pageScreens.open(
        onScreen!.id,
        source,
        next
          ? {
              label: screenTitleOf(next.page),
              run: () => switchTo(next),
              step: (by) =>
                switchTo(nextConsoleGlass(siblings, onScreen!.id, by)),
            }
          : undefined,
      );
    }
    // Where a page is used is decided below, without making it again.
    serviceDisplay.current =
      source || !service.display
        ? undefined
        : {
            ...service.display,
            allowWalking:
              [
                "eva-suit",
                "eva-links",
                "ship-systems",
                "component-control",
                "atmosphere",
                "inventory-operations",
                "cargo",
                "build-line",
                "drones",
                "machine",
                "contraband",
                BENCH_PANEL,
                "research",
                "crane",
                "law",
                "wallet",
                "quests",
              ].includes(servicePanel) ||
              !!shopOfPanel(servicePanel) ||
              servicePanel.startsWith(READ_PANEL),
          };
    invalidate();
    // These rows can change without any HUD change, e.g. a visitor flies into boarding range.
    const unlisten = shopOfPanel(servicePanel)
      ? getDomainRevisionHandle(c)?.subscribe(["inventory"], invalidate)
      : servicePanel === "eva-links" || servicePanel.startsWith("ship-rights")
        ? getDomainRevisionHandle(c)?.subscribe(
            ["eva", "admission"],
            invalidate,
          )
        : undefined;
    return () => {
      unlisten?.();
      if (source) pageScreens.close();
      service.dispose();
      serviceDisplay.current = undefined;
      invalidate();
    };
  }, [
    c,
    shownPanel,
    closeServicePanel,
    accountName,
    !!auth,
    onCanvasInvalidate,
  ]);
  /** The page that is open now is used close before its glass, or from here. */
  const usesScreen = !!readScreenPanel(openPanel);
  useEffect(() => {
    if (!screenDisplay.current) return;
    serviceDisplay.current = pageScreens.stand(
      usesScreen ? "used" : screenStand.current,
    );
    onCanvasInvalidate();
    if (!usesScreen) return;
    // A nearby preview alone never claims the glass.
    const glass = readScreenPanel(openPanel)?.id;
    const using =
      c && glass && screenPlaces.current.some((p) => p.id === glass);
    if (using)
      void c.reducers
        .setScreenUse({ screenId: glass! })
        .catch((err: unknown) => {
          if (String(err).includes(SCREEN_BROKEN_NOTICE)) {
            closeServicePanel();
            setError(SCREEN_BROKEN_NOTICE);
          }
        });
    // Read from the data: nothing draws the interface again for a step.
    const from = c && activeCharacter(c.db),
      activePlace = screenPlaces.current.find((p) => p.id === glass);
    // Whoever walks away or steps out of reach leaves the screen.
    const watch = setInterval(() => {
      const at = c && activeCharacter(c.db);
      if (
        !from ||
        at?.shipId !== from.shipId ||
        Math.hypot(at.localX - from.localX, at.localY - from.localY) > 0.4 ||
        (activePlace &&
          Math.hypot(
            at.localX - activePlace.at[0],
            at.localY - activePlace.at[1],
          ) > activePlace.reachM)
      )
        closeServicePanel();
    }, 100);
    return () => {
      clearInterval(watch);
      if (using) void c.reducers.setScreenUse({ screenId: "" }).catch(() => {});
      serviceDisplay.current = undefined;
      pageScreens.stand(screenStand.current);
    };
  }, [
    c,
    shownPanel,
    usesScreen,
    closeServicePanel,
    accountName,
    !!auth,
    onCanvasInvalidate,
  ]);
  const systemScape =
    c && sharedAdmission
      ? (c.db.admittedSystemScapes.id.find(sharedAdmission.systemId) ??
        undefined)
      : undefined;
  useEffect(() => {
    // Its row is away for a moment when the connection drops. The sky stays.
    if (!systemScape && worldStarted) return;
    setVistaId(systemScape?.backgroundId ?? DEFAULT_SPACE_VISTA);
  }, [systemScape?.backgroundId]);
  const activeSpaceRegion = useMemo<SpaceRegion | undefined>(
    () =>
      systemScape?.regionsJson
        ? JSON.parse(systemScape.regionsJson)
        : undefined,
    [systemScape?.regionsJson],
  );
  const shipZones =
    c && sharedAdmission
      ? c.db.ownShipZones.shipId.find(sharedAdmission.shipId)
      : undefined;
  const zoneIds = useMemo<string[]>(
    () => (shipZones?.activeJson ? JSON.parse(shipZones.activeJson) : []),
    [shipZones?.activeJson],
  );
  const zoneNames = useMemo(
    () =>
      zoneIds
        .map(
          (id) =>
            activeSpaceRegion?.zones?.find((z) => z.id === id)?.name ??
            (id === sharedAdmission?.systemId ? "" : id),
        )
        .filter(Boolean),
    [zoneIds, activeSpaceRegion, sharedAdmission?.systemId],
  );
  const developerField = useRef<() => readonly SpaceBodyState[] | undefined>(
    () => undefined,
  );
  const readFieldBodies = () => {
    const conn = connection.current;
    const rev = getDomainRevisions(conn);
    return fieldBodiesCache.get(conn, rev.asteroids + rev.world);
  };

  // The server decides which of the account's characters is active.
  const actor = (c ? activeCharacter(c.db) : undefined) as
    CharacterRow | undefined;
  const inbox = useMemo(chatInbox, []);
  useEffect(
    () => (c ? inbox.attach(c, () => gui.current?.invalidate()) : undefined),
    [c, inbox],
  );
  const passengerInterior =
    c && actor
      ? [...c.db.currentPassengerInterior.iter()].find(
          (p) => p.characterId === actor.id && p.shipId === actor.shipId,
        )
      : undefined;
  const passengerVisit =
    c && passengerInterior
      ? [...c.db.ownPassengerVisit.iter()].find(
          (p) =>
            p.characterId === actor?.id &&
            p.shipId === passengerInterior.shipId &&
            p.admitted,
        )
      : undefined;
  const invitation =
    c &&
    [...c.db.ownPassengerGrants.iter()].find(
      (g) =>
        !g.issuedByYou && g.rights && !g.accepted && g.granteeId === actor?.id,
    );
  const passengerMotion =
    c && passengerVisit
      ? (c.db.visibleShipMotion.shipId.find(passengerVisit.shipId) ?? undefined)
      : undefined;
  // Plan stations (#490): on foot in one, the station takes the ship's place.
  stationReader(c ?? undefined, actor?.id);
  const stationRows = c ? [...c.db.visibleStations.iter()] : [];
  nameHomeStations(stationRows);
  const stationRowsRef = useRef(stationRows);
  stationRowsRef.current = stationRows;
  const stationPlanKeys = stationRows
    .map((row) => `${row.planId}@${row.planRevision}`)
    .sort()
    .join(",");
  useEffect(() => {
    if (!c?.isActive) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const loadMissing = () => {
      if (cancelled || !c.isActive) return;
      const pending = syncVisibleStationPlans(c, stationRowsRef.current, () => {
        if (!cancelled) refresh((v) => v + 1);
      });
      if (pending) {
        void pending.then((allReady) => {
          if (!cancelled && !allReady) {
            retryTimer = setTimeout(loadMissing, 1_500);
          }
        });
      }
    };
    loadMissing();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [c, actor?.id, stationPlanKeys]);
  const stationVisit =
    c && actor
      ? [...c.db.ownStationVisit.iter()].find(
          (row) =>
            row.characterId === actor.id && row.stationId === actor.shipId,
        )
      : undefined;
  if (stationVisit && c) addStationRooms(c.db.ownStationRooms.iter());
  const stationBefore = useRef<(typeof stationRows)[number] | undefined>(
    undefined,
  );
  const stationHere = stationKept(
    stationVisit &&
      stationRows.find((row) => row.stationId === stationVisit.stationId),
    stationBefore.current,
  );
  stationBefore.current = stationHere;
  const stationPlanReady =
    !stationHere ||
    hasStationPlan(stationHere.planId, stationHere.planRevision);
  // Its parts come in next to the rest instead of after it, for a ship on its way to a berth too.
  const lastInside = useRef<ShipInside | undefined>(undefined);
  const [seenInside] = useState(() => new Map<string, ShipInside>());
  const boarding =
    c && status === "ready"
      ? boardingAhead(c.db, lastInside.current, seenInside)
      : undefined;
  const ownShip =
    c && status === "ready"
      ? ownShipAhead(c.db, lastInside.current, seenInside)
      : undefined;
  // Remember the owner's own ship plan as soon as the server sends it (ashore or in EVA).
  if (ownShip) {
    const { source } = ownShip.own;
    seenInside.set(source.instanceId, source);
  }
  // Vessels behind a lock as they were made ready, each until the player is aboard it.
  const [preparedInside] = useState(() => new Map<string, ShipInside>());
  const insideAhead = boarding?.ahead?.input?.construction;
  if (insideAhead) preparedInside.set(insideAhead.instanceId, insideAhead);
  const aboardStation = !!stationHere || !!boarding?.files;
  const spotHere: StationSpot | undefined = stationVisit &&
    stationHere &&
    actor && {
      station: stationHere,
      deck: stationVisit.deck,
      x: actor.localX,
      y: actor.localY,
    };
  const spotNow = useRef({ here: spotHere, ahead: boarding?.files });
  spotNow.current = { here: spotHere, ahead: boarding?.files };
  const aboardShip = !!actor?.shipId && !stationHere;
  // The first character starts on a ship of its own: its files come while it is made.
  const newcomer =
    !!c && status === "ready" && !c.db.ownCharacters.iter().next().value;
  // Keep only the server-selected character's place warm. Stop as soon as a
  // switch begins, including one while the renderer module is still loading.
  const waitingForChoice = !enteredWorld && (!!entryBusy || status !== "ready");
  const placeOwner = waitingForChoice ? undefined : actor?.id;
  const jumpsAway = !!c && status === "ready" && leavesSystem(c.db);
  useEffect(() => {
    if (!jumpsAway) return;
    void renderModulePreloader.load().then(
      ({ fetchJumpFiles }) => fetchJumpFiles(),
      () => undefined,
    );
  }, [jumpsAway]);
  const stationRoom = stationRoomHere(spotHere);
  // The lit way goes out where it leads to, and with the station.
  useEffect(() => {
    const spot = stationSpot.current;
    if (
      !stationRoom ||
      wayIsDone(
        spot && planOf(spot.station),
        stationWayRef.current,
        stationRoom,
      )
    )
      setStationWayLit(undefined);
  }, [stationRoom]);
  useEffect(() => {
    const map = stationMapOfPanel(servicePanelOpen.current);
    if (!stationHere && map && !map.station) closeServicePanel();
  }, [!!stationHere, closeServicePanel]);
  const ownedShip =
    c && actor ? c.db.ownShips.id.find(actor.shipId) : undefined;
  const ship =
    c && actor
      ? (ownedShip ??
        (stationHere && {
          id: stationHere.stationId,
          name: stationHere.name,
          x: stationHere.x,
          y: stationHere.y,
          heading: stationHere.heading,
          vx: 0,
          vy: 0,
          omega: 0,
          serverTick: 0n,
        }) ??
        (passengerInterior && passengerMotion
          ? {
              ...passengerMotion,
              id: passengerInterior.shipId,
              name: passengerInterior.name,
            }
          : undefined))
      : undefined;
  // EVA (wiki Systems/EVA): the own body outside the hull (same plane as the ship).
  const evaBody =
    c && actor
      ? (c.db.ownEvaBody.characterId.find(actor.id) ?? undefined)
      : undefined;

  const evaShipPose = ship
    ? {
        id: ship.id,
        x: ship.x,
        y: ship.y,
        vx: ship.vx,
        vy: ship.vy,
        heading: ship.heading,
        omega: "omega" in ship ? Number(ship.omega) || 0 : 0,
      }
    : undefined;
  /** Authoritative awaiting-ship state: wiped, or created while starter ships
   * are disabled. The character exists with its personal kit but no frame. */
  const awaitingShip = !!actor && actor.shipId === "";
  const sharedBinding = sharedEnabled ? getSharedWorldBinding(c) : undefined;
  const sharedEntry = useSharedWorldEntry(c, sharedEnabled);
  const sharedEntryActions = useRef(sharedEntry);
  sharedEntryActions.current = sharedEntry;
  const navigationBodies =
    sharedEnabled && sharedAdmission
      ? sharedBodyPresentation(
          sharedPresentation.store,
          performance.now(),
          false,
        )
      : c
        ? [...c.db.ownSpaceBodies.iter()]
        : [];
  const gameShipAccess =
    c && actor
      ? [...c.db.ownGameShipAccess.iter()].find(
          (row) => row.characterId === actor.id && row.shipId === actor.shipId,
        )
      : undefined;
  const ownLocations = c ? [...c.db.ownConstructionLocation.iter()] : [];
  const constructionScene = constructionPresentation(
    actor?.id,
    ownLocations,
    c ? constructionInstances(c.db) : [],
  );
  const constructionVisit = constructionScene.visit;
  const constructionInstance = constructionScene.instance;
  const interiorNow = !!(
    status === "ready" &&
    actor?.connected &&
    !evaBody &&
    ((stationHere && stationPlanReady) ||
      (constructionScene.active &&
        constructionVisit &&
        constructionInstance &&
        constructionVisit.instanceId === actor.shipId &&
        constructionInstance.id === actor.shipId))
  );
  const sceneDocument = useRef({
    json: undefined as string | undefined,
    ship: "",
    version: 0,
  });
  // Its rows go and come back when a dropped connection is taken up again.
  if (
    constructionInstance &&
    sceneDocument.current.json !== constructionInstance.documentJson
  ) {
    const { json, version } = sceneDocument.current,
      ship = `${constructionInstance.id}/${constructionInstance.revision}`;
    sceneDocument.current = {
      json: constructionInstance.documentJson,
      ship,
      // The same ship with one more room that a guest has seen: `showRooms` adds it.
      version:
        json && ship === sceneDocument.current.ship ? version : version + 1,
    };
  }
  // A passenger's previous visit never qualifies for owner-only reuse.
  const ownedVesselId =
    status === "ready" && actor?.connected && ownedShip
      ? actor.shipId
      : undefined;
  const returnOwnedShipId =
    status === "ready" && actor?.connected && c
      ? stationVisit?.returnShipId &&
        c.db.ownShips.id.find(stationVisit.returnShipId)
        ? stationVisit.returnShipId
        : (() => {
            for (const table of [
              c.db.ownShipDockingLinks,
              c.db.visibleShipDockingLinks,
            ]) {
              for (const link of table.iter()) {
                if (link.state !== "docked") continue;
                const other =
                  link.shipAId === actor.shipId
                    ? link.shipBId
                    : link.shipBId === actor.shipId
                      ? link.shipAId
                      : undefined;
                if (other && c.db.ownShips.id.find(other)) return other;
              }
            }
            return undefined;
          })()
      : undefined;
  const evaReturnShipId = ownedVesselId ?? returnOwnedShipId;
  // Missing pieces of the place have come: it is built again, but not under a
  // player who flies or fights.
  const [vesselOutdated, setVesselOutdated] = useState(0),
    [vesselBuilt, setVesselBuilt] = useState(0);
  const keyNow = JSON.stringify([
    vesselBuilt,
    // Token renewal replaces the socket, not the account or accepted geometry.
    // Rebuilding here would download/compile the whole ship on every refresh.
    c?.identity?.toHexString(),
    constructionInstance?.id,
    constructionVisit?.deckId,
    sceneDocument.current.version,
    ownedVesselId,
    evaReturnShipId,
    interiorNow,
    stationHere?.stationId,
    stationHere?.planId,
    stationHere?.planRevision,
    stationHere?.paint,
    stationPlanReady,
  ]);
  const vesselNow = {
    ownedVesselId,
    evaReturnShipId,
    construction: interiorNow ? constructionScene.construction : undefined,
    station:
      interiorNow && stationHere
        ? {
            id: stationHere.stationId,
            planId: stationHere.planId,
            planRevision: stationHere.planRevision,
            factionId: stationHere.paint ?? stationHere.factionId,
          }
        : undefined,
    authoredFlightEffects: true,
  };
  /** Other ships on the picture while a tool is open: its own, or the game's again. */
  const showToolStore = (store: SharedWorldStore | undefined) =>
    sharedPresentation.select(
      store ??
        (sharedEnabled && c ? getSharedWorldBinding(c)?.store : undefined),
    );
  const developer = useDeveloperMode({
    connection,
    current: c,
    ready: status === "ready",
    entered: enteredWorld,
    canvas,
    renderer: view,
    hud: gui,
    scene: sceneState,
    character: () => {
      const { actor } = live.current,
        at = c && [...c.db.ownWorldAdmission.iter()][0];
      return actor && at
        ? { id: actor.id, floorId: actor.shipId, systemId: at.systemId }
        : undefined;
    },
    builtKey: installedSceneKey,
    showStore: showToolStore,
    tryScene: (scene, onDone) =>
      scenePlayer.playLocal(scene, onDone, { showTitle: true }),
    tools: () => [
      {
        ...{ id: "kit", label: "Interface kit" },
        detail: "Every control of the interface, to try out",
        run: () => gui.current?.openTool("kit"),
      },
      {
        ...{ id: "inventory-operations", label: "Inventory operations" },
        detail: "Give, move and remove items",
        run: () => openServicePanel("inventory-operations"),
      },
      {
        ...{ id: "training", label: "Training station" },
        detail: "Opens in a tab of its own",
        run: () => openServicePanel("training"),
      },
      ...(
        [
          ["flight", "Flight readings", "Engines, mass and forces", "F2"],
          ["renderer", "Renderer readings", "Frame times and finishes", "F3"],
          ["network", "Network readings", "What the server sends", "F4"],
        ] as const
      ).map(([id, label, detail, shortcut]) => ({
        ...{ id, label, detail, shortcut },
        run: () => gui.current?.openTool(id),
      })),
    ],
    refresh: () => refresh((v) => v + 1),
    notice: setError,
  });
  const builder = useShipBuilder({
    connection,
    current: c,
    canvas,
    renderer: view,
    hud: gui,
    scene: sceneState,
    builtKey: installedSceneKey,
    showStore: showToolStore,
    refresh: () => refresh((v) => v + 1),
    opened: closeServicePanel,
  });
  openBuilder.current = builder.open;
  developerOpen.current =
    (developer.active && !developer.tryingScene()) || builder.active;
  onBench.current = builder.active || developer.onBench();
  openDeveloper.current = developer.open;
  developerField.current = developer.rocks;
  developerBuilt.current = () =>
    developer.builtVesselId() ?? builder.builtVesselId();
  const developerVessel = developer.vessel() ?? builder.vessel();
  // The last picture stands still until the connection and its place are back.
  const [holdScene] = useState(() =>
    createSceneHold<{ interior: boolean; vessel: typeof vesselNow }>(),
  );
  const {
    key: sceneKey,
    scene: { interior: acceptedInterior, vessel: vesselInput },
    held: paused,
  } = holdScene(
    developerVessel
      ? {
          key: developerVessel.key,
          scene: {
            interior: interiorNow,
            vessel: {
              ...vesselNow,
              evaReturnShipId: ownedVesselId,
              construction: undefined,
              station: undefined,
              ...developerVessel.input,
            } as typeof vesselNow,
          },
        }
      : { key: keyNow, scene: { interior: interiorNow, vessel: vesselNow } },
    {
      started: worldStarted,
      ready: status === "ready",
      now: performance.now(),
    },
  );
  pausedRef.current = paused;
  useEffect(() => {
    if (!paused || status !== "ready") return;
    const timer = setTimeout(() => refresh((v) => v + 1), RESUME_MS + 50);
    return () => clearTimeout(timer);
  }, [paused, status]);
  const insideNow = vesselInput.construction;
  if (insideNow && loadedSceneKey === sceneKey)
    preparedInside.delete(insideNow.instanceId);
  const vesselWanted = insideNow
    ? {
        ...vesselInput,
        construction: asPrepared(
          insideNow,
          preparedInside.get(insideNow.instanceId),
        ),
      }
    : vesselInput;
  const requestedVessel = useRef({ key: sceneKey, input: vesselWanted });
  requestedVessel.current = { key: sceneKey, input: vesselWanted };
  if (vesselInput.construction) {
    lastInside.current = vesselInput.construction;
    // This one and the one before it.
    const { instanceId } = vesselInput.construction;
    seenInside.delete(instanceId);
    seenInside.set(instanceId, vesselInput.construction);
    if (seenInside.size > 2) seenInside.delete([...seenInside.keys()][0]!);
  }
  acceptedSceneKey.current = sceneKey;
  // Keep the old deck and the new controls apart, including the gap before its rows arrive.
  const changingDeck =
    enteredWorld &&
    !paused &&
    !developerVessel &&
    status === "ready" &&
    !!actor?.connected &&
    !!actor.shipId &&
    !evaBody &&
    shownDeck !== actor.shipId;
  const nextDeck = changingDeck ? actor.shipId : undefined;
  const hatch =
    !!nextDeck &&
    !!c &&
    dockedCrossing(shownDeck, nextDeck, c.db.ownStationBerth.iter());
  const [visibleUntil, setVisibleUntil] = useState<number>();
  useLayoutEffect(
    () =>
      scheduleDeckLoading(
        nextDeck,
        hatch,
        visibleUntil,
        (id) => !!view.current?.deckPrepared(id),
        setVisibleUntil,
      ),
    [nextDeck, hatch, visibleUntil],
  );
  const showingDeckLoad =
    visibleUntil !== undefined &&
    enteredWorld &&
    !paused &&
    status === "ready" &&
    !!actor?.connected;
  const coverShownRef = useRef(true);
  coverShownRef.current = !enteredWorld || showingDeckLoad;
  const destination = showingDeckLoad
    ? nameText(
        (ship?.id === actor.shipId && ship.name) ||
          (constructionInstance?.id === actor.shipId &&
            constructionInstance.name) ||
          "Deck",
      )
    : undefined;
  const entryDeck =
    vesselInput.station?.id ?? vesselInput.construction?.instanceId;
  loadingRef.current =
    changingDeck ||
    showingDeckLoad ||
    !worldReady ||
    !stationPlanReady ||
    loadedSceneKey !== sceneKey ||
    status !== "ready" ||
    paused ||
    // A ship, like a station, may be installed a frame before the deck camera draws.
    (!enteredWorld && !!entryDeck && shownDeck !== entryDeck);
  localShipId.current =
    acceptedInterior && installedSceneKey.current === sceneKey
      ? ship?.id
      : undefined;
  const awaitingInterior = awaitingDeckPresentation({
    connected: !!actor?.connected,
    shipId: actor?.shipId,
    hasEva: !!evaBody,
    interiorReady: acceptedInterior && installedSceneKey.current === sceneKey,
  });
  const waitingForShip = useRef<string | undefined>(undefined);
  const assignment = assignmentPresentation(
    waitingForShip.current,
    actor,
    awaitingInterior,
    !!loadFailure,
  );
  useLayoutEffect(() => {
    waitingForShip.current = assignment.waitingFor;
  }, [assignment.waitingFor]);
  const authoredFlight = authoredFlightPresentation(
    actor,
    constructionVisit,
    !!constructionInstance,
    c ? [...c.db.ownWorldAdmission.iter()] : [],
    c ? [...c.db.ownAuthoredFlights.iter()] : [],
    ship,
  );
  const passengerAdmitted = passengerFlightAdmitted(
    actor,
    constructionVisit,
    constructionInstance,
    passengerVisit,
    passengerInterior,
    passengerMotion,
  );
  const staticConstruction =
    constructionScene.active && !authoredFlight.admitted && !passengerAdmitted;
  const compiledPhysics =
    c && ship
      ? (c.db.ownAuthoredFlightPhysics.shipId.find(ship.id) ?? undefined)
      : undefined;
  const envelope = useMemo(
    () =>
      compiledPhysics?.status === "ready"
        ? parseFlightEnvelope(compiledPhysics.envelopeJson)
        : undefined,
    [compiledPhysics?.status, compiledPhysics?.envelopeJson],
  );
  const availableForwardThrust =
    compiledPhysics && envelope
      ? compiledPhysics.massKg * envelope.forward
      : undefined;
  // How hard the engines fire comes with the engines themselves: one view for both, because the server
  // works it out again for every pilot at every step (#616).
  const displayedOutputs =
    c && actor?.connected && ship && authoredFlight.admitted
      ? authoredExhaustTelemetry(
          ship.id,
          [...c.db.ownAuthoredFlightFittings.iter()],
          [...c.db.ownAuthoredFlightActuators.iter()],
        )
      : [];

  const evaView =
    evaBody && evaShipPose ? evaScene(evaBody, evaShipPose) : undefined;
  /** The hull that a hand of somebody outside could hold on to. */
  const hullInSight = (shipId: string) => {
    const row = c?.db.visibleShipDescriptions.shipId.find(shipId),
      own = shipId === evaShipPose?.id && constructionInstance?.documentJson,
      seen =
        row &&
        publishedExteriorModels(
          row.publishedExteriorAssetId,
          row.appearanceRevision,
        ),
      hull = seen?.eva ?? (own ? evaModelOfDocument(own) : undefined);
    return (
      hull && {
        hull,
        plan: seen?.plan ?? (own ? hullPlanOfDocument(own) : undefined),
        pose: c?.db.visibleShipMotion.shipId.find(shipId),
      }
    );
  };
  const evaSuitRow =
    c && actor
      ? (c.db.ownEvaSuit.characterId.find(actor.id) ?? undefined)
      : undefined;
  // Ship logic (wiki Systems/Ship Logic): wall buttons, door states and status lights.
  const logicModel = logicModelOfDocument(constructionInstance?.documentJson);
  const logicRows = c ? [...c.db.visibleShipLogic.iter()] : [];
  const logicShipId = constructionInstance?.id;
  const aboardPoint =
    actor && constructionVisit && !evaBody
      ? ([actor.localX, actor.localY] as const)
      : undefined;
  const nearbyButton =
    exteriorButtonAction({
      body: evaBody,
      motions: c?.db.visibleShipMotion.iter() ?? [],
      descriptions: c?.db.visibleShipDescriptions.iter() ?? [],
      rows: logicRows,
    }) ??
    logicButtonAction({
      shipId: logicShipId,
      logic: logicModel,
      aboard: aboardPoint,
      rows: logicRows,
    });
  const logicDoors = logicDoorStates(logicRows, logicShipId, logicModel);
  const evaNowMicros = BigInt(Math.round(Date.now() * 1000));
  const evaHud = evaBody
    ? {
        reserves: evaSuitRow && evaReserves(evaSuitRow),
        label: evaStatusLabel(evaBody, evaShipPose, evaNowMicros, evaSuitRow),
        help: evaHelp(evaBody.phase === "bay"),
        maglock: false,
        walkingOnPad: evaBody.phase === "bay",
        stranded: evaBody.stranded,
        beacon: evaBody.returnEndsMicros > 0n,
        free: evaSuitRow?.mode === "free",
      }
    : undefined;
  useLayoutEffect(() => {
    const restore = deckViewRestoration.current(
      acceptedInterior ? sceneKey : undefined,
      stationHere?.stationId,
    );
    if (restore !== undefined) setInterior(restore);
  }, [acceptedInterior, sceneKey, loadedSceneKey]);
  useLayoutEffect(() => {
    // Clear a retained scene before the next browser frame on exit or revoked occupancy.
    if (paused || (acceptedInterior && installedSceneKey.current === sceneKey))
      return;
    sceneState.current = {
      ...sceneState.current,
      interior: false,
      hatchAnchors: [],
      awaitingInterior,
      furnishings: undefined,
      selectedObject: undefined,
      crewmates: [],
      medkitUses: [],
      groundItems: [],
      shipCargoContainers: [],
      shipLogic: undefined,
      shipSystems: undefined,
      constructionDoors: [],
      objectLights: [],
      combatActions: [],
      seated: false,
      seatContact: undefined,
      constructionDeckId: undefined,
      constructionSupportElevation: undefined,
    };
    view.current?.update(builder.scene(developer.scene(sceneState.current)));
    // What is selected in space stays selected in every view.
    setSelectedObject((id) => (readTargetId(id) ? id : undefined));
  }, [acceptedInterior, sceneKey]);
  const station = (
    c && ship
      ? [...c.db.ownStations.iter()].find((row) => row.shipId === ship.id)
      : undefined
  ) as StationRow | undefined;
  const pass =
    passengerVisit && c?.db.ownPassengerGrants.id.find(passengerVisit.grantId);
  const rights = pass?.rights ?? 0;
  const atConsole =
    !!(rights & (SHIP_RIGHT.guns | SHIP_RIGHT.mine | SHIP_RIGHT.cargo)) &&
    !!c &&
    [...c.db.ownConstructionSeat.iter()].some(
      (s) =>
        s.characterId === actor?.id &&
        s.instanceId === actor.shipId &&
        !s.releasePending,
    );
  const seated =
      (atConsole && !interior) ||
      Boolean(
        actor &&
        (station?.occupantId === actor.id ||
          (constructionVisit &&
            authoredFlight.status &&
            authoredFlight.status.seatState !== "none")),
      ),
    ready = status === "ready";
  useEffect(() => {
    if (c && ready && actor?.connected)
      return watchRepairResults(c.db, quests.announce);
  }, [c, ready, actor?.connected, actor?.id, quests]);

  const shieldRows =
    c && ready && actor?.shipId
      ? [...c.db.ownShipShields.iter()].filter(
          (row) => row.shipId === actor.shipId,
        )
      : undefined;
  const radRow =
    c && ready && actor?.connected
      ? [...c.db.ownShipRadiation.iter()].find(
          (row) => row.shipId === actor.shipId,
        )
      : undefined;
  const knownSpaceHazards =
    c && ready && actor?.connected
      ? knownHazards(
          bodyDestinations(navigationBodies),
          activeSpaceRegion?.zones,
        )
      : [];
  const radiation = radRow
    ? hazardWarning(
        radRow,
        knownSpaceHazards,
        ship,
        shieldNow(
          shieldRows,
          constructionInstance && constructionInstance.id === actor?.shipId
            ? shieldOfDocument(constructionInstance.documentJson)
            : undefined,
        ),
      )
    : undefined;
  const shieldHazards =
    !stationHere && radRow
      ? shipShieldHazards({
          row: radRow,
          hazards: knownSpaceHazards,
          bodies: navigationBodies,
          zones: activeSpaceRegion?.zones,
          ship,
          shields: shieldRows,
          piloted: seated,
        })
      : undefined;
  const outsideView = allowsOutsideView({ atHelm: seated || atConsole });
  const closeOutsideView = closesOutsideView({
    accepted: acceptedInterior,
    deckView: interior,
    allowed: outsideView,
  });
  useLayoutEffect(() => {
    if (closeOutsideView && !paused) setInterior(true);
  }, [closeOutsideView, paused]);
  useEffect(() => {
    if (!outsideViewHint) return;
    if (outsideView || !acceptedInterior) return setOutsideViewHint(false);
    const timer = setTimeout(
      () => setOutsideViewHint(false),
      OUTSIDE_VIEW_HINT.seconds * 1000,
    );
    return () => clearTimeout(timer);
  }, [outsideViewHint, outsideView, acceptedInterior]);
  /** Who looks into space, and from where. */
  const observer: Observer | undefined =
    ready && ship && sharedAdmission
      ? {
          ...(evaBody ?? ship),
          shipId: ship.id,
          systemId: evaBody?.systemId ?? sharedAdmission.systemId,
          pose: evaBody ? "space" : seated ? "helm" : "aboard",
        }
      : undefined;
  const systemPlaces: SystemPlaces = {
    bodies: navigationBodies,
    fields: activeSpaceRegion?.charted ?? [],
  };
  const selectedTarget = readTargetId(selectedObject);
  const inSpaceNow =
    !!c && !!observer && !!selectedObject && !!selectedTarget
      ? !!targetAt(c.db, selectedObject, observer, systemPlaces)
      : false;
  const contactKey = inSpaceNow ? selectedObject : undefined;
  const inspectingSpace = !!contactKey;
  // It was taken, it broke, or it flew out of sight. A body on a deck is no target in space.
  const targetGone =
    !!observer &&
    !!selectedTarget &&
    !inSpaceNow &&
    !(
      selectedTarget.kind === "salvage" &&
      !!c?.db.visibleSalvageContainers.id.find(selectedTarget.id)
    );
  useEffect(() => {
    if (targetGone) {
      if (ready && actor?.connected && !loadingRef.current)
        playTargetChange(gameAudio.play, selectedObject);
      setSelectedObject(undefined);
    }
  }, [targetGone, ready, actor?.connected, selectedObject]);
  const network = useNetworkDiagnostics(
    c,
    actor?.id,
    evaBody ? "eva" : passengerVisit ? "passenger" : "ship",
    ship?.id,
    !!(ready && actor?.connected),
  );
  const inventory = inventoryView(c, ready && !!actor?.connected);
  const appearanceRow = c && ready ? activeAppearance(c.db) : undefined;
  const appearanceJson = appearanceRow?.appearanceJson;
  const cosmetics = useMemo<CrewAppearance>(
    () => (appearanceJson ? JSON.parse(appearanceJson) : {}),
    [appearanceJson],
  );
  const wornGear = inventory.items
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  // Say briefly that the server closed the visor. It does so in the step that loses the air.
  const lastSuit = useRef(evaSuitRow);
  const [visorNote, setVisorNote] = useState(false);
  useEffect(() => {
    const itself = visorClosedItself(lastSuit.current, evaSuitRow);
    lastSuit.current = evaSuitRow;
    if (itself) setVisorNote(true);
  }, [evaSuitRow]);
  useEffect(() => {
    if (!visorNote) return;
    const timer = setTimeout(() => setVisorNote(false), 4000);
    return () => clearTimeout(timer);
  }, [visorNote]);
  // Suit telemetry is transient. Never include it in a saved paint operation.
  const wornLook = useMemo(
    // Unknown until the suit row arrives: the first state is shown without a move.
    () => ({
      ...cosmetics,
      visorOpen: evaSuitRow && !evaSuitRow.helmetSealed,
      lamp: evaSuitRow?.lamp,
    }),
    [cosmetics, evaSuitRow?.helmetSealed, evaSuitRow?.lamp],
  );
  shopLook.current = { look: cosmetics, reducedMotion };
  const rescued =
    c &&
    actor &&
    !evaBody &&
    [...c.db.ownRescueSuit.iter()].some((row) => row.shipId === actor.shipId);
  function saveAppearance(patch: CrewAppearance) {
    const writeEpoch = connectionEpoch.current;
    // Serialize local clicks; authority still rejects stale revisions from other tabs.
    appearanceWrites.current = appearanceWrites.current
      .then(async () => {
        const db = connection.current;
        if (
          writeEpoch !== connectionEpoch.current ||
          !db?.isActive ||
          !live.current.ready
        )
          throw new Error("Reconnect before changing appearance.");
        const row = activeAppearance(db.db);
        if (!row) throw new Error("Character appearance is not ready.");
        await db.reducers.setCharacterAppearance({
          appearanceJson: JSON.stringify({
            ...JSON.parse(row.appearanceJson),
            ...patch,
          }),
          expectedRevision: row.revision,
          operationId: createOperationId(),
        });
      })
      .catch((error) => {
        if (writeEpoch === connectionEpoch.current) setError(String(error));
      });
  }
  const combat =
    c && ready && actor?.connected ? [...c.db.ownCombat.iter()][0] : undefined;
  const interactions =
    ready && actor?.connected && c ? [...c.db.ownInteractions.iter()] : [];
  const couch = interactions.find((row) => row.seatedByYou);
  const constructionSeat =
    c && ready
      ? ownSeat(
          c.db.ownConstructionSeat.iter(),
          actor?.id,
          stationVisit,
          constructionVisit,
        )
      : undefined;
  // In space their row still holds the last place aboard, often beside the seat.
  const helmHere =
    !evaBody &&
    (!constructionScene.active || authoredFlight.admitted) &&
    !!actor &&
    !!station &&
    actor.shipId === station.shipId;
  const airlock =
    c?.isActive &&
    actor?.connected &&
    ready &&
    !assignment.notice &&
    (acceptedInterior || evaBody)
      ? airlockReadout({
          visit: constructionVisit,
          actor,
          body: evaBody,
          action: nearbyButton,
          logic: logicModel,
          rows: logicRows,
          atmosphere: c.db.ownShipAtmosphere.iter(),
          intoStation: hatchesIntoStation(c.db, actor.shipId),
          native: c.db.ownNativeAirlocks.iter(),
        })
      : undefined;
  const evaAction =
    nearbyButton?.airlock && (airlock?.cycle || airlock?.phase === "Cycling")
      ? undefined
      : nearbyButton;
  const stationNow = stationHere && hostedStation(stationHere);
  // A find is an arrest: its window opens by itself, and closes when it is over.
  const lawStage = c && ready ? [...c.db.ownLawCase.iter()][0]?.stage : "";
  useEffect(() => {
    if (lawStage === "open" || lawStage === "waiting") openServicePanel("law");
    else if (lawStage === undefined)
      setServicePanel((panel) => (panel === "law" ? "" : panel));
  }, [lawStage, openServicePanel]);
  const stationWays =
    c && actor && stationVisit && stationHere
      ? stationWaysView({
          characterId: actor.id,
          station: stationHere,
          visit: stationVisit,
          at: { x: actor.localX, y: actor.localY },
          doors: c.db.visibleStationDoors.iter(),
          lifts: c.db.visibleStationLifts.iter(),
          gates: c.db.visibleStationGates.iter(),
          staff: [...c.db.ownStationRole.iter()].some(
            (row) =>
              row.stationId === stationHere.stationId && row.role === "staff",
          ),
          hangar: opensHangar(c.db, stationHere.stationId),
          sections: c.db.visibleStationSections.iter(),
          batteries: c.db.visibleStationBatteries.iter(),
          machines: c.db.visibleStationMachines.iter(),
          brokenEquipment: brokenEquipment(c.db, stationHere.stationId),
          cranes: c.db.visibleStationCranes.iter(),
          way: stationWayLit,
        })
      : undefined;
  const onStationWays =
    ready && actor?.connected && acceptedInterior && !seated;
  // Out of a station in a suit, or in from space.
  const hatches = c && actor ? hatchesNow(c.db) : undefined;
  const stationAirlock =
    ready && actor?.connected && (evaBody || onStationWays)
      ? stationAirlockAction({
          stations: stationRows,
          hatches: hatches!,
          here: evaBody ? undefined : spotHere,
          body: evaBody,
          suited: evaSuitCheck(wornGear).ready,
        })
      : undefined;
  stationSpot.current =
    ready && actor?.connected && acceptedInterior && stationVisit && stationHere
      ? {
          station: stationHere,
          deck: stationVisit.deck,
          x: actor.localX,
          y: actor.localY,
          foot: hangarStairsFoot(c!.db, { x: actor.localX, y: actor.localY }),
        }
      : undefined;
  const factoryLines =
    c && acceptedInterior ? [...c.db.visibleFactoryLines.iter()] : undefined;
  const factoryHere = !!factoryLines?.length;
  const deckHere = !acceptedInterior
    ? undefined
    : stationVisit
      ? visitDeckId(stationVisit)
      : constructionVisit?.deckId;
  useEffect(
    () => (c && factoryHere ? watchFactory(c) : undefined),
    [c, factoryHere],
  );
  const stances = stancesOf(c?.db.visibleCrewStance.iter() ?? []);
  const works = worksOf(c?.db.visibleCrewWork.iter() ?? []);
  addBenchWork(works, c?.db.visibleAbilityCues.iter() ?? []);
  const loads = loadsOf(c?.db.visibleCrewCarry.iter() ?? []),
    ownArms = c && ready ? ownLoad(c.db, actor?.id) : undefined;
  const [carry] = useState(createCarry);
  /** The own body, and where its crate would stand now. */
  const carryNow = () => {
    const liveActor = live.current.actor ?? actor;
    const body = {
      x: evaView?.localX ?? liveActor?.localX ?? 0,
      y: evaView?.localY ?? liveActor?.localY ?? 0,
      facing: view.current?.playerFacing() ?? 0,
    };
    return {
      body,
      landing:
        c && !evaBody && !stationVisit
          ? carry.landing(
              c.db,
              ownArms,
              constructionVisit && actor
                ? { shipId: actor.shipId, deckId: constructionVisit.deckId }
                : undefined,
              body,
            )
          : undefined,
    };
  };
  const [stepUp] = useState(createStepUp);
  const [handsBusy] = useState(() =>
    createCrewWork((work) => {
      // Nobody waits for it and nothing depends on it: it is for the eyes of others.
      connection.current?.reducers
        .setCrewWork(work ?? { kind: "", x: 0, y: 0, heightM: 0 })
        .catch(() => undefined);
    }),
  );
  const ownWork = handsBusy.read(
    c && ready && actor?.connected
      ? evaView
        ? { x: evaView.localX, y: evaView.localY }
        : deckHere
          ? { x: actor.localX, y: actor.localY }
          : undefined
      : undefined,
    !!servicePanel || !!gui.current?.blocked(),
    lockWorkOf(c ? [...c.db.ownLockPanel.iter()][0] : undefined),
    works.get(actor?.id ?? ""),
  );
  // A window closes without a word from the server.
  const lastingWork = !!ownWork && !isShortWork(ownWork.kind);
  useEffect(() => {
    if (!lastingWork) return;
    const timer = setInterval(() => refresh((v) => v + 1), 400);
    return () => clearInterval(timer);
  }, [lastingWork]);
  const crouched =
    crouchWish ?? stances.get(actor?.id ?? "")?.crouched ?? false;
  // The legacy stock-ship inspection catalog (hull/cargo/equipment manifests,
  // wayfarer.json) belongs to the retired Wayfarer assets that the game client
  // no longer delivers, so it is never fetched.
  const admittedBodyKeys = new Set(
    c ? [...c.db.ownSpaceBodies.iter()].map((body) => body.key) : [],
  );
  const needsCelestialCatalog =
    LAB_BODIES.some(
      (body) => body.kind !== "asteroid" && !admittedBodyKeys.has(body.key),
    ) || interactions.length === 0;
  const requestedCatalog = useRef("");
  useEffect(() => {
    if (
      !actor?.connected ||
      !ready ||
      !needsCelestialCatalog ||
      !!sharedAdmission ||
      !!gameShipAccess ||
      requestedCatalog.current === actor.id
    )
      return;
    requestedCatalog.current = actor.id;
    const epoch = connectionEpoch.current;
    // Request the server's idempotent lab seeding path. Client never submits
    // body positions or rows, and existing UUIDs/momentum remain untouched.
    c?.reducers.enterLab({ name: actor.name }).catch((e) => {
      requestedCatalog.current = "";
      if (connectionEpoch.current === epoch && c.isActive) setError(String(e));
    });
  }, [
    actor?.id,
    actor?.connected,
    ready,
    needsCelestialCatalog,
    gameShipAccess?.shipId,
    sharedAdmission?.shipId,
  ]);
  useEffect(() => {
    if (!actor || !ready || actor.connected || !c?.isActive) return;
    const connectionId = c.connectionId?.toHexString() ?? "";
    const inFlight = rejoinInFlight.current;
    if (
      inFlight &&
      inFlight.conn === c &&
      inFlight.connectionId === connectionId &&
      inFlight.actorId === actor.id
    )
      return;
    const epoch = connectionEpoch.current;
    const entry = { conn: c, connectionId, actorId: actor.id };
    rejoinInFlight.current = entry;
    c.reducers
      .enterLab({ name: actor.name })
      .catch((e) => {
        if (
          rejoinInFlight.current === entry &&
          connection.current === c &&
          connectionEpoch.current === epoch &&
          c.isActive
        ) {
          setError(String(e));
          // Nothing else asks again: without this the character stays outside.
          setTimeout(() => setRejoinTry((n) => n + 1), 2_000);
        }
      })
      .finally(() => {
        if (rejoinInFlight.current === entry) rejoinInFlight.current = null;
      });
  }, [actor?.connected, actor?.id, ready, c, rejoinTry]);
  // Prefab ships: inspect placed objects from the visited document (owner: full stats and live
  // power/throttle; accepted passenger: what is visibly installed only).
  const prefabShip = useMemo(
    () =>
      prefabShipOf(
        constructionInstance?.documentJson,
        constructionInstance?.furnishingsJson,
      ),
    [constructionInstance?.documentJson, constructionInstance?.furnishingsJson],
  );
  useEffect(() => {
    if (!newcomer && (!placeOwner || (!aboardShip && !aboardStation))) return;
    const plan = prefabShip?.doc;
    let releases: (() => void)[] = [],
      left = false;
    void renderModulePreloader.load().then(
      ({ fetchStationFiles, fetchShipFiles }) => {
        if (left) return;
        const { here, ahead } = spotNow.current;
        if (aboardStation) releases.push(fetchStationFiles(here, ahead));
        if (newcomer || aboardShip)
          releases.push(fetchShipFiles(newcomer, plan));
      },
      () => undefined,
    );
    return () => {
      left = true;
      for (const release of releases) release();
      releases = [];
    };
  }, [aboardStation, aboardShip, newcomer, placeOwner, prefabShip?.doc]);
  const shipRadiusM = useMemo(
    () =>
      worldStarted && constructionInstance
        ? evaModelOfDocument(constructionInstance.documentJson)?.radiusM
        : undefined,
    [worldStarted, constructionInstance?.documentJson],
  );
  const shipStores = useShipStores(
    ready ? c : null,
    constructionInstance?.id,
    prefabShip?.catalog.revision,
  );
  const [ore] = useState(oreCollector);
  const [pickups] = useState(() =>
    createPickupQueue(() => gui.current?.invalidate()),
  );
  useEffect(() => {
    if (c && seated && ship)
      return ore.listen(c, ship.id, (e) => setError(cargoFailure(e)));
  }, [c, seated, ship?.id, actor?.id, ore]);
  const salvageBeams = useMemo(
    () => (prefabShip ? salvageProjectors(prefabShip.doc) : []),
    [prefabShip],
  );
  const salvageBays = useMemo(
    () => (prefabShip ? salvageDroneBays(prefabShip.doc) : []),
    [prefabShip],
  );
  const shipMiningLasers = useMemo(
    () => (prefabShip ? miningLasers(prefabShip.doc) : []),
    [prefabShip],
  );
  const ownsCurrentShip = !!ownedShip;
  const worksHere = !!c && ready && isCrewHere(c.db);
  const shipFuel =
    ready &&
    c &&
    actor?.connected &&
    actor.shipId &&
    !evaBody &&
    !stationHere &&
    ship &&
    ownLocations.some(
      (l) => l.characterId === actor.id && l.instanceId === actor.shipId,
    )
      ? buildShipFuelState(c.db, {
          shipId: actor.shipId,
          owned: ownsCurrentShip || !!gameShipAccess,
          crew: worksHere,
        })
      : undefined;
  const [readPlacement] = useState(createPlacementReader);
  const placementBinding = useMemo(
    () =>
      worldStarted && ownsCurrentShip && prefabShip
        ? readPlacement(prefabShip)
        : undefined,
    [worldStarted, ownsCurrentShip, prefabShip, readPlacement],
  );
  // Pre-warm the placement, ship-structure, or station-inside caches while idle
  // on the roster so entering does not pay synchronous compile cost during or
  // after the beam.
  useEffect(() => {
    if (
      worldStarted ||
      entering ||
      !ready ||
      (!stationHere && (!ownsCurrentShip || !prefabShip)) ||
      typeof requestIdleCallback !== "function"
    )
      return;
    let cancelled = false;
    const stillIdle = () => !cancelled && !enteringRef.current;
    const id = requestIdleCallback(
      () => {
        if (!stillIdle()) return;
        if (ownsCurrentShip && prefabShip) void readPlacement(prefabShip);
        void renderModulePreloader.load().then(
          ({ prewarmShipStructure, prewarmStationInside }) => {
            if (!stillIdle()) return;
            if (stationHere) {
              prewarmStationInside(spotNow.current.here, stillIdle);
            } else if (ownsCurrentShip && prefabShip) {
              prewarmShipStructure(
                prefabShip.doc,
                prefabShip.catalog,
                stillIdle,
              );
            }
          },
          () => undefined,
        );
      },
      { timeout: 2500 },
    );
    return () => {
      cancelled = true;
      cancelIdleCallback(id);
    };
  }, [
    worldStarted,
    !!entering,
    ready,
    !!stationHere,
    ownsCurrentShip,
    prefabShip,
    readPlacement,
  ]);
  const currentShipDamage =
    c && ready && ownsCurrentShip && ship
      ? [...c.db.ownShipComponentDamage.iter()].filter(
          (d) => d.shipId === ship.id,
        )
      : undefined;
  const weaponRows =
    c && ship && ready && (ownsCurrentShip || rights & SHIP_RIGHT.guns)
      ? [...c.db.ownShipWeapons.iter()].filter((row) => row.shipId === ship.id)
      : [];
  const storageOf = (id: string | undefined) =>
    containerSelectionForShip(
      id,
      inventory.containers,
      constructionVisit && prefabShip
        ? {
            instanceId: constructionVisit.instanceId,
            deckId: constructionVisit.deckId,
            ship: prefabShip,
          }
        : undefined,
    );
  const shipPower =
    c && ship
      ? [...c.db.ownShipPower.iter()].find(
          (row) =>
            row.shipId === ship.id &&
            row.instanceRevision === constructionInstance?.revision,
        )
      : undefined;
  /** What is known of a thing on the ship, and the commands that go with it. */
  const prefabDetailsOf = (id: string) =>
    storageObjectDetails(
      prefabObjectDetails(
        id,
        prefabShip?.doc,
        prefabShip?.catalog,
        ownsCurrentShip
          ? "owner"
          : constructionInstance
            ? "passenger"
            : undefined,
        {
          developer: developer.active,
          doorReadings: doorReadings(logicRows, logicShipId, logicModel),
          travel: view.current?.doorTravel(),
          ...(ownsCurrentShip && c && ship
            ? {
                shipId: ship.id,
                weaponRows,
                tanks: [...c.db.ownShipTanks.iter()].filter(
                  (t) => t.shipId === ship.id,
                ),
                switches: [...c.db.ownShipSwitches.iter()],
                stores: shipStores,
                repairBays: [...c.db.ownRepairBays.iter()],
                powerFittings: [
                  ...c.db.ownAuthoredFlightPowerFittings.iter(),
                ].filter((f) => f.shipId === ship.id),
                throttles: ready ? displayedOutputs : [],
                damage: currentShipDamage ?? [],
              }
            : worksHere && c && ship
              ? {
                  shipId: ship.id,
                  switches: [...c.db.ownShipSwitches.iter()],
                  stores: shipStores,
                  damage: [...c.db.ownShipComponentDamage.iter()].filter(
                    (d) => d.shipId === ship.id,
                  ),
                }
              : {}),
        },
        actor,
        prefabShip?.furnishings,
      ),
      storageOf(id),
      ownsCurrentShip,
    );
  const shipScreenLayout = useMemo(
    () => (prefabShip ? shipPageScreens(prefabShip.doc) : []),
    [prefabShip],
  );
  /** The power page is the owner's. The crew choose among the wired cameras too. */
  const isOnShipFor = ({ page }: PageScreenPlace) =>
    ownsCurrentShip || (page === "cameras" && worksHere);
  screenPlaces.current = stationNow
    ? stationPageScreens(stationNow)
    : prefabShip
      ? shipScreenLayout.filter(isOnShipFor)
      : [];
  /** Whose colours the windows of this place wear. */
  const placeLook = stationNow
    ? placeTheme(
        stationNow.plan,
        stationRoom ? stationNow.rooms.get(stationRoom) : undefined,
      )
    : prefabShip
      ? (factionTheme(prefabShip.doc.faction) ?? prefabShip.doc.theme)
      : "plain";
  const machinePages = machineScreens(
    factoryLines ?? [],
    deckHere,
    stationVisit?.deck ?? 0,
    stationNow,
    prefabShip?.doc.theme,
  );
  pageScreens.state.machines = machinePages;
  if (machinePages.length)
    screenPlaces.current = [...screenPlaces.current, ...machinePages];
  pageScreens.state.busy = new Set(
    Array.from(c?.db.visibleBusyScreens.iter() ?? [], (row) => row.screenId),
  );
  const berthsHere =
    c && stationHere
      ? stationBerthsNow(
          stationHere,
          c.db.visibleStationBerths.iter(),
          (shipId) =>
            c.db.visibleShipDescriptions.shipId.find(shipId)?.displayName,
        )
      : undefined;
  const shipId = stationNow ? undefined : ship?.id,
    chooseCamera = (screenId: string, cameraId: string) =>
      void perform(() => {
        const { reducers } = connection.current!;
        return shipId
          ? reducers.chooseShipScreen({ shipId, screenId, cameraId })
          : // A panel with a page has one picture.
            reducers.switchScreenCamera({ screenId, slot: 0, cameraId });
      }),
    wireCamera = (screenId: string, cameraId: string, wired: boolean) =>
      void (
        shipId &&
        perform(() =>
          connection.current!.reducers.wireShipScreen({
            ...{ shipId, screenId, cameraId, wired },
          }),
        )
      ),
    facts = {
      ...{ stationNow, berthsHere, chooseCamera, wireCamera, ownsCurrentShip },
      shipDoc: stationNow ? undefined : prefabShip?.doc,
      shipView: {
        ...{ owned: ownsCurrentShip, crew: worksHere },
        powered: !!shipPower?.corePowered,
      },
    },
    panelFacts = useRef(facts);
  panelFacts.current = facts;
  panelPages.current ??= createPanelPages({
    station: () => panelFacts.current.stationNow,
    here: () => panelFacts.current.stationNow ?? panelFacts.current.shipDoc,
    vitals: () => live.current.uiState.vitals,
    berths: () => panelFacts.current.berthsHere,
    service: createServiceDesk(
      () => connection.current ?? undefined,
      () => pageScreens.changed(),
    ),
    places: () => screenPlaces.current,
    cameras(screenId) {
      if (isScreenIdBroken(brokenScreensRef.current, screenId))
        return undefined;
      const { stationNow, shipDoc, shipView } = panelFacts.current,
        db = connection.current?.db;
      if (stationNow && db)
        return stationPanelCameras(stationNow, screenFeedsOf(db), screenId);
      if (!shipDoc || !db) return undefined;
      const screens = [...db.ownShipScreens.iter()][0],
        view = shipScreensView({ ...shipView, screens });
      return shipPanelCameras(shipDoc, screens, view, screenId);
    },
    still: () => view.current?.cameraRate() === 0,
    // The window about a screen has no picture at all: the state of the server stands.
    pictured: (screenId, cameraId) =>
      pageScreens.state.used !== screenId ||
      !!view.current?.cameraPictured(screenId, cameraId),
    wirable(screenId) {
      const { shipDoc, ownsCurrentShip } = panelFacts.current,
        db = connection.current?.db;
      return shipDoc && ownsCurrentShip && db
        ? shipWirableCameras(
            shipDoc,
            [...db.ownShipScreens.iter()][0],
            screenId,
          )
        : [];
    },
    wire: (screenId, cameraId, wired) =>
      panelFacts.current.wireCamera(screenId, cameraId, wired),
    choose: (screenId, cameraId) =>
      panelFacts.current.chooseCamera(screenId, cameraId),
    guide(room) {
      const spot = stationSpot.current;
      setStationWayLit(room && spot ? stationWayTo(spot, room) : undefined);
    },
    change: () => pageScreens.changed(),
  });
  const inspectedScreen = screenPlaces.current.find(
    ({ id }) => pageScreenThing(id) === selectedObject,
  );
  const screenDetails =
    inspectedScreen &&
    actor &&
    pageScreenDetails(inspectedScreen, { x: actor.localX, y: actor.localY });
  const trade =
    ready && c && actor?.connected ? playerTrade(c, actor.id) : undefined;
  const traders =
    c && actor && ready && !seated && !trade
      ? tradeTargets(c, actor, deckHere, stationHere ? undefined : prefabShip)
      : [];
  const stationDetails =
    selectedObject?.startsWith(STATION_THING_PREFIX) && c && actor
      ? stationSpot.current && stationHere
        ? stationObjectDetails(selectedObject, {
            captains: [...c.db.visibleCaptains.iter()],
            spot: { ...stationSpot.current, station: stationHere },
            drones: c.db.visibleDrones.iter(),
            people: [...c.db.currentInteriorCrew.iter()].flatMap((row) => {
              const look = c.db.visibleCrewPresentation.characterId.find(
                row.characterId,
              );
              return row.shipId === actor.shipId && row.characterId !== actor.id
                ? [{ ...row, id: row.characterId, seated: !!look?.seated }]
                : [];
            }),
            doors: c.db.visibleStationDoors.iter(),
            lifts: c.db.visibleStationLifts.iter(),
            sections: c.db.visibleStationSections.iter(),
            lines: factoryLines ?? [],
            brokenCameras: new Set(
              [...c.db.visibleBrokenCameras.iter()].map((row) => row.cameraId),
            ),
            rackSlots: c.db.visibleRackSlots.iter(),
          })
        : (shipLineDetails(selectedObject, {
            lines: factoryLines ?? [],
            from: { x: actor.localX, y: actor.localY },
          }) ??
          (() => {
            const pose = c.db.visibleShipMotion.shipId.find(actor.shipId);
            const from = evaBody
              ? { x: evaBody.x, y: evaBody.y }
              : pose
                ? { x: pose.x, y: pose.y }
                : undefined;
            if (!from) return undefined;
            return stationOutsideDetails(selectedObject, {
              stations: [...c.db.visibleStations.iter()].flatMap((row) => {
                const m = c.db.visibleShipMotion.shipId.find(row.stationId);
                return m
                  ? [
                      {
                        stationId: row.stationId,
                        name: row.name,
                        factionId: row.factionId,
                        planId: row.planId,
                        planRevision: row.planRevision,
                        x: m.x,
                        y: m.y,
                        heading: m.heading,
                      },
                    ]
                  : [];
              }),
              from,
            });
          })())
      : undefined;
  const storageSelection = storageOf(selectedObject);
  const propellantSource =
    ready && c ? suitPropellantSource(c.db, selectedObject) : undefined;
  const prefabDetails = selectedObject?.startsWith(PREFAB_OBJECT_PREFIX)
    ? prefabDetailsOf(selectedObject)
    : undefined;
  const handlingAmmo =
    !!storageSelection.containerId &&
    inventory.items.some((i) => i.definitionId.startsWith("ship-ammo-"));
  useEffect(() => {
    if (handlingAmmo)
      gameAudio.prepare("missile-take", "missile-load", "box-in", "box-out");
  }, [handlingAmmo]);
  const nearLocker = inventory.containers.some((c) =>
    lockerDesign(c.placementId),
  );
  useEffect(() => {
    if (nearLocker)
      gameAudio.prepare("breaker", "equip", "item-composite", "item-titanium");
  }, [nearLocker]);
  const openedPlacement = storageSelection.containerId
    ? inventory.containers.find((c) => c.id === storageSelection.containerId)
        ?.placementId
    : undefined;
  const [opening, setOpening] = useState<{ id: string; ship: string }>();
  useEffect(() => {
    if (!opening) return;
    if (
      selectedObject !== opening.id ||
      constructionInstance?.id !== opening.ship
    ) {
      setOpening(undefined);
      return;
    }
    const handle = window.setTimeout(() => {
      setOpening(undefined);
      setError("Storage unavailable.");
    }, 5000);
    const frame = storageSelection.containerId
      ? requestAnimationFrame(() => {
          if (gui.current?.openContainer(storageSelection.containerId!)) {
            lockerSound(gameAudio.play, openedPlacement);
            setSelectedObject(undefined);
            setOpening(undefined);
          }
        })
      : undefined;
    return () => {
      clearTimeout(handle);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [
    opening,
    selectedObject,
    constructionInstance?.id,
    storageSelection.containerId,
    openedPlacement,
  ]);
  useEffect(() => {
    setFurnishingEdit(undefined);
  }, [
    actor?.id,
    actor?.connected,
    actor?.shipId,
    constructionInstance?.id,
    constructionInstance?.revision,
    constructionInstance?.blueprintSha256,

    ownsCurrentShip,
    c,
    interior,
  ]);
  useEffect(() => {
    setObjectMenuAt(undefined);
    setSelectedObject((id) => (readTargetId(id) ? id : undefined));
  }, [sceneKey, interior]);
  useEffect(() => {
    setObjectMenuAt(undefined);
    setSelectedObject(undefined);
  }, [actor?.id]);
  const inspectedSeat = interactions.find(
    (row) => row.placementId === selectedObject && row.kind === "seat",
  );
  if (prefabDetails && inspectedSeat) {
    prefabDetails.status = inspectedSeat.seatedByYou
      ? "You are seated here"
      : inspectedSeat.occupied
        ? "Occupied"
        : undefined;
  }
  const combatImpactRow =
    c && ready && actor?.connected
      ? [...c.db.ownCombatImpact.iter()].find(
          (row) =>
            row.characterId === actor.id &&
            row.shipId === (evaBody ? "" : actor.shipId),
        )
      : undefined;
  // EVA shots end in the world frame; the renderer draws in the own ship's frame.
  const combatImpact =
    combatImpactRow && evaBody && evaShipPose
      ? (() => {
          const c0 = Math.cos(-evaShipPose.heading),
            s0 = Math.sin(-evaShipPose.heading),
            wx = combatImpactRow.x - evaShipPose.x,
            wy = combatImpactRow.y - evaShipPose.y;
          return {
            ...combatImpactRow,
            x: c0 * wx - s0 * wy,
            y: s0 * wx + c0 * wy,
          };
        })()
      : combatImpactRow;
  // The held item (own inventory projection) and this body's latest combat action (reload timing).
  const heldHandheld = itemDefinitionOf(
    inventory.items.find((item) => item.equipmentSlot === "hand"),
  );
  const visibleFires =
    ready && c && actor?.connected ? [...c.db.visibleFireScene.iter()] : [];
  const fireRows = useRef(visibleFires);
  if (
    visibleFires.length !== fireRows.current.length ||
    visibleFires.some((f, i) => f !== fireRows.current[i])
  )
    fireRows.current = visibleFires;
  const fireScene = fireRows.current;
  // Another list only when a row changed: then the marks are laid out anew.
  const damageNow =
      ready && c && actor?.connected
        ? [...c.db.visibleSurfaceDamage.iter()]
        : [],
    damageRows = useRef(damageNow);
  if (
    damageNow.length !== damageRows.current.length ||
    damageNow.some((row, i) => row !== damageRows.current[i])
  )
    damageRows.current = damageNow;
  const brokenScreens = useMemo(
    () =>
      brokenScreensFromRows(damageRows.current, {
        shipId: actor?.shipId,
        deckId: deckHere,
      }),
    [damageRows.current, actor?.shipId, deckHere],
  );
  brokenScreensRef.current = brokenScreens;
  pageScreens.state.broken = brokenScreens;
  useEffect(() => {
    if (!brokenScreens.size) return;
    const hereGlass = readScreenPanel(screenHere);
    if (hereGlass && isScreenIdBroken(brokenScreens, hereGlass.id)) {
      screenStand.current = "window";
      if (!servicePanelOpen.current) pageScreens.stand("window");
      setScreenHere("");
    }
    if (!openPanel) return;
    const onGlass = readScreenPanel(openPanel);
    let brokenOpen = !!onGlass && isScreenIdBroken(brokenScreens, onGlass.id);
    if (!brokenOpen && stationNow) {
      const mapFixture = stationMapOfPanel(openPanel)?.fixture;
      if (mapFixture) {
        const f = stationNow.plan.fixtures.find((x) => x.id === mapFixture);
        const screenId =
          f?.kind === "map-kiosk"
            ? `kiosk:${f.id}`
            : f?.kind === "power-console"
              ? `console:${f.id}:map`
              : undefined;
        if (screenId && isScreenIdBroken(brokenScreens, screenId))
          brokenOpen = true;
      }
      if (!brokenOpen && openPanel.startsWith(READ_PANEL)) {
        const piece = openPanel.slice(READ_PANEL.length);
        const r = readableOn(stationNow.plan.id, piece);
        const room = piece.split("/")[0] ?? "";
        if (
          r &&
          r.kind !== "note" &&
          pieceScreenIds(stationNow, room, piece).some((id) =>
            isScreenIdBroken(brokenScreens, id),
          )
        )
          brokenOpen = true;
      }
      if (
        !brokenOpen &&
        openPanel === "crane" &&
        fixture.current?.service === "crane"
      ) {
        const piece = fixture.current.id;
        const room = piece.split("/")[0] ?? "";
        if (
          pieceScreenIds(stationNow, room, piece).some((id) =>
            isScreenIdBroken(brokenScreens, id),
          )
        )
          brokenOpen = true;
      }
    }
    if (
      !brokenOpen &&
      openPanel === "drones" &&
      fixture.current?.service === "drones"
    ) {
      const screenId =
        fixture.current.label === "Damage board"
          ? fixture.current.id
          : `console:${fixture.current.id}`;
      if (isScreenIdBroken(brokenScreens, screenId)) brokenOpen = true;
    }
    if (
      !brokenOpen &&
      openPanel === "component-control" &&
      panelScreen.current &&
      isScreenIdBroken(brokenScreens, panelScreen.current)
    )
      brokenOpen = true;
    if (brokenOpen) {
      closeServicePanel();
      setError(SCREEN_BROKEN_NOTICE);
    }
  }, [
    brokenScreens,
    openPanel,
    screenHere,
    stationNow,
    closeServicePanel,
    setError,
    setScreenHere,
    pageScreens,
  ]);
  useEffect(() => {
    if (combat?.weaponDefinitionId === EXTINGUISHER) setCombatEnabled(true);
  }, [combat?.weaponDefinitionId]);
  const fireRoom =
    ready && c && actor?.connected
      ? [...c.db.ownFireAlarms.iter()]
          .map((r) => r.name)
          .sort()
          .join(", ")
      : "";
  const spraying = fireScene.some((f) => f.kind === "spray");
  const nearFire =
    actor &&
    fireScene.some(
      (f) =>
        f.kind === "fire" &&
        Math.hypot(f.x - actor.localX, f.y - actor.localY) <= FIRE.reach,
    );
  const lowFireAir =
    !!fireRoom &&
    !!actor &&
    !!c &&
    [...c.db.ownShipAtmosphere.iter()].some(
      (r) =>
        r.shipId === actor.shipId &&
        r.pressureKpa <= FIRE.airWarning &&
        fireScene.some(
          (f) => f.kind === "fire" && f.roomId === r.compartmentId,
        ),
    );
  useEffect(() => {
    if (fireRoom) {
      const warning = lowFireAir
        ? "Low air · Leave or seal suit"
        : nearFire
          ? "Heat · Step back to spray"
          : "Spray or vent";
      setError("Fire in " + fireRoom + " · " + warning);
    }
  }, [fireRoom, nearFire, lowFireAir, setError]);
  const ownCombatAction =
    c && ready && actor?.connected
      ? (c.db.ownCombatAction.characterId.find(actor.id) ?? undefined)
      : undefined;
  const reloadNow = reloadClock.current.read(
    ownCombatAction,
    combat?.weaponItemId
      ? {
          itemId: combat.weaponItemId,
          definitionId: combat.weaponDefinitionId,
          energy: combat.energy,
        }
      : undefined,
  );
  // Skills at work on bodies in view, own included.
  const abilityCues =
    c && ready && actor?.connected ? [...c.db.visibleAbilityCues.iter()] : [];
  const learned = (node: string) =>
    [...(connection.current?.db.ownTalents.iter() ?? [])].some(
      (row) => row.node === node,
    );
  const braced = abilityCues.some(
    (cue) => cue.characterId === actor?.id && cue.ability === "brace",
  );
  /** Whom a hit almost killed (Last Stand): they are on one knee. */
  const kneeling = new Set(
    abilityCues
      .filter((cue) => ["last-stand", "field-bench"].includes(cue.ability))
      .map((cue) => cue.characterId),
  );
  const placedGear =
    c && ready && actor?.connected ? [...c.db.visiblePlacedGear.iter()] : [];
  const airCaches =
      c && ready && actor?.connected ? [...c.db.visibleAirCaches.iter()] : [],
    shipWakes =
      c && ready && actor?.connected ? [...c.db.visibleShipWakes.iter()] : [],
    shipCues =
      c && ready && actor?.connected ? [...c.db.visibleShipCues.iter()] : [],
    shipPacts =
      c && ready && actor?.connected ? [...c.db.visibleSkillPacts.iter()] : [];
  const medkit = medkitClock.current.read(
    c && ready && actor
      ? (c.db.ownMedkitUse.characterId.find(actor.id) ?? undefined)
      : undefined,
    actor?.id,
    ready && !!actor?.connected,
  );
  const handRepairRow =
    c && ready && actor
      ? (c.db.ownHandRepair.characterId.find(actor.id) ?? undefined)
      : undefined;
  const handRepair = repairClock.current.read(
    handRepairRow,
    ready && actor?.connected ? actor.id : undefined,
  );
  const aboardHere = <T extends { shipId: string }>(rows: Iterable<T>) =>
    [...rows].filter((row) => row.shipId === ship?.id);
  const troubles =
    c && ready && actor?.connected && ship && ship.id === actor.shipId
      ? shipTroubles({
          prefab: prefabShip,
          parts: currentShipDamage ?? [],
          cells: aboardHere(c.db.ownShipVoxelDamage.iter()),
          rooms: aboardHere(c.db.ownShipAtmosphere.iter()),
          routes: aboardHere(c.db.ownShipServiceRoutes.iter()),
          grid: shipPower,
          at: actorShipLocalPos(c.db, ship.id),
          damage: aboardHere(damageRows.current),
        })
      : [];
  const itemEffects = effectClock.current(
    c && ready && actor?.connected
      ? c.db.visibleActiveEffects.iter()
      : undefined,
  );
  const substanceEffects = substanceClock.current(
    c && ready && actor?.connected
      ? (c.db.ownSubstanceState.characterId.find(actor.id) ?? undefined)
      : undefined,
    ready && !!actor?.connected,
  );
  const ownVitals =
    c && ready && actor?.connected
      ? (c.db.ownCharacterVitals.characterId.find(actor.id) ?? undefined)
      : undefined;
  const ownStruck =
    c && ready && actor?.connected
      ? (c.db.ownStruck.characterId.find(actor.id) ?? undefined)
      : undefined;
  useEffect(() => {
    if (ownVitals?.state !== "active") setFurnishingEdit(undefined);
  }, [ownVitals?.state]);
  const flightComputer =
    c && ship
      ? [...c.db.ownAuthoredFlightPowerFittings.iter()].find(
          (row) => row.shipId === ship.id && row.kind === "computer",
        )
      : undefined;
  // A guest reads only of the batteries in sight, which say nothing about the whole ship (#493).
  const flyingByRight = seated && !!(rights & SHIP_RIGHT.fly);
  const helmStores = ownsCurrentShip || flyingByRight ? shipStores : undefined;
  const allStores = ownsCurrentShip ? shipStores : undefined,
    lights = roomPower(allStores, shipPower);
  const [readPowerNews] = useState(powerNews),
    [batteryNews, setBatteryNews] = useState<ContextNotice>();
  const powerShip = constructionInstance?.id;
  useEffect(() => {
    const news = powerShip && readPowerNews(powerShip, allStores, lights);
    if (news || news === null) setBatteryNews(news ?? undefined);
  }, [powerShip, allStores, lights, readPowerNews]);
  useEffect(() => {
    if (!batteryNews) return;
    const timer = setTimeout(setBatteryNews, 12_000, undefined);
    return () => clearTimeout(timer);
  }, [batteryNews]);
  // Presentation eligibility is deliberately narrower than a readable ship view.
  // setIntent and scheduled consumption remain the authoritative validators.
  const field =
    ship && c
      ? [...c.db.ownSupercruise.iter()].find((r) => r.shipId === ship.id)
      : undefined;
  const transit = field?.reason === "" ? field : undefined;
  const fieldRequest = useRef<"enter" | "exit" | undefined>(undefined);
  const previousField = useRef(false);
  /** Why the field falls together, from the moment it begins. */
  const fieldFall =
    transit?.ending && transit.ending !== LET_GO ? transit.ending : undefined;
  const fieldEnd = fieldFall ?? field?.reason;
  useEffect(() => {
    // The autopilot says itself why it stops.
    if (
      previousField.current &&
      seated &&
      fieldEnd &&
      fieldEnd !== "Arrived" &&
      !field?.guided
    )
      setError("Supercruise ended · " + fieldEnd);
  }, [fieldEnd, seated]);
  useEffect(() => {
    // Let go, the row is gone at the end and the ship is in ordinary cruise. Every other end brakes it.
    if (previousField.current && !transit && seated && field?.reason) {
      cruise.cancel();
      refresh((v) => v + 1);
    }
    previousField.current = !!transit;
  }, [!!transit, field?.reason, seated]);
  // The seat survives a socket renewal. A fresh lease is still required to send.
  const helmIdentity =
    ready &&
    actor?.connected &&
    ownVitals?.state === "active" &&
    !evaBody &&
    seated &&
    station?.operational &&
    station.occupantId === actor.id &&
    authoredFlight.status?.seatState === "seated"
      ? [
          actor.id,
          actor.shipId,
          station.id,
          authoredFlight.status.seatRevision,
          authoredFlight.status.admissionRevision,
        ].join(":")
      : undefined;
  const driveOffline =
    flightComputer?.powered === false ||
    shipPower?.corePowered === false ||
    availableForwardThrust === 0;
  const cruiseRelation =
    authoredFlight.admitted &&
    compiledPhysics?.status === "ready" &&
    (availableForwardThrust ?? 0) > 0 &&
    flightComputer?.powered &&
    shipPower?.corePowered
      ? helmIdentity
      : undefined;
  const lastHit = combatImpact
    ? {
        shotSequence: combatImpact.shotSequence,
        damage: combatImpact.damage,
        kind: combatImpact.kind,
        label:
          (combatImpact.kind === "object"
            ? prefabObjectName(
                prefabShip?.doc,
                prefabShip?.catalog,
                combatImpact.targetId,
              )
            : combatImpact.kind === "drone"
              ? droneName(c?.db.visibleDrones.iter(), combatImpact.targetId)
              : IMPACT_LABELS[combatImpact.kind]) ?? "Target",
        targetState: combatImpact.targetState,
        targetHp: combatImpact.targetHp,
        targetMaxHp: combatImpact.targetMaxHp,
      }
    : undefined;
  const isAdmin = developer.allowed;
  useLayoutEffect(() => frames.reset, [frames, c, isAdmin]);
  const vesselServices: MenuService[] = awaitingShip
    ? []
    : [
        ...(actor?.shipId
          ? [
              { id: "ship-systems", label: "Ship systems" },
              { id: "ship-rights", label: "Rights aboard" },
            ]
          : []),
        ...((ownsCurrentShip || worksHere) && !stationVisit
          ? [{ id: "component-control", label: "Machines and lines" }]
          : []),
        ...(ownsCurrentShip && !stationVisit
          ? [{ id: "build-line", label: "Build a production line" }]
          : []),
        ...(acceptedInterior &&
        c &&
        (ownsCurrentShip ||
          [...c.db.ownShipCargoContainers.iter()].some(
            (row) => row.shipId === actor?.shipId,
          ) ||
          [...c.db.ownShipInventoryGrants.iter()].some(
            (row) => !row.revoked && row.shipId === actor?.shipId,
          ))
          ? [{ id: "cargo", label: "Cargo manager" }]
          : []),
        ...(ready ? shopsInReach(c) : []),
        ...(ready ? [{ id: "quests", label: "Quests" }] : []),
        ...(ready && c && hasWallet(c)
          ? [{ id: "wallet", label: "Wallet" }]
          : []),
        ...(acceptedInterior && c && c.db.ownShipAtmosphere.count() > 0n
          ? [{ id: "atmosphere", label: "Atmosphere" }]
          : []),
        ...(actor?.shipId
          ? [{ id: "eva-links", label: "Docking & rescue" }]
          : []),
        ...(ready &&
        c &&
        seated &&
        [...c.db.ownStationOffers.iter()].some((row) => !row.ownId)
          ? [{ id: "place-station-core", label: "Place station core" }]
          : []),
        ...(ready && c && ownStationsHere(c.db).length
          ? [
              {
                id: "own-station",
                label:
                  ownStationsHere(c.db).length > 1
                    ? "Your stations"
                    : "Your station",
              },
            ]
          : ready &&
              c &&
              seated &&
              ![...c.db.ownStationOffers.iter()].some((row) => !row.ownId)
            ? [{ id: "own-station", label: "How to build a station" }]
            : []),
        ...(evaSuitRow ? [{ id: "eva-suit", label: "EVA suit" }] : []),
        ...developer.menu,
      ];
  const routeScope =
    ship && sharedAdmission && actor
      ? [actor.id, ship.id, sharedAdmission.systemId].join(":")
      : undefined;
  const shipOrder =
    c && ship
      ? (c.db.ownShipAutopilot.shipId.find(ship.id) ?? undefined)
      : undefined;
  autopilot.follow(
    routeScope ?? "",
    shipOrder,
    // The place of a station that holds the ship is no place of the ship.
    stationHere ? undefined : evaShipPose,
  );
  const stars =
    c && ready && sharedAdmission
      ? starsOf(
          c.db,
          sharedAdmission.systemId,
          ship?.id,
          starCourse.goalOf(actor?.id),
        )
      : undefined;
  // Behind a jump the mark moves on to the next gate. The pilot says when the ship flies there.
  if (c && routeScope && evaShipPose && !evaBody)
    starCourse.follow(stars, (gateId) => {
      const rows = placeRows(c.db);
      if (!rows.gates.some((row) => row.gateId === gateId)) return false;
      autopilot.set(routeScope, courseTo(rows, gateId, evaShipPose));
      return true;
    });
  const job =
    c && ready ? jobObjective(c, sharedAdmission?.systemId) : undefined;
  const shipRoute =
    c && shipOrder?.active && evaShipPose && !evaBody && !stationHere
      ? routeOf(
          shipOrder,
          evaShipPose,
          [
            ...goalPlaces(
              {
                stations: stationRows,
                gates: c.db.visibleTransitGates.iter(),
                owned: c.db.visibleOwnStations.iter(),
              },
              sharedAdmission?.systemId ?? "",
            ),
            ...(job?.name ? [job] : []),
          ],
          envelope,
          !!transit,
        )
      : undefined;
  const autopilotText = shipRoute ? routeLine(shipRoute) : autopilot.gaveUp;
  const routeWaypoint =
    routeScope && autopilot.waypoint?.scope === routeScope
      ? autopilot.waypoint
      : undefined;
  const jumpStatus =
    c && ship && !evaBody && !stationHere
      ? jumpTravelStatus(c.db, ship.id)
      : undefined;
  const waypointEta = etaOf({
    waypoint: routeWaypoint,
    ship: evaShipPose,
    shipRoute,
    active: autopilot.active,
    stage: autopilot.stage,
    envelope,
    transit,
    jumpStatus,
    onStation: !!stationHere,
  });
  const layout = useMemo(
    () =>
      ownsCurrentShip || rights & SHIP_RIGHT.guns
        ? helmLayout(prefabShip)
        : undefined,
    [prefabShip, ownsCurrentShip, rights],
  );
  // Cool Hands: the guns hit in full further out while the player sits at the helm, as on the server.
  const gunRange =
    c && ready && seated && layout
      ? characterEffects([...c.db.ownTalents.iter()].map((t) => t.node))
          .gunRange
      : 1;
  const helmMounts =
    layout?.(
      c && ship && ready
        ? [...c.db.ownShipMountSlots.iter()].filter((m) => m.shipId === ship.id)
        : [],
    )?.map((m) => {
      const telemetry: WeaponGroupTelemetry | undefined = weaponRows.find(
        (r) => r.mountId === m.mount,
      );
      const reach = m.group === "guns" ? { ...m, reach: gunRange } : m;
      return telemetry?.cooldownMs
        ? {
            ...reach,
            chargeMs: telemetry.chargeMs ?? m.chargeMs,
            cadenceMs: telemetry.cooldownMs + (m.rotary ? 0 : 20),
          }
        : reach;
    }) ?? [];
  const bindingsKey =
    ship && actor && (ownsCurrentShip || rights & SHIP_RIGHT.guns)
      ? "sidereal.fire-groups.v1:" + actor.id + ":" + ship.id
      : "";
  const bindings = useMemo(
    () => readBindings(bindingsKey),
    [bindingsKey, bindingChange],
  );
  const groupModes = useMemo(
    () => readGroupModes(bindingsKey),
    [bindingsKey, bindingChange],
  );
  const switchedOff = new Set(
    c && ready && ship
      ? [...c.db.ownShipSwitches.iter()]
          .filter((s) => s.shipId === ship.id && !s.enabled)
          .map((s) => s.mountId)
      : [],
  );
  for (const row of weaponRows as readonly WeaponGroupTelemetry[])
    if (row.switchedOn === false) switchedOff.add(row.mountId);
  const inspected = helmMounts.find(
    (m) => selectedObject === PREFAB_OBJECT_PREFIX + "mount:" + m.mount,
  );
  const weapons = controls(
    helmMounts,
    bindings,
    weaponGroup,
    inspected?.mount,
    currentShipDamage ?? [],
    transit || cruise.active || autopilot.active
      ? "Leave cruise and autopilot"
      : shipPower && !shipPower.corePowered
        ? "Core offline"
        : undefined,
    switchedOff,
    groupModes,
  );
  const magazine =
    seated && ready && c && ship && helmMounts.length
      ? (c.db.ownShipRearm.shipId.find(ship.id) ?? undefined)
      : undefined;
  /** Rounds for this weapon in crates on the cargo grid, as the helm knows them. */
  const ammoSpareInfo = (component: string) => {
    const type =
      prefabShip &&
      shipComponentCatalogFor(prefabShip.catalog.revision).components.find(
        (part) => part.id === component,
      )?.weapon?.ammoType;
    if (!magazine || !type) return undefined;
    const aboard = JSON.parse(magazine.aboardJson)[shipAmmoItemId(type)] ?? 0;
    return { ammoType: type, aboard };
  };
  const roundsAboard = (component: string): number | undefined =>
    ammoSpareInfo(component)?.aboard;
  if (inspected && prefabDetails && bindingsKey) {
    const row = weaponRows.find((r) => r.mountId === inspected.mount),
      missile = inspected.group === "missiles";
    if (
      row &&
      row.barrelCount > 1 &&
      (row.mode === "rotating" || row.mode === "salvo")
    ) {
      prefabDetails.name =
        row.barrelCount === 4 ? "Quad autocannon XL" : "Triple autocannon LG";
      prefabDetails.barrelMode = row.mode;
      prefabDetails.barrels = {
        count: row.barrelCount,
        periodS:
          row.cooldownMs / 1000 / (row.mode === "salvo" ? row.barrelCount : 1),
      };
      prefabDetails.canChangeMode = seated;
    }
    prefabDetails.image ??= shipPartIcon(inspected.component);
    prefabDetails.fireGroup = assignedGroup(inspected, bindings);
    prefabDetails.groupMode = groupModes[prefabDetails.fireGroup] ?? "Together";
    const power = prefabDetails.stats.find((r) => r.label === "Power draw");
    const exclude = [
      "Range",
      "Rate",
      "Power draw",
      ...(row ? ["Heat", "Damage"] : []),
    ];
    prefabDetails.stats = [
      ...(power
        ? [
            {
              ...power,
              label: row
                ? row.powered
                  ? "Power · on"
                  : row.energyPerShotJ
                    ? "Grid demand"
                    : "Power · off"
                : "Power",
            },
          ]
        : []),
      ...weaponReadings(
        inspected,
        row && { ...row, aboard: roundsAboard(row.component) },
        variant,
        warhead,
      ),
      ...prefabDetails.stats.filter((r) => !exclude.includes(r.label)),
    ];
    prefabDetails.status =
      (currentShipDamage?.some(
        (d) => d.objectId === "mount:" + inspected.mount && d.hp <= 0,
      )
        ? "Destroyed"
        : row
          ? row.heatJ + row.heatPerShotJ > row.heatCapacityJ
            ? "Cooling"
            : row.powered
              ? !row.unlimited &&
                row.ammoLeft >= 0 &&
                row.ammoLeft < (missile ? 1 : row.roundsPerShot)
                ? row.ammoLeft
                  ? "Reloading"
                  : "Empty"
                : "Online"
              : row.energyPerShotJ
                ? "Awaiting charge"
                : "Unpowered"
          : "Installed") +
      " · " +
      (inspected.group === "missiles" ? "Launcher" : "Guns");
  }
  const launcher = weapons.active.enabled.find((m) => m.group === "missiles");
  const lock =
    launcher && ship && c && ready
      ? [...c.db.ownMissileLock.iter()].find(
          (row) => row.shipId === ship.id && row.variant === variant,
        )
      : undefined;
  const lockedShip = lock?.targetShipId;
  const trackingIntel = inspectingSpace || !!lockedShip;
  useEffect(() => {
    if (c && trackingIntel) return observeIntel(c, () => refresh((v) => v + 1));
  }, [c, trackingIntel]);
  const contacts =
    launcher && variant !== "standard" && ship && c && ready
      ? [...c.db.visibleShipMotion.iter()]
          .filter(
            (row) =>
              row.shipId !== ship.id &&
              row.systemId === sharedAdmission?.systemId,
          )
          .map((row) => ({
            shipId: row.shipId,
            x: row.x,
            y: row.y,
            name:
              c.db.visibleShipDescriptions.shipId.find(row.shipId)
                ?.displayName ?? "Contact",
          }))
      : [];
  // Every selected mount, so the readout counts the same guns as the group
  // title. An inspected mount owns the readout; else a launcher leads, then
  // the guns with limits, then the all-round turrets.
  const pinnedMount =
    inspected && weapons.active.enabled.includes(inspected)
      ? inspected
      : undefined;
  const leadMount = pinnedMount ?? launcher;
  const lockedContact = contacts.find((t) => t.shipId === lockedShip);
  const lockedKey = "space:ship:" + lockedShip;
  const shipDefense =
    seated && c && ready && actor && prefabShip && helmMounts.length
      ? (c.db.ownShipDefense.shipId.find(actor.shipId) ?? {
          enabled: false,
          status: "Manual",
          shotsLeft: -1,
          lastDamage: 0,
        })
      : undefined;
  const attackQueueHud =
    seated && c && ready && actor && prefabShip && sharedAdmission && !interior
      ? buildAttackQueueHud(
          c.db,
          actor.shipId,
          sharedAdmission.systemId,
          ship,
          attackQueueNotice || undefined,
        )
      : undefined;
  const markerTarget =
    lockedContact && c && ship && sharedAdmission
      ? {
          x: lockedContact.x,
          y: lockedContact.y,
          key: lockedKey,
          vitals: contactVitals(
            lockedKey,
            targetIntel(c, lockedKey, ship.id, sharedAdmission.systemId),
          ),
        }
      : undefined;
  const envelopeMounts = [
    ...(leadMount ? [leadMount] : []),
    ...weapons.active.enabled
      .filter((m) => m !== leadMount)
      .sort((a, b) => Number(a.arcDeg >= 360) - Number(b.arcDeg >= 360)),
  ];
  const depot =
    magazine && c
      ? (c.db.ownRearmStation.shipId.find(magazine.shipId) ?? undefined)
      : undefined;
  const guns = weapons.selected === "guns";
  const left = magazine && (guns ? magazine.gunsLeft : magazine.missilesLeft);
  const standings =
    c && ready && actor && ship && sharedAdmission && !evaBody
      ? [...c.db.ownFactions.iter()]
      : [];
  const beacon = standings.find(
    (r) => r.beaconSystem === sharedAdmission?.systemId,
  );
  const berthWay =
    c && ready && ship
      ? berthLead(
          c.db,
          seated && helmIdentity
            ? {
                follows:
                  !!cruiseRelation && !!envelope && canDockItself(envelope),
                dock: () => orderAutopilot("berth"),
              }
            : undefined,
        )
      : undefined;
  const inSpace = {
    stations: stationRows,
    systemId: sharedAdmission?.systemId,
    fields: activeSpaceRegion?.charted,
    ship,
    platform: beacon && { x: beacon.beaconX, y: beacon.beaconY },
  };
  systemIdRef.current = sharedAdmission?.systemId;
  questInSpaceRef.current = (target) =>
    questLead({
      ...inSpace,
      ship: live.current.ship ?? inSpace.ship,
      target,
      gates: c?.db.visibleTransitGates.iter(),
    }).space;
  const questWay = questLead({
    ...inSpace,
    target: c && ready ? quests.target() : undefined,
    spot: stationSpot.current,
    ownShip: stationSpot.current && c ? ownShipDoor(c.db) : undefined,
    shuttle: !!stationSpot.current && !!c && shipIsAway(c.db),
    aboard:
      acceptedInterior && actor?.connected && !seated && !evaBody
        ? {
            helm:
              helmHere && station
                ? { x: station.localX, y: station.localY }
                : undefined,
            exit: berthWay?.exit && {
              planId: berthWay.planId,
              ...berthWay.exit,
            },
          }
        : undefined,
    gates: c?.db.visibleTransitGates.iter(),
  });
  questWayRef.current = questWay;
  chosenLeadRef.current =
    c && ready && stationWayLit && stationWayLit !== jobWayRef.current
      ? chosenLead({
          spot: stationSpot.current,
          way: stationWayLit,
          job: quests.target(),
          ownShip: ownShipDoor(c.db, stationWayLit.berth),
        })
      : undefined;
  // With a berth asked for, or in the middle of a flight, they have something to do.
  spaceIdea.current =
    ideas &&
    c &&
    ready &&
    actor?.connected &&
    ship &&
    sharedAdmission &&
    !evaBody &&
    !berthWay &&
    !autopilot.active &&
    !jumpInProgress(c.db, ship.id)
      ? ideaInSpace({
          ship,
          stations: placesOf(
            { stations: stationRows, gates: [] },
            sharedAdmission.systemId,
          ).map((place) => ({
            ...place,
            planId:
              stationRows.find((row) => row.stationId === place.id)?.planId ??
              "",
          })),
          fields: activeSpaceRegion?.charted ?? [],
          zoneIds,
          laser: shipMiningLasers.length > 0,
          flight:
            (ownsCurrentShip || rights & SHIP_RIGHT.fly) &&
            helmHere &&
            !couch &&
            !transit &&
            !cruise.active
              ? () => {
                  const atHelm = live.current.uiState.seated;
                  return {
                    seated: atHelm,
                    mouse: playerControls.device === "keyboard",
                    key: playerControls.word(atHelm ? "map" : "interact"),
                  };
                }
              : undefined,
          jobs: [...c.db.ownJobs.iter()],
          nowMicros: Date.now() * 1000,
        })
      : undefined;
  if (ownsCurrentShip && prefabShip) goalShip.current = prefabShip;
  if (c && actor && ownsCurrentShip && prefabShip && constructionInstance)
    skillShip.current = {
      characterId: actor.id,
      parts: shipSkillParts(
        prefabShip.doc.mounts,
        [...c.db.ownShipMountSlots.iter()].filter(
          (slot) => slot.shipId === constructionInstance.id,
        ),
      ),
    };
  // On a station, at a berth, or in space with nothing else to do.
  goal.current =
    ideas &&
    c &&
    ready &&
    actor?.connected &&
    !evaBody &&
    (stationHere || berthWay?.exit || (!berthWay && !autopilot.active))
      ? nextGoal(readMeans(c, inventory.items, goalShip.current, stationRows))
      : undefined;
  const exposureDueMicros =
    (evaSuitRow &&
      c?.db.ownExposure.characterId.find(evaSuitRow.characterId)
        ?.exposureDueMicros) ??
    0n;
  const breathS = breathSeconds(
    [...(c?.db.ownTalents.iter() ?? [])].map((t) => t.node),
  );
  bodyReading.current =
    ready && actor?.connected
      ? {
          vitals: ownVitals,
          exposureDueMicros,
          breathS,
          suit: evaSuitRow,
          visor: wornGear.some(
            (i) => i.slot === "helmet" && isVisoredHelmet(i.id),
          ),
          goggles: wornGear.some(
            (i) => i.slot === "helmet" && isNightGoggles(i.id),
          ),
          outside: !!evaBody,
          seated,
          stunnedUntil: itemEffects.find(
            (e) => e.targetId === actor.id && e.effect === "knockout",
          )?.endsAt,
          brownout: shipPower?.brownout,
          electronics: seated
            ? new Map(
                currentShipDamage
                  ?.filter((d) => isElectronics(d.componentId))
                  .map((d) => [d.objectId, d.hp]),
              )
            : undefined,
        }
      : undefined;
  const uiState: GameUIState = {
    attackQueue: attackQueueHud,
    networkTelemetry: network.read,
    ownsShip: ownsCurrentShip,
    flightTelemetry:
      c &&
      ready &&
      actor?.connected &&
      ((ownsCurrentShip && !passengerVisit) ||
        worksHere ||
        rights & SHIP_RIGHT.fly) &&
      ship &&
      prefabShip &&
      constructionInstance?.id === ship.id &&
      !evaBody
        ? {
            id: ship.id,
            read: () =>
              flightReading(
                prefabShip,
                live.current.ship ?? ship,
                compiledPhysics,
                envelope,
                shipPower,
                [...c.db.ownShipMountSlots.iter()].filter(
                  (m) => m.shipId === ship.id,
                ),
                weaponRows,
                [...c.db.ownAuthoredFlightActuators.iter()].filter(
                  (a) => a.shipId === ship.id,
                ),
                // The crew reads these too.
                [...c.db.ownShipComponentDamage.iter()].filter(
                  (d) => d.shipId === ship.id,
                ),
                [...c.db.ownShipSwitches.iter()].filter(
                  (s) => s.shipId === ship.id,
                ),
              ),
          }
        : undefined,
    factions: standings.length
      ? {
          rows: standings,
          sentinel:
            beacon && ship
              ? {
                  factionId: beacon.id,
                  x: beacon.beaconX,
                  y: beacon.beaconY,
                  distanceM: Math.hypot(
                    ship.x - beacon.beaconX,
                    ship.y - beacon.beaconY,
                  ),
                }
              : undefined,
        }
      : undefined,
    progress:
      c && ready && actor?.connected
        ? progressState(
            actor.id,
            c.db.ownProgress.iter(),
            c.db.ownSkills.iter(),
            c.db.ownTalents.iter(),
            abilityClock.current.read(actor.id, c.db.ownAbilities.iter()),
            undefined,
            c.db.ownArenaPrizes.iter(),
            // The ship they were last aboard, also while they walk on a station.
            skillShip.current?.characterId === actor.id
              ? skillShip.current.parts
              : undefined,
          )
        : undefined,
    markerTarget,
    threat:
      c && ready && ship && !evaBody && !stationHere
        ? pirateMark(c.db)
        : undefined,
    // The autopilot lets go by itself.
    letGo:
      seated && ship && envelope && !evaBody && !autopilot.active
        ? letGoMark(ship, envelope, {
            field: transit,
            goal:
              autopilot.waypoint?.scope === routeScope
                ? autopilot.waypoint
                : contactKey &&
                    !(
                      selectedTarget?.kind === "body" &&
                      bodyEndsSupercruise(
                        systemPlaces.bodies.find(
                          (b) => b.id === selectedTarget.id,
                        ),
                      )
                    )
                  ? targetAt(c!.db, contactKey, observer!, systemPlaces)
                  : undefined,
            rocks: c?.db.nearbyFieldAsteroids.iter(),
            rockDistanceM: c
              ? [...c.db.ownRockAhead.iter()][0]?.distanceM
              : undefined,
            radiusM: shipRadiusM,
          })
        : undefined,
    objective:
      c && ready && (ship || evaBody) && !stationHere
        ? ((seated ? berthWay?.space : undefined) ??
          // At the berth the task is on the station, not at its middle in space.
          (berthWay?.exit ? undefined : job) ??
          (seated && !berthWay ? questWay.space : undefined))
        : undefined,
    tactical:
      routeScope && actor && sharedAdmission && !evaBody
        ? {
            scope: routeScope,
            characterId: actor.id,
            systemId: sharedAdmission.systemId,
            waypoint: routeWaypoint,
            eta: waypointEta,
            active: autopilot.active,
            stage: autopilot.stage,
            // A running autopilot can be stopped even while a reading is missing.
            canPilot:
              (!!cruiseRelation && canNavigate(envelope)) ||
              (!!helmIdentity && autopilot.active),
            stations: placesOf(
              {
                stations: stationRows,
                gates: c?.db.visibleTransitGates.iter() ?? [],
                owned: c?.db.visibleOwnStations.iter(),
              },
              sharedAdmission.systemId,
            ),
            fields: activeSpaceRegion?.charted,
            harms: chartedHarms(activeSpaceRegion?.zones),
            finds: findsOnChart(airCaches, shipWakes, Date.now() * 1000),
            leads: knowledge.chart(),
            stars,
            onStation: stationHere
              ? (() => {
                  const ownShip = c
                    ? (stationVisit?.returnShipId &&
                        !c.db.visibleOwnStations.shipId.find(
                          stationVisit.returnShipId,
                        ) &&
                        c.db.ownShips.id.find(stationVisit.returnShipId)) ||
                      [...c.db.ownShips.iter()].find(
                        (s) =>
                          s.id !== stationHere.stationId &&
                          !c.db.visibleOwnStations.shipId.find(s.id),
                      )
                    : undefined;
                  const motion =
                    ownShip && c
                      ? c.db.visibleShipMotion.shipId.find(ownShip.id)
                      : undefined;
                  return {
                    stationId: stationHere.stationId,
                    stationName: stationHere.name,
                    playerName: actor.name,
                    dockedShip:
                      ownShip &&
                      motion &&
                      motion.systemId === sharedAdmission.systemId
                        ? {
                            id: ownShip.id,
                            name: ownShip.name,
                            x: motion.x,
                            y: motion.y,
                            heading: motion.heading,
                          }
                        : undefined,
                  };
                })()
              : undefined,
          }
        : undefined,
    airlock,
    zones: zoneNames,
    autopilot: autopilotText,
    contextNotice:
      assignment.notice ??
      (c
        ? pirateNotice(c.db, actor?.shipId, {
            payment: helmIdentity
              ? {
                  key: playerControls.hints("pay-passage").length
                    ? playerControls.word("pay-passage")
                    : "",
                  send: (key, row) => answerRadio(key, row),
                }
              : undefined,
            outside:
              outsideView && acceptedInterior && interior
                ? playerControls.word("view")
                : undefined,
            helmOut: troubles.some((t) => t.icon === "helm" && t.danger),
            returnFire: shipDefense && {
              key: playerControls.word("return-fire"),
              on: shipDefense.enabled,
            },
          })
        : undefined) ??
      berthWay?.landing ??
      (invitation
        ? {
            title: nameText(invitation.shipName),
            icon: "users",
            seconds: 8,
            short: "Invitation · Rights aboard",
            lines: [roleOf(invitation.rights) + " · Open Ship → Rights aboard"],
          }
        : undefined) ??
      (seated && c && ready ? radioNotice(c.db) : undefined) ??
      autopilotNotice(ship?.id, shipOrder, undefined, seated, () =>
        c ? dockingPanel(c.db, seated) : undefined,
      ) ??
      (stationSpot.current &&
      c &&
      shipIsAway(c.db) &&
      !(actor && hasCrewBerth(c.db, actor.shipId, actor.id))
        ? SHIP_AWAY_NOTICE
        : undefined) ??
      batteryNews ??
      // A receipt can arrive while another load waits at the gate.
      activeMiningNotice(c?.db, actor?.shipId) ??
      tractorNotice(c?.db, actor?.shipId) ??
      (outsideViewHint && !outsideView ? OUTSIDE_VIEW_HINT : undefined) ??
      airlockNotice(logicRows, logicShipId, logicModel, aboardPoint) ??
      (awaitingShip
        ? {
            title: "No ship assigned",
            ...{ icon: "ship", folds: true },
            short: "A new one will be assigned to you",
            lines: [
              "Your character and personal kit are safe.",
              "A new ship will be assigned to your account.",
            ],
          }
        : passengerInterior
          ? {
              title: passengerInterior.name,
              ...{
                icon: "users",
                seconds: 6,
                short: rights ? roleOf(rights) : "You are a passenger",
              },
              lines: [
                ...(passengerInterior.flightStatus !== "ready"
                  ? [`Flight unavailable: ${passengerInterior.flightReason}`]
                  : []),
                c
                  ? [...c.db.currentInteriorCrew.iter()]
                      .filter((p) => p.shipId === passengerInterior.shipId)
                      .map((p) => p.name)
                      .join(", ")
                  : "",
              ],
            }
          : undefined),
    shipTrouble: {
      items: troubles,
      ...handRepair,
      drones:
        c && ship && troubles.length
          ? droneRepair(
              [...c.db.ownShipBuildQueue.iter()].find(
                (row) => row.shipId === ship.id,
              ),
              {
                own: !!c.db.ownShips.id.find(ship.id),
                docked:
                  c.db.ownStationBerth.shipId.find(ship.id)?.phase === "docked",
                mounts: prefabShip?.doc.mounts ?? [],
                offer: stationRepairOffer(c.db, ship.id),
              },
            )
          : undefined,
    },
    accountKind: auth?.kind === "oidc" ? "oidc" : "development",
    account: {
      name: accountName,
      ...accountSummary(c, actor?.id, !!auth),
    },
    vesselServices: [...vesselServices],
    isAdmin,
    sharedEntry: sharedEnabled && !awaitingShip ? sharedEntry.state : undefined,
    characterAppearance: cosmetics,
    biography: () => {
      const current = connection.current;
      const row = current?.db.ownBackground.iter().next().value;
      if (!current || !row?.characterId || row.characterId !== actor?.id)
        return;
      return {
        characterId: row.characterId,
        story: row.story,
        faction: row.faction,
        save: (choice) =>
          current.reducers.chooseBackground({
            ...choice,
            characterId: row.characterId,
            operationId: createOperationId(),
          }),
      };
    },
    audio: gameAudio.mix(),
    audioUsual: defaults,
    graphics: view.current?.getGraphicsSettings(),
    antialiasing: view.current?.getAntialiasing(),
    localLightLimit: view.current?.getLocalLightBudget().limit,

    combat: {
      enabled: combatEnabled,
      active: !!combat?.aimActive,
      definitionId: combat?.weaponDefinitionId,
      spares: carriedRefills(combat?.weaponDefinitionId, inventory),
      weaponName:
        itemDefinitionOf(
          combat?.weaponDefinitionId
            ? {
                id: combat.weaponItemId,
                definitionId: combat.weaponDefinitionId,
              }
            : undefined,
        )?.name ??
        heldHandheld?.name ??
        "Equip a weapon",
      note: combatNote(
        combat?.weaponDefinitionId,
        heldHandheld,
        combat?.weaponItemId,
      ),
      reload: reloadNow && { ...reloadNow, canStop: learned("half-load") },
      energy:
        combat?.weaponDefinitionId === EXTINGUISHER
          ? combat.energy * 100
          : (combat?.energy ?? 0),
      capacity:
        combat?.weaponDefinitionId === EXTINGUISHER
          ? 100
          : (combat?.capacity ?? 0),
      shotCost:
        combat?.weaponDefinitionId === EXTINGUISHER
          ? combat.shotCost * 100
          : (combat?.shotCost ?? 0),
      kept: combat?.kept,
      lastHit,
    },
    suit: evaSuitRow && {
      reserves: evaReserves(evaSuitRow),
      helmetSealed: evaSuitRow.helmetSealed,
      sealIntegrity: evaSuitRow.sealIntegrity,
      outside: !!evaBody,
      canToggleBoots:
        !!constructionVisit &&
        constructionVisit.instanceId === actor?.shipId &&
        !evaBody &&
        !seated &&
        !couch &&
        !constructionSeat,
      maglockActive: evaSuitRow.maglockActive,
      maglockRequested: evaSuitRow.maglockRequested,
    },
    // The server respawns the dead aboard their own ship (owned access), else in place.
    vitals: ownVitals && {
      ...ownVitals,
      // On a station it is the medical room there.
      respawnAt: stationHere
        ? `on ${nameText(stationHere.name)}`
        : (gameShipAccess || (evaBody && ownsCurrentShip)) && ship
          ? `aboard ${nameText(ship.name)}`
          : undefined,
      beacon: beaconToComeBack(placedGear),
    },
    rescue:
      worldStarted &&
      c &&
      ready &&
      actor?.connected &&
      actor.shipId &&
      !evaBody &&
      !stationHere
        ? rescueState(
            c.db,
            actor.shipId,
            !!gameShipAccess,
            evaModelOfDocument(constructionInstance?.documentJson)?.entries,
            strandedBy(
              prefabShip?.doc.mounts,
              currentShipDamage,
              c.db.ownShipPropellant.shipId.find(actor.shipId) ?? undefined,
            ),
          )
        : undefined,
    struck: ownStruck,
    shipHud: actor?.shipId
      ? {
          shields: shieldRows,
          propellant:
            ready && c
              ? (c.db.ownShipPropellant.shipId.find(actor.shipId) ?? undefined)
              : undefined,
          grid:
            shipPower && shipPower.demandW >= 0
              ? {
                  generationW: shipPower.generationW,
                  demandW: shipPower.demandW,
                  brownout: shipPower.brownout,
                  battery: batteryReading(helmStores, shipPower),
                  capacitors: helmStores?.capacitors,
                }
              : undefined,
          weapons: seated && ready && prefabShip ? weapons : undefined,
          fire:
            seated && ready && prefabShip && helmMounts.length
              ? (() => {
                  const now = performance.now();
                  const pingRow =
                    c && actor
                      ? c.db.ownSensorPing.shipId.find(actor.shipId)
                      : undefined;
                  const darkRow =
                    c && actor
                      ? c.db.ownShipRunningDark.shipId.find(actor.shipId)
                      : undefined;
                  const stamps: bigint[] = [];
                  if (pingRow?.startMicros) stamps.push(pingRow.startMicros);
                  if (darkRow?.sinceMicros) stamps.push(darkRow.sinceMicros);
                  for (const w of weaponRows)
                    if (w.lastFiredMicros) stamps.push(w.lastFiredMicros);
                  const railCharges =
                    c && ship
                      ? [...c.db.visibleShipRailCharges.iter()].filter(
                          (r) => r.shipId === ship.id,
                        )
                      : [];
                  for (const rc of railCharges)
                    if (rc.startedMicros) stamps.push(rc.startedMicros);
                  if (stamps.length) serverSeconds(stamps);
                  const toLocalMs = (m: bigint) =>
                    serverMicrosToLocalMs(m, now);
                  return {
                    groups: groupReadouts(
                      weapons.groups,
                      helmMounts,
                      bindings,
                      currentShipDamage ?? [],
                      weaponRows,
                      {
                        railCharges,
                        switchedOff,
                        missilesLockedOut:
                          variant !== "standard" && !lock?.ready,
                        sparesOf: ammoSpareInfo,
                        capacitors: helmStores?.capacitors,
                        now,
                        toLocalMs,
                      },
                    ),
                    number: weapons.number,
                    active: {
                      count: weapons.active.count,
                      blocked: weapons.active.blocked,
                    },
                    missile: launcher
                      ? {
                          variant,
                          warhead,
                          target: lock?.targetShipId,
                          ready: lock?.ready,
                          alone: weapons.active.enabled.every(
                            (m) => m.group === "missiles",
                          ),
                          name: contacts.find(
                            (t) => t.shipId === lock?.targetShipId,
                          )?.name,
                        }
                      : undefined,
                  };
                })()
              : undefined,
          rearm:
            weapons.number !== 0 && magazine && left !== undefined && left >= 0
              ? {
                  shipId: magazine.shipId,
                  bank: weapons.selected,
                  left,
                  spares: guns ? magazine.gunSpares : magazine.missileSpares,
                  ...refillHere(
                    guns ? magazine.gunPrice : magazine.missilePrice,
                    guns ? magazine.gunNeedJson : magazine.missileNeedJson,
                    depot && suppliesAt(depot, Date.now()),
                  ),
                  stationId: depot?.stationId ?? "",
                  stationName: depot?.stationName ?? "",
                  credits: magazine.credits,
                  canTest: magazine.canTest,
                  unlimited: magazine.unlimited,
                }
              : undefined,
          defense: shipDefense,
          ping:
            seated && c && ready && prefabShip
              ? (() => {
                  const row = c.db.ownSensorPing.shipId.find(actor.shipId);
                  if (!row) return undefined;
                  if (row.startMicros) serverSeconds([row.startMicros]);
                  const now = performance.now();
                  return {
                    ...row,
                    timer: pingTimerFromRow(row, (m) =>
                      serverMicrosToLocalMs(m, now),
                    ),
                  };
                })()
              : undefined,
          dark:
            seated && c && ready && prefabShip
              ? (() => {
                  const row =
                    c.db.ownShipRunningDark.shipId.find(actor.shipId) ??
                    undefined;
                  if (row?.sinceMicros) serverSeconds([row.sinceMicros]);
                  const now = performance.now();
                  return {
                    row,
                    timer: darkTimerFromRow(row, (m) =>
                      serverMicrosToLocalMs(m, now),
                    ),
                    nowMs: serverNowMs(now),
                  };
                })()
              : undefined,
          lamps:
            seated && c && ready && prefabShip
              ? helmLamps(
                  prefabShip.doc.mounts,
                  c.db.visibleShipLamps.shipId.find(actor.shipId),
                )
              : undefined,
          incomingMissiles:
            c && ready && actor
              ? (c.db.ownIncomingMissiles.shipId.find(actor.shipId)?.count ?? 0)
              : 0,
          integrity: shipComponentIntegrity(
            actor.shipId,
            !!gameShipAccess,
            prefabShip,
            currentShipDamage ?? [],
          ),
          crewReadings: !!passengerVisit && !compiledPhysics,
          crewPower: flyingByRight,
          flight:
            compiledPhysics?.status === "ready"
              ? flightComputer?.powered && shipPower?.corePowered
                ? "Core powered"
                : "IFCS unavailable"
              : compiledPhysics
                ? `Flight ${compiledPhysics.status}`
                : "Flight telemetry unavailable",
          transitSpeed: transit?.speed,
          transitEnding: !!transit?.ending,
          afterburner:
            c && ship
              ? [...c.db.ownAfterburner.iter()].find(
                  (r) => r.shipId === ship.id,
                )
              : undefined,
          brake: (() => {
            const row =
              c && ship
                ? [...c.db.ownAfterburner.iter()].find(
                    (r) => r.shipId === ship.id,
                  )
                : undefined;
            const mode =
              row?.brakeMode === "emergency" || row?.brakeMode === "brake"
                ? row.brakeMode
                : undefined;
            if (!mode || !ship || transit) return undefined;
            return {
              mode,
              stopM: envelope
                ? brakeStopDistanceM(
                    ship,
                    envelope,
                    mode,
                    PREFAB_FLIGHT_PROFILE,
                  )
                : undefined,
            };
          })(),
          cruiseAvailable: !!cruiseRelation,
          cruiseActive:
            (!!transit || cruise.active || autopilot.stage === "Cruising") &&
            !!cruiseRelation,
          cruiseSpeed: cruise.active ? cruiseSpeed(envelope) : undefined,
          autopilot: autopilotText,
          route: shipRoute,
        }
      : undefined,
    resting: !!couch || !!constructionSeat,
    objectMenuAt,
    objectDetails: contactKey
      ? targetDetails(c!, contactKey, observer!, systemPlaces)
      : selectedObject?.startsWith("ground:")
        ? (() => {
            const gid = selectedObject.slice("ground:".length);
            const row = c
              ? [...c.db.visibleGroundItems.iter()].find((g) => g.id === gid)
              : undefined;
            if (row && actor)
              return groundItemDetails(
                selectedObject,
                {
                  id: row.id,
                  definitionId: row.definitionId,
                  quantity: row.quantity,
                  localX: row.localX,
                  localY: row.localY,
                },
                { x: actor.localX, y: actor.localY },
                stationSpot.current && stationHere
                  ? {
                      spot: stationSpot.current,
                      name: stationHere.name,
                      factionId: stationHere.factionId,
                    }
                  : undefined,
              );
            return {
              placementId: selectedObject,
              name: "LOOSE ITEM",
              category: "Item",
              stats: [],
              actions: [],
            };
          })()
        : selectedObject?.startsWith("cargo:")
          ? {
              name: "Cargo",
              stats: [],
              ...(c && cargoCard(c.db, selectedObject)),
              ...propellantSource,
              placementId: selectedObject,
              category: propellantSource ? "Suit service" : "Storage",
              // What it offers stands in the tooltip beside it.
              actions: [],
            }
          : selectedObject?.startsWith(STATION_THING_PREFIX)
            ? (screenDetails ??
              tradeCard(traders, selectedObject, stationDetails))
            : selectedObject?.startsWith(PREFAB_OBJECT_PREFIX)
              ? prefabDetails && {
                  ...prefabDetails,
                  actions: [],
                  placement:
                    furnishingEdit?.mode === "move"
                      ? placementState
                      : undefined,
                }
              : objectDetails(
                  selectedObject,
                  equipmentCatalog,
                  interactions,
                  actor,
                  ready ? displayedOutputs : [],
                  inventory.containers,
                  selectedObject && c && constructionScene.active
                    ? [...c.db.ownAuthoredFlightFittings.iter()]
                    : [],
                ),
    vaultPrompt:
      vaultHere &&
      !loadingRef.current &&
      !assignment.notice &&
      !seated &&
      !constructionSeat,
    skillNote: takenMap?.news
      ? `You have the map of ${nameText(takenMap.name)} now`
      : (shipsNote(shipPacts) ??
        (c && abilityCues.length
          ? skillNote(
              abilityCues,
              actor?.id,
              learned,
              (id) =>
                [...c.db.currentInteriorCrew.iter()].find(
                  (b) => b.characterId === id,
                )?.name ??
                [...c.db.visibleEvaBodies.iter()].find(
                  (b) => b.characterId === id,
                )?.name,
              (id) => prefabDetailsOf(PREFAB_OBJECT_PREFIX + id)?.name,
              (id) => {
                const part = [...c.db.ownShipComponentDamage.iter()].find(
                  (row) => row.shipId === actor?.shipId && row.objectId === id,
                );
                return part ? part.hp / part.maxHp : 1;
              },
            )
          : undefined)),
    offer:
      skillOffer(abilityCues) ??
      (c && ready && actor?.connected && !seated && abilityCues.length
        ? mapOffer(
            abilityCues.filter(
              (cue) =>
                takenMap?.sign !== `${cue.characterId}@${cue.startedMicros}`,
            ),
            {
              id: actor.id,
              x: evaBody?.x ?? actor.localX,
              y: evaBody?.y ?? actor.localY,
            },
            sharedAdmission?.systemId,
            evaBody
              ? [...c.db.visibleEvaBodies.iter()].map((b) => ({
                  id: b.characterId,
                  name: b.name,
                  x: b.x,
                  y: b.y,
                }))
              : [...c.db.currentInteriorCrew.iter()]
                  .filter((b) => b.shipId === actor.shipId)
                  .map((b) => ({
                    id: b.characterId,
                    name: b.name,
                    x: b.localX,
                    y: b.localY,
                  })),
          )
        : undefined),
    stationLift: onStationWays ? stationWays?.lift : undefined,
    // A door concerns the person less than drones that are about to shoot.
    stationAttackReport:
      c && ready && actor?.connected
        ? stationAttackReport(c.db, sharedAdmission?.systemId)
        : undefined,
    stationNotice: onStationWays
      ? ((c && stationVisit && watchNotice(c.db.visibleDrones.iter())) ??
        stationWays?.notice ??
        (lawStage === "open" && servicePanel !== "law"
          ? ({ kind: "case" } as const)
          : undefined) ??
        (evaBody || stationHere ? undefined : radiation?.notice))
      : c && ready && actor?.connected
        ? (stationAttackNotice(c.db) ??
          (seated ? radiation?.notice : undefined))
        : undefined,
    lockPanel: (() => {
      const panel =
        c && ready && actor?.connected
          ? [...c.db.ownLockPanel.iter()][0]
          : undefined;
      if (!panel) return;
      const faction =
        factionName(
          stationRoom
            ? stationNow?.rooms.get(stationRoom)?.factionId
            : undefined,
        ) ?? factionName(stationHere?.factionId);
      // Match the focused physical monitor even if the player has since
      // selected another device or opened this panel via proximity.
      if (
        stationNow &&
        stationVisit &&
        stationRoom &&
        panel.actions.includes("Use code")
      ) {
        const device = stationPieceRows(stationNow.furnish, stationRoom).find(
          ({ id }) =>
            JSON.stringify([stationVisit.stationId, "computer", id]) ===
            panel.target,
        );
        if (device) {
          const screen = screenPlaces.current.find(
            (p) => p.id === "device:" + stationRoom + ":" + device.index + ":0",
          );
          if (screen) return { ...panel, faction, theme: screen.theme };
        }
      }
      return { ...panel, faction, theme: placeLook };
    })(),
    stationStaff: onStationWays ? stationWays?.staff : undefined,
    stationHangar:
      onStationWays && c && stationHere && stationWays?.hangarLock
        ? hangarPanelAt(
            c.db,
            stationHere.stationId,
            stationWays.hangarLock.padId,
            [...c.db.currentInteriorCrew.iter()].flatMap((row) =>
              row.shipId === actor!.shipId &&
              row.characterId !== actor!.id &&
              row.deckId === visitDeckId(stationVisit!) &&
              stationWays.hangarLock!.near({ x: row.localX, y: row.localY })
                ? [{ id: row.characterId, name: row.name }]
                : [],
            ),
          )
        : undefined,
    suitWarning: suitWarning(
      evaSuitRow && {
        ...evaSuitRow,
        exposureDueMicros,
      },
      !!evaBody,
      wornGear,
      visorNote,
      breathS,
    ),
    eva: evaHud,
    airlocks:
      c && ready && actor?.connected && evaBody
        ? airlockBearings({
            stations: stationRows,
            hatches: hatches!,
            body: evaBody,
            // Down in its hangar it has no door to space.
            home: ship && !inHangar(c.db, ship.id) ? ship : undefined,
          })
        : undefined,
    trade,
    inventory: {
      ...inventory,
      medkit,
      repairBays: ready && c ? [...c.db.ownRepairBays.iter()] : [],
      shipFuel,
    },
    effects: [
      ...itemEffects.filter((e) => e.targetId === actor?.id),
      ...substanceEffects,
    ],
    status,
    error: cargoFailure(error),
    modelStatus,
    hasActor: !!actor,
    connected: ready && !!actor?.connected,
    actorName: actor?.name ?? "",
    shipName: awaitingShip
      ? "No ship assigned"
      : ((gameShipAccess ? ship?.name : constructionInstance?.name) ??
        ship?.name ??
        ""),
    awaitingShip,
    stationAboard: !!stationHere,
    seated,
    interior,
    speed: stationHere
      ? undefined
      : (transit?.speed ??
        (passengerMotion
          ? Math.hypot(passengerMotion.vx, passengerMotion.vy)
          : staticConstruction
            ? 0
            : ship
              ? Math.hypot(ship.vx, ship.vy)
              : undefined)),
    heading:
      !stationHere && ship
        ? ((((ship.heading * 180) / Math.PI) % 360) + 360) % 360
        : undefined,
    mass: compiledPhysics?.massKg || undefined,
    x: ship?.x,
    y: ship?.y,
    floating: evaBody && { x: evaBody.x, y: evaBody.y },
    pending,
    reducedMotion,
    reducedFlash,
    effectAmount,
    nightVision:
      !!bodyReading.current && nightVisionReady(bodyReading.current).ready,
    lamp:
      bodyLamps({
        helmet: wornGear.find((item) => item.slot === "helmet")?.id,
        hand: wornGear.find((item) => item.slot === "hand")?.id,
      }).length > 0,
    windowLooks: windowColours ? windowLooks(placeLook) : undefined,
    chatter,
    floorDirections,
    ideas,
    destinations: bodyDestinations(navigationBodies),
  };

  /** What is known of a thing aboard, with the commands that go with it. */
  const detailsOf = (
    id: string | undefined,
  ): ObjectDetailsState | undefined => {
    if (!id || !c) return undefined;
    if (id.startsWith(PREFAB_OBJECT_PREFIX)) return prefabDetailsOf(id);
    const stowed =
      id.startsWith("cargo:") &&
      c.db.ownShipCargoContainers.id.find(id.slice("cargo:".length));
    if (!stowed) return undefined;
    const tank = suitPropellantSource(c.db, id);
    return {
      placementId: id,
      name: stowed.label,
      category: "Storage",
      stats: [],
      actions: tank ? [tank.action] : [],
    };
  };
  /** What the player could do here (#864). Worked out when the picture asks. */
  const tipsHere = ():
    Pick<TipInput, "near" | "object" | "actor" | "at"> | undefined => {
    if (!c || !ready || !actor?.connected || assignment.notice)
      return undefined;
    const dead = ownVitals?.state === "dead";
    if (evaBody) {
      if (!evaView || !evaShipPose) return undefined;
      const salvage = salvageTips({
        ship: evaShipPose,
        body: evaBody,
        piles: pilesInSpace(c.db),
        held: beamOf(c.db)?.targetId,
      });
      const outsideOf = (shipId: string) => {
        const row = c.db.visibleShipDescriptions.shipId.find(shipId);
        return (
          row &&
          publishedExteriorModels(
            row.publishedExteriorAssetId,
            row.appearanceRevision,
          )?.ship
        );
      };
      const weaponBoxes = weaponStorageTips({
        containers: [...c.db.ownReachableCargoContainers.iter()].filter(
          (row) => !gunsOfStation(row.placedObjectId),
        ),
        ship: outsideOf(evaShipPose.id),
        pose: evaShipPose,
        other: (shipId) => {
          const pose = c.db.visibleShipMotion.shipId.find(shipId);
          return pose ? { pose, ship: outsideOf(shipId) } : undefined;
        },
        at: { x: evaView.localX, y: evaView.localY },
      });
      const stationGuns = stationGunTips({
        containers: c.db.ownReachableCargoContainers.iter(),
        stations: stationRows,
        ship: evaShipPose,
      });
      const near = [
        ...spaceTips({
          ship: evaShipPose,
          button: evaAction,
          hull: evaAction?.hull && {
            ...evaAction.hull,
            ...(evaAction.shipId === evaShipPose.id && {
              pose: evaShipPose,
            }),
          },
          hatch: stationAirlock?.at && {
            id: stationAirlock.hatchId,
            stationId: stationAirlock.stationId,
            name: "Airlock",
            label: stationAirlock.label,
            object: stationAirlock.object,
            spoken: stationAirlock.spoken,
            refusal: stationAirlock.refusal,
            x: stationAirlock.at[0],
            y: stationAirlock.at[1],
          },
        }),
        ...weaponBoxes,
        ...stationGuns,
        ...(!ownArms ? salvage : []),
      ];
      if (ownArms)
        near.push(
          carriedTip({ load: ownArms, ...carryNow(), near, space: true }),
        );
      return {
        near,
        object: (id) => near.find((item) => item.id === id),
        actor: { pose: "space", dead },
        at: { x: evaView.localX, y: evaView.localY },
      };
    }
    const tipActor = live.current.actor ?? actor,
      tipPose = live.current.evaShipPose ?? evaShipPose,
      at = { x: tipActor.localX, y: tipActor.localY },
      sits = !!couch || !!constructionSeat,
      ground = [...c.db.visibleGroundItems.iter()].filter(
        (row) => row.deckId === deckHere,
      ),
      spot = stationSpot.current;
    let pose: BodyPose = seated
      ? "helm"
      : sits
        ? "seated"
        : crouched
          ? "crouched"
          : "standing";
    let near: TipObject[], object: (id: string) => TipObject | undefined;
    const deckSalvage = deckSalvageTips({
      at,
      piles: salvageOnDeck(c.db, actor.shipId, deckHere),
    });
    if (spot && stationNow) {
      if (
        sits &&
        stationSeatAt(stationNow, spot.deck, spot.x, spot.y)?.spec.pose ===
          "lie"
      )
        pose = "lying";
      const law = contrabandPrompt(c, {
        planId: stationNow.plan.id,
        room: stationNow.roomAt(spot.deck, spot.x, spot.y)?.id,
      });
      const tips = stationTips(stationNow, {
          withinMs: 4,
          machinePages,
          captains: [...c.db.visibleCaptains.iter()],
          spot,
          sitting: sits,
          patientCredits:
            stationNow.plan.id === "nelcynda" &&
            ownVitals?.state === "active" &&
            ownVitals.health < ownVitals.maxHealth
              ? c.db.ownCharacterWallet.characterId.find(actor.id)?.credits
              : undefined,
          people: [...c.db.currentInteriorCrew.iter()].filter(
            (row) =>
              row.characterId !== actor.id && row.shipId === actor.shipId,
          ),
          lines: factoryLines ?? [],
          opens: (id) =>
            [...c.db.ownReachableCargoContainers.iter()].some(
              (row) => row.id === id,
            ),
          ways: stationWays,
          airlock: stationAirlock,
          hatchFree: (id) => {
            const own = hatches?.own.has(`${spot.station.stationId}/${id}`);
            return (
              !own &&
              hatches?.use(spot.station.stationId, id) === "free" &&
              stationHatches(stationNow.plan).some((hatch) => hatch.id === id)
            );
          },
          shops: shopThings(c),
          mend: benchWork(c.db, spot.station.stationId)?.name,
          work: quests.marks(),
          sentTo: quests.sentTo(),
          shuttle: !atStationBerth(c.db),
          staff: [...c.db.ownStationPower.iter()].length > 0,
          drill: [...c.db.ownStationState.iter()].some(({ drill }) => drill),
          evacuated: [...c.db.ownStationState.iter()].some(
            ({ level }) => level === "evacuation",
          ),
          feeds: [...c.db.ownScreenFeeds.iter()],
          brokenScreens: brokenScreensRef.current,
          rackShortcuts: (rackId, slotId) => {
            const rack = stationRacks(stationNow).get(rackId);
            return rack
              ? rackShortcutsOf(
                  rack,
                  c.db.visibleRackSlots.iter(),
                  inventory,
                  slotId,
                )
              : [];
          },
        }),
        floor = [
          ...groundTips(ground, at),
          ...(!ownArms
            ? stationCrateTips(
                c.db,
                stationNow.plan,
                spot.station.stationId,
                spot.deck,
                at,
              )
            : []),
        ];
      near = [
        // Nobody else sees that there is something here: it has no place of its own.
        ...(law
          ? [
              {
                id: "law",
                personal: true,
                name: law.label,
                box: boxAt(at.x, at.y),
                offers: [
                  {
                    id: "open",
                    verb: "screen",
                    label: law.label,
                    distanceM: 0,
                    reachM: 1,
                    run: { kind: "panel", panel: law.panel },
                  } satisfies TipOffer,
                ],
              },
            ]
          : []),
        ...tips.near,
        ...floor,
        ...deckSalvage,
      ];
      object = (id) =>
        tips.object(id) ??
        floor.find((item) => item.id === id) ??
        deckSalvage.find((item) => item.id === id);
    } else {
      if (couch && shipSeatPose(couch) === "lie") pose = "lying";
      const glassUse = (place: PageScreenPlace) => ({
        distanceM: Math.hypot(place.at[0] - at.x, place.at[1] - at.y),
        blocked: seated,
      });
      const tips = shipTips({
        at,
        fireScene,
        ship: prefabShip,
        place:
          constructionVisit &&
          `${constructionVisit.instanceId}:${constructionVisit.deckId}:`,
        interactions,
        helm:
          helmHere && station
            ? {
                x: station.localX,
                y: station.localY,
                taken: !!station.occupantId && !seated,
              }
            : undefined,
        sits: atConsole
          ? "seated"
          : seated
            ? "helm"
            : sits
              ? "seated"
              : undefined,
        button: evaAction,
        logic: logicModel,
        doorButtons: (door) =>
          doorPanelCommands(
            logicModel,
            evaAction,
            door,
            logicShipId,
            logicRows,
          ),
        shipId: logicShipId,
        owner: ownsCurrentShip,
        foreign:
          !!prefabShip &&
          !ownsCurrentShip &&
          !gameShipAccess &&
          // Whoever has the right to its cargo is only too far away.
          !worksHere &&
          !(rights & SHIP_RIGHT.cargo),
        cameras: !!prefabShip && (ownsCurrentShip || worksHere),
        brokenScreens: brokenScreensRef.current,
        ownersOnly:
          worksHere || rights & SHIP_RIGHT.cargo
            ? (id) =>
                isOwnersStorage(prefabStorageSocketKey(id, prefabShip) ?? "")
            : undefined,
        byFacing: playerControls.device === "gamepad",
        containers: [...c.db.ownReachableCargoContainers.iter()].filter(
          (row) =>
            !row.parentItemId &&
            row.kind === "grid" &&
            !!row.placedObjectId &&
            !isRackContainer(row.id),
        ),
        cargo: [...c.db.ownShipCargoContainers.iter()],
        carried: carriedCrate(c.db),
        shortcuts: (id) => shortcutsOf({ ...inventory, shipFuel }, id),
        tractorOffers: (crateId, distanceM) => [
          ...(ownArms
            ? []
            : liftCrateOffers(
                c.db.ownShipCargoContainers.id.find(crateId),
                distanceM,
                {
                  contentsMassKg: knownCrateContentsMassKg(c.db, crateId),
                  stackedAbove: isCrateStackedAbove(
                    c.db,
                    actor.shipId,
                    crateId,
                  ),
                },
              )),
          ...crateTractorOffers({
            db: c.db,
            crateId,
            shipId: actor.shipId,
            distanceM,
          }),
        ],
        ground,
        machines: deckHere
          ? withGlasses(
              machineTips({ deckId: deckHere, ...at }, factoryLines ?? []),
              machinePages.filter(
                (p) => !isScreenIdBroken(brokenScreensRef.current, p.id),
              ),
              glassUse,
            )
          : [],
        reactors: [...c.db.ownShipSwitches.iter()].flatMap((row) => {
          const id = "mount:" + row.mountId;
          return row.shipId === actor.shipId &&
            row.reachable &&
            shipStores?.reactors.get(id) === false
            ? [id]
            : [];
        }),
        stores: deckHere ? lineStores(deckHere, factoryLines ?? []) : [],
        details: detailsOf,
      });
      const consoles = screenPlaces.current
        .filter(
          (place) => !isScreenIdBroken(brokenScreensRef.current, place.id),
        )
        .map((place) => pageScreenTip(place, glassUse(place)));
      // A machine offers its glass itself.
      const own = new Set(machinePages.map(({ id }) => pageScreenThing(id)));
      near = [
        ...tips.near,
        ...deckSalvage,
        ...consoles.filter(({ id }) => !own.has(id)),
      ];
      object = (id) =>
        tips.object(id) ??
        deckSalvage.find((item) => item.id === id) ??
        consoles.find((item) => item.id === id);
      // In a fight nothing may stand in front of the target.
      if (
        seated &&
        tipPose &&
        !enemyNear(c.db, {
          ...tipPose,
          systemId: sharedAdmission?.systemId ?? "",
        })
      )
        near = [
          ...near,
          ...shipSalvageTips({
            ship: tipPose,
            collecting: ore.active(),
            veins: c.db.nearbyFieldRockVeins?.iter(),
            projectors: salvageBeams,
            droneBays: salvageBays,
            drones: [...c.db.visibleShipSalvageDrones.iter()],
            piles: pilesInSpace(c.db),
            hold: ownsCurrentShip ? salvageHold(c.db, tipPose.id) : undefined,
            enemyNear: (() => {
              const hostileIds = new Set(
                [...c.db.ownScannerContacts.iter()]
                  .filter((row) => row.hostile)
                  .map((row) => row.shipId),
              );
              return contacts.some(
                (contact) =>
                  hostileIds.has(contact.shipId) &&
                  Math.hypot(contact.x - tipPose.x, contact.y - tipPose.y) <=
                    SALVAGE_DRONE_ENEMY_RADIUS_M,
              );
            })(),
          }),
          ...shipMiningTips({
            ship: tipPose,
            lasers: shipMiningLasers,
            rocks: [...c.db.nearbyFieldAsteroids.iter()],
            veins: [...(c.db.nearbyFieldRockVeins?.iter() ?? [])],
            beams: [...(c.db.visibleMiningBeams?.iter() ?? [])],
            shapes: [...(c.db.nearbyRockShapes?.iter() ?? [])],
          }),
        ];
    }
    // The seat itself may be out of sight or from an older ship.
    if (sits && !near.some(({ own }) => own))
      near = [...near, ownSeatObject("seated", at)];
    if (ownArms && !sits && !seated && !evaBody)
      near = [
        ...near,
        carriedTip({
          load: ownArms,
          ...carryNow(),
          near,
          station: spot ? stationNow?.plan : undefined,
        }),
      ];
    const tipTraders =
      live.current.tipsHere !== tipsHere && c && ready && !seated && !trade
        ? tradeTargets(
            c,
            tipActor,
            deckHere,
            stationHere ? undefined : prefabShip,
          )
        : traders;
    return {
      near: [...near, ...tipTraders.filter((t) => t.offers[0]!.distanceM <= 4)],
      object: (id) => tipTraders.find((t) => t.id === id) ?? object(id),
      actor: {
        pose,
        dead,
        way: stationVisit?.linkId ? "link" : undefined,
      },
      at,
    };
  };

  const heldShip = (() => {
    if (!c || !ready || !ship || stationHere || evaBody) return undefined;
    const claim = c.db.ownStationBerth.shipId.find(ship.id);
    return claim && berthHoldsShip(claim.phase) ? claim : undefined;
  })();
  // Its guns point at nothing from the moment that a clamp or a pad has it.
  const dockedAtStation = !!heldShip;
  const heldBerth =
    heldShip && /^(clamping|docked)$/.test(heldShip.phase)
      ? heldShip
      : undefined;
  // Whoever takes the helm of a docked ship finds the way out of the berth at once. In an own hangar
  // there is no space to look into first.
  const heldBy = (() => {
    if (!seated || !c || !ship || (interior && !inHangar(c.db, ship.id)))
      return undefined;
    const berth = c.db.ownStationBerth.shipId.find(ship.id);
    if (berth) return "space:station:" + berth.stationId;
    const lock = linkAtLock(c.db, ship.id);
    return lock && "space:ship:" + lock.stationId;
  })();
  useEffect(() => {
    if (heldBy && !contactKeyNow.current)
      setSelectedObject((id) => id ?? heldBy);
  }, [heldBy]);
  const contactKeyNow = useRef<string | undefined>(undefined);
  contactKeyNow.current = contactKey;
  /** How fast this body walks on the deck it is on, metres per second. */
  const paceNow = useRef<number | undefined>(undefined);
  const live = useRef({
    carryNow,
    paceMps: 0,
    observer,
    areas: activeSpaceRegion?.zones,
    systemPlaces,
    canDeck: false,
    crouched,
    outsideView: false,
    dockedAtStation,
    actor,
    ship,
    ready,
    pending,
    uiState,
    prefabShip,
    weapons,
    helmMounts,
    weaponRows,
    bindingsKey,
    bindings,
    variant,
    warhead,
    lock,
    contacts,
    envelopeMounts,
    pinnedMount,
    cruiseRelation,
    helmIdentity,
    driveOffline,
    transit,
    envelope,
    evaShipPose,
    couch: couch ?? constructionSeat,
    combat,
    fireScene,
    combatEnabled,
    constructionInstance,
    detailsOf,
    tipsHere,
    selectedObject,
    evaPhase: evaView?.phase,
    evaFrameHeading: 0,
    evaInShipFrame: false,
    evaSuitMode: "hold",
    evaBeaconAvailable: false,
    shipHeading: 0,
  });
  live.current = {
    carryNow,
    paceMps:
      deckHere && !evaView && !crouched
        ? (paceNow.current ?? 0) * (ownArms?.pace ?? 1)
        : 0,
    observer,
    areas: activeSpaceRegion?.zones,
    systemPlaces,
    crouched,
    canDeck: acceptedInterior && installedSceneKey.current === sceneKey,
    outsideView,
    dockedAtStation,
    actor,
    ship,
    ready,
    pending,
    uiState,
    prefabShip,
    weapons,
    helmMounts,
    weaponRows,
    bindingsKey,
    bindings,
    variant,
    warhead,
    lock,
    contacts,
    envelopeMounts,
    pinnedMount,
    cruiseRelation,
    helmIdentity,
    driveOffline,
    transit,
    envelope,
    evaShipPose,
    couch: couch ?? constructionSeat,
    combat,
    fireScene,
    combatEnabled,
    constructionInstance,
    detailsOf,
    tipsHere,
    selectedObject,
    evaPhase: evaView?.phase,
    // The body's heading in its current frame (the facing fallback when there is no pointer).
    evaFrameHeading: evaBody
      ? evaView?.local
        ? evaBody.localHeading
        : evaBody.heading
      : 0,
    evaInShipFrame: !!evaView?.local,
    evaSuitMode: evaSuitRow?.mode ?? "hold",
    evaBeaconAvailable:
      !!evaBody && (evaBody.stranded || evaBody.returnEndsMicros > 0n),
    shipHeading: evaShipPose?.heading ?? 0,
  };
  const pickupContext = () => {
    const conn = connection.current,
      { helmIdentity, uiState, observer, transit, actor } = live.current;
    if (
      !conn?.isActive ||
      !movementControl.current?.canSend(conn) ||
      !helmIdentity ||
      uiState.interior ||
      !observer ||
      observer.pose !== "helm" ||
      transit ||
      loadingRef.current ||
      entryBlocked.current ||
      !actor?.connected
    )
      return;
    // Read the current subscription too. A seat or admission can disappear
    // between two paints, even when the same character returns to that ship.
    const { shipId } = observer;
    const flight = conn.db.ownAuthoredFlights.shipId.find(shipId);
    if (
      !flight ||
      flight.seatState !== "seated" ||
      [
        actor.id,
        shipId,
        flight.stationId,
        flight.seatRevision,
        flight.admissionRevision,
      ].join(":") !== helmIdentity
    )
      return;
    return { c: conn, shipId };
  };
  const orderPickups = (method: "tractor" | "drone", box?: string[]) => {
    const ctx = pickupContext();
    if (!ctx || gui.current?.blocked() || servicePanelOpen.current) return;
    const single = () =>
      (!gui.current?.pointerBlocked() && view.current?.salvageAtPointer()) ||
      live.current.selectedObject;
    const keys =
      box ?? (pickups.selected.size ? [...pickups.selected] : [single() ?? ""]);
    if (keys.some((k) => k.startsWith("salvage:"))) ore.stop();
    pickups.start(ctx, method, keys);
  };
  const pickupShipId = observer?.shipId;
  useEffect(() => {
    if (!c || !helmIdentity || interior || !pickupShipId) return;
    return pickups.listen({ c, shipId: pickupShipId });
  }, [
    c,
    helmIdentity,
    interior,
    pickupShipId,
    sharedAdmission?.systemId,
    pickups,
  ]);
  const submitFurnishing = useCallback((request: FurnishingRequest) => {
    const current = connection.current;
    if (
      !current?.isActive ||
      !live.current.actor?.connected ||
      live.current.constructionInstance?.id !== request.instanceId
    )
      return Promise.reject(new Error("Ship edit context changed"));
    return current.reducers.editShipFurnishing(request);
  }, []);
  const actionPending = useRef(false);
  const [onePressAtATime] = useState(() => onePress(() => performance.now()));
  const [suitInput] = useState(createEvaSuitInput);
  const suitMouse = useRef<{ x: number; y: number } | undefined>(undefined);
  const suitBearing = useRef(createEvaPointer());
  const suitVisit = evaBody?.visitId;
  useLayoutEffect(() => {
    suitInput.reset();
    suitBearing.current = createEvaPointer();
    return () => suitInput.reset();
  }, [suitInput, c, actor?.id, actor?.connected, ready, suitVisit]);
  const toggleVesselView = (from: "key" | "click") => {
    const press = viewSwitch({
      from,
      canDeck: live.current.canDeck,
      blocked: loadingRef.current || entryBlocked.current,
      allowed: live.current.outsideView,
    });
    if (press === "hint") setOutsideViewHint(true);
    else if (press) setInterior((v) => !v);
    return press === "switch";
  };
  const toggleDefense = () => {
    const { ship, uiState } = live.current;
    const conn = connection.current;
    const defense = uiState.shipHud?.defense;
    if (!conn?.isActive || !ship || !defense || !uiState.seated) return;
    void perform(() =>
      conn.reducers.setShipDefense({
        shipId: ship.id,
        enabled: !defense.enabled,
      }),
    );
  };
  const sendSensorPing = () => {
    const { ship, uiState } = live.current,
      conn = connection.current;
    if (!conn?.isActive || !ship || !uiState.seated) return;
    void perform(() => conn.reducers.sensorPing({ shipId: ship.id }));
  };
  const toggleDark = () => {
    const { ship, uiState } = live.current;
    const conn = connection.current;
    const dark = uiState.shipHud?.dark;
    if (!conn?.isActive || !ship || !dark || !uiState.seated) return;
    void perform(() =>
      conn.reducers.setRunningDark({
        shipId: ship.id,
        enabled: !dark.row?.dark,
      }),
    );
  };
  const toggleLamps = (kind: "front" | "spot") => {
    const { ship, uiState } = live.current;
    const conn = connection.current;
    const on = uiState.shipHud?.lamps?.[kind];
    // A ship without such a lamp: the key does nothing.
    if (!conn?.isActive || !ship || on === undefined || !uiState.seated) return;
    void perform(() =>
      conn.reducers.setShipLamps({ shipId: ship.id, kind, on: !on }),
    );
  };
  const spotAim = useRef(
    createSpotAim((heading) => {
      const conn = connection.current,
        shipId = live.current.ship?.id;
      // Left the seat or lost the ship meanwhile: the next direction comes from whoever sits there.
      if (conn?.isActive && shipId)
        void conn.reducers.aimShipSpot({ shipId, heading }).catch(() => {});
    }),
  );
  /** An order from the helm. A server that is behind with the ship's power is asked again, each
   * time with a new number, as long as the player still sits there. */
  const orderFromHelm = (
    conn: DbConnection,
    control: { nextSequence: (conn: DbConnection) => bigint },
    order: (sequence: bigint) => Promise<unknown>,
  ) => {
    const epoch = connectionEpoch.current;
    return enterOnFreshPower(
      () => order(control.nextSequence(conn)),
      () =>
        conn === connection.current &&
        conn.isActive &&
        connectionEpoch.current === epoch &&
        !!live.current.helmIdentity,
    );
  };
  /** Only from the helm: the server flies there from now on, or lets go. */
  const orderAutopilot = (
    goal?: { x: number; y: number } | "berth" | "out" | { stationId: string },
  ) => {
    const conn = connection.current,
      control = movementControl.current;
    if (
      !conn?.isActive ||
      !control?.canSend(conn) ||
      !live.current.helmIdentity ||
      (typeof goal === "object" && "x" in goal && !live.current.cruiseRelation)
    )
      return;
    cruise.cancel();
    errorNote.again("autopilot");
    const question =
      typeof goal === "object" &&
      "x" in goal &&
      harmQuestion(goal, live.current.observer, live.current.areas);
    if (question) return setError(question, "autopilot");
    autopilot.asked(!!goal);
    const epoch = connectionEpoch.current;
    const operationId = createOperationId();
    const owner = live.current.actor?.id;
    const station =
      goal && typeof goal === "object" && "stationId" in goal
        ? conn.db.visibleOwnStations.shipId.find(goal.stationId)?.name
        : undefined;
    if (station)
      gui.current?.chatNote({
        name: "You",
        body: `${station}, requesting docking.`,
      });
    void orderFromHelm(conn, control, (sequence) =>
      goal === "berth"
        ? conn.reducers.dockShipAutopilot({ sequence })
        : goal === "out"
          ? conn.reducers.undockShipAutopilot({ sequence, operationId })
          : goal && "stationId" in goal
            ? conn.reducers.dockAtOwnStation({ ...goal, sequence })
            : goal
              ? conn.reducers.startShipAutopilot({
                  ...{ goalX: goal.x, goalY: goal.y, sequence },
                })
              : conn.reducers.stopShipAutopilot({ sequence }),
    ).catch((e) => {
      if (conn !== connection.current || connectionEpoch.current !== epoch)
        return;
      autopilot.refused();
      if (station && owner === live.current.actor?.id) {
        const body = dockingReply(e);
        if (body) gui.current?.chatNote({ name: station, body });
      }
      setError(String(e), "autopilot");
      refresh((v) => v + 1);
    });
    refresh((v) => v + 1);
  };
  const requestField = (enabled: boolean) => {
    const conn = connection.current,
      control = movementControl.current;
    if (
      !conn?.isActive ||
      !control?.canSend(conn) ||
      (enabled && (!live.current.cruiseRelation || fieldRequest.current)) ||
      (!enabled && fieldRequest.current === "exit")
    )
      return;
    cruise.cancel();
    // The field runs down into ordinary cruise.
    if (!enabled)
      cruise.toggle(live.current.cruiseRelation, 0, SHIP_FLIGHT_SPEED.forward);
    const action = enabled ? "enter" : "exit";
    const epoch = connectionEpoch.current;
    fieldRequest.current = action;
    errorNote.again("field");
    void orderFromHelm(conn, control, (sequence) =>
      conn.reducers.setSupercruise({
        ...{ enabled, goalX: undefined, goalY: undefined, sequence },
      }),
    )
      .catch((e) => {
        if (conn !== connection.current || connectionEpoch.current !== epoch)
          return;
        setError(String(e), "field");
      })
      .finally(() => {
        if (
          connectionEpoch.current === epoch &&
          fieldRequest.current === action
        )
          fieldRequest.current = undefined;
        refresh((v) => v + 1);
      });
    refresh((v) => v + 1);
  };
  const stopField = () => {
    if (
      !live.current.helmIdentity ||
      (!live.current.transit && fieldRequest.current !== "enter")
    )
      return false;
    // It runs down already: nothing to stop, and no new field before it is gone.
    if (!live.current.transit?.ending) requestField(false);
    return true;
  };
  /** Another mark: whoever is at the helm has the ship in hand again. */
  const takeInHand = () => {
    if (live.current.helmIdentity && autopilot.active) orderAutopilot();
    else stopField();
  };
  const toggleCruise = () => {
    if (!autopilot.active && !live.current.transit?.ending && stopField())
      return;
    const current = live.current;
    const conn = connection.current;
    const eligible =
      conn?.isActive &&
      movementControl.current?.canSend(conn) &&
      document.hasFocus() &&
      !document.hidden &&
      !loadingRef.current &&
      !entryBlocked.current &&
      !servicePanelOpen.current &&
      !isEditableTarget(document.activeElement) &&
      !gui.current?.blocked();
    if (autopilot.active) orderAutopilot();
    else
      cruise.toggle(
        eligible ? current.cruiseRelation : undefined,
        0,
        SHIP_FLIGHT_SPEED.forward,
      );
    refresh((v) => v + 1);
  };
  /** H: only a worn helmet with a visor has something to open or close. */
  function toggleVisor() {
    void perform(async () => {
      const current = connection.current!;
      const actorId = activeCharacter(current.db)?.id;
      const suit = [...current.db.ownEvaSuit.iter()].find(
        (s) => s.characterId === actorId,
      );
      const helmet = [...current.db.ownInventoryItems.iter()].find(
        (i) => i.equipmentSlot === "helmet",
      );
      if (!suit || !isVisoredHelmet(helmet?.definitionId)) return;
      await current.reducers.evaSetHelmetSeal({
        sealed: !suit.helmetSealed,
        expectedRevision: suit.revision,
        operationId: createOperationId(),
      });
    });
  }
  /** The lamps on helmet and gun. The server says when there is none. */
  function toggleLamp() {
    const conn = connection.current;
    if (!conn?.isActive) return;
    const on = !evaSuitRow?.lamp;
    void perform(() => conn.reducers.evaSetLamp({ on }));
  }
  /** The night vision of the visor, which the server keeps, or the one of the helm. */
  function toggleNightVision() {
    const body = bodyReading.current;
    if (!body) return;
    if (body.seated) {
      helmNightVision.current = !helmNightVision.current;
      return;
    }
    const on = !body.suit?.nightVision,
      { ready, reason } = nightVisionReady(body);
    if (on && !ready) return setError(reason!);
    void perform(() => connection.current!.reducers.evaSetNightVision({ on }));
  }
  /** Repairs of the ship, which go on beside whatever else is asked. */
  const mend = async (order: (c: DbConnection) => Promise<unknown>) => {
    const current = connection.current;
    if (!current) return;
    errorNote.again("ship");
    try {
      await order(current);
    } catch (e) {
      setError(cargoFailure(e), "ship");
    }
  };
  const perform = async (
    action: () => Promise<unknown>,
    allowDuringEntry = false,
  ) => {
    if (
      actionPending.current ||
      !live.current.ready ||
      !connection.current?.isActive ||
      (entryBlocked.current && !allowDuringEntry)
    )
      return;
    actionPending.current = true;
    setPending(true);
    setError("");
    try {
      await pressOnFreshPower(action);
    } catch (e) {
      setError(cargoFailure(e));
    } finally {
      actionPending.current = false;
      // The tooltip is drawn anew when the next press counts.
      const rest = onePressAtATime.answered();
      if (rest) setTimeout(() => gui.current?.invalidate(), rest + 20);
      setPending(false);
    }
  };
  useEffect(() => {
    if (!sharedEnabled) return;
    const syncNavigation = () => {
      const admitted = sharedPresentation.store.getSnapshot().admission[0];
      const bodies = admitted
        ? sharedBodyPresentation(
            sharedPresentation.store,
            performance.now(),
            false,
          )
        : connection.current
          ? [...connection.current.db.ownSpaceBodies.iter()]
          : [];
      live.current.uiState = {
        ...live.current.uiState,
        destinations: bodyDestinations(bodies),
      };
      gui.current?.update(live.current.uiState);
    };
    const stops = (["bodyMotion", "bodyDescription", "admission"] as const).map(
      (table) => sharedPresentation.store.subscribeTable(table, syncNavigation),
    );
    syncNavigation();
    return () => {
      for (const stop of stops) stop();
    };
  }, [sharedEnabled, sharedPresentation]);
  const dockingCommands = useMemo(
    () =>
      createDockingCommands(
        () => connection.current,
        () => gui.current?.update(live.current.uiState),
        (note) => gui.current?.chatNote(note),
      ),
    [],
  );
  useEffect(() => {
    if (
      !ready ||
      !c ||
      !actor?.connected ||
      !actor.shipId ||
      stationHere ||
      evaBody
    )
      return;
    return watchDocking(
      c.db,
      actor.id,
      actor.shipId,
      () => live.current.uiState.seated,
      (note) => {
        if (live.current.actor?.id === actor.id && connection.current === c)
          gui.current?.chatNote(note);
      },
    );
  }, [
    ready,
    c,
    actor?.id,
    actor?.shipId,
    actor?.connected,
    !!stationHere,
    !!evaBody,
  ]);
  useEffect(() => dockingCommands.dispose, [dockingCommands]);
  const inventoryCommand = () => ({
    expectedRevision: BigInt(live.current.uiState.inventory?.revision ?? "0"),
    operationId:
      crypto.randomUUID?.() ??
      `inventory-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint32Array(2))).join("-")}`,
  });
  /** Kneel down, wait, and take what was made. The server ends it when they move or are hit. */
  const workAtFieldBench = async (productId: string) => {
    const conn = connection.current,
      me = live.current.actor?.id,
      recipe = fieldRecipe(productId);
    if (!conn || !me || !recipe) return;
    const turn = async (step: "begin" | "finish") => {
      let done = false;
      await perform(async () => {
        await conn.reducers.fieldBench({
          productId,
          step,
          ...inventoryCommand(),
        });
        done = true;
      });
      return done;
    };
    if (!(await turn("begin"))) return;
    const finished = await fieldWorkDone(
      recipe.ms + 100,
      () =>
        connection.current === conn &&
        [...conn.db.visibleAbilityCues.iter()].some(
          (cue) => cue.characterId === me && cue.ability === "field-bench",
        ),
    );
    if (connection.current !== conn || live.current.actor?.id !== me) return;
    if (finished) await turn("finish");
    else setError("Your work stopped. Nothing was used up");
  };
  const useControlStation = () => {
    const current = connection.current;
    const actorNow = current && activeCharacter(current.db);
    if (!current || !actorNow?.connected || actorNow.shipId === "") return;
    const visit = [...current.db.ownConstructionLocation.iter()].find(
      (row) => row.characterId === actorNow.id,
    );
    if (!visit) return void perform(() => current.reducers.useStation({}));
    const flight = [...current.db.ownAuthoredFlights.iter()].find(
      (row) => row.shipId === actorNow.shipId,
    );
    if (!flight)
      return setError(
        "Activate this authored ship and begin its flight review before piloting.",
      );
    if (flight.seatState !== "none")
      return void perform(() => current.reducers.leaveAuthoredPilot({}));
    const request = {
      stationId: flight.stationId,
      expectedStationRevision: flight.stationRevision,
      operationId: createOperationId(),
    };
    void perform(() =>
      enterOnFreshPower(
        () => current.reducers.enterAuthoredPilot(request),
        () => {
          if (
            current !== connection.current ||
            !current.isActive ||
            live.current.actor?.id !== actorNow.id ||
            live.current.ship?.id !== actorNow.shipId ||
            !document.hasFocus() ||
            document.hidden ||
            entryBlocked.current
          )
            return false;
          return !!current.db.ownShipPower.shipId.find(actorNow.shipId)
            ?.corePowered;
        },
      ),
    );
  };
  const objectCommand = (action: string, placementId?: string) => {
    if (action.startsWith("placement-")) {
      placementAction.current?.(action);
      return;
    }
    const connectionNow = connection.current;
    if (action === "trade") {
      const target = readStationThingId(placementId);
      if (connectionNow && target?.sort === "person") {
        setSelectedObject(undefined);
        void perform(() =>
          connectionNow.reducers.requestPlayerTrade({ characterId: target.id }),
        );
      }
      return;
    }
    if (action === REFILL_SUIT_PROPELLANT) {
      if (connectionNow?.isActive && live.current.actor?.connected)
        void perform(async () => {
          await refillSuitPropellant(
            connectionNow,
            placementId,
            createOperationId(),
          );
        });
      return;
    }
    // A tank has no item grid to open. Primary click shows its card instead.
    if (
      action === "open-storage" &&
      connectionNow &&
      suitPropellantSource(connectionNow.db, placementId)
    ) {
      setSelectedObject(placementId);
      return;
    }
    if (action === "component-control") {
      controlFocus.current = "";
      panelScreen.current = "";
      openServicePanel("component-control");
      return;
    }
    if (action === "repair-stock" || action.startsWith("repair-bay:")) {
      const details = live.current.detailsOf(placementId);
      if (
        !connectionNow?.isActive ||
        !details ||
        details.placementId !== placementId ||
        !details.actions.some((row) => row.enabled && row.id === action)
      )
        return;
      const bay = [...connectionNow.db.ownRepairBays.iter()].find(
        (row) =>
          row.shipId === live.current.actor?.shipId &&
          PREFAB_OBJECT_PREFIX + row.mountId === placementId &&
          (action === "repair-stock"
            ? row.canTransfer
            : bayAction(row) === action),
      );
      if (!bay) return;
      if (action === "repair-stock") {
        if (gui.current?.openRepairStock(bay.deviceId))
          setSelectedObject(undefined);
        return;
      }
      void perform(() =>
        connectionNow.reducers.setRepairBay({
          deviceId: bay.deviceId,
          enabled: !bay.enabled,
          expectedRevision: bay.revision,
        }),
      );
      return;
    }
    if (action.startsWith(HAND_START)) {
      const control =
        connectionNow?.isActive &&
        [...connectionNow.db.ownShipSwitches.iter()].find(
          (row) =>
            row.shipId === live.current.actor?.shipId &&
            row.deviceId === action.slice(HAND_START.length) &&
            row.reachable,
        );
      if (!control) return;
      const { shipId, mountId, deviceId } = control,
        turn = async (step: "begin" | "cancel" | "finish") => {
          await connectionNow.reducers.startReactorByHand({
            shipId,
            mountId,
            deviceId,
            step,
          });
          if (
            connection.current !== connectionNow ||
            live.current.actor?.shipId !== shipId ||
            live.current.actor?.id !== actor?.id
          )
            return;
          if (step === "begin") gameAudio.play("door-crank", 0.59, 0, 0, 0.78);
          else if (step === "cancel") {
            gameAudio.stop("door-crank");
            gameAudio.play("breaker", 0.38, 0, 0, 1.16);
          } else gameAudio.play("reactor-breaker-on", 0.56);
        };
      gameAudio.prepare("door-crank", "breaker", "reactor-breaker-on");
      void perform(async () => {
        // Let go while the first answer is still open, and it is over too.
        const held = heldFor(REACTOR_HAND_START_MS + 100);
        await turn("begin");
        const from = performance.now();
        if (!(await held)) return void (await turn("cancel"));
        // The server counts from its own clock, which began a little later.
        const short = REACTOR_HAND_START_MS + 100 - (performance.now() - from);
        if (short > 0 && !(await heldFor(short)))
          return void (await turn("cancel"));
        await turn("finish");
      });
      return;
    }
    if (action.startsWith("switch:")) {
      const details = live.current.detailsOf(placementId);
      if (
        !connectionNow?.isActive ||
        !details ||
        details.placementId !== placementId ||
        !details.actions.some((row) => row.enabled && row.id === action)
      )
        return;
      const control = [...connectionNow.db.ownShipSwitches.iter()].find(
        (row) =>
          row.shipId === live.current.actor?.shipId &&
          PREFAB_OBJECT_PREFIX + "mount:" + row.mountId === placementId &&
          (row.reachable || row.atConsole) &&
          deviceSwitchAction(row) === action,
      );
      if (!control) return;
      gameAudio.prepare("engine-switch");
      void perform(async () => {
        await connectionNow.reducers.setShipDeviceEnabled({
          shipId: control.shipId,
          mountId: control.mountId,
          deviceId: control.deviceId,
          enabled: !control.enabled,
          expectedRevision: control.revision,
        });
        if (connection.current === connectionNow)
          gameAudio.play("engine-switch", 0.69);
      });
      return;
    }
    if (
      action === "pickup" &&
      placementId?.startsWith("ground:") &&
      connectionNow?.isActive
    ) {
      void perform(() =>
        connectionNow.reducers.transferInventoryItem({
          itemId: placementId.slice(7),
          containerId: "",
          ...inventoryCommand(),
        }),
      );
      setSelectedObject(undefined);
      return;
    }
    if (
      ["furnishing-move", "furnishing-delete", "furnishing-snap"].includes(
        action,
      )
    ) {
      const details = live.current.detailsOf(placementId);
      if (
        !connectionNow?.isActive ||
        !live.current.actor?.connected ||
        !live.current.constructionInstance ||
        !placementId ||
        details?.placementId !== placementId ||
        !details.actions.some((item) => item.id === action && item.enabled)
      )
        return;
      if (action === "furnishing-snap") {
        void perform(() =>
          connectionNow.reducers.editShipFurnishing(
            furnishingRequest(
              live.current.constructionInstance!,
              placementId,
              "snap",
            ),
          ),
        );
        return;
      }
      setFurnishingEdit({
        placementId,
        name: details.name,
        mode: action === "furnishing-delete" ? "delete" : "move",
      });
      return;
    }
    if (
      action === "open-storage" &&
      connectionNow &&
      live.current.actor?.connected
    ) {
      const visit = [...connectionNow.db.ownConstructionLocation.iter()][0];
      const { containers } = inventoryView(connectionNow, true);
      const selected = containerSelection(
        placementId,
        containers,
        visit &&
          live.current.constructionInstance && {
            ...visit,
            documentJson: live.current.constructionInstance.documentJson,
            furnishingsJson: live.current.constructionInstance.furnishingsJson,
          },
      );
      if (
        selected.containerId &&
        gui.current?.openContainer(selected.containerId)
      ) {
        lockerSound(
          gameAudio.play,
          containers.find((c) => c.id === selected.containerId)?.placementId,
        );
        setSelectedObject(undefined);
      } else if (
        selected.storage &&
        !selected.containerId &&
        placementId?.startsWith("prefab:socket:") &&
        live.current.constructionInstance
      ) {
        const instance = live.current.constructionInstance;
        setSelectedObject(placementId);
        void perform(async () => {
          await connectionNow.reducers.editShipFurnishing(
            furnishingRequest(instance, placementId, "open"),
          );
          setOpening({ id: placementId, ship: instance.id });
        });
      } else setSelectedObject(placementId);
      return;
    }
    if (
      action === "use-station" &&
      connectionNow &&
      live.current.actor?.connected
    ) {
      useControlStation();
      return;
    }
    const row =
      connectionNow &&
      [...connectionNow.db.ownInteractions.iter()].find(
        (r) => r.placementId === placementId,
      );
    if (!row || !connectionNow || !live.current.actor?.connected) return;
    void perform(() =>
      connectionNow.reducers.interactObject({
        objectId: row.id,
        action,
        expectedRevision: row.revision,
        operationId:
          crypto.randomUUID?.() ??
          `object-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint32Array(2))).join("-")}`,
      }),
    );
  };
  /** Show a storage that the server has just filled. */
  const untilOpen = async (id: string) => {
    for (let tries = 0; tries < 40; tries++) {
      if (gui.current?.openContainer(id)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error("Step up to it to open it.");
  };
  /** A rack has rows only while it is in use, so the server fills it first. */
  const fillRack = async (
    current: DbConnection,
    rackId: string,
    ready: (containerId: string) => boolean | undefined,
  ) => {
    const spot = stationSpot.current;
    if (!spot) throw Error("Step up to it to open it.");
    await current.reducers.openStationRack({ rackId });
    const id = rackContainerId(spot.station.stationId, rackId);
    for (let tries = 0; tries < 40; tries++) {
      if (ready(id)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error("Step up to it to open it.");
  };
  const openRack = (current: DbConnection, rackId: string) =>
    void perform(() =>
      fillRack(current, rackId, (id) => gui.current?.openContainer(id)),
    );
  const useSeat = (objectId: string, action: string, revision = 0n) =>
    void perform(() =>
      connection.current!.reducers.interactObject({
        objectId,
        action,
        expectedRevision: revision,
        operationId: createOperationId(),
      }),
    );
  /** Up from a couch, chair or bed. False when not sitting on one. */
  const standUp = () => {
    const { couch, actor } = live.current;
    if (!couch || !actor?.connected || !connection.current) return false;
    if ("objectId" in couch) useSeat(couch.objectId, "stand");
    else useSeat(couch.id, "stand", couch.revision);
    return true;
  };
  const openFixture = (action: FixtureAction) => {
    // A rack or stand is a container, not a service window.
    if (action.service === "armoury") {
      if (connection.current) openRack(connection.current, action.id);
      return;
    }
    fixture.current = action;
    setServicePanel(action.service);
    gui.current?.invalidate();
  };
  const crouch = (down: boolean) => {
    const current = connection.current;
    if (!current?.isActive || !live.current.actor?.connected) return;
    setCrouchWish(down);
    current.reducers
      .setCrouch({ crouched: down })
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setCrouchWish(undefined));
  };
  // Whoever sits down or leaves the deck does not come back crouched.
  useEffect(() => {
    if (crouched && (seated || constructionSeat || evaBody)) crouch(false);
  }, [crouched, seated, !!constructionSeat, !!evaBody]);
  /** Over what stands in the way. False when there is nothing to go over. */
  const vault = () => {
    const current = connection.current,
      over = current?.isActive ? view.current?.vaultAhead() : undefined;
    if (!current || !over) return false;
    view.current!.beginVault(over);
    setVaultHere(false);
    if (live.current.crouched) setCrouchWish(false);
    current.reducers
      .vault({
        bearing: Math.atan2(over.toX - over.fromX, over.toY - over.fromY),
        sprint: over.quick,
      })
      // The server saw it differently: the body goes back to where it stood.
      .catch(() => view.current?.cancelVault())
      .finally(() => setCrouchWish(undefined));
    return true;
  };
  /** The tooltip that is right now, made anew when something about it changed. */
  const lastTip = useRef<{
    of?: unknown;
    pointer?: string;
    mode?: TipInput["mode"];
    facing?: number;
    tip?: ObjectTip;
  }>({});
  const tipMode = () =>
    live.current.combatEnabled && !live.current.uiState.seated
      ? "aim"
      : playerControls.device === "keyboard"
        ? "pointer"
        : "nearest";
  const pointerAsks = () =>
    playerControls.device === "keyboard" &&
    (!live.current.uiState.seated || live.current.uiState.interior);
  const readTip = () => {
    if (talk.read() || pageScreens.pointed()) return;
    const { tipsHere, selectedObject, uiState } = live.current,
      last = lastTip.current,
      mode = tipMode(),
      facing = view.current?.playerFacing() ?? 0,
      previous = last.tip?.by === "pointer" ? last.tip.object.id : undefined,
      over =
        mode === "pointer" && previous && gui.current?.overTip() === previous;
    const hovered = pointerAsks()
      ? canvas.current?.dataset.prefabObject || undefined
      : undefined;
    if (hovered) keyboardGlass.current = undefined;
    const focusedGlass =
      mode === "pointer" &&
      !over &&
      !hovered &&
      !selectedObject &&
      keyboardGlass.current
        ? (() => {
            const page = readPageThing(
              tipsOnce()?.object(keyboardGlass.current),
            );
            if (page?.usable) return keyboardGlass.current;
            keyboardGlass.current = undefined;
            return undefined;
          })()
        : undefined;
    const pointer = over
      ? previous
      : playerControls.device !== "keyboard" || gui.current?.pointerBlocked()
        ? undefined
        : hovered ||
          (uiState.seated && view.current?.salvageAtPointer()) ||
          (pointerAsks() &&
            view.current?.pointedAt(tipsOnce()?.projected ?? [], previous)
              ?.id) ||
          focusedGlass ||
          undefined;
    const waiting = onePressAtATime.shown();
    if (waiting)
      return mode === "nearest" ||
        waiting.object.id === pointer ||
        waiting.object.facingBody ||
        (mode !== "aim" &&
          (waiting.object.id === selectedObject || personalTip(waiting.object)))
        ? waiting
        : undefined;
    if (
      last.of === tipsHere &&
      last.mode === mode &&
      last.pointer === pointer &&
      Math.abs((last.facing ?? Infinity) - facing) < 0.12
    )
      return last.tip;
    const here = tipsOnce(),
      tip =
        here &&
        readObjectTip({
          ...here,
          mode,
          facing,
          pointer,
          selected: selectedObject,
          previous: last.mode === mode ? last.tip?.object.id : undefined,
        });
    lastTip.current = { of: tipsHere, mode, pointer, facing, tip };
    return tip;
  };
  /** The tooltip would show an action of this thing if the pointer were on it:
   * only then does the picture outline it. */
  const asked = useRef<{
    of?: unknown;
    selected?: string;
    device?: string;
    answers: Map<string, boolean>;
    here?: NonNullable<ReturnType<typeof tipsHere>> & {
      projected: TipObject[];
    };
  }>({ answers: new Map() });
  /** What is about the character, read again only when something has changed. */
  const tipsOnce = () => {
    const { tipsHere, selectedObject } = live.current;
    if (
      asked.current.device !== playerControls.device ||
      asked.current.of !== tipsHere ||
      asked.current.selected !== selectedObject
    ) {
      const here = tipsHere();
      asked.current = {
        of: tipsHere,
        device: playerControls.device,
        selected: selectedObject,
        answers: new Map(),
        here: here && {
          ...here,
          projected: projectedTips(here, tipMode()),
        },
      };
    }
    return asked.current.here;
  };
  useEffect(() => {
    if (!c) return;
    // Which screen can be used from where the player stands.
    const look = () => {
      const { combatEnabled } = live.current,
        renderer = view.current,
        open = servicePanelOpen.current,
        here =
          renderer &&
          renderer.hasPageScreens() &&
          !entryBlocked.current &&
          !loadingRef.current &&
          (!open || !!readScreenPanel(open))
            ? tipsOnce()
            : undefined;
      const large = here?.near.flatMap((thing) => {
        const page = readPageThing(thing),
          place = screenPlaces.current.find(({ id }) => id === page?.id);
        return page?.usable &&
          place &&
          !combatEnabled &&
          usableFromHere(
            place,
            renderer!.pageScreenHigh(place.id),
            pageScreens.state.live?.id === place.id,
          )
          ? [page.panel]
          : [];
      })[0];
      const largeId = large ? readScreenPanel(large)?.id : undefined;
      if (
        dismissedScreenHere.current &&
        dismissedScreenHere.current !== largeId
      )
        dismissedScreenHere.current = "";
      const next =
        large && largeId !== dismissedScreenHere.current ? large : "";
      screenStand.current = next ? "here" : "window";
      if (!servicePanelOpen.current) pageScreens.stand(screenStand.current);
      setScreenHere(next);
    };
    const timer = setInterval(look, 200);
    return () => clearInterval(timer);
  }, [c]);
  const offersAction = (id: string) => {
    if (!pointerAsks() || talk.read() || pageScreens.pointed()) return false;
    const here = tipsOnce(),
      { selectedObject } = live.current,
      { answers } = asked.current;
    let answer = answers.get(id);
    if (answer === undefined)
      answers.set(
        id,
        (answer = !!here && pointerOffers(here, id, selectedObject, tipMode())),
      );
    return answer;
  };
  /** What the tooltip shows, beside its object as the picture has it now. */
  const objectTip = () => {
    if (loadingRef.current) return;
    const tip = readTip(),
      // A camera on the wall offers nothing: only its name, while the pointer
      // is on it.
      eye =
        !tip && tipMode() === "pointer" && pointerAsks()
          ? view.current?.cameraPointed()
          : undefined;
    if (eye)
      return {
        name: stationThingText("camera", "security")!.name,
        rows: [],
        brief: false,
        named: true,
        anchor: view.current?.objectOnScreen(eye).object,
      };
    if (!tip) return undefined;
    const { object, rows, by, leave } = tip,
      { uiState, evaPhase } = live.current,
      // One key does one thing: what is selected in space comes first.
      taken = tipMode() !== "aim" && !!targetPress(),
      withoutKey = (row: ActionTipRow) =>
        row.key === "E" ? { ...row, key: undefined } : row,
      seen = hasTipArea(object)
        ? view.current?.objectOnScreen(object)
        : undefined,
      // The player owns this action even when the load hangs across the room.
      personal = personalTip(object);
    return {
      id: object.id,
      name: object.name,
      note: object.note,
      accent: object.accent,
      rows: taken ? rows.map(withoutKey) : rows,
      leave: taken && leave ? withoutKey(leave) : leave,
      brief:
        by === "near" ||
        !!personal ||
        (by === "pointer" && rows.some((row) => row.key === "E")),
      anchor: personal
        ? uiState.interior || evaPhase
          ? seen?.player
          : undefined
        : seen?.object,
      avoid:
        seen?.player && (uiState.interior || evaPhase) ? [seen.player] : [],
    };
  };
  const runTip = (id: string) => {
    const tip = readTip();
    runCommand(tip, id);
    // It asked the server, so nothing else is asked until the answer.
    if (tip?.commands.has(id) && actionPending.current)
      onePressAtATime.begin(tip, id);
  };
  const runCommand = (tip: ObjectTip | undefined, id: string) => {
    const command = tip?.commands.get(id),
      current = connection.current;
    if (
      !command &&
      id === "airlock" &&
      tip?.rows.some((r) => r.id === id && !r.allowed)
    )
      gameAudio.play("hatch-refused", 0.65);
    if (!tip || !command || !current || !live.current.actor?.connected) return;
    const target = tip.object.id,
      { box } = tip.object;
    const standing = () => ({
      x: evaView?.localX ?? live.current.actor?.localX ?? 0,
      y: evaView?.localY ?? live.current.actor?.localY ?? 0,
    });
    // Room for the doors first, then the hands.
    const stepMs = stepUp.begin(command, box, standing(), live.current.paceMps);
    const afterStep = <T,>(then: () => T) =>
      new Promise<T>((done, failed) =>
        setTimeout(() => {
          try {
            done(then());
          } catch (e) {
            failed(e);
          }
        }, stepMs),
      );
    if (stepMs)
      void afterStep(() => {
        if (!live.current.actor?.connected) return;
        handsBusy.command(command, box, standing(), true);
        refresh((v) => v + 1);
      });
    else handsBusy.command(command, box, standing());
    // A window opens or the player goes elsewhere: the thing is done with. A target in space
    // stays until it is let go or gone.
    if (
      !contactKeyNow.current &&
      !/^(object|storage|take-all|button|door|lift|place|mine-start|carve|mine-stop|mine-find)$/.test(
        command.kind,
      )
    )
      setSelectedObject(undefined);
    switch (command.kind) {
      case "stand":
        return void standUp();
      case "helm":
        return useControlStation();
      case "object":
        return objectCommand(command.action, target);
      case "seat":
        return useSeat(command.objectId, "sit");
      case "treatment":
        return void perform(() =>
          current.reducers.requestTreatment({
            objectId: command.objectId,
            expectedPrice: command.expectedPrice,
          }),
        );
      case "place":
        return useSeat(command.objectId, command.action, command.revision);
      case "button":
        return void perform(() =>
          current.reducers.pressShipButton({
            shipId: command.shipId,
            deviceId: command.deviceId,
          }),
        );
      case "panel":
        controlFocus.current = command.focus ?? "";
        panelScreen.current = command.screenId ?? "";
        return openServicePanel(command.panel);
      case "container":
        lookAtFactory(current);
        return void gui.current?.openContainer(command.id);
      case "take-all":
        return void perform(() => moveCargoBatch(current, command.id, ""));
      case "storage":
        return void perform(async () => {
          if (command.rackId)
            await fillRack(current, command.rackId, (id) =>
              readCargo(current).containers.some((row) => row.id === id),
            );
          await runStorageShortcut(
            current,
            command.containerId,
            command.shortcut,
          );
        });
      case "beam":
        return void perform(() =>
          command.pile ? pullIn(current, command.pile) : letGo(current),
        );
      case "repair-machine":
        return void perform(() =>
          current.reducers.repairFactoryMachine({
            lineId: command.lineId,
            machineId: command.machineId,
          }),
        );
      case "collect":
        if (pickupContext())
          return orderPickups(
            "tractor",
            pickups.selected.size && !pickups.running
              ? undefined
              : ["salvage:" + command.pile],
          );
        return void perform(() =>
          ore.collect(current, live.current.ship!.id, command.pile),
        );
      case "carry": {
        if (command.action === "turn") carry.turn();
        return void perform(async () => {
          if (stepMs) await afterStep(() => undefined);
          const { body, landing } = live.current.carryNow();
          await carryCommand(current, command, body, landing);
        });
      }
      case "tractor":
        gameAudio.prepare("tractor-start", "tractor-stop", "tractor-catch");
        return void perform(async () => {
          if (command.action === "engage")
            await engagePersonalTractor(
              current,
              command.targetKind,
              command.targetId,
            );
          else if (command.action === "pull")
            await pullPersonalTractorCloser(current);
          else if (command.action === "rotate")
            await rotatePersonalTractor(current);
          else if (command.action === "snap") {
            if (
              (await snapPersonalTractorToGrid(current)) &&
              connection.current === current
            )
              gameAudio.play("tractor-catch", 0.76);
          } else await releasePersonalTractor(current);
        });
      case "drone-collect":
        if (pickupContext())
          return orderPickups(
            "drone",
            pickups.selected.size && !pickups.running
              ? undefined
              : ["salvage:" + command.pile],
          );
        return void perform(() =>
          current.reducers.collectSalvageByDrone({
            shipId: live.current.ship!.id,
            salvageId: command.pile,
          }),
        );
      case "mine-start":
        gameAudio.prepare(
          "cutter-bite",
          "rock-laser",
          "rock-shatter",
          "vein-break",
        );
        return void perform(() =>
          current.reducers.startMiningRock({
            shipId: live.current.ship!.id,
            rockId: command.rockId,
          }),
        );
      case "carve": {
        const rock = [...current.db.nearbyFieldAsteroids.iter()].find(
            ({ id }) => id === command.rockId,
          ),
          at = view.current?.spaceAtPointer();
        if (!rock) return;
        // The key also answers for a rock that was clicked before: then to its middle.
        const { x, y } =
          at && Math.hypot(at.x - rock.x, at.y - rock.y) < rock.radius * 1.1
            ? at
            : rock;
        return void perform(() =>
          current.reducers.carveRock({
            ...{ shipId: live.current.ship!.id, rockId: rock.id },
            ...{ x, y },
          }),
        );
      }
      case "mine-stop":
        return void perform(() =>
          current.reducers.stopMiningRock({
            shipId: live.current.ship!.id,
            mountId: command.mountId,
          }),
        );
      case "mine-find":
        return void perform(() =>
          current.reducers.revealRockFind({
            shipId: live.current.ship!.id,
            rockId: command.rockId,
          }),
        );
      case "fixture":
        return openFixture(command.action);
      case "lock":
        return void perform(() =>
          current.reducers.operateLock({
            action: "Inspect",
            target: command.id,
            expectedRevision: 0n,
            operationId: createOperationId(),
          }),
        );
      case "door":
        return void perform(() =>
          current.reducers.pressStationDoor({ doorId: command.id }),
        );
      case "lift":
        return void perform(() =>
          current.reducers.callStationLift({
            liftId: command.id,
            deck: command.deck,
          }),
        );
      case "airlock":
        return void perform(() =>
          current.reducers
            .useStationAirlock({ stationId: command.stationId })
            .catch((error: unknown) => {
              gameAudio.play("hatch-refused", 0.65);
              throw error;
            }),
        );
      case "shuttle":
        return void perform(() => current.reducers.leaveStation({}));
      case "drill":
        return void perform(() =>
          current.reducers.setStationDrill({ on: command.on }),
        );
      case "ship-screen":
        return void perform(() =>
          current.reducers.chooseShipScreen({
            shipId: current.db.ownShipScreens.iter().next().value?.shipId ?? "",
            screenId: command.slot.slice(0, command.slot.lastIndexOf(":")),
            cameraId: command.cameraId,
          }),
        );
      case "screen":
        return void perform(() =>
          current.reducers.switchScreenCamera({
            screenId: command.screenId,
            slot: command.slot,
            cameraId: command.cameraId,
          }),
        );
    }
  };
  /** The observer of this moment: the rows of the server are newer than the last render. */
  const observerNow = (): Observer | undefined => {
    const { observer } = live.current,
      db = connection.current?.db;
    if (!observer || !db) return undefined;
    const now =
      observer.pose === "space"
        ? [...db.ownEvaBody.iter()].find(
            (row) => row.characterId === live.current.actor?.id,
          )
        : db.visibleShipMotion.shipId.find(observer.shipId);
    if (!now) return observer;
    // In supercruise the field carries the ship along its bow.
    const field =
        observer.pose === "space" ? 0 : (live.current.transit?.speed ?? 0),
      { x, y, heading } = now;
    return {
      ...{ ...observer, x, y },
      vx: now.vx - Math.sin(heading) * field,
      vy: now.vy + Math.cos(heading) * field,
    };
  };
  const berthNow = () => {
    const conn = connection.current,
      { envelope, cruiseRelation } = live.current;
    return conn
      ? dockingPanel(
          conn.db,
          live.current.uiState.seated,
          dockingCommands.request,
          !!cruiseRelation && !!envelope && canDockItself(envelope),
        )
      : undefined;
  };
  /** Every way to select something in space ends here. */
  const selectTarget = (id: string) => {
    const conn = connection.current,
      { observer, systemPlaces } = live.current;
    if (!conn || !observer || !targetAt(conn.db, id, observer, systemPlaces))
      return false;
    if (!pickups.running) pickups.clear();
    setObjectMenuAt(undefined);
    playTargetChange(gameAudio.play, contactKeyNow.current, id);
    setSelectedObject(id);
    return true;
  };
  const stepToTarget = (step: 1 | -1) => {
    const conn = connection.current,
      from = observerNow();
    const next =
      conn &&
      from &&
      stepTarget(
        listTargets(conn.db, from, live.current.systemPlaces),
        contactKeyNow.current,
        step,
        // One that nobody here can see is not in the list.
        [...attackers(conn.db, from)].some((key) =>
          targetAt(conn.db, key, from, live.current.systemPlaces),
        ),
      );
    if (next) selectTarget(next);
  };
  const lastTarget = useRef<{
    key: string;
    at: number;
    of: unknown;
    view?: TargetView;
    approach?: DockingPanelState["approach"];
  }>(undefined);
  /** The state and the actions of what is selected. The numbers have their own way. */
  const readTarget = (): TargetView | undefined => {
    const conn = connection.current,
      key = contactKeyNow.current,
      now = performance.now(),
      last = lastTarget.current;
    if (!conn || !key) return undefined;
    // Read each frame. Ten times a second is enough for a word.
    if (last?.key === key && last.of === live.current && now - last.at < 100)
      return last.view;
    const from = observerNow();
    if (!from) return undefined;
    const { systemPlaces, uiState } = live.current,
      nav = uiState.tactical,
      tip = /^(asteroid|salvage):/.test(key) ? readTip() : undefined,
      berth = from.pose === "helm" ? berthNow() : undefined,
      docking =
        berth && key === "space:station:" + berth.stationId ? berth : undefined;
    const view = targetView(conn, key, {
      from,
      places: systemPlaces,
      canFly: !!nav?.canPilot,
      held: !!berth && /clamping|docked|releasing/.test(berth.phase),
      flying:
        autopilot.active && autopilot.waypoint ? autopilot.waypoint : undefined,
      docksItself: autopilot.stage === "Docking",
      offers:
        tip?.object.id === key
          ? tip.rows.filter(({ id }) =>
              tip.object.offers.some((o) => o.id === id),
            )
          : [],
      docking,
      request: dockingCommands.request,
    });
    const approach =
      docking?.approach && !/docked|releasing/.test(docking.phase)
        ? docking.approach
        : key.startsWith("space:gate:") && from.pose === "helm"
          ? gateState(conn.db, key.slice("space:gate:".length))?.approach
          : undefined;
    lastTarget.current = { key, at: now, of: live.current, view, approach };
    return view;
  };
  const [wholeTarget] = useState(() =>
    targetWindowChoice(() => live.current.actor?.id),
  );
  const answerRadio = (key: string, row: string) => {
    const conn = connection.current,
      control = movementControl.current;
    if (!conn || !control?.canSend(conn) || !live.current.helmIdentity) return;
    const reply = radioReply(conn.db, key, row);
    if (!reply) return;
    const response = radioResponse(conn.db, reply);
    if (response) gui.current?.chatNote({ name: "You", body: response });
    void orderFromHelm(conn, control, (sequence) =>
      conn.reducers.answerFlightCall({ ...reply, sequence }),
    ).catch((e) => setError(String(e), "autopilot"));
  };
  const chooseTarget = (row: string) => {
    const conn = connection.current,
      key = contactKeyNow.current,
      view = readTarget(),
      nav = live.current.uiState.tactical;
    if (!conn || !key || !view?.rows.some((r) => r.id === row && r.allowed))
      return;
    if (row.startsWith("radio:")) return answerRadio(key, row);
    switch (row) {
      case FLY: {
        const from = observerNow(),
          goal =
            from && targetCourse(conn.db, key, from, live.current.systemPlaces);
        if (!goal || !nav) return;
        starCourse.clear();
        autopilot.set(nav.scope, goal);
        if (nav.canPilot && (autopilot.active || !stopField()))
          orderAutopilot(goal);
        return refresh((v) => v + 1);
      }
      case STOP_FLIGHT:
        return orderAutopilot();
      case DOCK_LOCK:
        return orderAutopilot({ stationId: key.slice("space:ship:".length) });
      case UNDOCK_LOCK: {
        const link = linkAtLock(conn.db, live.current.observer?.shipId)?.link;
        if (link)
          void conn.reducers
            .undockShip({
              linkId: link.id,
              expectedRevision: link.revision,
              operationId: createOperationId(),
            })
            .catch((e) => setError(String(e), "autopilot"));
        return;
      }
      case STATION_GUESTS:
        return openServicePanel(
          "own-station:" + key.slice("space:ship:".length),
        );
      case GATE_OPEN:
      case GATE_STOP:
        return gateCommand(
          row === GATE_OPEN ? "open" : "stop",
          key.slice("space:gate:".length),
        );
      default:
        return runTip(row);
    }
  };
  /** What the key does with the target: the first thing that can be done with it. */
  const targetPress = () => {
    const { uiState, observer } = live.current;
    if (!contactKeyNow.current || observer?.pose === "aboard") return undefined;
    const view = readTarget(),
      row = view?.rows.find((r) => r.key === "E"),
      docking = view?.docking;
    if (row) return () => chooseTarget(row.id);
    return docking && dockingKey(docking) && uiState.seated
      ? () => pressDocking(docking)
      : undefined;
  };
  const lastContacts = useRef<{
    at: number;
    contacts: readonly CommsContact[];
  }>(undefined);
  const lastHint = useRef<{
    at: number;
    selected?: string;
    hint?: TargetHint;
  }>(undefined);
  const dockingActions = () => ({
    ...dockingCommands,
    moveCargo: (load: boolean) =>
      connection.current && craneAtBerth(connection.current)
        ? openServicePanel(load ? "dock-load" : "dock-unload")
        : dockingCommands.moveCargo(load),
    stopCargo: () =>
      connection.current && craneAtBerth(connection.current)
        ? openServicePanel("dock-unload")
        : dockingCommands.stopCargo(),
    dockByItself: (on: boolean) => orderAutopilot(on ? "berth" : undefined),
    undockByItself: () => orderAutopilot("out"),
    useGate: gateCommand,
  });
  const pressDocking = (state: DockingPanelState) => {
    const what = dockingKey(state);
    if (what === "ask") dockingCommands.requestBerth("");
    else if (what === "self") orderAutopilot("berth");
  };
  const gateCommand = createGateCommand(
    dockingCommands.send,
    (point) => {
      const nav = live.current.uiState.tactical;
      if (!nav?.canPilot || (!autopilot.active && stopField())) return;
      autopilot.set(nav.scope, point);
      if (point || autopilot.active) orderAutopilot(point);
      else refresh((v) => v + 1);
    },
    () => {
      const nav = live.current.uiState.tactical;
      return nav && autopilot.waypoint?.scope === nav.scope
        ? autopilot.waypoint
        : undefined;
    },
  );
  /** The row of the tooltip with this key. False when there is none. */
  const interact = (key: "E" | "X" = "E") => {
    const press =
      key === "E" && !talk.read() && tipMode() !== "aim"
        ? targetPress()
        : undefined;
    if (press) {
      press();
      return true;
    }
    const tip = readTip(),
      row = [...(tip?.rows ?? []), tip?.leave].find((r) => r?.key === key);
    if (!tip || !row) {
      // Keyboard on foot without mouse aim: E opens the nearest glass looked at,
      // and X cycles among the glasses of a multi-glass console.
      if (
        playerControls.device === "keyboard" &&
        !talk.read() &&
        !servicePanelOpen.current &&
        !live.current.uiState.seated &&
        !live.current.evaPhase
      ) {
        const here = tipsOnce(),
          facing = view.current?.playerFacing() ?? 0,
          usable = (place: PageScreenPlace) => {
            const page = readPageThing(here?.object(pageScreenThing(place.id)));
            return !!page?.usable;
          };
        if (key === "E" && !tip && here) {
          const glass = nearestLookedGlass(
            screenPlaces.current,
            here.at,
            facing,
            usable,
          );
          if (glass) {
            setSelectedObject(undefined);
            openServicePanel(screenPanelFor(glass));
            return true;
          }
        }
        if (key === "X" && here) {
          const currentId = tip?.object.id ?? keyboardGlass.current,
            current =
              screenPlaces.current.find(
                (place) => pageScreenThing(place.id) === currentId,
              ) ??
              nearestLookedGlass(screenPlaces.current, here.at, facing, usable),
            siblings = current
              ? consoleSiblings(screenPlaces.current, current.id).filter(usable)
              : [];
          if (current && siblings.length > 1) {
            const next = nextConsoleGlass(siblings, current.id, 1);
            if (next) {
              keyboardGlass.current = pageScreenThing(next.id);
              lastTip.current = {};
              gui.current?.invalidate();
              return true;
            }
          }
        }
      }
      return false;
    }
    if (
      playerControls.device === "keyboard" &&
      key === "E" &&
      !shownAction(tip, gui.current?.paintedTip(), row.id)
    )
      return false;
    runTip(row.id);
    return true;
  };
  const issuedKit = useRef("");
  useEffect(() => {
    if (
      !ready ||
      !actor?.connected ||
      inventory.revision !== "0" ||
      !!gameShipAccess ||
      issuedKit.current === actor.id
    )
      return;
    issuedKit.current = actor.id;
    void perform(() => connection.current!.reducers.claimStarterKit({}), true);
  }, [
    ready,
    actor?.id,
    actor?.connected,
    inventory.revision,
    gameShipAccess?.shipId,
  ]);
  useEffect(() => {
    setLoadFailure(undefined);
    setWorldReady(false);
    setShownDeck(undefined);
    setLoadedSceneKey(undefined);
    if (!worldStarted) return;
    // Start the account world once. Its accepted private vessel is installed
    // separately as keyed projections arrive, and revoked without restarting.

    const lifecycle = createWorldLifecycleGuard<
      ReturnType<typeof createGameUI>,
      Awaited<ReturnType<(typeof import("@sidereal/render"))["createWorld"]>>
    >();
    let stuckNotice: { dispose(): void } | undefined;
    const abort = new AbortController();
    const element = canvas.current!;
    renderModulePreloader
      .load()
      .then(async ({ createWorld }) => {
        if (lifecycle.disposed) return null;
        loadProgress.end("program");
        return createWorld(
          element,
          (text) => {
            if (!lifecycle.disposed) {
              setModelStatus(text);
              setWorldReady(true);
            }
          },
          {
            signal: abort.signal,
            pageDrawing: pageScreens.drawing,
            signKit: stationSignKit,
            onVesselOutdated: () => {
              if (!lifecycle.disposed) setVesselOutdated((n) => n + 1);
            },
            onPictureStuck: (stuck) => {
              stuckNotice?.dispose();
              stuckNotice =
                stuck && !lifecycle.disposed ? mountStuckNotice() : undefined;
            },
            onDeckShown: (id) => {
              if (!lifecycle.disposed) setShownDeck(id);
            },
            sharedWorld: sharedEnabled
              ? {
                  bodies: (nowMs) => {
                    if (
                      !sharedPresentation.store.getSnapshot().admission.length
                    )
                      return undefined;
                    const shared = sharedBodyPresentation(
                      sharedPresentation.store,
                      nowMs,
                    );
                    const field = developerField.current() ?? readFieldBodies();
                    return field.length > 0 ? [...shared, ...field] : shared;
                  },
                  placeAt: (x, y, slackM) => {
                    const { observer } = live.current;
                    return connection.current && observer
                      ? placeAtPoint(
                          connection.current.db,
                          observer.systemId,
                          { x, y },
                          slackM,
                        )
                      : undefined;
                  },
                  placeOf: (key) =>
                    connection.current
                      ? placeSphere(connection.current.db, key)
                      : undefined,
                  docks: () => {
                    const scene =
                      connection.current && !onBench.current
                        ? stationDockingScene(
                            connection.current.db,
                            live.current.uiState.interior,
                          )
                        : undefined;
                    if (
                      scene &&
                      dockFloor.current?.stationId === scene.stationId
                    )
                      scene.cargoPlan = dockFloor.current;
                    worldSound.dockMoment(scene);
                    return scene;
                  },
                  arrivalReady: (startMicros) => {
                    void connection.current?.reducers
                      .signalArrivalReady({ startMicros })
                      .catch(() => {});
                  },
                  arrival: () =>
                    readArrival(
                      !onBench.current ? connection.current?.db : undefined,
                    ),
                  gates: () => {
                    const gates =
                      connection.current && !onBench.current
                        ? jumpGateScene(connection.current.db)
                        : undefined;
                    worldSound.gateMoment(gates);
                    return gates;
                  },
                  fireScene: () =>
                    !onBench.current ? live.current.fireScene : [],
                  lamps: () => {
                    const conn = connection.current;
                    return shipLampsCache.get(
                      conn,
                      getDomainRevisions(conn).shipLogic,
                    );
                  },
                  aimSpot: (heading) => {
                    const conn = connection.current,
                      { ship, actor } = live.current;
                    if (conn?.isActive && ship)
                      spotAim.current.aim(
                        ship.id,
                        heading,
                        () => lampsAreSeen(conn.db, ship.id, actor?.id),
                        performance.now(),
                      );
                  },
                  // Other players' ships: exterior only, from the accepted visible_ship_* views.
                  ships: {
                    store: deliveryShips.store,
                    localShipId: () =>
                      developerOpen.current
                        ? developerBuilt.current()
                        : localShipId.current,
                    warmShipId: () => live.current.ship?.id,
                    exhaust: () => {
                      const conn = connection.current;
                      return deliveryShips.exhaust(
                        remoteExhaustCache.get(
                          conn,
                          getDomainRevisions(conn).exhaust,
                        ),
                      );
                    },
                    redline: () => {
                      const conn = connection.current;
                      return remoteRedlineCache.get(
                        conn,
                        getDomainRevisions(conn).exhaust,
                      );
                    },
                    runningDark: () => {
                      const conn = connection.current;
                      return runningDarkCache.get(
                        conn,
                        getDomainRevisions(conn).shipLogic,
                      );
                    },
                    covers: () => {
                      const conn = connection.current;
                      return shipCoversCache.get(
                        conn,
                        getDomainRevisions(conn).shipLogic,
                      );
                    },
                    wounds: () => {
                      const conn = connection.current;
                      return shipWoundsCache.get(
                        conn,
                        getDomainRevisions(conn).shipLogic,
                      );
                    },
                    exteriorLogic: () => {
                      const conn = connection.current;
                      const revisions = getDomainRevisions(conn);
                      return exteriorLogicCache.get(
                        conn,
                        revisions.shipLogic + revisions.appearance,
                      );
                    },
                  },
                }
              : undefined,
            // Without an authorized construction scene the character has no vessel.
            ...requestedVessel.current.input,
            onScene(scene) {
              if (lifecycle.disposed) return;
              const nextGui = createGameUI(
                element,
                scene,
                live.current.uiState,
                {
                  controls: playerControls,
                  beforePadButton: () => movementSync.flush(),
                  sharedEntry: {
                    join: () => sharedEntryActions.current.join(),
                    review: () => sharedEntryActions.current.review(),
                  },
                  objectTip,
                  objectAction: runTip,
                  vault,
                  combat: () => setCombatEnabled((v) => !v),
                  targetFrames: (tracks) => view.current?.targetFrames(tracks),
                  attackBox: (box) => {
                    const { ship, uiState, dockedAtStation } = live.current;
                    const conn = connection.current;
                    const from = observerNow();
                    const renderer = view.current;
                    if (
                      !conn?.isActive ||
                      !ship ||
                      !from ||
                      !renderer ||
                      !uiState.seated ||
                      uiState.interior ||
                      uiState.eva ||
                      dockedAtStation
                    )
                      return;
                    const candidates = eligibleAttackCandidates(conn.db, from);
                    const targetIds = hitTestAttackBox(
                      box,
                      {
                        width: element.clientWidth,
                        height: element.clientHeight,
                      },
                      candidates,
                      (tracks) => renderer.targetFrames(tracks),
                    );
                    if (!targetIds.length) {
                      showAttackQueueNotice("No hostile contacts in selection");
                      return;
                    }
                    showAttackQueueNotice("");
                    void perform(() =>
                      conn.reducers.enqueueShipAttackTargets({
                        shipId: ship.id,
                        operationId: createOperationId(),
                        targetIds,
                      }),
                    );
                  },
                  attackQueue: {
                    skip: () => {
                      const { ship, uiState } = live.current;
                      const conn = connection.current;
                      if (!conn?.isActive || !ship || !uiState.seated) return;
                      showAttackQueueNotice("");
                      void perform(() =>
                        conn.reducers.skipShipAttackTarget({
                          shipId: ship.id,
                          operationId: createOperationId(),
                        }),
                      );
                    },
                    clear: () => {
                      const { ship, uiState } = live.current;
                      const conn = connection.current;
                      showAttackQueueNotice("");
                      if (!conn?.isActive || !ship || !uiState.seated) return;
                      void perform(() =>
                        conn.reducers.clearShipAttackQueue({
                          shipId: ship.id,
                          operationId: createOperationId(),
                        }),
                      );
                    },
                    select: (targetId) => {
                      selectTarget(attackTargetSpaceKey(targetId));
                    },
                  },
                  readOverlay: () => {
                    const {
                      envelopeMounts,
                      pinnedMount,
                      variant,
                      contacts,
                      dockedAtStation,
                    } = live.current;
                    if (dockedAtStation) return undefined;
                    if (envelopeMounts.length)
                      return view.current?.fireOverlay(
                        envelopeMounts.map((m) => {
                          if (m.group === "missiles") return { ...m, variant };
                          const row: WeaponGroupTelemetry | undefined =
                            live.current.weaponRows.find(
                              (w) => w.mountId === m.mount,
                            );
                          return row?.chargeStartedMicros &&
                            row.energyPerShotJ > 0
                            ? {
                                ...m,
                                charge: Math.min(
                                  1,
                                  (row.chargeFundedJ ?? 0) / row.energyPerShotJ,
                                ),
                              }
                            : m;
                        }),
                        !!pinnedMount,
                        contacts,
                      );
                  },
                  selectGroup: (n) => {
                    trigger.cancel();
                    if (validGroup(n))
                      setWeaponGroup(
                        toggleGroup(live.current.weapons.number, n),
                      );
                  },
                  warhead: (value) => {
                    trigger.cancel();
                    setWarhead(value);
                  },
                  payload: (mode) => {
                    trigger.cancel();
                    const { ship, lock } = live.current,
                      conn = connection.current;
                    if (ship && lock && conn?.isActive && lock.variant !== mode)
                      void perform(() =>
                        conn.reducers.setMissileLock({
                          shipId: ship.id,
                          targetShipId: "",
                          variant: lock.variant,
                          operationId: createOperationId(),
                        }),
                      );
                    setVariant(mode);
                  },
                  lock: (id) => {
                    trigger.cancel();
                    const { ship, variant, uiState } = live.current,
                      conn = connection.current;
                    if (
                      !ship ||
                      !conn?.isActive ||
                      !uiState.seated ||
                      uiState.interior ||
                      variant === "standard"
                    )
                      return;
                    void perform(() =>
                      conn.reducers.setMissileLock({
                        shipId: ship.id,
                        targetShipId: id,
                        variant,
                        operationId: createOperationId(),
                      }),
                    );
                  },
                  readHelmAim: () => {
                    const { ship, weapons, lock, dockedAtStation } =
                      live.current;
                    const group = weapons.active;
                    if (!ship || group.blocked || !group.count || !view.current)
                      return;
                    // At a berth no gun aims at anything.
                    if (dockedAtStation) return;
                    if (
                      lock?.targetShipId &&
                      group.enabled.every((m) => m.group === "missiles")
                    )
                      return lock.ready ? "Locked" : "Locking";
                    let turning = false;
                    for (const m of group.enabled) {
                      const bearing = view.current.helmBearing(
                        ship.id,
                        m.mount,
                      );
                      if (typeof bearing === "number") return "In arc";
                      if (bearing === "turning") turning = true;
                    }
                    return turning ? "Tracking" : "Out of arc";
                  },

                  patchShip: (targetId) =>
                    void mend((c) =>
                      c.reducers.startHandRepair({ targetId, withKits: false }),
                    ),
                  cancelShipRepair: () =>
                    void mend((c) => c.reducers.cancelHandRepair({})),
                  ...{
                    droneBox: (box: DroneBox) => {
                      const { ship, prefabShip, ready, uiState } = live.current;
                      const c = connection.current,
                        scene = view.current;
                      if (
                        !ready ||
                        !c?.isActive ||
                        !ship ||
                        !prefabShip ||
                        !scene ||
                        !uiState.seated
                      )
                        return;
                      const { damageIds, targets } = droneSelection(
                        box,
                        element,
                        scene,
                        c.db,
                        ship.id,
                        prefabShip,
                      );
                      if (damageIds.length)
                        void mend(() =>
                          c.reducers.orderDroneRepairs({
                            shipId: ship.id,
                            operationId: createOperationId(),
                            damageIds,
                          }),
                        );
                      if (targets.length)
                        void mend(() =>
                          c.reducers.orderDerelictSalvage({
                            shipId: ship.id,
                            targets,
                          }),
                        );
                    },
                  },
                  repairDrones: (order, credits) => {
                    const c = connection.current,
                      shipId = live.current.ship?.id;
                    if (!c || !shipId) return;
                    if (order === "pay") {
                      if (credits !== undefined)
                        void mend(() => buyStationRepair(c, shipId, credits));
                      return;
                    }
                    const args = { shipId, operationId: createOperationId() };
                    void mend(() =>
                      order === "send"
                        ? c.reducers.startShipRepairQueue(args)
                        : order === "stop"
                          ? c.reducers.cancelShipBuildQueue(args)
                          : c.reducers.resumeShipBuildQueue(args),
                    );
                  },
                  callTow: () =>
                    void perform(() =>
                      connection.current!.reducers.callShipTow({ call: true }),
                    ),
                  cancelMedkit: () =>
                    void connection.current?.reducers
                      .cancelMedkitUse({})
                      .catch((e) => setError(cargoFailure(e))),
                  rearmShip: (intent) => {
                    trigger.cancel();
                    const conn = connection.current;
                    const { actor, ship, uiState } = live.current;
                    if (
                      !conn?.isActive ||
                      !actor?.connected ||
                      ship?.id !== intent.shipId ||
                      !uiState.seated ||
                      uiState.interior ||
                      loadingRef.current ||
                      servicePanelOpen.current
                    )
                      return;
                    const operationId = createOperationId();
                    void perform(() =>
                      intent.source === "test"
                        ? conn.reducers.setShipAmmoTest({
                            shipId: intent.shipId,
                            enabled: intent.enabled,
                            operationId,
                          })
                        : conn.reducers.rearmShip({ ...intent, operationId }),
                    );
                  },
                  learnTalent: (node) => {
                    const conn = connection.current;
                    const row = conn && [...conn.db.ownProgress.iter()][0];
                    if (conn?.isActive && row)
                      void perform(() =>
                        conn.reducers.learnTalent({
                          node,
                          expectedRevision: row.treeRevision,
                          operationId: createOperationId(),
                        }),
                      );
                  },
                  useAbility: (ability) => {
                    const conn = connection.current;
                    if (!conn?.isActive || !live.current.ready) return;
                    // The skills that need a direction. The server checks what lies there.
                    const from = observerNow(),
                      chosen = contactKeyNow.current,
                      helm = from?.pose === "helm" ? from : undefined,
                      aim = skillAim({
                        mouse:
                          playerControls.device === "keyboard" &&
                          !gui.current?.pointerBlocked(),
                        aimed: playerControls.aimed,
                        helm,
                        target:
                          helm && chosen
                            ? targetAt(
                                conn.db,
                                chosen,
                                helm,
                                live.current.systemPlaces,
                              )
                            : undefined,
                        heading: (pointed) =>
                          view.current?.skillHeading(pointed),
                      });
                    const actorId = live.current.actor?.id;
                    soundOnSuccess(
                      gameAudio,
                      ability,
                      () => conn.reducers.useAbility({ ability, aim }),
                      () =>
                        connection.current === conn &&
                        conn.isActive &&
                        !!actorId &&
                        live.current.actor?.id === actorId &&
                        !!live.current.actor.connected,
                    ).catch((e) => setError(cargoFailure(e)));
                  },
                  readyAbility: (ability, slot) =>
                    void perform(() =>
                      connection.current!.reducers.readyAbility({
                        ability,
                        slot,
                      }),
                    ),
                  acceptOffer: (characterId, ability) =>
                    void perform(async () => {
                      const { reducers: ask } = connection.current!;
                      if (ability === "throw-line")
                        return ask.acceptLineOffer({ characterId });
                      if (ability !== "map-swap")
                        return ask.acceptSkillOffer({ characterId, ability });
                      const { db, reducers } = connection.current!,
                        sign = [...db.visibleAbilityCues.iter()].find(
                          (cue) =>
                            cue.characterId === characterId &&
                            cue.ability === "map-swap",
                        ),
                        name = live.current.uiState.offer?.name ?? "";
                      await reducers.acceptMapOffer({ characterId });
                      const taken = {
                        sign: `${characterId}@${sign?.startedMicros}`,
                        name,
                      };
                      setTakenMap({ ...taken, news: true });
                      setTimeout(
                        () =>
                          setTakenMap((now) =>
                            now?.sign === taken.sign
                              ? { ...taken, news: false }
                              : now,
                          ),
                        5000,
                      );
                    }),
                  comeBackAt: (gearId, yes) =>
                    void perform(() =>
                      connection.current!.reducers.comeBackAtBeacon({
                        gearId,
                        yes,
                      }),
                    ),
                  resetTalents: () => {
                    const conn = connection.current;
                    const row = conn && [...conn.db.ownProgress.iter()][0];
                    if (conn?.isActive && row)
                      void perform(() =>
                        conn.reducers.resetTalents({
                          expectedRevision: row.treeRevision,
                          operationId: createOperationId(),
                        }),
                      );
                  },
                  setStanding: (factionId, standing) => {
                    const conn = connection.current;
                    if (conn?.isActive)
                      void perform(() =>
                        conn.reducers.setFactionStanding({
                          factionId,
                          standing,
                        }),
                      );
                  },
                  setWar: (factionId, atWar) => {
                    const conn = connection.current;
                    if (conn?.isActive)
                      void perform(() =>
                        conn.reducers.setFactionWar({ factionId, atWar }),
                      );
                  },
                  sentinelWaypoint: () => {
                    const { uiState, ship } = live.current;
                    const nav = uiState.tactical;
                    const conn = connection.current;
                    if (!nav || !ship || !conn?.isActive) return;
                    const point = [...conn.db.ownFactions.iter()].find(
                      (r) => r.beaconSystem === nav.systemId,
                    );
                    const goal = point && sentinelApproach(ship, point);
                    if (!goal) return;
                    takeInHand();
                    autopilot.set(nav.scope, goal);
                    refresh((v) => v + 1);
                  },
                  defense: () => toggleDefense(),
                  dark: () => toggleDark(),
                  ping: sendSensorPing,
                  lamps: (kind) => toggleLamps(kind),
                  cruise: () => toggleCruise(),
                  supercruise: () => {
                    if (!stopField()) requestField(true);
                  },
                  courseTo: (to) => {
                    const { uiState, ship } = live.current,
                      nav = uiState.tactical,
                      db = connection.current?.db;
                    const rows = db && placeRows(db),
                      place =
                        typeof to === "string" || !rows
                          ? to
                          : (placeAt(rows, to) ?? to),
                      goal =
                        nav &&
                        rows &&
                        ship &&
                        (typeof place === "string"
                          ? courseTo(rows, place, ship)
                          : place);
                    if (!goal) return;
                    starCourse.clear();
                    autopilot.set(nav.scope, goal);
                    if (nav.canPilot && (autopilot.active || !stopField()))
                      orderAutopilot(goal);
                    refresh((v) => v + 1);
                  },
                  starCourse: (systemId) => {
                    const {
                        uiState: { tactical: nav },
                        ship,
                      } = live.current,
                      db = connection.current?.db;
                    if (!nav || !db || !ship) return;
                    starCourse.clear();
                    if (!systemId) {
                      takeInHand();
                      autopilot.set(nav.scope, undefined);
                      return refresh((v) => v + 1);
                    }
                    starCourse.set(nav.characterId, systemId);
                    starCourse.follow(
                      starsOf(db, nav.systemId, ship.id, systemId),
                      (gateId) => {
                        const goal = courseTo(placeRows(db), gateId, ship);
                        autopilot.set(nav.scope, goal);
                        if (
                          goal &&
                          nav.canPilot &&
                          (autopilot.active || !stopField())
                        )
                          orderAutopilot(goal);
                        return true;
                      },
                    );
                    refresh((v) => v + 1);
                  },
                  waypoint: (point) => {
                    const nav = live.current.uiState.tactical;
                    if (!nav) return;
                    starCourse.clear();
                    takeInHand();
                    autopilot.set(nav.scope, point);
                    refresh((v) => v + 1);
                  },
                  scannerBearings: () => {
                    const conn = connection.current;
                    const {
                      ship,
                      uiState: { tactical: nav },
                    } = live.current;
                    return conn && ship && nav && !nav.onStation
                      ? scannerBearings(
                          conn,
                          nav.characterId,
                          nav.systemId,
                          ship.id,
                        )
                      : [];
                  },
                  chartContacts: () => {
                    const conn = connection.current;
                    const { ship, uiState } = live.current;
                    const nav = uiState.tactical;
                    if (!conn?.isActive || !ship || !nav) return [];
                    const { db } = conn;
                    return radioChart(db, ship.id).flatMap((row) => {
                      if (row.sourceId !== ship.id || row.shipId === ship.id)
                        return [];
                      // It has a mark of its own.
                      if (db.visibleOwnStations.shipId.find(row.shipId))
                        return [];
                      const pose = db.visibleShipMotion.shipId.find(row.shipId);
                      if (!pose || pose.systemId !== nav.systemId) return [];
                      const info = db.visibleShipDescriptions.shipId.find(
                        row.shipId,
                      );
                      if (
                        row.platform &&
                        uiState.factions?.sentinel &&
                        info?.publishedExteriorAssetId ===
                          "prefab:fed.s.sentinel"
                      )
                        return [];
                      return [
                        {
                          ...row,
                          x: pose.x,
                          y: pose.y,
                          heading: pose.heading,
                          name:
                            (info?.displayName || "Unknown ship") +
                            radioSuffix(db, row.shipId) +
                            (db.visibleShipTows.shipId.find(row.shipId)
                              ? " · Waits for a tow"
                              : ""),
                          hull: info
                            ? publishedChartHull(
                                info.publishedExteriorAssetId,
                                info.appearanceRevision,
                              )
                            : undefined,
                        },
                      ];
                    });
                  },
                  chartPings: () =>
                    pingView.fronts(live.current.uiState.tactical?.systemId),
                  chartHull: (kind) => chartHull(kind, live.current.prefabShip),
                  chartView,
                  chart: (characterId, systemId, invalidate) => {
                    // Even a chart opened and closed between two input ticks
                    // cancels a delayed target tap and any charged weapon.
                    stopHelmFire.current?.();
                    playerControls.ignoreHeldMove();
                    const conn = connection.current;
                    return conn?.isActive
                      ? openExploration(
                          conn,
                          characterId,
                          systemId,
                          invalidate,
                          live.current.ship?.id,
                        )
                      : undefined;
                  },
                  autopilot: () => {
                    const current = live.current,
                      nav = current.uiState.tactical;
                    if (!nav?.canPilot) return;
                    if (autopilot.active) orderAutopilot();
                    else if (!stopField() && nav.waypoint)
                      orderAutopilot(nav.waypoint);
                  },
                  openService: openServicePanel,
                  readService: () => serviceDisplay.current,
                  stationMap: {
                    toggle: () => {
                      if (stationMapOfPanel(servicePanelOpen.current)) {
                        serviceDisplay.current?.close?.();
                        return true;
                      }
                      if (
                        servicePanelOpen.current ||
                        !stationSpot.current ||
                        live.current.uiState.seated
                      )
                        return false;
                      openServicePanel(stationMapPanel());
                      return true;
                    },
                    knows: (id) => remembersStation(connection.current?.db, id),
                    open: (id) =>
                      openServicePanel(
                        stationSpot.current?.station.stationId === id
                          ? stationMapPanel()
                          : stationMapPanel({ station: id }),
                      ),
                  },
                  closeService: () => {
                    if (!servicePanelOpen.current) return false;
                    if (servicePanelOpen.current === "furnishing-editor") {
                      if (furnishingCancel.current) furnishingCancel.current();
                      else setFurnishingEdit(undefined);
                    } else setServicePanel("");
                    return true;
                  },
                  // The page that opens is the list of characters: nothing of this one is left.
                  changeCharacter: () => location.reload(),
                  signOut: () => onSignOutRef.current(),
                  nearPage: pageScreens.near,
                  trade: (intent) => {
                    const conn = connection.current;
                    if (conn)
                      void perform(() =>
                        conn.reducers.updatePlayerTrade(intent),
                      );
                  },
                  shipWindow: (refresh, close) =>
                    shipWindowOf(
                      connection.current!,
                      () => view.current?.shipMap,
                    )(refresh, close),
                  objectDetails: {
                    preview: (id, invalidate) =>
                      view.current?.objectPreview(id, invalidate),
                    live: (id, at, seen) =>
                      view.current?.targetView.show(id, at, seen) ?? false,
                    sees: (id) => view.current?.targetView.sees(id) ?? false,
                    fireMode: (placement, mode) => {
                      const { ship, uiState } = live.current,
                        conn = connection.current;
                      if (
                        !ship ||
                        !conn?.isActive ||
                        !uiState.seated ||
                        uiState.objectDetails?.placementId !== placement ||
                        !uiState.objectDetails.canChangeMode
                      )
                        return;
                      trigger.cancel();
                      void perform(() =>
                        conn.reducers.setShipFireMode({
                          shipId: ship.id,
                          mountId: placement.slice(
                            (PREFAB_OBJECT_PREFIX + "mount:").length,
                          ),
                          mode,
                          operationId: createOperationId(),
                        }),
                      );
                    },
                    setGroupMode: (placement, group, mode) => {
                      const { bindingsKey, uiState } = live.current;
                      if (
                        !bindingsKey ||
                        uiState.objectDetails?.placementId !== placement ||
                        uiState.objectDetails.fireGroup !== group
                      )
                        return;
                      trigger.cancel();
                      try {
                        saveGroupMode(bindingsKey, group, mode);
                        invalidateBindings((v) => v + 1);
                      } catch {
                        setError("Unable to save firing mode in this browser.");
                      }
                    },
                    assignGroup: (placement, n) => {
                      const { bindingsKey, bindings, uiState } = live.current;
                      if (
                        !bindingsKey ||
                        !validGroup(n) ||
                        uiState.objectDetails?.placementId !== placement ||
                        !uiState.objectDetails.fireGroup
                      )
                        return;
                      trigger.cancel();
                      const mount = placement.slice(
                        (PREFAB_OBJECT_PREFIX + "mount:").length,
                      );
                      try {
                        localStorage.setItem(
                          bindingsKey,
                          JSON.stringify({ ...bindings, [mount]: n }),
                        );
                      } catch {
                        setError("Unable to save fire groups in this browser.");
                        return;
                      }
                      invalidateBindings((v) => v + 1);
                      setWeaponGroup(n);
                    },
                    inspect: () => setObjectMenuAt(undefined),
                    action: (action) => {
                      setObjectMenuAt(undefined);
                      objectCommand(
                        action,
                        live.current.uiState.objectDetails?.placementId,
                      );
                    },
                    close: () => {
                      setObjectMenuAt(undefined);
                      if (
                        servicePanelOpen.current === "furnishing-editor" &&
                        furnishingCancel.current
                      ) {
                        furnishingCancel.current();
                        return;
                      }
                      setSelectedObject(undefined);
                    },
                  },
                  view: () => toggleVesselView("click"),
                  chooseLiftDeck: (liftId, deck) => {
                    const current = connection.current;
                    if (current)
                      void perform(() =>
                        current.reducers.callStationLift({ liftId, deck }),
                      );
                  },
                  chooseHangar: (shipId) =>
                    void perform(() =>
                      connection.current!.reducers.chooseHangar({ shipId }),
                    ),
                  letIntoHangar: (shipId, characterId, allowed) =>
                    void perform(() =>
                      connection.current!.reducers.letIntoHangar({
                        ...{ shipId, characterId, allowed },
                      }),
                    ),
                  useLockReader: (target, action, input) => {
                    const current = connection.current;
                    if (current)
                      void perform(() =>
                        current.reducers.useLockReader({
                          target,
                          action,
                          input,
                        }),
                      );
                  },
                  operateLock: (target, action) => {
                    const current = connection.current;
                    if (action === "Open storage" && live.current.actor)
                      handsBusy.reachIn({
                        x: live.current.actor.localX,
                        y: live.current.actor.localY,
                      });
                    if (current)
                      void perform(() =>
                        current.reducers
                          .operateLock({
                            target,
                            action,
                            expectedRevision:
                              [...current.db.ownInventoryState.iter()][0]
                                ?.revision ?? 0n,
                            operationId: createOperationId(),
                          })
                          .then(() =>
                            action === "Open storage"
                              ? untilOpen(target)
                              : undefined,
                          ),
                      );
                  },
                  setStationLock: ({ kind, id }, shut) => {
                    const current = connection.current;
                    if (current)
                      void perform(() =>
                        kind === "door"
                          ? current.reducers.lockStationDoor({
                              doorId: id,
                              locked: shut,
                            })
                          : current.reducers.closeStationGate({
                              gateId: id,
                              closed: shut,
                            }),
                      );
                  },
                  enter: (name) =>
                    void perform(() =>
                      connection.current!.reducers.enterLab({ name }),
                    ),
                  rename: (name) => {
                    const current = live.current.ship;
                    if (!current || !("revision" in current))
                      setError("Only the owner names a ship.");
                    else
                      void perform(() =>
                        connection.current!.reducers.renameShip({
                          shipId: current.id,
                          name,
                          expectedRevision: current.revision,
                          operationId:
                            crypto.randomUUID?.() ??
                            `edit-${Date.now()}-${Array.from(crypto.getRandomValues(new Uint32Array(2))).join("-")}`,
                        }),
                      );
                  },
                  motion(reduced) {
                    setReducedMotion(reduced);
                    saveLessMotion(reduced);
                  },
                  flash(reduced) {
                    setFlashChoice(reduced);
                    writeReducedFlash(reduced);
                  },
                  effectAmount(amount) {
                    setEffectAmount(amount);
                    writeEffectAmount(amount);
                  },
                  windowLooks(on) {
                    setWindowColours(on);
                    writeWindowColours(on);
                  },
                  floorDirections: (on) => {
                    setFloorDirections(on);
                    saveFloorDirections(on);
                  },
                  chatter: (on) => {
                    setChatter(on);
                    writeStationChatter(on);
                  },
                  ideas: (on) => {
                    setIdeas(on);
                    writeIdeas(on);
                  },
                  camera: () => view.current?.resetCamera(),
                  diagnostics: (enabled) =>
                    view.current?.getDiagnostics(enabled),
                  frameReport: {
                    label: frames.label,
                    jumpLabel: frames.jumpLabel,
                    start(travel) {
                      const conn = connection.current;
                      return (
                        !!conn &&
                        frames.start(
                          scene,
                          conn,
                          () =>
                            connection.current === conn &&
                            conn.isActive &&
                            !!live.current.uiState.isAdmin,
                          travel,
                        )
                      );
                    },
                  },
                  frameCapture: {
                    start: () => {
                      const conn = connection.current;
                      view.current?.frameCapture.start(
                        conn ? frames.observe(conn) : undefined,
                      );
                    },
                    remainingMs: () =>
                      view.current?.frameCapture.remainingMs() ?? 0,
                    json: () => view.current?.frameCapture.json(),
                    download: () => view.current?.frameCapture.download(),
                  },
                  diagnosticsToggle: (key) =>
                    view.current?.toggleDebugFeature(key),
                  diagnosticsReset: () => view.current?.resetDebugFeatures(),
                  diagnosticsQuality: (patch) =>
                    view.current?.setRenderQuality(patch),
                  focusDestination: (id) => view.current?.focusBody(id),
                  crew: saveAppearance,
                  sound: gameAudio.play,
                  audio: (patch) => {
                    gameAudio.set(patch);
                    refresh((v) => v + 1);
                  },
                  graphics: (patch) => {
                    view.current?.setGraphicsSettings(patch);
                    refresh((v) => v + 1);
                  },
                  readAntialiasing: () => view.current?.getAntialiasing(),
                  readRenderBackend: () => view.current?.getRenderBackend(),
                  renderBackend: (value) => {
                    view.current?.setRenderBackend(value);
                    refresh((v) => v + 1);
                  },
                  applyRenderBackend: () => {
                    const url = new URL(window.location.href);
                    url.searchParams.delete("rendererFallback");
                    window.location.assign(url);
                  },
                  antialiasing: (patch) => {
                    view.current?.setAntialiasing(patch);
                    refresh((v) => v + 1);
                  },
                  localLightLimit: (limit) => {
                    view.current?.setLocalLightLimit(limit);
                    refresh((v) => v + 1);
                  },
                  readQuality: () => view.current?.qualityControls(),
                  qualityHint: () => view.current?.qualityHint(),
                  markerBasis: () => view.current?.markerBasis(),
                  hatchGuidance: () => view.current?.hatchGuidance() ?? [],
                  salvageGuidance: () => view.current?.salvageGuidance() ?? [],
                  pickups: {
                    enabled: () => !!pickupContext(),
                    get selected() {
                      return pickups.selected;
                    },
                    get running() {
                      return pickups.running;
                    },
                    get message() {
                      return pickups.message;
                    },
                    points: (box, selected) =>
                      view.current?.pickupPoints(box, selected) ?? [],
                    select: (keys) => {
                      if (pickups.running) return;
                      if (keys.length === 1) selectTarget(keys[0]!);
                      pickups.select(keys);
                    },
                    order: orderPickups,
                    cancel: () => pickups.cancel(pickupContext()),
                  },
                  docking: {
                    ...dockingActions(),
                    keepGuns: (on) =>
                      dockingCommands.send((c) => setKeepsGuns(c, on)),
                    read: () => {
                      if (!connection.current) return;
                      const { seated, tactical } = live.current.uiState;
                      return jumpDriveHud(
                        connection.current.db,
                        seated,
                        dockingCommands.request,
                        tactical && autopilot.waypoint?.scope === tactical.scope
                          ? autopilot.waypoint
                          : undefined,
                      );
                    },
                  },
                  target: {
                    read: readTarget,
                    readings: () => {
                      const conn = connection.current,
                        key = contactKeyNow.current,
                        from = observerNow();
                      return conn && key && from
                        ? targetReadings(
                            conn,
                            key,
                            from,
                            live.current.systemPlaces,
                            lastTarget.current?.key === key
                              ? lastTarget.current.approach
                              : undefined,
                            insideStation(conn.db, from.shipId),
                          )
                        : [];
                    },
                    choose: chooseTarget,
                    select: selectTarget,
                    step: stepToTarget,
                    contacts: () => {
                      const conn = connection.current,
                        now = performance.now(),
                        last = lastContacts.current;
                      // Asked each frame while the list is open.
                      if (last && now - last.at < 250) return last.contacts;
                      const from = observerNow(),
                        contacts =
                          conn && from
                            ? commsContacts(conn.db, from, berthNow())
                            : [];
                      lastContacts.current = { at: now, contacts };
                      return contacts;
                    },
                    hint: () => {
                      const conn = connection.current,
                        now = performance.now(),
                        last = lastHint.current;
                      if (!conn || !live.current.uiState.seated)
                        return undefined;
                      if (
                        last &&
                        last.selected === contactKeyNow.current &&
                        now - last.at < 200
                      )
                        return last.hint;
                      const hint = targetNear(
                        conn.db,
                        contactKeyNow.current,
                        berthNow(),
                      );
                      lastHint.current = {
                        at: now,
                        selected: contactKeyNow.current,
                        hint,
                      };
                      return hint;
                    },
                    docking: dockingActions(),
                    whole: wholeTarget,
                  },
                  bodyCompass: (space) => view.current?.bodyCompass(space),
                  groundItems: () => view.current?.groundItemLabels() ?? [],
                  noticed: () => view.current?.noticed(),
                  quests: () =>
                    withGoal(
                      quests.followed(questWayRef.current.deck?.distance),
                      goal.current,
                    ),
                  workMarks: () => {
                    const marks = quests.marks();
                    return marks.size
                      ? (view.current?.heads(marks.keys()) ?? []).map(
                          (head) => ({ ...head, ready: marks.get(head.id)! }),
                        )
                      : [];
                  },
                  readStationAttack: (id) => {
                    void connection.current?.reducers
                      .readStationAttack({ id })
                      .catch((error) => setError(String(error)));
                  },
                  questNotice: () => quests.notice(),
                  questTracker: quests.tracker,
                  openLead: (id) => {
                    questLogAt.current = { tab: "leads", id };
                    openServicePanel("quests");
                  },
                  berth: berthNow,
                  questGuide: () => {
                    if (loadingRef.current) return;
                    const chosen = chosenLeadRef.current,
                      at = chosen ?? questWayRef.current.deck,
                      { localX, localY } = sceneState.current;
                    // On another deck the way on the floor leads to the stairs.
                    if (
                      !at ||
                      (at.deck !== undefined &&
                        at.deck !== stationSpot.current?.deck)
                    )
                      return;
                    const distance =
                      at.distance ?? Math.hypot(at.x - localX, at.y - localY);
                    // Here its own prompt says what to do, and the mark would stand on the person.
                    if (distance < 1.5) return;
                    const point = shownFrom(
                      (x, y) => view.current?.projectDeckPoint(x, y, at.deck),
                      { x: localX, y: localY },
                      at,
                    );
                    return (
                      point && {
                        ...point,
                        label: at.label,
                        waypoint: at.waypoint,
                        chosen: !!chosen,
                        distance,
                        sign: at.room
                          ? view.current?.doorSign(at.room, at.x, at.y)
                          : undefined,
                        bodies: [
                          { x: localX, y: localY },
                          ...(at.label === "Talk" ? [at] : []),
                        ].flatMap(
                          (p) =>
                            bodyOnScreen((h) =>
                              view.current?.projectDeckPoint(
                                p.x,
                                p.y,
                                at.deck,
                                h,
                              ),
                            ) ?? [],
                        ),
                      }
                    );
                  },
                  chat: {
                    actor: () => live.current.actor?.id,
                    read: () => inbox.read(connection.current),
                    invite: (line) => openServicePanel("ship-rights/" + line),
                    head: (id) =>
                      view.current?.chatHead(id, id === live.current.actor?.id),
                    release: () => {
                      playerControls.releaseForText();
                      heldKeys.current.clear();
                      trigger.cancel();
                      combatInputRef.current?.cancel();
                    },
                    send: async (args) => {
                      const c = connection.current;
                      if (!c?.isActive) throw Error("Disconnected");
                      await c.reducers.sendChat(args);
                    },
                  },
                  speech: () => {
                    const speech = view.current?.speech() ?? [];
                    const heard =
                      speech.length &&
                      connection.current?.db.ownHearing.iter().next().value;
                    return [
                      ...speech.map((line) =>
                        heard &&
                        line.id === heard.npcId &&
                        line.text === heard.text
                          ? {
                              ...line,
                              historyKey: `heard:${heard.talk}:${heard.line}`,
                            }
                          : line,
                      ),
                      ...scenePlayer.speechBubbles((x, y, deck) =>
                        view.current?.projectStationPoint(x, y, deck),
                      ),
                    ];
                  },
                  faces: () => view.current?.faces() ?? [],
                  warning: () =>
                    connection.current
                      ? (reactionWarning(connection.current.db) ??
                        evacuationWarning(
                          connection.current.db,
                          stationSpot.current &&
                            hostedStation(stationSpot.current.station),
                          stationSpot.current,
                        ))
                      : undefined,
                  scene: () => scenePlayer.overlay(),
                  talk: {
                    read: () => scenePlayer.talkView() ?? talk.read(),
                    choose: (n) => {
                      if (!scenePlayer.active()) talk.choose(n);
                    },
                    leave: () => {
                      if (scenePlayer.active()) scenePlayer.skip();
                      else talk.leave();
                    },
                    portrait: (...args) =>
                      scenePlayer.talkView()
                        ? scenePlayer.portrait(...args)
                        : talk.portrait(...args),
                  },
                  inventory: {
                    openOperation: (section, id) =>
                      openServicePanel("inventory-operations", { section, id }),
                    setSuitGear: (itemId, slot, value) =>
                      void perform(async () => {
                        const current = connection.current!;
                        const equipped = [
                          ...current.db.ownInventoryItems.iter(),
                        ].some(
                          (i) => i.id === itemId && i.equipmentSlot === slot,
                        );
                        const actorId = activeCharacter(current.db)?.id;
                        const suit = [...current.db.ownEvaSuit.iter()].find(
                          (s) => s.characterId === actorId,
                        );
                        if (!equipped || !suit)
                          throw Error("Equipment changed. Select it again.");
                        if (slot === "helmet") {
                          if (suit.helmetSealed === value) return;
                          // The server refuses to open it without air.
                          await current.reducers.evaSetHelmetSeal({
                            sealed: value,
                            expectedRevision: suit.revision,
                            operationId: createOperationId(),
                          });
                        } else if (suit.maglockRequested !== value)
                          await current.reducers.evaToggleMaglock({});
                      }),
                    openSupply: (id) =>
                      openServicePanel("inventory-operations", id),
                    useSupply: (itemId) => {
                      // A second press neither restarts nor cancels the use.
                      if (live.current.uiState.inventory?.medkit?.use) return;
                      // A trigger still held down would stop it at once.
                      combatInputRef.current?.cancel();
                      void perform(() =>
                        connection.current!.reducers.useInventoryItem({
                          itemId,
                          targetItemId: "",
                          ...inventoryCommand(),
                        }),
                      );
                    },
                    refuelShip: (containerId, litres) =>
                      void perform(() =>
                        runRefuelShipFromCanister(
                          connection.current!,
                          containerId,
                          litres,
                        ),
                      ),
                    claimKit: () =>
                      void perform(() =>
                        connection.current!.reducers.claimStarterKit({}),
                      ),
                    claimArmory: () =>
                      void perform(() =>
                        connection.current!.reducers.claimCharacterArmory(
                          inventoryCommand(),
                        ),
                      ),
                    setRepairBayPace: ({ deviceId, revision }, pace) =>
                      void perform(() =>
                        connection.current!.reducers.setRepairBayPace({
                          deviceId,
                          pace,
                          expectedRevision: revision,
                        }),
                      ),
                    transferRepairStock: (input) =>
                      void perform(() =>
                        connection.current!.reducers.transferRepairStock({
                          ...input,
                          operationId: createOperationId(),
                        }),
                      ),
                    moveItem: (input) =>
                      void perform(() =>
                        usesScopedCargo(
                          readCargo(connection.current!),
                          input.itemId,
                          input.containerId,
                        )
                          ? moveScopedCargo(
                              connection.current!,
                              input.itemId,
                              input.containerId,
                              input,
                            )
                          : connection.current!.reducers.moveInventoryItem({
                              ...input,
                              ...inventoryCommand(),
                            }),
                      ),
                    transferItem: (itemId, containerId) =>
                      void perform(() =>
                        usesScopedCargo(
                          readCargo(connection.current!),
                          itemId,
                          containerId,
                        )
                          ? moveScopedCargo(
                              connection.current!,
                              itemId,
                              containerId,
                            )
                          : connection.current!.reducers.transferInventoryItem({
                              itemId,
                              containerId,
                              ...inventoryCommand(),
                            }),
                      ),
                    storeAll: (containerId, destinationId) =>
                      void perform(() =>
                        usesScopedContainers(
                          readCargo(connection.current!),
                          containerId,
                          destinationId,
                        )
                          ? moveCargoBatch(
                              connection.current!,
                              containerId,
                              destinationId,
                            )
                          : connection.current!.reducers.storeAllInventoryItems(
                              {
                                containerId,
                                destinationId,
                                ...inventoryCommand(),
                              },
                            ),
                      ),
                    takeAll: (containerId) =>
                      void perform(() =>
                        usesScopedContainers(
                          readCargo(connection.current!),
                          containerId,
                        )
                          ? moveCargoBatch(connection.current!, containerId, "")
                          : connection.current!.reducers.takeAllInventoryItems({
                              containerId,
                              ...inventoryCommand(),
                            }),
                      ),
                    useCanister: (containerId, id) =>
                      void perform(() =>
                        runStorageShortcut(connection.current!, containerId, {
                          id,
                        }),
                      ),
                    swapOutfit: (containerId) =>
                      void perform(() =>
                        connection.current!.reducers.exchangeSuitLocker({
                          ...planOutfitSwap(
                            readCargo(connection.current!),
                            containerId,
                          ),
                          operationId: createOperationId(),
                        }),
                      ),
                    dropItem: (itemId) =>
                      void perform(() =>
                        connection.current!.reducers.dropInventoryItem({
                          itemId,
                          ...inventoryCommand(),
                        }),
                      ),
                    liftItem: (itemId) =>
                      void perform(() =>
                        connection.current!.reducers.liftLoad({
                          kind: "item",
                          id: itemId,
                        }),
                      ),
                    fitSilencer: (gunId, silencerId = "") =>
                      void perform(() =>
                        connection.current!.reducers.fitGunSilencer({
                          gunId,
                          silencerId,
                          ...inventoryCommand(),
                        }),
                      ),
                    fieldBench: learned("field-bench")
                      ? (productId) => void workAtFieldBench(productId)
                      : undefined,
                    takeApart: learned("strip-it")
                      ? {
                          choose: learned("strip-it+"),
                          run: (itemId, keep) =>
                            void perform(() => {
                              const conn = connection.current!,
                                actorId = live.current.actor?.id;
                              return soundOnSuccess(
                                gameAudio,
                                "strip-it",
                                () =>
                                  conn.reducers.takeApartInventoryItem({
                                    itemId,
                                    keep,
                                    ...inventoryCommand(),
                                  }),
                                () =>
                                  connection.current === conn &&
                                  conn.isActive &&
                                  !!actorId &&
                                  live.current.actor?.id === actorId &&
                                  !!live.current.actor.connected,
                              );
                            }),
                        }
                      : undefined,
                    useOrdinaryStock: (itemId, fromGrade, grade) =>
                      void perform(() =>
                        connection.current!.reducers.useOrdinaryStock({
                          itemId,
                          fromGrade,
                          grade,
                          ...inventoryCommand(),
                        }),
                      ),
                    destroyItem: (itemId) =>
                      void perform(() =>
                        connection.current!.reducers.destroyInventoryItem({
                          itemId,
                          ...inventoryCommand(),
                        }),
                      ),
                    equipItem: (itemId) =>
                      void perform(async () => {
                        const current = connection.current!;
                        const cargo = planCargoEquip(
                          readCargo(current),
                          itemId,
                        );
                        const command = inventoryCommand();
                        if (cargo) {
                          if (
                            cargo.expectedCharacterRevision !==
                            command.expectedRevision
                          )
                            throw Error(
                              "Inventory changed. Choose your gear again.",
                            );
                          await current.reducers.equipScopedCargoItem({
                            ...cargo,
                            operationId: command.operationId,
                          });
                        } else {
                          await current.reducers.equipInventoryItem({
                            itemId,
                            ...command,
                          });
                        }
                      }),
                    assignHotbar: (slot, itemId) =>
                      void perform(() =>
                        connection.current!.reducers.assignInventoryHotbar({
                          slot,
                          itemId,
                          ...inventoryCommand(),
                        }),
                      ),
                    activateHotbar: (slot) =>
                      void perform(() =>
                        connection.current!.reducers.activateInventoryHotbar({
                          slot,
                          ...inventoryCommand(),
                        }),
                      ),
                  },
                  dismiss: () => setError(""),
                  retry: () => location.reload(),
                },
              );
              if (lifecycle.attachGui(nextGui)) gui.current = nextGui;
            },
            onPreviewError: (text) => {
              if (!lifecycle.disposed) setError(text);
            },
            blocksCameraInput: () =>
              entryBlocked.current ||
              loadingRef.current ||
              (gui.current?.pointerBlocked() ?? false),
            isPresentationSuspended: () =>
              pausedRef.current ||
              (entryBlocked.current && !enteringRef.current),
            isCoverShown: () => coverShownRef.current,
            blocksObjectSelection: () =>
              entryBlocked.current ||
              loadingRef.current ||
              (live.current.combatEnabled && !live.current.uiState.seated) ||
              !!servicePanelOpen.current,
            offersAction,
            onObjectSelected: (id, menu) => {
              if (lifecycle.disposed) return;
              // Empty space lets go of nothing: the window has its own way out.
              if (!id && contactKeyNow.current) return;
              if (id && readTargetId(id) && selectTarget(id)) return;
              if (!menu && id && crateGesture.current?.defer(id)) return;
              const { helmMounts, bindings, uiState } = live.current;
              const selected = helmMounts.find(
                (m) => id === PREFAB_OBJECT_PREFIX + "mount:" + m.mount,
              );
              if (selected && uiState.seated && !menu) {
                trigger.cancel();
                setWeaponGroup(assignedGroup(selected, bindings));
              }
              // Everything it offers stands beside it as soon as it is selected.
              setObjectMenuAt(undefined);
              if (menu) {
                setSelectedObject(id);
                return;
              }
              if (id?.startsWith("cargo:")) {
                // A render hit is only a request. Resolve the placement against
                // the current actor's reachable roots, never a manifest row.
                objectCommand("open-storage", id);
                return;
              }
              if (id?.startsWith("ground:")) {
                objectCommand("pickup", id);
                return;
              }
              if (id) {
                const thing = tipsOnce()?.object(id),
                  primary = thing?.offers.find((o) => !o.clickOnly);
                if (
                  primary?.run.kind === "panel" &&
                  readScreenPanel(primary.run.panel) &&
                  !primary.blocked &&
                  !primary.refusal &&
                  primary.distanceM <= primary.reachM
                ) {
                  setSelectedObject(undefined);
                  openServicePanel(primary.run.panel);
                  return;
                }
              }
              setSelectedObject(id);
            },
            onLoadError: (text) => {
              if (!lifecycle.disposed) {
                // The loading screen shows a generic retry; keep the cause diagnosable.
                console.error("Game load failed:", text);
                setLoadFailure(text);
                setModelStatus("Vessel unavailable");
              }
            },
          },
        );
      })
      .then((result) => {
        if (!result) return;
        if (!lifecycle.attachWorld(result)) return;
        view.current = result;
        const requested = requestedVessel.current;
        void result
          .setVessel(requested.input)
          .then((applied) => {
            if (
              !lifecycle.disposed &&
              applied &&
              requestedVessel.current.key === requested.key
            ) {
              installedSceneKey.current = requested.key;
              setLoadedSceneKey(requested.key);
              refresh((v) => v + 1);
            }
          })
          .catch((error) => {
            if (!lifecycle.disposed) setLoadFailure(String(error));
          });
        result.update(sceneState.current);
        refresh((v) => v + 1);
        // Development review only: EVA presentation diagnostics (never simulation state).
        if (import.meta.env.DEV) {
          (globalThis as { __siderealEva?: () => unknown }).__siderealEva =
            () => result.getEva();
          // Remote ships and crew as drawn (ids, published hull, LOD tier).
          (
            globalThis as { __siderealSharedWorld?: () => unknown }
          ).__siderealSharedWorld = () => result.getSharedWorldDiagnostics();
        }
      })
      .catch((e) => {
        if (lifecycle.disposed) return;
        // The entry screen says it, with a button to try again.
        setError(failureText(String(e), downloads.state().failed));
        setLoadFailure(String(e));
        console.error("Renderer initialization failed", e);
      });
    return () => {
      const ownedGui = lifecycle.gui;
      const ownedView = lifecycle.world;
      abort.abort();
      stuckNotice?.dispose();
      lifecycle.dispose();
      if (gui.current === ownedGui) gui.current = null;
      if (view.current === ownedView) view.current = null;
      installedSceneKey.current = undefined;
    };
  }, [worldKey, worldStarted]);
  useEffect(() => {
    if (!uiState.seated && !combatEnabled) setVesselBuilt(vesselOutdated);
  }, [vesselOutdated, uiState.seated, combatEnabled]);
  useLayoutEffect(() => {
    const renderer = view.current;
    if (!renderer) return;
    const requested = requestedVessel.current;
    let cancelled = false;
    setLoadFailure(undefined);
    void renderer
      .setVessel(requested.input)
      .then((applied) => {
        if (
          !cancelled &&
          applied &&
          requestedVessel.current.key === requested.key
        ) {
          installedSceneKey.current = requested.key;
          setLoadedSceneKey(requested.key);
          refresh((v) => v + 1);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadFailure(String(error));
          setError(String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sceneKey]);
  // After the vessel itself has changed: the one just left may be the one to keep.
  // Keep the player's own ship in its own owner-only slot so station hatches never evict it.
  const ownShipId = ownShip?.own.ownerShipId;
  const hatchAhead =
    boarding?.ahead &&
    (!ownShipId || boarding.ahead.input?.construction?.instanceId !== ownShipId)
      ? boarding.ahead
      : undefined;
  const boardingKey = `${hatchAhead ? boarding?.key : ""}|${ownShip?.key ?? ""}`;
  useEffect(() => {
    if (!worldReady) return;
    if (!hatchAhead && !ownShip) {
      view.current?.prepareVessel(undefined);
      return;
    }
    view.current?.prepareVessel({
      ...(hatchAhead ?? {}),
      own: ownShip?.own,
    });
  }, [boardingKey, worldReady, loadedSceneKey]);
  // Aboard somebody else's ship another room has been seen (#493).
  useEffect(() => {
    if (acceptedInterior && installedSceneKey.current === sceneKey)
      void view.current
        ?.showRooms(requestedVessel.current.input)
        .catch((e) => console.error("The room could not be shown", e));
  }, [constructionInstance?.documentJson, loadedSceneKey, acceptedInterior]);
  // Child placement effects restore/recreate their transient ghost from this revision.
  // Commit the retained world's accepted baseline before those passive effects run.
  useLayoutEffect(() => {
    if (
      acceptedInterior &&
      installedSceneKey.current === sceneKey &&
      constructionInstance
    )
      view.current?.updateFurnishings({
        instanceId: constructionInstance.id,
        revision: constructionInstance.furnishingRevision ?? 0n,
        json: constructionInstance.furnishingsJson ?? "{}",
      });
  }, [
    constructionInstance?.id,
    constructionInstance?.furnishingsJson,
    constructionInstance?.furnishingRevision,
  ]);
  const inPractice = builder.practice();
  useLayoutEffect(() => {
    movementSync.enterEffect();
    try {
      if (paused) {
        movementSyncCaptured.current = true;
        movementSync.suspend();
        return;
      }
      const gap = frames.gap;
      const sceneStart = gap ? performance.now() : 0;
      const salvagePiles =
        ready && c && actor?.connected
          ? pilesForScene(
              c.db,
              evaShipPose,
              salvageBeams,
              (mount) =>
                evaModelOfDocument(
                  constructionInstance?.documentJson,
                )?.entries.find(({ id }) => "line:" + id === mount)?.hatch,
            )
          : [];
      const pilesHere = [
        ...salvagePiles,
        ...(ready && c && actor?.connected && !evaBody && actor.shipId
          ? salvageOnDeck(c.db, actor.shipId, deckHere).map((p) => ({
              id: p.id,
              x: p.x,
              y: p.y,
              theme: p.theme || "federation",
              debris: p.debris || "",
              local: true,
              ...(p.pullPath && minedFind(p)),
            }))
          : []),
      ];
      const tractor =
        ready && c && actor?.connected
          ? tractorForScene(
              c.db,
              pilesHere,
              evaShipPose,
              salvageBeams,
              (id) => selectedObject === PREFAB_OBJECT_PREFIX + "mount:" + id,
            )
          : undefined;
      const salvageDrones =
        ready && c && actor?.connected
          ? salvageDronesForScene(c.db, evaShipPose, salvageBays)
          : [];
      const deliverInterior =
        acceptedInterior && installedSceneKey.current === sceneKey;
      const walkSpeeds = braced
        ? undefined
        : deliverInterior && stationHere
          ? deckWalkSpeeds(true, false)
          : deliverInterior && c && (ownedVesselId || passengerVisit)
            ? deckWalkSpeeds(
                [...c.db.ownShipGravity.iter()].find(
                  (row) => row.shipId === actor?.shipId,
                )?.effective,
                evaSuitRow?.maglockActive,
              )
            : undefined;
      paceNow.current = walkSpeeds?.walk;
      // Bodies in view that are using a medkit, own included.
      const medkitUses =
        ready && c && actor?.connected
          ? [...c.db.visibleMedkitUse.iter()].map(
              ({ characterId, definitionId, startedMicros, finishMicros }) => ({
                characterId,
                definitionId,
                startedMicros,
                finishMicros,
                startedAt: serverMicrosToLocalMs(startedMicros),
              }),
            )
          : [];
      const medkitUsers = new Map(
        medkitUses.map((use) => [use.characterId, use.definitionId]),
      );
      sceneState.current = {
        scriptedScene: () => {
          const r = scenePlayer.renderState();
          if (r) gui.current?.invalidate();
          return r;
        },
        weaponAudio: worldSound.weaponEvent,
        surfaceDamage: damageRows.current,
        serverNowMs,
        paneAudio: worldSound.paneMoment,
        stationAudio: (moment) => {
          keepStationTime(moment.now);
          worldSound.stationMoment(moment);
        },
        areaAudio: worldSound.areaMoment,
        factoryAudio: worldSound.factoryMoment,
        bayAudio: worldSound.bayMoment,
        starAudio: worldSound.starMoment,
        shipSystems:
          deliverInterior &&
          c &&
          ready &&
          ship &&
          constructionInstance?.id === ship.id &&
          constructionInstance.revision !== undefined
            ? {
                shipId: ship.id,
                revision: constructionInstance.revision,
                dark: !!c.db.ownShipRunningDark.shipId.find(ship.id)?.dark,
                losingAir: troubles.some((t) => t.losingAir),
                pressureWarnings: [
                  ...fireScene
                    .filter((f) => f.kind === "fire" && f.shipId === ship.id)
                    .map((f) => f.roomId),
                  ...pressureWarnings(
                    ship.id,
                    c.db.ownShipAtmosphere.iter(),
                    evaModelOfDocument(constructionInstance.documentJson)
                      ?.entries ?? [],
                    {
                      ...logicDoors,
                      intoStation: hatchesIntoStation(c.db, ship.id),
                    },
                  ),
                ],
                power: shipPower && {
                  corePowered: shipPower.corePowered,
                  brownout: shipPower.brownout,
                  generationW: shipPower.generationW,
                  energyJ: shipPower.energyJ,
                },
                lights,
                reactors: shipStores?.reactors,
                stores: shipFuelGauges(
                  shipStores?.stores,
                  shipStores?.instruments,
                ),
                instruments: shipStores?.instruments,
                shields: actor?.shipId === ship.id ? shieldRows : undefined,
                resting: restingParts(
                  ship.id,
                  c.db.ownShipSwitches.iter(),
                  shipPower,
                ),
                weapons: weaponRows,
                damage: currentShipDamage?.map(
                  ({ id, objectId, hp, maxHp, revision }) => ({
                    id,
                    objectId,
                    hp,
                    maxHp,
                    revision,
                  }),
                ),
              }
            : undefined,
        interiorScope:
          deliverInterior && c
            ? interiorScopeFor({
                rows: c.db.ownInteriorVisibility.iter(),
                characterId: actor?.id,
                visit: constructionVisit,
                ownedVesselId,
                guest: !!passengerVisit,
              })
            : undefined,
        furnishings:
          deliverInterior && constructionInstance
            ? {
                instanceId: constructionInstance.id,
                revision: constructionInstance.furnishingRevision ?? 0n,
                json: constructionInstance.furnishingsJson ?? "{}",
              }
            : undefined,
        selectedObject: deliverInterior ? selectedObject : undefined,
        shipCargoContainers:
          deliverInterior && ready && c && constructionVisit
            ? shipCargoRows(
                c,
                constructionVisit.instanceId,
                constructionVisit.deckId,
              ).filter((crate) => !cratesInBeams(c.db).has(crate.id))
            : [],
        groundItems:
          deliverInterior && ready && c && stationVisit
            ? [...c.db.visibleGroundItems.iter()].filter(
                (item) => item.instanceId === stationVisit.stationId,
              )
            : deliverInterior && ready && c
              ? groundItemsForScene(
                  [...c.db.visibleGroundItems.iter()],
                  constructionScene,
                )
              : [],
        heldCharge:
          combat?.weaponDefinitionId === EXTINGUISHER
            ? { amount: combat.energy }
            : undefined,
        combat: {
          drawn: combatEnabled,
          active: combatEnabled && localStanceActive,
          aiming: !!combat?.aimActive,
          presentation: "scoped",
          angle:
            evaView && evaShipPose
              ? localAimAngle(combat?.aimAngle ?? 0, evaShipPose.heading)
              : (combat?.aimAngle ?? 0),
          range: combat?.rangeMeters ?? 60,
          itemId: combat?.weaponItemId,
          shotSequence:
            combat?.weaponDefinitionId === EXTINGUISHER
              ? 0n
              : combat?.shotSequence,
          empty: !!combat?.weaponItemId && combat.energy < combat.shotCost,
          impact: combatImpact
            ? {
                shotSequence: combatImpact.shotSequence,
                x: combatImpact.x,
                y: combatImpact.y,
                kind: combatImpact.kind,
              }
            : undefined,
        },
        constructionDeckId: deliverInterior
          ? stationVisit
            ? visitDeckId(stationVisit)
            : constructionVisit?.deckId
          : undefined,
        constructionSupportElevation: !deliverInterior
          ? undefined
          : (stationVisit?.z ??
            (constructionInstance
              ? constructionVisit?.standingElevationM
              : undefined)),
        stations: stationRows.map((row) => ({
          ...row,
          id: row.stationId,
          factionId: row.paint ?? row.factionId,
        })),
        captains:
          c && stationVisit ? [...c.db.visibleCaptains.iter()] : undefined,
        shopStock: c && stationVisit ? shopStock(c) : undefined,
        shopPurchase: shopPurchase.current,
        rackSlots:
          c && deliverInterior ? [...c.db.visibleRackSlots.iter()] : undefined,
        // Keep the destination and lift guidance even when the floor is clear.
        stationGuide: floorDirections ? stationWayLit : undefined,
        stationBerths: deliverInterior ? berthsHere : undefined,
        stationSupplies:
          c && deliverInterior && stationHere
            ? stationSuppliesNow(
                c.db.visibleStationDeliveries.iter(),
                Date.now(),
              )
            : undefined,
        berthHeading:
          heldBerth &&
          c?.db.visibleStations.stationId.find(heldBerth.stationId)?.heading,
        stationWays: deliverInterior ? stationWays?.scene : undefined,
        constructionDoors:
          deliverInterior && c && constructionVisit
            ? buildConstructionDoors(
                c.db.ownConstructionDoors.iter(),
                c.db.ownConstructionNativePressure.iter(),
                c.db.ownNativeAirlocks.iter(),
                constructionVisit.instanceId,
                constructionVisit.deckId,
              )
            : [],
        objectLights: !deliverInterior
          ? []
          : constructionScene.active
            ? interactions
                .filter((row) => row.kind === "light")
                .map((row) => ({
                  placementId: row.placementId,
                  enabled: row.enabled,
                }))
            : LAB_INTERACTIONS.filter((row) => row.kind === "light").map(
                ({ placementId }) => ({
                  placementId,
                  enabled:
                    interactions.find((row) => row.placementId === placementId)
                      ?.enabled ?? false,
                }),
              ),
        ...medkitInHand(
          rescued
            ? equipmentAppearance(rescueLook(inventory.items), {
                ...wornLook,
                visorOpen: false,
              })
            : inventoryAppearance(inventory, wornLook),
          actor && medkitUsers.get(actor.id),
        ),
        // Keep the same world clock while walking on a moving deck. The
        // passenger projection names the identical motion bucket serverTick.
        flightStamp:
          !staticConstruction && ship && routeScope && !evaBody && !stationHere
            ? {
                scope: routeScope,
                tick: "tick" in ship ? ship.tick : ship.serverTick,
              }
            : undefined,
        omega: staticConstruction ? 0 : ship?.omega,
        vx: staticConstruction ? 0 : (ship?.vx ?? 0),
        vy: staticConstruction ? 0 : (ship?.vy ?? 0),
        mountShipId: ship?.id,
        shipName: ship?.name,
        pilotMounts:
          seated && !weapons.active.blocked
            ? weapons.active.enabled
            : undefined,
        missiles: ready && c ? [...c.db.visibleMissiles.iter()] : [],
        ordnanceImpacts:
          ready && c ? [...c.db.visibleOrdnanceImpacts.iter()] : [],
        loadedTubes: ready && c ? [...c.db.visibleShipTubes.iter()] : [],
        shieldImpacts: ready && c ? [...c.db.visibleShieldImpacts.iter()] : [],
        shieldHazards,
        shieldUp: !!shieldRows?.some((r) => r.powered && r.chargeHp > 0),
        shipLightning:
          ready && c ? shipLightning(c.db.visibleShipLightning.iter()) : [],
        sensorPings: pingView.read(
          ready && c ? c.db.visibleSensorPings.iter() : [],
          sharedAdmission?.systemId,
        ),
        hostileShips:
          ready && c ? hostileContacts(c.db.ownScannerContacts) : undefined,
        repairBays:
          ready && c
            ? [
                ...c.db.ownRepairBays.iter(),
                ...queueRepairBays(
                  [...c.db.ownShipBuildQueue.iter()],
                  performance.now(),
                  BigInt(Date.now()) * 1000n,
                ),
              ]
            : [],
        mountAudio: worldSound.mountAudio,
        mountCharges: ready && c ? [...c.db.visibleShipRailCharges.iter()] : [],
        mountEvents:
          ready && c
            ? mountShots(c.db).map((event) =>
                event.componentId || event.shipId !== ship?.id
                  ? event
                  : {
                      ...event,
                      componentId: helmMounts.find(
                        (m) => m.mount === event.mountId,
                      )?.component,
                    },
              )
            : [],
        engineRedline:
          !!uiState.shipHud?.afterburner?.active ||
          (!!cruiseRelation &&
            (!!transit || cruise.active || autopilot.stage === "Cruising")),
        flightActuators:
          ready && c && ship && authoredFlight.admitted
            ? [...c.db.ownAuthoredFlightActuators.iter()].filter(
                (a) => a.shipId === ship.id,
              )
            : [],
        heading: staticConstruction ? 0 : (ship?.heading ?? 0),
        x: staticConstruction ? 0 : (ship?.x ?? 0),
        y: staticConstruction ? 0 : (ship?.y ?? 0),
        localX: evaView?.localX ?? actor?.localX ?? 0,
        localY: evaView?.localY ?? actor?.localY ?? PILOT_LAYOUT.station.y,
        interior: (interior || !!stationHere) && deliverInterior,
        // Occupancy views may arrive after ownEvaBody is removed. Preserve actor
        // framing through that gap without delivering any private deck geometry.
        awaitingInterior,
        hatchAnchors:
          c &&
          ready &&
          actor?.connected &&
          evaShipPose &&
          !awaitingInterior &&
          evaBody
            ? [
                ...exteriorHatches({
                  reference: evaShipPose,
                  body: evaBody,
                  rows: logicRows,
                  motions: c.db.visibleShipMotion.iter(),
                  descriptions: [...c.db.visibleShipDescriptions.iter()].filter(
                    ({ shipId }) => !inHangar(c.db, shipId),
                  ),
                }),
                ...stationHatchCues(
                  stationRows,
                  evaBody,
                  evaShipPose,
                  hatches!,
                ),
              ]
            : [],
        eva:
          evaView && evaBody && evaShipPose
            ? {
                ...evaView,
                hull: hullBeside(evaBody, evaShipPose, hullInSight),
              }
            : null,
        airlockCycle: hatches
          ? airlockCycleNow({
              stations: stationRows,
              hatches,
              here: evaBody ? undefined : spotHere,
              body: evaBody,
            })
          : null,
        shipLogic: deliverInterior
          ? {
              ...logicDoors,
              panels: logicPanelLights(logicRows, logicShipId),
            }
          : undefined,
        evaDocking:
          ready && c && actor?.connected && evaShipPose && sharedAdmission
            ? evaDockingForScene(
                evaShipPose,
                sharedAdmission.systemId,
                c.db.visibleShipDockingLinks.iter(),
                c.db.ownShipDockingLinks.iter(),
                c.db.visibleShipMotion.iter(),
                c.db.visibleShipDescriptions.iter(),
              )
            : undefined,
        evaTethers:
          ready && c && actor?.connected
            ? [
                ...(evaShipPose
                  ? evaTethersForScene(
                      evaShipPose,
                      sharedAdmission?.systemId ?? evaBody?.systemId,
                      c.db.visibleEvaTetherLinks.iter(),
                      c.db.ownEvaTetherLinks.iter(),
                      c.db.visibleShipMotion.iter(),
                    )
                  : []),
                ...(evaBody ? beamForScene(c.db) : []),
                ...tractorBeamsForScene(evaShipPose, c.db, Boolean(evaBody)),
                ...shipSalvageBeams(salvagePiles),
              ]
            : [],
        giants: ready && c ? [...c.db.nearbyGiantAsteroids.iter()] : [],
        mining:
          ready && c && actor?.connected
            ? miningForScene({
                ownShip: evaShipPose,
                ownLasers: shipMiningLasers,
                beams: [...(c.db.visibleMiningBeams?.iter() ?? [])],
                ships: [...c.db.visibleShipMotion.iter()],
                veins: [...(c.db.nearbyFieldRockVeins?.iter() ?? [])],
                shapes: [...(c.db.nearbyRockShapes?.iter() ?? [])],
              })
            : undefined,
        salvagePiles: pilesHere,
        tractor,
        salvageDrones,
        salvageReachM: evaBody
          ? TRACTOR_BEAM_LIMITS.maxRangeM
          : seated
            ? Math.max(
                0,
                ...salvageBeams.map(({ rangeM }) => rangeM),
                ...salvageBays.map(({ rangeM }) => rangeM),
                ...shipMiningLasers.map(({ rangeM }) => rangeM),
              )
            : 0,
        evaBodies:
          ready && c && actor?.connected && evaShipPose
            ? evaBodiesForScene(
                c.db.visibleEvaBodies.iter(),
                actor.id,
                evaShipPose,
                presentationLook,
                hullInSight,
              ).map((mate) => ({
                ...crewWithMedkit(mate, medkitUsers),
                load: loads.get(mate.id),
                work: works.get(mate.id),
              }))
            : [],
        inspect: false,
        grid: false,
        seated: deliverInterior && (seated || !!couch || !!constructionSeat),
        nextView: seated
          ? "helm"
          : airlock || nearbyButton?.airlock || evaBody
            ? "eva"
            : helmHere &&
                actor &&
                station &&
                Math.hypot(
                  actor.localX - station.localX,
                  actor.localY - station.localY,
                ) <= HELM_REACH_M
              ? "helm"
              : undefined,
        ...(() => {
          const seat =
            deliverInterior && (seated || couch || constructionSeat)
              ? stationHere
                ? seatOnStation(
                    stationHere,
                    stationVisit!.z,
                    actor?.localX ?? 0,
                    actor?.localY ?? 0,
                  )
                : prefabSeatPresentation(
                    placementBinding ?? prefabShip,
                    actor?.localX ?? 0,
                    actor?.localY ?? 0,
                  )
              : undefined;
          return {
            seatFacing:
              deliverInterior && (seated || couch || constructionSeat)
                ? (seat?.facing ??
                  (Math.sign((couch ?? constructionSeat)?.localX ?? 0) *
                    Math.PI) /
                    2)
                : 0,
            seatContact: seat,
          };
        })(),
        sprinting: actor?.sprinting ?? false,
        crouched,
        vault: stances.get(actor?.id ?? "")?.vault,
        work: ownWork,
        load: loads.get(actor?.id ?? ""),
        dead: ownVitals?.state === "dead",
        // Station visitors can meet private room rules that no view discloses.
        // Only an owned ship or an admitted passenger visit is predicted.
        walkSpeeds,
        // Other characters on this deck: two server views, never their inventory or health.
        // From space: people behind the open glass of a station near by.
        stationPeople:
          ready && c && actor?.connected && !stationHere && stationRows.length
            ? crewmatesFromViews(
                [...c.db.currentInteriorCrew.iter()].filter(
                  (row) => row.shipId !== actor.shipId,
                ),
                c.db.visibleCrewPresentation.iter(),
                actor.id,
              ).map(({ shipId, ...mate }) => {
                const seat = mate.seated
                  ? seatOnStation(
                      stationRows.find((row) => row.stationId === shipId),
                      mate.elevation,
                      mate.localX,
                      mate.localY,
                    )
                  : undefined;
                return {
                  ...mate,
                  ...stances.get(mate.id),
                  work: works.get(mate.id),
                  load: loads.get(mate.id),
                  kneeling: kneeling.has(mate.id),
                  stationId: shipId,
                  seatFacing: seat?.facing,
                  seatContact: seat,
                };
              })
            : [],
        crewmates:
          deliverInterior && ready && c && actor?.connected
            ? crewmatesFromViews(
                [...c.db.currentInteriorCrew.iter()].filter(
                  (row) => row.shipId === actor.shipId,
                ),
                c.db.visibleCrewPresentation.iter(),
                actor.id,
              ).map((mate) => {
                const mateSeat = mate.seated
                  ? stationHere
                    ? seatOnStation(
                        stationHere,
                        mate.elevation,
                        mate.localX,
                        mate.localY,
                      )
                    : prefabSeatPresentation(
                        placementBinding ?? prefabShip,
                        mate.localX,
                        mate.localY,
                      )
                  : undefined;
                return {
                  ...crewWithMedkit(mate, medkitUsers),
                  ...stances.get(mate.id),
                  work: works.get(mate.id),
                  load: loads.get(mate.id),
                  kneeling: kneeling.has(mate.id),
                  seatFacing: mateSeat?.facing,
                  seatContact: mateSeat,
                };
              })
            : [],
        // Accepted combat actions on this deck (own included) drive the r001 weapon effects.
        selfCharacterId: actor?.id,
        combatActions:
          deliverInterior && ready && c && actor?.connected
            ? combatActionsFromView(actionsInSight(c.db))
            : [],
        drones:
          deliverInterior && ready && c && stationVisit
            ? [...c.db.visibleDrones.iter()]
            : undefined,
        factoryLines: deliverInterior && ready ? factoryLines : undefined,
        ...(deliverInterior &&
          ready &&
          c &&
          stationVisit &&
          stationScreensView(c.db, brokenScreens)),
        pageScreens: pageScreens.state,
        shipScreens:
          deliverInterior && ready && constructionInstance && !stationVisit
            ? shipScreensView({
                owned: constructionInstance.id === ownedVesselId,
                crew: !!c && isCrewHere(c.db),
                powered: !!shipPower?.corePowered,
                screens: c ? [...c.db.ownShipScreens.iter()][0] : undefined,
              })
            : undefined,
        watch:
          deliverInterior && ready && c && stationVisit && actor
            ? stationWatchView(c.db, {
                sprinting: actor.sprinting,
                armed: combatEnabled,
                crouched,
              })
            : undefined,
        arenaBoard:
          c && stationVisit ? [...c.db.arenaBoard.iter()][0] : undefined,
        medkitUses,
        abilityCues: abilityCues.map((cue) =>
          cue.ability === "throw-medkit" || cue.ability === "last-stand"
            ? { ...cue, startedAt: serverMicrosToLocalMs(cue.startedMicros) }
            : cue,
        ),
        placedGear,
        airCaches,
        shipWakes,
        shipCues,
        shipPacts,
        kneeling: !!actor && kneeling.has(actor.id),
        faults: [
          ...(c && ready && actor?.connected && learned("fault-finder")
            ? [...c.db.ownShipComponentDamage.iter()]
                .filter((d) => d.shipId === actor.shipId && d.performance < 1)
                .map((d) => ({
                  id: PREFAB_OBJECT_PREFIX + d.objectId,
                  performance: d.performance,
                }))
            : []),
          ...pushedParts(abilityCues).map((id) => ({
            id: PREFAB_OBJECT_PREFIX + id,
            performance: 1,
            pushed: true as const,
          })),
        ],
        itemEffects,
        arrivals:
          enteredWorld && c && ready && actor?.connected
            ? [...c.db.visibleActiveEffects.iter()]
                .filter(
                  (row) =>
                    row.effect === "arrival" && row.targetId !== actor.id,
                )
                .map((row) => ({
                  id: row.id,
                  targetId: row.targetId,
                  ageMs: Math.max(
                    0,
                    serverSeconds([row.startedMicros]) * 1000 -
                      Number(row.startedMicros) / 1000,
                  ),
                }))
            : undefined,
        vistaId: systemScape ? DEFAULT_SPACE_VISTA : vistaId,
        spaceRegion: activeSpaceRegion,
        transitSpeed: transit?.speed,
        transitFall: !!fieldFall,
        transitArrival:
          transit?.guided && autopilot.waypoint?.scope === routeScope
            ? autopilot.waypoint
            : undefined,
        reducedMotion,
        reducedFlash,
        screenEffects: bodyEffects,
        lampAudio: worldSound.lampMoment,
        equipmentAudio: (effects) => {
          const body = bodyReading.current;
          worldSound.equipmentMoment(
            body ? effects : undefined,
            !!body &&
              (body.seated || !!(body.visor && body.suit?.helmetSealed)),
            !!body && nightVisionReady(body).ready,
          );
        },
        screenEffectAmount: effectAmount,
        stationAlarm:
          c && stationVisit ? [...c.db.ownStationAlarm.iter()][0] : undefined,
        stationState: c ? [...c.db.ownStationState.iter()][0] : undefined,
        stationTalk: {
          // Both are read in every frame: they change between two updates.
          // While a guard warns the player nobody makes small talk.
          get quiet() {
            return (
              !chatter ||
              !!(connection.current && reactionWarning(connection.current.db))
            );
          },
          get busy() {
            return !!serviceDisplay.current || !!talk.read();
          },
        },
        bodies: !staticConstruction ? navigationBodies : [],
      };
      view.current?.update(builder.scene(developer.scene(sceneState.current)));
      // Two people say in the room what the server lets this character hear (#1783).
      view.current?.tellPerson(knowledge.hearing());
      const reserve = uiState.suit?.reserves?.oxygenLitres;
      const sectors =
        !stationHere && !evaBody ? uiState.shipHud?.shields : undefined;
      const capacity = sectors?.reduce((sum, b) => sum + b.capacityHp, 0);
      const claim =
        ready &&
        c &&
        actor?.connected &&
        ship &&
        actor.shipId === ship.id &&
        !stationHere &&
        !evaBody
          ? c.db.ownStationBerth.shipId.find(ship.id)
          : undefined;
      const elapsed = claim
        ? serverSeconds([claim.phaseMicros]) - Number(claim.phaseMicros) / 1e6
        : 0;
      const rounds =
        combat && combat.shotCost > 0
          ? Math.floor(combat.energy / combat.shotCost)
          : undefined;
      const jumpDrive =
        ship && c?.db.visibleShipJumpDrives?.shipId.find(ship.id);
      const driveSize = prefabShip?.doc.sizeClass;
      const driveHit = jumpDrive?.installed
        ? currentShipDamage?.find((d) => d.componentId.startsWith("warp-drive"))
        : undefined;
      if (inPractice) {
        movementSyncCaptured.current = true;
        movementSync.suspend();
        gap?.({ gapSceneMs: performance.now() - sceneStart });
        gui.current?.update(uiState);
        return;
      }
      const soundStart = gap ? performance.now() : 0;
      gap?.({ gapSceneMs: soundStart - sceneStart });
      const soundOptions = {
        get ships() {
          return ready && c && ship && sharedAdmission && !stationHere
            ? musicContacts(c.db, ship.id, sharedAdmission.systemId)
            : undefined;
        },
        radius: shipRadiusM,
        damage: shipDefense?.lastDamage,
        struck: ownStruck?.hitMicros,
        pursued: shipOrder?.struckUntilMicros,
        fireRoom,
        spraying,
        repair: handRepairRow,
        dialogue: !!scenePlayer.talkView() || !!talk.read(),
        entered: enteredWorld,
        work:
          ready && c && actor?.connected
            ? workReadings(c.db, actor.shipId, stationHere?.stationId)
            : undefined,
        systemId: sharedAdmission?.systemId,
        radiation: evaBody || stationHere ? undefined : radiation,
        chargingDrive: jumpDrive?.own && jumpDrive.phase === "charging",
        // Visibility of another drive is for the picture only. The owner may
        // have several ships in view, but can hear just the one they're on.
        jumpDrive:
          ready &&
          jumpDrive?.installed &&
          jumpDrive.own &&
          actor?.shipId === jumpDrive.shipId &&
          (driveSize === "L" || driveSize === "XL")
            ? {
                shipId: jumpDrive.shipId,
                size: driveSize,
                phase: jumpDrive.phase,
                charge:
                  jumpDrive.energyRequiredMj > 0
                    ? Math.max(
                        0,
                        Math.min(
                          1,
                          jumpDrive.energyChargedMj /
                            jumpDrive.energyRequiredMj,
                        ),
                      )
                    : 0,
                powerKw: jumpDrive.powerAvailableKw,
                fuelL: jumpDrive.fuelL,
                damaged: !!driveHit && driveHit.hp < driveHit.maxHp / 2,
                destroyed: !!driveHit && driveHit.hp <= 0,
                dark:
                  !!shipPower &&
                  shipPower.generationW === 0 &&
                  shipPower.energyJ === 0,
              }
            : undefined,
        station: !!stationHere,
        field:
          !!sharedAdmission &&
          !stationHere &&
          !deliverInterior &&
          (readFieldBodies().length > 0 ||
            salvagePiles.some((pile) => !!pile.debris)),
        helmetSealed: evaSuitRow?.helmetSealed,
        lowAir:
          reserve && reserve.max > 0
            ? reserve.current <= reserve.max * 0.2
            : undefined,
        lowMagazine:
          combat && rounds !== undefined
            ? rounds > 0 &&
              rounds <=
                Math.min(
                  3,
                  Math.ceil((0.2 * combat.capacity) / combat.shotCost),
                )
            : undefined,
        detected:
          uiState.stationNotice?.kind === "watch" ||
          !!sceneState.current.watch?.notices.some(
            (n) => n.group !== "arena" && n.alerted,
          ),
        shield:
          sectors && capacity
            ? sectors.reduce(
                (sum, b) => sum + (b.powered ? b.chargeHp : 0),
                0,
              ) / capacity
            : undefined,
        crouched: !!stances.get(actor?.id ?? "")?.crouched,
        tractor: ready && c ? ownTractorLink(c.db)?.targetId : undefined,
        berth: claim
          ? {
              shipId: claim.shipId,
              stationId: claim.stationId,
              berthId: claim.berthId,
              phase: claim.phase,
              kind: claim.kind,
              phaseMicros: claim.phaseMicros,
              collarOut: claim.collarOut,
              elapsed,
              hatch: berthWay?.exit,
              pad:
                claim.kind === "pad"
                  ? { elapsed, approach: claim.moveSeconds }
                  : undefined,
            }
          : undefined,
        weaponDefinitionId: combat?.weaponDefinitionId,
        cabin:
          !stationHere && constructionInstance && constructionVisit
            ? {
                documentJson: constructionInstance.documentJson,
                deckId: constructionVisit.deckId,
                prefab: prefabShip,
              }
            : undefined,
        cruise: !!transit || cruise.active || autopilot.stage === "Cruising",
        locked: lock?.ready,
        incoming:
          ready && c && actor && !evaBody && !stationHere
            ? (c.db.ownIncomingMissiles.shipId.find(actor.shipId)?.count ?? 0) >
              0
            : false,
        contacts: sharedEntry.state.contactCount,
        health: ownVitals?.health,
        error,
        mass: uiState.inventory?.carriedMassKg,
        engineMounts: prefabShip?.doc.mounts,
        engineCatalog: prefabShip?.catalog.revision,
        engineSlots:
          c && ship && ready && prefabShip
            ? [...c.db.ownShipMountSlots.iter()].filter(
                (m) => m.shipId === ship.id,
              )
            : undefined,
        powered: shipPower?.corePowered,
      };
      worldSound(sceneState.current, soundOptions);
      // A stationary helm may have no other visual change to trigger a paint.
      uiState.dockingNotice = worldSound.dockingNotice();
      const guiStart = gap ? performance.now() : 0;
      gap?.({ gapSoundMs: guiStart - soundStart });
      gui.current?.update(uiState);
      gap?.({ gapGuiMs: performance.now() - guiStart });
      movementSyncCaptured.current = true;
      movementSync.capture(
        {
          eligible:
            enteredWorld &&
            ready &&
            !paused &&
            !developer.active &&
            !builder.active &&
            !evaBody &&
            !awaitingShip &&
            !awaitingInterior &&
            !changingDeck &&
            !showingDeckLoad &&
            furnishingEdit?.mode !== "move" &&
            !!actor?.connected &&
            !!c?.isActive,
          connection: c,
          actor,
          ownedShipId: ownedShip?.id,
          ship,
          staticConstruction,
          deliverInterior,
          seated,
          sitting: !!couch || !!constructionSeat,
          crouched,
          combatEnabled,
          selectedObject,
          routeScope,
          shipOrder,
          envelope,
          transit,
          stationRows,
          sharedSystemId: sharedAdmission?.systemId,
          stationHere,
          stationVisit,
          stationRoom,
          stationWayLit,
          onStationWays: !!onStationWays,
          servicePanel,
          suitedForAirlock: evaSuitCheck(wornGear).ready,
          hatches,
          stationPromptKey: stationPromptKey(stationWays, stationAirlock),
          constructionVisit,
          constructionDocumentJson:
            constructionInstance?.id === actor?.shipId
              ? constructionInstance?.documentJson
              : undefined,
          logicModel,
          logicShipId,
          logicRows,
          helmStation: station,
          helmHere,
          authoredFlightAdmitted: authoredFlight.admitted,
          hasFires: fireScene.length > 0,
          hasTroubles: troubles.length > 0,
          hasAbilityCues: abilityCues.length > 0,
          hasBerthWay: !!berthWay,
          boardingKey: boarding?.key ?? "",
          lastInside: lastInside.current,
          seenInside,
          job,
          systemPlaces,
          knownSpaceHazards: knownHazards(
            bodyDestinations(navigationBodies),
            activeSpaceRegion?.zones,
          ),
          radiationNoticeKey: radiationNoticeKey(radiation?.notice),
          shipPromptKey: shipPromptKey(
            airlockNotice(logicRows, logicShipId, logicModel, aboardPoint),
            nearbyButton,
            airlock,
            sceneState.current.nextView,
          ),
          lastingWork,
          deckHere,
          prefabSeatSource: placementBinding ?? prefabShip,
          stances,
          works,
          loads,
          kneeling,
          medkitUsers,
          autopilot,
          routeOf,
          etaOf,
          handsBusy,
          worldSound,
          worldSoundOptions: soundOptions,
          live,
          stationSpot,
          spotNow,
          sceneState,
          updateView: (nextScene) =>
            view.current?.update(builder.scene(developer.scene(nextScene))),
          updateGui: (nextUi) => gui.current?.update(nextUi),
          baseTipsHere: tipsHere,
          isGuiBlocked: () => !!gui.current?.blocked(),
        },
        syncToken,
      );
    } finally {
      movementSync.leaveEffect();
    }
  }, [
    revision,
    c,
    sharedAdmission,
    paused,
    inPractice,
    shipStores,
    batteryNews,
    visorNote,
    servicePanel,
    takenMap,
    ideas,
    objectMenuAt,
    shownDeck,
    visibleUntil,
    crouched,
    vaultHere,
    sceneKey,
    acceptedInterior,
    awaitingInterior,
    placementBinding,
    prefabShip,
    constructionInstance?.id,
    constructionInstance?.furnishingsJson,
    constructionInstance?.furnishingRevision,
    systemScape?.id,
    systemScape?.regionsJson,
    interior,
    outsideViewHint,
    seated,
    vistaId,
    reducedMotion,
    reducedFlash,
    effectAmount,
    windowColours,
    placeLook,
    chatter,
    floorDirections,
    status,
    error,
    modelStatus,
    loadedSceneKey,
    pending,
    wornLook,
    stationWayLit,
    selectedObject,
    furnishingEdit,
    placementState,
    equipmentCatalog,
    combatEnabled,
    localStanceActive,
    auth?.kind,
    accountName,
    sharedEntry.state.admitted,
    sharedEntry.state.ready,
    sharedEntry.state.canJoin,
    sharedEntry.state.pending,
    sharedEntry.state.contactCount,
    sharedEntry.state.message,
    sharedEntry.state.reviewRequired,
    weaponGroup,
    bindingChange,
    variant,
    warhead,
    enteredWorld,
  ]);
  // Disarm after any committed render that skipped the scene/UI layout effect
  // above (for example while paused or on an untracked state change) so the
  // fast path can never run against a stale captured context. Doing this in a
  // layout effect rather than the render body avoids disarming on bailed-out
  // React renders that never commit.
  useLayoutEffect(() => {
    if (!movementSyncCaptured.current) movementSync.disarm();
    movementSyncCaptured.current = false;
  });
  const hasActiveBuildQueue =
    ready && !!c && [...c.db.ownShipBuildQueue.iter()].length > 0;
  useEffect(() => {
    if (!hasActiveBuildQueue) return;
    const id = window.setInterval(() => {
      const liveConn = connection.current;
      if (!liveConn?.isActive) return;
      const queues = [...liveConn.db.ownShipBuildQueue.iter()];
      if (!queues.length) return;
      sceneState.current = {
        ...sceneState.current,
        repairBays: [
          ...liveConn.db.ownRepairBays.iter(),
          ...queueRepairBays(
            queues,
            performance.now(),
            BigInt(Date.now()) * 1000n,
          ),
        ],
      };
      view.current?.update(builder.scene(developer.scene(sceneState.current)));
    }, 100);
    return () => window.clearInterval(id);
  }, [hasActiveBuildQueue, builder, developer]);
  // Physically held keys outlive an input-effect re-run (see retainsHeldInput).
  useEffect(listenForPlayer, []);
  useEffect(
    () =>
      guardFlightReturn(
        () =>
          cruise.active ||
          autopilot.active ||
          !!live.current.transit ||
          fieldRequest.current === "enter",
      ),
    [],
  );
  const inEva = !!evaView?.phase;
  const heldKeys = useRef(new Set<string>());
  clearControlsRef.current = () => {
    connectionEpoch.current++;
    heldKeys.current.clear();
    playerControls.ignoreHeldMove();
    view.current?.setWalkCommand();
    // A transport reset clears every physical input. Revalidate the latched
    // speed against the admitted pilot and seat when the new rows arrive.
    autopilot.refused();
    burner.reset();
    spaceBrake.reset();
    trigger.reset();
    suitInput.reset();
    combatInputRef.current?.reset();
    fieldRequest.current = undefined;
    movementControl.current?.reset();
    rejoinInFlight.current = null;
    requestedCatalog.current = "";
  };
  const heldInput = useRef({
    render: 0,
    inEva,
    seated,
    interior,
    ready,
    connected: !!actor?.connected,
  });
  // Only a committed replacement effect can hand off pressed keys. Clear
  // the marker before passive cleanup on a real unmount.
  useLayoutEffect(() => {
    heldInput.current = {
      render: heldInput.current.render + 1,
      inEva,
      seated,
      interior,
      ready,
      connected: !!actor?.connected,
    };
    return () => {
      heldInput.current = { ...heldInput.current, ready: false };
    };
  }, [
    actor?.id,
    actor?.connected,
    seated,
    interior,
    ready,
    network,
    inEva,
    atConsole,
  ]);
  useEffect(() => {
    const keys = heldKeys.current;
    // Leave a brief chord window for Shift + primary drag. The box releases
    // Shift before the next burner offer, including while the mouse stays down.
    let burnerAt = 0;
    const context = heldInput.current;
    const handover = createKeyHandover(keys, () =>
      playerControls.ignoreHeldMove(),
    );
    let acceptedAt = 0;
    const transmitter = createIntentTransmitter<DbConnection>({
      now: () => performance.now(),
      send: (c, intent) => {
        const control = movementControl.current;
        if (!control?.canSend(c)) return Promise.resolve();
        const order = ++walkOrder.current;
        return network
          .intent(c, () =>
            c.reducers.setIntent({
              ...intent,
              sequence: control.nextSequence(c),
            }),
          )
          .then(() => {
            acceptedAt = performance.now();
            errorNote.worked("move");
            view.current?.walkAnswered(
              !seated && (intent.dx !== 0 || intent.dy !== 0),
              order === walkOrder.current,
            );
          });
      },
      onError: (e) => {
        // A server that is behind takes the controls again by itself.
        if (isStalePower(e) || isDamageUpdate(e)) return;
        // Death, a hit on the helm or a lost seat overtook the last command. The ship and the character
        // say that themselves; only a refusal that lasts is an error.
        if (isSeatRefused(e)) {
          const refusedAt = performance.now();
          return void setTimeout(() => {
            if (heldInput.current.seated && acceptedAt < refusedAt)
              setError(cargoFailure(e), "move");
          }, SEAT_NEWS_MS);
        }
        setError(cargoFailure(e), "move");
      },
      onStalled: (c) => {
        clearControlsRef.current();
        c.disconnect();
      },
    });
    const ticker = createFlightTicker(() => send());
    const send = () => {
      // Set again below only when a walking command really goes out.
      view.current?.setWalkCommand();
      const c = connection.current,
        control = movementControl.current;
      const focused = document.hasFocus() && !document.hidden;
      // A missing lease pauses transmission. Only an authoritative change of
      // helm or drive invalidates a latched speed while the lease is pending.
      const current = live.current;
      const online = ready && current.ready && !!c?.isActive;
      const relation = online
        ? continuity(
            current.driveOffline ? undefined : current.helmIdentity,
            !!current.cruiseRelation,
          )
        : undefined;
      if (cruise.revalidate(online, relation, autopilot.ordered)) {
        if (!autopilot.ordered)
          setError(
            current.helmIdentity && !relation
              ? "Cruise ended · Drive offline"
              : "Cruise ended · Helm lost",
            "ship",
          );
        refresh((v) => v + 1);
      }
      const guided =
        seated &&
        (!!live.current.transit ||
          fieldRequest.current === "enter" ||
          autopilot.active);
      // The server flies the autopilot without this window. Cruise and manual
      // supercruise need its commands.
      const automated =
        seated &&
        !autopilot.ordered &&
        (cruise.active ||
          !!live.current.transit ||
          fieldRequest.current === "enter");
      handover.sync(guided ? "guided" : automated ? "cruise" : "");
      ticker.sync(automated && document.hidden);
      const active =
        online &&
        !!actor?.connected &&
        (focused || (automated && c && control?.canSend(c)));
      control?.activate(active ? c : null, actor?.id);
      if (!active || !c || !control?.canSend(c)) return;
      // Reloading the ship's visuals blocks the keys, not an engaged flight.
      const suspended = !!live.current.couch || atConsole;
      const windowOpen =
        entryBlocked.current ||
        !focused ||
        (seated && !!servicePanelOpen.current) ||
        isEditableTarget(document.activeElement) ||
        (seated ? gui.current?.helmWindow() : gui.current?.movementBlocked()) ||
        false;
      const { blocked, intent, strafe } = flightInput(
        keys,
        seated,
        interior,
        suspended,
        windowOpen === "chart" &&
          (!current.helmIdentity || current.driveOffline)
          ? true
          : windowOpen,
        loadingRef.current || !gui.current,
        playerControls.move,
        playerControls.strafing,
      );
      const evaPhase = live.current.evaPhase;
      if (evaPhase) {
        cruise.cancel();
        const mode = suitInput.mode(live.current.evaSuitMode);
        const mouse = suitMouse.current;
        const bearing =
          evaPhase === "free"
            ? suitBearing.current(
                performance.now(),
                current.evaFrameHeading,
                current.evaInShipFrame ? current.shipHeading : 0,
                !blocked &&
                  (keys.has("forward") ||
                    keys.has("back") ||
                    keys.has("left") ||
                    keys.has("right")),
                mouse && !blocked && !gui.current?.pointerBlocked()
                  ? view.current?.evaPointer(mouse.x, mouse.y)
                  : undefined,
              )
            : undefined;
        const steering = evaSteering(
          keys,
          mode,
          live.current.evaFrameHeading,
          blocked,
          (h, v) =>
            view.current?.screenToDeck(
              h,
              v,
              live.current.evaInShipFrame ? undefined : 0,
            ) ?? { dx: 0, dy: 0 },
          playerControls.move,
          bearing,
        );
        const { facing, active: facingActive } = steering;
        transmitter.offer(c, steering.intent, false);
        void suitInput.offer(
          { mode, facing, facingActive },
          performance.now(),
          (input) => c.reducers.evaSetSuit(input),
          setError,
        );
        return;
      }
      const brakingHeld = seated && !blocked && keys.has("brake");
      // Shift can start a selection box, but a boosted brake must respond immediately.
      const burnerHeld =
        seated &&
        !blocked &&
        keys.has("afterburner") &&
        (brakingHeld || performance.now() >= burnerAt);
      // A hand on the controls takes over from the autopilot. Space brake ends
      // autopilot atomically inside setSpaceBrake ("Manual control") so
      // stopShipAutopilot ("Stopped", letGoOfStick) never races with brake.
      if (seated && autopilot.active) {
        if (brakingHeld) {
          autopilot.asked(false);
          spaceBrake.reset();
        } else if (intent.throttle || intent.turn || strafe) {
          orderAutopilot();
        }
      }
      const field = live.current.transit;
      if (seated && (field || fieldRequest.current === "enter")) {
        // Losing power, the seat or the lease is the server's decision. Only a
        // deliberate control ends the run from here. Space brake ends the field
        // atomically inside setSpaceBrake (LET_GO) without dropping brake.
        if ((intent.throttle || strafe) && !brakingHeld) stopField();
        if (brakingHeld) {
          cruise.cancel();
          if (field && !field.ending) spaceBrake.reset();
        }
        spaceBrake.offer(c, brakingHeld, relation, (enabled) =>
          c.reducers.setSpaceBrake({
            enabled,
            sequence: control.nextSequence(c),
          }),
        );
        burner.offer(c, burnerHeld, relation, (enabled) =>
          c.reducers.setAfterburner({
            enabled,
            sequence: control.nextSequence(c),
          }),
        );
        const burn = fieldRequest.current !== "exit";
        // Let go: what the ship is to do as soon as the field is gone.
        const after =
          !brakingHeld && field?.ending === LET_GO
            ? cruise.demand(intent.throttle, relation, suspended)
            : 0;
        transmitter.offer(
          c,
          {
            // The field ignores throttle. A zero keeps the lease fresh even
            // on a tick where the server cannot accept thrust.
            throttle: Math.max(0, after),
            turn: burn && !field?.guided ? intent.turn : 0,
            dx: 0,
            dy: 0,
            sprint: after > 0 && cruise.active,
          },
          true,
        );
        return;
      }
      if (seated) {
        spaceBrake.offer(c, brakingHeld, relation, (enabled) =>
          c.reducers.setSpaceBrake({
            enabled,
            sequence: control.nextSequence(c),
          }),
        );
        burner.offer(c, burnerHeld, relation, (enabled) =>
          c.reducers.setAfterburner({
            enabled,
            sequence: control.nextSequence(c),
          }),
        );
      } else {
        spaceBrake.reset();
        burner.reset();
      }
      const wasCruising = cruise.active;
      if (brakingHeld) cruise.cancel();
      const throttle = brakingHeld
        ? 0
        : cruise.demand(intent.throttle, relation, suspended);
      if (wasCruising !== cruise.active) refresh((v) => v + 1);
      const walk = stepUp.steer(
        view.current?.screenToDeck(intent.horizontal, intent.vertical) ?? {
          dx: 0,
          dy: 0,
        },
      );
      view.current?.setWalkCommand(
        seated ? undefined : { ...walk, sprint: intent.sprint },
      );
      if (!seated && actor)
        walkFloor.current.offer(c, actor.id, view.current?.walkFloor());
      transmitter.offer(
        c,
        {
          throttle,
          turn: intent.turn,
          dx: seated ? (brakingHeld ? 0 : strafe) : walk.dx,
          dy: seated ? 0 : walk.dy,
          sprint: seated ? !brakingHeld && cruise.active : intent.sprint,
        },
        seated,
      );
    };
    const fireHelm = (release?: FireSource) => {
      if (!trigger.held) return;
      const { ship, weapons, ready, actor, uiState } = live.current;
      const conn = connection.current;
      if (
        !ready ||
        !seated ||
        interior ||
        !actor?.connected ||
        !ship ||
        !conn?.isActive ||
        !movementControl.current?.canSend(conn) ||
        !uiState.seated ||
        document.hidden ||
        !document.hasFocus() ||
        entryBlocked.current ||
        loadingRef.current ||
        servicePanelOpen.current ||
        isEditableTarget(document.activeElement) ||
        // Not the panels of the HUD: an enemy behind the weapon bar is still an enemy.
        gui.current?.blocked() !== false ||
        gui.current.movementBlocked()
      ) {
        trigger.cancel();
        return;
      }
      const group = weapons.active;
      if (group.blocked || cruise.active || autopilot.active) {
        trigger.cancel();
        setError(
          group.blocked ?? "Leave cruise and autopilot before firing.",
          "fire",
        );
        return;
      }
      if (release === "mouse" && gui.current.pointerBlocked()) {
        trigger.cancel();
        return;
      }
      if (release) view.current?.refreshHelmAim();
      const { variant, warhead, lock } = live.current;
      const guided = variant !== "standard";
      if (
        !release &&
        guided &&
        !lock &&
        group.enabled.every((m) => m.group === "missiles")
      ) {
        trigger.cancel();
        setError(
          `Aim at a ship and press ${playerControls.word("lock")} to lock, or select Standard.`,
          "fire",
        );
        return;
      }
      const targetShipId = guided && lock?.ready ? lock.targetShipId : "";
      trigger.update(
        JSON.stringify([
          ship.id,
          weapons.number,
          group.mode,
          variant,
          warhead,
          group.members.map((m) => m.mount),
        ]),
        performance.now(),
        async (action) => {
          // The matching generated bindings arrive with the server on the release train.
          const reducers: typeof conn.reducers & {
            shipFireGroup?: (intent: GroupIntent) => Promise<unknown>;
          } = conn.reducers;
          if (!reducers.shipFireGroup)
            throw new Error("Ship computer unavailable");
          return reducers.shipFireGroup({
            ...groupIntent(weapons.number, group.mode, group.members, (m) => ({
              heading:
                guided && m.group === "missiles"
                  ? targetShipId
                    ? (view.current?.helmCursorBearing(m.mount) ?? 0)
                    : undefined
                  : view.current?.helmBearing(ship.id, m.mount),
              distance: view.current?.helmAimDistance(m.mount),
            })),
            shipId: ship.id,
            variant,
            payload: warhead,
            targetShipId,
            action,
            operationId:
              action === "hold" || action === "cancel"
                ? ""
                : createOperationId(),
          });
        },
        (err) => {
          if (
            !isStalePower(err) &&
            connection.current === conn &&
            live.current.ship?.id === ship.id
          )
            setError(String(err), "fire");
        },
        release,
      );
    };
    const press = (source: FireSource) => {
      errorNote.again("fire");
      view.current?.refreshHelmAim();
      trigger.hold(source, true);
      fireHelm();
    };
    const element = canvas.current!;
    const pointerDown = (event: PointerEvent) => {
      if (
        event.button !== 0 ||
        !event.isPrimary ||
        !seated ||
        interior ||
        view.current?.shipObjectAt(event) ||
        gui.current?.pointerBlocked()
      )
        return;
      const armed = live.current.weapons.active.enabled.length > 0,
        target = view.current?.targetAtPointer(event);
      if (!armed) {
        if (target) selectTarget(target);
        return;
      }
      view.current?.setAimPointer(event.clientX, event.clientY);
      helmTap.down(target, inDanger(), performance.now());
    };
    const helmTap = createHelmTap(() => press("mouse"), selectTarget);
    /** An enemy is near, or a missile has its lock: the trigger must not wait. */
    const inDanger = () => {
      const { lock } = live.current,
        db = connection.current?.db,
        from = observerNow();
      if (lock) return true;
      return !!db && !!from && enemyNear(db, from);
    };
    const pointerUp = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      if (event.type === "pointercancel") {
        helmTap.cancel();
        trigger.hold("mouse", false);
      } else if (event.button === 0) {
        helmTap.up();
        if (trigger.held) {
          view.current?.setAimPointer(event.clientX, event.clientY);
          fireHelm("mouse");
        }
      }
    };
    const stop = () => {
      helmTap.cancel();
      trigger.cancel();
    };
    stopHelmFire.current = stop;
    // Lifting one finger must not stop the one that fires.
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== "touch") stop();
    };
    /** The death screen has a key for each of its choices. */
    const chooseWhenDead = (action: "interact" | "reload") => {
      const { vitals, rescue } = live.current.uiState,
        beacon = vitals?.beacon,
        taken = deathChoices(beacon, rescue).find((c) => c.action === action);
      if (!taken) return;
      void perform(() => {
        const { reducers } = connection.current!;
        return taken.choice === "tow"
          ? reducers.callShipTow({ call: true })
          : reducers.comeBackAtBeacon({
              gearId: beacon!.id,
              yes: !beacon!.chosen,
            });
      });
    };
    /** Every key, button and finger arrives here as an action. Returns true
     * when it did something. */
    const act = ({
      id,
      down,
      repeat,
      source,
      stick,
      cancelled,
    }: ActionPress) => {
      if (!down) {
        if (id === "fire-key" || (id === "fire" && source !== "keyboard")) {
          const button =
            id === "fire-key"
              ? "key"
              : source === "gamepad"
                ? "gamepad"
                : "button";
          if (cancelled) trigger.cancel();
          else fireHelm(button);
        }
        if (!stick) keys.delete(id);
        send();
        return;
      }
      if (document.hidden || !document.hasFocus()) return;
      if (isEditableTarget(document.activeElement)) return;
      if (!actor?.connected || !ready) return;
      const direction = DIRECTIONS.some((d) => d === id);
      const held =
        direction ||
        id === "sprint" ||
        id === "afterburner" ||
        id === "brake" ||
        id === "spin";
      // The view key remains owned by the game throughout the accepted entry
      // handoff. Visual preparation can block a view change without releasing
      // focus to browser chrome. Kit/service dialogs retain their own focus
      // handling.
      if (
        id === "view" &&
        !servicePanelOpen.current &&
        !gui.current?.blocked()
      ) {
        // On foot the key does nothing: whoever walks keeps walking.
        if (!repeat && toggleVesselView("key")) {
          keys.clear();
          send();
        }
        return true;
      }
      if (id === "quests" && !repeat && questLogOpen.current) {
        closeServicePanel();
        return true;
      }
      if (
        (servicePanelOpen.current && (!held || seated)) ||
        entryBlocked.current ||
        loadingRef.current ||
        (held && !seated
          ? gui.current?.movementBlocked()
          : gui.current?.blocked())
      )
        return;
      const afoot =
        !seated && interior && !live.current.couch && !live.current.evaPhase;
      if (held) {
        // A press consumed by the chart (or cleared by a safety stop) must
        // not start thrust or boost on the first OS repeat after closing.
        if (seated && repeat) return true;
        if (id === "afterburner" && !repeat)
          burnerAt =
            performance.now() +
            (source === "keyboard" &&
            !interior &&
            playerControls.bindings
              .keys(id)
              .some((code) => code.startsWith("Shift"))
              ? 200
              : 0);
        if (!repeat && (direction || id === "brake")) {
          const active = cruise.active;
          // Walking off is getting up.
          if (direction && !gui.current?.movementBlocked()) standUp();
          // Cruise goes on in a turn. Only braking ends it.
          if (!seated || id === "back" || id === "brake") cruise.cancel();
          if (active) refresh((v) => v + 1);
        }
        if (!stick) handover.press(id, repeat);
        // Nobody sprints crouched: sprinting off gets up first.
        const { move } = playerControls;
        if (
          afoot &&
          live.current.crouched &&
          keys.has("sprint") &&
          (move.x || move.y || DIRECTIONS.some((d) => keys.has(d)))
        )
          crouch(false);
        send();
        return true;
      }
      const once = (run: () => void) => {
        if (!repeat) run();
        return true;
      };
      switch (id) {
        case "pay-passage":
          return once(() => {
            const id = live.current.uiState.contextNotice?.action?.id;
            if (id?.startsWith("passage:") && !gui.current?.movementBlocked())
              gui.current?.pressNoticeAction(id);
          });
        case "tractor-pickup":
        case "drone-pickup":
          if (!seated || interior) return;
          return once(() =>
            orderPickups(id === "tractor-pickup" ? "tractor" : "drone"),
          );
        case "return-fire":
          return once(toggleDefense);
        case "sensor-ping":
          return once(sendSensorPing);
        case "dark":
          return once(toggleDark);
        case "front-lights":
          return once(() => toggleLamps("front"));
        case "spot-light":
          return once(() => toggleLamps("spot"));
        case "fire":
          // A mouse button brings its own place to aim at. On foot and in
          // space the weapon in the hands listens for itself.
          if (source === "keyboard" || !seated) return;
          if (interior || !live.current.weapons.active.count) return;
          return once(() => {
            playerControls.holdAim();
            press(source === "gamepad" ? "gamepad" : "button");
          });
        case "fire-key":
          return once(() => {
            if (!interior && live.current.weapons.active.count) press("key");
          });
        case "climb":
          return afoot && once(vault);
        case "crouch":
          return afoot && once(() => crouch(!live.current.crouched));
        case "sit":
          return !repeat && interact("X");
        case "stabilise":
          // Hold (kill rotation and relative drift) or free (pure momentum).
          return once(() => {
            suitInput.toggle(live.current.evaSuitMode);
            send();
          });
        case "straighten":
          return once(() => view.current?.straightenView());
        case "supercruise":
          return once(() => {
            if (!stopField()) requestField(true);
            send();
          });
        case "quests":
          return once(() => openServicePanel("quests"));
        case "cruise":
          if (!live.current.cruiseRelation) return;
          return once(() => {
            toggleCruise();
            send();
          });
        case "visor":
          return once(toggleVisor);
        case "night-vision":
          return once(toggleNightVision);
        case "lamp":
          return once(toggleLamp);
        case "beacon":
          if (!live.current.evaBeaconAvailable) return;
          return once(() => {
            const current = connection.current;
            if (current)
              void perform(() => current.reducers.evaEmergencyReturn({}));
          });
        case "combat":
          return once(() => setCombatEnabled((v) => !v));
        case "interact":
          return once(() => {
            if (live.current.uiState.vitals?.state !== "dead")
              return void interact();
            chooseWhenDead("interact");
          });
        case "reload":
          if (live.current.uiState.vitals?.state !== "dead") return;
          return once(() => chooseWhenDead("reload"));
      }
    };
    const blur = () => {
      keys.clear();
      view.current?.setWalkCommand();
      if (
        seated &&
        (live.current.transit ||
          fieldRequest.current === "enter" ||
          cruise.active)
      )
        send();
      else {
        const c = connection.current,
          control = movementControl.current;
        if (seated && c && control?.canSend(c)) {
          const relation = live.current.cruiseRelation;
          spaceBrake.offer(c, false, relation, (enabled) =>
            c.reducers.setSpaceBrake({
              enabled,
              sequence: control.nextSequence(c),
            }),
          );
          burner.offer(c, false, relation, (enabled) =>
            c.reducers.setAfterburner({
              enabled,
              sequence: control.nextSequence(c),
            }),
          );
        }
        spaceBrake.reset();
        burner.reset();
        movementControl.current?.activate(null);
      }
    };
    const focus = () => {
      keys.clear();
      // A different tab may have claimed the same pilot while this one was
      // away. The server silently ignores intents from a displaced lease.
      const c = connection.current,
        control = movementControl.current;
      if (c && seated && control?.canSend(c)) control.reset();
      send();
    };
    const visibility = () => {
      keys.clear();
      if (document.hidden) {
        playerControls.blur();
        blur();
        return;
      }
      send();
    };
    // Stop the old walk as soon as the crossing arrives. Waiting for the next
    // heartbeat can let it carry on while the last picture is being captured.
    const characters = connection.current?.db.ownCharacters;
    const crossed = (
      _: unknown,
      before: { shipId: string },
      after: { id: string; shipId: string },
    ) => {
      if (
        seated ||
        inEva ||
        after.id !== actor?.id ||
        !before.shipId ||
        !after.shipId ||
        before.shipId === after.shipId
      )
        return;
      loadingRef.current = true;
      send();
    };
    characters?.onUpdate(crossed);
    const unlisten = playerControls.subscribe({
      press: act,
      steeringChanged: send,
    });
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", visibility);
    element.addEventListener("pointerdown", pointerDown);
    element.addEventListener("pointerleave", leave);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerUp);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    // Send the surviving command or a stop from the new transmitter. A queued
    // offer from the old effect is cancelled by dispose before dispatch.
    send();
    let beat = 0;
    const interval = setInterval(() => {
      send();
      fireHelm();
      if (++beat % 4 === 0)
        setVaultHere(
          interior &&
            !seated &&
            !live.current.couch &&
            !live.current.evaPhase &&
            !entryBlocked.current &&
            !loadingRef.current &&
            !!view.current?.vaultAhead(),
        );
    }, 50);
    return () => {
      stopHelmFire.current = undefined;
      stop();
      // A replacement effect sets a surviving command again before the next frame.
      view.current?.setWalkCommand();
      ticker.dispose();
      element.removeEventListener("pointerdown", pointerDown);
      element.removeEventListener("pointerleave", leave);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointercancel", pointerUp);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      clearInterval(interval);
      // The cleanup runs after the next render, so heldInput is the next state.
      // Keep a held walk key when only the deck view or scene settled; stop it
      // on unmount, seat change or an inactive session.
      if (!retainsHeldInput(context, heldInput.current)) keys.clear();
      characters?.removeOnUpdate(crossed);
      unlisten();
      transmitter.dispose();
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [
    actor?.id,
    actor?.connected,
    seated,
    interior,
    ready,
    network,
    inEva,
    atConsole,
  ]);
  useEffect(() => {
    const element = canvas.current!;
    let focused = true;
    const input = createCombatInput({
      presentStance: setLocalStanceActive,
      state: () => {
        const liveState = live.current,
          row = liveState.combat,
          rules = row?.weaponItemId
            ? weaponDefinitionOf({
                id: row.weaponItemId,
                definitionId: row.weaponDefinitionId,
              })
            : undefined;
        return {
          active: liveState.combatEnabled,
          allowed:
            !!connection.current?.isActive &&
            liveState.ready &&
            !!liveState.actor?.connected &&
            !liveState.uiState.seated &&
            !liveState.couch &&
            (liveState.uiState.interior || !!liveState.evaPhase) &&
            focused &&
            !document.hidden &&
            !entryBlocked.current &&
            !loadingRef.current,
          blocked:
            !!servicePanelOpen.current ||
            isEditableTarget(document.activeElement) ||
            (gui.current?.blocked() ?? true),
          // A stick or a thumb aims without a pointer on the screen.
          pointerBlocked:
            playerControls.device === "keyboard" &&
            (gui.current?.pointerBlocked() ?? true),
          weapon: row?.weaponItemId
            ? {
                itemId: row.weaponItemId,
                revision: row.revision,
                energy: row.energy,
                shotCost: row.shotCost,
                cooldownMs: row.cooldownMs,
                capacity: row.capacity,
                spinUpMs: rules?.spinUpMs,
                canStopReload: learned("half-load"),
                canReload:
                  row.weaponDefinitionId === EXTINGUISHER ||
                  ((liveState.uiState.combat?.spares !== 0 || row.kept > 0) &&
                    !!rules?.reloadMs),
                // The view shows a reloading weapon as full; hold fire until it completes.
                reloading: reloadClock.current.now(),
              }
            : undefined,
        };
      },
      aim: () => {
        const local = view.current?.aimDirection();
        if (local === undefined) return undefined;
        // EVA aims in the world frame; on deck the aim is ship-local.
        return live.current.evaPhase
          ? worldAimAngle(local, live.current.shipHeading)
          : local;
      },
      holdWeapon: () => connection.current!.reducers.holdWeapon({}),
      sendAim: (active, angle) => {
        const current = connection.current;
        if (!current?.isActive || !live.current.ready) return Promise.resolve();
        return current.reducers
          .setCombatAim({
            active,
            angle,
          })
          .catch((error: unknown) => {
            // If the server rejects raising a weapon while crouched (e.g. under low
            // stairs), drop the local combat toggle so predicted stance stays aligned.
            if (active && live.current.crouched) setCombatEnabled(false);
            throw error;
          });
      },
      fire: (itemId, expectedRevision, aimAngle) => {
        const reducers = connection.current!.reducers;
        const request = {
          itemId,
          expectedRevision,
          operationId: createOperationId(),
        };
        if (live.current.combat?.weaponDefinitionId === EXTINGUISHER)
          return reducers.sprayExtinguisher({
            itemId,
            expectedRevision,
            aimAngle,
          });
        if (live.current.evaPhase)
          return reducers.fireWeaponWithAim({ ...request, aimAngle });
        const aim = view.current?.deckAim();
        return aim
          ? reducers.fireWeaponAt({ ...request, ...aim })
          : Promise.resolve();
      },
      reload: (itemId, expectedRevision) => {
        if (live.current.combat?.weaponDefinitionId === EXTINGUISHER) {
          const conn = connection.current!,
            water = carriedStacks(conn.db).find(
              (i) => i.definitionId === "distilled-water",
            );
          if (!water)
            return Promise.reject(
              new Error("Carry distilled water to refill the extinguisher"),
            );
          return conn.reducers.useInventoryItem({
            itemId: water.id,
            targetItemId: itemId,
            ...inventoryCommand(),
          });
        }
        return connection.current!.reducers.reloadWeapon({
          itemId,
          expectedRevision,
          operationId: createOperationId(),
        });
      },
      empty: () => view.current?.emptyTrigger(),
      error: (error) => setError(String(error)),
    });
    combatInputRef.current = input;
    playerControls.aiming = () => {
      const { uiState, weapons, combatEnabled, couch } = live.current;
      return uiState.seated
        ? !uiState.interior && !!weapons.active.count
        : combatEnabled && !couch;
    };
    const forgetMouse = () => {
      suitMouse.current = undefined;
    };
    const move = (event: PointerEvent) => {
      // The right drag hides the cursor. Resume guidance on the next visible move.
      if (event.pointerType === "mouse") {
        if (event.buttons & 2) forgetMouse();
        else suitMouse.current = { x: event.clientX, y: event.clientY };
      }
      view.current?.setAimPointer(event.clientX, event.clientY);
    };
    const down = (event: PointerEvent) => {
      move(event);
      if (
        event.button === 0 &&
        !entryBlocked.current &&
        !loadingRef.current &&
        live.current.combatEnabled &&
        !servicePanelOpen.current &&
        !gui.current?.pointerBlocked()
      )
        input.trigger(true);
    };
    const up = (event: PointerEvent) => {
      if (event.button === 0) input.trigger(false);
    };
    const cancel = () => input.cancel();
    // Reload works while in combat only (the inventory has its own use for R).
    const act = ({ id, down, repeat, source }: ActionPress) => {
      if (id === "fire" && source !== "keyboard" && !down) {
        input.trigger(false);
        return;
      }
      if (
        !down ||
        repeat ||
        live.current.uiState.seated ||
        live.current.uiState.vitals?.state === "dead" ||
        entryBlocked.current ||
        loadingRef.current ||
        !live.current.combatEnabled ||
        servicePanelOpen.current ||
        isEditableTarget(document.activeElement) ||
        gui.current?.blocked()
      )
        return;
      if (id === "reload") {
        void input.reload();
        return true;
      }
      // The mouse fires from its own pointer events, with a place to aim at.
      if (id === "fire" && source !== "keyboard") {
        playerControls.holdAim();
        input.trigger(true);
        return true;
      }
    };
    const unlisten = playerControls.subscribe({
      press: act,
      aim: ({ x, y }) => view.current?.aimTowards(x, y),
      turn: (pixels, wheel) => view.current?.steerView(pixels, wheel),
    });
    const blur = () => {
      focused = false;
      input.cancel();
      void input.tick();
    };
    const focus = () => {
      focused = true;
    };
    const visibility = () => {
      if (document.hidden) blur();
      else focus();
    };
    const leave = () => view.current?.setAimPointer(NaN, NaN);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerleave", forgetMouse);
    element.addEventListener("pointercancel", forgetMouse);
    element.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    const timer = setInterval(() => void input.tick(), 100);
    return () => {
      clearInterval(timer);
      if (combatInputRef.current === input) combatInputRef.current = null;
      input.dispose();
      unlisten();
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerleave", forgetMouse);
      element.removeEventListener("pointercancel", forgetMouse);
      element.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    if (
      furnishingEdit?.mode !== "delete" ||
      !constructionInstance ||
      !c?.isActive ||
      !ownsCurrentShip
    )
      return;
    const service = openFurnishingConfirmation(
      () => live.current.constructionInstance ?? constructionInstance,
      furnishingEdit.placementId,
      furnishingEdit.name,
      async (request) => {
        const current = connection.current;
        if (
          !current?.isActive ||
          !live.current.actor?.connected ||
          live.current.constructionInstance?.id !== request.instanceId
        )
          throw Error("Ship edit context changed");
        await current.reducers.editShipFurnishing(request);
      },
      () => setFurnishingEdit(undefined),
      () => gui.current?.invalidate(),
    );
    serviceDisplay.current = service.display;
    gui.current?.invalidate();
    return () => {
      service.dispose();
      serviceDisplay.current = undefined;
      gui.current?.invalidate();
    };
  }, [
    furnishingEdit?.placementId,
    furnishingEdit?.mode,
    constructionInstance?.id,
    c,
    ownsCurrentShip,
  ]);
  const [selectEntryCharacter] = useState(() =>
    createCharacterSelector({
      connection: () => (live.current.ready ? connection.current : null),
      onBusy: (busy) => setEntryBusy(busy ? "select" : undefined),
      onError: setEntryError,
    }),
  );
  const entryAction = async (
    kind: "create" | "save",
    run: (connection: DbConnection) => Promise<unknown>,
  ) => {
    if (entryBusy) return false;
    setEntryBusy(kind);
    setEntryError("");
    try {
      const current = connection.current;
      if (!current?.isActive || !live.current.ready)
        throw new Error("Reconnect and try again.");
      await run(current);
      return true;
    } catch (reason) {
      setEntryError(plainError(reason));
      return false;
    } finally {
      setEntryBusy(undefined);
    }
  };
  // Preparing the world and playing the departure run concurrently. Keep
  // input with the roster until both finish for the same server character.
  const selected = !!entering && entering.id === actor?.id;
  const canEnter =
    selected &&
    !entering.departing &&
    ready &&
    !loadingRef.current &&
    !loadFailure;
  useEffect(() => {
    if (!canEnter || enteredWorld || !entering) return;
    setEnteredWorld(true);
    // Announce only a completed Play. Browsing the roster also switches
    // characters. The visual cue never holds up input or world loading.
    void c?.reducers
      .arriveFromRoster({ characterId: entering.id })
      .catch(() => undefined);
    requestAnimationFrame(() => canvas.current?.focus());
  }, [canEnter, enteredWorld, c, entering]);
  // For the bar of the loading screen.
  useEffect(() => {
    if (enteredWorld) return;
    if (!ready) loadProgress.begin("connect");
    else {
      loadProgress.end("connect");
      loadProgress.begin("join");
    }
  }, [ready, enteredWorld]);
  const placed = ready && (acceptedInterior || !!evaBody);
  useEffect(() => {
    if (placed) loadProgress.end("join");
  }, [placed]);
  const outage =
    !enteredWorld || (ready && !paused)
      ? undefined
      : c
        ? "reconnecting"
        : "stopped";
  const worldEntryReportedRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const refused: EntryState | undefined =
      status === "offline" && connectionError.current === GAMEPLAY_BUSY
        ? { kind: "loading", error: GAMEPLAY_BUSY }
        : undefined;
    const report =
      !refused && enteredWorld && !line && !showingDeckLoad
        ? `world ${outage}`
        : undefined;
    if (report && worldEntryReportedRef.current === report) return;
    if (ready) wasReady.current = true;
    // The roster needs no world. It loads behind this screen for the active
    // character, and Play waits for it.
    const state: EntryState =
      refused ??
      line ??
      (enteredWorld && !showingDeckLoad
        ? { kind: "world" }
        : !showingDeckLoad && ready && c && !selected
          ? {
              kind: "character",
              starter: c.db.ownBackground.iter().next().value,
              characters: roster.read(c.db, {
                helmetOpen: evaSuitRow && !evaSuitRow.helmetSealed,
                location: evaBody
                  ? evaBody.systemId === HOME_SYSTEM
                    ? "Bosona"
                    : (STAR_SYSTEMS.find(
                        (system) => system.id === evaBody.systemId,
                      )?.name ?? "Deep space")
                  : stationVisit
                    ? stationHere?.name
                    : awaitingShip
                      ? "Deep space"
                      : undefined,
              }),
              activeId: actor?.id,
              limit: CHARACTER_SLOTS,
              busy: entryBusy,
              error: entryError || error,
              accountName,
            }
          : {
              kind: "loading",
              error:
                ready && loadFailure
                  ? failureText(loadFailure, downloads.state().failed)
                  : "",
              reconnecting: !ready && wasReady.current,
              destination,
              cancellable: ready && !showingDeckLoad,
            });
    worldEntryReportedRef.current = report;
    canvasElement.inert = state.kind !== "world" || !!outage;
    onPresentation({
      state,
      leaveGame: async () => {
        await connection.current?.reducers.signOutGame({});
      },
      outage,
      account: () => setServicePanel("account"),
      service: () => serviceDisplay.current,
      graphics: () => {
        const world = view.current ?? undefined;
        return (
          world && {
            picture: {
              value: world.getGraphicsSettings(),
              set: (patch) => world.setGraphicsSettings(patch),
            },
            graphics: {
              quality: () => world.qualityControls(),
              lights: world.getLocalLightBudget().limit,
              setLights: (limit) => world.setLocalLightLimit(limit),
              smoothing: {
                state: world.getAntialiasing(),
                set: (patch) => world.setAntialiasing(patch),
              },
            },
          }
        );
      },
      busy: () =>
        !!live.current.uiState.seated ||
        !!live.current.combatEnabled ||
        !!live.current.evaPhase ||
        !!live.current.transit ||
        cruise.active ||
        gui.current?.blocked() === true ||
        gui.current?.movementBlocked() === true,
      enter: (departing = false, holdWorld = departing) => {
        if (actor && !entryBusy) {
          enteringRef.current = true;
          setEntryError("");
          if (!worldStarted) loadProgress.begin("space");
          setEntering({ id: actor.id, departing, holdWorld });
        }
      },
      departed: () =>
        setEntering((pending) =>
          pending?.departing || pending?.holdWorld
            ? { ...pending, departing: false, holdWorld: false }
            : pending,
        ),
      arrive: () => view.current?.arriveFromRoster(),
      moving: () => heldKeys.current.size > 0,
      cancel: (reason) => {
        setEntering(undefined);
        if (reason) setEntryError(reason);
      },
      select: selectEntryCharacter,
      create: (name, look, choice) =>
        entryAction("create", async (current) => {
          const args = {
            ...choice,
            name,
            appearanceJson: JSON.stringify(look),
          };
          const request = JSON.stringify(args);
          if (lastCreation.current.request !== request)
            lastCreation.current = {
              request,
              operationId: createOperationId(),
            };
          await current.reducers.createWithBackground({
            ...args,
            operationId: lastCreation.current.operationId,
          });
        }),
      customize: (look) =>
        entryAction("save", async (current) => {
          const row = activeAppearance(current.db);
          if (!row) throw new Error("Character appearance is not ready.");
          await current.reducers.setCharacterAppearance({
            appearanceJson: JSON.stringify(look),
            expectedRevision: row.revision,
            operationId: createOperationId(),
          });
        }),
    });
  }, [
    status,
    line,
    error,
    entryError,
    entryBusy,
    entering,
    enteredWorld,
    outage,
    ready,
    revision,
    sharedAdmission,
    loadFailure,
    loadedSceneKey,
    worldReady,
    shownDeck,
    showingDeckLoad,
    destination,
    onPresentation,
    canvasElement,
  ]);
  // A crate in the own beam shows where it comes to stand when it is set down.
  const landingShown = useRef(false);
  useEffect(() => {
    // The cargo editor shows its own crate in the same way.
    if (servicePanel === "cargo") return;
    const db = connection.current?.isActive && connection.current.db;
    const landing = db ? tractorLanding(db) : undefined;
    if (landing) view.current?.previewCargo(landing.row, !landing.refusal);
    else if (landingShown.current) view.current?.clearCargoPreview();
    landingShown.current = !!landing;
  });
  // A crate in the own arms shows it all the time, also while one only looks round.
  const crateInArms =
    ownArms?.kind === "crate" &&
    !evaBody &&
    !stationVisit &&
    servicePanel !== "cargo"
      ? ownArms.startedMicros
      : undefined;
  useEffect(() => {
    if (crateInArms === undefined) return;
    const show = () => {
      const { landing } = live.current.carryNow();
      if (landing) view.current?.previewCargo(landing.row, !landing.refusal);
      else view.current?.clearCargoPreview();
    };
    show();
    const timer = setInterval(show, 90);
    return () => {
      clearInterval(timer);
      view.current?.clearCargoPreview();
    };
  }, [crateInArms]);
  // No React/DOM player interface: this child owns pointer/SDK lifecycles only.
  // One gesture serves both furnishing crates (owner only) and placed coloured
  // cargo containers, whose move access the server decides on submit.
  const cargoDeckId = constructionVisit?.deckId;
  useEffect(() => {
    const element = canvas.current;
    if (!element || !interior || seated || !ready || !constructionInstance)
      return;
    const crates = ownsCurrentShip ? placementBinding?.crates : undefined;
    const shipId = constructionInstance.id;
    const cargo = (id: string) => {
      const current = connection.current;
      return current?.isActive
        ? cargoDragTarget(shipCargoRows(current, shipId), id, cargoDeckId)
        : undefined;
    };
    const gesture = observeCrateDrag(
      element,
      () =>
        !!live.current.actor?.connected &&
        !entryBlocked.current &&
        !loadingRef.current &&
        !live.current.combatEnabled &&
        !servicePanelOpen.current &&
        !gui.current?.pointerBlocked(),
      (id, press, current) => {
        const containerId = cargo(id);
        if (containerId) {
          // Open the cargo editor already holding the press. No inspect panel.
          flushSync(() => {
            setSelectedObject(undefined);
            setObjectMenuAt(undefined);
            openServicePanel("cargo");
            cargoDrag.current = { containerId, press, current };
          });
          return;
        }
        const crate = crates?.get(id);
        if (!crate?.reachable(live.current.actor)) return;
        // Install pointer capture before another move or the release can arrive.
        flushSync(() => {
          setSelectedObject(undefined);
          setObjectMenuAt(undefined);
          setFurnishingEdit({
            placementId: id,
            name: crate.name,
            mode: "move",
            drag: { press, current },
          });
        });
      },
      (id) => {
        setObjectMenuAt(undefined);
        // A click keeps its usual meaning: cargo opens storage, crates inspect.
        if (id.startsWith("cargo:")) objectCommand("open-storage", id);
        else setSelectedObject(id);
      },
    );
    crateGesture.current = {
      ...gesture,
      defer: (id) => (!!crates?.has(id) || !!cargo(id)) && gesture.defer(id),
    };
    return () => {
      gesture.dispose();
      crateGesture.current = undefined;
    };
  }, [
    ownsCurrentShip,
    interior,
    seated,
    ready,
    constructionInstance?.id,
    cargoDeckId,
    placementBinding,
  ]);
  movementSync.endRender();
  if (appStarted !== undefined) frames.app(performance.now() - appStarted);
  return furnishingEdit?.mode === "move" &&
    constructionInstance &&
    c?.isActive &&
    ownsCurrentShip &&
    placementBinding ? (
    <FurnishingPlacement
      binding={placementBinding}
      key={`${constructionInstance.id}:${furnishingEdit.placementId}`}
      instance={constructionInstance}
      placementId={furnishingEdit.placementId}
      drag={furnishingEdit.drag}
      actor={actor}
      onRejected={setError}
      canvas={canvas.current}
      renderer={view.current ?? undefined}
      cancelRef={furnishingCancel}
      actionRef={placementAction}
      onState={setPlacementState}
      submit={submitFurnishing}
      close={closeFurnishingPlacement}
    />
  ) : null;
}
