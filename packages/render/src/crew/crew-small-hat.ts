import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";

/** Hats that sit on top of the hair and do not press it down. */
export const SMALL_HATS: ReadonlySet<string> = new Set(["headwear.nurse_cap"]);

/**
 * How much higher a small hat sits than on a shaved head, by hairstyle, in
 * voxels of 1/32 m. Measured on the models, so that it rests on the hair the
 * way it rests on the shortest cut. crew-small-hat.test.ts checks every style.
 */
const LIFT: Record<string, number> = {
  "hair.afro": 6.5,
  "hair.braids": 0.5,
  "hair.bun": 2.5,
  "hair.buzz": 0,
  "hair.crest": 4,
  "hair.crop": 0.5,
  "hair.fluffy_curls": 3.75,
  "hair.high_ponytail": 2.5,
  "hair.long_curls": 4,
  "hair.long_ponytail": 2.75,
  "hair.long_straight": 3.75,
  "hair.long_wavy": 4,
  "hair.messy_bun": 2,
  "hair.pixie": 3.75,
  "hair.short_bob": 3.5,
  "hair.short_side": 2.5,
  "hair.shoulder_wavy": 4,
  "hair.side_part": 1.75,
  "hair.slick_back": 1.25,
  "hair.spiky": 3.5,
  "hair.swept": 3.75,
  "hair.tousled": 4.25,
  "hair.twin_puffs": 2.5,
  "hair.twin_tails": 2.5,
  "hair.undercut": 2,
  "groom.fluffy_curls": 3.75,
  "groom.high_ponytail": 2.5,
  "groom.twin_puffs": 2.5,
  "groom.twin_tails": 3.75,
};

/** The lift of a small hat over this hair, in voxels. */
export const smallHatLift = (hair: string | undefined) =>
  (hair && LIFT[hair]) || 0;

/** Raises a hat. The model stays as it is. */
export function fitSmallHat(meshes: readonly AbstractMesh[]) {
  const parts = meshes.flatMap((mesh) => {
    const points =
      mesh instanceof Mesh && mesh.getVerticesData(VertexBuffer.PositionKind);
    return points ? [{ mesh, points: Float32Array.from(points) }] : [];
  });
  let lift = 0;
  return (next: number) => {
    if (next === lift) return;
    lift = next;
    for (const { mesh, points } of parts) {
      mesh.makeGeometryUnique();
      mesh.setVerticesData(
        VertexBuffer.PositionKind,
        points.map((v, i) => (i % 3 === 1 ? v + lift / 32 : v)),
      );
    }
  };
}
