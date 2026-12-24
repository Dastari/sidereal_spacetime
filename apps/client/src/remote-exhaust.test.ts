import { expect, it } from "vitest";
import { remoteExhaustByShip, remoteRedlineShips } from "./remote-exhaust";

it("groups firing thrusters per perceived ship and drops idle or invalid rows", () => {
  const rows = [
    { shipId: "a", sourceId: "mount-main-c", throttle: 0.75, redline: true },
    {
      shipId: "a",
      sourceId: "mount-rcs-bow-s#fore",
      throttle: 0.125,
      redline: true,
    },
    { shipId: "b", sourceId: "mount-main-c", throttle: 0, redline: true },
    { shipId: "b", sourceId: "mount-main-p", throttle: Number.NaN },
    { shipId: "c", sourceId: "mount-main-c", throttle: 3, redline: false },
  ];
  const byShip = remoteExhaustByShip(rows);
  expect([...byShip.keys()]).toEqual(["a", "c"]);
  expect(Object.fromEntries(byShip.get("a")!)).toEqual({
    "mount-main-c": 0.75,
    "mount-rcs-bow-s#fore": 0.125,
  });
  expect(byShip.get("c")!.get("mount-main-c")).toBe(1);
  expect([...remoteRedlineShips(rows)]).toEqual(["a"]);
});
