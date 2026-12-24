import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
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

/** What a lost ship or fallen body leaves behind in the world. */
export interface SalvagePileSceneState {
  id: string;
  x: number;
  y: number;
  /** True when lying on a ship or station deck (ship-local metres); false/omitted in space. */
  local?: boolean;
}
const MODEL = "/assets/ship-objects/salvage-r001/salvage-pile.glb";
/** At the height of a body in a suit. */
const HEIGHT_M = 0.9;
const DECK_SCALE = 0.55;
const MAX_PILES = 16;

/** Every pile lies differently, and the same for everybody. */
function turnOf(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++)
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return ((hash % 360) * Math.PI) / 180;
}

/** Six draws for all of them together, and nothing is loaded before there is one. */
export function createSalvagePiles(scene: Scene, changed: () => void) {
  const shown = new Map<
      string,
      { x: number; y: number; turn: number; local: boolean }
    >(),
    placed = new Map<
      string,
      { id: string; x: number; y: number; z: number; radius: number }
    >(),
    buffer = new Float32Array(MAX_PILES * 16);
  let asset: AssetContainer | undefined,
    parts: { mesh: Mesh; world: Matrix; back: Matrix }[] = [],
    loading = false,
    disposed = false,
    count = 0;
  async function load() {
    loading = true;
    const loaded = await LoadAssetContainerAsync(MODEL, scene);
    if (disposed) return loaded.dispose();
    asset = loaded;
    for (const mesh of loaded.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
      const slot = slotOfMaterialName(mesh.material?.name);
      if (slot && isShipKitSlot(slot))
        mesh.material = roleSlotMaterial(scene, "federation", slot, "hull");
      setMeshRole(mesh, "cargo");
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      const world = mesh.computeWorldMatrix(true).clone();
      parts.push({ mesh, world, back: Matrix.Invert(world) });
    }
    loaded.addAllToScene();
    count = -1;
  }
  return {
    update(
      piles: readonly SalvagePileSceneState[],
      origin: { x: number; y: number },
      dt: number,
      deck?: { matrix: Matrix; floorY: number },
    ) {
      placed.clear();
      if (!piles.length && !shown.size && !count) return;
      if (piles.length && !loading)
        void load().catch((error) =>
          console.warn("salvage pile unavailable", error),
        );
      const near = piles.slice(0, MAX_PILES);
      for (const id of shown.keys())
        if (!near.some((pile) => pile.id === id)) shown.delete(id);
      // The server moves a pile in the beam a few times a second.
      const follow = 1 - Math.exp(-dt * 6);
      for (const { id, x, y, local = false } of near) {
        const at = shown.get(id);
        if (!at || at.local !== local)
          shown.set(id, { x, y, turn: turnOf(id), local });
        else {
          at.x += (x - at.x) * follow;
          at.y += (y - at.y) * follow;
        }
      }
      const places: Matrix[] = [];
      for (const [id, { x, y, turn, local }] of shown) {
        if (local && deck) {
          const mat = Matrix.Scaling(DECK_SCALE, DECK_SCALE, DECK_SCALE)
            .multiply(Matrix.RotationY(turn))
            .multiply(Matrix.Translation(x, deck.floorY + 0.04, -y))
            .multiply(deck.matrix);
          places.push(mat);
          placed.set(id, {
            id,
            x: mat.m[12]!,
            y: mat.m[13]! + 0.35,
            z: mat.m[14]!,
            radius: 0.65,
          });
        } else if (!local) {
          const wx = x - origin.x,
            wz = origin.y - y;
          places.push(
            Matrix.RotationY(turn).multiply(
              Matrix.Translation(wx, HEIGHT_M, wz),
            ),
          );
          placed.set(id, { id, x: wx, y: HEIGHT_M, z: wz, radius: 1.15 });
        }
      }
      if (!parts.length) return;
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
      if (count !== places.length) {
        count = places.length;
        changed();
      }
    },
    worldPositions() {
      return [...placed.values()];
    },
    dispose() {
      disposed = true;
      parts = [];
      asset?.dispose();
    },
  };
}
