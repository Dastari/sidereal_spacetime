import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Geometry } from "@babylonjs/core/Meshes/geometry";

/** Draw membership only: shader time/uniform animation continues during an
 * active-set freeze. Changed transforms conservatively discard the cached list. */
export function createActiveSetRevision(onGeometryChange?: () => void) {
  const values: unknown[] = [];
  /** The numbers among them. In a plain list each new one would be an object,
   * thousands for each frame in flight. */
  let numbers = new Float64Array(1024);
  const NUMBER = {};
  const geometries = new Map<
    Geometry,
    {
      seen: number;
      previous: Geometry["onGeometryUpdated"];
      callback: Geometry["onGeometryUpdated"];
    }
  >();
  let cursor = 0,
    changed = false,
    revision = 0,
    epoch = 0,
    geometryRevision = 0;
  const number = (value: number) => {
    if (cursor === numbers.length) {
      const more = new Float64Array(2 * cursor);
      more.set(numbers);
      numbers = more;
    }
    if (values[cursor] !== NUMBER) {
      values[cursor] = NUMBER;
      changed = true;
    }
    const old = numbers[cursor]!;
    if (old !== value && (old === old || value === value)) {
      numbers[cursor] = value;
      changed = true;
    }
    cursor++;
  };
  const take = (value: unknown) => {
    if (typeof value === "number") return number(value);
    if (!Object.is(values[cursor], value)) {
      values[cursor] = value;
      changed = true;
    }
    cursor++;
  };
  // These read the numbers themselves: handed over one by one, each would be an
  // object of its own.
  const matrix = (data: ArrayLike<number>) => {
    for (let i = 0; i < data.length; i++) number(data[i]!);
  };
  const vector = (v: Vector3) => {
    number(v.x);
    number(v.y);
    number(v.z);
  };
  const look = (mesh: AbstractMesh) => {
    number(mesh.visibility);
    number(mesh.alphaIndex);
  };
  return {
    capture(scene: Scene) {
      cursor = 0;
      changed = false;
      epoch++;
      const camera = scene.activeCamera;
      take(camera?.uniqueId);
      take(camera?.layerMask);
      if (camera) {
        matrix(camera.getViewMatrix().m);
        matrix(camera.getProjectionMatrix().m);
      }
      take(scene.getEngine().getRenderWidth());
      take(scene.getEngine().getRenderHeight());
      take(scene.meshes.length);
      take(scene.activeCameras?.length ?? 0);
      take(scene.lightsEnabled);
      take(scene.shadowsEnabled);
      take(scene.texturesEnabled);
      for (const mesh of scene.meshes) {
        take(mesh.uniqueId);
        take(mesh.parent?.uniqueId);
        const enabled = mesh.isEnabled();
        take(enabled);
        // Enabling a hidden branch changes the revision before the next cull.
        // A source may still supply live instances while disabled.
        if (!enabled && !mesh.hasInstances && !mesh.hasThinInstances) continue;
        take(mesh.isVisible);
        take(mesh.metadata?.role);
        take(mesh.metadata?.partId);
        take(mesh.metadata?.deckId);
        take(mesh.metadata?.snapshotRevision);
        take(mesh.layerMask);
        take(mesh.renderingGroupId);
        look(mesh);
        take(mesh.alwaysSelectAsActiveMesh);
        take(mesh.cullingStrategy);
        take(mesh.receiveShadows);
        take(mesh.isBlocked);
        take(mesh.computeBonesUsingShaders);
        take(mesh.skeleton?.uniqueId);
        take(mesh.morphTargetManager?.uniqueId);
        take((mesh as Mesh).thinInstanceCount);
        if (enabled) {
          matrix(mesh.computeWorldMatrix().m);
          if (mesh.getTotalVertices() > 0) {
            const bounds = mesh.getBoundingInfo();
            vector(bounds.minimum);
            vector(bounds.maximum);
            vector(bounds.boundingSphere.centerWorld);
            number(bounds.boundingSphere.radiusWorld);
          }
        }
        const geometry =
          mesh instanceof Mesh
            ? mesh.geometry
            : mesh instanceof InstancedMesh
              ? mesh.sourceMesh.geometry
              : null;
        take(geometry?.uniqueId);
        if (geometry) {
          let entry = geometries.get(geometry);
          if (!entry) {
            const previous = geometry.onGeometryUpdated;
            const callback: Geometry["onGeometryUpdated"] = (...args) => {
              previous?.(...args);
              geometryRevision++;
              onGeometryChange?.();
            };
            entry = { seen: epoch, previous, callback };
            geometries.set(geometry, entry);
            geometry.onGeometryUpdated = callback;
          }
          entry.seen = epoch;
        }
        const subMeshes = mesh.subMeshes;
        take(subMeshes?.length);
        if (subMeshes) {
          for (let s = 0; s < subMeshes.length; s++) {
            const sub = subMeshes[s];
            take(sub.indexStart);
            take(sub.indexCount);
            take(sub.verticesStart);
            take(sub.verticesCount);
            take(sub.materialIndex);
            const material = sub.getMaterial();
            take(material?.uniqueId);
            take(material?.alpha);
            take(material?.transparencyMode);
            take(material?.needAlphaBlendingForMesh(mesh));
            take(material?.needAlphaTestingForMesh(mesh));
            take(material?.needDepthPrePass);
            const targets = material?.getRenderTargetTextures?.();
            const targetLen = targets?.length ?? 0;
            take(targetLen);
            for (let i = 0; i < targetLen; i++) take(targets!.data[i].uniqueId);
          }
        }
      }
      for (const [geometry, entry] of geometries)
        if (entry.seen !== epoch) {
          if (geometry.onGeometryUpdated === entry.callback)
            geometry.onGeometryUpdated = entry.previous;
          geometries.delete(geometry);
        }
      take(geometryRevision);
      take(scene.customRenderTargets.length);
      for (const target of scene.customRenderTargets) {
        take(target.uniqueId);
        take(target.samples);
      }
      const postProcesses = camera?._postProcesses;
      take(postProcesses?.length ?? 0);
      if (postProcesses) {
        for (let i = 0; i < postProcesses.length; i++) {
          const pass = postProcesses[i];
          take(pass?.uniqueId);
          take(pass?.samples);
        }
      }
      const effectLayers = scene.effectLayers;
      take(effectLayers?.length ?? 0);
      if (effectLayers) {
        for (let i = 0; i < effectLayers.length; i++) {
          const layer = effectLayers[i];
          take(layer.uniqueId);
          take(layer.isEnabled);
        }
      }
      take(scene.particlesEnabled);
      take(scene.particleSystems.length);
      for (let i = 0; i < scene.particleSystems.length; i++) {
        const system = scene.particleSystems[i];
        take(system.uniqueId);
        take(system.isStarted());
        const emitter = system.emitter;
        if (emitter && "isEnabled" in emitter) {
          take(emitter.uniqueId);
          take(emitter.isEnabled());
        } else take(emitter);
      }
      take(scene.spritesEnabled);
      const spriteManagers = scene.spriteManagers;
      take(spriteManagers?.length ?? 0);
      if (spriteManagers) {
        for (let i = 0; i < spriteManagers.length; i++)
          take(spriteManagers[i].uniqueId);
      }
      take(scene.lights.length);
      for (let i = 0; i < scene.lights.length; i++) {
        const light = scene.lights[i];
        take(light.uniqueId);
        take(light.isEnabled());
        take(light.shadowEnabled);
      }
      if (values.length !== cursor) changed = true;
      values.length = cursor;
      if (changed) revision++;
      return revision;
    },
    dispose() {
      for (const [geometry, entry] of geometries)
        if (geometry.onGeometryUpdated === entry.callback)
          geometry.onGeometryUpdated = entry.previous;
      geometries.clear();
      values.length = 0;
    },
  };
}
