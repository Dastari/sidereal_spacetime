import { describe, expect, it } from "vitest";
import {
  ALBATROSS_PLAN,
  CREST_PLAN,
  prefabById,
  SHIP_PLANS,
  WREN_PLAN,
} from "@sidereal/content/prefabs";
import { module } from "@sidereal/content/prefabs/builders";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "./prefab-construction";
import { jumpDrivePlace } from "./jump-drive-place";
import { shipBuildCatalogFor } from "./prefab-catalog";
import { buildSystemsDesign } from "./ship-systems-design";
import {
  fastShipBuildProblems,
  jumpDriveBuildProblems,
  newBuildProblem,
  shipBuildProblems,
} from "./ship-build-check";
import { editVessel, PLAYER_PROFILE } from "./vessel-edit";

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

  it("is a floor that does not hold together, said in words instead of an error", () => {
    const without = (...ids: string[]) => {
      const ship = structuredClone(WREN_PLAN);
      ship.rooms = ship.rooms.filter((r) => !ids.includes(r.id));
      return shipBuildProblems(ship, catalog).map((p) => p.message);
    };
    expect(without("hall")).toContain(
      "The rooms stand around an empty place: put a room or a corridor there",
    );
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

  it("refuses any piece blocking an airlock, docking collar, cargo door, engine exhaust, or gun arc with plain words", () => {
    // 1. Airlock opening (hull tile directly in front of Wren starboard airlock at [9, -4])
    const airlockEdit = editVessel(
      WREN_PLAN,
      [{ do: "hull-add", cell: [8, -5] }],
      {
        catalog,
        profile: PLAYER_PROFILE,
      },
    );
    expect(airlockEdit.ok).toBe(false);
    if (!airlockEdit.ok) {
      expect(airlockEdit.problems[0]!.text).toMatch(/airlock/i);
    }

    // 2. Docking collar approach (hull tile 2 m out in front of Wren airlock inside the 18x12 plan, plus docking clamp on Albatross)
    const wrenWithArm = structuredClone(WREN_PLAN);
    const wrenHull = wrenWithArm.volumes.find(
      (v) => v.kind === "hull" && v.deck === 0,
    )!;
    // Extend an arm out to [7, -6] so [8, -6] is adjacent to the hull right inside the docking collar corridor.
    for (const [x, y] of [
      [5, -5],
      [6, -5],
      [5, -6],
      [6, -6],
      [7, -6],
    ] as const) {
      wrenHull.tiles.push({
        shape: "square",
        x,
        y,
        rot: 0,
        reflected: false,
      });
    }
    const collarEdit = editVessel(
      wrenWithArm,
      [{ do: "hull-add", cell: [8, -6] }],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(collarEdit.ok).toBe(false);
    if (!collarEdit.ok) {
      expect(collarEdit.problems[0]!.text).toMatch(/docking collar/i);
    }
    // Also verify docking clamp obstruction on Albatross is caught cleanly (adjacent inside clamp clearance).
    const clampBlocked = structuredClone(ALBATROSS_PLAN);
    clampBlocked.mounts.push({
      id: "rad-on-clamp",
      component: "radiator.md",
      attach: "top",
      at: [31, 6.2],
    });
    expect(
      fastShipBuildProblems(clampBlocked, catalog).some(
        (p) =>
          p.code === "clearance.docking-collar" &&
          /docking clamp/i.test(p.message),
      ),
    ).toBe(true);

    // 3. Cargo door (hull tile in front of Crest cargo-door.2m at [14, -5], including 2 m out in loading corridor)
    const cargoDirect = editVessel(
      CREST_PLAN,
      [{ do: "hull-add", cell: [13, -6] }],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(cargoDirect.ok).toBe(false);
    if (!cargoDirect.ok) {
      expect(cargoDirect.problems[0]!.text).toMatch(/cargo.*door/i);
    }
    const crestWithArm = structuredClone(CREST_PLAN);
    const crestHull = crestWithArm.volumes.find(
      (v) => v.kind === "hull" && v.deck === 0,
    )!;
    for (const [x, y] of [
      [11, -6],
      [12, -6],
      [12, -7],
    ] as const) {
      crestHull.tiles.push({
        shape: "square",
        x,
        y,
        rot: 0,
        reflected: false,
      });
    }
    const cargoCorridor = editVessel(
      crestWithArm,
      [{ do: "hull-add", cell: [13, -7] }],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(cargoCorridor.ok).toBe(false);
    if (!cargoCorridor.ok) {
      expect(cargoCorridor.problems[0]!.text).toMatch(/cargo door/i);
    }

    // 4. Engine exhaust (hull tile in exhaust plume behind Wren RCS thruster AND mount behind aft thruster)
    const exhaustArm = structuredClone(WREN_PLAN);
    const exhaustHullVol = exhaustArm.volumes.find(
      (v) => v.kind === "hull" && v.deck === 0,
    )!;
    // Place [9, 4] and [9, 5] on port side, then try placing [10, 5] directly in rcs-bow-p's exhaust plume!
    for (const [x, y] of [
      [9, 4],
      [9, 5],
    ] as const) {
      exhaustHullVol.tiles.push({
        shape: "square",
        x,
        y,
        rot: 0,
        reflected: false,
      });
    }
    const exhaustHull = editVessel(
      exhaustArm,
      [{ do: "hull-add", cell: [10, 5] }],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(exhaustHull.ok).toBe(false);
    if (!exhaustHull.ok) {
      expect(exhaustHull.problems[0]!.text).toMatch(/exhaust/i);
    }
    const exhaustMount = structuredClone(WREN_PLAN);
    exhaustMount.mounts.push({
      id: "blocker-rcs",
      component: "rcs.md",
      attach: "face",
      at: [-1, 0],
      normal: "aft",
    });
    expect(
      fastShipBuildProblems(exhaustMount, catalog).some(
        (p) =>
          p.code === "engine.exhaust-blocked" && /exhaust/i.test(p.message),
      ),
    ).toBe(true);

    // 5. Gun arc (hull tile blocking a side gun boresight AND roof mount blocking fixed gun boresight)
    const withSideGun = editVessel(
      WREN_PLAN,
      [
        {
          do: "place",
          id: "sg-port",
          what: "side-cannon.sm",
          at: [7.5, 4],
          turn: "port",
        },
      ],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(withSideGun.ok).toBe(true);
    if (withSideGun.ok) {
      const gunHull = editVessel(
        withSideGun.document,
        [{ do: "hull-add", cell: [7, 5] }],
        { catalog, profile: PLAYER_PROFILE },
      );
      expect(gunHull.ok).toBe(false);
      if (!gunHull.ok) {
        expect(gunHull.problems[0]!.text).toMatch(
          /firing arc|sits on this hull wall/i,
        );
      }
      // Build an arm at [6, 5] and [6, 6] then try placing [7, 6] directly across the side gun's firing arc!
      const armDoc = structuredClone(withSideGun.document);
      const armHull = armDoc.volumes.find(
        (v) => v.kind === "hull" && v.deck === 0,
      )!;
      for (const [x, y] of [
        [5, 4],
        [6, 4],
        [6, 5],
        [6, 6],
      ] as const) {
        armHull.tiles.push({
          shape: "square",
          x,
          y,
          rot: 0,
          reflected: false,
        });
      }
      const gunFarHull = editVessel(
        armDoc,
        [{ do: "hull-add", cell: [7, 6] }],
        { catalog, profile: PLAYER_PROFILE },
      );
      expect(gunFarHull.ok).toBe(false);
      if (!gunFarHull.ok) {
        expect(gunFarHull.problems[0]!.text).toMatch(/firing arc/i);
      }
    }
    // A roof gun fires past the parts on the roof, as the server decides its shots (#815), but not
    // from a low wing through the hull beside it.
    const arcs = (change: (ship: typeof WREN_PLAN) => void) => {
      const ship = structuredClone(WREN_PLAN);
      change(ship);
      return fastShipBuildProblems(ship, catalog).flatMap(({ code, ref }) =>
        code === "gun.arc-blocked" ? [ref] : [],
      );
    };
    expect(
      arcs((ship) =>
        ship.mounts.push({
          id: "dish-in-gun-arc",
          component: "sensor-dish.md",
          attach: "top",
          at: [10, -1],
        }),
      ),
    ).toEqual([]);
    const onWing = (facing: "port" | "starboard") =>
      arcs((ship) => {
        ship.mountTiles!.push({
          id: "low",
          kind: "fixed",
          size: "SM",
          at: [2, 4],
          facing,
        });
        ship.mounts.push({
          id: "low",
          component: "autocannon.sm",
          attach: "top",
          at: [2, 4],
          tile: "low",
        });
      });
    expect(onWing("starboard")).toHaveLength(1);
    expect(onWing("port")).toEqual([]);
  });

  it("keeps core Federation ship plans free of clearance blocks and never blocks unchanged ship plans", () => {
    for (const prefab of [WREN_PLAN, CREST_PLAN, ALBATROSS_PLAN]) {
      const clearance = fastShipBuildProblems(prefab, catalog).filter((p) =>
        [
          "clearance.airlock",
          "clearance.docking-collar",
          "clearance.cargo-door",
          "engine.exhaust-blocked",
          "gun.arc-blocked",
        ].includes(p.code),
      );
      expect(clearance, prefab.id).toEqual([]);
    }
    for (const prefab of SHIP_PLANS) {
      expect(
        newBuildProblem(prefab, prefab, catalog),
        prefab.id,
      ).toBeUndefined();
    }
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
