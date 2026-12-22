import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { CharacterPreviewAppearance } from "./character-preview";
import { crewCursorYaw } from "./combat-aim";
import { createCrewLocomotion } from "./crew/crew-locomotion";
import { createVoxelCrewVisual } from "./crew/voxel-crew";
import { createVoxelCrewOutfit } from "./crew/voxel-crew-outfit";
import { createVoxelItemVisual } from "./equipment/voxel-items";
import { createVoxelHeldItem } from "./crew/voxel-held-item";
import type { WeaponFeel } from "@sidereal/content/weapon-feel";
import { createWeaponInHand } from "./weapon-feel/weapon-in-hand";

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
  secondaryHandOccupied?: boolean;
  holdPose?: "hip" | "aim" | "scoped";
  aimPoint?: { x: number; y: number; z: number };
  /** The steps at the feet, where the floor is not level. */
  ground?: (x: number, z: number) => number;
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
        ground: frame.ground,
        aimPoint: frame.combat ? target : undefined,
        travelYaw: pace.moving ? facing - frame.travelYaw : undefined,
      },
    };
  };
}

/** Only these practice props have a matching one-hand pose. */
export function supportsArenaFlashlight(model: string | null | undefined) {
  return model === "pistol" || model === "stun-gun";
}

export async function createArenaCrew(
  scene: Scene,
  appearance: CharacterPreviewAppearance,
  { mannequin = false }: { mannequin?: boolean } = {},
) {
  const parent = new TransformNode("arena placement", scene);
  parent.setEnabled(false);
  const crew = await createVoxelCrewVisual(scene, parent, undefined, {
    shared: true,
    mannequin,
  }).catch((err: unknown) => {
    parent.dispose();
    throw err;
  });
  // Load one local display prop with the actor so leaving during loading
  // follows the same lifetime as the rest of the training scene.
  const left = !mannequin && crew.joints.get("prop.L");
  const flashlight = left
    ? await createVoxelItemVisual(scene, left, "flashlight", {
        study: true,
        // The authored cylinder runs along +Y. Turn its lens away from the belt.
        localRotation: Quaternion.RotationYawPitchRoll(0, -0.5, 0.63),
      }).catch((error: unknown) => {
        console.warn("Training flashlight unavailable", error);
        return undefined;
      })
    : undefined;
  flashlight?.root.scaling.setAll(0.68);
  flashlight?.root.setEnabled(false);
  let combat = false,
    disposed = false;
  let shotSequence = 0;
  const advance = createArenaMotion();
  const outfit = createVoxelCrewOutfit(scene, crew);
  const held = mannequin
    ? undefined
    : createVoxelHeldItem(scene, crew, {
        resting: () => !combat,
      });
  const hand =
    held &&
    createWeaponInHand(scene, {
      joints: crew.joints,
      visual: () => held.visual,
    });
  function setAppearance(next: CharacterPreviewAppearance) {
    if (disposed) return;
    const { equipmentItem, equipmentAsset: _retired, ...look } = next;
    crew.customize(look);
    outfit.apply(look);
    held?.set(equipmentItem ?? null);
    if (!supportsArenaFlashlight(equipmentItem))
      flashlight?.root.setEnabled(false);
  }
  setAppearance(appearance);
  parent.setEnabled(true);
  return {
    setAppearance,
    /** Out of sight, for example behind a shut door. */
    show(on: boolean) {
      if (!disposed && parent.isEnabled(false) !== on) parent.setEnabled(on);
    },
    muzzle(id: string) {
      if (!disposed && combat && held?.itemId === id) return held.muzzle();
      return undefined;
    },
    fire() {
      shotSequence++;
      held?.playItem("fire");
      return held?.muzzle()?.position;
    },
    /** Recoil and weapon light for a shot that was just shown. */
    recoil: (feel: WeaponFeel) => hand?.fire(feel),
    /** Casing or vent exit of the weapon in hand. */
    eject: () => hand?.eject(),
    reload: () => held?.reload() ?? false,
    setEmpty: (empty: boolean) => held?.setEmpty(empty),
    update(frame: ArenaFrame) {
      if (disposed) return;
      crew.root.position.set(frame.x, frame.y, frame.z);
      if (mannequin) {
        crew.root.rotation.y = frame.yaw;
        return;
      }
      combat = frame.combat;
      const { facing, motion } = advance(frame);
      crew.root.rotation.y = facing;
      const secondaryHandOccupied =
        !!flashlight &&
        combat &&
        !!frame.secondaryHandOccupied &&
        supportsArenaFlashlight(held?.itemId);
      flashlight?.root.setEnabled(secondaryHandOccupied);
      crew.update({ ...motion, shotSequence, secondaryHandOccupied });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      flashlight?.dispose();
      hand?.dispose();
      held?.dispose();
      outfit.dispose();
      crew.dispose();
      parent.dispose();
    },
  };
}
