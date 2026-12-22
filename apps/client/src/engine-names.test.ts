import { expect, test } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { engineNames } from "./engine-names";

const catalog = defaultPrefabComponentCatalog();
const wren = PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!;
const sources = (doc: (typeof PREFAB_SHIPS)[number]) =>
  prefabFlightModel(doc, catalog)
    .fittings.filter((f) => f.role === "actuator")
    .map((f) => f.sourceId);

test("the Wren's engines are named by place and push", () => {
  expect(engineNames(sources(wren), wren)).toEqual([
    "Starboard main drive",
    "Starboard main drive, reverse",
    "Centre main drive",
    "Centre main drive, reverse",
    "Port main drive",
    "Port main drive, reverse",
    "Bow starboard thruster, to port",
    "Bow starboard thruster, forward",
    "Bow starboard thruster, back",
    "Bow port thruster, to starboard",
    "Bow port thruster, back",
    "Bow port thruster, forward",
    "Stern starboard thruster, to port",
    "Stern starboard thruster, forward",
    "Stern starboard thruster, back",
    "Stern port thruster, to starboard",
    "Stern port thruster, back",
    "Stern port thruster, forward",
  ]);
});

test("every engine on every ship has a name of its own", () => {
  for (const doc of PREFAB_SHIPS) {
    const names = engineNames(sources(doc), doc);
    expect(new Set(names).size, doc.id).toBe(names.length);
    expect(
      names.filter((n) => /Engine|undefined/.test(n)),
      doc.id,
    ).toEqual([]);
  }
});

test("engines of an unknown ship are numbered", () => {
  expect(engineNames(["mount-a", "mount-b"])).toEqual(["Engine 1", "Engine 2"]);
});
