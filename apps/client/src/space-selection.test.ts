import { it, expect } from "vitest";
import { contactPanel, contactVitals } from "./space-selection";
const ship = { x: 1, y: 2, heading: Math.PI / 2, vx: 4, vy: 3 };
it("shows only granted rows and removes old intel on downgrade", () => {
  const panel = (tier: number) =>
    contactPanel(
      "space:ship:other",
      ship,
      { ...ship, x: 11 },
      "Other",
      "Ship",
      { tier, condition: "Damaged", shieldPercent: 23 },
      { hostile: true, atWar: false, faction: "Fleet" },
    );
  const read = (tier: number, label: string) =>
    panel(tier).stats.find((s) => s.label === label)?.value;
  expect(read(3, "Speed")).toBe("5.0 m/s");
  expect(read(2, "Speed")).toContain("Scan required");
  expect(read(2, "Shields")).toBe("23%");
  expect(read(1, "Condition")).toContain("Scan required");
  expect(read(1, "Disposition")).toBe("Hostile");
  expect(read(0, "Faction")).toContain("Scan required");
  expect(panel(0).relativePosition?.y).toBeCloseTo(-10);
});
it("discloses reticle bars from tier 2 and only for ships", () => {
  const intel = { condition: "Damaged", shieldPercent: 23, hullPercent: 71 };
  const at = (tier: number, key = "space:ship:other") =>
    contactVitals(key, { tier, ...intel });
  expect(at(1)).toBeUndefined();
  expect(at(2)).toEqual({ shield: 23, hull: 71 });
  expect(at(3, "space:missile:m")).toBeUndefined();
  expect(contactVitals("space:ship:other")).toBeUndefined();
});
