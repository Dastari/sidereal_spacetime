import { expect, test, vi } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmLayout } from "./helm-mounts";
import { controls, readBindings, weaponReadings } from "./fire-control";
const mounts = helmLayout({
  doc: PREFAB_SHIPS.find((p) => p.id === "rj.m.marauder")!,
  catalog: defaultPrefabComponentCatalog(),
  furnishings: {},
})!();
test("Marauder separates the forward launcher from the two turning guns", () => {
  const guns = controls(mounts, {}, 1, undefined, []);
  expect(guns.active.enabled.map((m) => m.arcDeg)).toEqual([360, 360]);
  const missiles = controls(mounts, {}, 2, undefined, []);
  expect(missiles.active.count).toBe(1);
  const pod = missiles.active.enabled[0];
  expect(pod.arcDeg).toBeLessThan(360);
  const stats = weaponReadings(
    pod,
    { powered: true, ammoLeft: 8, ammoCapacity: 16, unlimited: false },
    "breaker",
  );
  expect(stats.find((r) => r.label === "Damage type")?.value).toBe(
    "High explosive",
  );
  expect(weaponReadings(pod, undefined, "seeker", "emp")).toContainEqual({
    label: "Damage type",
    value: "EMP · disruption",
  });
  expect(stats[0].value).toBe("8 / 16 missiles");
  expect(stats.find((r) => r.label === "Effective / max")?.value).toBe(
    "196 / 280 m",
  );
});
test("groups can mix types and exclude destroyed mounts without broadening a volley", () => {
  const bindings = { flak: 6, missiles: 6 };
  const mixed = controls(mounts, bindings, 6, undefined, []);
  expect(mixed.active.enabled.map((m) => m.mount)).toEqual([
    "flak",
    "missiles",
  ]);
  expect(controls(mounts, bindings, 6, "flak", []).selected).toBe("guns");
  const failed = controls(mounts, bindings, 6, undefined, [
    { objectId: "mount:flak", hp: 0 },
  ]);
  expect(failed.active.enabled.map((m) => m.mount)).toEqual(["missiles"]);
  expect(controls(mounts, bindings, 2, undefined, []).number).toBe(1);
  expect(
    controls(mounts, bindings, 6, undefined, [], "Offline").active.blocked,
  ).toBe("Offline");
});
test("invalid saved bindings cannot select forged groups", () => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) =>
      k === "a" ? '{"a":2,"b":7,"c":1.5,"d":"6"}' : "broken",
  });
  try {
    expect(readBindings("a")).toEqual({ a: 2 });
    expect(readBindings("b")).toEqual({});
  } finally {
    vi.unstubAllGlobals();
  }
});
