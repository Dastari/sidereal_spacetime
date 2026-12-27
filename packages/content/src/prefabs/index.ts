/**
 * Registered developer ships. Grammar presets are editable Shipyard data; authored
 * gameplay profiles remain exact code-owned trial ships outside the grammar editor.
 */
import { isShipLamp } from "../ship-lamps";
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import { AU_CATHEDRAL, AU_CRESCENT, AU_LUMEN } from "./aurelian";
import { FED_BASTION, FED_CREST, FED_WREN } from "./federation";
import { CRY_SHARD, IND_MULE } from "./frontier";
import { RJ_JACKAL, RJ_MARAUDER, RJ_MAW } from "./riftjack";
import { HULL_ACCESS_SOURCE } from "../hull-access-profile";
import { FEDERATION_FLEET } from "./federation-fleet";
import { top } from "./builders";
import { FED_SENTINEL } from "./sentinel";
export { FED_SENTINEL };
import { CW_CUTTER, CW_PATROL, WATCH_SHIPS } from "./common-watch";
import { WAYFARER_ACCESS_SOURCE } from "../wayfarer-access-profile";
import { WAYFARER_PLAN } from "./wayfarer-plan";
import { PETREL_PLAN } from "./petrel-plan";
import { CREST_PLAN } from "./crest-plan";
import { KESTREL_PLAN } from "./kestrel-plan";
import { BASTION_PLAN } from "./bastion-plan";
import { WREN_PLAN } from "./wren-plan";
import { LUMEN_PLAN } from "./lumen-plan";
import { CRESCENT_PLAN } from "./crescent-plan";
import { CATHEDRAL_PLAN } from "./cathedral-plan";
import { MULE_PLAN } from "./mule-plan";
import { SHARD_PLAN } from "./shard-plan";
import { MARAUDER_PLAN } from "./marauder-plan";
import { HERON_PLAN } from "./heron-plan";
import { ALBATROSS_PLAN } from "./albatross-plan";
import { JACKAL_PLAN } from "./jackal-plan";
import { MAW_PLAN } from "./maw-plan";
import { LANTERN_PLAN } from "./lantern-plan";
import { LONG_WATCH_PLAN } from "./long-watch-plan";
import { SHUTTLE_PLAN } from "./shuttle-plan";
import { STATION_CORE_PLAN } from "./station-core";
import { OWN_STATION_PLAN } from "./own-station-plan";
import { FACTION_SHUTTLES } from "./faction-shuttles";
import { SNUB_FIGHTERS } from "./snub-fighters";
export {
  ALBATROSS_PLAN,
  PETREL_PLAN,
  CREST_PLAN,
  KESTREL_PLAN,
  BASTION_PLAN,
  HERON_PLAN,
  JACKAL_PLAN,
  CRESCENT_PLAN,
  CATHEDRAL_PLAN,
  MULE_PLAN,
  SHARD_PLAN,
  LUMEN_PLAN,
  MARAUDER_PLAN,
  MAW_PLAN,
  WAYFARER_PLAN,
  WREN_PLAN,
  LANTERN_PLAN,
  LONG_WATCH_PLAN,
  SHUTTLE_PLAN,
  FACTION_SHUTTLES,
  SNUB_FIGHTERS,
  OWN_STATION_PLAN,
  STATION_CORE_PLAN,
};
export {
  CW_CUTTER,
  CW_PATROL,
  SHIP_LIGHT_BARS,
  WATCH_SHIPS,
  WATCH_SHIP_SUCCESSORS,
} from "./common-watch";
export {
  FEDERATION_FLEET,
  FEDERATION_FLEET_ACCESS,
  accessPortGeometry,
  fleetAccessAuthorPoint,
  fleetAccessPhysicalGeometry,
} from "./federation-fleet";

/** Designs no new ship is made from. They resolve by id while ships of theirs still fly. */
export const RETIRED_SHIPS: readonly ShipPrefabDocumentV1[] = [
  FED_WREN,
  CW_PATROL,
  CW_CUTTER,
];

export const PREFAB_SHIPS: readonly ShipPrefabDocumentV1[] = [
  WREN_PLAN,
  FED_CREST,
  FED_BASTION,
  RJ_JACKAL,
  RJ_MARAUDER,
  RJ_MAW,
  AU_LUMEN,
  AU_CRESCENT,
  AU_CATHEDRAL,
  IND_MULE,
  CRY_SHARD,
  HULL_ACCESS_SOURCE,
  ...FEDERATION_FLEET,
];

/**
 * Plans whose outside is not built yet. They resolve by id and draw like any ship; nothing builds or
 * sells them, and only an operator issues the ones that have a pin.
 */
export const SHIP_PLANS: readonly ShipPrefabDocumentV1[] = [
  WAYFARER_PLAN,
  PETREL_PLAN,
  CREST_PLAN,
  KESTREL_PLAN,
  BASTION_PLAN,
  LUMEN_PLAN,
  CRESCENT_PLAN,
  CATHEDRAL_PLAN,
  MULE_PLAN,
  SHARD_PLAN,
  MARAUDER_PLAN,
  HERON_PLAN,
  ALBATROSS_PLAN,
  MAW_PLAN,
  JACKAL_PLAN,
  LANTERN_PLAN,
  LONG_WATCH_PLAN,
  SHUTTLE_PLAN,
  ...FACTION_SHUTTLES,
  ...SNUB_FIGHTERS,
];

/** Stations that a player can own. They are vessels without engines that stay where they are put. */
export const STATION_PLANS: readonly ShipPrefabDocumentV1[] = [
  OWN_STATION_PLAN,
];

/** Shuttles and fighters: a drydock can make them, but no shop sells one yet. */
export const SMALL_CRAFT: readonly ShipPrefabDocumentV1[] = [
  SHUTTLE_PLAN,
  ...FACTION_SHUTTLES,
  ...SNUB_FIGHTERS,
];

/** The small shuttles, one of each make. */
export const SHUTTLES: readonly string[] = [
  SHUTTLE_PLAN,
  ...FACTION_SHUTTLES,
].map(({ id }) => id);

/** Templates expressible and editable with the ordinary Shipyard grammar tools. */
export const EDITABLE_PREFAB_SHIPS = PREFAB_SHIPS.filter(
  (ship) => !ship.authoredGameplay,
);

/** Small ships offered to the owner as starter candidates (one per faction). */
export const STARTER_CANDIDATES: readonly string[] = [
  WREN_PLAN.id,
  "rj.s.jackal",
  "au.s.lumen",
];

// Operator refit only. Unversioned callers and new spawns retain the stock ship.
export const BASTION_REPAIR_FIT: ShipPrefabDocumentV1 = {
  ...FED_BASTION,
  revision: 6,
  mounts: [...FED_BASTION.mounts, top("repair", "drone-bay.lg", [12, 1])],
};
export function prefabById(
  id: string,
  revision?: bigint,
): ShipPrefabDocumentV1 | undefined {
  if (
    id === BASTION_REPAIR_FIT.id &&
    revision === BigInt(BASTION_REPAIR_FIT.revision)
  )
    return BASTION_REPAIR_FIT;
  // Range emplacements resolve for remote rendering without joining the player fleet.
  if (id === FED_SENTINEL.id) return FED_SENTINEL;
  if (id === STATION_CORE_PLAN.id) return STATION_CORE_PLAN;
  const named = (p: ShipPrefabDocumentV1) => p.id === id;
  return (
    PREFAB_SHIPS.find(named) ??
    RETIRED_SHIPS.find(named) ??
    SHIP_PLANS.find(named) ??
    STATION_PLANS.find(named)
  );
}

/**
 * The first revision with the outside of today: hull, airlocks, and the doors and buttons in the hull.
 * A design that is not listed never changed it. `older-ship-plans.test.ts` in `packages/world` compares
 * every revision that a flying ship may still have.
 */
const OUTSIDE_SINCE: Readonly<Record<string, number>> = {
  "fed.s.wren": 7,
  "fed.l.bastion": 5,
  "rj.m.marauder": 5,
  "fed.m.wayfarer": 3,
};
/** A drone bay came onto the roof with this revision (#1241); a ship of an older one has none. */
const DRONE_BAY_SINCE: Readonly<Record<string, number>> = {
  "ind.m.mule-plan": 4,
  "fed.l.albatross-plan": 3,
  "fed.l.bastion-plan": 3,
};
/** What came with it. The other two had their sensor console before. */
const ofDroneBay = (doc: ShipPrefabDocumentV1, id: string) =>
  id === "drones" || (id === "sensors" && doc.id === "ind.m.mule-plan");
/** The first revision with front lights and a spot light (#1717). The ones before look the same without them. */
const LAMPS_SINCE: Readonly<Record<string, number>> = {
  "au.l.cathedral-plan": 3,
  "au.m.crescent-plan": 4,
  "au.s.lumen-plan": 3,
  "au.s.shuttle-plan": 2,
  "au.xs.fighter-plan": 2,
  "cry.m.shard-plan": 3,
  "cry.s.shuttle-plan": 2,
  "cry.xs.fighter-plan": 2,
  "cw.m.cutter-plan": 5,
  "cw.s.patrol-plan": 3,
  "cw.s.shuttle-plan": 3,
  "cw.xs.fighter-plan": 2,
  "fed.l.albatross-plan": 3,
  "fed.l.bastion-plan": 3,
  "fed.l.kestrel-plan": 3,
  "fed.m.crest-plan": 3,
  "fed.m.heron-plan": 4,
  "fed.m.wayfarer-plan": 3,
  "fed.s.petrel-plan": 4,
  "fed.s.shuttle-plan": 3,
  "fed.s.wren-plan": 3,
  "fed.xs.fighter-plan": 2,
  "ind.m.mule-plan": 4,
  "ind.s.shuttle-plan": 3,
  "ind.xs.fighter-plan": 2,
  "rj.l.maw-plan": 3,
  "rj.m.marauder-plan": 3,
  "rj.s.jackal-plan": 3,
  "rj.s.shuttle-plan": 3,
  "rj.xs.fighter-plan": 2,
};
/** The first revision with a shield (#1881); of the Shard only its generator is new, and that stands inside. */
const SHIELD_SINCE: Readonly<Record<string, number>> = {
  "cw.m.cutter-plan": 6,
  "fed.l.albatross-plan": 4,
  "fed.m.crest-plan": 4,
  "ind.m.mule-plan": 5,
  "rj.m.marauder-plan": 4,
};
const unshielded = new WeakMap<ShipPrefabDocumentV1, ShipPrefabDocumentV1>();
function withoutShield(doc: ShipPrefabDocumentV1) {
  let plain = unshielded.get(doc);
  if (!plain) {
    const mounts = doc.mounts.filter((m) => !m.component.startsWith("shield-"));
    unshielded.set(doc, (plain = { ...doc, mounts }));
  }
  return plain;
}
const unlit = new WeakMap<ShipPrefabDocumentV1, ShipPrefabDocumentV1>();
function withoutLamps(doc: ShipPrefabDocumentV1) {
  let plain = unlit.get(doc);
  if (!plain) {
    const bay = doc.id in DRONE_BAY_SINCE;
    const mounts = doc.mounts.filter(
      (m) => !isShipLamp(m.component) && !(bay && ofDroneBay(doc, m.id)),
    );
    unlit.set(doc, (plain = { ...doc, mounts }));
  }
  return plain;
}
/**
 * The document that shows the outside of a published ship of this revision. A new revision of a plan
 * reaches the page long before the ships that fly are rebuilt to it (#1603), so an older one is found
 * too as long as its outside is the same. Inside it may differ: for a ship that one is aboard of, take
 * its own document. Undefined: this page does not know it.
 */
export function publishedPrefab(
  id: string,
  revision: bigint,
): ShipPrefabDocumentV1 | undefined {
  if (
    id === WAYFARER_ACCESS_SOURCE.id &&
    revision === BigInt(WAYFARER_ACCESS_SOURCE.revision)
  )
    return WAYFARER_ACCESS_SOURCE;
  const doc = prefabById(id, revision);
  if (!doc || revision > BigInt(doc.revision)) return undefined;
  if (revision === BigInt(doc.revision)) return doc;
  if (revision < BigInt(OUTSIDE_SINCE[id] ?? 1)) return undefined;
  const then =
    revision < BigInt(SHIELD_SINCE[id] ?? 0) ? withoutShield(doc) : doc;
  return revision < BigInt(LAMPS_SINCE[id] ?? 0) ? withoutLamps(then) : then;
}
