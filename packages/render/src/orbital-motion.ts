import {
  phaseLevel,
  reactorGlow,
  reactorHeat,
  reactorTurnSpeed,
  reactorWaveSpeed,
  TRACE_SPEED,
  traceLight,
} from "./machine-lamps";
import { machineCover, takesCover } from "./machine-damage";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MachineState, type MachineSignals } from "./machine-state";
import { actionActive, launchPeriod, articulateParts } from "./orbital-parts";
import { registerLocalPbrLight } from "./pbr-light-budget";
import { lightHiddenByRoom } from "./authored-asset-lighting";
import { markPulsing, setGlowStrength } from "./glow-strength";
import { surfaceOf } from "./surface/open-surfaces";
import { InstrumentGlass } from "./prefab-ship/instrument-glass";
import { EMPTY_CHARGE, LOW_CHARGE } from "./prefab-ship/store-lights";
import { advanceIonHeat, ionColour } from "./prefab-ship/ion-colour";
import { EMBER_LAMP, emberColour, toDark } from "./prefab-ship/running-dark";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Light } from "@babylonjs/core/Lights/light";
import { lampRange, type LampWall } from "./lamp-walls";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { isWatchedInScene } from "./scene-watchers";

const scratchReactorClamp = Vector3.Zero();
const ORBITAL_CULL_MARGIN_M = 8.0;

function withinLocalRange(
  mesh: AbstractMesh,
  parent: AbstractMesh["parent"],
  center: Vector3,
  range: number,
): boolean {
  if (mesh.isDisposed()) return false;
  if (mesh.getTotalVertices() === 0 || mesh.parent !== parent) return true;
  const box = mesh.getBoundingInfo().boundingBox;
  Vector3.ClampToRef(center, box.minimum, box.maximum, scratchReactorClamp);
  const rangeSq = range * range;
  if (Vector3.DistanceSquared(center, scratchReactorClamp) > rangeSq)
    return false;
  // Ship-wide deck batches span rooms on both sides of the reactor, so their
  // whole AABB can cross the reactor even when no surface sits nearby. Verify
  // actual vertex proximity once at load time to avoid false-positive spill.
  const region = mesh.metadata?.authoredStudy?.receiverRegion as
    string | undefined;
  if (region?.startsWith("deck-")) {
    const pos = mesh.getVerticesData("position");
    if (pos) {
      const cx = center.x,
        cy = center.y,
        cz = center.z;
      for (let i = 0; i < pos.length; i += 3) {
        const dx = pos[i] - cx,
          dy = pos[i + 1] - cy,
          dz = pos[i + 2] - cz;
        if (dx * dx + dy * dy + dz * dz <= rangeSq) return true;
      }
      return false;
    }
  }
  return true;
}

export type MachineryState =
  "off" | "running" | "overload" | "damaged" | "firing";
/** `level` 0 to 1. */
export interface StoreCharge {
  level: number;
  charging: boolean;
}
export type Playback = {
  /** The light of the engines, when it is not blue. */
  plume?: Color3;
  state: MachineryState;
  paused: boolean;
  effects?: boolean;
  activeMounts?: ReadonlySet<string>;
  mountHeadings?: ReadonlyMap<string, number>;
  /** Carriage displacement per mount in recoil strokes. Overrides the cycle. */
  mountKicks?: ReadonlyMap<string, number>;
  /** Health lost per mount. Zero HP is different from switching off. */
  damage?: ReadonlyMap<string, number>;
  instruments?: ReadonlyMap<
    string,
    { heat?: number; load?: number; overloaded?: boolean }
  >;
  machines?: ReadonlyMap<string, MachineSignals>;
  mountFaults?: ReadonlyMap<string, "damaged" | "off">;
  /** Which reactors run, by mount. One without a row follows `generating`. */
  generators?: ReadonlyMap<string, boolean>;
  /** What each battery and capacitor holds, by mount. */
  charge?: ReadonlyMap<string, StoreCharge>;
  /** Normalised generation/rating and achieved thrust. Undefined means a standalone preview. */
  generating?: boolean;
  load?: number;
  thrust?: number;
  thrustByMount?: ReadonlyMap<string, number>;
  /** Live cruise or overload. Changes engine colour only. */
  redline?: boolean;
  display?: number;
  supply?: number;
  /** How far the ship has gone dark (0 to 1): its engines, and its rooms. */
  dark?: number;
  darkRooms?: number;
  /** The ship is lost: its light goes out for good. */
  wreck?: boolean;
  /** How far the rooms have lost all power, and the colour of their low light. */
  unlit?: number;
  low?: readonly number[];
};
/** The picture calls a reactor `core:reactor`, the ship `mount:reactor`. */
export const reactorMount = <T extends string | undefined>(object: T) =>
  object?.replace(/^core:/, "mount:") as T;
export const playback = (): Playback => ({ state: "running", paused: false });

export function fraction(v: number) {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

// Two opposed collars share a circular cross-section. Their separation may
// be smaller OR larger than their diameter. Authored mounts turn by 90°.
export function collarAxis({ x, y, z }: Vector3) {
  const yz = Math.abs(y - z),
    xz = Math.abs(x - z),
    xy = Math.abs(x - y);
  if (yz <= xz && yz <= xy) return Vector3.Right();
  return xz <= xy ? Vector3.Up() : Vector3.Forward();
}

export function driveOutput(controls: Playback, mount?: string) {
  if (controls.state === "off") return 0;
  if (mount && controls.thrustByMount)
    return fraction(controls.thrustByMount.get(mount) ?? 0);
  return fraction(controls.thrust ?? 1);
}

/** The turning collars of a reactor. The largest has two drums: `rotor` and `rotor~1`. */
export const isRotor = (material?: string) =>
  /^rotor(~\d+)?$/.test(material ?? "");

/** Time in seconds, with four staggered phases on the containment jacket and displays. */
export function signalLevel(
  state: MachineryState,
  seconds: number,
  phase: number,
) {
  if (state === "off") return 0;
  return phaseLevel(
    seconds * (state === "overload" ? 5.8 : TRACE_SPEED),
    phase,
  );
}

/** Bind only explicit machinery channels. Shared materials advance once per scene frame.
 * Rotor batches are separated by mount so they never orbit a neighbouring assembly. */
export function machineryMotion(
  meshes: readonly AbstractMesh[],
  controls: Playback,
  inspectionId?: string,
  walls?: readonly LampWall[],
) {
  const parts = articulateParts(
    meshes,
    controls,
    !!inspectionId?.startsWith("munition."),
  );
  const lamps = new Map<
    PBRMaterial,
    {
      drive?: string;
      key?: string;
      phase: number;
      strength: number;
      colour: Color3;
      albedo: Color3;
      // Only the nozzle ring and core retain heat after thrust stops.
      nozzle: boolean;
      idleWritten?: boolean;
    }
  >();
  const spill: { light: PointLight; mount?: string; stays: boolean }[] = [];
  // Two adjacent windings can be torn away, exposing the inner pressure vessel.
  // Keep their original meshes for a repair on the same mount.
  const windings: { mesh: AbstractMesh; mount?: string; lost: boolean }[] = [];
  const lights = new Map<
    PBRMaterial,
    {
      phase: number;
      kind: string;
      fixture: boolean;
      mount?: string;
      glass?: InstrumentGlass;
    }
  >();
  const rotors: {
    mesh: AbstractMesh;
    axis: Vector3;
    mount?: string;
    lost: boolean;
    rest: Vector3;
    shaking: boolean;
  }[] = [];
  for (const mesh of meshes) {
    const m = mesh.material;
    if (!(m instanceof PBRMaterial)) continue;
    const drive: string | undefined =
      mesh.metadata?.driveSource ??
      (inspectionId?.startsWith("drive.") ? "preview" : undefined);
    if (
      (inspectionId || drive) &&
      !mesh.metadata?.orbitalJoint?.startsWith("power") &&
      /^(emit_|scr_|screen)/.test(m.name)
    )
      lamps.set(m, {
        drive,
        nozzle: /^(emit_[ab]@high|emit_w@mid)$/.test(m.name),
        key: drive === "preview" ? "" : drive?.replace(/^mount-/, "mount:"),
        phase: 0,
        strength: m.emissiveIntensity,
        // Off, a lamp shows its own colour: the model's blue, or the light of this ship.
        albedo: (drive && m.name.startsWith("emit_a") && controls.plume
          ? controls.plume
          : m.albedoColor
        ).clone(),
        colour: m.emissiveColor.clone(),
      });
    if (isRotor(m.name)) {
      const box = mesh.getBoundingInfo().boundingBox;
      const axis = collarAxis(box.extendSize);
      const mount = reactorMount(
        mesh.metadata?.authoredStudy?.placementRanges?.[0]?.object,
      );
      mesh.setPivotPoint(box.center.clone());
      // Keep the light anchored to the mount, independent of the spinning collar.
      // Limit it to local equipment and deck within its actual falloff range.
      if (spill.length < 2) {
        const alongX = axis.x === 1;
        const size = alongX ? box.extendSize.z : box.extendSize.x;
        const lightPos = box.center.add(
          new Vector3(
            alongX ? 0 : -size * 0.77,
            size * 0.64,
            alongX ? -size * 0.77 : 0,
          ),
        );
        const range = walls
          ? lampRange(walls, lightPos.x, lightPos.z, 2.6 * size)
          : 2.6 * size;
        if (range > 0) {
          const light = new PointLight(
            "reactor-bounce",
            lightPos,
            mesh.getScene(),
          );
          light.parent = mesh.parent;
          // Physical falloff ignores range. glTF keeps inverse square near
          // the winding and reaches zero at the wall even on a merged mesh.
          if (walls) light.falloffType = Light.FALLOFF_GLTF;
          light.range = range;
          light.radius = 0.18 * size;
          light.includedOnlyMeshes = meshes.filter(
            (candidate) =>
              (!candidate.metadata?.role ||
                candidate.metadata.role === "equipment" ||
                candidate.metadata.role === "floor") &&
              withinLocalRange(candidate, mesh.parent, lightPos, light.range),
          );
          registerLocalPbrLight(
            light,
            `reactor-bounce:${mesh.parent?.uniqueId ?? "root"}:${mesh.uniqueId}:${spill.length}`,
          );
          mesh.onDisposeObservable.addOnce(() => light.dispose());
          // The shared surfaces (#2969) have one shader for each number of lamps. There it only goes dark.
          const stays = light.includedOnlyMeshes.some(surfaceOf);
          spill.push({ light, mount, stays });
        }
      }
      rotors.push({
        mesh,
        axis,
        mount,
        lost: false,
        rest: mesh.position.clone(),
        shaking: false,
      });
    }
    const match = /^(core|alarm|trace|ion)(?:\.([0-3]))?$/.exec(m.name);
    if (match?.[1] === "core" && (match[2] === "1" || match[2] === "2"))
      windings.push({ mesh, mount: mesh.metadata?.reactorLamp, lost: false });
    if (match || mesh.metadata?.instrumentLamp)
      lights.set(m, {
        phase: Number(match?.[2] ?? 0),
        glass:
          mesh.metadata?.instrumentLamp &&
          (m.name === "emit_b" ||
            m.name === "scr_blue@mid" ||
            m.name === "leaf_light" ||
            m.name === "emit_g@mid")
            ? new InstrumentGlass(m, mesh)
            : undefined,
        kind: mesh.metadata?.instrumentLamp ? "instrument" : match![1],
        mount: mesh.metadata?.instrumentLamp ?? mesh.metadata?.reactorLamp,
        fixture:
          !!mesh.metadata?.authoredStudy?.placementRanges?.[0]?.piece.startsWith(
            "prop.",
          ),
      });
  }
  const inspect = inspectionId && takesCover(inspectionId);
  if (!inspect && !lights.size && !rotors.length && !parts && !lamps.size)
    return;
  let cover: ReturnType<typeof machineCover>,
    loss = 0;
  for (const material of [...lamps.keys(), ...lights.keys()])
    markPulsing(material);
  const shutters = meshes.some((m) =>
    m.metadata?.orbitalJoint?.startsWith("slide"),
  );

  const jacket = (phase: number) => phaseLevel(wave, phase);
  const machines = new Map<string | undefined, MachineState>();
  const instruments = new Set(
    [...lights.values()]
      .filter((l) => l.kind === "instrument")
      .map((l) => l.mount),
  );
  for (const { mount } of [...rotors, ...lights.values()])
    if (!machines.has(mount)) machines.set(mount, new MachineState());
  let previousDamage: Playback["damage"];
  let previousInstruments: Playback["instruments"];
  let previousCharge: Playback["charge"];
  let previousGenerating: boolean | undefined;
  let previousGeneratorMask = -1;
  let previousMountFaults: Playback["mountFaults"];
  let previousMachines: Playback["machines"];
  let previousPaused: boolean | undefined;
  // Fitted actions remain visible with the ambient machinery clock paused.
  // Include the frame that clears the last command so the hatch closes.
  const hasFittedActions = meshes.some((mesh) =>
    /^(hatch[LR]|projector$)/.test(mesh.metadata?.orbitalJoint ?? ""),
  );
  let hadCommand = false;
  let cycle = 0,
    wave = 0,
    previousLoad = -1,
    previousThrust = -1;
  let sinking = false;
  let clock = 0,
    driveHeat = 0,
    previous: MachineryState | undefined,
    previousSupply = 1;
  // When a docked or distant ship's machinery and its reactor bounce lights lie
  // completely outside every active camera and external watcher (camera feeds,
  // target-view, monitors, mirrors), defer ticks and catch up on entry.
  // Any state transition still steps once immediately so off->on restarts light
  // up bounce lamps even when the reactor housing itself sits behind the camera.
  const scene = meshes[0]?.getScene();
  const sampleMeshes = meshes.filter((m) => m.getTotalVertices() > 0);
  let heldDelta = 0;
  let steppedOnce = false;
  const bankInAnyWatcher = (state: MachineryState): boolean => {
    if (!scene || sampleMeshes.length === 0) return true;
    for (let i = 0; i < sampleMeshes.length; i++) {
      const m = sampleMeshes[i]!;
      if (m.isDisposed() || !m.isVisible || !m.isEnabled()) continue;
      if (m.alwaysSelectAsActiveMesh) return true;
      const sphere = m.getBoundingInfo().boundingSphere;
      if (
        isWatchedInScene(
          scene,
          sphere.centerWorld,
          sphere.radiusWorld + ORBITAL_CULL_MARGIN_M,
          m,
        )
      )
        return true;
    }
    for (let i = 0; i < spill.length; i++) {
      const light = spill[i]!.light;
      if (light.isDisposed() || lightHiddenByRoom(light)) continue;
      if (state === "off" && (!light.isEnabled() || light.intensity <= 0))
        continue;
      if (
        isWatchedInScene(
          scene,
          light.getAbsolutePosition(),
          light.range + ORBITAL_CULL_MARGIN_M,
        )
      )
        return true;
    }
    return false;
  };
  return (delta: number) => {
    const state = controls.supply === 0 ? "off" : controls.state;
    const supply = controls.supply ?? 1;
    let generatorMask = 0;
    if (controls.generators) {
      let bit = 1;
      for (const [mount] of machines) {
        if (controls.generators.get(mount ?? "")) generatorMask |= bit;
        bit <<= 1;
      }
    }
    const stateChanged =
      state !== previous ||
      supply !== previousSupply ||
      controls.generating !== previousGenerating ||
      generatorMask !== previousGeneratorMask ||
      controls.damage !== previousDamage ||
      controls.mountFaults !== previousMountFaults ||
      controls.machines !== previousMachines ||
      controls.paused !== previousPaused;
    if (steppedOnce && !stateChanged && !bankInAnyWatcher(state)) {
      heldDelta = Math.min(2, heldDelta + delta);
      return;
    }
    steppedOnce = true;
    if (heldDelta > 0) {
      delta += heldDelta;
      heldDelta = 0;
    }
    const load = state === "overload" ? 1 : fraction(controls.load ?? 0.25);
    const thrust = driveOutput(controls);
    const damage = inspect
      ? (controls.damage?.get("") ?? (state === "damaged" ? 0.5 : 0))
      : 0;
    const next = damage >= 1 ? 2 : damage > 0 ? 1 : 0;
    const changed = next !== loss;
    let starting = false,
      cold = true;
    for (const [mount, machine] of machines) {
      if (machine.advance(controls, mount, delta, !instruments.has(mount)))
        starting = true;
      if (machine.speed) cold = false;
    }
    const commanded =
      hasFittedActions &&
      controls.paused &&
      !!(controls.activeMounts?.size || controls.mountHeadings?.size);
    const updateFit = commanded || hadCommand;
    hadCommand = commanded;
    if (
      !updateFit &&
      !changed &&
      previousDamage === controls.damage &&
      previousInstruments === controls.instruments &&
      previousCharge === controls.charge &&
      !starting &&
      !sinking &&
      !controls.thrustByMount &&
      previousGenerating === controls.generating &&
      previousGeneratorMask === generatorMask &&
      previousMountFaults === controls.mountFaults &&
      previousMachines === controls.machines &&
      previousPaused === controls.paused &&
      previousLoad === load &&
      previousThrust === thrust &&
      state === previous &&
      supply === previousSupply &&
      (state === "off" || controls.paused)
    )
      return;
    previousDamage = controls.damage;
    previousInstruments = controls.instruments;
    previousCharge = controls.charge;
    previousGenerating = controls.generating;
    previousGeneratorMask = generatorMask;
    previousMountFaults = controls.mountFaults;
    previousMachines = controls.machines;
    previousPaused = controls.paused;

    previousLoad = load;
    previousThrust = thrust;
    previousSupply = supply;
    previous = state;
    const dt = controls.paused || state === "off" ? 0 : Math.min(0.1, delta);
    driveHeat = advanceIonHeat(
      driveHeat,
      !!controls.redline || state === "overload",
      dt,
    );
    clock += dt;
    // Integrate angular velocity. Scrubbing power must never rewind the cycle.
    if (!cold) wave = (wave + dt * reactorWaveSpeed(load)) % (2 * Math.PI);

    sinking = parts?.(delta) ?? false;
    if (changed) {
      cover?.dispose();
      loss = next;
      const root = meshes.find((m) => m.getTotalVertices())?.parent;
      cover =
        loss && root instanceof TransformNode
          ? machineCover(root, meshes, loss === 2, inspectionId!)
          : undefined;
    }
    const damaged = state === "damaged";
    cycle =
      shutters && actionActive(controls)
        ? cycle + dt * (state === "overload" ? 1.65 : 1)
        : 0;
    const pulse = Math.max(
      0,
      1 - Math.abs(((cycle / launchPeriod) % 1) - 0.39) * 8,
    );
    const fault = 0.09 + 0.38 * Math.max(0, Math.sin(clock * 4.1)) ** 5;
    for (const [lamp, settings] of lamps) {
      const { drive, strength, colour, albedo } = settings;
      const key = settings.key;
      const heat =
        key === undefined || !settings.nozzle
          ? undefined
          : controls.instruments?.get(key)?.heat;
      const stopped =
        key !== undefined &&
        (controls.damage?.get(key) === 1 ||
          controls.mountFaults?.get(key) === "off");
      const output =
        stopped || loss === 2
          ? 0
          : drive
            ? Math.max(driveOutput(controls, drive), (heat ?? 0) ** 3 * 0.35)
            : 1;
      const idleZero =
        output === 0 && !damaged && state !== "overload" && !pulse;
      if (idleZero && settings.idleWritten) continue;
      settings.idleWritten = idleZero;
      if (drive && output > 0)
        settings.phase =
          (settings.phase + dt * (2 + 6 * output)) % (2 * Math.PI);
      albedo.scaleToRef(
        state === "off" ? 0.035 : damaged ? 0.14 : 0.035 + 0.965 * output,
        lamp.albedoColor,
      );
      if (damaged) lamp.emissiveColor.set(1, 0.09, 0.012);
      else if (drive) {
        // A lit bore reflects its own light. The cold glass would otherwise
        // wash a hot nozzle back to blue under bright deck lighting.
        if (heat !== undefined) lamp.albedoColor.scaleInPlace(0.08);
        ionColour(
          lamp.emissiveColor,
          heat === undefined ? driveHeat : heat * heat,
          controls.plume,
        );
        if (controls.dark) emberColour(lamp.emissiveColor, controls.dark);
      } else if (state === "overload") lamp.emissiveColor.set(1, 0.32, 0.025);
      else lamp.emissiveColor.copyFrom(colour);
      let glow =
        state === "off" || output === 0
          ? 0
          : (drive && controls.thrustByMount ? 1 : supply) *
            output *
            strength *
            (damaged
              ? fault
              : state === "overload"
                ? 1.6 + 0.35 * Math.cos(clock * 7)
                : state === "firing"
                  ? 1.3
                  : 0.91 +
                    0.09 * Math.cos(drive ? settings.phase : clock * 2.8));
      if (drive) glow *= toDark(1, EMBER_LAMP, controls.dark);
      if (pulse && lamp.name === "emit_a") glow *= 1 + 1.75 * pulse;
      setGlowStrength(lamp, glow);
    }
    for (const winding of windings) {
      const lost = machines.get(winding.mount)!.phase === "broken";
      if (lost !== winding.lost) {
        winding.lost = lost;
        winding.mesh.setEnabled(!lost);
      }
    }
    for (const rotor of rotors) {
      const { mesh, axis, mount } = rotor;
      const { speed, damage, phase, load: output } = machines.get(mount)!;
      if (rotor.lost !== (damage === 1)) {
        rotor.lost = damage === 1;
        mesh.setEnabled(!rotor.lost);
      }
      // Axial play of a hot bearing and a bent collar. Restore the exact mount on repair.
      if (speed && (damage || phase === "overloaded")) {
        rotor.shaking = true;
        const travel = damage
          ? 0.024 * damage * (1 + 0.35 * Math.sin(clock * 8))
          : 0.009 * Math.sin(clock * 22);
        axis.scaleToRef(travel, mesh.position);
        mesh.position.addInPlace(rotor.rest);
      } else if (rotor.shaking) {
        mesh.position.copyFrom(rotor.rest);
        rotor.shaking = false;
      }
      if (dt && speed)
        mesh.rotate(
          axis,
          dt *
            speed *
            reactorTurnSpeed(output) *
            (damage
              ? 0.08 + 0.28 * Math.max(0, Math.sin(clock * 8))
              : phase === "overloaded"
                ? 1.35 + 0.14 * Math.sin(clock * 22)
                : 1),
        );
    }
    for (const { light, mount, stays } of spill) {
      const { speed, damage, load: output } = machines.get(mount)!;
      const nextIntensity =
        state === "off"
          ? 0
          : speed *
            supply *
            (2.4 + 2.8 * output + 2.1 * jacket(1)) *
            (damage ? fault : 1);
      light.intensity = nextIntensity;
      const shouldEnable =
        (stays || nextIntensity > 0) && !lightHiddenByRoom(light);
      if (light.isEnabled(false) !== shouldEnable)
        light.setEnabled(shouldEnable);
      if (damage) light.diffuse.set(1, 0.11, 0.02);
      else reactorHeat(output, light.diffuse);
    }
    for (const [m, { phase, kind, fixture, mount, glass }] of lights) {
      if (kind === "instrument") {
        const reading = controls.instruments?.get(mount!);
        const machine = machines.get(mount!)!;
        const powered = machine.phase !== "off" && machine.phase !== "broken";
        // Dark glass keeps an unlit segment distinct even under bright deck lights.
        m.albedoColor.set(0.009, 0.021, 0.044);
        if (m.name === "emit_b" || m.name === "scr_blue@mid") {
          const tank = machine.charge;
          const level = powered && tank ? fraction(tank.level) : 0;
          if (glass) glass.cutoff = level;
          if (machine.damage || level <= EMPTY_CHARGE)
            m.emissiveColor.set(1, 0.06, 0.012);
          else if (level <= LOW_CHARGE) m.emissiveColor.set(1, 0.32, 0.02);
          else if (m.name === "scr_blue@mid")
            m.emissiveColor.set(0.06, 0.35, 1);
          else m.emissiveColor.set(0.12, 1, 0.38);
          const filling = tank?.charging ? 0.15 * (1 + Math.sin(clock * 4)) : 0;
          setGlowStrength(m, level ? (1.15 + filling) * machine.speed : 0);
          continue;
        }
        const lit = machine.measuredLoad && powered;
        if (glass) glass.cutoff = lit ? machine.load : 0;
        if (machine.damage || reading?.overloaded)
          m.emissiveColor.set(1, 0.022, 0.004);
        else m.emissiveColor.set(0.12, 1, 0.38);
        const intensity = glass
          ? 0.85
          : 2.6 *
            fraction(
              machine.load * (m.name.startsWith("trace.") ? 4 : 1) - phase,
            );
        setGlowStrength(
          m,
          lit && machine.load > 0 ? intensity * machine.speed : 0,
        );
        continue;
      }
      const reactor = rotors.length > 0 && kind !== "trace" && !fixture;
      const amount = reactor ? jacket(phase) : signalLevel(state, clock, phase);
      const machine = machines.get(mount)!;
      const hot = machine.phase === "overloaded";
      const hurt = mount || reactor ? machine.damage > 0 : damaged;
      m.albedoColor.set(0.009, 0.021, 0.044);
      const speed =
        reactor || mount || (rotors.length && !fixture) ? machine.speed : 1;
      if (machine.damage === 1 && reactor)
        m.albedoColor.set(0.27, 0.069, 0.018);
      if (state === "off" || !speed || loss === 2) {
        setGlowStrength(m, 0);
        continue;
      }
      let glow: number;
      if (reactor) {
        reactorHeat(machine.load, m.emissiveColor);
        glow = reactorGlow(kind, machine.load, amount);
        // Successive coils take the field as their pump comes up to speed.
        if (kind === "core" && machine.phase === "starting")
          glow *= fraction(speed * 4 - phase);
      } else if (kind === "ion") {
        if (hot) m.emissiveColor.set(1, 0.51, 0.15);
        else m.emissiveColor.set(0.28, 0.82, 1);
        glow = 2.5 + amount * 1.6;
      } else if (kind === "alarm") {
        m.emissiveColor.set(1, hot ? 0.022 : 0.32, 0.018);
        glow = hot ? 1.6 + 3 * amount : 1.55;
      } else {
        if (hot) m.emissiveColor.set(1, 0.052 + amount * 0.18, 0.009);
        glow = hot
          ? 0.2 + amount * amount * 3.8
          : traceLight(amount, m.emissiveColor);
        if (kind === "core") glow = 0.8 + amount * 1.35;
      }
      if (hurt) {
        // One brief arc on a failing winding per second, below three strong flashes/s.
        if (reactor && kind === "core" && phase === 2 && fault > 0.42) {
          m.emissiveColor.set(1, 0.76, 0.37);
          glow *= 3;
        } else m.emissiveColor.set(1, 0.065, 0.005);
      }
      setGlowStrength(m, glow * speed * supply * (hurt ? fault : 1));
    }
  };
}
