import { expect, test } from "vitest";
import { readShipPrefab, validateShipPrefab } from "../ship-prefab";
import { defaultPrefabComponentCatalog } from "../ship-prefab-catalog";
import { FED_CREST, FED_WREN } from "./federation";
import {
  CW_CUTTER,
  CW_PATROL,
  PREFAB_SHIPS,
  prefabById,
  SHIP_LIGHT_BARS,
  STARTER_CANDIDATES,
  WATCH_SHIPS,
} from "./index";

test.each([
  [CW_PATROL, FED_WREN],
  [CW_CUTTER, FED_CREST],
])("$id is a ship of its own on a known hull", (ship, hull) => {
  expect(prefabById(ship.id)).toBe(ship);
  expect(PREFAB_SHIPS).not.toContain(ship);
  expect(STARTER_CANDIDATES).not.toContain(ship.id);
  const document = readShipPrefab(JSON.parse(JSON.stringify(ship)));
  expect(
    validateShipPrefab(document, defaultPrefabComponentCatalog()).filter(
      ({ severity }) => severity === "error",
    ),
  ).toEqual([]);
  // Only names, colours and marks differ: the paint gives no advantage.
  const own = [
    "id",
    "name",
    "description",
    "revision",
    "faction",
    "role",
    "theme",
    "markings",
  ];
  const rest = (doc: object) =>
    Object.fromEntries(
      Object.entries(doc).filter(([key]) => !own.includes(key)),
    );
  expect(rest(ship)).toEqual(rest(hull));
  expect(ship.theme).toBe("security");
  expect(hull.theme).toBe("federation");
});

test("every Watch ship has a light bar over its own hull", () => {
  for (const ship of WATCH_SHIPS) {
    const [x, y, z] = SHIP_LIGHT_BARS[ship.id]!;
    const room = ship.rooms.find(
      ({ rect }) => x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3],
    );
    expect(room).toBeDefined();
    expect(z).toBeGreaterThan(3);
  }
  expect(Object.keys(SHIP_LIGHT_BARS)).toEqual(WATCH_SHIPS.map((s) => s.id));
});
