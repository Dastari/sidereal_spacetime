import { test, expect } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { flightReading, turnTime } from "./flight-diagnostics";

test("time to rotate includes opposing torque and the speed cap", () => {
  expect(turnTime(0.1, 0.4, 0.4)).toBeCloseTo(1);
  expect(turnTime(2 * Math.PI, 0.4, 0.4)).toBeGreaterThan((2 * Math.PI) / 1.1);
  expect(turnTime(Math.PI, 0.4, 0)).toBeUndefined();
  expect(turnTime(Math.PI, 0.8, 0.3)).toEqual(turnTime(Math.PI, 0.3, 0.8));
});
test("every supported hull yields a ship-local plan, mass and independent forces", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const doc of PREFAB_SHIPS) {
    const { mass, envelope } = compilePrefabFlight(doc, catalog);
    const reading = flightReading(
      { doc, catalog },
      { id: "A", vx: 0, vy: 0, omega: 0 },
      { ...mass, status: "ready" },
      envelope,
      {
        corePowered: true,
        brownout: false,
        generationW: 1e5,
        demandW: 9e4,
        energyJ: 3.6e6,
      },
      [],
      [],
      [],
      [],
    );
    expect(reading.plan.dry, doc.id).toBeCloseTo(mass.massKg);
    expect(reading.plan.hulls.length).toBeGreaterThan(0);
    expect(reading.flight?.force[3]).toBeCloseTo(envelope.right * mass.massKg);
    expect(reading.flight?.cw).toBeCloseTo(
      envelope.angularNegative * mass.inertiaKgM2,
    );
    if (doc.id === "fed.l.bastion") expect(reading.flight?.speed).toBe(200);
    if (doc.sizeClass === "S") expect(reading.flight?.speed).toBe(90);
    expect(reading.power?.stored).toBe(1);
    expect(reading.signal?.mass).toBeGreaterThan(0.04);
  }
});
