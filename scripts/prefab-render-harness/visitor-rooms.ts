import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  AUTO_DOOR_APPROACH_M,
  compileDeckVisibilityGraph,
  computeInteriorVisibility,
  type VisibilityPortalSegment,
} from "@sidereal/sim/interior-visibility";
import type { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";

/** The rooms the server lists for a visitor at a place, with nobody else aboard. */
export function visitorRooms(
  construction: ReturnType<typeof prefabConstructionDocument>,
  doc: ShipPrefabDocumentV1,
) {
  const [ox, oy] = prefabOrigin(doc);
  const at = (p: readonly number[]) => [oy - p[1], p[0] - ox] as const;
  const transparentPortals: VisibilityPortalSegment[] = doc.edges
    .filter((e) =>
      ["wall.glazed", "window", "canopy", "canopy.upright"].includes(e.type),
    )
    .map((e) => ({ id: e.id, a: at(e.a), b: at(e.b), kind: "glazed" }));
  const graph = compileDeckVisibilityGraph(construction.layout, "deck-0", {
    transparentPortals,
  });
  return (x: number, y: number) => [
    ...computeInteriorVisibility(graph, {
      observerX: x,
      observerY: y,
      mode: "visitor_scoped",
      openDoorIds: new Set(
        graph.portals
          .filter(
            (p) =>
              Math.hypot(x - (p.a[0] + p.b[0]) / 2, y - (p.a[1] + p.b[1]) / 2) <
              AUTO_DOOR_APPROACH_M,
          )
          .map((p) => p.id),
      ),
    }).visibleRoomIds,
  ];
}
