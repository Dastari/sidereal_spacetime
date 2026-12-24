import { gunzipSync } from "node:zlib";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { flightlineUrl } from "../crew/crew-flightline";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { createVoxelCrewVisual } from "../crew/voxel-crew";

import { describe, expect, it } from "vitest";
import {
  selectVoxelCrewLayers,
  voxelCrewBlendDuration,
  voxelCrewEvaClip,
  type VoxelCrewEva,
} from "../crew/voxel-crew-clips";
import {
  VOXEL_CREW_CLIP_FALLBACK,
  VOXEL_CREW_EVA_ACTIONS,
  VOXEL_CREW_LOOPING,
} from "@sidereal/content/crew-voxel-bundle";
import {
  EVA_ZEROG_HIP_LIFT_M,
  evaHipLiftCorrection,
  evaNeedsPronePitch,
  evaJetLevel,
  createEvaBodyPresentation,
  evaTransition,
} from "./eva-body";

const free = (over: Partial<VoxelCrewEva> = {}): VoxelCrewEva => ({
  phase: "free",
  forward: 0,
  strafe: 0,
  turn: 0,
  walking: false,
  cycling: false,
  ...over,
});

describe("EVA animation states (owner names)", () => {
  it("selects ZeroG and Maglock clips from the accepted state", () => {
    expect(voxelCrewEvaClip(free())).toBe("ZeroG_Prone");
    expect(voxelCrewEvaClip(free({ forward: 1 }))).toBe("ZeroG_Flight");
    expect(voxelCrewEvaClip(free({ strafe: -1 }))).toBe(
      "ZeroG_Locomotion_Prone",
    );
    expect(voxelCrewEvaClip(free({ forward: -1 }))).toBe(
      "ZeroG_Locomotion_Prone",
    );
    expect(voxelCrewEvaClip(free({ turn: 1 }))).toBe("ZeroG_Swim");
    expect(voxelCrewEvaClip(free({ phase: "maglocked" }))).toBe("Maglock_Idle");
    expect(voxelCrewEvaClip(free({ phase: "maglocked", walking: true }))).toBe(
      "Maglock_Walk",
    );
    expect(voxelCrewEvaClip(free({ cycling: true, forward: 1 }))).toBe(
      "Maglock_Idle",
    );
  });

  it("plays EVA clips over everything but death, and blends them over 0.25 s", () => {
    const eva = free({ forward: 1 });
    expect(
      selectVoxelCrewLayers({ moving: false, seated: false, eva }, "rifle"),
    ).toMatchObject({ full: "ZeroG_Flight" });
    expect(
      selectVoxelCrewLayers(
        { moving: false, seated: false, eva, dead: true },
        "none",
      ),
    ).toMatchObject({ full: "death" });
    expect(voxelCrewBlendDuration("ZeroG_Prone", "ZeroG_Flight")).toBe(0.25);
  });

  it("names every contract clip, loops the loops and falls back to existing clips", () => {
    expect([...VOXEL_CREW_EVA_ACTIONS]).toEqual([
      "ZeroG_Prone",
      "ZeroG_Flight",
      "ZeroG_Swim",
      "ZeroG_Locomotion_Prone",
      "ZeroG_Enter",
      "ZeroG_Exit",
      "Maglock_Idle",
      "Maglock_Walk",
    ]);
    for (const loop of ["ZeroG_Prone", "ZeroG_Flight", "Maglock_Walk"] as const)
      expect(VOXEL_CREW_LOOPING.has(loop)).toBe(true);
    expect(VOXEL_CREW_LOOPING.has("ZeroG_Enter")).toBe(false);
    expect(VOXEL_CREW_CLIP_FALLBACK.ZeroG_Prone).toBe("idle");
    expect(VOXEL_CREW_CLIP_FALLBACK.ZeroG_Flight).toBe("jetpack_hover");
    expect(VOXEL_CREW_CLIP_FALLBACK.Maglock_Walk).toBe("walk");
  });
});

describe("EVA body presentation rules", () => {
  it("pitches the model prone only while the prone clip is missing", () => {
    expect(evaNeedsPronePitch(free(), () => false)).toBe(true);
    expect(evaNeedsPronePitch(free(), (c) => c === "ZeroG_Prone")).toBe(false);
    expect(evaNeedsPronePitch(free({ phase: "maglocked" }), () => false)).toBe(
      false,
    );
    expect(evaNeedsPronePitch(free({ cycling: true }), () => false)).toBe(
      false,
    );
    expect(evaNeedsPronePitch(undefined, () => false)).toBe(false);
  });

  it("lowers the body by the authored hip lift only while a prone clip plays", () => {
    expect(evaHipLiftCorrection(free(), () => true)).toBe(EVA_ZEROG_HIP_LIFT_M);
    expect(evaHipLiftCorrection(free(), () => false)).toBe(0);
    expect(evaHipLiftCorrection(free({ phase: "maglocked" }), () => true)).toBe(
      0,
    );
  });

  it("drives only opposing jets from the actual signed thrust and yaw", () => {
    const forward = free({ forward: 1 }),
      brake = free({ forward: -0.75 });
    expect(evaJetLevel(forward, "forward", 1)).toBe(1);
    expect(evaJetLevel(forward, "brake", -1)).toBe(0);
    expect(evaJetLevel(brake, "brake", 1)).toBe(0.75);
    expect(evaJetLevel(brake, "forward", 1)).toBe(0);
    expect(evaJetLevel(free({ strafe: 1 }), "fore-side", -1)).toBe(1);
    expect(evaJetLevel(free({ strafe: 1 }), "aft-side", 1)).toBe(0);
    const spin = free({ turn: 0.4 });
    expect(evaJetLevel(spin, "fore-side", 1)).toBe(0.4);
    expect(evaJetLevel(spin, "aft-side", -1)).toBe(0.4);
    expect(evaJetLevel(spin, "fore-side", -1)).toBe(0);
    expect(
      evaJetLevel(free({ phase: "maglocked", forward: 1 }), "forward", -1),
    ).toBe(0);
  });

  it("plays upright-to-prone and prone-to-upright transitions on phase changes", () => {
    expect(evaTransition(undefined, "free")).toBe("ZeroG_Enter");
    expect(evaTransition("maglocked", "free")).toBe("ZeroG_Enter");
    expect(evaTransition("free", "maglocked")).toBe("ZeroG_Exit");
    expect(evaTransition("free", undefined)).toBe("ZeroG_Exit");
    expect(evaTransition("free", "free")).toBeUndefined();
    expect(evaTransition(undefined, "maglocked")).toBeUndefined();
  });
});
const bytes = (file: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        "../../../../assets/runtime/crew/" +
          crewStudyUrl(file).split("/assets/crew/")[1],
        import.meta.url,
      ),
    ),
  );

it("keeps braking jets clear of the Flightline helmet without flipping during the blend", async () => {
  const engine = new NullEngine();
  engine.getDeltaTime = () => 16;
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.useConstantAnimationDeltaTime = true;
  scene.activeCamera = new FreeCamera("review", new Vector3(0, 1, -4), scene);
  const crew = await createVoxelCrewVisual(
    scene,
    new TransformNode("ship", scene),
    bytes(CREW_STUDY.body.file),
    { faceAtlas: false, studyAnimation: bytes(CREW_STUDY.animation.file) },
  );
  const gear = async (file: string) => {
    const packed = readFileSync(
      new URL(
        "../../../../assets/runtime/crew/" +
          flightlineUrl(file)!.split("/assets/crew/")[1],
        import.meta.url,
      ),
    );
    const part = await SceneLoader.LoadAssetContainerAsync(
      "",
      new Uint8Array(gunzipSync(packed)),
      scene,
      undefined,
      ".glb",
    );
    crew.attachPart(part);
    return part;
  };
  const helmet = await gear("parts/headwear/headwear.eva_helmet@all.glb");
  const outfit = await gear(
    CREW_STUDY.parts["back.eva_jetpack"].files.all.file,
  );
  const pack = createEvaBodyPresentation(scene, crew);
  const active = () => pack.meshes().filter((m) => m.isEnabled());
  const at = (joint: string) =>
    crew.joints.get(joint)!.computeWorldMatrix(true).getTranslation();
  try {
    crew.update({ eva: free(), moving: false, seated: false });
    for (let i = 0; i < 30; i++) scene.render();
    for (const forward of [1, -1, 0]) {
      const eva = free({ forward });
      crew.update({ eva, moving: false, seated: false });
      for (let i = 0; i < 30; i++) {
        pack.update(eva, 1 / 60);
        scene.render();
        expect(at("head").z).toBeLessThan(at("foot.R").z - 0.55);
        const jets = active();
        expect(jets).toHaveLength(forward === 0 ? 0 : 2);
        for (const jet of jets) {
          const matrix = jet.computeWorldMatrix(true);
          const axis = Vector3.TransformNormal(
            Vector3.Up(),
            matrix,
          ).normalize();
          expect(axis.z * forward).toBeGreaterThan(0.85);
          expect(axis.y).toBeGreaterThan(-0.12);
          if (forward >= 0 || i % 5 !== 0) continue;
          // The upper pair must be outboard of the actual animated helmet.
          const inv = matrix.clone().invert(),
            point = Vector3.Zero();
          let nearest = Infinity;
          for (const mesh of helmet.meshes) {
            const vertices = mesh.getPositionData(true);
            if (!vertices) continue;
            const relative = mesh.computeWorldMatrix(true).multiply(inv);
            for (let j = 0; j < vertices.length; j += 3) {
              Vector3.TransformCoordinatesFromFloatsToRef(
                vertices[j],
                vertices[j + 1],
                vertices[j + 2],
                relative,
                point,
              );
              if (point.y >= 0 && point.y <= 1)
                nearest = Math.min(nearest, Math.hypot(point.x, point.z));
            }
          }
          expect(nearest).toBeGreaterThan(0.71);
          expect(nearest).toBeLessThan(10);
        }
      }
    }
    pack.update(free({ forward: 1 }), 1 / 60, { dead: true });
    expect(active()).toHaveLength(0);
    pack.update(undefined, 1 / 60);
    expect(scene.getMeshByName("eva-reverse-ports")?.isEnabled()).toBe(false);
  } finally {
    pack.dispose();
    helmet.dispose();
    outfit.dispose();
    crew.dispose();
    scene.dispose();
    engine.dispose();
  }
});
