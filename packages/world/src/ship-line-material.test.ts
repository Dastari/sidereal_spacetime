import { expect, it } from "vitest";
import * as worldModule from "./index";
import {
  deriveDefaultPrefabServiceGraph,
  type PersistedServiceRouteInput,
} from "@sidereal/sim/ship-service-routes";
import { lineBill } from "@sidereal/sim/service-laying";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { prefabBindingOf } from "./combat-damage";
import { keepFreight } from "./station-freight";

const STATION = "line-station";

it("a line costs material by the metre, all of it comes back, and the standard lines pay nothing out", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const session = world.connectDevPlayer("line-layer"),
    { characterId: me, shipId } = world.enterPlayer(session, "LineLayer"),
    db = () => world.harness.db as any,
    operator = (run: (ctx: any) => void) =>
      world.harness.withReducerTx(world.operatorAuth, run);
  operator((ctx) =>
    ctx.db.stationBerthClaim.insert({
      shipId,
      stationId: STATION,
      berthKey: `${STATION}/a`,
      berthId: "a",
      wantedBerthId: "",
      entryId: "",
      kind: "collar",
      characterId: me,
      phase: "docked",
      collarM: 0,
      shiftM: 0,
      fromX: 0,
      fromY: 0,
      fromVx: 0,
      fromVy: 0,
      fromHeading: 0,
      fromOmega: 0,
      toX: 0,
      toY: 0,
      toHeading: 0,
      moveSeconds: 0,
      collarOut: true,
      doorOpened: false,
      queuedMicros: 0n,
      expiresMicros: 0n,
      phaseMicros: 0n,
      revision: 1n,
    }),
  );
  const { doc, catalog } = prefabBindingOf(
      db().constructionInstance.id.find(shipId),
    )!,
    standard = deriveDefaultPrefabServiceGraph(doc, catalog);
  let ops = 0;
  const lay = (routes: readonly PersistedServiceRouteInput[]) =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.commitShipServiceGraph(ctx, {
        shipId,
        routesJson: JSON.stringify(routes),
        feedthroughsJson: JSON.stringify(
          routes.length ? standard.feedthroughs : [],
        ),
        expectedGraphRevision:
          ctx.db.shipServiceGraphState.shipId.find(shipId)?.revision ?? 0n,
        operationId: `lay-${++ops}`,
      }),
    );
  const wire = () =>
    [...db().stationFreight.by_character.filter(me)].find(
      (r: any) => r.definitionId === "wire",
    )?.quantity ?? 0;

  const second = {
      ...standard.routes.find((r) => r.networkKind === "power")!,
      routeId: "line-1",
    },
    more = [...standard.routes, second],
    price =
      lineBill({ ...standard, routes: more }).wire! - lineBill(standard).wire!;
  expect(price).toBeGreaterThan(0);

  expect(() => lay(more)).toThrow(/You still need \d+ Wiring/);
  expect([...db().shipServiceRoute.by_ship.filter(shipId)]).toHaveLength(0);

  operator((ctx) =>
    keepFreight(
      ctx,
      ctx.db.character.id.find(me),
      STATION,
      "wire",
      "common",
      50,
    ),
  );
  lay(more);
  expect(wire()).toBe(50 - price);
  // The same plan again is paid already.
  lay(more);
  expect(wire()).toBe(50 - price);
  lay(standard.routes);
  expect(wire()).toBe(50);
  // Fewer lines than the ship came with: that is no way to earn wire.
  lay([second]);
  expect(wire()).toBe(50);
  lay([]);
  expect(wire()).toBe(50);
});
