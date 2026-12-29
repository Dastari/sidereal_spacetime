import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { livingBody } from "./body";
import type { Act } from "./mind";

it("shows paired hand props together on WebGPU instead of holding the pen without the pad", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    prewarm = createWebGPUPipelinePrewarm(scene);
  Object.defineProperty(prewarm, "supported", { value: true });
  // Right hand (pen) is ready, left hand (pad) stays stalled until the 500 ms cap.
  prewarm.ensureMeshReady = (meshes) =>
    meshes.every((mesh) => mesh.parent?.name === "prop.R");
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const stage = new TransformNode("stage", scene),
    root = new TransformNode("crew-root", scene),
    model = new TransformNode("crew-model", scene),
    propR = new TransformNode("prop.R", scene),
    propL = new TransformNode("prop.L", scene),
    head = new TransformNode("head", scene);
  root.parent = stage;
  model.parent = root;
  propR.parent = root;
  propL.parent = root;
  head.parent = root;
  const finishes = {
    lit: new PBRMaterial("station-person:lit", scene),
    glow: new PBRMaterial("station-person:glow", scene),
  };
  const person = livingBody(
    scene,
    stage,
    {
      crew: {
        root,
        model,
        joints: new Map([
          ["prop.R", propR],
          ["prop.L", propL],
          ["head", head],
        ]),
        face: {
          setLook: () => {},
          setMouth: () => {},
          setExpression: () => {},
          setTalking: () => {},
        },
        setJobGuide: () => {},
        update: () => {},
        play: () => {},
      } as never,
      body: [],
      leave: () => {},
    },
    finishes,
  );
  const act = (job: Act["job"]): Act => ({
    ahead: 0,
    right: 0,
    yaw: 0,
    mood: "neutral",
    eyes: 0,
    job,
    jobS: 1,
  });
  const heldSides = () =>
    scene.meshes
      .filter((m) => m.name === "station-person:write" && m.isEnabled())
      .map((m) => m.parent?.name)
      .sort();
  try {
    // Advance hands into the writing pose (hands.part > 0.55 on both sides).
    person.step(1, act("write"), {});
    expect(heldSides()).toEqual([]);

    now = 100;
    person.step(0.1, act("write"), {});
    expect(heldSides()).toEqual([]);

    now = 499;
    person.step(0.1, act("write"), {});
    expect(heldSides()).toEqual([]);

    now = 500;
    person.step(0.1, act("write"), {});
    expect(heldSides()).toEqual(["prop.L", "prop.R"]);

    // Putting them away and taking them back shows the pair immediately.
    now = 600;
    person.step(1, act("rest"), {});
    expect(heldSides()).toEqual([]);

    now = 700;
    person.step(1, act("write"), {});
    expect(heldSides()).toEqual(["prop.L", "prop.R"]);
  } finally {
    clock.mockRestore();
    person.dispose();
    finishes.lit.dispose();
    finishes.glow.dispose();
    prewarm.dispose();
    engine.dispose();
  }
});
