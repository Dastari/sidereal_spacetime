import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { CW_CUTTER, CW_PATROL, WATCH_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { berthOffers } from "@sidereal/sim/station-docking";
import { isWatchShip } from "./faction-relations";
import { trustedPrefabTemplate } from "./prefab-ship-authority";
import { shipPrefabBinding } from "./ship-logic";
import { shipDockingProfile } from "./station-berths";

const EARLIER = [CW_PATROL, CW_CUTTER];
const instances = new Map(
  [...WATCH_SHIPS, ...EARLIER].map((ship) => [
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

test.each(["cw.s.patrol-plan", "cw.m.cutter-plan"])(
  "%s fits every collar of Keystone",
  (id) => {
    expect(
      offers(id)
        .filter(({ kind, state }) => kind === "collar" && state === "free")
        .map(({ berthId }) => berthId),
    ).toEqual(["N1", "N2", "N3", "N4"]);
  },
);

test("a ship of the Watch is known by its design, also one of an earlier design", () => {
  for (const { id } of [...WATCH_SHIPS, ...EARLIER])
    expect(isWatchShip({ db }, id)).toBe(true);
  expect(isWatchShip({ db }, "other")).toBe(false);
});
