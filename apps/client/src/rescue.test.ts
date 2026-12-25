import { expect, it } from "vitest";
import { rescueState } from "./rescue";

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
});
