import { expect, it } from "vitest";
import { evaMeters } from "./eva-reserves";
import { palette } from "./toolkit";

it("keeps unknown telemetry empty and distinguishes zero from missing suit data", () => {
  expect(evaMeters().every((row) => row.current === undefined)).toBe(true);
  const [health, oxygen, battery, fuel] = evaMeters(
    {
      oxygenLitres: { current: 20, max: 100 },
      batteryKJ: { current: 95, max: 180 },
      propellantKg: { current: 0, max: 10 },
    },
    { health: 45.2, maxHealth: 100 },
  );
  expect(health).toMatchObject({ label: "Health", current: 46 });
  expect(oxygen).toMatchObject({
    label: "Oxygen !",
    unit: "L",
    color: palette.red,
  });
  expect(battery).toMatchObject({
    label: "Battery",
    unit: "kJ",
    color: palette.gold,
  });
  expect(fuel).toMatchObject({
    label: "Propellant !",
    unit: "kg",
    current: 0,
    color: palette.red,
  });
});
