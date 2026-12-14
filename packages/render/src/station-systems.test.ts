import { it, expect } from "vitest";
import { stationLayout } from "@sidereal/content/station-layout";
import { gateStep, terminalSimulation } from "./station-systems";
it("freezes the gate on power loss and resumes or reverses from the actual position", () => {
  const opening = gateStep(0, true, true, 0.9);
  expect(opening.lift).toBeCloseTo(0.5);
  expect(gateStep(opening.fraction, true, false, 10)).toMatchObject({
    lift: 0.5,
    status: "Standby",
  });
  expect(gateStep(opening.fraction, false, true, 0.2).lift).toBeLessThan(0.5);
  expect(gateStep(0.5, false, true, 5)).toMatchObject({
    lift: 0,
    status: "Sealed",
  });
  expect(gateStep(0.5, true, true, 5)).toMatchObject({
    lift: 1,
    status: "Boarding",
  });
});
it.each(["cargo", "gateway", "research", "resort"] as const)(
  "keeps %s freight on its own belt while blocked and resumes on release",
  (program) => {
    const plan = stationLayout(program, 713);
    const sim = terminalSimulation(plan);
    expect(sim.lanes.length).toBe(program === "cargo" ? 2 : 1);
    expect(sim.parcelIds.size).toBe(
      plan.pieces.filter((p) => p.part === "parcel").length,
    );
    const positions = () =>
      sim.lanes.map((l) => l.state.parcels.map((p) => p.centerM));
    const start = positions();
    for (const mode of ["hold", "outage"] as const) {
      sim.tick(mode, true, 0.1);
      expect(positions()).toEqual(start);
    }
    for (let i = 0; i < 400; i++) sim.tick("blocked", true, 0.1);
    for (const { state, count } of sim.lanes) {
      expect(count).toBe(0);
      expect(state.status).toBe("blocked-downstream");
      expect(state.parcels[0].centerM).toBeCloseTo(state.lengthM - 0.5);
    }
    for (let i = 0; i < 400; i++) sim.tick("normal", true, 0.1);
    expect(sim.lanes.every((l) => l.count > 0)).toBe(true);
    expect(
      sim.lanes
        .flatMap((l) =>
          [...l.state.inputQueue, ...l.state.parcels].map((p) => p.id),
        )
        .sort(),
    ).toEqual([...sim.parcelIds.values()].sort());
  },
);
