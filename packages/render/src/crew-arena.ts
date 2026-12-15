import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { CharacterPreviewAppearance } from "./character-preview";
import { crewCursorYaw } from "./combat-aim";
import { createCrewLocomotion } from "./crew/crew-locomotion";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import { createVoxelCrewOutfit } from "./crew/voxel-crew-outfit";
import { createVoxelHeldItem } from "./crew/voxel-held-item";

export interface ArenaFrame {
  x: number;
  y: number;
  z: number;
  /** Seconds and metres per second, from the actual displacement after collision. */
  dt: number;
  time: number;
  speed: number;
  /** Absolute Babylon yaw angles. Zero looks down -Z. */
  yaw: number;
  travelYaw: number;
  sprinting: boolean;
  crouching: boolean;
  combat: boolean;
  holdPose?: "hip" | "aim" | "scoped";
  aimPoint?: { x: number; y: number; z: number };
}

/** Same local root turn, gait filter and upper-body target as the game.
 * The caller owns the untextured practice floor and camera. */
export function createArenaMotion() {
  const gait = createCrewLocomotion();
  let facing: number | undefined;
  const target = Vector3.Zero();
  return (frame: ArenaFrame) => {
    const dt = Math.min(0.1, Math.max(0, frame.dt));
    const pace = gait(frame.speed, dt, frame.sprinting);
    facing = crewCursorYaw(facing ?? frame.yaw, frame.yaw, dt);
    if (frame.aimPoint)
      target.copyFromFloats(
        frame.aimPoint.x,
        frame.aimPoint.y,
        frame.aimPoint.z,
      );
    else
      target.set(
        frame.x - Math.sin(frame.yaw) * 6,
        frame.y + 1.08,
        frame.z - Math.cos(frame.yaw) * 6,
      );
    return {
      facing,
      motion: {
        ...pace,
        seated: false,
        combat: frame.combat,
        crouching: frame.crouching,
        sprinting: frame.sprinting,
        holdPose: frame.holdPose,
        aimPoint: frame.combat ? target : undefined,
        travelYaw: pace.moving ? facing - frame.travelYaw : undefined,
      },
    };
  };
}

export async function createArenaCrew(
  scene: Scene,
  appearance: CharacterPreviewAppearance,
) {
  const parent = new TransformNode("arena placement", scene);
  const crew = await createVoxelCrewVisual(scene, parent, undefined, {
    shared: true,
  }).catch((err: unknown) => {
    parent.dispose();
    throw err;
  });
  let combat = false,
    timeMs = 0,
    disposed = false;
  let shotSequence = 0;
  const advance = createArenaMotion();
  const outfit = createVoxelCrewOutfit(scene, crew);
  const held = createVoxelHeldItem(scene, crew, {
    resting: () => !combat,
    now: () => timeMs,
  });
  function setAppearance(next: CharacterPreviewAppearance) {
    if (disposed) return;
    const { equipmentItem, equipmentAsset: _retired, ...look } = next;
    crew.customize(look);
    outfit.apply(look);
    held.set(equipmentItem ?? null);
  }
  setAppearance(appearance);
  return {
    setAppearance,
    fire() {
      shotSequence++;
      held.playItem("fire");
      return held.muzzle()?.position;
    },
    reload: held.reload,
    update(frame: ArenaFrame) {
      if (disposed) return;
      timeMs = frame.time * 1000;
      combat = frame.combat;
      const { facing, motion } = advance(frame);
      crew.root.position.set(frame.x, frame.y, frame.z);
      crew.root.rotation.y = facing;
      crew.update({ ...motion, shotSequence });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      held.dispose();
      outfit.dispose();
      crew.dispose();
      parent.dispose();
    },
  };
}
