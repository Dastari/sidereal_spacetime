import { describe, expect, it } from "vitest";
import { prefabById, WREN_PLAN } from "@sidereal/content/prefabs";
import { module } from "@sidereal/content/prefabs/builders";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "./prefab-construction";
import { jumpDrivePlace } from "./jump-drive-place";
import { shipBuildCatalogFor } from "./prefab-catalog";
import { buildSystemsDesign } from "./ship-systems-design";
import { jumpDriveBuildProblems, shipBuildProblems } from "./ship-build-check";

const catalog = defaultPrefabComponentCatalog();
/** The Wren after a change, and what stops it from being built. */
const changed = (change: (ship: ShipPrefabDocumentV1) => void) => {
  const ship = structuredClone(WREN_PLAN);
  change(ship);
  // Whatever is wrong with it, a ship like this that exists still loads.
  expect(() => prefabConstructionDocument(ship, catalog)).not.toThrow();
  return shipBuildProblems(ship, catalog).map(({ code, ref, message }) => ({
    code,
    ref,
    message,
  }));
};

describe("what stops a ship from being built", () => {
  it("is nothing for a sound ship", () => {
    expect(shipBuildProblems(WREN_PLAN, catalog)).toEqual([]);
  });

  it("is a missing airlock", () => {
    const problems = changed((ship) => {
      ship.mounts = ship.mounts.filter((m) => m.id !== "personnel-outer");
      delete ship.logic;
    });
    expect(problems).toEqual([
      expect.objectContaining({ code: "lock.missing" }),
    ]);
  });

  it("is a missing computer core", () => {
    const problems = changed((ship) => {
      ship.mounts = ship.mounts.filter((m) => m.id !== "core");
    });
    expect(problems.map((p) => p.code)).toEqual(["flight.no-computer"]);
  });

  it("is too little power", () => {
    const problems = changed((ship) => {
      ship.mounts = ship.mounts.filter((m) => m.id !== "reactor");
    });
    expect(problems).toEqual([
      expect.objectContaining({
        code: "power.deficit",
        message: expect.stringMatching(/^Power deficit of \d+ kW$/),
      }),
    ]);
  });

  it("is a room without a way in", () => {
    const problems = changed((ship) => {
      ship.edges = ship.edges.filter((e) => e.id !== "d-wash");
    });
    expect(problems).toEqual([
      {
        code: "room.no-way",
        ref: { kind: "room", id: "wash" },
        message: "Nobody can walk from the airlock to WASHROOM",
      },
    ]);
  });

  it("is a bunk behind a table, until the table moves", () => {
    const secondBunk = (tableY: number) =>
      changed((ship) => {
        ship.fixtures = ship
          .fixtures!.filter((f) => !/^(locker|chair)-/.test(f.id))
          .map((f) => (f.id === "table" ? { ...f, at: [6.25, tableY] } : f));
        ship.mounts.push(module("bunk-b", "crew-bunk.sm", [6, 3], "starboard"));
      });
    expect(secondBunk(1.6)).toEqual([
      {
        code: "bunk.no-way",
        ref: { kind: "mount", id: "bunk-b" },
        message:
          "Something stands in front of a bunk in CABIN: nobody can get in",
      },
    ]);
    expect(secondBunk(1)).toEqual([]);
  });
});

describe("a jump drive in the ship builder (#1203)", () => {
  const large = prefabById("fed.l.albatross-fleet")!,
    parts = shipBuildCatalogFor(catalog.revision),
    place = jumpDrivePlace(large, catalog)!,
    drive = module(
      "jump",
      "warp-drive.lg",
      [...place.drive.at],
      place.drive.facing,
    ),
    tank = module(
      "tank",
      "quantum-tank.lg",
      [...place.tank!.at],
      place.tank!.facing,
    );
  const problems = (
    ship: ShipPrefabDocumentV1,
    ...mounts: ShipPrefabDocumentV1["mounts"]
  ) =>
    jumpDriveBuildProblems(
      { ...ship, mounts: [...ship.mounts, ...mounts] },
      parts,
    ).map((p) => p.message);

  it("goes into a large ship with its tank, and nowhere else", () => {
    const built = { ...large, mounts: [...large.mounts, drive, tank] };
    expect(shipBuildProblems(built, parts)).toEqual(
      shipBuildProblems(large, catalog),
    );
    // The tank feeds the drive through a pipe of its own under the floor.
    expect(
      buildSystemsDesign(built, parts.revision)
        .routes.filter((l) => l.channel === "quantum")
        .map((l) => [l.from, l.to]),
    ).toEqual([["mount:tank/quantum-out", "mount:jump/quantum-in"]]);
    expect(problems(large, drive)).toEqual([
      "The jump drive needs a quantum fuel tank",
    ]);
    expect(problems(large, tank)).toEqual([
      "A quantum fuel tank needs a jump drive",
    ]);
    expect(problems(WREN_PLAN, drive, tank)).toContain(
      "Only ships of size L and XL can have a jump drive",
    );
  });
  it("says how much power and cooling is missing", () => {
    const without = (kind: string) => ({
      ...large,
      mounts: large.mounts.filter((m) => !m.component.startsWith(kind)),
    });
    expect(problems(without("reactor."), drive, tank)).toContainEqual(
      expect.stringMatching(/needs 1500 kW to charge, this ship has \d+ kW/),
    );
    expect(problems(without("radiator."), drive, tank)).toContainEqual(
      expect.stringMatching(/gets too hot: \d+ kW of cooling is missing/),
    );
  });
});
