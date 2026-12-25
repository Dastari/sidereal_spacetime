import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { sampleLight, type WeaponFeel } from "@sidereal/content/weapon-feel";
import { setGlowStrength } from "../glow-strength";
import { hasLampLight } from "./lamp-light";
import { flashReduced, weaponFeelSettings } from "./settings";

/**
 * Drives the glow slots of one held weapon from its profile's light keys: coils flaring and
 * refilling, a hot barrel, or a legendary item's own slow idle light. It scales what the item
 * already glows with, so palettes and faction colours are untouched.
 */
export function createItemLight(
  scene: Scene,
  root: () => TransformNode | undefined,
) {
  let shown: TransformNode | undefined;
  let lamps: { material: PBRMaterial; rest: number }[] = [];
  let feel: WeaponFeel | undefined;
  let since = Infinity,
    clock = 0,
    heat = 0,
    dimmed = false;
  const collect = (node: TransformNode | undefined) => {
    shown = node;
    const found = new Set<PBRMaterial>();
    // A gun with keys for each lamp lights itself (lamp-light.ts).
    for (const mesh of hasLampLight(node) ? [] : (node?.getChildMeshes() ?? []))
      if (
        mesh.material instanceof PBRMaterial &&
        /^slot:(emit|glass)/.test(mesh.material.name)
      )
        found.add(mesh.material);
    lamps = [...found].map((material) => ({
      material,
      rest: material.emissiveIntensity,
    }));
  };
  const write = (k: number) => {
    for (const { material, rest } of lamps) setGlowStrength(material, rest * k);
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!feel) return;
    const node = root();
    if (node !== shown) {
      write(1);
      collect(node);
    }
    const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    clock += dt;
    since += dt;
    heat = Math.max(0, heat - dt / feel.heat.coolS);
    const keys = feel.light.shot,
      end = keys.length ? keys[keys.length - 1][0] : 0,
      idle = feel.light.idle;
    if (since > end && !idle && heat <= feel.heat.showAt) {
      if (!dimmed) write(1);
      dimmed = true;
      return;
    }
    dimmed = false;
    let k = since <= end ? sampleLight(keys, since) : 1;
    if (idle?.length) {
      const period = idle[idle.length - 1][0] || 1;
      k *= weaponFeelSettings(scene).reducedMotion
        ? idle[0][1]
        : sampleLight(idle, clock % period);
    }
    k += Math.max(0, heat - feel.heat.showAt) * 1.4;
    write(flashReduced(weaponFeelSettings(scene)) ? Math.min(k, 1.4) : k);
  });
  return {
    /** The profile now in hand; its idle light starts at once. */
    use(next: WeaponFeel) {
      feel = next;
    },
    shot(next: WeaponFeel) {
      feel = next;
      since = 0;
      heat = Math.min(1.3, heat + next.heat.perShot);
      dimmed = false;
    },
    dispose() {
      write(1);
      scene.onBeforeRenderObservable.remove(observer);
      lamps = [];
      feel = undefined;
    },
  };
}
export type ItemLight = ReturnType<typeof createItemLight>;
