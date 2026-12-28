import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabSeats } from "@sidereal/sim/prefab-seats";
import { createPlacementReader } from "./FurnishingPlacement";

it("reuses only the last accepted placement layout across an airlock crossing", () => {
  const read = createPlacementReader();
  const doc = prefabById("fed.m.wayfarer-plan")!;
  const catalog = defaultPrefabComponentCatalog();
  const ship = { doc, catalog, furnishings: {} };
  const first = read(ship);
  expect(read({ ...ship, furnishings: {} })).toBe(first);
  expect(createPlacementReader()(ship)).not.toBe(first);
  const changed = read({
    ...ship,
    furnishings: {
      Cargo_crate_1: { dx: 1, dy: 0, yaw: 0, snap: true, deleted: false },
    },
  });
  expect(changed.frame).not.toBe(first.frame);
  const restored = read(ship);
  expect(restored).not.toBe(first);
  expect(read({ ...ship, catalog: { ...catalog } })).not.toBe(restored);
  const current = read(ship);
  expect(read({ ...ship, doc: { ...doc } })).not.toBe(current);
});

it("keeps all seats and bed approaches when sharing the placement frame at the helm", () => {
  const doc = prefabById("fed.l.bastion")!;
  const catalog = defaultPrefabComponentCatalog();
  const { frame, furnishings } = createPlacementReader()({
    doc,
    catalog,
    furnishings: {},
  });
  const seats = prefabSeats(doc, catalog, furnishings);
  expect(seats.some((s) => s.placementId.startsWith("prefab:mount:"))).toBe(
    true,
  );
  expect(prefabSeats(doc, catalog, furnishings, frame)).toEqual(seats);
});
