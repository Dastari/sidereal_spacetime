import { expect, it } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { tradeTargets } from "./player-trade";

it("does not offer a trade to the pilot until they stand up", () => {
  const ship = {
    doc: prefabById("fed.s.wren-plan")!,
    catalog: defaultPrefabComponentCatalog(),
  };
  const [localX, localY] = prefabFlightModel(ship.doc, ship.catalog).station!;
  const actor = { id: "visitor", shipId: "ship", localX, localY };
  const pilot = {
    ...actor,
    characterId: "pilot",
    deckId: "deck",
    connected: true,
  };
  const pose = { seated: true };
  const c = {
    db: {
      currentInteriorCrew: { iter: () => [pilot] },
      visibleCrewPresentation: { characterId: { find: () => pose } },
    },
  } as unknown as DbConnection;
  expect(tradeTargets(c, actor, "deck", ship)).toHaveLength(0);
  pose.seated = false;
  expect(tradeTargets(c, actor, "deck", ship)).toHaveLength(1);
});
