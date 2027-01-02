import { createPickupControls, type PickupControls } from "./pickup-controls";
import { aimRevision } from "./target-card";
import { terminalRows, type LockPanel } from "./lock-panel";
import { skillReaders } from "./skill-link";
import { createPlayerChat, type ChatActions } from "./player-chat";
import type { ChatNote } from "./chat-history";
export type { ChatNote } from "./chat-history";
export type { PlayerLine } from "./player-chat";
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import { askBeforeBinding } from "./item-binding";
import {
  aboveWords,
  drawMarker,
  edgeLayout,
  markerBounds,
  markRange,
  rangeLabel,
  type BearingMarker,
} from "./edge-markers";
import {
  reticleLayout,
  drawTargetReticle,
  moveCovered,
  resolveMarkers,
  reticleRevision,
  type ReadTargetFrames,
  type TargetVitals,
  type TrackedMarker,
} from "./target-reticle";
import {
  changedFields,
  flightHudDiff,
  changedReadings,
  windowPixels,
} from "./flight-diagnostics-hud";
import { createShipWindow, type OpenShipWindow } from "./ship-window";
import {
  createNetworkDiagnostics,
  type NetworkReading,
} from "./network-diagnostics";
export type { NetworkReading, SimulationStats } from "./network-diagnostics";
import type { FlightReading } from "./flight-diagnostics-model";
export type { FlightReading } from "./flight-diagnostics-model";
export type {
  OpenShipWindow,
  ShipWindowPart,
  ShipWindowReading,
} from "./ship-window";
import type { AudioMix } from "./settings/pages";
import {
  createSystemMenu,
  type MenuCommand,
  type MenuPage,
} from "./system-menu";
import type { SettingsProps } from "./settings/pages";
import {
  savedLabels,
  savedScale,
  saveLabels,
  saveScale,
} from "./settings/saved";
import { shipServices } from "./settings/ship-page";
import { createOnScreenKeyboard } from "./kit/forms/on-screen-keyboard";
import type { ActionId } from "./input/actions";
import {
  createTouchControls,
  touchHudRects,
  touchWindowRoom,
  touchRects,
  type TouchSituation,
} from "./input/touch-controls";
import {
  connectControls,
  createPlayerControls,
  type PlayerControls,
} from "./input/controls";
import type { InputHint } from "./kit/display/input-hint";
import { drawRescue, type RescueState } from "./rescue-panel";
export {
  listenToKeyboard,
  createPlayerControls,
  type ActionPress,
  type PlayerControls,
} from "./input/controls";
export { createBindings, type InputDevice } from "./input/bindings";
export {
  ACTION_IDS,
  PLAYER_ACTIONS,
  actionRow,
  type ActionId,
  type Situation,
} from "./input/actions";
import {
  createFactionWindow,
  type Factions,
  type FactionActions,
} from "./factions";
import {
  createGainMessage,
  createSkillsWindow,
  progressSummary,
  type ProgressActions,
  type ProgressState,
} from "./skills-window";
export type { ProgressState } from "./skills-window";
import {
  drawNoticeMeter,
  NOTICE_METER_H,
  drawWatched,
  noticeMeterLevel,
  noticeMeterWords,
  noticeMeterShows,
  type NoticeMeterState,
} from "./notice-meter";
export type { NoticeMeterState } from "./notice-meter";
export type { WarningView } from "./talk";
import {
  drawSpeechBubble,
  faceBox,
  speechRevision,
  speechRoom,
  type FaceOnScreen,
  type SpeechBubble,
} from "./speech-bubble";
export type {
  ChartedHarm,
  ChartLead,
  ChartStation,
  ChartView,
} from "./tactical-map";
export type { SpeechBubble } from "./speech-bubble";
import {
  createSceneOverlay,
  SCENE_SKIP_HOLD_MS,
  type SceneOverlay,
  type SceneOverlayView,
} from "./scene-overlay";
export { createSceneOverlay, SCENE_SKIP_HOLD_MS };
export type { SceneOverlay, SceneOverlayView };
import { type ContextNotice } from "./context-notice";
export type { ContextNotice } from "./context-notice";
import {
  aimReading,
  drawEnvelope,
  drawFireLines,
  fireLineRevision,
  drawPayload,
  payloadHeight,
  lockTarget,
  nearestContact,
  overlayRevision,
  type FireActions,
  type FireOverlay,
} from "./fire-control";
import {
  createTacticalMap,
  type ChartContact,
  type ChartPing,
  type ChartView,
  type Navigation,
  type Survey,
} from "./tactical-map";
import {
  drawHatchGuidance,
  hatchOffScreen,
  hatchRevision,
  type HatchCue,
} from "./hatch-guidance";
import {
  createDockingPanel,
  DOCKING_STRIP_H,
  dockingRevision,
  type DockingPanelActions,
  type DockingPanelState,
} from "./docking-panel";
import {
  readingsRevision,
  targetRevision,
  type TargetActions,
  type TargetHint,
} from "./target-window";
import { createCommsWindow } from "./comms-window";
export type { CommsContact } from "./comms-window";
export type {
  TargetActions,
  TargetHint,
  TargetReading,
  TargetView,
} from "./target-window";
import {
  attackQueueRect,
  drawAttackQueuePanel,
  type AttackQueueActions,
  type AttackQueueHudState,
} from "./attack-queue";
export type {
  AttackQueueActions,
  AttackQueueHudState,
  AttackQueueTargetView,
} from "./attack-queue";
import { drawStepper, drawBearing } from "./glass-controls";
import type { CanvasServiceView } from "./ship-systems";
import {
  drawShipTrouble,
  SHIP_TROUBLE_LINE_H,
  SHIP_TROUBLE_W,
  type ShipTroubleState,
} from "./ship-trouble";
import { createKitGalleryWindow } from "./kit/gallery-window";
import { onboardingCopy } from "./onboarding-copy";
import { COMBAT_CURSOR } from "./combat-cursor";
import {
  drawSharedEntry,
  sharedEntryHeight,
  type SharedEntryState,
  type SharedEntryActions,
} from "./shared-entry";
import {
  dismissGroundLootMenu,
  drawGroundLoot,
  groundLootRevision,
} from "./ground-loot";
import type { GroundItemLabel } from "@sidereal/render/ground-items";
import type { LocalLightLimit } from "@sidereal/render/local-light-budget";
import {
  stationIdleInput,
  type QualityControls,
  type Preset,
} from "@sidereal/render/render-quality";
import {
  createWindowRow,
  placeWindowRow,
  windowCells,
  type WindowRowActions,
  type WindowRowNews,
} from "./window-row";
import { shipSpeed, drawHelmStrip, helmStripRect } from "./helm-strip";
import {
  drawStripCells,
  drawStripRule,
  type StripCell,
} from "./kit/display/strip";
import type {
  AntialiasingSettings,
  AntialiasingSnapshot,
} from "@sidereal/render/antialiasing-settings";
import type { GraphicsSettings } from "@sidereal/render/graphics-settings";
import type {
  RenderBackendChoice,
  RenderBackendSnapshot,
} from "@sidereal/render/render-backend";
import {
  createObjectDetailsUI,
  drawObjectActions,
  objectActionEnabled,
  type ObjectDetailsState,
  type ObjectDetailsActions,
} from "./object-details";
export type {
  ObjectDetailsState,
  ObjectDetailsActions,
  ObjectPlacementState,
} from "./object-details";
import {
  DESTINATION_STRIP_H,
  destinationPagination,
  drawDestinationStrip,
} from "./destinations";
import {
  createInventoryUI,
  type InventoryState,
  type InventoryActions,
} from "./inventory";
import {
  createPlayerTrade,
  type PlayerTrade,
  type TradeIntent,
} from "./player-trade";
export type { InventoryState, InventoryActions } from "./inventory";
import {
  resolveCrewAppearance,
  mergeCrewAppearance,
  CREW_OUTFITS,
  type CrewAppearance,
} from "@sidereal/render/crew/appearance";
import type { Scene } from "@babylonjs/core/scene";
import {
  CanvasUI,
  type InputNear,
  type MovingMark,
  palette,
  visualStateEqual,
  type CanvasUIPaintMetrics,
  type WindowLooks,
} from "./toolkit";
import { sceneSurface } from "./scene-surface";
import { FLY_TO_TASK, taskToFlyTo } from "./task-course";
import {
  createTalkWindow,
  drawQuestTracker,
  lessonKeys,
  drawWarning,
  drawWorkMark,
  workMarkRect,
  questNumbers,
  questRevision,
  type QuestNoticeView,
  type QuestView,
  type TalkActions,
  type TalkView,
  type TalkWindowOptions,
  WARNING_H,
  warningRect,
  warningRevision,
  type WorkMark,
  workMarkRevision,
  type WarningView,
} from "./talk";
import {
  airlockCountdown,
  drawAirlockStatus,
  type AirlockStatus,
} from "./airlock-status";
export { airlockCountdown, type AirlockStatus } from "./airlock-status";
import {
  drawStationLiftPanel,
  drawStationStaffButton,
  stationLiftPanelHeight,
  type StationLiftPanelState,
  type StationStaffControl,
  type StationWayNotice,
} from "./station-lift";
import {
  drawWayChip,
  drawWayLine,
  WAY_CHIP,
  WAY_LINE,
  wayChipWidth,
  wayMessage,
  WAY_MESSAGE,
  dismissWay,
  wayRevision,
  wayShown,
} from "./way-notice";
import {
  drawHangarPanel,
  hangarPanelHeight,
  type HangarPanelState,
} from "./hangar-panel";
import { breathCount, nearbyEvaGear, type EvaReserves } from "./eva-reserves";
import { isVisoredHelmet } from "@sidereal/content/crew-wardrobe";
import type { CrewStatus } from "./character-sheet";
import { drawMeterBar } from "./kit/charts/meters";
import { drawStatusDot } from "./kit/display/badge";
import { buttonWidth, drawButton, drawIconButton } from "./kit/display/button";
import {
  alarmRect,
  drawAlarm,
  drawPlate,
  drawShade,
  freeAlarmPlace,
  onPicture,
  type Alarm,
  type AlarmPlace,
} from "./kit/display/hud";
import { createKnownKeys } from "./input/known-keys";
import { drawShipRing } from "./ship-ring";
import { drawNextStep } from "./talk/next-step";
import { talkMarker } from "./talk/quest-marker";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawInputHint, hintWidth, hintWords } from "./kit/display/input-hint";
import { drawText, textWidth, nameText } from "./kit/display/text";
import { bannerHeight, drawBanner } from "./kit/overlays/toast";
import { freePlace } from "./free-place";
import { applyQuality } from "./settings/options";
import { gameMessages } from "./game-messages";
import {
  drawMessage,
  drawMessageLine,
  drawMessageSign,
  drawMessageRing,
  drawMessageRow,
  messagesShown,
  unfoldMessage,
  messageWidth,
  type Message,
} from "./message-line";
import {
  combatSupplyLine,
  type ReloadReading,
  createCombatFeedback,
  type CombatHitFeedback,
  type BodyCompass,
  type StruckFeedback,
  type VitalsFeedback,
  deathRect,
} from "./combat-feedback";
export { carriedRefills } from "./combat-feedback";
export type {
  BodyCompass,
  CombatHitFeedback,
  StruckFeedback,
  VitalsFeedback,
} from "./combat-feedback";
import { stillOffered, type RearmIntent } from "./ship-rearm";
import {
  actionTipSize,
  overActionTip,
  drawActionTip,
  type ActionTipRow,
} from "./kit/overlays/action-tip";
import {
  actionBarRect,
  contextHudRects,
  ringBarRect,
  helmRingRect,
  tabletLift,
  showsRings,
  sidePanelRect,
  helmBarRect,
  playerStatusRect,
} from "./action-bar";
import type { AbilitySeat } from "@sidereal/content/progression";
import {
  abilityOnKey,
  drawHelmAbilities,
  helmAbilityPlaces,
  hasHelmAbilities,
} from "./ability-bar";
import { drawEffectStatus, type EffectStatus } from "./effect-status";
import { drawMedkitHud, medkitName, medkitPanel } from "./medkit-hud";
import {
  drawHudStatus,
  drawTouchStatus,
  darkReading,
  drawShipActions,
  incomingAlarm,
  shipActionRects,
  selectShipWeapon,
  type ShipWeaponGroup,
  type HelmAim,
  asksForGuns,
  shipHudContext,
  type ShipHudState,
} from "./ship-hud";
import { createDiagnosticsUI } from "./diagnostics";
import { followPageNotice, holdPageNotice, pageNotice } from "./notice";
import { setWorkArea } from "./work-area";
import {
  createHealthWatch,
  drawAlertStrip,
  presses,
  type AlertCell,
} from "./alert-strip";
import { createRest, drawBarTitle, type BarBadge } from "./bar";
import type { RingTimer } from "./kit/display/ring-timer";
export type { BarBadge };
export { groupModes, type GroupMode, type BatterySlot } from "./fire-control";
import { drawYou, showsBeside, showsYou, youRect } from "./you";
import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import { contains, destinationBearing, overlaps, type Rect } from "./layout";
import {
  createAnchorHold,
  createPointHold,
  LABEL_DRIFT_PX,
} from "./label-hold";

/** How long the note about the guns of the ship stands. */
const GUNS_NOTE_S = 4;
export { gameplayIntent, steeringOf } from "./layout";
export {
  dialogLayout,
  isEditableTarget,
  visualStateEqual,
  type CanvasDialogAction,
  type CanvasDialogOptions,
  type CanvasPointerType,
  type CanvasUIPaintMetrics,
  type GridNavigation,
} from "./toolkit";
export {
  contextMenuLayout,
  createContextMenu,
  drawItemActions,
  itemActionLayout,
  type ContextMenuLayoutOptions,
  type ContextMenuOpenRequest,
  type ContextMenuPlacement,
  type DrawItemActionsOptions,
  type ItemAction,
} from "./item-actions";
export { WindowStack, type FloatingWindow } from "./windows";
export {
  createWindowManager,
  type ManagedContextMenuRequest,
  type ManagedWindowHeaderAction,
  type ManagedWindowRenderContext,
  type ManagedWindowSpec,
  type WindowManagerDrawOptions,
  type WindowManagerOptions,
} from "./window-manager";
export {
  canvasControlState,
  controlAction,
  controlCornerCut,
  isGlassControlInteractive,
  resolveGlassInteractionState,
  type CanvasControlState,
  type GlassInteractionState,
  type GlassResolvedInteraction,
} from "./component-state";
export {
  drawGlassMedia,
  drawGlassMediaFrame,
  fitMediaRect,
  resolveGlassMediaStatus,
  type GlassImageLike,
  type GlassMediaDrawContext,
  type GlassMediaDrawHook,
  type GlassMediaFrameOptions,
  type GlassMediaOptions,
  type GlassMediaSource,
  type GlassMediaStatus,
} from "./glass-media";
export {
  createGlassFocusRing,
  drawGlassFocusRing,
  formatGlassAriaLabel,
  nextFocusableIndex,
  spatialFocusTarget,
  type GlassA11yMeta,
  type GlassControlRole,
  type GlassFocusGroupOptions,
  type GlassFocusItem,
  type GlassInputModality,
} from "./glass-focus";
/** A canvas service window the system menu can open (account, ship systems…). */
export type MenuService = { id: string; label: string };
/** Where the followed quest leads on this deck, and how far that is in metres. */
export interface QuestGuide {
  waypoint?: boolean;
  /** Not the quest but the destination that the player set on the map. */
  chosen?: boolean;
  x: number;
  y: number;
  distance: number;
  label: string;
  /** The player, and the person it leads to: the mark stands over them, never on them. */
  bodies?: readonly Rect[];
  /** The sign of the door it is at: the mark stands over it or beside it, never on its words. */
  sign?: Rect;
}
/** So long the game says how a weapon comes up. */
const NEW_PLAYER_LEVEL = 3;
/** Parts of the picture that are painted alone, see `CanvasUI.piece`: the plate of the readings, the
 * labels of things on the floor, and what stands beside an object or a person. */
const READINGS = "readings",
  HELM = "helm",
  GROUND = "ground",
  BESIDE = "beside",
  WATCHED = "watched",
  ALARM = "alarm",
  /** What the player has to do next, with its way and its time. */
  JOB = "job";
/** Nobody reads a number faster than ten times a second. */
const READABLE_MS = 100;
/** Map distances and ETA update about once a second when nothing on the chart moved a pixel. */
const CHART_WORDS_MS = 1000;
export type GameUIState = {
  tactical?: Navigation;
  markerTarget?: { x: number; y: number; key?: string; vitals?: TargetVitals };
  /** A ship that warns or attacks this one, to be found before it is locked, or what is left of it. */
  threat?: { x: number; y: number; key: string; name: string; wreck?: boolean };
  /** Where the ship comes out of supercruise, or to a stand, when the pilot lets go now. */
  letGo?: Pick<BearingMarker, "lines" | "alert"> & {
    x: number;
    y: number;
    label: string;
  };
  /** Where the job of the player leads, and what to do there. */
  objective?: { x: number; y: number; lines?: readonly string[] };
  /** For somebody in space: the ways inside, in world metres from them. */
  airlocks?: readonly { dx: number; dy: number; label: string }[];
  factions?: Factions;
  /** Own level, skills and points (#471). Absent until the server has sent them. */
  progress?: ProgressState;
  zones?: readonly string[];
  /** The ship flies itself: goal and time left, for everybody aboard. */
  autopilot?: string;
  contextNotice?: ContextNotice;
  dockingNotice?: string;
  /** Damage of the ship around the player, worst first, and the repair going on. */
  shipTrouble?: ShipTroubleState;
  accountKind?: "oidc" | "development";
  /** Account page: signed-in name, status line and whether a character transfer applies. */
  account?: { name: string; note: string; transfer: boolean };
  /** The page of the ship: canvas ship service windows currently available. */
  vesselServices?: readonly MenuService[];
  /** True when the server grants this account developer/admin rights. */
  isAdmin?: boolean;
  sharedEntry?: SharedEntryState;
  characterAppearance?: CrewAppearance;
  biography?: () => import("./entry-background").SheetBiography | undefined;
  audio?: AudioMix;
  /** What the sliders of the sound go back to. */
  audioUsual?: AudioMix;
  graphics?: GraphicsSettings;
  antialiasing?: AntialiasingSnapshot;
  localLightLimit?: LocalLightLimit;

  combat?: {
    enabled: boolean;
    active: boolean;
    weaponName: string;
    definitionId?: string;
    spares?: number;
    energy: number;
    capacity: number;
    shotCost: number;
    /** What a stopped reload left with the gun (Half Load). */
    kept?: number;
    /** Second line: the weapon's mode, or "not yet usable" for held tools. */
    note?: string;
    /** The reload that runs now. */
    reload?: ReloadReading;
    /** The latest accepted shot's authoritative result (damage number feedback). */
    lastHit?: CombatHitFeedback;
  };
  /** Own authoritative health (own_character_vitals). */
  vitals?: VitalsFeedback;
  /** The sides that the last hits came from (own_struck). */
  struck?: StruckFeedback;
  /** Fires, stuns and shields at work on the player. */
  effects?: readonly EffectStatus[];
  suit?: CrewStatus["suit"];
  flightTelemetry?: { id: string; read(): FlightReading };
  /** The ship under the feet of this player is their own: nobody else may name it. */
  ownsShip?: boolean;
  networkTelemetry?: () => NetworkReading | undefined;
  shipHud?: ShipHudState;
  trade?: PlayerTrade;
  inventory?: InventoryState;
  objectDetails?: ObjectDetailsState;
  /** The ship under the player lacks air (#1563). */
  rescue?: RescueState;
  /** `note`: nothing is wrong, so show the reason alone. */
  suitWarning?: {
    reason: string;
    danger: boolean;
    due: bigint;
    note?: boolean;
    /** Seconds this character can hold their breath. */
    breathS?: number;
  };
  objectMenuAt?: { x: number; y: number };
  /** Something chest-high stands before the player, with free floor behind it. */
  vaultPrompt?: boolean;
  /** What somebody offers the player with a skill (#471, #1465), and the words of the button. */
  offer?: {
    characterId: string;
    ability: string;
    name: string;
    label: string;
  };
  /** What the running skill of the player does (#471). */
  skillNote?: string;
  /** On a station: the panel of the lift the player stands in. */
  stationLift?: StationLiftPanelState;
  /** On a station: why the door or gate in front stays shut. At the helm: that
   * a station holds this ship for an attacker. */
  stationNotice?: StationWayNotice;
  stationAttackReport?: {
    id: string;
    name: string;
    startedMs: number;
    place?: { x: number; y: number; gate: boolean };
  };
  /** On a station, for its staff: the lock or gate in reach. */
  lockPanel?: LockPanel;
  stationStaff?: StationStaffControl;
  /** At the lock of a ship's own hangar. */
  stationHangar?: HangarPanelState;
  airlock?: AirlockStatus;
  /** Outside the hull (EVA, wiki Systems/EVA): status line, controls and key offers. */
  eva?: {
    reserves?: EvaReserves;
    label: string;
    help: string;
    /** M would lock the boots onto the hull under the body. */
    maglock: boolean;
    walkingOnPad?: boolean;
    /** Far from the own ship: B starts the rescue beacon. */
    stranded: boolean;
    beacon: boolean;
    /** The stabiliser is off: the body keeps its drift. */
    free?: boolean;
  };
  /** Compact targeting-computer attack queue at the helm (#3182). */
  attackQueue?: AttackQueueHudState;
  status: string;
  error: string;
  modelStatus: string;
  hasActor: boolean;
  connected: boolean;
  actorName: string;
  shipName: string;
  /** Aboard a station, whose name `shipName` holds then. */
  stationAboard?: boolean;
  /** New character waiting for a ship assignment. */
  awaitingShip?: boolean;
  seated: boolean;
  resting?: boolean;
  interior: boolean;
  speed?: number;
  heading?: number;
  mass?: number;
  x?: number;
  y?: number;
  /** Somebody on a spacewalk is here, not where their ship is: the marks at the edge point and
   * count from here. */
  floating?: { x: number; y: number };
  pending: boolean;
  reducedMotion: boolean;
  /** Signal lights hold still and gunfire is dimmer. */
  reducedFlash: boolean;
  /** Strength of the full screen effects, 0..1. */
  effectAmount?: number;
  /** A shut visor or a helm that can show it. */
  nightVision?: boolean;
  /** Wears or holds something with a lamp. */
  lamp?: boolean;
  /** People on stations make short remarks. */
  chatter?: boolean;
  floorDirections?: boolean;
  /** What the windows wear. Without it all have the framed look of the game. */
  windowLooks?: WindowLooks;
  /** One line in space about what could be done next. */
  ideas?: boolean;
  destinations: {
    appearance?: string;
    id: string;
    name: string;
    kind: string;
    x: number;
    y: number;
    /** So far reaches the radiation of a star. */
    radiationM?: number;
  }[];
};
/** What a pilot can choose as a destination: first the stations and jump gates, then the bodies. */
function navigationPlaces(state: GameUIState) {
  return [
    ...(state.tactical?.stations ?? [])
      .filter(({ id }) => id !== state.tactical?.onStation?.stationId)
      .map((place) => ({ ...place, place: true })),
    ...state.destinations.map((body) => ({ ...body, place: false })),
  ];
}
/** Beside the bars at the top there is picture too: what is up there has its tooltip under them. */
export function belowTopHud(r: Rect, bottom: number): Rect {
  const y = r.y + r.h / 2;
  return y >= 0 && y < bottom ? { ...r, y: bottom - r.h / 2 } : r;
}
/** What stands in the tooltip beside an object. Places are on the canvas, in
 * CSS pixels. */
export interface ObjectTipState {
  /** Of the object, so that the window about it shows the same rows. */
  id?: string;
  name: string;
  /** Under the name, when it was asked for. */
  note?: string;
  rows: readonly ActionTipRow[];
  /** The way out of the own seat or the helm, at its fixed place while something else is shown. */
  leave?: ActionTipRow;
  /** Nobody asked for it: only what the key does. */
  brief: boolean;
  /** It offers nothing: only its name. */
  named?: boolean;
  accent?: string;
  /** Nothing while the object is out of the picture. */
  anchor?: Rect;
  /** What must stay in sight: the player's own character. */
  avoid?: readonly Rect[];
}
export type GameUIActions = FireActions &
  FactionActions &
  ProgressActions & {
    /** Keys, controller and touch buttons, shared with the game loop. */
    controls?: PlayerControls;
    /** Flushes pending state before a controller button poll evaluates guards. */
    beforePadButton?: () => void;
    chat?: ChatActions;
    /** The Ship Hall runs this same helm on an isolated canvas above the design. */
    practice?: { seconds(): number; leave(): void; release(): void };
    waypoint?(point?: { x: number; y: number }): void;
    autopilot?(): void;
    scannerBearings?(): readonly {
      shipId: string;
      x: number;
      y: number;
      hostile: boolean;
    }[];
    chartContacts?(): ChartContact[];
    /** Sensor pings on their way now: metres they have gone, and their light, 1 to 0. */
    chartPings?(): readonly ChartPing[];
    chartHull?(kind: "ship" | "sentinel"): HTMLCanvasElement | undefined;
    chart?(
      characterId: string,
      systemId: string,
      invalidate: () => void,
    ): Survey | undefined;
    /** To a station, a jump gate or the point of a task: the way there, and the autopilot when the player may fly. */
    courseTo?(to: string | { x: number; y: number }): void;
    /** A course to another star system; nothing: no course. */
    starCourse?(systemId: string | undefined): void;
    /** Keeps how the chart was left beyond this page. */
    chartView?: {
      read(): ChartView | undefined;
      save(view: ChartView): void;
    };
    sharedEntry?: SharedEntryActions;
    groundItems?: () => readonly GroundItemLabel[];
    markerBasis?: () =>
      { alpha: number; scale: number; heading: number } | undefined;
    /** Project tracked contacts and points with the displayed camera. */
    targetFrames?: ReadTargetFrames;
    hatchGuidance?: () => readonly HatchCue[];
    pickups?: PickupControls;
    /** Normalized canvas-relative CSS pixels, once per drag release. */
    attackBox?: (box: Rect) => void;
    droneBox?: (box: Rect) => void;
    /** Salvage that the beam of the suit reaches. */
    salvageGuidance?: () => readonly HatchCue[];
    bodyCompass?: BodyCompass;
    /** The free tow for a ship without air. */
    callTow?: () => void;
    /** The jump drive of the own ship, read each frame. Stations and gates are targets. */
    docking?: DockingPanelActions & {
      read(): DockingPanelState | undefined;
    };
    /** What is selected in space: its state, its numbers and its actions. */
    target?: TargetActions;
    /** Skip, clear or focus targets in the onboard ship computer attack queue (#3182). */
    attackQueue?: AttackQueueActions;
    /** Whose attention is on the player on a station, read each frame. */
    noticed?: () => NoticeMeterState | undefined;
    /** What somebody shouts at the player, with the time they give; read each frame. */
    warning?: () => WarningView | undefined;
    /** What people near by say now, above their heads. */
    speech?: () => readonly SpeechBubble[];
    /** Heads of who may speak: the tooltip beside an object keeps off them. */
    faces?: () => readonly FaceOnScreen[];
    /** Their short remarks, on or off. */
    chatter?: (on: boolean) => void;
    floorDirections?: (on: boolean) => void;
    windowLooks?: (on: boolean) => void;
    /** The line in space about what could be done next, on or off. */
    ideas?: (on: boolean) => void;
    /** The talk with a person (#879): it takes the place of the action bar. */
    talk?: TalkActions & TalkWindowOptions & { read(): TalkView | undefined };
    /** Active scripted station scene (#876): fade curtain, title and always-skippable control. */
    scene?: () => SceneOverlayView | undefined;
    /** People near by who have work for the player, above their heads (#879). */
    workMarks?: () => readonly WorkMark[];
    /** The quests, of which the followed ones show at the edge. */
    quests?: () => readonly QuestView[];
    /** How far the ship is with its berth, for the keys of the first job. */
    berth?: () =>
      Pick<DockingPanelState, "phase" | "control" | "flies"> | undefined;
    /** "Step done", for a few seconds. */
    questNotice?: () => QuestNoticeView | undefined;
    readStationAttack?: (id: string) => void;
    /** Follow or stop following one, and let the marker lead to one, at the edge of the screen. */
    questTracker?: { follow(id: string): void; choose(id: string): void };
    /** The quest window at one lead. */
    openLead?: (id: string) => void;
    /** What the followed quest points at on the deck, in CSS pixels of the canvas. */
    questGuide?: () => QuestGuide | undefined;
    audio?: (patch: Partial<AudioMix>) => void;
    sound?: (cue: "open" | "close" | "click" | "scan") => void;
    graphics?: (patch: Partial<GraphicsSettings>) => void;
    antialiasing?: (patch: Partial<AntialiasingSettings>) => void;
    readAntialiasing?: () => AntialiasingSnapshot | undefined;
    readRenderBackend?: () => RenderBackendSnapshot | undefined;
    renderBackend?: (value: RenderBackendChoice) => void;
    applyRenderBackend?: () => void;
    localLightLimit?: (limit: LocalLightLimit) => void;
    readQuality?: () => QualityControls | undefined;
    qualityHint?: () => Preset | undefined;
    combat?: () => void;
    readHelmAim?: () => HelmAim | undefined;
    rearmShip?: (intent: RearmIntent) => void;
    /** Press a learned skill (#471). The server decides what it does. */
    useAbility?: (ability: string) => void;
    readyAbility?: (ability: string, slot: number) => void;
    acceptOffer?: (characterId: string, ability: string) => void;
    /** While dead: come back at this beacon (Rally Point), or as usual. */
    comeBackAt?: (beaconId: string, yes: boolean) => void;
    /** Patch a broken part or a hole by hand; the id is that of its trouble. */
    patchShip?(targetId: string): void;
    cancelShipRepair?(): void;
    /** Repair drones of the ship or the station. */
    repairDrones?(
      order: "send" | "resume" | "stop" | "pay",
      credits?: number,
    ): void;
    /** Stop the medkit in use. The medkit is kept. */
    cancelMedkit?: () => void;
    selectShipWeapon?: (group: ShipWeaponGroup) => void;
    defense?: () => void;
    dark?: () => void;
    ping?: () => void;
    /** Front lights or spot light of the ship, on or off. */
    lamps?: (kind: "front" | "spot") => void;
    cruise?: () => void;
    supercruise?: () => void;
    /** Open a canvas service window by id ("account", "ship-systems", …). */
    openService?: (id: string) => void;
    readService?: () => CanvasServiceView | undefined;
    /** The map of the station that the player stands on, and of those they remember. */
    stationMap?: {
      /** On foot on a station: the key for the map opens and closes this one. False: the map of space. */
      toggle(): boolean;
      /** They have a map of this station. */
      knows(stationId: string): boolean;
      open(stationId: string): void;
    };
    /** Close the open canvas service window; true when one was open. */
    closeService?: () => boolean;
    /** Back to the list of characters. */
    changeCharacter?: () => void;
    signOut?: () => void;
    trade?: (intent: TradeIntent) => void;
    inventory?: InventoryActions;
    objectDetails?: ObjectDetailsActions;
    /** Reads the own ship for its window, only while that is open. */
    shipWindow?: OpenShipWindow;
    /** Pages on glasses in the world, used from where the player stands. */
    nearPage?: InputNear;
    /** Once in every frame, before anything is read. */
    eachFrame?: () => void;
    /** The object the player means and what it offers, read each frame. */
    objectTip?: () => ObjectTipState | undefined;
    /** One of its rows was clicked. */
    objectAction?: (id: string) => void;
    /** Over what stands in the way. */
    vault?: () => void;
    chooseLiftDeck?: (liftId: string, deck: number) => void;
    /** Staff lock a door or close a gate, or give it free. */
    operateLock?: (target: string, action: string) => void;
    useLockReader?: (
      target: string,
      action: "Use code" | "Use card",
      input: string,
    ) => void;
    setStationLock?: (control: StationStaffControl, shut: boolean) => void;
    chooseHangar?: (shipId: string) => void;
    letIntoHangar?: (
      shipId: string,
      characterId: string,
      allowed: boolean,
    ) => void;
    diagnostics?: (enabled: boolean) => RenderDiagnostics | undefined;
    frameReport?: {
      label(): string;
      jumpLabel?(): string;
      start(travel?: boolean): boolean;
    };
    frameCapture?: import("@sidereal/render/diagnostics").CaptureControls;
    diagnosticsToggle?: (key: import("./diagnostics").DebugFeature) => void;
    diagnosticsReset?: () => void;
    diagnosticsQuality?: (
      patch: Partial<import("@sidereal/render/render-quality").RenderQuality>,
    ) => void;
    view: () => void;
    enter: (name: string) => void;
    rename: (name: string) => void;
    motion: (reduced: boolean) => void;
    flash: (reduced: boolean) => void;
    effectAmount?: (amount: number) => void;
    camera: () => void;
    focusDestination: (id?: string) => void;
    crew: (appearance: CrewAppearance) => void;
    dismiss: () => void;
    retry: () => void;
  };
/**
 * Stable action proxy that dispatches every invocation through the latest
 * action object while preserving optional-method presence checks.
 * This ensures skipped unchanged repaints never leave stale closures in hits.
 */
const NOWHERE: Rect = { x: 0, y: 0, w: 0, h: 0 };
function createLiveActionProxy<T extends object>(read: () => T | undefined): T {
  const wrappers = new Map<PropertyKey, (...args: unknown[]) => unknown>();
  return new Proxy({} as T, {
    get(_target, prop) {
      const target = read();
      if (!target) return undefined;
      const value = Reflect.get(target, prop);
      if (typeof value !== "function") return value;
      let wrapper = wrappers.get(prop);
      if (!wrapper) {
        wrapper = (...args: unknown[]) => {
          const latest = read();
          const fn = latest ? Reflect.get(latest, prop) : undefined;
          return typeof fn === "function"
            ? Reflect.apply(fn, latest, args)
            : undefined;
        };
        wrappers.set(prop, wrapper);
      }
      return wrapper;
    },
    has(_target, prop) {
      const target = read();
      return !!target && prop in target;
    },
    ownKeys() {
      const target = read();
      return target ? Reflect.ownKeys(target) : [];
    },
    getOwnPropertyDescriptor(_target, prop) {
      const target = read();
      if (!target) return undefined;
      const desc = Reflect.getOwnPropertyDescriptor(target, prop);
      return desc ? { ...desc, configurable: true } : undefined;
    },
  });
}
export function createGameUI(
  canvas: HTMLCanvasElement,
  scene: Scene | undefined,
  initial: GameUIState,
  initialActions: GameUIActions,
) {
  let currentActions = initialActions;
  const actions = createLiveActionProxy(() => currentActions);
  const liveObjectDetailsActions = createLiveActionProxy(
    () => currentActions.objectDetails,
  );
  const liveSharedEntryActions = createLiveActionProxy(
    () => currentActions.sharedEntry,
  );
  const ui = new CanvasUI(
    canvas,
    scene && sceneSurface(scene),
    scene
      ? undefined
      : { label: "Practice flight", scopedInput: true, allowPhone: true },
  );
  const tradeWindow = createPlayerTrade(ui, (intent) =>
    currentActions.trade?.(intent),
  );
  createOnScreenKeyboard(ui).attach();
  /** On a phone a question is a card over the game, no page of its own. */
  const tradeAsks = () =>
    !!ui.phone &&
    !!state.trade &&
    !!(state.trade.message || state.trade.expires);
  const trading = () => !!state.trade && !tradeAsks();
  const chat = initialActions.chat && createPlayerChat(ui, initialActions.chat);
  const canChat = () =>
    !!chat &&
    !trading() &&
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    !talking() &&
    !currentActions.scene?.() &&
    !state.objectMenuAt;
  const viewportChanged = () => {
    if (chat?.open() || (ui.phone && state.trade)) ui.invalidate();
  };
  globalThis.visualViewport?.addEventListener("resize", viewportChanged);
  globalThis.visualViewport?.addEventListener("scroll", viewportChanged);
  const controls = initialActions.controls ?? createPlayerControls();
  const knownKeys = createKnownKeys(
    (() => {
      try {
        return globalThis.localStorage;
      } catch {
        return undefined;
      }
    })(),
  );
  controls.pressed = (id) => {
    if (knownKeys.use(id)) change();
  };
  ui.reducedMotion = () => state.reducedMotion;
  ui.reducedFlash = () => state.reducedFlash || state.reducedMotion;
  ui.beforePadButton = () => currentActions.beforePadButton?.();
  const liveInventoryActions = askBeforeBinding(
    ui,
    createLiveActionProxy(() => currentActions.inventory),
    () => state.inventory,
  );
  const diagnostics = createDiagnosticsUI(
    ui,
    (enabled) => currentActions.diagnostics?.(enabled),
    actions.diagnosticsToggle || actions.diagnosticsReset
      ? {
          capture: actions.frameCapture,
          frameReport: () =>
            state.isAdmin ? currentActions.frameReport : undefined,
          toggle: actions.diagnosticsToggle,
          reset: actions.diagnosticsReset,
          quality: actions.diagnosticsQuality,
          backend: () => {
            const backendState = currentActions.readRenderBackend?.();
            return backendState &&
              currentActions.renderBackend &&
              currentActions.applyRenderBackend
              ? {
                  state: backendState,
                  set: (value: RenderBackendChoice) => {
                    currentActions.renderBackend?.(value);
                    ui.invalidate();
                  },
                  apply: () => currentActions.applyRenderBackend?.(),
                }
              : undefined;
          },
        }
      : undefined,
  );
  /** The window of a target shows the thing itself in this paint, and did in the last. */
  let pictured = false,
    wasPictured = false;
  const objectDetails = initialActions.objectDetails
    ? createObjectDetailsUI(
        ui,
        createLiveActionProxy(
          () =>
            currentActions.objectDetails && {
              ...currentActions.objectDetails,
              choose: currentActions.objectAction,
              live: (id: string, at: Rect, seen: Rect) => {
                const shown =
                  currentActions.objectDetails?.live?.(id, at, seen) ?? false;
                pictured ||= shown;
                return shown;
              },
            },
        ),
        () => targetActions(),
      )
    : undefined;
  /** With a controller the window of a chosen place gets the focus, once it is painted. */
  let focusNext = "",
    targetFocused = false;
  /** The actions of a target. Whoever used one flies on: the focus leaves the window. */
  let ofTarget: TargetActions | undefined, flyOn: TargetActions | undefined;
  const targetActions = () => {
    const target = currentActions.target;
    if (target === ofTarget) return flyOn;
    ofTarget = target;
    const then =
      <A extends unknown[]>(run: (...args: A) => void) =>
      (...args: A) => {
        ui.keyboard = false;
        ui.focus = "";
        run(...args);
      };
    flyOn = target && {
      ...target,
      choose: then(target.choose),
      docking: {
        requestBerth: then(target.docking.requestBerth),
        cancelBerth: then(target.docking.cancelBerth),
        leaveBerth: then(target.docking.leaveBerth),
        dockByItself: then(target.docking.dockByItself),
        undockByItself: then(target.docking.undockByItself),
        moveCargo: then(target.docking.moveCargo),
        stopCargo: then(target.docking.stopCargo),
        useGate: then(target.docking.useGate),
      },
    };
    return flyOn;
  };
  const selectTarget = (id: string) => {
    if (!currentActions.target?.select(id)) return false;
    if (ui.inputModality === "gamepad") focusNext = id;
    ui.invalidate();
    return true;
  };
  const comms = createCommsWindow(ui, () => {
    const contacts = currentActions.target?.contacts;
    return contacts && atHelm()
      ? { contacts, select: selectTarget }
      : undefined;
  });
  const toggleComms = () => {
    comms.toggle();
    if (comms.isOpen() && ui.inputModality === "gamepad") focusNext = "comms";
  };
  const kitGallery = createKitGalleryWindow(
    ui,
    () => {
      menu = true;
    },
    () => state.reducedMotion,
  );
  let navVisible = false;
  /** On an upright phone the list of the damage opens with a tap. */
  let troubleOpen = false;
  let releaseCharacterPreview: (() => void) | undefined;
  const inventory = initialActions.inventory
    ? createInventoryUI(
        ui,
        liveInventoryActions,
        {
          presets: Object.keys(CREW_OUTFITS),
          appearance: () => appearance,
          biography: () => state.biography?.(),
          change: (patch) => {
            appearance = { ...appearance, ...patch };
            customize();
          },
          selected: () => resolveCrewAppearance(appearance).outfit,
          reducedMotion: () => state.reducedMotion,
          label: (preset) =>
            CREW_OUTFITS[preset as keyof typeof CREW_OUTFITS]?.name ?? preset,
          select: (preset) => {
            appearance = mergeCrewAppearance(appearance, {
              outfit: preset as CrewAppearance["outfit"],
            });
            customize();
          },
          onRegisterRelease: (release) => {
            releaseCharacterPreview = release;
          },
        },
        chat
          ? {
              chatOpen: chat.open,
              share: (id, name) => {
                if (!canChat()) return;
                if (ui.phone) inventory?.close();
                chat.insert("item", id, name);
              },
            }
          : undefined,
      )
    : undefined;
  let state = initial,
    menu = false;
  const systemMenu = createSystemMenu(ui);
  const windowRow = createWindowRow(ui);
  ui.scale = savedScale();
  let inspectingDestination = false;
  let chosenDestination = "",
    selectedDestination = "",
    navExpanded = false,
    destinationPage = 0;
  let showGroundLabels = savedLabels();
  const setLabels = (on: boolean) => {
    showGroundLabels = on;
    saveLabels(on);
    ui.invalidate();
  };
  const flightInfo = createShipWindow(
    ui,
    () => currentActions.shipWindow,
    () => openMenu("Ship"),
  );
  const networkInfo = createNetworkDiagnostics(ui, (enabled) =>
    currentActions.diagnostics?.(enabled),
  );
  const tactical = createTacticalMap(ui, actions);
  const factions = createFactionWindow(ui, actions);
  const skills = createSkillsWindow(
    ui,
    actions,
    chat
      ? (node) => {
          if (!canChat()) return;
          skills.close();
          chat.insert("skill", node.id, node.name);
        }
      : undefined,
  );
  const gainMessage = createGainMessage();
  /** Whoever wants to fire at the helm while they look at the deck reads where the guns are. */
  let gunsNote: { until: number } | undefined;
  /** The quests without a card are listed under the cards. */
  let moreQuests = false;
  const progressState = () =>
    state.hasActor && state.connected && state.status === "ready"
      ? state.progress
      : undefined;
  skillReaders.set(ui, {
    owned: () => progressState()?.owned,
    show(id) {
      if (!progressState()) return;
      chat?.close();
      inventory?.close();
      skills.show(id);
    },
  });
  const abilities = () => progressState()?.abilities;
  /** False when nothing lies on the key, so that it stays free for others. */
  const pressAbility = (seat: AbilitySeat, slot: number) => {
    const ability = abilityOnKey(abilities(), seat, slot);
    if (!ability || !actions.useAbility) return false;
    actions.useAbility(ability.id);
    return true;
  };
  const factionState = () =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    state.factions?.rows.length
      ? state.factions
      : undefined;
  const atHelm = () =>
    state.seated && state.connected && state.vitals?.state !== "dead";
  const canCall = () =>
    !!atHelm() &&
    !!currentActions.target?.contacts &&
    state.status === "ready" &&
    // Also with the deck in view.
    !state.eva &&
    !!state.shipHud &&
    !menu &&
    !inventory?.isOpen();
  const hasShipSystems = () =>
    !!actions.openService &&
    state.vesselServices?.some((service) => service.id === "ship-systems");
  /** The ship with all its parts. Where nobody may read them, or not yet, the list of its systems. */
  const openShip = () => {
    if (!flightInfo.toggle(state)) actions.openService?.("ship-systems");
  };
  const toggleNavigation = () => {
    navVisible = !navVisible;
    actions.sound?.(navVisible ? "scan" : "close");
    ui.invalidate();
  };
  const rearmState = () =>
    atHelm() &&
    state.hasActor &&
    state.status === "ready" &&
    shipHudContext(state.interior, state.eva, !!state.shipHud) &&
    (!menu || systemMenu.page === "Ship") &&
    !inventory?.isOpen() &&
    !tactical.open &&
    state.shipHud?.rearm;
  const sendRearm = (intent: RearmIntent) => {
    const s = rearmState();
    if (
      !s ||
      s.shipId !== intent.shipId ||
      state.pending ||
      actions.readService?.()
    )
      return;
    if (intent.source === "test") {
      if (!s.canTest || s.unlimited === intent.enabled) return;
    } else if (!stillOffered(s, intent)) return;
    actions.rearmShip?.(intent);
  };
  ui.closesWindow = (code) =>
    (tactical.open && controls.bindings.keys("map").includes(code)) ||
    (flightInfo.open &&
      (code === "F2" || controls.bindings.keys("systems").includes(code)));
  /** A key code, or "@map" for an action that came from a button or a finger. */
  ui.shortcut = (code) => {
    if (chat?.open()) return false;
    if (
      (code === "Enter" || code === "NumpadEnter") &&
      canChat() &&
      !blocksChat()
    ) {
      chat!.start();
      return true;
    }
    const on = (id: ActionId) =>
      code === "@" + id || controls.bindings.keys(id).includes(code);
    const terminal = state.lockPanel;
    if (
      on("interact") &&
      terminal?.label === "Terminal" &&
      terminal.actions.includes("Sign in") &&
      state.connected &&
      !menu &&
      !talking() &&
      !inventory?.isOpen() &&
      !ui.modal
    ) {
      const use = terminalRows(terminal).find((r) => r.id === "Sign in");
      if (!state.pending && use?.allowed)
        currentActions.operateLock?.(terminal.target, use.id);
      return true;
    }
    const numbered = (
      name: "slot" | "group" | "skill" | "helm-skill",
      last: number,
    ) => {
      for (let n = 1; n <= last; n++)
        if (on(`${name}-${n}` as ActionId)) return n;
    };
    if (
      on("map") &&
      !tactical.open &&
      !kitGallery.isOpen() &&
      !menu &&
      !inventory?.isOpen() &&
      state.connected &&
      state.status === "ready" &&
      actions.stationMap?.toggle()
    ) {
      actions.sound?.("scan");
      return true;
    }
    if (actions.readService?.()) return false;
    if (kitGallery.isOpen()) return false;
    if (
      code === "F4" &&
      !flightInfo.open &&
      !menu &&
      !inventory?.isOpen() &&
      !factions.open &&
      !skills.open &&
      !tactical.open
    )
      return networkInfo.toggle(state);
    if (networkInfo.open) return false;
    if (
      code === "F2" &&
      !menu &&
      !inventory?.isOpen() &&
      !factions.open &&
      !skills.open &&
      !tactical.open
    )
      return flightInfo.toggle(state);
    if (flightInfo.open) {
      if (!on("systems")) return false;
      flightInfo.close();
      return true;
    }
    if (skills.open) {
      if (!on("skills")) return false;
      skills.close();
      return true;
    }
    if (
      on("skills") &&
      !menu &&
      !inventory?.isOpen() &&
      !factions.open &&
      !tactical.open &&
      progressState()
    ) {
      skills.show();
      return true;
    }
    if (factions.open) {
      if (!on("factions")) return false;
      factions.close();
      return true;
    }
    if (
      on("factions") &&
      !menu &&
      !inventory?.isOpen() &&
      !tactical.open &&
      factionState()
    ) {
      factions.show();
      return true;
    }
    // The autopilot flies to what is selected. Without that, to the waypoint.
    if (on("autopilot") && !state.tactical?.active) {
      const way = flyRow();
      if (way) {
        currentActions.target!.choose(way.id);
        return true;
      }
    }
    if (
      (on("target-next") || on("target-previous")) &&
      (state.seated || state.eva) &&
      !menu &&
      !inventory?.isOpen() &&
      currentActions.target?.step
    ) {
      currentActions.target.step(on("target-next") ? 1 : -1);
      return true;
    }
    if (tactical.open) {
      if (on("map")) tactical.close();
      else if (
        on("autopilot") &&
        state.tactical?.canPilot &&
        state.tactical.waypoint
      )
        tactical.togglePilot();
      // Let the kit enter and traverse interface focus while the chart is modal.
      else return !["Escape", "Tab", "F6"].includes(code);
      return true;
    }
    if (
      !menu &&
      !inventory?.isOpen() &&
      state.tactical &&
      state.connected &&
      state.status === "ready"
    ) {
      if (on("map")) {
        actions.sound?.("scan");
        tactical.show(state);
        return true;
      }
      if (
        on("autopilot") &&
        state.tactical.canPilot &&
        state.tactical.waypoint
      ) {
        tactical.togglePilot();
        return true;
      }
      const toTask = on("autopilot") && flyToTask();
      if (toTask) {
        toTask();
        return true;
      }
    }
    if (on("comms") && canCall()) {
      toggleComms();
      return true;
    }
    if (
      on("systems") &&
      !menu &&
      !inventory?.isOpen() &&
      state.hasActor &&
      state.connected &&
      state.status === "ready" &&
      hasShipSystems()
    ) {
      openShip();
      return true;
    }
    if (
      numbered("helm-skill", 3) &&
      !menu &&
      !inventory?.isOpen() &&
      state.status === "ready" &&
      atHelm()
    )
      return pressAbility("helm", numbered("helm-skill", 3)! - 1);
    if (
      (numbered("group", 6) || on("lock")) &&
      !menu &&
      !inventory?.isOpen() &&
      state.hasActor &&
      state.status === "ready" &&
      atHelm() &&
      state.shipHud &&
      shipHudContext(state.interior, state.eva, true)
    ) {
      const fire = state.shipHud.fire;
      if (fire) {
        if (on("lock")) {
          if (fire.missile && fire.missile.variant !== "standard") {
            const id = fire.missile.target
              ? ""
              : lockTarget(actions.readOverlay?.(), ui.width, ui.height);
            if (id !== undefined) actions.lock?.(id);
          }
          return true;
        }
        const n = numbered("group", 6)!;
        if (fire.groups.some((g) => g.number === n && g.guns + g.missiles))
          actions.selectGroup?.(n);
        return true;
      }
      const n = numbered("group", 2);
      if (!n) return false;
      selectShipWeapon(
        ui,
        state.shipHud,
        n === 1 ? "guns" : "missiles",
        actions.selectShipWeapon,
      );
      return true;
    }
    if (sceneOverlay.key(code)) {
      ui.invalidate();
      return true;
    }
    if (talking() && talkWindow.key(code)) {
      ui.invalidate();
      return true;
    }
    if (
      on("accept") &&
      state.offer &&
      state.connected &&
      !state.pending &&
      state.vitals?.state !== "dead" &&
      !menu &&
      !inventory?.isOpen()
    ) {
      actions.acceptOffer?.(state.offer.characterId, state.offer.ability);
      return true;
    }
    if (on("labels") && state.hasActor && !menu) {
      setLabels(!showGroundLabels);
      return true;
    }
    if (code === "F3") {
      diagnostics.toggle();
      return true;
    }
    if (on("navigation") && state.hasActor && state.connected && !menu) {
      toggleNavigation();
      return true;
    }
    if (!state.hasActor || !state.connected || !inventory || !state.inventory)
      return false;
    if ((on("inventory") || on("character")) && !menu) {
      inventory.toggle(on("inventory") ? "inventory" : "character");
      actions.sound?.(inventory.isOpen() ? "open" : "close");
      return true;
    }
    if (!menu && inventory.isOpen() && code === "KeyR")
      return inventory.rotate();
    if (
      !menu &&
      !inventory.isOpen() &&
      atHelm() &&
      state.interior &&
      state.shipHud?.fire
    ) {
      const asked = asksForGuns(
        {
          slot: numbered("slot", 5),
          group: numbered("group", 6),
          raise: on("combat"),
        },
        state.inventory.hotbar,
        !!state.combat?.enabled,
      );
      if (asked) {
        gunsNote = { until: performance.now() + GUNS_NOTE_S * 1000 };
        ui.invalidate();
        return true;
      }
    }
    if (
      !menu &&
      !inventory.isOpen() &&
      !shipHudContext(state.interior, state.eva, !!state.shipHud) &&
      numbered("slot", 5)
    ) {
      const slot = numbered("slot", 5)! - 1;
      if (!actions.inventory) return true;
      // An empty one opens the bag to fill it, as a click on it does.
      if (state.inventory?.hotbar.some((h) => h.slot === slot && h.itemId))
        liveInventoryActions.activateHotbar(slot);
      else inventory.open("inventory");
      return true;
    }
    if (
      !menu &&
      !inventory.isOpen() &&
      !atHelm() &&
      !shipHudContext(state.interior, state.eva, !!state.shipHud) &&
      numbered("skill", 3)
    )
      return pressAbility("foot", numbered("skill", 3)! - 1);
    if (
      !menu &&
      (inventory.isOpen() ||
        !shipHudContext(state.interior, state.eva, !!state.shipHud)) &&
      (on("quick-1") || on("quick-2"))
    ) {
      inventory.quickSlot(
        on("quick-1") ? 0 : 1,
        state.inventory,
        inventory.isOpen(),
        state.pending,
      );
      return true;
    }
    return false;
  };
  // Inventory shares the screen with chat. Its focused fields still own Enter through ui.blocked().
  const blocksChat = (ignoreChart = false) =>
    !!chat?.open() ||
    trading() ||
    !!actions.readService?.() ||
    kitGallery.isOpen() ||
    // With a mouse the list is beside the flight; with a controller it has the buttons.
    (comms.isOpen() && ui.inputModality === "gamepad") ||
    flightInfo.open ||
    networkInfo.open ||
    factions.open ||
    skills.open ||
    (tactical.open && !ignoreChart) ||
    menu ||
    windowRow.reaching ||
    ui.blocked(ignoreChart);
  const windowOpen = (ignoreChart = false) =>
    !!inventory?.isOpen() ||
    blocksChat(ignoreChart) ||
    !!ui.phone?.accessOpen(ui, state);
  const stopIdleInput =
    scene &&
    stationIdleInput(
      scene,
      () =>
        !ui.phone &&
        !windowOpen() &&
        !diagnostics.isOpen() &&
        !comms.isOpen() &&
        !objectDetails?.isOpen() &&
        !talking() &&
        !currentActions.scene?.(),
    );
  controls.situation = () =>
    state.eva ? "eva" : state.seated ? "helm" : "foot";
  // A key the interface answers itself never reaches the controls, and counts as well.
  const answer = ui.shortcut;
  ui.shortcut = (code) => {
    const ids = controls.bindings.forKey(code, controls.situation()),
      used = answer(code);
    if (used) ids.forEach(controls.pressed);
    return used;
  };
  controls.toInterface = ({ id }) => {
    if (id === "menu") {
      back(controls.device === "gamepad");
      ui.invalidate();
      return true;
    }
    const used = ui.shortcut("@" + id);
    if (used) ui.invalidate();
    return used;
  };
  const disconnectControls = connectControls(
    ui,
    controls,
    () =>
      state.hasActor &&
      !windowOpen() &&
      !talking() &&
      !currentActions.scene?.(),
  );
  ui.padPoints = () => !!currentActions.scene?.();
  /** Under the buttons at the top, from the last paint. */
  let touchTop = 60;
  /** What thumbs can do now; nothing while something else has the screen. */
  const touchNow = (): TouchSituation | undefined => {
    const { touchButtons } = controls.bindings.settings;
    if (
      (ui.phone && ui.phone.waitingForShip(state)) ||
      touchButtons === "off" ||
      (touchButtons === "auto" && controls.device !== "touch" && !ui.phone) ||
      !state.hasActor ||
      !state.connected ||
      state.status !== "ready" ||
      state.vitals?.state === "dead" ||
      windowOpen() ||
      talking() ||
      currentActions.scene?.()
    )
      return;
    const hidden = new Set<ActionId>();
    const fire = state.shipHud?.fire;
    if (!state.vaultPrompt) hidden.add("climb");
    if (!state.nightVision) hidden.add("night-vision");
    if (!state.lamp) hidden.add("lamp");
    if (!fire?.missile || fire.missile.variant === "standard")
      hidden.add("lock");
    return {
      situation: controls.situation(),
      aiming: controls.aiming(),
      hidden,
    };
  };
  const phonePlay = () =>
    ui.phone?.playing(state) &&
    !comms.isOpen() &&
    (!objectDetails?.isOpen() || !!state.objectDetails?.target);
  const touchHud = () => {
    const now = touchNow();
    if (!now) return;
    const { width, height } = ui,
      rings = showsRings(ui),
      bar = rings
        ? state.seated
          ? helmRingRect(width, height, true)
          : ringBarRect(width, height, abilities(), true)
        : state.seated
          ? helmBarRect(width, height, true)
          : actionBarRect(width, height);
    return {
      now,
      phone: phonePlay()
        ? ui.phone?.layout(
            ui,
            controls,
            ui.phone.canShoot(state) &&
              (state.seated || !ui.phone.pickerOpen(ui)),
            state,
            state.seated &&
              (currentActions.target?.read()?.docking ?? dockingState())
                ?.phase === "docked",
          )
        : undefined,
      ...touchHudRects(
        bar,
        touchTop,
        ui.width,
        now,
        controls.bindings.settings,
        rings
          ? playerStatusRect(width, height, !!state.seated, true)
          : undefined,
      ),
    };
  };
  const pickupControls = createPickupControls(
    ui,
    controls,
    () => currentActions,
    () =>
      atHelm() &&
      !state.interior &&
      !windowOpen() &&
      !talking() &&
      !currentActions.scene?.(),
  );
  const touch = createTouchControls(ui, controls, touchHud);
  ui.scroll = (delta, x, y, horizontalDelta) => {
    if (factions.open) return factions.scroll(delta);
    if (skills.open) return skills.scroll(delta);
    if (tactical.open)
      return tactical.scroll(delta, x ?? ui.width / 2, y ?? ui.height / 2);
    if (actions.readService?.()?.scroll(delta, x, y)) return ui.invalidate();
    if (kitGallery.scroll(delta, x, y)) return;
    if (diagnostics.scroll(delta, x, y)) return;
    if (!menu && objectDetails?.scroll(delta, x, y)) return;
    if (!menu && comms.scroll(delta, x, y)) return;
    if (!menu && inventory?.isOpen()) {
      inventory.scroll(delta, x, y, horizontalDelta);
      return;
    }
    if (menu) systemMenu.scroll(delta);
  };
  let name = "Captain",
    shipDraft = initial.shipName,
    draftSource = initial.shipName;
  let appearance: CrewAppearance = { ...initial.characterAppearance };
  let appearanceServerJson = JSON.stringify(initial.characterAppearance ?? {});
  const customize = () => {
    actions.crew(appearance);
    ui.invalidate();
  };
  const change = () => ui.invalidate();
  const touching = () => ui.pointerType === "touch";
  const drawFeedback = createCombatFeedback();
  const askLeave = () => {
    currentActions.practice?.release();
    ui.openDialog({
      title: "Leave practice?",
      message: "Review the flight and return to your design.",
      acceptLabel: "Leave",
      cancelLabel: "Keep flying",
      onAccept: () => currentActions.practice?.leave(),
    });
  };
  /** One step back. With nothing open: the settings, or for a controller the row of windows. */
  const back = (reach: boolean) => {
    if (chat?.open()) return chat.close();
    if (currentActions.practice) return askLeave();
    if (sceneOverlay.key("Escape")) return change();
    if (networkInfo.open) return networkInfo.close();
    if (flightInfo.open) return flightInfo.back();
    if (factions.open) return factions.close();
    if (skills.open) return skills.close();
    if (tactical.open) return tactical.close();
    if (actions.readService?.()?.close?.()) return change();
    if (talking()) {
      currentActions.talk?.leave();
      return change();
    }
    if (kitGallery.isOpen()) {
      kitGallery.close();
      return change();
    }
    if (!menu && actions.closeService?.()) return change();
    // Back to the stick. What is selected stays selected.
    if (targetFocused) return change();
    if (menu && systemMenu.back()) return;
    if (windowRow.leave()) return;
    if (menu) menu = false;
    else if (state.trade && trading()) tradeWindow.leave(state.trade);
    else if (inventory?.isOpen()) inventory.close();
    else if (comms.isOpen()) comms.close();
    else if (ui.phone?.backAccess(ui)) return;
    else if (state.lockPanel?.grade)
      return currentActions.operateLock?.(state.lockPanel.target, "Dismiss");
    else if (pickupControls.back()) return change();
    else if (objectDetails?.isOpen()) objectDetails.close();
    else if (navVisible) navVisible = false;
    else if (state.inventory?.medkit?.use && actions.cancelMedkit)
      return actions.cancelMedkit();
    else if (state.shipTrouble?.work && actions.cancelShipRepair)
      return actions.cancelShipRepair();
    else if (reach && windowRow.reach()) return actions.sound?.("open");
    else {
      systemMenu.show("Home");
      menu = true;
    }
    actions.sound?.(menu ? "open" : "close");
    change();
  };
  ui.escape = () => back(false);
  const openMenu = (page: MenuPage | "Settings") => {
    systemMenu.show(page);
    menu = true;
    actions.sound?.("open");
    change();
  };
  const setMenu = () => {
    if (currentActions.practice) return askLeave();
    if (!menu) return openMenu("Home");
    menu = false;
    actions.sound?.("close");
    ui.focus = "";
    change();
  };
  /** Leave the system menu, then run a window/mode action it offered. */
  const fromMenu = (run: () => void) => () => {
    menu = false;
    ui.focus = "";
    run();
    change();
  };
  const openService = (id: string) => fromMenu(() => actions.openService?.(id));
  const num = (v: number | undefined, precision = 1) =>
    v === undefined
      ? "—"
      : v.toLocaleString(undefined, {
          minimumFractionDigits: precision,
          maximumFractionDigits: precision,
        });
  const bearings = () => {
    const markers: TrackedMarker[] = [];
    const basis = actions.markerBasis?.();
    if (
      !basis ||
      menu ||
      !state.hasActor ||
      !state.connected ||
      inspectingDestination ||
      inventory?.isOpen()
    )
      return { framed: [], edge: [], guide: undefined };
    const add = (
      kind: BearingMarker["kind"],
      point?: { x: number; y: number },
      local = false,
      track?: Pick<
        TrackedMarker,
        "key" | "position" | "vitals" | "label" | "lines" | "alert"
      >,
    ) => {
      const from = local ? { x: 0, y: 0 } : (state.floating ?? state);
      if (!point || from.x === undefined || from.y === undefined) return;
      const x = point.x - from.x,
        y = point.y - from.y,
        a = basis.alpha + (local ? basis.heading : 0);
      markers.push({
        kind,
        dx: Math.sin(a) * x + Math.cos(a) * y,
        dy: (Math.cos(a) * x - Math.sin(a) * y) * basis.scale,
        distance: Math.hypot(x, y),
        ...(local ? undefined : { position: { x: point.x, y: point.y } }),
        ...track,
      });
    };
    const course = state.tactical?.waypoint,
      task = state.objective;
    // A course to the point of the task: that has its own mark, which says more.
    if (
      !course ||
      !task ||
      Math.hypot(course.x - task.x, course.y - task.y) > 1
    )
      add("waypoint", course);
    if (state.letGo) {
      const { label, lines, alert } = state.letGo;
      add("exit", state.letGo, false, {
        label,
        ...(lines ? { lines } : {}),
        ...(alert ? { alert } : {}),
      });
    }
    if (state.threat) {
      const { key, name, wreck } = state.threat;
      add(wreck ? "salvage" : "threat", state.threat, false, {
        key,
        lines: [name],
      });
    }
    const locked = state.markerTarget;
    add("target", locked, false, { key: locked?.key, vitals: locked?.vitals });
    const details = state.objectDetails;
    if (details?.target && (state.interior || !targetShown())) {
      // The deck fills the picture; its window still shows the numbers.
    } else if (details?.target)
      add("selection", details.position, false, {
        key: details.placementId,
        vitals: details.vitals,
      });
    else
      add("selection", details?.relativePosition, true, {
        key: details?.placementId,
      });
    if (chosenDestination)
      add(
        "selection",
        navigationPlaces(state).find((d) => d.id === chosenDestination),
        false,
        { key: "space:body:" + chosenDestination },
      );
    add("objective", state.objective, false, {
      ...(state.objective?.lines ? { lines: state.objective.lines } : {}),
    });
    for (const { dx, dy, label } of state.airlocks ?? []) {
      const { alpha: a, scale } = basis;
      markers.push({
        kind: "airlock",
        label,
        dx: Math.sin(a) * dx + Math.cos(a) * dy,
        dy: (Math.cos(a) * dx - Math.sin(a) * dy) * scale,
        distance: Math.hypot(dx, dy),
      });
    }
    if (showHatches() && !markers.some((m) => m.kind === "airlock")) {
      const way = hatchOffScreen(
        actions.hatchGuidance?.() ?? [],
        ui.scale,
        ui.width,
        ui.height,
      );
      if (way) markers.push({ kind: "airlock", label: "Hatch", ...way });
    }
    if (showHatches()) {
      const way = hatchOffScreen(
        actions.salvageGuidance?.() ?? [],
        ui.scale,
        ui.width,
        ui.height,
      );
      if (way) markers.push({ kind: "salvage", label: "Salvage", ...way });
    }
    if (!state.interior && !state.floating)
      for (const ship of actions.scannerBearings?.() ?? [])
        add("sensor", ship, false, {
          key: "space:ship:" + ship.shipId,
          alert: ship.hostile,
        });
    // The window of the target lies over the marks.
    const window =
        state.objectDetails && objectDetails?.isOpen()
          ? objectDetails.bounds()
          : undefined,
      guide = questGuide();
    if (guide && !guide.shown) markers.push(guide.marker);
    const { framed, edge } = resolveMarkers(
      markers,
      currentActions.targetFrames,
      ui.width,
      ui.height,
    );
    const avoid = window ? [...instruments, window] : instruments;
    moveCovered(ui.width, ui.height, framed, edge, avoid);
    const placed = edgeLayout(ui.width, ui.height, edge, avoid);
    ui.phone?.clearMarkers(ui, placed, avoid);
    const spoken = tipBox ? [...words, tipBox] : words;
    const beside =
      guide?.shown && guide.person
        ? talkMarker(
            guide.person,
            [...avoid, ...spoken, ...(guide.player ? [guide.player] : [])],
            ui.width,
            ui.height,
          )
        : undefined;
    return {
      framed,
      edge: placed,
      guide: guide?.person
        ? beside && { ...guide, ...beside }
        : guide?.shown
          ? {
              ...guide,
              y: aboveWords({ ...guide.marker, ...guide }, spoken),
            }
          : undefined,
    };
  };
  const tipAnchorHold = createAnchorHold();
  const speechHold = createPointHold();
  const workMarkHold = createPointHold();
  const groundHold = createPointHold();
  const guideHold = createPointHold();
  /** The thing on the deck that the followed quest points at: a mark over it, or at the edge of the
   * picture when it is outside of it. */
  const questGuide = () => {
    const at = state.interior ? actions.questGuide?.() : undefined;
    if (!at) {
      guideHold.clear();
      return;
    }
    const texts = { label: at.label, waypoint: at.waypoint },
      free =
        at.sign &&
        talkMarker(onUi(at.sign), instruments, ui.width, ui.height, texts),
      rawX = free?.x ?? at.x / ui.scale,
      over = aboveWords(
        { x: rawX, y: free?.y ?? at.y / ui.scale, ...texts },
        (at.bodies ?? []).map((r) => ({
          ...{ x: r.x / ui.scale, y: r.y / ui.scale },
          ...{ w: r.w / ui.scale, h: r.h / ui.scale },
        })),
      ),
      // At the upper edge there is no room over somebody.
      rawY = over > 40 ? over : (free?.y ?? at.y / ui.scale),
      { x, y } = guideHold.hold(
        `${at.label}:${at.waypoint ?? ""}:${at.chosen ?? ""}`,
        rawX,
        rawY,
        {
          moving: ui.cameraMoved,
          step: 0,
          restStep: ui.devicePixel,
        },
      ),
      mark = markerBounds({ x, y, ...texts });
    return {
      player: at.bodies?.[0] && onUi(at.bodies[0]),
      person:
        at.label === "Talk" && at.bodies?.[1] ? onUi(at.bodies[1]) : undefined,
      x,
      y,
      shown:
        x > 24 &&
        x < ui.width - 24 &&
        (!at.waypoint || (mark.x >= 4 && mark.x + mark.w <= ui.width - 4)) &&
        y > 40 &&
        y < ui.height - 60 &&
        // Not under a panel: there it goes to the edge like every other mark.
        !instruments.some((r) => overlaps(mark, r)),
      marker: {
        kind: at.chosen ? ("waypoint" as const) : ("objective" as const),
        dx: x - ui.width / 2,
        dy: y - ui.height / 2,
        distance: at.distance,
        waypoint: at.waypoint,
        label: at.label,
      },
    };
  };
  /** Panels painted last. Edge markers keep clear of them. */
  let instruments: Rect[] = [];
  /** What people say on the deck. The mark of a quest stands above it. */
  let words: readonly Rect[] = [];
  /** The tooltip beside an object. It moves with the world, so not one of them. */
  let tipBox: Rect | undefined;
  let paintedTip: ObjectTipState | undefined;
  /** The words over the picture, of the object and of the own seat. */
  let tipRects: readonly Rect[] = [];
  /** Bottom of the top HUD strip, so world marks stay clear of it. */
  let workMarkTop = 0;
  const showHatches = () =>
    !!state.eva &&
    !state.seated &&
    state.hasActor &&
    state.connected &&
    !state.interior &&
    !menu &&
    !kitGallery.isOpen() &&
    !actions.readService?.();
  // Tracking changes between network updates. Repaint on a label change,
  // never for each cursor sample or intermediate turret angle.
  let overlay: FireOverlay | undefined;
  let helmAim: HelmAim | undefined;
  /** What the marks under the panels show now, read with `frameRevision`.
   * Nothing while a window or the map has the whole screen. */
  let tracked: ReturnType<typeof bearings> | undefined;
  /** Labels, tooltips and words that move with the world over the panels. */
  let followBeside = "",
    followGround = "";
  let frameTip: ReturnType<typeof tipNow> | undefined;
  let frameSpeech: readonly SpeechBubble[] = [];
  let frameMarks: readonly WorkMark[] = [];
  let frameGround: readonly GroundItemLabel[] = [];
  let frameTipValid = false;
  let frameGroundValid = false;
  /** The marks over the heads, with the room that they have. */
  const workRoom = () => {
    const guide = tracked?.guide;
    return {
      bounds: {
        x: 0,
        y: workMarkTop,
        w: ui.width,
        h: ui.height - workMarkTop,
      },
      avoid: [
        ...(tipBox ? [tipBox] : []),
        ...words,
        // The star of the followed quest already stands over them.
        ...(guide ? [markerBounds({ ...guide.marker, ...guide })] : []),
      ],
    };
  };
  const markLook = (m: BearingMarker) =>
    m.kind +
    m.alert +
    m.label +
    (m.quiet ? "" : markRange(m)) +
    m.lines?.join();
  /** What `drawMarker` writes: the name alone at a way point, no range beside a quiet one. */
  const signLook = (m: BearingMarker) =>
    m.waypoint && m.label
      ? `${m.kind}:${m.alert}:to ${m.label}`
      : `${m.kind}:${m.alert}:${m.label}:${m.quiet && m.kind !== "sensor" ? "" : markRange(m)}:${m.lines?.join()}`;
  /** On the deck a mark is a sign that goes along with the picture under it. In flight they turn, aim
   * and frame things, and are painted together. */
  const movingMarks = (): readonly MovingMark[] | undefined => {
    if (
      overlay ||
      tracked?.framed.length ||
      showHatches() ||
      pickupControls.revision()
    )
      return;
    const guide = tracked?.guide,
      room = frameMarks.length ? workRoom() : undefined;
    return [
      ...(tracked?.edge ?? []).map((m, i) => ({
        ...{ id: `edge${i}`, look: signLook(m), x: m.x, y: m.y, whole: true },
        draw: () => drawMarker(ui, m, m.x, m.y),
      })),
      ...(guide
        ? [
            {
              ...{ id: "guide", x: guide.x, y: guide.y },
              look: signLook(guide.marker),
              draw: () => drawMarker(ui, guide.marker, guide.x, guide.y),
            },
          ]
        : []),
      ...(room
        ? frameMarks
            .filter((mark) => workMarkRect(mark, room))
            .map((mark) => ({
              ...{ id: mark.id, look: `${mark.ready}`, x: mark.x, y: mark.y },
              draw: () => void drawWorkMark(ui, mark, room),
            }))
        : []),
    ];
  };
  const marksRevision = () => {
    const work = frameMarks;
    if (!tracked && !work.length) return "";
    const framed = tracked?.framed ?? [],
      edge = tracked?.edge ?? [],
      guide = tracked?.guide;
    const hatches =
      tracked && showHatches()
        ? hatchRevision(actions.hatchGuidance?.() ?? [])
        : "";
    const fire =
      tracked && overlay && overlayRevision(overlay, ui.width, ui.height);
    if (
      !framed.length &&
      !edge.length &&
      !guide &&
      !hatches &&
      !fire &&
      !work.length
    )
      return "";
    const missile = state.shipHud?.fire?.missile;
    const fineStep = ui.devicePixel * 0.25;
    const roundRect = (r: Rect) => [r.x, r.y, r.w, r.h].map(Math.round).join();
    return [
      reticleRevision(framed, ui.width, ui.height),
      framed.length && tipRects.map(roundRect).join(),
      ...[...framed, ...edge].map(
        (m) => markLook(m) + m.vitals?.hull + "," + m.vitals?.shield,
      ),
      edge.map((p) => Math.round(p.x) + "," + Math.round(p.y)).join("|"),
      guide &&
        Math.round(guide.x / fineStep) +
          "," +
          Math.round(guide.y / fineStep) +
          ":" +
          guide.marker.label +
          (guide.marker.waypoint ? "" : rangeLabel(guide.marker.distance)),
      hatches,
      fire &&
        [
          fire,
          missile?.variant,
          missile?.target,
          missile?.ready,
          missile?.alone,
        ].join(),
      work.length &&
        [
          workMarkRevision(work, ui.devicePixel),
          Math.round(workMarkTop),
          tipBox && roundRect(tipBox),
          words.length && words.map(roundRect).join(","),
        ].join(":"),
    ].join(";");
  };
  ui.marks = {
    revision: () => marksRevision() + pickupControls.revision(),
    moving: movingMarks,
    lines: {
      revision: () =>
        tracked && overlay
          ? fireLineRevision(
              overlay,
              state.shipHud?.fire?.missile,
              ui.width,
              ui.height,
            )
          : "",
      draw(pen) {
        if (overlay)
          drawFireLines(
            pen,
            overlay,
            state.shipHud?.fire?.missile,
            ui.width,
            ui.height,
          );
      },
    },
    draw() {
      pickupControls.paint();
      const guide = tracked?.guide;
      if (tracked) {
        const { framed, edge } = tracked;
        if (overlay)
          drawEnvelope(
            ui,
            overlay,
            state.shipHud?.fire?.missile,
            framed.map(
              (m) => reticleLayout(ui.width, ui.height, m.frame, 2).box,
            ),
            !!objectDetails?.folded() && !!aimedPart()?.part,
          );
        for (const marker of framed)
          drawTargetReticle(ui, marker, marker.frame, tipRects);
        for (const marker of edge) drawMarker(ui, marker, marker.x, marker.y);
        if (guide) drawMarker(ui, guide.marker, guide.x, guide.y);
        if (showHatches())
          drawHatchGuidance(
            ui,
            actions.hatchGuidance?.() ?? [],
            state.reducedMotion,
          );
      }
      if (frameMarks.length) {
        const room = workRoom();
        for (const mark of frameMarks) drawWorkMark(ui, mark, room);
      }
    },
  };
  ui.near = actions.nearPage;
  let slow = { at: -Infinity, text: "" },
    jobNumbers = "",
    lastLevel = -1,
    lastBeat = true;
  /** The slow beat of an alarm, brighter and darker; it stands still for whoever wants that. */
  const alarmBeat = () =>
    state.reducedFlash ||
    state.reducedMotion ||
    Math.floor(performance.now() / 600) % 2 === 0;

  /** Where it may stand, the best place first, and which it has now. */
  let alarmPlaces: readonly AlarmPlace[] = [],
    alarmAt = 0;
  /** Never over what the guns are on: its frame, its bars and its distance. It stays where it is while
   * that is free, so that it does not jump. */
  const alarmPlace = (alarm: Alarm) =>
    freeAlarmPlace(
      ...([ui, alarm, alarmPlaces] as const),
      (tracked?.framed ?? []).map(({ frame }) => {
        const { box } = reticleLayout(ui.width, ui.height, frame, 2);
        return { x: box.x - 24, y: box.y - 26, w: box.w + 48, h: box.h + 52 };
      }),
      alarmAt,
    );
  const incoming = () => state.shipHud && incomingAlarm(state.shipHud);
  const showAlarm = (...places: AlarmPlace[]) => {
    const alarm = incoming();
    if (!alarm) {
      alarmAt = 0;
      return undefined;
    }
    // Between the ship and the row of windows there may be too little room.
    const wide = places.filter(
      (at) => alarmRect(ui, alarm, at).w <= (at.most ?? Infinity),
    );
    alarmPlaces = wide.length ? wide : places;
    ui.piece(ALARM, () => {
      const at = alarmPlaces[(alarmAt = alarmPlace(alarm))];
      if (at) drawAlarm(ui, at, alarm, alarmBeat());
    });
    return alarmPlaces[alarmAt] && alarmRect(ui, alarm, alarmPlaces[alarmAt]!);
  };

  const healthWatch = createHealthWatch(),
    healthNow = () =>
      healthWatch(
        state.hasActor && state.vitals?.state !== "dead"
          ? state.vitals
          : undefined,
        performance.now(),
      );
  /** The slow beat of the missile sign goes on over a window. */
  const beatAlarm = () => {
    const alarm = incoming();
    if (alarm && (alarmBeat() !== lastBeat || alarmPlace(alarm) !== alarmAt))
      ui.repaint(ALARM, 50);
    lastBeat = alarmBeat();
    return alarm;
  };
  /** The ship window is painted twice a second. A warning does not wait for that. */
  const alertsRevision = () => {
    const shout = warned(),
      { suitWarning: suit, contextNotice: cue } = state;
    return [
      beatAlarm()?.text,
      healthNow()?.message.title,
      shout && shout.tone + shout.text + Math.ceil((shout.leftMs ?? 0) / 1000),
      suit && suit.reason + suit.danger,
      ...[state.error, state.stationAttackReport?.id, securitySays()],
      ...[cue?.title, cue?.short, wayRevision(ui, state.stationNotice)],
    ].join(";");
  };
  ui.frameRevision = () => {
    if (ui.phone) ui.phonePage = !!(windowOpen() || talking());
    ui.worldMoved();
    actions.eachFrame?.();
    healthNow();
    helmAim = undefined;
    overlay = undefined;
    tracked = undefined;
    followBeside = "";
    followGround = "";
    frameTip = undefined;
    frameSpeech = [];
    frameMarks = [];
    frameGround = [];
    frameTipValid = false;
    frameGroundValid = false;
    const revision = flightInfo.revision(state);
    const networkRevision = networkInfo.revision(state);
    if (networkRevision) return networkRevision;
    if (revision) return revision + alertsRevision();
    if (factions.open || skills.open) return "";
    if (tactical.open)
      return tactical.revision() + targetRevision(targetView());
    const talk = talking();
    if (!kitGallery.isOpen() && !actions.readService?.() && !(ui.phone && talk))
      tracked = bearings();
    const activeScene =
      state.hasActor && state.connected && !menu
        ? currentActions.scene?.()
        : undefined;
    const target = targetView();
    if (target) objectDetails?.refreshNumbers();
    const hint = targetHint();
    // Words that change now and then: a reader sees no difference to every frame.
    const now = performance.now();
    if (now - slow.at >= READABLE_MS) {
      const quests =
          state.hasActor && !menu ? (currentActions.quests?.() ?? []) : [],
        numbers = questNumbers(quests);
      slow = {
        at: now,
        text:
          dockingRevision(dockingState()) +
          warningRevision(warned()) +
          (state.hasActor && !menu
            ? questRevision(quests, currentActions.questNotice?.())
            : "") +
          // The seconds of a station's warning, and before radiation wears the ship.
          wayRevision(ui, state.stationNotice),
      };
      // The way there and the time left run all the time. Only their own lines change with them.
      if (numbers !== jobNumbers) {
        jobNumbers = numbers;
        ui.repaint(JOB);
      }
    }
    const noticed = noticedState(),
      level = noticeMeterLevel(noticed);
    // Its words change the picture, its time only the ring around the eye.
    if (level !== lastLevel) ui.repaint(WATCHED, 50);
    beatAlarm();
    lastLevel = level;
    const cue =
      (chat?.update() ?? "") +
      slow.text +
      targetRevision(target) +
      (target ? phoneNumbers() : "") +
      comms.revision() +
      (hint ? hint.id + hint.text : "") +
      (activeScene
        ? `scene:${activeScene.title}:${Math.round(activeScene.fadeAlpha * 100)}:${Math.round(activeScene.progress * 100)}`
        : "") +
      (talk ? `talk:${talk.key}${talk.pending}${talk.connected}` : "") +
      noticeMeterWords(noticed) +
      (state.hasActor &&
      !menu &&
      currentActions.questTracker &&
      controls.aiming()
        ? "aim"
        : "");
    frameTip = tipNow();
    frameSpeech = speechNow();
    frameMarks = marksNow();
    frameTipValid = true;
    followBeside = speechRevision(frameSpeech) + tipRevision(frameTip);
    if (showHatches()) return cue;
    if (menu || kitGallery.isOpen() || actions.readService?.()) {
      followBeside = "";
      followGround = "";
      frameMarks = [];
      return noticeMeterWords(noticed);
    }
    frameGround = state.interior && showGroundLabels ? groundItemsNow() : [];
    frameGroundValid = true;
    const ground =
      state.interior && showGroundLabels ? groundLootRevision(frameGround) : "";
    const cycle = airlockStatus()?.cycle;
    followGround = ground;
    if (cycle) return "|" + airlockCountdown(cycle);
    if (ground) return cue;
    const banks = state.shipHud?.weapons;
    if (
      banks &&
      atHelm() &&
      !state.interior &&
      !state.eva &&
      !inventory?.isOpen()
    ) {
      const bank = state.shipHud?.fire?.active ?? banks[banks.selected];
      overlay = currentActions.readOverlay?.();
      // On a window the pointer aims at nothing.
      if (overlay?.pointer && ui.pointerBlocked())
        overlay = { ...overlay, pointer: undefined };
      if (bank.count && !bank.blocked) helmAim = currentActions.readHelmAim?.();
    }
    return (
      cue +
      (helmAim ?? "") +
      (reading() ?? "") +
      lockable(overlay) +
      (objectDetails?.folded() ? aimRevision(aimedPart()?.part) : "")
    );
  };
  /** On a phone the numbers of the target stand in a strip of the whole picture: as often as in the
   * window, five times a second at most. */
  let lastNumbers = { at: 0, text: "" };
  const phoneNumbers = () => {
    const now = performance.now();
    if (!ui.phone) return "";
    if (now - lastNumbers.at >= 200)
      lastNumbers = {
        at: now,
        text: readingsRevision(currentActions.target?.readings() ?? []),
      };
    return lastNumbers.text;
  };
  /** The part of the target under the guns, while they can aim at one. */
  const aimedPart = () => {
    const id = state.objectDetails?.target && state.objectDetails.placementId;
    if (!overlay || !id || !/^space:(ship|station):/.test(id)) return;
    const { part } = overlay;
    return { part: part?.of && id.endsWith(":" + part.of) ? part : undefined };
  };
  /** The whole window of a target in flight, or only its card: as the player left it. */
  let whole = false;
  const wholeTarget = () => currentActions.target?.whole?.read() ?? whole;
  const showWhole = (on: boolean) => {
    whole = on;
    currentActions.target?.whole?.save(on);
    ui.invalidate();
  };
  ui.followByPiece = () => {
    const pieces: Record<string, string> = {};
    if (
      state.hasActor &&
      state.connected &&
      !menu &&
      !kitGallery.isOpen() &&
      !actions.readService?.()
    ) {
      pieces[BESIDE] = followBeside;
      if (showGroundLabels && state.interior) pieces[GROUND] = followGround;
    }
    return pieces;
  };
  const reading = () => aimReading(overlay, state.shipHud?.fire?.missile);
  /** What the lock button of the missile panel says about the overlay. */
  const lockable = (frame: FireOverlay | undefined) => {
    const missile = state.shipHud?.fire?.missile;
    if (!frame || !missile || missile.target) return "";
    const id = nearestContact(frame, ui.width, ui.height);
    return `;${id}:${frame.contacts.find((t) => t.id === id)?.refusal}`;
  };
  const talking = () =>
    state.hasActor && !menu && !inventory?.isOpen()
      ? actions.talk?.read()
      : undefined;
  const warned = () =>
    state.hasActor && state.connected && !menu
      ? actions.warning?.()
      : undefined;
  const sceneOverlay = createSceneOverlay(() =>
    state.hasActor && state.connected && !menu
      ? currentActions.scene?.()
      : undefined,
  );
  const talkWindow = createTalkWindow(
    talking,
    {
      choose: (n) => currentActions.talk?.choose(n),
      leave: () => currentActions.talk?.leave(),
    },
    {
      presented: (view) => chat?.history()?.talk(view),
      portrait: (...args) =>
        currentActions.talk?.portrait(...args) ?? { status: "empty" },
      life: () => state.vitals && state.vitals.health / state.vitals.maxHealth,
      status: () => {
        const r = playerStatusRect(ui.width, ui.height, false);
        return showsBeside(ui.width, ui.height) ? r : undefined;
      },
    },
  );
  const docking = createDockingPanel(),
    barRest = createRest(),
    onBar = (id: string) =>
      /^(tool|quick-slot|ability|fire-group|ship-(guns|missiles|defense|dark|ping|lamp))/.test(
        id,
      );
  const noticedState = () =>
    state.hasActor && state.connected && !menu
      ? actions.noticed?.()
      : undefined;
  const speechNow = (playersOnly = false): readonly SpeechBubble[] => {
    if (
      !state.hasActor ||
      !state.connected ||
      menu ||
      inventory?.isOpen() ||
      warned() ||
      actions.readService?.()
    ) {
      if (!playersOnly) speechHold.clear();
      return [];
    }
    const raw = [
      ...(playersOnly ? [] : (actions.speech?.() ?? [])),
      ...(chat?.bubbles() ?? []),
    ];
    if (!raw.length) {
      if (!playersOnly) speechHold.clear();
      return [];
    }
    const seen = playersOnly ? undefined : new Set<string>();
    const out = raw.map((said) => {
      seen?.add(said.id);
      const p = speechHold.hold(said.id, said.x / ui.scale, said.y / ui.scale);
      return { ...said, x: p.x, y: p.y };
    });
    if (seen) speechHold.prune(seen);
    return out;
  };
  /** Not in a conversation: then the person speaks for themselves. */
  const marksNow = (): readonly WorkMark[] => {
    if (
      !state.hasActor ||
      !state.connected ||
      menu ||
      kitGallery.isOpen() ||
      inventory?.isOpen() ||
      actions.readService?.() ||
      currentActions.scene?.() ||
      currentActions.talk?.read()
    ) {
      workMarkHold.clear();
      return [];
    }
    const raw = currentActions.workMarks?.() ?? [];
    if (!raw.length) {
      workMarkHold.clear();
      return [];
    }
    const seen = new Set<string>();
    const out = raw.map((mark) => {
      seen.add(mark.id);
      const p = workMarkHold.hold(
        mark.id,
        mark.x / ui.scale,
        mark.y / ui.scale,
        { moving: ui.cameraMoved, step: 0, restStep: ui.devicePixel },
      );
      return { ...mark, x: p.x, y: p.y };
    });
    workMarkHold.prune(seen);
    return out;
  };
  const groundItemsNow = (): readonly GroundItemLabel[] => {
    const raw = actions.groundItems?.() ?? [];
    if (!raw.length) {
      groundHold.clear();
      return [];
    }
    const seen = new Set<string>();
    const threshold = LABEL_DRIFT_PX * ui.scale;
    const out = raw.map((row) => {
      seen.add(row.id);
      const p = groundHold.hold(row.id, row.x, row.y, threshold);
      return p.x === row.x && p.y === row.y ? row : { ...row, x: p.x, y: p.y };
    });
    groundHold.prune(seen);
    return out;
  };
  const dockingState = () =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    !menu &&
    !inventory?.isOpen()
      ? actions.docking?.read()
      : undefined;
  /** Its window stands at the helm, on a spacewalk and on the map. */
  const targetShown = () =>
    !!state.objectDetails?.target &&
    (tactical.open || !!state.seated || !!state.eva);
  const targetView = () =>
    targetShown() &&
    state.hasActor &&
    state.connected &&
    !menu &&
    !inventory?.isOpen()
      ? currentActions.target?.read()
      : undefined;
  /** What the key of the autopilot does with the selected thing. */
  const flyRow = () =>
    targetView()?.rows.find((r) => r.key === "P" && r.allowed);
  /** The same key without a selection: the way to the followed job. */
  const flyToTask = () => {
    const at = atHelm() && actions.courseTo ? taskToFlyTo(state) : undefined;
    return at && (() => actions.courseTo?.(at));
  };
  const targetHint = (): TargetHint | undefined =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    !state.interior &&
    !menu &&
    !inventory?.isOpen()
      ? currentActions.target?.hint?.()
      : undefined;
  let lastService: CanvasServiceView | undefined =
    currentActions.readService?.();
  let lastGraphicsAntialiasing: AntialiasingSnapshot | undefined;
  let lastQualityHint: Preset | undefined;
  let graphicsTimer: ReturnType<typeof setTimeout> | undefined;
  let lastGraphicsBackend: RenderBackendSnapshot | undefined;
  let skippedUnchanged = 0;
  const onUi = ({ x, y, w, h }: Rect): Rect => ({
    x: x / ui.scale,
    y: y / ui.scale,
    w: w / ui.scale,
    h: h / ui.scale,
  });
  /** What is selected in space has its actions in the window, not beside it. */
  const tipNow = () => {
    const tip = anyTip();
    if (
      !tip ||
      (state.objectDetails?.target &&
        tip.id === state.objectDetails.placementId)
    ) {
      tipAnchorHold.clear();
      return undefined;
    }
    if (!tip.anchor) {
      tipAnchorHold.clear();
      return { ...tip, uiAnchor: undefined as Rect | undefined };
    }
    const uiAnchor = tipAnchorHold.hold(
      tip.id ?? tip.name,
      onUi(tip.anchor),
      240,
      180,
    );
    return { ...tip, uiAnchor };
  };
  const anyTip = () =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    !menu &&
    !state.objectMenuAt &&
    !state.objectDetails?.placement &&
    !inventory?.isOpen() &&
    !kitGallery.isOpen() &&
    !actions.readService?.() &&
    !currentActions.scene?.()
      ? actions.objectTip?.()
      : undefined;
  /** It follows its object, so it is painted again only when its text, state,
   * or stabilized screen place changed past the drift dead-band. */
  const tipRevision = (tip: ReturnType<typeof tipNow>) => {
    if (!tip) return "";
    const { uiAnchor, id, name, note, accent, named, rows, brief, leave } = tip;
    const at = uiAnchor
      ? `${uiAnchor.x},${uiAnchor.y},${uiAnchor.w},${uiAnchor.h}`
      : "";
    return `;${id ?? ""};${name};${note ?? ""};${accent ?? ""};${named ? 1 : 0};${brief ? 1 : 0};${leave?.id ?? ""}${leave?.key ?? ""}${leave?.allowed ? 1 : 0}${leave?.why ?? ""};${rows.map(({ id: rid, label, key, allowed, why }) => `${rid}:${label}:${key ?? ""}:${allowed ? 1 : 0}:${why ?? ""}`).join("|")};${at}`;
  };
  const airlockStatus = () =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    !menu &&
    !inventory?.isOpen()
      ? state.airlock
      : undefined;
  const serviceOffered = (id: string) =>
    !!actions.openService && !!state.vesselServices?.some((s) => s.id === id);
  const progressNews = () => {
    const progress = progressState();
    return progress && progressSummary(progress);
  };
  /** The windows of the player that can be opened now, for the row and for the list of the phone. */
  const windowActions = (): WindowRowActions => {
    const bag = !!inventory && !!state.inventory && state.connected;
    return !state.hasActor
      ? {}
      : {
          quests: serviceOffered("quests")
            ? () => actions.openService?.("quests")
            : undefined,
          map:
            state.connected && state.tactical
              ? () => {
                  if (!actions.stationMap?.toggle()) tactical.show(state);
                }
              : undefined,
          inventory: bag ? () => inventory?.toggle("inventory") : undefined,
          character: bag ? () => inventory?.toggle("character") : undefined,
          skills: progressState() ? skills.show : undefined,
          ship: hasShipSystems()
            ? openShip
            : shipServices(state.vesselServices ?? []).length
              ? () => openMenu("Ship")
              : undefined,
          factions: factionState() ? factions.show : undefined,
        };
  };
  const windowNews = (): WindowRowNews => {
    const progress = progressNews();
    return {
      ready: state.connected
        ? (currentActions.quests?.() ?? []).filter((q) => q.ready).length
        : 0,
      points: progress?.free,
      level: progress?.level,
    };
  };
  /** The first page of the phone: every window and what else has no sign on the screen. */
  const menuCommands = (): MenuCommand[] => {
    const command = (
      id: string,
      label: string,
      icon: KitIcon,
      run: (() => void) | undefined,
      selected?: boolean,
    ): MenuCommand[] =>
      run
        ? [{ id: "open-" + id, label, icon, selected, run: fromMenu(run) }]
        : [];
    const actor = state.hasActor;
    return [
      ...windowCells(windowActions(), windowNews())
        .filter(({ id }) => id !== "window-ship")
        .map(({ id, label, icon, text, action }) => ({
          id: id.replace("window-", "open-"),
          label: text ? `${label} · ${text}` : label,
          icon: icon!,
          run: fromMenu(action),
        })),
      ...command(
        ...(["ship", "Ship", "ship"] as const),
        hasShipSystems() && state.flightTelemetry ? openShip : undefined,
      ),
      {
        ...{ id: "open-ship-services", label: "Services", icon: "crate" },
        run: () => systemMenu.show("Ship"),
      },
      ...command(
        ...(["navigation", "Navigation", "compass"] as const),
        actor && state.connected ? () => (navVisible = !navVisible) : undefined,
        navVisible,
      ),
      ...command(
        ...(["view", state.interior ? "Outside view" : "Deck view"] as const),
        state.interior ? "ship" : "layers",
        actor && !state.eva ? actions.view : undefined,
      ),
      ...command(
        ...(["combat", "Combat mode", "crosshair"] as const),
        actor && actions.combat ? () => actions.combat?.() : undefined,
        state.combat?.enabled,
      ),
    ];
  };
  /** The same settings as before the game, where they are kept in this browser. */
  const settingsProps = (): SettingsProps => {
    const antialiasing =
      currentActions.readAntialiasing?.() ?? state.antialiasing;
    lastGraphicsAntialiasing = antialiasing;
    const choice = <T>(
      value: T | undefined,
      set: ((value: T) => void) | undefined,
    ) => (set && value !== undefined ? { value, set } : undefined);
    return {
      display: {
        picture: { value: state.graphics, set: actions.graphics },
        scale: {
          value: ui.scale,
          set(value) {
            ui.scale = saveScale(value);
            change();
          },
        },
        looks: choice(!!state.windowLooks, actions.windowLooks),
        labels: choice(showGroundLabels, setLabels),
        chatter: choice(state.chatter, actions.chatter),
        ideas: choice(state.ideas, actions.ideas),
      },
      floorDirections: choice(state.floorDirections, actions.floorDirections),
      graphics: {
        quality: () => currentActions.readQuality?.(),
        lights: state.localLightLimit,
        setLights: actions.localLightLimit,
        smoothing:
          antialiasing && actions.antialiasing
            ? { state: antialiasing, set: actions.antialiasing }
            : undefined,
      },
      sound: {
        ...{ mix: state.audio, usual: state.audioUsual, set: actions.audio },
      },
      comfort: {
        motion: { value: state.reducedMotion, set: actions.motion },
        flash: { value: state.reducedFlash, set: actions.flash },
        effects: choice(state.effectAmount, actions.effectAmount),
      },
      account: {
        name: state.account?.name,
        kind:
          state.accountKind === "oidc"
            ? "Dastari account"
            : "Development identity (this browser only)",
        note: state.account?.note,
        transferShown: !!state.account?.transfer,
        transfer: actions.openService ? openService("account") : undefined,
        changeCharacter: actions.changeCharacter
          ? fromMenu(() => actions.changeCharacter?.())
          : undefined,
        developer: serviceOffered("developer")
          ? openService("developer")
          : undefined,
        signOut: actions.signOut
          ? fromMenu(() => actions.signOut?.())
          : undefined,
      },
    };
  };
  const drawSystemMenu = () =>
    systemMenu.draw({
      ...settingsProps(),
      close: setMenu,
      click: () => actions.sound?.("click"),
      commands: ui.phone ? menuCommands() : undefined,
      controls,
      resetCamera() {
        inspectingDestination = false;
        actions.camera();
        change();
      },
      view:
        state.hasActor && !state.eva
          ? {
              label: state.interior ? "Outside view" : "Deck view",
              run: fromMenu(actions.view),
            }
          : undefined,
      ship: {
        services: state.vesselServices ?? [],
        open: actions.openService
          ? (id: string) => openService(id)()
          : undefined,
        rearm: (systemMenu.page === "Ship" && rearmState()) || undefined,
        sendRearm: !state.pending && actions.rearmShip ? sendRearm : undefined,
        visiting: !!state.stationAboard,
        own: !!state.ownsShip,
        draft: shipDraft,
        setDraft(value) {
          shipDraft = value;
          change();
        },
        rename: () => actions.rename(shipDraft),
        renameDisabled:
          !state.hasActor ||
          !state.connected ||
          state.pending ||
          shipDraft === state.shipName ||
          shipDraft.trim().length < 2,
        pending: state.pending,
      },
    });
  /** Where the last paint put the readings, so ground labels stay clear. */
  let hudReadings: Rect | undefined;
  const beaconWords = () =>
    !state.eva || state.vitals?.state === "dead"
      ? undefined
      : state.eva.beacon
        ? "Cancel rescue beacon"
        : state.eva.stranded
          ? "Emergency return"
          : undefined;
  const around = (rects: readonly Rect[]): Rect => {
    const x = Math.min(...rects.map((r) => r.x)),
      y = Math.min(...rects.map((r) => r.y));
    return {
      ...{ x, y },
      w: Math.max(...rects.map((r) => r.x + r.w)) - x,
      h: Math.max(...rects.map((r) => r.y + r.h)) - y,
    };
  };
  /** Rings under the thumbs. */
  const tablet = () => showsRings(ui) && (touching() || !!touchNow());
  /** The player: read anew each time, it is painted alone. */
  const drawRing = (openLocker?: () => void) =>
    drawYou(
      ui,
      ui.height,
      {
        health: state.vitals,
        suit: state.eva,
        speed:
          state.interior &&
          !state.seated &&
          !state.eva &&
          (state.speed ?? 0) >= 1
            ? shipSpeed(state.speed!, 0)
            : undefined,
        // A thumb has a button for it.
        beacon: tablet() ? undefined : beaconWords(),
        openLocker,
      },
      tablet() ? { lift: tabletLift(ui.width) } : undefined,
    );
  /** What the first job says about keys, of those that are still new to the player. */
  const newKeys = (at: Parameters<typeof lessonKeys>[0]) =>
    lessonKeys({ ...at, mouse: controls.device === "keyboard" })
      .filter(([ids]) => !knownKeys.learned(ids))
      // The next ones follow once these are used.
      .slice(0, 3);
  /** Beside a window the job they follow stands alone, without its keys. */
  const drawJob = (): Rect | undefined => {
    const jobs = (currentActions.quests?.() ?? []).filter((q) => q.tracked),
      at = { x: ui.width - 276, y: 66, w: 260, h: 0 },
      h = jobs.length
        ? jobPiece((again) =>
            (showsRings(ui) ? drawNextStep : drawQuestTracker)(
              ui,
              at,
              again?.filter((q) => q.tracked) ?? jobs,
              1,
            ),
          )
        : 0;
    return h ? { ...at, h: h - 8 } : undefined;
  };
  /** The followed jobs as a part of their own. `draw` gets them anew when it alone is painted again,
   * and tells the height. */
  const jobPiece = (draw: (again?: readonly QuestView[]) => number) => {
    let height: number | undefined;
    ui.piece(JOB, () => {
      const now = draw(
        height === undefined ? undefined : currentActions.quests?.(),
      );
      // What stands under it moves too.
      if (height !== undefined && now !== height) ui.invalidate();
      height = now;
    });
    return height ?? 0;
  };
  /** On a wide screen the column has all that the game says, also beside a window. */
  const columnSays = () =>
    !ui.phone &&
    !touching() &&
    showsBeside(ui.width, ui.height) &&
    state.hasActor &&
    state.status === "ready" &&
    state.vitals?.state !== "dead";
  /** Beside a window that has the screen: the player, the job they follow and what the game says. */
  const drawBeside = (glass = false) => {
    if (!columnSays()) return keepClear();
    hudReadings = undefined;
    ui.piece(READINGS, () => {
      hudReadings = drawRing();
    });
    // Over a glass it would lie on the key that leaves the page.
    const job = glass ? undefined : drawJob();
    drawMessageColumn(
      undefined,
      [],
      gainMessage.read(progressState()),
      state.stationNotice,
      warned(),
    );
    keepClear(job);
  };
  /** Its notice comes as a lock with nothing to choose. It is a message like any other. */
  const securitySays = () =>
    state.lockPanel?.target === "notice" ? state.lockPanel.status : undefined;
  /** What the game says without being asked. `gain` is read once in each paint. */
  const messagesNow = (gain?: ReturnType<typeof gainMessage.read>) => {
    if (!state.hasActor || state.vitals?.state === "dead") return [];
    // Over the menu it says only what somebody waits for.
    if (menu)
      return columnSays()
        ? gameMessages({
            ...{ error: state.error, dismissError: actions.dismiss },
            ...{ wallMicros: Date.now() * 1000, page: pageWords() },
          })
        : [];
    const connected = state.connected && state.status === "ready",
      { suitWarning, stationAttackReport: attack } = state,
      gunsNow =
        gunsNote &&
        gunsNote.until > performance.now() &&
        atHelm() &&
        state.interior;
    if (!gunsNow) gunsNote = undefined;
    const near =
      targetShown() || !(ui.phone || dockingState()) ? targetHint() : undefined;
    // Keep the landing cue until the station itself shows the same instruction.
    // The short card can lose its advice or make way for Comms (#2778).
    const cue = state.contextNotice;
    const onStation =
      cue?.short && state.seated && !state.interior && !ui.phone
        ? targetView()?.docking
        : undefined;
    const repeated =
      cue?.short &&
      onStation?.phase === "assigned" &&
      onStation.approach?.text === cue.short &&
      !onStation.error &&
      (wholeTarget() ||
        (objectDetails?.cardNote()?.includes(cue.short) &&
          ui.hits.some((hit) => hit.id === "target-more")));
    // A closed card also offers Select with the same landing words. Keep
    // one action there, preferring docking control when it is available.
    const samePad =
      !gunsNow &&
      !ui.phone &&
      cue?.short &&
      near?.id.startsWith("space:station:") &&
      near.name === cue.title &&
      near.text === cue.short;
    return gameMessages({
      // The window in the middle says what else is wrong.
      connection:
        connected || state.status !== "ready"
          ? undefined
          : state.connected
            ? state.status.charAt(0).toUpperCase() + state.status.slice(1)
            : "No connection",
      error:
        messagesCover() && !columnSays() && !flightInfo.open
          ? undefined
          : state.error,
      dismissError: actions.dismiss,
      page: columnSays() ? pageWords() : undefined,
      suit: connected && suitWarning ? suitMessage(suitWarning) : undefined,
      rescue: connected ? state.rescue : undefined,
      callTow: actions.callTow,
      wallMicros: Date.now() * 1000,
      notice: gunsNow
        ? {
            title: "The ship's guns fire in the outside view",
            lines: [`Look outside: ${hintWords(ui, { action: "view" })}`],
            ...{ seconds: GUNS_NOTE_S, icon: "guns" },
          }
        : repeated || (samePad && !cue?.action)
          ? undefined
          : cue,
      security: securitySays(),
      attack: attack && {
        ...attack,
        read: () => currentActions.readStationAttack?.(attack.id),
        map:
          attack.place && state.tactical
            ? {
                id: "station-attack-map",
                label: attack.place.gate ? "Map to gate" : "Map",
                run() {
                  if (flightInfo.open) flightInfo.close();
                  tactical.show(state, { ...attack.place!, across: 1000 });
                  if (tactical.open)
                    currentActions.readStationAttack?.(attack.id);
                },
              }
            : undefined,
      },
      quest: currentActions.questNotice?.(),
      docking: connected ? state.dockingNotice : undefined,
      gain,
      skill: state.skillNote,
      // A phone has its own button for it, and beside the berth panel it says nothing new.
      near: !(samePad && cue?.action)
        ? near && { ...near, lasting: near.lasting || !targetShown() }
        : undefined,
      select: selectTarget,
      quality: lastQualityHint,
      useQuality:
        lastQualityHint && currentActions.diagnosticsQuality
          ? () =>
              applyQuality(
                lastQualityHint!,
                currentActions.diagnosticsQuality!,
                currentActions.localLightLimit,
                currentActions.antialiasing && {
                  set: currentActions.antialiasing,
                },
              )
          : undefined,
    });
  };
  /** Everything the game says without being asked, on a screen with a mouse or a controller: one column
   * at the bottom right, above what stands there. At most three at a time, the newest last, and under
   * them the signs of what was folded away. */
  /** What a window says itself, because no column stands beside it. */
  const ownError = () => (columnSays() ? "" : state.error);
  /** What the page says, such as a new version. Told here it has no place of its own. */
  const pageWords = () => {
    const page = pageNotice();
    if (page) holdPageNotice(true);
    return page;
  };
  const forgetPage = followPageNotice(() => ui.invalidate());
  /** Beside the bar where there is room for the words, else over it. */
  const columnPlace = (bar?: Rect) => {
    const w = Math.min(360, ui.width * 0.34),
      right = ui.width - 18,
      beside = bar ? right - bar.x - bar.w - 10 : w;
    return { right, w: beside >= 240 ? Math.min(w, beside) : w };
  };
  /** Room for two lines in the column while a window is open. */
  const columnRoom = (bar?: Rect): Rect => {
    const { right, w } = columnPlace(bar),
      over = bar && bar.x + bar.w > right - w ? ui.height - bar.y - 4 : 0,
      h = 104;
    return { x: right - w, y: ui.height - 14 - over - h, w, h };
  };
  /** Windows stand clear of what the player needs beside them. The job gives way first, the health
   * last. */
  const keepClear = (job?: Rect, bar?: Rect) =>
    setWorkArea(
      ui,
      ui.phone || touching()
        ? undefined
        : {
            ...{ width: ui.width, height: ui.height },
            taken: [
              ...(job ? [job] : []),
              columnRoom(bar),
              ...(bar ? [bar] : []),
              youRect(ui.height),
            ],
          },
    );
  // Use the same batch as the HUD, before a short screen folds it down to one line.
  const reports = (
    gain: ReturnType<typeof gainMessage.read>,
    way?: ReturnType<typeof wayShown>,
    extra: readonly Message[] = [],
  ) => {
    const batch = messagesNow(gain);
    batch.push(...extra);
    if (way?.form === "line") batch.push(wayMessage(way));
    if (!menu && state.hasActor && state.connected && state.status === "ready")
      chat
        ?.history()
        ?.status(batch, warned(), state.shipTrouble, incoming()?.text);
    return batch;
  };
  const drawMessageColumn = (
    bar: Rect | undefined,
    taken: readonly Rect[],
    gain: ReturnType<typeof gainMessage.read>,
    notice: StationWayNotice | undefined,
    shout: WarningView | undefined,
  ) => {
    const { height } = ui,
      { w, right } = columnPlace(bar),
      way = wayShown(ui, notice),
      noticed = noticedState(),
      watched = noticeMeterShows(noticed),
      { lines, signs } = messagesShown(
        ui,
        reports(gain, way),
        false,
        Math.max(
          1,
          (height < 620 || windowOpen() ? 2 : 3) -
            (shout ? 1 : 0) -
            (watched ? 1 : 0),
        ),
      ),
      rects: Rect[] = [];
    let bottom = height - 14;
    for (const r of [...taken].sort((a, b) => b.y + b.h - a.y - a.h))
      if (r.x + r.w > right - w && r.y + r.h > bottom - 60)
        bottom = Math.min(bottom, r.y - 10);
    if (watched) {
      const at = { right, bottom, w };
      ui.piece(WATCHED, () => {
        rects[0] = drawWatched(ui, at, noticedState() ?? noticed!);
      });
      bottom = rects[0]!.y - 10;
    }
    let x = right;
    const ring = (
      ...more: [Message, Parameters<typeof drawMessageRing>[3]]
    ) => {
      const r = drawMessageRing(ui, { right: x, bottom }, ...more);
      rects.push(r);
      x = r.x - 8;
    };
    if (way?.form === "chip" && notice)
      ring(wayMessage(way), {
        ...{ id: WAY_CHIP, word: way.title, press: "hide" },
        action: () => dismissWay(ui, notice, true),
      });
    for (const m of signs)
      ring(m, {
        ...{ id: "message-sign-" + m.id, press: "open" },
        action: () => unfoldMessage(ui, m),
      });
    if (x < right) bottom = Math.min(...rects.map((r) => r.y)) - 10;
    const say = (
      ...more: Parameters<typeof drawMessageRow> extends [
        unknown,
        unknown,
        ...infer R,
      ]
        ? R
        : never
    ) => {
      const r = drawMessageRow(ui, { right, bottom, w }, ...more);
      rects.push(r);
      bottom = r.y - 10;
    };
    if (shout) {
      const { who, text, tone, leftMs, ofMs } = shout;
      say(
        {
          ...{ id: "warning", title: nameText(who), text },
          tone: tone === "calm" ? "good" : tone,
          icon: tone === "calm" ? "check" : "warning",
        },
        {
          hide: false,
          clock:
            leftMs === undefined || !ofMs
              ? undefined
              : { part: leftMs / ofMs, text: String(Math.ceil(leftMs / 1000)) },
        },
      );
    }
    for (const m of [...lines].reverse())
      if (m.id === WAY_MESSAGE && way && notice)
        say(m, {
          ...{ id: WAY_LINE, press: way.danger ? "fold" : "hide" },
          hide: () => dismissWay(ui, notice),
        });
      else say(m);
    return rects;
  };
  /** The messages in the free part `at` of the top row, or under it where that is too narrow. */
  const drawMessages = (
    at: Rect,
    under: number,
    gain: ReturnType<typeof gainMessage.read>,
    notice: StationWayNotice | undefined,
    shout: WarningView | undefined,
    {
      rows,
      extra = [],
      least = 240,
    }: { rows?: number; extra?: readonly Message[]; least?: number } = {},
  ) => {
    const way = wayShown(ui, notice),
      { line, signs } = messagesShown(
        ui,
        reports(gain, way, extra),
        // Whoever shouts has the place. News wait until it is said.
        !!shout,
      ),
      rects: Rect[] = [],
      middle = at.y + at.h / 2,
      h = ui.pointerType === "touch" ? 44 : 34;
    let { x } = at,
      bottom = 0;
    const end = at.x + at.w,
      add = (r: Rect) => {
        rects.push(r);
        bottom = Math.max(bottom, r.y + r.h);
        return r;
      };
    if (way?.form === "chip" && notice) {
      const need = wayChipWidth(ui, way),
        fits = end - x >= 40,
        r = add(
          drawWayChip(
            ui,
            fits
              ? { x, y: middle - h / 2, w: end - x >= need ? need : 40, h }
              : { x: 12, y: under, w: need, h },
            way,
            notice,
          ),
        );
      if (fits) x = r.x + r.w + 6;
    }
    for (const sign of signs) {
      const fits = end - x >= 40,
        r = add(
          drawMessageSign(
            ui,
            fits
              ? { x, y: middle - h / 2, w: 40, h }
              : { x: 12, y: Math.max(under, bottom + 6), w: 40, h },
            sign,
          ),
        );
      if (fits) x = r.x + r.w + 6;
    }
    if (shout) {
      const r = warningRect(ui, x, end - x);
      drawWarning(
        ui,
        r
          ? add({ ...r, y: at.y })
          : add({ ...warningRect(ui)!, y: Math.max(under, bottom + 6) }),
        shout,
      );
    } else if (line) {
      const { width } = ui,
        room = end - x,
        need = Math.min(messageWidth(ui, line), 420),
        // In the middle of the window while the row lets it.
        within = (w: number) => Math.max(x, Math.min((width - w) / 2, end - w)),
        inRow = room >= Math.min(need, least),
        w = Math.min(room, messageWidth(ui, line)),
        area = inRow
          ? { x: within(w), y: Math.round(middle - 17), w }
          : { x: 12, y: Math.max(under, bottom + 6), w: width - 24 };
      add(
        way && notice && line.id === WAY_MESSAGE
          ? drawMessageLine(ui, area, line, {
              ...{ id: WAY_LINE, press: way.danger ? "fold" : "hide" },
              ...{ hide: () => dismissWay(ui, notice), rows },
            })
          : drawMessage(ui, area, line, { rows }),
      );
    }
    return {
      ...{ rects, bottom },
      left: Math.min(
        Infinity,
        ...rects.filter((r) => r.y >= under - 2).map((r) => r.x),
      ),
      over: (left: number) => rects.some((r) => r.x + r.w + 8 > left),
    };
  };
  /** Over a window that has the screen: what presses, each with its button. Returns where the window
   * may begin. */
  const drawAlerts = (at: Pick<Rect, "x" | "y" | "w">): number => {
    const health = healthNow(),
      shout = warned(),
      notice = state.stationNotice,
      way = wayShown(ui, notice),
      said = messagesNow().filter(presses),
      { lines, signs } = messagesShown(ui, said, false, said.length),
      line =
        (m: Message, options?: Parameters<typeof drawMessageLine>[3]) =>
        (cell: Parameters<AlertCell>[0]) =>
          (options ? drawMessageLine : drawMessage)(ui, cell, m, options);
    if (health?.leftMs) ui.wake(health.leftMs);
    // What was folded away keeps its sign, beside the first row.
    let x = at.x;
    for (const m of signs) {
      const h = ui.pointerType === "touch" ? 44 : 34;
      drawMessageSign(ui, { x, y: at.y, w: 40, h }, m);
      x += 46;
    }
    const cells: AlertCell[] = [
      ...(incoming()
        ? [
            ({ x, y, w }: Parameters<AlertCell>[0]) =>
              showAlarm({ x: x + w / 2, y, most: w })!,
          ]
        : []),
      ...(shout
        ? [
            ({ x, y, w: free }: Parameters<AlertCell>[0]) => {
              const w = Math.min(470, free),
                r = { x: x + (free - w) / 2, y, w, h: WARNING_H };
              drawWarning(ui, r, shout);
              return r;
            },
          ]
        : []),
      ...(health ? [line(health.message, {})] : []),
      ...lines.map((m) => line(m)),
      ...(way?.danger && notice
        ? [
            line(wayMessage(way), {
              ...{ id: WAY_LINE, press: "fold" },
              hide: () => dismissWay(ui, notice),
            }),
          ]
        : []),
    ];
    const end = drawAlertStrip(
      { ...at, x, w: at.x + at.w - x },
      cells,
      ui.height,
    );
    return signs.length ? Math.max(end, at.y + 52) : end;
  };
  /** A window or a conversation has its errors itself, or in a banner over it. */
  const messagesCover = () =>
    ui.modal ||
    !!inventory?.isOpen() ||
    talking() !== undefined ||
    state.status !== "ready";
  const suitMessage = (warning: NonNullable<GameUIState["suitWarning"]>) => {
    const breath = breathCount(warning, Date.now());
    if (breath) ui.wake(breath.nextMs);
    const helmet = state.inventory?.items.find(
        (item) => item.equipmentSlot === "helmet",
      ),
      seal =
        helmet &&
        isVisoredHelmet(helmet.definitionId) &&
        !state.suit?.helmetSealed &&
        actions.inventory?.setSuitGear;
    return {
      ...{ reason: warning.reason, danger: warning.danger },
      text: warning.danger
        ? breath
          ? `Holding breath · ${breath.seconds} s`
          : "No air"
        : warning.note
          ? ""
          : "Unsafe for EVA",
      action: {
        id: "suit-warning",
        label: seal ? "Close it" : "Suit",
        run: seal
          ? () => seal(helmet.id, "helmet", true)
          : openService("eva-suit"),
      },
    };
  };
  const own = <T>(paint: () => T) => ui.dress("own", paint);
  const drawHud = () => {
    const service = currentActions.readService?.();
    lastService = service;
    if (service && !skills.open) {
      tactical.close();
      if (flightInfo.open) flightInfo.close();
      if (networkInfo.open) networkInfo.close();
      if (factions.open) factions.close();
      ui.modal = true;
      drawBeside(service.glass);
      service.draw(ui);
      return;
    }
    if (factions.open) {
      const live = factionState();
      if (live) {
        drawBeside();
        return factions.draw(live, state.pending, ownError());
      }
      factions.close();
    }
    // Read every frame, so a gain made while a window is open is not announced late.
    const gain = gainMessage.read(progressState());
    if (skills.open) {
      const live = progressState();
      if (live) {
        drawBeside();
        return skills.draw(live, state.pending, ownError());
      }
      skills.close();
    }
    if (networkInfo.draw()) return;
    if (flightInfo.open) {
      // The ship needs the height, so the window lies over the job.
      const alone =
        flightInfo.covers ||
        !columnSays() ||
        // Beside a window the column has room for two.
        messagesNow().filter(presses).length + (warned() ? 1 : 0) > 2;
      if (alone) setWorkArea(ui, undefined);
      else {
        drawBeside(true);
        // Over the window, where the row of windows was.
        showAlarm({ x: ui.width / 2, y: 18 });
      }
      if (flightInfo.draw(state, alone ? drawAlerts : undefined)) return;
    }
    if (own(() => tactical.draw(state))) {
      if (!ui.phone && targetShown())
        own(() => objectDetails?.draw(state.objectDetails, state.pending));
      return;
    }
    if (chat?.open() && !canChat()) chat.close();
    if (ui.phone && !menu && trading() && state.trade && state.inventory) {
      ui.modal = true;
      return tradeWindow.draw(
        state.trade,
        state.inventory,
        state.pending,
        state.error,
      );
    }
    if (ui.phone && menu) return drawSystemMenu();
    if (ui.phone && chat?.open()) {
      reports(gain);
      ui.modal = true;
      own(() => chat.draw(ui.height));
      return;
    }
    // A page over the whole screen: nothing of the game shines through its words.
    if (ui.phone && talking() && !currentActions.scene?.())
      return own(() => talkWindow.draw(ui));
    if (
      ui.phone &&
      !inventory?.isOpen() &&
      !talking() &&
      !currentActions.scene?.() &&
      ui.phone.accessOpen(ui, state)
    ) {
      ui.modal = true;
      return ui.phone.accessPage(ui, state, currentActions, tipNow());
    }
    if (
      ui.phone &&
      ui.phone.waitingForShip(state) &&
      !windowOpen() &&
      !talking() &&
      !currentActions.scene?.()
    ) {
      return ui.phone.assignmentPage(
        ui,
        state,
        setMenu,
        canChat() ? chat?.start : undefined,
      );
    }
    if (ui.phone && phonePlay() && touchNow()) {
      hudReadings = undefined;
      touch.draw();
      let said: readonly Rect[] = [];
      const page = state.seated ? ui.phone.helm : ui.phone.foot,
        windows = windowActions(),
        play: Parameters<typeof page>[0] = {
          ui,
          state,
          controls,
          actions: currentActions,
          menu: setMenu,
          map: windows.map,
          quests: windows.quests && {
            open: windows.quests,
            ready: windowNews().ready ?? 0,
          },
          tip: tipNow(),
          say: ({ x, y, w, h }, extra) => {
            said = drawMessages(
              { x, y, w, h: ui.pointerType === "touch" ? 44 : 34 },
              y + 50,
              gain,
              state.stationNotice,
              warned(),
              { rows: Math.max(1, Math.floor((h - 34) / 18)), extra, least: 0 },
            ).rects;
            return said.length > 0;
          },
          goal: (area) => {
            const open = actions.openService;
            ui.piece(JOB, () => {
              const goal = ui.phone?.goalOf(currentActions.quests?.());
              if (goal)
                onPicture(ui, undefined, () =>
                  ui.phone!.goalLine(
                    ui,
                    area,
                    goal,
                    open && (() => open("quests")),
                  ),
                );
            });
          },
          quick: (i) =>
            state.inventory && inventory?.quickItem(i, state.inventory),
          alarm: showAlarm,
        };
      onPicture(ui, undefined, () => page(play));
      if (state.seated && state.attackQueue) {
        const phoneTop = ui.height > ui.width ? 196 : 64;
        const baseRect = attackQueueRect(ui.width, phoneTop, state.attackQueue);
        drawAttackQueuePanel(
          ui,
          { ...baseRect, x: Math.round((ui.width - baseRect.w) / 2) },
          state.attackQueue,
          atHelm()
            ? actions.attackQueue
            : { select: actions.attackQueue?.select },
        );
      }
      instruments = [
        ...ui.hits.map((h) => h.rect),
        ...ui.phone.zones(ui, controls, state),
      ];
      if (canChat()) {
        const avoid = [...instruments];
        for (const bubble of speechNow(true)) {
          const box = drawSpeechBubble(ui, bubble, {
            bounds: ui.phone.room(ui),
            avoid,
          });
          if (box) avoid.push(box);
        }
        const at = ui.phone.chatRect(ui, state.seated);
        // On the smallest phones a message stands in its place for its few seconds.
        if (chat?.open() || !said.some((r) => overlaps(r, at)))
          chat?.draw(ui.height, false, at);
      }
      diagnostics.draw();
      return;
    }
    const berth = dockingState() ?? targetHint();
    const w = ui.width,
      h = ui.height,
      narrow = w < 700;
    const quests = currentActions.quests?.() ?? [];
    // Beside the navigation there is room for it only on a wide screen.
    const small = w < 900 || h < 600,
      questW = small ? Math.min(220, w - 24) : 260,
      questX = (navVisible ? w - 280 - 12 : w - (narrow ? 12 : 16)) - questW,
      // Whoever aims means the world behind the cards.
      questTracker =
        currentActions.questTracker && !controls.aiming()
          ? {
              ...currentActions.questTracker,
              more: moreQuests,
              toggleMore: () => {
                moreQuests = !moreQuests;
                ui.invalidate();
              },
            }
          : undefined,
      questsShown =
        quests.some((q) => q.tracked || (questTracker && !q.failed)) &&
        (!navVisible || w >= 900);
    // Floating inventory/character windows own their panel bounds, not the
    // uncovered world. Keyboard/gameplay remains blocked while they are open.
    ui.modal = menu || !state.hasActor || state.status !== "ready";
    if (showGroundLabels && !menu && state.interior)
      ui.piece(GROUND, () =>
        drawGroundLoot(
          ui,
          frameGroundValid ? frameGround : groundItemsNow(),
          (id) => currentActions.inventory?.transferItem?.(id, ""),
          state.pending,
          {
            equip: currentActions.inventory?.equipItem
              ? liveInventoryActions.equipItem
              : undefined,
            backpackEquipped: state.inventory?.items.some(
              (i) => i.equipmentSlot === "back",
            ),
            avoid: hudReadings && [hudReadings],
            appearance,
            items: state.inventory?.items,
          },
        ),
      );
    else dismissGroundLootMenu(ui);
    // Windows and modes open from their keys (Controls tab lists them) or the menu.
    const shipContext = shipHudContext(
      state.interior,
      state.eva,
      !!state.shipHud,
    );
    /** On a wide screen and a tablet nothing that stands at the edge has a panel. */
    const open = showsRings(ui);
    const helm =
      shipContext &&
      state.hasActor &&
      state.status === "ready" &&
      !menu &&
      !inventory?.isOpen()
        ? shipActionRects(w, h, touching() || tablet(), open)
        : undefined;
    const news = windowNews(),
      progress = progressNews();
    const pages = windowCells(windowActions(), news),
      { form, ...topHud } = placeWindowRow(ui, pages, helm?.navigation);
    workMarkTop = topHud.bottom;
    if (helm && state.shipHud) {
      // Its words and its bar change with the flight: they are painted alone.
      ui.piece(HELM, () =>
        drawHelmStrip(
          ui,
          helm.navigation,
          state.shipName || "Sidereal",
          state.shipHud!,
          {
            cruise: atHelm() ? actions.cruise : undefined,
            supercruise: atHelm() ? actions.supercruise : undefined,
            pilotActive: state.tactical?.active,
            autopilot:
              atHelm() &&
              state.tactical?.canPilot &&
              state.tactical.waypoint &&
              actions.autopilot
                ? tactical.togglePilot
                : flyToTask(),
            autopilotWhy: !atHelm()
              ? undefined
              : !state.tactical?.waypoint
                ? "Choose a place on the map first."
                : "The autopilot is not ready.",
            comms: canCall() ? toggleComms : undefined,
            commsOpen: comms.isOpen(),
            navigationOpen: navVisible,
            navigation: toggleNavigation,
          },
          {
            state: state.shipTrouble,
            open: troubleOpen,
            toggle: () => {
              troubleOpen = !troubleOpen;
              change();
            },
          },
          undefined,
          open,
        ),
      );
    } else if (!ui.phone && (!menu || (!narrow && h >= 500))) {
      // On a small screen the menu covers the name, which would show through, as any page of a phone does.
      const { vessel } = topHud;
      const zone =
        (state.autopilot && `Autopilot · ${state.autopilot}`) ??
        (state.zones?.length ? state.zones.join(" / ") : "");
      const x = vessel.x + 44,
        room = vessel.w - 54;
      const place = () => {
        drawIcon(
          ui,
          { x: vessel.x + 11, y: vessel.y + 10, w: 24, h: 24 },
          "ship",
          { color: palette.blue },
        );
        drawText(
          ui,
          state.shipName || "Sidereal",
          x,
          vessel.y + (zone ? 5 : 12),
          { name: true, size: zone ? 18 : 20, width: room },
        );
        if (zone)
          drawText(ui, zone, x, vessel.y + 26, {
            size: 13,
            color: palette.muted,
            width: room,
          });
      };
      if (open) {
        // Dark only as far as the words go.
        const words = Math.max(
          textWidth(ui, nameText(state.shipName || "Sidereal"), 20),
          zone ? textWidth(ui, zone, 13) : 0,
        );
        onPicture(ui, { ...vessel, w: 44 + Math.min(room, words) }, place);
      } else {
        drawPlate(ui, vessel);
        place();
      }
    }
    const { vessel } = topHud;
    // Where the free part of the top row ends.
    const [firstButton, menuButton] = topHud.buttons as [Rect, Rect];
    const underButtons = Math.max(...topHud.buttons.map((b) => b.y + b.h));
    const zoneLeft = vessel.x + vessel.w + 12;
    const zoneSpace = firstButton.x - zoneLeft - 12;
    const showStatus = state.hasActor && !inventory?.isOpen() && !menu;
    const shout = warned(),
      stationNotice =
        !showStatus ||
        (state.stationLift && state.connected) ||
        // The guard says it already.
        (shout &&
          state.stationNotice?.kind === "watch" &&
          state.stationNotice.stage === "wary")
          ? undefined
          : state.stationNotice;
    // The one line at the top edge, beside it what was folded away. In a full row they stand under it.
    const column = !touching() && !ui.phone;
    const messages = column
      ? {
          ...{ rects: [] as Rect[], bottom: 0, left: Infinity },
          over: () => false,
        }
      : drawMessages(
          {
            x: zoneLeft - 4,
            y: menuButton.y,
            w: zoneSpace + 8,
            h: menuButton.h,
          },
          topHud.bottom + 6,
          gain,
          stationNotice,
          shout,
        );
    const messageTop = Math.max(topHud.bottom + 8, messages.bottom + 8);
    // A page over the picture has the player: the row comes back with the game.
    if (menu || inventory?.isOpen() || actions.readService?.())
      windowRow.hide();
    else
      windowRow.draw(pages, form, firstButton, menuButton, setMenu, {
        onPlate: !open,
        leave: !!currentActions.practice,
      });
    let held: { part: number; low: boolean; timer?: RingTimer } | undefined;
    // A medkit in use takes the weapon panel's place: the hands are busy.
    const medkit = showStatus && !!medkitPanel(state.inventory?.medkit);
    const showCombat =
      medkit ||
      (showStatus && !talking() && !!state.combat?.enabled && !shipContext);
    const talk = talking();
    /** Read anew each time: `update` paints the part beside the things alone when only this changed. */
    const vaulting = () =>
      showStatus &&
      !talk &&
      state.vitals?.state !== "dead" &&
      !!state.vaultPrompt;
    touchTop = topHud.bottom;
    const thumbs = touchHud();
    const status =
      thumbs?.status ?? playerStatusRect(w, h, shipContext, tablet());
    const { interaction, weapon, airlock } =
      thumbs ?? contextHudRects(w, h, showCombat, shipContext);
    /** On a wide screen: rings, and what is in the hands in a line over them. */
    const inRings = open,
      rings = inRings && !helm;
    const bar =
      helm?.weapons ??
      (rings ? ringBarRect(w, h, abilities(), tablet()) : actionBarRect(w, h));
    if (rings)
      Object.assign(weapon, {
        ...{ x: bar.x + (bar.w - 420) / 2, y: bar.y - 38, w: 420, h: 30 },
      });
    const rims = thumbs
      ? touchRects(thumbs.area, thumbs.now, controls.bindings.settings)
      : [];
    // At a large interface size the thumbs reach the weapon keys. Use the
    // gap between the actual controls, including the mirrored layout.
    if (thumbs && helm && !inRings && thumbs.between.w > 0) {
      for (const strip of [bar, status]) {
        if (rims.some((r) => overlaps(r, strip)))
          Object.assign(strip, thumbs.between);
      }
    }
    // A phone held across: every panel goes between the thumbs, and the exit into the corner
    // under the stick, where the bar leaves one.
    const low = thumbs?.low && helm && !inRings ? thumbs.between : undefined;
    const corner = {
      ...{ x: rims[0] && rims[0].x > w / 2 ? w - 78 : 12, w: 66 },
      ...{ y: bar.y + bar.h - 50, h: 50 },
    };
    if (low && ![bar, ...rims].some((r) => overlaps(r, corner))) {
      airlock.y = interaction.y;
      Object.assign(interaction, { x: corner.x, y: corner.y, w: corner.w });
    }
    /** Where a window may stand while the thumbs steer. */
    const room =
      thumbs &&
      touchWindowRoom(
        { w, h },
        topHud.bottom,
        rims,
        interaction,
        topHud.buttons[0]!.x,
      );
    // A short landscape screen has only the space between the thumbs below
    // the target. Share it between two rows of readings and shorter weapon keys.
    if (room && helm && !inRings && status.w < 320) {
      const bottom = bar.y + bar.h + (w > h ? 6 : 0);
      status.h = 38;
      status.y = Math.min(
        bottom - 90,
        Math.max(bar.y - status.h - 3, w > h ? room.y + room.h + 2 : 0),
      );
      bar.y = status.y + status.h + 3;
      bar.h = bottom - bar.y;
    }
    // On small phones the full seat prompt can reach under a thumb even
    // when it clears the target. Try the short label beside or below it.
    if (
      room &&
      helm &&
      (w < 320 || [room, ...rims].some((r) => overlaps(r, interaction)))
    ) {
      const { w: width, h: height } = actionTipSize(ui, {
        name: "Seat",
        brief: true,
        rows: [{ id: "exit", label: "Exit", allowed: true }],
      });
      const beside = room.x < w / 2 ? room.x + room.w + 4 : room.x - width - 4;
      const free = [
        [beside, topHud.bottom + 4],
        [beside, underButtons + 4],
        [beside, room.y],
        [(w - width) / 2, room.y + room.h + 2],
        [
          rims[0]!.x < w / 2 ? rims[0]!.x + rims[0]!.w : rims[0]!.x - width,
          room.y + room.h + 2,
        ],
        [rims[0]!.x, room.y + room.h + 2],
      ]
        .map(([x, y]) => ({ x, y, w: width, h: height }))
        .find(
          (at) =>
            at.x >= 0 &&
            at.x + at.w <= w &&
            at.y + at.h <= h &&
            ![bar, status, ...topHud.buttons, ...rims].some((r) =>
              overlaps(r, at),
            ),
        );
      if (free) Object.assign(interaction, free);
    }
    let payload: Rect | undefined;
    // The list of destinations takes the place of the warheads where both do not fit.
    const listOnly = navVisible && h < 680 && w < 1320;
    if (
      thumbs &&
      !inRings &&
      helm &&
      state.shipHud?.fire?.missile &&
      !listOnly
    ) {
      // Between the thumbs, or under the buttons at the top.
      const { y, w } = weapon,
        h = payloadHeight(w),
        trouble = troubleOpen ? 1 : 0;
      payload = low
        ? {
            // The open list of the damage has the left side.
            x: low.x + ((low.w - w) / 2) * (1 + trouble),
            ...{ y: status.y - 5 - h, w, h },
          }
        : // Clear of the way out, which its frame makes a little higher.
          {
            ...weapon,
            h,
            y:
              y < interaction.y
                ? Math.max(
                    topHud.bottom + 6,
                    Math.min(y, interaction.y - h - 18),
                  )
                : y,
          };
      // On a small phone damage has all of the room.
      if (trouble && (low ? low.w < w + 258 : rims[0]!.y - y - h < 150))
        payload = undefined;
      else
        drawPayload(ui, payload, state.shipHud.fire.missile, actions, overlay);
    } else if (helm && state.shipHud?.fire?.missile && !listOnly) {
      // The bar grows with the screen, these words need no more.
      const spare = Math.max(0, bar.w - 460) / 2,
        beside = Math.max(bar.x + spare, status.x + status.w + 12),
        end = bar.x + bar.w - spare,
        // In a small window it may be longer than the bar, so that it stays one row.
        // Clear of a thumb beside it.
        right = Math.min(
          inRings ? Math.max(end, Math.min(w - 16, beside + 400)) : end,
          ...rims
            .filter((r) => r.x > beside && r.y + r.h > bar.y - 51)
            .map((r) => r.x - 6),
        );
      const stack = right - beside < 204;
      // On a small upright tablet in two rows between the thumbs.
      const between = stack && thumbs ? thumbs.weapon : undefined;
      const x = between?.x ?? (stack ? bar.x : beside);
      const wide = between?.w ?? right - x;
      const height =
        payloadHeight(wide, true) +
        // A finger needs more of it.
        (!touching() ? 0 : wide < 400 ? 16 : 8);
      const y = between
        ? interaction.y - height - 8
        : (stack ? status.y : bar.y) - height - 5;
      if (y >= topHud.bottom + 4) {
        const open = inRings;
        payload = { x, y, w: wide, h: height };
        drawPayload(
          ...([ui, payload, state.shipHud.fire.missile] as const),
          ...([actions, overlay, open] as const),
        );
        if (
          !between &&
          interaction.x < right &&
          interaction.y + interaction.h + 5 > y
        ) {
          const over = y - 5 - interaction.h,
            beside = rims[0] && rims[0].x < w / 2 ? rims[0].x + rims[0].w : 0;
          // In a low picture the own ship is there: then beside the stick.
          if (beside && over < h / 2 + 84 && beside + 196 < x)
            interaction.x = beside + 6;
          else interaction.y = over;
        }
        if (interaction.y < topHud.bottom + 4) {
          // A short landscape view only has space under the buttons for the exit.
          interaction.x = menuButton.x + menuButton.w - 66;
          interaction.y = underButtons + 6;
          interaction.w = 66;
        }
      }
    }
    const lock = airlockStatus();
    let readings: Rect | undefined;
    let questPanel: Rect | undefined;
    let stationPanel: Rect | undefined;
    /** The tooltip while it stands down here, without its object. */
    let docked: Rect | undefined;
    hudReadings = undefined;
    words = [];
    // Whoever is dead or without a connection reads that in the middle.
    const alive =
        state.hasActor &&
        state.status === "ready" &&
        state.vitals?.state !== "dead",
      ringed = open || (!thumbs && showsYou(w, h));
    if (alive && (showStatus || columnSays())) {
      const r = status;
      const locker =
        inventory &&
        showStatus &&
        state.interior &&
        state.connected &&
        !state.seated &&
        !state.resting
          ? nearbyEvaGear(state.inventory)
          : undefined;
      const openLocker = locker
        ? () => {
            if (state.inventory)
              inventory!.openContainer(locker, state.inventory);
          }
        : undefined;
      const shipState = () => ({
          name: state.actorName,
          mode: state.eva
            ? "EVA"
            : state.seated
              ? "Helm"
              : shipContext
                ? "Coasting"
                : state.resting
                  ? "Seated"
                  : state.combat?.enabled
                    ? "Combat mode"
                    : "On foot",
          speed: state.speed,
          heading: state.heading,
          mass: state.mass,
          health: state.vitals,
          ship: shipContext ? state.shipHud : undefined,
          eva: state.eva,
          openLocker,
          beacon: beaconWords(),
        }),
        drawPlateOf = () =>
          (thumbs ? drawTouchStatus : drawHudStatus)(ui, r, shipState());
      ui.piece(READINGS, () => {
        const you = ringed && drawRing(openLocker);
        readings =
          you && !(shipContext && showStatus)
            ? you
            : you
              ? around([
                  you,
                  open && state.shipHud
                    ? drawShipRing(ui, r, shipState(), state.shipHud)
                    : drawPlateOf(),
                ])
              : drawPlateOf();
        // It grew or moved after all, so its surroundings change as well.
        if (hudReadings && !visualStateEqual(hudReadings, readings))
          ui.invalidate();
        hudReadings = readings;
      });
    }
    if (ringed && inventory?.isOpen()) questPanel = drawJob();
    if (alive && showStatus) {
      if (lock) drawAirlockStatus(ui, airlock, lock);
      const beside = (width: number, height: number) =>
        (stationPanel = sidePanelRect(
          w,
          {
            interaction,
            bar,
            between: thumbs?.low ? thumbs.between : undefined,
          },
          topHud.bottom + 6,
          {
            w: width,
            h: height,
          },
        ));
      const { stationLift, stationStaff, stationHangar } = state;
      if (stationLift && state.connected) {
        const width = Math.min(230, w - 24),
          height = stationLiftPanelHeight(stationLift.stops.length);
        drawStationLiftPanel(ui, beside(width, height), stationLift, (deck) =>
          currentActions.chooseLiftDeck?.(stationLift.liftId, deck),
        );
      } else if (stationHangar && state.connected) {
        const width = Math.min(260, w - 24),
          height = hangarPanelHeight(stationHangar);
        drawHangarPanel(ui, beside(width, height), stationHangar, {
          choose: (shipId) => currentActions.chooseHangar?.(shipId),
          letIn: (shipId, characterId, allowed) =>
            currentActions.letIntoHangar?.(shipId, characterId, allowed),
        });
      } else if (stationStaff && state.connected) {
        const width = Math.min(170, w - 24);
        drawStationStaffButton(
          ui,
          beside(width, 40),
          stationStaff,
          (control, shut) => currentActions.setStationLock?.(control, shut),
        );
      }
      const questTop = Math.max(
        underButtons + (small ? 8 : 14),
        // A message in more than one row has the top.
        messages.over(questX) ? messageTop : 0,
      );
      const windowOver =
        !!room &&
        (comms.isOpen() ||
          (!!objectDetails?.isOpen() && !objectDetails.folded())) &&
        overlaps(room, { x: questX, y: questTop, w: questW, h: 40 });
      if (
        questsShown &&
        !windowOver &&
        !(
          stationPanel &&
          stationPanel.x + stationPanel.w + 8 > questX &&
          stationPanel.y < questTop + 100
        )
      ) {
        const berthing = quests.some((q) => q.lesson && q.tracked)
            ? currentActions.berth?.()
            : undefined,
          phase = berthing?.phase,
          // On a small screen not over the ship's own buttons: beside them, or under them and the
          // warheads.
          beside = topHud.vessel.x + topHud.vessel.w + 8,
          over = questTop < topHud.bottom && beside > questX,
          narrowed = over && questX + questW - beside >= 140,
          x = narrowed ? beside : questX,
          below = Math.max(
            over && !narrowed ? topHud.bottom + 8 : questTop,
            thumbs && payload && payload.y < topHud.bottom + 10
              ? payload.y + payload.h + 8
              : 0,
          ),
          rect = {
            x,
            y: below,
            w: questX + questW - x,
            h: 0,
          },
          keys =
            // A finger has no keys.
            ui.pointerType === "touch"
              ? []
              : newKeys({
                  helm: state.seated,
                  deck: state.interior,
                  outside: !!state.eva && !state.eva.walkingOnPad,
                  fly:
                    flyRow()?.label ?? (flyToTask() ? FLY_TO_TASK : undefined),
                  call: canCall() && !phase,
                  docked: phase === "docked",
                  held: !!phase && berthHoldsShip(phase),
                  control: berthing?.flies
                    ? "flies"
                    : // Its key is on the button in the window of the station.
                      phase === "assigned" && berthing?.control && targetShown()
                      ? "offered"
                      : undefined,
                }),
          used = jobPiece((again) =>
            (open ? drawNextStep : drawQuestTracker)(
              ui,
              rect,
              again ?? quests,
              small ? 1 : 3,
              keys,
              questTracker,
            ),
          );
        if (used > 0) questPanel = { ...rect, h: used };
      }
      const noticed = noticedState();
      if (!column && noticeMeterShows(noticed)) {
        const width = Math.min(236, w - 24);
        drawNoticeMeter(
          ui,
          {
            x: (w - width) / 2,
            y: Math.max(messages.bottom, menuButton.y + menuButton.h) + 6,
            w: width,
            h: NOTICE_METER_H,
          },
          noticed!,
        );
      }
      const details = objectDetails?.bounds();
      const drawBeside = () => {
        const tip = frameTipValid ? frameTip : tipNow(),
          before = docked;
        let tipAt: Rect | undefined;
        paintedTip = undefined;
        tipBox = docked = undefined;
        tipRects = [];
        let vault = interaction;
        if (tip) {
          const narrow = interaction.w < 100,
            short = (rows: readonly ActionTipRow[]) =>
              narrow
                ? rows.map((row) =>
                    row.allowed
                      ? {
                          ...row,
                          label: "Exit",
                          key: thumbs ? undefined : row.key,
                        }
                      : row,
                  )
                : rows,
            // A thumb has no keys.
            rows = (!tip.anchor && tip.brief ? short(tip.rows) : tip.rows).map(
              (row) => (thumbs ? { ...row, key: undefined } : row),
            ),
            choose = (id: string) => currentActions.objectAction?.(id),
            dockFor = (props: Parameters<typeof actionTipSize>[1]) => ({
              ...interaction,
              h: narrow ? actionTipSize(ui, props).h : interaction.h,
            }),
            leaving = tip.leave && {
              ...{ name: "Seat", brief: true, rows: short([tip.leave]) },
              choose,
            },
            seat =
              leaving &&
              drawActionTip(ui, "leave-tip", {
                ...{ ...leaving, open },
                dock: dockFor(leaving),
              });
          const chatPlace = chat?.place();
          const at = drawActionTip(ui, "object-tip", {
            ...tip,
            rows,
            anchor: tip.uiAnchor && belowTopHud(tip.uiAnchor, topHud.bottom),
            avoid: [
              ...(tip.avoid ?? []).map(onUi),
              // Never over whoever the followed quest leads to.
              ...(actions.questGuide?.()?.bodies ?? []).map(onUi),
              ...(actions.faces?.() ?? []).flatMap(({ x, y, h }) =>
                speechRoom({
                  x: x / ui.scale,
                  y: y / ui.scale,
                  h: h / ui.scale,
                }),
              ),
              readings ?? status,
              bar,
              ...rims,
              ...(showCombat ? [weapon] : []),
              ...(lock ? [airlock] : []),
              ...(details ? [details] : []),
              ...(stationPanel ? [stationPanel] : []),
              ...(chatPlace ? [chatPlace] : []),
              ...(seat ? [seat] : []),
            ],
            bounds: { x: 0, y: topHud.bottom, w, h: h - topHud.bottom },
            // Something nearby that is out of the picture keeps its key, down here.
            dock: tip.brief ? dockFor({ ...tip, rows }) : undefined,
            open,
            // With a weapon up, a click is a shot.
            passive: !!state.combat?.enabled && !state.seated,
            choose,
          });
          if (at || seat)
            paintedTip = {
              ...tip,
              rows: at ? tip.rows : [],
              leave: seat ? tip.leave : undefined,
            };
          tipBox = at;
          tipAt = at;
          docked = seat;
          tipRects = [at, seat].filter((r): r is Rect => !!r);
          if (
            at &&
            at.y < vault.y + vault.h + 6 &&
            at.y + at.h + 6 > vault.y &&
            at.x + at.w > vault.x
          ) {
            docked = at;
            vault = { ...vault, y: at.y - vault.h - 6 };
          }
        }
        if (vaulting()) {
          const wide = buttonWidth(ui, "Climb over", {
            hint: { action: "climb" },
          });
          drawButton(
            ui,
            "vault",
            "Climb over",
            { ...vault, x: vault.x + vault.w - wide, w: wide },
            () => currentActions.vault?.(),
            {
              hint: { action: "climb" },
              align: "center",
              fontSize: 16,
              disabled: !state.connected,
              reason: "Waiting for the connection.",
            },
          );
        }
        const { offer } = state;
        let offered: Rect | undefined;
        if (offer && !talk && state.vitals?.state !== "dead") {
          const { label, characterId, ability } = offer,
            hint = { action: "accept" } as const,
            wide = Math.min(w - 24, buttonWidth(ui, label, { hint }));
          offered = {
            ...vault,
            x: vault.x + vault.w - wide,
            y: vault.y - (vaulting() || tip ? vault.h + 6 : 0),
            w: wide,
          };
          drawButton(
            ui,
            "skill-offer",
            label,
            offered,
            () => currentActions.acceptOffer?.(characterId, ability),
            {
              hint,
              align: "center",
              fontSize: 16,
              disabled: !state.connected || state.pending,
              reason: "Waiting for the connection.",
            },
          );
        }
        // The tooltip beside the object and the bars come first: a remark gives
        // way to them and stays clear of other people's faces.
        const faceRects = (actions.faces?.() ?? []).map(({ x, y, h }) =>
          faceBox({ x: x / ui.scale, y: y / ui.scale, h: h / ui.scale }),
        );
        const placedBubbles: Rect[] = [];
        words = placedBubbles;
        for (const bubble of frameTipValid ? frameSpeech : speechNow()) {
          const box = drawSpeechBubble(ui, bubble, {
            bounds: { x: 0, y: topHud.bottom, w, h: h - topHud.bottom },
            avoid: [
              ...(tipAt ? [tipAt] : []),
              ...(vaulting() ? [vault] : []),
              ...(offered ? [offered] : []),
              ...(details ? [details] : []),
              ...faceRects,
              ...placedBubbles,
            ],
          });
          if (box) {
            placedBubbles.push(box);
            if (bubble.historyKey)
              chat?.history()?.record({
                key: bubble.historyKey,
                name: bubble.name ?? "",
                body: bubble.text,
              });
          }
        }
        // What stands above it gives way.
        if (drawn && !visualStateEqual(before, docked)) ui.invalidate();
        drawn = true;
      };
      let drawn = false;
      ui.piece(BESIDE, drawBeside);
    }
    if (medkit)
      drawMedkitHud(ui, weapon, state.inventory?.medkit, {
        cancel: actions.cancelMedkit,
        open: rings,
        name: medkitName(state.inventory),
      });
    else if (showCombat && state.combat) {
      const r = weapon;
      const reading = combatSupplyLine(state.combat, state.inventory);
      const waiting = reading.empty || reading.reloading,
        name = state.combat.weaponName
          ? nameText(state.combat.weaponName)
          : "Equip a weapon";
      if (reading.reloading) ui.wake(80);
      if (rings) {
        const loaded = !!state.combat.capacity;
        drawBarTitle(ui, r, {
          name,
          count: loaded ? reading.count : undefined,
          rest: loaded
            ? // A thumb has a button for that.
              touching()
              ? reading.status?.replace(/( · )?R (reload|stop)$/, "")
              : reading.status
            : (state.combat.note ?? "Nothing to fire"),
          low: loaded && (waiting || reading.ratio <= 0.25),
        });
        held = loaded
          ? {
              part: reading.ratio,
              low: waiting || reading.ratio <= 0.25,
              timer:
                reading.reloading && state.combat.reload
                  ? {
                      startedAt: state.combat.reload.startedAt,
                      readyAt: state.combat.reload.until,
                    }
                  : undefined,
            }
          : undefined;
      } else {
        drawPlate(ui, r, { passive: true });
        drawText(
          ui,
          name + (reading.suffix ? " · " + reading.suffix : ""),
          r.x + 13,
          r.y + 8,
          { size: 16, width: r.w - 26 },
        );
        drawText(
          ui,
          state.combat.capacity
            ? reading.text
            : (state.combat.note ?? "Nothing to fire"),
          r.x + 13,
          r.y + 30,
          {
            size: 14,
            color: waiting ? palette.gold : palette.muted,
            width: r.w - 26,
          },
        );
        if (state.combat.capacity)
          drawMeterBar(
            ui,
            { x: r.x + 13, y: r.y + 52, w: r.w - 26, h: 5 },
            Math.max(0, Math.min(1, reading.ratio)),
            waiting ? palette.gold : palette.blue,
          );
      }
    }
    // New players learn here how the weapon in the hand comes up.
    let weaponHint: Rect | undefined;
    if (
      showStatus &&
      !showCombat &&
      !shipContext &&
      !talk &&
      !docked &&
      ui.pointerType !== "touch" &&
      // A keyboard on a phone can bring this hint back over the visor control.
      !(thumbs && messages.rects.length) &&
      state.connected &&
      state.interior &&
      !state.seated &&
      !state.resting &&
      state.vitals?.state !== "dead" &&
      !!state.combat?.definitionId &&
      !!actions.combat &&
      !!progress &&
      progress.level <= NEW_PLAYER_LEVEL
    ) {
      const text = "Weapon up, to fire",
        key = hintWidth(ui, "V", 20),
        width = key + 8 + textWidth(ui, text, 14) + 24;
      weaponHint = {
        x: weapon.x + (weapon.w - width) / 2,
        y: weapon.y + weapon.h - 34,
        w: width,
        h: 34,
      };
      if (rings) drawShade(ui, weaponHint, 0.45);
      else drawPlate(ui, weaponHint, { passive: true });
      drawInputHint(ui, weaponHint.x + 12, weaponHint.y + 7, "V", { size: 20 });
      drawText(ui, text, weaponHint.x + 20 + key, weaponHint.y + 10, {
        size: 14,
        color: palette.muted,
      });
    }
    // The damage taken shows above what is at work on the player.
    const effectsTop =
      readings && state.connected && state.vitals?.state !== "dead"
        ? drawEffectStatus(
            ui,
            readings.x,
            readings.y,
            state.effects,
            undefined,
            topHud.bottom + 4,
          )
        : readings?.y;
    let feedbackTop: number | undefined;
    if (state.hasActor && !menu)
      feedbackTop = drawFeedback(
        ui,
        w,
        h,
        state,
        change,
        effectsTop,
        // On a phone the tooltip of the own seat sits above the weapon.
        docked && w < 600 ? Math.min(docked.y, weapon.y) : weapon.y,
        actions.bodyCompass,
        actions.callTow,
        actions.comeBackAt,
      );
    // The left side below the top row: first the damage, then the berth.
    // On a small screen it begins under the notice of a ship without air.
    // Between two thumbs it begins under the warheads or an open window.
    const covered = !!low && (comms.isOpen() || !!objectDetails?.isOpen()),
      upright =
        thumbs && payload && payload.y < topHud.bottom + 10
          ? payload.y + payload.h + 8
          : 0;
    let leftTop = Math.max(
        topHud.bottom + 10,
        // Under the row they begin at the left edge.
        messages.left < 12 + SHIP_TROUBLE_W ? messageTop : 0,
        covered ? room!.y + room!.h + 6 : upright,
      ),
      troublePanel: Rect | undefined;
    // Upright the panels follow the job; across they end beside it.
    if (thumbs && !low && questPanel && questPanel.x < 12 + SHIP_TROUBLE_W)
      leftTop = Math.max(leftTop, questPanel.y + questPanel.h + 8);
    /** What is left there for a panel this wide: down to the status, or to a thumb. */
    const leftArea = (wide: number, beside?: Rect): Rect => {
      const x = low?.x ?? 12;
      return {
        ...{ x, y: leftTop },
        w: low
          ? Math.min(
              low.w,
              ...[beside, questPanel].flatMap((r) =>
                r && r.y + r.h > leftTop ? [r.x - 8 - x] : [],
              ),
            )
          : w - 24,
        h:
          Math.min(
            status.y,
            ...(low ? [] : rims)
              .filter((r) => r.x < x + wide + 8)
              .map((r) => r.y),
          ) -
          leftTop -
          8,
      };
    };
    // The target stands right under the ship, and what else is on the left under it.
    const inFlight =
        !low &&
        !ui.phone &&
        !tactical.open &&
        targetShown() &&
        !(state.objectMenuAt && state.connected),
      // Comms opens at the same place: one of them at a time.
      cardWaits = inFlight && !wholeTarget() && comms.isOpen(),
      cardAt =
        inFlight && !wholeTarget() && !cardWaits
          ? objectDetails?.drawCard(
              state.objectDetails!,
              leftTop,
              leftTop + leftArea(330).h + 8,
              () => showWhole(true),
              aimedPart(),
            )
          : undefined;
    if (cardWaits) objectDetails?.hideCard();
    if (cardAt) leftTop = cardAt.y + cardAt.h + 8;
    /** An open window on the left lies over the damage: there it stands beside it, under the
     * notice in the middle, and in one line until it is pressed. */
    const besideDetails = () => {
      const r =
        !low && !cardAt && state.objectDetails && objectDetails?.bounds();
      if (!r || r.x >= 12 + SHIP_TROUBLE_W || r.y >= status.y) return;
      const x = r.x + r.w + 10;
      if (w - x < SHIP_TROUBLE_W + 12) return;
      return { x, y: leftTop };
    };
    const detailsAt = besideDetails()?.x;
    if (showStatus && state.connected && state.vitals?.state !== "dead") {
      const beside = besideDetails(),
        area = leftArea(SHIP_TROUBLE_W, payload);
      const trouble = drawShipTrouble(
        ui,
        beside ? { ...area, ...beside, w: w - beside.x - 12 } : area,
        // At the helm the line under the name has it, and opens the list.
        helm && !troubleOpen ? undefined : state.shipTrouble,
        {
          patch: actions.patchShip && ((id) => currentActions.patchShip?.(id)),
          cancel: () => currentActions.cancelShipRepair?.(),
          drones:
            actions.repairDrones &&
            ((order, credits) => currentActions.repairDrones?.(order, credits)),
          open: hasShipSystems()
            ? () => actions.openService?.("ship-systems")
            : undefined,
          // Upright the list would lie on the own ship.
          fold:
            helm || beside || (thumbs && !low && w < 600)
              ? {
                  open: troubleOpen,
                  set(open) {
                    troubleOpen = open;
                    change();
                  },
                }
              : undefined,
        },
      );
      if (!state.shipTrouble?.items.length) troubleOpen = false;
      if (trouble && !beside) leftTop = trouble.y + trouble.h + 8;
      troublePanel = trouble;
    }
    let berthPanel: Rect | undefined;
    const berthArea = leftArea(292);
    if (
      berth &&
      "phase" in berth &&
      actions.docking &&
      berthArea.h >= (thumbs ? DOCKING_STRIP_H : 163)
    )
      berthPanel = docking.draw(
        ui,
        low ? { ...berthArea, h: DOCKING_STRIP_H } : berthArea,
        berth,
        actions.docking,
        change,
      );
    // Use the open space to the right of the instruments in landscape.
    // In portrait reserve the actual bounds of prompts and status below.
    const navX = low?.x ?? (w >= status.x + status.w + 292 ? w - 280 : 18);
    const navWidth = low?.w ?? w - navX - 18;
    const clearance = (r: Rect) =>
      r.x + r.w + 8 > navX && r.x < navX + navWidth ? r.y - 8 : h;
    const navBottom = Math.min(
      h,
      clearance(bar),
      payload ? clearance(payload) : h,
      showStatus ? clearance(status) : h,
      lock ? clearance(airlock) : docked ? clearance(docked) : h,
      showCombat ? clearance(weapon) : h,
      ...rims.map(clearance),
    );
    let destinationPanel: Rect | undefined, offerPanel: Rect | undefined;
    const offer =
      state.hasActor &&
      state.connected &&
      navVisible &&
      h > 360 &&
      currentActions.sharedEntry &&
      (!state.stationAboard || state.sharedEntry?.admitted) &&
      state.sharedEntry;
    // Beside the ship's own bar the panels may start right under the buttons.
    const besideBar = navX > topHud.vessel.x + topHud.vessel.w + 8;
    const navLimit = (besideBar ? underButtons : topHud.bottom) + 10;
    const navRoom = navBottom - navLimit;
    const places = navigationPlaces(state);
    const destinationRoom = places.length ? 163 : 0;
    // The full offer when it fits above the destination, else a brief one.
    const brief =
      !!offer &&
      sharedEntryHeight(ui, navWidth, offer) + destinationRoom > navRoom;
    const offerHeight = offer
      ? sharedEntryHeight(ui, navWidth, offer, brief) + 10
      : 0;
    let navigationTop = low
      ? berthPanel
        ? berthPanel.y + berthPanel.h + 6
        : leftTop
      : Math.max(
          upright,
          offer ? navLimit : topHud.bottom + 14,
          Math.min(
            narrow ? 106 : 140,
            navBottom - (offer ? offerHeight + destinationRoom - 10 : 245),
          ),
        );
    if (offer) {
      offerPanel = {
        x: navX,
        y: navigationTop,
        w: navWidth,
        h: offerHeight - 10,
      };
      drawSharedEntry(
        ui,
        { x: navX, y: navigationTop, w: navWidth },
        offer,
        liveSharedEntryActions,
        brief,
      );
      navigationTop += offerHeight;
    }
    if (
      state.hasActor &&
      state.connected &&
      navVisible &&
      places.length &&
      (low
        ? navBottom - navigationTop >= DESTINATION_STRIP_H
        : (offer ? navBottom : h) - navigationTop >= 153 && h > 360)
    ) {
      const destination =
        places.find((d) => d.id === selectedDestination) ?? places[0];
      selectedDestination = destination.id;
      const { x, y, heading } = state;
      const route =
        x !== undefined &&
        y !== undefined &&
        heading !== undefined &&
        [x, y, heading, destination.x, destination.y].every(Number.isFinite)
          ? destinationBearing(x, y, heading, destination.x, destination.y)
          : undefined;
      const unavailable = state.stationAboard
        ? "Board a ship to navigate"
        : "Ship position unavailable";
      const way =
        route &&
        (route.distance >= 1000
          ? num(route.distance / 1000, 2) + " km"
          : num(route.distance, 0) + " m") +
          "   /   " +
          num(Math.round(route.bearing) % 360, 0) +
          "°";
      const pick = (d: (typeof places)[number]) => {
        chosenDestination = selectedDestination = d.id;
        if (inspectingDestination) {
          // The view goes to a body; a station is only a mark out there.
          inspectingDestination = !d.place;
          actions.focusDestination(d.place ? undefined : d.id);
        }
        navExpanded = false;
        change();
      };
      const go = destination.place
        ? {
            id: "course-destination",
            label: "Set course",
            icon: "autopilot" as const,
            disabled: !!state.tactical?.onStation,
            run: () => actions.courseTo?.(destination.id),
          }
        : {
            id: "look-destination",
            label: inspectingDestination
              ? "Return to ship"
              : low
                ? "Look"
                : "Look at it",
            icon: inspectingDestination ? ("ship" as const) : ("eye" as const),
            run() {
              inspectingDestination = !inspectingDestination;
              const currentDestination =
                state.destinations.find((d) => d.id === selectedDestination) ??
                state.destinations[0];
              currentActions.focusDestination(
                inspectingDestination ? currentDestination?.id : undefined,
              );
              change();
            },
          };
      if (low) {
        destinationPanel = {
          ...{ x: navX, y: navigationTop },
          ...{ w: navWidth, h: DESTINATION_STRIP_H },
        };
        drawDestinationStrip(
          ui,
          destinationPanel,
          {
            name: nameText(destination.name),
            way: way ?? unavailable,
            turn: route?.turn,
          },
          (by) =>
            pick(
              places.at((places.indexOf(destination) + by) % places.length)!,
            ),
          go,
        );
      } else {
        const pagination = destinationPagination(
          places.length,
          Math.max(navBottom, navigationTop + 153),
          navigationTop,
          destinationPage,
        );
        const { rows: destinationRows, pages: destinationPages } = pagination;
        destinationPage = pagination.page;
        const r = {
          x: navX,
          y: pagination.top,
          w: navWidth,
          h: navExpanded ? pagination.panelHeight : 153,
        };
        drawPlate(ui, r);
        destinationPanel = r;
        drawButton(
          ui,
          "destinations",
          nameText(destination.name),
          { x: r.x + 10, y: r.y + 9, w: r.w - 20, h: 32 },
          () => {
            navExpanded = !navExpanded;
            change();
          },
          {
            icon: "waypoint",
            trailingIcon: navExpanded ? "chevron-up" : "chevron-down",
            selected: navExpanded,
            a11y: { expanded: navExpanded },
          },
        );
        if (!navExpanded || !pagination.compact) {
          if (route) {
            const { turn } = route;
            drawBearing(ui, { x: r.x + 9, y: r.y + 44, w: 60, h: 60 }, turn);
            drawText(ui, way!, r.x + 76, r.y + 50, {
              size: 18,
              width: r.w - 88,
            });
            drawText(
              ui,
              state.seated
                ? Math.abs(turn) < 3
                  ? `Aligned · ${controls.word("forward")} thrust`
                  : (turn > 0
                      ? `${controls.word("left")}  left `
                      : `${controls.word("right")}  right `) +
                    num(Math.abs(turn), 0) +
                    "°"
                : "Known destination",
              r.x + 76,
              r.y + 78,
              { size: 15, color: palette.muted, width: r.w - 88 },
            );
          } else {
            drawText(ui, unavailable, r.x + 14, r.y + 66, {
              size: 15,
              color: palette.muted,
              width: r.w - 28,
            });
          }
          const button = { x: r.x + 12, y: r.y + 111, w: r.w - 24, h: 29 };
          drawButton(ui, go.id, go.label, button, go.run, {
            icon: go.icon,
            size: "sm",
            disabled: go.disabled,
          });
        }
        if (navExpanded) {
          places
            .slice(
              destinationPage * destinationRows,
              (destinationPage + 1) * destinationRows,
            )
            .forEach((d, i) =>
              drawButton(
                ui,
                "destination-" + d.id,
                nameText(d.name),
                {
                  x: r.x + 12,
                  y: r.y + pagination.listTop + i * 34,
                  w: r.w - 24,
                  h: 29,
                },
                () => pick(d),
                {
                  icon:
                    d.kind === "station"
                      ? "station"
                      : d.kind === "gate"
                        ? "jump-gate"
                        : d.kind === "owned"
                          ? "home"
                          : "planet",
                  // Here a ship can dock.
                  trailingIcon: d.kind === "station" ? "star" : undefined,
                  align: "start",
                  selected: destination.id === d.id,
                },
              ),
            );
          const pageY = r.y + pagination.listTop + 4 + destinationRows * 34;
          drawStepper(
            ui,
            "destinations",
            { x: r.x + 12, y: pageY, w: r.w - 24, h: 28 },
            destinationPage + 1,
            1,
            destinationPages,
            (value) => {
              destinationPage = value - 1;
              change();
            },
            { label: "page", pages: true },
          );
        }
      }
    }
    if (
      state.error &&
      !columnSays() &&
      (messagesCover() || !state.hasActor || menu) &&
      (!inventory?.isOpen() || state.status !== "ready")
    ) {
      const beside = topHud.vessel.x + topHud.vessel.w + 12;
      const wide = w - beside >= 260;
      const noticeX = wide ? beside : 12;
      const banner = {
        title: "Action could not complete",
        text: state.error,
        tone: "danger" as const,
        dismiss: actions.dismiss,
      };
      const width = Math.min(500, w - 36);
      // A short screen has room only under the buttons.
      const box = low
        ? { x: low.x, y: topHud.bottom + 8, w: Math.min(500, low.w), h: 0 }
        : h < 500
          ? {
              x: noticeX,
              y: (wide ? underButtons : topHud.bottom) + 8,
              w: Math.min(500, w - 12 - noticeX),
              h: 0,
            }
          : freePlace(
              { w: width, h: bannerHeight(ui, width, banner) },
              [18, (w - width) / 2, w - 18 - width],
              [topHud.bottom + 8, Math.max(status.y - 8, h / 2)],
              // Never over a button (#1589), nor over what somebody reads.
              [
                ...ui.hits
                  .filter(
                    ({ rect, ...hit }) =>
                      (hit.action || hit.edit || hit.change) &&
                      rect.w * rect.h < (w * h) / 3,
                  )
                  .map((hit) => hit.rect),
                ...[berthPanel, destinationPanel, offerPanel, questPanel],
                ...[...messages.rects, troublePanel, ...rims],
                ...(state.objectDetails ? [objectDetails?.bounds()] : []),
              ],
            );
      const height = drawBanner(ui, "error", box, banner);
      ui.panels.push({ ...box, h: height });
    }
    if (!state.hasActor || state.status !== "ready") {
      const onboarding = onboardingCopy(state.accountKind);
      // A signed-in account without a character may receive a transfer.
      const transfer =
        state.status === "ready" && !!state.account?.transfer && !menu;
      // A short screen puts the name and its button side by side.
      const short = h < 430;
      const ready = state.status === "ready";
      const width = Math.min(short && ready ? 600 : 440, w - 24);
      const pad = 24,
        inner = width - 2 * pad;
      const copy = ready
        ? onboarding.description
        : state.status === "offline"
          ? "The connection to the game is lost. Reconnect to go on where you were."
          : "Loading your character and your ship.";
      const lines = ui.wrap(copy, inner, 15, "body");
      const identity = ready
        ? ui.wrap(onboarding.identity, inner, 13, "body")
        : [];
      const form = ready
        ? 22 +
          (short ? 44 : 100) +
          12 +
          identity.length * 19 +
          (transfer ? 54 : 0)
        : 44;
      const height = 20 + 38 + lines.length * 21 + 16 + form + 22;
      const r = {
        x: (w - width) / 2,
        y: Math.max(8, (h - height) / 2),
        w: width,
        h: height,
      };
      // Nothing under the panel may take its clicks.
      for (let i = ui.hits.length - 1; i >= 0; i--) {
        const { rect } = ui.hits[i];
        if (
          rect.x < r.x + r.w &&
          rect.x + rect.w > r.x &&
          rect.y < r.y + r.h &&
          rect.y + rect.h > r.y
        )
          ui.hits.splice(i, 1);
      }
      ui.panel(r, true);
      const x = r.x + pad;
      let y = r.y + 20;
      drawText(
        ui,
        ready
          ? onboarding.title
          : state.status === "offline"
            ? "Connection lost"
            : "Connecting to your world",
        x,
        y,
        { size: 26, width: inner },
      );
      y += 38;
      ui.paragraph(copy, { x, y, w: inner, h: 0 });
      y += lines.length * 21 + 16;
      if (ready) {
        drawText(ui, "Character name", x, y, {
          size: 14,
          color: palette.muted,
        });
        y += 22;
        const enterWidth = short ? 190 : inner;
        ui.input(
          "character-name",
          "Character name",
          name,
          { x, y, w: short ? inner - enterWidth - 12 : inner, h: 44 },
          (v) => {
            name = v;
            change();
          },
        );
        if (!short) y += 56;
        drawButton(
          ui,
          "enter",
          state.pending ? "Entering…" : onboarding.action,
          { x: r.x + r.w - pad - enterWidth, y, w: enterWidth, h: 44 },
          () => actions.enter(name),
          {
            variant: "primary",
            pending: state.pending,
            disabled: name.trim().length < 2,
            reason: "Enter a name of at least two characters.",
          },
        );
        y += 56;
        ui.paragraph(onboarding.identity, { x, y, w: inner, h: 0 }, 13);
        y += identity.length * 19 + 10;
        if (transfer)
          drawButton(
            ui,
            "onboarding-transfer",
            "Bring an existing character",
            { x, y, w: inner, h: 40 },
            openService("account"),
            {
              icon: "user-plus",
              trailingIcon: "chevron-right",
              disabled: !actions.openService,
            },
          );
      } else if (state.status === "offline")
        drawButton(
          ui,
          "reconnect",
          "Reconnect",
          { x, y, w: inner, h: 44 },
          actions.retry,
          { variant: "primary", icon: "refresh" },
        );
      else {
        ui.spinner({ x, y: y + 8, w: 22, h: 22 });
        drawText(ui, state.modelStatus, x + 34, y + 11, {
          size: 15,
          color: palette.blue,
          width: inner - 34,
        });
      }
    }
    instruments = state.hasActor
      ? [
          topHud.vessel,
          ...topHud.buttons,
          ...messages.rects,
          ...(stationPanel ? [stationPanel] : []),
          ...(readings ? [readings, bar] : []),
          ...(docked ? [docked] : []),
          ...(showCombat ? [weapon] : []),
          ...(weaponHint ? [weaponHint] : []),
          ...(lock ? [airlock] : []),
          ...(payload ? [payload] : []),
          ...(destinationPanel ? [destinationPanel] : []),
          ...(offerPanel ? [offerPanel] : []),
          ...(berthPanel ? [berthPanel] : []),
          ...(questPanel ? [questPanel] : []),
          ...rims,
        ]
      : [];
    /** What the player opens themselves goes over it. */
    const speak = () => {
      if (column && state.hasActor)
        instruments.push(
          ...drawMessageColumn(
            bar,
            [
              ...instruments,
              ...(ui.hits.some((hit) => overlaps(hit.rect, interaction))
                ? [interaction]
                : []),
            ],
            ...([gain, stationNotice, shout] as const),
          ),
        );
    };
    if (menu) {
      const underneath = ui.hits.length;
      drawSystemMenu();
      if (systemMenu.page === "Graphics" && !graphicsTimer)
        graphicsTimer = setTimeout(() => {
          graphicsTimer = undefined;
          if (menu && systemMenu.page === "Graphics") ui.invalidate();
        }, 500);
      // The menu owns focus and pointer input. The HUD below stays visible.
      ui.hits.splice(0, underneath);
    }
    const inventoryStatus = (): CrewStatus => ({
      connected: state.connected,
      health: state.vitals,
      location: state.eva
        ? "EVA"
        : [
            state.resting
              ? "Resting"
              : state.seated
                ? "Seated"
                : state.interior
                  ? "On deck"
                  : "Aboard",
            state.shipName,
          ]
            .filter(Boolean)
            .join(" · "),
      canDrop: !state.eva && !state.seated && !state.resting,
      suit: state.suit,
      openSuit:
        actions.openService &&
        state.connected &&
        state.vesselServices?.some((s) => s.id === "eva-suit")
          ? openService("eva-suit")
          : undefined,
      openWallet: serviceOffered("wallet") ? openService("wallet") : undefined,
      progress: progress ?? undefined,
      openSkills: () => {
        inventory?.close();
        skills.show();
      },
    });
    if (
      state.hasActor &&
      state.status === "ready" &&
      !menu &&
      !inventory?.isOpen()
    ) {
      /** How strong the bar stands. `sign`: what it shows. */
      const barStrength = (sign: unknown[], busy: boolean) => {
        const now = performance.now(),
          { strength, next } = barRest(
            now,
            [
              ...sign,
              ...(abilities() ?? []).map((a) => a.id + (a.readyAt > now)),
              state.vitals?.hitSequence,
            ].join(),
            // Under the pointer it stays.
            busy || onBar(ui.hover) || onBar(ui.focus),
            state.reducedMotion,
          );
        if (next) ui.wake(next);
        return strength;
      };
      if (helm && state.shipHud) {
        const ship = state.shipHud,
          aimed = reading(),
          use = atHelm() ? actions.useAbility : undefined;
        drawShipActions(
          ui,
          helm.weapons,
          ship,
          {
            aim: helmAim,
            reading: aimed,
            selectGroup: atHelm() ? actions.selectGroup : undefined,
            selectShipWeapon: atHelm() ? actions.selectShipWeapon : undefined,
            defense: atHelm() ? actions.defense : undefined,
            dark: atHelm() ? actions.dark : undefined,
            ping: atHelm() ? actions.ping : undefined,
            lamps: atHelm() ? actions.lamps : undefined,
          },
          inRings
            ? {
                strength: barStrength(
                  [
                    ship.fire?.number ?? ship.weapons?.selected,
                    ...[ship.fire?.active.blocked, ship.defense?.enabled],
                    ...[ship.rearm?.left, ship.dark?.row?.dark],
                    ...[ship.ping?.readyMicros, ship.ping?.reason],
                    ...[ship.lamps?.front, ship.lamps?.spot],
                  ],
                  // A ship in the sights, or one that has this ship in its own.
                  !!aimed ||
                    !!state.markerTarget?.vitals ||
                    !!ship.incomingMissiles ||
                    !!ship.dark?.row?.dark ||
                    !!(ship.ping?.timer && ship.ping.timer.readyAt > ui.now) ||
                    !!(ship.dark?.timer && ship.dark.timer.readyAt > ui.now) ||
                    !!ship.fire?.groups.some(
                      (g) => g.timer && g.timer.readyAt > ui.now,
                    ),
                ),
                skills: helmAbilityPlaces(ui, abilities(), use),
              }
            : undefined,
        );
        const over = (payload ?? helm.weapons).y - 6;
        // Clear of the dark under the line below it, so its beat paints nothing else.
        if (inRings) {
          const from = topHud.vessel.x + topHud.vessel.w + 8,
            to = Math.min(...topHud.buttons.map((b) => b.x)) - 8,
            bar = helm.weapons,
            beside = bar.x + bar.w + 26;
          // Never over the bar: a large ship reaches down to there.
          const at = showAlarm(
            ...(w - 18 - beside >= 190
              ? [
                  {
                    ...{ x: beside, y: bar.y - 10, most: w - 18 - beside },
                    from: "left" as const,
                  },
                ]
              : []),
            { x: (from + to) / 2, y: topHud.vessel.y, most: to - from },
            { x: w - 16, y: underButtons + 10, from: "right" },
          );
          // Messages and marks at the edge keep clear of it.
          if (at) instruments.push(at);
        }
        const row =
          !inRings &&
          drawHelmAbilities(
            ui,
            thumbs
              ? thumbs.skills.x
              : status.y + status.h > over - 48 &&
                  status.x + status.w + 8 > helm.weapons.x
                ? status.x + status.w + 8
                : helm.weapons.x,
            thumbs ? thumbs.skills.y + thumbs.skills.h : over,
            abilities(),
            use,
          );
        if (row) instruments.push(row);
        if (state.attackQueue) {
          const aqRect = drawAttackQueuePanel(
            ui,
            attackQueueRect(w, underButtons + 10, state.attackQueue),
            state.attackQueue,
            atHelm()
              ? actions.attackQueue
              : { select: actions.attackQueue?.select },
          );
          if (aqRect) instruments.push(aqRect);
        }
        // The heat runs on without a new row from the server.
        const { next } = darkReading(state.shipHud.dark) ?? {};
        if (next) ui.wake(next);
      } else if (
        inventory &&
        state.inventory &&
        state.vitals?.state !== "dead" &&
        !talk
      ) {
        const { hotbar, items, medkit } = state.inventory,
          strength = rings
            ? barStrength(
                [
                  ...hotbar.map((h) => h.itemId),
                  ...items.map((i) => i.equipmentSlot && i.id + i.quantity),
                  (medkit?.wait?.readyAt ?? 0) > performance.now(),
                ],
                showCombat || !!weaponHint,
              )
            : 1;
        inventory.hotbar(
          state.inventory,
          bar,
          false,
          state.pending,
          inventoryStatus(),
          { list: abilities(), use: actions.useAbility },
          { held, strength },
        );
      }
    }
    keepClear(questPanel, helm ? undefined : bar);
    if (!menu || columnSays()) speak();
    if (
      inventory &&
      state.inventory &&
      state.hasActor &&
      state.status === "ready"
    ) {
      if (inventory.isOpen() && !menu)
        own(() =>
          inventory.draw(
            state.inventory!,
            { x: 0, y: 0, w, h },
            state.actorName,
            () => inventory.close(),
            state.pending,
            ownError(),
            actions.dismiss,
            actions.openService &&
              state.connected &&
              state.vesselServices?.some(
                (service) => service.id === "inventory-operations",
              )
              ? openService("inventory-operations")
              : undefined,
            inventoryStatus(),
            abilities(),
          ),
        );
    }
    if (ui.phone && inventory?.isOpen() && ui.modal) return;
    const context =
      !menu &&
      state.hasActor &&
      state.status === "ready" &&
      state.connected &&
      state.objectMenuAt &&
      state.objectDetails;
    if (
      !cardAt &&
      !cardWaits &&
      !menu &&
      state.hasActor &&
      state.status === "ready"
    ) {
      const lock =
        state.connected &&
        !ui.phone &&
        state.lockPanel?.grade &&
        !securitySays() &&
        !talking()
          ? state.lockPanel
          : undefined;
      const shown: ObjectDetailsState | undefined = lock
          ? {
              name: lock.label,
              placementId: lock.target,
              category: "Access",
              stats: [],
              actions: [],
              access: {
                panel: lock,
                choose: (action) =>
                  currentActions.operateLock?.(lock.target, action),
                options: {
                  pending: state.pending,
                  inventory: state.inventory,
                  interactKey: controls.bindings
                    .keys("interact")[0]
                    ?.replace(/^Key/, ""),
                  submit: (action, input) =>
                    currentActions.useLockReader?.(lock.target, action, input),
                },
              },
            }
          : context || (state.objectDetails?.target && !targetShown())
            ? undefined
            : state.objectDetails,
        tip = shown && tipNow();
      own(() =>
        objectDetails?.draw(
          shown,
          state.pending,
          tip && tip.id === shown.placementId ? tip.rows : [],
          thumbs ? status.y : readings?.y,
          room,
          inFlight && wholeTarget() ? () => showWhole(false) : undefined,
        ),
      );
    }
    if (!menu && trading() && state.trade && state.inventory)
      tradeWindow.draw(state.trade, state.inventory, state.pending, ownError());
    if (canCall()) own(() => comms.draw(room));
    else if (comms.isOpen()) comms.close();
    // The panels between the thumbs make way for it, or come back.
    if (
      low
        ? covered !== (comms.isOpen() || !!objectDetails?.isOpen())
        : state.shipTrouble && detailsAt !== besideDetails()?.x
    )
      ui.invalidate();
    sceneOverlay.draw(ui);
    own(() => talkWindow.draw(ui));
    diagnostics.draw();
    if (context && state.objectMenuAt && actions.objectDetails)
      drawObjectActions(ui, context, state.objectMenuAt, state.pending, {
        close: () => liveObjectDetailsActions.close(),
        inspect: () => liveObjectDetailsActions.inspect?.(),
        action(id) {
          const latest = state.objectDetails;
          if (
            state.objectMenuAt &&
            latest?.placementId === context.placementId &&
            objectActionEnabled(latest, id, state.pending)
          )
            liveObjectDetailsActions.action(id);
        },
      });
    const disabledVisuals = diagnostics.disabled();
    if (disabledVisuals.length)
      ui.text(
        `Visual debug: ${disabledVisuals.join(", ")} off · F3`,
        24,
        topHud.bottom + (state.status === "ready" ? 8 : 25),
        12,
        palette.gold,
        w - 48,
      );
    touch.draw();
    const besideWindow =
      !!inventory?.isOpen() ||
      comms.isOpen() ||
      (!!objectDetails?.isOpen() && !cardAt);
    const chatY = Math.min(
      h - 16,
      (effectsTop ?? (hudReadings as Rect | undefined)?.y ?? h) - 10,
      (thumbs?.crown ?? h) - 8,
    );
    if (
      canChat() &&
      !menu &&
      (!besideWindow || chat?.open()) &&
      // No room over the thumbs: a phone has its own place for it.
      (!thumbs || chatY >= 220 || chat?.open())
    ) {
      const fallen =
        ui.phone && state.vitals?.state === "dead"
          ? deathRect(w, h)
          : undefined;
      const drawChat = () =>
        chat?.draw(
          chat.open()
            ? Math.max(160, Math.min(chatY, (payload?.y ?? h) - 8))
            : chatY,
          besideWindow,
          // On a phone it stands under the news instead of behind it.
          fallen && { x: fallen.x, y: fallen.y + fallen.h + 8, w: 94, h: 48 },
          [hudReadings, topHud.vessel, troublePanel, berthPanel].filter(
            (r) => !!r,
          ),
          feedbackTop,
        );
      if (chat?.open()) own(drawChat);
      else drawChat();
      const at = chat?.place();
      if (at) instruments.push(at);
    }
    if (
      ui.keyboard &&
      !chat?.open() &&
      !inventory?.isOpen() &&
      !ui.gridHint() &&
      // The notice of a place has this row while it is a line.
      !ui.hits.some((q) => q.id === WAY_LINE)
    ) {
      // Leave the bottom instruments and action shortcuts unobstructed.
      const chip = ui.hits.find((q) => q.id === WAY_CHIP)?.rect,
        end = chip && chip.y < 30 ? chip : topHud.vessel;
      const left = end.x + end.w + 12;
      const space = topHud.buttons[0].x - left - 12;
      const compact = space < 250;
      ui.text(
        ui.inputModality === "gamepad"
          ? "D-pad move   •   A select   •   B return"
          : space >= 370
            ? "Interface focus   •   Tab next   •   Enter select   •   F6 return to game"
            : "Tab next   •   Enter select   •   F6 return",
        compact ? 12 : left,
        compact ? topHud.bottom + 1 : 33,
        12,
        palette.gold,
        compact ? w - 24 : space,
      );
    }
    ui.setWorldCursor(
      state.combat?.enabled &&
        state.interior &&
        !state.seated &&
        !menu &&
        !inventory?.isOpen() &&
        state.status === "ready"
        ? COMBAT_CURSOR
        : "default",
    );
  };
  const drawGame = () => {
    drawHud();
    pickupControls.draw();
    if (tradeAsks() && state.trade && state.inventory)
      tradeWindow.draw(state.trade, state.inventory, state.pending, ownError());
    if (currentActions.practice) {
      const time = currentActions.practice.seconds(),
        phone = !!ui.phone;
      const label =
        "PRACTICE · " +
        Math.floor(time / 60) +
        ":" +
        String(time % 60).padStart(2, "0") +
        " · LEAVE";
      const w = Math.min(ui.width - 16, phone ? 196 : 232);
      drawButton(
        ui,
        "practice-leave",
        label,
        {
          x: phone
            ? ui.width - w - 16
            : ui.width - w - (ui.width >= 880 ? 130 : 12),
          y: phone
            ? ui.height > ui.width
              ? 186
              : 72
            : ui.width >= 880
              ? 12
              : 122,
          w,
          h: phone ? 40 : 36,
        },
        currentActions.practice.leave,
        { fontSize: phone ? 14 : 15 },
      );
    }
  };
  ui.draw = () => {
    pictured = false;
    paintedTip = undefined;
    ui.looks = state.windowLooks;
    if (
      inventory &&
      (!inventory.isOpen("character") ||
        !state.hasActor ||
        state.status !== "ready")
    )
      releaseCharacterPreview?.();
    canvas.setAttribute(
      "aria-description",
      `${state.modelStatus}. Connection ${state.status}. ${state.hasActor ? `${state.shipName}. ${state.interior ? "Deck" : "Flight"} view. ${state.seated ? "Control seat occupied" : state.resting ? "Seated" : "On foot"}.` : "Character entry"} ${state.error}`,
    );
    if (ui.phone)
      ui.modal = menu || !state.hasActor || state.status !== "ready";
    if (ui.phone && (windowOpen() || talking())) touch.release();
    lastQualityHint =
      !menu && state.status === "ready"
        ? currentActions.qualityHint?.()
        : undefined;
    holdPageNotice(false);
    if (!kitGallery.draw()) own(drawGame);
    // The window went away, or a part of the interface has the screen.
    if (wasPictured && !pictured)
      currentActions.objectDetails?.live?.("", NOWHERE, NOWHERE);
    wasPictured = pictured;
    const window =
      state.objectDetails?.target && objectDetails?.isOpen()
        ? objectDetails.bounds()
        : undefined;
    if (
      focusNext &&
      (focusNext === "comms"
        ? comms.isOpen()
        : window && focusNext === state.objectDetails?.placementId)
    ) {
      focusNext = "";
      ui.focusFirst();
    }
    const focused = ui.keyboard && ui.hits.find(({ id }) => id === ui.focus);
    targetFocused =
      !!window &&
      !!focused &&
      contains(window, focused.rect.x + 1, focused.rect.y + 1);
  };
  return {
    chatNote: (note: ChatNote) => chat?.history()?.record(note),
    invalidate: () => ui.invalidate(),
    /** The game goes on while another tool has the screen. */
    setVisible(visible: boolean) {
      ui.setVisible(visible);
    },
    paintMetrics(): CanvasUIPaintMetrics {
      const metrics = ui.paintMetrics?.();
      return metrics
        ? {
            repaints: metrics.repaints,
            skippedUnchanged: Math.max(
              metrics.skippedUnchanged,
              skippedUnchanged,
            ),
            textureUploads: metrics.textureUploads,
            fullTextureUploads: metrics.fullTextureUploads,
            idlePaintChecks: metrics.idlePaintChecks,
            markPaints: metrics.markPaints,
            pieces: metrics.pieces,
            uploadedBytes: metrics.uploadedBytes,
            paintMs: metrics.paintMs,
            causes: metrics.causes,
          }
        : {
            repaints: 0,
            skippedUnchanged,
            textureUploads: 0,
          };
    },
    update(next: GameUIState, nextActions?: GameUIActions) {
      const prev = state;
      const prevActions = currentActions;
      const activeActions = nextActions ?? currentActions;
      const normalFlight =
        !navVisible &&
        !menu &&
        !tactical.open &&
        !factions.open &&
        !skills.open &&
        !kitGallery.isOpen() &&
        !inventory?.isOpen() &&
        !activeActions.readService?.() &&
        next.hasActor &&
        prev.hasActor &&
        next.connected &&
        prev.connected &&
        next.status === "ready" &&
        prev.status === "ready";
      // The map alone: a ship that moved by less than a pixel moved nothing on it.
      const onChart =
        tactical.open &&
        !menu &&
        !factions.open &&
        !skills.open &&
        !kitGallery.isOpen() &&
        !inventory?.isOpen() &&
        !activeActions.readService?.()
          ? { differs: tactical.differs(prev, next) }
          : undefined;
      const hudDiff = normalFlight ? flightHudDiff(prev, next) : undefined;
      const stateEqual = hudDiff
        ? hudDiff.equal
        : onChart
          ? !onChart.differs
          : visualStateEqual(prev, next);
      // The flight goes on behind an open window.
      const behindWindow =
        !normalFlight &&
        !onChart &&
        !navVisible &&
        !stateEqual &&
        windowOpen() &&
        visualStateEqual(windowPixels(prev), windowPixels(next));
      const readings =
        hudDiff &&
        !stateEqual &&
        !!hudReadings &&
        !flightInfo.open &&
        !networkInfo.open &&
        // A talk shows it too.
        (!talking() || prev.vitals?.health === next.vitals?.health) &&
        changedReadings(prev, next, hudDiff);
      const actionsEqual =
        nextActions === undefined || visualStateEqual(prevActions, nextActions);
      const serviceChanged = activeActions.readService?.() !== lastService;
      const graphicsExternalChanged =
        (!menu &&
          next.status === "ready" &&
          activeActions.qualityHint?.() !== lastQualityHint) ||
        (menu &&
          systemMenu.page === "Graphics" &&
          (!visualStateEqual(
            lastGraphicsAntialiasing,
            activeActions.readAntialiasing?.() ?? next.antialiasing,
          ) ||
            !visualStateEqual(
              lastGraphicsBackend,
              activeActions.readRenderBackend?.(),
            )));
      state = next;
      if (nextActions !== undefined) currentActions = nextActions;
      if (
        (stateEqual ||
          (networkInfo.open &&
            prev.status === next.status &&
            prev.hasActor === next.hasActor &&
            prev.connected === next.connected) ||
          (flightInfo.open &&
            prev.shipName === next.shipName &&
            prev.flightTelemetry?.id === next.flightTelemetry?.id &&
            prev.status === next.status &&
            prev.hasActor === next.hasActor &&
            prev.connected === next.connected &&
            prev.vitals?.state === next.vitals?.state)) &&
        prev.windowLooks === next.windowLooks &&
        actionsEqual &&
        !serviceChanged &&
        !graphicsExternalChanged
      ) {
        skippedUnchanged++;
        ui.recordSkippedUnchanged?.();
        return;
      }
      if (
        !visualStateEqual(prev.characterAppearance, next.characterAppearance)
      ) {
        const serialized = JSON.stringify(next.characterAppearance ?? {});
        if (serialized !== appearanceServerJson) {
          appearance = { ...next.characterAppearance };
          appearanceServerJson = serialized;
        }
      }
      if (state.shipName !== draftSource) {
        draftSource = state.shipName;
        shipDraft = draftSource;
      }
      if (
        readings &&
        prev.windowLooks === next.windowLooks &&
        actionsEqual &&
        !serviceChanged &&
        !graphicsExternalChanged
      ) {
        if (readings.plate) ui.repaint(READINGS, READABLE_MS);
        if (readings.helm) ui.repaint(HELM, READABLE_MS);
        return;
      }
      // Beside something to climb over, a key appears or goes. Thumbs have a ring for it.
      if (
        normalFlight &&
        prev.vaultPrompt !== next.vaultPrompt &&
        prev.windowLooks === next.windowLooks &&
        actionsEqual &&
        !serviceChanged &&
        !graphicsExternalChanged &&
        !ui.phone &&
        !touchNow() &&
        flightHudDiff(prev, { ...next, vaultPrompt: prev.vaultPrompt }).equal
      )
        return ui.repaint(BESIDE, 0);
      if (
        onChart?.differs === "words" &&
        prev.windowLooks === next.windowLooks &&
        actionsEqual &&
        !serviceChanged &&
        !graphicsExternalChanged
      ) {
        ui.because?.("distances on the map");
        return ui.wake(CHART_WORDS_MS);
      }
      if (
        behindWindow &&
        prev.windowLooks === next.windowLooks &&
        actionsEqual &&
        !serviceChanged &&
        !graphicsExternalChanged
      ) {
        ui.because?.("flight behind a window");
        // The menu tells the place of the ship, and a service reads rows of its own.
        return ui.wake(
          menu || activeActions.readService?.() ? READABLE_MS : 5 * READABLE_MS,
        );
      }
      for (const cause of stateEqual
        ? ["actions or service"]
        : changedFields(prev, next))
        ui.because?.(cause);
      change();
    },
    /** The chart of this star system, with this place in the middle. */
    showOnChart(place: { x: number; y: number; across?: number }) {
      if (!state.connected || !state.tactical) return false;
      tactical.show(state, place);
      return tactical.open;
    },
    openRepairStock(deviceId: string) {
      if (
        !state.connected ||
        !state.inventory ||
        !inventory?.openRepairStock(deviceId, state.inventory)
      )
        return false;
      menu = false;
      change();
      return true;
    },
    /** A page of the menu, for a window that leads there. */
    openMenu,
    /** Tools of the developer mode that work over the game. */
    openTool(id: "kit" | "flight" | "network" | "renderer") {
      if (id === "kit") void kitGallery.open();
      else if (id === "renderer") {
        if (!diagnostics.isOpen()) diagnostics.toggle();
      } else {
        const info = id === "flight" ? flightInfo : networkInfo;
        if (!info.open) info.toggle(state);
      }
      change();
    },
    /** The pages before the game changed what this browser keeps. */
    settingsChanged() {
      ui.scale = savedScale();
      showGroundLabels = savedLabels();
      change();
    },
    /** The map of space. */
    openChart: () => tactical.show(state),
    openContainer(id: string) {
      if (!state.connected || !state.inventory || !inventory) return false;
      const opened = inventory.openContainer(id, state.inventory);
      if (opened) {
        menu = false;
        change();
      }
      return opened;
    },
    /** Shortcuts act only on the current painted action, never on a
     * folded, superseded or covered notice. */
    pressNoticeAction(id: string) {
      if (state.contextNotice?.action?.id !== id) return;
      ui.hits.find((hit) => hit.id === id && !hit.disabled)?.action?.();
    },
    movementBlocked: () => {
      if (chat?.open()) return true;
      const service = actions.readService?.();
      return (
        (!!service && !service.allowWalking) ||
        kitGallery.isOpen() ||
        menu ||
        tactical.open ||
        flightInfo.open ||
        networkInfo.open ||
        factions.open ||
        skills.open ||
        ui.blocked(!!service?.allowWalking)
      );
    },
    // Only the held helm directions can pass the chart's modal layer.
    // A second window, keyboard focus or a dialog still takes precedence.
    helmWindow: () => {
      if (!tactical.open) return windowOpen();
      return atHelm() && state.status === "ready" && !windowOpen(true)
        ? ("chart" as const)
        : true;
    },
    blocked: () => windowOpen(),
    paintedTip: () => paintedTip,
    overTip: () => {
      const id = paintedTip?.id;
      if (
        id &&
        tipBox &&
        paintedTip?.anchor &&
        overActionTip(ui, "object-tip", id, tipBox)
      )
        return id;
    },
    pointerBlocked: () =>
      !!chat?.open() ||
      flightInfo.open ||
      networkInfo.open ||
      kitGallery.isOpen() ||
      factions.open ||
      skills.open ||
      menu ||
      ui.pointerBlocked(),
    dispose: () => {
      globalThis.visualViewport?.removeEventListener("resize", viewportChanged);
      globalThis.visualViewport?.removeEventListener("scroll", viewportChanged);
      releaseCharacterPreview?.();
      tactical.close();
      pickupControls.dispose();
      touch.dispose();
      forgetPage();
      disconnectControls();
      inventory?.dispose();
      objectDetails?.dispose();
      flightInfo.close();
      networkInfo.close();
      clearTimeout(graphicsTimer);
      stopIdleInput?.();
      diagnostics.dispose();
      ui.dispose();
    },
  };
}
export {
  drawSlot,
  drawTransferSlot,
  slotGrid,
  slotRefusal,
  type SlotFilter,
  type SlotLayout,
  type SlotStack,
  type TransferSlot,
} from "./slot-grid";
