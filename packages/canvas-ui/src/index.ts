import { drawMarker, edgeLayout, type BearingMarker } from "./edge-markers";
import {
  drawTargetReticle,
  resolveMarkers,
  reticleRevision,
  type ReadTargetFrames,
  type TargetVitals,
  type TrackedMarker,
} from "./target-reticle";
import { flightHudPixels } from "./flight-diagnostics-hud";
import { createFlightDiagnostics } from "./flight-diagnostics";
import {
  createNetworkDiagnostics,
  type NetworkReading,
} from "./network-diagnostics";
export type { NetworkReading, SimulationStats } from "./network-diagnostics";
import type { FlightReading } from "./flight-diagnostics-model";
export type { FlightReading } from "./flight-diagnostics-model";
import { drawAudioMenu, type AudioMix } from "./audio-menu";
import {
  createFactionWindow,
  type Factions,
  type FactionActions,
} from "./factions";
import {
  createGainMessage,
  createSkillsWindow,
  drawGainMessage,
  progressSummary,
  type ProgressActions,
  type ProgressState,
} from "./skills-window";
export type { ProgressState } from "./skills-window";
import {
  drawEnvelope,
  drawPayload,
  payloadHeight,
  nearestContact,
  overlayRevision,
  type FireActions,
  type FireOverlay,
} from "./fire-control";
import {
  createTacticalMap,
  type ChartContact,
  type Navigation,
  type Survey,
} from "./tactical-map";
import {
  drawHatchGuidance,
  hatchRevision,
  type HatchCue,
} from "./hatch-guidance";
import {
  drawReadout,
  drawServiceAction,
  drawNotice,
  drawStepper,
  drawBearing,
} from "./glass-controls";
import {
  drawSteeringControls,
  STEERING_CONTROLS_HEIGHT,
} from "./controls-menu";
import type { CanvasServiceView } from "./ship-systems";
import { logicalUiScale } from "@sidereal/ui/theme";
import { createComponentGallery } from "./component-gallery";
import { onboardingCopy } from "./onboarding-copy";
import { COMBAT_CURSOR } from "./combat-cursor";
import {
  drawSharedEntry,
  type SharedEntryState,
  type SharedEntryActions,
} from "./shared-entry";
import {
  appearanceControlsHeight,
  drawAppearanceControls,
} from "./appearance-controls";
import {
  dismissGroundLootMenu,
  drawGroundLoot,
  groundLootRevision,
} from "./ground-loot";
import type { GroundItemLabel } from "@sidereal/render/ground-items";
import type { LocalLightLimit } from "@sidereal/render/local-light-budget";
import { topHudLayout } from "./system-menu-layout";
import { drawGraphicsMenu, GRAPHICS_MENU_HEIGHT } from "./graphics-menu";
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
import { destinationPagination } from "./destinations";
import {
  createInventoryUI,
  type InventoryState,
  type InventoryActions,
} from "./inventory";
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
  palette,
  visualStateEqual,
  type CanvasUIPaintMetrics,
} from "./toolkit";
import {
  airlockCountdown,
  drawAirlockStatus,
  type AirlockStatus,
} from "./airlock-status";
export type { AirlockStatus } from "./airlock-status";
import { hasNearbyEvaGear, type EvaReserves } from "./eva-reserves";
import type { CrewStatus } from "./character-sheet";
import { drawHudIcon } from "./hud-icons";
import {
  combatSupplyLine,
  createCombatFeedback,
  type CombatHitFeedback,
  type VitalsFeedback,
} from "./combat-feedback";
export { carriedRefills } from "./combat-feedback";
export type { CombatHitFeedback, VitalsFeedback } from "./combat-feedback";
import {
  cargoReload,
  drawShipRearm,
  rearmHeight,
  type RearmIntent,
} from "./ship-rearm";
import { actionBarRect, playerStatusRect, contextHudRects } from "./action-bar";
import { drawMedkitHud, medkitPanel } from "./medkit-hud";
import {
  drawHudStatus,
  drawShipActions,
  drawShipNavigation,
  shipActionRects,
  selectShipWeapon,
  type ShipWeaponGroup,
  type HelmAim,
  shipHudContext,
  type ShipHudState,
} from "./ship-hud";
import { createDiagnosticsUI } from "./diagnostics";
import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import {
  clampWindow,
  destinationBearing,
  flex,
  grid,
  type Rect,
} from "./layout";
export { gameplayIntent } from "./layout";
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
export {
  drawGlassCard,
  drawGlassTabBar,
  type GlassCardOptions,
  type GlassTabItem,
} from "./glass-controls";
/** A canvas service window the system menu can open (account, ship systems…). */
export type MenuService = { id: string; label: string };
export const MENU_TABS = [
  "Controls",
  "Display",
  "Graphics",
  "Audio",
  "Vessel",
  "Crew",
  "Account",
] as const;
export type MenuTab = (typeof MENU_TABS)[number];
export type GameUIState = {
  tactical?: Navigation;
  markerTarget?: { x: number; y: number; key?: string; vitals?: TargetVitals };
  objective?: { x: number; y: number };
  factions?: Factions;
  /** Own level, skills and points (#471). Absent until the server has sent them. */
  progress?: ProgressState;
  zones?: readonly string[];
  contextNotice?: { title: string; lines: readonly string[] };
  accountKind?: "oidc" | "development";
  /** Account tab: signed-in name, status line and whether a character transfer applies. */
  account?: { name: string; note: string; transfer: boolean };
  /** Vessel tab: canvas ship service windows currently available. */
  vesselServices?: readonly MenuService[];
  sharedEntry?: SharedEntryState;
  characterAppearance?: CrewAppearance;
  audio?: AudioMix;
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
    /** Second line: reloading, the weapon's mode, or "not yet usable" for held tools. */
    note?: string;
    /** The latest accepted shot's authoritative result (damage number feedback). */
    lastHit?: CombatHitFeedback;
  };
  /** Own authoritative health (own_character_vitals). */
  vitals?: VitalsFeedback;
  suit?: CrewStatus["suit"];
  flightTelemetry?: { id: string; read(): FlightReading };
  networkTelemetry?: () => NetworkReading | undefined;
  shipHud?: ShipHudState;
  inventory?: InventoryState;
  objectDetails?: ObjectDetailsState;
  suitWarning?: { reason: string; danger: boolean; due: bigint };
  objectMenuAt?: { x: number; y: number };
  interactionPrompt?: string;
  airlock?: AirlockStatus;
  /** Outside the hull (EVA, wiki Systems/EVA): status line, controls and key offers. */
  eva?: {
    reserves?: EvaReserves;
    label: string;
    help: string;
    /** M would lock the boots onto the hull under the body. */
    maglock: boolean;
    /** Far from the own ship: B starts the rescue beacon. */
    stranded: boolean;
    beacon: boolean;
  };
  status: string;
  error: string;
  modelStatus: string;
  hasActor: boolean;
  connected: boolean;
  actorName: string;
  shipName: string;
  seated: boolean;
  resting?: boolean;
  nearStation: boolean;
  interior: boolean;
  speed?: number;
  heading?: number;
  mass?: number;
  thrust?: number;
  x?: number;
  y?: number;
  revision?: string;
  receipts: number;
  pending: boolean;
  vistaId: string;
  reducedMotion: boolean;
  destinations: {
    appearance?: string;
    id: string;
    name: string;
    kind: string;
    x: number;
    y: number;
  }[];
};
export type GameUIActions = FireActions &
  FactionActions &
  ProgressActions & {
    waypoint?(point?: { x: number; y: number }): void;
    autopilot?(): void;
    chartContacts?(): ChartContact[];
    chartHull?(kind: "ship" | "sentinel"): HTMLCanvasElement | undefined;
    chart?(
      characterId: string,
      systemId: string,
      invalidate: () => void,
    ): Survey | undefined;
    sharedEntry?: SharedEntryActions;
    groundItems?: () => readonly GroundItemLabel[];
    markerBasis?: () =>
      { alpha: number; scale: number; heading: number } | undefined;
    /** Project tracked contacts and points with the displayed camera. */
    targetFrames?: ReadTargetFrames;
    hatchGuidance?: () => readonly HatchCue[];
    audio?: (patch: Partial<AudioMix>) => void;
    sound?: (cue: "open" | "close" | "click" | "scan") => void;
    graphics?: (patch: Partial<GraphicsSettings>) => void;
    graphicsReset?: () => void;
    antialiasing?: (patch: Partial<AntialiasingSettings>) => void;
    readAntialiasing?: () => AntialiasingSnapshot | undefined;
    readRenderBackend?: () => RenderBackendSnapshot | undefined;
    renderBackend?: (value: RenderBackendChoice) => void;
    applyRenderBackend?: () => void;
    localLightLimit?: (limit: LocalLightLimit) => void;
    combat?: () => void;
    readHelmAim?: () => HelmAim | undefined;
    rearmShip?: (intent: RearmIntent) => void;
    /** Stop the medkit in use. The medkit is kept. */
    cancelMedkit?: () => void;
    selectShipWeapon?: (group: ShipWeaponGroup) => void;
    defense?: () => void;
    cruise?: () => void;
    supercruise?: () => void;
    /** Open a canvas service window by id ("account", "ship-systems", …). */
    openService?: (id: string) => void;
    readService?: () => CanvasServiceView | undefined;
    /** Close the open canvas service window; true when one was open. */
    closeService?: () => boolean;
    signOut?: () => void;
    inventory?: InventoryActions;
    objectDetails?: ObjectDetailsActions;
    interact?: () => void;
    diagnostics?: (enabled: boolean) => RenderDiagnostics | undefined;
    frameCapture?: import("@sidereal/render/diagnostics").CaptureControls;
    diagnosticsToggle?: (key: import("./diagnostics").DebugFeature) => void;
    diagnosticsReset?: () => void;
    diagnosticsQuality?: (
      patch: Partial<import("@sidereal/render/render-quality").RenderQuality>,
    ) => void;
    view: () => void;
    station: () => void;
    enter: (name: string) => void;
    rename: (name: string) => void;
    vista: (id: string) => void;
    motion: (reduced: boolean) => void;
    camera: () => void;
    focusDestination: (id?: string) => void;
    crew: (appearance: CrewAppearance) => void;
    dismiss: () => void;
    retry: () => void;
  };
/** Key reference in the Controls tab; window/mode keys are the Open buttons. */
export const CONTROL_KEYS: readonly (readonly [string, string])[] = [
  ["WASD", "Walk (camera relative) · Shift sprint"],
  ["E", "Use · airlock · take or leave seat"],
  ["W S · A D", "Helm: thrust · turn"],
  ["F", "Factions · standings and war"],
  ["K", "Skills · level and points"],
  ["M", "Tactical map · right-click for waypoint"],
  ["P", "Helm autopilot · WASD overrides"],
  ["Y", "Ship systems"],
  ["1–6", "Select or deselect helm fire group"],
  ["L", "Acquire or release missile lock"],
  ["R", "Reload selected bank from ship storage"],
  ["LMB · Space", "Helm fire · aim with cursor"],
  ["T", "Return fire · recent attackers in scanner view"],
  ["X", "Helm cruise · WASD overrides"],
  ["J", "Supercruise · A/D trim · J exits"],
  ["Mouse", "Aim · left click fire · R reload"],
  ["1–5 · 9 0", "Action bar · quick slots"],
  ["Right-drag", "Orbit · wheel zooms"],
  ["X · B", "EVA stabiliser · beacon when stranded"],
  ["Esc → Vessel", "Docking & rescue · EVA tethers"],
  ["Vessel → EVA suit", "Mag boots · aboard only"],
  ["Esc", "Menu · close windows"],
  ["F2", "Ship diagnostics"],
  ["F3 · F4", "Render diagnostics · network diagnostics"],
  ["F6", "Interface focus"],
];
const CONTROLS_TAB_HEIGHT = 198 + CONTROL_KEYS.length * 26 + 56;
/**
 * Stable action proxy that dispatches every invocation through the latest
 * action object while preserving optional-method presence checks.
 * This ensures skipped unchanged repaints never leave stale closures in hits.
 */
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
  scene: Scene,
  initial: GameUIState,
  initialActions: GameUIActions,
  vistas: readonly { id: string; name: string }[],
) {
  let currentActions = initialActions;
  const actions = createLiveActionProxy(() => currentActions);
  const liveInventoryActions = createLiveActionProxy(
    () => currentActions.inventory,
  );
  const liveObjectDetailsActions = createLiveActionProxy(
    () => currentActions.objectDetails,
  );
  const liveSharedEntryActions = createLiveActionProxy(
    () => currentActions.sharedEntry,
  );
  const ui = new CanvasUI(canvas, scene);
  ui.reducedMotion = () => state.reducedMotion;
  const diagnostics = createDiagnosticsUI(
    ui,
    (enabled) => currentActions.diagnostics?.(enabled),
    actions.diagnosticsToggle || actions.diagnosticsReset
      ? {
          capture: actions.frameCapture,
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
  const objectDetails = initialActions.objectDetails
    ? createObjectDetailsUI(ui, liveObjectDetailsActions)
    : undefined;
  const componentGallery = createComponentGallery(
    ui,
    () => {
      menu = true;
    },
    () => state.reducedMotion,
  );
  let navVisible = false;
  let releaseCharacterPreview: (() => void) | undefined;
  const inventory = initialActions.inventory
    ? createInventoryUI(ui, liveInventoryActions, {
        presets: Object.keys(CREW_OUTFITS),
        appearance: () => appearance,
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
      })
    : undefined;
  let state = initial,
    menu = false,
    tab: MenuTab = "Controls";
  let inspectingDestination = false;
  let chosenDestination = "",
    selectedDestination = "",
    navExpanded = false,
    destinationPage = 0,
    scrollY = 0,
    maxScroll = 0;
  let showGroundLabels = true;
  const flightInfo = createFlightDiagnostics(ui);
  const networkInfo = createNetworkDiagnostics(ui, (enabled) =>
    currentActions.diagnostics?.(enabled),
  );
  const tactical = createTacticalMap(ui, actions);
  const factions = createFactionWindow(ui, actions);
  const skills = createSkillsWindow(ui, actions);
  const gainMessage = createGainMessage();
  const progressState = () =>
    state.hasActor && state.connected && state.status === "ready"
      ? state.progress
      : undefined;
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
  const hasShipSystems = () =>
    !!actions.openService &&
    state.vesselServices?.some((service) => service.id === "ship-systems");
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
    (!menu || tab === "Vessel") &&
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
    } else if (
      s.bank !== intent.bank ||
      s.unlimited ||
      (intent.source === "station"
        ? s.stationId !== intent.stationId ||
          s.price !== intent.expectedPrice ||
          s.credits < BigInt(s.price)
        : !cargoReload(s))
    )
      return;
    actions.rearmShip?.(intent);
  };
  ui.shortcut = (code) => {
    if (actions.readService?.()) return false;
    if (componentGallery.isOpen()) return false;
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
    if (flightInfo.open) return false;
    if (skills.open) {
      if (code !== "KeyK") return false;
      skills.close();
      return true;
    }
    if (
      code === "KeyK" &&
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
      if (code !== "KeyF") return false;
      factions.close();
      return true;
    }
    if (
      code === "KeyF" &&
      !menu &&
      !inventory?.isOpen() &&
      !tactical.open &&
      factionState()
    ) {
      factions.show();
      return true;
    }
    if (tactical.open) {
      if (code === "KeyM") tactical.close();
      else if (
        code === "KeyP" &&
        state.tactical?.canPilot &&
        state.tactical.waypoint
      )
        tactical.togglePilot();
      else return code !== "Escape";
      return true;
    }
    if (
      !menu &&
      !inventory?.isOpen() &&
      state.tactical &&
      state.connected &&
      state.status === "ready"
    ) {
      if (code === "KeyM") {
        actions.sound?.("scan");
        tactical.show(state);
        return true;
      }
      if (
        code === "KeyP" &&
        state.tactical.canPilot &&
        state.tactical.waypoint
      ) {
        tactical.togglePilot();
        return true;
      }
    }
    if (
      code === "KeyY" &&
      !menu &&
      !inventory?.isOpen() &&
      state.hasActor &&
      state.connected &&
      state.status === "ready" &&
      shipHudContext(state.interior, state.eva, !!state.shipHud) &&
      hasShipSystems()
    ) {
      actions.openService?.("ship-systems");
      return true;
    }
    if (code === "KeyR" && !menu) {
      const s = rearmState();
      if (s) {
        const intent = cargoReload(s);
        if (intent) sendRearm(intent);
        return true;
      }
    }
    if (
      (/^(Digit|Numpad)[1-6]$/.test(code) || code === "KeyL") &&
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
        if (code === "KeyL") {
          if (fire.missile && fire.missile.variant !== "standard") {
            const id = fire.missile.target
              ? ""
              : nearestContact(actions.readOverlay?.(), ui.width, ui.height);
            if (id !== undefined) actions.lock?.(id);
          }
          return true;
        }
        const n = Number(code.slice(-1));
        if (fire.groups.some((g) => g.number === n && g.guns + g.missiles))
          actions.selectGroup?.(n);
        return true;
      }
      if (code !== "Digit1" && code !== "Digit2") return false;
      selectShipWeapon(
        ui,
        state.shipHud,
        code === "Digit1" ? "guns" : "missiles",
        actions.selectShipWeapon,
      );
      return true;
    }
    if (code === "KeyZ" && state.hasActor && !menu) {
      showGroundLabels = !showGroundLabels;
      ui.invalidate();
      return true;
    }
    if (code === "F3") {
      diagnostics.toggle();
      return true;
    }
    if (code === "KeyN" && state.hasActor && state.connected && !menu) {
      toggleNavigation();
      return true;
    }
    if (!state.hasActor || !state.connected || !inventory || !state.inventory)
      return false;
    if ((code === "KeyI" || code === "KeyC") && !menu) {
      inventory.toggle(code === "KeyI" ? "inventory" : "character");
      actions.sound?.(inventory.isOpen() ? "open" : "close");
      return true;
    }
    if (!menu && inventory.isOpen() && code === "KeyR")
      return inventory.rotate();
    if (
      !menu &&
      !inventory.isOpen() &&
      !shipHudContext(state.interior, state.eva, !!state.shipHud) &&
      /^Digit[1-5]$/.test(code)
    ) {
      actions.inventory?.activateHotbar(Number(code.slice(-1)) - 1);
      return true;
    }
    if (
      !menu &&
      (inventory.isOpen() ||
        !shipHudContext(state.interior, state.eva, !!state.shipHud)) &&
      (code === "Digit9" || code === "Digit0")
    ) {
      inventory.quickSlot(
        code === "Digit9" ? 0 : 1,
        state.inventory,
        inventory.isOpen(),
        state.pending,
      );
      return true;
    }
    return false;
  };
  ui.scroll = (delta, x, y, horizontalDelta) => {
    if (factions.open) return factions.scroll(delta);
    if (skills.open) return skills.scroll(delta);
    if (tactical.open)
      return tactical.scroll(delta, x ?? ui.width / 2, y ?? ui.height / 2);
    if (actions.readService?.()?.scroll(delta, x, y)) return ui.invalidate();
    if (componentGallery.scroll(delta, x, y)) return;
    if (diagnostics.scroll(delta, x, y)) return;
    if (!menu && objectDetails?.scroll(delta, x, y)) return;
    if (!menu && inventory?.isOpen()) {
      inventory.scroll(delta, x, y, horizontalDelta);
      return;
    }
    if (menu) {
      scrollY = Math.max(0, Math.min(maxScroll, scrollY + delta));
      ui.focus = "";
      ui.invalidate();
    }
  };
  let windowRect: Rect | undefined,
    name = "Captain",
    shipDraft = initial.shipName,
    draftSource = initial.shipName;
  let appearance: CrewAppearance = { ...initial.characterAppearance };
  let appearanceServerJson = JSON.stringify(initial.characterAppearance ?? {});
  const customize = () => {
    actions.crew(appearance);
    ui.invalidate();
  };
  const change = () => ui.invalidate();
  const drawFeedback = createCombatFeedback();
  ui.escape = () => {
    if (networkInfo.open) return networkInfo.close();
    if (flightInfo.open) return flightInfo.close();
    if (factions.open) return factions.close();
    if (skills.open) return skills.close();
    if (tactical.open) return tactical.close();
    if (actions.readService?.()?.close?.()) return change();
    if (componentGallery.isOpen()) {
      componentGallery.close();
      menu = true;
      return change();
    }
    if (!menu && actions.closeService?.()) return change();
    if (menu) menu = false;
    else if (inventory?.isOpen()) inventory.close();
    else if (objectDetails?.isOpen()) objectDetails.close();
    else if (state.inventory?.medkit?.use && actions.cancelMedkit)
      return actions.cancelMedkit();
    else menu = !menu;
    actions.sound?.(menu ? "open" : "close");
    change();
  };
  const setMenu = () => {
    menu = !menu;
    actions.sound?.(menu ? "open" : "close");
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
      return { framed: [], edge: [] };
    const add = (
      kind: BearingMarker["kind"],
      point?: { x: number; y: number },
      local = false,
      track?: Pick<TrackedMarker, "key" | "position" | "vitals">,
    ) => {
      if (
        !point ||
        (!local && (state.x === undefined || state.y === undefined))
      )
        return;
      const x = point.x - (local ? 0 : state.x!),
        y = point.y - (local ? 0 : state.y!),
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
    add("waypoint", state.tactical?.waypoint);
    const locked = state.markerTarget;
    add("target", locked, false, { key: locked?.key, vitals: locked?.vitals });
    const details = state.objectDetails;
    add("selection", details?.relativePosition, true, {
      key: details?.placementId,
      position: details?.position,
      vitals: details?.vitals,
    });
    if (chosenDestination)
      add(
        "selection",
        state.destinations.find((d) => d.id === chosenDestination),
        false,
        { key: "space:body:" + chosenDestination },
      );
    add("objective", state.objective);
    const { framed, edge } = resolveMarkers(
      markers,
      currentActions.targetFrames,
      ui.width,
      ui.height,
    );
    return { framed, edge: edgeLayout(ui.width, ui.height, edge) };
  };
  const showHatches = () =>
    !!state.eva &&
    !state.seated &&
    state.hasActor &&
    state.connected &&
    !state.interior &&
    !menu &&
    !componentGallery.isOpen() &&
    !actions.readService?.();
  // Tracking changes between network updates. Repaint on a label change,
  // never for each cursor sample or intermediate turret angle.
  let overlay: FireOverlay | undefined;
  let helmAim: HelmAim | undefined;
  ui.frameRevision = () => {
    helmAim = undefined;
    overlay = undefined;
    const revision = flightInfo.revision(state);
    const networkRevision = networkInfo.revision(state);
    if (networkRevision) return networkRevision;
    if (revision) return revision;
    if (factions.open || skills.open) return "";
    if (tactical.open) return tactical.revision();
    const { framed, edge } = bearings();
    const cue =
      reticleRevision(framed, ui.width, ui.height) +
      ";" +
      edge.map((p) => Math.round(p.x) + "," + Math.round(p.y)).join("|");
    if (showHatches())
      return cue + hatchRevision(actions.hatchGuidance?.() ?? []);
    if (menu || componentGallery.isOpen() || actions.readService?.()) return "";
    const ground =
      state.interior && showGroundLabels
        ? groundLootRevision(actions.groundItems?.() ?? [])
        : "";
    const cycle = airlockStatus()?.cycle;
    if (cycle) return ground + "|" + airlockCountdown(cycle);
    if (ground) return cue + ground;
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
      if (bank.count && !bank.blocked) helmAim = currentActions.readHelmAim?.();
    }
    return (
      cue + (helmAim ?? "") + overlayRevision(overlay, ui.width, ui.height)
    );
  };
  let breathTimer: ReturnType<typeof setTimeout> | undefined;
  let lastService: CanvasServiceView | undefined =
    currentActions.readService?.();
  let lastGraphicsAntialiasing: AntialiasingSnapshot | undefined;
  let lastGraphicsBackend: RenderBackendSnapshot | undefined;
  let skippedUnchanged = 0;
  const airlockStatus = () =>
    state.hasActor &&
    state.connected &&
    state.status === "ready" &&
    state.vitals?.state !== "dead" &&
    !menu &&
    !inventory?.isOpen()
      ? state.airlock
      : undefined;
  ui.draw = () => {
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
    if (componentGallery.draw()) return;
    const service = currentActions.readService?.();
    lastService = service;
    if (service) {
      tactical.close();
      if (flightInfo.open) flightInfo.close();
      if (networkInfo.open) networkInfo.close();
      if (factions.open) factions.close();
      if (skills.open) skills.close();
      ui.modal = true;
      service.draw(ui);
      return;
    }
    if (factions.open) {
      const live = factionState();
      if (live) return factions.draw(live, state.pending, state.error);
      factions.close();
    }
    // Read every frame, so a gain made while a window is open is not announced late.
    const gain = gainMessage.read(progressState());
    if (skills.open) {
      const live = progressState();
      if (live) return skills.draw(live, state.pending, state.error);
      skills.close();
    }
    if (networkInfo.draw() || flightInfo.draw(state)) return;
    if (tactical.draw(state)) return;
    if (overlay && !menu && !inventory?.isOpen())
      drawEnvelope(ui, overlay, state.shipHud?.fire?.missile);
    const { framed, edge } = bearings();
    for (const marker of framed) drawTargetReticle(ui, marker, marker.frame);
    for (const marker of edge) drawMarker(ui, marker, marker.x, marker.y);
    const w = ui.width,
      h = ui.height,
      narrow = w < 700;
    if (showHatches())
      drawHatchGuidance(
        ui,
        actions.hatchGuidance?.() ?? [],
        state.reducedMotion,
      );
    if (state.contextNotice) {
      const r = {
        x: Math.max(12, (w - 430) / 2),
        y: 42,
        w: Math.min(430, w - 24),
        h: 58 + state.contextNotice.lines.length * 22,
      };
      ui.panel(r);
      ui.text(
        state.contextNotice.title,
        r.x + 12,
        r.y + 10,
        20,
        palette.text,
        r.w - 24,
      );
      state.contextNotice.lines.forEach((line, index) =>
        ui.text(
          line,
          r.x + 12,
          r.y + 40 + index * 22,
          14,
          palette.muted,
          r.w - 24,
        ),
      );
    }
    // Floating inventory/character windows own their panel bounds, not the
    // uncovered world. Keyboard/gameplay remains blocked while they are open.
    ui.modal = menu || !state.hasActor || state.status !== "ready";
    if (showGroundLabels && !menu && state.interior)
      drawGroundLoot(
        ui,
        actions.groundItems?.() ?? [],
        (id) => currentActions.inventory?.transferItem?.(id, ""),
        state.pending,
        {
          equip: currentActions.inventory?.equipItem
            ? liveInventoryActions.equipItem
            : undefined,
          backpackEquipped: state.inventory?.items.some(
            (i) => i.equipmentSlot === "back",
          ),
        },
      );
    else dismissGroundLootMenu(ui);
    // Windows and modes open from their keys (Controls tab lists them) or the menu.
    const nav = [
      { id: "menu", label: "Menu", width: 66, action: setMenu, selected: menu },
    ];
    const shipContext = shipHudContext(
      state.interior,
      state.eva,
      !!state.shipHud,
    );
    const progress = shipContext || menu ? undefined : progressState();
    if (progress) {
      const { level, free } = progressSummary(progress);
      nav.unshift({
        id: "skills",
        // Points to spend matter more than the number the window also shows.
        label: free ? `Skills · ${free}` : `Level ${level}`,
        width: 84,
        action: skills.show,
        selected: false,
      });
    }
    const topHud = topHudLayout(
      w,
      nav.map((item) => item.width),
    );
    const helm =
      shipContext &&
      state.hasActor &&
      state.status === "ready" &&
      !menu &&
      !inventory?.isOpen()
        ? shipActionRects(w, h)
        : undefined;
    if (helm && state.shipHud) {
      topHud.vessel = helm.navigation;
      topHud.bottom = helm.navigation.y + helm.navigation.h;
      drawShipNavigation(
        ui,
        helm.navigation,
        state.shipName || "Sidereal",
        state.shipHud,
        {
          cruise: atHelm() ? actions.cruise : undefined,
          supercruise: atHelm() ? actions.supercruise : undefined,
          map:
            state.tactical && state.connected
              ? () => tactical.show(state)
              : undefined,
          pilotActive: state.tactical?.active,
          autopilot:
            atHelm() &&
            state.tactical?.canPilot &&
            state.tactical.waypoint &&
            actions.autopilot
              ? tactical.togglePilot
              : undefined,
          systems: hasShipSystems()
            ? () => actions.openService?.("ship-systems")
            : undefined,
          factions: factionState() ? factions.show : undefined,
          navigationOpen: navVisible,
          navigation: toggleNavigation,
        },
      );
    } else {
      const { vessel } = topHud;
      ui.panel(vessel);
      drawHudIcon(
        ui,
        { x: vessel.x + 10, y: vessel.y + 8, w: 26, h: 26 },
        "ship",
        { color: palette.blue, glow: true },
      );
      ui.text(
        state.shipName || "Sidereal",
        vessel.x + 44,
        vessel.y + 9,
        24,
        palette.text,
        vessel.w - 54,
      );
    }
    const { vessel } = topHud;
    const zoneLeft = vessel.x + vessel.w + 12;
    const zoneSpace = topHud.buttons[0].x - zoneLeft - 12;
    clearTimeout(breathTimer);
    const warning = state.suitWarning;
    if (
      warning &&
      state.hasActor &&
      state.vitals?.state !== "dead" &&
      state.connected &&
      !menu
    ) {
      const left = Number(warning.due) / 1e6 - Date.now() / 1000;
      // The owner projection stays unchanged while the breath clock runs.
      // Wake only on a label boundary, including on an otherwise idle deck.
      if (left > 0.25 && left <= 6) {
        const next = Math.max(0.25, Math.ceil(left) - 1);
        breathTimer = setTimeout(
          () => ui.invalidate(),
          Math.ceil((left - next) * 1000) + 1,
        );
      }
      const text = warning.danger
        ? left > 0.25
          ? "Holding breath · " + Math.min(5, Math.ceil(left)) + " s"
          : "No air"
        : "Unsafe for EVA";
      const wide = zoneSpace >= 252;
      const width = Math.min(330, wide ? zoneSpace : w - 24);
      const helmet = state.inventory?.items.find(
        (item) => item.equipmentSlot === "helmet",
      );
      const seal =
        helmet && !state.suit?.helmetSealed && actions.inventory?.setSuitGear;
      ui.button(
        "suit-warning",
        warning.reason + " · " + text + (seal ? " · Seal" : ""),
        {
          x: wide ? zoneLeft + (zoneSpace - width) / 2 : (w - width) / 2,
          y: wide ? 10 : topHud.bottom + 4,
          w: width,
          h: 34,
        },
        seal ? () => seal(helmet.id, "helmet", true) : openService("eva-suit"),
        {
          variant: warning.danger ? "danger" : "secondary",
          accent: !warning.danger,
        },
      );
    } else if (state.zones?.length && zoneSpace >= 70)
      ui.text(
        state.zones.join(" / "),
        zoneLeft,
        16,
        14,
        palette.muted,
        zoneSpace,
      );
    nav.forEach((v, i) =>
      ui.button(v.id, v.label, topHud.buttons[i], v.action, {
        selected: v.selected,
        disabled: !state.hasActor && v.id !== "menu",
      }),
    );
    const showStatus = state.hasActor && !inventory?.isOpen() && !menu;
    // A medkit in use takes the weapon panel's place: the hands are busy.
    const medkit = showStatus && !!medkitPanel(state.inventory?.medkit);
    const showCombat =
      medkit || (showStatus && !!state.combat?.enabled && !shipContext);
    const showPrompt =
      showStatus &&
      state.vitals?.state !== "dead" &&
      !!(state.interactionPrompt || state.nearStation || state.seated);
    const status = playerStatusRect(w, h, shipContext);
    const { interaction, weapon, airlock } = contextHudRects(
      w,
      h,
      showCombat,
      shipContext,
    );
    const bar = helm?.weapons ?? actionBarRect(w, h);
    let payload: Rect | undefined;
    if (
      helm &&
      state.shipHud?.fire?.missile &&
      !(navVisible && h < 680 && w < 1320)
    ) {
      const right = bar.x + bar.w;
      const beside = Math.max(bar.x, status.x + status.w + 12);
      const stack = right - beside < 204;
      const x = stack ? bar.x : beside;
      const height = payloadHeight(right - x);
      const y = (stack ? status.y : bar.y) - height - 5;
      if (y >= topHud.bottom + 4) {
        payload = { x, y, w: right - x, h: height };
        drawPayload(ui, payload, state.shipHud.fire.missile, actions, overlay);
        if (interaction.x < right && interaction.y + interaction.h + 5 > y)
          interaction.y = y - 5 - interaction.h;
        if (interaction.y < topHud.bottom + 4) {
          // A short landscape view only has space under Menu for the exit.
          interaction.x = topHud.buttons[0].x;
          interaction.y = topHud.buttons[0].y + topHud.buttons[0].h + 6;
          interaction.w = topHud.buttons[0].w;
        }
      }
    }
    if (gain && showStatus) drawGainMessage(ui, topHud.bottom + 44, gain);
    const lock = airlockStatus();
    if (showStatus) {
      const r = status;
      const locker =
        inventory &&
        state.interior &&
        state.connected &&
        state.status === "ready" &&
        !state.seated &&
        !state.resting &&
        state.vitals?.state !== "dead" &&
        hasNearbyEvaGear(state.inventory);
      drawHudStatus(ui, r, {
        name: state.actorName,
        mode: state.eva
          ? "EVA"
          : state.seated
            ? "Helm"
            : shipContext
              ? "Coasting"
              : state.resting
                ? "Seated"
                : "On foot",
        speed: state.speed,
        heading: state.heading,
        mass: state.mass,
        health: state.vitals,
        ship: shipContext ? state.shipHud : undefined,
        eva: state.eva,
        openLocker: locker ? () => inventory.toggle("character") : undefined,
      });
      if (lock) drawAirlockStatus(ui, airlock, lock);
      if (showPrompt)
        ui.button(
          "station",
          state.interactionPrompt
            ? "E   " + state.interactionPrompt
            : state.seated
              ? interaction.w < 100
                ? "Exit"
                : "E   Leave seat"
              : "E   Control seat",
          interaction,
          () => (currentActions.interact ?? currentActions.station)(),
          {
            accent: true,
            disabled: !state.connected,
            description:
              state.seated && interaction.w < 100
                ? "E · Leave seat"
                : undefined,
          },
        );
      if (state.eva && state.vitals?.state !== "dead") {
        const offer = state.eva.beacon
          ? "B   Cancel rescue beacon"
          : state.eva.stranded
            ? "B   Emergency return (rescue beacon)"
            : "";
        if (offer) {
          const hintX = r.x + r.w + 20;
          const separate = w - hintX < 300 || showCombat || !!lock;
          const top = Math.min(
            status.y,
            lock ? airlock.y : showPrompt ? interaction.y : h,
            showCombat ? weapon.y : h,
          );
          ui.text(
            offer,
            separate ? 16 : hintX,
            separate ? Math.max(topHud.bottom + 4, top - 22) : h - 140,
            14,
            palette.blue,
            separate ? w - 32 : w - hintX - 30,
          );
        }
      }
    }
    if (medkit)
      drawMedkitHud(ui, weapon, state.inventory?.medkit, {
        cancel: actions.cancelMedkit,
      });
    else if (showCombat && state.combat) {
      const r = weapon;
      const reading = combatSupplyLine(state.combat, state.inventory);
      ui.panel(r, true);
      ui.text(
        (state.combat.weaponName || "Equip a weapon") +
          (reading.suffix ? " · " + reading.suffix : ""),
        r.x + 12,
        r.y + 8,
        16,
        palette.text,
        r.w - 24,
      );
      ui.text(
        state.combat.capacity
          ? reading.text
          : (state.combat.note ?? "Nothing to fire"),
        r.x + 12,
        r.y + 32,
        12,
        reading.empty || state.combat.note?.startsWith("Reloading")
          ? palette.gold
          : palette.muted,
        r.w - 24,
      );
      ui.ctx.fillStyle = "#173450";
      ui.ctx.fillRect(r.x + 12, r.y + 51, r.w - 24, 5);
      ui.ctx.fillStyle = palette.blue;
      ui.ctx.fillRect(
        r.x + 12,
        r.y + 51,
        (r.w - 24) * Math.max(0, Math.min(1, reading.ratio)),
        5,
      );
    }
    if (state.hasActor && !menu) drawFeedback(ui, w, h, state, change);
    if (state.status !== "ready" || !state.connected)
      ui.text("● " + state.status, 24, topHud.bottom + 8, 12, palette.gold);
    // Use the open space to the right of the instruments in landscape.
    // In portrait reserve the actual bounds of prompts and status below.
    const navX = w >= status.x + status.w + 292 ? w - 280 : 18;
    const navWidth = w - navX - 18;
    const clearance = (r: Rect) => (r.x + r.w + 8 > navX ? r.y - 8 : h);
    const navBottom = Math.min(
      h,
      clearance(bar),
      payload ? clearance(payload) : h,
      showStatus ? clearance(status) : h,
      lock ? clearance(airlock) : showPrompt ? clearance(interaction) : h,
      showCombat ? clearance(weapon) : h,
    );
    let navigationTop = Math.max(
      topHud.bottom + 14,
      Math.min(narrow ? 106 : 140, navBottom - 245),
    );
    if (
      state.hasActor &&
      state.connected &&
      navVisible &&
      state.sharedEntry &&
      currentActions.sharedEntry &&
      h > 360
    ) {
      navigationTop += drawSharedEntry(
        ui,
        {
          x: navX,
          y: navigationTop,
          w: navWidth,
        },
        state.sharedEntry,
        liveSharedEntryActions,
      );
    }
    if (
      state.hasActor &&
      state.connected &&
      navVisible &&
      state.destinations.length &&
      h - navigationTop >= 153 &&
      h > 360
    ) {
      const destination =
        state.destinations.find((d) => d.id === selectedDestination) ??
        state.destinations[0];
      selectedDestination = destination.id;
      const { x, y, heading } = state;
      const route =
        x !== undefined &&
        y !== undefined &&
        heading !== undefined &&
        [x, y, heading, destination.x, destination.y].every(Number.isFinite)
          ? destinationBearing(x, y, heading, destination.x, destination.y)
          : undefined;
      const pagination = destinationPagination(
        state.destinations.length,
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
      ui.panel(r);
      ui.button(
        "destinations",
        "◇  " + destination.name + (navExpanded ? "   −" : "   +"),
        { x: r.x + 10, y: r.y + 9, w: r.w - 20, h: 32 },
        () => {
          navExpanded = !navExpanded;
          change();
        },
        { selected: navExpanded },
      );
      if (!navExpanded || !pagination.compact) {
        if (route) {
          const { distance, bearing, turn } = route;
          drawBearing(ui, { x: r.x + 9, y: r.y + 44, w: 60, h: 60 }, turn);
          const range =
            distance >= 1000
              ? num(distance / 1000, 2) + " km"
              : num(distance, 0) + " m";
          ui.text(
            range + "   /   " + num(Math.round(bearing) % 360, 0) + "°",
            r.x + 75,
            r.y + 49,
            18,
            palette.gold,
            r.w - 85,
          );
          ui.text(
            state.seated
              ? Math.abs(turn) < 3
                ? "Aligned · W thrust"
                : (turn > 0 ? "A  left " : "D  right ") +
                  num(Math.abs(turn), 0) +
                  "°"
              : "Known destination",
            r.x + 75,
            r.y + 78,
            15,
            palette.muted,
            r.w - 85,
          );
        } else {
          ui.text(
            "Ship position unavailable",
            r.x + 12,
            r.y + 66,
            16,
            palette.muted,
            r.w - 24,
          );
        }
        ui.button(
          "look-destination",
          inspectingDestination ? "Return to ship" : "Observe destination",
          { x: r.x + 12, y: r.y + 111, w: r.w - 24, h: 29 },
          () => {
            inspectingDestination = !inspectingDestination;
            const currentDestination =
              state.destinations.find((d) => d.id === selectedDestination) ??
              state.destinations[0];
            currentActions.focusDestination(
              inspectingDestination ? currentDestination?.id : undefined,
            );
            change();
          },
        );
      }
      if (navExpanded) {
        state.destinations
          .slice(
            destinationPage * destinationRows,
            (destinationPage + 1) * destinationRows,
          )
          .forEach((d, i) =>
            ui.button(
              "destination-" + d.id,
              "◇  " + d.name,
              {
                x: r.x + 12,
                y: r.y + pagination.listTop + i * 34,
                w: r.w - 24,
                h: 29,
              },
              () => {
                chosenDestination = selectedDestination = d.id;
                if (inspectingDestination) actions.focusDestination(d.id);
                navExpanded = false;
                change();
              },
              { selected: destination.id === d.id },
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
    if (state.error && (!inventory?.isOpen() || state.status !== "ready")) {
      drawNotice(
        ui,
        "dismiss",
        { x: 18, y: Math.min(155, h - 108), w: Math.min(500, w - 36), h: 98 },
        "Action could not complete",
        state.error,
        "danger",
        actions.dismiss,
      );
    }
    if (!state.hasActor || state.status !== "ready") {
      const onboarding = onboardingCopy(state.accountKind);
      // A signed-in account without a character may receive a transfer.
      const transfer =
        state.status === "ready" && !!state.account?.transfer && !menu;
      const panelH = transfer ? 404 : 360;
      const r = clampWindow(
        { x: (w - 420) / 2, y: (h - panelH) / 2, w: 420, h: panelH },
        w,
        h,
      );
      ui.panel(r, true);
      ui.text(
        state.status === "ready"
          ? onboarding.title
          : state.status === "offline"
            ? "Connection lost"
            : "Connecting to your world",
        r.x + 24,
        r.y + 22,
        30,
        palette.text,
        r.w - 48,
      );
      ui.paragraph(
        state.status === "ready"
          ? onboarding.description
          : state.status === "offline"
            ? "Your controls are inactive. Reconnect to resume your character."
            : "Waiting for your permitted character and vessel data.",
        { x: r.x + 24, y: r.y + 74, w: r.w - 48, h: 50 },
      );
      if (state.status === "ready") {
        ui.text("Character name", r.x + 24, r.y + 140, 14, palette.muted);
        ui.input(
          "character-name",
          "Character name",
          name,
          { x: r.x + 24, y: r.y + 166, w: r.w - 48, h: 42 },
          (v) => {
            name = v;
            change();
          },
        );
        ui.button(
          "enter",
          state.pending ? "Entering…" : onboarding.action,
          { x: r.x + 24, y: r.y + 230, w: r.w - 48, h: 44 },
          () => actions.enter(name),
          { accent: true, disabled: state.pending || name.trim().length < 2 },
        );
        ui.paragraph(
          onboarding.identity,
          { x: r.x + 24, y: r.y + 290, w: r.w - 48, h: 44 },
          13,
        );
        if (transfer)
          ui.button(
            "onboarding-transfer",
            "Bring an existing character   ›",
            { x: r.x + 24, y: r.y + 344, w: r.w - 48, h: 38 },
            openService("account"),
            { disabled: !actions.openService },
          );
      } else if (state.status === "offline")
        ui.button(
          "reconnect",
          "Reconnect",
          { x: r.x + 24, y: r.y + 178, w: r.w - 48, h: 44 },
          actions.retry,
          { accent: true },
        );
      else
        ui.text(
          state.modelStatus,
          r.x + 24,
          r.y + 188,
          15,
          palette.blue,
          r.w - 48,
        );
    }
    if (menu) {
      // Clamp only the painted frame. A portrait resize must not permanently
      // replace the preferred window size when the device rotates back.
      const r = clampWindow(
        windowRect ?? { x: (w - 620) / 2, y: (h - 560) / 2, w: 620, h: 560 },
        w,
        h,
      );
      ui.panel(r, true);
      ui.text("System menu", r.x + 18, r.y + 14, 25);
      ui.drag(
        "window-drag",
        "Move console",
        { x: r.x, y: r.y, w: r.w - 60, h: 48 },
        (dx, dy) => {
          const previous = windowRect ?? r;
          windowRect = clampWindow(
            { ...previous, x: previous.x + dx, y: previous.y + dy },
            w,
            h,
          );
          change();
        },
      );
      ui.button(
        "close",
        "×",
        { x: r.x + r.w - 44, y: r.y + 10, w: 32, h: 32 },
        setMenu,
      );
      const horizontalTabs = r.w < 440 && r.h >= 374;
      const tabWidth = horizontalTabs ? (r.w - 36) / 3 : r.w < 440 ? 86 : 112;
      const tabStride = horizontalTabs
        ? 37
        : Math.min(45, Math.floor((r.h - 107) / MENU_TABS.length));
      MENU_TABS.forEach((value, i) =>
        ui.button(
          "tab-" + value,
          value,
          {
            x: r.x + 12 + (horizontalTabs ? (i % 3) * (tabWidth + 6) : 0),
            y:
              r.y +
              (horizontalTabs
                ? 53 + Math.floor(i / 3) * tabStride
                : 66 + i * tabStride),
            w: tabWidth,
            h: Math.min(38, tabStride - 4),
          },
          () => {
            actions.sound?.("click");
            tab = value;
            scrollY = 0;
            ui.focus = "";
            change();
          },
          { selected: tab === value, variant: "ghost" },
        ),
      );
      const left = horizontalTabs ? 14 : tabWidth + 28;
      const top = horizontalTabs ? 174 : 70;
      const viewport = {
        x: r.x + left,
        y: r.y + top,
        w: r.w - left - 36,
        h: Math.max(40, r.h - top - 60),
      };
      // Prioritise the service buttons above the name and diagnostic rows.
      // Shrink the gap and button height on short landscape screens.
      const services = state.vesselServices ?? [];
      const short = services.length * 30 + 22 > viewport.h;
      const columns = viewport.w >= 402 || (short && viewport.w >= 302) ? 2 : 1;
      const rowCount = Math.max(1, Math.ceil(services.length / columns));
      const step = Math.min(
        44,
        Math.max(30, Math.floor((viewport.h - 22) / rowCount)),
      );
      const serviceBottom = 34 + step * rowCount;
      const rearm = tab === "Vessel" && rearmState();
      const formTop =
        serviceBottom + (rearm ? rearmHeight(viewport.w) + 12 : 0);
      const contentHeight =
        tab === "Graphics"
          ? GRAPHICS_MENU_HEIGHT
          : tab === "Crew"
            ? appearanceControlsHeight(viewport.w)
            : tab === "Controls"
              ? CONTROLS_TAB_HEIGHT + STEERING_CONTROLS_HEIGHT
              : tab === "Vessel"
                ? formTop + 284
                : tab === "Account"
                  ? 260
                  : 316;
      maxScroll = Math.max(0, contentHeight - viewport.h);
      scrollY = Math.min(scrollY, maxScroll);
      const inner = { ...viewport, y: viewport.y - scrollY };
      const contentStart = ui.hits.length;
      ui.ctx.save();
      ui.ctx.beginPath();
      ui.ctx.rect(viewport.x, viewport.y, viewport.w, viewport.h);
      ui.ctx.clip();
      if (tab === "Graphics") {
        const antialiasingState =
          currentActions.readAntialiasing?.() ?? state.antialiasing;
        const backendState = currentActions.readRenderBackend?.();
        lastGraphicsAntialiasing = antialiasingState;
        lastGraphicsBackend = backendState;
        drawGraphicsMenu(
          ui,
          inner,
          state.graphics,
          actions.graphics,
          actions.graphicsReset,
          state.localLightLimit,
          actions.localLightLimit,
          antialiasingState && actions.antialiasing
            ? { state: antialiasingState, set: actions.antialiasing }
            : undefined,
          backendState && actions.renderBackend && actions.applyRenderBackend
            ? {
                state: backendState,
                set: actions.renderBackend,
                apply: actions.applyRenderBackend,
              }
            : undefined,
        );
      } else if (tab === "Audio") {
        drawAudioMenu(ui, inner, state.audio, actions.audio);
      } else if (tab === "Display") {
        ui.slider(
          "opacity",
          "Panel opacity",
          ui.opacity,
          { ...inner, h: 53 },
          (v) => {
            ui.opacity = Math.max(0.3, v);
            change();
          },
        );
        ui.toggle(
          "motion",
          "Reduced motion",
          state.reducedMotion,
          { ...inner, y: inner.y + 69, h: 38 },
          actions.motion,
        );
        ui.text("Space vista", inner.x, inner.y + 126, 15, palette.muted);
        const current = vistas.find((v) => v.id === state.vistaId) ?? vistas[0];
        ui.select(
          "vista",
          "Space vista",
          vistas.map((v) => v.id),
          current?.id ?? "",
          { ...inner, y: inner.y + 153, h: 40 },
          actions.vista,
          {
            format: (id) => vistas.find((v) => v.id === id)?.name ?? "Default",
          },
        );
        const sizes = flex({ ...inner, y: inner.y + 210, h: 36 }, [1, 1, 1, 1]);
        [0.75, 1, 1.25, 1.5].forEach((value, i) =>
          ui.button(
            "scale-" + value,
            `${Math.round(value * 100)}% UI`,
            sizes[i],
            () => {
              ui.scale = logicalUiScale(value);
              windowRect = undefined;
              change();
            },
            { selected: ui.scale === value },
          ),
        );
        ui.button(
          "interface-kit",
          "Interface kit   ›",
          { ...inner, y: inner.y + 260, h: 44 },
          () => {
            menu = false;
            componentGallery.open();
            change();
          },
        );
      } else if (tab === "Vessel") {
        ui.text("Ship services", inner.x, inner.y, 15, palette.blue, inner.w);
        const width = (inner.w - (columns - 1) * 8) / columns;
        if (!services.length)
          ui.text(
            "None available on this vessel.",
            inner.x,
            inner.y + 25,
            13,
            palette.muted,
            inner.w,
          );
        services.forEach((service, i) =>
          drawServiceAction(
            ui,
            "service-" + service.id,
            service.label,
            {
              x: inner.x + (i % columns) * (width + 8),
              y: inner.y + 22 + Math.floor(i / columns) * step,
              w: width,
              h: step - 5,
            },
            openService(service.id),
            {
              disabled: !actions.openService,
              compactLabel:
                width >= 197
                  ? undefined
                  : service.id === "test-ships"
                    ? "Test ships"
                    : service.id === "inventory-operations"
                      ? "Inventory"
                      : undefined,
            },
          ),
        );
        if (rearm)
          drawShipRearm(
            ui,
            { ...inner, y: inner.y + serviceBottom, h: rearmHeight(inner.w) },
            rearm,
            !state.pending && actions.rearmShip ? sendRearm : undefined,
          );
        const y = inner.y + formTop;
        ui.text("Vessel name", inner.x, y, 14, palette.muted);
        ui.input(
          "ship-name",
          "Vessel name",
          shipDraft,
          { ...inner, y: y + 25, h: 40 },
          (v) => {
            shipDraft = v;
            change();
          },
          48,
        );
        ui.button(
          "rename",
          state.pending ? "Saving…" : "Save vessel name",
          { ...inner, y: y + 76, h: 38 },
          () => actions.rename(shipDraft),
          {
            variant: "primary",
            disabled:
              !state.hasActor ||
              !state.connected ||
              state.pending ||
              shipDraft === state.shipName ||
              shipDraft.trim().length < 2,
          },
        );
        const rows = [
          [
            "Mass",
            state.mass === undefined ? "—" : num(state.mass / 1000) + " t",
          ],
          [
            "Main engines",
            state.thrust === undefined ? "—" : num(state.thrust / 1000) + " kN",
          ],
          [
            "World position",
            state.x === undefined || state.y === undefined
              ? "—"
              : num(state.x) + ", " + num(state.y) + " m",
          ],
          ["Revision", String(state.revision ?? "—")],
          ["Saved edit receipts", String(state.receipts)],
        ];
        rows.forEach(([label, value], i) =>
          drawReadout(
            ui,
            { ...inner, y: y + 129 + i * 29, h: 27 },
            label,
            value,
            i === 3 ? palette.blue : palette.text,
          ),
        );
      } else if (tab === "Crew") {
        const height = drawAppearanceControls(
          ui,
          inner,
          appearance,
          (patch) => {
            appearance = { ...appearance, ...patch };
            customize();
          },
        );
        maxScroll = Math.max(0, height - viewport.h);
      } else if (tab === "Account") {
        const account = state.account;
        ui.text(
          account?.name || "Account",
          inner.x,
          inner.y,
          20,
          palette.text,
          inner.w,
        );
        ui.text(
          state.accountKind === "oidc"
            ? "Dastari account"
            : "Development identity (this browser only)",
          inner.x,
          inner.y + 30,
          14,
          palette.blue,
          inner.w,
        );
        ui.paragraph(
          account?.note ?? "",
          { ...inner, y: inner.y + 58, h: 64 },
          14,
        );
        if (account?.transfer)
          ui.button(
            "account-transfer",
            "Character transfer   ›",
            { ...inner, y: inner.y + 134, h: 38 },
            openService("account"),
            { disabled: !actions.openService },
          );
        ui.button(
          "sign-out",
          "Sign out",
          { ...inner, y: inner.y + (account?.transfer ? 184 : 134), h: 38 },
          fromMenu(() => actions.signOut?.()),
          { disabled: !actions.signOut },
        );
      } else {
        const windows = [
          {
            id: "character",
            label: "C   Character",
            run: () => inventory?.toggle("character"),
            ok: !!inventory && !!state.inventory && state.connected,
          },
          {
            id: "inventory",
            label: "I   Inventory",
            run: () => inventory?.toggle("inventory"),
            ok: !!inventory && !!state.inventory && state.connected,
          },
          {
            id: "map",
            label: "N   Map",
            run: () => (navVisible = !navVisible),
            ok: state.connected,
            selected: navVisible,
          },
          {
            id: "combat",
            label: "V   Combat mode",
            run: () => actions.combat?.(),
            ok: !!actions.combat,
            selected: state.combat?.enabled,
          },
          {
            id: "view",
            label: `Tab   ${state.interior ? "Flight" : "Deck"} view`,
            run: actions.view,
            ok: !state.eva,
          },
          {
            id: "labels",
            label: "Z   Loot labels",
            run: () => (showGroundLabels = !showGroundLabels),
            ok: true,
            selected: showGroundLabels,
          },
        ];
        ui.text("Open", inner.x, inner.y, 14, palette.muted);
        const cells = grid(
          { ...inner, y: inner.y + 24, h: 3 * 44 - 6 },
          2,
          windows.length,
          6,
        );
        windows.forEach((item, i) =>
          ui.button(
            "open-" + item.id,
            item.label,
            cells[i],
            fromMenu(item.run),
            {
              selected: item.selected,
              disabled: !state.hasActor || !item.ok,
            },
          ),
        );
        drawSteeringControls(ui, { ...inner, y: inner.y + 168 });
        ui.text(
          "Keys",
          inner.x,
          inner.y + 172 + STEERING_CONTROLS_HEIGHT,
          14,
          palette.muted,
        );
        CONTROL_KEYS.forEach(([key, value], i) => {
          const y = inner.y + 198 + STEERING_CONTROLS_HEIGHT + i * 26;
          ui.text(key, inner.x, y, 14, palette.blue, 118);
          ui.text(value, inner.x + 124, y, 14, palette.text, inner.w - 124);
        });
        ui.button(
          "camera",
          "Reset camera",
          {
            ...inner,
            y:
              inner.y +
              198 +
              STEERING_CONTROLS_HEIGHT +
              CONTROL_KEYS.length * 26 +
              10,
            h: 38,
          },
          () => {
            inspectingDestination = false;
            actions.camera();
            change();
          },
        );
      }
      ui.ctx.restore();
      // Remove every partially clipped content control from pointer/focus navigation.
      ui.hits = ui.hits.filter(
        (hit, i) =>
          i < contentStart ||
          (hit.rect.y >= viewport.y &&
            hit.rect.y + hit.rect.h <= viewport.y + viewport.h),
      );
      if (maxScroll > 0) {
        const sx = r.x + r.w - 29;
        ui.button(
          "scroll-up",
          "↑",
          { x: sx - 3, y: viewport.y, w: 25, h: 28 },
          () => ui.scroll(-80),
          { disabled: scrollY === 0 },
        );
        ui.button(
          "scroll-down",
          "↓",
          { x: sx - 3, y: viewport.y + viewport.h - 28, w: 25, h: 28 },
          () => ui.scroll(80),
          { disabled: scrollY === maxScroll },
        );
        const track = viewport.h - 66;
        ui.ctx.fillStyle = "#163d60";
        ui.ctx.fillRect(sx + 7, viewport.y + 33, 4, track);
        ui.ctx.fillStyle = palette.blue;
        ui.ctx.fillRect(
          sx + 5,
          viewport.y + 33 + ((track - 16) * scrollY) / maxScroll,
          8,
          16,
        );
      }
      ui.text(
        maxScroll
          ? r.w < 360
            ? "PgUp / PgDn · Controls paused"
            : "Wheel / PgUp / PgDn scroll · Controls paused"
          : "Controls paused. The world continues.",
        r.x + 20,
        r.y + r.h - 36,
        13,
        palette.gold,
        r.w - 50,
      );
      ui.text("◢", r.x + r.w - 22, r.y + r.h - 23, 17, palette.blue);
      ui.drag(
        "window-resize",
        "Resize console",
        { x: r.x + r.w - 28, y: r.y + r.h - 28, w: 28, h: 28 },
        (dx, dy) => {
          const previous = windowRect ?? r;
          windowRect = clampWindow(
            {
              ...previous,
              w: Math.max(340, previous.w + dx),
              h: Math.max(470, previous.h + dy),
            },
            w,
            h,
          );
          change();
        },
      );
      // Modal console owns focus and pointer input; underlying HUD stays visible.
      const start = ui.hits.findIndex((hit) => hit.id === "window-drag");
      ui.hits = ui.hits.slice(start);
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
    });
    if (
      state.hasActor &&
      state.status === "ready" &&
      !menu &&
      !inventory?.isOpen()
    ) {
      if (helm && state.shipHud)
        drawShipActions(ui, helm.weapons, state.shipHud, {
          aim: helmAim,
          selectGroup: atHelm() ? actions.selectGroup : undefined,
          selectShipWeapon: atHelm() ? actions.selectShipWeapon : undefined,
          defense: atHelm() ? actions.defense : undefined,
        });
      else if (inventory && state.inventory)
        inventory.hotbar(
          state.inventory,
          actionBarRect(w, h),
          false,
          state.pending,
          inventoryStatus(),
        );
    }
    if (
      inventory &&
      state.inventory &&
      state.hasActor &&
      state.status === "ready"
    ) {
      if (inventory.isOpen() && !menu)
        inventory.draw(
          state.inventory,
          { x: 0, y: 0, w, h },
          state.actorName,
          () => inventory.close(),
          state.pending,
          state.error,
          actions.dismiss,
          actions.openService &&
            state.connected &&
            state.vesselServices?.some(
              (service) => service.id === "inventory-operations",
            )
            ? openService("inventory-operations")
            : undefined,
          inventoryStatus(),
        );
    }
    const context =
      !menu &&
      state.hasActor &&
      state.status === "ready" &&
      state.connected &&
      state.objectMenuAt &&
      state.objectDetails;
    if (!menu && state.hasActor && state.status === "ready")
      objectDetails?.draw(
        context ? undefined : state.objectDetails,
        state.pending,
      );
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
    if (ui.keyboard && !inventory?.isOpen() && !ui.gridHint()) {
      // Leave the bottom instruments and action shortcuts unobstructed.
      const left = topHud.vessel.x + topHud.vessel.w + 12;
      const space = topHud.buttons[0].x - left - 12;
      const compact = space < 250;
      ui.text(
        space >= 370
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
  return {
    invalidate: () => ui.invalidate(),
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
        !componentGallery.isOpen() &&
        !inventory?.isOpen() &&
        !activeActions.readService?.() &&
        next.hasActor &&
        prev.hasActor &&
        next.connected &&
        prev.connected &&
        next.status === "ready" &&
        prev.status === "ready";
      const stateEqual = normalFlight
        ? visualStateEqual(flightHudPixels(prev), flightHudPixels(next))
        : visualStateEqual(prev, next);
      const actionsEqual =
        nextActions === undefined || visualStateEqual(prevActions, nextActions);
      const serviceChanged = activeActions.readService?.() !== lastService;
      const graphicsExternalChanged =
        menu &&
        tab === "Graphics" &&
        (!visualStateEqual(
          lastGraphicsAntialiasing,
          activeActions.readAntialiasing?.() ?? next.antialiasing,
        ) ||
          !visualStateEqual(
            lastGraphicsBackend,
            activeActions.readRenderBackend?.(),
          ));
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
      change();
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
    openContainer(id: string) {
      if (!state.connected || !state.inventory || !inventory) return false;
      const opened = inventory.openContainer(id, state.inventory);
      if (opened) {
        menu = false;
        change();
      }
      return opened;
    },
    movementBlocked: () => {
      const service = actions.readService?.();
      return (
        (!!service && !service.allowWalking) ||
        componentGallery.isOpen() ||
        menu ||
        tactical.open ||
        flightInfo.open ||
        networkInfo.open ||
        factions.open ||
        skills.open ||
        ui.blocked(!!service?.allowWalking)
      );
    },
    blocked: () =>
      !!actions.readService?.() ||
      componentGallery.isOpen() ||
      !!inventory?.isOpen() ||
      flightInfo.open ||
      networkInfo.open ||
      factions.open ||
      skills.open ||
      menu ||
      ui.blocked(),
    pointerBlocked: () =>
      flightInfo.open ||
      networkInfo.open ||
      componentGallery.isOpen() ||
      factions.open ||
      skills.open ||
      menu ||
      ui.pointerBlocked(),
    dispose: () => {
      clearTimeout(breathTimer);
      releaseCharacterPreview?.();
      tactical.close();
      inventory?.dispose();
      objectDetails?.dispose();
      networkInfo.close();
      diagnostics.dispose();
      ui.dispose();
    },
  };
}
export { mountRackInventory, type RackInventoryState } from "./rack-inventory";
export { mountComponentGallery } from "./component-gallery";
export {
  drawSlot,
  drawSlotInventory,
  drawTransferSlot,
  slotGrid,
  slotRefusal,
  type SlotFilter,
  type SlotLayout,
  type SlotStack,
  type TransferSlot,
} from "./slot-grid";
