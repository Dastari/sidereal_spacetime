import { originalCooler, powerJoint } from "./power-parts";
import { sensorJoint } from "./sensor-motion";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { STOCK_JOINT } from "./magazine-stock";
import { shieldJoint, shieldPart } from "./shield-motion";
import { MachineState } from "./machine-state";
import type { Playback } from "./orbital-motion";
import { gunKitPiece, SHIP_GUN_FOOT_M } from "./gun-kit/pieces";
import type { InstancedJointSlot } from "./prefab-ship/instanced-joints";

// A group spans painted, metal and luminous faces of ONE mount. Prefab
// batches are already in ship space. Atlas meshes retain their local axes.
interface Joint {
  tag: string;
  meshes: AbstractMesh[];
  frame: Matrix;
  min: Vector3;
  max: Vector3;
}
export const launchPeriod = 1.65;
export const salvoPeriod = 0.82;
/** Without power the barrels of a gun sink by this angle in this time. */
const SINK_RAD = (8 * Math.PI) / 180,
  SINK_S = 0.9;
/** A leaf over the lift of a drone bay stands this far open, and takes this long. */
const HATCH_RAD = 1.9,
  HATCH_S = 0.55;
/** A torpedo leaves when the doors stand open and the next one comes out of the
 * loader when they are shut. Shares of `launchPeriod`. */
const LEAVES = 0.28,
  RELOADS = [0.9, 1] as const;
export function actionActive(controls: Playback) {
  return (
    controls.supply !== 0 &&
    (controls.state === "firing" || controls.state === "overload")
  );
}

// Instanced and ordinary blades use the same aperture and the same phase.
function shutter(
  time: number,
  index: number,
  damage: boolean,
  machine?: MachineState,
) {
  if (damage) return 0.15;
  const phase = time * 2.6 - index * 0.21;
  return machine?.measuredLoad ||
    machine?.signals?.load !== undefined ||
    machine?.phase === "overloaded"
    ? machine.open * (1.1 + 0.05 * Math.sin(phase))
    : 0.58 + 0.52 * Math.sin(phase);
}

function jointDrive(
  { tag, meshes, min, max, frame }: Joint,
  controls: Playback,
) {
  const centre = Vector3.Center(min, max);
  const span = max.subtract(min);
  const spin = tag.startsWith("rotor");
  const fan = tag.startsWith("fan") || tag.startsWith("blower");
  const gyro = tag.startsWith("gyro");
  const slide = tag.startsWith("slide");
  const vent = tag.startsWith("vent");
  const recoil = spin || tag === "recoil" || tag === "focus";
  const vertical = tag === "slideUp" || tag === "slideDown";
  const sign = tag === "slideL" || tag === "slideDown" ? -1 : 1;
  const axis = (v: Vector3) => Vector3.TransformNormal(v, frame).normalize();
  const pitch = axis(Vector3.Right()),
    yaw = axis(Vector3.Up()),
    roll = axis(Vector3.Forward());
  /** Which way from its middle the hinge of a door leaf is. */
  const hatch = tag.startsWith("hatchL")
    ? -1
    : tag.startsWith("hatchR")
      ? 1
      : 0;
  const across = (v: Vector3) =>
    (Math.abs(v.x) * span.x + Math.abs(v.y) * span.y + Math.abs(v.z) * span.z) /
    2;
  let ajar = 0,
    since = 0;
  const gun = gunKitPiece(
    meshes[0].metadata?.orbitalPiece?.replace(/^module\./, "") ?? "",
  );
  /** The head of a tractor projector: its case, and the lenses that also spin. */
  const aims =
    (tag === "yaw" ||
      tag === "projector" ||
      tag === "powerEdge0" ||
      tag === "powerCover" ||
      tag === "powerFin1") &&
    /^module\.tractor-projector\./.test(meshes[0].metadata?.orbitalPiece ?? "");
  // A side gun turns on an axis in front of its mount. A launcher does not turn.
  const turns = gun && (!gun.side || gun.axis);
  const origin = frame.getTranslation();
  if (gun?.axis) {
    const [x, y, z] = gun.axis;
    origin.addInPlace(Vector3.TransformNormal(new Vector3(-x, y, -z), frame));
  }
  // The scanner yoke and bearing share the original mounting origin.
  const pivot =
    tag.startsWith("scan") ||
    tag === "slew" ||
    tag === "field" ||
    tag === "yaw" ||
    tag === "pitch" ||
    tag === "flight"
      ? origin
      : tag === "load"
        ? // The end at the loader.
          centre.subtract(
            roll.scale(
              (Math.abs(roll.x) * span.x +
                Math.abs(roll.y) * span.y +
                Math.abs(roll.z) * span.z) /
                2,
            ),
          )
        : hatch
          ? // The outer edge of the leaf, where it lies on the case.
            centre
              .add(pitch.scale(hatch * across(pitch)))
              .subtract(yaw.scale(across(yaw)))
          : centre;
  const loaded = tag === "load";
  // The axis on which the barrels tilt, from the foot of the gun.
  const tilt =
    gun?.pivot && (recoil || tag === "pitch")
      ? Vector3.TransformNormal(
          new Vector3(
            gun.pivot[0],
            gun.pivot[1] + SHIP_GUN_FOOT_M,
            gun.pivot[2],
          ),
          frame,
        )
      : undefined;
  const sunk = Quaternion.Identity();
  let held = 0;
  const length = vertical ? span.y : span.x;
  const travel = Math.max(span.z, span.x) * 0.054;
  const rotation = Quaternion.Identity(),
    offset = Vector3.Zero();
  const bearing = Quaternion.Identity(),
    arm = pivot.subtract(origin),
    translated = Vector3.Zero();
  const scan = sensorJoint(tag, meshes, frame, yaw);
  const neutral = meshes.map((mesh) => {
    mesh.setPivotPoint(pivot);
    mesh.rotationQuaternion ??= Quaternion.Identity();
    return mesh.position.clone();
  });
  const radial = centre.subtract(origin);
  radial.subtractInPlace(yaw.scale(Vector3.Dot(radial, yaw)));
  const turn = (basis: Vector3, angle: number) =>
    Quaternion.RotationAxisToRef(basis, angle, rotation);
  const shield = shieldPart(meshes[0].metadata?.orbitalPiece)
    ? shieldJoint(tag, meshes, yaw, radial, span, controls)
    : undefined;
  const index = Number(tag.match(/\d+$/)?.[0] ?? 0);
  const loose =
    (tag === "fan0" || tag === "vent0") &&
    originalCooler.test(
      meshes[0].metadata?.authoredStudy?.placementRanges?.[0]?.piece ?? "",
    );
  const power = tag.startsWith("power")
    ? powerJoint(tag, meshes, span, pitch, yaw, roll)
    : undefined;
  // Reuse the quaternions and translations even when an assembly has many finishes.
  return (
    time: number,
    cycle: number,
    active: boolean,
    damage: boolean,
    off: boolean,
    heading?: number,
    stroke?: number,
    sink = 0,
    machine?: MachineState,
  ) => {
    rotation.set(0, 0, 0, 1);
    offset.setAll(0);

    if (loose && machine) {
      const lost = machine.phase === "broken";
      for (const mesh of meshes)
        if (mesh.isEnabled(false) === lost) mesh.setEnabled(!lost);
    }
    if (power && machine) power(machine, time, rotation, offset);
    if (tag.startsWith("casing")) {
      const loss = machine?.damage ?? 0;
      turn(roll, loss * 0.35);
      yaw.scaleToRef(-loss * span.y * 0.3, offset);
      for (const mesh of meshes)
        if (mesh.isEnabled(false) !== loss < 1) mesh.setEnabled(loss < 1);
    }
    if (hatch) {
      // Without power it stays as it stands; damaged it hangs a little open.
      const goal = damage ? 0.18 : active ? 1 : 0,
        by = off ? 0 : Math.max(0, time - since) / HATCH_S;
      since = time;
      // Reduced motion pauses ambient machinery. A powered hatch still
      // needs to show whether a drone can fly through it.
      if (controls.paused && !off) ajar = goal;
      else ajar += Math.max(-by, Math.min(by, goal - ajar));
      turn(roll, hatch * HATCH_RAD * ajar * ajar * (3 - 2 * ajar));
    }
    if (!off) {
      if (fan)
        turn(
          tag.startsWith("fan") ? yaw : roll,
          time * (index % 2 ? -1 : 1) * 6.71,
        );
      if (gyro)
        turn(pitch, time * (index === 0 ? 1.1 : index === 1 ? -1.9 : 2.7));
      if (tag.startsWith("impeller"))
        turn(yaw, time * (index ? -2.1 : 1.3) * (0.25 + (machine?.load ?? 0)));
      if (tag === "slewRadar") turn(yaw, Math.sin(time * 2.1) * 0.38);
      if (tag === "feed" || tag === "ram") {
        const axis = tag === "feed" ? pitch : roll;
        const travel = across(axis) * (tag === "feed" ? 0.2 : -0.25);
        const shift = machine?.signals?.loading
          ? 1
          : (stroke ?? (active ? 0.5 - 0.5 * Math.cos(cycle * 15) : 0));
        axis.scaleToRef(shift * travel, offset);
      }
      if (tag.startsWith("louver") || tag.startsWith("gunLouver"))
        turn(pitch, shutter(time, index, damage, machine));
      if (tag.startsWith("latch"))
        turn(yaw, damage ? 0.34 : Math.PI * 0.25 * (1 - Math.cos(time * 2.1)));
      if (tag.startsWith("jaw"))
        radial.scaleToRef(
          damage ? -0.06 : 0.1 * (Math.cos(time * 2) - 1),
          offset,
        );
      if (tag === "lid")
        yaw.scaleToRef(
          span.y * (damage ? 0.26 : 0.44 * (1 - Math.cos(time * 2.1))),
          offset,
        );
      // Structural traversal in a placed ship belongs to the door adapter.
      if (tag.startsWith("door") && !meshes[0].metadata?.authoredStudy) {
        pitch.scaleToRef(
          (tag === "doorL" ? -1 : 1) *
            span.x *
            (damage ? 0.18 : 0.46 * (1 - Math.cos(time * 1.8))),
          offset,
        );
      }
      if (vent)
        turn(
          roll,
          damage ? 0.12 : 0.37 + 0.24 * Math.sin(time * 2.8 - index * 0.44),
        );
      if (tag === "scan" && !scan) turn(yaw, time * 0.97);
      if (tag === "field") turn(yaw, -time * 0.86);
      if (tag === "projector") turn(roll, time * 1.54);
      if (tag === "slew") turn(roll, Math.sin(time * 0.92) * 0.45);
      if (tag === "flight") {
        turn(roll, time * 1.05);
        offset.y = span.z * 0.036 * Math.sin(time * 2.7);
        offset.z = span.z * 0.096 * Math.cos(time * 2);
      }
      if (slide) {
        const t = (cycle / launchPeriod) % 1;
        const v =
          vertical && machine?.signals?.loading
            ? 0.65
            : damage
              ? 0.28
              : active
                ? Math.max(0, Math.min(1, t * 4, (0.89 - t) * 3.1))
                : 0;
        (vertical ? yaw : pitch).scaleToRef(
          0.9 * sign * length * v * v * (3 - 2 * v),
          offset,
        );
      }
      if (recoil) {
        if (spin) turn(roll, time * 1.35 + cycle * 10.1);
        // Live burst recoil follows the alternating visual pulses. The
        // slower standalone cycle remains useful for Atlas inspection.
        const t = (cycle / (heading === undefined ? salvoPeriod : 0.14)) % 1;
        const kick =
          stroke ??
          (active ? Math.min(1, t * 18) * Math.max(0, 1 - t * 2.65) : 0);
        roll.scaleToRef((gun?.side ? -1 : 1) * kick * travel, offset);
      }
    }
    if (vertical && gun && machine?.phase === "broken")
      yaw.scaleToRef(sign * length * 0.56, offset);
    if (machine) scan?.(time, machine, rotation, offset);
    if (loaded) {
      const t = (cycle / launchPeriod) % 1,
        [from, to] = RELOADS,
        size =
          machine?.signals?.empty || machine?.phase === "broken"
            ? 0.001
            : !active || t < LEAVES
              ? 1
              : Math.max(0.001, Math.min(1, (t - from) / (to - from)));
      for (const mesh of meshes) mesh.scaling.setAll(size);
    }
    if (tag === "focus" && damage) {
      // A loose cartridge hangs off its guide, still recognisable on the broken cutter.
      const loss = machine?.damage ?? 0;
      turn(pitch, -0.72 * loss);
      yaw.scaleToRef(-span.y * 0.65 * loss, offset);
    }
    if (tag === "feed" && machine?.phase === "broken") {
      turn(roll, -0.81);
      yaw.scaleToRef(-0.58 * span.y, offset);
    }
    if (turns) {
      // A gun without power stays as it stands and lets its barrels sink.
      if (!off) held = heading ?? (active ? 0 : Math.sin(time * 0.92) * 0.22);
      Quaternion.RotationAxisToRef(yaw, held, bearing);
      arm.addToRef(offset, translated);
      // A hot bearing shudders. A wreck hangs lower than a parked gun.
      const droop =
        SINK_RAD * sink +
        (machine?.damage ?? 0) * 0.17 +
        (machine?.phase === "overloaded" ? 0.018 * Math.sin(time * 18) : 0);
      if (tilt && droop) {
        Quaternion.RotationAxisToRef(pitch, -droop, sunk);
        translated.subtractInPlace(tilt);
        translated.applyRotationQuaternionToRef(sunk, translated);
        translated.addInPlace(tilt);
        bearing.multiplyToRef(sunk, sunk);
        sunk.multiplyToRef(rotation, rotation);
      } else bearing.multiplyToRef(rotation, rotation);
      translated.applyRotationQuaternionToRef(bearing, offset);
      offset.subtractInPlace(arm);
    } else if (
      !gun &&
      (recoil || aims || tag === "yaw") &&
      (!off || aims) &&
      (!active || heading !== undefined)
    ) {
      // Without power a projector stays as it stands, and with nothing to aim at it does not look about.
      if (!off) held = heading ?? (aims ? held : Math.sin(time * 0.92) * 0.22);
      // Rotate the displacement as well as the sub-pivot. Keep the last
      // accepted angle between pulses. Atlas previews retain their idle sweep.
      Quaternion.RotationAxisToRef(yaw, held, bearing);
      if (recoil && (active || stroke !== undefined))
        offset.applyRotationQuaternionToRef(bearing, offset);
      arm.applyRotationQuaternionToRef(bearing, translated);
      offset.addInPlace(translated).subtractInPlace(arm);
      bearing.multiplyToRef(rotation, rotation);
    }
    if (machine) shield?.(time, machine, turn, offset, rotation);
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      // Babylon marks even identical writes dirty. The same joint can
      // have separate metal, painted and luminous surfaces.
      const q = mesh.rotationQuaternion!;
      if (!q.equals(rotation)) q.copyFrom(rotation);
      const rest = neutral[i],
        position = mesh.position;
      if (
        !position.equalsToFloats(
          rest.x + offset.x,
          rest.y + offset.y,
          rest.z + offset.z,
        )
      )
        rest.addToRef(offset, position);
    }
  };
}

export function articulateParts(
  meshes: readonly AbstractMesh[],
  controls: Playback,
  flight = false,
) {
  const groups = new Map<string, Joint>();
  const instancedTargets: {
    mesh: Mesh;
    matrices: Float32Array;
    slots: readonly InstancedJointSlot[];
    dirty: boolean;
  }[] = [];
  for (const mesh of meshes) {
    if (!mesh.getTotalVertices()) continue;
    if (
      !flight &&
      Array.isArray(mesh.metadata?.instancedJoints) &&
      mesh.metadata.instancedJointMatrices instanceof Float32Array
    ) {
      instancedTargets.push({
        mesh: mesh as Mesh,
        matrices: mesh.metadata.instancedJointMatrices,
        slots: mesh.metadata.instancedJoints as InstancedJointSlot[],
        dirty: false,
      });
      continue;
    }
    const tag = flight ? "flight" : mesh.metadata?.orbitalJoint;
    // The rounds of a magazine do not move: `magazine-stock.ts` takes them away.
    if (!tag || tag === STOCK_JOINT) continue;
    const key = JSON.stringify([
      mesh.metadata?.authoredStudy?.placementRanges[0]?.object,
      tag,
    ]);
    const box = mesh.getBoundingInfo().boundingBox;
    let joint = groups.get(key);
    if (!joint) {
      joint = {
        tag,
        meshes: [],
        frame: mesh.metadata?.orbitalFrame ?? Matrix.Identity(),
        min: box.minimum.clone(),
        max: box.maximum.clone(),
      };
      groups.set(key, joint);
    }
    joint.meshes.push(mesh);
    joint.min.minimizeInPlace(box.minimum);
    joint.max.maximizeInPlace(box.maximum);
  }
  if (!groups.size && !instancedTargets.length) return;
  // Each mount has its own clock, shared by its painted subassemblies.
  // Faults on one machine must not stall other copies of the same asset.
  const cooling = new Set<string>();
  const metered = new Set<string>();
  const pump = /^module\.(fuel-tank|oxygen-tank|life-support|air-filter)\./;
  const banks = new Map<string, ReturnType<typeof jointDrive>[]>();
  for (const joint of groups.values()) {
    const object: string =
      joint.meshes[0].metadata?.authoredStudy?.placementRanges[0]?.object ?? "";
    const id = object.replace(/^(propulsion|core):/, "mount:");
    const piece =
      joint.meshes[0].metadata?.authoredStudy?.placementRanges[0]?.piece ?? "";
    if (/^module\.(radiator|heat-sink|coolant-pump)\./.test(piece))
      cooling.add(id);
    if (pump.test(piece)) metered.add(id);
    const bank = banks.get(id) ?? [];
    bank.push(jointDrive(joint, controls));
    banks.set(id, bank);
  }
  if (instancedTargets.length) {
    const rotQ = Quaternion.Identity(),
      rotM = Matrix.Identity(),
      outM = Matrix.Identity(),
      up = Vector3.Up(),
      right = Vector3.Right();
    for (const target of instancedTargets) {
      for (let i = 0; i < target.slots.length; i++) {
        const slot = target.slots[i];
        const loose = slot.tag === "fan0" && originalCooler.test(slot.piece);
        const offset = i * 16;
        const axis = slot.kind === "fan" ? up : right;
        const sign = slot.index % 2 ? -1 : 1;
        const id = slot.object.replace(/^(propulsion|core):/, "mount:");
        if (pump.test(slot.piece)) metered.add(id);
        if (originalCooler.test(slot.piece)) cooling.add(id);
        const bank = banks.get(id) ?? [];
        bank.push(
          (
            time,
            _cycle,
            _active,
            damage,
            off,
            _heading,
            _stroke,
            _sink,
            machine,
          ) => {
            if (off) {
              slot.baseMatrix.copyToArray(target.matrices, offset);
              // Collapse only the detached fan in a shared instance buffer.
              if (loose && machine?.phase === "broken")
                target.matrices.fill(0, offset, offset + 12);
            } else {
              const angle =
                slot.kind === "fan"
                  ? time * sign * 6.71
                  : shutter(time, slot.index, damage, machine);
              Quaternion.RotationAxisToRef(axis, angle, rotQ);
              Matrix.FromQuaternionToRef(rotQ, rotM);
              rotM.multiplyToRef(slot.baseMatrix, outM);
              outM.copyToArray(target.matrices, offset);
            }
            target.dirty = true;
          },
        );
        banks.set(id, bank);
      }
    }
  }
  const clocks = Array.from(banks, ([id, updates]) => ({
    id,
    updates,
    time: 0,
    cycle: 0,
    fault: 0,
    cooling: cooling.has(id),
    metered: metered.has(id),
    machine: new MachineState(),
    settledOff: false,
    sink: 0,
  }));
  // Gun lamps read the very same sample as the feed, chamber and recoil.
  const samples = new Map(clocks.map(({ id, machine }) => [id, machine]));
  for (const mesh of meshes) {
    const id = mesh.metadata?.gunLamp;
    if (id) mesh.metadata.gunSample = samples.get(id);
  }
  return (delta: number) => {
    const disabled = controls.state === "off" || controls.supply === 0;
    const step = Math.min(0.1, Math.max(0, delta));
    const dt =
      controls.paused || disabled
        ? 0
        : step * (controls.state === "overload" ? 1.65 : 1);
    for (const bank of clocks) {
      const machine = bank.machine;
      const changed = machine.advance(
        controls,
        bank.id,
        delta,
        controls.generators?.has(bank.id),
        bank.cooling,
      );
      const off = machine.phase === "off" || machine.phase === "broken";
      if (off && bank.settledOff && bank.sink === 1 && !changed) continue;
      bank.sink = controls.paused
        ? Number(off)
        : Math.min(
            1,
            Math.max(0, bank.sink + ((off ? 1 : -1) * step) / SINK_S),
          );
      bank.settledOff = off;
      const damage = machine.damage > 0;
      const active =
        !off &&
        !damage &&
        (actionActive(controls) || !!controls.activeMounts?.has(bank.id));
      // A damaged bearing intermittently catches, then creeps forward.
      bank.fault = damage ? bank.fault + dt : 0;
      if (off) bank.time = 0;
      else if (!damage || Math.sin(bank.fault * 9) > -0.25)
        bank.time +=
          dt *
          machine.speed *
          (bank.metered
            ? !machine.measuredLoad
              ? 0
              : machine.load * (damage ? 0.23 : 1)
            : damage
              ? 0.23
              : !bank.cooling && machine.signals?.load === undefined
                ? 1
                : 0.18 + 0.82 * machine.load);
      bank.cycle = active ? bank.cycle + dt : 0;
      const heading =
        controls.mountHeadings && bank.id.startsWith("mount:")
          ? (controls.mountHeadings.get(bank.id) ?? 0)
          : undefined;
      const stroke = damage ? undefined : controls.mountKicks?.get(bank.id);
      for (const update of bank.updates)
        update(
          bank.time,
          bank.cycle,
          active,
          damage,
          off,
          heading,
          stroke,
          bank.sink * bank.sink * (3 - 2 * bank.sink),
          machine,
        );
    }
    for (let i = 0; i < instancedTargets.length; i++) {
      const target = instancedTargets[i];
      if (!target.dirty) continue;
      target.dirty = false;
      target.mesh.thinInstanceBufferUpdated("matrix");
    }
    // Still sinking: the caller must not rest yet.
    return clocks.some(({ settledOff, sink }) => settledOff && sink < 1);
  };
}
