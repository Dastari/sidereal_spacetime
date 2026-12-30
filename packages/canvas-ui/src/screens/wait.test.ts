import { expect, test, vi } from "vitest";
import { createPowerSource } from "./pages/power";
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

test("the power page fills its graph while nothing else on the ship changes", () => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const page = createPowerSource(
    () => ({ engines: [], ready: true }) as never,
    () => ({ usedKw: 500, madeKw: 1800, ratedKw: 1800 }) as never,
    {} as never,
    { change() {} },
  );
  for (let i = 0; i < 5; i++) {
    expect(page.sheet().figure?.trend?.values).toHaveLength(i + 1);
    now += page.wake!()!;
  }
  clock.mockRestore();
});

test("repair shows only the quoted work, then queue progress or no quote", () => {
  const offer = {
    repairs: 35,
    possible: 33,
    affordable: 33,
    credits: 10281,
    short: ["copper cathode"],
  };
  let repair: typeof offer | undefined = offer,
    repairReport:
      { status: string; text: string; endedMicros: bigint } | undefined,
    repairProgress: string | undefined;
  const buyRepair = vi.fn(),
    page = createPowerSource(
      () =>
        ({
          engines: [],
          ready: true,
          repair,
          repairProgress,
          repairReport,
        }) as never,
      () => undefined,
      { power: vi.fn(), buyRepair },
      { change() {} },
    );
  page.sheet().tiles!.find((t) => t.id === "repair")!.run!();
  expect(page.sheet()).toMatchObject({
    figure: { value: "10,281 cr", label: "33 of 35 repairs" },
    text: "2 left out. Short of copper cathode.",
  });
  page.sheet().keys![0]!.run();
  expect(buyRepair).toHaveBeenCalledWith(10281);
  repair = undefined;
  repairProgress = "Repair 1 of 33";
  expect(page.sheet().text).toBe(repairProgress);
  expect(page.sheet().keys).toBeUndefined();
  repairProgress = undefined;
  expect(page.sheet().figure).toMatchObject({
    value: "No repair quote",
    tone: "quiet",
  });
  repair = { ...offer, repairs: 2, possible: 0, affordable: 0, credits: 0 };
  expect(page.sheet().text).toBe("2 still damaged. Short of copper cathode.");
  repairReport = {
    status: "Partial",
    text: "33 of 35 repaired · 10,281 cr paid",
    endedMicros: 1n,
  };
  expect(page.sheet().text).toContain(
    "Last job · Partial. 33 of 35 repaired · 10,281 cr paid.",
  );
  expect(page.sheet().keys![0]!.disabled).toBe(true);
});
