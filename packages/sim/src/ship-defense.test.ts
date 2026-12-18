import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { prefabEvaModel } from "./eva";
import { prefabShipObjects } from "./prefab-deck-objects";
import {
  traceMount,
  scanBearing,
  turnMount,
  impactedMount,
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
  expect(turnMount(turret, 0, 1, 0.1)).toBeCloseTo(Math.PI / 30);
  expect(turnMount(turret, 0, 1, 5)).toBeCloseTo(Math.PI / 12);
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
  ).toMatchObject({ hit: undefined, blocked: true });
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
