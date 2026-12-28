/**
 * The look of another player's ship that runs dark: hull lamps out and shutters over the windows.
 *
 * Every ship of one hull is a set of instances of the same sources, so a lamp cannot be turned off
 * in its material. Instead the lit instance of a dark ship is hidden and an unlit twin takes its
 * place as its child. The twin follows the pose, the detail level and the disposal of the original.
 * Doors, airlocks, fault lamps and door panels are not touched.
 *
 * A ship without any light, a wreck or one without power, has the same lamps but no shutters: its windows
 * are black glass.
 */
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { moldedLightRig } from "../molded-plastic";
import { buildWhenQuiet } from "../shader-keeping";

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
  if (mesh.metadata?.unlit) return "engines";
}

export function createRemoteDarkness(scene: Scene) {
  const materials = new Map<string, PBRMaterial>();
  const sources = new Map<Mesh, Map<string, Mesh>>();
  /** By paint: the crudest version of a ship changes its paint once. */
  const covers = new WeakMap<Material, Cover | "none">();
  const twins = new WeakSet<InstancedMesh>();
  const hidden = new WeakMap<
    InstancedMesh,
    { twin: InstancedMesh; mask: number; on: boolean; black: boolean }
  >();

  function material(cover: Cover, theme: ShipThemeId, black: boolean) {
    const key =
      cover === "glass" ? (black ? "glass" : `glass:${theme}`) : cover;
    let made = materials.get(key);
    if (made) return { key, material: made };
    made = new PBRMaterial(`remote-dark:${key}`, scene);
    if (key === "glass") made.albedoColor.set(0.006, 0.009, 0.015);
    else if (cover === "glass")
      made.albedoColor = Color3.FromArray(
        SHIP_THEMES[theme].slots.primary.colour,
      ).scale(0.6);
    else if (cover === "lamp") made.albedoColor.set(0.02, 0.022, 0.027);
    made.metallic = 0.24;
    made.roughness = key === "glass" ? 0.16 : 0.55;
    made.directIntensity = 0.6;
    made.backFaceCulling = false;
    made.twoSidedLighting = true;
    made.allowShaderHotSwapping = false;
    materials.set(key, made);
    return { key, material: made };
  }

  function source(of: Mesh, cover: Cover, theme: ShipThemeId, black: boolean) {
    // The simple version of a ship brings its paint without the lights along (`reliefMesh`).
    const paint =
      cover === "engines"
        ? { key: cover, material: of.metadata.unlit as PBRMaterial }
        : material(cover, theme, black);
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

  /** The lights of a ship go out in the middle of a fight: the shaders for it are built in a quiet moment.
   * Parts with colours in their corners have one of their own. */
  let first: Mesh[] | undefined;
  const forget = buildWhenQuiet(scene, () => {
    first ??= [false, true].map((coloured) => {
      const box = CreateBox("remote-dark:first", {}, scene);
      if (coloured)
        box.setVerticesData(
          VertexBuffer.ColorKind,
          new Float32Array(4 * box.getTotalVertices()).fill(1),
        );
      box.hasVertexAlpha = false;
      box.material = material("lamp", "federation", true).material;
      box.isVisible = box.isPickable = false;
      box.receiveShadows = true;
      box.metadata = { role: "remote" };
      moldedLightRig(scene).include([box]);
      box.createInstance("first").setEnabled(false);
      return box;
    });
    return first;
  });

  const isGlass = ({ material }: Mesh) =>
    !!material && covers.get(material) === "glass";
  return {
    /** Call every frame for a ship that is or was dark: detail levels come and go. */
    apply(
      root: TransformNode,
      theme: ShipThemeId,
      dark: boolean,
      /** Nothing aboard gives light any more. */
      black = false,
    ) {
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
        // One that hid behind its shutters and is then shot dead.
        if (row && row.black !== black && isGlass(mesh.sourceMesh)) {
          row.twin.dispose();
          if (row.on) mesh.layerMask = row.mask;
          row = undefined;
        }
        if (!row) {
          const of = mesh.sourceMesh;
          if (!of.material) continue;
          let cover = covers.get(of.material);
          if (!cover)
            covers.set(of.material, (cover = darkCover(of) ?? "none"));
          if (cover === "none" || (cover === "engines" && !of.metadata?.unlit))
            continue;
          const twin = source(of, cover, theme, black).createInstance(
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
          row = { twin, mask: mesh.layerMask, on: false, black };
          hidden.set(mesh, row);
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
      forget();
      for (const box of first ?? []) box.dispose(false, false);
      for (const made of sources.values())
        for (const mesh of made.values()) mesh.dispose(false, false);
      sources.clear();
      for (const made of materials.values()) made.dispose(false, false);
      materials.clear();
    },
  };
}
