import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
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
  // Optional parts in the modular weapons. These follow the same heat and ammunition
  // as the existing lamps, including a model swap while the gun is cooling.
  let vent: TransformNode | undefined, rounds: TransformNode | undefined;
  let cores: PBRMaterial[] = [];
  const idleEnd = lampClipSeconds(lights, "idle");
  const show = () => {
    const settings = weaponFeelSettings(scene);
    if ((vent || cores.length) && lights.heat) {
      const threshold = lights.heat.showAt;
      const opening = Math.max(
        0,
        Math.min(1, (heat - threshold) / (1 - threshold)),
      );
      // Each origin is on the rear edge of its own cover. The core stays seated.
      const angle = settings.reducedMotion ? 0 : opening * 0.162;
      if (vent?.rotationQuaternion)
        Quaternion.RotationYawPitchRollToRef(
          0,
          angle,
          0,
          vent.rotationQuaternion,
        );
      else if (vent) vent.rotation.x = angle;
      for (const core of cores) {
        // Only the rotor carries an emissive gradient. Its UV runs from hub to muzzle.
        const ramp = core.emissiveTexture;
        if (ramp && "uOffset" in ramp) ramp.uOffset = (opening - 1) * 0.85;
        setGlowStrength(
          core,
          opening * (flashReduced(settings) ? 0.75 : 1.65) * (ramp ? 2 / 3 : 1),
        );
      }
    }
    if (rounds) rounds.setEnabled(!told);
    const resting = !clip && !empty && idleEnd > 0 && !settings.reducedMotion;
    for (const { material, channel, authored, glass } of lamps) {
      // Every time, because a new outfit repaints the item.
      const spent = told && material.name.endsWith("@charge");
      material.emissiveColor.scaleToRef(spent ? 0.003 : LAMP_GLASS, glass);
      material.albedoColor = glass;
      setGlowStrength(
        material,
        spent
          ? 0
          : authored *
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
      const nodes = root.getDescendants();
      vent = nodes.find((n) => n.name === "vent") as TransformNode | undefined;
      rounds = nodes.find((n) => n.name === "rounds") as
        TransformNode | undefined;
      const found = new Set<PBRMaterial>();
      for (const mesh of root.getChildMeshes())
        if (mesh.material instanceof PBRMaterial) found.add(mesh.material);
      cores = [...found].filter((m) => m.name.endsWith("@core"));
      for (const core of cores) {
        markPulsing(core);
        core.emissiveColor.set(1, 0.16, 0.012);
      }
      lamps = [...found].flatMap((material) => {
        if (material.name.endsWith("@core")) return [];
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
      cores = [];
      vent = rounds = undefined;
    },
  };
}
export type LampLight = ReturnType<typeof createLampLight>;
