import { pressureLights } from "./pressure-light";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { fraction, type Playback } from "../orbital-motion";

/** Only accepted projections for the current visit. Component damage rows
 * exist on first HP loss and are private to the ship owner. */
export interface ShipSystems {
  shipId: string;
  revision: bigint;
  pressureWarnings?: readonly string[];
  power?: {
    corePowered: boolean;
    brownout: boolean;
    generationW: number;
    energyJ: number;
  };
  damage?: readonly {
    id: string;
    objectId?: string;
    hp: number;
    maxHp: number;
    revision: bigint;
  }[];
}

/** One view owns its playback and authored materials. Never touch the
 * scene-wide prefab slot pool, remote ships, access indicators or exhaust. */
export function shipSystems(
  root: TransformNode,
  controls: Playback,
  ratedW = 0,
) {
  const lamps = root
    .getScene()
    .lights.filter(
      (l) => l.isDescendantOf(root) && /:room-light:|:LT_pool_/.test(l.name),
    )
    .map((light) => ({ light, intensity: light.intensity }));
  const pools = new Map<StandardMaterial, number>();
  const emitters = new Map<
    PBRMaterial,
    { intensity: number; screen?: PBRMaterial["albedoColor"] }
  >();
  const meshes = root.getChildMeshes();
  const warning = pressureLights(meshes);
  for (const mesh of meshes) {
    const m = mesh.material;
    if (m instanceof StandardMaterial && m.metadata?.orbitalPool)
      pools.set(m, m.alpha);
    if (!mesh.metadata?.authoredStudy || !(m instanceof PBRMaterial)) continue;
    if (mesh.metadata?.driveSource) continue;
    if (/^(emit_[abcgw]|scr_|SR_tex_bridge_scr)/.test(m.name)) {
      emitters.set(m, {
        intensity: m.emissiveIntensity,
        screen: /^(scr_|SR_tex_bridge_scr)/.test(m.name)
          ? m.albedoColor.clone()
          : undefined,
      });
      // Discrete power/damage emitters stay freezable at steady state;
      // shipSystems unfreezes them before mutating on actual transitions.
      continue;
    }
    if (!/^(core|alarm|trace|ion)(\.|$)/.test(m.name)) continue;
    // The static batching pass may otherwise freeze a continuously animated emitter.
    m.metadata = { ...m.metadata, mutableMaterial: true };
  }
  const faults = new Map<string, "damaged" | "off">();
  let previous: ShipSystems | undefined;
  let lastPower: ShipSystems["power"];
  let hitAt = -Infinity,
    recoveryAt = -Infinity,
    screenAt = -Infinity,
    machineryAt = -Infinity,
    previousLevel = 1;
  const health = new Map<string, { hp: number; revision: bigint }>();
  return (state: ShipSystems | undefined, now: number, reduced: boolean) => {
    let warningChanged = false;
    if (previous !== state) {
      warningChanged = warning(state?.pressureWarnings);
      const changed =
        previous?.shipId !== state?.shipId ||
        previous?.revision !== state?.revision;
      if (changed) {
        hitAt = recoveryAt = screenAt = machineryAt = -Infinity;
        lastPower = undefined;
      }
      // Short gaps in own_ship_power during a delayed solver tick do not
      // imply a power cut. Reset the latch on a new visit or revision.
      if (state?.power) lastPower = state.power;
      if (
        !changed &&
        previous?.damage &&
        state?.damage &&
        !reduced &&
        now - hitAt >= 1200
      ) {
        for (const row of state.damage) {
          const before = health.get(row.id);
          if (
            row.revision > (before?.revision ?? 0n) &&
            row.hp < (before?.hp ?? row.maxHp)
          ) {
            hitAt = now;
            break;
          }
        }
      }
      health.clear();
      faults.clear();
      for (const row of state?.damage ?? []) {
        health.set(row.id, row);
        if (row.objectId && row.hp < row.maxHp)
          faults.set(row.objectId, row.hp <= 0 ? "off" : "damaged");
      }
      // A changed visit or loss of the owner-only projection drops all
      // previous faults, even if the new hull uses identical mount names.
      controls.mountFaults = faults;
      previous = state;
    }
    if (reduced) hitAt = -Infinity;
    const power = lastPower;
    // Computer loss blanks its displays. Keep machinery alive if generation
    // or storage remains, even with an inoperative flight computer.
    // Hold through rapid solver changes so marginal supply cannot strobe.
    if (power && !power.corePowered) {
      screenAt = now + 450;
      if (power.generationW <= 0 && power.energyJ <= 0) machineryAt = now + 450;
    }
    if (power?.brownout) recoveryAt = now + 450;
    const offline = now < machineryAt;
    const dark = now < screenAt;
    const limited = dark || now < recoveryAt;
    // One shallow dip, then a smooth half-second recovery. Repeated damage
    // in the same burst cannot restart the envelope.
    const fade = Math.max(0, 1 - (now - hitAt) / 540);
    const dip = 1 - 0.32 * fade * fade;
    const level = (offline ? 0.075 : limited ? 0.44 : 1) * dip;
    const display = dark ? 0 : level;
    // The solver publishes delivered watts (including storage charging).
    // Demand divided by delivered watts would show full load almost constantly.
    const load =
      power && ratedW > 0 ? fraction(power.generationW / ratedW) : undefined;
    const generating = power ? power.generationW > 0 : undefined;
    const changed =
      controls.generating !== generating ||
      controls.load !== load ||
      previousLevel !== level ||
      controls.display !== display ||
      controls.paused !== reduced;
    if (!changed) return warningChanged;
    previousLevel = level;
    controls.paused = reduced;
    controls.state = offline ? "off" : "running";
    controls.generating = generating;
    controls.load = load;
    controls.display = display;
    controls.supply = level;
    for (const [pool, alpha] of pools) pool.alpha = offline ? 0 : alpha * level;
    for (const { light, intensity } of lamps)
      light.intensity = intensity * level;
    for (const [material, { intensity, screen }] of emitters) {
      if (material.isFrozen) material.unfreeze();
      // Keep a little emergency visibility from room lights, but extinguish
      // the actual lenses when both generation and reserve are exhausted.
      material.emissiveIntensity = offline
        ? 0
        : intensity * (screen ? display : level);
      // Screen glass also carries coloured pigment under the luminous ink.
      screen?.scaleToRef(Math.max(0.045, display), material.albedoColor);
    }
    return true;
  };
}
