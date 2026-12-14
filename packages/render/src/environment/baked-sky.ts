import "@babylonjs/core/Engines/Extensions/engine.renderTargetCube";
import type { Scene } from "@babylonjs/core/scene";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { skyCubeFragment, skyFragment, skyVertex } from "./shaders";

export const BAKED_SKY_FACE_SIZE = 512;

export interface SkyVistaParams {
  key: string;
  tint: readonly [number, number, number];
  tint2: readonly [number, number, number];
  gasStrength: number;
  seed: number;
}

/** Quantizes vista blend weights to 2 decimals so smooth movement does not
 * rebake the static sky cubemap every frame. */
export function quantizeVistaKey(
  weights: readonly { id: string; weight: number }[],
): string {
  return weights.map((w) => `${w.id}:${w.weight.toFixed(2)}`).join("|");
}

/** Cube RTT baking requires a real GPU engine with cube render target support. */
export function supportsBakedSkyCube(scene: Scene): boolean {
  const engine = scene.getEngine();
  if (!engine.getRenderingCanvas()) return false;
  if (typeof engine.createRenderTargetCubeTexture !== "function") return false;
  const caps = engine.getCaps();
  return (caps.maxCubemapTextureSize ?? 0) >= BAKED_SKY_FACE_SIZE;
}

// Standard OpenGL / WebGL / WebGPU cubemap face basis (+X, -X, +Y, -Y, +Z, -Z)
// matching `textureCube(skyCube, normalize(vLocal))` with LookAtRH + PerspectiveFovRH.
const CUBE_FACES: readonly [Vector3, Vector3][] = [
  [new Vector3(1, 0, 0), new Vector3(0, -1, 0)],
  [new Vector3(-1, 0, 0), new Vector3(0, -1, 0)],
  [new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
  [new Vector3(0, -1, 0), new Vector3(0, 0, -1)],
  [new Vector3(0, 0, 1), new Vector3(0, -1, 0)],
  [new Vector3(0, 0, -1), new Vector3(0, -1, 0)],
];

/** Bakes the procedural + nebula `skyFragment` into a 512px cube RTT rendered
 * only when the quantized vista key changes or nebula textures finish loading.
 * Falls back cleanly to live `skyFragment` on NullEngine or unsupported GPUs. */
export function createBakedSky(
  scene: Scene,
  sky: Mesh,
  nebula: Texture,
  violet: Texture,
) {
  const sourceMat = new ShaderMaterial(
    "directional-galaxy-material",
    scene,
    { vertexSource: skyVertex, fragmentSource: skyFragment },
    {
      attributes: ["position"],
      uniforms: [
        "world",
        "viewProjection",
        "tint",
        "tint2",
        "gasStrength",
        "seed",
      ],
      samplers: ["nebula", "nebula2"],
      needAlphaBlending: false,
    },
  );
  sourceMat.disableDepthWrite = true;
  sourceMat.setTexture("nebula", nebula);
  sourceMat.setTexture("nebula2", violet);
  sourceMat.setVector3("tint", Vector3.Zero());
  sourceMat.setVector3("tint2", Vector3.Zero());
  sourceMat.setFloat("gasStrength", 0);
  sourceMat.setFloat("seed", 17);

  let cube: RenderTargetTexture | undefined;
  let bakeSphere: Mesh | undefined;
  let displayMat: ShaderMaterial | undefined;
  let faceUbos: UniformBuffer[] | undefined;
  let nebulaObserver: Observer<Texture> | null = null;
  let violetObserver: Observer<Texture> | null = null;
  let activeKey = "";
  let bakeRequests = 0;
  let disposed = false;

  const triggerBake = () => {
    if (disposed || !cube) return;
    bakeRequests++;
    cube.resetRefreshCounter();
  };

  if (supportsBakedSkyCube(scene)) {
    try {
      const engine = scene.getEngine();
      const target = new RenderTargetTexture(
        "baked-sky-cubemap",
        BAKED_SKY_FACE_SIZE,
        scene,
        false,
        true,
        Constants.TEXTURETYPE_UNSIGNED_BYTE,
        true,
        Texture.BILINEAR_SAMPLINGMODE,
        false,
      );
      target.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      target.clearColor = new Color4(0.005, 0.008, 0.028, 1);
      target.useCameraPostProcesses = false;

      const sphere = CreateSphere(
        "baked-sky-source",
        { diameter: 2, segments: 24, sideOrientation: Mesh.BACKSIDE },
        scene,
      );
      sphere.layerMask = 0;
      sphere.isPickable = false;
      sphere.alwaysSelectAsActiveMesh = true;
      sourceMat.backFaceCulling = false;
      sphere.material = sourceMat;
      target.renderList = [sphere];

      if (engine.supportsUniformBuffers) {
        faceUbos = Array.from({ length: 6 }, (_, i) =>
          scene.createSceneUniformBuffer(`baked-sky-ubo-${i}`, {
            forceMono: true,
          }),
        );
      }

      const origin = Vector3.Zero();
      const viewMatrix = Matrix.Identity();
      const projectionMatrix = Matrix.Identity();
      let previousUbo: UniformBuffer | undefined;

      target.onBeforeBindObservable.add(() => {
        if (faceUbos) previousUbo = scene.getSceneUniformBuffer();
      });
      target.onBeforeRenderObservable.add((faceIndex) => {
        if (faceUbos) {
          scene.setSceneUniformBuffer(faceUbos[faceIndex] ?? faceUbos[0]);
          scene.getSceneUniformBuffer().unbindEffect();
        }
        const [dir, up] = CUBE_FACES[faceIndex] ?? CUBE_FACES[0];
        Matrix.LookAtRHToRef(origin, dir, up, viewMatrix);
        const rev = engine.useReverseDepthBuffer;
        Matrix.PerspectiveFovRHToRef(
          Math.PI / 2,
          1,
          rev ? 10 : 0.1,
          rev ? 0.1 : 10,
          projectionMatrix,
          engine.isNDCHalfZRange,
        );
        scene.setTransformMatrix(viewMatrix, projectionMatrix);
        if (faceUbos) scene.finalizeSceneUbo();
        scene._forcedViewPosition = origin;
      });
      target.onAfterUnbindObservable.add(() => {
        scene._forcedViewPosition = null;
        if (faceUbos && previousUbo) scene.setSceneUniformBuffer(previousUbo);
        scene.updateTransformMatrix(true);
      });

      const sampled = new ShaderMaterial(
        "baked-sky-display-material",
        scene,
        { vertexSource: skyVertex, fragmentSource: skyCubeFragment },
        {
          attributes: ["position"],
          uniforms: ["world", "viewProjection"],
          samplers: ["skyCube"],
          needAlphaBlending: false,
        },
      );
      sampled.disableDepthWrite = true;
      sampled.setTexture("skyCube", target);

      scene.customRenderTargets.push(target);
      nebulaObserver = nebula.onLoadObservable.add(triggerBake);
      violetObserver = violet.onLoadObservable.add(triggerBake);

      cube = target;
      bakeSphere = sphere;
      displayMat = sampled;
      sky.material = sampled;
    } catch {
      cube?.dispose();
      bakeSphere?.dispose();
      displayMat?.dispose();
      if (faceUbos) for (const ubo of faceUbos) ubo.dispose();
      cube = undefined;
      bakeSphere = undefined;
      displayMat = undefined;
      faceUbos = undefined;
      sky.material = sourceMat;
    }
  } else {
    sky.material = sourceMat;
  }

  return {
    get baked() {
      return !!cube;
    },
    get cubeTexture() {
      return cube;
    },
    get bakeRequests() {
      return bakeRequests;
    },
    update(params: SkyVistaParams) {
      if (disposed || activeKey === params.key) return false;
      activeKey = params.key;
      sourceMat.setTexture("nebula", nebula);
      sourceMat.setTexture("nebula2", violet);
      sourceMat.setVector3("tint", Vector3.FromArray(params.tint));
      sourceMat.setVector3("tint2", Vector3.FromArray(params.tint2));
      sourceMat.setFloat("gasStrength", params.gasStrength);
      sourceMat.setFloat("seed", params.seed);
      triggerBake();
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (nebulaObserver) {
        nebula.onLoadObservable.remove(nebulaObserver);
        nebulaObserver = null;
      }
      if (violetObserver) {
        violet.onLoadObservable.remove(violetObserver);
        violetObserver = null;
      }
      if (cube) {
        const index = scene.customRenderTargets.indexOf(cube);
        if (index !== -1) scene.customRenderTargets.splice(index, 1);
        cube.dispose();
        cube = undefined;
      }
      bakeSphere?.dispose();
      bakeSphere = undefined;
      displayMat?.dispose();
      displayMat = undefined;
      if (faceUbos) {
        for (const ubo of faceUbos) ubo.dispose();
        faceUbos = undefined;
      }
      sourceMat.dispose();
    },
  };
}
