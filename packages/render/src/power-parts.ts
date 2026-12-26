import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { type Vector3, Quaternion } from "@babylonjs/core/Maths/math.vector";
import { markPulsing, setGlowStrength } from "./glow-strength";
import type { MachineState } from "./machine-state";
import { phaseLevel, traceLight, TRACE_SPEED } from "./machine-lamps";
import { barsLit } from "./prefab-ship/store-lights";

/** Original cooling equipment predates the named power joints. Keep the
 * metal lids painted and light just the sink plates and indicator faces. */
export const originalCooler =
  /^module\.(?:coolant-pump|heat-sink|radiator)\.(?:sm|md|lg)$/;
export function originalCoolingJoint(piece: string, name: string) {
  if (!originalCooler.test(piece)) return;
  if (name === "emit_a") return "powerEdge0";
  if (name === "emit_b") return "powerEdge1";
  if (name === "metal" && piece.startsWith("module.heat-sink."))
    return "powerFin0";
}

/** One local assembly on one mount. A falling observed charge sends a wave up
 * through the windings. A loss of power leaves the cartridges attached. */
export function powerJoint(
  tag: string,
  meshes: AbstractMesh[],
  span: Vector3,
  pitch: Vector3,
  yaw: Vector3,
  roll: Vector3,
) {
  const part = tag.replace(/\d+$/, ""),
    index = Number(tag.slice(part.length));
  const gauge = part === "powerGauge",
    coil = part === "powerPulse",
    scan = part === "powerScan",
    trace = part === "powerTrace",
    edge = part === "powerEdge";
  const fin = part === "powerFin";
  const lamps =
    gauge || coil || scan || edge || fin || trace
      ? meshes.flatMap((mesh) => {
          const m = mesh.material;
          if (!(m instanceof PBRMaterial)) return [];
          markPulsing(m);
          return [m];
        })
      : [];
  // The merged ship mesh is in deck space. Use the short side of the
  // indicator, including on a mount turned through a quarter turn.
  const travel = Math.min(0.2, 6 * Math.min(span.x, span.z));
  let previous = 0,
    discharge = -Infinity;
  return (
    machine: MachineState,
    time: number,
    rotation: Quaternion,
    offset: Vector3,
  ) => {
    const { phase, damage, speed, load } = machine;
    const off = phase === "off" || phase === "broken",
      broken = phase === "broken",
      hot = phase === "overloaded";
    const level = machine.charge?.level ?? (gauge ? 0 : 1),
      charging = machine.charge?.charging;
    if (off || time < discharge) discharge = -Infinity;
    else if (previous > level && time - discharge > 0.75) discharge = time;
    previous = level;
    if (part === "powerCover" || (scan && index === 1))
      for (const mesh of meshes) {
        if (mesh.isEnabled(false) === broken) mesh.setEnabled(!broken);
      }
    if (part === "powerShift" || (scan && index === 2))
      yaw.scaleToRef(damage * 0.097, offset);
    if (part === "powerHose") {
      Quaternion.RotationAxisToRef(pitch, 0.61 * damage, rotation);
      roll.scaleToRef(-damage * 0.089, offset);
    }
    if (part === "powerGate" || part === "powerShutter") {
      const aperture = off ? 0 : Math.min(1, machine.open * 1.26);
      Quaternion.RotationAxisToRef(
        roll,
        (index % 2 ? 1 : -1) * (broken ? 0.54 : 1.52 * aperture),
        rotation,
      );
      // The eight intake blades fold in pairs out to the circumference.
      if (part === "powerGate") {
        // The generator turns the service face towards the aisle. Leaf 0
        // is on +X after that half-turn. Leave both outer leaves in place.
        const blade = index % 8;
        pitch.scaleToRef(
          (blade < 4 ? blade : blade - 7) *
            Math.min(span.x, span.z) *
            0.88 *
            aperture,
          offset,
        );
      }
      if (index === 2 || index === 3)
        for (const mesh of meshes)
          if (mesh.isEnabled(false) === broken) mesh.setEnabled(!broken);
    }
    if (fin && damage > 0 && index === 0) {
      Quaternion.RotationAxisToRef(roll, 0.19 * damage, rotation);
      yaw.scaleToRef(span.y * damage * 0.102, offset);
    }
    if (part === "powerLeaf") {
      Quaternion.RotationAxisToRef(
        pitch,
        (index < 12 ? 1 : -1) * (off ? 0 : 0.13 + 0.84 * machine.open),
        rotation,
      );
    }
    if (scan && !off) {
      const stroke =
        travel * speed * (0.5 + 0.5 * Math.sin(time * 2.8 + index * 0.2));
      offset.addInPlaceFromFloats(
        roll.x * stroke,
        roll.y * stroke,
        roll.z * stroke,
      );
    }
    if (!lamps.length) return;
    const step = barsLit(level, 5);
    const wave = Math.max(0, 1 - Math.abs((time - discharge) * 6 - index));
    const active = charging && index === Math.floor(time * 2.3) % 5;
    const heat = !gauge && (hot || (damage > 0 && index === 0));
    let value =
      gauge || coil
        ? index < step
          ? 0.86
          : 0
        : edge
          ? 0.28 + 0.67 * load
          : level > 0
            ? 0.95
            : 0;
    if (coil) value += wave * 2.2;
    if (active && (!gauge || index < step)) value += 1.25;
    if (heat) value = hot ? 2 : 1.22 + 0.33 * Math.sin(time * 5);
    for (const m of lamps) {
      // An activity sweep, independent of charge and per-mount so a
      // neighbouring live rack cannot light a broken one.
      if (trace) {
        const glow = traceLight(
          phaseLevel(time * TRACE_SPEED, index),
          m.emissiveColor,
        );
        m.albedoColor.set(0.009, 0.022, 0.048);
        if (hot || damage) m.emissiveColor.set(1, 0.11, 0.004);
        setGlowStrength(m, off ? 0 : speed * glow);
        continue;
      }
      if (fin) {
        m.emissiveColor.set(1, 0.098, 0.003);
        setGlowStrength(
          m,
          off || !heat ? 0 : hot ? 0.88 : 0.31 + 0.073 * Math.sin(time * 6),
        );
        continue;
      }
      if (heat) m.emissiveColor.set(1, 0.113, 0.004);
      else if (phase === "starting" || (gauge && level < 0.25))
        m.emissiveColor.set(1, 0.39, 0.014);
      else if (charging) m.emissiveColor.set(0.01, 0.94, 0.33);
      else m.emissiveColor.set(0.02, 0.48, 1);
      m.albedoColor.set(0.009, 0.022, 0.048);
      setGlowStrength(
        m,
        off ? 0 : value * speed * (phase === "idle" ? 0.76 : 1.4),
      );
    }
  };
}
