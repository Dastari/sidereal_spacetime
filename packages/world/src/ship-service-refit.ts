/** Pipes and cables that a player laid stay while the ship around them is changed (#1492). */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  linesTogether,
  ownLines,
  pipeLocks,
  pipesAfter,
  type ShipLock,
} from "@sidereal/sim/ship-refit-locks";
import {
  deriveDefaultPrefabServiceGraph,
  serviceRouteKey,
} from "@sidereal/sim/ship-service-routes";
import { prefabBindingOf } from "./combat-damage";
import type world from "./index";
import {
  bumpShipServiceGraphState,
  dirtySystemsAndFlight,
  persistedServiceRoutesOf,
} from "./ship-service-routes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];

/** Undefined while the ship has the lines of its design. */
function laidIn(db: Db, shipId: string) {
  const routes = persistedServiceRoutesOf(db, shipId);
  // Ships whose owner can change them have one deck.
  if ([...db.shipServiceFeedthrough.by_ship.filter(shipId)].length)
    throw new SenderError(
      "Pipes between decks are aboard. Take them away first, at a console of this ship",
    );
  const instance = db.constructionInstance.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!routes.length || !binding) return undefined;
  return ownLines(
    { routes, feedthroughs: [] },
    deriveDefaultPrefabServiceGraph(binding.doc, binding.catalog),
  );
}

export const locksOfPipes = (
  db: Db,
  shipId: string,
  design: ShipPrefabDocumentV1,
): ShipLock[] => {
  const laid = laidIn(db, shipId);
  return laid ? pipeLocks(design, laid.own, laid.dropped) : [];
};

/** The own lines of the ship as they will lie in the new design, or a refusal that says which room or
 * machine has to stay. */
export function pipesInDesign(
  { db }: Context,
  shipId: string,
  design: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const laid = laidIn(db, shipId);
  if (!laid) return undefined;
  const found = pipesAfter(
    ...([laid.own, design, after, catalog, laid.dropped] as const),
  );
  if ("refusal" in found) throw new SenderError(found.refusal);
  return { own: found.own, dropped: laid.dropped };
}
type Pipes = NonNullable<ReturnType<typeof pipesInDesign>>;

/** The changed ship stands: its own lines again, and standard ones for every new machine. What the
 * owner paid for the own lines stays paid. */
export function layPipes(
  ctx: Context,
  shipId: string,
  { own, dropped }: Pipes,
) {
  const { db } = ctx,
    { doc, catalog } = prefabBindingOf(
      db.constructionInstance.id.find(shipId)!,
    )!,
    had = new Map(
      [...db.shipServiceRoute.by_ship.filter(shipId)].map((r) => [r.key, r]),
    );
  for (const route of linesTogether(
    own,
    dropped,
    deriveDefaultPrefabServiceGraph(doc, catalog),
  )) {
    const { waypoints, severed: _, ...rest } = route,
      key = serviceRouteKey(shipId, route.routeId),
      old = had.get(key),
      row = { ...rest, key, shipId, waypointsJson: JSON.stringify(waypoints) };
    had.delete(key);
    // A line that was cut stays cut.
    if (old)
      db.shipServiceRoute.key.update({
        ...{ ...old, ...row, revision: old.revision + 1n },
      });
    else
      db.shipServiceRoute.insert({
        ...{ ...row, severed: false, severedByCellJson: "", revision: 1n },
      });
  }
  for (const key of had.keys()) db.shipServiceRoute.key.delete(key);
  bumpShipServiceGraphState(ctx, shipId);
  dirtySystemsAndFlight(ctx, shipId, "refit");
}
