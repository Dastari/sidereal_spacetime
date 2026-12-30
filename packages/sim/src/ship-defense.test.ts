import { shieldResponse } from "./combat-damage";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { prefabEvaModel } from "./eva";
import { prefabShipObjects } from "./prefab-deck-objects";
import {
  canTraverseMount,
  weaponCycle,
  PDC_BURST,
  remainingWeaponHeat,
  fireControlArc,
  mountDamageFactor,
  mountEffectiveRange,
  mountTraceRange,
  traceMount,
  scanBearing,
  turnMount,
  impactedMount,
  exposedPart,
  partPoint,
} from "./ship-defense";
const doc = prefabById("fed.s.wren")!,
  catalog = defaultPrefabComponentCatalog();
const arcs = prefabMountArcs(doc, catalog);
const turret = arcs.find((a) => a.mount === "turret")!,
  sensor = arcs.find((a) => a.mount === "sensor")!;
const pose = { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 };
const attacker = {
  ...pose,
  y: 95,
  shipId: "attacker",
  hull: prefabEvaModel(doc, catalog),
};
test("scanner field, distance and elapsed traverse limit automatic tracking", () => {
  expect(scanBearing(pose, doc, sensor, attacker)).toBeDefined();
  expect(scanBearing(pose, doc, sensor, { x: 0, y: -95 })).toBeUndefined();
  expect(scanBearing(pose, doc, sensor, { x: 0, y: 1e7 })).toBeUndefined();
  expect(turnMount(turret, 0, Math.PI, 0.05)).toBeCloseTo(Math.PI / 2);
  expect(turnMount(turret, 0, Math.PI, 0.1)).toBeCloseTo(Math.PI);
});
test("closest silhouette wins, including intervening neutral Wrens and scenery", () => {
  const near = { ...attacker, y: 45, shipId: "neutral" };
  const t = traceMount(pose, doc, turret, 0, [attacker, near], []);
  expect(t.hit?.shipId).toBe("neutral");
  expect(t.distanceM).toBeLessThan(45);
  const objects = prefabShipObjects(doc, catalog);
  const id = impactedMount(doc, objects, t.hit!.local, new Set());
  expect(id).toBeTruthy();
  expect(impactedMount(doc, objects, t.hit!.local, new Set([id!]))).not.toBe(
    id,
  );
  expect(
    traceMount(
      pose,
      doc,
      turret,
      0,
      [attacker, near],
      [{ id: "rock", x: 0, y: 20, radius: 5 }],
    ),
  ).toMatchObject({ hit: undefined, blockedBy: "rock" });
});
test("rotated ships resolve bearings and effects in the same frame", () => {
  const source = { ...pose, heading: Math.PI / 2 };
  const target = { ...attacker, x: -95, y: 0 };
  const bearing = scanBearing(source, doc, turret, target)!;
  expect(bearing).toBeCloseTo(0);
  expect(
    traceMount(source, doc, turret, bearing, [target], []).hit?.shipId,
  ).toBe("attacker");
});

test("manual slew follows the legal sector across angle wrap and respects elapsed time", () => {
  const turret = { ...arcs[0], arcDeg: 270, traverseDegPerS: 60 };
  const stop = (3 * Math.PI) / 4;
  expect(canTraverseMount(turret, -stop, stop, 1.5)).toBe(false);
  expect(canTraverseMount(turret, -stop, stop, 4.5)).toBe(true);
  expect(canTraverseMount({ ...turret, arcDeg: 360 }, -stop, stop, 1.5)).toBe(
    true,
  );
  const aft = { ...turret, boresightRad: Math.PI };
  expect(canTraverseMount(aft, Math.PI - 0.1, -Math.PI + 0.1, 0.2)).toBe(true);
  expect(canTraverseMount(aft, Math.PI - 0.1, -Math.PI + 0.1, 0.1)).toBe(false);
});

test("instant point defence, responsive flak, and unrestricted heavy dorsal gun on pinned Marauder", () => {
  const maw = prefabMountArcs(prefabById("rj.l.maw")!, catalog);
  const pd = maw.find((a) => a.component === "point-defense.md")!;
  expect(pd.arcDeg).toBe(360);
  expect(turnMount(pd, 0, Math.PI, 0.00001)).toBe(Math.PI);
  expect(canTraverseMount(pd, 0, Math.PI, 0)).toBe(true);
  const arcs = prefabMountArcs(prefabById("rj.m.marauder")!, catalog);
  const gun = arcs.find((a) => a.mount === "guns")!;
  const heavy = {
    ...gun,
    ...fireControlArc("rj.m.marauder", "guns", gun, gun.component),
  };
  expect(heavy).toMatchObject({ kind: "turret", arcDeg: 360 });
  expect(turnMount(heavy, 0, Math.PI, 0.1)).toBeCloseTo(0.3 * Math.PI);
  expect(canTraverseMount(heavy, 0, Math.PI, 0.1)).toBe(false);
  expect(fireControlArc("rj.m.marauder", "guns", gun, "missile-pod.md")).toBe(
    gun,
  );
  expect(
    fireControlArc("rj.m.marauder-plan", "guns", gun, gun.component).arcDeg,
  ).toBe(360);
  const launcher = arcs.find((a) => a.mount === "missiles")!;
  expect(fireControlArc("rj.m.marauder", "missiles", launcher)).toMatchObject({
    kind: "fixed",
    arcDeg: 24,
  });
});
test("falloff and payload limits use the same capped trace as the helm", () => {
  expect(mountTraceRange(turret)).toBe(400);
  expect(mountEffectiveRange(turret)).toBe(280);
  expect(mountDamageFactor(turret, 280)).toBe(1);
  expect(mountDamageFactor(turret, 340)).toBeCloseTo(0.7);
  expect(mountDamageFactor(turret, 400)).toBeCloseTo(0.4);
  expect(mountDamageFactor(turret, 401)).toBe(0);
  expect(mountDamageFactor(turret, 360, "seeker")).toBe(1);
  expect(mountDamageFactor(turret, 150, "breaker")).toBe(1.65);
  expect(mountTraceRange(turret, "breaker")).toBe(280);
  expect(mountDamageFactor(turret, 281, "breaker")).toBe(0);
});

test("triple salvo trades cadence for synchronized barrels at equal ammunition, damage and thermal throughput", () => {
  const definitions = shipComponentCatalogFor(catalog.revision);
  const triple = definitions.components.find((c) => c.id === "autocannon.lg")!;
  const shot = weaponCycle(triple, "rotating", 2);
  const salvo = weaponCycle(triple, "salvo", 2);
  expect(shot).toMatchObject({
    barrelMask: 4,
    nextBarrel: 0,
    roundsPerShot: 1,
    cooldownMs: 750,
  });
  expect(salvo).toMatchObject({
    barrelMask: 7,
    nextBarrel: 2,
    roundsPerShot: 3,
    cooldownMs: 2250,
  });
  expect(salvo.damagePerShot).toBe(3 * shot.damagePerShot);
  expect(salvo.heatPerShotJ).toBe(3 * shot.heatPerShotJ);
  const dry = weaponCycle(triple, "rotating", 2, 0);
  expect(dry.coolingW).toBeLessThan(shot.coolingW);
  const state = { heatJ: 27000, updatedMicros: 1000000n };
  expect(remainingWeaponHeat(state, 999999n, shot.coolingW)).toBe(27000);
  expect(remainingWeaponHeat(state, 3000000n, shot.coolingW)).toBe(0);
  expect(remainingWeaponHeat(state, 3000000n, dry.coolingW)).toBeGreaterThan(0);
  for (const component of definitions.components.filter((c) => c.weapon)) {
    const cycle = weaponCycle(component, "salvo");
    expect(cycle.energyPerShotJ).toBe(
      (component.kind === "laser-cannon"
        ? component.weapon!.energyPerShotKj
        : component.weapon!.capacitorKjPerShot) * 1000,
    );
    expect(cycle.heatPerShotJ).toBeGreaterThan(0);
    expect(cycle.heatPerShotJ).toBeLessThanOrEqual(cycle.heatCapacityJ);
  }
});

test("the gun of size XL fires its four barrels in turn, or all at once and waits as long", () => {
  const gun = shipComponentCatalogFor(catalog.revision).components.find(
    (c) => c.id === "autocannon.xl",
  )!;
  const masks: number[] = [];
  let next = 0;
  for (let i = 0; i < 5; i++) {
    const shot = weaponCycle(gun, "rotating", next);
    masks.push(shot.barrelMask);
    next = shot.nextBarrel;
  }
  expect(masks).toEqual([1, 2, 4, 8, 1]);
  const shot = weaponCycle(gun, "rotating"),
    salvo = weaponCycle(gun, "salvo");
  expect(salvo.barrelMask).toBe(15);
  expect(salvo.cooldownMs).toBe(4 * shot.cooldownMs);
  expect(salvo.damagePerShot).toBe(4 * shot.damagePerShot);
});

test("railguns and lasers reserve authored hold-to-charge windows and hold heat inside an unchanged firing interval", () => {
  const parts = shipComponentCatalogFor(catalog.revision).components;
  for (const [id, chargeMs, cooldownMs] of [
    ["railgun.md", 1500, 6000],
    ["railgun.lg", 2400, 10000],
    ["laser-cannon.sm", 400, 1000],
    ["laser-cannon.md", 600, 1334],
    ["laser-cannon.lg", 900, 2000],
    ["autocannon.lg", 0, 750],
    ["plasma-turret.md", 0, 2500],
  ] as const) {
    const cycle = weaponCycle(parts.find((p) => p.id === id)!);
    expect(cycle).toMatchObject({
      chargeMs,
      cooldownMs,
    });
    if (chargeMs > 0) expect(cycle.holdHeatW).toBeGreaterThan(0);
    else expect(cycle.holdHeatW).toBe(0);
  }
});

test("PDCs pay for every burst round and do little shield damage per second compared with large guns", () => {
  const parts = shipComponentCatalogFor(catalog.revision).components;
  const cycle = (id: string) => weaponCycle(parts.find((p) => p.id === id)!);
  const heavy = cycle("autocannon.lg");
  for (const id of ["point-defense.sm", "point-defense.md"]) {
    const pd = cycle(id);
    expect(pd.roundsPerShot).toBe(PDC_BURST.rounds);
    // At least the older 35 ms cadence, sustained across bursts.
    expect(pd.cooldownMs / pd.roundsPerShot).toBeLessThanOrEqual(35);
    // Burst size must not change the settled damage per second.
    const part = parts.find((p) => p.id === id)!;
    expect(pd.damagePerShot / pd.cooldownMs).toBeCloseTo(
      (part.weapon!.damagePerShot * 0.5) / 90,
    );
    expect(pd.damagePerShot / pd.cooldownMs).toBeLessThan(
      heavy.damagePerShot / heavy.cooldownMs / 5,
    );
    const shield = shieldResponse(pd.damagePerShot, "pdc", 100);
    expect(shield.physical).toBe(0);
    expect((shield.drained * 1000) / pd.cooldownMs).toBeLessThan(8);
    expect(shieldResponse(pd.damagePerShot, "pdc", 0).physical).toBe(
      pd.damagePerShot,
    );
  }
});

test("a clear deck point has no automatic target and only taller hardware screens a chosen gun", () => {
  const platform = prefabById("fed.s.sentinel")!;
  const objects = prefabShipObjects(platform, catalog);
  const gun = objects.find((p) => p.id === "mount:turret-n")!;
  const mast = objects.find((p) => p.id === "mount:sensor")!;
  const at = partPoint(platform, gun),
    from = partPoint(
      platform,
      objects.find((p) => p.id === "mount:turret-s")!,
    );
  const taller = {
    ...mast,
    max: [mast.max[0], mast.max[1], gun.max[2] + 1] as typeof mast.max,
  };
  expect(exposedPart(platform, [gun], from, new Set())).toBeUndefined();
  expect(exposedPart(platform, [gun, taller], at, new Set(), from)).toBe(
    taller,
  );
  expect(
    exposedPart(platform, [gun, taller], at, new Set([mast.id]), from),
  ).toBe(gun);
});
