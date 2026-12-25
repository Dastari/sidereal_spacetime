import { expect, test, vi } from "vitest";
const state = vi.hoisted(() => ({
  dirty: true,
  compiles: 0,
  power: true,
  status: "ready",
  powerStatus: "ready" as "ready" | "stale-power" | "unpowered",
}));
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./ship-power", () => ({
  prefabPowerReady: () => state.power,
  prefabPowerStatus: () => state.powerStatus,
}));
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
vi.mock("./auth", () => ({ requireGame: () => {} }));
vi.mock("./input-control", () => ({ consumeInputControl: () => true }));
vi.mock("./combat", () => ({ clearAim: () => {} }));
vi.mock("./construction-doors", () => ({ constructionCollision: () => ({}) }));
vi.mock("./construction-standing-support", () => ({
  createConstructionStandingSupport: () => () => 0,
}));
vi.mock("./construction-flight-dirty", () => ({
  commitFlightCharacter: () => {},
}));
vi.mock("./construction-flight-input", () => ({
  readConstructionFlightInput: () => ({}),
}));
vi.mock("./construction-flight-compilation", () => ({
  compileShipFlight: () => {
    state.compiles++;
    state.dirty = false;
  },
}));
vi.mock("./construction-flight-resolver", () => ({
  resolveShipFlightDefinition: () => ({
    status: state.dirty ? "rejected" : "ready",
    kind: "construction",
    computer: { installed: true, powered: true },
  }),
}));
import { Identity } from "spacetimedb";
import { constructionPilotRepository } from "./construction-pilot-authority";
test("explicit entry resolves pending walking mass; consumption readers never expand the scheduled compilation budget", () => {
  state.power = true;
  state.dirty = true;
  state.compiles = 0;
  const owner = Identity.fromString("1".repeat(64));
  const ctx: any = {
    sender: owner,
    databaseIdentity: Identity.fromString("2".repeat(64)),
    db: {
      character: { id: { find: () => ({ owner }) } },
      constructionFlightDirty: {
        shipId: { find: () => (state.dirty ? { shipId: "ship" } : undefined) },
      },
      constructionFlightCompiled: {
        shipId: { find: () => ({ status: state.status }) },
      },
    },
  };
  expect(
    constructionPilotRepository(ctx, "actor").hasOperationalFlight("ship"),
  ).toBe(false);
  expect(state.compiles).toBe(0);
  expect(
    constructionPilotRepository(ctx, "actor", true).hasOperationalFlight(
      "ship",
    ),
  ).toBe(true);
  expect(state.compiles).toBe(1);
  expect(
    constructionPilotRepository(ctx, "actor", true).hasOperationalFlight(
      "ship",
    ),
  ).toBe(true);
  expect(state.compiles).toBe(1);
  // A ship refused by an older release is tried again when somebody takes the helm.
  state.status = "rejected";
  constructionPilotRepository(ctx, "actor", true).hasOperationalFlight("ship");
  constructionPilotRepository(ctx, "actor").hasOperationalFlight("ship");
  expect(state.compiles).toBe(2);
  state.status = "ready";
});

test("command consumption fails closed on stale power before any pending flight compile", () => {
  state.power = false;
  state.powerStatus = "stale-power";
  state.dirty = true;
  state.compiles = 0;
  const owner = Identity.fromString("1".repeat(64));
  const ctx: any = {
    sender: owner,
    databaseIdentity: Identity.fromString("2".repeat(64)),
    db: { character: { id: { find: () => ({ owner }) } } },
  };
  const repo = constructionPilotRepository(ctx, "actor", true);
  expect(repo.hasOperationalFlight("ship")).toBe(false);
  expect(repo.operationalFlightFailure?.("ship")).toBe("stale-power");
  expect(state.compiles).toBe(0);

  state.powerStatus = "unpowered";
  expect(repo.operationalFlightFailure?.("ship")).toBe("unpowered");
  expect(state.compiles).toBe(0);

  state.power = true;
  state.powerStatus = "ready";
});
