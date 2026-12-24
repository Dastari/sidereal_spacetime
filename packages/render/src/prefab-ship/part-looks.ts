/**
 * Outside parts with new shapes (issue #885): models of their own in place of the kit's, with the same
 * box, mounting plane and exhaust points. Their surfaces have the names of the kit's, so coat and paint
 * reach them as before.
 */
import manifest from "./part-looks.json";
import { pinnedModel } from "./pinned-models";

const pins = new Map(manifest.pieces.map((pin) => [pin.part, pin]));
export const partLookUrl = (part: string) =>
  `/assets/ship-components/${manifest.revision}/${part}.glb`;

/** The new models of those pieces that have one. A model that does not load leaves the
 * kit's in its place: a ship never fails for the look of a part. */
export async function partLooks<
  P extends { sha256: string; triangles: number; bytes: Uint8Array },
>(pieces: ReadonlyMap<string, P>): Promise<ReadonlyMap<string, P>> {
  const looks = new Map<string, P>();
  await Promise.all(
    [...pieces].map(async ([id, piece]) => {
      const pin = pins.get(id);
      if (!pin) return;
      try {
        const bytes = await pinnedModel(partLookUrl(id), pin.sha256);
        const { sha256, triangles } = pin;
        // The short engines let their exhaust out at another place than the kit's.
        const exits = "exits" in pin && { exits: pin.exits };
        looks.set(id, { ...piece, sha256, triangles, bytes, ...exits });
      } catch (error) {
        console.warn(error);
      }
    }),
  );
  return looks;
}
