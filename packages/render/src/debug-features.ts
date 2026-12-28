import { fullIceCopyScenes } from "./environment/reviewed-native/planet-ice-strip";
import { setEarlySky } from "./environment/sky-order";
import { fullGlowBlurScenes } from "./ship-glow-blur";
import { applyGlowSwitch } from "./glow-switch";
import { directFxaaScenes } from "./antialiasing-settings";
import type { Scene } from "@babylonjs/core/scene";
import { createEquipmentGeometryOverride } from "./debug-equipment-geometry";
import { createIndirectLightingOverride } from "./debug-indirect-lighting";
import {
  createDebugOverlays,
  type DebugOverlaySources,
} from "./debug-overlays";

export type DebugFeature =
  | "lighting"
  | "equipment"
  | "shadows"
  | "glow"
  | "planets"
  | "characters"
  | "globalIllumination"
  | "powerLights"
  | "skeleton"
  | "lightBounds"
  | "collision"
  | "directFxaa"
  | "fullGlowBlur"
  | "earlySky"
  | "fullIceCopy";
export type DebugFeatures = Record<DebugFeature, boolean>;
type EnabledNode = {
  isEnabled(checkAncestors?: boolean): boolean;
  setEnabled(value: boolean): unknown;
  isDisposed(): boolean;
};

/** Reversible local overrides layered after normal cutaway/power presentation. */
export function createDebugFeatures(
  scene: Scene,
  equipment: readonly EnabledNode[] | (() => readonly EnabledNode[]),
  characters: readonly EnabledNode[] = [],
  sources: DebugOverlaySources = {},
) {
  const flags: DebugFeatures = {
    lighting: true,
    equipment: true,
    shadows: true,
    glow: true,
    planets: true,
    characters: true,
    globalIllumination: true,
    powerLights: true,
    skeleton: false,
    lightBounds: false,
    collision: false,
    directFxaa: false,
    fullGlowBlur: false,
    earlySky: false,
    fullIceCopy: false,
  };
  const initialFlags = { ...flags };
  const params = new URLSearchParams(globalThis.location?.search);
  flags.directFxaa = params.get("graph") === "1";
  flags.fullGlowBlur = params.get("glowClip") === "0";
  flags.earlySky = params.get("earlySky") === "1";
  flags.fullIceCopy = params.get("fullIceCopy") === "1";
  function syncExperiments() {
    if (flags.fullIceCopy) fullIceCopyScenes.add(scene);
    else fullIceCopyScenes.delete(scene);
    setEarlySky(scene, flags.earlySky);
    if (flags.directFxaa) directFxaaScenes.add(scene);
    else directFxaaScenes.delete(scene);
    if (flags.fullGlowBlur) fullGlowBlurScenes.add(scene);
    else fullGlowBlurScenes.delete(scene);
  }
  syncExperiments();
  const indirect = createIndirectLightingOverride(scene);
  const geometry = createEquipmentGeometryOverride(scene);
  let overlays: ReturnType<typeof createDebugOverlays> | undefined;
  const defaults = {
    lighting: scene.lightsEnabled,
    shadows: scene.shadowsEnabled,
  };
  const hidden = new Map<EnabledNode, boolean>();
  let frameKey: string | number | undefined;
  function restoreEquipment() {
    geometry.restore();
    for (const [node, enabled] of hidden)
      if (!node.isDisposed()) node.setEnabled(enabled);
    hidden.clear();
  }
  function apply() {
    indirect.apply(flags.globalIllumination);
    if (flags.skeleton || flags.lightBounds || flags.collision)
      overlays ??= createDebugOverlays(scene, sources);
    overlays?.setFlags(flags);
    scene.lightsEnabled = defaults.lighting && flags.lighting;
    // Babylon schedules shadow maps independently of lightsEnabled. Lighting
    // Off must close that gate too, while preserving the separate shadow intent.
    scene.shadowsEnabled =
      defaults.shadows && flags.shadows && scene.lightsEnabled;
    geometry.apply(flags.equipment);
    const suppressed = [
      ...(!flags.equipment
        ? typeof equipment === "function"
          ? equipment()
          : equipment
        : []),
      ...(!flags.characters ? characters : []),
    ];
    const current = new Set(suppressed);
    for (const [node, enabled] of hidden) {
      if (node.isDisposed()) hidden.delete(node);
      else if (!current.has(node)) {
        node.setEnabled(enabled);
        hidden.delete(node);
      }
    }
    for (const node of suppressed)
      if (!node.isDisposed()) {
        if (!hidden.has(node)) hidden.set(node, node.isEnabled(false));
        if (node.isEnabled(false)) node.setEnabled(false);
      }
    applyGlowSwitch(scene, flags.glow);
  }
  return {
    // Accepted geometry/preview owners must read complete current indices,
    // then afterFrame reapplies the overlay to their newly committed geometry.
    beforeGeometryChange: geometry.restore,
    snapshot: () => ({ ...flags }),
    overlaySnapshot: () =>
      overlays?.snapshot() ?? {
        skeletons: 0,
        lights: 0,
        collisionFrames: 0,
        collisionScopes: [],
      },
    toggle(key: DebugFeature) {
      flags[key] = !flags[key];
      if (
        key === "directFxaa" ||
        key === "fullGlowBlur" ||
        key === "earlySky" ||
        key === "fullIceCopy"
      )
        syncExperiments();
      restoreEquipment();
      apply();
    },
    beforeFrame(key?: string | number) {
      // Restore first so normal lighting/environment updates can supply fresh
      // values; the local GI override is layered over those in afterFrame.
      indirect.restore();
      if (key === undefined || key !== frameKey) {
        restoreEquipment();
        frameKey = key;
      }
    },
    afterFrame: apply,
    reset() {
      Object.assign(flags, initialFlags);
      syncExperiments();
      restoreEquipment();
      apply();
    },
    dispose() {
      setEarlySky(scene, false);
      fullIceCopyScenes.delete(scene);
      fullGlowBlurScenes.delete(scene);
      directFxaaScenes.delete(scene);
      restoreEquipment();
      indirect.dispose();
      overlays?.dispose();
      scene.lightsEnabled = defaults.lighting;
      scene.shadowsEnabled = defaults.shadows;
      applyGlowSwitch(scene, true);
    },
  };
}
