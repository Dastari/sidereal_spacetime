import { expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { quoteShipOrder } from "./ship-build-quote";
import { orderCommands, shipOrder } from "./ship-order";
import {
  designLineNodes,
  designLines,
  designLinesCost,
  editDesignLines,
} from "./vessel-lines";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
  vesselPieces,
} from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog();
const after = (commands: VesselCommand[]) => {
  const edit = editVessel(WREN_PLAN, commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) throw Error(edit.problems[0]!.text);
  return edit.document;
};
const order = (commands: VesselCommand[]) =>
  shipOrder(WREN_PLAN, after(commands), catalog);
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
it("tells the server only the difference, in an order that it accepts", () => {
  const sorted = (doc: typeof WREN_PLAN) =>
    vesselPieces(doc, catalog)
      .map((piece) => JSON.stringify(piece))
      .sort();
  // A second bunk, another gun on the same mount, and another table where the first one stood.
  const design = after([
    ...LOCKERS,
    BUNK,
    { do: "replace", id: "turret", newId: "laser", what: "laser-cannon.sm" },
    { do: "remove", id: "table" },
    { do: "place", id: "table-2", what: "cabin.table", at: [5.9, 1] },
  ]);
  const commands = orderCommands(WREN_PLAN, design, catalog);
  expect(commands).toHaveLength(6);
  expect(sorted(after(commands))).toEqual(sorted(design));
});
it("takes what the player owns first, and never asks for a part that no shop has", () => {
  const change = order([...LOCKERS, BUNK]);
  const quote = (own: number, left: number) =>
    quoteShipOrder(change, {
      catalog,
      planId: "keystone",
      shelfOf: () => ({ quantity: left, sinceMicros: 0n }),
      ownOf: (id) => (id === "part.crew-bunk.sm" ? own : 0),
      nowMicros: 0n,
    });
  const bought = quote(0, 2);
  expect(bought).toMatchObject({ credits: 1030, missing: [] });
  expect(bought.back).toEqual(change.left);
  expect(quote(1, 2)).toMatchObject({
    credits: 0,
    own: { "part.crew-bunk.sm": 1 },
    bought: [],
  });
  expect(quote(0, 0).missing).toMatchObject([
    { definitionId: "part.crew-bunk.sm", quantity: 1 },
  ]);
});

it("opens a new room where the player saw its door, not where an empty ship would (#940)", () => {
  const design = after([
    ...["eng", "wash", "hold"].map(
      (id) => ({ do: "room-remove", id }) as const,
    ),
    {
      ...{ do: "room-stamp", id: "stores", stamp: "room.cargo.m" },
      ...{ at: [1, -4], turn: "fore" },
    },
    {
      ...{ do: "place", id: "air", what: "life-support.sm" },
      ...{ at: [2, -1], turn: "fore" },
    },
    {
      ...{ do: "room-stamp", id: "washing", stamp: "room.washroom.2x3" },
      ...{ at: [2, 0], turn: "fore" },
    },
  ]);
  const built = editVessel(
    WREN_PLAN,
    orderCommands(WREN_PLAN, design, catalog),
    {
      catalog,
      profile: PLAYER_PROFILE,
    },
  );
  if (!built.ok) throw Error(built.problems[0]!.text);
  const doors = (doc: typeof WREN_PLAN) => doc.edges.map((e) => e.id).sort();
  expect(doors(built.document)).toEqual(doors(design));
});

it("lays the lines after the machines at their ends, and they cost what the console asks", () => {
  const withBunk = after([...LOCKERS, BUNK]),
    { revision } = catalog,
    root = designLines(withBunk, revision).routes.find(
      (r) => r.networkKind === "power" && r.toNodeId === "mount:second",
    )!.fromNodeId;
  // From another machine than the one that feeds it now.
  const designs = designLineNodes(withBunk, revision).flatMap(({ id }) => {
    if (id === root || id === "mount:second") return [];
    const laid = editDesignLines(
      withBunk,
      {
        ...{ do: "lay-line", kind: "power", corners: [] },
        ...{ from: id, to: "mount:second" },
      },
      catalog,
    );
    return "document" in laid ? [laid.document] : [];
  });
  const [design] = designs;
  const commands = orderCommands(WREN_PLAN, design!, catalog);
  expect(commands.map((c) => c.do)).toEqual([
    ...["remove", "remove", "place", "under-floor"],
  ]);
  const built = after(commands);
  expect(designLines(built, revision)).toEqual(designLines(design!, revision));
  const { needs, lines } = shipOrder(withBunk, design!, catalog);
  expect(lines).toBe(true);
  expect(needs).toEqual(designLinesCost(design!, revision));
  expect(Object.keys(needs)).not.toEqual([]);
  // The standard lines again: the material comes back.
  expect(shipOrder(design!, withBunk, catalog)).toMatchObject({
    ...{ needs: {}, left: needs, lines: true },
  });
});
