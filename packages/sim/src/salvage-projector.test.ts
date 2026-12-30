import { prefabById } from "@sidereal/content/prefabs";
import { shipPart } from "@sidereal/content/ship-part-items";
import { planToShipMetres } from "./prefab-deck-objects";
import { tractorCapacity } from "@sidereal/content/technology";
import { expect, it } from "vitest";
import {
  projectorsForPickup,
  salvageProjectors,
  type SalvageProjector,
} from "./salvage-projector";

it("ranks reachable heads from their installed positions as the hull turns", () => {
  const pose = { x: 400, y: 100, vx: 0, vy: 0, heading: Math.PI / 2, omega: 0 };
  const capacity = tractorCapacity({
    id: "tractor-projector.sm",
    sizeClass: "SM",
  });
  const heads: SalvageProjector[] = [
    { capacity, mountId: "rear", at: [-4, 0], rangeM: 200 },
    { capacity, mountId: "far", at: [4, 0], rangeM: 100 },
    { capacity, mountId: "short", at: [4, 0], rangeM: 46 },
    { capacity, mountId: "unreachable", at: [6, 0], rangeM: 39 },
  ];
  const ranked = projectorsForPickup(heads, pose, { x: 400, y: 150 });
  expect(ranked.map((p) => p.mountId)).toEqual(["short", "far", "rear"]);
  expect(ranked[0]).toMatchObject({ x: 400, y: 104, apart: 46 });
  expect(
    projectorsForPickup([...heads].reverse(), pose, { x: 400, y: 150 }),
  ).toEqual(ranked);
  expect(
    projectorsForPickup(
      heads,
      { ...pose, heading: -Math.PI / 2 },
      { x: 400, y: 150 },
    )[0]?.mountId,
  ).toBe("rear");
});

const turned = {
  x: 400,
  y: -200,
  vx: 0,
  vy: 0,
  omega: 0,
  heading: Math.PI / 2,
};
const head = (sizeClass: "MD" | "LG"): SalvageProjector => ({
  mountId: "fan",
  at: [20, -10],
  rangeM: 200,
  capacity: tractorCapacity({
    id: `tractor-projector.t3.${sizeClass.toLowerCase()}`,
    sizeClass,
  }),
});
const point = (degrees: number) => ({
  x: 410 + 50 * Math.cos((degrees * Math.PI) / 180),
  y: -180 + 50 * Math.sin((degrees * Math.PI) / 180),
});
it("admits only one full-width sector from the turned fitting while retaining independent pulls", () => {
  const admits = (size: "MD" | "LG", angles: number[], target: number) =>
    projectorsForPickup(
      [head(size)],
      turned,
      point(target),
      new Map([["fan", angles.map(point)]]),
    )[0]?.available;
  expect(admits("MD", [0], 180)).toBe(true);
  expect(admits("MD", [0, 180], 5)).toBe(false);
  expect(admits("MD", [150, -179, -170], -150)).toBe(true);
  expect(admits("MD", [150, -179], -149.99)).toBe(false);
  expect(admits("MD", [-30, 0, 30, 5], 10)).toBe(false);
  expect(admits("LG", [0, 120], 240)).toBe(true);
  expect(admits("LG", [0, 120, 240], 15)).toBe(false);
  expect(admits("LG", [315, 345, 0, 15, 30], 45)).toBe(true);
  expect(admits("LG", [315, 345, 0], 45.01)).toBe(false);
  expect(admits("LG", [315, 345, 0, 15, 30, 45], 40)).toBe(false);
});

it("extends a fan and leaves it open when an independent head can take the outlier", () => {
  const fan = head("MD");
  const other = {
    ...fan,
    mountId: "other",
    rangeM: 180,
    capacity: tractorCapacity({ id: "tractor-projector.sm", sizeClass: "SM" }),
  };
  const held = new Map([["fan", [point(10)]]]);
  const first = (angle: number) =>
    projectorsForPickup([other, fan], turned, point(angle), held)[0]?.mountId;
  expect(first(20)).toBe("fan");
  expect(first(170)).toBe("other");
  held.set("other", [point(90)]);
  expect(first(170)).toBe("fan");
});

it("uses the placed mount centre and respects fitted upgrades and empty overrides", () => {
  const doc = prefabById("fed.l.bastion-plan")!;
  const mount = doc.mounts.find((m) => m.id === "tractor")!;
  const [stock] = salvageProjectors(doc);
  expect(stock!.at).toEqual(
    planToShipMetres(doc)([mount.at[0] + 1, mount.at[1] + 1]),
  );
  const replacement = (id: string) =>
    id === "tractor" ? shipPart("part.tractor-projector.t3.md") : undefined;
  expect(
    salvageProjectors(doc, undefined, replacement)[0]?.capacity.maximum,
  ).toBe(4);
  expect(salvageProjectors(doc, undefined, () => undefined)).toEqual([]);
  expect(salvageProjectors(doc)[0]?.capacity.maximum).toBe(2);
});
