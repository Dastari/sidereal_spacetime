import { expect, test } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { shipEngines } from "./engine-names";

const catalog = defaultPrefabComponentCatalog();
const wren = PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!;
const fittings = (doc: (typeof PREFAB_SHIPS)[number]) =>
  prefabFlightModel(doc, catalog).fittings.map((f) => ({
    kind: f.role,
    sourceDeviceId: f.sourceId,
    powered: f.sourceId !== "mount-main-c#reverser",
  }));

test("the Wren has one switch for each engine, named by place", () => {
  const engines = shipEngines(fittings(wren), wren);
  expect(engines.map((e) => e.label).sort()).toEqual([
    "Bow port thruster",
    "Bow starboard thruster",
    "Centre main drive",
    "Port main drive",
    "Starboard main drive",
    "Stern port thruster",
    "Stern starboard thruster",
  ]);
  expect(engines.filter((e) => !e.on).map((e) => e.mountId)).toEqual([
    "main-c",
  ]);
});

test("every engine on every ship has a name of its own", () => {
  for (const doc of PREFAB_SHIPS) {
    const names = shipEngines(fittings(doc), doc).map((e) => e.label);
    expect(names.length, doc.id).toBeGreaterThan(0);
    expect(new Set(names).size, doc.id).toBe(names.length);
    expect(
      names.filter((n) => /Engine|undefined/.test(n)),
      doc.id,
    ).toEqual([]);
  }
});
