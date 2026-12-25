import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { validateContainerAgainstSlotPolicy } from "./inventory-slot-policy";
import { validateInventory } from "./inventory";
import {
  armouryOf,
  canReachStationFixture,
  fixtureSide,
  placeFixture,
  uniquesRacks,
} from "./station-armoury";
import { stationDeckFrame } from "./station-walk";
import {
  isRackContainer,
  rackChanges,
  rackContainerId,
  rackIdOf,
  rackSlotOf,
  stationRacks,
} from "./station-racks";
import { stationStructure } from "./station-structure";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  racks = stationRacks(station),
  stockOf = (id: string) =>
    racks
      .get(id)!
      .slots.flatMap(({ stock }, i) =>
        stock
          ? [{ id: `${i}`, containerId: id, equipmentSlot: "", ...stock }]
          : [],
      );

test("every piece of the armoury is a container that takes its own stock", () => {
  expect([...racks.keys()]).toEqual([...armouryOf(station).keys()]);
  for (const rack of racks.values()) {
    const items = stockOf(rack.id);
    expect(
      validateContainerAgainstSlotPolicy(
        rack,
        rack.policy,
        items,
        ({ definitionId }) => inventoryDefinition(definitionId),
      ),
      rack.id,
    ).toEqual({ ok: true });
    // The usual grid rules hold as well: size, overlap, stacks and mass.
    const box = { ...rack, parentItemId: "", kind: "grid", capacityLitres: 0 };
    validateInventory(
      {
        items: items.filter(
          (i) => !inventoryDefinition(i.definitionId)?.storage,
        ),
        containers: [
          { ...box, amountLitres: 0, liquidType: "" },
          {
            ...box,
            id: "pockets",
            amountLitres: 0,
            liquidType: "",
          },
        ] as never,
      },
      ({ definitionId }) => inventoryDefinition(definitionId),
      {},
      "pockets",
      50,
    );
    expect(rackChanges(rack, items), rack.id).toEqual([]);
  }
});

test("everything the armoury shows has a place", () => {
  for (const [id, crate] of armouryOf(station))
    for (const { entries } of crate.goods)
      for (const item of entries.at(-1)!.items)
        expect(
          racks.get(id)!.slots.some((s) => s.stock?.definitionId === item),
          `${item} in ${id}`,
        ).toBe(true);
});

test("a faction's rack has eight places, a gun rack three upright ones", () => {
  const uniques = [...racks.values()].filter((r) => r.name.endsWith("Uniques"));
  expect(uniques).toHaveLength(12);
  for (const { slots } of uniques) expect(slots).toHaveLength(8);
  const rack = racks.get("armoury/rack.gun-1")!;
  expect(rack.name).toBe("Gun rack");
  expect(rack.slots.map(({ spec }) => [spec.width, spec.height])).toEqual([
    [2, 4],
    [2, 4],
    [2, 4],
  ]);
  expect(rack.slots[0]!.spec.allowedTags).toEqual([
    "weapon.long-gun",
    "weapon.heavy",
  ]);
});

test("the room is told only of places that hold something else", () => {
  const rack = racks.get("armoury/rack.gun-1")!,
    [, second, third] = stockOf(rack.id);
  expect(
    rackChanges(rack, [second!, { ...third!, definitionId: "shotgun" }]),
  ).toEqual([
    { slotId: "place-1", definitionId: "" },
    { slotId: "place-3", definitionId: "shotgun" },
  ]);
  expect(rackSlotOf(rack, second!)?.spec.slotId).toBe("place-2");
});

test("a container is named after its station and its furniture", () => {
  const id = rackContainerId("s:1", "armoury/rack.gun-1");
  expect(isRackContainer(id)).toBe(true);
  expect(rackIdOf("s:1", id)).toBe("armoury/rack.gun-1");
  expect(rackIdOf("s:2", id)).toBeUndefined();
});

test("racks keep their numbers: what players hang up is stored under them", () => {
  // A new rack goes after the last one. Moving these needs a move of the rows.
  const ids = [...stationRacks(station).values()]
    .filter(({ crate }) => /\/rack\.gun-\d+$/.test(crate.id))
    .map(({ id }) => id);
  expect(ids).toEqual(
    Array.from({ length: 18 }, (_, i) => `armoury/rack.gun-${i + 1}`),
  );
  expect(
    uniquesRacks(station.furnish!, "armoury").map(({ piece, faction }) => [
      piece.id.split("-").pop(),
      faction,
    ]),
  ).toEqual(
    [
      "federation",
      "riftjack",
      "industrial",
      "aegis",
      "helix",
      "corsair",
      "verdant",
      "umbra",
      "security",
      "covert",
      "aurelian",
      "crystalline",
      undefined,
      undefined,
    ].map((faction, i) => [String(i + 7), faction]),
  );
});

test("racks name the furniture that opens and share one reach-and-sight check", () => {
  for (const rack of racks.values()) {
    const kind = rack.crate.goods[0]!.place.kind;
    if (kind === "wall-case") expect(rack.name).toBe("Gun case");
    else if (kind === "island") expect(rack.name).toBe("Locker");
    else if (kind === "shelf") expect(rack.name).toBe("Shelf");
  }
  const rack = racks.get("armoury/rack.gun-1")!;
  const room = station.plan.rooms.find((r) => r.id === rack.crate.room)!;
  const cx = (room.rect[0] + room.rect[2]) / 2,
    cy = (room.rect[1] + room.rect[3]) / 2;
  const side = fixtureSide(rack.crate, cx, cy);
  const frame = stationDeckFrame(station, "s", rack.crate.deck, {
    doors: new Set(),
  });
  expect(
    canReachStationFixture(
      frame,
      "s",
      { deck: rack.crate.deck, x: side.x, y: side.y },
      rack.crate,
    ),
  ).toBe(true);
  expect(
    canReachStationFixture(
      frame,
      "s",
      { deck: rack.crate.deck, x: side.x + 12, y: side.y },
      rack.crate,
    ),
  ).toBe(false);

  for (const [id, dx, dy] of [
    ["drone-console-ready", 0, 1],
    ["drone-console-dcontrol", -1, 0],
    ["damage-board-arena", 0, -1],
  ] as const) {
    const f = station.plan.fixtures.find((item) => item.id === id)!;
    const placed = placeFixture(station.plan, f, station.furnish);
    const consoleFrame = stationDeckFrame(station, "s", f.deck, {
      doors: new Set(),
    });
    expect(
      canReachStationFixture(
        consoleFrame,
        "s",
        { deck: f.deck, x: f.at[0] + dx, y: f.at[1] + dy },
        placed,
      ),
    ).toBe(true);
  }
});
