import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  componentGrade,
  type ComponentGrade,
} from "@sidereal/content/component-grades";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import {
  addComponentSignature,
  powerSignature,
  hullSignature,
  resolveSignal,
  gravityRangeM,
} from "./sensor-signature";
test("each fitted component adds mass, running load and grade affect acquisition, and residual heat survives shutdown", () => {
  const parts = shipComponentCatalogFor(
    defaultPrefabComponentCatalog().revision,
  ).components;
  const find = (id: string) => parts.find((p) => p.id === id)!;
  const drive = find("ion-drive.sm");
  expect(componentGrade(find("radar-array.md"))).toBe("military");
  expect(componentGrade(find("resonance-drive.aurelian.sm"))).toBe("stealth");
  expect(componentGrade(find("sensor-dish.sm"))).toBe("civilian");
  const read = (
    supply: number,
    load: number,
    grade: ComponentGrade = "civilian",
    heat = 0,
  ) => {
    const s = hullSignature();
    addComponentSignature(s, drive, supply, load, heat, grade);
    return resolveSignal(s, 1).fraction;
  };
  expect(read(0, 0)).toBeGreaterThan(
    resolveSignal(hullSignature(), 1).fraction,
  );
  expect(read(1, 1)).toBeGreaterThan(read(1, 0));
  expect(read(1, 1, "stealth")).toBeLessThan(read(1, 1));
  expect(read(1, 0, "military")).toBeGreaterThan(read(1, 0));
  expect(read(0, 0, "civilian", 5e6)).toBe(1);
});
test("passive returns scale with mass without giving small rocks stellar visibility", () => {
  const planet = { kind: "planet", massKg: 5.972e24, radius: 20 };
  expect(gravityRangeM(planet, 6000)).toBe(6e6);
  expect(gravityRangeM({ ...planet, massKg: planet.massKg * 4 }, 6000)).toBe(
    12e6,
  );
  expect(gravityRangeM({ ...planet, kind: "asteroid" }, 6000)).toBe(0);
});

test("each consumer emits once by delivered watts, even without an authored heat rating", () => {
  const parts = new Map(
    shipComponentCatalogFor(
      defaultPrefabComponentCatalog().revision,
    ).components.map((p) => [p.id, p]),
  );
  const samples = [
    "autocannon.sm",
    "ion-drive.sm",
    "sensor-dish.sm",
    "shield-generator.md",
    "front-light.sm",
    "spot-light.sm",
    "hydroponics.sm",
    "life-support.sm",
    "console.navigation.sm",
    "crew-bunk.sm",
    "cargo-door.4m",
    "airlock.exterior.md",
    "coolant-pump.md",
    "reactor.md",
    "factory-lines",
    "jump-drive",
    "battery.sm",
    "capacitor.lg",
  ];
  for (const id of samples) {
    const charging = id === "battery.sm" || id === "capacitor.lg";
    const reactor = id === "reactor.md";
    if (id !== "factory-lines" && id !== "jump-drive")
      expect(parts.has(id), id).toBe(true);
    const d = {
      id,
      definition: id + "@1",
      alive: true,
      demandW: charging ? 0 : 1000,
      idleW: 1000,
      generationW: reactor ? 700000 : 0,
      capacityJ: 0,
      chargeW: 0,
      dischargeW: 0,
      priority: 0,
    };
    const read = (supply: number, demandW = d.demandW) =>
      powerSignature(
        [{ ...d, demandW }],
        { [id]: supply },
        parts,
        charging ? 1000 * supply : 0,
        new Set(),
        1,
      );
    const on = read(1);
    expect(on.thermal, id).toBeGreaterThan(0);
    expect(on.em, id).toBeGreaterThan(0);
    expect(read(0), id).toEqual({ thermal: 0, em: 0 });
    expect(read(0.5), id).toEqual({ thermal: on.thermal / 2, em: on.em / 2 });
    if (!charging && !reactor) expect(read(1, 0), id).toEqual(read(0));
    if (charging || id === "factory-lines" || id === "front-light.sm")
      expect(on.em, id).toBeCloseTo(1 / 375, 8);
  }
});
