import { stepSalvageDoors } from "./salvage-intake";
import { stationStructureFor } from "./station-plans";
import { mayAboard } from "./ship-crew-access";
import {
  hullMarksShown,
  surfaceDamage,
  surfaceDamageProjection,
} from "./surface-damage-tables";
import * as marks from "./surface-damage";
import {
  courseError,
  AUTO_TRANSIT_DISTANCE,
  LET_GO,
} from "@sidereal/sim/supercruise";
import { straightCruise } from "@sidereal/sim/ifcs";
import { MAX_SPACE_COORDINATE_METERS } from "@sidereal/sim/spatial-cells";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { SHIP_RIGHT } from "@sidereal/sim/passenger-admission";
import { characterPlace } from "./character-place-tables";
import { characterSight, deckAutoDoors } from "./character-sight-tables";
import { characterCargoReach } from "./character-cargo-reach-tables";
import {
  shipCell,
  shipPlace,
  shipPowerLevel,
  spaceContacts,
  shipVicinity,
  systemPlace,
  viewMark,
} from "./ship-place-tables";
import { shipRest } from "./ship-rest-tables";
import {
  autopilotStep,
  ownShipAutopilot as ownAutopilotView,
  startAutopilot,
  startDocking,
  startLockDocking,
  startUndocking,
  stopAutopilot,
} from "./ship-autopilot";
import { endShipAutopilot } from "./ship-autopilot-order";
import {
  ownShipAutopilotProjection,
  shipAutopilot,
} from "./ship-autopilot-tables";
import {
  ownRockAhead as ownRockAheadView,
  ownRockAheadProjection,
  rockLookout,
  shipRockAhead,
} from "./rock-ahead";
import {
  giantAsteroid,
  giantAsteroidPlan,
  nearbyGiantProjection,
} from "./giant-asteroids";
import {
  giantDiscovery,
  discoveryProjection,
  ownDiscoveries,
} from "./giant-discovery";
import { stepGiants } from "./giant-contents";
import { nearbyGiantsView, setGiantAsteroid } from "./giant-placing";
import * as captainTables from "./captain-tables";
import { visibleCaptains as visitingCaptains } from "./captain-places";
import * as freighters from "./freighters";
import { freighter, freighterSwitch, freighterTrip } from "./freighter-tables";
import * as radio from "./flight-calls";
import * as pirates from "./pirate-ships";
import * as patrols from "./patrol-ships";
import {
  ownPatrolNoticeProjection,
  patrolShip,
  stationPatrol,
} from "./patrol-tables";
import {
  ownPirateNoticeProjection,
  pirateBase,
  pirateShip,
} from "./pirate-tables";
import { shipRestOf, wakeShip, wakeShipAir } from "./ship-rest";
import { releaseAllControls } from "./input-release";
import {
  flightFittings,
  shipPart,
  shipPlan,
  checkShipParts,
  trustShipParts,
} from "./ship-parts-kept";
import { rememberingRows } from "./step-memory";
import { rememberingTables } from "./step-tables";
import { refreshSignals } from "./scanner-signals";
import { findPlaces, setWildGates } from "./hidden-places";
import { syncShipPlacesWithMotions } from "./ship-place";
import { syncOutlooks } from "./station-outlook";
import { lastingSecretRow, makeLastingSecret } from "./lasting-secret";
import * as chat from "./player-chat";
import { clean as plainText } from "./plain-text";
import * as crewPasses from "./crew-passes";
import * as crewReaders from "./crew-readers";
import * as shotsTold from "./ship-shots-told";
import * as combatTold from "./combat-told";
import * as crewLooks from "./crew-looks";
import * as crewSpots from "./crew-spots";
import * as areaPasses from "./area-passes";
import { areaPassSwitch, areaReady, shipArea } from "./area-pass-tables";
import {
  changeMarkKey,
  gatherMarkChance,
  scannerMarkKey,
} from "./scanner-marks";
import {
  scannerSight,
  shipBurnerMeter,
  shipBurnerShown,
  shipFuelMeter,
  shipPowerMeter,
  shipPingCharge,
  shipInstruments,
  shipFuelShown,
  shipEnginesShown,
  shipJetsShown,
  shipPlumes,
  shipTanksShown,
} from "./shown-figures-tables";
import {
  dropJets,
  saveAfterburner,
  shownBurner,
  shownThrottles,
} from "./shown-figures";
import * as shipFigures from "./ship-running";
import {
  shipCharge,
  shipRun,
  shipRunning,
  shipRunningOrder,
} from "./ship-running-tables";
import {
  checkSight,
  createShipSightBatch,
  flushShipSights,
  queueShipSight,
  syncSight,
  type ShipSightBatch,
} from "./character-sight";
import { checkAccess, watchedContext } from "./access-marks";
import {
  fillPlaces,
  saveCharacter,
  saveWalkStep,
  syncPlace,
  placedContext,
} from "./character-place";
import {
  activeCharacterSession,
  characterSelectionReceipt,
  activeCharacterProjection,
} from "./character-selection-tables";
import * as characterSelection from "./character-selection";
import {
  explorationAnchor,
  explorationChunk,
  explorationCursor,
  explorationFocus,
  explorationProjection,
  systemVisit,
} from "./exploration-tables";
import * as starChart from "./star-chart";
import {
  ownStarLaneProjection,
  ownStarSystemProjection,
} from "./star-chart-tables";
import * as exploration from "./exploration";
import {
  OCCUPY_CONTROL_STATION_ERROR,
  pilotRefusal,
} from "./pilot-intent-guard";
import { shipFurnishingState } from "./ship-furnishings-tables";
import { stepFixedCrateMigration } from "./migrate-fixed-crates";
import { editShipFurnishing as editFurnishing } from "./ship-furnishings";
import * as passengerViews from "./construction-passenger-views";
import { queueWayfarerFixedMainCorrection } from "./wayfarer-fixed-main-migration";
import * as crewStanceRules from "./crew-stance";
import { crewStance } from "./crew-stance-tables";
import * as crewWorkRules from "./crew-work";
import * as roster from "./roster-arrival";
import { stationPeopleSeenFromSpace } from "./station-outside";
import { crewWork } from "./crew-work-tables";
import * as crewCarryRules from "./crew-carry";
import { crewCarry, crewCarryStep } from "./crew-carry-tables";
import { ownRescueSuitProjection, rescueSuit } from "./rescue-suit-tables";
import * as rescueSuits from "./rescue-suit";
import * as crewPresentation from "./crew-presentation";
import * as rosterEquipment from "./roster-equipment";
import * as passengers from "./construction-passenger-authority";
import { commitFlightCharacter } from "./construction-flight-dirty";
import "./prefab-ship-spawners";
import {
  shipPolicy,
  shipOperatorOperation,
  shipWipeArchive,
} from "./ship-operator-tables";
import { sweepShipState } from "./ship-removal";
import { wipePlayerShips } from "./ship-wipe";
import {
  defensePlatform,
  defensePlatformBerth,
  factionStance,
  factionProjection,
  scannerContactProjection,
  targetIntelProjection,
  scannerPlotProjection,
} from "./faction-relations-tables";
import {
  installSentinel,
  restoreSentinel,
  stepDefensePlatforms,
} from "./defense-platform";
import {
  parkWatchShip,
  removeWatchShip,
  replaceWatchShip,
} from "./watch-ships";
import { shieldRangePulse } from "./shield-range";
import * as diplomacy from "./faction-relations";
import { issuePrefabShip } from "./ship-issue";
import { assignPrefabShip } from "./ship-assign";
import { installFactionFleet } from "./faction-fleet";
import { stockShipCargo, stockSlottedShipCargo } from "./ship-cargo-operator";
import { upgradePrefabShip } from "./ship-upgrade";
import {
  shipNewestWake,
  newestPlan,
  requestNewest,
  wakeNewest,
} from "./ships-newest";
import { replacePrefabShip } from "./ship-replace";
import {
  isAwaitingShip,
  onboardNewCharacter,
  setStarterPrefab,
} from "./ship-policy";
import { systemZone, shipZoneState, shipZoneProjection } from "./zone-tables";
import {
  areaRulesReader,
  stepZones,
  ownShipZones as readOwnShipZones,
} from "./zones";
import {
  systemMapDefinition,
  fieldAsteroid,
  systemMapEdit,
} from "./system-map-tables";
import {
  asteroidRockPiece,
  asteroidRockState,
  nearbyRockShapeProjection,
} from "./asteroid-field-tables";
import { quickIdentities } from "./identity-compare";
import { tablesWithoutQueryBuilder } from "./view-query-builder";
import { nearbyFieldRocksForMover, stepFieldRespawns } from "./asteroid-fields";
import { cruiseObstacles } from "./cruise-obstacles";
import {
  flightComputerOnline,
  hasFlightComputer,
  releaseInterruptedFlight,
  releaseOfflineFlight,
} from "./flight-computer";
import { endField } from "./supercruise";
import { cruiseArrival } from "./arrival-cruise";
import { endArrival } from "./arrival-flight";
import {
  nearbyFieldRockVeinProjection,
  ownShipMiningNoticeProjection,
  shipMiningBeam,
  shipMiningNotice,
  visibleMiningBeamProjection,
} from "./mining-tables";
import * as mining from "./mining";
import * as systemMap from "./system-map";
import { migrateSolarSystem } from "./solar-system-migration";
import { constructionCargoAssembly } from "./construction-cargo-assembly-tables";
import {
  constructionCargoGrid,
  constructionCargoPlacement,
  constructionCargoOperation,
} from "./construction-cargo-grid-tables";
import {
  wayfarerRefitReceipt,
  wayfarerRefitAttachment,
  wayfarerLiquidReceipt,
  personalStarterReceipt,
} from "./retired-tables";
import { constructionReviewOrigin } from "./construction-review-origin";
import * as nativeAirlock from "./construction-airlock";
import { compilePublishedNativeExternalAirlock } from "@sidereal/sim/construction-airlock-published";
import { preserveShipKit } from "./personal-kit";
import { gameShipAccess } from "./game-ship-access-tables";
import {
  gameShipAccessProjection,
  ownGameShipAccess as readGameShipAccess,
} from "./game-ship-access-authority";
import {
  constructionFlightBinding,
  constructionFlightFitting,
  constructionFlightStation,
  constructionFlightReceipt,
  constructionFlightCompiled,
  constructionFlightDirty,
} from "./construction-flight-tables";
import { constructionPilotSeat } from "./construction-pilot-tables";
import { constructionFlightReview } from "./construction-flight-review-tables";
import {
  authoredFlightProjection,
  authoredFlightFittingProjection,
  authoredFlightPowerFittingProjection,
  authoredFlightPhysicsProjection,
  authoredFlightActuatorProjection,
  ownAuthoredFlightPhysics as readAuthoredFlightPhysics,
  ownAuthoredFlightActuators as readAuthoredFlightActuators,
  ownAuthoredFlights as readAuthoredFlights,
  ownAuthoredFlightFittings as readAuthoredFlightFittings,
  ownAuthoredFlightPowerFittings as readAuthoredFlightPowerFittings,
} from "./construction-flight-views";
import { keptFlightDefinition } from "./construction-flight-resolver";
import {
  compileDirtyFlights,
  markFlightDirty,
} from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import * as starSystem from "./star-system";
import { gradeRollout } from "./grade-rollout";
import { applySystemFields, removeSystemField } from "./system-fields";
import { constructionFlightDamageEvent } from "./construction-flight-damage-tables";
import { constructionFlightConsumption } from "./construction-flight-consumption-tables";
import { recordFlightConsumption } from "./construction-flight-consumption";
import {
  constructionPassengerGrant,
  constructionPassengerVisit,
  constructionPassengerReceipt,
} from "./construction-passenger-tables";
import { consumeFlightDamage } from "./construction-flight-availability";
import {
  enterConstructionPilotAuthority,
  canConsumeConstructionPilot,
  canRecordConstructionPilot,
  recoverConstructionPilotAuthority,
  recoverPendingConstructionPilots,
} from "./construction-pilot-authority";
import {
  worldSystem,
  celestialMigrationReceipt,
  shipWorldMotion,
  shipMotion,
  shipTransit,
  shipAfterburner,
  systemBody,
  bodyWorldMotion,
  worldAdmission,
  worldJoinReceipt,
  legacyBodyAlias,
} from "./shared-world-tables";
import {
  shipDockingBoardingRequest,
  shipDockingLink,
  shipDockingReceipt,
} from "./eva-docking-tables";
import * as evaDocking from "./eva-docking";
import * as pings from "./sensor-ping";
import {
  shipSensorPing,
  shipSensorReturns,
  shipSensorWindow,
  ownPing,
  visiblePing,
} from "./sensor-ping-tables";
import * as runningDark from "./ship-running-dark";
import * as shipLampRules from "./ship-lamps";
import * as shipScreenRules from "./ship-screens";
import { ownShipScreensProjection, shipScreen } from "./ship-screen-tables";
import {
  shipLampAim,
  shipLamps,
  shipLampWish,
  visibleShipLampAimsProjection,
  visibleShipLampsProjection,
} from "./ship-lamps-tables";
import {
  fitShipCover as fitCover,
  visibleShipCovers as shipCoversSeen,
} from "./ship-covers";
import { shipCover, visibleShipCoversProjection } from "./ship-covers-tables";
import {
  shipWound,
  shipWoundDue,
  stepShipWounds,
  visibleShipWounds as shipWoundsSeen,
  visibleShipWoundsProjection,
} from "./ship-wounds";
import { characterStruck, ownStruckProjection } from "./first-shot-tables";
import { ownStruckView, stepStruck } from "./first-shot";
import {
  ownRunningDarkProjection,
  shipRunningDark,
  visibleRunningDarkProjection,
} from "./ship-running-dark-tables";
import { evaTetherLink, evaTetherReceipt } from "./eva-tether-tables";
import * as evaTether from "./eva-tether";
import * as sharedWorld from "./shared-world";
import * as sharedViews from "./shared-world-views";
import * as interiorVisibility from "./interior-visibility";
import * as visitorShip from "./visitor-ship";
import * as walkFloor from "./walk-floor";
import { emptyWindow, sampleSchedule } from "./simulation-stats";
import {
  lastStepMicros,
  saveStepWindow,
  sleepingSteps,
  STEP_MICROS,
  stepWindow,
  wakingSteps,
  noteStepBefore,
} from "./world-clock";
import { DRIFT, type Watch } from "./world-drift";
import { worldDrift } from "./world-drift-tables";
import {
  intentWalk,
  stepWalk,
  WALK_FRESH_MICROS,
  WALK_STEP_MICROS,
} from "@sidereal/sim/walking-catch-up";
import {
  clearPhysicsStepCursor,
  stepSharedWorld,
} from "./shared-world-physics";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import {
  constructionStairLink,
  constructionStairWalk,
  constructionStairReservation,
  constructionStairAudit,
} from "./construction-stairs-tables";
import * as inputControl from "./input-control";
import {
  inputControl as inputControlTable,
  inputControlCursor,
} from "./input-control-tables";
import * as nativePressure from "./construction-native-pressure";
import {
  constructionTraversalLink,
  constructionTraversal,
  constructionTraversalReservation,
  constructionTraversalClock,
  constructionTraversalAudit,
} from "./construction-traversal-tables";
import { compilePublishedNativePressureRoom } from "@sidereal/sim/construction-native-room-published";
import { constructionAtmosphere } from "./construction-atmosphere-tables";
import {
  constructionNativePressure,
  constructionAtmosphereClock,
} from "./construction-native-pressure-tables";
import * as constructionDoors from "./construction-doors";
import * as constructionInstances from "./construction-instances";
import { fillInstanceHeads } from "./construction-instance-head";
import * as construction from "./construction";
import * as shipDraftOps from "./ship-draft-ops";
import {
  shipVoxelDamage,
  shipVoxelRepairReceipt,
} from "./ship-voxel-damage-tables";
import { shipRepairBay } from "./repair-bay-tables";
import * as repairBay from "./repair-bay";
import * as shipVoxelDamageOps from "./ship-voxel-damage";
import {
  shipMountSlot,
  shipMountReceipt,
  shipMountSlotProjection,
} from "./ship-mounts-tables";
import * as shipMounts from "./ship-mounts";
import {
  shipMountActivation,
  shipMountTrace,
  mountTraceProjection,
  shipReserve,
  ownShotProjection,
  shipDefense,
  shipDefenseProjection,
  shipLastShot,
} from "./ship-mount-activation-tables";
import {
  shipAmmoSpent,
  shipLoadedTubes,
  loadedTubesProjection,
  shipAmmoTest,
  rearmProjection,
  rearmStationProjection,
} from "./ship-rearm-tables";
import * as rearm from "./ship-rearm";
import {
  shipMissileLock,
  shipWeaponCycle,
  shipWeaponCharge,
  shipBarrelProjection,
  missileLockProjection,
  shipRailCharge,
  shipFireGroupState,
  railChargeProjection,
  shipWeaponProjection,
} from "./ship-fire-control-tables";
import {
  shipMissileDue,
  shipMissileFlight,
  shipOrdnanceDown,
  shipOrdnanceImpact,
  shipOrdnanceOwner,
  ownOrdnanceProjection,
  missileFlightProjection,
  ordnanceImpactProjection,
  incomingMissileProjection,
} from "./ordnance-tables";
import * as missiles from "./missile-flight";
import * as areaFights from "./area-fights";
import * as rockShots from "./rock-shots";
import {
  shieldSector,
  shieldImpact,
  shieldImpactDue,
  shipDisruption,
  ownShipShieldsProjection,
  visibleShieldImpactsProjection,
} from "./shield-tables";
import * as shields from "./ship-shields";
import * as shipMountActivations from "./ship-mount-activation";
import {
  shipAttackQueue,
  shipAttackQueueProjection,
} from "./ship-attack-queue-tables";
import * as shipAttackQueues from "./ship-attack-queue";
import {
  shipServiceRoute,
  shipServiceFeedthrough,
  shipServiceGraphState,
  shipServiceRouteReceipt,
  shipServiceRouteProjection,
  shipServiceFeedthroughProjection,
  shipServiceGraphStateProjection,
} from "./ship-service-routes-tables";
import * as shipServiceRoutes from "./ship-service-routes";
import * as contentDefinitions from "./content-definitions";
import * as developer from "./developer";
import * as developerDefinitionReads from "./developer-definitions";
import * as developerDrafts from "./developer-drafts";
import * as developerLive from "./developer-live";
import {
  developerEconomy as readDeveloperEconomy,
  operatorSetPlayerLimit as setPlayerLimit,
  priced,
  readEconomy,
  visibleEconomy as visibleEconomyRows,
} from "./developer-economy";
import { developerShops as readDeveloperShops } from "./developer-shops";
import * as developerRead from "./developer-read";
import {
  developerSession,
  developerDraftTable,
  developerDraftStep,
} from "./developer-tables";
import {
  inventoryItemPin,
  combatActionPin,
} from "./item-definition-pin-tables";
import {
  componentCatalogSnapshot,
  interactionObjectPin,
} from "./component-catalog-tables";
import * as componentCatalog from "./component-catalog";
import * as itemDefinitionViews from "./item-definition-views";
import {
  playerTrade,
  tradeDecline,
  tradeNotice,
  tradeRecord,
  tradeStatus,
} from "./player-trade-tables";
import * as trades from "./player-trade";
import * as itemRollTables from "./item-roll-tables";
import * as itemBindings from "./item-binding";
import * as itemBindingTables from "./item-binding-tables";
import * as itemEffects from "./item-effects";
import * as itemEffectTables from "./item-effect-tables";
import { stepItemEffects } from "./item-effect-steps";
import * as itemRolls from "./item-rolls";
import { setItemLook } from "./gun-looks";
import { resyncItemDefinitions } from "./item-definition-resync";
import {
  contentDefinitionHead,
  contentDefinition,
  contentDefinitionReceipt,
  contentDefinitionUsage,
} from "./content-definition-tables";
import {
  constructionGrant,
  constructionDraft,
  constructionBlueprint,
  constructionReceipt,
  constructionInstance,
  constructionInstanceHead,
  constructionDeck,
  constructionLocation,
  constructionDoor,
} from "./construction-tables";
import * as auth from "./auth";
import {
  authSession,
  gameplayClient,
  gameReadAccess,
  retiredIdentity,
  identityLink,
} from "./auth-tables";
import { connectionPresence, connected, lastDisconnected } from "./presence";
import * as playerLine from "./player-line";
import {
  characterAppearance,
  appearanceReceipt,
  characterCreationReceipt,
} from "./appearance-tables";
import * as appearance from "./appearance";
import * as backgrounds from "./character-background";
import * as characterCreation from "./character-creation";
import { storageBinding } from "./storage-tables";
import {
  combatAim,
  weaponEnergy,
  combatReceipt,
  combatImpact,
  combatAction,
} from "./combat-tables";
import * as combat from "./combat";
import {
  characterActivity,
  characterPastPay,
  characterProgress,
  characterSkill,
  characterTalent,
  progressReceipt,
} from "./progression-tables";
import * as progression from "./progression";
import { medkitUse, medkitWait } from "./medkit-use-tables";
import * as abilityTables from "./ability-tables";
import * as airCaches from "./air-cache";
import * as placedGear from "./placed-gear";
import * as shipWakes from "./ship-wake";
import * as skillPacts from "./skill-pacts";
import * as abilities from "./abilities";
import * as droneForeman from "./drone-foreman";
import { effectsOf, ventedUntil } from "./ability-state";
import * as medkits from "./medkit-use";
import { roomFire, fireSpray, fireSceneProjection } from "./ship-fire-tables";
import * as fires from "./ship-fire";
import { handRepair, handRepairEnd } from "./hand-repair-tables";
import { workAtFieldBench } from "./field-bench";
import * as handRepairs from "./hand-repair";
import * as combatDamage from "./combat-damage";
import * as characterDeath from "./character-death";
import * as eva from "./eva";
import {
  evaBody,
  evaAirlockCycle,
  evaSuit,
  evaSuitReceipt,
  shipGravityState,
} from "./eva-tables";
import * as shipLogic from "./ship-logic";
import { shipLogicState, shipLogicTimer } from "./ship-logic-tables";
import {
  objectLifecycle,
  lifecycleEvent,
  lifecycleOutbox,
  lifecycleCursor,
} from "./lifecycle-tables";
import * as lifecycle from "./lifecycle";
import { characterVitals, shipComponentDamage } from "./combat-damage-tables";
import {
  shipSystemsState,
  shipSystemsDirty,
  shipSystemsClock,
} from "./ship-systems-tables";
import * as shipSystems from "./ship-systems";
import * as shipPower from "./ship-power";
import * as shipSwitches from "./ship-switches";
import {
  shipPropellant,
  shipPowerDevice,
  shipDeviceSwitch,
  shipReactorStart,
  shipPowerInstallation,
  shipPowerClock,
  shipPowerState,
} from "./ship-power-tables";
import { pilotLayoutReceipt } from "./pilot-layout-tables";
import { constrainLabDeck } from "@sidereal/content/pilot-layout";
import {
  interactionObject,
  clinicTimer,
  couchSeat,
  interactionReceipt,
} from "./interaction-tables";
import * as interactions from "./interactions";
import * as clinic from "./clinic";
import {
  characterUniformIssue,
  inventoryState,
  inventoryItem,
  inventoryContainer,
  inventoryHotbar,
  inventoryReceipt,
} from "./inventory-tables";
import {
  inventoryContainerScope,
  inventoryContainerSlotPolicy,
  inventoryItemMembership,
  instanceInventoryBinding,
  scopedInventoryReceipt,
  shipInventoryGrant,
} from "./scoped-inventory-tables";
import * as constructionInteractions from "./construction-interactions";
import * as scopedCargo from "./scoped-inventory-authority";
import {
  scopedCargoContainerProjection,
  scopedCargoItemProjection,
  scopedCargoSlotPolicyProjection,
  scopedCarriedRevisionProjection,
  shipInventoryGrantProjection,
} from "./scoped-inventory-tables";
import * as inventory from "./inventory";
import * as inventoryOperations from "./inventory-operations";
import * as inventoryConsumables from "./inventory-consumables";
import { fitSilencer } from "./silencers";
import * as inventoryLiquids from "./inventory-liquids";
import {
  shipCargoContainer,
  shipCargoReceipt,
  shipCargoContainerProjection,
  shipHoldCrane,
} from "./cargo-containers-tables";
import * as cargoContainers from "./cargo-containers";
import { fitShipStores } from "./ship-stores-fit";
import { refillSuitPropellant as refillSuitPropellantAction } from "./suit-propellant";
import { fillQuantumTank as fillQuantumTankAction } from "./jump-drive-parts";
import {
  buyShipFuel as buyShipFuelAction,
  ownDockedShipProjection,
  ownDockedShips as ownDockedShipsView,
} from "./ship-fuel-sale";
import {
  fillCanisterFromShip as fillCanisterFromShipAction,
  refuelShipFromCanister as refuelShipFromCanisterAction,
} from "./ship-propellant";
import {
  stationConveyorLane,
  stationConveyorReceipt,
  stationConveyorBinding,
  stationConveyorParcelItem,
} from "./station-conveyor-tables";
import {
  OPERATOR_IDENTITY_ENV_KEY,
  isShipOperator,
  validateShipOperatorConfig,
} from "./ship-operator";
import {
  stationInstance,
  stationRoomPolicy,
  stationVisitorAdmission,
  stationContainerPolicy,
  stationCommerceReceipt,
  characterWallet,
  ownCharacterWalletProjection,
} from "./station-hosting-tables";
import * as stationHosting from "./station-hosting";
import * as stationShops from "./station-shops";
import * as bulkSale from "./bulk-sale";
import * as yard from "./station-yard";
import * as yardSale from "./yard-sale";
import { stepOwnStationDefence } from "./own-station-defence";
import * as ownedStations from "./own-station";
import { stampHomePad as installHomePad, crossHomePad } from "./home-pad";
import * as ownStationTrade from "./own-station-trade";
import * as stationAlerts from "./own-station-alerts";
import * as ownStationTables from "./own-station-tables";
import * as shipCargoSale from "./ship-cargo-sale";
import { stepLockMaintenance } from "./station-lock-maintenance";
import { stepStationEconomy } from "./station-economy";
import { stepCaptains } from "./captains";
import {
  stepDeliveryShips,
  visibleDeliveryShips as visibleDeliveryShipRows,
} from "./station-delivery-ship";
import {
  stationDeliveryShip,
  visibleDeliveryShipProjection,
} from "./station-delivery-ship-tables";
import {
  stationDelivery,
  supplyStock,
  stationTradeNews,
  stationEconomy,
  stationStockChange,
  stationYard,
  economyFactor,
  economyState,
  visibleEconomyProjection,
  visibleTradeNewsProjection,
  visibleYardShipProjection,
  ownYardOfferProjection,
} from "./station-economy-tables";
import * as contraband from "./contraband";
import * as contrabandTables from "./contraband-tables";
import * as contrabandTrade from "./contraband-trade";
import * as law from "./law";
import * as lawAnswer from "./law-answer";
import * as substances from "./substances";
import { ownStationFreight as ownStationFreightRows } from "./station-freight";
import * as stationJobs from "./station-jobs";
import * as secondHand from "./second-hand";
import {
  stationSecondHand,
  visibleSecondHandProjection,
} from "./second-hand-tables";
import * as stationHauls from "./station-hauls";
import {
  stationHaul,
  visibleStationHaulProjection,
} from "./station-hauls-tables";
import * as stationOrders from "./station-orders";
import {
  stationOrder,
  visibleStationOrderProjection,
} from "./station-orders-tables";
import * as shipBuilding from "./ship-build";
import * as trials from "./draft-flight";
import * as shipBuildNew from "./ship-build-new";
import * as shipBuildQueueOps from "./ship-build-queue";
import * as hullPlansOps from "./hull-plans";
import {
  characterHullPlan,
  hullPlanReceipt,
  ownHullPlansProjection,
} from "./hull-plan-tables";
import {
  ownRepairOfferProjection,
  ownStationRepairOfferProjection,
  ownStationRepairReportProjection,
  stationRepairJob,
  ownShipBuildQueueProjection,
  shipBuild,
  shipBuildPolicy,
  shipBuildQueue,
  shipBuildWake,
  draftFlight,
  draftFlightState,
  shipExterior,
  shipIssue,
} from "./ship-build-tables";
import * as wallet from "./wallet";
import * as walletTables from "./wallet-tables";
import {
  ownBulkOfferProjection,
  ownCargoResaleOfferProjection,
  ownResaleOfferProjection,
  visibleStationDeliveryProjection,
  visibleStationPurseProjection,
  ownStationFreightProjection,
  stationDeliveryChoice,
  stationFreight,
  stationFreightOrigin,
  stationShopState,
  stationShopStock,
  visibleShopShelfProjection,
  visibleStationShopProjection,
} from "./station-shops-tables";
import { SHOP_TEST_PLAN_ENV_KEY } from "./station-shop-place";
import * as stationHull from "./station-hull";
import * as stationRooms from "./station-room-views";
import * as stationPlan from "./station-plan-host";
import * as stationPlanTables from "./station-plan-tables";
import * as stationPower from "./station-power";
import * as stationPowerTables from "./station-power-tables";
import * as stationDefenceTables from "./station-defence-tables";
import * as stationDefence from "./station-defence";
import { stepStationGuns } from "./station-guns";
import * as hangarGuests from "./hangar-guests";
import { stepStationGunStores } from "./station-gun-stores";
import * as stationDocking from "./station-docking";
import * as stationDockingTables from "./station-docking-tables";
import * as stationAirlock from "./station-airlock";
import * as stationHatches from "./station-hatches";
import * as stationCargo from "./station-cargo";
import * as stationCargoTables from "./station-cargo-tables";
import * as stationCranes from "./station-cranes";
import * as stationCranesTables from "./station-cranes-tables";
import { isShipClamped } from "./station-berths";
import { collectArenaPrize as collectPrize } from "./arena-prize-desk";
import { ownArenaPrizes as readArenaPrizes } from "./arena-prizes";
import * as drones from "./drones";
import * as droneTables from "./drones-tables";
import * as research from "./research";
import * as researchTables from "./research-tables";
import * as stationSight from "./station-sight";
import * as stationSightTables from "./station-sight-tables";
import * as screenFeedTables from "./screen-feed-tables";
import * as screenUseRules from "./screen-use";
import * as screenFeeds from "./screen-feeds";
import * as stationAlarm from "./station-alarm";
import * as stationMap from "./station-map";
import * as stationState from "./station-state";
import * as stationStateTables from "./station-state-tables";
import {
  characterStationMap,
  ownStationMapProjection,
} from "./station-map-tables";
import * as hazards from "./ship-hazards";
import {
  shipLightning,
  visibleShipLightningProjection,
} from "./ship-hazard-tables";
import {
  ownShipRadiationProjection,
  shipRadiation,
  characterRadiation,
} from "./star-radiation-tables";
import * as dialogues from "./rules/dialogues";
import * as quests from "./rules/quests";
import * as stationWork from "./rules/work";
import * as reactions from "./rules/reactions";
import * as scenes from "./rules/scenes";
import * as ruleTables from "./rules/tables";
import * as knowledge from "./rules/knowledge";
import * as knowledgeTables from "./rules/knowledge-tables";
import * as armoury from "./armoury";
import * as armouryTables from "./armoury-tables";
import * as factoryCranes from "./factory-cranes";
import * as factoryBuilding from "./factory-building";
import * as buildingMetal from "./building-metal";
import * as gunLockers from "./gun-lockers";
import * as ammoStores from "./ship-ammo-stores";
import * as stationRacks from "./station-racks";
import * as stationRacksTables from "./station-racks-tables";
import * as factoryLines from "./factory-lines";
import * as factoryTables from "./factory-line-tables";
import { expirePasses } from "./station-lock-rights";
import * as locks from "./station-locks";
import * as lockTables from "./station-lock-tables";
import * as stationWays from "./station-ways";
import * as stationWaysTables from "./station-ways-tables";
import {
  transitGateStructure,
  transitGateState,
  transitGateReceipt,
  visibleTransitGateProjection,
} from "./transit-gate-tables";
import { shipTow, visibleShipTowProjection } from "./ship-tow-tables";
import * as shipTows from "./ship-tow";
import { isJumpDriveActivePhase } from "@sidereal/sim/jump-drive";
import {
  shipJumpDrive,
  shipJumpDriveReceipt,
  visibleShipJumpDriveProjection,
} from "./jump-drive-tables";
import { admitCall, answered, isOwnStep, refusalOf } from "./call-guard";
import {
  shipArrival,
  shipArrivalRocks,
  arrivalProjection,
} from "./arrival-tables";
import { arrivalReady } from "./arrival-ready";
import { ownArrivalScenery as arrivalScenery } from "./arrival-scenery";
import * as jumpDrive from "./jump-drive";
import { makeRoomForReceipt, pruneExpiredReceipts } from "./receipt-limits";
import { isShipInTheLight } from "./gate-hold";
import * as transitGate from "./transit-gate";
import {
  prefabCompartmentAtmosphere,
  compartmentVentReceipt,
  shipAtmosphereProjection,
} from "./compartment-pressure-tables";
import * as compartmentPressure from "./compartment-pressure";
import { tractorBeamLink, tractorBeamReceipt } from "./tractor-beam-tables";
import * as tractorBeam from "./tractor-beam";
import {
  salvageContainer,
  salvageReceipt,
  scrapPending,
  shipPieceShed,
  shipSalvageBeam,
  salvageIntake,
  salvageDoor,
  shipSalvageDrone,
  visibleShipSalvageDroneProjection,
} from "./salvage-tables";
import * as derelicts from "./derelict-salvage";
import * as salvage from "./salvage";
import { dropScrap } from "./scrap";
import {
  collectSalvage as collect,
  stepShipSalvageBeams,
} from "./ship-salvage-beam";
import {
  shipPickupQueue,
  pickupQueueProjection,
} from "./ship-pickup-queue-tables";
import * as pickups from "./ship-pickup-queue";
import {
  collectSalvageByDrone as collectByDrone,
  stepShipSalvageDrones,
  visibleShipSalvageDrones as visibleSalvageDrones,
} from "./ship-salvage-drone";
import { ScheduleAt, Timestamp, type Infer } from "spacetimedb";
import {
  schema,
  table,
  t,
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { walk, assertRevision } from "@sidereal/sim";
import { CABIN_COLLIDERS } from "@sidereal/content/interior";
import { bodyDiscoverable } from "@sidereal/content/space";
import { actuatorOutput, spaceBody } from "./space";
import { noticeForeignMotions, shipMotionOf, everyShipIn } from "./ship-motion";
const character = table(
  {
    name: "character",
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    owner: t.identity(),
    name: t.string(),
    shipId: t.string(),
    localX: t.f64(),
    localY: t.f64(),
    connected: t.bool(),
    sprinting: t.bool().default(false),
  },
);
const ship = table(
  {
    name: "ship",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    id: t.string().primaryKey(),
    owner: t.identity(),
    name: t.string(),
    revision: t.u64(),
    x: t.f64(),
    y: t.f64(),
    vx: t.f64(),
    vy: t.f64(),
    heading: t.f64(),
    omega: t.f64(),
    massKg: t.f64(),
    thrustN: t.f64(),
    turnAcceleration: t.f64(),
    tick: t.u64(),
  },
);
const station = table(
  { name: "station" },
  {
    id: t.string().primaryKey(),
    shipId: t.string().unique(),
    occupantId: t.option(t.string()),
    localX: t.f64(),
    localY: t.f64(),
    operational: t.bool(),
  },
);
const input = table(
  { name: "input" },
  {
    characterId: t.string().primaryKey(),
    sequence: t.u64(),
    throttle: t.f64(),
    turn: t.f64(),
    dx: t.f64(),
    dy: t.f64(),
    updatedMicros: t.u64(),
    sprint: t.bool().default(false),
    /** Walking time a held key is still owed after a stall (walking-catch-up.ts). */
    walkOwedMicros: t.u64().default(0n),
    /** The ship or station in whose directions dx and dy are; "" is unknown (walk-floor.ts). */
    walkFloorId: t.string().default(""),
    /** Walking time that repeats of a held key have earned and nobody has walked yet: `settleWalk`. */
    walkDueMicros: t.u64().default(0n),
    /** Held Space brake at the helm. Rechecked against seat, lease, power and grants each tick. */
    brake: t.bool().default(false),
  },
);
const editReceipt = table(
  {
    name: "edit_receipt",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    id: t.string().primaryKey(),
    owner: t.identity(),
    shipId: t.string(),
    revision: t.u64(),
    name: t.string(),
    createdMicros: t.u64(),
  },
);
/** Not written since #558: `world_step` has these figures. It counts until that has a row. */
const simulationWindow = table(
  { name: "simulation_window" },
  {
    id: t.u8().primaryKey(),
    last: t.u64(),
    elapsed: t.f64(),
    count: t.u32(),
    peak: t.f64(),
    missed: t.f64(),
    overloads: t.u32(),
    steps: t.u32(),
    impacts: t.u32(),
    /** Physics steps run since this column exists; coasting bodies count from it. */
    physicsSteps: t.u32().default(0),
    /** Monotonic count of completed world steps (#508). */
    completedSteps: t.u32().default(0),
  },
);
/** The one row written on every world step, so it is as small as it can be. `last` is that step's
 * time, which ship power, physics, platform scans and walking all read instead of storing their
 * own (#501). The rest are the statistics of the last 20 steps at most. */
const worldStep = table(
  { name: "world_step" },
  {
    id: t.u8().primaryKey(),
    last: t.u64(),
    elapsed: t.f32(),
    count: t.u8(),
    peak: t.f32(),
    missed: t.f32(),
    overloads: t.u8(),
    steps: t.u8(),
    impacts: t.u32(),
    /** Physics steps run since #501; coasting bodies count from it. */
    physicsSteps: t.u32(),
    /** Monotonic count of completed world steps (#508). */
    completedSteps: t.u32().default(0),
  },
);
const simulationSample = table(
  { name: "simulation_sample" },
  {
    id: t.u8().primaryKey(),
    tick: t.u64(),
    tickHz: t.f64(),
    physicsHz: t.f64(),
    meanMs: t.f64(),
    peakMs: t.f64(),
    missedTicks: t.f64(),
    overloadedSteps: t.u32(),
    bodies: t.u32(),
    impacts: t.u32(),
  },
);
const movementTimer = table(
  { name: "movement_timer" },
  { scheduledId: t.u64().primaryKey().autoInc(), scheduledAt: t.scheduleAt() },
);
const tractorBeamMotion = table(
  { name: "tractor_beam_motion" },
  {
    characterId: t.string().primaryKey(),
    vx: t.f64(),
    vy: t.f64(),
    vz: t.f64(),
    lastStepMicros: t.u64(),
  },
);
const salvageExpirySchedule = table(
  {
    name: "salvage_expiry_schedule",
    indexes: [
      {
        accessor: "by_expires",
        algorithm: "btree",
        columns: ["expiresMicros"],
      },
    ],
  },
  {
    salvageId: t.string().primaryKey(),
    expiresMicros: t.u64(),
  },
);
const salvageExpiryCursor = table(
  { name: "salvage_expiry_cursor" },
  {
    id: t.u32().primaryKey(),
    skipCount: t.u64(),
  },
);
const db = schema(
  {
    evaBody,
    evaAirlockCycle,
    evaSuit,
    evaSuitReceipt,
    shipGravityState,
    prefabCompartmentAtmosphere,
    compartmentVentReceipt,
    shipLogicState,
    shipLogicTimer,
    systemZone,
    shipZoneState,
    constructionCargoAssembly,
    constructionCargoGrid,
    constructionCargoPlacement,
    constructionCargoOperation,
    wayfarerRefitReceipt,
    wayfarerRefitAttachment,
    wayfarerLiquidReceipt,
    personalStarterReceipt,
    gameShipAccess,
    constructionFlightBinding,
    constructionFlightFitting,
    constructionFlightStation,
    constructionFlightReceipt,
    constructionFlightCompiled,
    constructionFlightDirty,
    constructionFlightDamageEvent,
    constructionFlightConsumption,
    constructionPassengerGrant,
    constructionPassengerVisit,
    constructionPassengerReceipt,
    constructionPilotSeat,
    constructionFlightReview,
    systemMapDefinition,
    systemMapEdit,
    fieldAsteroid,
    asteroidRockState,
    asteroidRockPiece,
    shipMiningBeam,
    shipMiningNotice,
    worldSystem,
    celestialMigrationReceipt,
    shipWorldMotion,
    shipMotion,
    shipTransit,
    shipAutopilot,
    shipRockAhead,
    giantAsteroid,
    giantAsteroidPlan,
    giantDiscovery,
    pirateBase,
    pirateShip,
    merchantCaptain: captainTables.merchantCaptain,
    captainMemory: captainTables.captainMemory,
    factionPurse: captainTables.factionPurse,
    freighterSwitch,
    freighter,
    freighterTrip,
    stationPatrol,
    patrolShip,
    shipAfterburner,
    systemBody,
    bodyWorldMotion,
    explorationAnchor,
    explorationChunk,
    explorationCursor,
    explorationFocus,
    systemVisit,
    worldAdmission,
    worldJoinReceipt,
    legacyBodyAlias,
    constructionStairLink,
    constructionStairWalk,
    constructionStairReservation,
    constructionStairAudit,
    inputControl: inputControlTable,
    inputControlCursor,
    constructionTraversalLink,
    constructionTraversal,
    constructionTraversalReservation,
    constructionTraversalClock,
    constructionTraversalAudit,
    constructionAtmosphere,
    constructionNativePressure,
    constructionAtmosphereClock,
    constructionGrant,
    constructionDraft,
    constructionBlueprint,
    constructionReceipt,
    constructionInstance,
    constructionInstanceHead,
    constructionDeck,
    constructionLocation,
    constructionDoor,
    connectionPresence,
    authSession,
    gameplayClient,
    gameReadAccess,
    playerLimit: playerLine.playerLimit,
    playerLineState: playerLine.playerLineState,
    slowSteps: playerLine.slowSteps,
    playerPlace: playerLine.playerPlace,
    waitingProof: playerLine.waitingProof,
    retiredIdentity,
    identityLink,
    characterAppearance,
    appearanceReceipt,
    characterCreationReceipt,
    characterBackground: backgrounds.characterBackground,
    storageBinding,
    combatAim,
    weaponEnergy,
    combatReceipt,
    combatImpact,
    combatAction,
    characterVitals,
    characterStruck,
    hullMarksShown,
    surfaceDamage,
    shipComponentDamage,
    shipVoxelDamage,
    shipVoxelRepairReceipt,
    shipRepairBay,
    shipMountSlot,
    shipMountReceipt,
    shipMissileFlight,
    shipMissileDue,
    shipOrdnanceDown,
    shipOrdnanceImpact,
    shipOrdnanceOwner,
    shieldSector,
    shipRadiation,
    characterRadiation,
    shipLightning,
    shieldImpact,
    shieldImpactDue,
    shipDisruption,
    shipMountActivation,
    shipMountTrace,
    shipTraceTold: shotsTold.shipTraceTold,
    shipBarrelTold: shotsTold.shipBarrelTold,
    shipShotDue: shotsTold.shipShotDue,
    shipLoadedTubes,
    shipAmmoSpent,
    shipAmmoTest,
    shipMissileLock,
    shipWeaponCycle,
    shipWeaponCharge,
    shipRailCharge,
    shipFireGroupState,
    shipReserve,
    defensePlatform,
    defensePlatformBerth,
    factionStance,
    shipDefense,
    shipLastShot,
    shipServiceRoute,
    shipServiceFeedthrough,
    shipServiceGraphState,
    shipServiceRouteReceipt,
    shipSystemsState,
    shipSystemsDirty,
    shipSystemsClock,
    shipPropellant,
    shipPowerDevice,
    shipDeviceSwitch,
    shipReactorStart,
    shipPowerInstallation,
    shipPowerClock,
    shipPowerState,
    shipRun,
    shipRunning,
    shipRunningDark,
    shipSensorPing,
    shipSensorReturns,
    shipSensorWindow,
    shipLamps,
    shipLampAim,
    shipLampWish,
    shipCover,
    shipScreen,
    screenUse: screenUseRules.screenUse,
    shipCharge,
    shipRunningOrder,
    pilotLayoutReceipt,
    interactionObject,
    couchSeat,
    clinicTimer,
    interactionReceipt,
    characterUniformIssue,
    inventoryState,
    inventoryItem,
    inventoryContainer,
    inventoryHotbar,
    inventoryReceipt,
    inventoryContainerScope,
    inventoryContainerSlotPolicy,
    inventoryItemMembership,
    instanceInventoryBinding,
    scopedInventoryReceipt,
    shipInventoryGrant,
    shipCargoContainer,
    shipCargoReceipt,
    shipHoldCrane,
    tractorBeamLink,
    tractorBeamReceipt,
    tractorBeamMotion,
    salvageContainer,
    salvageReceipt,
    salvageExpirySchedule,
    salvageExpiryCursor,
    shipPieceShed,
    scrapPending,
    shipSalvageBeam,
    salvageIntake,
    salvageDoor,
    derelictOrders: derelicts.derelictOrders,
    shipSalvageDrone,
    shipPickupQueue,
    stationConveyorLane,
    stationConveyorReceipt,
    stationConveyorBinding,
    stationConveyorParcelItem,
    constructionReviewOrigin,
    constructionAirlock: nativeAirlock.constructionAirlock,
    shipFurnishingState,
    constructionInteractionBinding:
      constructionInteractions.constructionInteractionBinding,
    character,
    characterPlace,
    characterSight,
    deckAutoDoors,
    characterCargoReach,
    shipPlace,
    shipCell,
    systemPlace,
    spaceContacts,
    shipVicinity,
    viewMark,
    scannerMarkKey,
    lastingSecretRow,
    chatLine: chat.chatLine,
    chatWriter: chat.chatWriter,
    crewPassSwitch: crewPasses.crewPassSwitch,
    crewReady: crewPasses.crewReady,
    rosterArrival: roster.rosterArrival,
    stationSeen: crewPasses.stationSeen,
    crewLook: crewLooks.crewLook,
    crewDeed: crewLooks.crewDeed,
    crewSpot: crewSpots.crewSpot,
    crewSpotRoom: crewSpots.crewSpotRoom,
    crewPassGroup: crewReaders.crewPassGroup,
    crewReader: crewReaders.crewReader,
    areaPassSwitch,
    areaReady,
    shipArea,
    shipPowerLevel,
    shipRest,
    shipBurnerShown,
    shipBurnerMeter,
    shipFuelShown,
    shipFuelMeter,
    shipPowerMeter,
    shipPingCharge,
    shipInstruments,
    shipTanksShown,
    shipJetsShown,
    shipEnginesShown,
    shipPlumes,
    scannerSight,
    activeCharacterSession,
    characterSelectionReceipt,
    ship,
    station,
    input,
    editReceipt,
    simulationWindow,
    worldStep,
    worldDrift,
    simulationSample,
    movementTimer,
    spaceBody,
    actuatorOutput,
    shipPolicy,
    shipOperatorOperation,
    shipWipeArchive,
    objectLifecycle,
    lifecycleEvent,
    lifecycleOutbox,
    lifecycleCursor,
    contentDefinitionHead,
    contentDefinition,
    contentDefinitionReceipt,
    contentDefinitionUsage,
    inventoryItemPin,
    playerTrade,
    tradeDecline,
    tradeNotice,
    tradeRecord,
    ...itemRollTables,
    ...itemBindingTables,
    ...itemEffectTables,
    combatActionPin,
    componentCatalogSnapshot,
    interactionObjectPin,
    shipDockingBoardingRequest,
    shipDockingLink,
    shipDockingReceipt,
    evaTetherLink,
    evaTetherReceipt,
    stationInstance,
    stationPlanHost: stationPlanTables.stationPlanHost,
    stationTester: stationPlanTables.stationTester,
    stationFound: stationPlanTables.stationFound,
    stationVisit: stationPlanTables.stationVisit,
    stationOutlook: stationPlanTables.stationOutlook,
    stationSight: stationPlanTables.stationSight,
    stationBerthClaim: stationDockingTables.stationBerthClaim,
    stationBerthState: stationDockingTables.stationBerthState,
    hangarGuest: stationDockingTables.hangarGuest,
    stationHatch: stationDockingTables.stationHatch,
    stationCargoRelease: stationCargoTables.stationCargoRelease,
    stationBeamJob: stationCargoTables.stationBeamJob,
    stationCrate: stationCargoTables.stationCrate,
    stationCrane: stationCranesTables.stationCrane,
    stationCraneOrders: stationCranesTables.stationCraneOrders,
    droneArena: droneTables.droneArena,
    droneGroup: droneTables.droneGroup,
    arenaPrize: droneTables.arenaPrize,
    characterBlueprint: researchTables.characterBlueprint,
    researchJob: researchTables.researchJob,
    stationDrone: droneTables.stationDrone,
    droneScore: droneTables.droneScore,
    droneBoard: droneTables.droneBoard,
    arenaFighter: droneTables.arenaFighter,
    watchPerson: droneTables.watchPerson,
    watchSignalState: droneTables.watchSignalState,
    witnessReport: stationSightTables.witnessReport,
    stationNotice: stationSightTables.stationNotice,
    stationCameraFault: stationSightTables.stationCameraFault,
    stationAlarm: stationSightTables.stationAlarm,
    characterStationMap,
    stationState: stationStateTables.stationState,
    stationCameraWatch: stationSightTables.stationCameraWatch,
    stationScreenPick: screenFeedTables.stationScreenPick,
    stationScreenWatch: screenFeedTables.stationScreenWatch,
    stationScreenRoom: screenFeedTables.stationScreenRoom,
    ruleState: ruleTables.ruleState,
    personNote: ruleTables.personNote,
    characterQuest: ruleTables.characterQuest,
    stationWork: ruleTables.stationWork,
    ruleReceipt: ruleTables.ruleReceipt,
    activeDialogue: ruleTables.activeDialogue,
    activeScene: ruleTables.activeScene,
    ruleHealth: ruleTables.ruleHealth,
    ruleTrace: ruleTables.ruleTrace,
    characterFact: knowledgeTables.characterFact,
    characterLead: knowledgeTables.characterLead,
    activeReading: knowledgeTables.activeReading,
    activeHearing: knowledgeTables.activeHearing,
    armouryCopy: armouryTables.armouryCopy,
    armouryRounds: armouryTables.armouryRounds,
    stationRackGuest: stationRacksTables.stationRackGuest,
    stationRackTimer: stationRacksTables.stationRackTimer,
    lockSession: lockTables.lockSession,
    lockCircuit: lockTables.lockCircuit,
    areaWarning: lockTables.areaWarning,
    stationStanding: lockTables.stationStanding,
    lockTaking: lockTables.lockTaking,
    lockWork: lockTables.lockWork,
    lockWear: lockTables.lockWear,
    lockFocus: lockTables.lockFocus,
    lockRestock: lockTables.lockRestock,
    brokenLock: lockTables.brokenLock,
    accessCard: lockTables.accessCard,
    accessPass: lockTables.accessPass,
    propertyLock: lockTables.propertyLock,
    stationDoorState: stationWaysTables.stationDoorState,
    stationLiftState: stationWaysTables.stationLiftState,
    stationGateState: stationWaysTables.stationGateState,
    stationRoomFight: stationWaysTables.stationRoomFight,
    factoryLine: factoryTables.factoryLine,
    factoryRun: factoryTables.factoryRun,
    factoryStore: factoryTables.factoryStore,
    factoryWake: factoryTables.factoryWake,
    factoryLoad: factoryTables.factoryLoad,
    factoryOrder: factoryTables.factoryOrder,
    factoryBuild: factoryTables.factoryBuild,
    factoryCrane: factoryTables.factoryCrane,
    stationPower: stationPowerTables.stationPower,
    stationPowerDevice: stationPowerTables.stationPowerDevice,
    stationPowerFault: stationPowerTables.stationPowerFault,
    stationSectionPower: stationPowerTables.stationSectionPower,
    stationAttacker: stationDefenceTables.stationAttacker,
    stationCaution: stationDefenceTables.stationCaution,
    shipWitness: stationDefenceTables.shipWitness,
    stationRoomPolicy,
    stationVisitorAdmission,
    stationContainerPolicy,
    stationCommerceReceipt,
    characterWallet,
    transitGateStructure,
    transitGateState,
    transitGateReceipt,
    shipTow,
    rescueSuit,
    shipArrival,
    shipArrivalRocks,
    shipJumpDrive,
    shipJumpDriveReceipt,
    medkitUse,
    medkitWait,
    ...abilityTables,
    shipWound,
    shipWoundDue,
    roomFire,
    fireSpray,
    handRepair,
    handRepairEnd,
    stationShopStock,
    stationShopState,
    stationEconomy,
    stationDelivery,
    supplyStock,
    stationTradeNews,
    stationDeliveryShip,
    stationYard,
    ownStation: ownStationTables.ownStation,
    stationAttackReport: ownStationTables.stationAttackReport,
    stationOrder,
    stationHaul,
    stationSecondHand,
    stationStockChange,
    stationDeliveryChoice,
    stationFreight,
    stationFreightOrigin,
    shipBuild,
    shipBuildPolicy,
    shipBuildQueue,
    stationRepairJob,
    shipBuildWake,
    draftFlight,
    draftFlightState,
    shipNewestWake,
    shipExterior,
    shipIssue,
    characterHullPlan,
    hullPlanReceipt,
    substanceState: contrabandTables.substanceState,
    scanPass: contrabandTables.scanPass,
    lawRecord: contrabandTables.lawRecord,
    lawCase: contrabandTables.lawCase,
    contrabandDemand: contrabandTables.contrabandDemand,
    contrabandReach: contrabandTables.contrabandReach,
    characterCurrency: walletTables.characterCurrency,
    currencyChange: walletTables.currencyChange,
    characterJob: walletTables.characterJob,
    characterProgress,
    characterSkill,
    characterTalent,
    characterActivity,
    characterPastPay,
    progressReceipt,
    crewStance,
    crewWork,
    crewCarry,
    crewCarryStep,
    developerSession,
    developerDraft: developerDraftTable,
    developerDraftStep,
    economyFactor,
    economyState,
    shipAttackQueue,
  },
  {
    env: {
      [SHOP_TEST_PLAN_ENV_KEY]: t.option(t.string()),
      SIDEREAL_TEST_REPAIR_STOCK: t.option(t.string()),
      [OPERATOR_IDENTITY_ENV_KEY]: t.option(t.string()),
    },
  },
);
/** The one reducer that settles the walk itself. */
let walkCommand: unknown;
const settlesWalk = <F>(run: F) => ((walkCommand = run), run);
// Every reducer writes through tables that move the marks of who may see what (access-marks.ts), asks
// for the same row only once (step-tables.ts), and works with the prices of today (developer-economy.ts).
for (const kind of [
  "reducer",
  "init",
  "clientConnected",
  "clientDisconnected",
] as const) {
  const define = db[kind].bind(db) as (...args: unknown[]) => unknown;
  Object.assign(db, {
    [kind]: (...args: unknown[]) => {
      const run = args.pop() as (ctx: object, args: unknown) => unknown;
      return define(
        ...args,
        (ctx: Parameters<typeof watchedContext>[0], sent: unknown) => {
          readEconomy(ctx.db);
          if (kind === "reducer" && !admitCall(ctx as WorldContext, sent)) {
            // The client must never treat a silently dropped claim as admission.
            if (run === auth.claimGameplay)
              throw new SenderError("Game admission delayed");
            return;
          }
          const watched = watchedContext(ctx);
          try {
            return rememberingTables(watched, () => {
              if (kind !== "init" && run !== walkCommand)
                settleWalk(watched as WorldContext);
              return run(watched, sent);
            });
          } catch (error) {
            throw kind === "reducer" && !isOwnStep(ctx as WorldContext)
              ? refusalOf(error)
              : error;
          }
        },
      );
    },
  });
}
{
  const define = db.procedure.bind(db) as (...args: unknown[]) => unknown;
  Object.assign(db, {
    procedure: (...args: unknown[]) => {
      const run = args.pop() as Parameters<typeof answered>[0],
        returns = args.at(-1) as { algebraicType: { tag: string } };
      return define(
        ...args,
        answered(run, returns.algebraicType.tag === "Array"),
      );
    },
  });
}
export default db;
const TABLES = tablesWithoutQueryBuilder(db.schemaType);
/** Wrap a world action a dead character may not take (move, interact, pilot, use inventory). */
const alive =
  <C extends Parameters<typeof combatDamage.requireAlive>[0], A>(
    action: (ctx: C, args: A) => void,
  ) =>
  (ctx: C, args: A) => {
    combatDamage.requireAlive(ctx);
    action(ctx, args);
  };
/** For work that is done beside a talk: whoever stands there knows of it. */
const thenTalk =
  <C extends Parameters<typeof dialogues.refreshTalk>[0], A>(
    action: (ctx: C, args: A) => void,
  ) =>
  (ctx: C, args: A) => {
    action(ctx, args);
    dialogues.refreshTalk(ctx);
  };
/** Wrap an action callable either by the deployment operator or a live game character. */
const operatorOrGameAction = <A>(
  action: Parameters<typeof auth.gameAction<A>>[0],
) => {
  const gated = auth.gameAction(alive(action));
  return (ctx: Parameters<typeof gated>[0], args: A) => {
    if (isShipOperator(ctx)) {
      action(ctx, args);
      return;
    }
    gated(ctx, args);
  };
};
export const ownAppearance = db.view(
  { name: "own_appearance", public: true },
  t.array(appearance.appearanceProjection),
  auth.gameView(appearance.ownAppearance),
);
export const setCharacterAppearance = db.reducer(
  {
    appearanceJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(appearance.setCharacterAppearance),
);
export const createCrewCharacter = db.reducer(
  {
    name: t.string(),
    appearanceJson: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(characterCreation.createCrewCharacter),
);
export const createWithBackground = db.reducer(
  {
    name: t.string(),
    appearanceJson: t.string(),
    operationId: t.string(),
    story: t.string(),
    faction: t.string(),
    perk: t.string(),
    offer: t.string(),
  },
  auth.gameAction((ctx, args) =>
    characterCreation.createCrewCharacter(ctx, args, args),
  ),
);
export const chooseBackground = db.reducer(
  {
    characterId: t.string(),
    operationId: t.string(),
    story: t.string(),
    faction: t.string(),
  },
  auth.gameAction(backgrounds.chooseBackground),
);
export const ownBackground = db.view(
  { name: "own_background", public: true },
  t.array(backgrounds.backgroundProjection),
  auth.gameView(backgrounds.ownBackground),
);
export const ownActiveCharacter = db.view(
  { name: "own_active_character", public: true },
  t.array(activeCharacterProjection),
  auth.gameView(characterSelection.ownActiveCharacter),
);
/** Additive (#452): equipped catalogue ids of the caller's own characters; see roster-equipment.ts. */
export const ownRosterEquipment = db.view(
  { name: "own_roster_equipment", public: true },
  t.array(rosterEquipment.rosterEquipmentProjection),
  auth.gameView(rosterEquipment.ownRosterEquipment),
);
export const selectCharacter = db.reducer(
  {
    characterId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(characterSelection.selectCharacter),
);
export const ownActuatorOutputs = db.view(
  { name: "own_actuator_outputs", public: true },
  t.array(actuatorOutput.rowType),
  auth.gameView((ctx) =>
    [...ctx.db.ship.by_owner.filter(ctx.sender)].flatMap((s) => {
      const throttleOf = shownThrottles(ctx.db, s.id);
      return [...ctx.db.actuatorOutput.by_ship.filter(s.id)].map((row) => ({
        ...row,
        throttle: throttleOf(row.actuatorId),
      }));
    }),
  ),
);
export const ownSpaceBodies = db.view(
  { name: "own_space_bodies", public: true },
  t.array(spaceBody.rowType),
  auth.gameView((ctx) =>
    [...ctx.db.ship.by_owner.filter(ctx.sender)].flatMap((s) =>
      shipMotionOf(ctx.db, s.id)
        ? []
        : [...ctx.db.spaceBody.by_ship.filter(s.id)].filter((b) =>
            bodyDiscoverable(b.kind, b.x, b.y, s.x, s.y),
          ),
    ),
  ),
);
export const ownCharacters = db.view(
  { name: "own_characters", public: true },
  t.array(character.rowType),
  (ctx) =>
    !auth.canReadGame(ctx)
      ? []
      : [...ctx.db.character.by_owner.filter(ctx.sender)],
);
// Compatibility columns remain private on ship; physical ratings come from compiled state.
export const ownShips = db.view(
  { name: "own_ships", public: true },
  t.array(
    t.row("OwnedShip", {
      id: t.string().primaryKey(),
      owner: t.identity(),
      name: t.string(),
      revision: t.u64(),
      x: t.f64(),
      y: t.f64(),
      vx: t.f64(),
      vy: t.f64(),
      heading: t.f64(),
      omega: t.f64(),
      tick: t.u64(),
    }),
  ),
  (ctx) =>
    !auth.canReadGame(ctx)
      ? []
      : [...ctx.db.ship.by_owner.filter(ctx.sender)].map((s) => {
          const m = shipMotionOf(ctx.db, s.id);
          return {
            id: s.id,
            owner: s.owner,
            name: s.name,
            revision: s.revision,
            x: m?.x ?? s.x,
            y: m?.y ?? s.y,
            vx: m?.vx ?? s.vx,
            vy: m?.vy ?? s.vy,
            heading: m?.heading ?? s.heading,
            omega: m?.omega ?? s.omega,
            tick: m?.serverTick ?? s.tick,
          };
        }),
);
export const ownStations = db.view(
  { name: "own_stations", public: true },
  t.array(station.rowType),
  (ctx) => {
    if (!auth.canReadGame(ctx)) return [];
    const ships = [...ctx.db.ship.by_owner.filter(ctx.sender)].map((s) => s.id);
    // Keep this view independent of every step an owner or ordinary guest
    // takes. Only a pilot pass needs the full admission and pose check.
    const id = activeCharacterIdFor(ctx.db, ctx.sender);
    const visit = id && ctx.db.constructionPassengerVisit.characterId.find(id);
    const grant =
      visit && ctx.db.constructionPassengerGrant.id.find(visit.grantId);
    if (
      id &&
      visit &&
      grant &&
      grant.rights & SHIP_RIGHT.fly &&
      !ships.includes(visit.shipId) &&
      mayAboard(ctx, id, visit.shipId, "fly")
    )
      ships.push(visit.shipId);
    return ships.flatMap((id) => {
      const seat = ctx.db.station.shipId.find(id);
      return seat ? [seat] : [];
    });
  },
);
export const ownEditReceipts = db.view(
  { name: "own_edit_receipts", public: true },
  t.array(editReceipt.rowType),
  (ctx) =>
    !auth.canReadGame(ctx)
      ? []
      : [...ctx.db.editReceipt.by_owner.filter(ctx.sender)],
);
export const init = db.init((ctx) => {
  shipFigures.clearTransientBurns();
  clearPhysicsStepCursor();
  shipPower.clearPowerSolveCursor();
  validateShipOperatorConfig(ctx);
  ctx.db.movementTimer.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.interval(50000n),
  });
  // A new database installs the pinned canonical system up front. Prefab
  // assignment never writes map rows, and the retired legacy Wayfarer starter was
  // the only other path that created it. Runs only when a database is created,
  // never on a module update.
  sharedWorld.ensureCanonicalSystem(ctx.db);
});
export const claimGameplay = db.reducer(
  { pageKey: t.string() },
  auth.claimGameplay,
);
export const arriveFromRoster = db.reducer(
  { characterId: t.string() },
  auth.gameAction(roster.arriveFromRoster),
);
export const enterLab = db.reducer({ name: t.string() }, (ctx, { name }) => {
  auth.requireGame(ctx);
  const clean = plainText(name);
  if (clean.length < 2 || clean.length > 40)
    throw new SenderError("Use a character name between 2 and 40 characters");
  const owned = [...ctx.db.character.by_owner.filter(ctx.sender)];
  const existing = activeCharacterFor(ctx.db, ctx.sender);
  if (existing) {
    characterSelection.ensureActiveCharacterSession(
      ctx,
      ctx.sender,
      existing.id,
    );
    characterSelection.hydrateAndConnectCharacter(ctx, existing, "enter");
    return;
  }
  if (owned.length > 0) {
    throw new SenderError("Select a character before entering");
  }
  // With no operator-configured starter prefab the new character keeps its
  // personal kit and waits for a ship.
  const characterId = onboardNewCharacter(ctx, clean);
  characterSelection.upsertActiveCharacterSession(ctx, ctx.sender, characterId);
});
export const connectSession = db.clientConnected((ctx) => {
  componentCatalog.syncComponentSnapshots(ctx.db);
  gatherMarkChance(ctx);
  if (nobodyOnline(ctx.db)) {
    for (const host of ctx.db.stationPlanHost?.iter() ?? [])
      stationStructureFor(ctx.db, host);
    runWorldSteps(
      ctx,
      wakingSteps(lastStepMicros(ctx.db), ctx.timestamp.microsSinceUnixEpoch),
      false,
    );
  }
  connected(ctx);
});
export const bindGameSession = db.reducer(
  { connectionId: t.string() },
  auth.bindGameSession,
);
function leaveGame(ctx: StepContext, logout: boolean) {
  componentCatalog.syncComponentSnapshots(ctx.db);
  trials.dropDraftFlight(ctx);
  inputControl.disconnectInputControl(ctx);
  if (lastDisconnected(ctx, logout)) {
    if (logout) passengers.endOwnerVisits(ctx);
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (actor?.connected && ctx.db.evaBody.characterId.find(actor.id))
      crewCarryRules.letGo(ctx, actor.id);
    if (actor?.connected) shipBuildQueueOps.pauseHandWork(ctx, actor);
    trades.leaveTrade(ctx);
    screenUseRules.setScreenUse(ctx, { screenId: "" });
    tractorBeam.releaseTractorBeamForOwner(ctx, ctx.sender);
    auth.clearOwner(ctx, ctx.sender, "disconnect");
    reactions.leaveOwner(ctx, ctx.sender);
    dialogues.leaveTalks(ctx, ctx.sender);
    scenes.leaveScenes(ctx, ctx.sender);
  }
}
export const disconnect = db.clientDisconnected((ctx) => leaveGame(ctx, false));
export const signOutGame = db.reducer((ctx) => {
  auth.requireGame(ctx);
  leaveGame(ctx, true);
});
export const claimInputControl = db.reducer((ctx) => {
  auth.requireGame(ctx);
  inputControl.claimInputControl(ctx);
});
export const setWalkFloor = db.reducer(
  { floorId: t.string() },
  (ctx, { floorId }) => {
    auth.requireGame(ctx);
    walkFloor.setWalkFloor(ctx, floorId);
  },
);
export const releaseInputControl = db.reducer((ctx) => {
  auth.requireGame(ctx);
  inputControl.releaseInputControl(ctx);
});
const NO_FIELD = "Supercruise requires a powered helm in shared space";
export const setSupercruise = db.reducer(
  {
    enabled: t.bool(),
    goalX: t.option(t.f64()),
    goalY: t.option(t.f64()),
    sequence: t.u64(),
  },
  (ctx, { enabled, goalX, goalY, sequence }) => {
    auth.requireGame(ctx);
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected || !inputControl.recordInput(ctx, actor.id, sequence))
      throw new SenderError("Take helm control first");
    const shipId = actor.shipId;
    const station = ctx.db.station.shipId.find(shipId);
    if (
      station?.occupantId !== actor.id ||
      !mayAboard(
        ctx,
        actor.id,
        shipId,
        "fly",
        ctx.timestamp.microsSinceUnixEpoch,
      )
    )
      throw new SenderError("Occupy the helm first");
    endShipAutopilot(ctx.db, shipId, "Manual control");
    const current = ctx.db.shipTransit.shipId.find(shipId);
    if (!enabled) {
      if (current) {
        // The field runs down and leaves the ship in ordinary cruise.
        const online = flightComputerOnline(ctx, shipId);
        const cruises = endField(
          ctx.db,
          shipId,
          online ? LET_GO : "Drive offline",
        );
        if (!cruises) {
          ctx.db.shipTransit.shipId.delete(shipId);
          if (ctx.db.shipArrival.shipId.find(shipId)?.mode === "cruise")
            endArrival(ctx, shipId);
        }
        wakeShip(ctx.db, shipId);
        const prior = ctx.db.input.characterId.find(actor.id);
        if (prior)
          ctx.db.input.characterId.update({
            ...prior,
            sequence,
            throttle: online && cruises ? 1 : 0,
            turn: 0,
            dx: 0,
            sprint: online && cruises,
            brake: false,
            updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
          });
      }
      return;
    }
    if (current && !current.reason && current.ending)
      throw new SenderError("The field is still running down");
    if (current && !current.reason)
      throw new SenderError("Disengage before changing course");
    ownedStations.requireMovable(ctx.db, shipId);
    // Before the field takes the power of the shields.
    if (isShipClamped(ctx.db, shipId)) throw new SenderError("Undock first");
    const motion = shipMotionOf(ctx.db, shipId);
    const admission = ctx.db.worldAdmission.characterId.find(actor.id);
    if (
      !motion ||
      !station.operational ||
      admission?.shipId !== shipId ||
      admission.systemId !== motion.systemId ||
      combatDamage.isDead(ctx, actor.id) ||
      transitGate.isShipLockedInTransit(ctx.db, shipId)
    )
      throw new SenderError(NO_FIELD);
    if (!canRecordConstructionPilot(ctx, actor.id))
      throw new SenderError(pilotRefusal(ctx, actor.id, NO_FIELD));
    if (!straightCruise(motion, { sprint: true, turn: 0, throttle: 1 }))
      throw new SenderError("Steady the ship before engaging supercruise");
    if (goalX !== undefined || goalY !== undefined) {
      if (
        goalX === undefined ||
        goalY === undefined ||
        ![goalX, goalY].every(
          (n) =>
            Number.isFinite(n) && Math.abs(n) <= MAX_SPACE_COORDINATE_METERS,
        ) ||
        Math.hypot(goalX - motion.x, goalY - motion.y) <
          AUTO_TRANSIT_DISTANCE ||
        Math.abs(
          courseError(motion.heading, goalX - motion.x, goalY - motion.y),
        ) >
          Math.PI / 60
      )
        throw new SenderError("Align with a waypoint at least 10 km away");
    }
    const row = {
      shipId,
      systemId: motion.systemId,
      characterId: actor.id,
      connectionId: ctx.connectionId!.toHexString(),
      initialHeading: motion.heading,
      goalX,
      goalY,
      speed: Math.max(
        0,
        motion.vy * Math.cos(motion.heading) -
          motion.vx * Math.sin(motion.heading),
      ),
      reason: "",
      holdTicks: 0,
      ending: "",
    };
    if (current) ctx.db.shipTransit.shipId.update(row);
    else ctx.db.shipTransit.insert(row);
    wakeShip(ctx.db, shipId);
    shields.suspendShipShields(ctx, shipId);
    const input = ctx.db.input.characterId.find(actor.id);
    if (!input) throw new SenderError("No helm input");
    ctx.db.input.characterId.update({
      ...input,
      sequence,
      throttle: 1,
      turn: 0,
      sprint: true,
      brake: false,
      dx: 0,
      dy: 0,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  },
);
/** The ship flies to this point by itself, also when the pilot leaves the helm. */
export const startShipAutopilot = db.reducer(
  { goalX: t.f64(), goalY: t.f64(), sequence: t.u64() },
  (ctx, args) => {
    auth.requireGame(ctx);
    startAutopilot(ctx, args, shipDocked);
  },
);
/** Docking control of the station flies the ship into the berth it keeps for it. */
export const dockShipAutopilot = db.reducer(
  { sequence: t.u64() },
  (ctx, args) => {
    auth.requireGame(ctx);
    startDocking(ctx, args, shipDocked);
  },
);
/** The autopilot brings the ship to a lock of a station that a player owns. */
export const dockAtOwnStation = db.reducer(
  { stationId: t.string(), sequence: t.u64() },
  (ctx, args) => {
    auth.requireGame(ctx);
    startLockDocking(ctx, args, shipDocked);
  },
);
/** The same on the way out: it lets go of the ship and flies it clear of the others. */
export const undockShipAutopilot = db.reducer(
  { sequence: t.u64(), operationId: t.string() },
  (ctx, args) => {
    auth.requireGame(ctx);
    startUndocking(ctx, args);
  },
);
export const stopShipAutopilot = db.reducer(
  { sequence: t.u64() },
  (ctx, { sequence }) => {
    auth.requireGame(ctx);
    stopAutopilot(ctx, sequence);
  },
);
export const ownShipAutopilot = db.view(
  { name: "own_ship_autopilot", public: true },
  t.array(ownShipAutopilotProjection),
  auth.gameView(ownAutopilotView),
);
/** For the pilot: the first rock that the ship cannot stop before, as far as it can know of it. */
export const ownRockAhead = db.view(
  { name: "own_rock_ahead", public: true },
  t.array(ownRockAheadProjection),
  auth.gameView(ownRockAheadView),
);
/** The giant asteroids around the player, and the inside of one for those who may know it. */
export const nearbyGiantAsteroids = db.view(
  { name: "nearby_giant_asteroids", public: true },
  t.array(nearbyGiantProjection),
  auth.gameView(nearbyGiantsView),
);
export const ownPirateNotices = db.view(
  { name: "own_pirate_notices", public: true },
  t.array(ownPirateNoticeProjection),
  auth.gameView(pirates.ownPirateNotices),
);
export const ownFlightCalls = db.view(
  { name: "own_flight_calls", public: true },
  t.array(radio.flightCall),
  auth.gameView(radio.ownFlightCalls),
);
export const answerFlightCall = db.reducer(
  {
    shipId: t.string(),
    kind: t.string(),
    since: t.i64(),
    credits: t.u64(),
    sequence: t.u64(),
  },
  (ctx, args) => {
    auth.requireGame(ctx);
    radio.answerFlightCall(ctx, args);
  },
);
export const ownPatrolNotices = db.view(
  { name: "own_patrol_notices", public: true },
  t.array(ownPatrolNoticeProjection),
  auth.gameView(patrols.ownPatrolNotices),
);
/** Edge of the held afterburner key. The physics tick rechecks the helm, lease,
 * power and engine temperature every step; this row grants nothing by itself. */
export const setAfterburner = db.reducer(
  { enabled: t.bool(), sequence: t.u64() },
  (ctx, { enabled, sequence }) => {
    auth.requireGame(ctx);
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected || !inputControl.recordInput(ctx, actor.id, sequence))
      return;
    const current = shipFigures.burnerOf(ctx.db, actor.shipId);
    if (!enabled) {
      if (current?.requested && current.characterId === actor.id)
        saveAfterburner(ctx.db, { ...current, requested: false });
      return;
    }
    if (
      ctx.db.station.shipId.find(actor.shipId)?.occupantId !== actor.id ||
      !mayAboard(
        ctx,
        actor.id,
        actor.shipId,
        "fly",
        ctx.timestamp.microsSinceUnixEpoch,
      ) ||
      combatDamage.isDead(ctx, actor.id)
    )
      throw new SenderError("Occupy the helm first");
    if (!canRecordConstructionPilot(ctx, actor.id))
      throw new SenderError(
        pilotRefusal(ctx, actor.id, "Afterburner requires a powered helm"),
      );
    const row = {
      mode: "",
      brakeMode: "",
      heat: 0,
      locked: false,
      ...current,
      shipId: actor.shipId,
      characterId: actor.id,
      connectionId: ctx.connectionId!.toHexString(),
      requested: true,
    };
    saveAfterburner(ctx.db, row);
  },
);
/** Edge of the held space brake key at the helm. The physics tick rechecks the helm,
 * lease, power and grants every step; this column grants nothing by itself. */
export const setSpaceBrake = db.reducer(
  { enabled: t.bool(), sequence: t.u64() },
  (ctx, { enabled, sequence }) => {
    auth.requireGame(ctx);
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    const command = actor?.connected
      ? ctx.db.input.characterId.find(actor.id)
      : undefined;
    if (
      !actor?.connected ||
      !command ||
      !inputControl.canRecordInput(ctx, actor.id, sequence, { actor, command })
    )
      return;
    if (!enabled) {
      if (!command.brake) return;
      if (!inputControl.recordInput(ctx, actor.id, sequence)) return;
      ctx.db.input.characterId.update({
        ...command,
        sequence,
        brake: false,
      });
      return;
    }
    const seat = ctx.db.station.shipId.find(actor.shipId);
    if (
      ctx.db.evaBody.characterId.find(actor.id) ||
      !seat?.operational ||
      seat.occupantId !== actor.id ||
      !mayAboard(
        ctx,
        actor.id,
        actor.shipId,
        "fly",
        ctx.timestamp.microsSinceUnixEpoch,
      ) ||
      combatDamage.isDead(ctx, actor.id)
    )
      throw new SenderError("Occupy the helm first");
    if (
      shipDocked(ctx, actor.shipId) ||
      transitGate.isShipLockedInTransit(ctx.db, actor.shipId)
    )
      return;
    if (!inputControl.recordInput(ctx, actor.id, sequence)) return;
    endShipAutopilot(ctx.db, actor.shipId, "Manual control");
    endField(ctx.db, actor.shipId, LET_GO);
    ctx.db.input.characterId.update({
      ...command,
      sequence,
      throttle: 0,
      sprint: false,
      brake: true,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    wakeShip(ctx.db, actor.shipId);
  },
);
export const ownAfterburner = db.view(
  { name: "own_afterburner", public: true },
  t.array(
    t.object("AfterburnerReading", {
      shipId: t.string(),
      requested: t.bool(),
      active: t.bool(),
      locked: t.bool(),
      /** Engine temperature as a fraction of its limit, in whole percent. */
      heat: t.f64(),
      /** "" | "brake" | "emergency": server-confirmed helm space brake mode. */
      brakeMode: t.string(),
    }),
  ),
  auth.gameView((ctx) => {
    const admitted = sharedViews.ownWorldAdmission(ctx)[0];
    const row = admitted && shownBurner(ctx.db, admitted.shipId);
    return row
      ? [
          {
            shipId: row.shipId,
            requested: row.requested,
            active: row.active,
            locked: row.locked,
            heat: row.heat,
            brakeMode: row.brakeMode ?? "",
          },
        ]
      : [];
  }),
);
export const ownSupercruise = db.view(
  { name: "own_supercruise", public: true },
  t.array(
    t.object("SupercruiseReading", {
      shipId: t.string(),
      speed: t.f64(),
      reason: t.string(),
      guided: t.bool(),
      ending: t.string(),
    }),
  ),
  auth.gameView((ctx) => {
    const admitted = sharedViews.ownWorldAdmission(ctx)[0];
    if (!admitted) return [];
    const row = ctx.db.shipTransit.shipId.find(admitted.shipId);
    return row && row.systemId === admitted.systemId
      ? [
          {
            shipId: row.shipId,
            speed: row.speed,
            reason: row.reason,
            guided: row.goalX !== undefined,
            ending: row.ending,
          },
        ]
      : [];
  }),
);
export const setIntent = db.reducer(
  {
    sequence: t.u64(),
    throttle: t.f64(),
    turn: t.f64(),
    dx: t.f64(),
    dy: t.f64(),
    sprint: t.bool(),
  },
  settlesWalk((ctx, args) => {
    auth.requireGame(ctx);
    if (
      ![args.throttle, args.turn, args.dx, args.dy].every(
        (v) => Number.isFinite(v) && Math.abs(v) <= 1,
      )
    )
      throw new SenderError("Invalid input");
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected) throw new SenderError("Enter the lab first");
    const command = ctx.db.input.characterId.find(actor.id);
    if (
      !command ||
      !inputControl.canRecordInput(ctx, actor.id, args.sequence, {
        actor,
        command,
      })
    )
      return;
    // While the world step is late, walk the outgoing command up to its replacement.
    // Heartbeats, turns and releases then neither lose nor invent walking time.
    const paid = walkUpToNow(ctx, actor, command, args);
    crewStanceRules.tidyStance(ctx, actor);
    if (args.dx || args.dy) crewWorkRules.endCrewWork(ctx, actor.id);
    const seat = ctx.db.station.shipId.find(actor.shipId);
    // EVA: dx/dy are the jetpack direction and turn is the free-mode yaw torque (eva.ts).
    const evaBody = ctx.db.evaBody.characterId.find(actor.id);
    const jetpack = !!evaBody;
    const boundFlight = !!ctx.db.constructionFlightBinding.shipId.find(
      actor.shipId,
    );
    // At the occupied helm dx is hull-relative strafe. Walking and EVA own
    // both axes everywhere else. A lateral command never doubles as yaw.
    const strafe = !jetpack && seat?.occupantId === actor.id && args.dx !== 0;
    if (strafe && (args.dy || args.turn))
      throw new SenderError("Invalid helm axes");
    const steering = args.throttle !== 0 || args.turn !== 0 || strafe;
    const controlled =
      !!(args.throttle || args.turn || args.dx || args.dy) &&
      !evaBody &&
      seat?.operational &&
      seat.occupantId === actor.id &&
      (boundFlight
        ? canRecordConstructionPilot(ctx, actor.id)
        : flightComputerOnline(ctx, actor.shipId));
    if (steering && !controlled && !jetpack) {
      const reason =
        !evaBody &&
        seat?.operational &&
        seat.occupantId === actor.id &&
        boundFlight
          ? pilotRefusal(ctx, actor.id, OCCUPY_CONTROL_STATION_ERROR)
          : OCCUPY_CONTROL_STATION_ERROR;
      throw new SenderError(reason);
    }
    // Dead characters' movement and helm intents are ignored (their input was zeroed).
    if (combatDamage.isDead(ctx, actor.id)) return;
    // The update below commits the validated sequence with the controls.
    // A turn or release can have walked through a hatch and changed the lease.
    // An identical walking heartbeat only accrued time. It did not move the body.
    if (
      (command.dx || command.dy) &&
      (seat?.occupantId === actor.id ||
        args.dx !== command.dx ||
        args.dy !== command.dy ||
        args.sprint !== command.sprint) &&
      !inputControl.canRecordInput(ctx, actor.id, args.sequence)
    )
      return;
    if (controlled && steering)
      endShipAutopilot(ctx.db, actor.shipId, "Manual control");
    progression.noteActivity(ctx, actor.id, command, args);
    ctx.db.input.characterId.update({
      ...command,
      ...args,
      // A seated pilot's speed modifier requests cruise, also in a turn. Never carry it
      // across the EVA / walking boundary or accept mixed locomotion input.
      sprint:
        args.sprint &&
        !evaBody &&
        (controlled
          ? args.throttle > 0 && args.dy === 0
          : args.dx !== 0 || args.dy !== 0),
      brake:
        command.brake &&
        !evaBody &&
        seat?.operational === true &&
        seat.occupantId === actor.id &&
        args.dx === 0 &&
        args.dy === 0,
      ...paid,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }),
);
/** Down behind cover, or up again (#715). */
export const setCrouch = db.reducer(
  { crouched: t.bool() },
  auth.gameAction(alive(crewStanceRules.setCrouch)),
);
/** Over what stands in the way (#714). `bearing`: where to, 0 along +Y and clockwise. */
export const vault = db.reducer(
  { bearing: t.f64(), sprint: t.bool() },
  auth.gameAction(
    alive((ctx, args: { bearing: number; sprint: boolean }) => {
      const actor = activeCharacterFor(ctx.db, ctx.sender),
        command = actor && ctx.db.input.characterId.find(actor.id);
      if (
        !actor ||
        !command ||
        !inputControl.consumeInputControl(ctx, actor.id) ||
        ctx.db.couchSeat.characterId.find(actor.id) ||
        ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id ||
        eva.isInEva(ctx.db, actor.id)
      )
        throw new SenderError("Stand on a deck first");
      const { walkOwedMicros } = walkUpToNow(ctx, actor, command);
      if (walkOwedMicros !== command.walkOwedMicros)
        ctx.db.input.characterId.update({ ...command, walkOwedMicros });
      crewStanceRules.vault(
        ctx,
        args,
        (id, over) => {
          const body = ctx.db.character.id.find(id)!,
            still = { dx: 0, dy: 0, sprint: false };
          if (!stationPlan.stepStationActor(ctx, body, still, 0, over))
            constructionInstances.stepActor(
              ctx,
              body,
              still,
              0,
              ctx.timestamp,
              over,
            );
          const landed = ctx.db.character.id.find(id);
          if (landed) syncSight(ctx.db, landed);
        },
        (id) =>
          combatDamage.characterTargets(ctx, { id, shipId: actor.shipId }),
      );
    }),
  ),
);
export const visibleCrewStance = db.view(
  { name: "visible_crew_stance", public: true },
  t.array(crewStanceRules.crewStanceProjection),
  auth.gameView(crewStanceRules.visibleCrewStance),
);
/** What the hands of the own body are at, for whoever sees it. An empty kind ends it. */
export const setCrewWork = db.reducer(
  { kind: t.string(), x: t.f64(), y: t.f64(), heightM: t.f64() },
  auth.gameAction(alive(crewWorkRules.setCrewWork)),
);
export const visibleCrewWork = db.view(
  { name: "visible_crew_work", public: true },
  t.array(crewWorkRules.crewWorkProjection),
  auth.gameView(crewWorkRules.visibleCrewWork),
);
/** Into the arms: a crate, or goods too large for the bag. */
export const liftLoad = db.reducer(
  { kind: t.string(), id: t.string() },
  auth.gameAction(alive(crewCarryRules.liftLoad)),
);
/** Down again: on a floor, on a cargo grid or into a storage. */
export const putLoadDown = db.reducer(
  {
    x: t.f64(),
    y: t.f64(),
    quarterTurns: t.u8(),
    containerId: t.string(),
  },
  auth.gameAction(alive(crewCarryRules.putLoadDown)),
);
export const visibleCrewCarry = db.view(
  { name: "visible_crew_carry", public: true },
  t.array(crewCarryRules.crewCarryProjection),
  auth.gameView(crewCarryRules.visibleCrewCarry),
);
export const useStation = db.reducer((ctx) => {
  auth.requireGame(ctx);
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  combatDamage.requireAlive(ctx);
  if (ctx.db.constructionFlightBinding.shipId.find(actor.shipId))
    throw new SenderError("Use the native construction pilot command");
  const seat = ctx.db.station.shipId.find(actor.shipId);
  if (!seat?.operational) throw new SenderError("Station unavailable");
  if (ctx.db.couchSeat.characterId.find(actor.id))
    throw new SenderError("Stand up before using the control station");
  if (seat.occupantId === actor.id) {
    ctx.db.station.id.update({ ...seat, occupantId: undefined });
  } else {
    if (seat.occupantId) throw new SenderError("Station occupied");
    if (
      Math.hypot(actor.localX - seat.localX, actor.localY - seat.localY) > 1.8
    )
      throw new SenderError("Move closer to the control station");
    ctx.db.station.id.update({ ...seat, occupantId: actor.id });
    commitFlightCharacter(
      ctx,
      {
        ...actor,
        localX: seat.localX,
        localY: seat.localY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
  }
  if (actor.sprinting)
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(actor.id)!,
      sprinting: false,
    });
  combat.clearAim(ctx, actor.id);
  releaseAllControls(ctx.db, actor.id);
});
export const renameShip = db.reducer(
  {
    shipId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
    name: t.string(),
  },
  (ctx, args) => {
    auth.requireGame(ctx);
    const target = ctx.db.ship.id.find(args.shipId);
    if (!target || !target.owner.isEqual(ctx.sender))
      throw new SenderError("Ship edit denied");
    const name = plainText(args.name);
    if (
      name.length < 2 ||
      name.length > 48 ||
      args.operationId.length < 8 ||
      args.operationId.length > 80
    )
      throw new SenderError("Invalid edit");
    const receiptId = ctx.sender.toHexString() + ":" + args.operationId;
    const previous =
      ctx.db.editReceipt.id.find(receiptId) ??
      auth.previousReceipt(ctx, args.operationId);
    if (previous) {
      if (previous.shipId !== args.shipId || previous.name !== name)
        throw new SenderError("Operation ID reused for a different edit");
      return;
    }
    try {
      assertRevision(target.revision, args.expectedRevision);
    } catch {
      throw new SenderError("Revision conflict: reload the current ship");
    }
    const revision = target.revision + 1n;
    ctx.db.ship.id.update({ ...target, name, revision });
    const edits = ctx.db.editReceipt;
    // The newest ones of this ship: they also say that its owner gave the name.
    makeRoomForReceipt(
      [...edits.by_owner.filter(ctx.sender)].filter(
        (r) => r.shipId === target.id,
      ),
      (r) => edits.id.delete(r.id),
      16,
    );
    edits.insert({
      id: receiptId,
      owner: ctx.sender,
      shipId: target.id,
      revision,
      name,
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  },
);
type DockLinks = {
  filter(shipId: string): Iterable<{ state: string }>;
};
/** Coupled to another ship, or held at a station berth. */
function shipDocked(
  ctx: {
    db: {
      shipDockingLink: { by_ship_a: DockLinks; by_ship_b: DockLinks };
    } & Parameters<typeof isShipClamped>[0];
  },
  shipId: string,
) {
  return (
    isShipClamped(ctx.db, shipId) ||
    [
      ...ctx.db.shipDockingLink.by_ship_a.filter(shipId),
      ...ctx.db.shipDockingLink.by_ship_b.filter(shipId),
    ].some((l) => l.state === "docked")
  );
}
/**
 * Settles the stored command up to this moment, before the next one or a vault (no `next`) takes its place.
 * Answers with the walking time that is still open after it.
 *
 * Another direction, a release or a vault walks now. A repeat of the same command changes nothing for the
 * body, so it only notes the time it has earned, and the world step walks that together with its own (#616):
 * a late step gets ten repeats a second from everybody, and each of them moved a body, asked what it sees and
 * reaches, and had its views run. Position, sight and reach still change in one transaction, so nobody is
 * ever shown a body where they may not see it.
 */
function walkUpToNow(
  ctx: WorldContext,
  actor: Infer<typeof character.rowType>,
  command: WalkCommand,
  next?: { dx: number; dy: number; sprint: boolean },
): Pick<WalkCommand, "walkOwedMicros" | "walkDueMicros"> {
  const same = !next || (next.dx === command.dx && next.dy === command.dy);
  const lastStep = lastStepMicros(ctx.db);
  // After a stall each command also settles part of the time still owed.
  let { walk: due, owed } = intentWalk(
    lastStep,
    command.updatedMicros,
    command.walkOwedMicros,
    ctx.timestamp.microsSinceUnixEpoch,
    same,
  );
  if (next?.dx === 0 && next.dy === 0) owed = 0n;
  const open = (walkDueMicros = 0n) => ({
    walkOwedMicros: owed,
    walkDueMicros,
  });
  const noted = command.walkDueMicros;
  if (lastStep === undefined || (due + noted <= 0n && owed <= 0n))
    return open();
  // setIntent has just checked the same live connection, actor and lease.
  // Changing floors and consuming the input later still check them afresh.
  if (!holdsWalk(ctx, actor, command, next !== undefined))
    return { walkOwedMicros: 0n, walkDueMicros: 0n };
  if (next && same && next.sprint === command.sprint)
    return open(
      noted +
        crewStanceRules.walkInStance(
          ctx.db,
          actor.id,
          command,
          due,
          ctx.timestamp.microsSinceUnixEpoch,
        ).micros,
    );
  due += noted;
  if (due <= 0n) return open();
  walkFor(ctx, actor.id, command, due, new Timestamp(lastStep));
  screenFeeds.checkScreenWatcher(ctx, actor.id);
  return open();
}
/** Before any action of a player: the body stands where the repeats of its held key have brought it. */
function settleWalk(ctx: WorldContext) {
  const { sender } = ctx;
  if (sender.isEqual(ctx.databaseIdentity)) return;
  const actor = activeCharacterFor(ctx.db, sender),
    command = actor && ctx.db.input.characterId.find(actor.id);
  if (!actor || !command?.walkDueMicros) return;
  // This also runs on connection and close. Only the playing socket may
  // settle its pending walk outside the scheduled step.
  const client = ctx.db.gameplayClient.owner.find(sender);
  if (client && client.connectionId !== ctx.connectionId?.toHexString()) return;
  const lastStep = lastStepMicros(ctx.db);
  if (lastStep !== undefined && holdsWalk(ctx, actor, command)) {
    walkFor(
      ctx,
      actor.id,
      command,
      command.walkDueMicros,
      new Timestamp(lastStep),
    );
    screenFeeds.checkScreenWatcher(ctx, actor.id);
  }
  const stored = ctx.db.input.characterId.find(actor.id);
  if (stored) ctx.db.input.characterId.update({ ...stored, walkDueMicros: 0n });
}
type WorldContext = Parameters<typeof constructionInstances.stepActor>[0];
type WalkCommand = Infer<typeof input.rowType>;
/** The actor may walk and the stored command asks for it, however old it is. */
function holdsWalk(
  ctx: WorldContext,
  actor: Infer<typeof character.rowType>,
  command: WalkCommand | null | undefined,
  leaseChecked = false,
  dead?: boolean,
): command is WalkCommand {
  return (
    !!command &&
    (command.dx !== 0 || command.dy !== 0) &&
    (leaseChecked || inputControl.consumeInputControl(ctx, actor.id)) &&
    ctx.db.station.shipId.find(actor.shipId)?.occupantId !== actor.id &&
    !ctx.db.couchSeat.characterId.find(actor.id) &&
    !(dead ?? combatDamage.isDead(ctx, actor.id)) &&
    // EVA bodies move in eva.stepEva.
    !eva.isInEva(ctx.db, actor.id)
  );
}
/** Walks server-derived time in steps of at most 50 ms. Every step repeats the exit,
 * stair, room and collision checks, so late world steps cannot skip a boundary. */
function walkFor(
  ctx: WorldContext,
  characterId: string,
  command: WalkCommand,
  micros: bigint,
  poweredAt = ctx.timestamp,
  stationSweeps?: Map<string, Map<string, readonly [number, number]>>,
  passages?: stationPlan.WalkPassages,
  sightDoors?: stationWays.SightDoors,
  known?: {
    before?: Infer<typeof character.rowType>;
    visit?: ReturnType<typeof ctx.db.stationVisit.characterId.find>;
    live?: stationPlan.WalkBatch["live"];
    hasBerthed?: stationPlan.WalkBatch["hasBerthed"];
  },
  shipSights?: ShipSightBatch,
) {
  const before = known?.before ?? ctx.db.character.id.find(characterId);
  const beforeVisit =
    known && "visit" in known
      ? known.visit
      : ctx.db.stationVisit.characterId.find(characterId);
  const beforeLoc = shipSights
    ? ctx.db.constructionLocation.characterId.find(characterId)
    : undefined;
  const paid = crewStanceRules.walkInStance(
    ctx.db,
    characterId,
    command,
    micros,
    ctx.timestamp.microsSinceUnixEpoch,
  );
  const batch: stationPlan.WalkBatch | undefined = beforeVisit
    ? {
        passages: passages ?? new Map(),
        save: (row: Infer<typeof character.rowType>) => saveWalkStep(ctx, row),
        live: known?.live,
        hasBerthed: known?.hasBerthed,
      }
    : undefined;
  const remaining =
    batch && before && paid.micros > WALK_STEP_MICROS
      ? stationPlan.walkStationFloor(
          ctx,
          before,
          walkFloor.turnWalk(ctx.db, before.shipId, paid.command),
          paid.micros,
          batch,
        )
      : paid.micros;
  if (remaining > 0n)
    walkSteps(ctx, characterId, paid.command, remaining, poweredAt, batch);
  const after = ctx.db.character.id.find(characterId);
  if (
    after &&
    (after.localX !== before?.localX || after.localY !== before.localY)
  ) {
    if (shipSights)
      queueShipSight(
        ctx.db,
        shipSights,
        after.id,
        beforeLoc?.instanceId,
        beforeLoc?.deckId,
      );
    else syncSight(ctx.db, after);
    // Movement can take several collision sweeps. Only the final point
    // can reach a view, in the transaction that also settles the doors.
    if (batch) stationWays.syncStationSight(ctx.db, after, sightDoors, true);
    const afterVisit = ctx.db.stationVisit.characterId.find(characterId);
    if (!afterVisit && after.shipId && shipRestOf(ctx.db, after.shipId)?.air) {
      wakeShipAir(ctx.db, after.shipId);
    }
    if (
      before &&
      beforeVisit &&
      afterVisit &&
      afterVisit.stationId === beforeVisit.stationId &&
      afterVisit.deck === beforeVisit.deck &&
      after.shipId === afterVisit.stationId
    ) {
      const from: readonly [number, number] = [before.localX, before.localY];
      if (stationSweeps) {
        let map = stationSweeps.get(afterVisit.stationId);
        if (!map) {
          map = new Map();
          stationSweeps.set(afterVisit.stationId, map);
        }
        map.set(characterId, from);
      } else if (
        !batch ||
        beforeVisit.linkId ||
        stationWays.touchesStationWay(ctx, after, from)
      ) {
        stationWays.stepStationWaysFor(
          ctx,
          afterVisit.stationId,
          undefined,
          new Map([[characterId, from]]),
        );
      }
    }
  }
}
function walkSteps(
  ctx: WorldContext,
  characterId: string,
  sent: WalkCommand,
  micros: bigint,
  poweredAt: Timestamp,
  batch?: Parameters<typeof stationPlan.stepStationActor>[5],
) {
  const ground: constructionInstances.WalkGround = {};
  for (let left = micros; left > 0n; left -= WALK_STEP_MICROS) {
    const actor = ctx.db.character.id.find(characterId);
    if (!actor) return;
    const step = left < WALK_STEP_MICROS ? left : WALK_STEP_MICROS;
    const command = walkFloor.turnWalk(ctx.db, actor.shipId, sent);
    // Same-plane EVA: pushing out through an open exterior door steps outside (eva.ts).
    if (
      crossHomePad(ctx, actor, command) ||
      eva.tryStepOut(ctx, actor, command)
    )
      return;
    // From a station through a collar, or up to a ship in a bay, onto its deck.
    if (stationDocking.tryBoardFromStation(ctx, actor, command)) return;
    if (
      !stationPlan.stepStationActor(
        ctx,
        actor,
        command,
        Number(step) / 1e6,
        undefined,
        batch,
      ) &&
      !constructionInstances.stepActor(
        ctx,
        actor,
        command,
        Number(step) / 1e6,
        poweredAt,
        undefined,
        ground,
      )
    )
      walkLegacyDeck(ctx, actor, command, Number(step) / 1e6);
    const next = ctx.db.character.id.find(characterId);
    // Blocked, or handed to a stair: the remaining time cannot move this body.
    if (
      !next ||
      next.shipId !== actor.shipId ||
      (next.localX === actor.localX && next.localY === actor.localY)
    )
      return;
  }
}
function walkLegacyDeck(
  ctx: WorldContext,
  actor: Infer<typeof character.rowType>,
  command: WalkCommand,
  seconds: number,
) {
  // Three 1/60 s sweeps per 50 ms; a shorter step scales the direction instead.
  const norm = Math.max(1, Math.hypot(command.dx, command.dy)),
    scale = seconds / 0.05 / norm;
  let point = { x: actor.localX, y: actor.localY };
  for (let i = 0; i < 3; i++)
    point = walk(
      point.x,
      point.y,
      command.dx * scale,
      command.dy * scale,
      CABIN_COLLIDERS,
      command.sprint,
      constrainLabDeck,
    );
  const sprinting =
    command.sprint && (point.x !== actor.localX || point.y !== actor.localY);
  if (
    point.x !== actor.localX ||
    point.y !== actor.localY ||
    sprinting !== actor.sprinting
  )
    commitFlightCharacter(
      ctx,
      { ...actor, localX: point.x, localY: point.y, sprinting },
      (row) => saveWalkStep(ctx, row),
    );
}
export const stepWorld = db.reducer(
  { onSchedule: movementTimer },
  { scheduledMessage: movementTimer.rowType },
  (ctx) => {
    quickIdentities(ctx.sender);
    if (!ctx.sender.isEqual(ctx.databaseIdentity))
      throw new SenderError("Server schedule only");
    trustShipParts();
    const now = ctx.timestamp.microsSinceUnixEpoch;
    if (nobodyOnline(ctx.db))
      runWorldSteps(ctx, sleepingSteps(lastStepMicros(ctx.db), now), true);
    else runWorldSteps(ctx, [now], false);
    trades.stepTrades(ctx);
  },
);
type StepContext = ReducerCtx<InferSchema<typeof db>>;
/** Every socket and every one-off call has a row here, from its first transaction on. */
function nobodyOnline(db: StepContext["db"]) {
  return db.connectionPresence.count() === 0n;
}
/** Run whole world steps at the given times, all in this transaction. Twenty steps at once
 * give exactly the state of twenty transactions, but only their net change is logged. */
function runWorldSteps(ctx: StepContext, times: bigint[], asleep: boolean) {
  for (const time of times)
    rememberingRows(ctx.db, () =>
      marks.batchHullHits(ctx, () => runWorldStep(ctx, time, asleep)),
    );
}
/** Steps belong to the server, also when a login is what wakes the world. Returns the undo. */
function actAsServer(ctx: StepContext, time: bigint) {
  const { sender, connectionId, timestamp } = ctx;
  Object.assign(ctx, {
    sender: ctx.databaseIdentity,
    connectionId: null,
    timestamp: new Timestamp(time),
  });
  return () => void Object.assign(ctx, { sender, connectionId, timestamp });
}
/** Who could notice where a coasting hull or rock is right now. */
function driftWatch(
  db: StepContext["db"],
  at: (shipId: string) => { x: number; y: number } | undefined,
): Watch {
  const ids = new Set<string>(),
    points: { x: number; y: number }[] = [];
  const near = (shipId: string) => {
    ids.add(shipId);
    // People aboard a plan station have its id in place of a ship's.
    const point = at(shipId) ?? db.stationPlanHost.stationId.find(shipId);
    if (point) points.push(point);
  };
  for (const actor of db.character.iter())
    if (actor.connected) {
      near(actor.shipId);
      // A guest elsewhere still sees space around the ship they are admitted with.
      const admission = db.worldAdmission.characterId.find(actor.id);
      if (admission) near(admission.shipId);
    }
  for (const platform of db.defensePlatform.iter()) near(platform.shipId);
  for (const body of db.evaBody.iter()) points.push(body);
  for (const tether of db.evaTetherLink.iter()) ids.add(tether.targetId);
  for (const link of db.shipDockingLink.iter())
    ids.add(link.shipAId).add(link.shipBId);
  for (const gate of db.transitGateState.iter())
    if (gate.activeShipId) ids.add(gate.activeShipId);
  for (const drive of db.shipJumpDrive.iter())
    if (isJumpDriveActivePhase(drive.phase)) ids.add(drive.shipId);
  // A berth takes a ship over from where its row says it is.
  for (const claim of db.stationBerthClaim.iter()) ids.add(claim.shipId);
  return {
    ids,
    points,
    everything: db.shipMissileFlight.count() + db.shipMissileDue.count() > 0n,
  };
}
/** Disconnected characters whose `input.walkOwedMicros` is already confirmed 0n (#361). */
const DISCONNECTED_WALK_CLEARED = new Set<string>();
const MAX_DISCONNECTED_WALK_CLEARED = 2048;

let checkTurn = 0;
function runWorldStep(ctx: StepContext, time: bigint, asleep: boolean) {
  const restoreCaller = actAsServer(ctx, time);
  try {
    // Until ship power runs, the clock row still holds the step before this one.
    const previous = stepWindow(ctx.db);
    noteStepBefore(previous?.last);
    componentCatalog.syncComponentSnapshots(ctx.db);
    migrateSolarSystem(ctx.db, ctx.timestamp.microsSinceUnixEpoch);
    fillPlaces(ctx.db);
    fillInstanceHeads(ctx.db);
    stepFixedCrateMigration(ctx);
    changeMarkKey(ctx);
    makeLastingSecret(ctx);
    auth.expireSessions(ctx);
    expirePasses(ctx);
    chat.expireChat(ctx);
    playerLine.expirePlaces(ctx);
    construction.expireGrants(ctx);
    passengers.expireShipPassengers(ctx);
    constructionInteractions.recoverConstructionSeats(ctx);
    recoverPendingConstructionPilots(ctx);
    constructionDoors.stepDoors(ctx);
    nativePressure.stepNativePressure(ctx, compilePublishedNativePressureRoom);
    nativeAirlock.stepNativeAirlocks(
      ctx,
      compilePublishedNativeExternalAirlock,
    );
    combat.stepCombat(ctx);
    compartmentPressure.stepShipAtmospheres(ctx);
    if (ctx.db.roomFire.count() || ctx.db.fireSpray.count())
      fires.stepFires(ctx, previous?.last);
    stepStruck(ctx);
    combatDamage.stepDamage(ctx);
    hazards.stepShipHazards(ctx, previous?.last);
    stepItemEffects(ctx);
    substances.stepSubstances(ctx);
    // After this tick's damage: a dead character never finishes a medkit.
    medkits.stepMedkits(ctx);
    abilities.stepAbilities(ctx);
    handRepairs.stepHandRepairs(ctx);
    shipSystems.stepShipSystems(ctx);
    characterDeath.stepRespawns(ctx);
    lifecycle.pruneLifecycleEvents(ctx);
    consumeFlightDamage(ctx, (event, fitting) =>
      shipPower.legacyQueuedPowerDamageLoss(ctx, event, fitting),
    );
    runningDark.stepRunningDark(ctx, shipDocked);
    if (ctx.db.shipSensorPing.count()) pings.stepSensorPings(ctx);
    shipLampRules.stepShipLampAims(ctx, previous?.completedSteps ?? 0);
    const instanceCache = new Map<
      string,
      ReturnType<typeof ctx.db.constructionInstance.id.find>
    >();
    const shipExistsCache = new Map<string, boolean>();
    const stationCache = new Map<
      string,
      ReturnType<typeof ctx.db.station.shipId.find>
    >();
    // Power and physics ask for every ship; one reading of each table answers them all.
    for (const { id } of ctx.db.ship.iter()) shipExistsCache.set(id, true);
    for (const row of ctx.db.station.iter()) stationCache.set(row.shipId, row);
    releaseInterruptedFlight(ctx, stationCache);
    shipPower.stepShipPower(ctx, {
      instances: instanceCache,
      ships: shipExistsCache,
      stations: stationCache,
    });
    const shipCountBeforeEconomy = ctx.db.ship.count();
    stepStationEconomy(ctx, previous?.last);
    stepCaptains(ctx, previous?.last);
    stepLockMaintenance(ctx, previous?.last);
    stationOrders.stepStationOrders(ctx, previous?.last);
    stationHauls.stepStationHauls(ctx, previous?.last);
    stepDeliveryShips(ctx, previous?.last);
    if (ctx.db.ship.count() !== shipCountBeforeEconomy) {
      shipExistsCache.clear();
      stationCache.clear();
      for (const row of ctx.db.station.iter())
        stationCache.set(row.shipId, row);
    }
    // Each star system's contact island advances once for all admitted ships/bodies,
    // never inside the legacy per-owner loop below. The first one keeps the statistics.
    // Reuse the per-step constructionInstance cache populated by stepShipPower and cache
    // constructionFlightCompiled (~19 kB) rows across hooks (#361).
    const instanceOf = (shipId: string) => {
      if (!instanceCache.has(shipId))
        instanceCache.set(shipId, shipPlan(ctx.db, shipId));
      return instanceCache.get(shipId);
    };
    const bindingCache = new Map<
      string,
      ReturnType<typeof ctx.db.constructionFlightBinding.shipId.find>
    >();
    const bindingOf = (shipId: string) => {
      if (!bindingCache.has(shipId))
        bindingCache.set(
          shipId,
          shipPart(ctx.db, "constructionFlightBinding", shipId),
        );
      return bindingCache.get(shipId);
    };
    const compiledCache = new Map<
      string,
      ReturnType<typeof ctx.db.constructionFlightCompiled.shipId.find>
    >();
    const compiledOf = (shipId: string) => {
      if (!compiledCache.has(shipId))
        compiledCache.set(
          shipId,
          shipPart(ctx.db, "constructionFlightCompiled", shipId),
        );
      return compiledCache.get(shipId);
    };
    const fittingsCache = new Map<string, ReturnType<typeof flightFittings>>();
    const fittingsOf = (shipId: string) => {
      let list = fittingsCache.get(shipId);
      if (!list) {
        list = flightFittings(ctx.db, shipId);
        fittingsCache.set(shipId, list);
      }
      return list;
    };
    const powerCache = new Map<
      string,
      ReturnType<typeof shipPower.currentShipPower>
    >();
    const powerOf = (shipId: string) => {
      if (!powerCache.has(shipId))
        powerCache.set(
          shipId,
          shipPower.currentShipPower(
            ctx,
            shipId,
            instanceOf(shipId) ?? undefined,
          ),
        );
      return powerCache.get(shipId);
    };
    const computerOnline = (id: string) =>
      hasFlightComputer(
        bindingOf(id),
        instanceOf(id),
        () => !!powerOf(id)?.corePowered,
      );
    // Check all occupied helms and fields, including ships deferred by this
    // step's physics budget. A short outage must not replay a held command.
    for (const seat of stationCache.values())
      if (seat?.occupantId && !computerOnline(seat.shipId))
        releaseOfflineFlight(ctx, seat.shipId, seat.occupantId);
    const hasTransit = ctx.db.shipTransit.count() > 0n;
    if (hasTransit)
      for (const field of ctx.db.shipTransit.iter())
        if (!field.reason && !field.ending && !computerOnline(field.shipId))
          releaseOfflineFlight(ctx, field.shipId);
    const orders = autopilotStep(ctx, shipDocked, computerOnline),
      captains = [
        pirates.captainsAtTheHelm(ctx),
        freighters.freightersAtTheHelm(ctx),
        patrols.patrolsAtTheHelm(ctx),
      ].flatMap((c) => c ?? []),
      captainOf = (id: string) => captains.find((c) => c.ordered(id));
    const autopilot: typeof orders = captains.length
      ? {
          ordered: (id) => !!captainOf(id) || orders.ordered(id),
          holdsField: (id) => orders.holdsField(id),
          leftAlone: orders.leftAlone,
          steer: (ship, definition, inField) => {
            const captain = captainOf(ship.shipId);
            return captain
              ? captain.steer(ship, definition)
              : orders.steer(ship, definition, inField);
          },
        }
      : orders;
    const hasRunningDark = ctx.db.shipRunningDark.count() > 0n;
    const areaRules = areaRulesReader(ctx.db);
    const hasVents = ctx.db.engineVent.count() > 0n;
    const hasPushed = ctx.db.pushedPart.count() > 0n;
    const hasBerths = ctx.db.defensePlatformBerth.count() > 0n;
    const hasOwnStations = ctx.db.ownStation.count() > 0n;
    const hasClamps = ctx.db.stationBerthClaim.count() > 0n;
    let inLightShips: Set<string> | undefined;
    let lockedTransitShips: Set<string> | undefined;
    if (
      ctx.db.transitGateState.count() <= 32n &&
      ctx.db.shipJumpDrive.count() <= 64n
    ) {
      inLightShips = new Set<string>();
      lockedTransitShips = new Set<string>();
      for (const gate of ctx.db.transitGateState.iter()) {
        if (!gate.activeShipId) continue;
        if (gate.phase === "transit") {
          inLightShips.add(gate.activeShipId);
          lockedTransitShips.add(gate.activeShipId);
        } else if (gate.phase === "exit") {
          lockedTransitShips.add(gate.activeShipId);
        }
      }
      for (const drive of ctx.db.shipJumpDrive.iter()) {
        if (drive.phase === "transit") {
          inLightShips.add(drive.shipId);
          lockedTransitShips.add(drive.shipId);
        } else if (drive.phase === "exit") {
          lockedTransitShips.add(drive.shipId);
        }
      }
    }
    const lookout = rockLookout(ctx, lifecycle.authorityTick(ctx));
    const stepSystem = (id: string) => {
      stepFieldRespawns(
        ctx.db,
        id,
        ctx.timestamp.microsSinceUnixEpoch,
        undefined,
        (place) => mining.shipIn(ctx, id, place),
      );
      mining.stepRemains(ctx, id);
      stepGiants(ctx, id);
      return stepSharedWorld(ctx, id, {
        preRead: {
          shipExists: (shipId) => {
            if (shipExistsCache.has(shipId))
              return shipExistsCache.get(shipId)!;
            const exists = Boolean(ctx.db.ship.id.find(shipId));
            shipExistsCache.set(shipId, exists);
            return exists;
          },
          stationOf: (shipId) => {
            if (stationCache.has(shipId)) return stationCache.get(shipId);
            const row = ctx.db.station.shipId.find(shipId);
            stationCache.set(shipId, row);
            return row;
          },
        },
        clock: {
          previousTick: (previous?.last ?? 0n) / STEP_MICROS,
          steps: previous?.physicsSteps ?? 0,
          maxBehind: asleep ? DRIFT.asleepSteps : DRIFT.onlineSteps,
          drift: ctx.db,
          watch: (at) => driftWatch(ctx.db, at),
        },
        transit: {
          arrival: (flight, update) => cruiseArrival(ctx, flight, update),
          read: (shipId) =>
            hasTransit ? ctx.db.shipTransit.shipId.find(shipId) : undefined,
          write: (row) => {
            // Let go: the ship is in ordinary cruise now, in the hands of whoever flies it.
            if (row.reason === LET_GO) {
              ctx.db.shipTransit.shipId.delete(row.shipId);
              return;
            }
            ctx.db.shipTransit.shipId.update({
              ...row,
              holdTicks: row.holdTicks ?? 0,
              ending: row.ending ?? "",
            });
            if (row.reason) {
              if (
                ctx.db.station.shipId.find(row.shipId)?.occupantId ===
                  row.characterId &&
                ctx.db.inputControl.characterId.find(row.characterId)
                  ?.connectionId === row.connectionId
              )
                releaseAllControls(ctx.db, row.characterId);
            }
          },
          ready: (shipId) => computerOnline(shipId) && !shipDocked(ctx, shipId),
          // A flight recompile can wait briefly only with live computer power.
          holds: (shipId, characterId) => {
            if (!computerOnline(shipId)) return false;
            // The autopilot holds its own field: no pilot to lose.
            if (!characterId) return !shipDocked(ctx, shipId);
            const seat =
              ctx.db.constructionPilotSeat.characterId.find(characterId);
            return (
              !shipDocked(ctx, shipId) &&
              !combatDamage.isDead(ctx, characterId) &&
              !(lockedTransitShips
                ? lockedTransitShips.has(shipId)
                : transitGate.isShipLockedInTransit(ctx.db, shipId)) &&
              (!bindingOf(shipId) ||
                (seat?.shipId === shipId && !seat.recoveryRequested))
            );
          },
        },
        autopilot,
        computerOnline: (id) => {
          const online = computerOnline(id);
          // Physics skips steering without power. Still start the stranded
          // captain's timeout, without asking it for a flight command.
          if (!online) captainOf(id)?.powerLost(id);
          return online;
        },
        flownByHand: lookout?.look,
        afterburner: {
          read: (shipId) => shipFigures.burnerOf(ctx.db, shipId),
          write: (row) => saveAfterburner(ctx.db, { brakeMode: "", ...row }),
          supplied: (shipId) => {
            const power = powerOf(shipId);
            return !!power?.corePowered && !power.brownout;
          },
          vented: (shipId) =>
            hasVents &&
            !!ventedUntil(ctx.db, shipId, ctx.timestamp.microsSinceUnixEpoch),
          redline: (row, mains) => abilities.redline(ctx, row, mains),
        },
        pushedDrives: (shipId) =>
          hasPushed ? abilities.pushedDrives(ctx, shipId) : undefined,
        jetPush: (characterId) => effectsOf(ctx.db, characterId).jetPush,
        runningDark: (shipId) =>
          hasRunningDark && runningDark.isRunningDark(ctx.db, shipId),
        untouchable: (shipId) =>
          inLightShips
            ? inLightShips.has(shipId)
            : isShipInTheLight(ctx.db, shipId),
        fixedBodies: (systemId, movers) => [
          ...stationHull.stationBodies(ctx.db, systemId, movers),
          ...ownedStations.ownStationBodies(ctx.db, systemId, movers),
        ],
        anchored: (shipId) =>
          hasOwnStations && ownedStations.isOwnStation(ctx.db, shipId),
        speedLimit: (ship) => areaRules(ship).speedLimitMs,
        cruiseObstacles: (systemId, ship, hullM, lookM) =>
          cruiseObstacles(ctx.db, systemId, ship, hullM, lookM),
        fixedObstaclesForMover: (systemId, mover) =>
          nearbyFieldRocksForMover(ctx.db, systemId, mover),
        hullForShip: (shipId) =>
          shipLogic.shipPrefabBindingOfInstance(instanceOf(shipId))?.eva,
        stationKeeping: (shipId) =>
          hasBerths
            ? (ctx.db.defensePlatformBerth.shipId.find(shipId) ?? undefined)
            : undefined,
        compileDirty: (systemId, shipIds) => {
          if (shipIds) {
            if (shipIds.length > SHARED_SYSTEM_MAX_TOTAL_SHIPS)
              throw Error("Flight migration admission budget");
            for (const shipId of shipIds) {
              if (shipRestOf(ctx.db, shipId)?.flight) continue;
              queueWayfarerFixedMainCorrection(
                ctx.db,
                shipId,
                ctx.timestamp.microsSinceUnixEpoch,
              );
              if (!compiledOf(shipId))
                markFlightDirty(
                  ctx.db,
                  shipId,
                  ctx.timestamp.microsSinceUnixEpoch,
                );
            }
          } else {
            let count = 0;
            for (const ship of everyShipIn(ctx.db, systemId)) {
              if (++count > SHARED_SYSTEM_MAX_TOTAL_SHIPS)
                throw Error("Flight migration admission budget");
              if (shipRestOf(ctx.db, ship.shipId)?.flight) continue;
              queueWayfarerFixedMainCorrection(
                ctx.db,
                ship.shipId,
                ctx.timestamp.microsSinceUnixEpoch,
              );
              if (!compiledOf(ship.shipId))
                markFlightDirty(
                  ctx.db,
                  ship.shipId,
                  ctx.timestamp.microsSinceUnixEpoch,
                );
            }
          }
          if (ctx.db.constructionFlightDirty.count() > 0n) {
            compileDirtyFlights(ctx.db, (shipId) =>
              readConstructionFlightInput(ctx, shipId),
            );
            compiledCache.clear();
            bindingCache.clear();
            fittingsCache.clear();
          }
        },
        recordConsumption: (sampleTick, usage) =>
          recordFlightConsumption(ctx, sampleTick, usage, {
            transient: true,
            compiledOf,
            fittingsOf,
          }),
        definitionForShip: (shipId) => {
          const hasDirty = ctx.db.constructionFlightDirty.count() > 0n;
          return keptFlightDefinition(
            {
              binding: (sid) => bindingOf(sid),
              constructionInstanceExists: (sid) => !!instanceOf(sid),
              currentInstanceRevision: (sid) => instanceOf(sid)?.revision,
              fittings: (sid) => fittingsOf(sid),
              compiled: (sid) => compiledOf(sid),
              dirty: (sid) =>
                hasDirty && !!ctx.db.constructionFlightDirty.shipId.find(sid),
            },
            shipId,
          );
        },
        zones: (systemId, ships, trace, tick) =>
          stepZones(ctx, systemId, ships, trace, tick),
        canPilot: (characterId, shipId, definition, shipMotion) => {
          const actor = ctx.db.character.id.find(characterId);
          return (
            !!actor &&
            !combatDamage.isDead(ctx, characterId) &&
            !(lockedTransitShips
              ? lockedTransitShips.has(actor.shipId)
              : transitGate.isShipLockedInTransit(ctx.db, actor.shipId)) &&
            (!hasClamps || !isShipClamped(ctx.db, actor.shipId)) &&
            (!bindingOf(actor.shipId) ||
              canConsumeConstructionPilot(
                ctx,
                characterId,
                shipId === actor.shipId
                  ? {
                      shipId,
                      instance: instanceOf(shipId),
                      flight: definition,
                      inputLeaseVerified: true,
                      binding: bindingOf(shipId),
                      shipMotion,
                      corePowered: computerOnline(shipId),
                    }
                  : undefined,
              ))
          );
        },
      });
    };
    const physics = stepSystem(HOME_SYSTEM);
    for (const id of starSystem.systemsWithShips(ctx.db).slice(1)) {
      const { bodyCount, changedMotions, impacts } = stepSystem(id);
      physics.bodyCount += bodyCount;
      physics.changedMotions += changedMotions;
      physics.impacts += impacts;
    }
    lookout?.done();
    shipFigures.noteTransientStepTick(
      ctx.timestamp.microsSinceUnixEpoch / STEP_MICROS,
    );
    const { window, sample } = sampleSchedule(
      previous,
      ctx.timestamp.microsSinceUnixEpoch,
      physics,
    );
    // Ship power has already stored this step's time in the row.
    saveStepWindow(
      ctx.db,
      asleep
        ? emptyWindow(window.last, window.physicsSteps, window.completedSteps)
        : window,
    );
    if (sample && !asleep) {
      playerLine.noteStepTime(
        ctx,
        sample.meanMs,
        (previous?.count ?? 0) + 1,
        sample.peakMs,
      );
      if (ctx.db.simulationSample.id.find(0))
        ctx.db.simulationSample.id.update(sample);
      else ctx.db.simulationSample.insert(sample);
    }
    // Ship logic timers (airlock stages, door close retries), then docked ship coupling, then
    // modular transit gates (#248), then EVA: ride-along, jetpack flight, hull contact, tethers
    // and doorway hand-offs (eva.ts).
    evaDocking.stepDockedShips(ctx);
    stationDocking.stepStationBerths(ctx);
    stationCargo.stepStationCargo(ctx);
    stationCranes.stepStationCranes(ctx, previous?.last);
    factoryCranes.stepFactoryCranes(ctx, previous?.last);
    cargoContainers.stepHoldCranes(ctx, previous?.last);
    transitGate.stepTransitGatesTick(ctx);
    jumpDrive.stepShipJumpDrives(
      ctx,
      (shipId) => skillPacts.convoyWaitsMicros(ctx, shipId),
      (shipId) => skillPacts.convoyOf(ctx.db, shipId),
    );
    shipTows.stepShipTows(ctx);
    stepSalvageDoors(ctx);
    shipLogic.stepShipLogic(ctx);
    shipMountActivations.stepShipDefense(ctx, previous?.last);
    shipAttackQueues.stepShipAttackQueue(ctx);
    stepDefensePlatforms(ctx, previous?.last);
    stepOwnStationDefence(ctx, previous?.last);
    pirates.stepPirates(ctx, previous?.last);
    freighters.stepFreighters(ctx, previous?.last);
    patrols.stepPatrols(ctx, previous?.last);
    shipMountActivations.stepMissileLocks(ctx);
    shipMountActivations.stepWeaponCooling(ctx, previous?.last);
    shipMountActivations.stepRailCharges(ctx);
    ammoStores.stepAmmoStores(ctx, previous?.last);
    stepStationGunStores(ctx, previous?.last);
    missiles.stepMissileFlights(ctx);
    rockShots.stepRockShots(ctx);
    shotsTold.stepShotsTold(ctx);
    stepShipWounds(ctx);
    stationHatches.stepStationHatches(ctx);
    eva.stepEva(ctx);
    // Legacy rows remain preserved for explicit validated migration. A missing
    // shared admission/compiled definition may never invoke fixture flight.
    // Clear old telemetry without inventing inertia or rewriting saved motion.
    // While both tables are equally long there is none; once a second looks at every ship anyway.
    const newSecond =
      (previous?.last ?? 0n) / 1_000_000n !==
      ctx.timestamp.microsSinceUnixEpoch / 1_000_000n;
    const movedLately = newSecond ? noticeForeignMotions(ctx.db) : undefined;
    const legacy =
      newSecond || ctx.db.ship.count() !== ctx.db.shipWorldMotion.count();
    for (const target of legacy ? ctx.db.ship.iter() : []) {
      if (shipMotionOf(ctx.db, target.id)) continue;
      let count = 0;
      for (const output of ctx.db.actuatorOutput.by_ship.filter(target.id)) {
        if (++count > 256) throw Error("Legacy flight output budget");
        ctx.db.actuatorOutput.id.delete(output.id);
      }
      if (count) dropJets(ctx.db, target.id);
    }
    stationPlan.stepStations(ctx);
    stationDefence.stepStationDefence(ctx);
    stepStationGuns(ctx);
    const connected: Infer<typeof character.rowType>[] = [];
    const passages: stationPlan.WalkPassages = new Map();
    const walkLive: NonNullable<stationPlan.WalkBatch["live"]> = new Map();
    const walkBerthed: NonNullable<stationPlan.WalkBatch["hasBerthed"]> =
      new Map();
    // Doors settle only after the walk sweeps. Never reuse this map for the next step.
    const sightDoors: stationWays.SightDoors = new Map();
    const shipSights = createShipSightBatch();
    const stationSweeps = new Map<
      string,
      Map<string, readonly [number, number]>
    >();
    const second = (micros = 0n) => micros / 1_000_000n;
    const secondChanged =
      second(previous?.last) !== second(ctx.timestamp.microsSinceUnixEpoch);
    for (const actor of ctx.db.character.iter()) {
      if (!actor.connected) {
        if (!DISCONNECTED_WALK_CLEARED.has(actor.id)) {
          const stored = ctx.db.input.characterId.find(actor.id);
          if (
            stored &&
            (stored.walkOwedMicros || stored.walkDueMicros || stored.brake)
          )
            ctx.db.input.characterId.update({
              ...stored,
              walkOwedMicros: 0n,
              walkDueMicros: 0n,
              brake: false,
            });
          if (DISCONNECTED_WALK_CLEARED.size >= MAX_DISCONNECTED_WALK_CLEARED)
            DISCONNECTED_WALK_CLEARED.clear();
          DISCONNECTED_WALK_CLEARED.add(actor.id);
        }
        if (actor.sprinting) saveCharacter(ctx, { ...actor, sprinting: false });
        continue;
      }
      DISCONNECTED_WALK_CLEARED.delete(actor.id);
      // Every write already updated character_place; once a second covers operator SQL edits.
      if (secondChanged) syncPlace(ctx.db, actor);
      checkSight(ctx.db, actor, shipSights);
      connected.push(actor);
      const command = ctx.db.input.characterId.find(actor.id);
      const visit = ctx.db.stationVisit.characterId.find(actor.id);
      const admitted = auth.canConsume(ctx, actor.owner);
      const dead = admitted ? combatDamage.isDead(ctx, actor.id) : false;
      if (
        admitted &&
        !dead &&
        !(lockedTransitShips
          ? lockedTransitShips.has(actor.shipId)
          : transitGate.isShipLockedInTransit(ctx.db, actor.shipId))
      ) {
        // Station visitors are not aboard their admitted ship, so exploration has nothing to survey.
        if (visit?.stationId !== actor.shipId)
          exploration.stepExploration(ctx, actor);
        // Once a second is enough to notice a stop at a station.
        if (secondChanged) progression.payStationVisit(ctx, actor);
      }
      const now = ctx.timestamp.microsSinceUnixEpoch;
      const held =
        admitted && holdsWalk(ctx, actor, command, false, dead)
          ? command
          : null;
      const fresh = !!held && now - held.updatedMicros < WALK_FRESH_MICROS;
      const pay = held
        ? stepWalk(
            previous?.last,
            held.updatedMicros,
            held.walkOwedMicros,
            now,
            fresh,
          )
        : { walk: 0n, owed: 0n };
      // What the repeats since the last step have earned (`walkUpToNow`), however old the last one is.
      const due = held?.walkDueMicros ?? 0n;
      // When `holdsWalk` returned true, it did not mutate `input`; otherwise re-read if `command` may have been cleared.
      if (
        held ||
        (command &&
          (command.walkOwedMicros !== pay.owed || command.walkDueMicros))
      ) {
        const stored = held ? command : ctx.db.input.characterId.find(actor.id);
        if (
          stored &&
          (stored.walkOwedMicros !== pay.owed || stored.walkDueMicros)
        )
          ctx.db.input.characterId.update({
            ...stored,
            walkOwedMicros: pay.owed,
            walkDueMicros: 0n,
          });
      }
      if (!held || (!fresh && !due)) {
        if (actor.sprinting) saveCharacter(ctx, { ...actor, sprinting: false });
        continue;
      }
      walkFor(
        ctx,
        actor.id,
        held,
        due + pay.walk,
        ctx.timestamp,
        stationSweeps,
        passages,
        sightDoors,
        {
          before: actor,
          visit,
          live: walkLive,
          hasBerthed: walkBerthed,
        },
        shipSights,
      );
    }
    flushShipSights(ctx.db, shipSights);
    for (const [stationId, sweptFrom] of stationSweeps)
      stationWays.stepStationWaysFor(ctx, stationId, undefined, sweptFrom);
    crewSpots.stepCrewSpots(ctx);
    crewLooks.stepCrewLooks(ctx);
    crewReaders.stepCrewReaders(ctx, secondChanged);
    screenFeeds.checkScreenWatchers(ctx);
    screenUseRules.checkScreenUse(ctx);
    if (!asleep && secondChanged) {
      stationJobs.stepStationJobs(ctx);
      quests.stepQuestVisits(ctx);
      quests.stepQuestTimes(ctx);
      stationWork.stepStationWork(ctx);
    }
    tractorBeam.stepTractorBeams(ctx);
    crewCarryRules.stepCarried(ctx);
    dropScrap(ctx);
    stepShipSalvageBeams(ctx);
    derelicts.stepDerelictOrders(ctx);
    stepShipSalvageDrones(ctx);
    pickups.stepShipPickups(ctx);
    mining.stepShipMiningBeams(ctx);
    mining.stepMiningContactCollect(ctx);
    salvage.expireSalvageContainers(ctx);
    // What somebody changed by hand reaches the views within a second.
    // Counted in steps: a late step must not leave out a part.
    checkTurn++;
    checkAccess(ctx.db, connected, checkTurn);
    checkShipParts(ctx.db, checkTurn);
    // A position that an operator changed with SQL shows within a second.
    areaPasses.stepAreaPasses(ctx);
    locks.stepLockPanels(ctx);
    const placesResult = syncShipPlacesWithMotions(
      ctx.db,
      connected,
      syncOutlooks(ctx.db, connected, secondChanged) ||
        physics.changedMotions > 0 ||
        secondChanged,
      secondChanged,
    );
    if (placesResult.changed)
      shipMountActivations.syncScannerSight(ctx, placesResult);
    stationWays.checkStationSights(ctx.db, checkTurn);
    if (secondChanged) {
      systemMap.checkSystemScapes(ctx.db);
      pruneExpiredReceipts(
        ctx.db as unknown as Record<string, unknown>,
        ctx.timestamp.microsSinceUnixEpoch,
      );
      findPlaces(ctx);
      starChart.noteVisits(ctx, connected);
      if (hasOwnStations) ownedStations.findOwnStations(ctx);
      knowledge.stepLeads(ctx, connected);
    }
    if (movedLately) refreshSignals(ctx, movedLately);
    marks.stepSurfaceDamage(ctx);
  } finally {
    noteStepBefore(undefined);
    restoreCaller();
  }
}

export const ownInventoryState = db.view(
  { name: "own_inventory_state", public: true },
  t.array(inventory.stateProjection),
  auth.gameView(inventory.inventoryStateView),
);
export const ownInventoryItems = db.view(
  { name: "own_inventory_items", public: true },
  t.array(inventory.itemProjection),
  auth.gameView(inventory.inventoryItemsView),
);
export const ownInventoryContainers = db.view(
  { name: "own_inventory_containers", public: true },
  t.array(inventory.containerProjection),
  auth.gameView(inventory.inventoryContainersView),
);
export const ownInventoryHotbar = db.view(
  { name: "own_inventory_hotbar", public: true },
  t.array(inventory.hotbarProjection),
  auth.gameView(inventory.inventoryHotbarView),
);
export const ownGroundItems = db.view(
  { name: "own_ground_items", public: true },
  t.array(inventoryOperations.groundItemProjection),
  auth.gameView(inventoryOperations.groundItemsView),
);
export const visibleGroundItems = db.view(
  { name: "visible_ground_items", public: true },
  t.array(inventoryOperations.visibleSharedGroundItemProjection),
  auth.gameView(inventoryOperations.visibleGroundItemsView),
);
export const pickupGroundItem = db.reducer(
  {
    itemId: t.string(),
    containerId: t.string(),
    expectedContainerRevision: t.u64(),
    destinationContainerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.pickupGroundItem)),
);
export const useOrdinaryStock = db.reducer(
  {
    itemId: t.string(),
    fromGrade: t.u8(),
    grade: t.u8(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.useOrdinaryStock)),
);
export const splitInventoryStack = db.reducer(
  {
    itemId: t.string(),
    splitQuantity: t.u32(),
    destinationContainerId: t.string(),
    x: t.i32(),
    y: t.i32(),
    rotated: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.splitStack)),
);
export const mergeInventoryStacks = db.reducer(
  {
    sourceItemId: t.string(),
    targetItemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.mergeStacks)),
);
export const useInventoryItem = db.reducer(
  {
    itemId: t.string(),
    targetItemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryConsumables.useInventoryItem)),
);
/** Put a silencer on a gun; an empty `silencerId` takes the one it has off. */
export const fitGunSilencer = db.reducer(
  {
    gunId: t.string(),
    silencerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(fitSilencer)),
);
/** Additive (#470): stop the player's own running medkit use. The medkit is kept. */
export const cancelMedkitUse = db.reducer(
  {},
  auth.gameAction((ctx) => medkits.cancelMedkit(ctx)),
);
/** Additive (#471): buy one tree node, or take every point back. */
export const learnTalent = db.reducer(
  {
    node: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(progression.learnTalent),
);
export const resetTalents = db.reducer(
  { expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(progression.resetTalents),
);
/** Additive (#471): press an ability button. The server knows what it does. */
export const useAbility = db.reducer(
  { ability: t.string(), aim: t.f64() },
  auth.gameAction(alive(abilities.useAbility)),
);
/** Additive (#471): choose which ability lies on which key. */
export const readyAbility = db.reducer(
  { ability: t.string(), slot: t.u8() },
  auth.gameAction(abilities.readyAbility),
);
/** Additive (#1465): switch a skill without a button on or off. */
export const setSkillChoice = db.reducer(
  { ability: t.string(), on: t.bool() },
  auth.gameAction(abilities.setSkillChoice),
);
/** Additive (#471): take the map somebody beside you offers. */
export const acceptMapOffer = db.reducer(
  { characterId: t.string() },
  auth.gameAction(alive(abilities.acceptMap)),
);
/** Additive (#471): hold on to the line somebody throws you from an airlock. */
export const acceptLineOffer = db.reducer(
  { characterId: t.string() },
  auth.gameAction(alive(abilities.acceptLine)),
);
/** Additive (#1465): the health of one part goes into another of the same kind. */
export const stripShipPart = db.reducer(
  { targetId: t.string(), donorId: t.string() },
  auth.gameAction(alive(handRepairs.stripPart)),
);
/** Additive (#1465): the part that repair drones fix first, or "" for none. */
export const aimRepairDrones = db.reducer(
  { objectId: t.string() },
  auth.gameAction(alive(repairBay.aimRepairDrones)),
);
/** Additive (#1465): offer the repair drones to a docked ship, or call them back with "". */
export const sendRepairDrones = db.reducer(
  { shipId: t.string() },
  auth.gameAction(alive(droneForeman.sendRepairDrones)),
);
/** Additive (#1465): make a small thing out of the bag: "begin", "finish" when it is ready, or "cancel". */
export const fieldBench = db.reducer(
  {
    productId: t.string(),
    step: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(workAtFieldBench)),
);
/** Additive (#1465): say yes to what the pilot of another ship offers. */
export const acceptSkillOffer = db.reducer(
  { characterId: t.string(), ability: t.string() },
  auth.gameAction(alive(abilities.acceptSkillOffer)),
);
/** Additive (#1465): the fallen choose to come back at the beacon of a friend, or not to. */
export const comeBackAtBeacon = db.reducer(
  { gearId: t.string(), yes: t.bool() },
  auth.gameAction(placedGear.comeBackAt),
);
export const transferLiquid = db.reducer(
  {
    sourceContainerId: t.string(),
    destinationContainerId: t.string(),
    litres: t.f64(),
    expectedSourceRevision: t.u64(),
    expectedDestinationRevision: t.u64(),
    expectedCharacterRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryLiquids.transferLiquid)),
);
export const transferInventoryItem = db.reducer(
  {
    itemId: t.string(),
    containerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.transferItem)),
);
export const takeAllInventoryItems = db.reducer(
  {
    containerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.takeAll)),
);
export const dropInventoryItem = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(inventoryOperations.dropItem)),
);
export const destroyInventoryItem = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(inventoryOperations.destroyItem)),
);
export const takeApartInventoryItem = db.reducer(
  {
    itemId: t.string(),
    keep: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.takeApartItem)),
);
export const storeAllInventoryItems = db.reducer(
  {
    containerId: t.string(),
    destinationId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventoryOperations.storeAll)),
);
export const claimStarterKit = db.reducer(
  auth.gameAction((ctx) => {
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    // Awaiting-ship characters already hold their personal kit; legacy lab
    // storage would otherwise be minted on a ship that does not exist.
    if (actor && isAwaitingShip(actor)) return;
    if (!preserveShipKit(ctx)) inventory.claimKit(ctx);
  }),
);
export const claimCharacterArmory = db.reducer(
  { expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(inventory.claimCharacterArmory)),
);
export const moveInventoryItem = db.reducer(
  {
    itemId: t.string(),
    containerId: t.string(),
    x: t.i32(),
    y: t.i32(),
    rotated: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventory.moveItem)),
);
export const equipInventoryItem = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(inventory.equipItem)),
);
export const unequipInventoryItem = db.reducer(
  {
    itemId: t.string(),
    destinationContainerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventory.unequipItem)),
);
export const assignInventoryHotbar = db.reducer(
  {
    slot: t.u8(),
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(inventory.assignHotbar)),
);
export const activateInventoryHotbar = db.reducer(
  { slot: t.u8(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(inventory.activateHotbar)),
);

export const ownInteractions = db.view(
  { name: "own_interactions", public: true },
  t.array(interactions.interactionProjection),
  auth.gameView(interactions.interactionView),
);
export const interactObject = db.reducer(
  {
    objectId: t.string(),
    action: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(interactions.interact)),
);

export const requestTreatment = db.reducer(
  { objectId: t.string(), expectedPrice: t.u32() },
  auth.gameAction(alive(clinic.requestTreatment)),
);
export const treatPatient = db.reducer(
  { onSchedule: clinicTimer },
  { timer: clinicTimer.rowType },
  clinic.treatPatient,
);

export const ownCombat = db.view(
  { name: "own_combat", public: true },
  t.array(combat.combatProjection),
  auth.gameView(combat.combatView),
);
export const visibleSurfaceDamage = db.view(
  { name: "visible_surface_damage", public: true },
  t.array(surfaceDamageProjection),
  auth.gameView(marks.visibleSurfaceDamage),
);
export const ownCombatImpact = db.view(
  { name: "own_combat_impact", public: true },
  t.array(combat.impactProjection),
  auth.gameView(combat.impactView),
);
export const ownCharacterVitals = db.view(
  { name: "own_character_vitals", public: true },
  t.array(combatDamage.vitalsProjection),
  auth.gameView(combatDamage.vitalsView),
);
/** Additive (#887): the sides that the last hits on the own body came from. */
export const ownStruck = db.view(
  { name: "own_struck", public: true },
  t.array(ownStruckProjection),
  auth.gameView(ownStruckView),
);
export const ownShipComponentDamage = db.view(
  { name: "own_ship_component_damage", public: true },
  t.array(combatDamage.componentDamageProjection),
  auth.gameView(combatDamage.componentDamageView),
);
/** S4-1 (additive): compiled ship-systems budgets. Owner and admitted crew: summary. */
export const ownShipNetworks = db.view(
  { name: "own_ship_networks", public: true },
  t.array(shipSystems.shipNetworkSummaryProjection),
  auth.gameView(shipSystems.ownShipNetworks),
);
/** S4-1 (additive): the full compiled report, owner only. */
export const ownShipSystemsReport = db.view(
  { name: "own_ship_systems_report", public: true },
  t.array(shipSystems.shipSystemsReportProjection),
  auth.gameView(shipSystems.ownShipSystemsReport),
);
/** S4-1 (additive): inspect scope, outward power effect of discovered ships only. */
export const visibleShipSystemEffects = db.view(
  { name: "visible_ship_system_effects", public: true },
  t.array(shipSystems.shipSystemEffectsProjection),
  auth.gameView(shipSystems.visibleShipSystemEffects),
);
/** S4-2 private runtime data, owner/current admitted crew only. */
export const ownShipPower = db.view(
  { name: "own_ship_power", public: true },
  t.array(shipPower.powerSummaryProjection),
  auth.gameView(shipPower.ownShipPower),
);
export const ownShipPowerDevices = db.view(
  { name: "own_ship_power_devices", public: true },
  t.array(shipPower.powerDeviceProjection),
  auth.gameView(shipPower.ownShipPowerDevices),
);
export const ownShipInstruments = db.view(
  { name: "own_ship_instruments", public: true },
  t.array(shipPower.instrumentProjection),
  auth.gameView(priced(shipPower.ownShipInstruments)),
);
export const ownShipSwitches = db.view(
  { name: "own_ship_switches", public: true },
  t.array(shipSwitches.switchProjection),
  auth.gameView(shipSwitches.ownShipSwitches),
);
export const setShipDeviceEnabled = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    deviceId: t.string(),
    enabled: t.bool(),
    expectedRevision: t.u64(),
  },
  auth.gameAction(shipSwitches.setShipDeviceEnabled),
);
/** The starting handle of a reactor: "begin", "finish" after four seconds, or "cancel" (#1220). */
export const startReactorByHand = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    deviceId: t.string(),
    step: t.string(),
  },
  auth.gameAction(alive(shipSwitches.startReactorByHand)),
);
/** Turns one engine or thruster on or off from the ship systems window. */
export const setShipEngineEnabled = db.reducer(
  { shipId: t.string(), mountId: t.string(), enabled: t.bool() },
  auth.gameAction(alive(shipSwitches.setShipEngineEnabled)),
);
export const setCombatAim = db.reducer(
  { active: t.bool(), angle: t.f64() },
  auth.gameAction(combat.setAim),
);
export const holdWeapon = db.reducer({}, auth.gameAction(combat.holdWeapon));
export const fireWeapon = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(combat.fire),
);
/** Additive (#258): atomically update aim and fire the equipped weapon in one transaction. */
export const fireWeaponWithAim = db.reducer(
  {
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
    aimAngle: t.f64(),
  },
  auth.gameAction(combat.fireWithAim),
);
/** Cursor intent only. The server reconstructs the ray from the actor. */
export const fireWeaponAt = db.reducer(
  {
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
    aimAngle: t.f64(),
    aimDistance: t.f64(),
    aimHeight: t.f64(),
  },
  auth.gameAction(combat.fireAt),
);
/** Additive (items batch A, 2026-09-29): manual reload of the equipped weapon. */
export const reloadWeapon = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(combat.reload),
);
/** Additive (items batch A): latest combat action (weapon mode, ray end points, thrown charge,
 * reload, stun) of every body on the viewer's deck, the viewer included; see combat.ts. */
export const visibleCombatActions = db.view(
  { name: "visible_combat_actions", public: true },
  t.array(combatTold.combatActionProjection),
  auth.gameView((ctx) =>
    combatTold.visibleCombatActions(
      ctx,
      passengerViews.bodiesToTell(ctx, "fight"),
    ),
  ),
);
export const ownCombatAction = db.view(
  { name: "own_combat_action", public: true },
  t.array(combatTold.combatActionProjection),
  auth.gameView(combatTold.ownCombatAction),
);

/** Additive (#471): the player's own level, trained skills and bought tree nodes. */
export const ownProgress = db.view(
  { name: "own_progress", public: true },
  t.array(progression.progressProjection),
  auth.gameView(progression.ownProgressView),
);
export const ownSkills = db.view(
  { name: "own_skills", public: true },
  t.array(progression.skillProjection),
  auth.gameView(progression.ownSkillsView),
);
export const ownTalents = db.view(
  { name: "own_talents", public: true },
  t.array(progression.talentProjection),
  auth.gameView(progression.ownTalentsView),
);
/** Additive (#471): the player's own abilities, their keys and their waits. */
export const ownAbilities = db.view(
  { name: "own_abilities", public: true },
  t.array(abilities.abilityProjection),
  auth.gameView(abilities.ownAbilitiesView),
);
/** Additive (#471): abilities that work now on the bodies the viewer sees. */
export const visibleAbilityCues = db.view(
  { name: "visible_ability_cues", public: true },
  t.array(abilities.abilityCueProjection),
  auth.gameView((ctx) =>
    abilities.visibleCuesView(
      ctx,
      ctx.db.abilityCue.count() === 0n
        ? []
        : [
            ...(passengerViews.visibleInteriorBodies(ctx)?.bodies ?? []).map(
              ({ body }) => body.id,
            ),
            ...eva.visibleEvaBodies(ctx).map((body) => body.characterId),
          ],
    ),
  ),
);
/** Additive (#1465): what players set down with a skill, where the viewer is. */
export const visiblePlacedGear = db.view(
  { name: "visible_placed_gear", public: true },
  t.array(placedGear.gearProjection),
  auth.gameView(placedGear.visibleGearView),
);
/** Additive (#1465): tanks that players left in space. */
export const visibleAirCaches = db.view(
  { name: "visible_air_caches", public: true },
  t.array(airCaches.cacheProjection),
  auth.gameView(airCaches.visibleCachesView),
);
/** Additive (#1465): ships that work together through a skill. */
export const visibleSkillPacts = db.view(
  { name: "visible_skill_pacts", public: true },
  t.array(skillPacts.pactProjection),
  auth.gameView(skillPacts.visiblePactsView),
);
/** Additive (#1465): signs of the skills of pilots on their ships. */
export const visibleShipCues = db.view(
  { name: "visible_ship_cues", public: true },
  t.array(skillPacts.shipCueProjection),
  auth.gameView(skillPacts.visibleShipCuesView),
);
/** Additive (#1465): trails of ships that jumped. */
export const visibleShipWakes = db.view(
  { name: "visible_ship_wakes", public: true },
  t.array(shipWakes.wakeProjection),
  auth.gameView(shipWakes.visibleWakesView),
);
/** Additive (#470): the player's own medkit use, wait and latest result. */
export const ownMedkitUse = db.view(
  { name: "own_medkit_use", public: true },
  t.array(medkits.medkitProjection),
  auth.gameView(medkits.ownMedkitView),
);
/** Additive (#470): who, among the bodies the viewer sees, is using a medkit now. */
export const visibleMedkitUse = db.view(
  { name: "visible_medkit_use", public: true },
  t.array(medkits.visibleMedkitProjection),
  auth.gameView((ctx) =>
    medkits.visibleMedkitView(
      ctx,
      ctx.db.medkitUse.count() === 0n
        ? []
        : [
            ...(passengerViews.visibleInteriorBodies(ctx)?.bodies ?? []).map(
              ({ body }) => body.id,
            ),
            ...eva.visibleEvaBodies(ctx).map((body) => body.characterId),
          ],
    ),
  ),
);

/**
 * Ship logic (EVA milestone 2, additive): proximity E on a wall button; device states for the
 * ships the viewer is at. Wiki `Systems/Ship Logic`.
 */
export const pressShipButton = db.reducer(
  { shipId: t.string(), deviceId: t.string() },
  auth.gameAction((ctx, args) =>
    shipLogic.pressShipButton(ctx, args, (actorId, shipId) =>
      eva.exteriorPanelAllowed(ctx, actorId, shipId),
    ),
  ),
);
export const visibleShipLogic = db.view(
  { name: "visible_ship_logic", public: true },
  t.array(shipLogic.visibleShipLogicProjection),
  auth.gameView(shipLogic.visibleShipLogic),
);

/** EVA: see eva.ts. */
export const evaToggleMaglock = db.reducer((ctx) => {
  auth.requireGame(ctx);
  eva.toggleMaglock(ctx);
});
export const operatorRecoverStrandedEva = db.reducer(
  {
    characterId: t.string(),
    expectedShipId: t.string(),
    expectedVisitId: t.string(),
    expectedAdmissionRevision: t.u64(),
  },
  eva.operatorRecoverStrandedEva,
);
export const evaEmergencyReturn = db.reducer((ctx) => {
  auth.requireGame(ctx);
  eva.emergencyReturn(ctx);
});
/** EVA suit controls (intent): stabiliser mode and the facing the suit IFCS steers to. */
export const evaSetSuit = db.reducer(
  { mode: t.string(), facing: t.f64(), facingActive: t.bool() },
  (ctx, args) => {
    auth.requireGame(ctx);
    eva.setSuit(ctx, args);
  },
);
export const evaServiceSuit = db.reducer(
  { expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(eva.evaServiceSuit)),
);
/** Refill suit thruster propellant from a finite tank in reach. See suit-propellant.ts. */
export const refillSuitPropellant = db.reducer(
  {
    containerId: t.string(),
    expectedContainerRevision: t.u64(),
    expectedSuitRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(refillSuitPropellantAction)),
);
/** Pour fuel from a reachable fuel canister into an installed ship propellant tank. */
export const refuelShipFromCanister = db.reducer(
  {
    containerId: t.string(),
    tankId: t.string(),
    litres: t.f64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(refuelShipFromCanisterAction)),
);
/** Fill a fuel canister in reach from the tanks of the ship. */
export const fillCanisterFromShip = db.reducer(
  {
    containerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(fillCanisterFromShipAction)),
);
/** Pour a canister of quantum fuel in reach into the tank of the ship's jump drive. */
export const fillQuantumTank = db.reducer(
  {
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(fillQuantumTankAction)),
);
export const evaSetHelmetSeal = db.reducer(
  { sealed: t.bool(), expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(eva.evaSetHelmetSeal)),
);
/** Night vision of a shut visor, on or off. */
export const evaSetNightVision = db.reducer(
  { on: t.bool() },
  auth.gameAction(alive(eva.evaSetNightVision)),
);
/** The lamps on helmet and gun, on or off. */
export const evaSetLamp = db.reducer(
  { on: t.bool() },
  auth.gameAction(alive(eva.evaSetLamp)),
);
export const setShipGravity = db.reducer(
  {
    shipId: t.string(),
    enabled: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(eva.setShipGravity)),
);
export const ownShipGravity = db.view(
  { name: "own_ship_gravity", public: true },
  t.array(eva.shipGravityProjection),
  auth.gameView(eva.ownShipGravity),
);
export const cycleShipVent = db.reducer(
  {
    shipId: t.string(),
    compartmentId: t.string(),
    vented: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(compartmentPressure.cycleShipVent)),
);
export const ownFireAlarms = db.view(
  { name: "own_fire_alarms", public: true },
  t.array(t.row("FireAlarm", { name: t.string().primaryKey() })),
  auth.gameView(fires.ownFireAlarms),
);
export const visibleFireScene = db.view(
  { name: "visible_fire_scene", public: true },
  t.array(fireSceneProjection),
  auth.gameView(fires.visibleFireScene),
);
export const startFireHere = db.reducer(
  {},
  auth.gameAction(alive(fires.startFireHere)),
);
export const sprayExtinguisher = db.reducer(
  { itemId: t.string(), expectedRevision: t.u64(), aimAngle: t.f64() },
  auth.gameAction(alive(fires.sprayExtinguisher)),
);
export const ownShipAtmosphere = db.view(
  { name: "own_ship_atmosphere", public: true },
  t.array(shipAtmosphereProjection),
  auth.gameView(compartmentPressure.ownShipAtmosphere),
);
export const ownExposure = db.view(
  { name: "own_exposure", public: true },
  t.array(eva.exposureProjection),
  auth.gameView(eva.ownExposure),
);
export const ownRescueSuit = db.view(
  { name: "own_rescue_suit", public: true },
  t.array(ownRescueSuitProjection),
  auth.gameView(rescueSuits.ownRescueSuit),
);
export const ownEvaSuit = db.view(
  { name: "own_eva_suit", public: true },
  t.array(eva.ownEvaSuitProjection),
  auth.gameView(eva.ownEvaSuit),
);
export const ownEvaBody = db.view(
  { name: "own_eva_body", public: true },
  t.array(eva.ownEvaBodyProjection),
  auth.gameView(eva.ownEvaBody),
);
export const ownEvaAirlockCycle = db.view(
  { name: "own_eva_airlock_cycle", public: true },
  t.array(eva.ownEvaCycleProjection),
  auth.gameView(eva.ownEvaAirlockCycle),
);
export const visibleEvaBodies = db.view(
  { name: "visible_eva_bodies", public: true },
  t.array(eva.visibleEvaBodyProjection),
  auth.gameView(eva.visibleEvaBodies),
);

export const ownIdentityLinks = db.view(
  { name: "own_identity_links", public: true },
  t.array(auth.identityLinkProjection),
  auth.ownIdentityLinks,
);
export const requestIdentityLink = db.reducer(
  {
    targetIdentity: t.string(),
    expectedCharacterId: t.string(),
    operationId: t.string(),
  },
  auth.requestIdentityLink,
);
export const acceptIdentityLink = db.reducer(
  { requestId: t.string(), operationId: t.string() },
  auth.acceptIdentityLink,
);

export const ownConstructionGrants = db.view(
  { name: "own_construction_grants", public: true },
  t.array(construction.grantProjection),
  auth.gameView(construction.ownGrants),
);
export const ownConstructionDrafts = db.view(
  { name: "own_construction_drafts", public: true },
  t.array(construction.draftProjection),
  auth.gameView(construction.ownDrafts),
);
export const ownConstructionBlueprints = db.view(
  { name: "own_construction_blueprints", public: true },
  t.array(construction.blueprintProjection),
  auth.gameView(construction.ownBlueprints),
);
export const setConstructionGrant = db.reducer(
  {
    principal: t.string(),
    workspaceId: t.string(),
    capability: t.string(),
    expiresMicros: t.u64(),
    revoked: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(construction.setGrant),
);
export const saveConstructionDraft = db.reducer(
  {
    workspaceId: t.string(),
    draftId: t.string(),
    documentJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(construction.saveDraft),
);
export const savePrefabShipDraft = db.reducer(
  {
    workspaceId: t.string(),
    draftId: t.string(),
    prefabJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(construction.savePrefabDraft),
);
export const applyShipDraftOperation = db.reducer(
  {
    workspaceId: t.string(),
    draftId: t.string(),
    operationJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(shipDraftOps.applyShipDraftOperation),
);
export const operatorSupplyRepairBay = db.reducer(
  { deviceId: t.string(), operationId: t.string() },
  repairBay.supplyRepairBay,
);
/** Additive (#471): how a repair bay works: "", "rush" or "thrift". */
export const setRepairBayPace = db.reducer(
  { deviceId: t.string(), pace: t.string(), expectedRevision: t.u64() },
  auth.gameAction(alive(repairBay.setRepairBayPace)),
);
export const setRepairBay = db.reducer(
  { deviceId: t.string(), enabled: t.bool(), expectedRevision: t.u64() },
  auth.gameAction(alive(repairBay.setRepairBay)),
);
export const transferRepairStock = db.reducer(
  {
    deviceId: t.string(),
    operationId: t.string(),
    expectedRevision: t.u64(),
    expectedInventoryRevision: t.u64(),
    definitionId: t.string(),
    itemId: t.string(),
    quantity: t.u32(),
    containerId: t.string(),
    x: t.i32(),
    y: t.i32(),
  },
  auth.gameAction(alive(repairBay.transferRepairStock)),
);
export const ownRepairBays = db.view(
  { name: "own_repair_bays", public: true },
  t.array(repairBay.repairBayProjection),
  auth.gameView(priced(repairBay.ownRepairBays)),
);
export const ownShipVoxelDamage = db.view(
  { name: "own_ship_voxel_damage", public: true },
  t.array(shipVoxelDamageOps.voxelDamageProjection),
  auth.gameView(shipVoxelDamageOps.ownShipVoxelDamage),
);
export const repairShipVoxel = db.reducer(
  {
    shipId: t.string(),
    deckIndex: t.u8(),
    vx: t.i32(),
    vy: t.i32(),
    vz: t.i32(),
    amount: t.f64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipVoxelDamageOps.repairShipVoxel)),
);
/** Additive (#422): work by hand on a broken part or a hole in the hull. The world step ends it. */
export const startHandRepair = db.reducer(
  { targetId: t.string(), withKits: t.bool() },
  auth.gameAction(alive(handRepairs.startHandRepair)),
);
export const cancelHandRepair = db.reducer(
  {},
  auth.gameAction((ctx) => handRepairs.cancelHandRepair(ctx)),
);
export const ownHandRepair = db.view(
  { name: "own_hand_repair", public: true },
  t.array(handRepairs.handRepairProjection),
  auth.gameView(priced(handRepairs.ownHandRepairView)),
);
export const visibleShipMountTraces = db.view(
  { name: "visible_ship_mount_traces", public: true },
  t.array(mountTraceProjection),
  auth.gameView((ctx) => [
    ...shipMountActivations.visibleShipMountTraces(ctx),
    ...stationDefence.visibleStationTraces(ctx),
  ]),
);
export const ownShipShots = db.view(
  { name: "own_ship_shots", public: true },
  t.array(ownShotProjection),
  auth.gameView(shipMountActivations.ownShipShots),
);
export const visibleShipBarrels = db.view(
  { name: "visible_ship_barrels", public: true },
  t.array(shipBarrelProjection),
  auth.gameView((ctx) => [
    ...shipMountActivations.visibleShipBarrels(ctx),
    ...stationDefence.visibleStationBarrels(ctx),
  ]),
);
export const visibleShipTubes = db.view(
  { name: "visible_ship_tubes", public: true },
  t.array(loadedTubesProjection),
  auth.gameView(shipMountActivations.visibleShipTubes),
);
export const visibleShipRailCharges = db.view(
  { name: "visible_ship_rail_charges", public: true },
  t.array(railChargeProjection),
  auth.gameView(shipMountActivations.visibleShipRailCharges),
);
export const visibleMissiles = db.view(
  { name: "visible_missiles", public: true },
  t.array(missileFlightProjection),
  auth.gameView(missiles.visibleMissiles),
);
export const ownIncomingMissiles = db.view(
  { name: "own_incoming_missiles", public: true },
  t.array(incomingMissileProjection),
  auth.gameView(missiles.ownIncomingMissiles),
);
export const visibleOrdnanceImpacts = db.view(
  { name: "visible_ordnance_impacts", public: true },
  t.array(ordnanceImpactProjection),
  auth.gameView(missiles.visibleOrdnanceImpacts),
);
export const visibleShieldImpacts = db.view(
  { name: "visible_shield_impacts", public: true },
  t.array(visibleShieldImpactsProjection),
  auth.gameView((ctx) => [
    ...shields.visibleShieldImpacts(ctx),
    ...stationDefence.visibleStationShieldImpacts(ctx),
  ]),
);
export const ownScannerPlot = db.view(
  { name: "own_scanner_plot", public: true },
  t.array(scannerPlotProjection),
  auth.gameView(shipMountActivations.ownScannerPlot),
);
export const ownTargetIntel = db.view(
  { name: "own_target_intel", public: true },
  t.array(targetIntelProjection),
  auth.gameView(shipMountActivations.ownTargetIntel),
);
export const ownScannerContacts = db.view(
  { name: "own_scanner_contacts", public: true },
  t.array(scannerContactProjection),
  auth.gameView(shipMountActivations.ownScannerContacts),
);
export const ownFactions = db.view(
  { name: "own_factions", public: true },
  t.array(factionProjection),
  auth.gameView(diplomacy.ownFactions),
);
export const setFactionStanding = db.reducer(
  { factionId: t.string(), standing: t.i16() },
  auth.gameAction(diplomacy.setDisposition),
);
export const setFactionWar = db.reducer(
  { factionId: t.string(), atWar: t.bool() },
  auth.gameAction(diplomacy.setDisposition),
);
export const operatorSetFactionPolicy = db.reducer(
  {
    factionId: t.string(),
    targetId: t.string(),
    standing: t.i16(),
    atWar: t.bool(),
  },
  diplomacy.setFactionPolicy,
);
export const ownShipShields = db.view(
  { name: "own_ship_shields", public: true },
  t.array(ownShipShieldsProjection),
  auth.gameView(shields.ownShipShields),
);
export const ownShipRadiation = db.view(
  { name: "own_ship_radiation", public: true },
  t.array(ownShipRadiationProjection),
  auth.gameView(hazards.ownShipRadiation),
);
export const visibleShipLightning = db.view(
  { name: "visible_ship_lightning", public: true },
  t.array(visibleShipLightningProjection),
  auth.gameView(hazards.visibleShipLightning),
);
export const ownSimulationStats = db.view(
  { name: "own_simulation_stats", public: true },
  t.array(simulationSample.rowType),
  auth.gameView((ctx) => Array.from(ctx.db.simulationSample.iter())),
);
export const ownShipTanks = db.view(
  { name: "own_ship_tanks", public: true },
  t.array(shipPower.tankProjection),
  auth.gameView(shipPower.ownShipTanks),
);
export const ownShipPropellant = db.view(
  { name: "own_ship_propellant", public: true },
  t.array(shipPower.propellantProjection),
  auth.gameView(shipPower.ownShipPropellant),
);
export const ownMissileLock = db.view(
  { name: "own_missile_lock", public: true },
  t.array(missileLockProjection),
  auth.gameView(shipMountActivations.ownMissileLock),
);
export const ownShipWeapons = db.view(
  { name: "own_ship_weapons", public: true },
  t.array(shipWeaponProjection),
  auth.gameView(shipMountActivations.ownShipWeapons),
);
export const ownShipDefense = db.view(
  { name: "own_ship_defense", public: true },
  t.array(shipDefenseProjection),
  auth.gameView(shipMountActivations.ownShipDefense),
);
export const ownShipAttackQueue = db.view(
  { name: "own_ship_attack_queue", public: true },
  t.array(shipAttackQueueProjection),
  auth.gameView(shipAttackQueues.ownShipAttackQueue),
);
export const ownShipRearm = db.view(
  { name: "own_ship_rearm", public: true },
  t.array(rearmProjection),
  auth.gameView(priced(rearm.ownShipRearm)),
);
export const ownRearmStation = db.view(
  { name: "own_rearm_station", public: true },
  t.array(rearmStationProjection),
  auth.gameView(priced(rearm.ownRearmStation)),
);
export const rearmShip = db.reducer(
  {
    shipId: t.string(),
    bank: t.string(),
    source: t.string(),
    stationId: t.string(),
    expectedPrice: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(rearm.rearmShip)),
);
/** Fuel for the tanks of a ship at a station or depot, by the litre. See ship-fuel-sale.ts. */
export const buyShipFuel = db.reducer(
  {
    shipId: t.string(),
    stationId: t.string(),
    litres: t.f64(),
    mostCredits: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(buyShipFuelAction)),
);
export const ownDockedShips = db.view(
  { name: "own_docked_ships", public: true },
  t.array(ownDockedShipProjection),
  auth.gameView(ownDockedShipsView),
);
export const setShipAmmoTest = db.reducer(
  {
    shipId: t.string(),
    enabled: t.bool(),
    operationId: t.string(),
  },
  auth.gameAction(alive(rearm.setShipAmmoTest)),
);
export const operatorResetTestShip = db.reducer(
  { characterId: t.string(), shipId: t.string(), operationId: t.string() },
  rearm.resetTestShip,
);
export const operatorSetShipAmmoTestAccess = db.reducer(
  {
    characterId: t.string(),
    shipId: t.string(),
    allowed: t.bool(),
    operationId: t.string(),
  },
  rearm.setShipAmmoTestAccess,
);
export const sensorPing = db.reducer(
  { shipId: t.string() },
  auth.gameAction(
    alive((ctx, args: { shipId: string }) =>
      pings.sendPing(ctx, args.shipId, shipDocked),
    ),
  ),
);
export const visibleSensorPings = db.view(
  { name: "visible_sensor_pings", public: true },
  t.array(visiblePing),
  auth.gameView(pings.visibleSensorPings),
);
export const ownSensorPing = db.view(
  { name: "own_sensor_ping", public: true },
  t.array(ownPing),
  auth.gameView((ctx) => pings.ownSensorPing(ctx, shipDocked)),
);
/** Goes dark or back. The step ends it as well: runningDark.stepRunningDark. */
export const setRunningDark = db.reducer(
  { shipId: t.string(), enabled: t.bool() },
  auth.gameAction(
    alive((ctx, args: { shipId: string; enabled: boolean }) =>
      runningDark.setRunningDark(ctx, args, shipDocked),
    ),
  ),
);
export const ownShipRunningDark = db.view(
  { name: "own_ship_running_dark", public: true },
  t.array(ownRunningDarkProjection),
  auth.gameView(runningDark.ownShipRunningDark),
);
export const visibleShipsRunningDark = db.view(
  { name: "visible_ships_running_dark", public: true },
  t.array(visibleRunningDarkProjection),
  auth.gameView(runningDark.visibleShipsRunningDark),
);
/** All front lights or all spot lights of the ship at whose helm you sit. */
export const setShipLamps = db.reducer(
  { shipId: t.string(), kind: t.string(), on: t.bool() },
  auth.gameAction(
    alive((ctx, args: { shipId: string; kind: string; on: boolean }) =>
      shipLampRules.setShipLamps(ctx, args),
    ),
  ),
);
export const aimShipSpot = db.reducer(
  { shipId: t.string(), heading: t.f64() },
  auth.gameAction(
    alive((ctx, args: { shipId: string; heading: number }) =>
      shipLampRules.aimShipSpot(ctx, args),
    ),
  ),
);
export const visibleShipLamps = db.view(
  { name: "visible_ship_lamps", public: true },
  t.array(visibleShipLampsProjection),
  auth.gameView(shipLampRules.visibleShipLamps),
);
export const visibleShipLampAims = db.view(
  { name: "visible_ship_lamp_aims", public: true },
  t.array(visibleShipLampAimsProjection),
  auth.gameView(shipLampRules.visibleShipLampAims),
);
/** Screens in the own ship and the cameras on them (#1761). */
export const ownShipScreens = db.view(
  { name: "own_ship_screens", public: true },
  t.array(ownShipScreensProjection),
  auth.gameView(shipScreenRules.ownShipScreens),
);
export const chooseShipScreen = db.reducer(
  { shipId: t.string(), screenId: t.string(), cameraId: t.string() },
  auth.gameAction(alive(shipScreenRules.chooseShipScreen)),
);
export const wireShipScreen = db.reducer(
  {
    shipId: t.string(),
    screenId: t.string(),
    cameraId: t.string(),
    wired: t.bool(),
  },
  auth.gameAction(alive(shipScreenRules.wireShipScreen)),
);
/** Fit a carried cover to the own ship, or take it off (`content/ship-covers.ts`). */
export const fitShipCover = db.reducer(
  {
    shipId: t.string(),
    kind: t.string(),
    on: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(fitCover)),
);
export const visibleShipCovers = db.view(
  { name: "visible_ship_covers", public: true },
  t.array(visibleShipCoversProjection),
  auth.gameView(shipCoversSeen),
);
/** Additive (#422): where a ship is open and which outside parts it lost. */
export const visibleShipWounds = db.view(
  { name: "visible_ship_wounds", public: true },
  t.array(visibleShipWoundsProjection),
  auth.gameView((ctx) => [
    ...shipWoundsSeen(ctx),
    ...stationDefence.visibleStationGunWounds(ctx),
  ]),
);
export const setShipDefense = db.reducer(
  { shipId: t.string(), enabled: t.bool() },
  auth.gameAction(alive(shipMountActivations.setShipDefense)),
);
export const enqueueShipAttackTargets = db.reducer(
  {
    shipId: t.string(),
    operationId: t.string(),
    targetIds: t.array(t.string()),
  },
  auth.gameAction(alive(shipAttackQueues.enqueueShipAttackTargets)),
);
export const skipShipAttackTarget = db.reducer(
  { shipId: t.string(), operationId: t.string() },
  auth.gameAction(alive(shipAttackQueues.skipShipAttackTarget)),
);
export const clearShipAttackQueue = db.reducer(
  { shipId: t.string(), operationId: t.string() },
  auth.gameAction(alive(shipAttackQueues.clearShipAttackQueue)),
);
export const setShipFireMode = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    operationId: t.string(),
    mode: t.string(),
  },
  auth.gameAction(alive(shipMountActivations.setShipFireMode)),
);
export const setMissileLock = db.reducer(
  {
    shipId: t.string(),
    targetShipId: t.string(),
    variant: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipMountActivations.setMissileLock)),
);
export const launchShipMissile = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    targetShipId: t.string(),
    variant: t.string(),
    payload: t.string(),
    operationId: t.string(),
    localHeading: t.f64(),
  },
  auth.gameAction(alive(shipMountActivations.launchShipMissile)),
);
export const fireShipMountAt = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    operationId: t.string(),
    localHeading: t.f64(),
  },
  auth.gameAction(alive(shipMountActivations.fireShipMountAt)),
);
export const launchShipMissileAtPoint = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    targetShipId: t.string(),
    variant: t.string(),
    payload: t.string(),
    operationId: t.string(),
    localHeading: t.f64(),
    aimM: t.f64(),
  },
  auth.gameAction(alive(shipMountActivations.launchShipMissile)),
);
export const fireShipMountAtPoint = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    operationId: t.string(),
    localHeading: t.f64(),
    aimM: t.f64(),
  },
  auth.gameAction(alive(shipMountActivations.fireShipMountAt)),
);
export const shipChargeTrigger = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    action: t.string(),
    operationId: t.string(),
    localHeading: t.f64(),
    aimM: t.f64(),
  },
  auth.gameAction(alive(shipMountActivations.shipChargeTrigger)),
);
export const shipFireGroup = db.reducer(
  {
    shipId: t.string(),
    group: t.u8(),
    mode: t.string(),
    membersJson: t.string(),
    action: t.string(),
    variant: t.string(),
    payload: t.string(),
    targetShipId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipMountActivations.shipFireGroup)),
);
export const ownShipMountSlots = db.view(
  { name: "own_ship_mount_slots", public: true },
  t.array(shipMountSlotProjection),
  auth.gameView(shipMounts.ownShipMountSlots),
);
export const installMountFrame = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    deckId: t.string(),
    frameKind: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipMounts.installMountFrame)),
);
export const socketShipComponent = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipMounts.socketShipComponent)),
);
export const unsocketShipComponent = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string(),
    targetContainerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipMounts.unsocketShipComponent)),
);
export const ownShipServiceRoutes = db.view(
  { name: "own_ship_service_routes", public: true },
  t.array(shipServiceRouteProjection),
  auth.gameView(shipServiceRoutes.ownShipServiceRoutes),
);
export const ownShipServiceFeedthroughs = db.view(
  { name: "own_ship_service_feedthroughs", public: true },
  t.array(shipServiceFeedthroughProjection),
  auth.gameView(shipServiceRoutes.ownShipServiceFeedthroughs),
);
export const ownShipServiceGraphState = db.view(
  { name: "own_ship_service_graph_state", public: true },
  t.array(shipServiceGraphStateProjection),
  auth.gameView(shipServiceRoutes.ownShipServiceGraphState),
);
export const commitShipServiceGraph = db.reducer(
  {
    shipId: t.string(),
    routesJson: t.string(),
    feedthroughsJson: t.string(),
    expectedGraphRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipServiceRoutes.commitShipServiceGraph)),
);
export const editShipServiceRoute = db.reducer(
  {
    shipId: t.string(),
    routeId: t.string(),
    deckId: t.string(),
    networkKind: t.string(),
    fromNodeId: t.string(),
    toNodeId: t.string(),
    waypointsJson: t.string(),
    remove: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipServiceRoutes.editShipServiceRoute)),
);
export const editShipServiceFeedthrough = db.reducer(
  {
    shipId: t.string(),
    feedthroughId: t.string(),
    fromDeckId: t.string(),
    toDeckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    networkKind: t.string(),
    remove: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipServiceRoutes.editShipServiceFeedthrough)),
);
export const repairShipServiceRoute = db.reducer(
  {
    shipId: t.string(),
    routeId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipServiceRoutes.repairShipServiceRoute)),
);
export const publishConstructionBlueprint = db.reducer(
  {
    workspaceId: t.string(),
    draftId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(construction.publishBlueprint),
);

/** Content definition registry (roadmap X-1). Admin-scoped: rows only for the kinds the sender
 * holds a `definition.*` grant on (`definitions:<kind>`). No player view reads these tables. */
export const adminContentDefinitionHeads = db.view(
  { name: "admin_content_definition_heads", public: true },
  t.array(contentDefinitionHead.rowType),
  auth.gameView(contentDefinitions.adminHeads),
);
export const adminContentDefinitions = db.view(
  { name: "admin_content_definitions", public: true },
  t.array(contentDefinition.rowType),
  auth.gameView(contentDefinitions.adminRevisions),
);
/** Reactions for whoever holds a grant on `definitions:behaviour` (#879): the authored ones, why
 * they fired, and which ones failed. */
export const adminAuthoredRules = db.view(
  { name: "admin_authored_rules", public: true },
  t.array(ruleTables.authoredRuleProjection),
  auth.gameView(reactions.adminAuthoredRules),
);
export const adminRuleTraces = db.view(
  { name: "admin_rule_traces", public: true },
  t.array(ruleTables.ruleTrace.rowType),
  auth.gameView(reactions.adminRuleTraces),
);
export const adminRuleHealth = db.view(
  { name: "admin_rule_health", public: true },
  t.array(ruleTables.ruleHealth.rowType),
  auth.gameView(reactions.adminRuleHealth),
);
export const explainRule = db.reducer(
  { behaviourId: t.string(), characterId: t.string() },
  auth.gameAction(reactions.explainRule),
);
export const saveDefinitionDraft = db.reducer(
  {
    kind: t.string(),
    definitionId: t.string(),
    payloadJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(contentDefinitions.saveDefinitionDraft),
);
export const discardDefinitionDraft = db.reducer(
  {
    kind: t.string(),
    definitionId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(contentDefinitions.discardDefinitionDraft),
);
export const publishDefinition = db.reducer(
  {
    kind: t.string(),
    definitionId: t.string(),
    expectedRevision: t.u64(),
    expectedDraftSha256: t.string(),
    operationId: t.string(),
  },
  auth.sessionAction(contentDefinitions.publishDefinition),
);
export const retireDefinition = db.reducer(
  {
    kind: t.string(),
    definitionId: t.string(),
    revision: t.u64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.sessionAction(contentDefinitions.retireDefinition),
);
/** Operator-only (deployment identity): seed items/weapons as revision 1; bootstrap grants. */
export const operatorImportContentSeed = db.reducer(
  { operationId: t.string(), kind: t.string(), dryRun: t.bool() },
  contentDefinitions.importContentSeed,
);
/** Pinned item and weapon definitions (roadmap X-2): published revisions (no drafts, no
 * publisher identities) and the explicit pins of the items the viewer can see. */
export const publishedItemDefinitions = db.view(
  { name: "published_item_definitions", public: true },
  t.array(itemDefinitionViews.publishedItemDefinitionProjection),
  auth.gameView(itemDefinitionViews.publishedItemDefinitions),
);
/** Registry-composed component catalogues ships pin (X-3b); the client composes the same catalogue. */
export const componentCatalogSnapshots = db.view(
  { name: "component_catalog_snapshots", public: true },
  t.array(componentCatalog.componentSnapshotProjection),
  auth.gameView(componentCatalog.componentSnapshotsView),
);
export const ownItemDefinitionPins = db.view(
  { name: "own_item_definition_pins", public: true },
  t.array(itemDefinitionViews.itemPinProjection),
  auth.gameView(itemDefinitionViews.ownItemDefinitionPins),
);
/** Quality, item level and stats of the rolled items the viewer can see. No row: standard issue. */
export const ownItemRolls = db.view(
  { name: "own_item_rolls", public: true },
  t.array(itemRolls.itemRollProjection),
  auth.gameView(itemRolls.ownItemRolls),
);
/** What effects the items have that `own_item_rolls` shows. */
export const ownItemEffects = db.view(
  { name: "own_item_effects", public: true },
  t.array(itemRolls.itemEffectProjection),
  auth.gameView(itemRolls.ownItemEffects),
);
/** Fires, knock-outs and shields on the bodies and drones around the viewer. */
export const visibleActiveEffects = db.view(
  { name: "visible_active_effects", public: true },
  t.array(itemEffects.activeEffectProjection),
  auth.gameView((ctx) =>
    ctx.db.activeEffect.count?.() === 0n
      ? []
      : itemEffects.visibleActiveEffects(
          ctx,
          passengerViews.bodiesToTell(ctx, "fight"),
          drones.arenasInSight(ctx),
          stationPeopleSeenFromSpace(ctx),
        ),
  ),
);
/** Items that are the viewer's own for good. They cannot be dropped, given away or sent. */
export const ownItemBindings = db.view(
  { name: "own_item_bindings", public: true },
  t.array(itemBindings.itemBindingProjection),
  auth.gameView(itemBindings.ownItemBindings),
);
/** Operator-only (deployment identity): one new rolled item in a character's bags. */
export const operatorIssueRolledItem = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    characterId: t.string(),
    definitionId: t.string(),
    itemLevel: t.u32(),
    /** common, uncommon, rare, epic or legendary. Empty: drawn like a found item. */
    quality: t.string(),
  },
  itemRolls.issueRolledItem,
);
/** Operator-only: another mark and skin for one rolled gun. Looks only. */
export const operatorSetItemLook = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    itemId: t.string(),
    /** 1 to 4. */
    mark: t.u8(),
    /** A faction that carries this gun; empty for its own colours. */
    skin: t.string(),
  },
  setItemLook,
);
/** Operator-only: fails, and names the items, when a roll does not match its seed. */
export const operatorCheckItemRolls = db.reducer({}, itemRolls.checkItemRolls);
/** Operator-only (deployment identity): move chosen instances to another published revision. */
export const operatorResyncItemDefinitions = db.reducer(
  {
    operationId: t.string(),
    definitionId: t.string(),
    itemRevision: t.u64(),
    weaponRevision: t.u64(),
    itemIdsJson: t.string(),
    dryRun: t.bool(),
  },
  resyncItemDefinitions,
);
export const operatorSetDefinitionGrant = db.reducer(
  {
    operationId: t.string(),
    principal: t.string(),
    kind: t.string(),
    capability: t.string(),
    expiresMicros: t.u64(),
    revoked: t.bool(),
  },
  contentDefinitions.operatorSetDefinitionGrant,
);
// Developer mode inside the game (#876). Each call checks the right of the account itself.
export const operatorSetDeveloperGrant = db.reducer(
  {
    operationId: t.string(),
    principal: t.string(),
    capability: t.string(),
    expiresMicros: t.u64(),
    revoked: t.bool(),
  },
  developer.operatorSetDeveloperGrant,
);
export const developerVisitor = db.reducer(
  { visitor: t.bool() },
  developer.developerVisitor,
);
export const enterDeveloper = db.reducer(developer.enterDeveloper);
export const leaveDeveloper = db.reducer(developer.leaveDeveloper);
export const developerRights = db.procedure(t.array(t.string()), (ctx) => {
  try {
    return ctx.withTx((tx) => developer.developerRights(tx));
  } catch {
    return [];
  }
});
export const developerSearch = db.procedure(
  {
    text: t.string(),
    kinds: t.string(),
    within: t.string(),
    limit: t.u32(),
  },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerRead.developerSearch(tx, args)),
    ),
);
export const developerLook = db.procedure(
  {
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    radiusM: t.f64(),
    vesselId: t.string(),
    still: t.bool(),
  },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerRead.developerLook(tx, args)),
    ),
);
export const developerVessel = db.procedure(
  { id: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerRead.developerVessel(tx, args)),
    ),
);
export const developerInspect = db.procedure(
  { kind: t.string(), id: t.string(), table: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerRead.developerInspect(tx, args, TABLES)),
    ),
);
export const developerPlan = db.procedure(
  { changeJson: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      developerLive.developerPlan(ctx, args, TABLES),
    ),
);
export const developerChange = db.reducer(
  { operationId: t.string(), changeJson: t.string(), basis: t.string() },
  (ctx, args) => developerLive.developerChange(ctx, args, TABLES),
);
export const developerHistory = db.procedure(t.string(), (ctx) =>
  developer.answerDeveloper(() =>
    ctx.withTx((tx) => developerLive.developerHistory(tx)),
  ),
);
export const developerShops = db.procedure(t.string(), (ctx) =>
  developer.answerDeveloper(() => ctx.withTx((tx) => readDeveloperShops(tx))),
);
export const developerEconomy = db.procedure(t.string(), (ctx) =>
  developer.answerDeveloper(() => ctx.withTx((tx) => readDeveloperEconomy(tx))),
);
export const developerDraftChange = db.reducer(
  {
    draftId: t.string(),
    operationId: t.string(),
    expectedRevision: t.u64(),
    changeJson: t.string(),
  },
  developerDrafts.developerDraftChange,
);
export const developerDraftList = db.procedure(
  { kind: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerDrafts.developerDrafts(tx, args)),
    ),
);
export const developerDraft = db.procedure(
  { id: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) => developerDrafts.developerDraft(tx, args)),
    ),
);
export const developerDesigns = db.procedure(t.string(), (ctx) =>
  developer.answerDeveloper(() =>
    ctx.withTx((tx) => developerLive.developerDesigns(tx)),
  ),
);
export const developerDefinitionKinds = db.procedure(t.string(), (ctx) =>
  developer.answerDeveloper(() =>
    ctx.withTx((tx) => developerDefinitionReads.developerDefinitionKinds(tx)),
  ),
);
export const developerDefinitions = db.procedure(
  { kind: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) =>
        developerDefinitionReads.developerDefinitions(tx, args),
      ),
    ),
);
export const developerDefinition = db.procedure(
  { kind: t.string(), id: t.string() },
  t.string(),
  (ctx, args) =>
    developer.answerDeveloper(() =>
      ctx.withTx((tx) =>
        developerDefinitionReads.developerDefinition(tx, args),
      ),
    ),
);

export const ownConstructionInstances = db.view(
  { name: "own_construction_instances", public: true },
  t.array(constructionInstances.instanceProjection),
  auth.gameView(constructionInstances.ownInstances),
);
export const ownConstructionDecks = db.view(
  { name: "own_construction_decks", public: true },
  t.array(constructionInstances.deckProjection),
  auth.gameView(constructionInstances.ownDecks),
);
export const spawnConstructionBlueprint = db.reducer(
  {
    blueprintId: t.string(),
    expectedSha256: t.string(),
    sourceDeckId: t.string(),
    operationId: t.string(),
  },
  auth.sessionAction(constructionInstances.spawnBlueprint),
);
export const captureConstructionBlueprint = db.reducer(
  {
    instanceId: t.string(),
    workspaceId: t.string(),
    draftId: t.string(),
    expectedInstanceRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(constructionInstances.captureBlueprint),
);
export const refitConstructionInstance = db.reducer(
  {
    instanceId: t.string(),
    blueprintId: t.string(),
    expectedBlueprintSha256: t.string(),
    expectedInstanceRevision: t.u64(),
    sourceDeckId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(constructionInstances.refitInstance),
);

export const ownConstructionLocation = db.view(
  { name: "own_construction_location", public: true },
  t.array(constructionInstances.locationProjection),
  auth.gameView(constructionInstances.ownLocation),
);

export const ownConstructionDoors = db.view(
  { name: "own_construction_doors", public: true },
  t.array(constructionDoors.doorProjection),
  auth.gameView(constructionDoors.ownDoors),
);
export const setConstructionDoor = db.reducer(
  {
    openingId: t.string(),
    expectedVisitId: t.string(),
    expectedRevision: t.u64(),
    open: t.bool(),
    operationId: t.string(),
  },
  auth.gameAction(alive(constructionDoors.requestDoor)),
);

export const ownConstructionNativePressure = db.view(
  { name: "own_construction_native_pressure", public: true },
  t.array(nativePressure.nativePressureProjection),
  auth.gameView(nativePressure.ownNativePressure),
);

// Shared-space admission is explicit and additive. No login relocates a ship.
export const joinSharedSystem = db.reducer(
  {
    characterId: t.string(),
    shipId: t.string(),
    expectedShipRevision: t.u64(),
    expectedAdmissionRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(sharedWorld.joinSharedSystem),
);
export const ownGiantDiscoveries = db.view(
  { name: "own_giant_discoveries", public: true },
  t.array(discoveryProjection),
  auth.gameView(ownDiscoveries),
);
export const ownExplorationChunks = db.view(
  { name: "own_exploration_chunks", public: true },
  t.array(explorationProjection),
  auth.gameView(exploration.ownExplorationChunks),
);
export const ownStarSystems = db.view(
  { name: "own_star_systems", public: true },
  t.array(ownStarSystemProjection),
  auth.gameView(starChart.ownStarSystems),
);
export const ownStarLanes = db.view(
  { name: "own_star_lanes", public: true },
  t.array(ownStarLaneProjection),
  auth.gameView(starChart.ownStarLanes),
);
export const setExplorationFocus = db.reducer(
  { systemId: t.string(), chunkX: t.i32(), chunkY: t.i32(), active: t.bool() },
  auth.gameAction(exploration.setExplorationFocus),
);
/** Outside `gameView`: also whoever waits in line reads the own place (#1762). */
export const ownPlayerPlace = db.view(
  { name: "own_player_place", public: true },
  t.array(playerLine.ownPlayerPlaceProjection),
  playerLine.ownPlayerPlace,
);
export const cancelPlayerLine = db.reducer((ctx) => {
  // A place may have opened while the leave button was in flight.
  const id = ctx.connectionId?.toHexString();
  if (id && ctx.db.authSession.connectionId.find(id)?.game) {
    auth.requireGame(ctx);
    leaveGame(ctx, true);
  } else playerLine.cancelPlayerLine(ctx);
});
export const operatorSetPlayerLimit = db.reducer(
  { operationId: t.string(), places: t.u32() },
  setPlayerLimit,
);
export const ownWorldAdmission = db.view(
  { name: "own_world_admission", public: true },
  t.array(sharedViews.ownWorldAdmissionProjection),
  auth.gameView(sharedViews.ownWorldAdmission),
);
// Remote plumes and RCS puffs: firing thrusters of perceived ships (exterior-only, coarse).
export const visibleShipExhaust = db.view(
  { name: "visible_ship_exhaust", public: true },
  t.array(sharedViews.visibleShipExhaustProjection),
  auth.gameView(sharedViews.visibleShipExhaust),
);
// The same for pages opened before release 45. No client asks for it any more: remove it after that.
export const visibleActuatorExhaust = db.view(
  { name: "visible_actuator_exhaust", public: true },
  t.array(sharedViews.visibleActuatorExhaustProjection),
  auth.gameView(sharedViews.visibleActuatorExhaust),
);
/** For pages opened before release 51; newer ones ask `near_ship_motion` and the area views. */
export const visibleShipMotion = db.view(
  { name: "visible_ship_motion", public: true },
  t.array(sharedViews.visibleShipMotionProjection),
  auth.gameView(sharedViews.visibleShipMotion),
);
/** Ships around a player that no pass brings, and the passes to the rest (area-passes.ts). */
export const nearShipMotion = db.view(
  { name: "near_ship_motion", public: true },
  t.array(sharedViews.visibleShipMotionProjection),
  auth.gameView(areaPasses.nearShipMotion),
);
export const nearShipExhaust = db.view(
  { name: "near_ship_exhaust", public: true },
  t.array(sharedViews.visibleShipExhaustProjection),
  auth.gameView(areaPasses.nearShipExhaust),
);
export const ownAreaPasses = db.view(
  { name: "own_area_passes", public: true },
  t.array(areaPasses.areaPassProjection),
  auth.gameView(areaPasses.ownAreaPasses),
);
/** Intent of a page: all areas around this cell have answered, so `near_*` may stop (`since` 0: not any more). */
export const sayAreasReady = db.reducer(
  { since: t.u64(), cellX: t.i64(), cellY: t.i64() },
  (ctx, args) => {
    auth.requireGame(ctx);
    areaPasses.sayAreasReady(ctx, args);
  },
);
/** Worked out once for everybody who shows the same pass: nothing here may depend on who asks. */
export const areaShipMotion = db.anonymousView(
  { name: "area_ship_motion", public: true },
  { pass: t.string() },
  t.array(sharedViews.visibleShipMotionProjection),
  areaPasses.areaShipMotion,
);
export const areaShipExhaust = db.anonymousView(
  { name: "area_ship_exhaust", public: true },
  { pass: t.string() },
  t.array(sharedViews.visibleShipExhaustProjection),
  areaPasses.areaShipExhaust,
);
/** A fight as everybody near it sees it (area-fights.ts). `visible_*` of the same lists stay for pages opened
 * before release 79. */
export const nearMissiles = db.view(
  { name: "near_missiles", public: true },
  t.array(missileFlightProjection),
  auth.gameView(areaFights.nearMissiles),
);
export const areaMissiles = db.anonymousView(
  { name: "area_missiles", public: true },
  { pass: t.string() },
  t.array(missileFlightProjection),
  areaFights.areaMissiles,
);
export const nearOrdnanceImpacts = db.view(
  { name: "near_ordnance_impacts", public: true },
  t.array(ordnanceImpactProjection),
  auth.gameView(areaFights.nearOrdnanceImpacts),
);
export const areaOrdnanceImpacts = db.anonymousView(
  { name: "area_ordnance_impacts", public: true },
  { pass: t.string() },
  t.array(ordnanceImpactProjection),
  areaFights.areaOrdnanceImpacts,
);
export const nearShipShots = db.view(
  { name: "near_ship_shots", public: true },
  t.array(ownShotProjection),
  auth.gameView(areaFights.nearShipShots),
);
export const areaShipShots = db.anonymousView(
  { name: "area_ship_shots", public: true },
  { pass: t.string() },
  t.array(ownShotProjection),
  areaFights.areaShipShots,
);
export const nearShieldImpacts = db.view(
  { name: "near_shield_impacts", public: true },
  t.array(visibleShieldImpactsProjection),
  auth.gameView(areaFights.nearShieldImpacts),
);
export const areaShieldImpacts = db.anonymousView(
  { name: "area_shield_impacts", public: true },
  { pass: t.string() },
  t.array(visibleShieldImpactsProjection),
  areaFights.areaShieldImpacts,
);
export const nearShipWounds = db.view(
  { name: "near_ship_wounds", public: true },
  t.array(visibleShipWoundsProjection),
  auth.gameView(areaFights.nearShipWounds),
);
export const areaShipWounds = db.anonymousView(
  { name: "area_ship_wounds", public: true },
  { pass: t.string() },
  t.array(visibleShipWoundsProjection),
  areaFights.areaShipWounds,
);
export const ownShipOrdnance = db.view(
  { name: "own_ship_ordnance", public: true },
  t.array(ownOrdnanceProjection),
  auth.gameView(missiles.ownShipOrdnance),
);
export const visibleShipDescriptions = db.view(
  { name: "visible_ship_descriptions", public: true },
  t.array(sharedViews.visibleShipDescriptionProjection),
  // Exterior only: a trusted prefab hull is named by its blueprint pin, never by instance data.
  auth.gameView((ctx) =>
    sharedViews.visibleShipDescriptions(ctx, (shipId) => {
      const platform = ctx.db.defensePlatform.shipId.find(shipId);
      return platform
        ? {
            publishedExteriorAssetId: "prefab:fed.s.sentinel",
            appearanceRevision: platform.revision,
          }
        : sharedViews.publishedShipExterior(ctx.db, shipId);
    }),
  ),
);
export const visibleBodyMotion = db.view(
  { name: "visible_body_motion", public: true },
  t.array(sharedViews.visibleBodyMotionProjection),
  auth.gameView(sharedViews.visibleBodyMotion),
);
export const visibleBodyDescriptions = db.view(
  { name: "visible_body_descriptions", public: true },
  t.array(sharedViews.visibleBodyDescriptionProjection),
  auth.gameView(sharedViews.visibleBodyDescriptions),
);

export const ownReachableCargoContainers = db.view(
  { name: "own_reachable_cargo_containers", public: true },
  t.array(scopedCargoContainerProjection),
  auth.gameView(scopedCargo.reachableCargoContainers),
);
export const ownReachableCargoItems = db.view(
  { name: "own_reachable_cargo_items", public: true },
  t.array(scopedCargoItemProjection),
  auth.gameView(scopedCargo.reachableCargoItems),
);
export const ownReachableCargoSlotPolicies = db.view(
  { name: "own_reachable_cargo_slot_policies", public: true },
  t.array(scopedCargoSlotPolicyProjection),
  auth.gameView(scopedCargo.reachableCargoSlotPolicies),
);
export const ownCarriedInventoryRevisions = db.view(
  { name: "own_carried_inventory_revisions", public: true },
  t.array(scopedCarriedRevisionProjection),
  auth.gameView(scopedCargo.carriedInventoryRevisions),
);
export const transferScopedCargoItem = db.reducer(
  {
    operationId: t.string(),
    itemId: t.string(),
    expectedItemRevision: t.u64(),
    sourceContainerId: t.string(),
    expectedSourceRevision: t.u64(),
    destinationContainerId: t.string(),
    expectedDestinationRevision: t.u64(),
    expectedCharacterRevision: t.u64(),
    x: t.i32(),
    y: t.i32(),
    rotated: t.bool(),
  },
  auth.gameAction(alive(scopedCargo.moveScopedCargo)),
);
export const equipScopedCargoItem = db.reducer(
  {
    operationId: t.string(),
    itemId: t.string(),
    expectedItemRevision: t.u64(),
    sourceContainerId: t.string(),
    expectedSourceRevision: t.u64(),
    expectedCharacterRevision: t.u64(),
  },
  auth.gameAction(alive(scopedCargo.equipScopedCargoItem)),
);
export const exchangeSuitLocker = db.reducer(
  {
    operationId: t.string(),
    sourceContainerId: t.string(),
    expectedSourceRevision: t.u64(),
    expectedCharacterRevision: t.u64(),
  },
  auth.gameAction(alive(scopedCargo.exchangeSuitLocker)),
);
export const setShipInventoryGrant = db.reducer(
  {
    shipId: t.string(),
    granteeId: t.string(),
    allow: t.bool(),
    durationSeconds: t.u32(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(scopedCargo.setShipInventoryGrant),
);
export const ownShipInventoryGrants = db.view(
  { name: "own_ship_inventory_grants", public: true },
  t.array(shipInventoryGrantProjection),
  auth.gameView(scopedCargo.ownShipInventoryGrants),
);
export const ownShipCargoContainers = db.view(
  { name: "own_ship_cargo_containers", public: true },
  t.array(shipCargoContainerProjection),
  auth.gameView(cargoContainers.ownShipCargoContainers),
);
export const placeCargoContainer = db.reducer(
  {
    shipId: t.string(),
    deckId: t.string(),
    sizeClass: t.string(),
    x: t.f64(),
    y: t.f64(),
    quarterTurns: t.u8(),
    label: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(cargoContainers.placeCargoContainer)),
);
export const moveCargoContainer = db.reducer(
  {
    containerId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    quarterTurns: t.u8(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(cargoContainers.moveCargoContainer)),
);
export const transferBetweenContainers = db.reducer(
  {
    itemId: t.string(),
    sourceContainerId: t.string(),
    destinationContainerId: t.string(),
    quantity: t.u32(),
    x: t.i32(),
    y: t.i32(),
    rotated: t.bool(),
    expectedSourceRevision: t.u64(),
    expectedDestinationRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(cargoContainers.transferBetweenContainers)),
);

export const ownConstructionSeat = db.view(
  { name: "own_construction_seat", public: true },
  t.array(constructionInteractions.constructionSeatProjection),
  auth.gameView(constructionInteractions.ownConstructionSeat),
);

export const enterAuthoredPilot = db.reducer(
  {
    stationId: t.string(),
    expectedStationRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(enterConstructionPilotAuthority)),
);
export const leaveAuthoredPilot = db.reducer(
  auth.gameAction((ctx) => {
    const actor = activeCharacterFor(ctx.db, ctx.sender);
    if (!actor?.connected) throw new SenderError("Active character required");
    recoverConstructionPilotAuthority(ctx, actor.id, "stand");
  }),
);
export const ownAuthoredFlights = db.view(
  { name: "own_authored_flights", public: true },
  t.array(authoredFlightProjection),
  auth.gameView(readAuthoredFlights),
);
export const ownAuthoredFlightFittings = db.view(
  { name: "own_authored_flight_fittings", public: true },
  t.array(authoredFlightFittingProjection),
  auth.gameView(readAuthoredFlightFittings),
);
export const ownAuthoredFlightPowerFittings = db.view(
  { name: "own_authored_flight_power_fittings", public: true },
  t.array(authoredFlightPowerFittingProjection),
  auth.gameView(readAuthoredFlightPowerFittings),
);

export const ownGameShipAccess = db.view(
  { name: "own_game_ship_access", public: true },
  t.array(gameShipAccessProjection),
  auth.gameView(readGameShipAccess),
);

export const ownNativeAirlocks = db.view(
  { name: "own_native_airlocks", public: true },
  t.array(nativeAirlock.nativeAirlockProjection),
  auth.gameView(nativeAirlock.ownNativeAirlocks),
);

/** Operator ship reducers resolve ship catalogues: load registry-composed ones first (X-3b). */
const withComponentSnapshots =
  <
    C extends {
      db: Parameters<typeof componentCatalog.syncComponentSnapshots>[0];
    },
    A,
  >(
    action: (ctx: C, args: A) => void,
  ) =>
  (ctx: C, args: A) => {
    componentCatalog.syncComponentSnapshots(ctx.db);
    action(ctx, args);
  };
/** Operator-only ship maintenance (deployment identity). See
 * the wiki page Operations/Ship Wipe Runbook. Never invoked automatically. */
export const operatorInstallSentinel = db.reducer(
  { operationId: t.string(), x: t.f64(), y: t.f64() },
  withComponentSnapshots(installSentinel),
);
/** The pirates of a base (#1224): off in every world until somebody turns them on. */
export const operatorSetPirateBase = db.reducer(
  { operationId: t.string(), baseId: t.string(), on: t.bool(), ships: t.u32() },
  withComponentSnapshots(pirates.setPirateBase),
);
/** The pair of wild gates (#248): in no world until somebody places them. */
export const operatorSetWildGates = db.reducer(
  { operationId: t.string(), on: t.bool() },
  withComponentSnapshots(setWildGates),
);
/** A giant asteroid (#1752): in no world until somebody places it. Without a plan it is taken away. */
export const operatorSetGiantAsteroid = db.reducer(
  {
    operationId: t.string(),
    id: t.string(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    shellJson: t.string(),
    heartJson: t.string(),
    contentsJson: t.string(),
  },
  withComponentSnapshots(setGiantAsteroid),
);
/** Supply ships that fly near players and can be attacked (#1441): off until somebody turns them on. */
export const operatorSetFreighters = db.reducer(
  { operationId: t.string(), on: t.bool() },
  withComponentSnapshots(freighters.setFreighters),
);
/** Players in space share the work of seeing ships (#1787): off until somebody turns it on. */
export const operatorSetAreaPasses = db.reducer(
  { operationId: t.string(), on: t.bool() },
  areaPasses.setAreaPasses,
);
/** The patrol of a station that helps against pirates (#1224): off until somebody turns it on. */
export const operatorSetStationPatrol = db.reducer(
  { operationId: t.string(), stationId: t.string(), on: t.bool() },
  withComponentSnapshots(patrols.setStationPatrol),
);
/** Put an uncrewed ship of the Common Watch at a station's berth, and take one away. */
export const operatorParkWatchShip = db.reducer(
  {
    operationId: t.string(),
    prefabId: t.string(),
    stationId: t.string(),
    berthId: t.string(),
  },
  withComponentSnapshots(parkWatchShip),
);
export const operatorRemoveWatchShip = db.reducer(
  { operationId: t.string(), shipId: t.string() },
  removeWatchShip,
);
/** The plan of today in the place of a parked Watch ship, with the same ID, name and berth (#1652). */
export const operatorReplaceWatchShip = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    shipId: t.string(),
    expectedInstanceRevision: t.u64(),
  },
  withComponentSnapshots(replaceWatchShip),
);
export const operatorRestoreSentinel = db.reducer(
  { operationId: t.string() },
  restoreSentinel,
);
export const operatorShieldRangePulse = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    shipId: t.string(),
    sector: t.u8(),
    weapons: t.array(t.string()),
    compare: t.bool(),
  },
  shieldRangePulse,
);
export const operatorSetStarterPrefab = db.reducer(
  {
    operationId: t.string(),
    prefabId: t.string(),
    expectedCatalogRevision: t.string(),
    allowLegacy: t.bool(),
  },
  withComponentSnapshots(setStarterPrefab),
);
export const operatorWipePlayerShips = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    expectedShips: t.u32(),
    expectedInstances: t.u32(),
    expectedCharacters: t.u32(),
  },
  withComponentSnapshots(wipePlayerShips),
);
export const operatorAssignPrefabShip = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    prefabId: t.string(),
    expectedCatalogRevision: t.string(),
    spawnPoseJson: t.string(),
    expectedCharacterShipId: t.string(),
    allowLegacy: t.bool(),
  },
  withComponentSnapshots(assignPrefabShip),
);
export const operatorIssuePrefabShip = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    expectedShipId: t.string(),
    expectedInstanceRevision: t.u64(),
    prefabId: t.string(),
    expectedCatalogRevision: t.string(),
    expectedBlueprintSha256: t.string(),
  },
  withComponentSnapshots(issuePrefabShip),
);
export const operatorInstallFactionFleet = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    expectedShipId: t.string(),
    expectedInstanceRevision: t.u64(),
    expectedFleetPinSet: t.string(),
  },
  withComponentSnapshots(installFactionFleet),
);
/** Operator-only, additive: binds a prefab storage socket (e.g. Wren's hold crate) to a
 * ship-owned container if needed and inserts new item instances. See ship-cargo-operator.ts. */
export const operatorStockShipCargo = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    characterId: t.string(),
    shipId: t.string(),
    socketKey: t.string(),
    containerName: t.string(),
    definitionIdsJson: t.string(),
  },
  withComponentSnapshots(stockShipCargo),
);
/** Operator-only, opt-in slotted container binding and stocking (#244 Phase 1). */
export const operatorStockSlottedShipCargo = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    characterId: t.string(),
    shipId: t.string(),
    socketKey: t.string(),
    containerName: t.string(),
    fixtureKind: t.string(),
    definitionIdsJson: t.string(),
  },
  withComponentSnapshots(stockSlottedShipCargo),
);
/** Operator-only, additive crates, suit lockers and propellant tank. See ship-stores-fit.ts. */
export const operatorFitShipStores = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    characterId: t.string(),
    shipId: t.string(),
    fitId: t.string(),
    expectedInstanceRevision: t.u64(),
    expectedBlueprintSha256: t.string(),
  },
  withComponentSnapshots(fitShipStores),
);
/** Operator-only preserving prefab refit: retain ship/deck ids, pose, owner and inventory.
 * Furnishing carry-over binds apply to the exact clean dry-run. See ship-upgrade.ts. */
export const operatorUpgradePrefabShip = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    shipId: t.string(),
    expectedSourceBlueprintSha256: t.string(),
    expectedInstanceRevision: t.u64(),
    targetPrefabId: t.string(),
    expectedTargetBlueprintSha256: t.string(),
    fromDryRunOperationId: t.option(t.string()),
  },
  withComponentSnapshots(upgradePrefabShip),
);

export const operatorSweepShipState = db.procedure(
  { operationId: t.string(), dryRun: t.bool(), expectedRows: t.u32() },
  t.string(),
  (ctx, args) => ctx.withTx((tx) => sweepShipState(tx, args)),
);
export const operatorNewestPlan = db.procedure(
  { shipId: t.string() },
  t.string(),
  (ctx, { shipId }) => ctx.withTx((tx) => newestPlan(tx, shipId)),
);
export const operatorNewestShip = db.reducer(
  {
    shipId: t.string(),
    operationId: t.string(),
    source: t.string(),
    revision: t.u64(),
    target: t.string(),
  },
  withComponentSnapshots(requestNewest),
);
export const wakeNewestShip = db.reducer(
  { onSchedule: shipNewestWake },
  { wake: shipNewestWake.rowType },
  withComponentSnapshots(wakeNewest),
);

/** Operator-only targeted replacement; ship storage loss must be explicit. */
export const operatorReplacePrefabShip = db.reducer(
  {
    operationId: t.string(),
    dryRun: t.bool(),
    characterId: t.string(),
    shipId: t.string(),
    expectedSourceBlueprintSha256: t.string(),
    expectedInstanceRevision: t.u64(),
    targetPrefabId: t.string(),
    expectedTargetCatalogRevision: t.string(),
    expectedTargetBlueprintSha256: t.string(),
    discardShipStorage: t.bool(),
  },
  withComponentSnapshots(replacePrefabShip),
);

export const ownAuthoredFlightPhysics = db.view(
  { name: "own_authored_flight_physics", public: true },
  t.array(authoredFlightPhysicsProjection),
  auth.gameView(readAuthoredFlightPhysics),
);
export const ownAuthoredFlightActuators = db.view(
  { name: "own_authored_flight_actuators", public: true },
  t.array(authoredFlightActuatorProjection),
  auth.gameView(readAuthoredFlightActuators),
);

export const setShipRights = db.reducer(
  {
    shipId: t.string(),
    granteeId: t.string(),
    grantId: t.string(),
    expectedRevision: t.u64(),
    rights: t.u8(),
    oneVisit: t.bool(),
    endWithOwner: t.bool(),
    operationId: t.string(),
  },
  passengers.setShipRights,
);
export const grantShipPassenger = db.reducer(
  {
    shipId: t.string(),
    granteeId: t.string(),
    expectedInstanceRevision: t.u64(),
    expectedFlightRevision: t.u64(),
    durationSeconds: t.u32(),
    operationId: t.string(),
  },
  passengers.grantShipPassenger,
);
export const boardShipPassenger = db.reducer(
  {
    grantId: t.string(),
    expectedGrantRevision: t.u64(),
    expectedVisitId: t.string(),
    expectedLocationRevision: t.u64(),
    expectedAdmissionRevision: t.u64(),
    operationId: t.string(),
  },
  alive(passengers.boardShipPassenger),
);
export const revokeShipPassenger = db.reducer(
  { grantId: t.string(), expectedRevision: t.u64(), operationId: t.string() },
  passengers.revokeShipPassenger,
);
export const returnShipPassenger = db.reducer(
  {
    expectedVisitId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  alive(passengers.returnShipPassenger),
);

export const ownPassengerGrants = db.view(
  { name: "own_passenger_grants", public: true },
  t.array(passengerViews.passengerGrantProjection),
  auth.gameView(passengerViews.ownPassengerGrants),
);

export const ownPassengerVisit = db.view(
  { name: "own_passenger_visit", public: true },
  t.array(passengerViews.passengerVisitProjection),
  auth.gameView(passengerViews.ownPassengerVisit),
);

export const currentPassengerInterior = db.view(
  { name: "current_passenger_interior", public: true },
  t.array(passengerViews.passengerInteriorProjection),
  auth.gameView(passengerViews.currentPassengerInterior),
);

export const operatorSetCrewPasses = db.reducer(
  { operationId: t.string(), on: t.bool() },
  crewPasses.setCrewPasses,
);
export const sendChat = db.reducer(
  {
    channel: t.string(),
    body: t.string(),
    target: t.string(),
    replyTo: t.string(),
  },
  auth.gameAction(chat.sendChat),
);
export const ownChatLinks = db.view(
  { name: "own_chat_links", public: true },
  t.array(chat.chatLinksRow),
  auth.gameView(chat.ownChatLinks),
);
export const ownChat = db.view(
  { name: "own_chat", public: true },
  t.array(chat.chatRow),
  auth.gameView(chat.ownChat),
);
export const sayCrewReady = db.reducer(
  { pass: t.string() },
  auth.gameAction(crewPasses.sayCrewReady),
);
export const ownCrewPass = db.view(
  { name: "own_crew_pass", public: true },
  t.array(crewPasses.passRow),
  auth.gameView(crewPasses.ownCrewPass),
);
export const roomCrew = db.anonymousView(
  { name: "room_crew", public: true },
  { pass: t.string() },
  t.array(passengerViews.interiorCrewProjection),
  (ctx, args) => crewPasses.roomCrew(placedContext(ctx), args),
);
/** Looks, last actions and effects of the same people, for the same pass (#2544). */
export const roomLooks = db.anonymousView(
  { name: "room_looks", public: true },
  { pass: t.string() },
  t.array(crewPresentation.crewPresentationProjection),
  (ctx, args) => crewPasses.roomLooks(placedContext(ctx), args),
);
export const roomActions = db.anonymousView(
  { name: "room_actions", public: true },
  { pass: t.string() },
  t.array(combatTold.combatActionProjection),
  (ctx, args) => crewPasses.roomActions(placedContext(ctx), args),
);
export const roomEffects = db.anonymousView(
  { name: "room_effects", public: true },
  { pass: t.string() },
  t.array(itemEffects.activeEffectProjection),
  (ctx, args) => crewPasses.roomEffects(placedContext(ctx), args),
);
export const roomDrones = db.anonymousView(
  { name: "room_drones", public: true },
  { pass: t.string() },
  t.array(droneTables.droneProjection),
  (ctx, args) => crewPasses.roomDrones(placedContext(ctx), args),
);
export const currentInteriorCrew = db.view(
  { name: "current_interior_crew", public: true },
  t.array(passengerViews.interiorCrewProjection),
  auth.gameView(passengerViews.currentInteriorCrew),
);

/** Additive (2026-09-29): looks, visible equipment and pose state for the other bodies that
 * `current_interior_crew` already shows the viewer; see crew-presentation.ts. */
export const visibleCrewPresentation = db.view(
  { name: "visible_crew_presentation", public: true },
  t.array(crewPresentation.crewPresentationProjection),
  auth.gameView(crewPresentation.visibleCrewPresentation),
);

/** Additive (#291): caller's authoritative interior room/portal visibility scope. */
export const ownInteriorVisibility = db.view(
  { name: "own_interior_visibility", public: true },
  t.array(interiorVisibility.interiorVisibilityProjection),
  auth.gameView(interiorVisibility.ownInteriorVisibility),
);
/** Additive (#493): what stands in the rooms a visitor sees now, of a ship its owner changed. */
export const ownInteriorRooms = db.view(
  { name: "own_interior_rooms", public: true },
  t.array(visitorShip.interiorRoomProjection),
  auth.gameView(visitorShip.ownInteriorRooms),
);

export const admittedSystemScapes = db.view(
  { name: "admitted_system_scapes", public: true },
  t.array(systemMap.systemScapeProjection),
  auth.gameView(systemMap.admittedSystemScapes),
);
export const nearbyFieldAsteroids = db.view(
  { name: "nearby_field_asteroids", public: true },
  t.array(systemMap.nearbyFieldProjection),
  auth.gameView(priced(systemMap.nearbyFieldAsteroids)),
);

export const ownShipZones = db.view(
  { name: "own_ship_zones", public: true },
  t.array(shipZoneProjection),
  auth.gameView(readOwnShipZones),
);

export const editShipFurnishing = db.reducer(
  {
    instanceId: t.string(),
    sourceObjectId: t.string(),
    action: t.string(),
    dx: t.f64(),
    dy: t.f64(),
    yaw: t.f64(),
    snap: t.bool(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(editFurnishing),
);

export const ownShipDockingLinks = db.view(
  { name: "own_ship_docking_links", public: true },
  t.array(evaDocking.shipDockingLinkProjection),
  auth.gameView(evaDocking.ownShipDockingLinks),
);
export const ownDockedBoardingRequests = db.view(
  { name: "own_docked_boarding_requests", public: true },
  t.array(evaDocking.dockedBoardingRequestProjection),
  auth.gameView(evaDocking.ownDockedBoardingRequests),
);
export const visibleShipDockingLinks = db.view(
  { name: "visible_ship_docking_links", public: true },
  t.array(evaDocking.shipDockingLinkProjection),
  auth.gameView(evaDocking.visibleShipDockingLinks),
);
export const requestDockedBoarding = db.reducer(
  {
    linkId: t.string(),
    targetShipId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.requestDockedBoarding)),
);
export const cancelDockedBoardingRequest = db.reducer(
  {
    requestId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.cancelDockedBoardingRequest)),
);
export const acceptDockedBoardingRequest = db.reducer(
  {
    requestId: t.string(),
    expectedRevision: t.u64(),
    expectedInstanceRevision: t.u64(),
    expectedFlightRevision: t.u64(),
    durationSeconds: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.acceptDockedBoardingRequest)),
);
export const requestShipDock = db.reducer(
  {
    shipId: t.string(),
    entryId: t.string(),
    targetShipId: t.string(),
    targetEntryId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.requestShipDock)),
);
export const acceptShipDock = db.reducer(
  {
    linkId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.acceptShipDock)),
);
export const undockShip = db.reducer(
  {
    linkId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaDocking.undockShip)),
);

export const ownEvaTetherLinks = db.view(
  { name: "own_eva_tether_links", public: true },
  t.array(evaTether.evaTetherLinkProjection),
  auth.gameView(evaTether.ownEvaTetherLinks),
);
export const visibleEvaTetherLinks = db.view(
  { name: "visible_eva_tether_links", public: true },
  t.array(evaTether.evaTetherLinkProjection),
  auth.gameView(evaTether.visibleEvaTetherLinks),
);
export const attachEvaTether = db.reducer(
  {
    targetKind: t.string(),
    targetId: t.string(),
    maxLengthM: t.f64(),
    mode: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaTether.attachEvaTether)),
);
export const setEvaTetherMode = db.reducer(
  {
    mode: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaTether.setEvaTetherMode)),
);
export const detachEvaTether = db.reducer(
  {
    linkId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaTether.detachEvaTether)),
);
export const boardTetheredRescue = db.reducer(
  {
    targetCharacterId: t.string(),
    shipId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(evaTether.boardTetheredRescue)),
);

export const ownTractorBeamLinks = db.view(
  { name: "own_tractor_beam_links", public: true },
  t.array(tractorBeam.ownTractorBeamLinkProjection),
  auth.gameView(tractorBeam.ownTractorBeamLinks),
);
export const visibleTractorBeamLinks = db.view(
  { name: "visible_tractor_beam_links", public: true },
  t.array(tractorBeam.visibleTractorBeamLinkProjection),
  auth.gameView(tractorBeam.visibleTractorBeamLinks),
);
export const engageTractorBeam = db.reducer(
  {
    targetKind: t.string(),
    targetId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(tractorBeam.engageTractorBeam)),
);
export const updateTractorTarget = db.reducer(
  {
    holdX: t.f64(),
    holdY: t.f64(),
    holdZ: t.f64(),
    holdRotation: t.f64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(tractorBeam.updateTractorTarget)),
);
export const releaseTractorBeam = db.reducer(
  {
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(tractorBeam.releaseTractorBeam),
);
export const snapTractorCargoToGrid = db.reducer(
  {
    containerId: t.string(),
    gridX: t.f64(),
    gridY: t.f64(),
    quarterTurns: t.u8(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(tractorBeam.snapTractorCargoToGrid)),
);

export const visibleSalvageContainers = db.view(
  { name: "visible_salvage_containers", public: true },
  t.array(salvage.visibleSalvageContainerProjection),
  auth.gameView(salvage.visibleSalvageContainers),
);
export const visibleSalvageItems = db.view(
  { name: "visible_salvage_items", public: true },
  t.array(salvage.visibleSalvageItemProjection),
  auth.gameView(salvage.visibleSalvageItems),
);
export const lootSalvageItem = db.reducer(
  {
    salvageId: t.string(),
    itemId: t.string(),
    targetContainerId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(salvage.lootSalvageItem)),
);
export const collectSalvage = db.reducer(
  { shipId: t.string(), salvageId: t.string() },
  auth.gameAction(alive(collect)),
);
export const visibleShipSalvageDrones = db.view(
  { name: "visible_ship_salvage_drones", public: true },
  t.array(visibleShipSalvageDroneProjection),
  auth.gameView(visibleSalvageDrones),
);
export const collectSalvageByDrone = db.reducer(
  { shipId: t.string(), salvageId: t.string() },
  auth.gameAction(alive(collectByDrone)),
);

export const orderShipPickups = db.reducer(
  { shipId: t.string(), salvageIds: t.array(t.string()), drone: t.bool() },
  auth.gameAction(alive(pickups.enqueueShipPickups)),
);
export const cancelShipPickups = db.reducer(
  { shipId: t.string() },
  auth.gameAction(alive(pickups.cancelShipPickups)),
);
export const ownShipPickupQueue = db.view(
  { name: "own_ship_pickup_queue", public: true },
  t.array(pickupQueueProjection),
  auth.gameView(pickups.ownShipPickupQueue),
);

// Procedural asteroid mining (#1180, #1045).
export const visibleMiningBeams = db.view(
  { name: "visible_mining_beams", public: true },
  t.array(visibleMiningBeamProjection),
  auth.gameView(mining.visibleMiningBeams),
);
export const nearbyFieldRockVeins = db.view(
  { name: "nearby_field_rock_veins", public: true },
  t.array(nearbyFieldRockVeinProjection),
  auth.gameView(priced(mining.nearbyFieldRockVeins)),
);
export const nearbyRockShapes = db.view(
  { name: "nearby_rock_shapes", public: true },
  t.array(nearbyRockShapeProjection),
  auth.gameView(mining.nearbyRockShapes),
);
export const ownShipMiningNotice = db.view(
  { name: "own_ship_mining_notice", public: true },
  t.array(ownShipMiningNoticeProjection),
  auth.gameView(mining.ownShipMiningNotice),
);
export const startMiningRock = db.reducer(
  {
    shipId: t.string(),
    rockId: t.string(),
    veinIndex: t.i32().optional(),
  },
  auth.gameAction(alive(mining.startMiningRock)),
);
export const carveRock = db.reducer(
  { shipId: t.string(), rockId: t.string(), x: t.f64(), y: t.f64() },
  auth.gameAction(alive(mining.carveRock)),
);
export const stopMiningRock = db.reducer(
  {
    shipId: t.string(),
    mountId: t.string().optional(),
  },
  auth.gameAction(alive(mining.stopMiningRock)),
);
export const revealRockFind = db.reducer(
  { shipId: t.string(), rockId: t.string() },
  auth.gameAction(alive(mining.revealRockFind)),
);

// Plan stations (#490).
export const visibleStations = db.view(
  { name: "visible_stations", public: true },
  t.array(stationPlanTables.visibleStationProjection),
  auth.gameView(stationPlan.visibleStations),
);
export const ownStationRooms = db.view(
  { name: "own_station_rooms", public: true },
  t.array(stationRooms.stationRoomProjection),
  auth.gameView(stationRooms.ownStationRooms),
);
export const publishedStationPlan = db.procedure(
  { planId: t.string(), planRevision: t.u32() },
  t.string(),
  (ctx, args) =>
    ctx.withTx((tx) => stationPlan.publishedStationPlanForCaller(tx, args)),
);
export const ownStationVisit = db.view(
  { name: "own_station_visit", public: true },
  t.array(stationPlanTables.ownStationVisitProjection),
  auth.gameView(stationPlan.ownStationVisit),
);
export const ownStationRole = db.view(
  { name: "own_station_role", public: true },
  t.array(stationPlanTables.ownStationRoleProjection),
  auth.gameView(stationPlan.ownStationRole),
);
export const operatorPlaceStation = db.reducer(
  {
    operationId: t.string(),
    stationId: t.string(),
    planId: t.string(),
    planRevision: t.u32(),
    systemId: t.string(),
    name: t.string(),
    factionId: t.string(),
    x: t.f64(),
    y: t.f64(),
    heading: t.f64(),
    stage: t.string(),
  },
  stationPlan.placeStation,
);
export const operatorBringBelow = db.reducer(
  { operationId: t.string(), shipId: t.string() },
  stationDocking.bringBelow,
);
export const operatorSetStationTester = db.reducer(
  { operationId: t.string(), characterId: t.string(), allowed: t.bool() },
  stationPlan.setStationTester,
);
export const operatorPlaceCharacter = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    stationId: t.string(),
    roomId: t.string(),
  },
  stationPlan.placeCharacter,
);
export const visibleStationBerths = db.view(
  { name: "visible_station_berths", public: true },
  t.array(stationDockingTables.stationBerthProjection),
  auth.gameView(stationDocking.visibleStationBerths),
);
export const visibleStationHatches = db.view(
  { name: "visible_station_hatches", public: true },
  t.array(stationDockingTables.stationHatchProjection),
  auth.gameView(stationHatches.visibleStationHatches),
);
export const ownStationBerth = db.view(
  { name: "own_station_berth", public: true },
  t.array(stationDockingTables.ownStationBerthProjection),
  auth.gameView(stationDocking.ownStationBerths),
);
export const ownHangars = db.view(
  { name: "own_hangars", public: true },
  t.array(stationDockingTables.ownHangarProjection),
  auth.gameView(hangarGuests.ownHangars),
);
export const letIntoHangar = db.reducer(
  { shipId: t.string(), characterId: t.string(), allowed: t.bool() },
  auth.gameAction(alive(hangarGuests.letIntoHangar)),
);
export const chooseHangar = db.reducer(
  { shipId: t.string() },
  auth.gameAction(alive(hangarGuests.chooseHangar)),
);
export const requestStationBerth = db.reducer(
  { stationId: t.string(), berthId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationDocking.requestStationBerth)),
);
export const cancelStationBerth = db.reducer(
  { operationId: t.string() },
  auth.gameAction(alive(stationDocking.cancelStationBerth)),
);
export const leaveStationBerth = db.reducer(
  { operationId: t.string() },
  auth.gameAction(alive(stationDocking.leaveStationBerth)),
);
export const operatorSetStationBerthClosed = db.reducer(
  {
    operationId: t.string(),
    stationId: t.string(),
    berthId: t.string(),
    closed: t.bool(),
  },
  stationDocking.setStationBerthClosed,
);
export const visibleStationCargo = db.view(
  { name: "visible_station_cargo", public: true },
  t.array(stationCargoTables.visibleStationCargoProjection),
  auth.gameView(stationCargo.visibleStationCargo),
);
export const visibleStationCranes = db.view(
  { name: "visible_station_cranes", public: true },
  t.array(stationCranesTables.visibleStationCraneProjection),
  auth.gameView(stationCranes.visibleStationCranes),
);
export const setStationCrane = db.reducer(
  {
    stationId: t.string(),
    craneId: t.string(),
    on: t.bool(),
    ordersJson: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(stationCranes.setStationCrane)),
);
export const ownStationCargo = db.view(
  { name: "own_station_cargo", public: true },
  t.array(stationCargoTables.ownStationCargoProjection),
  auth.gameView(stationCargo.ownStationCargo),
);
const craneRequest = {
  stationId: t.string(),
  bayId: t.string(),
  shipId: t.string(),
  containerIds: t.array(t.string()),
  load: t.bool(),
  speed: t.f64(),
};
export const previewDockCrane = db.procedure(
  craneRequest,
  t.string(),
  (ctx, args) =>
    ctx.withTx((tx) => {
      auth.requireGame(tx);
      return stationCargo.previewDockCrane(tx, args);
    }),
);
export const orderDockCrane = db.reducer(
  { ...craneRequest, preview: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationCargo.orderDockCrane)),
);
export const releaseStationCargo = db.reducer(
  {
    stationId: t.string(),
    bayId: t.string(),
    shipId: t.string(),
    containerIds: t.array(t.string()),
    load: t.bool(),
    operationId: t.string(),
  },
  auth.gameAction(alive(stationCargo.releaseStationCargo)),
);
export const withdrawStationCargo = db.reducer(
  { containerIds: t.array(t.string()), operationId: t.string() },
  auth.gameAction(alive(stationCargo.withdrawStationCargo)),
);
export const enterStation = db.reducer(
  { stationId: t.string() },
  auth.gameAction(alive(stationPlan.enterStation)),
);
export const leaveStation = db.reducer(
  {},
  auth.gameAction(alive(stationPlan.leaveStation)),
);
export const useStationAirlock = db.reducer(
  { stationId: t.string() },
  auth.gameAction(alive(stationAirlock.useStationAirlock)),
);
export const ownLockPanel = db.view(
  { name: "own_lock_panel", public: true },
  t.array(lockTables.lockPanel),
  auth.gameView(locks.ownLockPanel),
);
export const useLockReader = db.reducer(
  { target: t.string(), action: t.string(), input: t.string() },
  auth.gameAction(alive(locks.useLockReader)),
);
export const operateLock = db.reducer(
  {
    target: t.string(),
    action: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(locks.operateLock)),
);
export const visibleStationDoors = db.view(
  { name: "visible_station_doors", public: true },
  t.array(stationWaysTables.visibleStationDoorProjection),
  auth.gameView(stationWays.visibleStationDoors),
);
export const visibleStationLifts = db.view(
  { name: "visible_station_lifts", public: true },
  t.array(stationWaysTables.visibleStationLiftProjection),
  auth.gameView(stationWays.visibleStationLifts),
);
export const visibleStationGates = db.view(
  { name: "visible_station_gates", public: true },
  t.array(stationWaysTables.visibleStationGateProjection),
  auth.gameView(stationWays.visibleStationGates),
);
// Camera pictures on the screens the player stands at, and who is on them (#1761).
export const setScreenUse = db.reducer(
  { screenId: t.string() },
  auth.gameAction(screenUseRules.setScreenUse),
);
export const visibleBusyScreens = db.view(
  { name: "visible_busy_screens", public: true },
  t.array(screenUseRules.busyGlass),
  auth.gameView(screenUseRules.visibleBusyScreens),
);
export const ownScreenFeeds = db.view(
  { name: "own_screen_feeds", public: true },
  t.array(screenFeedTables.screenFeedProjection),
  auth.gameView(screenFeeds.ownScreenFeeds),
);
export const visibleScreenPeople = db.view(
  { name: "visible_screen_people", public: true },
  t.array(screenFeedTables.screenPersonProjection),
  auth.gameView(screenFeeds.visibleScreenPeople),
);
export const visibleScreenLooks = db.view(
  { name: "visible_screen_looks", public: true },
  t.array(crewPresentation.crewPresentationProjection),
  auth.gameView(screenFeeds.visibleScreenLooks),
);
export const switchScreenCamera = db.reducer(
  { screenId: t.string(), slot: t.i32(), cameraId: t.string() },
  auth.gameAction(alive(screenFeeds.switchScreenCamera)),
);
export const callStationLift = db.reducer(
  { liftId: t.string(), deck: t.i32() },
  auth.gameAction(alive(stationWays.callLift)),
);
export const pressStationDoor = db.reducer(
  { doorId: t.string() },
  auth.gameAction(alive(stationWays.pressDoor)),
);
export const lockStationDoor = db.reducer(
  { doorId: t.string(), locked: t.bool() },
  auth.gameAction(alive(stationWays.lockDoor)),
);
export const closeStationGate = db.reducer(
  { gateId: t.string(), closed: t.bool() },
  auth.gameAction(alive(stationWays.closeGate)),
);
export const visibleStationSections = db.view(
  { name: "visible_station_sections", public: true },
  t.array(stationPowerTables.visibleStationSectionProjection),
  auth.gameView(stationPower.visibleStationSections),
);
export const visibleStationBatteries = db.view(
  { name: "visible_station_batteries", public: true },
  t.array(stationPowerTables.visibleStationBatteryProjection),
  auth.gameView(stationPower.visibleStationBatteries),
);
/** Additive: which machines of the station run. */
export const visibleStationMachines = db.view(
  { name: "visible_station_machines", public: true },
  t.array(stationPowerTables.visibleStationMachineProjection),
  auth.gameView(stationPower.visibleStationMachines),
);
export const ownStationPower = db.view(
  { name: "own_station_power", public: true },
  t.array(stationPowerTables.ownStationPowerProjection),
  auth.gameView(stationPower.ownStationPower),
);
export const ownStationWarnings = db.view(
  { name: "own_station_warnings", public: true },
  t.array(stationDefenceTables.ownStationWarningProjection),
  auth.gameView(stationDefence.ownStationWarnings),
);
/** Additive: what a station says to a ship that hit it, before it takes it for an attacker. */
export const ownStationCautions = db.view(
  { name: "own_station_cautions", public: true },
  t.array(stationDefenceTables.ownStationCautionProjection),
  auth.gameView(stationDefence.ownStationCautions),
);
export const setStationSwitch = db.reducer(
  { targetId: t.string(), on: t.bool(), expectedRevision: t.u64() },
  auth.gameAction(alive(stationPower.setStationSwitch)),
);
export const operatorSetStationFault = db.reducer(
  {
    operationId: t.string(),
    stationId: t.string(),
    kind: t.string(),
    targetId: t.string(),
    present: t.bool(),
  },
  stationPower.operatorSetStationFault,
);

// Machines and belts that work while nobody is there (#565).
export const visibleFactoryLines = db.view(
  { name: "visible_factory_lines", public: true },
  t.array(factoryTables.factoryLineProjection),
  auth.gameView(factoryLines.visibleFactoryLines),
);
export const lookAtFactory = db.reducer(
  {},
  auth.gameAction(alive(factoryLines.lookAtFactory)),
);
export const orderFactoryMachine = db.reducer(
  {
    lineId: t.string(),
    machineId: t.string(),
    productId: t.string(),
    batches: t.u32(),
  },
  auth.gameAction(alive(factoryLines.orderFactoryMachine)),
);
/** Choose what a waiting machine makes, before it is started. */
export const setFactoryRecipe = db.reducer(
  { lineId: t.string(), machineId: t.string(), productId: t.string() },
  auth.gameAction(alive(factoryLines.setFactoryRecipe)),
);
export const changeFactoryOrder = db.reducer(
  { lineId: t.string(), machineId: t.string(), change: t.string() },
  auth.gameAction(alive(factoryLines.changeFactoryOrder)),
);
/** Build and take away pieces of a line in a cargo room, all of them or none (#699). */
export const ownBuildingMetal = db.view(
  { name: "own_building_metal", public: true },
  t.array(factoryTables.buildingMetalProjection),
  auth.gameView(buildingMetal.ownBuildingMetal),
);
export const setFactoryCrane = db.reducer(
  {
    lineId: t.string(),
    craneId: t.string(),
    fromId: t.string(),
    toId: t.string(),
    goods: t.string(),
    keep: t.u32(),
    on: t.bool(),
    seenJson: t.string(),
    operationId: t.string(),
    expectedRevision: t.u64(),
  },
  auth.gameAction(alive(factoryCranes.setFactoryCrane)),
);
export const buildFactoryLine = db.reducer(
  {
    roomId: t.string(),
    editsJson: t.string(),
    /** The layout the player saw, empty for a room without a line. */
    seenJson: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(factoryBuilding.buildFactoryLine)),
);
/** A machine as a storage: what lies in it is there to take, and a small one is filled there. */
export const openFactoryMachine = db.reducer(
  { lineId: t.string(), machineId: t.string() },
  auth.gameAction(alive(factoryLines.openFactoryMachine)),
);
/** The hand slots of a small machine (#699). */
export const loadFactoryMachine = db.reducer(
  {
    lineId: t.string(),
    machineId: t.string(),
    productId: t.string(),
    units: t.u32(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(factoryBuilding.loadFactoryMachine)),
);
export const scrapInMachine = db.reducer(
  {
    lineId: t.string(),
    machineId: t.string(),
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(factoryBuilding.scrapInMachine)),
);
export const unloadFactoryMachine = db.reducer(
  {
    lineId: t.string(),
    machineId: t.string(),
    slot: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(factoryBuilding.unloadFactoryMachine)),
);
export const wakeFactoryLine = db.reducer(
  { onSchedule: factoryTables.factoryWake },
  { wake: factoryTables.factoryWake.rowType },
  factoryLines.wakeLine,
);
export const operatorPlaceFactoryLine = db.reducer(
  { operationId: t.string(), instanceId: t.string(), designId: t.string() },
  factoryLines.placeFactoryLine,
);
export const operatorRemoveFactoryLine = db.reducer(
  { operationId: t.string(), lineId: t.string() },
  factoryLines.removeFactoryLine,
);
export const operatorSupplyFactoryLine = db.reducer(
  {
    operationId: t.string(),
    lineId: t.string(),
    storeId: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
  },
  factoryLines.supplyFactoryLine,
);
export const operatorSetFactoryCratePolicy = db.reducer(
  {
    operationId: t.string(),
    lineId: t.string(),
    storeId: t.string(),
    policy: t.string(),
  },
  factoryLines.setFactoryCratePolicy,
);
export const operatorDamageFactoryMachine = db.reducer(
  {
    operationId: t.string(),
    lineId: t.string(),
    machineId: t.string(),
    damaged: t.bool(),
  },
  factoryLines.setFactoryMachineDamaged,
);
export const repairFactoryMachine = db.reducer(
  {
    lineId: t.string(),
    machineId: t.string(),
  },
  auth.gameAction(alive(factoryLines.repairFactoryMachine)),
);

// The arena's combat drones (#490).
export const visibleDrones = db.view(
  { name: "visible_drones", public: true },
  t.array(droneTables.droneProjection),
  auth.gameView(drones.visibleDrones),
);
// Who has noticed the player, and cameras that do not work (#728).
export const ownStationNotices = db.view(
  { name: "own_station_notices", public: true },
  t.array(stationSightTables.stationNoticeProjection),
  auth.gameView(stationSight.ownStationNotices),
);
// Where something happened on this station, for everybody on it (#879).
export const ownStationAlarm = db.view(
  { name: "own_station_alarm", public: true },
  t.array(stationSightTables.stationAlarmProjection),
  auth.gameView(stationAlarm.ownStationAlarm),
);
export const ownStationState = db.view(
  { name: "own_station_state", public: true },
  t.array(stationStateTables.ownStationStateProjection),
  auth.gameView(stationState.ownStationState),
);
export const setStationDrill = db.reducer(
  { on: t.bool() },
  auth.gameAction(alive(stationState.setStationDrill)),
);
// What the character who plays now knows of each station they have been on (#1808).
export const ownStationMaps = db.view(
  { name: "own_station_maps", public: true },
  t.array(ownStationMapProjection),
  auth.gameView(stationMap.ownStationMaps),
);
export const takeStationMap = db.reducer(
  { fixtureId: t.string() },
  auth.gameAction(alive(stationMap.takeStationMap)),
);
// What a guard says to the player (#879).
export const ownReactions = db.view(
  { name: "own_reactions", public: true },
  t.array(ruleTables.ownReactionProjection),
  auth.gameView(reactions.ownReactions),
);
// Talks with the people of a station (#879).
export const visibleCaptains = db.view(
  { name: "visible_captains", public: true },
  t.array(captainTables.visibleCaptain),
  auth.gameView(visitingCaptains),
);
export const ownDialogue = db.view(
  { name: "own_dialogue", public: true },
  t.array(ruleTables.ownDialogueProjection),
  auth.gameView(priced(dialogues.ownDialogue)),
);
export const startTalk = db.reducer(
  { npcId: t.string() },
  auth.gameAction(alive(dialogues.startTalk)),
);
export const chooseDialogue = db.reducer(
  { serial: t.u64(), choice: t.u32() },
  auth.gameAction(alive(dialogues.chooseDialogue)),
);
export const endTalk = db.reducer({}, auth.gameAction(dialogues.endTalk));
// Scripted station scenes (#876): delivered only while playing for this player, never as a list.
export const ownScene = db.view(
  { name: "own_scene", public: true },
  t.array(ruleTables.ownSceneProjection),
  auth.gameView(scenes.ownScene),
);
export const endScene = db.reducer(
  { playId: t.string(), skipped: t.bool() },
  auth.gameAction(scenes.endScene),
);
export const ownQuests = db.view(
  { name: "own_quests", public: true },
  t.array(ruleTables.ownQuestProjection),
  auth.gameView(priced(quests.ownQuests)),
);
export const ownQuestPast = db.view(
  { name: "own_quest_past", public: true },
  t.array(ruleTables.ownQuestPastProjection),
  auth.gameView(priced(quests.ownQuestPast)),
);
// What the character knows, and what they read or hear at this moment (#1783).
export const ownKnowledge = db.view(
  { name: "own_knowledge", public: true },
  t.array(knowledgeTables.ownKnowledgeProjection),
  auth.gameView(knowledge.ownKnowledge),
);
export const ownLeads = db.view(
  { name: "own_leads", public: true },
  t.array(knowledgeTables.ownLeadProjection),
  auth.gameView(knowledge.ownLeads),
);
export const ownReading = db.view(
  { name: "own_reading", public: true },
  t.array(knowledgeTables.ownReadingProjection),
  auth.gameView(knowledge.ownReading),
);
export const ownHearing = db.view(
  { name: "own_hearing", public: true },
  t.array(knowledgeTables.ownHearingProjection),
  auth.gameView(knowledge.ownHearing),
);
export const readThing = db.reducer(
  { piece: t.string() },
  auth.gameAction(alive(knowledge.readThing)),
);
export const stopReading = db.reducer(
  {},
  auth.gameAction(knowledge.stopReading),
);
export const crossLead = db.reducer(
  { topic: t.string(), crossed: t.bool() },
  auth.gameAction(knowledge.crossLead),
);
export const ownStationWork = db.view(
  { name: "own_station_work", public: true },
  t.array(ruleTables.ownStationWorkProjection),
  auth.gameView(stationWork.ownStationWork),
);
export const abandonQuest = db.reducer(
  { questId: t.string() },
  auth.gameAction(thenTalk(quests.abandonQuest)),
);
export const visibleBrokenCameras = db.view(
  { name: "visible_broken_cameras", public: true },
  t.array(stationSightTables.brokenCameraProjection),
  auth.gameView(stationSight.visibleBrokenCameras),
);
export const visibleWatchingCameras = db.view(
  { name: "visible_watching_cameras", public: true },
  t.array(stationSightTables.watchingCameraProjection),
  auth.gameView(stationSight.visibleWatchingCameras),
);
export const arenaBoard = db.view(
  { name: "arena_board", public: true },
  t.array(droneTables.arenaBoardProjection),
  auth.gameView(drones.arenaBoard),
);
export const spawnDrones = db.reducer(
  {
    droneType: t.string(),
    count: t.u32(),
    level: t.u32(),
    behaviour: t.string(),
    armourId: t.string(),
    fire: t.string(),
    returns: t.string(),
    side: t.string(),
  },
  auth.gameAction(alive(drones.spawnDrones)),
);
export const ownArenaPrizes = db.view(
  { name: "own_arena_prizes", public: true },
  t.array(droneTables.arenaPrizeProjection),
  auth.gameView(readArenaPrizes),
);
export const collectArenaPrize = db.reducer(
  {
    definitionId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(collectPrize)),
);
/** Additive (#465): the blueprints of a character, and what the research desk does for them. */
export const ownResearch = db.view(
  { name: "own_research", public: true },
  t.array(researchTables.ownResearchProjection),
  auth.gameView(priced(research.ownResearch)),
);
export const startStudy = db.reducer(
  {
    itemId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(research.startStudy)),
);
/** Additive: plans for ship parts of a better technology, from a spare part. */
export const ownSpareShipParts = db.view(
  { name: "own_spare_ship_parts", public: true },
  t.array(researchTables.ownSpareShipPartProjection),
  auth.gameView(research.ownSpareShipParts),
);
export const startPlanStudy = db.reducer(
  {
    planId: t.string(),
    partId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(research.startPlanStudy)),
);
export const startMaking = db.reducer(
  {
    definitionId: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(research.startMaking)),
);
/** Additive (#1465): the same with the stats the maker chose, for twice the material. */
export const startCustomOrder = db.reducer(
  {
    definitionId: t.string(),
    stats: t.array(t.string()),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(research.startMaking)),
);
export const collectResearch = db.reducer(
  { expectedRevision: t.u64(), operationId: t.string() },
  auth.gameAction(alive(research.collectResearch)),
);
export const clearDrones = db.reducer(
  {},
  auth.gameAction(alive(drones.clearDrones)),
);
export const setArenaAmmo = db.reducer(
  { endless: t.bool() },
  auth.gameAction(alive(drones.setArenaAmmo)),
);
export const ownTestItems = db.view(
  { name: "own_test_items", public: true },
  t.array(armouryTables.armouryCopyProjection),
  auth.gameView(armoury.testItemsView),
);
export const openStationRack = db.reducer(
  { rackId: t.string() },
  auth.gameAction(alive(stationRacks.openStationRack)),
);
export const restStationRack = db.reducer(
  { onSchedule: stationRacksTables.stationRackTimer },
  { timer: stationRacksTables.stationRackTimer.rowType },
  stationRacks.restStationRack,
);
export const visibleRackSlots = db.view(
  { name: "visible_rack_slots", public: true },
  t.array(stationRacksTables.visibleRackSlotProjection),
  auth.gameView((ctx) => [
    ...stationRacks.visibleRackSlots(ctx),
    ...gunLockers.visibleGunLockers(ctx),
    ...ammoStores.visibleMagazines(ctx),
  ]),
);

export const ownCharacterWallet = db.view(
  { name: "own_character_wallet", public: true },
  t.array(ownCharacterWalletProjection),
  auth.gameView(stationHosting.ownCharacterWallet),
);

export const visibleStationShops = db.view(
  { name: "visible_station_shops", public: true },
  t.array(visibleStationShopProjection),
  auth.gameView(stationShops.visibleStationShops),
);
export const visibleShopShelves = db.view(
  { name: "visible_shop_shelves", public: true },
  t.array(visibleShopShelfProjection),
  auth.gameView(stationShops.visibleShopShelves),
);
export const ownResaleOffers = db.view(
  { name: "own_resale_offers", public: true },
  t.array(ownResaleOfferProjection),
  auth.gameView(priced(stationShops.ownResaleOffers)),
);
/** Additive (#1241): what the docked ships of the player hold for these shops. */
export const ownCargoResaleOffers = db.view(
  { name: "own_cargo_resale_offers", public: true },
  t.array(ownCargoResaleOfferProjection),
  auth.gameView(priced(shipCargoSale.ownCargoResaleOffers)),
);
/** Additive (#924): ore and metal of the player that these shops buy by the kilogram. */
export const ownBulkOffers = db.view(
  { name: "own_bulk_offers", public: true },
  t.array(ownBulkOfferProjection),
  auth.gameView(priced(bulkSale.ownBulkOffers)),
);
/** Additive (#876): what somebody changed about prices, for the browser that works them out as well. */
export const visibleEconomy = db.view(
  { name: "visible_economy", public: true },
  t.array(visibleEconomyProjection),
  auth.gameView(priced(visibleEconomyRows)),
);
export const visibleStationPurse = db.view(
  { name: "visible_station_purse", public: true },
  t.array(visibleStationPurseProjection),
  auth.gameView(stationShops.visibleStationPurse),
);
/** Additive (#1036): the small ships that the yard of this station builds and sells. */
export const visibleYardShips = db.view(
  { name: "visible_yard_ships", public: true },
  t.array(visibleYardShipProjection),
  auth.gameView(priced(yard.visibleYardShips)),
);
/** Additive (#1036): what the yard pays for the player's own ships at this station. */
export const ownYardOffers = db.view(
  { name: "own_yard_offers", public: true },
  t.array(ownYardOfferProjection),
  auth.gameView(priced(yardSale.ownYardOffers)),
);
export const visibleStationDeliveries = db.view(
  { name: "visible_station_deliveries", public: true },
  t.array(visibleStationDeliveryProjection),
  auth.gameView(stationShops.visibleStationDeliveries),
);
/** Additive (#1441): what the other stations had when their last supply ship left. */
export const visibleTradeNews = db.view(
  { name: "visible_trade_news", public: true },
  t.array(visibleTradeNewsProjection),
  auth.gameView(stationShops.visibleTradeNews),
);
export const visibleDeliveryShips = db.view(
  { name: "visible_delivery_ships", public: true },
  t.array(visibleDeliveryShipProjection),
  auth.gameView(visibleDeliveryShipRows),
);
export const ownStationFreight = db.view(
  { name: "own_station_freight", public: true },
  t.array(ownStationFreightProjection),
  auth.gameView(ownStationFreightRows),
);
export const loadStationFreight = db.reducer(
  { freightId: t.string(), shipId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationShops.loadStationFreight)),
);
/** Additive (#985): your own ships in the berths, with their design, for the ship builder. */
export const shipsAtCounter = db.procedure(t.string(), (ctx) =>
  ctx.withTx((tx) => {
    readEconomy(tx.db);
    return shipBuilding.shipsAtCounter(tx);
  }),
);
export const startDraftFlight = db.reducer(
  {
    shipId: t.string(),
    startId: t.string(),
    expectedInstanceRevision: t.u64(),
    commandsJson: t.string(),
    trialId: t.string(),
  },
  auth.gameAction(alive(trials.startDraftFlight)),
);
export const flyDraft = db.procedure(
  {
    trialId: t.string(),
    throttle: t.f32(),
    turn: t.f32(),
    fire: t.bool(),
    target: t.u8(),
    aimX: t.f64(),
    aimY: t.f64(),
    boost: t.bool(),
    cruise: t.bool(),
    brake: t.bool(),
  },
  t.string(),
  (ctx, args) => ctx.withTx((tx) => trials.flyDraft(tx, args)),
);
export const leaveDraftFlight = db.reducer(
  { trialId: t.string() },
  auth.gameAction((ctx, args) => trials.dropDraftFlight(ctx, args.trialId)),
);
export const expireDraftFlight = db.reducer(
  { onSchedule: draftFlight },
  { wake: draftFlight.rowType },
  trials.expireDraftFlight,
);
/** Additive (#985): change the inside of your own ship at the counter of the Ship Hall. */
export const changeShip = db.reducer(
  {
    shipId: t.string(),
    expectedInstanceRevision: t.u64(),
    commandsJson: t.string(),
    expectedCredits: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuilding.changeShip)),
);
export const upgradeChangedShip = db.reducer(
  {
    shipId: t.string(),
    expectedInstanceRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuilding.upgradeChangedShip)),
);
/** Additive (#986): operator switch between instant-for-credits and drone build queue. */
export const operatorSetShipBuildMode = db.reducer(
  { operationId: t.string(), mode: t.string() },
  shipBuildQueueOps.operatorSetShipBuildMode,
);
/** Additive (#986): start a piece-by-piece drone build queue after reserving all material. */
export const startShipBuildQueue = db.reducer(
  {
    shipId: t.string(),
    expectedInstanceRevision: t.u64(),
    commandsJson: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuildQueueOps.startShipBuildQueue)),
);
/** Additive (#1491): drones build a new ship from the bare hull of a plan; it is moored when done. */
export const startNewShip = db.reducer(
  {
    startId: t.string(),
    commandsJson: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuildNew.startNewShip)),
);
/** Additive (#986): repair damaged/destroyed hull sections and components via the same drone build queue. */
export const orderDroneRepairs = db.reducer(
  {
    shipId: t.string(),
    operationId: t.string(),
    damageIds: t.array(t.string()),
  },
  auth.gameAction(alive(shipBuildQueueOps.orderDroneRepairs)),
);
export const orderDerelictSalvage = db.reducer(
  { shipId: t.string(), targets: t.array(t.string()) },
  auth.gameAction(alive(derelicts.orderDerelictSalvage)),
);
export const startShipRepairQueue = db.reducer(
  {
    shipId: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuildQueueOps.startShipRepairQueue)),
);
/** Additive (#1442): the station at whose berth the ship lies mends it for credits. */
export const buyShipRepair = db.reducer(
  {
    shipId: t.string(),
    stationId: t.string(),
    mostCredits: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuildQueueOps.buyShipRepair)),
);
export const ownRepairOffer = db.view(
  { name: "own_repair_offer", public: true },
  t.array(ownRepairOfferProjection),
  auth.gameView(priced(shipBuildQueueOps.ownRepairOffer)),
);
export const ownStationRepairOffer = db.view(
  { name: "own_station_repair_offer", public: true },
  t.array(ownStationRepairOfferProjection),
  auth.gameView(priced(shipBuildQueueOps.ownStationRepairOffer)),
);
export const ownStationRepairReport = db.view(
  { name: "own_station_repair_report", public: true },
  t.array(ownStationRepairReportProjection),
  auth.gameView(shipBuildQueueOps.ownStationRepairReport),
);
/** Additive (#986): stop a build queue and return all unbuilt reserved materials. */
export const cancelShipBuildQueue = db.reducer(
  { shipId: t.string(), operationId: t.string() },
  auth.gameAction(alive(shipBuildQueueOps.cancelShipBuildQueue)),
);
/** Additive (#986): immediately check and resume a paused build queue (e.g. after bringing material). */
export const resumeShipBuildQueue = db.reducer(
  { shipId: t.string() },
  auth.gameAction(alive(shipBuildQueueOps.resumeShipBuildQueue)),
);
/** Additive (#986): scheduled wake that commits one finished piece per timer firing. */
export const wakeShipBuildQueue = db.reducer(
  { onSchedule: shipBuildWake },
  { wake: shipBuildWake.rowType },
  shipBuildQueueOps.wakeShipBuildQueue,
);
/** Additive (#986): filtered view of the active character's own ship build queues. */
export const ownShipBuildQueue = db.view(
  { name: "own_ship_build_queue", public: true },
  t.array(ownShipBuildQueueProjection),
  auth.gameView(shipBuildQueueOps.ownShipBuildQueue),
);
/** Additive (#987): deliver crafted production-chain ship goods toward the next hull plan trial. */
export const deliverHullPlanTrial = db.reducer(
  {
    definitionId: t.string(),
    quantity: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(hullPlansOps.deliverHullPlanTrial)),
);
/** Additive (#987): claim the next hull plan licence once XP, skills, and trial/research are met. */
export const claimHullPlan = db.reducer(
  { operationId: t.string() },
  auth.gameAction(alive(hullPlansOps.claimHullPlan)),
);
/** Additive (#987): move a berthed ship's hull size class up (with plan) or down (when it fits). */
export const resizeShipPlan = db.reducer(
  {
    shipId: t.string(),
    expectedInstanceRevision: t.u64(),
    targetSizeClass: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(hullPlansOps.resizeShipPlan)),
);
/** Additive (#987): filtered view of the active character's own hull plans and progress. */
export const ownHullPlans = db.view(
  { name: "own_hull_plans", public: true },
  t.array(ownHullPlansProjection),
  auth.gameView(priced(hullPlansOps.ownHullPlans)),
);
export const chooseStationShip = db.reducer(
  { stationId: t.string(), shipId: t.string() },
  auth.gameAction(alive(stationShops.chooseStationShip)),
);
export const bringShipParts = db.reducer(
  {
    shipId: t.string(),
    fromShipId: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipBuilding.bringShipParts)),
);
export const shopDelivery = db.procedure(
  {
    bulk: t.bool(),
    shopId: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
  },
  t.string(),
  (ctx, args) =>
    ctx.withTx((tx) => {
      auth.requireGame(tx);
      readEconomy(tx.db);
      return args.bulk
        ? bulkSale.bulkDelivery(tx, args)
        : stationShops.shopDelivery(tx, args);
    }),
);
const shopPurchase = {
  shopId: t.string(),
  definitionId: t.string(),
  quality: t.string(),
  quantity: t.u32(),
  expectedUnitPrice: t.u64(),
  expectedRevision: t.u64(),
  operationId: t.string(),
};
export const buyShopItem = db.reducer(
  shopPurchase,
  auth.gameAction(alive(stationShops.buyShopItem)),
);
export const buyShopFreight = db.reducer(
  { ...shopPurchase, expectedShipId: t.string() },
  auth.gameAction(alive(stationShops.buyShopItem)),
);
export const sellShopItem = db.reducer(
  {
    shopId: t.string(),
    itemId: t.string(),
    expectedCredits: t.u64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(stationShops.sellShopItem)),
);
/** Additive (#1241): sell out of a container on the cargo grid of a docked ship. */
export const sellShipCargo = db.reducer(
  {
    shopId: t.string(),
    itemId: t.string(),
    expectedCredits: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(shipCargoSale.sellShipCargo)),
);
/** Additive (#924): sell so many kilograms of one ore or metal. */
export const sellBulkGoods = db.reducer(
  {
    shopId: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
    expectedCredits: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(bulkSale.sellBulkGoods)),
);
/** Additive (#1441): buy so many kilograms of one ore or metal into the crates of a docked ship. */
const bulkPurchase = {
  shopId: t.string(),
  definitionId: t.string(),
  quantity: t.u32(),
  expectedCredits: t.u64(),
  operationId: t.string(),
};
export const buyBulkGoods = db.reducer(
  bulkPurchase,
  auth.gameAction(alive(bulkSale.buyBulkGoods)),
);
export const buyBulkDelivery = db.reducer(
  { ...bulkPurchase, expectedShipId: t.string() },
  auth.gameAction(alive(bulkSale.buyBulkGoods)),
);
/** Additive (#1438): what the shops in this room ask players to bring. */
export const visibleStationOrders = db.view(
  { name: "visible_station_orders", public: true },
  t.array(visibleStationOrderProjection),
  auth.gameView(priced(stationOrders.visibleStationOrders)),
);
export const takeStationOrder = db.reducer(
  { orderId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationOrders.takeStationOrder)),
);
export const deliverStationOrder = db.reducer(
  { orderId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationOrders.deliverStationOrder)),
);
export const placeStationCore = db.reducer(
  {
    shipId: t.string(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    name: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(ownStationTrade.placeStationCore)),
);
export const stampHomePad = db.reducer(
  {
    shipId: t.string(),
    expectedRevision: t.u64(),
    quote: t.string(),
    operationId: t.string(),
  },
  auth.gameAction(alive(installHomePad)),
);
export const sellOwnStation = db.reducer(
  { shipId: t.string(), expectedCredits: t.u64(), operationId: t.string() },
  auth.gameAction(alive(ownStationTrade.sellOwnStation)),
);
export const setStationGuest = db.reducer(
  { shipId: t.string(), name: t.string(), allow: t.bool(), uses: t.bool() },
  auth.gameAction(ownedStations.setStationGuest),
);
export const visibleOwnStations = db.view(
  { name: "visible_own_stations", public: true },
  t.array(ownStationTables.visibleOwnStationProjection),
  auth.gameView(ownedStations.visibleOwnStations),
);
export const readStationAttack = db.reducer(
  { id: t.string() },
  auth.gameAction(stationAlerts.readStationAttack),
);
export const ownStationAttacks = db.view(
  { name: "own_station_attacks", public: true },
  t.array(ownStationTables.ownStationAttackProjection),
  auth.gameView(stationAlerts.ownStationAttacks),
);
export const ownStationGuests = db.view(
  { name: "own_station_guests", public: true },
  t.array(ownStationTables.ownStationGuestProjection),
  auth.gameView(ownedStations.ownStationGuests),
);
export const ownStationOffers = db.view(
  { name: "own_station_offers", public: true },
  t.array(ownStationTables.ownStationOfferProjection),
  auth.gameView(priced(ownStationTrade.ownStationOffers)),
);
/** Sealed crates between two stations (#1438). */
export const visibleStationHauls = db.view(
  { name: "visible_station_hauls", public: true },
  t.array(visibleStationHaulProjection),
  auth.gameView(priced(stationHauls.visibleStationHauls)),
);
export const takeStationHaul = db.reducer(
  { haulId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationHauls.takeStationHaul)),
);
export const deliverStationHaul = db.reducer(
  { haulId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationHauls.deliverStationHaul)),
);
export const handOverStationHaul = db.reducer(
  { haulId: t.string(), operationId: t.string() },
  auth.gameAction(alive(stationHauls.handOverStationHaul)),
);
/** Additive (#1438): the rare pieces that players sold to the shops in this room. */
export const visibleSecondHand = db.view(
  { name: "visible_second_hand", public: true },
  t.array(visibleSecondHandProjection),
  auth.gameView(secondHand.visibleSecondHand),
);
export const buySecondHand = db.reducer(
  {
    shopId: t.string(),
    itemId: t.string(),
    expectedCredits: t.u64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(secondHand.buySecondHand)),
);
/** Additive (#1036): buy a finished ship at the counter of the yard. */
export const buyYardShip = db.reducer(
  {
    prefabId: t.string(),
    expectedCredits: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(yard.buyYardShip)),
);
/** Additive (#1036): sell an own, empty ship at a berth to the yard. */
export const sellShipToYard = db.reducer(
  {
    shipId: t.string(),
    expectedCredits: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(yardSale.sellShipToYard)),
);
/** Additive (#718): what a hidden place right beside the player offers. */
export const ownContrabandOffers = db.view(
  { name: "own_contraband_offers", public: true },
  t.array(contrabandTables.ownContrabandOfferProjection),
  auth.gameView(priced(contraband.ownContrabandOffers)),
);
/** Additive (#718): the find the player still has to answer for. */
export const ownLawCase = db.view(
  { name: "own_law_case", public: true },
  t.array(contrabandTables.ownLawCaseProjection),
  auth.gameView(law.ownLawCase),
);
/** Additive (#718): the substance at work on the player. */
export const ownSubstanceState = db.view(
  { name: "own_substance_state", public: true },
  t.array(contrabandTables.ownSubstanceProjection),
  auth.gameView(substances.ownSubstanceState),
);
export const buyContraband = db.reducer(
  {
    definitionId: t.string(),
    expectedPrice: t.u64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(contrabandTrade.buyContraband)),
);
export const sellContraband = db.reducer(
  {
    itemId: t.string(),
    expectedPrice: t.u64(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(contrabandTrade.sellContraband)),
);
export const answerLaw = db.reducer(
  {
    choice: t.string(),
    expectedRevision: t.u64(),
    operationId: t.string(),
  },
  auth.gameAction(alive(lawAnswer.answerLaw)),
);
export const leaveInterview = db.reducer(
  {},
  auth.gameAction(alive(lawAnswer.leaveInterview)),
);
export const claimTestAllowance = db.reducer(
  { operationId: t.string() },
  auth.gameAction(alive(stationShops.claimTestAllowance)),
);
/** What a character has beside credits, the latest changes of all their money, and their jobs. */
export const ownCurrencies = db.view(
  { name: "own_currencies", public: true },
  t.array(walletTables.ownCurrencyProjection),
  auth.gameView(wallet.ownCurrencies),
);
export const ownCurrencyChanges = db.view(
  { name: "own_currency_changes", public: true },
  t.array(walletTables.ownCurrencyChangeProjection),
  auth.gameView(wallet.ownCurrencyChanges),
);
export const ownJobs = db.view(
  { name: "own_jobs", public: true },
  t.array(walletTables.ownJobProjection),
  auth.gameView(priced(stationJobs.ownJobs)),
);
export const takeStationJob = db.reducer(
  { jobId: t.string(), operationId: t.string() },
  auth.gameAction(alive(thenTalk(stationJobs.takeStationJob))),
);
export const claimStationJob = db.reducer(
  { jobId: t.string(), operationId: t.string() },
  auth.gameAction(alive(thenTalk(stationJobs.claimStationJob))),
);
export const dropStationJob = db.reducer(
  { jobId: t.string() },
  auth.gameAction(alive(thenTalk(stationJobs.dropStationJob))),
);
export const operatorGrantCurrency = db.reducer(
  {
    operationId: t.string(),
    characterId: t.string(),
    currency: t.string(),
    amount: t.u64(),
  },
  wallet.operatorGrantCurrency,
);
export const setStationShopOpen = db.reducer(
  { stationId: t.string(), shopId: t.string(), open: t.bool() },
  stationShops.setStationShopOpen,
);
export const callStationDelivery = db.reducer(
  { stationId: t.string(), route: t.string() },
  stationShops.callStationDelivery,
);

export const visibleTransitGates = db.view(
  { name: "visible_transit_gates", public: true },
  t.array(visibleTransitGateProjection),
  auth.gameView(transitGate.visibleTransitGates),
);
export const registerTransitGate = db.reducer(
  {
    operationId: t.string(),
    gateId: t.string(),
    systemId: t.string(),
    name: t.string(),
    x: t.f64(),
    y: t.f64(),
    heading: t.f64(),
    specJson: t.string(),
    destinationSystemId: t.string(),
    destinationGateId: t.string(),
    destinationX: t.f64(),
    destinationY: t.f64(),
    destinationHeading: t.f64(),
    powerAvailableMW: t.f64(),
    powered: t.bool(),
    expectedRevision: t.u64(),
  },
  transitGate.registerTransitGate,
);
/** A star system besides the first one: into the world, or away again while nobody uses it. */
export const operatorOpenStarSystem = db.reducer(
  { operationId: t.string(), key: t.string(), open: t.bool() },
  starSystem.openStarSystem,
);
export const operatorGradeRollout = db.reducer(
  {
    operationId: t.string(),
    action: t.string(),
    expectedRevision: t.u64(),
    expectedTechnology: t.u32(),
  },
  gradeRollout,
);
/** Release step: the asteroid fields of a star system onto its live map (#1180). */
export const operatorApplySystemFields = db.reducer(
  {
    operationId: t.string(),
    system: t.string(),
    dryRun: t.bool(),
    expectedRevision: t.u64(),
  },
  applySystemFields,
);
/** Takes one of these fields off the live map again. */
export const operatorRemoveSystemField = db.reducer(
  {
    operationId: t.string(),
    system: t.string(),
    fieldId: t.string(),
    dryRun: t.bool(),
    expectedRevision: t.u64(),
  },
  removeSystemField,
);
/** The way home from another star system for a ship that cannot fly any more. */
export const callShipTow = db.reducer(
  { call: t.bool() },
  // Also for the dead: the death screen offers it.
  auth.gameAction(shipTows.callShipTow),
);
export const visibleShipTows = db.view(
  { name: "visible_ship_tows", public: true },
  t.array(visibleShipTowProjection),
  auth.gameView(shipTows.visibleShipTows),
);
export const setTransitGateService = db.reducer(
  {
    operationId: t.string(),
    gateId: t.string(),
    action: t.string(),
    powerAvailableMW: t.f64(),
    faultCode: t.string(),
    lifecycle: t.string(),
    expectedRevision: t.u64(),
  },
  transitGate.setTransitGateService,
);
export const requestShipTransit = db.reducer(
  {
    operationId: t.string(),
    gateId: t.string(),
    shipId: t.string(),
  },
  auth.gameAction(alive(transitGate.requestShipTransit)),
);
export const cancelShipTransit = db.reducer(
  {
    operationId: t.string(),
    gateId: t.string(),
  },
  operatorOrGameAction(transitGate.cancelShipTransit),
);
export const signalArrivalReady = db.reducer(
  { startMicros: t.u64() },
  (ctx, { startMicros }) => {
    auth.requireGame(ctx);
    arrivalReady(ctx, startMicros);
  },
);
export const ownArrivalScenery = db.view(
  { name: "own_arrival_scenery", public: true },
  t.array(arrivalProjection),
  auth.gameView(arrivalScenery),
);
export const visibleShipJumpDrives = db.view(
  { name: "visible_ship_jump_drives", public: true },
  t.array(visibleShipJumpDriveProjection),
  auth.gameView(jumpDrive.visibleShipJumpDrives),
);
export const requestShipJumpDrive = db.reducer(
  {
    operationId: t.string(),
    shipId: t.string(),
    targetSystemId: t.string(),
    targetX: t.f64(),
    targetY: t.f64(),
    targetName: t.string(),
  },
  auth.gameAction(
    alive(
      (
        ctx: Parameters<typeof jumpDrive.requestShipJumpDrive>[0],
        args: jumpDrive.RequestShipJumpDriveArgs,
      ) => {
        if (jumpDrive.requestShipJumpDrive(ctx, args))
          skillPacts.jumpTogether(ctx, args);
      },
    ),
  ),
);
export const cancelShipJumpDrive = db.reducer(
  {
    operationId: t.string(),
    shipId: t.string(),
  },
  auth.gameAction(jumpDrive.cancelShipJumpDrive),
);
export const operatorSetShipJumpDrive = db.reducer(
  {
    operationId: t.string(),
    shipId: t.string(),
    installed: t.bool(),
    tankSize: t.string(),
    fuelL: t.f64(),
  },
  jumpDrive.operatorSetShipJumpDrive,
);

export const ownPlayerTrade = db.view(
  { name: "own_player_trade", public: true },
  t.array(tradeStatus),
  auth.gameView(trades.ownTrade),
);
export const requestPlayerTrade = db.reducer(
  { characterId: t.string() },
  auth.gameAction(alive(trades.requestTrade)),
);
export const updatePlayerTrade = db.reducer(
  {
    id: t.string(),
    revision: t.u64(),
    action: t.string(),
    itemId: t.string(),
    amount: t.u64(),
  },
  auth.gameAction(trades.updateTrade),
);
