import { shieldReadings, type ShieldBank } from "../shield-motion";
import type { MachineSignals } from "../machine-state";
import { shipCovers } from "../machine-damage";
import { surfaceOf } from "../surface/open-surfaces";
import { offLamps, drivesItsLamps, restsWithPart } from "./off-lamps";
import { pressureLights } from "./pressure-light";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SootPlace } from "../room-fire/soot";
import { fraction, type Playback, type StoreCharge } from "../orbital-motion";
import { dyingLight } from "./dying-light";
import {
  advanceDark,
  DARK_ROOM,
  roomPowerLight,
  toDark,
  type RoomPower,
} from "./running-dark";

/** Only accepted projections for the current visit. Component damage rows
 * exist on first HP loss and are private to the ship owner. */
export interface ShipSystems {
  shipId: string;
  revision: bigint;
  pressureWarnings?: readonly string[];
  /** Air rushes out of a room through holes in the hull. Heard only. */
  losingAir?: boolean;
  /** The ship runs dark (running-dark.ts). */
  dark?: boolean;
  /** The light of the rooms follows the power. */
  lights?: RoomPower;
  power?: {
    corePowered: boolean;
    brownout: boolean;
    generationW: number;
    energyJ: number;
  };
  /** Which reactors run, and what the stores hold, by object id. */
  reactors?: ReadonlyMap<string, boolean>;
  instruments?: Playback["instruments"];
  stores?: ReadonlyMap<string, StoreCharge>;
  shields?: readonly ShieldBank[];
  /** Parts that are switched off or get no power, by object id: they stand still and dark. */
  resting?: ReadonlySet<string>;
  /** Private telemetry for this ship, in the same units used in fire control. */
  weapons?: readonly {
    mountId: string;
    heatJ: number;
    heatPerShotJ: number;
    heatCapacityJ: number;
    ammoLeft: number;
    unlimited: boolean;
  }[];
  damage?: readonly {
    id: string;
    objectId?: string;
    hp: number;
    maxHp: number;
    revision: bigint;
  }[];
}

/** The warm strips along the floor carry the low light of a dark ship. */
const strip = (m: PBRMaterial) => /(^|-)emit_b/.test(m.name);

function sameRows<T>(
  a: ReadonlyMap<string, T> | undefined,
  b: ReadonlyMap<string, T> | undefined,
  same: (a: T, b: T) => boolean,
) {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [id, row] of a) {
    const other = b.get(id);
    if (other === undefined || !same(row, other)) return false;
  }
  return true;
}

/** One view owns its playback and authored materials. Never touch the
 * scene-wide prefab slot pool, remote ships, access indicators or exhaust. */
export function shipSystems(
  root: TransformNode,
  controls: Playback,
  ratedW = 0,
  onCover?: (mesh: Mesh) => void,
) {
  const lamps = root
    .getScene()
    .lights.filter(
      (l) => l.isDescendantOf(root) && /:room-light:|:LT_pool_/.test(l.name),
    )
    .map((light) => ({
      light,
      intensity: light.intensity,
      colour: light.diffuse.clone(),
    }));
  const pools = new Map<StandardMaterial, number>();
  const emitters = new Map<
    PBRMaterial,
    {
      intensity: number;
      colour: PBRMaterial["emissiveColor"];
      lens: PBRMaterial["albedoColor"];
      screen?: PBRMaterial["albedoColor"];
    }
  >();
  const meshes = root.getChildMeshes();
  /** Its solid parts in the one material (#2969): a damaged device shows it on its own skin, a repaired one is clean. */
  const skins = new Set(meshes.flatMap((m) => surfaceOf(m)?.ship ?? []));
  const warning = pressureLights(meshes);
  const shield = shieldReadings(meshes, controls);
  const discrete: AbstractMesh[] = [];
  for (const mesh of meshes) {
    const m = mesh.material;
    if (m instanceof StandardMaterial && m.metadata?.orbitalPool)
      pools.set(m, m.alpha);
    if (!mesh.metadata?.authoredStudy || !(m instanceof PBRMaterial)) continue;
    if (restsWithPart(mesh)) {
      discrete.push(mesh);
      emitters.set(m, {
        intensity: m.emissiveIntensity,
        colour: m.emissiveColor.clone(),
        lens: m.albedoColor.clone(),
        screen: /^(scr_|SR_tex_bridge_scr)/.test(m.name)
          ? m.albedoColor.clone()
          : undefined,
      });
      // Discrete power/damage emitters stay freezable at steady state;
      // shipSystems unfreezes them before mutating on actual transitions.
      continue;
    }
    // The lamps of engines and guns follow the state of their own machine.
    if (drivesItsLamps(mesh) || !/^(core|alarm|trace|ion)(\.|$)/.test(m.name))
      continue;
    // The static batching pass may otherwise freeze a continuously animated emitter.
    m.metadata = { ...m.metadata, mutableMaterial: true };
  }
  const faults = new Map<string, "damaged" | "off">();
  const lampsOut = offLamps(discrete);
  let covers: ReturnType<typeof shipCovers> | undefined,
    told = false;
  root.onDisposeObservable.addOnce(() => covers?.dispose());
  let previous: ShipSystems | undefined;
  const health = new Map<string, { hp: number; revision: bigint }>();
  let lost: readonly string[] = [];
  function updateDamage(state: ShipSystems | undefined) {
    let shown = false;
    health.clear();
    faults.clear();
    const damage = new Map<string, number>();
    for (const row of state?.damage ?? []) {
      health.set(row.id, row);
      if (row.objectId && row.hp < row.maxHp) {
        faults.set(row.objectId, row.hp <= 0 ? "off" : "damaged");
        damage.set(row.objectId, fraction(1 - row.hp / row.maxHp));
      }
    }
    // The wound layer owns the empty socket. Keep its lamps off and
    // remove any damaged casing that was visible before the loss.
    for (const mount of lost) {
      const id = "mount:" + mount;
      damage.delete(id);
      faults.set(id, "off");
    }
    for (const id of state?.resting ?? []) faults.set(id, "off");
    if (
      (!covers && damage.size) ||
      !sameRows(controls.damage, damage, (a, b) => a === b)
    ) {
      controls.damage = damage;
      shown = true;
    }
    if (shown && (damage.size || covers))
      (covers ??= shipCovers(meshes, onCover, told)).update(damage);
    if (shown) for (const skin of skins) skin.damage(damage);
    told ||= !!state?.damage;
    controls.mountFaults = faults;
    const out = new Set<string>();
    for (const [id, fault] of faults) if (fault === "off") out.add(id);
    if (lampsOut(out)) shown = true;
    return shown;
  }
  let weaponSignals = new Map<string, MachineSignals>();
  let lastPower: ShipSystems["power"];
  let hitAt = -Infinity,
    recoveryAt = -Infinity,
    screenAt = -Infinity,
    machineryAt = -Infinity,
    previousLevel = 1;
  let powerLight = roomPowerLight(),
    lastLights: RoomPower = "normal";
  const low: number[] = [...DARK_ROOM.low],
    lowColour = Color3.FromArray(low);
  const lowLight = (from: Color3, amount: number, out: Color3) =>
    Color3.LerpToRef(from, lowColour, amount, out);
  const light = dyingLight();
  let runningDark = 0,
    darkAt: number | undefined,
    wasInside: boolean | undefined;
  /** Hull lamps of the shared slot pool get their own material when this ship first goes dark. */
  let ownLamps = false;
  function separateLamps() {
    if (ownLamps) return;
    ownLamps = true;
    const copies = new Map<PBRMaterial, PBRMaterial>();
    for (const mesh of root.getChildMeshes()) {
      const m = mesh.material;
      if (
        !(m instanceof PBRMaterial) ||
        !/^prefab-.+-emit_[abcgw]$/.test(m.name) ||
        !mesh.name.includes(":batch:")
      )
        continue;
      let copy = copies.get(m);
      if (!copy) {
        copy = m.clone(m.name);
        copies.set(m, copy);
        emitters.set(copy, {
          intensity: m.emissiveIntensity,
          colour: m.emissiveColor.clone(),
          lens: m.albedoColor.clone(),
        });
        const own = copy;
        root.onDisposeObservable.addOnce(() => own.dispose(false, false));
      }
      mesh.material = copy;
    }
  }
  /** `inside`: the rooms are shown, not the hull from outside. */
  const step = (
    state: ShipSystems | undefined,
    now: number,
    reduced: boolean,
    inside = true,
    /** The rooms show it when the power fails. */
    lightsFollowPower = true,
  ) => {
    let shown =
      shield?.(
        state?.shields,
        now,
        previous?.shipId !== state?.shipId ||
          previous?.revision !== state?.revision,
        reduced,
      ) ?? false;
    if (previous !== state) {
      shown = warning(state?.pressureWarnings) || shown;
      const changed =
        previous?.shipId !== state?.shipId ||
        previous?.revision !== state?.revision;
      if (changed) {
        hitAt = recoveryAt = screenAt = machineryAt = -Infinity;
        lastPower = undefined;
        darkAt = undefined;
        powerLight = roomPowerLight();
        lastLights = "normal";
      }
      // Short gaps in own_ship_power during a delayed solver tick do not
      // imply a power cut. Reset the latch on a new visit or revision.
      if (state?.power) lastPower = state.power;
      if (state?.lights) lastLights = state.lights;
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
      if (controls.instruments !== state?.instruments) {
        controls.instruments = state?.instruments;
        shown = true;
      }
      if (updateDamage(state)) shown = true;
      const machines = new Map<string, MachineSignals>();
      for (const row of state?.weapons ?? []) {
        const id = "mount:" + row.mountId;
        // Weapon readiness also goes false while the next shot charges.
        // Power cuts come from the switches and grid in restingParts.
        const before =
          !changed &&
          previous?.weapons?.find((weapon) => weapon.mountId === row.mountId);
        machines.set(id, {
          loading:
            !!before && before.ammoLeft >= 0 && row.ammoLeft > before.ammoLeft,
          overheated:
            row.heatCapacityJ > 0 &&
            row.heatJ + row.heatPerShotJ > row.heatCapacityJ,
          empty: !row.unlimited && row.ammoLeft === 0,
        });
      }
      if (
        !sameRows(
          weaponSignals,
          machines,
          (a, b) =>
            a.empty === b.empty &&
            a.overheated === b.overheated &&
            a.loading === b.loading,
        )
      ) {
        // Shields and engines keep their own readings in the same map.
        const next = new Map(controls.machines);
        for (const id of weaponSignals.keys()) next.delete(id);
        for (const [id, signals] of machines) next.set(id, signals);
        weaponSignals = machines;
        controls.machines = next;
        shown = true;
      }
      if (!sameRows(controls.generators, state?.reactors, (a, b) => a === b)) {
        controls.generators = state?.reactors;
        shown = true;
      }
      if (
        !sameRows(
          controls.charge,
          state?.stores,
          (a, b) => a.level === b.level && a.charging === b.charging,
        )
      ) {
        controls.charge = state?.stores;
        shown = true;
      }
      previous = state;
    }
    if (reduced) hitAt = -Infinity;
    const power = lastPower;
    // Computer loss blanks its displays. Keep machinery alive if generation
    // or storage remains, even with an inoperative flight computer.
    // Hold through rapid solver changes so marginal supply cannot strobe.
    if (power && !power.corePowered) {
      screenAt = now + 450;
      if (power.generationW === 0 && power.energyJ === 0)
        machineryAt = now + 450;
    }
    if (power?.brownout) recoveryAt = now + 450;
    const loss = controls.wreck
        ? "lost"
        : now < machineryAt
          ? "dark"
          : undefined,
      offline = !light(loss, now, reduced);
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
      power && power.generationW >= 0 && ratedW > 0
        ? fraction(power.generationW / ratedW)
        : undefined;
    const generating =
      power && power.generationW >= 0 ? power.generationW > 0 : undefined;
    // A ship seen for the first time shows as it is, without the fade.
    const dt = (now - (darkAt ?? -Infinity)) / 1000;
    runningDark = advanceDark(runningDark, !!state?.dark, dt, reduced);
    darkAt = now;
    const failing = powerLight(
      !lightsFollowPower ? "normal" : controls.wreck ? "out" : lastLights,
      now / 1000,
      dt,
      reduced,
    );
    // A room without air keeps its full warning light, as long as there is power for it.
    const rooms = state?.pressureWarnings?.length
        ? failing.out
        : Math.max(runningDark, failing.amount),
      { unlit = 0 } = controls;
    if (rooms) {
      // Blue where the crew wants the dark, amber where the power fails.
      const emergency = failing.amount * (1 - runningDark);
      for (const i of [0, 1, 2])
        low[i] = toDark(
          DARK_ROOM.low[i]!,
          DARK_ROOM.emergency[i]!,
          emergency / rooms,
        );
      lowColour.fromArray(low);
    }
    const changed =
      controls.dark !== runningDark ||
      controls.darkRooms !== rooms ||
      unlit !== failing.out ||
      (runningDark > 0 && wasInside !== inside) ||
      previousLevel !== level ||
      controls.display !== display ||
      controls.paused !== reduced;
    // The output of the reactor changes with nearly every row in flight. Only
    // the machines show it: the lamps stay as they are, and stay frozen.
    if (controls.generating !== generating || controls.load !== load) {
      controls.generating = generating;
      controls.load = load;
      shown = true;
    }
    if (!changed) return shown;
    if (runningDark) separateLamps();
    previousLevel = level;
    wasInside = inside;
    controls.dark = runningDark;
    controls.darkRooms = rooms;
    controls.unlit = failing.out;
    controls.low = low;
    controls.paused = reduced;
    controls.state = offline ? "off" : "running";
    controls.display = display;
    controls.supply = level;
    for (const [pool, alpha] of pools) {
      const share = toDark(1, DARK_ROOM.light, rooms);
      pool.alpha = offline ? 0 : alpha * level * share;
    }
    for (const { light, intensity, colour } of lamps) {
      light.intensity = intensity * level * toDark(1, DARK_ROOM.light, rooms);
      lowLight(colour, rooms, light.diffuse);
    }
    for (const [material, { intensity, colour, lens, screen }] of emitters) {
      if (material.isFrozen) material.unfreeze();
      // Keep a little emergency visibility from room lights, but extinguish
      // the actual lenses when both generation and reserve are exhausted.
      const lit = offline ? 0 : intensity * (screen ? display : level);
      material.emissiveIntensity = inside
        ? toDark(
            lit,
            screen
              ? lit * DARK_ROOM.screen
              : Math.min(
                  lit,
                  strip(material) ? DARK_ROOM.strip : DARK_ROOM.lamp,
                ),
            rooms,
          )
        : lit * (1 - runningDark);
      if (inside && strip(material))
        material.emissiveIntensity = Math.max(
          material.emissiveIntensity,
          DARK_ROOM.strip * DARK_ROOM.cells * failing.out,
        );
      if (strip(material))
        lowLight(colour, inside ? rooms : 0, material.emissiveColor);
      // Screen glass also carries coloured pigment under the luminous ink.
      if (screen)
        screen.scaleToRef(Math.max(0.045, display), material.albedoColor);
      else
        lens.scaleToRef(
          toDark(1, DARK_ROOM.lens, inside ? rooms : runningDark),
          material.albedoColor,
        );
    }
    return true;
  };
  let blackened = false;
  return Object.assign(step, {
    /** Where it burnt, in the metres of `ship`; nothing new when undefined. False: this ship cannot show it. */
    blacken(places: readonly SootPlace[] | undefined, ship: TransformNode) {
      if (!skins.size || !(places || blackened)) return false;
      if (!places) return true;
      blackened = true;
      for (const skin of skins) {
        const mesh = meshes.find((m) => surfaceOf(m)?.ship === skin)!,
          into = ship
            .computeWorldMatrix(true)
            .multiply(Matrix.Invert(mesh.computeWorldMatrix(true))),
          at = (x: number, y: number) =>
            Vector3.TransformCoordinates(new Vector3(x, 0, -y), into);
        skin.burn(
          places.map(({ x, y, strength, seed, room }) => {
            const { x: px, z: pz } = at(x, y),
              a = at(room.x0, room.y0),
              b = at(room.x1, room.y1);
            return {
              ...{ x: px, z: pz, strength, seed },
              room: [
                ...[Math.min(a.x, b.x), Math.max(a.x, b.x)],
                ...[Math.min(a.z, b.z), Math.max(a.z, b.z)],
              ] as [number, number, number, number],
            };
          }),
        );
      }
      return true;
    },
    // Public exterior loss may arrive before private HP, or without it.
    outside(ids: readonly string[]) {
      lost = ids;
      updateDamage(previous);
      return ids;
    },
    /** All lamps as they were made, before another one takes over this view. */
    restore() {
      if (blackened) for (const skin of skins) skin.burn([]);
      blackened = false;
      covers?.update(new Map());
      for (const [pool, alpha] of pools) pool.alpha = alpha;
      for (const { light, intensity, colour } of lamps) {
        light.intensity = intensity;
        light.diffuse.copyFrom(colour);
      }
      for (const [material, { intensity, colour, lens }] of emitters) {
        if (material.isFrozen) material.unfreeze();
        material.emissiveIntensity = intensity;
        material.emissiveColor.copyFrom(colour);
        material.albedoColor.copyFrom(lens);
      }
      // The next step sets all of them again.
      controls.dark = undefined;
    },
  });
}
