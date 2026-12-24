import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix, type Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import "./gltf2-loader";
import { setMeshRole } from "./mesh-roles";
import {
  isShipKitSlot,
  roleSlotMaterial,
  slotOfMaterialName,
} from "./prefab-ship/materials";

/** What a lost ship leaves in space, in the world. */
export interface SalvagePileSceneState {
  id: string;
  x: number;
  y: number;
  /** Colours of the ship it came from. */
  theme: string;
}
const MODEL = "/assets/ship-objects/salvage-r001/salvage-pile.glb";
/** At the height of a body in a suit. */
const HEIGHT_M = 0.9;
const MAX_PILES = 16;

/** Every pile lies differently, and the same for everybody. */
function turnOf(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++)
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return ((hash % 360) * Math.PI) / 180;
}

const themeOf = (id: string): ShipThemeId =>
  Object.hasOwn(SHIP_THEMES, id) ? (id as ShipThemeId) : "federation";

/** Six draws for all piles of one livery, and nothing is loaded before there is one. */
export function createSalvagePiles(scene: Scene, changed: () => void) {
  type Shown = { x: number; y: number; turn: number; theme: ShipThemeId };
  type Part = { mesh: Mesh; world: Matrix; back: Matrix };
  const shown = new Map<string, Shown>(),
    liveries = new Map<ShipThemeId, { parts: Part[]; count: number }>(),
    at = { x: 0, y: 0 },
    buffer = new Float32Array(MAX_PILES * 16);
  let asset: AssetContainer | undefined,
    drawn = false,
    loading = false,
    disposed = false;
  async function load() {
    loading = true;
    const loaded = await LoadAssetContainerAsync(MODEL, scene);
    if (disposed) return loaded.dispose();
    asset = loaded;
    loaded.addAllToScene();
    // Only its copies are drawn, one set for each livery.
    for (const mesh of loaded.meshes) mesh.isVisible = false;
  }
  function paint(theme: ShipThemeId) {
    const parts: Part[] = [];
    for (const model of asset!.meshes) {
      if (!(model instanceof Mesh) || !model.getTotalVertices()) continue;
      const mesh = model.clone(`${model.name}-${theme}`, model.parent),
        slot = slotOfMaterialName(model.material?.name);
      if (slot && isShipKitSlot(slot))
        mesh.material = roleSlotMaterial(scene, theme, slot, "hull");
      setMeshRole(mesh, "cargo");
      mesh.isVisible = true;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      const world = mesh.computeWorldMatrix(true).clone();
      parts.push({ mesh, world, back: Matrix.Invert(world) });
    }
    return { parts, count: -1 };
  }
  return {
    /** The piles as they are drawn now. */
    ids: () => shown.keys(),
    /** The middle of a pile as it is drawn now, which is a little behind the server. */
    place(id: string, out: Vector3) {
      const pile = shown.get(id);
      if (!pile) return false;
      out.set(pile.x - at.x, HEIGHT_M, at.y - pile.y);
      return true;
    },
    update(
      piles: readonly SalvagePileSceneState[],
      origin: { x: number; y: number },
      dt: number,
    ) {
      if (!piles.length && !shown.size && !drawn) return;
      at.x = origin.x;
      at.y = origin.y;
      if (piles.length && !loading)
        void load().catch((error) =>
          console.warn("salvage pile unavailable", error),
        );
      const near = piles.slice(0, MAX_PILES);
      for (const id of shown.keys())
        if (!near.some((pile) => pile.id === id)) shown.delete(id);
      // The server moves a pile in the beam a few times a second.
      const follow = 1 - Math.exp(-dt * 6);
      for (const { id, x, y, theme } of near) {
        const pile = shown.get(id);
        if (!pile)
          shown.set(id, { x, y, turn: turnOf(id), theme: themeOf(theme) });
        else {
          pile.x += (x - pile.x) * follow;
          pile.y += (y - pile.y) * follow;
        }
      }
      if (!asset) return;
      drawn = shown.size > 0;
      for (const { theme } of shown.values())
        if (!liveries.has(theme)) liveries.set(theme, paint(theme));
      let other = false;
      for (const [theme, livery] of liveries)
        if (draw(theme, livery)) other = true;
      if (other) changed();
    },
    dispose() {
      disposed = true;
      liveries.clear();
      asset?.dispose();
    },
  };
  /** Says whether there are more or fewer than before. */
  function draw(
    theme: ShipThemeId,
    livery: { parts: Part[]; count: number },
  ): boolean {
    const { parts, count } = livery;
    const places = [...shown.values()]
      .filter((pile) => pile.theme === theme)
      .map(({ x, y, turn }) =>
        Matrix.RotationY(turn).multiply(
          Matrix.Translation(x - at.x, HEIGHT_M, at.y - y),
        ),
      );
    if (!places.length && !count) return false;
    for (const { mesh, world, back } of parts) {
      // An instance comes before the mesh's own transform, a place after it.
      places.forEach((place, i) =>
        world
          .multiply(place)
          .multiply(back)
          .copyToArray(buffer, i * 16),
      );
      if (count !== places.length) {
        mesh.setEnabled(places.length > 0);
        mesh.thinInstanceSetBuffer(
          "matrix",
          places.length ? buffer.slice(0, places.length * 16) : null,
          16,
          false,
        );
      } else if (places.length)
        mesh.thinInstancePartialBufferUpdate(
          "matrix",
          buffer.subarray(0, places.length * 16),
          0,
        );
    }
    livery.count = places.length;
    return count !== places.length;
  }
}
