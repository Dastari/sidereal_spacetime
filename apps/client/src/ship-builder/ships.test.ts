import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { bridgeStampId, shipStart } from "@sidereal/content/ship-starts";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import {
  editVessel,
  NEW_SHIP_PROFILE,
  PLAYER_PROFILE,
} from "@sidereal/sim/vessel-edit";
import { compileShownShip } from "@sidereal/sim/visitor-document";
import { createShipDesign, roomStampToolId } from "./design";
import { queueConfirmView } from "./queue-view";
import {
  canBegin,
  newShipOn,
  chooserGroups,
  flightChecklist,
  linesDrawn,
  previewDocument,
  shipById,
  shipToBuild,
} from "./ships";
import { shelfGroups } from "./view";

const HULL = "fed.s.wren-plan",
  PIN = defaultPrefabComponentCatalog().revision;
const catalog = shipBuildCatalogFor(PIN);
const answer = (over: Partial<ShipsAtCounter> = {}): ShipsAtCounter => ({
  ...{ stationId: "s", planId: "p", nowMicros: "0", buildMode: "queue" },
  ...{ ships: [], shelves: [], coming: [] },
  hullPlans: { highestPlan: "S", owned: [], gatedAboveS: false },
  newShip: {
    ...{ x: 10, y: 20, heading: 0.5, catalog: PIN, problem: "" },
    materialSources: {
      "alloy-sheet": { station: 9_000, crates: 0, inventory: 0 },
    },
  },
  ...over,
});
const docked = (
  shipId: string,
  problem = "",
): ShipsAtCounter["ships"][number] => ({
  ...{ shipId, deckId: `${shipId}:deck`, name: shipId, revision: "3" },
  ...{ floorM: 0.2, x: 1, y: 2, heading: 0, contents: {}, problem },
  documentJson: previewDocument(prefabById(HULL)!, catalog, {
    ...{ shipId, deckId: `${shipId}:deck` },
  }),
});

it("opens with the only ship, asks when there are several, and begins a new one when there is none", () => {
  expect(shipToBuild(answer({ ships: [docked("a")] }))).toMatchObject({
    ...{ choose: false, ship: { shipId: "a" } },
  });
  expect(
    shipToBuild(
      answer({ ships: [docked("a", "Somebody is aboard"), docked("b")] }),
    ),
  ).toMatchObject({ choose: true, ship: { shipId: "b" } });
  expect(shipToBuild(answer())).toMatchObject({
    ...{ choose: true, ship: { startId: "fed.s.shuttle-plan" } },
  });
  expect(shipToBuild(answer({ newShip: undefined }))).toMatchObject({
    why: /berth/,
  });
});

it("offers the hulls of every plan, and says which plan is still missing", () => {
  const groups = chooserGroups(answer({ ships: [docked("a", "In a fight")] }));
  expect(groups.map((g) => g.id)).toEqual(["here", "new-S", "new-M", "new-L"]);
  expect(groups[0]!.ships[0]).toMatchObject({ off: "In a fight" });
  expect(groups[1]!.ships.every((s) => !s.off)).toBe(true);
  expect(groups[2]!.ships.every((s) => /hull plan M/.test(s.off!))).toBe(true);
});

it("leads from the bare hull to a ship that the drones can begin, and shows it on the way", () => {
  const ship = shipById(answer(), `new:${HULL}`)!,
    design = createShipDesign(shipStart(HULL)!, catalog, NEW_SHIP_PROFILE),
    list = () => flightChecklist(design.ship, design.original, catalog, true)!,
    stamp = (id: string, at: [number, number]) => {
      design.pick(roomStampToolId(id));
      design.point(at);
      expect(design.preview()?.why).toBeUndefined();
      expect(design.place()).toEqual([]);
      design.drop();
      compileShownShip(previewDocument(design.ship, catalog, ship));
    };
  compileShownShip(ship.documentJson);
  const rooms = shelfGroups(design, undefined, { ownPart: () => 0 })[0]!.parts;
  expect(rooms[0]).toMatchObject({ name: "Bridge" });
  expect(rooms[0]!.off).toBeUndefined();
  expect(list()).toMatchObject({
    ...{ title: "Before the drones can begin", next: /bridge/ },
  });
  // Wherever the pointer is, the bridge goes into the bow.
  stamp(bridgeStampId(HULL), [0, 0]);
  stamp("room.corridor.3x2", [8.5, 0]);
  expect(canBegin(design.ship, catalog)).toBe(false);
  // The airlock turns to the side of the hull by itself.
  stamp("room.airlock.3x3", [8.5, 2.5]);
  expect(
    list()
      .items.filter((i) => i.done)
      .map((i) => i.id),
  ).toEqual([...["bridge", "computer", "airlock"]]);
  expect(canBegin(design.ship, catalog)).toBe(true);
  // Engines and power may follow, so nothing stops the start.
  expect(design.problems).toEqual([]);

  const bill = queueConfirmView(design, ship);
  expect(bill.reviewPatch.title).toMatch(/wait for material/);
  expect(bill.lines.find((l) => /alloy sheet/i.test(l.label))?.tone).toBe(
    undefined,
  );
  expect(bill.totalTimeText).toMatch(/min/);
});

it("shows the ship in the works as far as the drones are, and then the one at the berth", () => {
  const building = {
      ...{ shipId: "w", startId: HULL, name: "New ship" },
      done: [
        {
          ...{ do: "room-stamp" as const, id: "bridge" },
          ...{ stamp: bridgeStampId(HULL), at: [10, -4] as [number, number] },
        },
      ],
    },
    now = answer({ newShip: { ...answer().newShip!, building } });
  expect(shipToBuild(now)).toMatchObject({
    ...{ choose: false, ship: { shipId: "w", building: true } },
  });
  expect(chooserGroups(now).map((g) => g.id)).toEqual(["works"]);
  expect(shipById(now, "w")!.documentJson).toContain("bridge");
  expect(shipById(answer({ ships: [docked("w")] }), "w")).toMatchObject({
    revision: "3",
  });
});

it("keeps a production line where it stands in the hold when the hull grows (#1673)", () => {
  const before = prefabById("fed.m.wayfarer-plan")!,
    grown = editVessel(before, [{ do: "hull-add", cell: [18, -9] }], {
      catalog,
      profile: PLAYER_PROFILE,
    });
  if (!grown.ok) throw Error(grown.problems[0]?.text);
  const ship = {
    ...docked("a"),
    lines: [
      {
        ...{ id: "l", designId: "built", name: "Production line" },
        ...{ x: 1, y: -8.5, layoutJson: "", stateJson: "", stockJson: "" },
        savedMicros: "7",
      },
    ],
  };
  expect(linesDrawn(ship, before, before)).toMatchObject([
    { deckId: "a:deck", x: 1, y: -8.5, savedMicros: 7n },
  ]);
  // As the server moved it when this order was played.
  expect(linesDrawn(ship, before, grown.document)).toMatchObject([
    { x: 0.5, y: -8.5 },
  ]);
});

it("home offers learned hulls and uses the loaded station drones", () => {
  const a = answer({
    newShip: {
      ...answer().newShip!,
      home: { droneCount: 2, droneLevel: 3, droneQuality: "common", fleet: [] },
    },
  });
  expect(chooserGroups(a).map((g) => g.id)).toEqual(["new-S"]);
  expect(newShipOn(a, "fed.m.wayfarer-plan")).toBeUndefined();
  expect(newShipOn(a, HULL)).toMatchObject({
    droneSource: "bay",
    droneCount: 2,
    droneLevel: 3,
  });
});

it("shows the station pad bill and server refusal only for an offered expansion", () => {
  const core = docked("here"),
    pad = { kw: 24, bill: { "alloy-sheet": 600 }, problem: "Learn XL" };
  const rows = () =>
    chooserGroups(answer({ ships: [core] })).find((g) => g.id === "landing")
      ?.ships[0];
  expect(rows()).toBeUndefined();
  core.pad = pad;
  expect(rows()).toMatchObject({
    off: "Learn XL",
    facts: [{ price: "24 kW" }, { price: "600" }],
  });
  pad.problem = "";
  expect(rows()?.off).toBeUndefined();
  expect(rows()?.accept).toBe("Build landing pad");
});
