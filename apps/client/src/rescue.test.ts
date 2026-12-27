import { expect, it } from "vitest";
import { rescueLook, rescueState } from "./rescue";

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
