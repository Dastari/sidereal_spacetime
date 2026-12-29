import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { expect, it } from "vitest";
import { shipLogicModel } from "../ship-logic-model";
import { buildStructure, outsideOfStructure } from "./build";
import { hullButton } from "./button";
import { hasHood, structureOfShip } from "./from-ship";
import { layerBounds, layerHolds, TEXELS } from "./layers";

it("puts the button of every hull on the plates that are drawn over its wall, never under them", () => {
  const catalog = defaultPrefabComponentCatalog();
  let checked = 0;
  for (const doc of SHIP_PLANS) {
    if (hasHood(doc)) continue;
    const [ox, oy] = prefabOrigin(doc),
      layers = buildStructure(
        outsideOfStructure(structureOfShip(doc, catalog)),
      ).layers.filter(({ role }) => !["paint", "leaf"].includes(role));
    for (const panel of shipLogicModel(doc, catalog)?.panels ?? []) {
      if (panel.side !== "exterior") continue;
      const { height, out, gap = 0.07 } = hullButton(doc, catalog, panel),
        [nx, ny] = [panel.normal[1], -panel.normal[0]],
        solid = (off: number, u = 0, v = 0) => {
          const x =
              (ox + panel.surface[1] + nx * (out + off)) * TEXELS - ny * u,
            y = (oy - panel.surface[0] + ny * (out + off)) * TEXELS + nx * u,
            z = 3 + height * TEXELS + v,
            last = [...layers]
              .reverse()
              .find(
                (layer) =>
                  layerBounds(layer).low[2]! < z && layerHolds(layer, x, y, z),
              );
          return !!last && last.role !== "void";
        },
        name = `${doc.id} ${panel.deviceId}`;
      // Nothing before any part of its plate, and something behind it.
      for (const off of [0.03, 0.1, 0.25, 0.4])
        for (const u of [-2, 0, 2])
          for (const v of [-2.8, 0, 2.8])
            expect(solid(off, u, v), `${name} is covered`).toBe(false);
      if (out) expect(solid(-0.03 - gap), `${name} floats`).toBe(true);
      expect(height).toBeGreaterThan(0.9);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(30);
});

it("reads the edited deck again after placing the buttons of the previous design", () => {
  const catalog = defaultPrefabComponentCatalog();
  const doc = structuredClone(prefabById("fed.m.wayfarer-plan")!);
  const before = structureOfShip(doc, catalog);
  expect(before.buttons?.length).toBeGreaterThan(0);
  const door = before.doors.find(({ id }) =>
    doc.edges.some((edge) => edge.id === id),
  )!;
  const editedDoc = {
    ...doc,
    edges: doc.edges.filter(({ id }) => id !== door.id),
  };
  const edited = structureOfShip(editedDoc, catalog);
  expect(edited.doors.some(({ id }) => id === door.id)).toBe(false);
  expect(before.doors).toContain(door);
});
