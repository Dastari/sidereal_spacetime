import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  componentGrade,
  type ComponentGrade,
} from "@sidereal/content/component-grades";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import {
  addComponentSignature,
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
