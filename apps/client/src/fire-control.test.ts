import { expect, test, vi } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmLayout, helmTrigger } from "./helm-mounts";
import {
  controls,
  readBindings,
  toggleGroup,
  validGroup,
  weaponReadings,
} from "./fire-control";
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
test.each(["key", "mouse"] as const)(
  "selecting the active group again leaves %s fire disarmed",
  (source) => {
    const trigger = helmTrigger();
    const fire = vi.fn(async () => {});
    const selected = controls(mounts, {}, 2, undefined, []);
    const number = toggleGroup(selected.number, 2);
    expect(validGroup(number)).toBe(false);
    expect(number).toBe(0);
    const off = controls(mounts, {}, number, "missiles", []);
    expect(off.number).toBe(0);
    expect(off.groups).toEqual(selected.groups);
    expect(off.active.count).toBe(0);
    expect(off.active.enabled).toEqual([]);
    trigger.hold(source, true);
    trigger.offer("m", 100, off.active.enabled, () => 0, fire, vi.fn());
    expect(fire).not.toHaveBeenCalled();
    const reselected = controls(
      mounts,
      {},
      toggleGroup(number, 2),
      undefined,
      [],
    );
    trigger.offer("m", 110, reselected.active.enabled, () => 0, fire, vi.fn());
    expect(fire).toHaveBeenCalledOnce();
    expect(toggleGroup(reselected.number, 1)).toBe(1);
    expect(toggleGroup(reselected.number, -1)).toBe(2);
  },
);
test("toggles the displayed fallback group and stays disarmed across refits", () => {
  const fallback = controls(mounts, {}, 6, undefined, []);
  expect(fallback.number).toBe(1);
  const off = toggleGroup(fallback.number, 1);
  const changed = controls(mounts, { flak: 6 }, off, undefined, []);
  expect(changed.active.enabled).toEqual([]);
  expect(changed.number).toBe(0);
  expect(changed.groups[5].guns).toBe(1);
});

test("burst weapons warn when no single magazine can supply a full burst (#439)", () => {
  const crestMounts = helmLayout({
    doc: PREFAB_SHIPS.find((p) => p.id === "fed.m.crest")!,
    catalog: defaultPrefabComponentCatalog(),
    furnishings: {},
  })!();
  const pdc = crestMounts.find((m) => m.mount === "pd")!;
  const depleted = weaponReadings(
    pdc,
    {
      powered: true,
      ammoLeft: 5,
      ammoCapacity: 600,
      unlimited: false,
      roundsPerShot: 6,
      maxFeedRounds: 5,
    },
    "standard",
  );
  expect(depleted[0].value).toBe(
    "5 / 600 rounds · reload needed (< 6 in one feed)",
  );
  const fragmented = weaponReadings(
    pdc,
    {
      powered: true,
      ammoLeft: 6,
      ammoCapacity: 1200,
      unlimited: false,
      roundsPerShot: 6,
      maxFeedRounds: 3,
    },
    "standard",
  );
  expect(fragmented[0].value).toBe(
    "6 / 1200 rounds · reload needed (< 6 in one feed)",
  );
  const ready = weaponReadings(
    pdc,
    {
      powered: true,
      ammoLeft: 6,
      ammoCapacity: 600,
      unlimited: false,
      roundsPerShot: 6,
      maxFeedRounds: 6,
    },
    "standard",
  );
  expect(ready[0].value).toBe("6 / 600 rounds");
});
