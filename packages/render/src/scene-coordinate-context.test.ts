import { withSceneCoordinateContext } from "./scene-coordinate-context";
import { expect, it } from "vitest";
import {
  NullEngine,
  Scene,
  FreeCamera,
  Vector3,
  Matrix,
  Effect,
  UniformBuffer,
} from "@babylonjs/core";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";

it("preserves main-world matrix uploads after a nested portrait render", () => {
  const engine = new NullEngine({
    renderWidth: 100,
    renderHeight: 100,
    textureSize: 64,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
    useHighPrecisionMatrix: true,
  });
  const world = new Scene(engine, { useFloatingOrigin: true });
  const camera = new FreeCamera(
    "world",
    new Vector3(24701760, 180, -100),
    world,
  );
  camera.setTarget(new Vector3(24701760, -85, 0));
  const portrait = new Scene(engine);
  new FreeCamera("portrait", new Vector3(0, 1, -5), portrait);
  const uploaded: number[][] = [];
  const effect = Object.create(Effect.prototype) as Effect;
  Object.assign(effect, {
    _pipelineContext: {
      setMatrix: (_name: string, matrix: Matrix) =>
        uploaded.push(Array.from(matrix.asArray())),
    },
  });
  const position = Matrix.Translation(24701760, -85, 0);
  const observer = world.onBeforeRenderObservable.add(() => {
    withSceneCoordinateContext(portrait, () => portrait.render());
    effect.setMatrix("world", position);
  });
  try {
    world.render();
    expect(FloatingOriginCurrentScene.getScene()).toBe(world);
    expect(uploaded[0][12]).toBeCloseTo(0, 6);
    expect(uploaded[0][13]).toBeCloseTo(-265, 6);
    expect(uploaded[0][14]).toBeCloseTo(100, 6);
  } finally {
    world.onBeforeRenderObservable.remove(observer);
    portrait.dispose();
    world.dispose();
    engine.dispose();
  }
});

it("restores the caller after disposal of another engine's last scene and after errors", () => {
  const engine = new NullEngine();
  const world = new Scene(engine, { useFloatingOrigin: true });
  const camera = new FreeCamera("world", new Vector3(12, 100, -30), world);
  camera.getViewMatrix(true);
  const getter = () => world;
  FloatingOriginCurrentScene.getScene = getter;
  FloatingOriginCurrentScene.eyeAtCamera = false;
  try {
    expect(() =>
      withSceneCoordinateContext(undefined, () => {
        expect(FloatingOriginCurrentScene.getScene()).toBeUndefined();
        expect(FloatingOriginCurrentScene.eyeAtCamera).toBe(true);
        const portraitEngine = new NullEngine();
        const portrait = new Scene(portraitEngine);
        portrait.dispose();
        portraitEngine.dispose();
        throw new Error("portrait failed");
      }),
    ).toThrow("portrait failed");
    expect(FloatingOriginCurrentScene.getScene).toBe(getter);
    expect(FloatingOriginCurrentScene.eyeAtCamera).toBe(false);
    let uploaded: Matrix | undefined;
    const effect = Object.create(Effect.prototype) as Effect;
    Object.assign(effect, {
      _pipelineContext: {
        setMatrix: (_name: string, matrix: Matrix) => {
          uploaded = matrix.clone();
        },
      },
    });
    effect.setMatrix("world", Matrix.Translation(10, 0, 0));
    expect(uploaded!.getTranslation().asArray()).toEqual([-2, -100, 30]);
  } finally {
    FloatingOriginCurrentScene.eyeAtCamera = true;
    world.dispose();
    engine.dispose();
  }
});

it("keeps existing UniformBuffer._updateMatrixForUniformOverride working when another engine disposes its last scene (#532)", () => {
  const worldEngine = new NullEngine();
  const world = new Scene(worldEngine, { useFloatingOrigin: true });
  const camera = new FreeCamera("world", new Vector3(12, 100, -30), world);
  camera.getViewMatrix(true);
  const ubo = new UniformBuffer(worldEngine);
  const bufferData = new Float32Array(16);
  // On WebGL2/WebGPU (supportsUniformBuffers = true), UniformBuffer stores
  // `this.updateMatrix = this._updateMatrixForUniform` at construction time.
  ubo.updateMatrix = (
    UniformBuffer.prototype as unknown as {
      _updateMatrixForUniform: typeof ubo.updateMatrix;
    }
  )._updateMatrixForUniform;
  Object.assign(ubo, {
    _bufferData: bufferData,
    _uniformLocations: { world: 0 },
    _uniformSizes: { world: 16 },
    _uniformArraySizes: {},
  });

  const stageEngine = new NullEngine();
  const stage = new Scene(stageEngine);
  // Simulate transitioning from character select into world when no outer floating scene is bound yet.
  FloatingOriginCurrentScene.getScene = () => undefined;
  try {
    withSceneCoordinateContext(stage, () => {
      stage.dispose();
      stageEngine.dispose();
    });
    // Without restoring matrix overrides, Babylon's ResetMatrixFunctions() leaves
    // UniformBuffer.prototype._updateMatrixForUniformOverride undefined and throws here.
    expect(() =>
      ubo.updateMatrix("world", Matrix.Translation(10, 0, 0)),
    ).not.toThrow();
    expect([bufferData[12], bufferData[13], bufferData[14]]).toEqual([
      -2, -100, 30,
    ]);
    expect(FloatingOriginCurrentScene.getScene()).toBe(world);
  } finally {
    ubo.dispose();
    world.dispose();
    worldEngine.dispose();
  }
});

it("a world goes on drawing when the world before it ends without any guard", () => {
  const before = new NullEngine(),
    now = new NullEngine();
  const old = new Scene(before, { useFloatingOrigin: true }),
    world = new Scene(now, { useFloatingOrigin: true });
  const camera = new FreeCamera("world", new Vector3(12, 100, -30), world);
  camera.getViewMatrix(true);
  // What a buffer takes from its prototype when it is made, on a graphics card.
  const buffer = () => {
    const values = new Float32Array(16),
      ubo = new UniformBuffer(now);
    ubo.updateMatrix = (
      UniformBuffer.prototype as unknown as {
        _updateMatrixForUniform: typeof ubo.updateMatrix;
      }
    )._updateMatrixForUniform;
    Object.assign(ubo, {
      _bufferData: values,
      _uniformLocations: { world: 0 },
      _uniformSizes: { world: 16 },
      _uniformArraySizes: {},
    });
    return (x: number) => {
      ubo.updateMatrix("world", Matrix.Translation(x, 0, 0));
      return [values[12], values[13], values[14]];
    };
  };
  const made = buffer();
  old.dispose();
  before.dispose();
  const later = buffer();
  FloatingOriginCurrentScene.getScene = () => world;
  try {
    expect(made(10)).toEqual([-2, -100, 30]);
    // A buffer made after the end of the old world still takes the origin off.
    expect(later(11)).toEqual([-1, -100, 30]);
  } finally {
    world.dispose();
    now.dispose();
  }
  // Without any floating scene a matrix passes unchanged.
  FloatingOriginCurrentScene.getScene = () => undefined;
  expect(made(12)).toEqual([12, 0, 0]);
});
