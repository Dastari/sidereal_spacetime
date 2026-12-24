import { expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipOrder } from "./ship-order";
import { editVessel, PLAYER_PROFILE, type VesselCommand } from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog();
const order = (commands: VesselCommand[]) => {
  const edit = editVessel(WREN_PLAN, commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) throw Error(edit.problems[0]!.text);
  return shipOrder(WREN_PLAN, edit.document, catalog);
};
const LOCKERS: VesselCommand[] = [
  { do: "remove", id: "locker-a" },
  { do: "remove", id: "locker-b" },
];
const BUNK: VesselCommand = {
  do: "place",
  id: "second",
  what: "crew-bunk.sm",
  at: [6, 3],
  turn: "starboard",
};

it("lists what goes in and comes out, with the material that is left over", () => {
  const got = order([
    ...LOCKERS,
    { do: "move", id: "table", at: [5.9, 1] },
    BUNK,
  ]);
  expect(got.goesIn.map((p) => p.what)).toEqual(["crew-bunk.sm"]);
  expect(got.comesOut.map((p) => p.id)).toEqual(["locker-a", "locker-b"]);
  expect(got.moves.map(({ to }) => to.id)).toEqual(["table"]);
  expect(got.needs).toEqual({});
  expect(Object.keys(got.left)).not.toEqual([]);
});
it("uses a machine again that was taken out before", () => {
  const got = order([
    { do: "remove", id: "battery" },
    { do: "place", id: "again", what: "battery.sm", at: [0, 0], turn: "fore" },
  ]);
  expect(got).toMatchObject({ goesIn: [], comesOut: [], moves: [], needs: {} });
});
