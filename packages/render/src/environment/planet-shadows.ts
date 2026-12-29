import { deferPlanetLink } from "../view-calm";
import { qualityOf } from "../quality-presets";
import { planetShadowCoverage } from "./planet-shadow-coverage";
import { applyPlanetShadowDepthOffset } from "./planet-shadow-depth-offset";
import { createPlanetShadowPreparation } from "./planet-shadow-preparation";
import type { WebGPUPipelinePrewarmTag } from "../webgpu-pipeline-prewarm";
import { pbrLightOrder, protectPbrLight } from "../pbr-light-budget";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

/** One presentation-only sun/shadow allocation for the nearest hero globe. */
export function createPlanetShadows(scene: Scene, defer?: () => boolean) {
  const key = new DirectionalLight(
    "planet-hero-key",
    new Vector3(-0.6, -1, 0.45),
    scene,
  );
  // It stands in for the sun, so it has the place of the sun: no other shader.
  protectPbrLight(key, 0);
  key.setEnabled(false);
  key.autoUpdateExtends = false;
  key.autoCalcShadowZBounds = false;
  key.specular.setAll(0.3);
  key.radius = 0.25;
  // Keep the preparation adapter for the far material even with shadows off.
  // A single texel replaces both full-size targets in that case.
  const tier = qualityOf(scene).shadows;
  const shadows = new ShadowGenerator(
    tier === "all" ? 1024 : tier ? 256 * tier : 1,
    key,
  );
  const releaseDepthOffset = applyPlanetShadowDepthOffset(
    scene.getEngine(),
    shadows,
  );
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadows.bias = 0.0005;
  shadows.transparencyShadow = true;
  shadows.enableSoftTransparentShadow = true;
  let primary: DirectionalLight | undefined;
  let disposed = false;
  let lightEpoch = 0;
  let preparationTail: Promise<void> = Promise.resolve();
  let preparationYield: () => Promise<void> = async () => {};
  const preparation = createPlanetShadowPreparation(scene, {
    hero: key,
    shadows,
    yield: () => preparationYield(),
  });
  // Only the reviewed, rigid temperate banks opt in. Shadow depth is
  // camera-independent with this fixed directional frustum. Track actual
  // values because camera rebasing can touch unchanged matrix revisions.
  const depthState: number[] = [];
  let cursor = 0,
    changed = false;
  function sample(value: number) {
    if (depthState[cursor] !== value) changed = true;
    depthState[cursor++] = value;
  }
  function updateDepthCache(map: RenderTargetTexture, invalidate: boolean) {
    cursor = 0;
    changed = invalidate;
    sample(key.position.x);
    sample(key.position.y);
    sample(key.position.z);
    sample(key.direction.x);
    sample(key.direction.y);
    sample(key.direction.z);
    for (const mesh of castScratch) {
      if (
        mesh.metadata?.staticPlanetCaster !== true ||
        mesh.visibility !== 1 ||
        mesh.material?.alpha !== 1 ||
        mesh.material.needAlphaTestingForMesh(mesh) ||
        mesh.skeleton ||
        mesh.morphTargetManager ||
        mesh.hasThinInstances
      ) {
        depthState.length = 0;
        if (
          map.refreshRate !==
          RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME
        )
          map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME;
        return;
      }
      // The two coastal finishes use immutable alpha maps. Their soft
      // shadows dither in shadow-map texels, independent of the viewer.
      sample(mesh.material.uniqueId);
      sample(mesh.material.needAlphaBlendingForMesh(mesh) ? 1 : 0);
      const matrix = mesh.computeWorldMatrix().asArray();
      for (let i = 0; i < 16; i++) sample(matrix[i]);
    }
    depthState.length = cursor;
    // Let Babylon retry incomplete shaders, resized targets and context restores.
    if (map.refreshRate !== RenderTargetTexture.REFRESHRATE_RENDER_ONCE)
      map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    else if (changed) map.resetRefreshCounter();
  }
  let selected: TransformNode | undefined;
  let coverage = 0;
  let selectedRadius = 0;
  const selectedScale = Vector3.Zero();
  const scaledDirection = Vector3.Zero();
  const meshesScratch: AbstractMesh[] = [];
  const castScratch: AbstractMesh[] = [];
  let excluded: AbstractMesh[] = [];
  let addedExclusions: AbstractMesh[] = [];
  const previousReceive = new Map<AbstractMesh, boolean>();
  function release() {
    if (primary)
      primary.excludedMeshes = primary.excludedMeshes.filter(
        (m) => !addedExclusions.includes(m),
      );
    for (const [mesh, receive] of previousReceive)
      mesh.receiveShadows = receive;
    previousReceive.clear();
    addedExclusions = [];
    excluded = [];
    selected = undefined;
    key.includedOnlyMeshes = [];
    shadows.getShadowMap()!.renderList = [];
    key.setEnabled(false);
  }
  return {
    setPrimaryLight(light: DirectionalLight) {
      lightEpoch++;
      release();
      primary = light;
    },
    /** Prepare the exact initial, returned-far and hero light orders before a
     * pending native level is made ready. Babylon appends restored lights; a
     * light budget puts them back in their place. */
    prepare(
      mesh: Mesh,
      nextFrame: () => Promise<void>,
      options: {
        signal?: AbortSignal;
        opaqueRefraction?: RenderTargetTexture;
        tag?: WebGPUPipelinePrewarmTag;
      } = {},
    ) {
      const { signal, opaqueRefraction, tag } = options;
      const epoch = lightEpoch;
      const run = preparationTail
        .catch(() => {})
        .then(async () => {
          const check = () => {
            if (
              disposed ||
              epoch !== lightEpoch ||
              signal?.aborted ||
              mesh.isDisposed()
            )
              throw new Error("Planet shadow preparation invalidated");
          };
          check();
          if (!primary)
            throw new Error("Planet shadow preparation requires primary light");
          const far = mesh.lightSources.filter((light) => light !== key);
          const other = far.filter((light) => light !== primary);
          const returned = far.includes(primary) ? [...other, primary] : other;
          preparationYield = async () => {
            // Recheck after admission, including between variants. Keep the
            // shared frame budget and cancellation even during a handover.
            do {
              await nextFrame();
              check();
            } while (defer?.() || deferPlanetLink(scene));
          };
          await preparation.prepare({
            mesh,
            signal,
            opaqueRefraction,
            tag,
            cast: tier !== 0 && mesh.metadata?.planetShadow?.cast !== false,
            variants: [
              {
                lights: pbrLightOrder(scene, far),
                receiveShadows: mesh.receiveShadows,
              },
              ...(!tier
                ? []
                : [
                    {
                      lights: pbrLightOrder(scene, returned),
                      receiveShadows: mesh.receiveShadows,
                    },
                    {
                      lights: pbrLightOrder(scene, [...other, key]),
                      receiveShadows:
                        mesh.metadata?.planetShadow?.receive !== false,
                    },
                  ]),
            ],
          });
          check();
        });
      preparationTail = run;
      return run;
    },
    update(
      candidates: readonly {
        node: TransformNode;
        radius: number;
        lod: number;
      }[],
    ) {
      if (!tier) return;
      const camera = scene.activeCamera?.globalPosition;
      let target: (typeof candidates)[number] | undefined;
      if (camera) {
        let bestD2 = Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          if (c.lod !== 0 || c.node.isDisposed() || !c.node.isEnabled())
            continue;
          const d2 = Vector3.DistanceSquared(
            camera,
            c.node.getAbsolutePosition(),
          );
          if (!target || d2 < bestD2) {
            bestD2 = d2;
            target = c;
          }
        }
      }
      if (
        !scene.lightsEnabled ||
        !scene.shadowsEnabled ||
        !target ||
        !primary ||
        !primary.isEnabled()
      ) {
        if (selected) release();
        return;
      }
      const children = target.node.getChildMeshes();
      meshesScratch.length = 0;
      for (let i = 0; i < children.length; i++) {
        const m = children[i];
        if (
          m.metadata?.role === "planet" &&
          !m.isDisposed() &&
          m.isEnabled() &&
          m.isVisible &&
          m.visibility > 0 &&
          m.material?.getClassName() === "PBRMaterial"
        )
          meshesScratch.push(m);
      }
      // Empty includedOnlyMeshes means all meshes in Babylon, never enable that.
      if (!meshesScratch.length) {
        if (selected) release();
        return;
      }
      target.node.computeWorldMatrix(true);
      const worldScale = target.node.absoluteScaling;
      let selectionChanged =
        selected !== target.node || meshesScratch.length !== excluded.length;
      for (let i = 0; !selectionChanged && i < meshesScratch.length; i++) {
        if (meshesScratch[i] !== excluded[i]) selectionChanged = true;
      }
      const coverageChanged =
        selectionChanged ||
        selectedRadius !== target.radius ||
        !selectedScale.equals(worldScale);
      if (selectionChanged) {
        release();
        selected = target.node;
        excluded = meshesScratch.slice();
        addedExclusions = excluded.filter(
          (mesh) => !primary!.excludedMeshes.includes(mesh),
        );
        primary.excludedMeshes = [
          ...primary.excludedMeshes,
          ...addedExclusions,
        ];
        for (let i = 0; i < excluded.length; i++) {
          const mesh = excluded[i];
          previousReceive.set(mesh, mesh.receiveShadows);
        }
        key.includedOnlyMeshes = excluded;

        key.setEnabled(true);
      }
      if (coverageChanged) {
        coverage = planetShadowCoverage(target.node, excluded, target.radius);
        selectedRadius = target.radius;
        selectedScale.copyFrom(worldScale);
      }
      // Planet surfaces default to casting/receiving; exceptional producers carry
      // explicit semantics, independent of names and shared weather flags.
      castScratch.length = 0;
      let ice = false;
      for (let i = 0; i < excluded.length; i++) {
        const mesh = excluded[i];
        if (mesh.metadata?.planetShadow?.cast !== false) castScratch.push(mesh);
        mesh.receiveShadows = mesh.metadata?.planetShadow?.receive !== false;
        if (!ice && mesh.metadata?.style === "ice") ice = true;
      }
      const shadowMap = shadows.getShadowMap()!;
      const currentList = shadowMap.renderList;
      let castChanged =
        !currentList || currentList.length !== castScratch.length;
      for (let i = 0; !castChanged && i < castScratch.length; i++) {
        if (currentList![i] !== castScratch[i]) castChanged = true;
      }
      if (castChanged) shadowMap.renderList = castScratch.slice();
      key.direction.copyFrom(primary.direction).normalize();
      key.diffuse.copyFrom(primary.diffuse);
      key.intensity = primary.intensity;
      key.direction.scaleToRef(coverage * 4, scaledDirection);
      target.node
        .getAbsolutePosition()
        .subtractToRef(scaledDirection, key.position);
      key.shadowMinZ = coverage;
      key.shadowMaxZ = coverage * 7;
      key.shadowFrustumSize = Math.max(target.radius * 2.7, coverage * 2.05);
      // Ice's close snow/ice boundaries require a slightly larger normal offset.
      // The fixed-camera sweep preserves contact shadows at .003R; other
      // families retain their accepted setting.
      shadows.normalBias = target.radius * (ice ? 0.003 : 0.0008);
      updateDepthCache(shadowMap, coverageChanged || castChanged);
    },
    dispose() {
      disposed = true;
      lightEpoch++;
      preparation.dispose();
      release();
      meshesScratch.length = 0;
      castScratch.length = 0;
      releaseDepthOffset();
      shadows.dispose();
      key.dispose();
    },
  };
}
