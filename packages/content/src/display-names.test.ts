import { expect, test } from "vitest";
import {
  GUN_PLATFORM_NAME,
  SHIP_NAMES,
  shipName,
  shownMarkings,
} from "./display-names";
import {
  FED_SENTINEL,
  PREFAB_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
  prefabById,
} from "./prefabs";

const ALL = [...PREFAB_SHIPS, ...WATCH_SHIPS, ...SHIP_PLANS, FED_SENTINEL];
const version = (id: string, ship: string) =>
  id === ship || id === `${ship}-plan` || id === `${ship}-fleet`;

test("every listed name belongs to a design and fits the hull lettering", () => {
  for (const [ship, name] of Object.entries(SHIP_NAMES)) {
    const designs = ALL.filter(({ id }) => version(id, ship));
    expect(designs, ship).not.toEqual([]);
    for (const design of designs) {
      expect(design.name, design.id).not.toBe(name);
      expect(shipName(design)).toBe(name);
      // The painted letters: at most 16, capitals only.
      expect(shownMarkings(design).name).toMatch(/^[A-Z0-9 ._/-]{0,16}$/);
    }
  }
  expect(GUN_PLATFORM_NAME).toBe("Nore");
});

test("a new name reaches the hull; the blueprint and the rest of the paint stay", () => {
  const design = prefabById("fed.s.wren")!;
  const before = structuredClone(design.markings);
  expect(shownMarkings(design)).toEqual({ ...before, name: "TEAL" });
  expect(design.markings).toEqual(before);
  const bare = { id: design.id, markings: { ...before, name: "" } };
  expect(shownMarkings(bare)).toBe(bare.markings);
});

test("a design without a new name shows its own", () => {
  const design = prefabById("fed.s.petrel-fleet") ?? {
    id: "x",
    name: "Petrel",
    markings: { name: "PETREL" },
  };
  expect(shipName(design)).toBe(design.name);
  expect(shownMarkings(design)).toBe(design.markings);
});
