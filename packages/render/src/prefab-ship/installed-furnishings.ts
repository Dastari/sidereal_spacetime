import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import { type ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { AuthoredStudyPiece } from "@sidereal/content/wayfarer-authored-study";
import {
  shipDraftFurnishingFootprint,
  type ShipDraftFurnishing,
} from "@sidereal/sim/ship-draft-ops";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import {
  TEMPLATE_OBJECT_PIECES,
  type TemplateObjectInstance,
} from "./authored-template-objects";
import { headroom } from "./orbital-fit";

export const furnishingSources = new Map(
  ROOM_PROPS.map((p) => [p.id, "prop.props_" + p.source]),
);
for (const [id, piece] of Object.entries(TEMPLATE_OBJECT_PIECES))
  furnishingSources.set(id, piece);

/** The server reserves the rotated local envelope about its centre. Do not
 * interpret stored yaw as fixture facing or convert an item ID into a URL. */
export function installedFurnishings(
  doc: ShipPrefabDocumentV1,
  records: readonly ShipDraftFurnishing[],
  pieces: ReadonlyMap<string, AuthoredStudyPiece>,
  level: number,
) {
  const rows: TemplateObjectInstance[] = [];
  const reservations: DressedShip["objects"] = [];
  for (const f of records) {
    if (f.deckIndex !== level) continue;
    const [w, d] = shipDraftFurnishingFootprint(f);
    if (![w, d, f.x, f.y, f.yaw].every(Number.isFinite) || w <= 0 || d <= 0)
      continue;
    const c = Math.cos(f.yaw),
      s = Math.sin(f.yaw);
    const a = Math.abs(w * c) + Math.abs(d * s),
      b = Math.abs(d * c) + Math.abs(w * s);
    const localDeck = doc.decks.length === 1 ? doc.decks[0].index : level;
    const room =
      doc.rooms.find(
        ({ deck, rect: [x, y, u, v] }) =>
          deck === localDeck && f.x >= x && f.x < u && f.y >= y && f.y < v,
      )?.id ?? "";
    // Only used by the cosmetic pass. Never grant a seat, container or control.
    reservations.push({
      room,
      designId: f.objectId,
      view: "deck",
      at: [f.x - a / 2, f.y - b / 2],
      size: [a, b],
      facing: (["port", "aft", "starboard", "fore"] as const)[
        (Math.round(f.yaw / (Math.PI / 2)) + 4) % 4
      ],
      control: false,
      heightTexels: Math.floor(headroom / TEXEL),
    });
    const id =
      furnishingSources.get(f.objectId) ??
      (f.objectId.startsWith("prop.props_") ? f.objectId : undefined);
    // Legacy or custom designs still block walking. Mark their location with
    // a sealed case from the same verified kit, never an invisible obstacle.
    const piece =
      (id && pieces.get(id)) ||
      pieces.get("prop.props_workrooms.crate_small_white");
    if (!piece) continue;
    const { boundsMin: min, boundsMax: max } = piece;
    const scale = Math.min(
      1,
      w / (max[0] - min[0]),
      d / (max[1] - min[1]),
      headroom / (max[2] - min[2]),
    );
    // Let the wall pass see actual clearance above known furnishings. This
    // copy is only an input to dressing. Unknown items keep full clearance.
    if (id && piece.id === id)
      reservations[reservations.length - 1].heightTexels = Math.ceil(
        ((max[2] - min[2]) * scale) / TEXEL,
      );
    const x = ((min[0] + max[0]) * scale) / 2,
      y = ((min[1] + max[1]) * scale) / 2;
    rows.push({
      object: "installed:" + f.placementId,
      region: room,
      piece: piece.id,
      role: "equipment",
      view: "deck",
      matrix: [
        [c * scale, -s * scale, 0, f.x - c * x + s * y],
        [s * scale, c * scale, 0, f.y - s * x - c * y],
        [
          0,
          0,
          scale,
          (G.deck.floorTopTexels + localDeck * G.deck.pitchTexels) * TEXEL -
            min[2] * scale,
        ],
        [0, 0, 0, 1],
      ],
    });
  }
  return { rows, reservations };
}
