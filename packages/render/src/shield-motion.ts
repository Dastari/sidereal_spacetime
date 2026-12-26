import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3, type Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { MachineSignals, MachineState } from "./machine-state";
import type { Playback } from "./orbital-motion";

export type ShieldBank = {
  powered: boolean;
  capacityHp: number;
  chargeHp: number;
  rechargePerS: number;
};
interface FieldSignal extends MachineSignals {
  chargeFraction: number;
}
export function shieldPart(piece?: string) {
  return !!piece && /^module\.shield-(emitter|generator)\./.test(piece);
}

/** Shield rows describe the hull's sectors. No sector belongs to an individual
 * generator. All connected gauges show the same fraction of the total. */
export function shieldReadings(
  meshes: readonly AbstractMesh[],
  controls: Playback,
) {
  const mounts = new Map<string, boolean>();
  for (const mesh of meshes) {
    const piece = mesh.metadata?.orbitalPiece;
    const id = mesh.metadata?.authoredStudy?.placementRanges?.[0]?.object;
    if (id && shieldPart(piece))
      mounts.set(id, piece.startsWith("module.shield-emitter."));
  }
  if (!mounts.size) return;
  let lastCharge = -1,
    lastCapacity = -1,
    wasCharging = false,
    hitUntil = 0,
    wasHit = false,
    powered = false;
  return (
    rows: readonly ShieldBank[] | undefined,
    now: number,
    reset: boolean,
    reduced: boolean,
  ) => {
    if (reset) {
      lastCapacity = -1;
      hitUntil = 0;
    }
    let charge = 0,
      capacity = 0,
      charging = false,
      on = false;
    if (rows)
      for (const row of rows) {
        if (row.capacityHp <= 0) continue;
        capacity += row.capacityHp;
        if (!row.powered) continue;
        on = true;
        charge += row.chargeHp;
        charging ||= row.rechargePerS > 0 && row.chargeHp < row.capacityHp;
      }
    // A capacity loss or switch-off is not a strike.
    if (reduced || !on || capacity !== lastCapacity) hitUntil = 0;
    else if (charge < lastCharge) hitUntil = now + 280;
    const hit = hitUntil > now;
    if (
      charge === lastCharge &&
      capacity === lastCapacity &&
      wasCharging === charging &&
      wasHit === hit &&
      powered === on
    )
      return false;
    lastCharge = charge;
    lastCapacity = capacity;
    wasCharging = charging;
    wasHit = hit;
    powered = on;
    const next = new Map(controls.machines);
    for (const [id, emitter] of mounts) {
      if (!capacity) {
        if (next.get(id) && "chargeFraction" in next.get(id)!) next.delete(id);
      } else {
        const field: FieldSignal = {
          ...next.get(id),
          chargeFraction: Math.min(1, charge / capacity),
          loading: charging,
          hit,
          collapsed: !on || (emitter && charge === 0),
        };
        next.set(id, field);
      }
    }
    controls.machines = next;
    return true;
  };
}

/** Extra joints of one shield. The common mount clock, damage and repair
 * phases are supplied by articulateParts, including in reduced motion. */
export function shieldJoint(
  tag: string,
  meshes: readonly AbstractMesh[],
  yaw: Vector3,
  radial: Vector3,
  span: Vector3,
  controls: Playback,
) {
  const iris = tag === "iris",
    returning = tag === "returnRing",
    petal = tag.startsWith("petal");
  const pivotAxis = petal ? Vector3.Cross(yaw, radial).normalize() : yaw;
  const lampIndex = tag.startsWith("gauge") ? Number(tag.slice(5)) : -1;
  const lamps = meshes.flatMap((mesh) => {
    const m = mesh.material;
    if (!mesh.metadata?.shieldLamp || !(m instanceof PBRMaterial)) return [];
    return [
      {
        m,
        normal: undefined as Color3 | undefined,
        ratio: m.name.includes("@dim")
          ? 0.055
          : m.name.includes("@low")
            ? 0.28
            : 1,
      },
    ];
  });
  if (!petal && !iris && !returning && !lamps.length && tag !== "field") return;
  const exterior = meshes[0].metadata?.orbitalPiece?.startsWith(
    "module.shield-emitter.",
  );
  const travel = span.y * 0.5;
  const hinge = yaw.scale(travel);
  let lost = false;
  return (
    time: number,
    machine: MachineState,
    turn: (axis: Vector3, radians: number) => Quaternion,
    offset: Vector3,
    rotation: Quaternion,
  ) => {
    const { damage, phase, signals, speed, open } = machine;
    const off = phase === "off" || phase === "broken";
    const hit = signals?.hit && !controls.paused,
      hot = phase === "overloaded";
    if (petal) {
      // Rotate around the lower hinge. The common pivot is at the centre.
      const angle =
        tag === "petal0" && damage
          ? damage * 0.67
          : -0.15 + 0.19 * open + (hit ? 0.055 : 0);
      turn(pivotAxis, angle);
      hinge.applyRotationQuaternionToRef(rotation, offset);
      offset.subtractInPlace(hinge);
    }
    if (iris || returning) turn(yaw, time * (returning ? 1.68 : -0.49));
    if (tag === "field" && damage)
      yaw.scaleToRef(-travel * damage * 0.45, offset);
    const loss =
      (tag === "orb" && off) ||
      (phase === "broken" &&
        (tag === "field" ||
          tag === "lines" ||
          tag === "returnRing" ||
          tag === "petal1" ||
          (exterior && iris)));
    if (lost !== loss) {
      for (const mesh of meshes) mesh.setEnabled(!loss);
      lost = loss;
    }
    const charge = (signals as FieldSignal | undefined)?.chargeFraction ?? 0;
    const level = off
      ? 0
      : speed *
        (controls.supply ?? 1) *
        (1 - (exterior ? (controls.dark ?? 0) : (controls.darkRooms ?? 0)));
    const pulse = damage
      ? 0.3 + 0.25 * Math.sin(time * 27)
      : hit || phase === "repaired"
        ? 1.65
        : hot
          ? 1.24 + 0.21 * Math.sin(time * 13)
          : 0.55 + 0.35 * open;
    for (const lamp of lamps) {
      const { m, ratio } = lamp;
      // The field heats up. The hull keeps its faction light even under load.
      if (
        !exterior &&
        hot &&
        (tag === "orb" || tag === "iris" || tag === "shieldLamp")
      ) {
        lamp.normal ??= m.emissiveColor.clone();
        m.emissiveColor.set(1, 0.18, 0.013);
      } else if (lamp.normal) {
        m.emissiveColor.copyFrom(lamp.normal);
        lamp.normal = undefined;
      }
      const amount =
        lampIndex < 0
          ? pulse
          : Math.max(0, Math.min(1, 5 * charge * speed - lampIndex));
      // Each unlit lens has a dark pigment rather than the bright source swatch.
      m.emissiveColor.scaleToRef(
        0.033 + 0.12 * ratio * level * Math.min(1, amount),
        m.albedoColor,
      );
      m.emissiveIntensity = level * ratio * amount * 2.3;
    }
  };
}
