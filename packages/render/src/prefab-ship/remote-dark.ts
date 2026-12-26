/**
 * The look of another player's ship that runs dark: hull lamps out and shutters over the windows.
 *
 * Every ship of one hull is a set of instances of the same sources, so a lamp cannot be turned off
 * in its material. Instead the lit instance of a dark ship is hidden and an unlit twin takes its
 * place as its child. The twin follows the pose, the detail level and the disposal of the original.
 * Doors, airlocks, fault lamps and door panels are not touched.
 */
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { moldedLightRig } from "../molded-plastic";

type Cover = "lamp" | "joint" | "glass" | "engines";

/** What covers a hull part in the dark. Undefined: it stays as it is. */
export function darkCover(mesh: Mesh): Cover | undefined {
  const m = mesh.material;
  if (!(m instanceof PBRMaterial)) return;
  if (/^(prefab-.+-)?glass/.test(m.name)) return "glass";
  if (
    m.name === "formation-lights" ||
    /^(prefab-.+-)?(emit_[abcgw]|scr_|(core|trace|ion)(\.|$))/.test(m.name)
  )
    return "lamp";
  // A merged moving part carries its lamps in a texture and its paint in vertex colours.
  if (m.name === "formation-paint" && m.emissiveTexture) return "joint";
  // The simple version of a ship has one point of light for each engine.
  if (m.name === "formation-relief" && m.emissiveTexture) return "engines";
}

export function createRemoteDarkness(scene: Scene) {
  const materials = new Map<string, PBRMaterial>();
  const sources = new Map<Mesh, Map<string, Mesh>>();
  const covers = new WeakMap<Mesh, Cover | "none">();
  const twins = new WeakSet<InstancedMesh>();
  const hidden = new WeakMap<
    InstancedMesh,
    { twin: InstancedMesh; mask: number; on: boolean }
  >();

  function material(cover: Cover, theme: ShipThemeId) {
    const key = cover === "glass" ? `glass:${theme}` : cover;
    let made = materials.get(key);
    if (made) return { key, material: made };
    made = new PBRMaterial(`remote-dark:${key}`, scene);
    if (cover === "glass")
      made.albedoColor = Color3.FromArray(
        SHIP_THEMES[theme].slots.primary.colour,
      ).scale(0.6);
    else if (cover === "lamp") made.albedoColor.set(0.02, 0.022, 0.027);
    made.metallic = 0.24;
    made.roughness = 0.55;
    made.directIntensity = 0.6;
    made.backFaceCulling = false;
    made.twoSidedLighting = true;
    made.allowShaderHotSwapping = false;
    materials.set(key, made);
    return { key, material: made };
  }

  /** The same hull, painted as before, with its engine lights out. */
  function unlit(of: Mesh) {
    const key = `engines:${of.uniqueId}`;
    let made = materials.get(key);
    if (!made) {
      const lit = of.material as PBRMaterial;
      made = new PBRMaterial(`remote-dark:${key}`, scene);
      made.albedoTexture = lit.albedoTexture;
      made.metallic = lit.metallic;
      made.roughness = lit.roughness;
      made.specularIntensity = lit.specularIntensity;
      made.directIntensity = lit.directIntensity;
      made.metallicF0Factor = lit.metallicF0Factor;
      made.imageProcessingConfiguration = lit.imageProcessingConfiguration;
      made.allowShaderHotSwapping = false;
      materials.set(key, made);
      of.onDisposeObservable.addOnce(() => {
        materials.get(key)?.dispose(false, false);
        materials.delete(key);
      });
    }
    return { key, material: made };
  }

  function source(of: Mesh, cover: Cover, theme: ShipThemeId) {
    const paint = cover === "engines" ? unlit(of) : material(cover, theme);
    let made = sources.get(of);
    if (!made) sources.set(of, (made = new Map()));
    let mesh = made.get(paint.key);
    if (mesh) return mesh;
    // Shares the geometry, also of a part that moves its own vertices.
    mesh = of.clone(`${of.name}:dark`, of.parent, true);
    mesh.material = paint.material;
    mesh.sideOrientation = of.sideOrientation;
    mesh.hasVertexAlpha = false;
    mesh.isVisible = mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.metadata = { role: "remote" };
    made.set(paint.key, mesh);
    moldedLightRig(scene).include([mesh]);
    const own = mesh;
    of.onDisposeObservable.addOnce(() => {
      sources.delete(of);
      own.dispose(false, false);
    });
    return mesh;
  }

  return {
    /** Call every frame for a ship that is or was dark: detail levels come and go. */
    apply(root: TransformNode, theme: ShipThemeId, dark: boolean) {
      for (const mesh of root.getChildMeshes()) {
        if (!(mesh instanceof InstancedMesh) || twins.has(mesh)) continue;
        let row = hidden.get(mesh);
        if (!dark) {
          if (!row?.on) continue;
          row.on = false;
          mesh.layerMask = row.mask;
          row.twin.setEnabled(false);
          continue;
        }
        if (!row) {
          const of = mesh.sourceMesh;
          let cover = covers.get(of);
          if (!cover) covers.set(of, (cover = darkCover(of) ?? "none"));
          if (cover === "none") continue;
          const twin = source(of, cover, theme).createInstance(
            `${mesh.name}:dark`,
          );
          twins.add(twin);
          twin.parent = mesh;
          twin.isPickable = false;
          twin.position.setAll(0);
          twin.rotationQuaternion = null;
          twin.rotation.setAll(0);
          twin.scaling.setAll(1);
          twin.metadata = { ...mesh.metadata, runningDark: true };
          hidden.set(mesh, (row = { twin, mask: mesh.layerMask, on: false }));
        }
        if (!row.on) {
          row.on = true;
          row.mask = mesh.layerMask;
          // Not isVisible: the detail levels use that themselves.
          mesh.layerMask = 0;
          row.twin.layerMask = row.mask;
          row.twin.setEnabled(true);
        }
        if (row.twin.isVisible !== mesh.isVisible)
          row.twin.isVisible = mesh.isVisible;
      }
    },
    dispose() {
      for (const made of sources.values())
        for (const mesh of made.values()) mesh.dispose(false, false);
      sources.clear();
      for (const made of materials.values()) made.dispose(false, false);
      materials.clear();
    },
  };
}
