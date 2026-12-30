import { SharedWorldStore } from "@sidereal/net";
import { expect, it } from "vitest";
import {
  bodyDestinations,
  sharedBodyPresentation,
} from "./shared-body-presentation";

it("reuses navigation only for the same admitted descriptions and motion", () => {
  const store = new SharedWorldStore(() => 0);
  const admission = {
    characterId: "c",
    shipId: "s",
    systemId: "here",
    revision: 1n,
  };
  const body = {
    bodyId: "planet",
    kind: "planet",
    appearance: "ice",
    seed: 1,
    radius: 2,
    height: 0,
  };
  const motion = {
    systemId: "here",
    cellX: 0n,
    cellY: 0n,
    x: 1,
    y: 2,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 1n,
  };
  store.upsert("admission", admission);
  store.upsert("bodyDescription", body);
  store.upsert("bodyMotion", { ...motion, bodyId: body.bodyId });
  const navigation = () => sharedBodyPresentation(store, 200, false);
  const first = navigation();
  store.upsert("shipMotion", { ...motion, shipId: "s" });
  expect(navigation()).toBe(first);
  store.upsert(
    "bodyMotion",
    { ...motion, bodyId: body.bodyId, x: 8, serverTick: 2n },
    0,
    100,
  );
  expect(navigation()[0]?.x).toBe(8);
  expect(sharedBodyPresentation(store, 100)[0]?.x).toBe(1);
  expect(first[0]?.x).toBe(1);
  store.upsert("bodyDescription", { ...body, name: "New name" });
  expect(navigation()[0]?.name).toBe("New name");
  store.upsert("admission", { ...admission, systemId: "away", revision: 2n });
  expect(navigation()).toEqual([]);
  store.beginEpoch();
  expect(navigation()).toEqual([]);
});

it("memoizes bodyDestinations by immutable bodies array reference", () => {
  const bodies = [
    { id: "p1", key: "ice-world", kind: "planet", x: 10, y: 20 },
    { id: "b1", key: "belt-1", kind: "asteroid_belt", x: 30, y: 40 },
  ];
  const first = bodyDestinations(bodies);
  expect(first).toHaveLength(1);
  expect(bodyDestinations(bodies)).toBe(first);
  const moved = [{ ...bodies[0]!, x: 99 }, bodies[1]!];
  const second = bodyDestinations(moved);
  expect(second).not.toBe(first);
  expect(second[0]?.x).toBe(99);
});
