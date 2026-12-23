import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", () => {
  const chain: unknown = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
import { WATCH_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { berthOffers } from "@sidereal/sim/station-docking";
import { isWatchShip } from "./faction-relations";
import { trustedPrefabTemplate } from "./prefab-ship-authority";
import { shipPrefabBinding } from "./ship-logic";
import { shipDockingProfile } from "./station-berths";

const instances = new Map(
  WATCH_SHIPS.map((ship) => [
    ship.id,
    {
      id: ship.id,
      revision: 1n,
      blueprintId: trustedPrefabTemplate(ship.id).blueprintRevisionId,
      documentJson: JSON.stringify(
        prefabConstructionDocument(ship, defaultPrefabComponentCatalog()),
      ),
    },
  ]),
);
const db = {
  constructionInstance: { id: { find: (id: string) => instances.get(id) } },
} as never;

const offers = (id: string) =>
  berthOffers(KEYSTONE_PLAN, shipDockingProfile(shipPrefabBinding(db, id)!), {
    taken: new Set(),
    closed: new Set(),
  });

test("the patrol ship fits every collar of Keystone", () => {
  expect(
    offers("cw.s.patrol")
      .filter(({ kind, state }) => kind === "collar" && state === "free")
      .map(({ berthId }) => berthId),
  ).toEqual(["N1", "N2", "N3", "N4"]);
  // Like the Orion Crest it is built on, the cutter has no working airlock yet.
  expect(
    offers("cw.m.cutter").filter(
      ({ kind, state }) => kind === "collar" && state === "free",
    ),
  ).toEqual([]);
});

test("a ship of the Watch is known by its design", () => {
  for (const { id } of WATCH_SHIPS) expect(isWatchShip({ db }, id)).toBe(true);
  expect(isWatchShip({ db }, "other")).toBe(false);
});
