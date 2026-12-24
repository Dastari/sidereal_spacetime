import { describe, expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { module } from "@sidereal/content/prefabs/builders";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "./prefab-construction";
import { shipBuildProblems } from "./ship-build-check";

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
