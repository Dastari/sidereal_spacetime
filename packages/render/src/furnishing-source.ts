import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  isWayfarerGameplay,
  WAYFARER_GAMEPLAY_OBJECTS,
} from "@sidereal/content/wayfarer-authored-gameplay";
import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";

/** Default authored placement, including the profile's shift, before saved user offsets. */
export function furnishingSources(
  doc?: ShipPrefabDocumentV1,
  catalog?: import("@sidereal/content/ship-prefab").PrefabComponentCatalog,
) {
  if (doc && catalog && !isWayfarerGameplay(doc))
    return prefabShipObjects(doc, catalog)
      .filter((o) => o.designId === "cargo.standard.medium")
      .map((o) => ({ object: o.sourceId, min: o.min, max: o.max }));
  return doc &&
    (isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc))
    ? wayfarerAccessObjects(WAYFARER_GAMEPLAY_OBJECTS)
    : WAYFARER_GAMEPLAY_OBJECTS;
}
