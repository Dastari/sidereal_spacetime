import { expect, test } from "vitest";
import {
  keptFlightDefinition,
  resolveShipFlightDefinition,
} from "./construction-flight-resolver";
import { stepWorld } from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { flightFittings, flightPart, shipPlan } from "./ship-parts-kept";
import { wakeShip } from "./ship-rest";
import { setShipEngineEnabled } from "./ship-switches";
import { rememberingRows } from "./step-memory";

/** `of` with some of its parts replaced; the tables of the test world cannot be spied on. */
const instead = (of: any, own: Record<string, unknown>): any =>
  new Proxy(own, {
    get: (_, key: string) => {
      if (key in own) return own[key];
      const value = of[key];
      return typeof value === "function" ? value.bind(of) : value;
    },
  });

test("world steps read the plan and the flight rows of a ship again only after a change, and always fly by the current ones", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_BASTION_PIN);
  const alice = w.connectDevPlayer("kept-alice"),
    { shipId } = w.enterPlayer(alice, "Alice"),
    { db } = w.harness as any;
  const timer = [...db.movementTimer.iter()][0];
  /** One step in which the ship is awake: how often it read each of the long rows of the ship. */
  const stepReads = () => {
    const reads: Record<string, number> = {};
    w.advanceMicros(50_000n);
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      wakeShip(ctx.db, shipId);
      const counted = (name: string, index: string, how: string) => ({
        [name]: instead(ctx.db[name], {
          [index]: instead(ctx.db[name][index], {
            [how]: (id: string) => {
              reads[name] = (reads[name] ?? 0) + 1;
              return ctx.db[name][index][how](id);
            },
          }),
        }),
      });
      const db = instead(ctx.db, {
        ...counted("constructionInstance", "id", "find"),
        ...counted("constructionFlightCompiled", "shipId", "find"),
        ...counted("constructionFlightFitting", "by_ship", "filter"),
        ...counted("shipPowerDevice", "by_ship", "filter"),
      });
      stepWorld(instead(ctx, { db }), { scheduledMessage: timer } as never);
    });
    return reads;
  };
  /** What a step would fly by, and what the rows in the database say. */
  const definitions = () => {
    const reader = {
      binding: (id: string) => db.constructionFlightBinding.shipId.find(id),
      compiled: (id: string) => db.constructionFlightCompiled.shipId.find(id),
      fittings: (id: string) => db.constructionFlightFitting.by_ship.filter(id),
      constructionInstanceExists: () => true,
      currentInstanceRevision: (id: string) =>
        db.constructionInstance.id.find(id)?.revision,
      dirty: (id: string) => !!db.constructionFlightDirty.shipId.find(id),
    };
    const kept = () =>
      rememberingRows(db, () =>
        keptFlightDefinition(
          {
            ...reader,
            binding: (id) => flightPart(db, "constructionFlightBinding", id),
            compiled: (id) => flightPart(db, "constructionFlightCompiled", id),
            fittings: (id) => flightFittings(db, id),
            currentInstanceRevision: (id) => shipPlan(db, id)?.revision,
          },
          shipId,
        ),
      );
    return {
      now: resolveShipFlightDefinition(reader, shipId),
      kept: kept(),
      again: kept(),
    };
  };
  w.stepWorldTicks(40);
  const first = definitions();
  expect(first.now.status).toBe("ready");
  expect(first.kept).toEqual(first.now);
  expect(first.again).toBe(first.kept);
  stepReads();
  // Nobody flies it, so it goes to rest again, and that alone asks the database (`computeFlightKey`).
  const atRest = {
    constructionInstance: 1,
    constructionFlightCompiled: 1,
    constructionFlightFitting: 1,
  };
  expect(stepReads()).toEqual(atRest);

  const engine = [...db.shipPowerDevice.by_ship.filter(shipId)].find((d) =>
    /-drive\.|rcs-thruster\./.test(d.definition),
  );
  w.harness.withReducerTx(alice.auth, (ctx) =>
    setShipEngineEnabled(ctx, {
      shipId,
      mountId: engine.mountId.replace(/^mount:/, ""),
      enabled: false,
    }),
  );
  w.stepWorldTicks(3);
  const off = definitions();
  expect(off.now).not.toEqual(first.now);
  expect(off.kept).toEqual(off.now);
  expect(stepReads()).toEqual(atRest);
});
