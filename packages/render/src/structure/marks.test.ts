import { expect, it } from "vitest";
import {
  FED_SENTINEL,
  prefabById,
  SHIP_PLANS,
  STATION_CORE_PLAN,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  buildStructure,
  outsideOfStructure,
} from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { structureDecals } from "./marks";

it.each([
  ["fed.l.bastion-plan", "hold-outside"],
  ["fed.l.kestrel-plan", "stores-outside"],
  ["fed.m.heron-plan", "personnel-outside"],
])(
  "%s leaves the first letter clear of the starboard door control",
  (id, control) => {
    const doc = prefabById(id)!;
    const button = doc.logic!.devices.find((d) => d.id === control)!;
    const built = buildStructure(
      outsideOfStructure(structureOfShip(doc, defaultPrefabComponentCatalog())),
    );
    const sign = structureDecals(built).find(
      (d) => d.kind === "slogan" && d.normal[1] === -1,
    )!;
    // Starboard reads along plan +X. Allow for the 28 cm panel and its
    // projection across the paint when viewed from beside the door.
    const [left, right] = sign.corners;
    expect(left[0] - button.at![0]).toBeGreaterThanOrEqual(0.25);
    expect(right[0] - left[0]).toBeGreaterThanOrEqual(1.75);
  },
);

it("hoists, wings and landing gear leave no broken slogans on ship and station sides", () => {
  const catalog = defaultPrefabComponentCatalog();
  const fort = buildStructure(structureOfShip(FED_SENTINEL, catalog));
  const marks = structureDecals(fort);
  expect(marks.some((d) => d.kind === "slogan")).toBe(false);
  expect(marks.filter((d) => d.kind === "name")).toHaveLength(4);
  let free = 0;
  for (const d of [...STATION_PLANS, STATION_CORE_PLAN, ...SHIP_PLANS]) {
    const built = buildStructure(structureOfShip(d, catalog));
    const words = built.names.filter((n) => n.what === "slogan");
    if (!words.length) continue;
    if (d.id === "fed.l.own-station" || d.id === "fed.m.crest-plan") {
      expect(
        structureDecals(built).some((n) => n.kind === "slogan"),
        d.id,
      ).toBe(false);
      continue;
    }
    free += words.length;
    expect(
      structureDecals(built).filter((n) => n.kind === "slogan"),
      d.id,
    ).toHaveLength(words.length);
  }
  expect(free).toBeGreaterThan(0);
});
