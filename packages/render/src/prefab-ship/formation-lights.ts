import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { applySurfaceFinish, moldedLightRig } from "../molded-plastic";
import { shipBatchesEnabled } from "./ship-palette";

// Linear float texels keep bright lamps above 1. Each source keeps its own
// slot, including identical-looking nozzle inserts with independent throttle.
function palette(materials: PBRMaterial[], emission: boolean) {
  const data = new Float32Array(materials.length * 4);
  function sample() {
    let changed = false;
    for (let i = 0; i < materials.length; i++) {
      const m = materials[i],
        c = emission ? m.emissiveColor : m.albedoColor;
      const scale = emission ? m.emissiveIntensity : 1,
        j = i * 4;
      const r = Math.fround(c.r * scale),
        g = Math.fround(c.g * scale),
        b = Math.fround(c.b * scale);
      if (
        data[j] === r &&
        data[j + 1] === g &&
        data[j + 2] === b &&
        data[j + 3] === 1
      )
        continue;
      data[j] = r;
      data[j + 1] = g;
      data[j + 2] = b;
      data[j + 3] = 1;
      changed = true;
    }
    return changed;
  }
  sample();
  const texture = RawTexture.CreateRGBATexture(
    data,
    materials.length,
    1,
    materials[0].getScene(),
    false,
    false,
    Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    Constants.TEXTURETYPE_FLOAT,
  );
  texture.gammaSpace = false;
  texture.name = emission ? "Ship lamp emission" : "Ship lamp paint";
  return {
    texture,
    refresh() {
      if (sample()) texture.update(data);
    },
  };
}

/** `own`: it is drawn itself, not only copies of it. */
function lightsMesh(whole: VertexData, materials: PBRMaterial[], own: boolean) {
  const scene = materials[0].getScene();
  const mesh = new Mesh("formation-lights", scene);
  whole.applyToMesh(mesh);
  mesh.isVisible = mesh.isPickable = false;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.metadata = { role: "remote" };
  const albedo = palette(materials, false),
    emission = palette(materials, true);
  const finish = new PBRMaterial("formation-lights", scene);
  finish.backFaceCulling = false;
  finish.twoSidedLighting = true;
  finish.metallic = materials[0].metallic;
  finish.roughness = materials[0].roughness;
  finish.indexOfRefraction = materials[0].indexOfRefraction;
  finish.directIntensity = materials[0].directIntensity;
  finish.allowShaderHotSwapping = false;
  finish.maxSimultaneousLights = materials[0].maxSimultaneousLights;
  finish.albedoTexture = albedo.texture;
  finish.emissiveColor.set(1, 1, 1);
  finish.emissiveTexture = emission.texture;
  applySurfaceFinish(finish, "emissive");
  mesh.material = finish;
  /** Others that wear the same colours. */
  const copies = new Set<Mesh>();
  const seen = (of: Mesh) => of.instances.some((m) => m.isEnabled());
  const observer = scene.onBeforeRenderObservable.add(() => {
    let shown = own ? mesh.isEnabled() : seen(mesh);
    for (const copy of copies) shown ||= seen(copy);
    if (!shown) return;
    albedo.refresh();
    emission.refresh();
  });
  mesh.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(observer);
    albedo.texture.dispose();
    emission.texture.dispose();
    finish.dispose(false, false);
  });
  return { mesh, copies };
}

/** One triangle in the paint of `formationLights`, to build its shader before the first ship needs it. */
export function formationLightsSample(scene: Scene) {
  if (!shipBatchesEnabled(scene) || !scene.getEngine().getCaps().textureFloat)
    return;
  const lamp = new PBRMaterial("formation-lights-sample", scene),
    data = new VertexData();
  data.positions = new Float32Array(9);
  data.normals = new Float32Array(9);
  data.uvs = new Float32Array(6);
  data.indices = [0, 1, 2];
  const { mesh } = lightsMesh(data, [lamp], false);
  mesh.onDisposeObservable.addOnce(() => lamp.dispose(false, false));
  return mesh;
}

/** The public prototype already supplies frozen part transforms to formation
 * instances. Merge only opaque untextured illuminated inserts in that frame.
 * Door leaves, exhaust, windows and decals are independent. */
export function formationLights(meshes: readonly Mesh[], local = false) {
  const steps = formationLightsSteps(meshes, local);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The same in small steps. `within`: the frame it is made for, when it is not that of the world. */
export function* formationLightsSteps(
  meshes: readonly Mesh[],
  local = false,
  within?: TransformNode,
) {
  const scene = meshes[0]?.getScene();
  if (!scene || !shipBatchesEnabled(scene)) return;
  const caps = scene.getEngine().getCaps();
  if (!caps.textureFloat) return;
  const selected = meshes.filter((mesh) => {
    const m = mesh.material;
    return (
      mesh.metadata?.authoredStudy &&
      m instanceof PBRMaterial &&
      m.metadata?.moldedFinish === "emissive" &&
      /^emit_[abcgrw](?:$|[@~.])/.test(m.name) &&
      m.alpha === 1 &&
      !m.needAlphaBlendingForMesh(mesh) &&
      !m.needAlphaTesting() &&
      !m.backFaceCulling &&
      m.twoSidedLighting &&
      !m.unlit &&
      !m
        .getActiveTextures()
        .some(
          (t) => t !== m.reflectionTexture && t !== scene.environmentTexture,
        ) &&
      mesh.sideOrientation ===
        Constants.MATERIAL_CounterClockWiseSideOrientation &&
      !mesh.isVerticesDataPresent("color") &&
      !mesh.hasVertexAlpha &&
      mesh.subMeshes.length === 1 &&
      mesh.isVerticesDataPresent("normal") &&
      mesh.getTotalIndices() > 0
    );
  });
  if (
    selected.length < 3 ||
    selected.length > caps.maxTextureSize ||
    selected.reduce((n, m) => n + m.getTotalVertices(), 0) > 120000
  )
    return;
  const materials = selected.map((m) => m.material as PBRMaterial);
  const geometry: VertexData[] = [];
  for (const [i, mesh] of selected.entries()) {
    yield;
    const part = new VertexData();
    part.positions = mesh.getVerticesData("position", true, true)!;
    part.normals = mesh.getVerticesData("normal", true, true)!;
    part.indices = mesh.getIndices(true, true)!;
    if (!local) {
      const world = mesh.computeWorldMatrix(true);
      part.transform(
        within
          ? world.multiply(Matrix.Invert(within.computeWorldMatrix(true)))
          : world,
      );
    }
    const uv = new Float32Array(mesh.getTotalVertices() * 2);
    for (let j = 0; j < uv.length; j += 2) {
      uv[j] = (i + 0.5) / selected.length;
      uv[j + 1] = 0.5;
    }
    part.uvs = uv;
    geometry.push(part);
  }
  yield;
  const whole = geometry[0].merge(geometry.slice(1), true);
  yield;
  return {
    ...lightsMesh(whole, materials, local || !!within),
    replaced: new Set(selected),
  };
}

/** Group fixed engine inserts in their own bank space. Controls and glow
 * still read the individual materials. Camera layer zero hides only the
 * redundant source draws and leaves the glow mask's explicit list intact. */
export function batchDriveLights(root: TransformNode) {
  const scene = root.getScene(),
    groups = new Map<TransformNode, Mesh[]>();
  if (!shipBatchesEnabled(scene) || !scene.getEngine().getCaps().textureFloat)
    return;
  for (const m of root.getChildMeshes()) {
    if (
      !(m instanceof Mesh) ||
      !m.metadata?.driveSource ||
      m.metadata.orbitalJoint ||
      !m.parent ||
      !m.position.equalsToFloats(0, 0, 0) ||
      !m.scaling.equalsToFloats(1, 1, 1) ||
      m.rotationQuaternion ||
      !m.rotation.equalsToFloats(0, 0, 0) ||
      m.isUsingPivotMatrix() ||
      !m.isVisible ||
      m.visibility !== 1 ||
      !m.layerMask ||
      !m.isEnabled(false)
    )
      continue;
    const parent = m.parent as TransformNode;
    const group = groups.get(parent) ?? [];
    group.push(m);
    groups.set(parent, group);
  }
  const cleanup: (() => void)[] = [];
  for (const [parent, group] of groups) {
    const lights = formationLights(group, true);
    if (!lights) continue;
    const { mesh, replaced } = lights;
    const originals = [...replaced];
    const masks = originals.map((m) => m.layerMask);
    const materials = originals.map((m) => m.material);
    mesh.parent = parent;
    mesh.metadata = { role: "equipment", drivePalette: true };
    mesh.receiveShadows = true;
    mesh.isVisible = true;
    mesh.layerMask = 0;
    moldedLightRig(scene).include([mesh]);
    let active = false;
    const update = (enabled: boolean) => {
      if (active === enabled) return;
      active = enabled;
      for (let i = 0; i < originals.length; i++)
        originals[i].layerMask = enabled ? 0 : masks[i];
      mesh.layerMask = enabled ? masks[0] : 0;
    };
    const observer = scene.onBeforeRenderObservable.add(() => {
      if (!mesh.isEnabled()) return;
      const links = mesh.lightSources;
      for (let i = 0; i < originals.length; i++) {
        const m = originals[i];
        if (
          m.isDisposed() ||
          m.parent !== parent ||
          m.material !== materials[i] ||
          !m.isEnabled() ||
          !m.isVisible ||
          m.visibility !== 1 ||
          masks[i] !== masks[0] ||
          m.lightSources.length !== links.length
        )
          return update(false);
        for (let j = 0; j < links.length; j++)
          if (links[j] !== m.lightSources[j]) return update(false);
      }
      update(active || mesh.isReady(true));
    });
    cleanup.push(() => {
      scene.onBeforeRenderObservable.remove(observer);
      update(false);
      mesh.dispose();
    });
  }
  return () => {
    for (const dispose of cleanup) dispose();
  };
}
