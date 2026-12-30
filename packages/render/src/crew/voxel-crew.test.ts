import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { VoxelCrewAction } from "@sidereal/content/crew-voxel-bundle";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { createVoxelCrewVisual, registerCrewCameraWatch } from "./voxel-crew";
import { solveTwoBone } from "./voxel-ik";
import {
  selectVoxelCrewLayers,
  voxelCrewSpeedRatio,
  voxelCrewWeapon,
} from "./voxel-crew-clips";

const asset = (file: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../assets/runtime/crew/${CREW_STUDY.revision}/${file}`,
        import.meta.url,
      ),
    ),
  );

const load = async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship-frame", scene),
    asset("crew-body.glb"),
    { faceAtlas: false, studyAnimation: asset("anim/crew-anims.glb") },
  );
  return { engine, scene, crew };
};

describe("voxel crew clip mapping", () => {
  it("maps gameplay states onto full-body or layered clips", () => {
    expect(
      selectVoxelCrewLayers({ moving: false, seated: false }, "none"),
    ).toMatchObject({ full: "idle" });
    expect(
      selectVoxelCrewLayers({ moving: true, seated: false }, "none"),
    ).toMatchObject({ full: "walk" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, sprinting: true },
        "none",
      ),
    ).toMatchObject({ full: "run" });
    expect(
      selectVoxelCrewLayers({ moving: false, seated: true }, "rifle"),
    ).toMatchObject({ full: "sit_idle" });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, combat: true },
        "rifle",
      ),
    ).toMatchObject({ full: "aim_rifle" });
    expect(
      selectVoxelCrewLayers({ moving: false, seated: false }, "rifle"),
    ).toMatchObject({ full: "idle_armed" });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, combat: true },
        "pistol",
      ),
    ).toMatchObject({ full: "aim_pistol" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, combat: true },
        "rifle",
      ),
    ).toMatchObject({
      lower: "walk",
      upper: "aim_rifle",
    });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, sprinting: true, combat: true },
        "rifle",
      ),
    ).toMatchObject({
      lower: "run",
      upper: "idle_armed",
    });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, dead: true },
        "rifle",
      ),
    ).toMatchObject({ full: "death" });
    expect(
      selectVoxelCrewLayers(
        { moving: true, seated: false, carrying: true },
        "rifle",
      ),
    ).toMatchObject({ full: "carry_walk" });
  });

  it("scales in-place locomotion toward gameplay speed within readable bounds", () => {
    const walk = voxelCrewSpeedRatio("walk", { moving: true, seated: false });
    const run = voxelCrewSpeedRatio("run", { moving: true, seated: false });
    expect(walk).toBeCloseTo(4.8 / 1.791);
    expect(run).toBeCloseTo(6.72 / 6.124);
    expect(voxelCrewSpeedRatio("idle", { moving: false, seated: false })).toBe(
      1,
    );
  });
});

describe("voxel crew runtime", () => {
  it("item sockets hold a -Z-forward item (glTF, CHAR-WEAPONS frame) pointing where the character faces", async () => {
    const { engine, scene, crew } = await load();
    const item = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(
        readFileSync(
          new URL(
            "../../../../assets/runtime/crew/study-v2-r003/items/compact_carbine.glb",
            import.meta.url,
          ),
        ),
      ),
      scene,
      undefined,
      ".glb",
    );
    item.addAllToScene();
    for (const root of item.rootNodes) root.parent = crew.itemSockets.R;
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    const gltfRoot = item.rootNodes[0].getChildren()[0] as TransformNode;
    const forward = Vector3.TransformNormal(
      new Vector3(0, 0, -1),
      gltfRoot.getWorldMatrix(),
    ).normalize();
    const up = Vector3.TransformNormal(
      new Vector3(0, 1, 0),
      gltfRoot.getWorldMatrix(),
    ).normalize();
    const face = crew.socketNodes["socket.face"].getAbsolutePosition();
    const back = crew.socketNodes["socket.back"].getAbsolutePosition();
    const bodyForward = face.subtract(back);
    bodyForward.y = 0;
    bodyForward.normalize();
    expect(Vector3.Dot(forward, bodyForward)).toBeGreaterThan(0.99);
    expect(up.y).toBeGreaterThan(0.99);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("armed classes retain real crouched legs and preserve carry/hover states", async () => {
    const { engine, scene, crew } = await load();
    crew.setArmedClass("rifle");
    new FreeCamera("review", new Vector3(0, 1, -4), scene);
    engine.getDeltaTime = () => 16;
    scene.useConstantAnimationDeltaTime = true;
    for (let i = 0; i < 30; i++) scene.render();
    const standing = crew.joints.get("pelvis")!.getAbsolutePosition().y;
    crew.update({ moving: false, seated: false, crouching: true });
    expect(crew.layers).toMatchObject({
      lower: "crouch_idle",
      upper: "rifle.idle_armed",
    });
    for (let i = 0; i < 30; i++) scene.render();
    expect(crew.joints.get("pelvis")!.getAbsolutePosition().y).toBeLessThan(
      standing - 0.1,
    );
    crew.update({
      moving: false,
      seated: false,
      crouching: true,
      combat: true,
    });
    expect(crew.layers).toMatchObject({
      lower: "crouch_idle",
      upper: "rifle.aim",
    });
    crew.update({ moving: true, seated: false, crouching: true });
    expect(crew.layers).toMatchObject({
      lower: "crouch_walk",
      upper: "rifle.walk_armed",
    });
    crew.update({ moving: true, seated: false, carrying: true });
    expect(crew.layers).toMatchObject({ full: "carry_walk" });
    crew.update({ moving: false, seated: false, hovering: true });
    expect(crew.layers).toMatchObject({ full: "jetpack_hover" });
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("plays stationary full-body reload over layered armed idle", async () => {
    const { engine, scene, crew } = await load();
    crew.setArmedClass("rifle");
    expect(crew.layers).toMatchObject({
      lower: "idle",
      upper: "rifle.idle_armed",
    });
    crew.play("rifle.reload" as VoxelCrewAction);
    expect(crew.activeClips).toEqual(["rifle.reload"]);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("layers a rifle aim over walking and plays one shoot action per accepted shot", async () => {
    const { engine, scene, crew } = await load();
    crew.customize({ weapon: "rifle" });
    crew.update({
      moving: true,
      seated: false,
      combat: true,
      shotSequence: 0n,
    });
    expect(crew.layers).toMatchObject({ lower: "walk", upper: "aim_rifle" });
    const playing = () => crew.activeClips;
    expect(playing()).toEqual(["aim_rifle:upper", "walk:lower"]);
    crew.update({
      moving: true,
      seated: false,
      combat: true,
      shotSequence: 1n,
    });
    expect(playing()).toContain("shoot_rifle:upper");
    crew.update({ moving: false, seated: true });
    expect(playing()).toContain("sit_idle");
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("seeks a late medkit to the sampled frame and retains phase while walking", async () => {
    const { engine, scene, crew } = await load();
    crew.update({ moving: false, seated: false });
    crew.play("use_medkit_plate", 0.5, 1.5);
    expect(crew.acting?.seconds).toBeCloseTo(1.5);
    crew.update({ moving: true, seated: false });
    expect(crew.acting?.seconds).toBeCloseTo(1.5);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("blinks, talks and shows a feeling until it is told to stop", async () => {
    const { engine, scene, crew } = await load();
    const face = crew.face;
    const drawn: unknown[] = [];
    face.setComposer(
      scene.materials.find((m) => m.name === "crew.face") as PBRMaterial,
      (state) => {
        drawn.push({ ...state });
        return new Uint8Array(4 * 256);
      },
    );
    face.setExpression("surprised");
    expect(face.state.expression).toBe("surprised");
    face.setExpression(null);
    expect(face.state.expression).not.toBe("surprised");
    face.setViseme("O");
    expect(face.state.viseme).toBe("O");
    face.blink();
    expect(face.state.blinkEyes).toBe("half");
    face.tick(1 / 24);
    expect(face.state.blinkEyes).toBe("closed");
    face.tick(2 / 24);
    expect(face.state.blinkEyes).toBe(null);
    const before = drawn.length;
    face.tick(7); // it blinks by itself within 2 to 6 s
    expect(drawn.length).toBeGreaterThan(before);
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });
});

it("uses relaxed idle and walk clips when a rifle rides the backpack", () => {
  for (const moving of [false, true]) {
    const m = { moving, seated: false, weaponPose: "none" as const };
    expect(selectVoxelCrewLayers(m, voxelCrewWeapon(m, "rifle"))).toMatchObject(
      { full: moving ? "walk" : "idle" },
    );
  }
});

describe("crew off-camera culling and zero-alloc IK", () => {
  it("pauses off-frustum cullable crew, wakes on entry, and stays active for remote screen watchers", async () => {
    const { engine, scene, crew } = await load();
    const camera = new FreeCamera("cam", new Vector3(0, 3, -10), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    crew.setCullable(true);
    // In front of camera: active and posing
    crew.root.position.set(0, 0, 0);
    scene.render();
    expect(crew.posePaused).toBe(false);
    // Far behind camera: paused
    crew.root.position.set(0, 0, -40);
    scene.render();
    expect(crew.posePaused).toBe(true);
    // Watched by a remote security camera: wakes immediately
    let watched = true;
    const stopWatch = registerCrewCameraWatch(scene, () => watched);
    scene.render();
    expect(crew.posePaused).toBe(false);
    // Remote camera turns away: pauses again
    watched = false;
    scene.render();
    expect(crew.posePaused).toBe(true);
    // Enters main camera view: wakes synchronously on the same frame
    crew.root.position.set(0, 0, 0);
    scene.render();
    expect(crew.posePaused).toBe(false);
    stopWatch();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("wakes on the very first frame of a 180-degree ArcRotateCamera or FreeCamera.cameraRotation turn and finishes off-camera one-shots", async () => {
    const { engine, scene, crew } = await load();
    engine.getDeltaTime = () => 16;
    // 1) ArcRotateCamera quick 180-degree alpha flip
    const arc = new ArcRotateCamera(
      "arc",
      0,
      Math.PI / 2,
      10,
      Vector3.Zero(),
      scene,
    );
    scene.activeCamera = arc;
    crew.setCullable(true);
    crew.root.position.set(25, 0, 0); // behind arc camera at (+10, 0, 0) looking at (0, 0, 0)
    scene.render();
    expect(crew.posePaused).toBe(true);
    // Start a one-shot while culled and advance enough time for it to finish off-camera
    crew.play("wave", 0.08);
    expect(crew.acting).toBeDefined();
    for (let i = 0; i < 8; i++) scene.render();
    expect(crew.acting).toBeUndefined();
    // Flip camera 180 degrees to face +X where the crew stands: must wake on THIS exact frame
    arc.alpha = Math.PI;
    scene.render();
    expect(crew.posePaused).toBe(false);

    // 2) FreeCamera rotation via cameraRotation (applied inside camera.update(), after onBeforeAnimations)
    const free = new FreeCamera("free", new Vector3(0, 1.5, 0), scene);
    free.rotation.set(0, 0, 0); // looking +Z
    scene.activeCamera = free;
    crew.root.position.set(0, 0, -20); // behind free camera
    scene.render();
    expect(crew.posePaused).toBe(true);
    // Rotate 180 degrees via cameraRotation so camera.update() turns toward -Z during scene.render()
    free.inertia = 0;
    free.cameraRotation.y = Math.PI;
    scene.render();
    expect(crew.posePaused).toBe(false);

    crew.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("solveTwoBone skips effector-error walk when computeError is false while writing identical joint rotations", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const makeRig = () => {
      const root = new TransformNode("root", scene);
      const upper = new TransformNode("upper", scene);
      upper.parent = root;
      upper.position.set(0, 1.2, 0);
      const lower = new TransformNode("lower", scene);
      lower.parent = upper;
      lower.position.set(0, -0.35, 0);
      const end = new TransformNode("end", scene);
      end.parent = lower;
      end.position.set(0, -0.35, 0);
      const effector = new TransformNode("eff", scene);
      effector.parent = end;
      effector.position.set(0, -0.08, 0.02);
      return { root, upper, lower, end, effector };
    };
    const target = Matrix.Compose(
      Vector3.One(),
      Quaternion.RotationYawPitchRoll(0.4, -0.25, 0.1),
      new Vector3(0.25, 0.95, 0.3),
    );
    const a = makeRig();
    const b = makeRig();
    const errA = solveTwoBone(a, target, true, undefined, true);
    const errB = solveTwoBone(b, target, true, undefined, false);
    expect(errA).toBeLessThan(1e-3);
    expect(errB).toBe(0);
    for (const joint of ["upper", "lower", "end"] as const) {
      const qa = a[joint].rotationQuaternion!;
      const qb = b[joint].rotationQuaternion!;
      expect(qb.x).toBeCloseTo(qa.x, 6);
      expect(qb.y).toBeCloseTo(qa.y, 6);
      expect(qb.z).toBeCloseTo(qa.z, 6);
      expect(qb.w).toBeCloseTo(qa.w, 6);
    }
    scene.dispose();
    engine.dispose();
  });
});
