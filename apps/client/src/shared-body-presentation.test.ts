import { describe, expect, it } from "vitest";
import { SharedWorldStore } from "@sidereal/net";
import {
  SHARED_SYSTEM_SEED,
  SOLAR_SYSTEM,
} from "@sidereal/content/shared-system";
import {
  sharedBodyPresentation,
  bodyDestinations,
  bodyDisplayName,
} from "./shared-body-presentation";
const admission = {
  characterId: "actor",
  shipId: "ship",
  systemId: "system",
  revision: 1n,
};
const canonical = SHARED_SYSTEM_SEED.bodies.find((b) => b.kind === "planet")!;
const description = {
  bodyId: canonical.id,
  kind: "planet",
  appearance: "ice",
  radius: 81,
  height: -91,
  seed: 22,
};
const motion = (x: number, tick: bigint) => ({
  bodyId: canonical.id,
  systemId: "system",
  cellX: 0n,
  cellY: 0n,
  serverTick: tick,
  x,
  y: -321,
  vx: 4,
  vy: 5,
  heading: 0.4,
  omega: 0.1,
});
describe("accepted shared body presentation", () => {
  it("uses canonical display keys but never substitutes seed geometry or position", () => {
    const store = new SharedWorldStore();
    store.upsert("admission", admission);
    store.upsert("bodyDescription", description);
    expect(sharedBodyPresentation(store, 1000)).toEqual([]);
    store.upsert("bodyMotion", motion(456, 1n));
    expect(sharedBodyPresentation(store, 1000, false)[0]).toEqual({
      id: canonical.id,
      key: canonical.key,
      kind: "planet",
      appearance: "ice",
      radius: 81,
      height: -342,
      seed: 22,
      x: 456,
      y: -321,
      vx: 4,
      vy: 5,
      heading: 0.4,
      omega: 0.1,
    });
    expect(
      bodyDestinations(sharedBodyPresentation(store, 1000, false))[0],
    ).toMatchObject({ id: canonical.id, x: 456, y: -321, appearance: "ice" });
  });
  it("samples interpolated render motion separately from accepted navigation position", () => {
    const store = new SharedWorldStore(() => 1000);
    store.upsert("admission", admission);
    store.upsert("bodyDescription", description);
    store.upsert("bodyMotion", motion(0, 1n), 0, 900);
    store.upsert("bodyMotion", motion(10, 3n), 0, 1000);
    expect(sharedBodyPresentation(store, 1050)[0].x).toBeCloseTo(5);
    expect(sharedBodyPresentation(store, 1050, false)[0].x).toBe(10);
    store.upsert("admission", {
      ...admission,
      systemId: "elsewhere",
      revision: 2n,
    });
    expect(sharedBodyPresentation(store, 1050)).toEqual([]);
  });
  it("removes deleted or revoked contacts and never derives missing positions", () => {
    const store = new SharedWorldStore();
    store.upsert("bodyDescription", description);
    store.upsert("bodyMotion", motion(90, 1n));
    expect(sharedBodyPresentation(store, 1000)).toEqual([]);
    store.upsert("admission", admission);
    expect(sharedBodyPresentation(store, 1000)).toHaveLength(1);
    store.remove("bodyMotion", canonical.id);
    expect(sharedBodyPresentation(store, 1000)).toEqual([]);
  });
});

it("labels authored planets and moons while preserving accepted navigation coordinates", () => {
  const moon = SOLAR_SYSTEM.bodies.find((body) => body.name === "Bise I")!;
  expect(
    bodyDestinations([
      { id: moon.id, key: moon.key, kind: "planet", x: 123, y: 456 },
    ]),
  ).toEqual([{ id: moon.id, kind: "planet", name: "Bise I", x: 123, y: 456 }]);
});

it("prefers live server body names immediately for renamed and newly added bodies (#1066)", () => {
  const store = new SharedWorldStore();
  store.upsert("admission", admission);
  store.upsert("bodyDescription", { ...description, name: "New Leste" });
  store.upsert("bodyMotion", motion(456, 1n));
  store.upsert("bodyDescription", {
    bodyId: "brand-new-planet",
    kind: "planet",
    appearance: "ice-r026",
    radius: 25,
    height: -80,
    seed: 9,
    name: "Caldera",
  });
  store.upsert("bodyMotion", {
    ...motion(900, 1n),
    bodyId: "brand-new-planet",
  });
  store.upsert("bodyDescription", {
    bodyId: "brand-new-moon",
    kind: "moon",
    appearance: "rocky-moon-1-r002",
    radius: 6,
    height: -55,
    seed: 3,
    name: "Caldera I",
  });
  store.upsert("bodyMotion", {
    ...motion(950, 1n),
    bodyId: "brand-new-moon",
  });
  const bodies = sharedBodyPresentation(store, 1000, false);
  expect(bodies.map((b) => bodyDisplayName(b)).sort()).toEqual([
    "Caldera",
    "Caldera I",
    "New Leste",
  ]);
  expect(
    bodyDestinations(bodies)
      .map((d) => d.name)
      .sort(),
  ).toEqual(["Caldera", "Caldera I", "New Leste"]);
});
