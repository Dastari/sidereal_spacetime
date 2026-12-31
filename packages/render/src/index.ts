import { outsideRange } from "./environment/body-visibility";
import { homePadId } from "@sidereal/content/home-pad";
import { BATTLE_MARKS } from "@sidereal/content/battle-marks";
import { allOrDispose } from "./asset-digest";
import { visiblePipelines } from "./visible-pipelines";
import { createRosterArrivals, type ArrivalCue } from "./roster-arrivals";
import { qualitySession } from "./quality-session";
import {
  fightDetail,
  setSceneQuality,
  type QualityControls,
} from "./quality-presets";
import type { SeenGiant } from "./mining/look/giants";
import type { ShipStrike } from "./environment/area-strike";
import type { AreaView } from "./environment/area-view";
import {
  JUMP_VIEW,
  jumpDrawsBack,
  type JumpMoment,
} from "./environment/jump-look";
import {
  createStationDockingView,
  landingPadSeen,
  openHangars,
  type StationDockingState,
  withoutUnseenHangar,
} from "./station-docking";
import { createLandingGear } from "./ship-landing-gear";
import { createRepairDroneView } from "./repair-drone-view";
import { createBerthDrones } from "./berth-drones";
import { createShipJumpDrive, type JumpDriveState } from "./jump-drive";
import {
  fireEnvelopes,
  lockRefusal,
  type EnvelopeMount,
  projectContacts,
  type RadarContact,
} from "./fire-envelope";
import {
  projectTracks,
  type SpaceTrack,
  type Sphere,
} from "./space-projection";
import { aimAtPart } from "./aimed-part";
import { readShipWounds } from "@sidereal/sim/ship-wounds";
import { createHangarZoom, roomFillsView } from "./hangar-zoom";
import { createHelmAim, pointerHeading, type PilotMount } from "./helm-aim";
import { createStruckQuery } from "./struck-surface";
import type { MountAudio } from "./game-sound";
import {
  createMountEffects,
  type MountEvent,
  type MountChargeEvent,
  type MissileEvent,
  type LoadedTubes,
  type OrdnanceImpactEvent,
  type ShieldImpactEvent,
  type ShieldHazardKind,
  type ShieldHazardLoad,
  type ShieldHazardSector,
} from "./ship-activation";
export type { ShieldHazardKind, ShieldHazardLoad, ShieldHazardSector };
import { createFieldJolt } from "./field-jolt";
import { createPracticeBuoys } from "./practice-buoys";
import { createFlightMotion, type FlightStamp } from "./flight-motion";
import { createDeckInUse } from "./deck-in-use";
import {
  createEvaReturn,
  warmPreparedShip,
  type EvaReturnLoadControl,
} from "./eva-return";
import { sessionTemplate } from "./orbital-session";
import { createVesselLifecycle } from "./vessel-lifecycle";
import {
  notifyFramePassed,
  renderRootMeshes,
  renderRootReady,
  restoreMeshEffect,
} from "./mesh-readiness";
import { installBabylonDownloads } from "./babylon-downloads";
import { fetchWorldFiles } from "./entry-files";
import { ROOM_LIGHT_URL } from "./environment/room-light";
export {
  fetchJumpFiles,
  fetchShipFiles,
  fetchStationFiles,
  fetchWorldFiles,
  prewarmShipStructure,
  prewarmStationInside,
} from "./entry-files";
import { loadProgress } from "./load-progress";
import { publishedShipAccessBytes as publishedAccessBytes } from "./prefab-ship/wayfarer-access-assets";
import { createFurnishingPreview } from "./furnishing-preview";
import {
  createLoosePieces,
  type LoosePieces,
  type LooseShow,
} from "./prefab-ship/loose-pieces";
import type { FurnishingOverride } from "@sidereal/content/wayfarer-furnishings";
import { cabinLighting, type ParkedCabinLighting } from "./cabin-lighting";
import { getAuthoredAssetLightSources } from "./authored-asset-lighting";
import { createPbrLightBudget } from "./pbr-light-budget";
import { LIGHTNING } from "@sidereal/sim/area-hazards";
import {
  ambienceLooksIn,
  type AmbienceMusic,
} from "@sidereal/content/ambience";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { celestialObservationRadius } from "./environment/reviewed-star-catalog";
import { createFlightActiveSet } from "./flight-active-set";
import { guardFrames } from "./frame-guard";
import { createDrawMeshCandidates } from "./draw-mesh-candidates";
import { createFastSnapshot } from "./fast-snapshot";
import { skipSearchForFreshPaint } from "./fresh-paint";
import {
  createStaticMaterialFreeze,
  invalidateStaticMaterials,
} from "./static-material-freeze";
import { installOpaqueDrawOrder } from "./opaque-draw-order";
import { createDebugVisibilityRevision } from "./debug-visibility-revision";
import { createShipGlowOccluders } from "./ship-glow-occluders";
import { createLocalGlowController } from "./local-glow-controller";
import { setMeshRole } from "./mesh-roles";
import { legacyMeshRole, legacyCutawayFade } from "./legacy-mesh-role";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  createGroundItems,
  loadGroundItem,
  type GroundItem,
} from "./ground-items";
import {
  createObjectOnScreenCache,
  pickProjected,
  createScreenBounds,
  type SceneBox,
  type ScreenRect,
} from "./object-on-screen";
import { isMassive } from "@sidereal/sim/rock-carving";
import { createMagazineStock } from "./magazine-stock";
import { createCabinLife } from "./cabin-life";
import { createRoomFire } from "./room-fire";
import { createShipCupboards } from "./ship-cupboards";
import { createShipRacks } from "./ship-racks";
import {
  createShipCargo,
  freightShaderSamples,
  type ShipCargoPlacement,
} from "./ship-cargo";
export type { ShipCargoPlacement } from "./ship-cargo";
import {
  loadConstructionInstance,
  createConstructionLighting,
  type ConstructionRenderInput,
} from "./construction-instance";
import {
  createLocalLightBudget,
  type LocalLightLimit,
} from "./local-light-budget";
import { prepareWorldAntialiasing } from "./antialiasing-pipeline";
import { createTargetView } from "./target-view";
import { createShipMap } from "./ship-map";
export type { ShipMapPicture, ShipMapWish } from "./ship-map";
import { protectCameraTextures } from "./camera-texture-recovery";
import { createRenderEngine } from "./render-engine";
import { guardShaderDisposal } from "./shader-disposal";
import { damageShaderSamples } from "./machine-damage";
import { stepDistantHull } from "./prefab-ship/compact-exterior";
import { shaderBudget, shaderFrameBusy } from "./shader-budget";
import { createViewCalm } from "./view-calm";
import { createQuietBuild, keepShaders } from "./shader-keeping";
import {
  guardTextureBindingFailure,
  readRenderBackend,
  readWebGPUFailure,
  recordWebGPUFailure,
  resolveRenderBackend,
  createRenderBackendPreference,
  type RenderBackendChoice,
} from "./render-backend";
import {
  createWebGPUPipelinePrewarm,
  ensureScenePassTarget,
  prepareDrawsAhead,
  resolveScenePassTarget,
  WEBGPU_ASYNC_PIPELINES_STORAGE_KEY,
  readWebGPUAsyncPipelines,
  writeWebGPUAsyncPipelines,
  resolveWebGPUPipelinePreferences,
  type WebGPUPipelinePreferences,
  type WebGPUPipelinePrewarmBudget,
  type WebGPUPipelinePrewarmSnapshot,
  type WebGPUPipelinePrewarmTag,
} from "./webgpu-pipeline-prewarm";
export {
  WEBGPU_ASYNC_PIPELINES_STORAGE_KEY,
  readWebGPUAsyncPipelines,
  writeWebGPUAsyncPipelines,
  resolveWebGPUPipelinePreferences,
  type WebGPUPipelinePreferences,
  type WebGPUPipelinePrewarmBudget,
  type WebGPUPipelinePrewarmSnapshot,
  type WebGPUPipelinePrewarmTag,
};
import { invalidatesTemporalHistory } from "./antialiasing-history";
import type { AntialiasingSettings } from "./antialiasing-settings";
import { configureShipGlass } from "./prefab-ship/ship-glass";
import { configureShipBatches } from "./prefab-ship/ship-palette";
import { configureStructuralDetail } from "./prefab-ship/structural-detail";
import { configureShipStructure } from "./structure/switch";
import { maintainSceneTransmission } from "./transmission-lifecycle";
import {
  createGraphicsSettings,
  type GraphicsSettings,
} from "./graphics-settings";
import {
  createCombatAim,
  crewCursorYaw,
  deckAimOf,
  SHOT_HEIGHT_M,
} from "./combat-aim";
import { createCrewLocomotion, createDeckMotion } from "./crew/crew-locomotion";
import { createWalkPrediction, type WalkCommand } from "./crew/walk-prediction";
import { createVaultRun, type AcceptedVault } from "./crew/vault-run";
import { loadedWalk } from "@sidereal/sim/carry-load";
import { crouchedWalk } from "@sidereal/sim/body";
import { findVault } from "@sidereal/sim/cover";
import { withWindowSills } from "@sidereal/sim/surface-damage";
import type { Vault } from "@sidereal/sim/vault";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { posePlacementHeading } from "./crew/pose-integration-motion";
import type { VoxelCrewEva } from "./crew/voxel-crew-clips";
import {
  hullHold,
  poseOutside,
  turnOutside,
  type HullPoint,
} from "./eva/eva-hands";
import { createEvaBodyPresentation } from "./eva/eva-body";
import {
  createEvaTethers,
  evaTetherMount,
  type EvaTetherSceneState,
} from "./eva/eva-tethers";
import { createEvaCollars, type EvaCollarSceneState } from "./eva/eva-collars";
export type { EvaCollarSceneState } from "./eva/eva-collars";
export type { EvaTetherSceneState } from "./eva/eva-tethers";
import {
  createSalvagePiles,
  type SalvagePileSceneState,
} from "./salvage-piles";
import {
  createSalvageDroneView,
  type SalvageDroneSceneState,
} from "./salvage-drones";
export type { SalvagePileSceneState } from "./salvage-piles";
import { createTractor, type TractorSceneState } from "./tractor";
export type { TractorSceneState } from "./tractor";
export type { SensorPing } from "./sensor-ping";
import { createMining, type MiningSceneState } from "./mining";
export type { MiningBeamSceneState, MiningSceneState } from "./mining";
export type { SalvageDroneSceneState } from "./salvage-drones";
import { createDebugFeatures, type DebugFeature } from "./debug-features";
import { createDebugCollisionSource } from "./debug-collision-source";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { cabinIsVisible, createCabinVisibility } from "./cabin-visibility";
import { LAB_INTERACTIONS } from "@sidereal/content/interactions";
import { PILOT_LAYOUT } from "@sidereal/content/pilot-layout";
import type { InstalledPlacement } from "./installed-equipment";
import { createObjectPresentation } from "./object-presentation";
import { applyCutawayVisibility, prepareCutawayMeshes } from "./cutaway";
import { brokenGlassIds } from "@sidereal/sim/breakable-glass";
import {
  createSurfaceMarks,
  burstWindows,
  createDamageOnScene,
  PANE_PIECES,
  screenPane,
  SHIP_PANE,
  shipGlassOf,
  shipPaneOf,
  type DamageRow,
  type PaneMoment,
  type PaneNow,
  type SurfaceMark,
  type SurfaceMarks,
  type SurfaceMarksQuality,
} from "./surface-marks";
export type { PaneMoment } from "./surface-marks";
import { surfaceTier } from "./surface/open-surfaces";
import { bodyInPicture, createSeePlayer } from "./see-player";
import { createAppearFades } from "./appear-fade";
import {
  createFlightEffects,
  type FlightEffectActuator,
} from "./flight-effects";
import { createRenderDiagnostics } from "./diagnostics";
import type { EquipmentAsset } from "./equipment";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { CrewAppearance } from "./crew/appearance";
import type { SeatContact } from "./crew/seat-presentation";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import {
  loadFirstStudyAnimations,
  loadStudyGaits,
} from "./crew/crew-study-assets";
import { sharedCrewContainer } from "./crew/crew-asset-cache";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import type { VisorEvent } from "./crew/crew-visor";
import type { CrewLoadState } from "./crew/crew-load";
import { EVA, prefabEvaModel } from "@sidereal/sim/eva";
import { shownWork, workFacing, type CrewWorkState } from "./crew/crew-work";
import { createRemoteCrew, type RemoteCrewState } from "./crew/remote-crew";
import {
  createVoxelHeldItem,
  type VoxelHeldItem,
} from "./crew/voxel-held-item";
import { createVoxelFxPlayer } from "./equipment/voxel-item-fx";
import { createTornMachines } from "./torn-machines";
import type { WallQuery } from "./hit-surface";
import {
  createCombatFx,
  type BodyEffect,
  type CombatActionState,
} from "./combat-fx";
import { isPlateArmor } from "@sidereal/content/weapon-feel";
import { weaponFeelSettings } from "./weapon-feel/settings";
import type { WeaponEventListener } from "./weapon-events";
import {
  createAbilityFx,
  createFaultGlow,
  createPartMark,
  type AbilityCueState,
  type FaultState,
} from "./ability-fx";
import { createPlacedGear, type PlacedGearState } from "./placed-gear";
import { createSkillGear } from "./skill-gear";
import {
  createSpaceFinds,
  type AirCacheState,
  type ShipWakeState,
} from "./space-finds";
import { createTurningPointer } from "./turning-pointer";
import {
  createShipSkillFx,
  type ShipCueState,
  type ShipPactState,
} from "./ship-skill-fx";
import { createMedkitFx, type MedkitUseState } from "./medkit-fx";
export type { RemoteCrewState } from "./crew/remote-crew";
export { withSceneCoordinateContext } from "./scene-coordinate-context";
export type { CombatActionState } from "./combat-fx";
import {
  moldedLightRig,
  refreshMoldedFinishes,
  setMoldedClearCoat,
  setMoldedFinishEnabled,
} from "./molded-plastic";
import { createContactShading } from "./contact-shading";
import {
  limitedScale,
  fogMotionNow,
  smallScreenPixels,
  normalizeRenderQuality,
  RENDER_QUALITY_DEFAULTS,
  type RenderQuality,
} from "./render-quality";
import { screenPixels } from "./screen-pixels";
import { createWorldResolution } from "./world-resolution";
import {
  createVoxelCrewOutfit,
  toneCrewEmissive,
} from "./crew/voxel-crew-outfit";
import { setGlowOccludingActors } from "./glow-occluders";
import {
  createJoinedBody,
  givesShape,
  inPicture,
  isWorn,
  type JoinedBody,
} from "./crew/joined-body";
import { updateWork } from "./update-work";
import { frameWork, interfaceWork, jumpWork } from "./interface-work";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { isMassiveRock, massiveRockAt, spacePick } from "./space-pick";
import { createSight } from "./in-sight";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  loadPrefabShipPresentation,
  type PrefabShipViewHandle,
} from "./prefab-ship-presentation";
import { restOutlines } from "./object-outline";
import {
  createImpactFlash,
  createPrefabBeamClip,
  createPrefabObjectPicker,
  prefabBindingOf,
  invalidatePrefabShipTriangles,
  type PrefabObjectPicker,
} from "./prefab-ship-interaction";
import {
  createInteriorScope,
  type InteriorScope,
  type InteriorScopeState,
} from "./interior-scope";
export type { InteriorScopeState } from "./interior-scope";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  createAcceptedFurnishings,
  type AcceptedFurnishings,
} from "./accepted-furnishings";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import {
  cameraAlpha,
  deckOrbitFromEva,
  evaCameraAlpha,
  evaTurnFromDeck,
  dragOrbit,
  angleDelta,
  screenToDeck,
  RPG_BETA,
  firstDeckOrbit,
  deckCameraActorWeight,
  orbitalDeckFrame,
  createObservationCamera,
  flightWheelZoom,
} from "./camera";
import {
  createPlayerCameraMotion,
  createPlayerViewSelector,
  sameWorldPlace,
  type PlayerView,
} from "./camera-motion";
import { createSpaceEnvironment, type SpaceBodyState } from "./environment";
export type { SpaceBodyState };
import { arrivalDock, arrivalWork, type ArrivalScene } from "./arrival";
export type { ArrivalScene };
export type { ShipStrike };
import {
  createStationExteriors,
  type StationPersonSeen,
  type StationPose,
} from "./station/exterior";
import { markSceneOpened } from "./station/build-budget";
import { FADE_IN_MS } from "./station/fade";
import type { StationInput } from "./station/station-view";
import type { BerthNow } from "@sidereal/content/station-berth-board";
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import type { StationStateRow } from "./station-signs/attach";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import { createDisplayCursor } from "./station/cursor";
import { bodiesFromStation } from "./station/space-openings";
import { createStationSurround } from "./station/surround";
import {
  createShipArea,
  nearStation,
  openRoundShip,
  type ShipFrame,
  wholeShip,
} from "./see-ship";
import { cargoExit } from "@sidereal/sim/station-airlock";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { createStationAhead, type StationDoorstep } from "./station/ahead";
import { createStationInspector } from "./station/inspect";
import {
  createStationVessel,
  seatStationAhead,
  type StationVessel,
} from "./station/vessel";
import { arrivalView, createLastPicture } from "./last-picture";
import { createVesselAhead } from "./vessel-ahead";
import type { ShopStock } from "./station-shops/attach";
import type { ArenaBoardState } from "./station-drones/board";
import { createArenaDrones, type SceneDrone } from "./station-drones/scene";
import type { CameraFault, StationWatchState } from "./station-cameras";
import type { StationScreensState } from "./world-screens/station-screens";
import type { WorldScreen } from "@sidereal/content/world-screens";
import type { ScreenDrawing } from "./world-screens/drawing";
import { showScreenHurts } from "./world-screens/screen-hurt";
import type { PageScreensState } from "./world-screens/page-screens";
import {
  createShipScreens,
  type ShipScreensState,
} from "./world-screens/ship-screens";
import {
  createFactoryScene,
  stationFactoryHeight,
} from "./station-factory/scene";
import type { LinePlan } from "./station-factory/plan";
export type { LinePlan };
import {
  factoryCover,
  factoryGround,
  type FactoryLineRow,
  type LiveLine,
} from "@sidereal/sim/factory-line-client";
import { createShipLightBars } from "./prefab-ship/light-bars";
import { stationShadows } from "./ship-lamps/shadow-outlines";
import { createShipLamps } from "./ship-lamps";
import { bodyLampsOf, type LampBearer } from "./ship-lamps/bodies";
import { createShipLampModels } from "./ship-lamps/models";
import {
  NEW_SHIP_LAMPS,
  createShipLampSources,
  type LampShip,
  type ShipLampState,
  NO_SHIP_LAMPS,
  spotLightAt,
  shownLamps,
  withoutRoofLamps,
} from "./ship-lamps/ships";
export type { ShipLampState } from "./ship-lamps/ships";
import { paceSlowLinks } from "./webgl-frame-pace";
import {
  createEntryGate,
  createFirstFrameDrain,
  createFirstFrameGate,
  pausePartialDraws,
  shouldRearmEntryGate,
  stepPrepareEva,
  unreadyParts,
  type FirstFrameDrainEngine,
} from "./first-frame-gate";
import { droneActions } from "./station-drones/actions";
import {
  aimFreeCamera,
  createFreeCameraView,
  freeCameraOnDeck,
  type FreeCamera,
} from "./free-camera";
export type { FreeCamera, FreeCameraPose, FreeCameraView } from "./free-camera";
export type { LooseShow } from "./prefab-ship/loose-pieces";
import type { StationMoment, StationWaysState } from "./station-ways-link";
export type { StationMoment, StationWaysState } from "./station-ways-link";
export type { StationBatteryRow } from "./station-battery-lamps";
export type { StationMachineRow } from "./station-machines";
export type { StationCraneRow } from "./cranes";
import {
  createJumpGates,
  shipsInTheLight,
  type JumpGateState,
} from "./jump-gate";
import { fogHull, type FogHull } from "./environment/fog-stir";
import type { StarHeard } from "./environment/stellar-sound";
import { createPlumeGlowPreparation } from "./jump-effects";
import { createJumpPreparation } from "./environment/jump-preparation";
import { createJumpWaves } from "./environment/jump-wave-pass";
import { createSensorPings, type SensorPing } from "./sensor-ping";
import { stormInterference } from "./screen-effects/interference";
import { createScreenEffects } from "./screen-effects/pass";
import type { ScreenEffect } from "@sidereal/content/screen-effects";
import { createJumpStretches } from "./environment/jump-stretches";
import {
  stationKit,
  stationKitOrNone,
  stationPiecesFromKit,
  STATION_KIT_URLS,
} from "./station-kit/game-kit";
import { lateFiles, onLateFiles } from "./late-files";
import { stationFurnishPaintSets } from "./station-furnish/furnish";
import {
  stationFurnishByRoom,
  stationFurnishOutside,
  onLateFurniture,
} from "./station-furnish/game-furnish";
import { DEFAULT_SPACE_VISTA } from "@sidereal/content/environment";
import { createPresentationFrameGate } from "./presentation-suspension";
import "@babylonjs/loaders/glTF";
export type SceneState = {
  /** A private range uses the normal flight camera and no shared-world bodies. */
  practice?: ShipLampState;
  /** Rooms the server shows this character aboard a ship it does not own. Absent on an owned ship,
   * which is always drawn whole. */
  interiorScope?: InteriorScopeState;
  flightStamp?: FlightStamp;
  transitSpeed?: number;
  /** The supercruise field falls together: a hit, or power, drive or helm lost. */
  transitFall?: boolean;
  /** Destination of the pilot's own guided run, for loading bodies already
   * disclosed to this client. It never requests anything from the server. */
  transitArrival?: { x: number; y: number };
  omega?: number;
  shipSystems?: import("./prefab-ship/orbital-systems").ShipSystems;
  /** Server-accepted instance overlay; independent of the immutable ship document. */
  furnishings?: AcceptedFurnishings;
  groundItems?: readonly GroundItem[];
  hatchAnchors?: readonly {
    x: number;
    y: number;
    nx: number;
    ny: number;
    status: string;
  }[];
  shipCargoContainers?: readonly ShipCargoPlacement[];
  /** Hosted plan stations in view, by world pose (#490). */
  stations?: readonly StationPose[];
  /** Shop shelves there that are not full. */
  captains?: readonly import("./station-people/captains").CaptainSpot[];
  shopStock?: readonly ShopStock[];
  /** What the player bought last: whoever sold it says thanks. */
  shopPurchase?: import("./station-shops/attach").ShopPurchase;
  /** Station staff: no words at all, or not while a window is open. */
  stationTalk?: { quiet?: boolean; busy?: boolean };
  /** Where something happened on the station a moment ago. */
  stationAlarm?: { deck: number; x: number; y: number; sinceMs: number };
  /** What goes on at the station: its panels, lines and doors follow. */
  stationState?: StationStateRow;
  /** Places in the racks where something else hangs than the station keeps. */
  rackSlots?: readonly import("./station-armoury/goods").RackSlotLook[];
  /** The way a map kiosk lit on the station floor, for this player only. */
  stationGuide?: StationGuide;
  /** Which ship is at which berth, for the boards of the station. */
  stationBerths?: readonly BerthNow[];
  /** The next supply ships, for the board of the station. */
  stationSupplies?: readonly SupplyNow[];
  /** Combat drones of the station's arena, while the player can see them. */
  drones?: readonly SceneDrone[];
  /** Machines and belts of the station or ship, while the player can see them. */
  factoryLines?: readonly FactoryLineRow[];
  arenaBoard?: ArenaBoardState;
  /** Heading of the station whose berth holds the own ship. */
  berthHeading?: number;
  /** Who has noticed the player on a station, and its broken cameras. */
  watch?: StationWatchState;
  /** Camera pictures on the screens around the player, as the server allows them. */
  stationScreens?: StationScreensState;
  /** The cameras of the own ship, on the screens round its pilot's chair. */
  shipScreens?: ShipScreensState;
  /** Screens with a page of the interface: the one in use, and by others. */
  pageScreens?: PageScreensState;
  /** People that only a camera on one of those screens sees. */
  screenPeople?: readonly RemoteCrewState[];
  /** Live doors, lifts and gates of the station the player is on. */
  stationWays?: StationWaysState;
  /** People the server shows through the glass of a station near by. */
  stationPeople?: readonly StationPersonSeen[];
  /** Accepted deck speeds for the player's own walk. Absent when this client
   * cannot know every rule the server applies here; the body then only replays
   * accepted positions. */
  walkSpeeds?: { walk: number; sprint: number };
  combat?: {
    /** Keep equipment drawn while an aim sample expires or the pointer enters UI. */
    drawn?: boolean;
    presentation?: "scoped";
    secondaryHandOccupied?: boolean;
    active: boolean;
    /** Server-accepted aim row, used for predicted collision so rejected aim never stands up. */
    aiming?: boolean;
    angle: number;
    range: number;
    itemId?: string;
    shotSequence?: bigint;
    /** The weapon in hand has no shot left. */
    empty?: boolean;
    /** Server-resolved end of the latest accepted shot (ship-local metres). */
    impact?: { shotSequence: bigint; x: number; y: number; kind: string };
  };
  selectedObject?: string;
  /** Accepted occupied deck; changing UI selection cannot supply this value. */
  constructionDeckId?: string;
  /** Server-qualified standing support in metres, including the deck top. */
  constructionSupportElevation?: number;
  constructionDoors?: readonly {
    openingId: string;
    fraction: number;
    sealRetraction?: number;
  }[];
  objectLights?: readonly { placementId: string; enabled: boolean }[];
  vx?: number;
  vy?: number;
  pilotMounts?: readonly PilotMount[];
  mountShipId?: string;
  shipName?: string;
  mountEvents?: readonly MountEvent[];
  mountCharges?: readonly MountChargeEvent[];
  mountAudio?: MountAudio;
  missiles?: readonly MissileEvent[];
  ordnanceImpacts?: readonly OrdnanceImpactEvent[];
  /** Launchers that are not full. */
  loadedTubes?: readonly LoadedTubes[];
  shieldImpacts?: readonly ShieldImpactEvent[];
  /** Steady environmental loads on shields (separate from `shieldImpacts`). */
  shieldHazards?: readonly ShieldHazardLoad[];
  /** The field of the own ship stands: what streams past goes round it. */
  shieldUp?: boolean;
  /** Lightning that goes for ships in view (`visible_ship_lightning`). */
  shipLightning?: readonly ShipStrike[];
  /** Sensor pings that run now (`visible_sensor_pings`), and the ships that are marked as enemies. */
  sensorPings?: readonly SensorPing[];
  hostileShips?: ReadonlySet<string>;
  repairBays?: readonly {
    shipId: string;
    deviceId: string;
    mountId?: string;
    dronesJson: string;
    buildStageJson?: string;
  }[];
  engineRedline?: boolean;
  flightActuators?: readonly FlightEffectActuator[];
  /** Retired r008 equipment asset in hand; ignored (the voxel crew draws `heldItem`). */
  equippedAsset?: EquipmentAsset | null;
  /** Voxel crew: the r001 item in the authoritative hand (its inventory definition's crewItemId);
   * null = empty hand, omitted = follow the cosmetic weapon (previews). */
  heldItem?: string | null;
  /** What is left in a held extinguisher, 0 to 1. */
  heldCharge?: { amount: number; broken?: boolean };
  /** The local character's id (combat actions of this body drive the local crew). */
  selfCharacterId?: string;
  /** Moments of handheld weapon effects, for sound. */
  weaponAudio?: WeaponEventListener;
  /** The doors and lifts of the station in each frame, for sound. */
  stationAudio?: (moment: StationMoment) => void;
  /** What space is like where the ship is, in each frame, for music and thunder. */
  areaAudio?: (area: AreaMoment) => void;
  /** Whether any of this ship’s drone hatches are held open in this frame. */
  bayAudio?: (shipId: string | undefined, open: boolean) => void;
  /** The star that is near in each frame, for its sound. */
  starAudio?: (star: StarHeard | undefined) => void;
  /** Machines and belts as they run in each frame, for sound. */
  factoryAudio?: (lines: ReadonlyMap<string, LiveLine>) => void;
  /** A pane that cracks or bursts in sight, for its sound (#3025). */
  paneAudio?: (moment: PaneMoment) => void;
  /** Accepted combat actions of bodies on this deck, own included (visible_combat_actions). */
  combatActions?: readonly CombatActionState[];
  /** Fires, knock-outs and shields on bodies and drones in view (visible_active_effects). */
  itemEffects?: readonly BodyEffect[];
  arrivals?: readonly ArrivalCue[];
  /** Bodies in view that are using a medkit, own included (visible_medkit_use). */
  medkitUses?: readonly MedkitUseState[];
  /** Skills at work on bodies in view (#471). */
  abilityCues?: readonly AbilityCueState[];
  /** Hits that stay and broken glass as the server keeps them (visible_surface_damage); another list only when a
   * row changed. */
  surfaceDamage?: readonly DamageRow[];
  /** The clock of the server, by which those rows are timed. */
  serverNowMs?: () => number;
  /** The same for a review page: hits on the ship or station that is shown. */
  surfaceMarks?: readonly SurfaceMark[];
  /** The same for panes of glass that are starred, cracked or broken. */
  breakingPanes?: readonly PaneNow[];
  /** What players set down with a skill, on this deck (#1465). */
  placedGear?: readonly PlacedGearState[];
  /** Tanks of air that players left in space, and trails of ships that jumped (#1465). */
  airCaches?: readonly AirCacheState[];
  shipWakes?: readonly ShipWakeState[];
  /** Skills of pilots at work on ships, and ships that work together. */
  shipCues?: readonly ShipCueState[];
  shipPacts?: readonly ShipPactState[];
  /** Damaged parts of this ship that glow through walls: object id and what is left of them. */
  faults?: readonly FaultState[];
  heading: number;
  x: number;
  y: number;
  localX: number;
  localY: number;
  interior: boolean;
  /** Accepted actor has left EVA but the currently admitted deck is not yet
   * ready. Holds camera framing only; never delivers private geometry/input. */
  awaitingInterior?: boolean;
  inspect: boolean;
  grid: boolean;
  seated?: boolean;
  /** Which transition is within reach on this deck. Scheduling only. */
  nextView?: "helm" | "eva";
  seatFacing?: number;
  seatContact?: SeatContact;
  sprinting?: boolean;
  /** Ducked behind cover. Aiming stands up for as long as it lasts. */
  crouched?: boolean;
  /** On one knee after a hit that almost killed (Last Stand). */
  kneeling?: boolean;
  /** The latest vault of the own body (`visible_crew_stance`). */
  vault?: AcceptedVault;
  /** What the own hands are busy with, from the moment of the click. */
  work?: CrewWorkState;
  /** What the own arms carry. */
  load?: CrewLoadState & { readonly pace: number };
  /** Own character is dead (authoritative vitals): the crew rig plays and holds `death`. */
  dead?: boolean;
  vistaId?: string;
  spaceRegion?: SpaceRegion;
  /** Giant asteroids near by, with their inside if the player may know it (#1752). */
  giants?: readonly SeenGiant[];
  /** A free camera (#876): whole decks of a station within this reach, closed doors or not. */
  overview?: { readonly reachM: number };
  /** Active scripted station scene (#876): local-only camera and player puppet pose; keeps interior visibility rules. */
  scriptedScene?: () =>
    | {
        readonly camera: {
          readonly x: number;
          readonly y: number;
          readonly deck: number;
          readonly distance: number;
          readonly pitch: number;
          readonly yaw: number;
        };
        readonly playerActor?: {
          readonly x: number;
          readonly y: number;
          readonly deck: number;
          readonly facing: number;
          readonly moving?: boolean;
        };
      }
    | undefined;
  reducedMotion?: boolean;
  /** The player's own choice; without one, weapon effects follow `reducedMotion`. */
  reducedFlash?: boolean;
  /** Full screen effects that somebody has a reason for, asked again for each picture. */
  screenEffects?: () => readonly ScreenEffect[];
  lampAudio?: (
    lamps: readonly import("./ship-lamps/ships").ShownLamp[],
    dt: number,
  ) => void;
  equipmentAudio?: (effects: readonly ScreenEffect[]) => void;
  /** The player's own strength of them, 0..1. */
  screenEffectAmount?: number;
  /** A slider is tried: no soft way in and out. */
  screenEffectsAtOnce?: boolean;
  bodies?: readonly SpaceBodyState[];
  /** The jump the ship is making. Drawn only; the server says when each part begins. */
  jump?: JumpMoment;
  crewAppearance?: CrewAppearance;
  /** Other characters on this deck (server views only; never inventory or health). */
  crewmates?: readonly RemoteCrewState[];
  /** Own character outside the ship (EVA): accepted pose in the own ship's frame (wiki `Systems/EVA`). */
  eva?: EvaSceneState | null;
  /** Other EVA bodies in view (`visible_eva_bodies`), in the own ship's frame. */
  evaBodies?: readonly RemoteCrewState[];
  /** Accepted EVA links. Only visible and currently drawn endpoints can be joined. */
  evaTethers?: readonly EvaTetherSceneState[];
  salvagePiles?: readonly SalvagePileSceneState[];
  /** Mining lasers that are on, and the rocks that have lost ore. */
  mining?: MiningSceneState;
  /** Tractor projectors, and what they lead into a hold (#3030). Without it all is drawn as before. */
  tractor?: TractorSceneState;
  salvageDrones?: readonly SalvageDroneSceneState[];
  /** How far the beam of the suit or of the flown ship reaches a pile. None: no beam. */
  salvageReachM?: number;
  evaDocking?: {
    collars: readonly EvaCollarSceneState[];
    coupled: ReadonlyMap<string, { x: number; y: number; heading: number }>;
  };
  /** The own running airlock cycle (`own_eva_airlock_cycle`): animates that hatch's outer door. */
  airlockCycle?: import("./prefab-ship/doors").AirlockCycleState | null;
  /** Ship logic of the loaded ship (`visible_ship_logic`): actuated door states and button lights. */
  shipLogic?: {
    doors: ReadonlyMap<string, boolean>;
    outerOpen?: boolean;
    fields?: ReadonlySet<string>;
    panels: ReadonlyMap<string, { light: string; pressedMicros: number }>;
  };
};
export interface AreaMoment {
  readonly music?: AmbienceMusic;
  /** The kinds of fields it is in (`AMBIENCE_LOOKS`), 0 to 1 each. They glide, and add up to 1 at most. */
  readonly fields: readonly {
    readonly look: string;
    readonly weight: number;
  }[];
  /** 0 to 1: how much of a storm it is there. */
  readonly storm: number;
  /** The lightning of now. */
  readonly strike?: AreaView["strike"];
  /** Lightning that goes for a ship: from the thin leader (`inS` counts down) to a moment after it hit
   * (`inS` below 0) at `x`, `y` in the system. A rock may catch it. */
  readonly shipStrike?: {
    readonly seed: number;
    readonly own: boolean;
    readonly caught: boolean;
    readonly inS: number;
    /** "shield", "hull", "rock" or "none" once it has hit; the server says it. */
    readonly result: string;
    /** So long a part stands still that it hit on the bare hull. */
    readonly tripS: number;
    readonly x: number;
    readonly y: number;
  };
  /** The ship in the system, metres. */
  readonly x: number;
  readonly y: number;
}
export type EvaSceneState = VoxelCrewEva & {
  /** The nearest point of a hull that hands reach while it floats still beside it. */
  hull?: HullPoint;
  /** Own-ship-local heading (ship convention: counter-clockwise, forward = (−sin h, cos h)). */
  localHeading: number;
  /** Presentation height above the ship datum (m): floating just above the deck plane (same plane). */
  elevation: number;
};
/** Top-down EVA camera: half view extent (m) on leaving the ship, and the slight tilt. */
const EVA_FLIGHT_ZOOM = 7;
const EVA_CAMERA_BETA = 0.22;
export interface WorldOptions {
  /** Draws the pages of the interface on screens in the world (#1775). */
  pageDrawing?: (screen: WorldScreen) => ScreenDrawing;
  signKit?: import("./station-signs/print").SignKit;
  /** Exact reviewed proposal selection; absent keeps published presentation. */
  prefabVisualVariant?: import("./prefab-ship/visual-variant").VisualVariantSelection;
  /** Opt-in accepted shared projections, separate from the private local ship. */
  /** Resource sharing for the exact qualified temperate pin; false retains the complete control path. */
  shareTemperateInvariantBanks?: boolean;
  instanceStaticAsteroids?: boolean;
  sharedWorld?: {
    arrival?: () => ArrivalScene | undefined;
    arrivalReady?: (startMicros: bigint) => void;
    bodies: (nowMs: number) => readonly SpaceBodyState[] | undefined;
    /** Lane lights, gates and collars of the station nearby. */
    docks?: () => StationDockingState | undefined;
    /** Jump gates, the jump the player's ship makes, and any fitted jump drive tank size. */
    /** The station or gate whose ground plan holds this point of the plane, with so much to spare
     * (m), as the key it is selected by. */
    placeAt?: (x: number, y: number, slackM: number) => string | undefined;
    /** Middle and radius of a station or gate by that key, for its frame. */
    placeOf?: (
      key: string,
    ) => { x: number; y: number; radius: number } | undefined;
    gates?: () =>
      | {
          gates: readonly JumpGateState[];
          jump?: import("./environment/jump-look").JumpMoment;
          /** The other end of the own drive's jump. */
          beyond?: import("./environment/reviewed-system-bodies").ArrivalAhead;
          /** Pressure waves of the jumps near the player. */
          waves?: readonly import("./environment/jump-wave").JumpWave[];
          /** Other ships that are on their way by their own drive. */
          gone?: readonly string[];
          driveTank?: "medium" | "large";
          /** What that drive does now. */
          drive?: JumpDriveState;
        }
      | undefined;
    /** `visible_ship_lamps`: front lights and spot lights that shine, the player's own ship as well. */
    lamps?: () => ReadonlyMap<string, ShipLampState>;
    /** Fires, their marks, the holders of extinguishers and who sprays (`visible_fire_scene`). */
    fireScene?: () => readonly import("@sidereal/sim/ship-fire").FireSceneRow[];
    /** Where the pilot points the spot light now, ship-local, while it is on. Once a frame. */
    aimSpot?: (heading: number) => void;
    /** Other players' ships from the accepted `visible_ship_*` views (exterior only). */
    ships?: {
      store: import("./prefab-ship/remote-exteriors").RemoteShipStore;
      localShipId: () => string | undefined;
      warmShipId?: () => string | undefined;
      /** `visible_ship_exhaust`: firing thrusters per perceived ship (source id -> throttle). */
      exhaust?: () => ReadonlyMap<string, ReadonlyMap<string, number>>;
      exteriorLogic?: () => ReadonlyMap<
        string,
        {
          doors: ReadonlyMap<string, boolean>;
          fields?: ReadonlySet<string>;
          panels: ReadonlyMap<string, { state: string; light: string }>;
        }
      >;
      /** `visible_ships_running_dark`: ships with their lamps out and their windows shut. */
      runningDark?: () => ReadonlySet<string>;
      /** `visible_ship_exhaust`: perceived ships whose firing exhaust is in cruise or overload (#398). */
      redline?: () => ReadonlySet<string>;
      /** `visible_ship_covers`: ship -> `engines,dishes`, the player's own ship as well. */
      covers?: () => ReadonlyMap<string, string>;
      /** `visible_ship_wounds`: ship -> holes and lost outside parts, the own ship as well. */
      wounds?: () => ReadonlyMap<string, string>;
    };
  };
  construction?: ConstructionRenderInput & { visitId?: string };
  /** The hosted plan station the character stands on, instead of a ship. */
  station?: StationInput;
  ownedVesselId?: string;
  evaReturnShipId?: string;
  /** Allow known authored exhaust geometry; accepted telemetry still drives it. */
  authoredFlightEffects?: boolean;
  onObjectSelected?: (
    placementId?: string,
    menu?: { x: number; y: number },
  ) => void;
  onScene?: (scene: Scene) => void;
  /** Opt-in completed-frame samples for the no-database performance harness.
   * Raw timings use the same boundaries as diagnostics, without HUD smoothing. */
  onFrameDiagnostics?: (sample: {
    renderCpuMs: number;
    frameCpuMs: number;
    updateCpuMs: number;
  }) => void;
  /** Opt-in review pose, applied before camera-dependent controllers and passes.
   * Only the offline test and review harness override the gameplay camera. */
  onFrameCamera?: (camera: ArcRotateCamera) => void;
  /** Private harness A/B control; normal clients skip undrawn mesh work. */
  undrawnMeshWorkEnabled?: () => boolean;
  blocksCameraInput?: () => boolean;
  blocksObjectSelection?: () => boolean;
  /** The tooltip would show an action of this object if the cursor were on it.
   * Only then does the cursor outline it. */
  offersAction?: (id: string) => boolean;
  /** Skip hidden world frames only after first usable-frame readiness completes.
   * Does not pause subscriptions, authoritative simulation, or another preview engine. */
  isPresentationSuspended?: () => boolean;
  /** True only while App shows a full-screen cover (character roster or loading screen).
   * Mid-play place changes without a cover never re-arm first-frame loading behaviour. */
  isCoverShown?: () => boolean;
  /** Prewarm real WebGPU GPURenderPipelines in bounded background work (default true on WebGPU). */
  webgpuPrewarm?: boolean;
  /** Opt-in Babylon 9.40 WebGPUEngine.asynchronousPipelineCreation (default false).
   * Always stays off during initial first-frame readiness and falls back to synchronous on error. */
  webgpuAsyncPipelines?: boolean;
  /** A helmet visor starts to open or close, for its sound. `id` is null for the player's own
   * character. A state that is shown without a move raises nothing. */
  onVisor?: (id: string | null, event: VisorEvent) => void;
  onLoadError?: (message: string) => void;
  onLoadStage?: (
    stage: "ship" | "environment" | "crew" | "equipment" | "finishing",
  ) => void;
  /** The rooms round the player are built and on the picture. */
  onDeckShown?: (id: string) => void;
  /** Every picture has failed for a while, or one has come to its end again. The game's own interface is part
   * of the picture, so whatever is said about it needs a place of its own. */
  onPictureStuck?: (stuck: boolean) => void;
  /** Pieces that were missing from the ship or station came after all. `setVessel` with
   * the same place builds it again; the one from before stays until then. */
  onVesselOutdated?: () => void;
  onPreviewError?: (message: string) => void;
  signal?: AbortSignal;
}
/** The place behind the hatch of a docked ship: a station, or the ship itself. */
export type VesselAhead = Parameters<WorldHandle["prepareVessel"]>[0];
type WorldHandle = Awaited<ReturnType<typeof buildWorld>>;
const canvasStarts = new WeakMap<HTMLCanvasElement, Promise<WorldHandle>>();
/** A remount must finish/dispose an old loader before reusing its WebGL canvas. */
export function createWorld(
  canvas: HTMLCanvasElement,
  onReady: (text: string) => void,
  options: WorldOptions = {},
): Promise<WorldHandle> {
  const previous = canvasStarts.get(canvas);
  const pending = (async () => {
    const old = await previous?.catch(() => undefined);
    old?.dispose();
    options.signal?.throwIfAborted();
    const world = await buildWorld(canvas, onReady, options);
    if (options.signal?.aborted) {
      world.dispose();
      options.signal.throwIfAborted();
    }
    return world;
  })();
  canvasStarts.set(canvas, pending);
  return pending;
}
/** Build stations and prepare EVA in slices under the cover, so the
 * character and the bar on the loading screen keep moving. */
const LOAD_SLICE_MS = 8;
/** Milliseconds of one picture for the shaders of clothes that were just put on. */
const SUIT_MS = 2;
/** Nobody walks this far between two states. */
const RELOCATED_M = 8;
/** No ship, for sets that are usually empty. */
/** The last picture of a station waits this long for somebody to be aboard their ship. */
const LEAVING_S = 1;
/** Within this distance of a gate a jump may come, and this long after the first picture the page is quiet. */
const JUMP_NEAR_M = 25_000,
  /** So near a gate only ships are that will go through it, and those that came out. */
  BEYOND_NEAR_M = 3000,
  QUIET_MS = 5000;
/** What draws the inside of a hosted station: walls, and furniture room by room. */
const stationInside = async (redraw: () => void) => {
  const kit = await stationKitOrNone(redraw);
  return {
    kit,
    ...stationFurnishByRoom,
    paintSets: stationFurnishPaintSets(),
  };
};
async function buildWorld(
  canvas: HTMLCanvasElement,
  onReady: (text: string) => void,
  options: WorldOptions,
) {
  options.onLoadStage?.("ship");
  installBabylonDownloads();
  fetchWorldFiles();
  // Overlap dynamic chunk loading with engine/GPU initialization so later
  // startup stages do not stall waiting on module fetches.
  const remoteExteriorsModule = options.sharedWorld?.ships
    ? import("./prefab-ship/remote-exteriors")
    : undefined;
  remoteExteriorsModule?.catch(() => {});
  if (options.construction) {
    for (const part of [
      import("./prefab-ship/ship-view"),
      import("./prefab-ship/doors"),
      import("./prefab-ship/logic-panels"),
    ])
      void part.catch(() => {});
  }
  loadProgress.begin("space");
  let initialStateApplied = false;
  let backendStorage: Storage | undefined;
  try {
    backendStorage = globalThis.localStorage;
  } catch {
    /* Device storage can be blocked. */
  }
  const requestedBackend = readRenderBackend(backendStorage);
  const webgpuFailure = readWebGPUFailure(backendStorage);
  const resolvedBackend = resolveRenderBackend(requestedBackend, webgpuFailure);
  const pageUrl =
    typeof window === "undefined" ? undefined : new URL(window.location.href);
  // Render-cost switches of the F3 debug window (render-quality.ts): saved preference plus review
  // URL overrides (?ao=, ?coat=, ?plastic=, ?glow=, ?renderScale=). SSAO is off by default.
  const preferences = qualitySession(backendStorage, pageUrl);
  let renderQuality = preferences.initial;
  setMoldedClearCoat(renderQuality.clearCoat);
  setMoldedFinishEnabled(renderQuality.plastic);
  const recoveringWebGL =
    pageUrl?.searchParams.get("rendererFallback") === "webgl";
  const reloadWithWebGL = () => {
    if (!pageUrl) return;
    pageUrl.searchParams.set("rendererFallback", "webgl");
    window.location.replace(pageUrl);
  };
  // WebGPU failures after startup (a shader glslang rejects, an invalid pipeline, a lost
  // device) are remembered on this device; Auto then reloads straight into WebGL2 instead
  // of leaving a broken scene. An explicit WebGPU choice stays active unless rendering itself has stopped.
  let backend: ReturnType<typeof createRenderBackendPreference> | undefined;
  let pipelinePrewarm:
    ReturnType<typeof createWebGPUPipelinePrewarm> | undefined;
  const onWebGPUFailure = (reason: string, fatal = false) => {
    const reload = requestedBackend === "auto" || fatal;
    console.warn(`WebGPU failure: ${reason}`);
    pipelinePrewarm?.fallback(reason);
    recordWebGPUFailure(backendStorage, reason);
    backend?.fail(
      reload
        ? `WebGPU failed (${reason}). Reloading with WebGL2.`
        : `WebGPU failed (${reason}). Choose Auto or WebGL2 and reload.`,
    );
    if (reload) reloadWithWebGL();
  };
  const createdEngine = await createRenderEngine(
    canvas,
    recoveringWebGL ? "webgl" : resolvedBackend.target,
    onWebGPUFailure,
  );
  if (!createdEngine.engine) {
    reloadWithWebGL();
    throw Error("Reloading with WebGL after WebGPU initialization failed.");
  }
  const engine = createdEngine.engine;
  guardShaderDisposal(engine);
  const slowLinks = options.sharedWorld?.ships
    ? paceSlowLinks(engine)
    : undefined;
  keepShaders(engine);
  backend = createRenderBackendPreference(
    createdEngine.active,
    requestedBackend,
    backendStorage,
    recoveringWebGL
      ? `WebGL2 recovery mode${webgpuFailure ? ` after: ${webgpuFailure}` : ""}.`
      : (resolvedBackend.reason ?? createdEngine.reason),
    // Auto on this device: WebGPU unless it is missing or has failed here.
    webgpuFailure || createdEngine.reason ? "webgl" : "webgpu",
  );
  const backendPreference = backend;
  const scene = new Scene(engine);
  let sampleUntil = 0,
    diagnosticsOpen = false;
  const scaleNow = () =>
    limitedScale(
      renderQuality.renderScale,
      canvas.clientWidth,
      canvas.clientHeight,
      engine.getCaps().maxTextureSize,
      (globalThis.navigator as Navigator & { deviceMemory?: number })
        ?.deviceMemory,
    );
  const resolution = createWorldResolution(engine);
  const setResolution = () => {
    const pixelRatio = globalThis.devicePixelRatio;
    resolution.set(
      scaleNow() *
        smallScreenPixels(canvas.clientWidth, canvas.clientHeight, pixelRatio),
      screenPixels(pixelRatio),
    );
  };
  const installQuality = () => {
    setSceneQuality(scene, renderQuality);
    engine.maxFPS = renderQuality.frameLimit || undefined;
  };
  installQuality();
  const markQualityOf = (q: RenderQuality): SurfaceMarksQuality => {
    const tier = surfaceTier(q.preset);
    return {
      deep: tier === "high" && q.plastic,
      size: tier === "low" ? 128 : 256,
      most: tier === "low" ? PANE_PIECES.low : PANE_PIECES.high,
    };
  };
  const appearances = createAppearFades(scene),
    seePlayer = createSeePlayer(scene),
    shipLamps = createShipLamps(scene),
    marksOn = () =>
      !!BATTLE_MARKS.enabled ||
      !!state.surfaceDamage?.length ||
      !!state.surfaceMarks?.length ||
      !!state.breakingPanes?.length,
    lampSources = createShipLampSources(),
    shipArea = createShipArea(),
    buildArea = createShipArea();
  // Hits that stay (#3024). When the server setting is OFF nothing is allocated: no texture, no Scene UBO fields, no plugin.
  let surfaceMarks: SurfaceMarks | undefined;
  let showDamage: ReturnType<typeof createDamageOnScene> | undefined;
  let lastMarkVisibleRooms: unknown;
  let lastMarkScopeRev: unknown;
  let lastMarkInterior: boolean | undefined;
  let lastMarkPrefabView: PrefabShipViewHandle | undefined;
  let lastRemoteMarkKey = "";
  const markCandidates = (
    node: TransformNode,
    at: readonly [number, number, number],
    reachM: number,
  ): readonly AbstractMesh[] => {
    if (node === shipRoot && stationVessel) {
      const near = stationVessel.meshesNear(at, reachM);
      for (const child of shipRoot.getChildren(undefined, true)) {
        if (
          child !== vesselRoot &&
          "getTotalIndices" in child &&
          (child as AbstractMesh).getTotalIndices() > 2
        )
          near.push(child as AbstractMesh);
      }
      return near;
    }
    if (node === shipRoot && prefabView) {
      const list = prefabView.meshesOf(state.interior ? "deck" : "flight"),
        wm = shipRoot.computeWorldMatrix().m,
        wx = at[0] * wm[0]! + at[1] * wm[4]! + at[2] * wm[8]! + wm[12]!,
        wy = at[0] * wm[1]! + at[1] * wm[5]! + at[2] * wm[9]! + wm[13]!,
        wz = at[0] * wm[2]! + at[1] * wm[6]! + at[2] * wm[10]! + wm[14]!,
        pad = reachM + 0.5,
        out: AbstractMesh[] = [],
        seen = new Set<AbstractMesh>();
      const pushIfNear = (m: AbstractMesh) => {
        if (!m.isEnabled() || seen.has(m)) return;
        seen.add(m);
        if (!m.hasThinInstances) {
          const bb = m.getBoundingInfo()?.boundingBox;
          if (
            bb &&
            (wx < bb.minimumWorld.x - pad ||
              wx > bb.maximumWorld.x + pad ||
              wy < bb.minimumWorld.y - pad ||
              wy > bb.maximumWorld.y + pad ||
              wz < bb.minimumWorld.z - pad ||
              wz > bb.maximumWorld.z + pad)
          )
            return;
        }
        out.push(m);
      };
      for (let i = 0; i < list.length; i++) pushIfNear(list[i]!);
      for (const child of vesselRoot.getChildMeshes(false)) pushIfNear(child);
      return out;
    }
    return node.getChildMeshes(false);
  };
  const ensureSurfaceMarks = (): SurfaceMarks => {
    if (surfaceMarks) return surfaceMarks;
    surfaceMarks = createSurfaceMarks(scene, {
      ...markQualityOf(renderQuality),
      candidatesOf: markCandidates,
    });
    return surfaceMarks;
  };
  if (BATTLE_MARKS.enabled) ensureSurfaceMarks();
  /** The room in which the player plans a production line. */
  let buildRoom: LinePlan["room"];
  pipelinePrewarm = createWebGPUPipelinePrewarm(scene, {
    prewarm: options.webgpuPrewarm,
    asyncPipelineCreation: options.webgpuAsyncPipelines,
    storage: backendStorage,
    search: pageUrl?.search,
  });
  const worldPipelinePrewarm = pipelinePrewarm;
  let lastPipelineTargetRevision = -1;
  let evaPrewarmDirty = true;
  let prepareEva =
    !!options.sharedWorld?.ships || worldPipelinePrewarm.supported;
  /** What the player wears and what has no shaders for outside yet. */
  let suitMeshes: AbstractMesh[] = [];
  /** Another number whenever something is put on or taken off. */
  let clothes = 0;
  const suited = new WeakSet<AbstractMesh>();
  const suitAttempts = new WeakMap<AbstractMesh, number>();
  const MAX_SUIT_ATTEMPTS = 60;
  /** True when each of them had its turn. */
  const suitUp = (ms: number) => {
    const until = performance.now() + ms,
      waiting: AbstractMesh[] = [];
    while (
      suitMeshes.length &&
      performance.now() < until &&
      (firstFrame || !shaderFrameBusy(scene))
    ) {
      const mesh = suitMeshes.pop()!;
      if (
        mesh.isDisposed() ||
        mesh.getTotalVertices() <= 0 ||
        mesh.layerMask === 0 ||
        !mesh.material ||
        !mesh.subMeshes?.length
      ) {
        suited.add(mesh);
      } else if (deckLight.prepareOutside(mesh)) {
        let outsideReady = true;
        try {
          if (worldPipelinePrewarm.supported) {
            const outsideEffects = mesh.subMeshes.map((sub) => sub.effect);
            outsideReady = outsideEffects.some((effect) => effect?.isReady());
            if (outsideReady) {
              worldPipelinePrewarm.enqueueOutsideVariant(
                mesh,
                "eva",
                outsideEffects,
                outside,
              );
              worldPipelinePrewarm.enqueueShadowCasters(mesh, "eva");
            }
          }
        } finally {
          // Force PushMaterial to rebind the cabin effect on this same render id,
          // even when the outside shader is still compiling asynchronously.
          restoreMeshEffect(mesh);
        }
        if (outsideReady) {
          suited.add(mesh);
        } else {
          const tries = (suitAttempts.get(mesh) ?? 0) + 1;
          suitAttempts.set(mesh, tries);
          if (tries >= MAX_SUIT_ATTEMPTS) suited.add(mesh);
          else waiting.push(mesh);
        }
      } else {
        const tries = (suitAttempts.get(mesh) ?? 0) + 1;
        suitAttempts.set(mesh, tries);
        if (tries >= MAX_SUIT_ATTEMPTS) suited.add(mesh);
        else waiting.push(mesh);
      }
    }
    const all = !suitMeshes.length && !waiting.length;
    suitMeshes.push(...waiting);
    return all;
  };
  let arrivalFeedTick = 0;
  let parkedEvaRoot: TransformNode | undefined;
  configureShipGlass(scene, pageUrl?.searchParams);
  configureShipBatches(scene, pageUrl?.searchParams);
  configureStructuralDetail(scene, pageUrl?.searchParams);
  configureShipStructure(scene, pageUrl?.searchParams);
  skipSearchForFreshPaint();
  const pbrLights = createPbrLightBudget(
    scene,
    () => drawMeshCandidates.receivers(),
    true,
  );
  // Review aid: `?slowmo=0.25` plays crew clips and effects at that fraction
  // of real time (presentation only; the server clock is unaffected).
  const slowmo = Number(pageUrl?.searchParams.get("slowmo"));
  const presentationScale = slowmo > 0.02 && slowmo < 1 ? slowmo : 1;
  scene.animationTimeScale = presentationScale;
  const transmissionLifecycle = maintainSceneTransmission(scene);
  // Object selection performs one explicit click ray; camera/HUD use DOM input.
  scene.skipPointerMovePicking = true;
  scene.skipPointerDownPicking = true;
  scene.skipPointerUpPicking = true;
  const diagnostics = createRenderDiagnostics(scene);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.018, 0.043, 0.069, 1);
  scene.environmentTexture = new HDRCubeTexture(
    ROOM_LIGHT_URL,
    scene,
    128,
    false,
    true,
    false,
    true,
  );
  scene.environmentIntensity = 0.28;
  const camera = new ArcRotateCamera(
    "flight-camera",
    Math.PI / 2,
    0.015,
    90,
    Vector3.Zero(),
    scene,
  );
  camera.mode = Camera.PERSPECTIVE_CAMERA;
  camera.fov = 0.5;
  camera.minZ = 0.1;
  camera.maxZ = 1600;
  options.onScene?.(scene);
  const finishAntialiasing = prepareWorldAntialiasing(scene, camera, {
    initialMode: pageUrl?.searchParams.get("aa"),
    initial: preferences.smoothing,
    temporalResetIntegrated: true,
  });
  // The canvas entry screen covers startup. Rendering each partial GLB assembly
  // compiles transient material/effect combinations before the final lighting
  // and visibility state exists, competing with asset decoding on slower GPUs.
  // Start rendering only once the scene's loaders and wiring are assembled.
  const shipRoot = new TransformNode("ship-frame", scene);
  let vesselRoot = new TransformNode("local-vessel", scene);
  vesselRoot.parent = shipRoot;
  let resumePlanetShaders = 0,
    planetNext = true;
  // The shared rig is independent of the sky, vessel and character. Parse it
  // while those are loading. The actual actor still awaits these same scene
  // caches below, with the usual retry, disposal and error handling.
  void sharedCrewContainer(scene, crewStudyUrl(CREW_STUDY.body.file)).catch(
    () => {},
  );
  void loadFirstStudyAnimations(scene).catch(() => {});
  void loadStudyGaits(scene);
  const environment = createSpaceEnvironment(scene, {
    deferPlanetShaders: () =>
      resumePlanetShaders !== 0 ||
      (planetNext
        ? shaderFrameBusy(scene)
        : !!remoteShips?.preparingOutside ||
          shaderBudget(scene).due("outside")),
    shareTemperateInvariantBanks: options.shareTemperateInvariantBanks,
    instanceStaticAsteroids: options.instanceStaticAsteroids,
  });
  const lighting = createConstructionLighting(scene, []);
  environment.setPrimaryLight(lighting.primaryLight);
  const outside = [
    ...lighting.globalLights,
    ...moldedLightRig(scene).globalLights,
  ];
  environment.setJumpLamps(outside);
  const deckLight = cabinLighting(scene, outside);
  const sharedShips = options.sharedWorld?.ships;
  const docks = createStationDockingView(scene);
  const prepareArrival = arrivalWork();
  const surround = createStationSurround(scene);
  let docksNow: StationDockingState | undefined;
  /** Height of the stairs of the ship that stands in the hangar with the player. */
  const stairsM = (x: number, y: number) =>
      Math.max(
        0,
        ...(docksNow?.landed ?? []).map(({ stairM }) => stairM?.([x, y]) ?? 0),
      ),
    stationHeight = () => {
      const floor = stationVessel?.heightOf;
      return (
        floor &&
        ((x: number, y: number, z: number) => {
          const height = floor(x, y, z);
          return height === undefined ? undefined : height + stairsM(x, y);
        })
      );
    };
  /** The viewer goes down on a landing pad: so far the station has risen round their ship (m). */
  let padLiftM = 0;
  const buoys = createPracticeBuoys(scene, stationKit);
  const jumpGates = createJumpGates(scene, {
    kit: stationKit,
    paintSets: stationFurnishPaintSets(),
    glow: () => glowOn(),
  });
  let gatesNow: ReturnType<
    NonNullable<NonNullable<typeof options.sharedWorld>["gates"]>
  >;
  let inTheLight: ReadonlySet<string> = new Set();
  const jumpWaves = createJumpWaves(scene);
  const sensorPings = createSensorPings(scene);
  const jumpStretches = createJumpStretches();
  const screenEffects = createScreenEffects(scene);
  /** What the player's body and tools ask for, and what the ambient area they are in does (#1711). */
  const effectsAsked = () => {
    const own = state.screenEffects?.() ?? [],
      { area } = environment as {
        area?: { ambience: { effects: readonly ScreenEffect[] } };
      },
      place = area?.ambience.effects ?? [],
      dose = environment.radiation?.dose;
    if (!dose) return place.length ? [...own, ...place] : own;
    // The sensors of the ship take it as it is; walls keep most of it out, a visor hardly anything.
    const strength = dose * (state.eva ? 1.3 : state.interior ? 0.36 : 1);
    return [...own, ...place, { name: "radiation" as const, strength }];
  };
  /** Set with the first picture. */
  const quietBuild = createQuietBuild(scene),
    viewCalm = createViewCalm(scene);
  let receivingRooms = false;
  const jumpPreparation = createJumpPreparation(
    scene,
    () => environment.prepareJump(),
    () => jumpWaves.prepare(antialiasing.waveTargets()),
    () => worldPipelinePrewarm.targetRevision(),
  );
  let quietAt = Infinity,
    /** For which target. */
    quietBuilt = -1;
  /** A gate in range or the start of charging gives the next draw priority. */
  const jumpAhead = () =>
    performance.now() >= quietAt &&
    (!!gatesNow?.jump ||
      /charging|opening/.test(gatesNow?.drive?.phase ?? "") ||
      !!gatesNow?.gates.some(
        ({ x, y }) =>
          Math.hypot(x - displayed.x, y - displayed.y) < JUMP_NEAR_M,
      ));
  /** The next star system: its largest planet is built before the ship is there. */
  const beyondNow = () =>
    performance.now() < quietAt
      ? undefined
      : (gatesNow?.beyond ??
        gatesNow?.gates.find(
          ({ x, y, beyond }) =>
            beyond &&
            Math.hypot(x - displayed.x, y - displayed.y) < BEYOND_NEAR_M,
        )?.beyond);
  const showJumpWaves = (
    fogMotion: ReturnType<typeof fogMotionNow>,
    preparedEarly: boolean,
  ) => {
    const near =
        !!gatesNow?.gates.length || !!gatesNow?.driveTank || !!gatesNow?.drive,
      // Players on weak machines turn the smoothing off, and with it all that bends the picture.
      off = antialiasing.snapshot().effective.mode === "off";
    jumpWaves.update(near ? (gatesNow?.waves ?? []) : [], displayed, {
      still: state.reducedMotion,
      off,
    });
    const nowMs = performance.now();
    viewCalm(
      nowMs,
      [
        firstFrame,
        vesselRoot,
        stationVessel?.station.rooms.visible,
        // A visitor can open a door without changing the vessel root.
        interiorScope?.revision,
        options.construction?.documentJson,
        state.shipLogic?.outerOpen,
        !!state.eva,
        !!state.seated,
        state.interior,
        clothes,
        gatesNow?.jump?.phase,
        state.transitSpeed === undefined,
      ],
      !!(
        state.mountEvents?.length ||
        state.missiles?.length ||
        state.ordnanceImpacts?.length ||
        state.shieldImpacts?.length ||
        state.shieldHazards?.length
      ),
      receivingRooms,
      docksNow?.viewer?.phase,
    );
    const quiet = nowMs >= quietAt;
    if (!firstFrame) quietBuild(nowMs, preparedEarly, quiet);
    if (quiet) {
      const target = worldPipelinePrewarm.targetRevision();
      if (
        quietBuilt !== target &&
        !shaderBudget(scene).due("background") &&
        screenEffects.prepare(antialiasing.waveTargets())
      )
        quietBuilt = target;
      if (glowOn() && "sample" in flightEffects)
        preparePlumeGlow(flightEffects.sample, preparedEarly);
    }
    // On a visit, outdoor clothing shaders can wait for the room behind
    // the door. Keep their normal priority during loading and on EVA.
    if (
      !firstFrame &&
      suitMeshes.length &&
      (!(state.interior && state.interiorScope) ||
        !shaderBudget(scene).due("background"))
    ) {
      if (suitUp(SUIT_MS)) prepareEva = false;
    }
    // Preparing only at charge was too late for the very first frame.
    // A drive at rest can build these variants before it has a destination.
    if (near && nowMs >= quietAt) {
      if (!jumpPreparation.ready(off)) {
        if (!preparedEarly) jumpPreparation.step(false, off);
      } else if (!jumpNow() && !state.reducedMotion) {
        environment.prepareJumpFog(fogMotion);
      }
    }
  };
  /** True while one is drawn. */
  const showSensorPings = () => {
    if (performance.now() >= quietAt && !shaderBudget(scene).due("background"))
      sensorPings.prepare(!!state.seated);
    const hulls = () => fogHulls(displayed),
      own = state.sensorPings?.length
        ? hulls().find(({ id }) => id === "own")
        : undefined;
    return sensorPings.update({
      ...{ pings: state.sensorPings ?? [], nowMs: Date.now() },
      ...{ x: displayed.x, y: displayed.y, heading: displayed.heading },
      own: {
        shipId: state.mountShipId,
        ...{ length: (own?.lengthM ?? 12) / 2, width: (own?.widthM ?? 8) / 2 },
      },
      hullOf(id) {
        const hull = hulls().find((h) => h.id === id);
        return (
          hull && {
            ...{ length: hull.lengthM / 2, width: hull.widthM / 2 },
            heading: hull.heading,
          }
        );
      },
      hostile: (id) => !!state.hostileShips?.has(id),
      fog: environment.area?.ambience.fog,
      calm: state.reducedFlash ?? state.reducedMotion,
      hidden: environment.jumpCovers || surround.complete,
    });
  };
  /** Every hull that is drawn now, for the fog it moves. */
  const fogHulls = (at: { x: number; y: number }): FogHull[] => [
    ...[...(remoteShips?.hulls() ?? [])].map(({ id, root, doc }) =>
      fogHull(id, doc, root, at),
    ),
    ...(prefabBinding && vesselPresented
      ? [fogHull("own", prefabBinding.doc, shipRoot, at)]
      : []),
  ];
  /** The own ship's jump, by a gate or shown by a test page. */
  const jumpNow = () => state.jump ?? gatesNow?.jump;
  const stationBerths = {
    berths: () => docksNow?.berths,
    docked: (id: string) =>
      !!docksNow?.ships.some((s) => s.berthId === id && s.phase === "docked"),
  };
  let vesselPresented = !!(options.construction || options.station);
  const onCameraFault = ({ kind, at, away, floorM }: CameraFault) =>
    fxPlayer?.feel.droneLoss({
      loss: kind === "break" ? "camera" : "wires",
      at: () => at,
      away,
      radiusM: 0.2,
      color: "#d9d7d0",
      deck: floorM,
    });
  let leavingStation = () => {};
  const initSharedExteriors = (
    createRemoteShipExteriors: (typeof import("./prefab-ship/remote-exteriors"))["createRemoteShipExteriors"],
  ) =>
    createRemoteShipExteriors(scene, sharedShips!.store, {
      viewDependentDetail: true,
      stagePrototypes: true,
      localShipId: () =>
        vesselPresented ? sharedShips!.localShipId() : undefined,
      warmShipId: sharedShips!.warmShipId,
      entryDeck: (id) => {
        const ahead = vesselAhead.value;
        return entryDoor &&
          stationVessel &&
          ahead?.input.construction?.instanceId === id
          ? { root: ahead.root, door: entryDoor }
          : undefined;
      },
      exteriorLogic: sharedShips!.exteriorLogic,
      accessResolver: publishedAccessBytes,
      covers: sharedShips!.covers,
      wounds: sharedShips!.wounds,
      onCoversChanged: () => {
        flightActiveSet.invalidate();
        fastSnapshot?.invalidate();
      },
      onLeave: () => {
        appearances.settle();
        leavingStation();
      },
      destroyed: (at, radius) =>
        salvagePiles.wreckAt(state.salvagePiles ?? [], at, radius),
      stretch: (id, root, pose, x, z, nowMs) =>
        jumpStretches.other(
          id,
          root,
          state.reducedMotion ? [] : gatesNow?.waves,
          pose,
          x,
          z,
          nowMs / 1000,
        ),
      hidden: (id) => environment.jumpCovers || inTheLight.has(id),
      heightM: (id) => {
        const ship = docksNow?.landed?.find((s) => s.shipId === id);
        return ship ? padLiftM - ship.dropM : 0;
      },
      onError: (error) =>
        console.warn("remote ship exterior unavailable", error),
    });
  let sharedExteriors:
    | ReturnType<
        (typeof import("./prefab-ship/remote-exteriors"))["createRemoteShipExteriors"]
      >
    | undefined;
  let remoteShips = sharedExteriors;
  // Stations are built before the switches exist.
  let glowOn = () => true;
  const stationGlow = () => glowOn();
  /** How often pieces of the place came late. */
  let vesselOutdated = 0;
  const redrawVessel = () => {
    vesselOutdated++;
    options.onVesselOutdated?.();
  };
  const missingFromShip = (url: string) => lateFiles.ask(url, redrawVessel);
  const stopLateFurniture = onLateFurniture(() => {
    if (options.station) redrawVessel();
    stationExteriors.askAgain();
  });
  const stopLateFiles = onLateFiles(() => {
    invalidateStaticMaterials(scene);
    fastSnapshot?.invalidate();
    flightActiveSet.invalidate();
  });
  const stationExteriors = createStationExteriors(scene, {
    pieces: async () => {
      const [outside] = await Promise.all([
        stationPiecesFromKit(true),
        docks.fetchKit(),
      ]);
      return { ...outside, ...stationFurnishOutside.pieces };
    },
    failed: stationFurnishOutside.failed,
    ready: stationFurnishOutside.ready,
    paintSets: stationFurnishPaintSets(),
    glow: stationGlow,
    fadeInMs: FADE_IN_MS,
    worker: true,
    onError(error, kit) {
      console.warn("station exterior unavailable", error);
      if (!kit) return;
      for (const url of STATION_KIT_URLS)
        lateFiles.ask(url, stationExteriors.askAgain);
    },
    crew: (root) =>
      createRemoteCrew(scene, root, {
        onMeshesChanged: () => refreshCrewPresentation(),
        tracers: false,
      }),
  });
  let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined;
  let crewOutfit: ReturnType<typeof createVoxelCrewOutfit> | undefined;
  /** Voxel crew: the held r001 item with draw/holster transitions. */
  let heldItem: VoxelHeldItem | undefined;
  /** The own body in a few draws, while nothing on it changes. */
  let ownJoined: JoinedBody | undefined;
  // Set once lighting and glow exist; outfit parts that load later re-register through it.
  let refreshCrewPresentation = () => {};
  let avatar = new TransformNode("crew-unloaded", scene);
  avatar.parent = shipRoot;
  const marker = CreateTorus(
    "crew-marker",
    { diameter: 1.2, thickness: 0.035, tessellation: 32 },
    scene,
  );
  setMeshRole(marker, "effect");
  const cyan = new StandardMaterial("crew-marker-mat", scene);
  cyan.emissiveColor = Color3.FromHexString("#68ded0");
  marker.material = cyan;
  marker.parent = shipRoot;
  let imported: { meshes: AbstractMesh[] } = { meshes: [] };
  let installed: InstalledPlacement[] = [];
  const shipEquipment: InstalledPlacement[] = [];
  let assetFailure = false;
  let walkingElevation = 0.1875;
  let constructionFrame: ShipFrame | undefined;
  let updateConstructionView:
    ((position: Vector3, interior: boolean) => void) | undefined;
  let updateConstructionDoors:
    | ((
        states: readonly {
          openingId: string;
          fraction: number;
          sealRetraction?: number;
        }[],
      ) => void)
    | undefined;
  /** The plan station the player stands on; then there is no construction. */
  let stationVessel: StationVessel | undefined;
  let shownDeck: string | undefined;
  let disposeConstruction: (() => void) | undefined;
  // Trusted prefab ships (SHIPS-PREFABS): the dressed ship replaces the native
  // floor-plate presentation; collision and walking stay authoritative.
  let prefabView: PrefabShipViewHandle | undefined;
  type LoadedDeck =
    Awaited<ReturnType<typeof loadConstructionInstance>> | StationVessel;
  const deckInUse = createDeckInUse<LoadedDeck>();
  type InitialVessel =
    | {
        kind: "construction";
        loaded: Awaited<ReturnType<typeof loadConstructionInstance>>;
        prefab: PrefabShipViewHandle | undefined;
      }
    | { kind: "station"; station: StationVessel }
    | { kind: "none" };
  let remoteExteriorsFailed = false;
  try {
    const vesselTask = (async (): Promise<InitialVessel> => {
      if (options.construction) {
        const [loaded, prefab] = await allOrDispose([
          {
            promise: loadConstructionInstance(
              scene,
              vesselRoot,
              options.construction,
            ),
            dispose: (value) => {
              if ("dispose" in value) value.dispose();
            },
          },
          {
            promise: loadPrefabShipPresentation(
              scene,
              vesselRoot,
              options.construction.documentJson,
              options.prefabVisualVariant,
              options.construction.furnishingsJson,
              publishedAccessBytes,
              undefined,
              missingFromShip,
            ),
            dispose: (value) => value?.dispose(),
          },
        ]);
        return { kind: "construction", loaded, prefab };
      }
      if (options.station) {
        const station = createStationVessel(
          scene,
          vesselRoot,
          options.station,
          {
            glow: stationGlow,
            ...stationBerths,
            onCameraFault,
            withPeople: withScreenPeople,
            pageDrawing: options.pageDrawing,
            signKit: options.signKit,
            ...(await stationInside(redrawVessel)),
          },
        );
        return { kind: "station", station };
      }
      return { kind: "none" };
    })();
    const environmentTask = environment.ready.then(() => {
      options.onLoadStage?.("environment");
      loadProgress.end("space");
    });
    loadProgress.begin("crew");
    const crewTask = createVoxelCrewVisual(scene, shipRoot, undefined, {
      shared: true,
      onLoad: (meshes) => lightLoad(meshes),
    });
    const remoteExteriorsTask = remoteExteriorsModule
      ? remoteExteriorsModule
          .then(({ createRemoteShipExteriors }) =>
            initSharedExteriors(createRemoteShipExteriors),
          )
          .catch((error) => {
            remoteExteriorsFailed = true;
            throw error;
          })
      : Promise.resolve(undefined);
    const [vessel, , voxel, exteriors] = await allOrDispose([
      {
        promise: vesselTask,
        dispose: (value) => {
          if (value.kind === "construction") {
            value.prefab?.dispose();
            if ("dispose" in value.loaded) value.loaded.dispose();
          } else if (value.kind === "station") {
            value.station.dispose();
          }
        },
      },
      { promise: environmentTask },
      { promise: crewTask, dispose: (value) => value.dispose() },
      { promise: remoteExteriorsTask, dispose: (value) => value?.dispose() },
    ]);
    sharedExteriors = exteriors;
    remoteShips = exteriors;
    if (vessel.kind === "construction") {
      deckInUse.show(vessel.loaded);
      installed = vessel.loaded.placements;
      imported = { meshes: vessel.loaded.meshes };
      walkingElevation = vessel.loaded.walkingElevation;
      constructionFrame = vessel.loaded.cameraFrame;
      updateConstructionDoors = vessel.loaded.setDoors;
      updateConstructionView = vessel.loaded.setView;
      if ("dispose" in vessel.loaded)
        disposeConstruction = vessel.loaded.dispose;
      prefabView = vessel.prefab;
      if (prefabView)
        for (const mesh of imported.meshes) mesh.setEnabled(false);
    } else if (vessel.kind === "station") {
      stationVessel = vessel.station;
      walkingElevation = stationVessel.walkingElevation;
      constructionFrame = stationVessel.cameraFrame;
      disposeConstruction = stationVessel.dispose;
      imported = { meshes: [] };
    } else {
      // No authorized construction scene: the character has no vessel.
      imported = { meshes: [] };
      installed = [];
    }
    options.onLoadStage?.("crew");
    {
      // Voxel crew: authored actions drive the arms. The head kit and armour follow the
      // character's appearance and equipped inventory (see customizeCrew).
      crew = voxel;
      const joined = (ownJoined = createJoinedBody(scene, voxel, () =>
        refreshCrewPresentation(),
      ));
      crewOutfit = createVoxelCrewOutfit(scene, voxel, {
        onChange: () => {
          joined.touch();
          refreshCrewPresentation();
        },
        onVisor: (event) => options.onVisor?.(null, event),
      });
      heldItem = createVoxelHeldItem(scene, voxel, {
        onChange: () => {
          joined.touch();
          antialiasing.resetHistory();
          refreshCrewPresentation();
        },
        resting: () =>
          !!state.seated ||
          (!(state.combat?.drawn ?? state.combat?.active) && !state.eva),
      });
      avatar.dispose();
      avatar = crew.root;
    }
    loadProgress.end("crew");
  } catch (error) {
    if (remoteExteriorsFailed) {
      worldPipelinePrewarm.dispose();
      environment.dispose();
      scene.dispose();
      engine.dispose();
      throw error;
    }
    const message = "Ship model could not load: " + String(error);
    if (!options.onLoadError) {
      worldPipelinePrewarm.dispose();
      environment.dispose();
      scene.dispose();
      engine.dispose();
      throw new Error(message);
    }
    assetFailure = true;
    options.onLoadError(message);
    imported = { meshes: [] };
  }
  const assembly = new TransformNode("same-ship-assembly", scene);
  assembly.parent = shipRoot;
  for (const mesh of imported.meshes) if (!mesh.parent) mesh.parent = assembly;
  for (const mesh of imported.meshes) {
    if (!mesh.metadata?.role) setMeshRole(mesh, legacyMeshRole(mesh));
    if (legacyCutawayFade(mesh)) mesh.metadata.cutawayFade = true;
  }
  let roof = imported.meshes.filter(
    (m) =>
      m.getTotalVertices() > 0 &&
      m.metadata?.role === "roof" &&
      m.metadata?.cutawayFade,
  );
  prepareCutawayMeshes(roof);
  lighting.replaceStructure(imported.meshes);
  deckLight.structure(
    prefabView ? vesselRoot.getChildMeshes() : imported.meshes,
  );
  lighting.addActor(avatar.getChildMeshes());
  deckLight.actors(avatar.getChildMeshes());
  let cabinVisibility = createCabinVisibility(
    imported.meshes,
    avatar,
    installed,
    new Set(
      LAB_INTERACTIONS.filter((object) => object.kind === "light").map(
        (object) => object.placementId,
      ),
    ),
  );
  const fixturePlacements = shipEquipment;
  let debugCollision = createDebugCollisionSource(options.construction);
  /** The floor that production lines take up, for prediction. */
  const shipLines = factoryGround();
  const shipLineCover = factoryCover();
  /** What stops a shot aboard besides the ship itself. */
  const aboard = () => ({
    cargo: state.shipCargoContainers,
    lines:
      state.constructionDeckId === undefined
        ? undefined
        : shipLineCover(state.factoryLines)?.get(state.constructionDeckId),
  });
  const debugEquipment = [
    ...fixturePlacements.map((p) => p.node),
    ...imported.meshes.filter((m) =>
      /^GEO-(equipment(?:-|$)|room-storage-container(?:-|$))/.test(m.name),
    ),
  ];
  const debugFeatures = createDebugFeatures(
    scene,
    () => [
      ...debugEquipment,
      // Current scene membership covers authored furniture, async installs,
      // extracted placement previews and replacement vessels after boarding.
      ...scene.meshes.filter(
        (mesh) =>
          mesh.metadata?.role === "equipment" ||
          mesh.metadata?.role === "cargo" ||
          mesh.metadata?.debugEquipment === true ||
          mesh.metadata?.authoredStudy?.equipmentOnly === true,
      ),
    ],
    [avatar, marker],
    {
      characterRoots: () => [avatar],
      collisionScope: () =>
        debugCollision.resolve({
          deckId: state.constructionDeckId,
          doors: state.constructionDoors,
          logicDoors: state.shipLogic?.doors,
          cargo: state.shipCargoContainers,
          lines: shipLines(state.factoryLines),
          jumpDrive: gatesNow?.driveTank,
        }).scope,
      collisionFrames: () => {
        const source = debugCollision.resolve({
          deckId: state.constructionDeckId,
          doors: state.constructionDoors,
          logicDoors: state.shipLogic?.doors,
          cargo: state.shipCargoContainers,
          lines: shipLines(state.factoryLines),
          jumpDrive: gatesNow?.driveTank,
        });
        const world = shipRoot.computeWorldMatrix(true);
        return source.frames.map((frame, i) => ({
          id: `walking:${i}`,
          frame,
          world,
          scope: source.scope,
        }));
      },
    },
  );
  const glow = new GlowLayer("local-instruments", scene, {
    mainTextureFixedSize: 512,
    blurKernelSize: 24,
  });
  glow.intensity = 0.4;
  const preparePlumeGlow = createPlumeGlowPreparation(scene, glow);
  const localGlow = createLocalGlowController(
    glow,
    () => debugFeatures.snapshot().glow,
  );
  glowOn = () => debugFeatures.snapshot().glow;
  const includeLocalGlowMesh = (mesh: AbstractMesh) => localGlow.include(mesh);
  /** Lamps that share one mesh draw their own light into the glow. */
  const glowLamps = (mesh: AbstractMesh) => {
    includeLocalGlowMesh(mesh);
    glow.referenceMeshToUseItsOwnMaterial(mesh);
  };
  const shipLightBars = createShipLightBars(scene, glowLamps),
    lampModels = createShipLampModels(scene, glowLamps);
  const landingGear = createLandingGear(scene);
  localGlow.sync();
  let flightEffects =
    !options.construction || !options.authoredFlightEffects
      ? {
          meshes: [] as Mesh[],
          update(_outputs: unknown, _motion?: boolean) {
            return false;
          },
          dispose() {},
        }
      : createFlightEffects(scene, shipRoot);
  const localGlowOcclusion = createShipGlowOccluders(scene, shipRoot, glow);
  // Other characters on this deck: created once the local crew exists (voxel bundle only).
  let remoteCrew: ReturnType<typeof createRemoteCrew> | undefined;
  /** Other characters outside ships (EVA), drawn in every view. */
  let evaCrew: ReturnType<typeof createRemoteCrew> | undefined;
  /** People that only security cameras see: drawn on screens and nowhere else. */
  let screenCrew: ReturnType<typeof createRemoteCrew> | undefined;
  let ownEva: ReturnType<typeof createEvaBodyPresentation> | undefined;
  let evaShown = false;
  let seatedAgoS = 1;
  const actorMeshes = () => [
    ...(crew?.root.getChildMeshes() ?? []),
    ...(remoteCrew?.meshes() ?? []),
    ...(evaCrew?.meshes() ?? []),
    ...stationExteriors.peopleMeshes(),
  ];
  function withScreenPeople(draw: (meshes: readonly AbstractMesh[]) => void) {
    // Who is in the same room as the player stands there anyway. The others are only
    // moved for a picture, not in every frame.
    screenCrew?.group.setEnabled(true);
    screenCrew?.frame(true, {
      aside: true,
      reducedMotion: state.reducedMotion,
    });
    try {
      draw(
        [
          ...(crew?.root.getChildMeshes() ?? []),
          ...(remoteCrew?.meshes() ?? []),
          ...(screenCrew?.meshes() ?? []),
        ].filter(
          (mesh) => mesh.isVisible && mesh.isEnabled() && inPicture(mesh),
        ),
      );
    } finally {
      screenCrew?.group.setEnabled(false);
    }
  }
  /** What a camera outside sees of the own ship, while the player stands in it. */
  function withHullClosed(draw: () => void) {
    const open = roof.filter((mesh) => !mesh.isDisposed() && !mesh.isEnabled()),
      close = () => {
        for (const mesh of open) applyCutawayVisibility(mesh, 1);
        try {
          draw();
        } finally {
          for (const mesh of open) applyCutawayVisibility(mesh, 0);
        }
      };
    if (prefabView) prefabView.withHullClosed(close);
    else close();
  }
  const shipScreens = createShipScreens(
    scene,
    withScreenPeople,
    withHullClosed,
    options.pageDrawing,
  );
  const pageScreens = () =>
    stationVessel ? stationVessel.pages : shipScreens.pages;
  const refreshLocalGlow = () => {
    localGlowOcclusion.set([
      ...flightEffects.meshes,
      ...imported.meshes,
      ...actorMeshes().filter(givesShape),
    ]);
    for (const mesh of flightEffects.meshes) includeLocalGlowMesh(mesh);
    localGlow.sync();
  };
  refreshLocalGlow();
  environment.setOccluders([
    ...imported.meshes,
    ...(crew?.root.getChildMeshes() ?? []),
  ]);
  // People, and the gear on the floor beside them: one light for both, so that a dropped piece
  // keeps the colours it has on a person.
  let groundMeshes = (): AbstractMesh[] => [],
    gearMeshes: AbstractMesh[] = [];
  const lightRoomActors = () =>
    deckLight.actors(
      [
        ...(crew?.root.getChildMeshes() ?? avatar.getChildMeshes()),
        ...(remoteCrew?.meshes() ?? []),
        ...(screenCrew?.meshes() ?? []),
        ...groundMeshes(),
        ...(gearMeshes = gearMeshes.filter((mesh) => !mesh.isDisposed())),
      ].filter(inPicture),
    );
  /** A crate or a part that somebody has in the arms. */
  const lightLoad = (meshes: AbstractMesh[]) => {
    lighting.addActor(meshes);
    gearMeshes.push(...meshes);
    lightRoomActors();
    antialiasing.resetHistory();
  };
  const lightGroundItems = () => {
    if (crewOutfit) {
      toneCrewEmissive(groundMeshes());
      moldedLightRig(scene).include(groundMeshes());
    }
    lightRoomActors();
  };
  // Crew meshes (body, head kit, armour, held item) hide ship bloom behind them in every glow
  // layer, receive the actor lighting and stay capped to a small emissive accent.
  refreshCrewPresentation = () => {
    if (!crew) return;
    const all = actorMeshes(),
      meshes = all.filter(inPicture),
      solid = all.filter(givesShape),
      onScreens = (screenCrew?.meshes() ?? []).filter(inPicture);
    if (crewOutfit) {
      // Molded-plastic finish (inside toneCrewEmissive) plus the shared cool fill and rim.
      toneCrewEmissive([...meshes, ...onScreens]);
      moldedLightRig(scene).include([...meshes, ...onScreens]);
    }
    refreshLocalGlow();
    environment.setOccluders([...imported.meshes, ...solid]);
    lighting.addActor(solid);
    lighting.addActor(
      meshes.filter((mesh) => !givesShape(mesh)),
      false,
    );
    // They are hidden while the sun looks: as casters they would only cost time.
    lighting.addActor(onScreens, false);
    lightRoomActors();
    setGlowOccludingActors(scene, solid);
    const mine = crew.root.getChildMeshes();
    // What is joined for drawing says nothing of what somebody puts on.
    clothes = mine.filter(isWorn).reduce((sum, mesh) => sum + mesh.uniqueId, 0);
    suitMeshes = mine.filter((mesh) => inPicture(mesh) && !suited.has(mesh));
    evaPrewarmDirty = true;
  };
  setGlowOccludingActors(scene, crew?.root.getChildMeshes() ?? []);
  // Voxel crew parts that loaded before this point get the shared finish and light rig now.
  if (crewOutfit) refreshCrewPresentation();
  // Prefab ships (SHIP-INTERACTION): geometric object picking over the batched dressed view,
  // beam clipping against the compiled structure, and the authoritative impact flash.
  let prefabBinding = prefabView
    ? prefabBindingOf(
        options.construction?.documentJson,
        options.construction?.furnishingsJson,
      )
    : undefined;
  let interiorScope: InteriorScope | undefined;
  /** The ship view the scope was made for, also when that ship has no rooms to hide. */
  let scopedView: PrefabShipViewHandle | undefined;
  const roomShown = (x: number, y: number, door: boolean) =>
    interiorScope?.shows(x, y, door ? 0.6 : 0) ?? true;
  const placeShown = (x: number, y: number, z: number) =>
    stationVessel?.shows(x, y, z) ?? roomShown(x, y, false);
  /** What a cursor over objects asks the HUD, on a ship and on a station. */
  const objectAsks = {
    offers: (id: string) => options.offersAction?.(id) ?? false,
    onLost: () => options.onObjectSelected?.(undefined),
    isCameraTurning: () => !!drag?.turns,
  };
  let stationHover = () => false;
  const prefabAsks = {
    ...objectAsks,
    yieldsHover: () => stationHover(),
  };
  let prefabPicker: PrefabObjectPicker | undefined = prefabBinding
    ? createPrefabObjectPicker(
        scene,
        canvas,
        shipRoot,
        prefabBinding,
        () => state.interior,
        roomShown,
        prefabAsks,
      )
    : undefined;
  const outlinePreview: PrefabObjectPicker["outlinePreview"] = (parts, valid) =>
    prefabPicker?.outlinePreview(parts, valid);
  let furnishingPreview = prefabBinding
    ? createFurnishingPreview(
        scene,
        canvas,
        shipRoot,
        prefabBinding,
        () => {
          fastSnapshot?.invalidate();
          flightActiveSet.invalidate();
          antialiasing.resetHistory();
        },
        outlinePreview,
      )
    : undefined;
  /** What the ship builder shows beside the ship as it is (#985). */
  let loosePieces: LoosePieces | undefined;
  let acceptedFurnishings =
    prefabBinding && options.construction
      ? createAcceptedFurnishings(
          scene,
          shipRoot,
          prefabBinding,
          {
            instanceId: options.construction.instanceId,
            revision: options.construction.furnishingRevision ?? 0n,
            json: options.construction.furnishingsJson ?? "{}",
          },
          () => furnishingPreview?.clear(),
          (meshes) => {
            invalidatePrefabShipTriangles(meshes);
            invalidateStaticMaterials(scene);
            fastSnapshot?.invalidate();
            flightActiveSet.invalidate();
            antialiasing.resetHistory();
          },
        )
      : undefined;
  const mountEffects = createMountEffects(scene);
  const struck = createStruckQuery({
    hulls: () => remoteShips?.hulls(true) ?? [],
    own: () =>
      prefabBinding && !state.interior
        ? { root: shipRoot, ...prefabBinding }
        : undefined,
    rocks: () => visibleBodies(performance.now()),
    at: () => displayed,
    station: (x, y) =>
      !!options.sharedWorld?.placeAt?.(x, y, 2)?.includes("station"),
  });
  const helmAim = createHelmAim();
  const trackHelm = (dt: number) =>
    helmAim.track(
      scene,
      canvas,
      shipRoot,
      pointerClient,
      state.mountShipId,
      state.seated &&
        !state.interior &&
        !focusedBodyId &&
        !state.eva &&
        vesselPresented
        ? state.pilotMounts
        : undefined,
      dt,
      (ray) =>
        aimAtPart(
          ray,
          shipRoot,
          remoteShips?.hulls() ?? [],
          sharedShips?.wounds?.(),
          docksNow && {
            id: "station:" + docksNow.stationId,
            guns: docks.mounts("station:" + docksNow.stationId),
          },
        ),
    );
  /** Where the own pilot points the spot light. The picture does not wait for the server. */
  let spotAim: number | undefined, spotServed: number | undefined;
  /** The lamps on helmets and guns of everybody in the picture. */
  function* lampBearers(): Generator<LampBearer> {
    const lamps = state.crewAppearance?.lamps;
    if (lamps?.length && crew?.root.isEnabled())
      yield {
        ...{ id: "self", own: true, lamps, root: crew.root },
        head: crew.joints.get("head"),
        gun: heldItem?.lamp(),
      };
    yield* remoteCrew?.lampBearers() ?? [];
    yield* evaCrew?.lampBearers() ?? [];
  }
  function carriedLamps() {
    const { constructionDeckId } = state,
      indoors = state.interior && !state.eva;
    return bodyLampsOf(
      lampBearers(),
      indoors
        ? {
            root: shipRoot,
            wall: (...way) =>
              (stationVessel
                ? stationVessel.wall(constructionDeckId, ...way)
                : prefabBeamClip?.wall(...way)) ?? way[2],
            dark: (x, y) =>
              stationVessel
                ? Number(stationVessel.darkAt(constructionDeckId, x, y))
                : (prefabView?.darkRooms?.() ?? 0),
          }
        : undefined,
      environment.fogHere?.dark,
    );
  }
  /** Front lights and spot lights of the own ship and of all ships in the picture. */
  function lightLamps(
    rocks: readonly SpaceBodyState[],
    dt: number,
    seconds: number,
  ) {
    const world = state.practice ? undefined : options.sharedWorld,
      states = world?.lamps?.(),
      // The server says nothing about a ship whose lamps are as every ship starts.
      stateOf = (id: string) => states && (states.get(id) ?? NEW_SHIP_LAMPS),
      own = world?.ships?.localShipId() ?? state.mountShipId ?? "own",
      // The lamps of a wreck are not only out: they went with its last blast.
      ships: LampShip[] = [...(remoteShips?.hulls(true) ?? [])]
        .filter(({ wreck }) => !wreck)
        .map((ship) => ({
          ...ship,
          state: ship.unlit ? NO_SHIP_LAMPS : stateOf(ship.id),
        }));
    if (prefabBinding && vesselPresented) {
      const mine = state.practice ?? stateOf(own),
        aims =
          !!mine?.spot && state.seated && !state.interior && !focusedBodyId;
      // Whoever stands up leaves the head where it points, until somebody else turns it.
      if (aims) spotServed = mine.heading;
      else if (!mine?.spot || mine.heading !== spotServed) spotAim = undefined;
      if (aims && pointerClient) {
        spotAim =
          pointerHeading(
            scene,
            canvas,
            shipRoot,
            pointerClient,
            spotLightAt(prefabBinding.doc),
          ) ?? spotAim;
        if (spotAim !== undefined) world?.aimSpot?.(spotAim);
      }
      const harm = sharedShips?.wounds?.().get(own);
      if (!harm || !readShipWounds(harm).ended)
        ships.push({
          ...{ id: own, doc: prefabBinding.doc, root: shipRoot, own: true },
          state:
            prefabView?.machinery?.state === "off"
              ? NO_SHIP_LAMPS
              : mine && { ...mine, heading: spotAim ?? mine.heading },
        });
    }
    const shown = lampSources.step(ships, dt);
    state.lampAudio?.(shownLamps(shown), dt);
    if (environment.fogHere) shipLamps.setFog(environment.fogHere);
    const lamps = surround.complete ? [] : shown,
      moved = lampModels.update(
        // Under the loading cover the roof lamps can build their glass
        // shaders too. Restore the cutaway before releasing the cover.
        blend > 0.5 && !focusedBodyId && !prepareEva
          ? withoutRoofLamps(lamps)
          : lamps,
        shipLamps.hasHalo,
      );
    const lit = shipLamps.update(
      [
        ...lampSources.lamps(shownLamps(lamps)),
        ...carriedLamps(),
        ...roomFire.lamps(),
      ],
      function* () {
        yield* lampSources.hulls(ships);
        yield* environment.lampRocks(rocks);
        yield* stationShadows(state.stations ?? [], stationExteriors.root);
        yield* salvagePiles.shadows();
        yield* mining.shadows();
      },
      camera.target,
      displayed,
      seconds,
      dt,
    );
    return moved || lit;
  }
  const impactFlash = createImpactFlash(scene, shipRoot);
  let lastImpactSequence: bigint | undefined;
  const spaceSight = createSight(scene);
  function pickSalvage(event: PointerEvent) {
    const items = salvagePiles.worldPositions();
    const bodies = visibleBodies(performance.now());
    const hasAsteroids = bodies.some((b) => b.kind === "asteroid");
    if (!items.length && !hasAsteroids) return undefined;
    const rect = canvas.getBoundingClientRect();
    const ray = scene.createPickingRay(
      event.clientX - rect.left,
      event.clientY - rect.top,
      Matrix.Identity(),
      camera,
    );
    const pick = spacePick(
      ray.origin,
      ray.direction,
      (2 * Math.tan(camera.fov / 2)) / rect.height,
      Infinity,
    );
    for (const item of items)
      pick.offer("salvage:" + item.id, item.x, item.y, item.z, item.radius);
    for (const body of bodies) {
      // Aboard, in the cut of a massive one, every click on the floor would mean the rock.
      if (body.kind !== "asteroid" || isMassiveRock(body)) continue;
      const p = environment.bodyPosition(body.id);
      pick.offer(
        "asteroid:" + body.id,
        p ? p.x : body.x - displayed.x,
        p ? p.y : body.height,
        p ? p.z : displayed.y - body.y,
        body.radius,
      );
    }
    return pick.id;
  }
  /** What the player means in space with this click: small things before the station or gate
   * they are at, and planets, which lie under everything, last. */
  function pickTarget(event: { clientX: number; clientY: number }) {
    const rect = canvas.getBoundingClientRect();
    const ray = scene.createPickingRay(
      event.clientX - rect.left,
      event.clientY - rect.top,
      Matrix.Identity(),
      camera,
    );
    const { origin } = ray,
      direction = ray.direction.normalize(),
      slope = (2 * Math.tan(camera.fov / 2)) / rect.height,
      // The own hull, a station or a planet may stand in front.
      seen = spaceSight(origin, direction).at + 4;
    const pick = spacePick(origin, direction, slope, seen);
    for (const m of state.missiles ?? []) {
      const p = mountEffects.missilePosition(m.id);
      if (p)
        pick.offer(
          "space:missile:" + m.id,
          p.x - displayed.x,
          p.height,
          displayed.y - p.y,
          0.8,
        );
    }
    // Pick from the presented hulls and distant markers, including station traffic.
    for (const { shipId, center, radius } of remoteShips?.seen() ?? [])
      pick.offer(
        "space:ship:" + shipId,
        center.x,
        center.y + 1.5,
        center.z,
        radius,
      );
    for (const item of salvagePiles.worldPositions())
      pick.offer("salvage:" + item.id, item.x, item.y, item.z, item.radius);
    for (const t of docks.outsideTargets())
      pick.offer(t.id, t.x, t.y, t.z, t.radius);
    const bodies = visibleBodies(performance.now());
    const offerBodies = (rocks: boolean, to: typeof pick) => {
      for (const body of bodies) {
        // A massive one has nothing small to point at: see below.
        if ((body.kind === "asteroid") !== rocks || isMassiveRock(body))
          continue;
        const p = environment.bodyPosition(body.id);
        if (p)
          to.offer(
            (rocks ? "asteroid:" : "space:body:") + body.id,
            p.x,
            p.y,
            p.z,
            body.radius,
          );
      }
    };
    offerBodies(true, pick);
    if (pick.id) return pick.id;
    // Where the click meets the plane that everybody flies in.
    const t = direction.y < 0 ? -origin.y / direction.y : 0;
    const rock =
      t > 0 &&
      massiveRockAt(
        bodies,
        origin.x + direction.x * t + displayed.x,
        displayed.y - (origin.z + direction.z * t),
      );
    if (rock) return "asteroid:" + rock.id;
    const place =
      t > 0
        ? options.sharedWorld?.placeAt?.(
            origin.x + direction.x * t + displayed.x,
            displayed.y - (origin.z + direction.z * t),
            Math.max(4, t * slope * 12),
          )
        : undefined;
    if (place) return place;
    const behind = spacePick(origin, direction, slope, seen);
    offerBodies(false, behind);
    return behind.id;
  }
  /** The sphere of a target in the scene, from the pose drawn this frame. */
  function locateTarget(
    kind: string,
    id: string,
    bodies = visibleBodies(performance.now()),
  ): Sphere | "gone" | "hidden" | undefined {
    if (kind === "ship") {
      const b = remoteShips?.pickBounds(id);
      if (b) {
        const { x, y, z } = b.center;
        return { x, y: y + 1.5, z, radius: b.radius };
      }
      return !sharedShips ||
        sharedShips.store
          .getSnapshot()
          .shipMotion.some((row) => row.shipId === id)
        ? undefined
        : "gone";
    }
    if (kind === "missile") {
      const p = mountEffects.missilePosition(id);
      if (p)
        return {
          x: p.x - displayed.x,
          y: p.height,
          z: displayed.y - p.y,
          radius: 0.8,
        };
      return state.missiles?.some((m) => m.id === id) ? undefined : "gone";
    }
    if (kind === "salvage") {
      const p = salvagePiles.worldPositions().find((row) => row.id === id);
      return p && { x: p.x, y: p.y, z: p.z, radius: p.radius };
    }
    if (kind === "gate" || kind === "station") {
      const p = options.sharedWorld?.placeOf?.(`space:${kind}:${id}`);
      return (
        p && {
          x: p.x - displayed.x,
          y: kind === "station" ? stationExteriors.liftM(id) : 0,
          z: displayed.y - p.y,
          radius: p.radius,
        }
      );
    }
    if (kind === "field") return undefined;
    // Distant bodies stay on the chart without a drawn model.
    const body = bodies.find((row) => row.id === id);
    // Massive rocks are drawn cell by cell, apart from the other bodies.
    if (body && isMassiveRock(body))
      return {
        x: body.x - displayed.x,
        y: body.height,
        z: displayed.y - body.y,
        radius: body.radius,
      };
    const p = body && environment.bodyPosition(id);
    return p ? { x: p.x, y: p.y, z: p.z, radius: body.radius } : "hidden";
  }
  function pickExterior(event: PointerEvent, maxDistance?: number) {
    const own =
      stationInspector.pick(event) ?? prefabPicker?.pick(event, maxDistance);
    if (own) return own;
    if (state.interior) return pickSalvage(event);
    if (
      focusedBodyId ||
      // There the left button is the trigger. The client asks `targetAtPointer` before it fires.
      (event.button === 0 && !state.eva && state.pilotMounts?.length)
    )
      return undefined;
    return pickTarget(event);
  }
  const selectionBlocked = () =>
    (options.blocksCameraInput?.() ?? false) ||
    (options.blocksObjectSelection?.() ?? false);
  /** What has no meshes of its own to click on, on a ship or on a station. */
  const pickInside = () =>
    stationVessel
      ? (event: PointerEvent) =>
          stationInspector.pick(event) ?? pickSalvage(event)
      : prefabPicker
        ? pickExterior
        : (event: PointerEvent) => pickSalvage(event);
  let objects = createObjectPresentation(
    canvas,
    scene,
    imported.meshes,
    installed,
    selectionBlocked,
    options.onObjectSelected,
    pickInside(),
    () => !state.interior && vesselPresented && !state.eva && !focusedBodyId,
  );
  const groundItems = createGroundItems(
    scene,
    shipRoot,
    () => state.crewAppearance,
    lightGroundItems,
  );
  groundMeshes = groundItems.meshes;
  const screenBounds = createScreenBounds(scene, shipRoot);
  const targetView = createTargetView(
    scene,
    camera,
    (kind, id) => {
      const at = focusedBodyId ? undefined : locateTarget(kind, id);
      return typeof at === "object" ? at : undefined;
    },
    // Under the shut hatch of a hangar.
    (kind, id) =>
      kind === "station" ? stationExteriors.outsideHidden(id) : undefined,
    () => (stationVessel ? undefined : shipRoot),
  );
  const shipMap = createShipMap(
    () => prefabView && { root: vesselRoot, meshesOf: prefabView.meshesOf },
  );
  /** A point of the world on the canvas, in CSS pixels. */
  const pointOnScreen = (at: Vector3) => {
    const p = Vector3.Project(
      at,
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight),
    );
    return p.z < 0 || p.z > 1 || !Number.isFinite(p.x + p.y)
      ? undefined
      : { x: p.x, y: p.y };
  };
  const repairDrones = createRepairDroneView(scene, shipRoot);
  const berthDrones = createBerthDrones(scene);
  const jumpDrive = createShipJumpDrive(scene, shipRoot);
  /** Pieces of the ship that the design in the builder has moved or taken out. */
  let looseGone: readonly string[] | undefined;
  const arenaDrones = createArenaDrones(scene, shipRoot, () => stationVessel, {
    onMesh: (mesh) => {
      if (mesh.metadata?.signalLamps) glowLamps(mesh);
    },
    onLoss: (event) => fxPlayer?.feel.droneLoss(event),
  });
  let cabinShown = false;
  const factoryScene = createFactoryScene(
    scene,
    shipRoot,
    (row, x, y) =>
      stationVessel
        ? stationFactoryHeight(stationVessel, row, x, y)
        : row.deckId === state.constructionDeckId && cabinShown
          ? walkingElevation
          : undefined,
    (mesh) => moldedLightRig(scene).include([mesh]),
  );
  const stationInspector = createStationInspector(scene, canvas, shipRoot, {
    vessel: () => stationVessel,
    aboard: () => state.interior && vesselPresented && !state.eva,
    deckId: () => state.constructionDeckId,
    drones: arenaDrones,
    crew: () => remoteCrew,
    machines: () => [
      ...factoryScene.machines(),
      ...(pageScreens()?.things() ?? []),
    ],
    groundItems: () => groundItems.items(),
    beltOrCrate: {
      pick: factoryScene.pickBeltOrCrate,
      stores: factoryScene.stores,
      pickStore: factoryScene.pickStore,
      model: factoryScene.beltOrCrateModel,
    },
    // Aiming blocks clicks, but a door under the crosshair can still offer E.
    blocked: () =>
      state.combat?.active
        ? !!options.blocksCameraInput?.()
        : selectionBlocked(),
    aiming: () =>
      !!state.combat?.active && !(options.blocksCameraInput?.() ?? false),
    ...objectAsks,
    onChange: () => fastSnapshot?.invalidate(),
  });
  stationHover = () => !!stationInspector.state().hover;
  const graphics = createGraphicsSettings(scene);
  let resizeFrame: number | undefined,
    aaFrame: number | undefined,
    ssaoFrame: number | undefined;
  const antialiasing = finishAntialiasing();
  // Molded-plastic contact shading (optional SSAO over the pre-pass targets; see contact-shading.ts).
  const contactShading = createContactShading(
    scene,
    camera,
    antialiasing,
    renderQuality.ssao,
  );
  protectCameraTextures(
    scene,
    camera,
    (reason) => onWebGPUFailure(reason, true),
    (pass) => {
      const frame = scene.getFrameId();
      console.warn("WebGPU recovered a missing camera input", {
        pass,
        frame,
        resizeFrame,
        aaFrame,
        ssaoFrame,
        resolution: [engine.getRenderWidth(true), engine.getRenderHeight(true)],
        aa: antialiasing.snapshot().effective,
        ssao: contactShading.enabled,
      });
    },
  );
  /** Apply (live) and save the F3 render-cost switches. Presentation only. */
  function applyRenderQuality(patch: Partial<RenderQuality>, defer = false) {
    const next = preferences.edit(patch, renderQuality, defer);
    const previous = renderQuality;
    renderQuality = normalizeRenderQuality(next);
    installQuality();
    surfaceMarks?.setQuality(markQualityOf(renderQuality));
    // Display cadence and budget changes do not change the shader target.
    if (
      previous.ssao === next.ssao &&
      previous.plastic === next.plastic &&
      previous.clearCoat === next.clearCoat &&
      previous.glow === next.glow &&
      previous.renderScale === next.renderScale
    ) {
      fastSnapshot?.invalidate();
      return;
    }
    transmissionLifecycle.invalidate();
    if (previous.ssao !== renderQuality.ssao) ssaoFrame = scene.getFrameId();
    contactShading.enabled = renderQuality.ssao;
    if (
      previous.plastic !== renderQuality.plastic ||
      previous.clearCoat !== renderQuality.clearCoat
    ) {
      setMoldedFinishEnabled(renderQuality.plastic);
      setMoldedClearCoat(renderQuality.clearCoat);
      refreshMoldedFinishes(scene);
      deckLight.refresh();
    }
    if (debugFeatures.snapshot().glow !== renderQuality.glow) {
      debugFeatures.toggle("glow");
      localGlow.sync();
    }
    if (previous.renderScale !== renderQuality.renderScale) {
      setResolution();
      resizePending = true;
    }
    fastSnapshot?.invalidate();
    flightActiveSet.invalidate();
    invalidateStaticMaterials(scene);
    antialiasing.resetHistory();
    worldPipelinePrewarm.invalidateTarget();
  }
  if (!renderQuality.glow) debugFeatures.toggle("glow");
  // A reconstructed scene starts with fresh history. Newly loaded geometry also
  // invalidates samples; this covers remote exteriors and async equipment.
  let temporalGeometryDirty = false;
  const temporalMeshObserver = scene.onNewMeshAddedObservable.add(() => {
    temporalGeometryDirty = true;
  });
  const temporalGeometryObserver = scene.onBeforeRenderObservable.add(() => {
    if (!temporalGeometryDirty) return;
    temporalGeometryDirty = false;
    antialiasing.resetHistory();
  });
  let temporalStateAt = performance.now();
  let temporalAppearance = "";
  let customizedCrew: typeof crew;
  const localLights = createLocalLightBudget();
  if (preferences.lights !== undefined)
    localLights.setLimit(preferences.lights, false);
  // Vessel installation replaces the pointer. Always resolve the current
  // deck, animated doors and crew, including after EVA and furnishing edits.
  function createVesselAim(meshes: AbstractMesh[]) {
    const aim = createCombatAim(
      scene,
      canvas,
      shipRoot,
      meshes,
      (mesh) =>
        mesh.metadata?.role !== "proxy" &&
        mesh.metadata?.role !== "effect" &&
        ((!!prefabView && mesh.isDescendantOf(vesselRoot)) ||
          (mesh.metadata?.role === "crew" &&
            isWorn(mesh) &&
            mesh.isDescendantOf(shipRoot) &&
            !mesh.isDescendantOf(avatar))),
    );
    for (const mesh of aim.meshes) includeLocalGlowMesh(mesh);
    let lastDamageRows: readonly DamageRow[] | undefined;
    let lastBrokenGlass: ReadonlySet<string> | undefined;
    const displayCursor = createDisplayCursor(shipRoot);
    const brokenGlassNow = () => {
      if (state.surfaceDamage !== lastDamageRows) {
        lastDamageRows = state.surfaceDamage;
        lastBrokenGlass = state.surfaceDamage
          ? brokenGlassIds(state.surfaceDamage)
          : undefined;
      }
      return lastBrokenGlass;
    };
    aim.setClip((origin, direction, range) => {
      const brokenGlass = brokenGlassNow();
      const structure =
        stationVessel?.beamClip(
          shipRoot,
          state.constructionDeckId,
          origin,
          direction,
          range,
          brokenGlass,
        ) ??
        prefabBeamClip?.(
          origin,
          direction,
          range,
          prefabView?.doors(),
          brokenGlass,
        );
      const limit = structure ?? range,
        body = remoteCrew?.beamClip(
          origin,
          direction,
          limit,
          state.constructionDeckId,
          stationVessel?.deckElevation(state.constructionDeckId),
        ),
        drone = arenaDrones.beamClip(origin, direction, limit),
        eye = stationVessel?.cameras.beamClip(origin, direction, limit);
      return body === undefined && drone === undefined && eye === undefined
        ? structure
        : Math.min(body ?? limit, drone ?? limit, eye ?? limit);
    });
    aim.setSurface((origin, direction) => {
      const built = stationVessel
          ? stationVessel.cursor(
              shipRoot,
              state.constructionDeckId,
              origin,
              direction,
              brokenGlassNow(),
            )
          : prefabBeamClip?.cursor(origin, direction),
        drone = stationVessel && arenaDrones.cursor(origin, direction)?.at,
        eye = stationVessel?.cameras.cursor(origin, direction),
        first = displayCursor(
          [origin, direction],
          Math.min(
            built ?? Infinity,
            drone ?? Infinity,
            eye && !eye.broken ? eye.at : Infinity,
          ),
          stationVessel?.floorOf(state.constructionDeckId ?? "") ??
            walkingElevation,
          state.pageScreens?.machines,
          brokenGlassNow(),
        );
      return first === Infinity ? undefined : first;
    });
    aim.setClear((origin, direction) =>
      stationVessel?.cursor(
        shipRoot,
        state.constructionDeckId,
        origin,
        direction,
        brokenGlassNow(),
        true,
      ),
    );
    return aim;
  }
  let combatAim = createVesselAim(imported.meshes);
  /** Last pointer position (client pixels) for the EVA facing. */
  let pointerClient: { x: number; y: number } | undefined;
  let prefabBeamClip = prefabBinding
    ? createPrefabBeamClip(shipRoot, prefabBinding, aboard)
    : undefined;
  if (crewOutfit && !assetFailure)
    remoteCrew = createRemoteCrew(scene, shipRoot, {
      onLoad: lightLoad,
      onMeshesChanged: () => refreshCrewPresentation(),
      onVisor: options.onVisor,
      onEffectMesh: (mesh) => includeLocalGlowMesh(mesh),
      // Shots of other bodies play the r001 weapon FX from visible_combat_actions.
      combatActions: !!heldItem,
      tracers: false,
    });
  if (crewOutfit && crew && !assetFailure) {
    const voxel = crew as Awaited<ReturnType<typeof createVoxelCrewVisual>>;
    ownEva = createEvaBodyPresentation(scene, voxel, {
      onMeshes: (meshes) => meshes.forEach((m) => includeLocalGlowMesh(m)),
    });
    evaCrew = createRemoteCrew(scene, shipRoot, {
      line: (id) => evaTethers.line(id),
      onMeshesChanged: () => refreshCrewPresentation(),
      onVisor: options.onVisor,
      onEffectMesh: (mesh) => includeLocalGlowMesh(mesh),
      onShot: (impact) => {
        if (impact.struck)
          for (const mesh of impactFlash.play(impact.x, impact.y, 1.3))
            includeLocalGlowMesh(mesh);
      },
    });
  }
  // r001 weapon effects for every accepted combat action on this deck (local and remote).
  const wallAhead: WallQuery = (...way) =>
    (stationVessel
      ? stationVessel.wall(state.constructionDeckId, ...way)
      : prefabBeamClip?.wall(...way)) ?? Infinity;
  const fxPlayer = heldItem
    ? createVoxelFxPlayer(scene, shipRoot, {
        onMesh: (mesh) => includeLocalGlowMesh(mesh),
        timeScale: presentationScale,
        onEvent: (event) => state.weaponAudio?.(event),
        wall: wallAhead,
        marksStay: marksOn,
      })
    : undefined;
  const tornMachines =
    fxPlayer &&
    createTornMachines(scene, shipRoot, fxPlayer.feel.kit, wallAhead);
  const feelSettings = weaponFeelSettings(scene);
  const viewKick = new Vector3();
  /** Puts the camera back that was drawn aside, once. */
  let kickBack: (() => void) | undefined;
  const fieldJolt = createFieldJolt();
  // The server stops a shot at a 0.3 m disc; allow for the body having moved since.
  const struckBody = (x: number, y: number, shooterId: string) => {
    const near = (c: { localX: number; localY: number }) =>
      Math.hypot(c.localX - x, c.localY - y) < 0.55;
    return shooterId !== state.selfCharacterId && near(state)
      ? { id: state.selfCharacterId, appearance: state.crewAppearance }
      : state.crewmates?.find((c) => c.id !== shooterId && near(c));
  };
  const combatFx = fxPlayer
    ? createCombatFx(
        scene,
        shipRoot,
        fxPlayer,
        (id) => {
          if (id === state.selfCharacterId && crew && "bundle" in crew)
            return {
              root: avatar,
              held: heldItem,
              shoot: () => crew?.shoot(),
              joints: "joints" in crew ? crew.joints : undefined,
              // A seated body keeps its seat: a clip would stand it up.
              play: (clip, lastsS) =>
                crew &&
                "play" in crew &&
                !(state.seated && clip === "stagger") &&
                crew.play(clip as never, lastsS),
              flinch: (way, strength) =>
                crew && "flinch" in crew && crew.flinch(way, strength),
            };
          const body = remoteCrew?.body(id);
          return body
            ? {
                root: body.crew.root,
                held: body.held,
                shoot: () => remoteCrew?.shoot(id),
                joints: body.crew.joints,
                play: (clip, lastsS) =>
                  !(
                    clip === "stagger" &&
                    state.crewmates?.find((mate) => mate.id === id)?.seated
                  ) && body.crew.play(clip as never, lastsS),
                flinch: (way, strength) => body.crew.flinch(way, strength),
              }
            : arenaDrones.body(id);
        },
        {
          bodyAt: (x, y, shooterId) => struckBody(x, y, shooterId)?.id,
          bodiesNear: (x, y, withinM) =>
            [
              { ...state, id: state.selfCharacterId },
              ...(state.crewmates ?? []),
            ]
              .filter((c) => Math.hypot(c.localX - x, c.localY - y) < withinM)
              .flatMap((c) => c.id ?? []),
          onBody: (x, y, shooterId) => {
            const hit = struckBody(x, y, shooterId);
            if (!hit) return arenaDrones.material(x, y);
            return isPlateArmor(hit.appearance?.equippedComponents?.chest)
              ? "armor"
              : "body";
          },
          surface: (from, end, height) =>
            stationVessel
              ? stationVessel.surface(
                  state.constructionDeckId,
                  from,
                  end,
                  height,
                )
              : prefabBeamClip?.surface(from, end, height),
        },
      )
    : undefined;
  const bodyFx: Parameters<typeof createMedkitFx>[2] = {
    bodyOf: (id) => {
      if (id === state.selfCharacterId)
        return crew && "bundle" in crew
          ? {
              root: avatar,
              // A seated body keeps its seat: a clip would stand it up.
              play: state.seated
                ? undefined
                : (clip, left, elapsed) => crew?.play(clip, left, elapsed),
              stop: (clip) => crew && "stop" in crew && crew.stop(clip),
            }
          : undefined;
      const body = remoteCrew?.body(id) ?? evaCrew?.body(id);
      const seated = state.crewmates?.find((mate) => mate.id === id)?.seated;
      return (
        body && {
          root: body.crew.root,
          play: seated
            ? undefined
            : (clip, left, elapsed) => body.crew.play(clip, left, elapsed),
          stop: (clip) => body.crew.stop(clip),
        }
      );
    },
    reducedMotion: () => !!state.reducedMotion,
    onMesh: (mesh) => includeLocalGlowMesh(mesh),
  };
  const medkitFx = createMedkitFx(scene, shipRoot, bodyFx);
  const skillGear = createSkillGear(scene, (meshes, name) => {
    if (crewOutfit) {
      toneCrewEmissive(meshes);
      moldedLightRig(scene).include(meshes);
    }
    if (name !== "air") {
      gearMeshes.push(...meshes);
      lightRoomActors();
    }
    for (const mesh of meshes) includeLocalGlowMesh(mesh);
  });
  const abilityFx = createAbilityFx(scene, shipRoot, {
    ...bodyFx,
    models: skillGear,
    loadKit: async () => {
      const kit = itemDefinitionOf({ definitionId: "medkit" });
      if (!kit) throw new Error("No medkit model");
      const { root } = await loadGroundItem(scene, kit);
      if (crewOutfit) {
        const meshes = root.getChildMeshes();
        toneCrewEmissive(meshes);
        moldedLightRig(scene).include(meshes);
      }
      return root;
    },
  });
  const placedGear = createPlacedGear(scene, shipRoot, {
    floorAt: (x, y) =>
      stationVessel?.groundAt(x, y, walkingElevation)?.(x, -y) ??
      walkingElevation,
    reducedMotion: () => !!state.reducedMotion,
    onMesh: (mesh) => includeLocalGlowMesh(mesh),
    nowMicros: () => Date.now() * 1000,
    models: skillGear,
  });
  const shipSkills = createShipSkillFx(scene, {
    shipOf: (id) =>
      id === state.mountShipId
        ? prefabBinding && !shipRoot.isDisposed()
          ? { root: shipRoot, ...prefabBinding }
          : undefined
        : remoteShips?.activationTarget(id),
    reducedMotion: () => !!state.reducedMotion,
    nowMicros: () => Date.now() * 1000,
  });
  const partMark = createPartMark(
    scene,
    (id) => remoteShips?.activationTarget(id),
    () => !!state.reducedMotion,
  );
  const faultGlow = createFaultGlow(
    scene,
    shipRoot,
    (id) => prefabPicker?.bounds(id),
    () => !!state.reducedMotion,
  );
  let state: SceneState = {
    heading: 0,
    x: 0,
    y: 0,
    localX: 0,
    localY: PILOT_LAYOUT.station.y,
    interior: false,
    inspect: false,
    grid: false,
  };
  /** The state as delivered, before rows of a closing room are held back. */
  let received = state;
  const flightMotion = createFlightMotion();
  const displayed: Pick<
    SceneState,
    "heading" | "x" | "y" | "localX" | "localY"
  > = {
    heading: 0,
    x: 0,
    y: 0,
    localX: 0,
    localY: PILOT_LAYOUT.station.y,
  };
  /** The ship, or the suit while outside: where the server sees from too. */
  const viewerPoint = () => {
    if (!state.eva) return displayed;
    const c = Math.cos(displayed.heading),
      s = Math.sin(displayed.heading),
      { localX, localY } = displayed;
    return {
      x: displayed.x + localX * c - localY * s,
      y: displayed.y + localX * s + localY * c,
    };
  };
  // The server casts from the body on a 2D plane. Deriving yaw from a moving
  // hand feeds animation back into input and can flip the body on near targets.
  let laserTarget: Vector3 | undefined;
  let lastPick:
    | {
        frame: number;
        pointer: typeof pointerClient;
        result: ReturnType<typeof combatAim.aim>;
      }
    | undefined;
  function pointerTarget() {
    if (focusedBodyId || (!state.interior && !state.eva) || !pointerClient)
      return;
    const frame = scene.getFrameId();
    if (lastPick?.frame === frame && lastPick.pointer === pointerClient)
      return lastPick.result;
    combatAim.pointer(pointerClient.x, pointerClient.y);
    const planeHeight =
      avatar.position.y +
      (state.eva && state.eva.phase !== "maglocked" ? 0.82 : 1.08);
    const result = combatAim.aim(displayed.localX, displayed.localY, {
      deckHeight: state.eva ? planeHeight : walkingElevation,
      origin: Vector3.TransformCoordinates(
        new Vector3(displayed.localX, planeHeight, -displayed.localY),
        shipRoot.computeWorldMatrix(true),
      ),
    });
    lastPick = { frame, pointer: pointerClient, result };
    return result;
  }
  /** The same for the weapon in hand. Empty hands aim at nothing, but a skill still goes to the pointer. */
  const weaponTarget = () =>
    (state.combat?.range ?? 60) > 0 ? pointerTarget() : undefined;
  const locomotion = createCrewLocomotion();
  const advanceDeckMotion = createDeckMotion();
  const walkPrediction = createWalkPrediction();
  const ownVault = createVaultRun();
  let walkCommand: WalkCommand | undefined;
  let walkAnswers = 0,
    walkSettled = true;
  let walkFrame:
    | {
        state: SceneState;
        source: typeof debugCollision;
        jumpDrive?: "medium" | "large";
        frame?: DeckCollisionFrame;
      }
    | undefined;
  /** Loose items travel with the lift they lie in. */
  const carried = (items: readonly GroundItem[]) =>
    stationVessel?.carry(items) ?? items;
  /** Accepted walking collision of the current deck, resolved once per update. */
  const acceptedWalkFrame = (seconds: number) => {
    if (stationVessel)
      return stationVessel.walkFrame(state, displayed, seconds);
    const jumpDriveTank = gatesNow?.driveTank;
    if (
      walkFrame?.state !== state ||
      walkFrame.source !== debugCollision ||
      walkFrame.jumpDrive !== jumpDriveTank
    ) {
      const collision = debugCollision.resolve({
        deckId: state.constructionDeckId,
        doors: state.constructionDoors,
        logicDoors: state.shipLogic?.doors,
        cargo: state.shipCargoContainers,
        lines: shipLines(state.factoryLines),
        jumpDrive: jumpDriveTank,
      });
      const frame = collision.exact ? collision.frames[0] : undefined;
      walkFrame = {
        state,
        source: debugCollision,
        jumpDrive: jumpDriveTank,
        // A burst window is climbed over.
        frame:
          frame && prefabBinding && state.surfaceDamage?.length
            ? withWindowSills(
                frame,
                burstWindows(
                  prefabBinding,
                  state.surfaceDamage,
                  state.mountShipId,
                  state.constructionDeckId,
                ),
              )
            : frame,
      };
    }
    return walkFrame.frame;
  };
  let initialized = false;
  const reviewDeck = sessionTemplate(canvas);
  const deckAspect = () =>
    canvas.clientWidth / Math.max(1, canvas.clientHeight);
  let initialDeckZoom = constructionFrame
    ? reviewDeck
      ? orbitalDeckFrame(constructionFrame.halfExtent, deckAspect()).overview
      : Math.max(3, Math.min(12, constructionFrame.halfExtent * 1.5))
    : 12;
  // The same for a ship that was there at once and for one that came later: a pilot looks ahead.
  const initialFlightZoom = Math.max(
    55,
    (constructionFrame?.halfExtent ?? 0) * 1.5,
  );
  const firstOrbit = () =>
    firstDeckOrbit(!!stationVessel, state.heading, state.berthHeading);
  let blend = 0,
    orbitOnStation = !!stationVessel,
    orbit = firstOrbit(),
    zoom = initialDeckZoom;
  /** Set on the way through a gangway, until the deck behind it is on screen. */
  let orbitCarried = false;
  /** Heading of the berth that the turn of the deck view was chosen for. */
  let orbitBerth: number | undefined;
  /** Turn of the view in EVA, from north up. */
  let evaTurn = 0;
  /** Set on the way in through a hatch, until the deck is on screen. */
  let evaTurnCarried = false;
  let flightZoom = initialFlightZoom;
  const hangarZoom = createHangarZoom();
  /** The hangar round the own ship under its shut hatch, and whether the ship was there from the start. */
  let shutHangar:
      { room: string; docks: StationDockingState; found: boolean } | undefined,
    onPad = false;
  // Each view keeps its own wheel setting across transitions.
  let evaZoom = EVA_FLIGHT_ZOOM;
  const playerCamera = createPlayerCameraMotion();
  const selectPlayerView = createPlayerViewSelector();
  let playerView: PlayerView = "flight";
  /** Overview centre of the last installed deck, kept while its model is gone. */
  let deckCentre = { x: 0, y: 0 };
  let originShipId: string | undefined;
  let focusedBodyId: string | undefined;
  /** Set while nobody is followed. The own body is not drawn then. */
  let freeCamera: FreeCamera | undefined;
  let bodyHidden = false;
  const observation = createObservationCamera();
  let resizePending = true;
  setResolution();
  // Resize clears WebGL's drawing buffer. Keep that clear in the render frame
  // that immediately redraws the scene and HUD, never in ResizeObserver's turn.
  const resize = () => {
    resizePending = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  let drag:
    | { id: number; x: number; y: number; moved: boolean; turns: boolean }
    | undefined;
  const turningPointer = createTurningPointer(canvas);
  const viewTurns = () => state.interior || !!state.eva || !!focusedBodyId;
  const turnView = (dx: number, dy: number) => {
    if (focusedBodyId) observation.drag(dx, dy);
    else if (state.eva) evaTurn = dragOrbit(evaTurn, dx);
    else orbit = dragOrbit(orbit, dx);
  };
  const down = (e: PointerEvent) => {
    if (
      (!viewTurns() && (!prefabPicker || !vesselPresented)) ||
      e.button !== 2 ||
      options.blocksCameraInput?.()
    )
      return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      turns: viewTurns(),
    };
    if (drag.turns) turningPointer.press();
    canvas.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5)
      return;
    if (!viewTurns()) {
      drag.moved = true;
      return;
    }
    turningPointer.hide();
    turnView(e.clientX - drag.x, e.clientY - drag.y);
    drag = { ...drag, x: e.clientX, y: e.clientY, moved: true };
  };
  const up = (event?: Event) => {
    if (!drag || (event && "pointerId" in event && event.pointerId !== drag.id))
      return;
    const held = drag;
    drag = undefined;
    turningPointer.show();
    if (canvas.hasPointerCapture(held.id))
      canvas.releasePointerCapture(held.id);
    if (
      event?.type !== "pointerup" ||
      held.moved ||
      !!state.eva ||
      focusedBodyId ||
      !vesselPresented
    )
      return;
    const e = event as PointerEvent;
    if (
      e.button !== 2 ||
      Math.hypot(e.clientX - held.x, e.clientY - held.y) >= 5
    )
      return;
    const id = objects.pick(e);
    if (!id) return;
    const rect = canvas.getBoundingClientRect();
    options.onObjectSelected?.(id, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };
  const zoomView = (deltaY: number) => {
    // Follow the view on screen, which can outlast the accepted deck state.
    if (playerView === "eva") {
      evaZoom = flightWheelZoom(evaZoom, deltaY, true);
      return;
    }
    if (playerView === "flight") {
      flightZoom = hangarZoom.wheel(flightZoom, (from) =>
        flightWheelZoom(from, deltaY, !!constructionFrame),
      );
      return;
    }
    zoom = Math.max(
      constructionFrame ? 2 : 5,
      Math.min(
        18,
        zoom * Math.exp(Math.max(-300, Math.min(300, deltaY)) * 0.001),
      ),
    );
  };
  const wheel = (e: WheelEvent) => {
    if (options.blocksCameraInput?.()) return;
    e.preventDefault();
    if (focusedBodyId)
      observation.wheel(
        e.deltaY *
          (e.deltaMode === 1
            ? 20
            : e.deltaMode === 2
              ? canvas.clientHeight
              : 1),
      );
    else zoomView(e.deltaY);
  };
  const context = (e: MouseEvent) => {
    if (state.interior || focusedBodyId || vesselPresented) e.preventDefault();
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("lostpointercapture", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("contextmenu", context);
  window.addEventListener("blur", up);
  // Other players' ships: exterior only, dynamic LOD, one shared prototype per published hull
  // (wiki `Architecture/Visibility and Interest Management`). Loads in the background; a ship
  // whose hull is still loading is drawn as a marker, never hidden.
  const visibleBodies = (nowMs: number) =>
    (state.practice ? undefined : options.sharedWorld?.bodies(nowMs)) ??
    state.bodies ??
    [];
  const debugVisibilityRevision = createDebugVisibilityRevision();
  const drawMeshCandidates = createDrawMeshCandidates(
    scene,
    options.undrawnMeshWorkEnabled,
  );
  const staticMaterials = createStaticMaterialFreeze(scene);
  const opaqueDrawOrder = installOpaqueDrawOrder(scene);
  const flightActiveSet = createFlightActiveSet(scene);
  const fastSnapshot = engine.isWebGPU ? createFastSnapshot(scene) : undefined;
  // Capture the installed deck floor once. The actor can subsequently
  // change support during stairs and EVA without moving cargo with them.
  const mountCargo = () =>
    options.construction
      ? createShipCargo(
          scene,
          vesselRoot,
          {
            shipId: options.construction.instanceId,
            deckId: options.construction.deckId,
            floor: walkingElevation,
            doc: prefabBinding?.doc,
          },
          {
            crane: (pose, dt) => prefabView?.holdCrane?.(pose, dt),
            loaded: lighting.addActor,
            previewMoved: () => antialiasing.resetHistory(),
            changed() {
              invalidateStaticMaterials(scene);
              fastSnapshot?.invalidate();
              flightActiveSet.invalidate();
              antialiasing.resetHistory();
            },
          },
        )
      : undefined;
  let shipCargo = mountCargo();
  const mountRacks = () => {
    if (!options.construction || !prefabBinding) return undefined;
    const deck = {
        shipId: options.construction.instanceId,
        deckId: options.construction.deckId,
        floor: walkingElevation,
        doc: prefabBinding.doc,
        catalog: prefabBinding.catalog,
      },
      hooks = {
        loaded: lighting.addActor,
        changed() {
          invalidateStaticMaterials(scene);
          fastSnapshot?.invalidate();
          flightActiveSet.invalidate();
          antialiasing.resetHistory();
        },
      },
      racks = createShipRacks(scene, vesselRoot, deck, hooks),
      cupboards = createShipCupboards(scene, vesselRoot, deck, hooks);
    return {
      update(...now: Parameters<typeof racks.update>) {
        racks.update(...now);
        cupboards.update(now[2] && now[1] === deck.deckId);
      },
      dispose() {
        racks.dispose();
        cupboards.dispose();
      },
    };
  };
  let shipRacks = mountRacks();
  const magazineStock = createMagazineStock();
  const mountCabinLife = () =>
    options.construction && prefabBinding
      ? createCabinLife(scene, vesselRoot, {
          shipId: options.construction.instanceId,
          floor: walkingElevation,
          doc: prefabBinding.doc,
          catalog: prefabBinding.catalog,
        })
      : undefined;
  let cabinLife = mountCabinLife();
  /** What burns on the deck the player stands on. */
  const fireRows = () => {
    const rows = options.sharedWorld?.fireScene?.(),
      here = options.station?.id ?? options.construction?.instanceId;
    return rows?.filter(
      (row) =>
        (row.stationId || row.shipId) === here &&
        (!row.deckId || row.deckId === state.constructionDeckId),
    );
  };
  const selfId = () => state.selfCharacterId ?? "self";
  const sprays = (characterId: string) =>
    !!fireRows()?.some(
      (row) => row.kind === "spray" && row.characterId === characterId,
    );
  /** The end of the horn in somebody's hands. */
  const hornOf = (characterId: string) =>
    (characterId === selfId()
      ? heldItem?.muzzle()
      : remoteCrew?.muzzleOf(characterId)
    )?.position;
  const roomFire = createRoomFire(
    scene,
    // Not the vessel itself: that one is another after boarding.
    shipRoot,
    () => walkingElevation,
    () => {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    },
  );
  /** The own character and the crewmates in sight. Ship metres. */
  const bodiesOnDeck = () => [
    ...(state.eva ? [] : [{ x: displayed.localX, y: displayed.localY }]),
    ...(state.crewmates ?? []).map((c) => ({ x: c.localX, y: c.localY })),
  ];
  const arrivals = createRosterArrivals();
  const arrivingBody = () => ({
    root: avatar,
    marker,
    seated: state.seated,
    seatContact: state.seatContact,
    crouched: state.crouched,
  });
  /** The hits that the server keeps, on the place the player is in and on the hulls in sight. */
  const REMOTE_MARK_SHIP_DIST_M = 160,
    REMOTE_MARK_CAM_DIST_M = 260;
  const ensureShowDamage = () => {
    if (showDamage) return showDamage;
    const marks = ensureSurfaceMarks();
    showDamage = createDamageOnScene(marks, {
      onPane: (moment) => state.paneAudio?.(moment),
      serverMs: () => state.serverNowMs?.() ?? Date.now(),
      floorOf: (deckId) =>
        stationVessel ? stationVessel.floorOf(deckId) : walkingElevation,
      screens: (hurts) => showScreenHurts(scene, hurts),
      paneOf(deckId, on, id) {
        const pane = stationVessel
          ? stationVessel.paneOf(deckId, id)
          : prefabBinding &&
            (shipPaneOf(prefabBinding, on, id, shipRoot, deckId) ??
              shipGlassOf(prefabBinding, on, id, deckId));
        if (pane || !id.startsWith("screen:")) return pane;
        // The hatch of a machine is in no plan.
        const machine = state.pageScreens?.machines?.find(
          (screen) => id === `screen:${screen.id}`,
        );
        return (
          machine &&
          screenPane(machine, {
            on,
            floor: stationVessel?.floorOf(deckId) ?? walkingElevation,
          })
        );
      },
      surface: (deckId, ...hit) =>
        stationVessel
          ? stationVessel.surface(deckId, ...hit)
          : prefabBeamClip?.surface(...hit),
      nodeOf: (id, inside) => {
        if (inside || id === state.mountShipId) return shipRoot;
        const root = remoteShips?.rootOf(id);
        if (!root) return undefined;
        const pos = root.getAbsolutePosition();
        return Vector3.Distance(pos, shipRoot.getAbsolutePosition()) <=
          REMOTE_MARK_SHIP_DIST_M ||
          Vector3.Distance(pos, camera.globalPosition) <= REMOTE_MARK_CAM_DIST_M
          ? root
          : undefined;
      },
      paneNodeOf: (id, inside) =>
        inside
          ? stationVessel
            ? shipRoot
            : vesselRoot
          : id === state.mountShipId
            ? shipRoot
            : remoteShips?.activationTarget(id)?.root,
    });
    return showDamage;
  };
  let marksShown: SceneState["surfaceMarks"],
    panesShown: SceneState["breakingPanes"];
  let firstFrame = true;
  const pipelineHistory = visiblePipelines(scene, () =>
    firstFrame || options.isPresentationSuspended?.() || scene.isDisposed
      ? undefined
      : jumpNow()
        ? "jump"
        : state.seated && playerView === "flight"
          ? "helm"
          : playerView,
  );
  /** Upper bound (ms) to spend under the loading cover on likely-next views after first-view pipelines finish. */
  const NEXT_VIEW_COVER_MS = 2500;
  /** Parallel entry hook for nearby station exterior assembly under the cover. */
  const stationsReadyForEntry = stationExteriors.readyForEntry;
  let stationsEntryReady = true;
  const viewReadyForEntry = () => {
    const vesselRequested =
      !!(options.construction || options.station) && !state.eva;
    return (
      !state.awaitingInterior &&
      (!vesselRequested || vesselPresented) &&
      (stationVessel?.station.settled() ?? true)
    );
  };
  const nextViewPendingCount = () =>
    worldPipelinePrewarm.pendingForTag("ship-bank").total +
    worldPipelinePrewarm.pendingForTag("eva").total +
    worldPipelinePrewarm.pendingForTag("planet-arrival").total +
    worldPipelinePrewarm.pendingForTag("scene").total +
    (prepareEva && state.interior ? 1 : 0);
  const entryGate = createEntryGate({
    scene,
    unready: () => {
      const parts = unreadyParts(scene);
      if (!viewReadyForEntry()) {
        parts.push(options.station ? "station" : "vessel");
      }
      if (crewOutfit?.pending) parts.push("crew");
      if (!stationsEntryReady) {
        parts.push("station exterior");
      }
      if (
        !worldPipelinePrewarm.supported ||
        !worldPipelinePrewarm.snapshot().prewarmEnabled
      ) {
        const enteredAt = entryGate.enteredAt();
        if (
          prepareEva &&
          state.interior &&
          (enteredAt === undefined ||
            performance.now() - enteredAt < NEXT_VIEW_COVER_MS)
        ) {
          parts.push("suit");
        }
        return [...new Set(parts)];
      }
      const first = worldPipelinePrewarm.pendingForTag("first-view");
      if (first.total > 0) return [...new Set([...parts, ...first.names])];
      const pendingAA = antialiasing.snapshot().pending;
      const targetReady = resolveScenePassTarget(scene).ready;
      const targetRev = worldPipelinePrewarm.targetRevision();
      if (!entryGate.latch.isReady(targetRev, pendingAA, targetReady))
        return [...new Set([...parts, "pipelines"])];
      if (
        entryGate.latch.waitingForNextView(
          performance.now(),
          targetRev,
          pendingAA,
          targetReady,
          nextViewPendingCount(),
          NEXT_VIEW_COVER_MS,
        )
      ) {
        if (prepareEva && state.interior) parts.push("suit");
        return [...new Set([...parts, "next-view pipelines"])];
      }
      return [...new Set(parts)];
    },
    extraReady: (nowMs) => {
      if (!viewReadyForEntry()) return false;
      if (crewOutfit?.pending) return false;
      if (!stationsEntryReady) return false;
      if (
        !worldPipelinePrewarm.supported ||
        !worldPipelinePrewarm.snapshot().prewarmEnabled
      ) {
        const enteredAt = entryGate.enteredAt();
        if (
          prepareEva &&
          state.interior &&
          (enteredAt === undefined || nowMs - enteredAt < NEXT_VIEW_COVER_MS)
        ) {
          return false;
        }
        return true;
      }
      return entryGate.latch.canOpen({
        nowMs,
        pendingAA: antialiasing.snapshot().pending,
        targetReady: resolveScenePassTarget(scene).ready,
        targetRevision: worldPipelinePrewarm.targetRevision(),
        firstViewPending:
          worldPipelinePrewarm.pendingForTag("first-view").total,
        nextViewPending: nextViewPendingCount(),
        nextViewBudgetMs: NEXT_VIEW_COVER_MS,
      });
    },
  });
  const readFirstFrameInterface = () => {
    const read = interfaceWork.get(scene);
    if (!read) return undefined;
    const metrics = read();
    return {
      fullTextureUploads:
        metrics.fullTextureUploads ?? metrics.textureUploads ?? 0,
      idlePaintChecks: metrics.idlePaintChecks ?? 0,
    };
  };
  const firstFrameDrain = createFirstFrameDrain({
    engine: engine as unknown as FirstFrameDrainEngine,
    readInterface: readFirstFrameInterface,
    isHidden: () => typeof document !== "undefined" && document.hidden,
  });
  shaderBudget(scene).cover(true);
  const rearmFirstViewGate = () => {
    firstFrame = true;
    firstFrameDrain.reset();
    shaderBudget(scene).cover(true);
    shownDeck = undefined;
    stationsEntryReady = false;
    entryGate.rearm();
    presentationFrames.reset();
    worldPipelinePrewarm.rearmFirstFrame();
    stationGate = createStationGate();
    lastPipelineTargetRevision = -1;
    evaPrewarmDirty = true;
  };
  const waitingForFiles = pausePartialDraws();
  /** The same for the rooms of a station, which the loading screen waits for. */
  const createStationGate = () =>
    createFirstFrameGate(
      { isReady: () => renderRootReady(vesselRoot) },
      undefined,
      () => [
        ...new Set(
          renderRootMeshes(vesselRoot)
            .filter((mesh) => !mesh.isReady(true))
            .map(({ name }) => name),
        ),
      ],
    );
  let stationGate = createStationGate();
  /** The picture that fades now was taken at a lock between a station and space. */
  let throughLock = false,
    throughBay = false;
  function atCurtain(s: SceneState) {
    const plan = stationVessel?.station.station.plan,
      deck =
        s.constructionDeckId && readStationDeckId(s.constructionDeckId)?.deck;
    return (
      !!plan &&
      typeof deck === "number" &&
      !!cargoExit(plan, { deck, x: s.localX, y: s.localY })
    );
  }
  /** The place the player has just left, until the new one can be drawn. */
  const lastPicture = createLastPicture(scene, {
    onDraw() {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      antialiasing.resetHistory();
    },
  });
  /** The new place has been drawn at least once with its own camera. */
  let arrived = true;
  /** Seconds left for the news that the player is aboard. */
  let leaving = 0;
  // The ships outside go a moment before that news. Theirs belongs in the picture.
  leavingStation = () => {
    if (!firstFrame && stationVessel && vesselPresented && lastPicture.take())
      leaving = LEAVING_S;
  };
  /** Somebody was taken to rooms of this station that are not built, for example
   * to wake up in its medical room. */
  const isElsewhere = (next: SceneState) => {
    if (
      !stationVessel ||
      !!next.overview ||
      !next.interior ||
      !next.constructionDeckId ||
      next.mountShipId !== state.mountShipId ||
      Math.hypot(next.localX - state.localX, next.localY - state.localY) <
        RELOCATED_M
    )
      return false;
    const { station, rooms } = stationVessel.station,
      deck = readStationDeckId(next.constructionDeckId)?.deck,
      room =
        deck === undefined
          ? undefined
          : station.roomAt(deck, next.localX, next.localY);
    return !!room && !rooms.node(room.id);
  };
  const presentationFrames = createPresentationFrameGate(
    options.isPresentationSuspended,
  );
  /** Aboard a ship this player does not own: leave out every room the server does not show. */
  const updateInteriorScope = () => {
    const construction = options.construction;
    if (scopedView !== prefabView) {
      interiorScope?.dispose();
      interiorScope = undefined;
      scopedView = undefined;
    }
    if (!interiorScope && scopedView) return;
    if (!interiorScope) {
      const view = prefabView;
      if (!view || !construction || !state.interiorScope || !state.interior)
        return;
      scopedView = view;
      const origin = prefabBinding && prefabOrigin(prefabBinding.doc);
      interiorScope = createInteriorScope(scene, {
        root: vesselRoot,
        instanceId: construction.instanceId,
        deckId: construction.deckId,
        documentJson: construction.documentJson,
        prefab: prefabBinding?.doc,
        onCover: (mesh) => view.setRoomCover?.(mesh),
        glowMasks: () => view.glowMasks?.() ?? [],
        holdGlowMasks: (on) => view.holdGlowMasks?.(on),
        setFittings: (shown) => view.setFittings?.(shown),
        cratePosition: (id) => {
          const row = state.shipCargoContainers?.find((r) => r.id === id);
          return (
            row && origin && [origin[1] - row.y - 0.5, row.x + 0.5 - origin[0]]
          );
        },
      });
      if (!interiorScope) return;
    }
    const roomsBefore = interiorScope.revision;
    if (
      !interiorScope.frame({
        scope: state.interiorScope,
        interior: state.interior,
        x: displayed.localX,
        y: displayed.localY,
        // Real elapsed time, like the door leaves, so both finish together on a slow machine.
        dt: Math.min(engine.getDeltaTime() / 1000, 1),
        reducedMotion: state.reducedMotion,
      })
    )
      return;
    fastSnapshot?.invalidate();
    flightActiveSet.invalidate();
    if (interiorScope.revision === roomsBefore) return;
    antialiasing.resetHistory();
    // Rows held back for a closing room end with it.
    state = { ...received, ...interiorScope.rows(received) };
    remoteCrew?.sync(state.crewmates ?? [], {
      x: state.localX,
      y: state.localY,
    });
    prefabPicker?.refreshSelection();
  };
  const renderWorldFrame = () => {
    // A failed initial load stays covered by Retry/Sign out. Do not keep
    // submitting the hidden scene while the user recovers from that failure.
    if (assetFailure) return;
    const frameStarted = performance.now();
    if (
      firstFrame &&
      initialStateApplied &&
      slowLinks?.(frameStarted) &&
      waitingForFiles(
        frameStarted,
        !!crewOutfit?.pending || scene.getWaitingItemsCount() > 0,
      )
    )
      return;
    const resized = resizePending;
    if (resized) {
      resizePending = false;
      resizeFrame = scene.getFrameId();
      setResolution();
      resolution.resize();
    }
    // While a new deck builds the captured picture is the entire background.
    // Once installed, keep stepping the room and shader readiness checks below.
    if (!firstFrame && state.awaitingInterior && lastPicture.active) {
      lastPicture.frame(
        false,
        engine.getDeltaTime() / 1000,
        state.reducedMotion,
      );
      if (lastPicture.draw(frameStarted, resized)) return;
    }
    const step = updateWork.get(scene)?.begin(frameStarted);
    const stageVessel =
      !vesselPresented &&
      !state.awaitingInterior &&
      !state.eva &&
      !!(options.construction || stationVessel) &&
      (!options.construction ||
        state.constructionDeckId === options.construction.deckId);
    // Let existing visibility and light budgets prepare the real final layout.
    // No await or draw occurs while staging is enabled. A not-ready candidate
    // is hidden again before scene.render, with its public exterior retained.
    if (!vesselPresented) vesselRoot.setEnabled(stageVessel);
    const cameraInterior = state.interior && vesselPresented;
    const seenAs = arrived ? undefined : arrivalView(state, vesselPresented);
    if (seenAs) {
      // The roof and walls do not open or close once more behind the last picture.
      arrived = true;
      blend = seenAs === "inside" ? 1 : 0;
    }
    tendAhead();
    // Reconcile overrides only when normal visibility/power intent changes.
    // Re-enabling every hidden fixture each frame defeats the performance probe.
    debugFeatures.beforeFrame(
      debugVisibilityRevision(
        cabinIsVisible(
          state.interior && (vesselPresented || stageVessel),
          blend,
          !!focusedBodyId,
        ),
        state.objectLights,
      ),
    );
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.1),
      motion = 1 - Math.exp(-dt * 18),
      transition = state.reducedMotion ? 1 : 1 - Math.exp(-dt * 6);
    const meter = frameWork.get(scene),
      mark = meter && jumpWork.get(scene);
    step?.("updatePreparationMs");
    const motionStart = meter ? performance.now() : 0;
    // All ship, actor and camera transforms share this render-only time line.
    if (
      !flightMotion.sample(
        displayed,
        frameStarted,
        remoteShips?.nearbyReserveMs,
      )
    ) {
      displayed.heading +=
        angleDelta(displayed.heading, state.heading) * motion;
      displayed.x += (state.x - displayed.x) * motion;
      displayed.y += (state.y - displayed.y) * motion;
    }
    const freePose = freeCamera?.(dt);
    if (freePose && state.interior) {
      // Rooms open where the camera looks, as they do round a body.
      const [localX, localY] = freeCameraOnDeck(displayed, freePose);
      Object.assign(displayed, { localX, localY });
      state = { ...state, localX, localY };
    }
    const beforeX = displayed.localX,
      beforeY = displayed.localY;
    const onFoot =
      state.interior &&
      !state.eva &&
      !state.awaitingInterior &&
      !state.seated &&
      !state.dead;
    // A slow frame still covers the walking time it took.
    const walkSeconds = Math.min(engine.getDeltaTime() / 1000, 1);
    step?.("updateMotionMs");
    stationVessel?.begin(state, displayed, walkSeconds, step);
    step?.("updateStationAudioMs");
    const deckFrame =
      onFoot && vesselPresented && state.walkSpeeds
        ? acceptedWalkFrame(walkSeconds)
        : undefined;
    let predictedWalk = false;
    if (onFoot) ownVault.accept(state.vault, { x: beforeX, y: beforeY });
    else ownVault.cancel();
    const over = onFoot ? ownVault.frame(walkSeconds) : undefined;
    if (over) {
      displayed.localX = over.place.x;
      displayed.localY = over.place.y;
      walkPrediction.reset();
      // Nor may the steps from before it be played after it.
      const { constructionDeckId, selfCharacterId } = state;
      advanceDeckMotion(
        displayed,
        { ...displayed, constructionDeckId, selfCharacterId },
        dt,
        false,
      );
    } else if (deckFrame)
      predictedWalk = walkPrediction.advance(displayed, {
        place:
          stationVessel?.walkPlace(state) ??
          `${state.selfCharacterId}/${state.mountShipId}/${state.constructionDeckId}`,
        accepted: { x: state.localX, y: state.localY },
        answers: walkAnswers,
        settled: walkSettled,
        command:
          walkCommand &&
          loadedWalk(
            state.crouched ? crouchedWalk(walkCommand) : walkCommand,
            state.load?.pace ?? 1,
          ),
        speedMps:
          walkCommand?.sprint && !state.crouched
            ? state.walkSpeeds!.sprint
            : state.walkSpeeds!.walk,
        frame: deckFrame,
        seconds: walkSeconds,
      });
    else walkPrediction.reset();
    if (!predictedWalk && !over)
      advanceDeckMotion(displayed, state, dt, onFoot);
    const interpolationMs = meter ? performance.now() - motionStart : 0;
    const sprinting =
      predictedWalk && walkCommand
        ? walkCommand.sprint && !state.crouched
        : !!state.sprinting;
    // The warm-up view of space stays behind the roster. Start on the
    // occupied deck with its roof already open, even on a slow first draw.
    const firstDeck = cameraInterior && !shownDeck;
    if (firstDeck) blend = 1;
    else blend += ((cameraInterior ? 1 : 0) - blend) * transition;
    // Count quiet time from the end of the camera movement. On a slow
    // renderer the whole grace period can pass while crossing the hull.
    if (resumePlanetShaders) {
      if (Math.abs((cameraInterior ? 1 : 0) - blend) >= 0.001)
        resumePlanetShaders = frameStarted + QUIET_MS;
      else if (frameStarted >= resumePlanetShaders) resumePlanetShaders = 0;
    }
    // Even an identical Babylon vector write dirties the entire ship hierarchy.
    const turning = shipRoot.rotation.y !== displayed.heading;
    if (turning) shipRoot.rotation.y = displayed.heading;
    gatesNow = state.practice ? undefined : options.sharedWorld?.gates?.();
    // At a nearby gate let the sky claim the shared budget before spare ship
    // finishes and before the environment may need its first visible draw.
    const prepareGate = jumpAhead();
    // A late ship exterior can be the very next view from the deck. Other
    // planet variants wait their turn. Keep the arrival path on the same
    // one-program budget, with priority before the crossing.
    planetNext =
      engine.isWebGPU ||
      firstFrame ||
      !!jumpNow() ||
      state.transitSpeed !== undefined ||
      !!gatesNow?.beyond?.committed ||
      (prepareGate && !state.interior);
    if (prepareGate)
      jumpPreparation.step(
        true,
        antialiasing.snapshot().effective.mode === "off",
      );
    const stretched = jumpStretches.own(
      shipRoot,
      state.reducedMotion ? [] : gatesNow?.waves,
      displayed,
      frameStarted / 1000,
    );
    if (
      (options.construction || stationVessel) &&
      state.constructionDeckId &&
      Number.isFinite(state.constructionSupportElevation)
    )
      walkingElevation =
        stationVessel?.standing(displayed) ??
        state.constructionSupportElevation!;
    if (stationVessel)
      walkingElevation += stairsM(displayed.localX, displayed.localY);
    const ladder =
      onFoot && !over && !state.scriptedScene?.()
        ? stationVessel?.ladderAt(
            displayed.localX,
            displayed.localY,
            walkingElevation,
          )
        : undefined;
    // Who floats outside is above the deck that places aboard are measured from.
    const workShown = shownWork(
      state.work,
      state.eva ? state.eva.elevation - EVA.floatElevationM : walkingElevation,
      shipRoot,
    );
    const outsideHold =
        state.eva &&
        ((state.selfCharacterId
          ? evaTethers.line(state.selfCharacterId)
          : undefined) ??
          hullHold(state.eva, shipRoot)),
      eva = state.eva
        ? poseOutside(state.eva, avatar.position, shipRoot, {
            hold: outsideHold ?? undefined,
            work: workShown,
            aims: !!state.combat?.active || !!state.dead,
          })
        : undefined;
    const awaitingView =
      !!state.awaitingInterior ||
      (!vesselPresented && !!(options.construction || options.station));
    const selectedView = selectPlayerView({
      eva: !!eva,
      deck: cameraInterior,
      awaiting: awaitingView,
      vesselPresented,
    });
    // A hatch must not turn the picture: hand the angle over with the body.
    if (selectedView.view !== playerView) {
      if (selectedView.view === "eva" && playerView === "deck")
        evaTurn = evaTurnFromDeck(displayed.heading, orbit);
      if (playerView === "eva") evaTurnCarried = true;
      if (selectedView.view === "deck" && evaTurnCarried) {
        orbit = deckOrbitFromEva(displayed.heading, evaTurn);
        evaTurnCarried = false;
      }
    }
    playerView = selectedView.view;
    const evaCamera = playerView === "eva";
    if (eva) walkingElevation = eva.elevation - (ownEva?.lift ?? 0);
    const dx = displayed.localX - beforeX,
      dy = displayed.localY - beforeY;
    const travelled = Math.hypot(dx, dy);
    const gaitSeconds = predictedWalk ? walkSeconds : dt;
    // Off a seat the body is put on the floor beside it: that is no step.
    seatedAgoS = state.seated ? 0 : seatedAgoS + dt;
    const gait = locomotion(
      gaitSeconds > 0 ? travelled / gaitSeconds : 0,
      dt,
      sprinting,
      !!(
        state.seated ||
        state.dead ||
        eva ||
        over ||
        (!predictedWalk && travelled > 2) ||
        (seatedAgoS < 0.2 && travelled > 0.3)
      ),
    );
    const walking = eva
      ? eva.phase === "maglocked" && eva.walking
      : !state.seated && gait.moving && !ladder;
    const movementHeading =
      walking && travelled > 0.00001 ? Math.atan2(dx, dy) : undefined;
    const desiredYaw = -posePlacementHeading({
      currentHeading: -avatar.rotation.y,
      travelHeading: walkPrediction.steppingBack()
        ? undefined
        : movementHeading,
      bound: false,
      active: !!state.combat?.active,
      sprinting,
    });
    const aiming = state.combat?.active && !state.seated && !over;
    const cursor = aiming ? weaponTarget() : undefined;
    laserTarget = cursor?.target;
    // Travel and cursor must never compete for the same root in one frame.
    // Only the visual body eases. Input still uses the current pointer ray.
    if (state.seated) avatar.rotation.y = state.seatFacing ?? 0;
    else if (over)
      avatar.rotation.y +=
        angleDelta(avatar.rotation.y, over.yaw) * -Math.expm1(-dt * 22);
    else if (aiming) {
      const heading = cursor
        ? cursor.distance >= 0.1
          ? -cursor.angle
          : undefined
        : !pointerClient && state.combat
          ? -state.combat.angle
          : undefined;
      avatar.rotation.y = crewCursorYaw(
        avatar.rotation.y,
        heading,
        dt,
        state.reducedMotion,
      );
    } else if (eva) {
      const missing = angleDelta(avatar.rotation.y, eva.localHeading);
      avatar.rotation.y += state.reducedMotion
        ? missing
        : turnOutside(missing, dt);
    } else {
      const facing = ladder
        ? ladder.yaw
        : walking || state.reducedMotion
          ? undefined
          : workFacing(state.work, {
              x: displayed.localX,
              y: displayed.localY,
            });
      avatar.rotation.y +=
        angleDelta(avatar.rotation.y, facing ?? desiredYaw) *
        (state.reducedMotion ? 1 : -Math.expm1(-dt * 22));
    }
    step?.("updateWalkMs");
    let cabinVisible = cabinIsVisible(cameraInterior, blend, !!focusedBodyId);
    const preparedCabin = cabinIsVisible(
      state.interior && (vesselPresented || stageVessel),
      blend,
      !!focusedBodyId,
    );
    updateConstructionDoors?.(state.constructionDoors ?? []);
    // Switch authored view banks before cabinLighting so disabled deck-only
    // meshes keep their COVERED mask and non-clearcoat shaders warm.
    prefabView?.setInterior(state.interior);
    if (
      surfaceMarks &&
      (!!state.interior !== lastMarkInterior ||
        prefabView !== lastMarkPrefabView)
    ) {
      lastMarkInterior = !!state.interior;
      lastMarkPrefabView = prefabView;
      surfaceMarks.pieces.onViewChanged();
      surfaceMarks.pieces.refreshNode(shipRoot);
      fastSnapshot?.invalidate();
    }
    cabinVisibility.update(preparedCabin, state.objectLights ?? []);
    deckLight.update(preparedCabin && !state.eva);
    shipCargo?.update(
      state.shipCargoContainers,
      state.constructionDeckId,
      preparedCabin,
      state.tractor?.incoming,
    );
    shipRacks?.update(state.rackSlots, state.constructionDeckId, preparedCabin);
    if (
      magazineStock.update(
        prefabView,
        () => vesselRoot.getChildMeshes(),
        state.rackSlots,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    const groundRoomVisible = stationVessel
      ? (row: GroundItem) => {
          const deck = state.constructionDeckId
            ? readStationDeckId(state.constructionDeckId)?.deck
            : undefined;
          if (deck === undefined) return false;
          const room = stationVessel!.station.station.roomAt(
            deck,
            row.localX,
            row.localY,
          )?.id;
          return !!room && stationVessel!.station.rooms.visible.has(room);
        }
      : undefined;
    groundItems.update(
      carried(state.groundItems ?? []),
      cabinVisible,
      groundRoomVisible,
    );
    step?.("updateCabinMs");
    // The own body outside the ship is drawn in the (top-down) space view too.
    if (eva || evaCamera)
      avatar.setEnabled(debugFeatures.snapshot().characters);
    else if (evaShown && !cabinVisible) avatar.setEnabled(false);
    evaShown = !!eva;
    if (freePose || bodyHidden) avatar.setEnabled(!freePose && cabinVisible);
    bodyHidden = !!freePose;
    ownEva?.update(eva, dt, {
      reducedMotion: state.reducedMotion,
      dead: state.dead,
    });
    const activeScripted = stationVessel ? state.scriptedScene?.() : undefined;
    const seat = state.seated ? state.seatContact : undefined,
      seatUse = seat?.use;
    if ((cabinVisible || eva) && debugFeatures.snapshot().characters)
      crew?.update({
        eva,
        moving: activeScripted?.playerActor
          ? Boolean(activeScripted.playerActor.moving)
          : walking,
        // An equipped weapon still appears in the outfit even on the backpack.
        weaponPose: heldItem?.phase === "stowed" ? "none" : undefined,
        holdPose: state.combat?.presentation,
        secondaryHandOccupied: state.combat?.secondaryHandOccupied,
        aimPoint: cursor?.target,
        speed: activeScripted?.playerActor
          ? activeScripted.playerActor.moving
            ? 1.4
            : 0
          : eva
            ? undefined
            : gait.speed,
        travelYaw: activeScripted?.playerActor
          ? 0
          : movementHeading === undefined
            ? undefined
            : movementHeading + avatar.rotation.y,
        combat: !over && ((state.combat?.active ?? false) || sprays(selfId())),
        crouching:
          ((!!state.crouched && !state.combat?.active) || !!state.kneeling) &&
          !eva,
        vault: over?.shown,
        climbing: !!ladder,
        ladder: ladder?.shown,
        seated: !!state.seated && !seatUse,
        use: seatUse,
        work: workShown,
        hold: outsideHold ?? undefined,
        load: state.load,
        sprinting,
        dead: state.dead ?? false,
        reducedMotion: state.reducedMotion,
        shotSequence:
          combatFx && state.interior && state.combatActions
            ? undefined
            : state.combat?.shotSequence,
        ground:
          onFoot && !eva && !ladder
            ? stationVessel?.groundAt(
                displayed.localX,
                displayed.localY,
                walkingElevation,
              )
            : undefined,
      });
    if (avatar.isEnabled() && !crewOutfit?.pending)
      ownJoined?.step(
        firstFrame && worldPipelinePrewarm.supported ? Math.max(dt, 1) : dt,
      );
    step?.("updatePlayerMs");
    stationExteriors.framePeople(debugFeatures.snapshot().characters, {
      reducedMotion: state.reducedMotion,
    });
    evaCrew?.frame(debugFeatures.snapshot().characters, {
      reducedMotion: state.reducedMotion,
    });
    step?.("updateOutsideCrewMs");
    crew?.setSeatContact(seat && !seatUse ? seat : undefined);
    avatar.position.set(
      seat?.at?.x ?? displayed.localX,
      walkingElevation + (seat?.lift ?? 0),
      -(seat?.at?.y ?? displayed.localY),
    );
    if (ladder) avatar.position.set(ladder.x, ladder.z, -ladder.y);
    if (activeScripted?.playerActor && stationVessel) {
      // Visual-only local puppet pose; authoritative character and room visibility stay untouched.
      const pa = activeScripted.playerActor;
      const deckY =
        stationVessel.station.station.decks.get(pa.deck)?.elevationM ??
        walkingElevation;
      avatar.position.set(pa.x, deckY, -pa.y);
      avatar.rotation.y = -pa.facing;
    }
    // Native r002 deck datum; this offset is presentation, not simulation height.
    marker.position.copyFrom(avatar.position);
    marker.position.y += 0.02;
    marker.setEnabled(cabinVisible && blend > 0.2 && !freePose);
    for (const mesh of roof) {
      applyCutawayVisibility(mesh, focusedBodyId ? 1 : 1 - blend);
    }
    lighting.update(blend, avatar.position.x, -avatar.position.z);
    if (flightEffects.update(state.flightActuators ?? [], state.reducedMotion))
      refreshLocalGlow();
    const c = Math.cos(displayed.heading),
      s = Math.sin(displayed.heading);
    // EVA: the top-down camera follows the body, not the ship centre.
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    if (constructionFrame)
      deckCentre = {
        x: constructionFrame.centerX,
        y: constructionFrame.centerY,
      };
    const deckView = playerView === "deck",
      flightView = hangarZoom.frame(
        flightZoom,
        shutHangar &&
          roomFillsView(
            shutHangar.docks.plan,
            shutHangar.room,
            shutHangar.docks.pose,
            {
              x: displayed.x + deckCentre.x * c - deckCentre.y * s,
              y: displayed.y + deckCentre.x * s + deckCentre.y * c,
            },
            aspect,
          ),
        dt,
        state.reducedMotion || shutHangar?.found,
      );
    const jumping = jumpNow();
    // The new deck can arrive several frames after the old one was captured.
    if (throughLock && !state.eva && atCurtain(state)) throughBay = true;
    const framing = playerCamera.frame({
      view: playerView,
      actor: {
        x: avatar.position.x,
        y: -avatar.position.z,
        // Orbital flight frames the ship datum when no deck is installed.
        z:
          options.construction || stationVessel || evaCamera
            ? avatar.position.y
            : 0,
      },
      centre: deckCentre,
      // Pass wheel intent. The motion eases the resulting framing only once.
      actorWeight:
        evaCamera || stationVessel
          ? 1
          : deckView
            ? deckCameraActorWeight(zoom, initialDeckZoom, !!reviewDeck, aspect)
            : 0,
      lift: deckView ? 0.8 : 0,
      halfExtent: evaCamera
        ? evaZoom
        : Math.max(
            deckView ? zoom : flightView,
            jumping && !state.reducedMotion && jumpDrawsBack(jumping)
              ? JUMP_VIEW[deckView ? "deck" : "flight"]
              : 0,
          ),
      alpha: evaCamera
        ? evaCameraAlpha(evaTurn)
        : cameraAlpha(displayed.heading, deckView, orbit),
      beta: deckView
        ? RPG_BETA
        : state.inspect
          ? 0.6
          : evaCamera
            ? eva?.phase === "maglocked"
              ? RPG_BETA
              : EVA_CAMERA_BETA
            : 0.015,
      dt,
      awaiting: awaitingView,
      // A station and space have their own north: the camera turns behind the fading picture.
      // At a curtain the same floor stays underfoot. Keep the camera
      // spring and the last complete picture until the room is ready.
      cut:
        !throughBay &&
        (firstDeck || selectedView.cut || (throughLock && lastPicture.active)),
      reducedMotion: state.reducedMotion,
    });
    camera.alpha = framing.alpha;
    camera.beta = framing.beta;
    camera.target.set(
      framing.target.x * c - framing.target.y * s,
      framing.target.z,
      -(framing.target.x * s + framing.target.y * c),
    );
    camera.radius = framing.halfExtent / Math.tan(camera.fov / 2);
    if (activeScripted && stationVessel && !freePose) {
      const sc = activeScripted.camera;
      const scY =
        stationVessel.station.station.decks.get(sc.deck)?.elevationM ??
        walkingElevation;
      camera.target.set(sc.x * c - sc.y * s, scY + 1.1, -(sc.x * s + sc.y * c));
      camera.radius = sc.distance;
      camera.beta = sc.pitch;
      camera.alpha = -Math.PI / 2 - displayed.heading - sc.yaw;
    }
    const bodies = visibleBodies(frameStarted);
    const focus = bodies.find((body) => body.id === focusedBodyId);
    if (focusedBodyId && !focus) {
      focusedBodyId = undefined;
      up();
    }
    if (focus) {
      camera.target.set(
        focus.x - displayed.x,
        focus.height,
        -(focus.y - displayed.y),
      );
      const observed = observation.frame(
        celestialObservationRadius(focus, aspect),
        dt,
        state.reducedMotion,
      );
      camera.alpha = observed.alpha;
      camera.beta = observed.beta;
      camera.radius = observed.radius;
    }
    if (freePose) aimFreeCamera(camera, displayed, freePose);
    // On the way to a screen that the player uses, and back.
    const clearM = freePose
      ? 0
      : (pageScreens()?.aim(
          camera,
          dt,
          state.reducedMotion,
          state.pageScreens?.foot,
        ) ?? 0);
    restOutlines(scene, clearM > 0);
    options.onFrameCamera?.(camera);
    // Drawn only: undone right after the render, so picking and the aim sent never see it.
    feelSettings.reducedMotion = state.reducedMotion ?? false;
    feelSettings.reducedFlash = state.reducedFlash;
    if ((cabinShown || stationVessel) && !state.practice)
      if (cabinShown || stationVessel)
        tornMachines?.(dt, [displayed.localX, displayed.localY]);
    const kicked =
      !options.onFrameCamera && !!combatFx?.cameraKick(dt, viewKick);
    const jolted =
      !options.onFrameCamera &&
      fieldJolt.step(dt, !!state.transitFall && !state.reducedMotion, {
        heading: displayed.heading,
        zoomM: camera.radius,
      });
    if (!kicked) viewKick.setAll(0);
    if (jolted) viewKick.addInPlace(jolted);
    // Aboard it goes with the player's own place in the ship.
    stretched?.camera(viewKick, deckView ? -avatar.position.z : undefined);
    const drawnAside =
        !options.onFrameCamera && (kicked || !!jolted || !!stretched),
      usualRadius = camera.radius;
    if (drawnAside && stretched) camera.radius *= stretched.back(!deckView);
    if (drawnAside) {
      camera.target.addInPlace(viewKick);
      kickBack = () => {
        kickBack = undefined;
        camera.target.subtractInPlace(viewKick);
        camera.radius = usualRadius;
        camera.getViewMatrix();
      };
    }
    camera.minZ = Math.max(0.1, camera.radius * 0.02, clearM);
    camera.maxZ = freePose
      ? Math.max(20_000, camera.radius * 6)
      : camera.radius + outsideRange();
    camera.getViewMatrix();
    updateConstructionView?.(camera.position, state.interior);
    step?.("updateCameraMs");
    if (
      stationVessel?.update(
        state,
        displayed,
        camera,
        vesselPresented ? dt : Infinity,
        // Half of the time when frames are slow for other reasons.
        Math.max(LOAD_SLICE_MS, Math.min(250, engine.getDeltaTime() / 2)),
        lastPicture.active,
        step,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      antialiasing.resetHistory();
    }
    step?.("updateSignsMs");
    const tactical =
      vesselPresented &&
      state.seated &&
      !state.interior &&
      !state.inspect &&
      !state.selectedObject &&
      !focusedBodyId &&
      !state.eva &&
      camera.beta < 0.22;
    if (
      prefabView?.setFlightScale?.(
        tactical
          ? engine.getRenderHeight() /
              (2 * camera.radius * Math.tan(camera.fov / 2))
          : Infinity,
      )
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
      antialiasing.resetHistory();
    }
    updateInteriorScope();
    step?.("updateInteriorSightMs");
    // Place bodies and names against this picture’s room list. A guest can
    // reveal or lose sight of a crewmate on this very frame.
    remoteCrew?.frame(cabinVisible && debugFeatures.snapshot().characters, {
      reducedMotion: state.reducedMotion,
      heightOf: stationHeight(),
      shows: placeShown,
      names: !freeCamera,
      groundAt: stationVessel?.groundAt,
      ladderAt: stationVessel?.ladderAt,
    });
    step?.("updateRemoteCrewMs");
    const enqueueLikelyNextPipelines = () => {
      if (remoteShips) {
        const localMeshes = remoteShips.warmLocalMeshes();
        worldPipelinePrewarm.enqueue(localMeshes, "eva");
        worldPipelinePrewarm.enqueueShadowCasters(localMeshes, "eva");
      }
      const evaPack = scene.getTransformNodeByName("eva-pack");
      if (evaPack && !evaPack.isDisposed()) {
        worldPipelinePrewarm.enqueueRoot(evaPack, "eva");
        worldPipelinePrewarm.enqueueShadowCasters(
          evaPack.getChildMeshes(),
          "eva",
        );
      }
      if (parkedEvaRoot && !parkedEvaRoot.isDisposed()) {
        worldPipelinePrewarm.enqueueRoot(parkedEvaRoot, "eva");
        worldPipelinePrewarm.enqueueShadowCasters(
          parkedEvaRoot.getChildMeshes(),
          "eva",
        );
      }
      if (vesselAhead.value) {
        worldPipelinePrewarm.enqueueRoot(vesselAhead.value.root, "eva");
        worldPipelinePrewarm.enqueueShadowCasters(
          vesselAhead.value.root.getChildMeshes(),
          "eva",
        );
      }
      if (vesselPresented && !vesselRoot.isDisposed()) {
        worldPipelinePrewarm.enqueueShadowCasters(
          vesselRoot.getChildMeshes(),
          "ship-bank",
          true,
        );
      }
      if (crew && !crew.root.isDisposed()) {
        const bodyMeshes = crew.root.getChildMeshes();
        const worn = bodyMeshes.filter(inPicture);
        for (const mesh of worn) {
          if (
            !mesh.isVisible &&
            mesh.isEnabled() &&
            mesh.getTotalVertices() > 0 &&
            mesh.material?.name.startsWith("crew.face")
          ) {
            // Rebind the composed RawTexture (#define GAMMAALBEDO) on the hidden
            // worn face mesh so its pipeline is warmed before unjoining at helm/EVA.
            mesh.isReady(true);
          }
        }
        worldPipelinePrewarm.enqueue(worn, "ship-bank");
        worldPipelinePrewarm.enqueueShadowCasters(bodyMeshes, "ship-bank");
        if (
          firstFrame &&
          options.isCoverShown?.() &&
          avatar.isEnabled() &&
          !state.dead &&
          !state.reducedMotion &&
          !state.reducedFlash
        ) {
          const landing = arrivals.prepareOwn(arrivingBody());
          worldPipelinePrewarm.enqueue(landing.column, "first-view");
          // Joining replaces the separate clothes and requests another warm-up.
          // Wait for that callback rather than building both sets of variants.
          if (!landing.fixed && ownJoined?.joined)
            worldPipelinePrewarm.enqueueArrival(bodyMeshes);
        }
      }
      for (const pose of state.stations ?? []) {
        if (stationExteriors.assembling(pose.id)) continue;
        const root = stationExteriors.root(pose.id);
        if (root && !root.isDisposed()) {
          worldPipelinePrewarm.enqueueRoot(root, "scene");
          worldPipelinePrewarm.enqueueShadowCasters(
            root.getChildMeshes(),
            "scene",
          );
        }
      }
      worldPipelinePrewarm.enqueue(
        environment.prewarmMeshes(),
        "planet-arrival",
      );
    };
    const helmNext =
      state.nextView === "helm" && !state.eva && !state.airlockCycle;
    if (
      vesselPresented &&
      !state.awaitingInterior &&
      prefabView?.warmInactiveBank
    ) {
      // Share the shader budget with other preparations. Under the WebGPU loading cover
      // warm the inactive flight bank directly so its pipelines can compile asynchronously.
      if (firstFrame && worldPipelinePrewarm.supported) {
        prefabView.warmInactiveBank(6);
      } else {
        const budget = shaderBudget(scene);
        for (
          let i = 0;
          i < 2 &&
          !budget.due(helmNext && state.interior ? "next" : "background");
          i++
        ) {
          const at = performance.now();
          const more = prefabView.warmInactiveBank(1);
          budget.charge(at);
          if (!more) break;
        }
      }
    }
    if (!firstFrame && worldPipelinePrewarm.supported) {
      const targetRev = worldPipelinePrewarm.targetRevision();
      const jumping = !!gatesNow?.beyond?.committed || !!jumpNow();
      if (targetRev !== lastPipelineTargetRevision || evaPrewarmDirty) {
        lastPipelineTargetRevision = targetRev;
        evaPrewarmDirty = false;
        enqueueLikelyNextPipelines();
      } else if (jumping && ++arrivalFeedTick % 10 === 0) {
        worldPipelinePrewarm.enqueue(environment.prewarmMeshes(), "jump");
      } else if (state.transitArrival && ++arrivalFeedTick % 30 === 0) {
        worldPipelinePrewarm.enqueue(
          environment.prewarmMeshes(),
          "planet-arrival",
        );
      }
      worldPipelinePrewarm.preferHelm(helmNext);
      worldPipelinePrewarm.step(
        environment.jumpCovers ? { maxPipelinesPerFrame: 4 } : undefined,
      );
    }
    step?.("updatePrewarmMs");
    if (
      prefabView?.updateSystems(
        state.shipSystems,
        frameStarted,
        !!state.reducedMotion,
        true,
        debugFeatures.snapshot().powerLights,
      )
    )
      fastSnapshot?.invalidate();
    const aboard = state.practice ? undefined : sharedShips?.localShipId();
    if (
      aboard &&
      prefabView?.setCovers?.(sharedShips?.covers?.().get(aboard) ?? "")
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    if (
      aboard &&
      prefabView?.setWounds?.(sharedShips?.wounds?.().get(aboard) ?? "")
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    const named =
      (aboard && remoteShips?.ownName(aboard)) || state.shipName || undefined;
    if (named !== undefined) prefabView?.setName?.(named);
    if (prefabView?.setBowDoor && aboard)
      prefabView.setBowDoor(
        !!state.stations?.some(({ id }) => id === homePadId(aboard)),
      );
    deckLight.dim(
      prefabView?.darkRooms?.() ?? 0,
      prefabView?.unlitRooms?.() ?? 0,
    );
    if (
      cabinLife?.update(
        {
          bodies: cabinShown && vesselPresented ? bodiesOnDeck() : undefined,
          shows: (x, y) => roomShown(x, y, false),
          power: (prefabView?.unlitRooms?.() ?? 0) < 0.5,
          still: !!state.reducedMotion,
        },
        dt,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    const burning = cabinShown || stationVessel ? fireRows() : undefined;
    const { heldCharge } = state;
    heldItem?.setExtinguisher(
      sprays(selfId()),
      heldCharge?.amount,
      heldCharge?.broken,
    );
    remoteCrew?.setSprays(
      new Set(
        burning?.flatMap((row) =>
          row.kind === "spray" ? [row.characterId] : [],
        ),
      ),
    );
    if (
      roomFire.update(
        {
          rows: vesselPresented ? burning : undefined,
          shows: (x, y) => roomShown(x, y, false),
          wall: wallAhead,
          stands: () => acceptedWalkFrame(0)?.obstacles ?? [],
          me: state.eva
            ? undefined
            : { x: displayed.localX, y: displayed.localY },
          muzzle: hornOf,
          blacken: (places) => prefabView?.blacken?.(places) ?? false,
          still: !!state.reducedMotion,
        },
        dt,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    // Per-actuator exhaust from the achieved allocation (own ship; FLIGHT-IFCS).
    prefabView?.updateExhaust(
      state.flightActuators ?? [],
      performance.now(),
      state.engineRedline,
    );
    // Door leaves (presentation only): the airlock outer door follows the EVA cycle; interior
    // doors slide open for nearby characters.
    prefabView?.updateDoors({
      nowMs: Date.now(),
      // Real elapsed time (the frame dt is capped at 0.1 s): on slow software-rendered clients
      // the leaves still finish their stroke inside the airlock cycle window.
      dt: vesselPresented ? Math.min(engine.getDeltaTime() / 1000, 1) : 1,
      cycle: state.airlockCycle ?? null,
      actors: bodiesOnDeck(),
      cyclingBodies: (state.evaBodies ?? [])
        .filter((b) => b.eva?.cycling)
        .map((b) => ({ x: b.localX, y: b.localY })),
      logic: state.shipLogic?.doors,
      alarm: state.shipSystems?.pressureWarnings,
      fields: state.shipLogic?.fields,
    });
    prefabView?.updatePanels(state.shipLogic?.panels, Date.now());
    step?.("updateShipSystemsMs");
    docksNow = state.practice ? undefined : options.sharedWorld?.docks?.();
    if (docksNow) {
      const wounds = sharedShips
        ?.wounds?.()
        .get("station:" + docksNow.stationId);
      if (wounds)
        docksNow = {
          ...docksNow,
          detachedGuns: readShipWounds(wounds).lost,
        };
    }
    const order = docksNow?.cargoPlan;
    shipCargo?.destinations(
      order?.shipId,
      order?.load && state.interior && vesselPresented
        ? order.targets
        : undefined,
      roomShown,
    );
    const pad = landingPadSeen(docksNow, displayed);
    shutHangar =
      docksNow && pad?.hangar.alone
        ? { room: pad.hangar.room, docks: docksNow, found: !onPad }
        : undefined;
    onPad = !!pad;
    padLiftM = pad?.liftM ?? 0;
    if (docksNow) stationExteriors.setHangar(docksNow.stationId, pad?.hangar);
    if (stationVessel || pad) {
      surround.prepare();
      surround.berths(docksNow?.ships, docksNow?.hatches);
    } else if (
      !firstFrame &&
      docksNow &&
      performance.now() >= quietAt &&
      !shaderBudget(scene).due("background")
    ) {
      surround.prepare();
    }
    const seenFromInside = () =>
      vesselPresented && state.interior && !state.eva && !focusedBodyId
        ? (stationVessel?.inside(state) ?? pad?.inside)
        : pad?.inside;
    let insideStation = seenFromInside();
    if (docksNow && insideStation)
      docksNow = withoutUnseenHangar(docksNow, insideStation.visible);
    if (
      surround.update(
        insideStation,
        vesselRoot,
        camera,
        firstFrame || lastPicture.active ? Infinity : dt,
        state.reducedMotion,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    /** Where the body is drawn: at a hull it leans in, away from its place. */
    step?.("updateDockStateMs");
    const bodyPlace = () => {
      const at = avatar.getAbsolutePosition(),
        chest = eva?.upright && crew?.joints.get("chest");
      if (!chest) return at;
      // With hands at work the opening shows them and the trunk.
      const { x, z } = chest.getAbsolutePosition(),
        hands = workShown?.at;
      return hands
        ? new Vector3((x + hands.x) / 2, at.y, (z + hands.z) / 2)
        : new Vector3(x, at.y, z);
    };
    // What hides the body opens up around it, once the camera stands still.
    if (
      seePlayer.update(
        bodyInPicture({
          eva: !!eva,
          interior: state.interior,
          roomsPresented: vesselPresented,
          away: !!focusedBodyId || !!freePose,
        })
          ? bodyPlace()
          : undefined,
        camera.globalPosition,
        dt,
        state.reducedMotion,
        vesselPresented &&
          !eva &&
          // Over a pad the station stays open round the ship until none of it is drawn any more.
          (!insideStation || (!!pad?.liftM && !pad.hangar.alone)) &&
          (pad?.liftM ||
            (constructionFrame &&
              docksNow &&
              nearStation(docksNow, viewerPoint())))
          ? shipArea(
              shipRoot,
              prefabBinding
                ? wholeShip(
                    prefabEvaModel(prefabBinding.doc, prefabBinding.catalog),
                  )
                : (constructionFrame ?? {
                    centerX: 0,
                    centerY: 0,
                    halfExtent: 16,
                  }),
              walkingElevation,
              // Under a landing pad all that lies above goes, as its hatch shuts.
              openRoundShip(!state.interior, pad?.openM),
            )
          : undefined,
        !!eva && (eva.upright ? "upright" : "flat"),
        buildRoom && vesselPresented && state.interior && !eva
          ? buildArea(
              shipRoot,
              {
                centerX: (buildRoom.x0 + buildRoom.x1) / 2,
                centerY: (buildRoom.y0 + buildRoom.y1) / 2,
                halfExtent: 0,
                halfX: (buildRoom.x1 - buildRoom.x0) / 2,
                halfY: (buildRoom.y1 - buildRoom.y0) / 2,
              },
              walkingElevation,
            )
          : undefined,
      )
    ) {
      fastSnapshot?.invalidate();
      antialiasing.resetHistory();
    }
    const plainMining = !!state.reducedMotion || !renderQuality.glow,
      wholeBodies = mining.bodies(
        insideStation ? bodiesFromStation(bodies) : bodies,
        state.mining,
        displayed,
        dt,
        plainMining,
      );
    const preview =
      state.practice || focusedBodyId
        ? undefined
        : options.sharedWorld?.arrival?.();
    const fogMotion = fogMotionNow(
      renderQuality,
      antialiasing.snapshot().effective.mode !== "off",
    );
    step?.("updateCutawayMs");
    mark?.("environment");
    environment.update({
      id: state.vistaId ?? DEFAULT_SPACE_VISTA,
      region: state.spaceRegion,
      transitSpeed: focusedBodyId ? undefined : state.transitSpeed,
      transitArrival: focusedBodyId ? undefined : state.transitArrival,
      beyond: focusedBodyId
        ? undefined
        : preview?.bodies.length
          ? preview
          : beyondNow(),
      quiet: performance.now() >= quietAt,
      heading: displayed.heading,
      shield: state.shieldUp,
      x: displayed.x,
      y: displayed.y,
      vx: (state.vx ?? 0) + (stretched?.dust.x ?? 0),
      vy: (state.vy ?? 0) + (stretched?.dust.y ?? 0),
      viewHalfExtent: camera.radius * Math.tan(camera.fov / 2),
      dustParallax: !focusedBodyId && !state.interior,
      deckDust: !focusedBodyId && state.interior && !insideStation,
      aspect,
      dt,
      enabled: !state.grid && !surround.skyless,
      planetsEnabled: debugFeatures.snapshot().planets,
      reducedMotion: state.reducedMotion ?? false,
      reducedFlash: state.reducedFlash,
      bodies: wholeBodies,
      giants: focusedBodyId ? undefined : state.giants,
      sight: bodies,
      ships: () =>
        [...(remoteShips?.seen() ?? [])].map(({ center, radius }) => ({
          ...{ x: center.x, z: center.z, radius },
        })),
      hulls: () => fogHulls(displayed),
      fogMotion,
      jump: focusedBodyId ? undefined : jumpNow(),
      strikes: state.shipLightning,
      rootOf: (id) =>
        id === state.mountShipId
          ? shipRoot
          : remoteShips?.activationTarget(id)?.root,
    });
    const { area } = environment;
    if (area)
      state.areaAudio?.({
        ...{ music: area.ambience.music, strike: area.strike },
        shipStrike: area.shipStrike && {
          ...{ seed: area.shipStrike.seed, caught: area.shipStrike.caught },
          own: area.shipStrike.shipId === state.mountShipId,
          ...{ inS: area.shipStrike.inS, result: area.shipStrike.result },
          tripS: LIGHTNING.tripS,
          x: displayed.x + area.shipStrike.at.x,
          y: displayed.y - area.shipStrike.at.z,
        },
        storm: area.ambience.storm.brightness,
        fields: ambienceLooksIn(area.ambience.backdrop),
        ...{ x: displayed.x, y: displayed.y },
      });
    mark?.("other");
    state.starAudio?.(focusedBodyId ? undefined : environment.starHeard());
    step?.("updateEnvironmentMs");
    debugFeatures.afterFrame();
    localGlow.sync();
    const lightingAllowed = scene.lightsEnabled;
    localLights.update(
      [
        ...(fxPlayer?.getLocalLightSources(lightingAllowed) ?? []),
        ...lighting.getLocalLightSources(lightingAllowed),
        ...getAuthoredAssetLightSources(scene, lightingAllowed),
        ...shipEquipment.flatMap((placement) =>
          placement.lighting.getLocalLightSources(lightingAllowed),
        ),
      ],
      {
        focus: camera.target,
        maxShadowLights:
          renderQuality.shadows === "all" ? undefined : renderQuality.shadows,
      },
    );
    shaderBudget(scene).light(true);
    if (pbrLights.update(camera.target)) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      antialiasing.resetHistory();
    }
    step?.("updateLocalLightsMs");
    // Installation only stages the candidate. Its first visible frame uses
    // the matching admitted deck/view, current doors/lights and ready shaders.
    // Until then the accepted public exterior remains the ship representation.
    // A station is built over several frames, a room or two in each.
    if (
      stageVessel &&
      (stationVessel
        ? stationVessel.settled() && stationGate.open(frameStarted)
        : renderRootReady(vesselRoot))
    ) {
      vesselRoot.setEnabled(true);
      vesselPresented = true;
      arrived = !lastPicture.active;
      loadProgress.end("place");
      // The first picture of the rooms has the black round them already.
      insideStation = seenFromInside();
      surround.update(insideStation, vesselRoot, camera, Infinity);
      cabinVisible = preparedCabin;
      groundItems.update(
        carried(state.groundItems ?? []),
        cabinVisible,
        stationVessel
          ? (row: GroundItem) => {
              const deck = state.constructionDeckId
                ? readStationDeckId(state.constructionDeckId)?.deck
                : undefined;
              if (deck === undefined) return false;
              const room = stationVessel!.station.station.roomAt(
                deck,
                row.localX,
                row.localY,
              )?.id;
              return !!room && stationVessel!.station.rooms.visible.has(room);
            }
          : undefined,
      );
      remoteCrew?.frame(cabinVisible && debugFeatures.snapshot().characters, {
        reducedMotion: state.reducedMotion,
        heightOf: stationHeight(),
        shows: placeShown,
        names: !freeCamera,
      });
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      antialiasing.resetHistory();
    }
    leaving = Math.max(0, leaving - dt);
    lastPicture.frame(
      !!state.eva ||
        (!leaving &&
          !state.awaitingInterior &&
          (vesselPresented
            ? arrived
            : !(options.construction || options.station))),
      engine.getDeltaTime() / 1000,
      state.reducedMotion,
    );
    throughLock &&= lastPicture.active;
    throughBay &&= throughLock;
    shaderBudget(scene).light(viewReadyForEntry());
    if (!vesselPresented) vesselRoot.setEnabled(false);
    else if (stationVessel) {
      // Seen from space it has its roofs on.
      const roofed = !!state.overview && !state.interior;
      if (vesselRoot.isEnabled(false) === roofed)
        vesselRoot.setEnabled(!roofed);
    }
    step?.("updatePresentationMs");
    const dronesChanged = arenaDrones.update(
      vesselPresented ? state.drones : undefined,
      frameStarted,
      dt,
      camera.radius * Math.tan(camera.fov / 2),
      state.arenaBoard,
      {
        serverMs: Date.now(),
        reducedFlash: state.reducedFlash,
        broken: state.pageScreens?.broken,
      },
    );
    const watchChanged =
      vesselPresented &&
      !!stationVessel?.watch(
        state,
        displayed,
        arenaDrones.poses(),
        dt,
        camera.radius * Math.tan(camera.fov / 2) > 10,
      );
    cabinShown = cabinVisible;
    step?.("updateWatchMs");
    const factoryChanged = factoryScene.update(
      vesselPresented ? state.factoryLines : undefined,
      dt,
    );
    if (state.factoryLines?.length) state.factoryAudio?.(factoryScene.lines());
    step?.("updateFactoriesMs");
    mark?.("stations");
    const stagedDock =
      preview && !docksNow ? arrivalDock(preview.stations) : undefined;
    if (preview)
      prepareArrival(
        preview,
        [
          (until) => stationExteriors.prepare(preview.stations, until),
          (until) => environment.prepareArrival(preview, until, fogMotion),
          (until) =>
            jumpGates.prepare(preview.gates, frameStarted / 1000, until),
          () => !stagedDock || docks.ready(stagedDock),
          (until) => {
            // Visible traffic shares the time, but never holds a jump open.
            remoteShips?.prepareNearest(displayed, until);
            return true;
          },
        ],
        options.sharedWorld?.arrivalReady,
      );
    else {
      prepareArrival(undefined, []);
      const until = performance.now() + 2.5;
      environment.prepareArrival(undefined, performance.now() + 1, fogMotion);
      remoteShips?.prepareNearest(displayed, until);
    }
    // Under a closed hatch the hangar is the room we are loading.
    const exteriors =
      firstFrame && pad?.inside
        ? (state.stations ?? []).filter(({ id }) => id === docksNow?.stationId)
        : (state.stations ?? []);
    if (firstFrame && initialStateApplied && !options.station) {
      stationExteriors.prepareEntry(
        exteriors,
        viewerPoint(),
        docksNow?.stationId,
      );
      if (docksNow) void docks.fetchKit();
    }
    if (
      stationExteriors.update(
        exteriors,
        displayed,
        (vesselPresented || lastPicture.active) &&
          !(state.overview && !state.interior)
          ? options.station?.id
          : undefined,
        camera,
        engine.getRenderHeight(),
        viewerPoint(),
        !firstFrame &&
          !state.awaitingInterior &&
          (vesselPresented || !options.station),
        environment.jumpCovers,
        // In the airlock the outside is the next thing that is seen.
        performance.now() >= quietAt &&
          (state.airlockCycle ? "next" : "background"),
        Date.now(),
        state.reducedMotion || state.reducedFlash,
        environment.jumpCovers ||
          !!jumpNow() ||
          state.transitSpeed !== undefined,
        preview?.stations,
      ) ||
      dronesChanged ||
      watchChanged ||
      factoryChanged
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      antialiasing.resetHistory();
    }
    step?.("updateStationExteriorsMs");
    mark?.("gates");
    if (
      buoys.update(!!state.practice, displayed) ||
      jumpGates.update(
        gatesNow?.gates ?? [],
        displayed,
        frameStarted / 1000,
        {
          still: state.reducedMotion,
          hidden: environment.jumpCovers,
        },
        preview?.gates,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    showJumpWaves(fogMotion, prepareGate);
    mark?.("other");
    step?.("updateGatesMs");
    const requestedEffects = effectsAsked();
    state.equipmentAudio?.(requestedEffects);
    // Body effects, hazards and darkness remain at every quality.
    screenEffects.update(
      renderQuality.effects
        ? requestedEffects
        : requestedEffects.filter((e) => e.name !== "interference"),
      dt,
      {
        storm: renderQuality.effects
          ? stormInterference(area, displayed)
          : undefined,
        rays: environment.radiation,
        amount: state.screenEffectAmount,
        atOnce: state.screenEffectsAtOnce,
        calm: state.reducedFlash || state.reducedMotion,
        areas: true,
      },
    );
    inTheLight = shipsInTheLight(gatesNow?.gates ?? [], gatesNow?.gone);
    if (
      jumpDrive.update(
        gatesNow?.drive,
        state.interior && vesselPresented ? prefabBinding : undefined,
        frameStarted / 1000,
        dt,
        !!state.reducedMotion,
        // Players on weak machines turn the smoothing off; they keep the ball and lose the bending.
        antialiasing.snapshot().effective.mode !== "off",
        eva ? undefined : avatar.getAbsolutePosition(),
        looseGone,
        prefabView?.machinery,
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    step?.("updateEffectsMs");
    mark?.("ships");
    remoteShips?.update(
      {
        x: displayed.x,
        y: displayed.y,
        formationMs: flightMotion.targetDelay,
        heading: displayed.heading,
        coupled: state.evaDocking?.coupled,
      },
      frameStarted,
      camera,
      engine.getRenderHeight(),
      sharedShips?.exhaust?.(),
      undefined,
      sharedShips?.exteriorLogic?.(),
      sharedShips?.runningDark?.(),
      state.reducedMotion,
      sharedShips?.redline?.(),
    );
    if (surfaceMarks && remoteShips) {
      let remKey = "";
      const remRoots: TransformNode[] = [];
      for (const h of remoteShips.hulls(true)) {
        const kids = h.root.getChildMeshes(false);
        let nonMark = 0;
        for (let k = 0; k < kids.length; k++) {
          const md = kids[k]!.metadata;
          if (!md?.markPiece && !md?.markProbe) nonMark++;
        }
        remKey += `${h.id}:${h.root.uniqueId}:${nonMark};`;
        remRoots.push(h.root);
      }
      if (remKey !== lastRemoteMarkKey) {
        lastRemoteMarkKey = remKey;
        surfaceMarks.pieces.onViewChanged();
        for (let i = 0; i < remRoots.length; i++)
          surfaceMarks.pieces.refreshNode(remRoots[i]!);
      }
    }
    step?.("updateRemoteShipsMs");
    stepDistantHull(
      scene,
      !!(
        walking ||
        turning ||
        drag ||
        aiming ||
        lastPicture.active ||
        walkCommand?.dx ||
        walkCommand?.dy ||
        state.flightActuators?.some((a) => a.throttle > 0) ||
        stationVessel?.station.buildingRooms()
      ),
    );
    mark?.("other");
    step?.("updateDistantHullMs");
    // Their own ship stands in the hangar with whoever walks there.
    const standing = docksNow?.landed ?? [];
    remoteShips?.group.setEnabled(
      !surround.complete || (!!stationVessel && standing.length > 0),
    );
    const hulls = [...(standing.length ? (remoteShips?.hulls() ?? []) : [])];
    if (
      landingGear.update(
        standing.flatMap((ship) => {
          const of =
            ship.aboard && prefabBinding
              ? vesselPresented
                ? { root: shipRoot, ...prefabBinding }
                : undefined
              : hulls.find(({ id }) => id === ship.shipId);
          return of
            ? [
                {
                  shipId: ship.shipId,
                  root: of.root,
                  doc: of.doc,
                  catalog: of.catalog,
                  struts: ship.struts,
                  // The pad comes to its feet: it carries the ship from the first touch.
                  load: 1,
                  stairs: ship.stairs,
                  door: ship.entryId,
                },
              ]
            : [];
        }),
      )
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    if (
      shipLightBars.update(
        remoteShips?.hulls(true) ?? [],
        Date.now(),
        !!state.reducedFlash,
      )
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    step?.("updateLandingGearMs");
    if (docksNow) {
      const { stationId } = docksNow,
        rooms = insideStation?.visible;
      docksNow.floorSeen = (room) =>
        rooms ? rooms.has(room) : stationExteriors.floorSeen(stationId, room);
    }
    if (
      docks.update(
        // Bring the docks into the same first picture as their shell.
        firstFrame &&
          !docksNow?.viewer &&
          !stationVessel &&
          !(docksNow && stationExteriors.root(docksNow.stationId)?.isEnabled())
          ? undefined
          : (docksNow ?? stagedDock),
        displayed,
        frameStarted / 1000,
        state.reducedMotion,
        surround.complete || environment.jumpCovers
          ? "none"
          : insideStation
            ? "docked"
            : "all",
        padLiftM,
        performance.now() >= quietAt,
        !docksNow ||
          (!insideStation && stationExteriors.assembling(docksNow.stationId)),
        viewerPoint(),
      )
    ) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    if (docksNow)
      stationExteriors.setOpenRoofs(
        docksNow.stationId,
        openHangars(docksNow, viewerPoint(), eva?.phase),
        docksNow.viewer?.phase === "assigned" ||
          docksNow.viewer?.phase === "clamping"
          ? docksNow.viewer.berthId
          : undefined,
      );
    step?.("updateDocksMs");
    const servicing = repairDrones.update(
      vesselPresented ? state.repairBays : undefined,
      state.mountShipId,
      dt,
      frameStarted,
      prefabBinding,
      state,
    );
    const berthed = berthDrones.update(
      state.repairBays,
      state.mountShipId,
      () => remoteShips?.hulls() ?? [],
      dt,
      frameStarted,
      state,
    );
    if (state.tractor || tractor)
      (tractor ??= createTractor(scene, () => {
        fastSnapshot?.invalidate();
        flightActiveSet.invalidate();
      })).begin(state.tractor, shipNode, displayed, Date.now(), dt);
    // In the tunnel the place the ship left is not around it any more (#3043).
    const left = jumpNow()?.phase === "travel";
    spaceFinds.update(
      left ? [] : (state.airCaches ?? []),
      left ? [] : (state.shipWakes ?? []),
      displayed,
      pixelsPerM(),
    );
    shipSkills.update(
      state.shipCues ?? [],
      state.shipPacts ?? [],
      pixelsPerM(),
    );
    if (marksOn() || surfaceMarks) {
      const marks = ensureSurfaceMarks();
      const visRooms = stationVessel?.station.rooms.visible,
        scopeRev = interiorScope?.revision;
      if (visRooms !== lastMarkVisibleRooms || scopeRev !== lastMarkScopeRev) {
        lastMarkVisibleRooms = visRooms;
        lastMarkScopeRev = scopeRev;
        marks.pieces.refreshNode(shipRoot);
      }
      if (state.surfaceDamage) ensureShowDamage()(state.surfaceDamage);
      const nowMs = Date.now(),
        paneSeen = (pane: PaneNow) => {
          if (stationVessel) return stationVessel.pane(pane);
          const x = pane.middle[0],
            y = -pane.middle[2],
            nx = pane.way[1],
            ny = pane.way[0],
            roomVisible =
              roomShown(x + nx * 0.4, y + ny * 0.4, true) ||
              roomShown(x - nx * 0.4, y - ny * 0.4, true),
            shown =
              !!state.interior &&
              cabinShown &&
              vesselPresented &&
              !state.eva &&
              vesselRoot.isEnabled() &&
              roomVisible,
            dark = prefabView?.darkRooms?.() ?? 0,
            unlit = prefabView?.unlitRooms?.() ?? 0;
          return {
            shown,
            cutM: pane.use ? 99 : SHIP_PANE.high,
            light: Math.max(0.08, 1 - 0.7 * dark - 0.22 * unlit),
          };
        };
      const panesChanged = marks.panes.update(
        nowMs,
        paneSeen,
        !firstFrame ? (stationVessel ? shipRoot : vesselRoot) : undefined,
      );
      if (marks.update(nowMs, !firstFrame) || panesChanged)
        fastSnapshot?.invalidate();
    }
    if (showSensorPings()) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    }
    step?.("updateSpaceObjectsMs");
    // From outside in a suit the own ship is drawn as any other ship.
    const ownHull =
      prefabBinding && vesselPresented ? state.mountShipId : undefined;
    if (
      mountEffects.update(
        state.mountEvents ?? [],
        ownHull,
        (id) =>
          ownHull && id === ownHull
            ? prefabBinding && !state.interior
              ? { root: shipRoot, ...prefabBinding }
              : undefined
            : remoteShips?.activationTarget(id),
        frameStarted,
        !!state.reducedMotion,
        Date.now(),
        {
          x: displayed.x,
          y: displayed.y,
          aim: trackHelm(dt),
          round: state.mountAudio?.(displayed.x, displayed.y, camera),
          cabin:
            state.interior && vesselPresented && prefabBinding
              ? { root: shipRoot, ...prefabBinding }
              : undefined,
          charges: state.mountCharges,
          missiles: state.missiles ?? [],
          ordnanceImpacts: state.ordnanceImpacts ?? [],
          tubes: state.loadedTubes,
          shieldImpacts: state.shieldImpacts ?? [],
          shieldHazards: state.shieldHazards,
          calm: !!(state.reducedFlash ?? state.reducedMotion),
          stationField: docks.field,
          stationMounts: docks.mounts,
          tools: tractor?.tools.length
            ? [...mining.tools, ...tractor.tools]
            : mining.tools,
          pixelsPerM: pixelsPerM(),
          struck,
          detail: fightDetail(renderQuality),
        },
      ) ||
      servicing ||
      berthed
    ) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    tractor?.afterAim(displayed);
    salvagePiles.update(
      state.salvagePiles ?? [],
      displayed,
      dt,
      {
        // Force only a change within this render ID (turn or jump). Forcing
        // a stationary root invalidates every fitted part on every frame.
        matrix: shipRoot.computeWorldMatrix(!shipRoot.isSynchronized()),
        floorY: avatar.position.y,
      },
      new Map(state.salvageDrones?.map((d) => [d.salvageId, d])),
      tractor?.lifted,
    );
    salvageDrones.update(
      state.salvageDrones,
      displayed,
      dt,
      Date.now(),
      shipNode,
      !!state.reducedMotion,
    );
    mining.update(
      salvagePiles.finds(),
      displayed,
      dt,
      pixelsPerM(),
      plainMining,
    );
    tractor?.draw(shipNode, pixelsPerM(), {
      plain: !!state.reducedMotion,
      detail: renderQuality.preset === "low" ? 0 : 1,
      open: state.interior && vesselPresented ? state.mountShipId : undefined,
    });
    step?.("updateCombatMs");
    if (lightLamps(bodies, dt, frameStarted / 1000)) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    step?.("updateLampsMs");
    // Behind the walls of a jump the picture becomes another one.
    if (environment.jumpCovers || !renderQuality.fade) appearances.settle();
    if (appearances.step(frameStarted)) {
      flightActiveSet.invalidate();
      fastSnapshot?.invalidate();
    }
    prefabView?.activeMounts?.(
      withOpenBays(mountEffects.active),
      mountEffects.headings,
      mountEffects.kicks,
    );
    stationInspector.update(frameStarted);
    const updateCpuMs = performance.now() - frameStarted;
    step?.("updateAppearanceMs", frameStarted + updateCpuMs);
    staticMaterials.prepare();
    const snapshotCandidate =
      fastSnapshot?.prepare({
        ready:
          !firstFrame &&
          !stretched &&
          !state.inspect &&
          !focusedBodyId &&
          !furnishingPreview?.active &&
          !shipCargo?.previewActive &&
          // The place of the circle is not part of a recorded frame.
          !seePlayer.active,
        reducedMotion: !!state.reducedMotion,
        temporal: antialiasing.snapshot().effective.mode === "taa",
        displayRevision: 0,
      }) ?? false;
    // A turning root changes every hull matrix. Avoid periodically
    // scanning the whole ship just to prove it cannot be frozen.
    flightActiveSet.prepare(
      !turning &&
        !stretched &&
        !snapshotCandidate &&
        !firstFrame &&
        !!state.seated &&
        !state.interior &&
        !state.inspect &&
        !focusedBodyId &&
        blend < 0.001,
      state.stations?.some(({ id }) => stationExteriors.root(id)?.isEnabled())
        ? displayed
        : undefined,
    );
    const renderStarted =
      options.onFrameDiagnostics || diagnostics.capturing
        ? performance.now()
        : 0;
    step?.("prepareRenderMs", renderStarted);
    targetView.frame(frameStarted);
    step?.("targetViewMs");
    if (vesselPresented && stationVessel?.drawScreens(state, camera, dt))
      fastSnapshot?.invalidate();
    step?.("stationScreensMs");
    if (
      shipScreens.frame({
        root:
          vesselPresented && prefabView && state.interior
            ? vesselRoot
            : undefined,
        documentJson: options.construction?.documentJson,
        ...{ state: state.shipScreens, camera, dt, nowMs: Date.now() },
        pages: state.pageScreens,
        reducedMotion: state.reducedMotion,
        reducedFlash: state.reducedFlash,
      })
    )
      fastSnapshot?.invalidate();
    step?.("shipScreensMs");
    const drawScene = () => {
      if (arrivals.active) {
        fastSnapshot?.invalidate();
        if (state.reducedFlash || state.reducedMotion) arrivals.clear();
        arrivals.draw(
          frameStarted,
          (id) => {
            if (!id) return crew && !state.dead ? arrivingBody() : undefined;
            const mate =
              state.crewmates?.find((person) => person.id === id) ??
              state.stationPeople?.find((person) => person.id === id);
            if (!mate || mate.dead) return;
            const root =
              "stationId" in mate && typeof mate.stationId === "string"
                ? stationExteriors.person(mate.stationId, id)
                : remoteCrew?.body(id)?.crew.root;
            return root
              ? {
                  root,
                  seatContact: mate.seatContact,
                  seated: mate.seated,
                  crouched: mate.crouched,
                }
              : undefined;
          },
          () => scene.render(),
        );
      } else scene.render();
    };
    const reportDeckShown = () => {
      // Installation precedes shader readiness, the first draw and the old picture fading out.
      if (
        !firstFrame &&
        vesselPresented &&
        !state.awaitingInterior &&
        !lastPicture.active
      ) {
        const deck =
          stationVessel?.station.input.id ?? options.construction?.instanceId;
        if (deck && deck !== shownDeck && (!state.interior || cameraInterior)) {
          shownDeck = deck;
          options.onDeckShown?.(deck);
        }
      }
    };
    const completeFirstFrame = () => {
      firstFrame = false;
      shaderBudget(scene).cover(false);
      prepareEva = false;
      markSceneOpened(scene, frameStarted);
      reportDeckShown();
      stationExteriors.stopLoading();
      quietAt = performance.now() + QUIET_MS;
      appearances.settle();
      loadProgress.end("finish");
      worldPipelinePrewarm.markFirstFrameReady();
      const damageSamples = damageShaderSamples(scene);
      moldedLightRig(scene).include([damageSamples[0]!]);
      void prepareDrawsAhead(
        scene,
        damageSamples,
        () => !scene.isDisposed,
        "ship-bank",
      );
      void prepareDrawsAhead(
        scene,
        roomFire.prepare(),
        () => !scene.isDisposed,
        "ship-bank",
      );
      void freightShaderSamples(scene).then((samples) => {
        if (scene.isDisposed || !samples.length) return;
        moldedLightRig(scene).include(samples.slice(0, 2));
        return prepareDrawsAhead(
          scene,
          samples,
          () => !scene.isDisposed,
          "ship-bank",
        );
      });
      evaPrewarmDirty = true;
      lateFiles.play();
      onReady("Vessel ready");
      presentationFrames.ready();
    };
    if (firstFrameDrain.active) {
      firstFrameDrain.poll(frameStarted);
      if (firstFrameDrain.canOpen(frameStarted)) {
        completeFirstFrame();
      }
    }
    const holdFirstWebGPUDraw =
      firstFrame &&
      !firstFrameDrain.active &&
      worldPipelinePrewarm.supported &&
      worldPipelinePrewarm.snapshot().prewarmEnabled;
    const drawStart = meter ? performance.now() : 0;
    if (firstFrame && !firstFrameDrain.active && initialStateApplied) {
      entryGate.begin(frameStarted);
      stationsEntryReady = stationsReadyForEntry(
        entryGate.enteredAt(),
        frameStarted,
      );
    }
    const preDrawInterface = firstFrame ? readFirstFrameInterface() : undefined;
    let drainedNextPicture = false;
    if (firstFrameDrain.active) {
      // At most one picture in flight while draining under the cover: once the
      // previous fence finishes without satisfying the interface check, draw the
      // next whole normal picture and track its fence after endFrame submits.
      if (!firstFrameDrain.inFlight) {
        drawScene();
        drainedNextPicture = true;
      }
    } else if (holdFirstWebGPUDraw) {
      // Under the loading cover on WebGPU, prepare real targets and compile first-view
      // (and bounded next-view) pipelines asynchronously before issuing the first draw.
      // Keep loading work separate from scene render observers and _frameId so no
      // one-shot onAfterRender subscriber fires before a draw and the gate-opening
      // tick does not count or notify observers twice.
      scene.incrementRenderId();
      camera.update();
      antialiasing.stepPending();
      const pendingAA = antialiasing.snapshot().pending;
      if (!pendingAA) contactShading.prepare();
      if (!pendingAA && ensureScenePassTarget(scene)) {
        const sceneAssembled =
          initialStateApplied &&
          !crewOutfit?.pending &&
          viewReadyForEntry() &&
          stationsEntryReady;
        const targetReady = resolveScenePassTarget(scene).ready;
        if (sceneAssembled && targetReady) {
          worldPipelinePrewarm.enqueueFirstView("first-view");
          surfaceMarks?.pieces.warmFallback();
          entryGate.markEnqueued();
          const targetRev = worldPipelinePrewarm.targetRevision();
          if (targetRev !== lastPipelineTargetRevision || evaPrewarmDirty) {
            lastPipelineTargetRevision = targetRev;
            evaPrewarmDirty = false;
            enqueueLikelyNextPipelines();
          }
          worldPipelinePrewarm.preferHelm(helmNext);
          worldPipelinePrewarm.stepLoading();
          entryGate.latch.update({
            pendingAA,
            targetReady: resolveScenePassTarget(scene).ready,
            targetRevision: worldPipelinePrewarm.targetRevision(),
            enqueued: entryGate.enqueued,
            sceneReady: scene.isReady(),
            firstViewPending:
              worldPipelinePrewarm.pendingForTag("first-view").total,
          });
        } else {
          entryGate.latch.invalidate();
        }
      } else {
        entryGate.latch.invalidate();
      }
    } else if (firstFrame || !lastPicture.draw(frameStarted, resized)) {
      drawScene();
    }
    const drawMs = meter ? performance.now() - drawStart : 0;
    reportDeckShown();
    if (!holdFirstWebGPUDraw) kickBack?.();
    if (sampleUntil && frameStarted > sampleUntil) {
      sampleUntil = 0;
      if (!diagnosticsOpen) diagnostics.read(false);
    }
    if (!firstFrame && !document.hidden)
      preferences.sample(frameStarted, dt, engine.getFps());
    const frameCpuMs = performance.now() - frameStarted;
    meter?.(frameStarted + frameCpuMs, frameCpuMs, interpolationMs, drawMs);
    diagnostics.recordFrameCpu(
      frameCpuMs,
      updateCpuMs,
      frameStarted,
      frameStarted + frameCpuMs - renderStarted,
      diagnostics.capturing ? flightMotion.metrics(frameStarted) : undefined,
    );
    options.onFrameDiagnostics?.({
      renderCpuMs: frameStarted + frameCpuMs - renderStarted,
      frameCpuMs,
      updateCpuMs,
    });
    if (firstFrame && !firstFrameDrain.active) {
      const waiting = entryGate.waiting(frameStarted);
      loadProgress.begin("finish");
      loadProgress.advance("finish", waiting.part, undefined, waiting.parts);
    }
    if (firstFrame && !firstFrameDrain.active) {
      // The uniform can arrive after the initial readiness pass, already
      // under cabin lights. Give it the real exterior lights in small steps
      // indoors, and clear the flag immediately on outside/suit entry.
      prepareEva = stepPrepareEva({
        prepareEva,
        firstFrame,
        interior: state.interior,
        initialStateApplied,
        crewPending: !!crewOutfit?.pending,
        viewReady: viewReadyForEntry(),
        webgpuPrewarm: worldPipelinePrewarm.supported,
        hasSuitMeshes: suitMeshes.length > 0,
        suitUp: () => suitUp(LOAD_SLICE_MS),
      });
    }
    if (firstFrameDrain.active) {
      if (drainedNextPicture) {
        firstFrameDrain.trackPicture(preDrawInterface);
        if (firstFrameDrain.canOpen(performance.now())) completeFirstFrame();
      }
    } else if (
      firstFrame &&
      initialStateApplied &&
      !assetFailure &&
      entryGate.open(performance.now())
    ) {
      if (holdFirstWebGPUDraw) {
        drawScene();
        kickBack?.();
      }
      const drainNow = performance.now();
      firstFrameDrain.begin(
        drainNow,
        entryGate.enteredAt() ?? drainNow,
        preDrawInterface,
      );
      if (firstFrameDrain.canOpen(drainNow)) completeFirstFrame();
    } else if (holdFirstWebGPUDraw) {
      notifyFramePassed(scene);
      kickBack?.();
    }
  };
  // Prepare the disabled fans too when the player enters with all lights off.
  void prepareDrawsAhead(scene, shipLamps.prepare(), () => !scene.isDisposed);
  await remoteShips?.warmLocal();
  const gatedRenderFrame = guardTextureBindingFailure(
    createdEngine.active,
    presentationFrames.wrap(renderWorldFrame),
    (error) => {
      console.error("WebGPU camera pass lost its input texture", error);
      onWebGPUFailure("Missing post-process texture", true);
    },
  );
  const frames = guardFrames(
    scene,
    () => {
      const suspended = !!options.isPresentationSuspended?.();
      worldPipelinePrewarm.setSuspended(suspended);
      if (firstFrame && suspended) {
        // Keep the first-view gate disarmed while on the character roster or paused:
        // no patience counted, no first-view latch, no first-view tags spent on an empty scene.
        if (firstFrameDrain.active || !entryGate.armed) {
          firstFrameDrain.reset();
          entryGate.rearm();
        }
        entryGate.suspend();
        return;
      }
      gatedRenderFrame();
    },
    {
      broken() {
        kickBack?.();
        // Recorded or remembered from a picture that has no end.
        fastSnapshot?.invalidate();
        flightActiveSet.invalidate();
        antialiasing.resetHistory();
      },
      stuck: options.onPictureStuck,
    },
  );
  diagnostics.frameErrors = frames.errors;
  engine.runRenderLoop(frames.frame);
  resize();
  const withSettings = (snapshot: ReturnType<typeof diagnostics.read>) => {
    return snapshot
      ? {
          ...snapshot,
          renderQuality: { ...renderQuality },
          sceneKind: options.onFrameCamera
            ? ("world-preview" as const)
            : ("world" as const),
          antialiasing: antialiasing.snapshot(),
          ...fastSnapshot?.activeStats(),
          renderBackend: createdEngine.active,
          webgpuPipelines: worldPipelinePrewarm.snapshot(),
          pipelineHistory,
          snapshotRendering: fastSnapshot?.snapshot(),
          debugFeatures: debugFeatures.snapshot(),
          debugOverlays: debugFeatures.overlaySnapshot(),
          localLightBudget: localLights.snapshot(),
          planetBuild: environment.planetBuildSnapshot(),
          stationExteriorsReady: stationsEntryReady,
        }
      : undefined;
  };
  let disposed = false;
  function customizeCrew(next: CrewAppearance) {
    if (disposed || !crew) return;
    const appearanceKey = JSON.stringify(next);
    if (customizedCrew !== crew || appearanceKey !== temporalAppearance) {
      antialiasing.resetHistory();
      ownJoined?.touch();
      crew.customize(next);
      crewOutfit?.apply(next);
      customizedCrew = crew;
      temporalAppearance = appearanceKey;
    }
    // r001 item in hand (the inventory definition's crewItemId), drawn and holstered.
    heldItem?.set(
      state.heldItem !== undefined
        ? state.heldItem
        : next.weapon === "pistol"
          ? "pistol"
          : next.weapon === "rifle"
            ? "compact-carbine"
            : null,
    );
  }
  const evaCollars = createEvaCollars(scene, shipRoot);
  const salvagePiles = createSalvagePiles(scene, () => {
    fastSnapshot?.invalidate();
    flightActiveSet.invalidate();
  });
  const mining = createMining(
    scene,
    () => {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    },
    environment.rockFades,
  );
  let tractor: ReturnType<typeof createTractor> | undefined;
  /** The ship as it stands in this picture, from outside or from inside. */
  const shipNode = (id: string) =>
    id === state.mountShipId && vesselPresented && prefabBinding
      ? shipRoot
      : remoteShips?.activationTarget(id)?.root;
  const pixelsPerM = () =>
    engine.getRenderHeight() /
    (2 * Math.max(0.1, camera.radius) * Math.tan(camera.fov / 2));
  const spaceFinds = createSpaceFinds(scene, {
    reducedMotion: () => !!state.reducedMotion,
    changed: () => {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    },
    nowMicros: () => Date.now() * 1000,
    models: skillGear,
  });
  const salvageDrones = createSalvageDroneView(scene);
  /** The mounts at work, with the drone bays of the own ship that a drone flies in or out of. */
  function withOpenBays(active: ReadonlySet<string>): ReadonlySet<string> {
    const ship = vesselPresented ? state.mountShipId : undefined;
    if (!repairDrones.launching.size && !salvageDrones.launching.size) {
      state.bayAudio?.(ship, false);
      return active;
    }
    const open = new Set([...active, ...repairDrones.launching]);
    let held = repairDrones.launching.size > 0;
    for (const key of salvageDrones.launching)
      if (key.startsWith(state.mountShipId + "/")) {
        held = true;
        open.add(key.slice(key.indexOf("/") + 1));
      }
    state.bayAudio?.(ship, held);
    return open;
  }
  const evaTethers = createEvaTethers(
    scene,
    shipRoot,
    (id, out) =>
      id === state.selfCharacterId
        ? !!state.eva && evaTetherMount(crew?.socketNodes["socket.belt"], out)
        : !!evaCrew?.tetherMount(id, out) || salvagePiles.place(id, out),
    (id, out) =>
      (id === state.selfCharacterId ? crew?.lineGrip(out) : undefined) ??
      evaCrew?.lineGrip(id, out) ??
      0,
    {
      comes: (id) => !!evaCrew?.linePerson.comes(id),
      goes: (id, out) => !!evaCrew?.linePerson.goes(id, out),
    },
  );
  const pileAt = new Vector3(),
    toShipRoot = new Matrix();
  /** A pile as it is drawn, in the frame of the ship. */
  const pileBounds = (id: string) => {
    if (!salvagePiles.place(id, pileAt)) return undefined;
    shipRoot.getWorldMatrix().invertToRef(toShipRoot);
    const { x, y, z } = Vector3.TransformCoordinates(pileAt, toShipRoot);
    return {
      min: [-1.2, -0.7, -1.2],
      max: [1.2, 0.7, 1.2],
      at: [x, y, z],
    } as const;
  };
  /** An asteroid body in the frame of the ship, for hovering and mining tooltips. */
  /** The point under the pointer in the plane that the ships fly in, in world metres. */
  const spaceAtPointer = (): { x: number; y: number } | undefined => {
    if (!pointerClient || focusedBodyId) return;
    const rect = canvas.getBoundingClientRect(),
      { origin, direction } = scene.createPickingRay(
        pointerClient.x - rect.left,
        pointerClient.y - rect.top,
        Matrix.Identity(),
        camera,
      ),
      far = -origin.y / direction.y;
    if (!(far > 0) || !Number.isFinite(far)) return;
    return {
      x: displayed.x + origin.x + direction.x * far,
      y: displayed.y - origin.z - direction.z * far,
    };
  };
  /** What stands beside a rock that fills much of the picture stands at the pointer, or else at the
   * middle of what is seen of the rock: its own middle may be far outside. */
  const besideRock = (seen: ScreenRect): ScreenRect => {
    const { clientWidth, clientHeight } = canvas;
    if (Math.max(seen.w, seen.h) < clientHeight / 4) return seen;
    const rect = canvas.getBoundingClientRect(),
      x0 = Math.max(0, seen.x),
      y0 = Math.max(0, seen.y),
      x1 = Math.min(clientWidth, seen.x + seen.w),
      y1 = Math.min(clientHeight, seen.y + seen.h),
      px = (pointerClient?.x ?? -1) - rect.left,
      py = (pointerClient?.y ?? -1) - rect.top,
      over = px >= x0 && px <= x1 && py >= y0 && py <= y1,
      x = over ? px : (x0 + x1) / 2,
      y = over ? py : (y0 + y1) / 2;
    return { x: x - 12, y: y - 12, w: 24, h: 24 };
  };
  const asteroidBounds = (id: string) => {
    const body = visibleBodies(performance.now()).find(
      (b) => b.kind === "asteroid" && b.id === id,
    );
    if (!body) return undefined;
    const p = environment.bodyPosition(id);
    if (p) pileAt.copyFrom(p);
    else pileAt.set(body.x - displayed.x, body.height, displayed.y - body.y);
    shipRoot.getWorldMatrix().invertToRef(toShipRoot);
    const { x, y, z } = Vector3.TransformCoordinates(pileAt, toShipRoot);
    const r = Math.max(1.5, body.radius),
      // A massive one is flat: its box would reach up behind the camera.
      h = isMassive(r) ? 8 : r;
    return {
      min: [-r, -h, -r],
      max: [r, h, r],
      at: [x, y, z],
    } as const;
  };
  const combatObserver = scene.onAfterAnimationsObservable.add(() => {
    evaTethers.update(state.evaTethers, displayed);
    combatAim.update(
      debugFeatures.snapshot().characters &&
        !!state.combat?.active &&
        !state.seated &&
        !state.sprinting &&
        state.interior &&
        !focusedBodyId &&
        !!laserTarget &&
        !!heldItem?.visual &&
        heldItem.phase === "held",
      heldItem?.muzzle(),
      displayed.localX,
      displayed.localY,
      Math.min(engine.getDeltaTime() / 1000, 0.1),
      state.combat?.range ?? 60,
      laserTarget,
      stationVessel &&
        Vector3.TransformCoordinates(
          new Vector3(
            displayed.localX,
            walkingElevation + SHOT_HEIGHT_M,
            -displayed.localY,
          ),
          shipRoot.computeWorldMatrix(!shipRoot.isSynchronized()),
        ),
    );
    localGlow.sync();
  });
  const updateFurnishings = (next: AcceptedFurnishings) => {
    debugFeatures.beforeGeometryChange();
    if (acceptedFurnishings?.apply(next) && prefabBinding) {
      interiorScope?.refresh();
      deckInUse.furnishingsMoved();
      prefabPicker?.dispose();
      prefabPicker = createPrefabObjectPicker(
        scene,
        canvas,
        shipRoot,
        prefabBinding,
        () => state.interior,
        roomShown,
        prefabAsks,
      );
      prefabPicker.select(state.selectedObject);
      prefabBeamClip = createPrefabBeamClip(shipRoot, prefabBinding, aboard);
      debugCollision = createDebugCollisionSource({
        ...options.construction!,
        furnishingsJson: next.json,
        furnishingRevision: next.revision,
      });
    }
  };
  type VesselInput = Pick<
    WorldOptions,
    | "construction"
    | "authoredFlightEffects"
    | "ownedVesselId"
    | "evaReturnShipId"
    | "station"
  >;
  const vesselKey = (input: VesselInput) =>
    JSON.stringify([
      vesselOutdated,
      input.construction?.instanceId,
      input.construction?.deckId,
      input.construction?.documentJson,
      input.station?.id,
      input.station?.planId,
      input.station?.planRevision,
      input.station?.factionId,
    ]);
  /** Builds a vessel under a hidden root. `ahead`: the player is not going there yet. */
  async function loadVessel(
    input: VesselInput,
    root: TransformNode,
    ahead = false,
    pause?: import("./steps").Pause,
  ) {
    let loaded:
      | Awaited<ReturnType<typeof loadConstructionInstance>>
      | StationVessel
      | undefined;
    let prefab: PrefabShipViewHandle | undefined;
    let cabin: ParkedCabinLighting | undefined;
    try {
      if (!ahead) loadProgress.begin("place");
      if (input.station) {
        await seatStationAhead(input.station);
        loaded = createStationVessel(scene, root, input.station, {
          glow: stationGlow,
          ...stationBerths,
          onCameraFault,
          withPeople: withScreenPeople,
          pageDrawing: options.pageDrawing,
          signKit: options.signKit,
          ...(await stationInside(redrawVessel)),
        });
      } else {
        if (pause) {
          await pause();
          if (root.isDisposed() || disposed)
            throw Error("Vessel load cancelled");
        }
        [loaded, prefab] = await allOrDispose([
          {
            promise: loadConstructionInstance(scene, root, input.construction!),
            dispose: (value) => {
              if ("dispose" in value) value.dispose();
            },
          },
          {
            promise: (async () => {
              if (pause) {
                await pause();
                if (root.isDisposed() || disposed)
                  throw Error("Vessel load cancelled");
              }
              return loadPrefabShipPresentation(
                scene,
                root,
                input.construction!.documentJson,
                options.prefabVisualVariant,
                input.construction!.furnishingsJson,
                publishedAccessBytes,
                ahead || state.interior || !!state.awaitingInterior,
                missingFromShip,
                pause,
              );
            })(),
            dispose: (value) => value?.dispose(),
          },
        ]);
        if (prefab) for (const mesh of loaded.meshes) mesh.setEnabled(false);
        if (ahead && prefab && !root.isDisposed()) {
          if (pause) await pause();
          if (!root.isDisposed() && !disposed)
            cabin = deckLight.prepareStructure(root.getChildMeshes());
        }
      }
      return {
        input,
        root,
        loaded,
        prefab,
        cabin,
      };
    } catch (error) {
      cabin?.dispose();
      prefab?.dispose();
      loaded?.dispose();
      root.dispose();
      throw error;
    }
  }
  type LoadedVessel = Awaited<ReturnType<typeof loadVessel>>;
  function discardVessel(value: LoadedVessel) {
    value.cabin?.dispose();
    value.prefab?.dispose();
    value.loaded.dispose?.();
    value.root.dispose();
  }
  const QUIET_SLICE_MS = 4;
  const quietSlice = (
    control: EvaReturnLoadControl,
  ): import("./steps").Pause => {
    let sliceStart = performance.now();
    const waitFrameOrUrgent = () =>
      new Promise<void>((done) => {
        if (control.urgent() || disposed) {
          done();
          return;
        }
        let settled = false;
        let rafId = 0;
        let timerId: ReturnType<typeof setTimeout> | undefined;
        let unsub = () => {};
        const finish = () => {
          if (settled) return;
          settled = true;
          cancelAnimationFrame(rafId);
          if (timerId !== undefined) clearTimeout(timerId);
          unsub();
          done();
        };
        unsub = control.onUrgent(finish);
        // Yield past the frame's render callback so background slices run in
        // the inter-frame idle task rather than extending the render rAF.
        rafId = requestAnimationFrame(() => {
          if (settled) return;
          timerId = setTimeout(finish, 0);
        });
      });
    const fn = async () => {
      if (control.urgent() || disposed) return;
      const busy =
        firstFrame ||
        lastPicture.active ||
        receivingRooms ||
        !!state.combatActions?.length ||
        !!state.shieldImpacts?.length;
      if (!busy && performance.now() - sliceStart < QUIET_SLICE_MS) return;
      do {
        await waitFrameOrUrgent();
      } while (
        !control.urgent() &&
        !disposed &&
        (firstFrame ||
          lastPicture.active ||
          receivingRooms ||
          !!state.combatActions?.length ||
          !!state.shieldImpacts?.length)
      );
      sliceStart = performance.now();
    };
    Object.defineProperty(fn, "stepMs", {
      get: () => (control.urgent() ? Infinity : QUIET_SLICE_MS),
      enumerable: true,
    });
    return fn;
  };
  const aheadFrame = new TransformNode("vessel-ahead", scene);
  let entryDoor: string | undefined;
  let doorstep: StationDoorstep | undefined,
    stationAhead: ReturnType<typeof createStationAhead> | undefined;
  /** The player's own ship kept ready in a slot of its own, separate from station hatches. */
  const evaReturn = createEvaReturn<LoadedVessel & { dispose(): void }>({
    async load(source, control) {
      const root = new TransformNode("local-vessel", scene);
      root.parent = null;
      root.setEnabled(false);
      const value = await loadVessel(
        {
          construction: source,
          authoredFlightEffects: true,
          ownedVesselId: source.instanceId,
        },
        root,
        true,
        control.quiet ? quietSlice(control) : undefined,
      );
      if (!control.urgent()) {
        value.prefab?.setDormant(true);
        parkedEvaRoot = root;
        evaPrewarmDirty = true;
        // Stop warming the instant the player claims/boards or the slot changes.
        void warmPreparedShip(
          scene,
          root,
          () =>
            !control.urgent() &&
            evaReturn.value?.root === root &&
            !root.isDisposed() &&
            !disposed,
        );
      }
      return {
        ...value,
        dispose() {
          if (parkedEvaRoot === root) parkedEvaRoot = undefined;
          discardVessel(value);
        },
      };
    },
  });
  /** The other side of the hatch of a docked ship. */
  const vesselAhead = createVesselAhead<VesselInput, LoadedVessel>({
    key: (input) =>
      vesselKey(input) +
      (input.construction?.furnishingRevision ?? "") +
      (input.construction?.furnishingsJson ?? ""),
    root() {
      const root = new TransformNode("local-vessel", scene);
      root.parent = aheadFrame;
      root.setEnabled(false);
      return root;
    },
    async load(input, root) {
      const value = await loadVessel(input, root, true);
      value.prefab?.setDormant(true);
      evaPrewarmDirty = true;
      if (!input.station && !root.isDisposed())
        void warmPreparedShip(
          scene,
          root,
          () =>
            vesselAhead.value?.root === root && !root.isDisposed() && !disposed,
        );
      return value;
    },
    discard: discardVessel,
  });
  let roomsAsked = 0;
  /** What `vesselAhead` had for the vessel that is now being installed. */
  let fromAhead: ReturnType<typeof vesselAhead.take>;
  let claimingEvaReturn = false;
  let preparedDeck: string | undefined;
  /** A part of each frame for a station behind the hatch. */
  function tendAhead() {
    const value = vesselAhead.value,
      vessel =
        value && "beamClip" in value.loaded
          ? (value.loaded as StationVessel)
          : undefined;
    if (!vessel || !doorstep || firstFrame) return (stationAhead = undefined);
    if (performance.now() < quietAt) return;
    if (stationAhead?.vessel !== vessel) {
      stationAhead = createStationAhead(vessel, value!.root);
      remoteShips?.prepareLanded();
    }
    // Signs keep the way they are turned when they are made.
    aheadFrame.rotation.y = doorstep.heading;
    if (stationAhead.step(doorstep, camera, engine.getDeltaTime() / 1000)) {
      evaPrewarmDirty = true;
    }
  }
  // The guest already has the ship's geometry and cargo bounds. Room details
  // change what can be selected and what can be placed inside.
  function bindDeck(input: VesselInput) {
    prefabBinding = prefabView
      ? prefabBindingOf(
          input.construction?.documentJson,
          input.construction?.furnishingsJson,
        )
      : undefined;
    shipCargo ??= mountCargo();
    shipRacks = mountRacks();
    cabinLife = mountCabinLife();
    if (prefabBinding) {
      prefabPicker = createPrefabObjectPicker(
        scene,
        canvas,
        shipRoot,
        prefabBinding,
        () => state.interior,
        roomShown,
        prefabAsks,
      );
      prefabBeamClip = createPrefabBeamClip(shipRoot, prefabBinding, aboard);
      furnishingPreview = createFurnishingPreview(
        scene,
        canvas,
        shipRoot,
        prefabBinding,
        () => {
          fastSnapshot?.invalidate();
          flightActiveSet.invalidate();
          antialiasing.resetHistory();
        },
        outlinePreview,
      );
      acceptedFurnishings = createAcceptedFurnishings(
        scene,
        shipRoot,
        prefabBinding,
        {
          instanceId: input.construction!.instanceId,
          revision: input.construction!.furnishingRevision ?? 0n,
          json: input.construction!.furnishingsJson ?? "{}",
        },
        () => furnishingPreview?.clear(),
        (meshes) => {
          invalidatePrefabShipTriangles(meshes);
          invalidateStaticMaterials(scene);
          fastSnapshot?.invalidate();
          flightActiveSet.invalidate();
          antialiasing.resetHistory();
        },
      );
    }
  }
  const clearVessel = () => {
    roomsAsked++;
    receivingRooms = false;
    loosePieces?.dispose();
    loosePieces = undefined;
    interiorScope?.dispose();
    interiorScope = undefined;
    scopedView = undefined;
    vesselPresented = false;
    stationGate = createStationGate();
    shipCargo?.dispose();
    shipCargo = undefined;
    shipRacks?.dispose();
    shipRacks = undefined;
    cabinLife?.dispose();
    cabinLife = undefined;
    furnishingPreview?.dispose();
    furnishingPreview = undefined;
    acceptedFurnishings = undefined;
    objects.dispose();
    prefabPicker?.dispose();
    prefabPicker = undefined;
    prefabBeamClip = undefined;
    prefabBinding = undefined;
    combatAim.dispose();
    deckInUse.leave();
    disposeConstruction?.();
    disposeConstruction = undefined;
    shipMap.drop();
    shipScreens.dispose();
    prefabView?.dispose();
    prefabView = undefined;
    vesselRoot.dispose();
    imported = { meshes: [] };
    installed = [];
    roof = [];
    debugEquipment.splice(0);
    debugFeatures.beforeFrame();
    debugCollision = createDebugCollisionSource(undefined);
    stationVessel = undefined;
    updateConstructionView = undefined;
    updateConstructionDoors = undefined;
    constructionFrame = undefined;
    flightEffects.dispose();
    flightEffects = {
      meshes: [] as Mesh[],
      update() {
        return false;
      },
      dispose() {},
    };
    lighting.replaceStructure([]);
    deckLight.structure([]);
    avatar.setEnabled(true);
    cabinVisibility = createCabinVisibility([], avatar, [], new Set());
    objects = createObjectPresentation(
      canvas,
      scene,
      [],
      [],
      () => true,
      options.onObjectSelected,
    );
    combatAim = createVesselAim([]);
    refreshCrewPresentation();
    // Crossing the airlock parks the same model and its cabin materials.
    // Preserve compiled state on both legs. A cache miss still performs
    // the full invalidation in install() before drawing a new vessel.
    if (!parkedEvaRoot && !fromAhead && !claimingEvaReturn) {
      invalidateStaticMaterials(scene);
      engine.wipeCaches(true);
    }
    scene.resetCachedMaterial();
    fastSnapshot?.invalidate();
    flightActiveSet.invalidate();
    antialiasing.resetHistory();
  };
  const vesselLifecycle = createVesselLifecycle({
    initialKey: vesselKey(options),
    clear: clearVessel,
    prepare(input: VesselInput) {
      const claimed =
        input.construction && input.ownedVesselId
          ? evaReturn.claim(input.construction, input.ownedVesselId)
          : undefined;
      if (claimed) {
        return {
          ready: claimed.ready.then((value) => {
            if (parkedEvaRoot === value.root) parkedEvaRoot = undefined;
            evaPrewarmDirty = true;
            return { ...value, input };
          }),
          cancel: claimed.cancel,
        };
      }
      const ahead = fromAhead;
      if (ahead) {
        ahead.root.parent = shipRoot;
        return {
          ready: ahead.ready.then((value) => ({ ...value, input })),
          cancel() {
            if (!ahead.loaded) ahead.root.dispose();
          },
        };
      }
      const root = new TransformNode("local-vessel", scene);
      root.parent = shipRoot;
      root.setEnabled(false);
      return { ready: loadVessel(input, root), cancel: () => root.dispose() };
    },
    discard: discardVessel,
    install({ input, root, loaded, prefab, cabin }) {
      objects.dispose();
      combatAim.dispose();
      Object.assign(options, input);
      vesselRoot = root;
      root.parent = shipRoot;
      prefabView = prefab;
      prefab?.setDormant(false);
      imported = { meshes: loaded.meshes };
      stationVessel =
        "beamClip" in loaded ? (loaded as StationVessel) : undefined;
      // Between two decks of a kind the player keeps the turn they chose.
      if (orbitOnStation !== !!stationVessel) {
        orbitOnStation = !!stationVessel;
        if (!orbitCarried) orbit = firstOrbit();
      }
      orbitCarried = false;
      orbitBerth = state.berthHeading;
      deckInUse.show(loaded);
      installed = loaded.placements;
      walkingElevation = loaded.walkingElevation;
      constructionFrame = loaded.cameraFrame;
      if (reviewDeck) {
        const framing = orbitalDeckFrame(
          constructionFrame.halfExtent,
          deckAspect(),
          initialDeckZoom,
          zoom,
        );
        initialDeckZoom = framing.overview;
        zoom = framing.zoom;
      }
      updateConstructionView = loaded.setView;
      updateConstructionDoors = loaded.setDoors;
      disposeConstruction = loaded.dispose;
      roof = imported.meshes.filter(
        (m) =>
          m.getTotalVertices() > 0 &&
          m.metadata?.role === "roof" &&
          m.metadata?.cutawayFade,
      );
      prepareCutawayMeshes(roof);
      lighting.replaceStructure(imported.meshes);
      if (cabin) deckLight.attachStructure(cabin);
      else
        deckLight.structure(
          prefabView ? vesselRoot.getChildMeshes() : imported.meshes,
        );
      avatar.setEnabled(true);
      cabinVisibility = createCabinVisibility(
        imported.meshes,
        avatar,
        installed,
        new Set(),
      );
      debugCollision = createDebugCollisionSource(input.construction);
      debugEquipment.splice(
        0,
        debugEquipment.length,
        ...imported.meshes.filter((m) =>
          /^GEO-(equipment(?:-|$)|room-storage-container(?:-|$))/.test(m.name),
        ),
      );
      if (input.authoredFlightEffects)
        flightEffects = createFlightEffects(scene, shipRoot);
      bindDeck(input);
      objects = createObjectPresentation(
        canvas,
        scene,
        imported.meshes,
        installed,
        selectionBlocked,
        options.onObjectSelected,
        pickInside(),
        () =>
          !state.interior && vesselPresented && !state.eva && !focusedBodyId,
      );
      combatAim = createVesselAim(imported.meshes);
      root.setEnabled(false);
      refreshCrewPresentation();
      if (!cabin) {
        invalidateStaticMaterials(scene);
        engine.wipeCaches(true);
      }
      scene.resetCachedMaterial();
    },
  });
  const bodyScreen = (rect: DOMRect) => {
    const w = engine.getRenderWidth(),
      h = engine.getRenderHeight();
    const p = Vector3.Project(
      avatar.getAbsolutePosition(),
      Matrix.Identity(),
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(w, h),
    );
    return [
      rect.left + (p.x / w) * rect.width,
      rect.top + (p.y / h) * rect.height,
    ] as const;
  };
  return {
    /** CSS pixels from the displayed body, with the same camera that projected it. */
    evaPointer(x: number, y: number) {
      if (
        state.eva?.phase !== "free" ||
        focusedBodyId ||
        freeCamera ||
        drag?.turns
      )
        return;
      const rect = canvas.getBoundingClientRect();
      if (x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom)
        return;
      const [cx, cy] = bodyScreen(rect);
      return {
        right: x - cx,
        up: cy - y,
        alpha: camera.alpha,
        beta: camera.beta,
      };
    },
    updateFurnishings,
    /** The same ship with more of its rooms known (#493). It is built out of view, and the ship on
     * screen stays until the other can take its place. */
    async showRooms(input: VesselInput) {
      const here = options.construction,
        next = input.construction,
        mine = ++roomsAsked;
      receivingRooms = false;
      if (
        !here ||
        !next ||
        here.documentJson === next.documentJson ||
        here.instanceId !== next.instanceId ||
        here.deckId !== next.deckId
      )
        return;
      const old = prefabView;
      receivingRooms = !!old?.prepareRooms;
      const rooms = await old
        ?.prepareRooms?.(
          next.documentJson,
          next.furnishingsJson,
          () => new Promise((done) => requestAnimationFrame(() => done())),
          deckLight.cover,
        )
        .catch((error) => {
          // The player has left this ship meanwhile.
          if (prefabView === old && mine === roomsAsked) throw error;
        })
        .finally(() => {
          if (mine === roomsAsked) receivingRooms = false;
        });
      if (prefabView !== old || mine !== roomsAsked) return rooms?.drop();
      if (rooms) {
        const current = vesselLifecycle.revise(vesselKey(input));
        if (!deckInUse.receive(rooms, current)) return;
        // The layout, hull, cargo bounds, crew and walking surface all stay.
        // Keep their live buffers and the room cover (including a fade in progress).
        debugFeatures.beforeGeometryChange();
        shipRacks?.dispose();
        cabinLife?.dispose();
        furnishingPreview?.dispose();
        prefabPicker?.dispose();
        rooms.show();
        Object.assign(options, input);
        bindDeck(input);
        debugCollision = createDebugCollisionSource(next);
        deckLight.structure(vesselRoot.getChildMeshes(), true);
        interiorScope?.extend(prefabBinding?.doc);
        prefabPicker?.select(state.selectedObject);
        fastSnapshot?.invalidate();
        flightActiveSet.invalidate();
        antialiasing.resetHistory();
        return;
      }
      // Non-structural review models have no independently staged rooms.
      const root = new TransformNode("local-vessel", scene);
      root.parent = aheadFrame;
      root.setEnabled(false);
      const value = await loadVessel(input, root, true);
      if (
        mine !== roomsAsked ||
        !old ||
        prefabView !== old ||
        root.isDisposed()
      )
        return discardVessel(value);
      fromAhead = { root, ready: Promise.resolve(value), loaded: true };
      root.parent = shipRoot;
      const presented = vesselPresented;
      const placed = vesselLifecycle.replace(vesselKey(input), input);
      fromAhead = undefined;
      if (!(await placed) || !presented) return;
      vesselPresented = true;
      vesselRoot.setEnabled(true);
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
    },
    /** Nothing but the own ship is left in the picture of a jump; the rest may be hidden. */
    get jumpCovers() {
      return environment.jumpCovers;
    },
    /** What space is like where the ship is, blended for this picture, and the lightning of now. */
    get area() {
      return environment.area;
    },
    /** Already waiting behind the hatch or standing beneath the fade. */
    deckPrepared(id: string) {
      return (
        preparedDeck === id ||
        evaReturn.readyFor(id) ||
        (vesselPresented &&
          (options.station?.id ?? options.construction?.instanceId) === id)
      );
    },
    setVessel(input: VesselInput) {
      const source = options.construction;
      const owner = input.ownedVesselId;
      const keepOwner = input.evaReturnShipId ?? owner;
      const prevKey = vesselKey(options);
      const nextKey = vesselKey(input);
      evaReturn.retainOnly(keepOwner);
      if (
        options.ownedVesselId &&
        keepOwner === options.ownedVesselId &&
        source?.instanceId === options.ownedVesselId &&
        nextKey !== prevKey &&
        deckInUse.untouched &&
        prefabView &&
        vesselPresented
      ) {
        // Detach only the costly model. clearVessel still revokes the live
        // pickers, collision, crew, lighting, cargo and interaction bindings.
        const root = vesselRoot,
          loaded = deckInUse.untouched,
          prefab = prefabView,
          cabin = deckLight.detachStructure();
        root.setEnabled(false);
        root.parent = null;
        prefab.setDormant(true);
        evaReturn.park(
          source,
          {
            input: {
              construction: source,
              authoredFlightEffects: options.authoredFlightEffects,
              ownedVesselId: options.ownedVesselId,
            },
            root,
            loaded,
            prefab,
            cabin,
            dispose() {
              if (parkedEvaRoot === root) parkedEvaRoot = undefined;
              cabin.dispose();
              prefab.dispose();
              loaded.dispose?.();
              root.dispose();
            },
          },
          options.ownedVesselId,
        );
        parkedEvaRoot = root;
        evaPrewarmDirty = true;
        vesselRoot = new TransformNode("empty-vessel", scene);
        vesselRoot.parent = shipRoot;
        prefabView = undefined;
        disposeConstruction = undefined;
      }
      // Through the hatch of a docked ship: the two places change over.
      fromAhead =
        prevKey !== nextKey && vesselAhead.holds(input)
          ? vesselAhead.take(input)
          : undefined;
      const cachedEvaReturn = evaReturn.has(input.construction, owner);
      claimingEvaReturn = cachedEvaReturn;
      preparedDeck = fromAhead?.loaded
        ? (input.station?.id ?? input.construction?.instanceId)
        : cachedEvaReturn
          ? input.construction?.instanceId
          : undefined;
      if (
        (fromAhead || cachedEvaReturn) &&
        deckInUse.untouched &&
        vesselPresented &&
        (stationVessel || prefabView)
      ) {
        const { construction, station, authoredFlightEffects } = options;
        const root = vesselRoot,
          value: LoadedVessel = {
            input: { construction, station, authoredFlightEffects },
            root,
            loaded: deckInUse.untouched,
            prefab: prefabView,
            cabin: prefabView && deckLight.detachStructure(),
          };
        root.setEnabled(false);
        root.parent = aheadFrame;
        prefabView?.setDormant(true);
        vesselAhead.park(value.input, value);
        evaPrewarmDirty = true;
        vesselRoot = new TransformNode("empty-vessel", scene);
        vesselRoot.parent = shipRoot;
        prefabView = undefined;
        disposeConstruction = undefined;
      }
      const sameShipRebuild =
        !!source?.instanceId &&
        source.instanceId === input.construction?.instanceId &&
        source.deckId === input.construction?.deckId &&
        !options.station &&
        !input.station &&
        vesselPresented;
      const sameStationRebuild =
        !!input.station &&
        options.station?.id === input.station.id &&
        options.station.planId === input.station.planId &&
        options.station.planRevision === input.station.planRevision &&
        vesselPresented;
      options.ownedVesselId = owner;
      options.construction = input.construction;
      options.station = input.station;
      const coverShown = !!options.isCoverShown?.();
      if (firstFrame) {
        if (nextKey !== prevKey || coverShown) {
          if (firstFrameDrain.active) {
            firstFrameDrain.reset();
            entryGate.rearm();
          } else {
            entryGate.invalidateView();
          }
        }
      } else if (
        shouldRearmEntryGate({
          firstFrame,
          coverShown,
          sameVesselRebuild: sameShipRebuild || sameStationRebuild,
          fromAhead: !!fromAhead,
          cachedEvaReturn,
        })
      ) {
        // Behind a real cover (character roster / switch or App's loading screen):
        // re-arm the first-view gate so its real first view prepares under the cover.
        rearmFirstViewGate();
      }
      const installed = vesselLifecycle.replace(
        nextKey,
        input.construction || input.station ? input : undefined,
        sameShipRebuild || sameStationRebuild,
      );
      fromAhead = undefined;
      claimingEvaReturn = false;
      return installed;
    },
    /** The place behind the hatch while the clamps hold the ship, and where on a
     * station the player will come in. `begin` false: keep it if it is there. */
    prepareVessel(next?: {
      input?: VesselInput;
      at?: StationDoorstep;
      begin?: boolean;
      own?: {
        source: ConstructionRenderInput;
        ownerShipId: string;
        begin: boolean;
        quiet?: boolean;
      };
      /** Current private return-ship plan at a docked berth only. */
      entryDoor?: string;
    }) {
      entryDoor = next?.entryDoor;
      doorstep = next?.at;
      vesselAhead.want(next?.input, next?.begin);
      evaReturn.want(next?.own);
    },
    /** Presentation-only crew handle for review harnesses (never simulation state). */
    getCrewVisual() {
      return crew;
    },
    /** Other characters currently drawn (review diagnostics; presentation only). */
    getRemoteCrew() {
      return remoteCrew?.diagnostics() ?? [];
    },
    /** Rooms drawn for a visitor (review diagnostics); undefined on an owned ship. */
    getInteriorScope: () => interiorScope?.diagnostics(),
    /** EVA presentation (review diagnostics): own pose, clips, prone fallback, other bodies. */
    getEva() {
      return {
        active: !!state.eva,
        phase: state.eva?.phase,
        pitch: ownEva?.pitch ?? 0,
        clips: crew && "activeClips" in crew ? crew.activeClips : [],
        position: [avatar.position.x, avatar.position.y, avatar.position.z],
        yaw: avatar.rotation.y,
        enabled: avatar.isEnabled(),
        cameraBeta: camera.beta,
        cameraRadius: camera.radius,
        interior: state.interior,
        pointer: this.pointerDirection(),
        /** Screen-to-ship mapping angle (camera azimuth + ship heading), review drivers only. */
        screenAngle: camera.alpha + state.heading,
        /** The own body's position on screen (CSS pixels in the canvas), review drivers only. */
        bodyScreen: bodyScreen(canvas.getBoundingClientRect()),
        bodies: evaCrew?.diagnostics() ?? [],
        tetherCount: evaTethers.count,
      };
    },
    getAntialiasing() {
      return antialiasing.snapshot();
    },
    getRenderBackend: () => backendPreference.snapshot(),
    setRenderBackend: (value: RenderBackendChoice) =>
      backendPreference.set(value),
    webgpuPipelines: () => worldPipelinePrewarm.snapshot(),
    setWebGPUAsyncPipelines(enabled: boolean) {
      worldPipelinePrewarm.setAsyncPipelineCreation(enabled);
    },
    setAntialiasing(patch: Partial<AntialiasingSettings>) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      invalidateStaticMaterials(scene);
      aaFrame = scene.getFrameId();
      antialiasing.set(patch);
      worldPipelinePrewarm.invalidateTarget();
    },
    qualityHint: () => preferences.hint(performance.now()),
    qualityControls(): QualityControls {
      sampleUntil = performance.now() + 1100;
      const stats = diagnostics.read(true);
      return {
        ...preferences.menu(
          renderQuality,
          (patch) => applyRenderQuality(patch, true),
          scaleNow(),
        ),
        fps: stats?.fps,
        cpu: stats?.frameCpuMs,
        gpu: stats?.gpuFrameMs,
      };
    },
    /** Pictures a second of the cameras on screens. 0: they stand still. */
    cameraRate: () => renderQuality.cameras,
    getGraphicsSettings() {
      return graphics.snapshot();
    },
    setGraphicsSettings(patch: Partial<GraphicsSettings>) {
      fastSnapshot?.invalidate();
      graphics.set(patch);
    },
    getLocalLightBudget() {
      return localLights.snapshot();
    },
    setLocalLightLimit(limit: LocalLightLimit) {
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      invalidateStaticMaterials(scene);
      localLights.setLimit(limit);
    },
    previewCargo(row: ShipCargoPlacement, valid: boolean) {
      if (
        !vesselPresented ||
        !state.interior ||
        state.awaitingInterior ||
        state.eva
      )
        return false;
      debugFeatures.beforeGeometryChange();
      return shipCargo?.showPreview(row, valid) ?? false;
    },
    clearCargoPreview() {
      if (!shipCargo?.previewActive) return;
      debugFeatures.beforeGeometryChange();
      shipCargo.clearPreview();
    },
    /** A production line that somebody plans on the deck they stand on. */
    planLine(plan: LinePlan | undefined) {
      debugFeatures.beforeGeometryChange();
      factoryScene.plan(plan);
      buildRoom = plan?.room;
    },
    cargoRay(x: number, y: number) {
      return shipCargo?.ray(canvas, x, y);
    },
    previewFurnishing(
      sourceObjectId: string,
      pose: FurnishingOverride,
      valid = true,
    ) {
      debugFeatures.beforeGeometryChange();
      return furnishingPreview?.show(sourceObjectId, pose, valid) ?? false;
    },
    clearFurnishingPreview() {
      debugFeatures.beforeGeometryChange();
      furnishingPreview?.clear();
    },
    pickFurnishingPreview(x: number, y: number) {
      return furnishingPreview?.pick(x, y) ?? false;
    },
    furnishingRay(x: number, y: number) {
      return furnishingPreview?.ray(x, y);
    },
    setAimPointer(x: number, y: number) {
      pointerClient =
        Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
      combatAim.pointer(x, y);
    },
    /** Aim with a stick or a thumb: a point on the screen in that direction from
     * the own body or ship. The same pointer as the mouse, so the weapon and the
     * server see no difference. */
    aimTowards(x: number, y: number) {
      const length = Math.hypot(x, y);
      const rect = canvas.getBoundingClientRect();
      const w = engine.getRenderWidth(),
        h = engine.getRenderHeight();
      if (!(length > 0) || rect.width <= 0 || rect.height <= 0) return;
      const p = Vector3.Project(
        state.seated && !state.eva
          ? shipRoot.getAbsolutePosition()
          : avatar.getAbsolutePosition(),
        Matrix.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(w, h),
      );
      const reach = Math.min(rect.width, rect.height) * 0.36;
      const at = {
        x: rect.left + (p.x / w) * rect.width + (x / length) * reach,
        y: rect.top + (p.y / h) * rect.height + (y / length) * reach,
      };
      if (!Number.isFinite(at.x + at.y)) return;
      pointerClient = at;
      combatAim.pointer(at.x, at.y);
    },
    /** Turn and zoom without a mouse, in its pixels and wheel steps. */
    steerView(pixels: number, wheelDelta: number) {
      if (freeCamera || options.blocksCameraInput?.()) return;
      if (pixels && viewTurns()) turnView(pixels, 0);
      if (wheelDelta)
        if (focusedBodyId) observation.wheel(wheelDelta);
        else zoomView(wheelDelta);
    },
    /** The player's own trigger clicked on an empty weapon. Presentation only. */
    emptyTrigger() {
      if (state.selfCharacterId) combatFx?.dry(state.selfCharacterId);
    },
    /**
     * Ship-local unit direction from the own body's screen position to the pointer (the EVA suit
     * facing), independent of any deck or hull under the cursor. Presentation input only.
     */
    pointerDirection(): [number, number] | undefined {
      if (!pointerClient) return;
      const rect = canvas.getBoundingClientRect();
      const w = engine.getRenderWidth(),
        h = engine.getRenderHeight();
      if (rect.width <= 0 || rect.height <= 0) return;
      const p = Vector3.Project(
        state.seated && !state.eva
          ? shipRoot.getAbsolutePosition()
          : avatar.getAbsolutePosition(),
        Matrix.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(w, h),
      );
      const sx = ((pointerClient.x - rect.left) / rect.width) * w - p.x,
        sy = ((pointerClient.y - rect.top) / rect.height) * h - p.y;
      const len = Math.hypot(sx, sy);
      if (!Number.isFinite(len) || len < 4) return;
      const d = screenToDeck(sx / len, -sy / len, camera.alpha, state.heading);
      return [d.dx, d.dy];
    },
    fireOverlay(
      mounts: readonly EnvelopeMount[],
      pinned: boolean,
      contacts: readonly RadarContact[],
    ) {
      if (
        !state.seated ||
        state.interior ||
        state.eva ||
        focusedBodyId ||
        !vesselPresented
      )
        return;
      const vp = scene.getTransformMatrix();
      const pose = shipRoot.computeWorldMatrix().multiply(vp);
      const envelope = fireEnvelopes(mounts, pinned, pose, helmAim.cursor);
      if (!envelope) return;
      return {
        ...envelope,
        part: helmAim.part(),
        contacts: projectContacts(
          contacts,
          displayed,
          vp,
          (id) => remoteShips?.activationTarget(id)?.root.getAbsolutePosition(),
          (contact) => lockRefusal(mounts, displayed, contact),
        ),
      };
    },
    /** Project an own-ship wound through the displayed helm camera, in CSS pixels. */
    dronePoint(
      [x, y, z]: readonly [number, number, number],
      box: { x: number; y: number; w: number; h: number },
    ) {
      if (
        !state.seated ||
        state.interior ||
        state.eva ||
        state.dead ||
        focusedBodyId ||
        environment.jumpCovers ||
        !vesselPresented
      )
        return;
      const at = Vector3.TransformCoordinates(
        new Vector3(x, z, -y),
        shipRoot.getWorldMatrix(),
      );
      const point = pointOnScreen(at);
      // Avoid a mesh sight query for every damaged cell outside the drag.
      if (
        !point ||
        point.x < box.x ||
        point.x > box.x + box.w ||
        point.y < box.y ||
        point.y > box.y + box.h
      )
        return;
      const direction = at.subtract(camera.globalPosition),
        distance = direction.length();
      if (
        spaceSight(camera.globalPosition, direction.normalize(), distance).at <
        distance - 0.25
      )
        return;
      return point;
    },
    /** Screen frames of tracked contacts, from the pose drawn this frame. */
    targetFrames(tracks: readonly SpaceTrack[]) {
      if (focusedBodyId) return;
      // In a jump nothing of space is in the picture, so nothing gets a mark.
      if (environment.jumpCovers)
        return tracks.map(({ key, x }) =>
          key || x !== undefined || !state.interior
            ? ("gone" as const)
            : undefined,
        );
      const bodies = visibleBodies(performance.now());
      return projectTracks(
        tracks,
        displayed,
        scene.getTransformMatrix(),
        camera.getProjectionMatrix().m[5],
        (kind, id) => locateTarget(kind, id, bodies),
      );
    },
    /** The selected thing itself, for its window. */
    targetView,
    /** The ship one is aboard, from above, for the ship window. */
    shipMap,
    /** CSS pixels in the main camera, from the same presented objects as a
     * click. Only test sight on release, and only inside the requested box. */
    pickupPoints(box?: ScreenRect, selected?: ReadonlySet<string>) {
      const points: { id: string; x: number; y: number }[] = [];
      if (
        !state.seated ||
        state.interior ||
        focusedBodyId ||
        !vesselPresented ||
        environment.jumpCovers
      )
        return points;
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        viewport = camera.viewport.toGlobal(w, h),
        transform = scene.getTransformMatrix(),
        eye = camera.globalPosition;
      const offer = (id: string, at: Vector3, radius: number) => {
        if (selected && !selected.has(id)) return;
        const { x, y, z } = Vector3.Project(
          at,
          Matrix.IdentityReadOnly,
          transform,
          viewport,
        );
        if (!(z >= 0 && z <= 1 && x >= 0 && x < w && y >= 0 && y < h)) return;
        if (box) {
          if (
            x < box.x ||
            y < box.y ||
            x >= box.x + box.w ||
            y >= box.y + box.h
          )
            return;
          const ray = at.subtract(eye),
            near = ray.length() - radius;
          if (near > 0 && spaceSight(eye, ray.normalize(), near).at + 4 < near)
            return;
        }
        points.push({ id, x, y });
      };
      for (const item of salvagePiles.worldPositions())
        offer(
          "salvage:" + item.id,
          pileAt.set(item.x, item.y, item.z),
          item.radius,
        );
      for (const body of visibleBodies(performance.now())) {
        if (body.kind !== "asteroid") continue;
        const at = isMassiveRock(body)
          ? pileAt.set(body.x - displayed.x, body.height, displayed.y - body.y)
          : environment.bodyPosition(body.id);
        if (at) offer("asteroid:" + body.id, at, body.radius);
      }
      return points;
    },
    /** What a click here selects in space, for whoever fires with the same button. */
    targetAtPointer(point: { clientX: number; clientY: number }) {
      if (state.interior || focusedBodyId || !vesselPresented) return;
      return pickTarget(point);
    },
    /** The pixel under the pointer on the screen that the player uses. */
    pageScreenPoint(e: { clientX: number; clientY: number }, id: string) {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      return pageScreens()?.point(
        (e.clientX - left) / width,
        (e.clientY - top) / height,
        id,
      );
    },
    /** Pages on screens are around the player now. */
    hasPageScreens: () => !!pageScreens()?.stats().screens,
    /** A camera page in use has the picture of this camera behind it. */
    cameraPictured: (id: string, camera: string | undefined) =>
      (stationVessel ? stationVessel.screens : shipScreens).pictured(
        id,
        camera,
      ),
    /** So many pixels of the page in the browser is a glass high. */
    pageScreenHigh: (id: string) =>
      (pageScreens()?.high(id) ?? 0) * canvas.clientHeight,
    pageScreenWarning: (id: string) => stationVessel?.screenWarning(id),
    pageScreenDrawing: (id: string) => pageScreens()?.drawing(id),
    shipObjectAt(point: { clientX: number; clientY: number }) {
      return (
        stationInspector.pick(point) ??
        (stationVessel ? undefined : prefabPicker?.pick(point))
      );
    },
    objectPreview(id: string, refresh: () => void) {
      return (
        stationInspector.preview(id, refresh) ??
        (stationVessel ? undefined : prefabPicker?.preview(id, refresh))
      );
    },
    helmAimDistance: helmAim.distance,
    helmCursorBearing: helmAim.bearing,
    helmBearing(shipId: string, mountId: string) {
      return helmAim.fire(shipId, mountId);
    },
    /** Where a skill goes, as a ship-local heading (0 is the bow). With `pointed` to the pointer,
     * seen from the ship at the helm and from the body on foot. Else, or without a pointer, the way
     * the body faces, and at the helm the way up the screen. */
    skillHeading(pointed: boolean) {
      if (state.seated && !state.eva) {
        const at =
          pointed && pointerClient
            ? pointerHeading(scene, canvas, shipRoot, pointerClient)
            : undefined;
        if (at !== undefined) return at;
        const up = screenToDeck(0, 1, camera.alpha, state.heading);
        return Math.atan2(-up.dx, up.dy);
      }
      // Aim angles turn the other way than headings.
      const at = pointed ? pointerTarget()?.angle : undefined;
      return angleDelta(0, at === undefined ? avatar.rotation.y : -at);
    },
    refreshHelmAim() {
      trackHelm(0);
    },
    deckAim() {
      if (state.eva) return;
      const cursor = weaponTarget();
      if (!cursor) return;
      return deckAimOf(cursor);
    },
    aimDirection() {
      return weaponTarget()?.angle;
    },
    getDiagnostics(enabled: boolean) {
      diagnosticsOpen = enabled;
      return withSettings(
        diagnostics.read(enabled || performance.now() < sampleUntil),
      );
    },
    frameCapture: diagnostics.controls(() =>
      withSettings(diagnostics.latest()),
    ),
    toggleDebugFeature(key: DebugFeature) {
      interiorScope?.refresh();
      transmissionLifecycle.invalidate();
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      invalidateStaticMaterials(scene);
      debugFeatures.toggle(key);
      antialiasing.resetHistory();
      if (key === "glow") {
        localGlow.sync();
        renderQuality = preferences.edit(
          { glow: debugFeatures.snapshot().glow },
          renderQuality,
          true,
        );
        installQuality();
      }
    },
    resetDebugFeatures() {
      interiorScope?.refresh();
      transmissionLifecycle.invalidate();
      fastSnapshot?.invalidate();
      flightActiveSet.invalidate();
      invalidateStaticMaterials(scene);
      debugFeatures.reset();
      applyRenderQuality({ ...RENDER_QUALITY_DEFAULTS });
      localGlow.sync();
    },
    /** F3 render-cost switches (plastic, SSAO, clear coat, glow, render scale): live and saved. */
    renderQuality: () => ({ ...renderQuality }),
    setRenderQuality(patch: Partial<RenderQuality>) {
      applyRenderQuality(patch);
    },
    /** Other players' ships and remote crew as drawn now: ids, published hull, LOD tier. */
    getSharedWorldDiagnostics: () => ({
      enabled: !!remoteShips,
      remoteShips: remoteShips?.diagnostics(),
      remoteCrew: remoteCrew?.tiers(),
      evaCrew: evaCrew?.tiers(),
    }),
    doorTravel: () => (vesselPresented ? prefabView?.doors() : undefined),
    markerBasis() {
      return focusedBodyId
        ? undefined
        : {
            alpha: camera.alpha,
            scale: Math.cos(camera.beta),
            heading: displayed.heading,
          };
    },
    hatchGuidance() {
      if (
        !state.hatchAnchors?.length ||
        focusedBodyId ||
        state.dead ||
        state.awaitingInterior ||
        state.interior
      )
        return [];
      const viewport = camera.viewport.toGlobal(
        canvas.clientWidth,
        canvas.clientHeight,
      );
      const matrix = Matrix.RotationY(displayed.heading);
      const project = (x: number, y: number) =>
        Vector3.Project(
          new Vector3(x, 1.25, -y),
          matrix,
          scene.getTransformMatrix(),
          viewport,
        );
      return state.hatchAnchors.flatMap(({ x, y, nx, ny, status }) => {
        const p = project(x, y),
          q = project(x + nx, y + ny);
        if (p.z < 0 || p.z > 1 || !Number.isFinite(p.x + p.y + q.x + q.y))
          return [];
        const distance = Math.hypot(x - displayed.localX, y - displayed.localY);
        const dx = q.x - p.x,
          dy = q.y - p.y;
        return [{ x: p.x, y: p.y, dx, dy, status, distance }];
      });
    },
    /** Small controls and loose objects without a pickable mesh of their own. */
    pointedAt<T extends { id: string; box: SceneBox; part?: boolean }>(
      things: readonly T[],
      previous?: string,
    ): T | undefined {
      if (!pointerClient || focusedBodyId || drag?.turns || !things.length)
        return;
      const rect = canvas.getBoundingClientRect(),
        x = pointerClient.x - rect.left,
        y = pointerClient.y - rect.top;
      return pickProjected(things, x, y, previous, (thing) => {
        const [x0, y0, , x1, y1] = thing.box;
        if (
          !state.eva &&
          !placeShown(
            (x0 + x1) / 2,
            (y0 + y1) / 2,
            arrivals.ownDeckY ?? avatar.position.y,
          )
        )
          return;
        return this.objectOnScreen(thing).object;
      });
    },
    /** The pile under the pointer, for whoever flies a ship. */
    salvageAtPointer() {
      // A pilot without a beam is told what is missing.
      if (
        !pointerClient ||
        !(state.salvageReachM || state.seated) ||
        focusedBodyId
      )
        return;
      // Use the normal cheap hover bounds first. Only resolve depth for
      // overlapping targets when the pointer actually reaches a silhouette.
      const hover = (fallback: string) => {
        if (!state.seated || state.interior) return fallback;
        if (!vesselPresented || environment.jumpCovers || !pointerClient)
          return;
        const key = pickTarget({
          clientX: pointerClient.x,
          clientY: pointerClient.y,
        });
        return key && /^(salvage|asteroid):/.test(key) ? key : undefined;
      };
      const rect = canvas.getBoundingClientRect(),
        px = pointerClient.x - rect.left,
        py = pointerClient.y - rect.top;
      for (const id of salvagePiles.ids()) {
        const bounds = pileBounds(id),
          seen = bounds && screenBounds(bounds);
        // From high up a pile is only a few pixels.
        if (
          seen &&
          Math.abs(px - seen.x - seen.w / 2) <= Math.max(18, seen.w / 2) &&
          Math.abs(py - seen.y - seen.h / 2) <= Math.max(18, seen.h / 2)
        )
          return hover(`salvage:${id}`);
      }
      for (const body of visibleBodies(performance.now())) {
        if (body.kind !== "asteroid") continue;
        if (isMassive(body.radius)) {
          // It may fill the picture: is the pointer over its circle? Not from the rooms: a ship in
          // its own cut lies inside the circle, and everything aboard would mean the rock.
          const at = state.interior ? undefined : spaceAtPointer();
          if (at && massiveRockAt([body], at.x, at.y))
            return hover(`asteroid:${body.id}`);
          continue;
        }
        const bounds = asteroidBounds(body.id),
          seen = bounds && screenBounds(bounds);
        if (
          seen &&
          Math.abs(px - seen.x - seen.w / 2) <= Math.max(18, seen.w / 2) &&
          Math.abs(py - seen.y - seen.h / 2) <= Math.max(18, seen.h / 2)
        )
          return hover(`asteroid:${body.id}`);
      }
      return;
    },
    spaceAtPointer,
    /** What the beam reaches, on the screen or beyond its edge. */
    salvageGuidance() {
      const reachM = state.salvageReachM;
      if (!reachM || focusedBodyId || state.dead || state.awaitingInterior)
        return [];
      const viewport = camera.viewport.toGlobal(
        canvas.clientWidth,
        canvas.clientHeight,
      );
      const body = (state.eva ? avatar : shipRoot).getAbsolutePosition(),
        found = [];
      for (const id of salvagePiles.ids()) {
        if (!salvagePiles.place(id, pileAt)) continue;
        const distance = Math.hypot(pileAt.x - body.x, pileAt.z - body.z);
        if (distance > reachM) continue;
        const { x, y } = Vector3.Project(
          pileAt,
          Matrix.IdentityReadOnly,
          scene.getTransformMatrix(),
          viewport,
        );
        if (Number.isFinite(x + y))
          found.push({ x, y, dx: 0, dy: 0, status: "", distance });
      }
      return found;
    },
    /** The own body on the screen, in HUD pixels, and where a metre along +X and +Y of the deck
     * (or of space) leads. */
    bodyCompass(space: boolean) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (focusedBodyId || !(w > 0 && h > 0)) return;
      const body = (
        state.seated && !state.eva ? shipRoot : avatar
      ).getAbsolutePosition();
      const viewport = camera.viewport.toGlobal(w, h),
        turn = Matrix.RotationY(space ? 0 : displayed.heading);
      const project = (x: number, y: number) =>
        Vector3.Project(
          Vector3.TransformNormal(new Vector3(x, 0.9, -y), turn).add(body),
          Matrix.Identity(),
          scene.getTransformMatrix(),
          viewport,
        );
      const at = project(0, 0),
        x = project(1, 0),
        y = project(0, 1);
      if (at.z < 0 || at.z > 1 || !Number.isFinite(at.x + at.y + x.x + y.y))
        return;
      return {
        x: at.x,
        y: at.y,
        alongX: [x.x - at.x, x.y - at.y] as const,
        alongY: [y.x - at.x, y.y - at.y] as const,
      };
    },
    groundItemLabels: () => groundItems.labels(),
    /** Holds somebody on the station in a conversation; without `how` they go
     * back to their work. */
    holdPerson(...hold: Parameters<StationVessel["holdPerson"]>) {
      stationVessel?.holdPerson(...hold);
    },
    /** Lets somebody on the station say a line of a talk that the server runs. */
    tellPerson(next?: Parameters<StationVessel["tellPerson"]>[0]) {
      stationVessel?.tellPerson(next);
    },
    /** Only an enabled body in the current rendered crew can carry speech. */
    chatHead(id: string, self: boolean) {
      if (focusedBodyId || state.eva || state.dead || state.awaitingInterior)
        return;
      const root = self ? avatar : remoteCrew?.body(id)?.crew.root;
      if (!root?.isEnabled()) return;
      return pointOnScreen(
        root.getAbsolutePosition().add(new Vector3(0, 2.25, 0)),
      );
    },
    /** What people on the station say now: where above their heads on the
     * canvas, in CSS pixels. */
    speech() {
      const said = vesselPresented ? stationVessel?.speech() : undefined;
      if (!said?.length || focusedBodyId) return [];
      return said.flatMap(({ at, ...words }) => {
        const p = pointOnScreen(at);
        return p ? [{ ...words, ...p }] : [];
      });
    },
    /** Above the heads of these people of the station, in CSS pixels, if the player sees them. */
    heads(ids: Iterable<string>, withinM = 14) {
      const all = vesselPresented
        ? stationVessel?.heads(ids, withinM)
        : undefined;
      if (!all?.length || focusedBodyId) return [];
      return all.flatMap(({ id, at }) => {
        const p = pointOnScreen(at);
        return p ? [{ id, ...p }] : [];
      });
    },
    /** Projects a station-local coordinate (x, y, deck) into CSS screen pixels for scene speech bubbles. */
    projectStationPoint(x: number, y: number, deck = 0, heightM = 1.66) {
      if (!vesselPresented || !stationVessel || focusedBodyId) return undefined;
      const deckY =
        stationVessel.station.station.decks.get(deck)?.elevationM ??
        walkingElevation;
      const c = Math.cos(displayed.heading),
        s = Math.sin(displayed.heading);
      return pointOnScreen(
        new Vector3(x * c - y * s, deckY + heightM, -(x * s + y * c)),
      );
    },
    /** A point of the deck under the player, on the canvas in CSS pixels, in the frame of the ship
     * or station they stand in. Without a deck it is the one they walk on. */
    projectDeckPoint(x: number, y: number, deck?: number, heightM = 1.9) {
      if (focusedBodyId || state.dead || state.awaitingInterior)
        return undefined;
      const deckY =
          (deck === undefined
            ? undefined
            : stationVessel?.station.station.decks.get(deck)?.elevationM) ??
          (stationVessel ? avatar.position.y : walkingElevation),
        c = Math.cos(displayed.heading),
        s = Math.sin(displayed.heading);
      return pointOnScreen(
        new Vector3(x * c - y * s, deckY + heightM, -(x * s + y * c)),
      );
    },
    /** The sign of the door at this place of a station, as somebody in `room` sees it: its
     * box on the canvas in CSS pixels. */
    doorSign(room: string, x: number, y: number) {
      if (focusedBodyId || !vesselPresented) return;
      const all = stationVessel
        ?.doorBoard(room, x, y)
        ?.map((at) => pointOnScreen(at));
      if (!all?.every((p) => p)) return;
      const xs = all.map((p) => p!.x),
        ys = all.map((p) => p!.y),
        [left, top] = [Math.min(...xs), Math.min(...ys)];
      return {
        ...{ x: left, y: top },
        ...{ w: Math.max(...xs) - left, h: Math.max(...ys) - top },
      };
    },
    /** Heads of who may speak to the player, on the canvas in CSS pixels:
     * above the middle, and how high. */
    faces() {
      const all = vesselPresented ? stationVessel?.faces() : undefined;
      if (!all?.length || focusedBodyId) return [];
      return all.flatMap(({ top, chin }) => {
        const p = pointOnScreen(top),
          low = p && pointOnScreen(chin);
        return low ? [{ ...p, h: Math.max(0, low.y - p.y) }] : [];
      });
    },
    arriveFromRoster() {
      if (
        !crew ||
        !avatar.isEnabled() ||
        state.reducedMotion ||
        state.reducedFlash
      )
        return;
      arrivals.own();
      fastSnapshot?.invalidate();
    },
    /** Where the player looks, for what is meant when nothing is pointed at:
     * 0 is +Y, clockwise, radians. */
    playerFacing: () => -avatar.rotation.y,
    /** Where a thing and the player are on the canvas now, in CSS pixels. `box`
     * stands on the floor under the player, for what the picture does not know
     * by this id. Nothing for what is not in the picture. */
    objectOnScreen: (() => {
      const cache = createObjectOnScreenCache(screenBounds, besideRock);
      return (object: {
        id: string;
        box: SceneBox;
        /** The box is a part of the thing with this id. */
        part?: boolean;
      }) => {
        if (state.dead || state.awaitingInterior || focusedBodyId) {
          cache.clear();
          return {};
        }
        const { x, z } = avatar.position,
          y = arrivals.ownDeckY ?? avatar.position.y,
          floor = state.eva ? 0 : y,
          { box } = object,
          canvas = engine.getRenderingCanvas();
        const own = object.part
          ? undefined
          : object.id.startsWith("salvage:")
            ? pileBounds(object.id.slice("salvage:".length))
            : object.id.startsWith("asteroid:")
              ? asteroidBounds(object.id.slice("asteroid:".length))
              : stationVessel
                ? stationInspector.bounds(object.id)
                : prefabPicker?.bounds(object.id);
        return cache.read({
          viewProjection: scene.getTransformMatrix().m,
          shipWorld: shipRoot.getWorldMatrix().m,
          width: canvas?.clientWidth ?? 0,
          height: canvas?.clientHeight ?? 0,
          objectBounds: own ?? {
            min: [box[0], floor + box[2], -box[4]],
            max: [box[3], floor + box[5], -box[1]],
          },
          isAsteroid: object.id.startsWith("asteroid:"),
          playerX: x,
          playerY: y,
          playerZ: z,
          eva: !!state.eva,
        });
      };
    })(),
    /** A camera on the wall under the cursor. It offers nothing, but has a name. */
    cameraPointed() {
      const id = stationInspector.camera(),
        at = id && stationVessel?.cameras.placeOf(id);
      return at
        ? {
            id,
            box: [
              at.x - 0.25,
              at.y - 0.25,
              at.z - 0.25,
              at.x + 0.25,
              at.y + 0.25,
              at.z + 0.2,
            ] as SceneBox,
          }
        : undefined;
    },
    /** Whose attention is on the player on a station, now. */
    noticed: () =>
      vesselPresented && state.watch?.notices.length
        ? stationVessel?.noticed()
        : undefined,
    update(next: SceneState) {
      // Even a hidden planet can link a program or allocate a shadow map.
      // Give the helm, hatch and handover the first frames. An exterior door
      // left open must never hold up the next planet indefinitely (#1904).
      if (
        !firstFrame &&
        ((next.shipLogic?.outerOpen && !state.shipLogic?.outerOpen) ||
          !!state.eva !== !!next.eva ||
          !!next.seated !== !!state.seated ||
          next.interior !== state.interior)
      )
        resumePlanetShaders = performance.now() + QUIET_MS;
      if (!firstFrame && vesselPresented && state.interior && !next.eva) {
        const elsewhere = !next.awaitingInterior && isElsewhere(next);
        if (next.awaitingInterior) leaving = 0;
        if ((next.awaitingInterior || elsewhere) && lastPicture.take()) {
          if (elsewhere) {
            vesselPresented = false;
            stationGate = createStationGate();
          }
        }
      }
      // Between the rooms of a station and space, through an airlock: the same short fade both ways.
      const intoSpace =
          !!stationVessel &&
          vesselPresented &&
          state.interior &&
          !next.awaitingInterior &&
          (!!next.eva || !next.interior),
        // Hold the EVA picture across boarding only when the destination deck is
        // not already ready; an instant parked own-ship return needs no snapshot
        // copy or crossfade pass (zero extra shaders/frames).
        outOfSpace =
          !!state.eva &&
          !next.eva &&
          !!next.awaitingInterior &&
          (!!options.station ||
            !!doorstep ||
            !(
              next.mountShipId &&
              (evaReturn.readyFor(next.mountShipId) ||
                preparedDeck === next.mountShipId)
            ));
      if (!firstFrame && (intoSpace || outOfSpace)) {
        throughBay = intoSpace && atCurtain(state);
        throughLock = lastPicture.take();
      }
      if (next.furnishings) updateFurnishings(next.furnishings);
      // The ship was docked, or left its berth, since the deck was on screen last.
      if (
        next.interior &&
        !state.interior &&
        !stationVessel &&
        next.berthHeading !== orbitBerth
      ) {
        orbitBerth = next.berthHeading;
        orbit = firstDeckOrbit(false, next.heading, orbitBerth);
      }
      if (
        next.interior !== state.interior ||
        next.inspect !== state.inspect ||
        next.seated !== state.seated
      ) {
        fastSnapshot?.invalidate();
        flightActiveSet.invalidate();
      }
      const temporalNow = performance.now();
      if (
        invalidatesTemporalHistory(state, next, temporalNow - temporalStateAt)
      )
        antialiasing.resetHistory();
      temporalStateAt = temporalNow;
      if (!initialStateApplied) {
        initialStateApplied = true;
        playerCamera.reset();
        blend = next.interior ? 1 : 0;
        camera.alpha = cameraAlpha(next.heading, next.interior, orbit);
        camera.beta = next.interior ? RPG_BETA : next.inspect ? 0.6 : 0.015;
        options.onLoadStage?.("finishing");
      }
      if (next.mountShipId && next.mountShipId !== originShipId) {
        // Poses of two ships never blend. Restart in the new frame, keeping the
        // view around the body unless the body itself was moved elsewhere.
        if (originShipId && sameWorldPlace(state, next)) {
          playerCamera.rebase(displayed.heading - next.heading);
          // Through a gangway the picture keeps its direction, also one the player chose.
          orbit += next.heading - displayed.heading;
          orbitCarried =
            (next.berthHeading ?? state.berthHeading) !== undefined;
        } else playerCamera.reset();
        originShipId = next.mountShipId;
        deckCentre = { x: 0, y: 0 };
        flightMotion.receive(undefined, next, temporalNow);
        displayed.heading = next.heading;
        displayed.x = next.x;
        displayed.y = next.y;
        displayed.localX = next.localX;
        displayed.localY = next.localY;
        antialiasing.resetHistory();
      }
      flightMotion.receive(next.flightStamp, next, temporalNow);
      if (next.evaDocking || state.evaDocking)
        evaCollars.update(next.evaDocking?.collars ?? []);
      received = next;
      if (interiorScope) next = { ...next, ...interiorScope.rows(next) };
      // Shared exteriors have their own store, independent of the bodies in a frame.
      if (!!state.practice !== !!next.practice) {
        remoteShips = next.practice ? undefined : sharedExteriors;
        sharedExteriors?.group.setEnabled(!next.practice);
        flightActiveSet.invalidate();
        fastSnapshot?.invalidate();
      }
      state = next;
      if (firstFrame && !options.station)
        stationExteriors.prepareEntry(
          next.stations ?? [],
          next,
          docksNow?.stationId,
        );
      remoteCrew?.sync(next.crewmates ?? [], {
        x: next.localX,
        y: next.localY,
      });
      evaCrew?.sync(next.evaBodies ?? [], { x: next.localX, y: next.localY });
      if (next.screenPeople?.length && !screenCrew && !assetFailure) {
        screenCrew = createRemoteCrew(scene, shipRoot, {
          onMeshesChanged: () => refreshCrewPresentation(),
          tracers: false,
        });
        screenCrew.group.setEnabled(false);
      }
      screenCrew?.sync(next.screenPeople ?? []);
      stationExteriors.syncPeople(next.stationPeople ?? []);
      const selection =
        furnishingPreview?.active || shipCargo?.previewActive
          ? undefined
          : next.selectedObject;
      objects.select(selection);
      // A selection can arrive in the same update as a deck switch, before
      // the next render switches which authored geometry bank is enabled.
      if (selection && prefabPicker) {
        if (prefabView?.setFlightScale?.(Infinity)) {
          flightActiveSet.invalidate();
          fastSnapshot?.invalidate();
          antialiasing.resetHistory();
        }
        prefabView?.setInterior(state.interior);
        surfaceMarks?.pieces.onViewChanged();
      }
      prefabPicker?.select(selection);
      stationInspector.select(selection);
      combatFx?.sync(
        next.combatActions ?? [],
        next.interior ? next.selfCharacterId : undefined,
        next.crewmates ?? [],
        next.constructionDeckId,
        next.drones?.length ? droneActions(next.drones) : undefined,
      );
      combatFx?.syncEffects(next.itemEffects ?? []);
      arrivals.sync(
        next.arrivals ?? [],
        next.selfCharacterId,
        performance.now(),
      );
      medkitFx.sync(next.medkitUses ?? []);
      abilityFx.sync(next.abilityCues ?? []);
      placedGear.sync(next.interior ? (next.placedGear ?? []) : []);
      partMark.sync(next.abilityCues ?? []);
      if (
        next.surfaceMarks !== marksShown ||
        next.breakingPanes !== panesShown
      ) {
        marksShown = next.surfaceMarks;
        panesShown = next.breakingPanes;
        if (marksShown?.length || panesShown?.length || surfaceMarks) {
          ensureSurfaceMarks().show(
            marksShown ?? [],
            () => shipRoot,
            panesShown,
            () => (stationVessel ? shipRoot : vesselRoot),
          );
        }
      }
      faultGlow.sync(next.interior ? (next.faults ?? []) : []);
      const impact = combatFx ? undefined : next.combat?.impact;
      if (impact && lastImpactSequence === undefined)
        lastImpactSequence = impact.shotSequence;
      else if (impact && impact.shotSequence !== lastImpactSequence) {
        lastImpactSequence = impact.shotSequence;
        if (impact.kind !== "none")
          for (const mesh of impactFlash.play(impact.x, impact.y, 1.3))
            includeLocalGlowMesh(mesh);
      }
      objects.lights(next.objectLights ?? []);
      if (next.crewAppearance) customizeCrew(next.crewAppearance);
      heldItem?.setEmpty(!!next.combat?.empty);
      // A new view takes the button away; news in the same view leaves a click alone.
      if (drag?.turns && !viewTurns()) up();
    },
    /** The walking command being sent, or nothing. Moves only the drawn body. */
    setWalkCommand(command?: WalkCommand) {
      walkCommand = command;
      if (command?.dx || command?.dy) walkSettled = false;
    },
    /** The way over what stands before the own body: where it walks to, or looks. The server
     * asks the same question again and has the last word. */
    vaultAhead(): Vault | undefined {
      if (
        !state.interior ||
        state.eva ||
        state.seated ||
        state.dead ||
        state.awaitingInterior ||
        !state.walkSpeeds ||
        !vesselPresented ||
        ownVault.active
      )
        return undefined;
      const frame = acceptedWalkFrame(0);
      if (!frame) return undefined;
      const walks = !!(walkCommand?.dx || walkCommand?.dy);
      return findVault(
        frame,
        { x: displayed.localX, y: displayed.localY },
        walks
          ? Math.atan2(walkCommand!.dx, walkCommand!.dy)
          : -avatar.rotation.y,
        walks && walkCommand!.sprint && !state.crouched,
        (state.crewmates ?? []).map((mate) => ({
          x: mate.localX,
          y: mate.localY,
        })),
      );
    },
    /** Shows the own body going over an obstacle, ahead of the server's answer. */
    beginVault: (over: Vault) => ownVault.begin(over),
    cancelVault: () => ownVault.cancel(),
    /** The server has processed a movement command. `latest`: none was sent after it. */
    walkAnswered(moving: boolean, latest: boolean) {
      if (moving) walkAnswers++;
      else if (latest) walkSettled = true;
    },
    /** The ship or station in whose directions `screenToDeck` answers. */
    walkFloor: () => state.mountShipId,
    /** `heading` 0 gives the direction in the world instead of on the ship. */
    screenToDeck(
      horizontal: number,
      vertical: number,
      heading = state.heading,
    ) {
      return screenToDeck(horizontal, vertical, camera.alpha, heading);
    },
    customizeCrew,
    /** Look at the world without a body until `undefined` is given. */
    setFreeCamera(next: FreeCamera | undefined) {
      if (!next !== !freeCamera) {
        antialiasing.resetHistory();
        playerCamera.reset();
        focusedBodyId = undefined;
        up();
      }
      freeCamera = next;
    },
    /** A design that differs from the ship: its new pieces are shown, the ones it lost are not.
     * Undefined shows the ship as it is. */
    showLoosePieces(next: LooseShow | undefined) {
      if (next && prefabBinding)
        loosePieces ??= createLoosePieces(scene, shipRoot, () => {
          fastSnapshot?.invalidate();
          flightActiveSet.invalidate();
          antialiasing.resetHistory();
        });
      looseGone = next?.hidden;
      loosePieces?.show(next);
    },
    freeCameraView: createFreeCameraView(scene, camera, canvas, displayed),
    focusBody(id?: string) {
      const next =
        id && visibleBodies(performance.now()).some((body) => body.id === id)
          ? id
          : undefined;
      if (next && next !== focusedBodyId) observation.reset();
      if (next !== focusedBodyId) antialiasing.resetHistory();
      focusedBodyId = next;
      up();
    },
    /** Turn the view back as it first was, keeping the zoom: north up in space
     * and on a station, behind the ship aboard one. */
    straightenView() {
      up();
      evaTurn = 0;
      orbit = firstOrbit();
    },
    resetCamera() {
      antialiasing.resetHistory();
      focusedBodyId = undefined;
      observation.reset();
      up();
      flightZoom = initialFlightZoom;
      evaZoom = EVA_FLIGHT_ZOOM;
      evaTurn = 0;
      orbit = firstOrbit();
      zoom = initialDeckZoom;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      roomFire.dispose();
      stopLateFurniture();
      stopLateFiles();
      interiorScope?.dispose();
      interiorScope = undefined;
      parkedEvaRoot = undefined;
      worldPipelinePrewarm.dispose();
      firstFrameDrain.dispose();
      evaReturn.clear();
      vesselAhead.dispose();
      arrivals.dispose();
      lastPicture.release();
      vesselLifecycle.dispose();
      shipCargo?.dispose();
      shipRacks?.dispose();
      cabinLife?.dispose();
      objects.dispose();
      combatAim.dispose();
      shipLightBars.dispose();
      landingGear.dispose();
      sharedExteriors?.dispose();
      docks.dispose();
      buoys.dispose();
      jumpGates.dispose();
      jumpWaves.dispose();
      sensorPings.dispose();
      screenEffects.dispose();
      surround.dispose();
      fastSnapshot?.dispose();
      flightActiveSet.dispose();
      staticMaterials.dispose();
      opaqueDrawOrder.dispose();
      drawMeshCandidates.dispose();
      updateConstructionDoors = undefined;
      updateConstructionView = undefined;
      scene.onAfterAnimationsObservable.remove(combatObserver);
      repairDrones.dispose();
      berthDrones.dispose();
      jumpDrive.dispose();
      shipLamps.dispose();
      lampModels.dispose();
      arenaDrones.dispose();
      factoryScene.dispose();
      groundItems.dispose();
      targetView.dispose();
      shipMap.drop();
      stationExteriors.dispose();
      combatAim.dispose();
      pbrLights.dispose();
      localLights.dispose();
      scene.onNewMeshAddedObservable.remove(temporalMeshObserver);
      scene.onBeforeRenderObservable.remove(temporalGeometryObserver);
      contactShading.dispose();
      antialiasing.dispose();
      graphics.dispose();
      transmissionLifecycle.dispose();
      furnishingPreview?.dispose();
      objects.dispose();
      prefabPicker?.dispose();
      stationInspector.dispose();
      impactFlash.dispose();
      combatFx?.dispose();
      medkitFx.dispose();
      abilityFx.dispose();
      shipSkills.dispose();
      placedGear.dispose();
      spaceFinds.dispose();
      skillGear.dispose();
      partMark.dispose();
      faultGlow.dispose();
      fxPlayer?.dispose();
      ownJoined?.dispose();
      heldItem?.dispose();
      up();
      observer.disconnect();
      window.removeEventListener("blur", up);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("contextmenu", context);
      remoteCrew?.dispose();
      remoteCrew = undefined;
      evaCollars.dispose();
      evaTethers.dispose();
      salvagePiles.dispose();
      tractor?.dispose();
      mining.dispose();
      salvageDrones.dispose();
      evaCrew?.dispose();
      evaCrew = undefined;
      shipScreens.dispose();
      screenCrew?.dispose();
      screenCrew = undefined;
      ownEva?.dispose();
      ownEva = undefined;
      crewOutfit?.dispose();
      crew?.dispose();
      localGlow.dispose();
      localGlowOcclusion.dispose();
      flightEffects.dispose();
      environment.dispose();
      diagnostics.dispose();
      debugFeatures.dispose();
      disposeConstruction?.();
      prefabView?.dispose();
      deckLight.dispose();
      disposeConstruction = undefined;
      scene.dispose();
      engine.dispose();
    },
  };
}
