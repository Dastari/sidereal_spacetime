import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { sceneBlockCode, shareWithScene } from "./scene-block";

/** A graphics card with blocks of numbers that notes what comes in. */
class Card extends NullEngine {
  readonly memory = new Map<DataBuffer, Float32Array>();
  sent: number[] = [];
  override get supportsUniformBuffers() {
    return true;
  }
  override createUniformBuffer(data: ArrayLike<number>) {
    const buffer = {} as DataBuffer;
    this.memory.set(buffer, Float32Array.from(data));
    return buffer;
  }
  override updateUniformBuffer(
    buffer: DataBuffer,
    data: Float32Array,
    offset = 0,
  ) {
    this.sent.push(data.byteLength);
    this.memory.get(buffer)!.set(data, offset / 4);
  }
  override bindUniformBuffer() {}
}

it("sends of the scene's block only what changed, and the card always has all of it (#2441)", () => {
  const card = new Card(),
    scene = new Scene(card),
    // Twelve lamps with 256 numbers each.
    shadows = new Float32Array(12 * 256).fill(4095);
  let step = 0,
    seconds = 0;
  shareWithScene(scene, {
    fields: [["time"], ["shadows", shadows.length / 4]],
    step: () => step,
    write(buffer) {
      buffer.updateFloat4("time", 0, 0, 0, seconds);
      buffer.updateUniformArray("shadows", shadows, shadows.length);
    },
  });
  const frame = () => {
    card.sent = [];
    step++;
    seconds++;
    scene.finalizeSceneUbo();
    const block = scene.getSceneUniformBuffer();
    expect(card.memory.get(block.getBuffer()!)).toEqual(
      Float32Array.from(block.getData()),
    );
    return card.sent.reduce((sum, bytes) => sum + bytes, 0);
  };
  frame();
  frame();
  // Only the clock goes on.
  expect(frame()).toBeLessThanOrEqual(16);
  shadows.fill(7.5, 3 * 256, 4 * 256);
  const one = frame();
  expect(one).toBeGreaterThanOrEqual(1024);
  expect(one).toBeLessThan(1024 + 64);
  // Another view, another place: everything of it is right too.
  scene.floatingOriginOffset.copyFrom(new Vector3(5, 0, 5));
  shadows.fill(1);
  frame();
  // Never whole: that would make some cards wait at the next part.
  expect(Math.max(...card.sent)).toBeLessThan(
    scene.getSceneUniformBuffer().getData().length * 4,
  );
  card.dispose();
});

it("sends a view once however many materials ask, and again when anything of it changed", () => {
  const card = new Card(),
    scene = new Scene(card),
    camera = new FreeCamera("eye", new Vector3(1, 2, 3), scene);
  let step = 0,
    writes = 0,
    tied = 0;
  shareWithScene(scene, {
    fields: [["time"]],
    step: () => step,
    write: (buffer) => {
      writes++;
      buffer.updateFloat4("time", step, 0, 0, 0);
    },
  });
  const shader = { bindUniformBuffer: () => tied++ } as unknown as Effect,
    ask = () => {
      const block = scene.getSceneUniformBuffer(),
        eye = vi.spyOn(scene, "bindEyePosition");
      block.bindToEffect(shader, "Scene");
      tied = 0;
      scene.finalizeSceneUbo();
      expect(tied).toBeGreaterThan(0);
      expect(card.memory.get(block.getBuffer()!)).toEqual(
        Float32Array.from(block.getData()),
      );
      const whole = eye.mock.calls.length > 0;
      eye.mockRestore();
      return whole;
    },
    look = () =>
      scene.setTransformMatrix(
        camera.getViewMatrix(true),
        camera.getProjectionMatrix(true),
      );
  look();
  expect(ask()).toBe(true);
  expect(ask()).toBe(false);
  look();
  expect(ask()).toBe(true);
  expect(ask()).toBe(false);
  // A value of ours in the middle of a view, one that Babylon writes there, and the next picture.
  step++;
  expect(ask()).toBe(true);
  expect(writes).toBe(2);
  scene
    .getSceneUniformBuffer()
    .updateMatrix("projection", Matrix.Translation(7, 8, 9));
  expect(ask()).toBe(true);
  expect(ask()).toBe(false);
  card.beginFrame();
  card.endFrame();
  expect(ask()).toBe(true);
  card.dispose();
});

it("sends a view again when its eye went on within the picture, also one that is moved in place", () => {
  const card = new Card(),
    view = (useFloatingOrigin: boolean) => {
      const scene = new Scene(card, { useFloatingOrigin }),
        camera = new FreeCamera("eye", new Vector3(10, 0, 0), scene),
        write = vi.fn(),
        whole = vi.spyOn(scene, "bindEyePosition");
      camera.computeWorldMatrix();
      shareWithScene(scene, { fields: [["time"]], step: () => 0, write });
      scene.setTransformMatrix(
        camera.getViewMatrix(),
        camera.getProjectionMatrix(),
      );
      const ask = () => {
        whole.mockClear();
        scene.finalizeSceneUbo();
        return whole.mock.calls.length > 0;
      };
      expect(ask()).toBe(true);
      expect(ask()).toBe(false);
      return { scene, write, ask };
    };
  // Everything in the block is measured from the eye.
  const { scene, write, ask } = view(true);
  scene.floatingOriginOffset.set(50, 0, 0);
  expect(ask()).toBe(true);
  expect(write.mock.lastCall![1].x).toBe(50);
  expect(ask()).toBe(false);
  // A mirror and a map look from places of their own.
  const other = view(false);
  for (const name of ["_forcedViewPosition", "_mirroredCameraPosition"]) {
    const place = new Vector3(1, 2, 3);
    Object.assign(other.scene, { [name]: place });
    expect(other.ask()).toBe(true);
    place.x++;
    expect(other.ask()).toBe(true);
    Object.assign(other.scene, { [name]: null });
  }
  card.dispose();
});

it("appends fields after viewport and conditional multiview data in both scene blocks", () => {
  const engine = new Card();
  const scene = new Scene(engine);
  shareWithScene(scene, { fields: [["lamp"]], step: () => 0, write() {} });
  const inject = (gpu: boolean, source: string) => {
    const [key, code] = Object.entries(sceneBlockCode(scene, gpu))[0]!;
    return source.replace(new RegExp(key.slice(1)), code);
  };
  const gl = "uniform Scene {mat4 inverseProjection;vec4 viewportInfo;";
  const wg =
    "struct Scene {taaJitter : vec2<f32>,\n#ifdef MULTIVIEW\npreviousViewProjectionR : mat4x4<f32>,\n#endif\n";
  expect(inject(false, gl + "};")).toBe(gl + "\nvec4 lamp;\n};");
  expect(inject(true, wg + "};")).toBe(wg + "\nlamp : vec4<f32>,};");
  engine.dispose();
});
