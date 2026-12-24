import { afterEach, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import {
  compileStationPower,
  freshStationPower,
  solveStationPower,
  stationBreakerId,
} from "@sidereal/sim/station-power";
import type { ServiceRow } from "@sidereal/canvas-ui/service-window";

let read: () => { title: string; rows: ServiceRow[] };
vi.mock("@sidereal/canvas-ui/service-window", () => ({
  createServiceWindow: (given: typeof read) => {
    read = given;
    return { scroll: () => true, draw() {}, close: () => true };
  },
}));
import {
  duration,
  openStationPowerService,
  watts,
} from "./station-power-service";

const net = compileStationPower(KEYSTONE_PLAN, KEYSTONE_SERVICES);
/** The row that the server's view would send. */
function rowOf(off: readonly string[] = [], energy = 1) {
  const fresh = freshStationPower(net);
  const solve = solveStationPower(net, {
    ...fresh,
    off: new Set(off),
    devices: new Map(
      [...fresh.devices].map(([id, d]) => [
        id,
        { ...d, energyJ: d.energyJ * energy },
      ]),
    ),
  });
  return {
    stationId: "keystone",
    revision: 7n,
    mode: "industry",
    solvedMicros: 1_000_000n,
    generationW: solve.generationW,
    availableW: solve.availableW,
    demandW: solve.demandW,
    devices: KEYSTONE_SERVICES.equipment.map(({ id }) => ({
      energyJ: 0,
      rateW: 0,
      running: false,
      ...solve.devices.get(id),
      id,
      supply: solve.supply[id] ?? 1,
    })),
    sections: [...solve.sections].map(([id, s]) => ({
      id,
      level: s.level,
      reason: s.reason ?? "",
      demandW: s.demandW,
      suppliedW: s.suppliedW,
    })),
    faults: off.map((id) => ({ kind: "off", id })),
  };
}
const setStationSwitch = vi.fn(async (_: unknown) => {});
let now = 1000,
  service: ReturnType<typeof openStationPowerService> | undefined;
function open(row?: ReturnType<typeof rowOf>) {
  const connection = {
    isActive: true,
    db: {
      ownStationPower: { iter: () => (row ? [row] : []) },
      visibleStations: {
        iter: () => [
          {
            stationId: "keystone",
            planId: KEYSTONE_PLAN.id,
            planRevision: KEYSTONE_PLAN.revision,
          },
        ],
      },
    },
    reducers: { setStationSwitch },
  };
  service = openStationPowerService(
    connection as never,
    () => {},
    () => {},
    () => now,
  );
}
afterEach(() => {
  service?.dispose();
  setStationSwitch.mockClear();
  now = 1000;
});
const switches = () =>
  read().rows.flatMap((r) => (r.kind === "switch" ? [r] : []));
const flick = (label: string) => switches().find((s) => s.label === label)!;
const callouts = () =>
  read().rows.flatMap((r) => (r.kind === "callout" ? [r.title] : []));

it("shows a healthy station and asks for the switch that is pressed", async () => {
  open(rowOf());
  expect(callouts()).toEqual(["Every section has power"]);
  expect(switches().every(({ on }) => on)).toBe(true);
  flick("Market").change(false);
  expect(setStationSwitch).toHaveBeenCalledWith({
    targetId: stationBreakerId("market"),
    on: false,
    expectedRevision: 7n,
  });
  // Nothing else moves until the server has answered.
  expect(flick("Market").pending).toBe(true);
  expect(flick("Reactor 1").disabled).toBe(true);
  await vi.waitFor(() => expect(flick("Market").pending).toBe(false));
});
it("names the dark section and why", () => {
  open(rowOf([stationBreakerId("market")]));
  expect(callouts()).toEqual(["Market is without power"]);
  expect(flick("Market")).toMatchObject({
    on: false,
    description: "Emergency light: breaker open",
  });
});
it("counts a battery down between two readings", () => {
  const row = rowOf(["reactor-1", "reactor-2", "reactor-3"]);
  open(row);
  const level = () => {
    const meters = read().rows.find((r) => r.kind === "meters")!;
    return meters.kind === "meters" ? Number(meters.meters[1]!.value) : 0;
  };
  const before = level();
  expect(callouts()).toContain("Running on batteries");
  now += 60_000;
  const rate = row.devices.reduce((sum, d) => sum + d.rateW, 0);
  expect(level() - before).toBeCloseTo(rate * 60, 0);
  now += 1e9;
  expect(level()).toBe(0);
});
it("says what the server refused", async () => {
  setStationSwitch.mockRejectedValueOnce(new Error("Staff only"));
  open(rowOf());
  flick("Reactor 1").change(false);
  await vi.waitFor(() => expect(callouts()).toContain("Staff only"));
});
it("lists the other machines on a second page", () => {
  open(rowOf(["shield-1"]));
  const button = read().rows.find((r) => r.kind === "button")!;
  if (button.kind === "button") button.run();
  expect(read().title).toBe("Station machines");
  expect(flick("Shield generator 1").description).toBe("Switched off");
  expect(flick("Air plant 1").description).toBe("Runs");
});
it("shows nothing to people who are not staff", () => {
  open();
  expect(read().rows).toMatchObject([{ kind: "empty" }]);
});
it("writes numbers for people", () => {
  expect([watts(1.8e6), watts(173_600), watts(999_600)]).toEqual([
    "1.8 MW",
    "174 kW",
    "1.0 MW",
  ]);
  expect([duration(20), duration(1500), duration(7260)]).toEqual([
    "less than a minute",
    "25 min",
    "2 h 1 min",
  ]);
});
