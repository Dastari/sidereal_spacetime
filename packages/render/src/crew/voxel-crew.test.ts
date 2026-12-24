import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { inflateSync } from "node:zlib";
import {
  VOXEL_CREW_ACTIONS,
  VOXEL_CREW_EXPRESSION_TRACKS,
  VOXEL_CREW_EXTRA_ACTIONS,
  VOXEL_CREW_LOOPING,
  VOXEL_CREW_NOMINAL_SPEED,
  VOXEL_CREW_REVISION,
  VOXEL_CREW_SOCKETS,
  type VoxelCrewAction,
} from "@sidereal/content/crew-voxel-bundle";
import { composeFace, type FaceAtlas } from "@sidereal/content/crew-voxel-face";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { createVoxelCrewVisual } from "./voxel-crew";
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
