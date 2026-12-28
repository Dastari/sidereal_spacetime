import { fullGlowBlurScenes } from "./ship-glow-blur";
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
  | "fullGlowBlur";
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
  };
  const initialFlags = { ...flags };
  const params = new URLSearchParams(globalThis.location?.search);
  flags.directFxaa = params.get("graph") === "1";
  flags.fullGlowBlur = params.get("glowClip") === "0";
  function syncExperiments() {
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
  const effects = new Map<
    { isEnabled: boolean; isDisposed?: boolean },
    boolean
  >();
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
    for (const effect of scene.effectLayers ?? []) {
      if (!flags.glow) {
        if (!effects.has(effect)) effects.set(effect, effect.isEnabled);
        effect.isEnabled = false;
      } else if (effects.has(effect)) {
        effect.isEnabled = effects.get(effect)!;
        effects.delete(effect);
      }
    }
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
      if (key === "directFxaa" || key === "fullGlowBlur") syncExperiments();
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
      fullGlowBlurScenes.delete(scene);
      directFxaaScenes.delete(scene);
      restoreEquipment();
      indirect.dispose();
      overlays?.dispose();
      scene.lightsEnabled = defaults.lighting;
      scene.shadowsEnabled = defaults.shadows;
      for (const [effect, enabled] of effects) effect.isEnabled = enabled;
      effects.clear();
    },
  };
}
