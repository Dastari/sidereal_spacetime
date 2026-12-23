import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CrewItemSocketName } from "@sidereal/content/crew-items";
import type {
  HandlingFeel,
  RecoilFeel,
  WeaponFeel,
} from "@sidereal/content/weapon-feel";
import type { FeelPose } from "./player";
import { createItemLight } from "./item-light";
import { createWeaponRecoil } from "./recoil";

/** The parts of a held item this needs. `VoxelHeldItem.visual` fits. */
export interface FeelItemVisual {
  root: TransformNode;
  supportTarget?: TransformNode | null;
  socketWorld?(name: CrewItemSocketName): FeelPose | undefined;
  getMuzzleWorld?(): FeelPose | undefined;
}

/**
 * One armed body: recoil on its joints and light on its weapon. This is the only place weapon feel
 * touches a character, and it reads the crew and the item without owning either.
 */
export function createWeaponInHand(
  scene: Scene,
  body: {
    joints?: ReadonlyMap<string, TransformNode>;
    visual: () => FeelItemVisual | undefined;
  },
) {
  const recoil = body.joints
    ? createWeaponRecoil(scene, {
        joints: body.joints,
        support: () => body.visual()?.supportTarget,
      })
    : undefined;
  const light = createItemLight(scene, () => body.visual()?.root);
  return {
    get disposed() {
      return !!recoil?.disposed;
    },
    /** One accepted shot. */
    fire(feel: WeaponFeel) {
      recoil?.kick(feel.recoil);
      light.shot(feel);
    },
    /** A push on the grip without a shot. */
    push(move: RecoilFeel) {
      recoil?.kick(move);
    },
    /** Empty trigger, drawing or putting away: never warms the barrel. */
    handle(feel: WeaponFeel, how: HandlingFeel) {
      recoil?.kick(how.recoil);
      if (feel.damage !== "ballistic")
        light.shot({
          ...feel,
          light: { ...feel.light, shot: how.light },
          heat: { ...feel.heat, perShot: 0 },
        });
    },
    /**
     * World pose of the casing or vent exit. Items without `socket.eject` use a point on the right
     * of the receiver, level with the bore.
     */
    eject(): FeelPose | undefined {
      const visual = body.visual();
      if (!visual || visual.root.isDisposed()) return undefined;
      const authored = visual.socketWorld?.("eject");
      if (authored) return authored;
      const muzzle = visual.getMuzzleWorld?.();
      if (!muzzle) return undefined;
      const world = visual.root.computeWorldMatrix(true);
      const right = Vector3.TransformNormal(Vector3.Right(), world);
      const scale = right.length();
      right.scaleInPlace(1 / scale);
      const grip = world.getTranslation();
      const reach = Vector3.Dot(
        grip.subtract(muzzle.position),
        muzzle.direction,
      );
      return {
        position: muzzle.position
          .add(muzzle.direction.scale(reach + 0.05 * scale))
          .addInPlace(right.scale(0.07 * scale)),
        direction: right
          .add(new Vector3(0, 0.55, 0))
          .subtractInPlace(muzzle.direction.scale(0.25))
          .normalize(),
      };
    },
    /** World pose of the heat vent, for the few weapons that have one. */
    vent(): FeelPose | undefined {
      const visual = body.visual();
      return visual && !visual.root.isDisposed()
        ? visual.socketWorld?.("vent")
        : undefined;
    },
    dispose() {
      recoil?.dispose();
      light.dispose();
    },
  };
}
export type WeaponInHand = ReturnType<typeof createWeaponInHand>;
