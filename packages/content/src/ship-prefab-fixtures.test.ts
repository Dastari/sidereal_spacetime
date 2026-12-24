import { describe, expect, it } from "vitest";
import { FED_BASTION, FED_WREN } from "./prefabs/federation";
import { PREFAB_SHIPS, prefabById } from "./prefabs";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";
import {
  canonicalShipPrefabJson,
  deriveInterior,
  fixtureGridIssue,
  fixtureSize,
  FIXTURE_WALL_GAP_M,
  PILOT_CHAIR,
  prefabCargoGrids,
  readShipPrefab,
  validatePrefabFixtures,
  validateShipPrefab,
  type PrefabFixture,
  type ShipPrefabDocumentV1,
} from "./ship-prefab";

const catalog = defaultPrefabComponentCatalog();
/** Ships authored before half-tile fixture rule F2 (#743). Remove a ship when its rooms are rebuilt. */
const OFF_GRID_BEFORE_F2: ReadonlySet<string> = new Set([
  "au.l.cathedral-plan",
  "au.m.crescent-plan",
  "au.s.lumen-plan",
  "au.s.shuttle-plan",
  "cry.m.shard-plan",
  "cry.s.shuttle-plan",
  "cw.m.cutter-plan",
  "cw.s.patrol",
  "cw.s.patrol-plan",
  "cw.s.shuttle-plan",
  "fed.l.albatross-fleet",
  "fed.l.albatross-plan",
  "fed.l.bastion-plan",
  "fed.l.kestrel-fleet",
  "fed.l.kestrel-plan",
  "fed.m.crest-plan",
  "fed.m.heron-fleet",
  "fed.m.heron-plan",
  "fed.m.wayfarer-plan",
  "fed.s.petrel-fleet",
  "fed.s.petrel-plan",
  "fed.s.shuttle-plan",
  "fed.s.wren",
  "fed.s.wren-plan",
  "ind.m.mule-plan",
  "ind.s.shuttle-plan",
  "rj.l.maw-plan",
  "rj.m.marauder-plan",
  "rj.s.jackal-plan",
  "rj.s.shuttle-plan",
]);

const locker = FED_WREN.fixtures![0];
const withFixtures = (fixtures: unknown) =>
  JSON.parse(JSON.stringify({ ...FED_WREN, fixtures })) as unknown;

describe("prefab cargo grids", () => {
  it("keeps both wing grids empty and preserves the separate cargo store", () => {
    const doc = readShipPrefab(
      JSON.parse(canonicalShipPrefabJson(FED_BASTION)),
    );
    expect(prefabCargoGrids(doc)).toEqual(prefabCargoGrids(FED_BASTION));
    expect(prefabCargoGrids(doc, 1)).toEqual([]);
    expect(validateShipPrefab(doc, catalog)).toEqual([]);
    const stores = deriveInterior(doc, 0, catalog).sockets.filter((s) =>
      s.room.startsWith("cargo"),
    );
    expect(stores.map((s) => [s.room, s.designId])).toEqual([
      ["cargo", "cargo.standard.medium"],
      ["cargo", "cargo.standard.medium"],
      ["cargo", "cargo.fluid.medium"],
    ]);
  });

  it("accepts half-metre rectangles only inside cargo rooms with supported floor", () => {
    const doc = structuredClone(FED_BASTION);
    const room = doc.rooms.find((r) => r.id === "cargo-s")!;
    room.cargoGrid = [7.1, -3, 17, -2];
    expect(() => readShipPrefab(doc)).toThrow("0.5 m grid");
    room.cargoGrid = [4, -3, 17, -2];
    expect(() => readShipPrefab(doc)).toThrow("inside a cargo room");
    room.cargoGrid = [7, -3, 21, -2];
    expect(validateShipPrefab(doc, catalog)).toContainEqual(
      expect.objectContaining({ code: "room.cargo-grid" }),
    );
    room.type = "engineering";
    expect(() => readShipPrefab(doc)).toThrow("inside a cargo room");
  });

  it("keeps door approaches, mounted modules and storage fixtures clear", () => {
    const doc = structuredClone(FED_BASTION);
    const room = doc.rooms.find((r) => r.id === "cargo-s")!;
    const blocked = () =>
      expect(validateShipPrefab(doc, catalog)).toContainEqual(
        expect.objectContaining({ code: "room.cargo-obstruction" }),
      );
    room.cargoGrid = [7, -3, 17, -0.5];
    blocked();
    room.cargoGrid = [7, -3, 17, -1.5];
    doc.fixtures = [{ ...locker, at: [9, -2.5] }];
    blocked();
    delete doc.fixtures;
    doc.mounts.find((m) => m.id === "bunk-1")!.at = [9, -2.5];
    blocked();
  });
});

const withoutChair = (plan: ShipPrefabDocumentV1) => ({
  ...plan,
  fixtures: plan.fixtures!.filter((f) => f.design !== PILOT_CHAIR),
});
describe("prefab storage fixtures (hand-placed storage sockets)", () => {
  it("the Wren and the four fleet designs carry fixtures; documents without them keep no key", () => {
    expect(
      PREFAB_SHIPS.filter((p) => p.fixtures).map((p) => [p.id, p.revision]),
    ).toEqual([
      ["fed.s.wren-plan", 1],
      ["fed.s.petrel-fleet", 1],
      ["fed.m.heron-fleet", 1],
      ["fed.l.kestrel-fleet", 1],
      ["fed.l.albatross-fleet", 1],
    ]);
    const { fixtures: _, ...bare } = FED_WREN;
    expect(canonicalShipPrefabJson(bare)).not.toContain("fixtures");
    expect(
      readShipPrefab(JSON.parse(canonicalShipPrefabJson(FED_WREN))),
    ).toEqual(FED_WREN);
  });

  it("admits designs on the 0.05 m grid and refuses anything else", () => {
    const bad: [unknown, string][] = [
      [[{ ...locker, at: [6.93, 1.2] }], "0.05 m grid"],
      [[{ ...locker, design: "crew-bunk.sm" }], "expected one of"],
      [[{ ...locker, facing: "up" }], "expected one of"],
      [[{ ...locker, deck: 0 }], "unknown field deck"],
      [[locker, locker], "duplicate id suit-locker"],
      [{}, "expected an array"],
    ];
    for (const [fixtures, why] of bad)
      expect(() => readShipPrefab(withFixtures(fixtures)), why).toThrow(why);
  });

  it("derives a storage socket exactly where authored; its width runs along its wall", () => {
    const socket = deriveInterior(FED_WREN, 0, catalog).sockets.find(
      (s) => s.fixture === "suit-locker",
    );
    expect(socket).toEqual({
      designId: "shipyard.equipment.wall-locker",
      room: "hold",
      at: [6.95, 1.2],
      size: [0.75, 0.5],
      heightTexels: 32,
      facing: "starboard",
      control: false,
      fixture: "suit-locker",
    });
    expect(fixtureSize({ ...locker, facing: "fore" })).toEqual([0.5, 0.75]);
  });

  it("room furniture gives way to a fixture on its footprint", () => {
    const crate = deriveInterior(FED_WREN, 0, catalog).sockets.find(
      (s) => s.designId === "cargo.standard.medium",
    )!;
    const onCrate: PrefabFixture = {
      id: "box",
      design: "shipyard.equipment.wall-locker",
      at: [crate.at[0], crate.at[1]],
      facing: "fore",
    };
    const sockets = deriveInterior(
      { ...FED_WREN, fixtures: [onCrate] },
      0,
      catalog,
    ).sockets.filter((s) => s.room === "hold");
    expect(sockets.map((s) => s.fixture ?? s.designId)).toEqual(["box"]);
  });

  it("refuses fixtures off the floor, against a wall, in an approach, on a button, module or fixture", () => {
    const codes = (fixtures: PrefabFixture[]) =>
      validatePrefabFixtures({ ...FED_WREN, fixtures }, catalog).map(
        (i) => i.code,
      );
    const at = (x: number, y: number, facing = locker.facing) => ({
      ...locker,
      at: [x, y] as [number, number],
      facing,
    });
    expect(codes([locker])).toEqual([]);
    expect(codes([at(20, 20)])).toEqual(["fixture.room"]);
    expect(codes([at(7.1, 1.2)])).toEqual(["fixture.wall"]);
    expect(codes([at(5.5, 1.2)])).toEqual(["fixture.approach"]);
    expect(codes([at(7.1, 0.25)])).toContain("fixture.button");
    // The medium fuel tank module stands in the engine room's starboard corner.
    expect(codes([at(0.3, 0.3)])).toContain("fixture.module");
    expect(codes([locker, { ...locker, id: "twin" }])).toContain(
      "fixture.overlap",
    );
    // Reported through the document validation, referenced by fixture id.
    expect(
      validateShipPrefab({ ...FED_WREN, fixtures: [at(5.5, 1.2)] }, catalog)
        .filter((i) => i.ref.kind === "fixture")
        .map((i) => [i.code, i.ref]),
    ).toEqual([["fixture.approach", { kind: "fixture", id: "suit-locker" }]]);
  });

  it("a chair in front of the helm console is where one flies, and it goes nowhere else", () => {
    const plan = withoutChair(prefabById("fed.s.wren-plan")!);
    const helm = plan.mounts.find((m) => m.id === "helm")!;
    const chair = (dx: number, facing: PrefabFixture["facing"] = "fore") => ({
      ...plan,
      fixtures: [
        ...plan.fixtures!,
        {
          id: "chair",
          design: PILOT_CHAIR,
          at: [helm.at[0] + dx, helm.at[1]] as [number, number],
          facing,
        } as const,
      ],
    });
    const codes = (doc: Parameters<typeof validateShipPrefab>[0]) =>
      validateShipPrefab(doc, catalog).map((i) => i.code);
    const seat = (doc: typeof plan) => deriveInterior(doc, 0, catalog).station;
    expect(codes(chair(-1))).toEqual(codes(plan));
    expect(seat(chair(-1))!.at).toEqual([helm.at[0] - 0.5, helm.at[1] + 0.5]);
    // A tile too far away, or turned round: only a chair, and the console stays the station.
    for (const wrong of [chair(-2), chair(-1, "aft")]) {
      expect(codes(wrong)).toContain("fixture.chair");
      expect(seat(wrong)).toEqual(seat(plan));
    }
    // Without its console the ship has no place to fly from.
    const alone = chair(-1);
    alone.mounts = alone.mounts.filter((m) => m !== helm);
    expect(codes(alone)).toContain("fixture.chair");
    expect(seat(alone)).toBeNull();
    // The curved desk of a command post is the console, so it needs the chair too.
    const post = prefabById("fed.m.wayfarer-plan")!;
    expect(codes(post)).toEqual([]);
    expect(
      codes({
        ...post,
        fixtures: post.fixtures!.filter((f) => f.design !== PILOT_CHAIR),
      }),
    ).toContain("fixture.post");
  });

  it("holds new ships to half-tile and wall-face alignment (rule F2, #743)", () => {
    const hold = FED_WREN.rooms.find((r) => r.id === "hold")!;
    // FED_WREN's legacy locker at [6.95, 1.2] is off the 0.5 m grid along the wall.
    expect(fixtureGridIssue(hold, locker)).toMatch(/0\.5 m half-tile/);
    expect(
      validatePrefabFixtures(FED_WREN, catalog, { strictGrid: true }).map(
        (i) => i.code,
      ),
    ).toContain("fixture.grid");
    const newShip = (fixtures: PrefabFixture[]): ShipPrefabDocumentV1 => ({
      ...FED_WREN,
      fixtures,
    });
    // A ship that is flying stays valid; only its author is held to the grid.
    expect(
      validateShipPrefab(newShip([locker]), catalog).map((i) => i.code),
    ).not.toContain("fixture.grid");
    for (const ship of PREFAB_SHIPS)
      if (!OFF_GRID_BEFORE_F2.has(ship.id))
        expect(
          validatePrefabFixtures(ship, catalog, { strictGrid: true }).filter(
            (i) => i.code === "fixture.grid",
          ),
          ship.id,
        ).toEqual([]);
    // Snapping along the wall to 0.5 m with back touching the room's wall face passes F2.
    const [w, h] = fixtureSize(locker);
    expect(w).toBe(0.75);
    const onWallFace: PrefabFixture = {
      ...locker,
      at: [6.5, hold.rect[3] - FIXTURE_WALL_GAP_M - h],
      facing: "starboard",
    };
    expect(fixtureGridIssue(hold, onWallFace)).toBeNull();
    expect(
      validatePrefabFixtures(newShip([onWallFace]), catalog, {
        strictGrid: true,
      }).filter((i) => i.code === "fixture.grid"),
    ).toEqual([]);
    // Free-standing on half-tile edges also passes F2.
    const onHalfTiles: PrefabFixture = {
      ...locker,
      at: [6.5, 1.0],
      facing: "starboard",
    };
    expect(fixtureGridIssue(hold, onHalfTiles)).toBeNull();
  });
});
