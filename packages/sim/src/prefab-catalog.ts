/**
 * Component catalogs the authority accepts for prefab ships, by revision string. New ships are
 * spawned against the current SHIPS-COMPONENTS catalog only (the spawner pins it). Instances that
 * were spawned against an earlier revision keep reading that revision's stats, so their stored
 * blueprint, layout and flight pins stay valid until an explicit migration (re-assign or refit);
 * they never silently validate against different stats.
 */
import {
  prefabComponentCatalogAt,
  defaultPrefabComponentCatalog,
} from "@sidereal/content/ship-prefab-catalog";
import {
  SHIP_BUILD_CATALOG_REVISION,
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISION,
  SHIP_COMPONENT_CATALOG_REVISIONS,
} from "@sidereal/content/ship-components-source";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { isJumpPart } from "@sidereal/content/jump-parts";
import { technologyOf } from "@sidereal/content/technology";
import {
  catalogBaseRevision,
  composedCatalogSnapshot,
  composedPrefabComponentCatalog,
  isComposedCatalogPin,
  registerComponentCatalogSnapshot,
  snapshotPin,
} from "./component-catalogs";

export function prefabComponentCatalogFor(
  revision: string,
): PrefabComponentCatalog {
  const current = defaultPrefabComponentCatalog();
  if (revision === current.revision) return current;
  // Registry-composed catalogue (X-3b): `ship-components-v1@N+<hash>`.
  const composed = composedPrefabComponentCatalog(revision);
  if (composed) return composed;
  const legacy = SHIP_COMPONENT_CATALOG_REVISIONS.find(
    (r) => revision === `${SHIP_COMPONENT_CATALOG_ID}@${r}`,
  );
  if (legacy === undefined)
    throw Error(`Unsupported prefab component catalog ${revision}`);
  return prefabComponentCatalogAt(legacy);
}

/**
 * The list a player builds with (#1203): the ship's own one with the jump drive and its tanks added,
 * and the better technologies once they are open.
 * Everything else is the same in both. Ships on a list before revision 4 have other figures and stay
 * on theirs, without a jump drive. The ship itself changes over only when such a part goes in: see
 * `catalogAfterBuild`.
 */
export function shipBuildCatalogFor(pin: string): PrefabComponentCatalog {
  const base = catalogBaseRevision(pin);
  if (
    base < SHIP_COMPONENT_CATALOG_REVISION ||
    base >= SHIP_BUILD_CATALOG_REVISION
  )
    return prefabComponentCatalogFor(pin);
  if (!isComposedCatalogPin(pin))
    return prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION);
  const { components, removed } = composedCatalogSnapshot(pin);
  const next = snapshotPin({
    base: SHIP_BUILD_CATALOG_REVISION,
    // The registry only knows the drive as the plan it was before.
    components: components.filter((c) => !isJumpPart(c.id)),
    removed: removed.filter((id) => !isJumpPart(id)),
  });
  registerComponentCatalogSnapshot(next.pin, next.canonical);
  return prefabComponentCatalogFor(next.pin);
}

/** The list a ship stands on once it has been built to `after`. */
export const catalogAfterBuild = (
  pin: string,
  after: ShipPrefabDocumentV1,
): PrefabComponentCatalog =>
  after.mounts.some(
    (m) => isJumpPart(m.component) || technologyOf(m.component) > 1,
  )
    ? shipBuildCatalogFor(pin)
    : prefabComponentCatalogFor(pin);
