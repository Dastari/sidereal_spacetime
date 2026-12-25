import { expect, test, vi } from "vitest";
const compiled = vi.hoisted(() => ({ times: 0 }));
vi.mock("@sidereal/sim/construction-transactions", async (original) => {
  const real =
    await original<typeof import("@sidereal/sim/construction-transactions")>();
  return {
    ...real,
    compileConstruction: (
      ...args: Parameters<typeof real.compileConstruction>
    ) => (compiled.times++, real.compileConstruction(...args)),
  };
});
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { createWorldTestContext } from "./module-test-harness";
import { installPrefabShip, prepareShipDesign } from "./prefab-ship-authority";

test("a design is made ready in parts, and its first ship then compiles nothing", () => {
  const w = createWorldTestContext({ rngSeed: 98_401 }),
    prefabId = "rj.s.jackal-plan";
  compiled.times = 0;
  let parts = 1;
  for (; !prepareShipDesign(prefabId); parts++) {
    // Never two of the long parts in one world step.
    expect(compiled.times).toBeLessThanOrEqual(1);
    if (compiled.times) compiled.times = 0;
  }
  expect(parts).toBeGreaterThan(3);
  compiled.times = 0;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (const x of [40_000, 43_000])
      installPrefabShip(
        ctx as never,
        undefined,
        {
          prefabId,
          pose: { kind: "at", systemId: HOME_SYSTEM, x, y: 40_000, heading: 0 },
        },
        { boardActor: false, unowned: true },
      );
  });
  expect(compiled.times).toBe(0);
});
