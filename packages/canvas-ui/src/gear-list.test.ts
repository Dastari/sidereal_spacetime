import { expect, test } from "vitest";
import { protectionReport, type CrewStatus } from "./character-sheet";
import type { InventoryState } from "./inventory";
test("protection follows equipment slots and live reserves, independently of mag boots", () => {
  const status: CrewStatus = {
    connected: true,
    location: "On deck",
    suit: {
      reserves: {
        batteryKJ: { current: 1, max: 8 },
        oxygenLitres: { current: 4, max: 10 },
        propellantKg: { current: 0, max: 4 },
      },
      helmetSealed: true,
      sealIntegrity: 1,
      maglockActive: false,
      maglockRequested: false,
    },
  };
  const state: InventoryState = {
    revision: "1",
    containers: [],
    hotbar: [],
    carriedMassKg: 6,
    carryLimitKg: 32,
    items: ["body", "helmet", "pack"].map((part, i) => ({
      id: part,
      definitionId: "wardrobe-suit-" + part,
      equipmentSlot: (["uniform", "helmet", "back"] as const)[i],
      containerId: "",
      rotated: false,
      x: 0,
      y: 0,
    })),
  };
  expect(protectionReport(state, status)).toMatchObject({
    ready: true,
    boots: false,
    exposure: "none",
  });
  expect(
    protectionReport(state, { ...status, connected: false }).exposure,
  ).toBeUndefined();
  status.suit!.reserves.batteryKJ.current = 0;
  expect(protectionReport(state, status).exposure).toBe("hypoxia");
  state.items[1].equipmentSlot = "";
  expect(protectionReport(state, status)).toMatchObject({
    missing: ["helmet"],
    exposure: "vacuum",
  });
});
