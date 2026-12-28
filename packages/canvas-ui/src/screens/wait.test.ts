import { expect, test } from "vitest";
import { createTrend } from "./trend";
import { createServiceSource, type ServiceNow } from "./pages/ships";

test("the graph keeps what was read, and starts anew after a pause", () => {
  const trend = createTrend(1000, 3);
  trend(0.2, 0);
  // Read again too soon: nothing new is known.
  expect(trend(0.9, 500).values).toEqual([0.2]);
  for (const [value, at] of [
    [0.4, 1000],
    [0.6, 2000],
  ] as const)
    trend(value, at);
  expect(trend(0.8, 3000).values).toEqual([0.4, 0.6, 0.8]);
  expect(trend(0.1, 60_000).values).toEqual([0.1]);
});

test("an order that is on its way stands over the desk until its answer", () => {
  let now: ServiceNow = {
    place: "Service",
    ships: [
      {
        ...{ id: "a", name: "Teal", berth: "N1", state: { word: "Damaged" } },
        services: [
          { id: "repair", label: "Repair", cells: ["340 cr"], run() {} },
        ],
      },
    ],
  };
  const berths = { sheet: () => ({ id: "b", title: "" }), room: () => ({}) },
    desk = createServiceSource(
      berths as never,
      () => now,
      () => {},
    );
  expect(desk.sheet().wait).toBeUndefined();
  desk.sheet().table!.rows[0]!.action!.menu![0]!.run!();
  now = { ...now, pending: true };
  expect(desk.sheet().wait).toMatchObject({
    title: "Repair, TEAL",
    text: "The station takes 340 cr",
  });
  now = { ...now, pending: false, answer: { text: "Repaired." } };
  expect(desk.sheet()).toMatchObject({ id: "answer" });
});
