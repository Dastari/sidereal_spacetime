import { expect, it } from "vitest";
import { rescueLook, rescueState, strandedBy } from "./rescue";

const rows = (list: object[] = []) => ({ iter: () => list }) as never;
const state = (
  room: object,
  { berth = [], tow = [], own = true }: Record<string, any> = {},
) =>
  rescueState(
    {
      ownShipAtmosphere: rows([{ shipId: "a", breathable: false, ...room }]),
      ownRescueSuit: rows([{ characterId: "c", shipId: "a" }]),
      visibleShipTows: rows(tow),
      ownStationBerth: rows(berth),
    },
    "a",
    own,
  );
it("offers the tow only where it can come", () => {
  expect(state({ breathable: true })).toBeUndefined();
  expect(state({})).toEqual({ suit: true, tow: "offer" });
  expect(state({ vented: true })!.tow).toBeUndefined();
  expect(state({}, { own: false })!.tow).toBeUndefined();
  expect(
    state({}, { berth: [{ shipId: "a", phase: "docked" }] })!.tow,
  ).toBeUndefined();
  expect(state({}, { tow: [{ shipId: "a", endsMicros: 5n }] })!.tow).toEqual({
    atMicros: 5n,
  });
  // The air came back, and the called tow still comes.
  expect(
    state({ breathable: true }, { tow: [{ shipId: "a", endsMicros: 5n }] }),
  ).toEqual({ suit: false, air: true, tow: { atMicros: 5n } });
});

it("says nothing about an open hold while the rest of the ship has air", () => {
  const ship = (...airless: string[]) =>
    rescueState(
      {
        ownShipAtmosphere: rows(
          ["bridge", "shop", "hold"].map((compartmentId) => ({
            ...{ shipId: "a", vented: false, compartmentId },
            breathable: !airless.includes(compartmentId),
          })),
        ),
        ownRescueSuit: rows(),
        visibleShipTows: rows(),
        ownStationBerth: rows(),
      },
      "a",
      true,
      [{ room: "hold" }],
    );
  expect(ship("hold")).toBeUndefined();
  expect(ship("bridge")?.tow).toBe("offer");
  expect(ship("hold", "shop")?.tow).toBe("offer");
  expect(ship("bridge", "shop", "hold")?.tow).toBe("offer");
});

it("covers clothes with the suit, but never the gun, the back or an own space suit", () => {
  const item = (equipmentSlot: string, definitionId: string) => ({
    ...{ id: equipmentSlot, look: "gold" },
    ...{ equipmentSlot, definitionId },
  });
  const gun = item("hand", "carbine-standard"),
    pack = item("back", "backpack"),
    shirt = item("uniform", "wardrobe-uniform-captain");
  const seen = rescueLook([gun, pack, shirt, item("", "ore")]);
  expect(seen).toContain(gun);
  expect(seen).toContain(pack);
  expect(seen.map((i) => i.definitionId)).toContain("wardrobe-suit-helmet");
  expect(seen).not.toContain(shirt);
  const own = ["body:uniform", "helmet:helmet", "pack:back", "boots:boots"].map(
    (s) => item(s.split(":")[1]!, `wardrobe-suit-${s.split(":")[0]}`),
  );
  expect(rescueLook([gun, ...own])).toEqual([gun, ...own]);
});

it("offers the tow to a ship that gets nowhere by itself, whatever stopped it", () => {
  const mounts = [
      { id: "helm", component: "console.navigation.sm" },
      { id: "core", component: "reactor.md" },
      { id: "main-p", component: "thrust-block.md" },
      { id: "main-s", component: "thrust-block.md" },
    ],
    gone = (...ids: string[]) =>
      strandedBy(
        mounts,
        ids.map((id) => ({ objectId: `mount:${id}`, hp: 0 })),
        { remainingL: 3, capacityL: 9 },
      );
  expect(gone()).toBeUndefined();
  expect(gone("main-p")).toBeUndefined();
  expect(gone("main-p", "main-s")).toBe("Engines broken");
  expect(gone("core")).toBe("Reactor broken");
  expect(gone("helm", "core")).toBe("Helm broken");
  expect(strandedBy(mounts, [], { remainingL: 0, capacityL: 9 })).toBe(
    "No fuel",
  );
  const ship = (berth: object[] = [], own = true) =>
    rescueState(
      {
        ownShipAtmosphere: rows([{ shipId: "a", breathable: true }]),
        ownRescueSuit: rows(),
        visibleShipTows: rows(),
        ownStationBerth: rows(berth),
      },
      "a",
      own,
      [],
      "No fuel",
    );
  expect(ship()).toMatchObject({ tow: "offer", stranded: "No fuel" });
  expect(ship([{ shipId: "a", phase: "docked" }])).toBeUndefined();
  expect(ship([], false)).toBeUndefined();
});
