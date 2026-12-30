import { expect, it } from "vitest";
import {
  createAutopilot,
  createAutopilotNotice,
  createShipRoute,
  flightInput,
  routeLine,
} from "./autopilot";

const order = {
  active: true,
  goalX: 0,
  goalY: 20_000,
  stage: "Cruising",
  reason: "",
};
it("shows the ship's own order over the mark, and its own command until the answer", () => {
  let now = 0;
  const helm = createAutopilot(() => now);
  helm.set("s", { x: 5, y: 5 });
  helm.follow("s", undefined);
  expect([helm.active, helm.waypoint]).toEqual([
    false,
    { scope: "s", x: 5, y: 5 },
  ]);
  helm.asked(true);
  expect([helm.active, helm.stage]).toEqual([true, "Aligning"]);
  helm.follow("s", order);
  // Somebody who takes the helm later sees the same.
  expect([helm.active, helm.stage, helm.waypoint]).toEqual([
    true,
    "Cruising",
    { scope: "s", x: 0, y: 20_000 },
  ]);
  helm.asked(false);
  expect(helm.active).toBe(false);
  helm.refused();
  expect(helm.active).toBe(true);
  // A command without an answer does not hide the ship's order for good.
  helm.asked(false);
  now = 5_000;
  expect(helm.active).toBe(true);
  // Its mark is used up where the ship was brought to it, and stays when somebody stops the flight.
  const mark = { x: order.goalX, y: order.goalY };
  for (const [reason, left] of [
    ["Stopped", { scope: "s", ...mark }],
    ["Arrived", undefined],
  ] as const) {
    helm.set("s", mark);
    helm.follow("s", order);
    helm.follow("s", { ...order, active: false, reason });
    expect(helm.waypoint).toEqual(left);
  }
});
it("moves the mark to where the server really flies, so that it is gone after the arrival", () => {
  const helm = createAutopilot(() => 0),
    // A stage of the flight before is no answer to the new one.
    before = { ...order, goalX: 9 },
    moved = { ...order, goalX: 300 };
  helm.set("s", { x: 0, y: 20_000 });
  helm.follow("s", before);
  helm.asked(true);
  helm.follow("s", moved);
  helm.follow("s", { ...moved, active: false, reason: "Arrived" });
  expect(helm.waypoint).toBeUndefined();
});
it("takes the mark away when the ship gets there by hand, in passing or by a jump", () => {
  const helm = createAutopilot(() => 0),
    fly = (...places: [number, number][]) => {
      for (const [x, y] of places) helm.follow("s", undefined, { x, y });
      return !!helm.waypoint;
    },
    mark = (y: number) => helm.set("s", { x: 0, y });
  fly([0, 0]);
  mark(10_000);
  expect(fly([0, 100], [0, 5000], [0, 9700])).toBe(true);
  expect(fly([0, 9800])).toBe(false);
  // Between two readings, and not when the way leads by at a distance.
  mark(12_000);
  expect(fly([0, 11_000], [900, 12_000], [0, 13_000])).toBe(true);
  expect(fly([0, 11_000])).toBe(false);
  // Set close by: it waits until the ship really goes there.
  mark(11_100);
  expect(fly([0, 11_000], [0, 11_010])).toBe(true);
  expect(fly([0, 11_060])).toBe(false);
  // A jump lands beside its goal; one that leads past it reaches nothing.
  mark(900_000);
  expect(fly([0, 11_060], [0, 2_000_000])).toBe(true);
  expect(fly([3000, 903_000])).toBe(false);
});
it("says for a while in the flight panel why it gave up, and nothing when the pilot stopped it", () => {
  let now = 0;
  const helm = createAutopilot(() => now),
    ends = (reason: string) => {
      helm.follow("s", order);
      helm.follow("s", { ...order, active: false, reason });
      return helm.gaveUp;
    };
  expect(ends("Stopped")).toBeUndefined();
  expect(ends("Arrived")).toBeUndefined();
  expect(ends("A rock is in the way")).toBe("A rock is in the way");
  now = 21_000;
  expect(helm.gaveUp).toBeUndefined();
  ends("A rock is in the way");
  helm.follow("s", order);
  expect(helm.gaveUp).toBeUndefined();
});
it("tells everybody aboard where the ship flies, hits on the way and why it ended", () => {
  const routeOf = createShipRoute(),
    route = (ship: { x: number; y: number }) =>
      routeOf(
        order,
        ship,
        [{ name: "Dock", x: 300, y: 20_000 }],
        {
          ...{ forward: 7, reverse: 5, left: 1, right: 1 },
          ...{ angularPositive: 1, angularNegative: 1 },
        },
        false,
      ),
    line = (ship: { x: number; y: number }) => routeLine(route(ship));
  expect(line({ x: 0, y: 0 })).toBe("25 s left · Dock");
  expect(line({ x: 0, y: 19_990 })).toBe("5 s left · Dock");
  for (const reason of ["Waiting for a turn", "Rock in the gate lane"]) {
    const hold = createShipRoute()(
      { ...order, stage: "Queueing", reason },
      { x: 0, y: 19_900 },
      [],
      undefined,
      false,
    );
    expect(routeLine(hold)).toBe(reason);
  }
  // The bar moves only together with the words.
  expect(route({ x: 0, y: 19_990 }).progress).toBeCloseTo(0.9995);
  expect(route({ x: 0, y: 19_991 })).toBe(route({ x: 0, y: 19_990 }));
  // The last point of a patrol, once it counts, is not the station.
  expect(
    createShipRoute()(
      order,
      { x: 0, y: 0 },
      [{ name: "Dock", x: 1490, y: 20_000 }],
      undefined,
      false,
    ),
  ).toEqual({ goal: "Waypoint", left: undefined, progress: undefined });
  const notice = createAutopilotNotice(),
    quiet = { ...order, struckUntilMicros: 0n },
    over = { ...quiet, active: false, reason: "No power" };
  // An order that ended before this player came aboard is no news.
  expect(notice("a", over, 0)).toBeUndefined();
  expect(notice("a", quiet, 0)).toBeUndefined();
  expect(notice("a", { ...quiet, struckUntilMicros: 9_000n }, 0)?.title).toBe(
    "Ship under fire",
  );
  expect(notice("a", over, 0)?.lines).toEqual(["No power."]);
  notice("a", quiet, 0);
  expect(notice("a", { ...over, reason: "Manual control" }, 0)?.title).toBe(
    "Autopilot off · Manual control",
  );
  notice("a", quiet, 0);
  expect(notice("a", { ...over, reason: "Stopped" }, 0)?.title).toBe(
    "Autopilot off · Stop command",
  );
  // At a station it says how far and what to do, once: the ship may drift on.
  notice("a", quiet, 0, true);
  const port = { station: "Tumbe", rangeM: 1080, phase: "" },
    there = { ...over, reason: "Arrived" };
  const far = ["TUMBE is 1.1 km away. Select it and ask for a berth."];
  expect(notice("a", there, 0, true, () => port)?.lines).toEqual(far);
  expect(notice("a", there, 0, true)?.lines).toEqual(far);
  notice("a", quiet, 0, true);
  expect(
    notice("a", there, 0, true, () => ({ ...port, phase: "hold" }))?.lines,
  ).toEqual(["The ship has stopped."]);
  // Nobody flies the ship: one line while it stops, and nothing more when it stands.
  const left = { ...quiet, stage: "Stopping", reason: "Nobody at the helm" };
  const helm = createAutopilot();
  helm.follow("a", left);
  expect(helm.ordered).toBe(false);
  helm.follow("a", quiet);
  expect(helm.ordered).toBe(true);
  expect(notice("a", left, 0)?.lines).toEqual([
    "The ship comes to rest by itself.",
  ]);
  // Not to the one who sits there and has let go of the keys.
  expect(notice("a", left, 0, true)).toBeUndefined();
  expect(notice("a", { ...left, active: false }, 0)).toBeUndefined();
  // Done as asked is no fault.
  notice("a", quiet, 0);
  expect(
    notice("a", { ...over, reason: "Clear of the station" }, 0),
  ).toMatchObject({
    ...{ title: "Clear of the station", lines: ["The pilot has the ship."] },
  });
});
it("suppresses walking during scene restore and resumes without keyboard repeat", () => {
  const keys = new Set(["forward"]);
  const before = flightInput(keys, false, true, false, false).intent;
  expect(before.vertical).not.toBe(0);
  expect(
    flightInput(keys, false, true, false, false, true).intent.vertical,
  ).toBe(0);
  expect(flightInput(keys, false, true, false, false).intent).toEqual(before);
  flightInput(keys, false, true, false, true, true);
  expect(keys.size).toBe(0);
  keys.add("forward");
  flightInput(keys, true, false, false, false, true);
  expect(keys.size).toBe(0);
});

it("Alt changes helm directions only, and a blocking window releases them", () => {
  const keys = new Set(["left", "forward"]);
  const read = (seated: boolean, alt: boolean, blocked = false) =>
    flightInput(keys, seated, true, false, blocked, false, undefined, alt);
  expect(read(true, false)).toMatchObject({ intent: { turn: 1 }, strafe: 0 });
  expect(read(true, true)).toMatchObject({
    intent: { throttle: 1, turn: 0 },
    strafe: -1,
  });
  expect(read(false, true)).toMatchObject({
    intent: { horizontal: -1 },
    strafe: 0,
  });
  expect(read(true, true, true)).toMatchObject({
    intent: { turn: 0 },
    strafe: 0,
  });
  expect(keys.size).toBe(0);
});
