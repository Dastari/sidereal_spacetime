import {
  economySettings,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { SharedWorldStore } from "@sidereal/net";
import { expect, it } from "vitest";
import {
  bodyDestinations,
  sharedBodyPresentation,
} from "./shared-body-presentation";

function fixture() {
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
  return { store, body, motion, admission, navigation };
}

it("refreshes cached body sizes when the tuning changes", () => {
  const { navigation } = fixture();
  const first = navigation();
  const size = economySettings.get("setting:space:body-size:planet")!;
  withEconomyFactors({ [size.id]: { price: size.factor(3) } }, () => {
    expect(navigation()[0]?.radius).toBe(6);
  });
  expect(navigation()[0]?.radius).toBe(first[0]?.radius);
});

it("shares only unchanged body data across navigation updates", () => {
  const { store, navigation, body, motion } = fixture();
  // Sorted tables can arrive separately. Only matching, admitted IDs belong.
  const star = {
    ...body,
    bodyId: "star",
    kind: "star",
    starJson: '{"radiationM":42}',
  };
  store.upsert("bodyDescription", star);
  store.upsert("bodyDescription", { ...body, bodyId: "missing" });
  store.upsert("bodyMotion", { ...motion, bodyId: "orphan" });
  store.upsert("bodyMotion", { ...motion, bodyId: "star" });
  const previous = navigation();
  expect(previous.map((row) => row.id)).toEqual(["planet", "star"]);
  store.upsert("bodyMotion", {
    ...motion,
    bodyId: "star",
    x: 3,
    y: 9,
    vx: 1,
    vy: 2,
    heading: 1.2,
    omega: 3,
    serverTick: 2n,
  });
  const moved = navigation();
  expect(moved[0]).toBe(previous[0]);
  expect(moved[1]).toMatchObject({
    x: 3,
    y: 9,
    vx: 1,
    vy: 2,
    heading: 1.2,
    omega: 3,
    star: { radiationM: 42 },
  });
  expect(moved[1]?.star).toBe(previous[1]?.star);
  expect(previous[1]?.x).toBe(1);
  store.upsert("bodyDescription", { ...star, starJson: '{"radiationM":84}' });
  expect(navigation()[1]?.star?.radiationM).toBe(84);
  store.remove("bodyMotion", body.bodyId);
  expect(navigation().map((row) => row.id)).toEqual(["star"]);
});

it("reuses navigation only for the same admitted descriptions and motion", () => {
  const { store, navigation, body, motion, admission } = fixture();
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
