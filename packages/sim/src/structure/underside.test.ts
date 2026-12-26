import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { buildStructure } from "./build";
import { structureOfShip } from "./from-ship";

const catalog = defaultPrefabComponentCatalog();

test.each([
  "fed.m.wayfarer-plan",
  "rj.l.maw-plan",
  "fed.s.shuttle-plan",
  "au.s.lumen-plan",
])(
  "%s has a strip with lamps below, and no part lower than its struts",
  (id) => {
    const { layers } = buildStructure(
        structureOfShip(prefabById(id)!, catalog),
      ),
      below = layers.filter(
        ({ axis, part, to }) =>
          axis === "up" && to < 0 && /^hull\.(plate|trim|line)$/.test(part),
      ),
      // The folded struts are the lowest part of a hull: with them it passes the sill of
      // a hangar.
      lowest = Math.min(
        ...layers
          .filter(({ part }) => part === "gear.cheek")
          .flatMap(({ points }) => points.map(([, up]) => up)),
      );
    for (const part of ["hull.trim", "hull.line"])
      expect(below.some((layer) => layer.part === part)).toBe(true);
    for (const { from, proud } of below)
      expect(from + (proud?.[0] ?? 0)).toBeGreaterThan(lowest);
  },
);
