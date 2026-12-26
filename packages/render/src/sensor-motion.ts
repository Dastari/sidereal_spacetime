import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { setGlowStrength } from "./glow-strength";
import type { MachineState } from "./machine-state";

export function sensorPart(piece?: string) {
  return (
    !!piece && /^module\.(sensor-dish|radar-array|scanner-mast)\./.test(piece)
  );
}

// The leaf pin is on the tilted axis of the dish, inside the turning yoke.
// Use the same pin centre and tilt as orbital_sensors_levels.petal.
function leafPin(piece: string, index: number, frame: Matrix) {
  const late = piece.includes(".t5.");
  const scale = piece.endsWith(".lg") ? 3 : piece.endsWith(".md") ? 2 : 1;
  const angle = (index * 2 * Math.PI) / (late ? 12 : 6);
  const beta = late ? -0.858 : -1.019;
  const cb = Math.cos(beta),
    sb = Math.sin(beta);
  const local = (x: number, y: number, z: number, height = 0) =>
    Vector3.TransformNormal(
      new Vector3(x, height + y * sb + z * cb, z * sb - y * cb),
      frame,
    );
  const along = Math.cos(angle),
    across = Math.sin(angle);
  const hinge = local(
    0.103 * along,
    0.103 * across,
    0.132,
    late ? 0.812 : 0.825,
  ).scaleInPlace(scale);
  const axis = local(across, -along, 0).normalize();
  return { axis, hinge };
}

/** One mount clock drives the race, rigid optical parts and phased-array cells.
 * Hot colour only reaches the active optics, leaving the plinth and paint alone. */
export function sensorJoint(
  tag: string,
  meshes: readonly AbstractMesh[],
  frame: Matrix,
  yaw: Vector3,
) {
  const piece: string = meshes[0].metadata?.orbitalPiece;
  if (!sensorPart(piece) || !tag.startsWith("scan")) return;
  const base = tag === "scanBase",
    cell = tag.startsWith("scanCell"),
    facet = tag.startsWith("scanFacet");
  const index = Number(tag.match(/\d+$/)?.[0] ?? 0);
  const leaf = tag.startsWith("scanLeaf")
    ? leafPin(piece, index, frame)
    : undefined;
  const bearing = Quaternion.Identity();
  // A bent mounting spindle tips the whole assembly about the top of the race.
  const tip = Quaternion.Identity();
  const tiltAxis = Vector3.TransformNormal(Vector3.Right(), frame).normalize();
  const height = /^module\.scanner-mast\.(sm|md)$/.test(piece) ? 1.24 : 0.31;
  const race = yaw.scale(
    height * (piece.endsWith(".lg") ? 3 : piece.endsWith(".md") ? 2 : 1),
  );
  const lamps = meshes.flatMap((mesh) => {
    const m = mesh.material;
    return mesh.metadata?.sensorLamp && m instanceof PBRMaterial
      ? [{ m, paint: undefined as Color3 | undefined }]
      : [];
  });
  const tone = facet ? [0.04, 0.14, 0.4, 0.72, 1][index] : 1;
  const tear =
    (tag === "scan" && /^module\.scanner-mast\.(sm|md)$/.test(piece)) ||
    tag === "scanHead" ||
    tag.startsWith("scanCellHead") ||
    facet ||
    tag === "scanLines" ||
    (!!leaf && index % 3 === 0);
  let lost = false;
  return (
    time: number,
    machine: MachineState,
    rotation: Quaternion,
    offset: Vector3,
  ) => {
    const { phase, damage, speed, open } = machine;
    const broken = phase === "broken",
      off = broken || phase === "off",
      hot = phase === "overloaded";
    if (tear && broken !== lost) {
      for (const mesh of meshes) mesh.setEnabled(!broken);
      lost = broken;
    }
    if (!base) {
      const yawAngle = time * 0.97 + (hot ? 0.045 * Math.sin(time * 15) : 0);
      Quaternion.RotationAxisToRef(yaw, yawAngle, bearing);
      if (leaf) {
        const folded =
          damage && index % 3 === 0 ? 0.9 : 0.84 - 0.6 * speed - 0.24 * open;
        Quaternion.RotationAxisToRef(leaf.axis, folded, rotation);
        leaf.hinge.applyRotationQuaternionToRef(rotation, offset);
        offset.scaleInPlace(-1).addInPlace(leaf.hinge);
        offset.applyRotationQuaternionToRef(bearing, offset);
        bearing.multiplyToRef(rotation, rotation);
      } else rotation.copyFrom(bearing);
      if (damage) {
        Quaternion.RotationAxisToRef(tiltAxis, -0.38 * damage, tip);
        offset.subtractInPlace(race);
        offset.applyRotationQuaternionToRef(tip, offset);
        offset.addInPlace(race);
        tip.multiplyToRef(rotation, rotation);
      }
    }
    if (!lamps.length) return;
    const pulse = cell
      ? 0.1 + 0.9 * Math.max(0, Math.cos(time * 4 - (index * Math.PI) / 2))
      : tone;
    const amount = off
      ? 0
      : speed *
        pulse *
        (base
          ? 0.64
          : damage
            ? 0.35 + 0.2 * Math.sin(time * 13)
            : hot
              ? 1.5
              : 0.8 + 0.4 * open);
    for (const lamp of lamps) {
      const m = lamp.m;
      if (hot && !base) {
        lamp.paint ??= m.emissiveColor.clone();
        m.emissiveColor.set(1, 0.16, 0.008);
      } else if (lamp.paint) {
        m.emissiveColor.copyFrom(lamp.paint);
        lamp.paint = undefined;
      }
      m.emissiveColor.scaleToRef(0.025 + 0.13 * amount, m.albedoColor);
      setGlowStrength(m, amount * 2);
    }
  };
}
