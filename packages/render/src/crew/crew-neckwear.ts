import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import ROOM from "./crew-neckwear.json";

/**
 * How much wider neckwear is drawn, in percent, to lie over a collar or a
 * strap, by worn piece and neckwear model. `null`: no width clears the collar,
 * so the neckwear is not drawn. Pairs that need nothing are left out. The file
 * is measured from the models: see crew-neckwear.test.ts.
 */
const room: Record<string, Record<string, number | null>> = ROOM;

/** The widths tried, in percent. */
export const NECKWEAR_WIDTHS = [0, 6, 12, 18, 24] as const;

/** Neckwear that shares an entry. Rare and superior pieces have longer ends. */
export function neckwearModel(id: string) {
  const [, piece, family, quality] = id.split(".");
  if (!quality) return id;
  const long = quality === "rare" || quality === "superior";
  return `${piece}.${family}${long ? ".long" : ""}`;
}

/** A helmet over the whole head leaves no room for neckwear, also while its visor is open. */
export const coversNeck = (id: string) => {
  const part = CREW_STUDY.parts[id];
  return (
    part.slot === "helmet" && (!!part.visor || part.covers.includes("head"))
  );
};

/** The width for this outfit in percent, or null while the neckwear is not drawn. */
export function neckwearWidth(neck: string, worn: readonly string[]) {
  const model = neckwearModel(neck);
  let width = 0;
  for (const id of worn) {
    const measured = ARSENAL_PARTS[id]?.modelOf ?? id;
    const needed = coversNeck(id) ? null : room[measured]?.[model];
    if (needed === null) return null;
    width = Math.max(width, needed ?? 0);
  }
  return width;
}

/** Widens the cloth round the neck. The height and the model stay as they are. */
export function fitNeckwear(meshes: readonly AbstractMesh[]) {
  const cloth = meshes.flatMap((mesh) => {
    const points =
      mesh instanceof Mesh && mesh.getVerticesData(VertexBuffer.PositionKind);
    return points ? [{ mesh, points: Float32Array.from(points) }] : [];
  });
  let width = 0;
  return (next: number) => {
    if (next === width) return;
    width = next;
    for (const { mesh, points } of cloth) {
      mesh.makeGeometryUnique();
      mesh.setVerticesData(
        VertexBuffer.PositionKind,
        points.map((v, i) => (i % 3 === 1 ? v : v * (1 + width / 100))),
      );
    }
  };
}
