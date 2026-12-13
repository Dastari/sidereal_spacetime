import { expect, it } from "vitest";
import { suitRows } from "./eva-suit-service";
const suit = {
  revision: 5n,
  oxygenLitres: 12,
  powerJ: 90000,
  propellantKg: 7.5,
  helmetSealed: true,
  sealIntegrity: 0.1,
  maglockActive: false,
  maglockRequested: true,
};
it("reports low reserves and a failed seal without offering helmet release outside", () => {
  const rows = suitRows(suit, true, false, () => {});
  expect(
    rows.filter((r) => r.kind === "text" && r.tone === "warning").length,
  ).toBeGreaterThanOrEqual(2);
  expect(rows.some((r) => r.kind === "text" && r.tone === "error")).toBe(true);
  expect(rows.filter((r) => r.kind === "button" && !r.disabled)).toEqual([]);
});
it("can seal an open helmet during EVA and only services aboard", () => {
  const sent: string[] = [];
  for (const outside of [true, false]) {
    const rows = suitRows(
      { ...suit, helmetSealed: false },
      outside,
      false,
      (command) => sent.push(command),
    );
    for (const r of rows) if (r.kind === "button" && !r.disabled) r.run();
  }
  expect(sent).toEqual(["seal", "seal", "boots", "service"]);
  expect(suit.helmetSealed).toBe(true);
  expect(
    suitRows(suit, false, true, () => {}).filter(
      (r) => r.kind === "button" && !r.disabled,
    ),
  ).toEqual([]);
});
