import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import * as outfits from "./crew/voxel-crew-outfit";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import {
  createArenaCrew,
  createArenaMotion,
  type ArenaFrame,
} from "./crew-arena";
const idle: ArenaFrame = {
  x: 2,
  y: 1,
  z: -2,
  dt: 1 / 60,
  time: 0,
  speed: 0,
  yaw: 0,
  travelYaw: 0,
  sprinting: false,
  crouching: false,
  combat: true,
  holdPose: "aim",
};

it("keeps the same local stance around a full turn and offsets the aim plane by ramp height", () => {
  const advance = createArenaMotion();
  for (let i = 0; i <= 120; i++) {
    const angle = (i * Math.PI) / 60;
    const result = advance({
      ...idle,
      yaw: Math.atan2(Math.sin(angle), Math.cos(angle)),
    });
    expect(Math.abs(result.facing - angle)).toBeLessThan(0.11);
    expect(result.motion).toMatchObject({
      moving: false,
      combat: true,
      holdPose: "aim",
      seated: false,
    });
    expect(result.motion.aimPoint?.y).toBeCloseTo(2.08);
  }
});
it("resolves opposite right/left strafes independently of the facing and stops at an obstacle", () => {
  const advance = createArenaMotion();
  for (const sign of [-1, 1]) {
    const walk = advance({
      ...idle,
      travelYaw: (sign * Math.PI) / 2,
      speed: WALK_SPEED_MPS,
    });
    expect(walk.motion.travelYaw).toBeCloseTo((-sign * Math.PI) / 2);
  }
  for (let i = 0; i < 10; i++) advance(idle);
  const rest = advance({ ...idle, combat: false });
  expect(rest.motion.moving).toBe(false);
  expect(rest.motion.aimPoint).toBeUndefined();
});

function practiceScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -5), scene);
  scene.useConstantAnimationDeltaTime = true;
  scene.useRightHandedSystem = true;
  engine.getDeltaTime = () => 100;
  // Keep Babylon, the shared body cache and the asynchronous outfit loader real.
  const bytes = (url: string) =>
    new Uint8Array(
      readFileSync(
        new URL(
          url.replace("/assets/", "../../../assets/runtime/"),
          import.meta.url,
        ),
      ),
    );
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...args) =>
      load(root, typeof file === "string" ? bytes(file) : file, ...args),
  );
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
  const fitted = vi.spyOn(outfits, "createVoxelCrewOutfit");
  return {
    scene,
    fitted,
    close() {
      scene.dispose();
      engine.dispose();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

it("keeps a mannequin still through an outfit swap while the shared player rig animates", async () => {
  const { scene, fitted, close } = practiceScene();
  try {
    const suit = {
      hairStyle: "none" as const,
      equippedComponents: { uniform: "wardrobe-study-clothing-captain" },
    };
    const stand = await createArenaCrew(scene, suit, { mannequin: true });
    expect(
      scene.getTransformNodeByName("crew-item-placement:flashlight"),
    ).toBeNull();
    const player = await createArenaCrew(scene, suit);
    const [[, display], [, actor]] = fitted.mock.calls;
    const settle = () =>
      vi.waitFor(() => {
        for (const result of fitted.mock.results)
          expect(result.value.pending).toBe(0);
      });
    await settle();
    const placement = { ...idle, combat: false, yaw: Math.PI, dt: 0 };
    stand.update(placement);
    player.update({ ...idle, combat: false });
    scene.render();
    const pose = (rig: typeof display) =>
      [...rig.joints.values()].flatMap((joint) =>
        Array.from(joint.computeWorldMatrix(true).m),
      );
    const fixed = pose(display);
    const initial = pose(actor);
    expect(fixed.length).toBeGreaterThan(0);
    expect(display.face.ready).toBe(true);
    const uploads = display.face.uploads;
    for (let i = 0; i < 70; i++) {
      player.update({ ...idle, combat: false, speed: WALK_SPEED_MPS });
      scene.render();
    }
    expect(pose(display)).toEqual(fixed);
    expect(display.face.uploads).toBe(uploads);
    const walking = pose(actor);
    expect(walking).not.toEqual(initial);
    stand.setAppearance({
      ...suit,
      equippedComponents: { chest: "wardrobe-study-eva-pilot-chest" },
    });
    stand.update(placement);
    await settle();
    expect(fitted.mock.results[0].value.armour.chest).toBe("uniform.pilot");
    for (let i = 0; i < 12; i++) scene.render();
    expect(pose(display)).toEqual(fixed);
    expect(display.activeClips).toEqual([]);
    expect(pose(actor)).not.toEqual(walking);
    stand.dispose();
    player.dispose();
  } finally {
    close();
  }
});

it("shows one training flashlight only with a compatible active primary and releases both models", async () => {
  const { scene, fitted, close } = practiceScene();
  try {
    const player = await createArenaCrew(scene, { equipmentItem: "pistol" });
    const actor = fitted.mock.calls[0][1];
    const lamp = scene.getTransformNodeByName(
      "crew-item-placement:flashlight",
    )!;
    expect(lamp.parent).toBe(actor.joints.get("prop.L"));
    expect(lamp.isEnabled()).toBe(false);
    const update = (secondaryHandOccupied: boolean, combat = true) => {
      player.update({
        ...idle,
        holdPose: "scoped",
        secondaryHandOccupied,
        combat,
      });
      scene.render();
    };
    for (const id of ["pistol", "rifle", "stun-gun"]) {
      player.setAppearance({ equipmentItem: id });
      await vi.waitFor(() =>
        expect(
          scene.getTransformNodeByName("crew-item-placement:" + id),
        ).toBeTruthy(),
      );
      for (let i = 0; i < 18; i++) update(true);
      if (id === "rifle") {
        expect(lamp.isEnabled()).toBe(false);
        expect(actor.activeClips).toEqual(["rifle.aim"]);
        expect(actor.supportActive).toBe(true);
        continue;
      }
      expect(
        lamp
          .getChildMeshes()
          .some((mesh) => mesh.isEnabled() && mesh.getTotalVertices() > 0),
      ).toBe(true);
      expect(actor.activeClips).toEqual(["pistol1h.aim"]);
      expect(actor.supportActive).toBe(false);
      const lens = lamp
        .getDescendants()
        .find((n) => n.name === "socket.light")!;
      for (let i = 0; i < 36; i++) {
        player.update({
          ...idle,
          holdPose: "scoped",
          secondaryHandOccupied: true,
          speed: WALK_SPEED_MPS,
          sprinting: i >= 18,
        });
        scene.render();
        const front = lens.computeWorldMatrix(true).getTranslation();
        const grip = lamp.computeWorldMatrix(true).getTranslation();
        expect(front.z).toBeLessThan(grip.z - 0.12);
        expect(
          Vector3.Distance(
            front,
            actor.joints.get("thigh.L")!.getAbsolutePosition(),
          ),
        ).toBeGreaterThan(0.3);
      }
      for (let i = 0; i < 18; i++) update(false);
      expect(lamp.isEnabled()).toBe(false);
      expect(actor.activeClips).toEqual(["pistol.aim"]);
      update(true, false);
      expect(lamp.isEnabled()).toBe(false);
      update(true);
      expect(lamp.isEnabled()).toBe(true);
    }
    player.dispose();
    expect(lamp.isDisposed()).toBe(true);
    expect(
      scene.transformNodes.some((node) =>
        node.name.startsWith("crew-item-placement:"),
      ),
    ).toBe(false);
  } finally {
    close();
  }
});
