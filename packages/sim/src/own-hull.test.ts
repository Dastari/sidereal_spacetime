import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { expect, it } from "vitest";
import { barrelHeight, clearsOwnHull } from "./own-hull";
import { arcAllows } from "@sidereal/content/ship-mount-tiles";
import { traceMount } from "./ship-defense";

const block = (x0: number, x1: number, roofM: number) => ({
    outline: {
      outer: [
        [x0, -10],
        [x1, -10],
        [x1, 10],
        [x0, 10],
      ] as [number, number][],
      holes: [],
    },
    roofM,
  }),
  // A gun on a roof of 5 m, 4 m from its edge, looking along +x.
  clears = (parts: ReturnType<typeof block>[], away: number, height = 6.8) =>
    clearsOwnHull(parts, [0, 0], height, [1, 0], away);

it("fires over its own roof and over lower ones, but not through a higher part", () => {
  const roof = block(-20, 4, 5);
  expect(clears([roof], 200)).toBe(true);
  expect(clears([roof, block(10, 30, 5)], 200)).toBe(true);
  expect(clears([roof, block(10, 30, 10)], 200)).toBe(false);
  // Behind the gun, or behind the target, nothing is in the way.
  expect(clears([roof, block(-40, -20, 10)], 200)).toBe(true);
  expect(clears([roof, block(210, 230, 10)], 200)).toBe(true);
});

it("cannot see down behind its own roof: that is what struts are for", () => {
  const roof = block(-20, 4, 5);
  expect(clears([roof], 6)).toBe(false);
  expect(clears([roof], 12)).toBe(true);
  // From the middle of a wide roof the hidden strip is wider.
  expect(clears([block(-20, 30, 5)], 50)).toBe(false);
  expect(clears([block(-20, 30, 5)], 90)).toBe(true);
});

it("sees through the hole in a part, and starts inside it or not", () => {
  const ring = block(-20, 20, 10);
  const holed = {
    ...ring,
    outline: {
      ...ring.outline,
      holes: [block(-8, 8, 0).outline.outer.slice().reverse()],
    },
  };
  expect(clearsOwnHull([holed], [0, 0], 6, [1, 0], 7)).toBe(true);
  expect(clearsOwnHull([holed], [0, 0], 6, [1, 0], 15)).toBe(false);
  expect(clearsOwnHull([ring], [0, 0], 6, [1, 0], 7)).toBe(false);
});

it("counts the mount and the size of the gun", () => {
  expect(barrelHeight("laser-cannon.lg", "turret")).toBeCloseTo(1.775);
  expect(barrelHeight("point-defense.sm", "fixed")).toBeCloseTo(0.85);
});

it("takes no field of fire from the guns of the ships there are", () => {
  const catalog = defaultPrefabComponentCatalog(),
    pose = { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 };
  let guns = 0;
  for (const doc of PREFAB_SHIPS) {
    // Only parts of the size XXL stand in the way of a gun, and no ship has one.
    for (const { component } of doc.mounts)
      expect(component, doc.id).not.toMatch(/\.xxl$/);
    for (const arc of prefabMountArcs(doc, catalog)) {
      if (arc.category !== "weapon") continue;
      guns++;
      for (let degrees = -180; degrees < 180; degrees += 5) {
        const heading = (degrees * Math.PI) / 180;
        if (arcAllows(arc, heading))
          expect(
            traceMount(pose, doc, arc, heading, [], []).ownHull,
            `${doc.id} ${arc.mount} ${degrees}`,
          ).toBe(false);
      }
    }
  }
  expect(guns).toBeGreaterThan(20);
});
