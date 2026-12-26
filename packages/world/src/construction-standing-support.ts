import type { Gantry } from "@sidereal/content/gantry";
import { holdTread, holdSegments, gantryTread } from "@sidereal/sim/gantry";
import {
  shipToPlanMetres,
  planToShipMetres,
} from "@sidereal/sim/prefab-deck-objects";
import { sharedShipPrefab } from "@sidereal/content/ship-prefab";
interface Instance {
  id: string;
  blueprintSha256: string;
  documentJson: string;
  idMapJson: string;
}
interface AcceptedStandingScope {
  actor: { id: string; shipId: string; localX: number; localY: number };
  location: {
    visitId?: string;
    gantryVisit?: string;
    characterId: string;
    instanceId: string;
    deckId: string;
  };
  instance: Instance;
  deck: { id: string; instanceId: string; elevation: number };
}

/** Read the installed geometry once per revision, including for visitors.
 * A signature change invalidates both the support and its collision rails. */
function serviceWalk(source: string) {
  if (!source.includes('"tallHold"')) return;
  const { prefab } = JSON.parse(source);
  if (!prefab?.document) return;
  const doc = sharedShipPrefab(prefab.document, prefab.catalog);
  if (!doc.rooms.some((r) => r.tallHold)) return;
  const local = planToShipMetres(doc);
  return {
    plan: shipToPlanMetres(doc),
    above: holdSegments(true, local),
    below: holdSegments(false, local),
  };
}
const known = new Map<
  string,
  { source: string; walk: ReturnType<typeof serviceWalk> }
>();
export function shipServiceWalk(
  instance: Pick<Instance, "id" | "documentJson">,
) {
  const { id, documentJson: source } = instance;
  const current = known.get(id);
  if (current?.source === source) return current.walk;
  if (known.size >= 32) known.clear();
  const walk = serviceWalk(source);
  known.set(id, { source, walk });
  return walk;
}

/** From the deck datum up to the top of the native floor plates. */
export const FLOOR_PLATE_M = 6 / 32;
/** Standing height on an accepted deck: the native floor top above the deck
 * datum. The port service walk is measured from this floor. */
export function createConstructionStandingSupport() {
  return (scope: AcceptedStandingScope): number => {
    const { actor, location, instance, deck } = scope;
    if (
      location.characterId !== actor.id ||
      actor.shipId !== instance.id ||
      location.instanceId !== instance.id ||
      location.deckId !== deck.id ||
      deck.instanceId !== instance.id ||
      ![actor.localX, actor.localY, deck.elevation].every(Number.isFinite)
    )
      throw Error(
        "Standing support: matching accepted actor/visit/deck required",
      );
    const floor = deck.elevation + FLOOR_PLATE_M;
    // On entry the server pins the stair profile for this visit. This keeps every
    // height/reach check independent of the factory simulation and its clock.
    const prefix = location.visitId + "/walk/";
    if (location.gantryVisit?.startsWith(prefix)) {
      const g: Gantry = JSON.parse(location.gantryVisit.slice(prefix.length));
      const { localX: x, localY: y } = actor;
      const [l, b, r, t] = g.stairs[0]!.rect;
      if (x >= l && x <= r && y >= b && y <= t)
        return floor + gantryTread(g, 0, x, y);
      if (g.floors.some(([l, b, r, t]) => x >= l && x <= r && y >= b && y <= t))
        return floor + g.heightM;
    }
    if (
      deck.elevation === 0 &&
      location.gantryVisit &&
      location.gantryVisit === location.visitId
    ) {
      const walk = shipServiceWalk(instance);
      if (walk)
        return (
          floor + holdTread(...walk.plan([actor.localX, actor.localY]), true)
        );
    }
    return floor;
  };
}
