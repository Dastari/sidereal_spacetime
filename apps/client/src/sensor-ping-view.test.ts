import { expect, it } from "vitest";
import { createSensorPingView } from "./sensor-ping-view";

const row = {
  ...{ id: "p", shipId: "s", systemId: "home", x: 1, y: 2 },
  ...{ startMicros: 5_000_000n, rangeM: 900, speedMs: 400, holdSeconds: 3.75 },
};

it("a ping begins once, runs on when its row is gone, and does not begin again", () => {
  const view = createSensorPingView();
  const read = (rows: (typeof row)[], ms: number, serverS = 5.5) =>
    view.read(rows, "home", ms, () => serverS);
  // Half a second old when it came.
  expect(read([row], 100_000)[0]!.startMs).toBe(99_500);
  // The clock of the server is read better now, but the front does not jump.
  expect(read([row], 100_100, 5.9)[0]!.startMs).toBe(99_500);
  expect(read([], 101_000)).toHaveLength(1);
  expect(view.fronts("home", 100_500)[0]!.front).toBe(400);
  expect(view.fronts("other", 100_500)).toEqual([]);
  expect(read([row], 106_000)).toHaveLength(0);
  expect(read([row], 106_100)).toHaveLength(0);
});
