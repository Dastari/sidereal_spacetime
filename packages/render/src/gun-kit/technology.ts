/** Reuse the ship meshes on station rings. The station draws one instance per
 * joint and selects lamp colours in the station palette texture. */
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { technologyPieces } from "@sidereal/content/technology-art";
import {
  fleetBytes,
  fleetMaterialChannel,
} from "../prefab-ship/fleet-components";
import {
  STATION_PALETTE_COLUMNS,
  STATION_SLOTS,
  type StationSlot,
} from "../station/geometry";
import { gunKitPiece, SHIP_GUN_FOOT_M, type GunNode } from "./pieces";

function stationColumn(name: string) {
  const channel = name.startsWith("emit_c")
    ? "emit_c"
    : name.startsWith("trim@feed")
      ? "accent"
      : fleetMaterialChannel(name);
  const index = STATION_SLOTS.indexOf(channel as StationSlot);
  return (Math.max(index, 0) + 0.5) / STATION_PALETTE_COLUMNS;
}

export async function stationGunLevel(scene: Scene, id: string, far: boolean) {
  const gun = gunKitPiece(id);
  if (!gun || gun.side) return;
  const pin = technologyPieces.find(
    (p) => p.id === (far ? "far.module." : "module.") + id,
  );
  if (!pin) return;
  const asset = await SceneLoader.LoadAssetContainerAsync(
    "",
    await fleetBytes(pin.sha256, pin.bytes),
    scene,
    undefined,
    ".glb",
  );
  try {
    const groups = new Map<GunNode, VertexData[]>();
    let orientation = 0;
    for (const mesh of asset.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.getTotalVertices() || !mesh.material)
        continue;
      const [slot, tag] = mesh.material.name.split("~");
      if (!tag) continue; // The ring already has a plate.
      const node: GunNode =
        tag === "rotor0"
          ? "spin"
          : tag === "pitch"
            ? "pitch"
            : tag === "recoil" || tag === "focus"
              ? "barrel"
              : "yaw";
      const [x, y, z] = (node !== "yaw" && gun.pivot) || [0, 0, 0];
      const data = VertexData.ExtractFromMesh(mesh, true, true);
      const points = data.positions!,
        u = stationColumn(slot),
        uvs = new Float32Array(mesh.getTotalVertices() * 2);
      for (let i = 0, j = 0; i < points.length; i += 3, j += 2) {
        points[i] -= x;
        points[i + 1] -= y + SHIP_GUN_FOOT_M;
        points[i + 2] -= z;
        uvs[j] = u;
        uvs[j + 1] = 0.5;
      }
      data.uvs = uvs;
      const group = groups.get(node) ?? [];
      group.push(data);
      groups.set(node, group);
      orientation = mesh.sideOrientation;
    }
    const parts = new Map<GunNode, Mesh>();
    for (const [node, [first, ...rest]] of groups) {
      const part = new Mesh(`gun-kit:${id}:${node}`, scene);
      first.merge(rest, true).applyToMesh(part);
      part.sideOrientation = orientation;
      part.hasVertexAlpha = false;
      part.isVisible = false;
      part.isPickable = false;
      parts.set(node, part);
    }
    return parts;
  } finally {
    asset.dispose();
  }
}
