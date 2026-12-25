import { expect, it } from "vitest";
import * as worldModule from "./index";
import {
  deriveDefaultPrefabServiceGraph,
  type PersistedServiceRouteInput,
} from "@sidereal/sim/ship-service-routes";
import { lineBill } from "@sidereal/sim/service-laying";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { prefabBindingOf } from "./combat-damage";
import {
  designAfter,
  matchStorage,
  moveStorage,
  nextRevision,
  rebuild,
  settleStorage,
  shipInBerth,
} from "./ship-build";
import { keepFreight } from "./station-freight";

const STATION = "line-station";

function atStation() {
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
    ...standard.routes.find((r) => r.toNodeId === "mount:battery")!,
    routeId: "line-1",
  };
  return {
    ...{ world, db, me, shipId, standard, second },
    ...{ operator, lay, wire },
  };
}

it("a line costs material by the metre, all of it comes back, and the standard lines pay nothing out", () => {
  const { db, me, shipId, standard, second, operator, lay, wire } = atStation(),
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

it("own lines stay when the ship is changed elsewhere, and say which machine has to stay (#1492)", () => {
  const { world, db, me, shipId, standard, second, operator, lay } =
      atStation(),
    routes = () => [...db().shipServiceRoute.by_ship.filter(shipId)] as any[],
    route = (id: string) => routes().find((r) => r.routeId === id);
  operator((ctx) => {
    const owner = ctx.db.character.id.find(me);
    keepFreight(ctx, owner, STATION, "wire", "common", 50);
  });
  // One more cable to the battery, and none at all to the sensor.
  lay([
    ...standard.routes.filter((r) => r.routeId !== "auto-power-sensor"),
    second,
  ]);
  const laid = route("line-1");
  operator((ctx) =>
    ctx.db.shipServiceRoute.key.update({ ...laid, severed: true }),
  );
  const refit = (commands: VesselCommand[]) =>
    operator((ctx) => {
      const actor = ctx.db.character.id.find(me),
        berthed = shipInBerth(ctx, actor, "", shipId, {
          requireStation: false,
          allowDamage: true,
        }),
        after = designAfter(berthed, commands),
        storage = matchStorage(ctx, berthed, after);
      moveStorage(ctx, berthed, storage);
      rebuild(
        ...([ctx, actor, berthed, after] as const),
        nextRevision(berthed.instance, "refit"),
      );
      settleStorage(ctx, berthed, storage);
    });
  // The hull grows aft, so that the middle of the ship moves, and gets a machine.
  refit([
    { do: "hull-add", cell: [-1, -4] },
    {
      ...{ do: "place", id: "new", what: "battery.sm" },
      ...{ at: [10, 3], turn: "fore" },
    },
  ]);
  const { doc } = prefabBindingOf(db().constructionInstance.id.find(shipId))!,
    [from] = second.waypoints,
    now = JSON.parse(route("line-1").waypointsJson);
  expect(doc.mounts.some((m) => m.id === "new")).toBe(true);
  expect(now[0]).toEqual([from![0], from![1] + 0.5]);
  expect(route("line-1").severed).toBe(true);
  expect(route("auto-power-new")).toBeTruthy();
  expect(route("auto-power-sensor")).toBeUndefined();

  const before = routes();
  expect(() => refit([{ do: "remove", id: "battery" }])).toThrow(
    "One of your own pipes or cables ends at this machine",
  );
  expect(routes()).toEqual(before);
});
