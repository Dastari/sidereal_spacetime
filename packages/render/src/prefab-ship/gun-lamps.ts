/** The lamps of the guns on one ship (#761), by the state of each gun: power lamps
 * always show whether it has power, armed lamps burn only while it is armed. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { lightsCyan } from "@sidereal/content/ship-themes";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { markPulsing, markSteady, setGlowStrength } from "../glow-strength";
import {
  GUN_LAMPS,
  PLASMA_LAMP,
  PLASMA_WARM,
  plasmaChamber,
  plasmaLamp,
  type GunState,
} from "../gun-kit/pieces";
import { actionActive } from "../orbital-parts";
import type { MachineState } from "../machine-state";
import type { Playback } from "../orbital-motion";

/** Tint the lens and its light. Playback owns intensity, including outages.
 * On a ship with cyan light the chamber is warm as well. */
export function repaintPlasmaLamp(
  piece: string,
  material: PBRMaterial,
  theme?: ShipThemeId,
) {
  const colour: readonly [number, number, number] | undefined = plasmaLamp(
    piece,
    material.name,
  )
    ? PLASMA_LAMP
    : theme && lightsCyan(theme) && plasmaChamber(piece, material.name)
      ? PLASMA_WARM
      : undefined;
  if (!colour) return false;
  material.emissiveColor.copyFromFloats(...colour);
  material.albedoColor.copyFrom(material.emissiveColor).scaleInPlace(0.12);
  return true;
}

/** A gun that stopped turning and firing is at rest after this time. */
const CALM_S = 6;
const FADE_PER_S = 5;

/** Light of a lamp by its name in the model, `emit_<kind>@gun`. */
export function gunLampLevel(name: string, state: GunState) {
  if (name.startsWith("gun_mark@round")) return GUN_LAMPS[state][1] * 0.55;
  if (name.startsWith("metal@tip") || name.startsWith("dark@bore")) return 0;
  const [power, armed] = GUN_LAMPS[state];
  if (name.startsWith("emit_w")) return 1.6 * armed;
  // The glow of plasma never goes out while there is power.
  if (name.startsWith("emit_c")) return power && 0.1 + 0.75 * power;
  return 1.6 * power;
}

export function gunLamps(meshes: readonly AbstractMesh[], controls: Playback) {
  const guns = new Map<
    string,
    {
      lamps: Map<PBRMaterial, number>;
      heading?: number;
      calm: number;
      sample?: MachineState;
      elapsed: number;
    }
  >();
  for (const { material, metadata } of meshes) {
    const mount: string | undefined = metadata?.gunLamp;
    if (!mount || !(material instanceof PBRMaterial)) continue;
    let gun = guns.get(mount);
    if (!gun)
      guns.set(
        mount,
        (gun = {
          lamps: new Map(),
          calm: CALM_S,
          sample: metadata.gunSample,
          elapsed: 0,
        }),
      );
    gun.lamps.set(material, material.emissiveIntensity);
  }
  if (!guns.size) return;
  /** Lamps in use. To thaw and freeze one again at each shot would go through
   * all meshes of the scene both times. */
  const busy = new Set<PBRMaterial>();
  return (delta: number) => {
    const dt = Math.min(0.1, Math.max(0, delta)),
      dead = controls.state === "off" || controls.supply === 0;
    for (const [mount, gun] of guns) {
      const sample = gun.sample;
      const hot = sample?.phase === "overloaded";
      const off =
          dead ||
          sample?.phase === "broken" ||
          controls.mountFaults?.get(mount) === "off",
        firing =
          !off &&
          (actionActive(controls) || !!controls.activeMounts?.has(mount)),
        heading = controls.mountHeadings?.get(mount);
      gun.calm =
        firing || heading !== gun.heading ? 0 : Math.min(CALM_S, gun.calm + dt);
      gun.heading = heading;
      const state = off
          ? "off"
          : firing
            ? "firing"
            : gun.calm < CALM_S
              ? "tracking"
              : "idle",
        share = Math.min(1, controls.supply ?? 1) * (1 - (controls.dark ?? 0));
      if (!controls.paused && !off) gun.elapsed += dt;
      const damaged = sample?.phase === "damaged";
      const pulse = hot || damaged ? Math.sin(gun.elapsed * 10) : 0;
      const fault = damaged ? 0.6 + pulse * 0.27 : 1;
      const charge = sample?.charge;
      for (const [lamp, before] of gun.lamps) {
        const heat =
          lamp.name.startsWith("metal@tip") ||
          lamp.name.startsWith("dark@bore");
        let level = gunLampLevel(lamp.name, state);
        if (hot && (heat || lamp.name.startsWith("emit_w@gun")))
          level = 1.8 + 0.42 * pulse;
        else if (heat && damaged) level = 2 * Math.max(0, pulse) ** 12;
        else if (charge?.charging && lamp.name.startsWith("emit_"))
          level = 0.64 + charge.level * 2;
        const want = off ? 0 : level * share * fault * (sample?.speed ?? 1);
        if (want === before) {
          if ((state === "idle" || state === "off") && busy.delete(lamp))
            markSteady(lamp);
          continue;
        }
        if (!lamp.metadata?.mutableMaterial) {
          busy.add(lamp);
          markPulsing(lamp);
        }
        // A shot lights up at once and fades.
        const now =
          want > before || controls.paused || sample?.phase === "broken"
            ? want
            : Math.max(want, before - dt * FADE_PER_S);
        gun.lamps.set(lamp, now);
        if (lamp.isFrozen) lamp.unfreeze();
        setGlowStrength(lamp, now);
      }
    }
  };
}
