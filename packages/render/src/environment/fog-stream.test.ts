import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { ambienceLook, CLEAR_AMBIENCE } from "@sidereal/content/ambience";
import { expect, it, vi } from "vitest";
import { createAreaFog } from "./area-fog";
import { createAreaWisps } from "./area-wisps";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { createFogFlow, type FogFlow } from "./fog-flow";
import { createFogStream } from "./fog-stream";

it("lets go of a stream that is built anew, or the fog would wait for lost textures for ever", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("root", scene),
    camera = new FreeCamera("eye", new Vector3(0, 200, 0), scene),
    picture = () =>
      RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene),
    noise = picture(),
    moved = picture(),
    place = new Vector4(0, 0, 384, 0),
    fog = {
      ...CLEAR_AMBIENCE.fog,
      ...ambienceLook("dark-field")!.ambience.fog,
    },
    parts = {
      fog: createAreaFog(scene, root, noise),
      wisps: createAreaWisps(scene, root, noise),
      stream: createFogStream(scene, root, noise),
    },
    update = (there: boolean) => {
      const flow = there ? { body: moved, place, share: 1 } : undefined;
      parts.fog.update(1, camera, { fog, x: 0, y: 0, age: 0, flow });
      parts.wisps.update(1, camera, {
        ...{ fog, place, flow, light: 0, strike: [0, 0, 0] },
        rocks: [{ x: 60, z: 0, radius: 20 }],
      });
      parts.stream.update(
        flow ? 1 : 0,
        camera,
        { sheet: moved, paint() {}, place } as unknown as FogFlow,
        { fog, place },
      );
    },
    reads = () =>
      [...parts.fog.meshes, parts.wisps.mesh, parts.stream.mesh].map((mesh) =>
        mesh.material!.getActiveTextures().includes(moved),
      );
  camera.setTarget(Vector3.Zero());
  update(true);
  expect(reads()).toEqual([true, true, true, true]);
  update(false);
  expect(reads()).toEqual([false, false, false, false]);
  scene.dispose();
});

it("queues each flow program separately before the first cloud is drawn", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  Object.assign(engine.getCaps(), {
    textureHalfFloatRender: true,
    textureHalfFloatLinearFiltering: true,
  });
  const noise = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  const begun: string[] = [];
  const begin = vi
    .spyOn(EffectWrapper.prototype, "updateEffect")
    .mockImplementation(function (this: EffectWrapper) {
      begun.push(this.name);
      this.effect = {
        getEngine: () => engine,
        isReady: () => true,
        dispose: () => {},
      } as unknown as EffectWrapper["effect"];
      engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
    });
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  try {
    createFogFlow(scene, "low", noise)!.dispose();
    const flow = createFogFlow(scene, "low", noise)!;
    expect(begun).toHaveLength(0);
    for (; frame < 3; frame++) {
      expect(flow.ready()).toBe(false);
      expect(flow.ready()).toBe(frame === 2);
      expect(begun).toHaveLength(frame + 1);
    }
    expect(flow.ready()).toBe(true);
    expect(begun).toEqual(["fogFlowSpeed", "fogFlowBody", "fogFlowBlend"]);
    flow.dispose();
  } finally {
    begin.mockRestore();
    scene.dispose();
    engine.dispose();
  }
});
