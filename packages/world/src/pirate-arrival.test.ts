import { it, expect, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./space-witness", () => ({ stationIdentifies: vi.fn() }));
import { stationIdentifies } from "./space-witness";
import { arrivalCheck } from "./pirate-arrival";
it("checks the arriving pilot once, only after a stop and positive contact", () => {
  let record = { pirateStart: true, watchCleared: false };
  const update = vi.fn((next) => (record = next));
  const ctx = {
    db: {
      characterBackground: {
        characterId: {
          find: (id: string) => (id === "pilot" ? record : undefined),
          update,
        },
      },
    },
  } as never;
  const request = (id = "pilot", vx = 0, planId = "keystone") =>
    arrivalCheck(
      ctx,
      id,
      { stationId: "a", planId },
      { shipId: "ship", vx, vy: 0 },
    );
  request("other", 12);
  request("pilot", 12, "tumbe");
  expect(() => request("pilot", 12)).toThrow(/turn back/);
  expect(() => request()).toThrow(/contact/);
  expect(update).not.toHaveBeenCalled();
  vi.mocked(stationIdentifies).mockReturnValue(true);
  request();
  request("pilot", 12);
  expect(update).toHaveBeenCalledTimes(1);
});
