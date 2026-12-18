import { test, expect } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { systemsMap } from "./systems-map";
const catalogRevision = defaultPrefabComponentCatalog().revision;
const shipId = "mine",
  scope = { shipId, actorId: "crew" };
const doc = PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!;
test("project each prefab's geometry, ratings and proposals in the installation frame", () => {
  for (const prefab of PREFAB_SHIPS) {
    const m = systemsMap({ doc: prefab, catalogRevision }, scope, [], []);
    expect(m.hulls.length).toBeGreaterThan(0);
    for (const mount of prefab.mounts) {
      const id = "mount:" + mount.id;
      expect(
        m.locations.get(id)?.every(Number.isFinite),
        prefab.id + " " + id,
      ).toBe(true);
      expect(m.thermal.get(id)?.component).toBe(mount.component);
    }
    expect(m.installed.every((l) => l.channel === "signal")).toBe(true);
    expect(
      m.planned.every((l) => m.locations.has(l.from) && m.locations.has(l.to)),
    ).toBe(true);
  }
});
test("Wren map separates logical, damaged and proposed runs, ignores other ships and invalid paths", () => {
  const route = {
    shipId,
    networkKind: "power",
    fromNodeId: "mount:main-s",
    toNodeId: "junction:port",
    waypointsJson: "[[0,0],[1,0]]",
    severed: true,
  };
  const cargo = { shipId, id: "1", x: 2, y: -3 };
  const m = systemsMap(
    { doc, catalogRevision },
    scope,
    [route, { ...route, shipId: "other" }, { ...route, waypointsJson: "bad" }],
    [cargo, { ...cargo, id: "2", shipId: "other" }],
  );
  expect(m.locations.get("cargo:1")).toEqual([2, -3]);
  expect(m.locations.has("cargo:2")).toBe(false);
  expect(m.installed.filter((l) => l.channel === "signal")).toHaveLength(
    doc.logic!.links.length,
  );
  expect(m.installed.filter((l) => l.broken)).toHaveLength(1);
  expect(m.skipped).toBe(1);
  expect(m.planned.some((l) => l.channel === "power")).toBe(true);
});
