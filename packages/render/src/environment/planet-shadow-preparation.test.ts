import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  InternalTexture,
  InternalTextureSource,
} from "@babylonjs/core/Materials/Textures/internalTexture";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { definesThatMatter } from "../shader-defines";
import { createWebGPUShaderHarness } from "../webgpu-shader-harness";
import {
  createPlanetShadowPreparation,
  PREPARATION_SHADOW_MAP_SIZE,
} from "./planet-shadow-preparation";

function makePcfCapableNullEngine(): NullEngine {
  const engine = new NullEngine();
  engine._features.supportDepthStencilTexture = true;
  engine._features.supportShadowSamplers = true;
  (
    engine as unknown as {
      _createDepthStencilTexture: (
        size: number | { width: number; height: number },
        options: {
          bilinearFiltering?: boolean;
          comparisonFunction?: number;
          generateStencil?: boolean;
          depthTextureFormat?: number;
          samples?: number;
          label?: string;
        },
      ) => InternalTexture;
    }
  )._createDepthStencilTexture = (size, options) => {
    const tex = new InternalTexture(engine, InternalTextureSource.DepthStencil);
    const width = typeof size === "number" ? size : size.width;
    const height = typeof size === "number" ? size : size.height;
    tex.width = width;
    tex.height = height;
    tex.baseWidth = width;
    tex.baseHeight = height;
    tex.label = options.label;
    tex._comparisonFunction = options.comparisonFunction ?? 0;
    tex.format =
      options.depthTextureFormat ?? (options.generateStencil ? 13 : 16);
    tex.samples = options.samples ?? 1;
    tex.generateMipMaps = false;
    return tex;
  };
  return engine;
}

function makeLiveShadowRig(scene: Scene, mapSize = 1024) {
  const hero = new DirectionalLight(
    "planet-hero-key",
    new Vector3(-0.6, -1, 0.45),
    scene,
  );
  hero.setEnabled(false);
  const shadows = new ShadowGenerator(mapSize, hero);
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadows.bias = 0.0005;
  shadows.transparencyShadow = true;
  shadows.enableSoftTransparentShadow = true;
  return { hero, shadows };
}

function compiledEffectKeys(engine: NullEngine): string[] {
  const compiled = (
    engine as unknown as { _compiledEffects?: Record<string, unknown> }
  )._compiledEffects;
  return compiled ? Object.keys(compiled).sort() : [];
}

function targetFormatSignature(rtt: RenderTargetTexture) {
  const rt = rtt.renderTarget as {
    texture?: {
      type?: number;
      format?: number;
      generateMipMaps?: boolean;
      samplingMode?: number;
    } | null;
    depthStencilTexture?: {
      type?: number;
      format?: number;
      _comparisonFunction?: number;
    } | null;
    samples?: number;
    isMulti?: boolean;
    _disableEngineYFlip?: boolean;
  } | null;
  return {
    colorType: rt?.texture?.type,
    colorFormat: rt?.texture?.format,
    generateMipMaps: rt?.texture?.generateMipMaps,
    samplingMode: rt?.texture?.samplingMode,
    depthType: rt?.depthStencilTexture?.type,
    depthFormat: rt?.depthStencilTexture?.format,
    depthCompare: rt?.depthStencilTexture?._comparisonFunction,
    samples: rt?.samples ?? 1,
    isMulti: !!rt?.isMulti,
    disableYFlip: !!rt?._disableEngineYFlip,
    noPrePassRenderer: rtt.noPrePassRenderer,
  };
}

describe("createPlanetShadowPreparation", () => {
  it("uses a 1x1 preparation-only shadow map while keeping the live 1024x1024 target and format signature identical", async () => {
    const engine = makePcfCapableNullEngine();
    const scene = new Scene(engine);
    const { hero, shadows } = makeLiveShadowRig(scene, 1024);
    const prep = createPlanetShadowPreparation(scene, {
      hero,
      shadows,
      yield: async () => {},
    });
    try {
      const hull = CreateBox("visible-hull", {}, scene);
      const hullDirty = vi.spyOn(hull, "_markSubMeshesAsLightDirty");

      const planet = CreateBox("planet-surface", {}, scene);
      const material = new PBRMaterial("planet-pbr", scene);
      planet.material = material;

      let observedPrepSize: { width: number; height: number } | undefined;
      let observedPrepDepthSize: { width: number; height: number } | undefined;
      let observedPrepSignature:
        ReturnType<typeof targetFormatSignature> | undefined;
      const origForce = material.forceCompilationAsync.bind(material);
      vi.spyOn(material, "forceCompilationAsync").mockImplementation(
        async (mesh, options) => {
          const found = scene.textures.find(
            (t): t is RenderTargetTexture =>
              t instanceof RenderTargetTexture &&
              t.name.includes("planet-preparation-key"),
          );
          if (found) {
            observedPrepSize = { ...found.getSize() };
            observedPrepSignature = targetFormatSignature(found);
            const ds = found.renderTarget?.depthStencilTexture;
            if (ds) {
              observedPrepDepthSize = { width: ds.width, height: ds.height };
            }
          }
          return origForce(mesh, options);
        },
      );

      await prep.prepare({
        mesh: planet,
        cast: true,
        variants: [{ lights: [hero], receiveShadows: true }],
      });

      expect(observedPrepSize).toEqual({
        width: PREPARATION_SHADOW_MAP_SIZE,
        height: PREPARATION_SHADOW_MAP_SIZE,
      });
      expect(observedPrepDepthSize).toEqual({
        width: PREPARATION_SHADOW_MAP_SIZE,
        height: PREPARATION_SHADOW_MAP_SIZE,
      });
      // Live shadow generator keeps its full 1024x1024 visible target and depth texture untouched.
      expect({ ...shadows.getShadowMap()!.getSize() }).toEqual({
        width: 1024,
        height: 1024,
      });
      expect({
        width: shadows.getShadowMap()!.renderTarget?.depthStencilTexture?.width,
        height:
          shadows.getShadowMap()!.renderTarget?.depthStencilTexture?.height,
      }).toEqual({ width: 1024, height: 1024 });
      // Target formats, sampling, depth-stencil and pipeline-key properties match identically.
      expect(observedPrepSignature).toEqual(
        targetFormatSignature(shadows.getShadowMap()!),
      );
      // Temporary preparation light & texture are fully disposed after prepare().
      expect(
        scene.textures.some((t) => t.name.includes("planet-preparation-key")),
      ).toBe(false);
      expect(
        scene.lights.some((l) => l.name.includes("planet-preparation-key")),
      ).toBe(false);
      expect(hullDirty).not.toHaveBeenCalled();
      expect([...hero.excludedMeshes]).toEqual([]);
      expect([...hero.includedOnlyMeshes]).toEqual([]);
      expect(prep.stats()).toEqual({ disposed: false, pending: 0, proxies: 0 });
    } finally {
      prep.dispose();
      shadows.dispose();
      hero.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("compiles bit-identical receiver and caster shader defines and hits the same engine effect cache as the live 1024x1024 generator", async () => {
    const engine = makePcfCapableNullEngine();
    const scene = new Scene(engine);
    const { hero, shadows } = makeLiveShadowRig(scene, 1024);
    const prep = createPlanetShadowPreparation(scene, {
      hero,
      shadows,
      yield: async () => {},
    });
    try {
      const planet = CreateBox("planet-surface", {}, scene);
      const material = new PBRMaterial("planet-pbr", scene);
      planet.material = material;

      const createdEffects: { name: string; key: string }[] = [];
      const origCreateEffect = engine.createEffect.bind(engine);
      vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
        const eff = origCreateEffect(...args);
        createdEffects.push({
          name: typeof args[0] === "string" ? args[0] : JSON.stringify(args[0]),
          key: eff.key,
        });
        return eff;
      });

      let prepReceiverDefines = "";
      const origForce = material.forceCompilationAsync.bind(material);
      vi.spyOn(material, "forceCompilationAsync").mockImplementation(
        async (mesh, options) => {
          const res = await origForce(mesh, options);
          material.isReadyForSubMesh(mesh as AbstractMesh, mesh.subMeshes[0]!);
          prepReceiverDefines = definesThatMatter(
            mesh.subMeshes[0]!.effect!.defines,
          );
          return res;
        },
      );

      await prep.prepare({
        mesh: planet,
        cast: true,
        variants: [{ lights: [hero], receiveShadows: true }],
      });

      const prepPbrKey = createdEffects.find((e) => e.name === "pbr")?.key;
      const prepCasterKey = createdEffects.find(
        (e) => e.name === "shadowMap",
      )?.key;
      const pbrEffectAfterPrep = (
        engine as unknown as { _compiledEffects?: Record<string, unknown> }
      )._compiledEffects?.[prepPbrKey!];
      expect(prepPbrKey).toBeDefined();
      expect(prepCasterKey).toBeDefined();
      expect(pbrEffectAfterPrep).toBeDefined();
      expect(prepReceiverDefines).toMatch(/\bSHADOW0\b/);
      expect(prepReceiverDefines).toMatch(/\bSHADOWPCF0\b/);
      expect(prepReceiverDefines).toMatch(/\bSHADOWLOWQUALITY0\b/);
      expect(prepCasterKey).toMatch(/\bSM_DEPTHTEXTURE 1\b/);

      // Now bind the real planet mesh to the live 1024x1024 hero shadow generator.
      createdEffects.length = 0;
      hero.includedOnlyMeshes = [planet];
      shadows.getShadowMap()!.renderList = [planet];
      planet.receiveShadows = true;
      hero.setEnabled(true);

      await material.forceCompilationAsync(planet);
      material.isReadyForSubMesh(planet, planet.subMeshes[0]!);
      const liveReceiverDefines = definesThatMatter(
        planet.subMeshes[0]!.effect!.defines,
      );
      expect(liveReceiverDefines).toBe(prepReceiverDefines);
      // Live 1024x1024 receiver hits the exact compiled Effect instance from 1x1 preparation.
      expect(planet.subMeshes[0]!.effect).toBe(pbrEffectAfterPrep);

      await shadows.forceCompilationAsync();
      expect(shadows.isReady(planet.subMeshes[0]!, false, false)).toBe(true);
      const liveCasterKey = createdEffects.find(
        (e) => e.name === "shadowMap",
      )?.key;
      // Live 1024x1024 caster shader key and defines are bit-identical to 1x1 preparation.
      expect(liveCasterKey).toBe(prepCasterKey);
      expect(compiledEffectKeys(engine)).toEqual(
        [prepPbrKey!, prepCasterKey!].sort(),
      );
    } finally {
      prep.dispose();
      shadows.dispose();
      hero.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("cleans up on AbortSignal cancellation, disposal, and adapts when live shadow filter changes", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const { hero, shadows } = makeLiveShadowRig(scene, 1024);
    let yieldStep = 0;
    const abort = new AbortController();
    const prep = createPlanetShadowPreparation(scene, {
      hero,
      shadows,
      yield: async () => {
        yieldStep++;
        if (yieldStep === 2) abort.abort();
      },
    });
    try {
      const planet = CreateBox("planet-cancel", {}, scene);
      const material = new PBRMaterial("planet-cancel-pbr", scene);
      planet.material = material;

      await expect(
        prep.prepare({
          mesh: planet,
          cast: true,
          signal: abort.signal,
          variants: [
            { lights: [hero], receiveShadows: false },
            { lights: [hero], receiveShadows: true },
          ],
        }),
      ).rejects.toThrow("Shadow preparation cancelled");

      expect(prep.stats()).toEqual({ disposed: false, pending: 0, proxies: 0 });
      expect(
        scene.textures.some((t) => t.name.includes("planet-preparation-key")),
      ).toBe(false);
      expect(
        scene.lights.some((l) => l.name.includes("planet-preparation-key")),
      ).toBe(false);

      // Changing live filter to blur-ESM respects blurScale >= 1 on the next prepare().
      shadows.useBlurExponentialShadowMap = true;
      shadows.blurScale = 2;
      let observedSize: { width: number; height: number } | undefined;
      const origForce = material.forceCompilationAsync.bind(material);
      vi.spyOn(material, "forceCompilationAsync").mockImplementation(
        async (mesh, options) => {
          const found = scene.textures.find(
            (t): t is RenderTargetTexture =>
              t instanceof RenderTargetTexture &&
              t.name.includes("planet-preparation-key") &&
              !t.name.endsWith("_shadowMap2"),
          );
          if (found) observedSize = { ...found.getSize() };
          return origForce(mesh, options);
        },
      );
      await prep.prepare({
        mesh: planet,
        cast: true,
        variants: [{ lights: [hero], receiveShadows: true }],
      });
      expect(observedSize).toEqual({ width: 2, height: 2 });
      expect(
        scene.textures.some((t) => t.name.includes("planet-preparation-key")),
      ).toBe(false);

      // Switching back to PCF (or changing hero light properties) returns to 1x1 without leaking.
      shadows.usePercentageCloserFiltering = true;
      hero.direction = new Vector3(0.4, -0.9, -0.2);
      hero.shadowEnabled = false;
      observedSize = undefined;
      await prep.prepare({
        mesh: planet,
        cast: false,
        variants: [{ lights: [hero], receiveShadows: true }],
      });
      expect(observedSize).toEqual({
        width: PREPARATION_SHADOW_MAP_SIZE,
        height: PREPARATION_SHADOW_MAP_SIZE,
      });

      // Disposing rejects subsequent requests without leaking resources.
      prep.dispose();
      await expect(
        prep.prepare({
          mesh: planet,
          cast: false,
          variants: [{ lights: [hero], receiveShadows: false }],
        }),
      ).rejects.toThrow("Shadow preparation cancelled");
      expect(prep.stats()).toEqual({ disposed: true, pending: 0, proxies: 0 });
    } finally {
      prep.dispose();
      shadows.dispose();
      hero.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("allocates 1x1 WebGPU textures with matching formats and identical WGSL effects on WebGPUEngine", async () => {
    const harness = await createWebGPUShaderHarness();
    const { engine } = harness;
    const textureHelper = (
      engine as unknown as {
        _textureHelper: {
          _device: {
            createTexture: (desc: GPUTextureDescriptor) => GPUTexture;
          };
        };
      }
    )._textureHelper;
    const createdTextures: Array<{
      width: number;
      height: number;
      format: GPUTextureFormat;
      sampleCount: number;
      label: string;
    }> = [];
    const rawDevice = textureHelper._device;
    textureHelper._device = new Proxy(rawDevice, {
      get(target, prop, receiver) {
        if (prop === "createTexture") {
          return (desc: GPUTextureDescriptor) => {
            const size = desc.size as
              { width: number; height?: number } | readonly number[];
            const width = Array.isArray(size)
              ? size[0]!
              : (size as { width: number }).width;
            const height = Array.isArray(size)
              ? (size[1] ?? 1)
              : ((size as { height?: number }).height ?? 1);
            createdTextures.push({
              width,
              height,
              format: desc.format,
              sampleCount: desc.sampleCount ?? 1,
              label: desc.label ?? "",
            });
            return target.createTexture(desc);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const scene = new Scene(engine);
    // Avoid network XHR for Babylon's default BRDF LUT in Node tests.
    scene.environmentBRDFTexture = new BaseTexture(scene);
    const isReadySpy = vi
      .spyOn(BaseTexture.prototype, "isReady")
      .mockReturnValue(true);
    const isReadyOrNotBlockingSpy = vi
      .spyOn(BaseTexture.prototype, "isReadyOrNotBlocking")
      .mockReturnValue(true);
    const { hero, shadows } = makeLiveShadowRig(scene, 1024);
    const liveShadowTextures = createdTextures.filter(
      (t) => t.width === 1024 && t.height === 1024,
    );
    expect(liveShadowTextures.length).toBeGreaterThanOrEqual(2);

    const prep = createPlanetShadowPreparation(scene, {
      hero,
      shadows,
      yield: async () => {},
    });
    try {
      const planet = CreateBox("planet-webgpu", {}, scene);
      const material = new PBRMaterial("planet-webgpu-pbr", scene);
      planet.material = material;

      const createdEffects: { name: string; key: string }[] = [];
      const origCreateEffect = engine.createEffect.bind(engine);
      vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
        const eff = origCreateEffect(...args);
        createdEffects.push({
          name: typeof args[0] === "string" ? args[0] : JSON.stringify(args[0]),
          key: eff.key,
        });
        return eff;
      });

      createdTextures.length = 0;
      await prep.prepare({
        mesh: planet,
        cast: true,
        variants: [{ lights: [hero], receiveShadows: true }],
      });

      // Zero full-size 1024x1024 textures allocated during preparation.
      expect(
        createdTextures.filter((t) => t.width >= 1024 || t.height >= 1024),
      ).toEqual([]);
      // 1x1 color + depth textures match the live 1024x1024 formats and sample counts.
      const prepShadowTextures = createdTextures.filter(
        (t) =>
          t.width === PREPARATION_SHADOW_MAP_SIZE &&
          t.height === PREPARATION_SHADOW_MAP_SIZE,
      );
      expect(
        prepShadowTextures.map((t) => `${t.format}@${t.sampleCount}`).sort(),
      ).toEqual(
        liveShadowTextures.map((t) => `${t.format}@${t.sampleCount}`).sort(),
      );

      const prepPbrKey = createdEffects.find((e) => e.name === "pbr")?.key;
      const prepCasterKey = createdEffects.find(
        (e) => e.name === "shadowMap",
      )?.key;
      const pbrEffectAfterPrep = (
        engine as unknown as { _compiledEffects?: Record<string, unknown> }
      )._compiledEffects?.[prepPbrKey!];
      expect(prepPbrKey).toBeDefined();
      expect(prepCasterKey).toBeDefined();
      expect(pbrEffectAfterPrep).toBeDefined();

      // Switch to live 1024x1024 generator: receiver hits cached WGSL Effect and caster key matches.
      createdEffects.length = 0;
      hero.includedOnlyMeshes = [planet];
      shadows.getShadowMap()!.renderList = [planet];
      planet.receiveShadows = true;
      hero.setEnabled(true);

      await material.forceCompilationAsync(planet);
      material.isReadyForSubMesh(planet, planet.subMeshes[0]!);
      expect(planet.subMeshes[0]!.effect).toBe(pbrEffectAfterPrep);

      await shadows.forceCompilationAsync();
      expect(shadows.isReady(planet.subMeshes[0]!, false, false)).toBe(true);
      expect(createdEffects.find((e) => e.name === "shadowMap")?.key).toBe(
        prepCasterKey,
      );
      expect(harness.failures).toEqual([]);
    } finally {
      isReadySpy.mockRestore();
      isReadyOrNotBlockingSpy.mockRestore();
      prep.dispose();
      shadows.dispose();
      hero.dispose();
      scene.dispose();
      harness.dispose();
    }
  });
});
