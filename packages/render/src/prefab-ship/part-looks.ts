/**
 * Outside parts with new shapes (issue #885): models of their own in place of the kit's, on the same
 * mounting plane. The small main engines are shorter and say where their exhaust leaves (#990). Their surfaces have the names of the kit's, so coat and paint
 * reach them as before.
 */
import { technologyOf } from "@sidereal/content/technology";
import { jumpPartModel } from "@sidereal/content/jump-parts";
import { hasShipHead, wholeHeadModel } from "@sidereal/content/ship-cameras";
import { assetSha256 } from "../asset-digest";
import manifest from "./part-looks.json";
import {
  fleetBytes,
  fleetModel,
  fleetUrl,
  fleetPieces,
} from "./fleet-components";

import { pinnedModel } from "./pinned-models";

const pins = new Map(manifest.pieces.map((pin) => [pin.part, pin]));
export const partsWithLook: ReadonlySet<string> = new Set(pins.keys());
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

/** The model that a ship shows for one part, for places that show the part alone: a shop, the
 * systems window. */
export async function shownPart(definitionId: string, miniature = false) {
  const kit = fleetModel(definitionId);
  const jump = hasShipHead(definitionId)
    ? wholeHeadModel(definitionId)
    : kit && technologyOf(kit.id) > 1
      ? undefined
      : jumpPartModel(definitionId);
  if (jump) {
    const response = await fetch(jump);
    if (!response.ok) throw Error("Model unavailable: " + jump);
    const data = new Uint8Array(await response.arrayBuffer());
    return { url: jump, sha256: await assetSha256(data), data };
  }
  if (!kit) throw Error("Missing fleet model: " + definitionId);
  // Miniatures on station shelves are the only repeated far view of an interior
  // reactor. Distant hulls omit interior equipment completely.
  if (miniature) {
    const far = fleetPieces.find((p) => p.id === "far." + kit.id);
    if (far) {
      try {
        const data = await fleetBytes(far.sha256, far.bytes);
        return { url: fleetUrl(far.sha256), sha256: far.sha256, data };
      } catch {
        // A missed derivative falls through to the same verified model as on deck.
      }
    }
  }
  const pin = pins.get(kit.id);
  if (pin)
    try {
      const url = partLookUrl(kit.id);
      const data = await pinnedModel(url, pin.sha256);
      return { url, sha256: pin.sha256, data };
    } catch (error) {
      console.warn(error);
    }
  const data = await fleetBytes(kit.sha256, kit.bytes);
  return { url: fleetUrl(kit.sha256), sha256: kit.sha256, data };
}
