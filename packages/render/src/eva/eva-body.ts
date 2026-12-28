/**
 * EVA body presentation (wiki `Systems/EVA`): prone fallback pose, ZeroG enter/exit transitions and
 * the jetpack exhaust. Presentation only; the pose comes from accepted server rows.
 *
 * - While a prone zero-g clip is missing from the bundle, the model itself is pitched belly-down
 *   (the authored clips bake the prone pose in, so the model stays upright once they land).
 * - Phase changes play `ZeroG_Enter` (upright → prone) or `ZeroG_Exit` (prone → upright) when
 *   the bundle has them; otherwise the pitch blends over `PITCH_BLEND_S`.
 * - Flightline's pack follows socket.back. The old exhaust socket's -Y axis points through
 *   this torso. Use the pack's own ports with signed suit output instead.
 */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";
import ports from "./eva-ports.json";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";
import {
  VOXEL_CREW_PRONE_ACTIONS,
  type VoxelCrewAction,
} from "@sidereal/content/crew-voxel-bundle";
import { voxelCrewEvaClip, type VoxelCrewEva } from "../crew/voxel-crew-clips";

/** Model pitch for the prone fallback (radians about the model's X axis): head toward the facing
 * direction, belly down (eva-prone.test.ts checks it on the real crew body). */
export const EVA_PRONE_PITCH = -Math.PI / 2;
/** Upright ↔ prone blend when no transition clip exists (s). */
export const PITCH_BLEND_S = 0.4;
/** A body pulls itself to what it works on no faster than this, metres a second. */
const PULL_MPS = 1.7;
/** How far a body that holds on to a hull leans to it (radians), about its chest (m). */
const HANG_PITCH = 0.42,
  CHEST_M = 1.05;
/** Hip height used to keep the prone body centred over the accepted point (m). */
const BODY_CENTRE_M = 0.9;

export interface EvaCrewHandle {
  /** Parent of the body's glTF root (the visual node that may be pitched). */
  model: TransformNode;
  socketNodes: Partial<Record<string, TransformNode>>;
  hasClip(clip: string): boolean;
  play(action: VoxelCrewAction): void;
}

/** Pure: whether the model must be pitched prone for this state (clip missing and prone). */
export function evaNeedsPronePitch(
  eva: VoxelCrewEva | undefined,
  hasClip: (clip: string) => boolean,
) {
  if (!eva || eva.phase !== "free" || eva.cycling) return false;
  const clip = voxelCrewEvaClip(eva);
  return VOXEL_CREW_PRONE_ACTIONS.has(clip) && !hasClip(clip);
}

/**
 * The authored zero-g clips lift the hip pivot 10 voxels (0.3125 m) above standing (Astra, PR #62);
 * the runtime lowers the body by the same amount so the accepted float height is kept.
 */
export const EVA_ZEROG_HIP_LIFT_M = 0.3125;
/** Pure: presentation height correction while an authored prone clip plays. */
export function evaHipLiftCorrection(
  eva: VoxelCrewEva | undefined,
  hasClip: (clip: string) => boolean,
) {
  if (!eva || eva.phase !== "free" || eva.cycling) return 0;
  const clip = voxelCrewEvaClip(eva);
  return VOXEL_CREW_PRONE_ACTIONS.has(clip) && hasClip(clip)
    ? EVA_ZEROG_HIP_LIFT_M
    : 0;
}

/** The replicated wrench gives net force and torque, not individual valve
 * openings. Positive yaw uses opposite lateral jets at the two ends. */
export function evaJetLevel(
  eva: VoxelCrewEva | undefined,
  bank: string,
  side: number,
) {
  if (!eva || eva.phase !== "free" || eva.cycling) return 0;
  const signed =
    bank === "forward"
      ? eva.forward
      : bank === "brake"
        ? -eva.forward
        : side * ((bank === "fore-side" ? eva.turn : -eva.turn) - eva.strafe);
  return Math.min(1, Math.max(0, signed));
}

/** Pure: the transition one-shot for a phase change, if any. */
export function evaTransition(
  previous: VoxelCrewEva["phase"] | undefined,
  next: VoxelCrewEva["phase"] | undefined,
): VoxelCrewAction | undefined {
  if (previous === next) return;
  if (next === "free") return "ZeroG_Enter";
  if (previous === "free") return "ZeroG_Exit";
  return;
}

const plumeMaterials = new WeakMap<Scene, StandardMaterial>();
function exhaustMaterial(scene: Scene) {
  const cached = plumeMaterials.get(scene);
  if (cached) return cached;
  const m = new StandardMaterial("eva-jetpack-exhaust", scene);
  m.onDisposeObservable.addOnce(() => plumeMaterials.delete(scene));
  m.disableLighting = true;
  m.emissiveColor = new Color3(0.32, 0.72, 1);
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.alpha = 0.85;
  m.alphaMode = Constants.ALPHA_ADD;
  m.disableDepthWrite = true;
  plumeMaterials.set(scene, m);
  return m;
}

// One colour-baked mesh for both Blender-authored shoulder pods. Distances
// and nozzle directions are exported together by crew_eva_ports.py.
const RIG_UNIT = 1 / 32;
function reversePorts(scene: Scene, parent: TransformNode) {
  const mesh = new Mesh("eva-reverse-ports", scene);
  const material = new StandardMaterial("eva-port-shell", scene);
  // Keep the standard four-light budget during the hidden pack's first
  // readiness pass. EVA sees the sun, fill and both character lights (#1904).
  material.specularColor.setAll(0.12);
  const palette = ports.colors.map((c) => Color3.FromHexString(c));
  const data = new VertexData(),
    positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    normals: number[] = [];
  for (const [a, b, c, index] of ports.faces) {
    const color = palette[index];
    // Blender exports counter-clockwise triangles. The gameplay mesh uses
    // Babylon's clockwise front faces, including in right-handed scenes.
    for (const point of [a, c, b]) {
      for (const value of ports.points[point]) positions.push(value * RIG_UNIT);
      colors.push(color.r, color.g, color.b, 1);
      indices.push(indices.length);
    }
  }
  VertexData.ComputeNormals(positions, indices, normals);
  Object.assign(data, { positions, indices, normals, colors });
  data.applyToMesh(mesh);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.parent = parent;
  setMeshRole(mesh, "crew");
  mesh.onDisposeObservable.addOnce(() => material.dispose());
}

/** A single draw with three narrowing, progressively fainter exhaust steps. */
function plumeData() {
  const data = new VertexData(),
    positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    normals: number[] = [];
  const unit = CreateBoxVertexData({ size: 1 });
  let y = 0;
  for (const [width, length, alpha] of [
    [1, 0.24, 1],
    [0.72, 0.32, 0.63],
    [0.43, 0.44, 0.32],
  ]) {
    const base = positions.length / 3;
    for (let i = 0; i < unit.positions!.length; i += 3) {
      positions.push(
        unit.positions![i] * width,
        y + (unit.positions![i + 1] + 0.5) * length,
        unit.positions![i + 2] * width,
      );
      colors.push(1, 1, 1, alpha);
    }
    for (const n of unit.normals!) normals.push(n);
    for (const i of unit.indices!) indices.push(base + i);
    y += length;
  }
  Object.assign(data, { positions, indices, normals, colors });
  return data;
}

export function createEvaBodyPresentation(
  scene: Scene,
  crew: EvaCrewHandle,
  options: { onMeshes?: (meshes: Mesh[]) => void } = {},
) {
  const mount = new TransformNode("eva-pack", scene);
  const back = crew.socketNodes["socket.back"];
  mount.parent = back ?? crew.model;
  if (!back) mount.position.set(0, 1, 0.16);
  mount.setEnabled(false);
  reversePorts(scene, mount);
  let template: Mesh | undefined;
  const exhaust = ports.jets.map(({ bank, side, origin, axis }) => {
    const name = `eva-exhaust-${bank}-${side}`;
    const mesh: Mesh = template
      ? template.clone(name, mount)
      : new Mesh(name, scene);
    if (!template) {
      template = mesh;
      plumeData().applyToMesh(mesh);
      mesh.material = exhaustMaterial(scene);
      mesh.hasVertexAlpha = true;
      mesh.isPickable = false;
      mesh.parent = mount;
    }
    mesh.position.copyFromFloats(
      origin[0] * RIG_UNIT,
      origin[1] * RIG_UNIT,
      origin[2] * RIG_UNIT,
    );
    mesh.rotationQuaternion = Quaternion.Identity();
    Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      Vector3.FromArray(axis).normalize(),
      mesh.rotationQuaternion,
    );
    mesh.metadata = { evaExhaust: true, bank, side };
    setMeshRole(mesh, "effect");
    return { mesh, bank, side };
  });
  const meshes = exhaust.map((e) => e.mesh);
  options.onMeshes?.(meshes);
  let pitch = 0,
    hang = 0,
    ahead = 0;
  let phase: VoxelCrewEva["phase"] | undefined;
  let time = 0;
  /** The hips come down while it rights itself, not at once. */
  let lift: number | undefined;
  return {
    /** Per frame. `eva` undefined = aboard (upright, no plume). */
    update(
      eva: VoxelCrewEva | undefined,
      dt: number,
      options: { reducedMotion?: boolean; dead?: boolean } = {},
    ) {
      time += dt;
      const next = eva?.upright ? "maglocked" : eva?.phase;
      const lifted = evaHipLiftCorrection(eva, (c) => crew.hasClip(c)),
        most = options.reducedMotion
          ? Infinity
          : (EVA_ZEROG_HIP_LIFT_M * dt) / PITCH_BLEND_S;
      lift ??= lifted;
      lift += Math.max(-most, Math.min(most, lifted - lift));
      const transition = evaTransition(phase, next);
      if (
        transition &&
        phase !== undefined &&
        crew.hasClip(transition) &&
        !options.dead
      )
        crew.play(transition);
      phase = next;
      const target =
        !options.dead && evaNeedsPronePitch(eva, (c) => crew.hasClip(c))
          ? 1
          : 0;
      const step = options.reducedMotion ? 1 : dt / PITCH_BLEND_S;
      pitch += Math.max(-step, Math.min(step, target - pitch));
      const { hangs } = options.dead ? {} : (eva ?? {});
      hang += Math.max(
        -step,
        Math.min(step, (hangs === undefined ? 0 : 1) - hang),
      );
      const missing = ((hangs ?? 0) - ahead) * Math.min(1, step * 4),
        gently = options.reducedMotion ? Infinity : PULL_MPS * dt;
      ahead += Math.max(-gently, Math.min(gently, missing));
      const leans = HANG_PITCH * hang * hang * (3 - 2 * hang);
      crew.model.rotation.x = EVA_PRONE_PITCH * pitch - leans;
      // Keep the body centred over the accepted point while pitched (the pivot is the feet).
      const bob =
        eva?.phase === "free" && !options.reducedMotion
          ? Math.sin(time * 1.7) * 0.04
          : 0;
      crew.model.position.y =
        BODY_CENTRE_M * pitch * 0.35 + bob + CHEST_M * (1 - Math.cos(leans));
      crew.model.position.z =
        -Math.sign(EVA_PRONE_PITCH) * BODY_CENTRE_M * pitch +
        CHEST_M * Math.sin(leans) -
        ahead;
      const active =
        !!eva && eva.phase === "free" && !eva.cycling && !options.dead;
      mount.setEnabled(active);
      if (!active) return;
      const flicker = options.reducedMotion
        ? 1
        : 0.92 + 0.08 * Math.sin(time * 41);
      for (const { mesh, bank, side } of exhaust) {
        const level = evaJetLevel(eva, bank, side);
        mesh.setEnabled(level > 0.02);
        if (level <= 0.02) continue;
        const lateral = bank === "fore-side" || bank === "aft-side";
        const width = (lateral ? 0.06 : 0.085) * (0.65 + level * 0.35);
        mesh.scaling.set(
          width,
          (0.09 + level * (lateral ? 0.39 : 0.98)) * flicker,
          width,
        );
      }
    },
    /** So much lower the body is drawn, metres: the clips that lie flat lift the hips. */
    get lift() {
      return lift ?? 0;
    },
    get pitch() {
      return pitch;
    },
    meshes(): Mesh[] {
      return meshes;
    },
    dispose() {
      mount.dispose();
      crew.model.rotation.x = 0;
      crew.model.position.y = 0;
      crew.model.position.z = 0;
    },
  };
}
