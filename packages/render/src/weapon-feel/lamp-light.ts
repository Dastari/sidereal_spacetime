import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  LAMP_CHANNEL,
  LAMP_HEAT_MAX,
  lampClipSeconds,
  lampLevel,
  type WeaponLights,
} from "@sidereal/content/weapon-lights";
import { markPulsing, setGlowStrength } from "../glow-strength";
import { flashReduced, weaponFeelSettings } from "./settings";

/** Share of a lamp's colour left as paint. Unlit it is dark glass; the light itself carries the colour. */
const LAMP_GLASS = 0.1;

/** Items whose lamps have their own keys; the one-number glow of `item-light.ts` leaves them alone. */
const keyed = new WeakSet<TransformNode>();
export const hasLampLight = (root: TransformNode | undefined) =>
  !!root && keyed.has(root);

/**
 * Drives every lamp of one gun by its own keys. It is told about accepted moments only (the clip that
 * starts, the shots left), and it survives a change of detail level: the clock and the heat go on.
 */
export function createLampLight(scene: Scene, lights: WeaponLights) {
  let lamps: {
    material: PBRMaterial;
    channel: string;
    authored: number;
    glass: Color3;
  }[] = [];
  let clip: string | undefined,
    clipEnd = 0,
    since = 0,
    idle = 0,
    heat = 0,
    empty = false,
    told = false;
  const idleEnd = lampClipSeconds(lights, "idle");
  const show = () => {
    const settings = weaponFeelSettings(scene);
    const resting = !clip && !empty && idleEnd > 0 && !settings.reducedMotion;
    for (const { material, channel, authored, glass } of lamps) {
      // Every time, because a new outfit repaints the item.
      material.emissiveColor.scaleToRef(LAMP_GLASS, glass);
      material.albedoColor = glass;
      setGlowStrength(
        material,
        authored *
          lampLevel(lights, channel, {
            clip: resting ? "idle" : clip,
            seconds: resting ? idle % idleEnd : since,
            heat,
            empty,
            reducedFlashing: flashReduced(settings),
          }),
      );
    }
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    since += dt;
    idle += dt;
    if (clip && since > clipEnd) clip = undefined;
    if (lights.heat) heat = Math.max(0, heat - dt / lights.heat.coolS);
    show();
  });
  return {
    /** The model now standing for the gun; call again when another detail level replaces it. */
    bind(root: TransformNode) {
      keyed.add(root);
      const found = new Set<PBRMaterial>();
      for (const mesh of root.getChildMeshes())
        if (mesh.material instanceof PBRMaterial) found.add(mesh.material);
      lamps = [...found].flatMap((material) => {
        const channel =
          LAMP_CHANNEL[/^slot:([a-z_]+)@/.exec(material.name)?.[1] ?? ""];
        if (channel) markPulsing(material);
        return channel
          ? [
              {
                material,
                channel,
                authored: material.emissiveIntensity,
                glass: new Color3(),
              },
            ]
          : [];
      });
      show();
    },
    /** An item clip starts now. A new shot cuts off the clip before it. */
    play(name: string) {
      if (name === "fire" && lights.heat)
        heat = Math.min(LAMP_HEAT_MAX, heat + lights.heat.perShot);
      if (name === "reload") empty = false;
      if (!lights.clips[name]) return;
      clip = name;
      clipEnd = lampClipSeconds(lights, name);
      since = 0;
      show();
    },
    /** Whether the magazine is spent. Only a change counts: a reload lights the lamps up before the server
     * has filled the magazine. */
    setEmpty(next: boolean) {
      if (next === told) return;
      told = empty = next;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      lamps = [];
    },
  };
}
export type LampLight = ReturnType<typeof createLampLight>;
