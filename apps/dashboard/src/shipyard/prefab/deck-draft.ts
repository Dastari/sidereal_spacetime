import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1 as Doc,
} from "@sidereal/content/ship-prefab";
import type { ToolId } from "./keymap";
export {
  topDeck,
  projectDeck,
  addDraftDeck,
  copyDraftDeck,
  removeTopDeck,
  mergeDeck,
} from "@sidereal/sim/vessel-draft";

export const DECK_PITCH = G.deck.pitchTexels * TEXEL;
export const EXPLODED_PITCH = 3.5 * DECK_PITCH;
export function deckToolAllowed(index: number, tool: ToolId) {
  return (
    index === 0 || ["select", "erase", "hull", "room", "edge"].includes(tool)
  );
}

/** Each renderer centres its own hull. Reconcile those origins before stacking. */
export function deckOffset(
  reference: Doc,
  slice: Doc,
  index: number,
  explode: boolean,
): [number, number, number] {
  const [x, y] = prefabOrigin(reference),
    [cx, cy] = prefabOrigin(slice);
  return [y - cy, index * (explode ? EXPLODED_PITCH : DECK_PITCH), x - cx];
}
