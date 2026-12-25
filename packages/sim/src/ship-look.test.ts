import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipMaterials } from "@sidereal/content/ship-materials";
import {
  readShipPrefab,
  SHIP_THEME_IDS,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { shipStart } from "@sidereal/content/ship-starts";
import { buildDroneSpecFor, buildQueueSteps } from "./ship-build-queue";
import {
  applyExteriorSwaps,
  exteriorSwapsOf,
  prefabExteriorAssetIdForDocument,
} from "./ship-exterior";
import { namedShip, shipLookOf, type ShipLook } from "./ship-look";
import { newShipOrder, newShipSteps } from "./ship-new";
import { orderCommands, shipOrder } from "./ship-order";
import { cockpitChoices, structureOfShip } from "./structure/from-ship";
import { editVessel, NEW_SHIP_PROFILE, PLAYER_PROFILE } from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog(),
  wren = prefabById("fed.s.wren-plan")!,
  drones = [buildDroneSpecFor("common", 1), 4, {}] as const;
const edit = (
  ship: ShipPrefabDocumentV1,
  look: Partial<ShipLook>,
  profile = PLAYER_PROFILE,
) =>
  editVessel(ship, [{ do: "look", look: { ...shipLookOf(ship), ...look } }], {
    ...{ catalog, profile },
  });
const wears = (...args: Parameters<typeof edit>) => {
  const done = edit(...args);
  if (!done.ok) throw Error(done.problems[0]!.text);
  return done;
};
const mine: ShipLook = {
  theme: "riftjack",
  cockpit: "dome",
  ...{ name: "LITTLE ROCK", number: "LR 7" },
  emblem: "leaf",
};

it("changes nothing but the look, can be stored, and is undone completely", () => {
  const { document, undo } = wears(wren, mine);
  expect(readShipPrefab(JSON.parse(JSON.stringify(document)))).toEqual(
    document,
  );
  expect(shipLookOf(document)).toEqual(mine);
  expect({
    ...{ ...document, theme: wren.theme, markings: wren.markings },
    cockpit: undefined,
  }).toEqual({ ...wren, cockpit: undefined });
  const back = editVessel(document, undo, { catalog, profile: PLAYER_PROFILE });
  expect(back.ok && back.document).toEqual(wren);
  // The boards and the glass follow.
  const built = structureOfShip(document, catalog);
  expect([built.name, built.cockpit]).toEqual([11, "dome"]);
});

it("offers the cockpits of the size, and refuses what is not for players", () => {
  const choices = (id: string) => cockpitChoices(prefabById(id)!, catalog);
  expect(choices("fed.s.wren-plan")).toEqual(["canopy", "dome", "upright"]);
  expect(choices("fed.l.bastion-plan")).toEqual(["canopy", "strip", "upright"]);
  expect(choices("fed.xs.fighter-plan")).toEqual([]);
  expect(edit(wren, { cockpit: "strip" })).toMatchObject({ ok: false });
  expect(
    edit(prefabById("fed.xs.fighter-plan")!, { cockpit: "dome" }),
  ).toMatchObject({ ok: false });
  const reserved = SHIP_THEME_IDS.filter((id) => SHIP_THEMES[id].reserved);
  expect(reserved.length).toBeGreaterThan(0);
  for (const theme of reserved) {
    expect(edit(wren, { theme })).toMatchObject({ ok: false });
    expect(
      edit(wren, { emblem: SHIP_THEMES[theme].defaultEmblem }),
    ).toMatchObject({ ok: false });
  }
  for (const name of ["lower", "SEVENTEEN LETTERS", "A,B=C"])
    expect(edit(wren, { name })).toMatchObject({ ok: false });
});

it("costs the paint of the whole hull for new colours, a little for letters and nothing for glass", () => {
  const needs = (look: Partial<ShipLook>) =>
      shipOrder(wren, wears(wren, look).document, catalog).needs,
    paint = shipMaterials(wren, catalog).built["hull-paint"]!;
  expect(paint).toBeGreaterThan(5);
  expect(needs({ theme: "riftjack" })).toEqual({ "hull-paint": paint });
  expect(needs(mine)).toEqual({ "hull-paint": paint });
  expect(needs({ number: "7" })).toEqual({ "hull-paint": 1 });
  expect(needs({ cockpit: "dome" })).toEqual({});

  const after = wears(wren, mine).document,
    commands = orderCommands(wren, after, catalog),
    steps = buildQueueSteps(wren, after, commands, catalog, ...drones);
  expect(steps.map((s) => s.label)).toEqual([
    "New colours, lettering and cockpit",
  ]);
  expect(Number(steps[0]!.durationMicros)).toBeGreaterThan(0);
});

it("a new hull is painted at once, for no more material", () => {
  const start = shipStart("fed.s.wren-plan")!,
    ship = wears(start, mine, NEW_SHIP_PROFILE).document,
    commands = orderCommands(start, ship, catalog, NEW_SHIP_PROFILE);
  expect(newShipOrder(ship, catalog).needs).toEqual(
    newShipOrder(start, catalog).needs,
  );
  const steps = newShipSteps(start, ship, commands, catalog, ...drones);
  expect(steps.flatMap((s) => s.commands)).toEqual([]);
});

it("shows others the look, but the name only as empty boards of its length", () => {
  const seen = (ship: ShipPrefabDocumentV1) => {
    const id = prefabExteriorAssetIdForDocument(wren, ship);
    return { id, ship: applyExteriorSwaps(wren, exteriorSwapsOf(id) ?? {}) };
  };
  const { id, ship } = seen(wears(wren, mine).document);
  expect(id).not.toMatch(/LITTLE|ROCK/);
  expect(shipLookOf(ship)).toEqual({ ...mine, name: " ".repeat(11) });
  // Without a name the ship keeps its roof windows.
  const plain = seen(wears(wren, { name: "" }).document).ship;
  expect(plain.markings.name).toBe("");
  expect(plain.skylights).toEqual(wren.skylights);
  expect(seen(wren).ship).toEqual({ ...wren, mountTiles: wren.mountTiles });
});

it("reads the name that the owner gave the ship before, if it can be painted", () => {
  expect(namedShip(wren, "Teal")).toBe(wren);
  expect(namedShip(wren, "Ship with a very long name")).toBe(wren);
  expect(shipLookOf(namedShip(wren, "Little Rock")).name).toBe("LITTLE ROCK");
});
