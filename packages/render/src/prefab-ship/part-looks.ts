/**
 * Machines in the look of a hull built from layers (issue #885): models of their own in place of the
 * kit's, with the same box, mounting plane and exhaust points. They wear the detail maps of the hull, so
 * their texture coordinates are places in those maps.
 */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShipSkin, shipSkinOptions } from "../structure/skin";
import manifest from "./part-looks.json";
import { pinnedModel } from "./pinned-models";

const pins = new Map(manifest.pieces.map((pin) => [pin.part, pin]));
export const partLookUrl = (part: string) =>
  `/assets/ship-components/${manifest.revision}/${part}.glb`;

/** The new models of those pieces that have one. */
export async function partLooks<
  P extends { sha256: string; triangles: number; bytes: Uint8Array },
>(pieces: ReadonlyMap<string, P>): Promise<ReadonlyMap<string, P>> {
  return new Map(
    await Promise.all(
      [...pieces].flatMap(([id, piece]) => {
        const pin = pins.get(id);
        return pin
          ? [
              pinnedModel(partLookUrl(id), pin.sha256).then(
                (bytes): [string, P] => [
                  id,
                  {
                    ...piece,
                    sha256: pin.sha256,
                    triangles: pin.triangles,
                    bytes,
                  },
                ],
              ),
            ]
          : [];
      }),
    ),
  );
}

/** The detail maps on one batch of such surfaces. */
export function skinPart(mesh: Mesh, material: PBRMaterial) {
  const places = mesh.getVerticesData("uv");
  if (!places || shipSkinOptions(mesh.getScene()).off) return;
  mesh.setVerticesData("shipSkin", places, false, 2);
  if (!material.pluginManager?.getPlugin("ShipSkin")) new ShipSkin(material);
}
