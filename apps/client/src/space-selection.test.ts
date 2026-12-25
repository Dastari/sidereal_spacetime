import { it, expect } from "vitest";
import { contactPanel, contactVitals } from "./space-selection";
it("shows only granted rows and removes old intel on downgrade", () => {
  const panel = (tier: number) =>
    contactPanel(
      "space:ship:other",
      { tier, condition: "Damaged", shieldPercent: 23 },
      { hostile: true, atWar: false, faction: "Fleet" },
    );
  const read = (tier: number, label: string) =>
    panel(tier).stats.find((s) => s.label === label)?.value;
  // The heading of the window has the measured speed itself.
  expect(read(3, "Speed")).toBeUndefined();
  expect(read(2, "Speed")).toContain("Scan required");
  expect(read(2, "Shields")).toBe("23%");
  expect(read(1, "Condition")).toContain("Scan required");
  expect(read(1, "Disposition")).toBe("Hostile");
  expect(read(0, "Faction")).toContain("Scan required");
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
