/** The lamps of the guns on one ship (#761), by the state of each gun: power lamps
 * always show whether it has power, amber lamps burn only while it is armed. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { markPulsing, markSteady, setGlowStrength } from "../glow-strength";
import { GUN_LAMPS, type GunState } from "../gun-kit/pieces";
import { actionActive } from "../orbital-parts";
import type { Playback } from "../orbital-motion";

/** A gun that stopped turning and firing is at rest after this time. */
const CALM_S = 6;
const FADE_PER_S = 5;

/** Light of a lamp by its name in the model, `emit_<kind>@gun`. */
export function gunLampLevel(name: string, state: GunState) {
  const [power, armed] = GUN_LAMPS[state];
  if (name.startsWith("emit_w")) return 1.6 * armed;
  // The glow of plasma never goes out while there is power.
  if (name.startsWith("emit_c")) return power && 0.1 + 0.75 * power;
  return 1.6 * power;
}

export function gunLamps(meshes: readonly AbstractMesh[], controls: Playback) {
  const guns = new Map<
    string,
    { lamps: Map<PBRMaterial, number>; heading?: number; calm: number }
  >();
  for (const { material, metadata } of meshes) {
    const mount: string | undefined = metadata?.gunLamp;
    if (!mount || !(material instanceof PBRMaterial)) continue;
    let gun = guns.get(mount);
    if (!gun) guns.set(mount, (gun = { lamps: new Map(), calm: CALM_S }));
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
      const off = dead || controls.mountFaults?.get(mount) === "off",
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
      for (const [lamp, before] of gun.lamps) {
        const want = gunLampLevel(lamp.name, state) * share;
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
          want > before || controls.paused
            ? want
            : Math.max(want, before - dt * FADE_PER_S);
        gun.lamps.set(lamp, now);
        if (lamp.isFrozen) lamp.unfreeze();
        setGlowStrength(lamp, now);
      }
    }
  };
}
