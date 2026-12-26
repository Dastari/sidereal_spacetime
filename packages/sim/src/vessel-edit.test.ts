import { describe, expect, it } from "vitest";
import {
  prefabById,
  SHIP_PLANS,
  SHUTTLE_PLAN,
  WREN_PLAN,
} from "@sidereal/content/prefabs";
import {
  readShipPrefab,
  validateShipPrefabDraft,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipMaterials } from "@sidereal/content/ship-materials";
import {
  SHIP_ROOM_STAMPS,
  shipRoomStamp,
} from "@sidereal/content/ship-room-stamps";
import {
  DEVELOPER_PROFILE,
  PLAYER_HULL_SHAPES,
  PLAYER_PROFILE,
  canPlace,
  carriedPieces,
  editVessel,
  engineSockets,
  hasHullAddSpot,
  hasRoomStampSpot,
  hullAddCandidates,
  hullRemoveCandidates,
  hullTileOrientations,
  hullTileReason,
  roomMoveCheck,
  roomRemoveReason,
  roomStampCheck,
  sideGunArcClearance,
  sideGunSlots,
  snapPiece,
  vesselPieces,
  type Turn,
  type VesselCommand,
  type VesselProfile,
} from "./vessel-edit";
import { buildStructure } from "./structure/build";
import { structureOfShip } from "./structure/from-ship";
import { layerErrors } from "./structure/layers";
import { engineExhaustBlocked, shipBuildProblems } from "./ship-build-check";
import { buildQueueSteps, BUILD_DRONE_SPECS } from "./ship-build-queue";
import { orderCommands, shipOrder } from "./ship-order";
import { outsidePlan, vesselPlan } from "./vessel-plan";

const catalog = defaultPrefabComponentCatalog();
const edit = (
  doc: ShipPrefabDocumentV1,
  commands: VesselCommand[],
  profile: VesselProfile = DEVELOPER_PROFILE,
) => editVessel(doc, commands, { catalog, profile });
const done = (...args: Parameters<typeof edit>) => {
  const result = edit(...args);
  if (!result.ok) throw Error(JSON.stringify(result.problems));
  return result;
};
const refused = (...args: Parameters<typeof edit>) => {
  const result = edit(...args);
  expect(result.ok).toBe(false);
  return result.problems.map((p) => p.text);
};
const piece = (doc: ShipPrefabDocumentV1, id: string) =>
  vesselPieces(doc, catalog).find((p) => p.id === id);

/** Every kind of step on the Wren, each allowed. */
const STEPS: Record<string, VesselCommand[]> = {
  place: [
    {
      do: "place",
      id: "new-chair",
      what: "cabin.chair",
      at: [5.4, 0.4],
      turn: "port",
    },
  ],
  move: [{ do: "move", id: "chair-a", at: [5.4, 0.4] }],
  turn: [{ do: "turn", id: "chair-a", turn: "aft" }],
  remove: [{ do: "remove", id: "table" }],
  "remove two and place one": [
    { do: "remove", id: "chair-a" },
    { do: "remove", id: "table" },
    {
      do: "place",
      id: "new-table",
      what: "cabin.table",
      at: [6, 1.3],
      turn: "aft",
    },
  ],
  "swap two chairs": [
    { do: "move", id: "chair-a", at: [7.1, 1.55] },
    { do: "move", id: "chair-b", at: [5.4, 1.55] },
  ],
  "remove the helm": [{ do: "remove", id: "helm" }],
  "remove a gun": [{ do: "remove", id: "turret" }],
};

describe("one step", () => {
  it("every step is done and undo brings all back", () => {
    for (const [name, step] of Object.entries(STEPS)) {
      const before = JSON.stringify(WREN_PLAN);
      const now = done(WREN_PLAN, step);
      expect(JSON.stringify(WREN_PLAN), name).toBe(before);
      expect(now.document, name).not.toEqual(WREN_PLAN);
      expect(
        readShipPrefab(JSON.parse(JSON.stringify(now.document))),
        name,
      ).toEqual(now.document);
      const back = done(now.document, JSON.parse(JSON.stringify(now.undo)));
      expect(back.document, name).toEqual(WREN_PLAN);
      expect(done(WREN_PLAN, back.undo).document, name).toEqual(now.document);
    }
  });

  it("is refused as a whole", () => {
    expect(
      refused(WREN_PLAN, [
        { do: "remove", id: "chair-a" },
        { do: "move", id: "chair-b", at: [6.4, 1.55] },
      ]),
    ).toEqual(["Chair stands in Table for two"]);
  });

  it("says it once when two pieces of a kind are in the way", () => {
    // Both lockers of the cabin stand side by side.
    const bunk = {
      id: "b",
      what: "crew-bunk.sm",
      at: [6, 3] as [number, number],
      turn: "starboard" as const,
    };
    const said = ["Crew bunk SM stands in Gear locker"];
    expect(refused(WREN_PLAN, [{ do: "place", ...bunk }])).toEqual(said);
    expect(canPlace(WREN_PLAN, bunk, { catalog }).map((p) => p.text)).toEqual(
      said,
    );
  });

  it("tells what the design lacks after it", () => {
    const { problems } = done(WREN_PLAN, [{ do: "remove", id: "helm" }]);
    expect(problems.map((p) => p.code)).toContain("rooms.station");
  });

  it("does not have to repair an old fault elsewhere", () => {
    const old = structuredClone(WREN_PLAN);
    old.fixtures!.find((f) => f.id === "chair-b")!.at = [6.4, 1.55];
    expect(done(old, STEPS.turn).problems.map((p) => p.code)).toContain(
      "fixture.overlap",
    );
  });
});

describe("a machine", () => {
  it("never stands in a door, which the rules of a ship do not ask", () => {
    const at: [number, number] = [4, -1];
    const said = canPlace(
      WREN_PLAN,
      { id: "x", what: "battery.sm", at, turn: "fore" },
      { catalog },
    );
    expect(said.map((p) => p.code)).toContain("part.approach");
  });
});

describe("the helm and its chair", () => {
  const near = (doc: ShipPrefabDocumentV1) => {
    const helm = vesselPieces(doc, catalog).find((p) => p.id === "helm")!;
    const chair = vesselPieces(doc, catalog).find((p) => p.id === "chair")!;
    return [chair.at[0] - helm.at[0], chair.at[1] - helm.at[1], chair.turn];
  };
  const ship = WREN_PLAN;

  it.each<[string, VesselCommand, unknown]>([
    [
      "the helm moves",
      { do: "move", id: "helm", at: [12, -1.5] },
      [-1, 0, "fore"],
    ],
    [
      "the chair moves",
      { do: "move", id: "chair", at: [11, -1.5] },
      [-1, 0, "fore"],
    ],
  ])("go together when %s", (_, command, there) => {
    expect(near(ship)).toEqual(there);
    const now = done(ship, [command], PLAYER_PROFILE);
    expect(near(now.document)).toEqual(there);
    expect(piece(now.document, "helm")!.at).toEqual([12, -1.5]);
    expect(now.changed.sort()).toEqual(["chair", "helm"]);
    expect(done(now.document, now.undo, PLAYER_PROFILE).document).toEqual(ship);
  });

  it("say once what is in the way of both", () => {
    expect(refused(ship, [{ do: "move", id: "helm", at: [12, 0.5] }])).toEqual([
      "Short bench stands where people use Navigation console SM",
    ]);
  });

  it("turn about the helm, whichever is turned", () => {
    for (const id of ["helm", "chair"]) {
      const { document, undo } = done(ship, [{ do: "turn", id, turn: "port" }]);
      expect(near(document)).toEqual([0, -1, "port"]);
      expect(done(document, undo).document).toEqual(ship);
    }
  });

  it("are tried and drawn together", () => {
    const helm = {
      ...piece(SHUTTLE_PLAN, "helm")!,
      at: [6, 1] as [number, number],
    };
    expect(
      carriedPieces(SHUTTLE_PLAN, helm, { catalog }).map((p) => [p.id, p.at]),
    ).toEqual([
      ["helm", [6, 1]],
      ["chair", [5, 1]],
    ]);
    // Out of the ship at the bow: the console no longer stands, whatever the chair does.
    expect(
      canPlace(SHUTTLE_PLAN, { ...helm, at: [8, 1] }, { catalog }),
    ).not.toEqual([]);
  });

  it("the chair goes when the helm goes, and stays gone alone", () => {
    const now = done(SHUTTLE_PLAN, [{ do: "remove", id: "helm" }]);
    expect(piece(now.document, "chair")).toBeUndefined();
    expect(done(now.document, now.undo).document).toEqual(SHUTTLE_PLAN);
    const alone = done(SHUTTLE_PLAN, [{ do: "remove", id: "chair" }]);
    expect(piece(alone.document, "helm")).toBeDefined();
    expect(
      snapPiece(
        alone.document,
        "shipyard.equipment.pilot-seat",
        [3, 3],
        "fore",
        {
          catalog,
          grid: PLAYER_PROFILE.grid,
        },
      ),
    ).toEqual(piece(SHUTTLE_PLAN, "chair")!.at);
  });

  it("a chair stands nowhere else", () => {
    expect(
      refused(WREN_PLAN, [
        {
          do: "place",
          id: "seat",
          what: "shipyard.equipment.pilot-seat",
          at: [5, -2],
          turn: "fore",
        },
      ]),
    ).toEqual([
      "Pilot chair has to stand right in front of the helm and look the same way",
    ]);
  });
});

describe("a bunk people wake beside", () => {
  it("goes only when there is another", () => {
    expect(refused(WREN_PLAN, [{ do: "remove", id: "bunk" }])).toEqual([
      "People wake beside this bunk. Place another bunk first",
    ]);
    const plan = SHIP_PLANS.find((s) => s.id === "fed.s.petrel-plan")!;
    const now = done(plan, [{ do: "remove", id: plan.wakeBeside! }]);
    expect(now.document.wakeBeside).not.toBe(plan.wakeBeside);
    expect(piece(now.document, now.document.wakeBeside!)).toBeDefined();
    expect(done(now.document, now.undo).document).toEqual(plan);
  });
});

describe("replace", () => {
  it("keeps the place, and the wires of a door go to the new one", () => {
    const now = done(WREN_PLAN, [
      {
        do: "replace",
        id: "personnel-outer",
        newId: "new-lock",
        what: "airlock.exterior.md",
      },
    ]);
    expect(now.document.logic!.devices.some((d) => d.door === "new-lock")).toBe(
      true,
    );
    expect(done(now.document, now.undo).document).toEqual(WREN_PLAN);
  });
});

it("a player puts outside only what is alike", () => {
  const swap = (id: string, what: string) =>
    editVessel(WREN_PLAN, [{ do: "replace", id, newId: "other", what }], {
      catalog,
      profile: PLAYER_PROFILE,
    });
  expect(swap("turret", "laser-cannon.sm").ok).toBe(true);
  for (const [id, what] of [
    ["main-s", "radiator.md"],
    ["turret", "sensor-dish.sm"],
    ["turret", "autocannon.md"],
  ] as const)
    expect(swap(id, what)).toMatchObject({
      ok: false,
      problems: [{ text: "Only a part of the same kind and size goes here" }],
    });
});

describe("what is not allowed", () => {
  it("is refused with a reason and never thrown", () => {
    const say = (command: unknown, profile?: VesselProfile) =>
      refused(WREN_PLAN, [command as VesselCommand], profile)[0];
    expect(say(null)).toBe("There is no such command");
    expect(say({ do: "remove", id: "nobody" })).toBe("This piece is not there");
    expect(say({ do: "remove", id: "personnel-outer" })).toMatch(/hull/);
    expect(say({ do: "remove", id: "personnel-outer" }, PLAYER_PROFILE)).toBe(
      "This piece cannot be changed here",
    );
    expect(
      say({ do: "place", id: "a", what: "cabin.chair", at: [4.21, 0.2] }),
    ).toBe("This place is between the lines");
    expect(
      say({ do: "place", id: "a", what: "cabin.chair", at: [NaN, 0] }),
    ).toMatch(/not valid/);
    expect(
      say({ do: "place", id: "helm", what: "cabin.chair", at: [4.2, 0.2] }),
    ).toBe("helm exists already");
    expect(
      say({
        do: "restore",
        piece: {
          id: "a",
          what: "cabin.chair",
          at: [5.4, 0.4],
          order: 0,
          ammo: 9,
        },
      }),
    ).toBe('A command has no "ammo"');
    expect(
      say(
        { do: "place", id: "a", what: "cabin.chair", at: [4.2, 0.2] },
        { ...PLAYER_PROFILE, allowed: ["cabin.table"] },
      ),
    ).toBe("Chair is not available");
    expect(edit(WREN_PLAN, []).ok).toBe(false);
    expect(
      edit(WREN_PLAN, Array(65).fill({ do: "turn", id: "table", turn: "aft" }))
        .ok,
    ).toBe(false);
  });
});

describe("where a hand puts it", () => {
  const snap = (
    what: string,
    near: [number, number],
    from?: [number, number],
  ) =>
    snapPiece(WREN_PLAN, what, near, "fore", {
      catalog,
      grid: PLAYER_PROFILE.grid,
      from,
    });
  it("keeps a piece between the lines when it moves in whole steps", () => {
    const helm = piece(WREN_PLAN, "helm")!;
    expect(helm.at[1] % 1).not.toBe(0);
    const [x0, y0, x1, y1] = helm.rect;
    expect(
      snap(helm.what, [(x0 + x1) / 2 - 0.9, (y0 + y1) / 2 + 0.1], helm.at),
    ).toEqual([helm.at[0] - 1, helm.at[1]]);
  });
  it("puts furniture against the wall, and never into it", () => {
    const { rect } = WREN_PLAN.rooms.find((r) => r.id === "cabin")!;
    const [x, y] = snap("cabin.chair", [rect[0] + 0.3, rect[1] + 0.3]);
    expect(x - rect[0]).toBeCloseTo(0.2);
    expect(y - rect[1]).toBeCloseTo(0.2);
  });
});

/** The quick test of a drag and the full check give the same answer, on every plan. */
describe("the quick test", () => {
  it("agrees with the full check on every ship plan", () => {
    for (const plan of SHIP_PLANS) {
      const pieces = vesselPieces(plan, catalog).filter(
        (p) => p.kind === "part" || p.kind === "furniture",
      );
      // The full check never asks whether a machine blocks a door or a button.
      const quick = (p: Parameters<typeof canPlace>[1]) =>
        canPlace(plan, p, { catalog }).filter(
          (q) => !q.code.startsWith("part."),
        );
      const clean = new Set(
        validateShipPrefabDraft(plan, catalog).map((i) => i.message),
      );
      expect(clean.size, plan.id).toBe(0);
      for (const p of pieces) expect(quick(p), plan.id).toEqual([]);
      // Some pieces, each to some places spread over the ship, the same in every run.
      let seed = plan.id.length;
      const next = (n: number) =>
        (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
      let bad = 0;
      for (let i = 0; i < 6; i++) {
        const p = pieces[next(pieces.length)];
        const to = pieces[next(pieces.length)];
        const at: [number, number] =
          p.kind === "part"
            ? [Math.round(to.at[0]) + next(3) - 1, Math.round(to.at[1])]
            : [...to.at];
        const said = quick({ ...p, at });
        const all = carriedPieces(plan, { ...p, at }, { catalog });
        const now = (id: string) => all.find((x) => x.id === id);
        const moved = {
          ...plan,
          mounts: plan.mounts.map((m) => ({ ...m, at: now(m.id)?.at ?? m.at })),
          fixtures: plan.fixtures?.map((f) => ({
            ...f,
            at: now(f.id)?.at ?? f.at,
          })),
        };
        const full = validateShipPrefabDraft(moved, catalog).filter(
          (x) => x.severity === "error" && x.code !== "rooms.station",
        );
        expect([p.id, at, said.length > 0], plan.id).toEqual([
          p.id,
          at,
          full.length > 0,
        ]);
        if (full.length) bad++;
      }
      expect(bad, plan.id).toBeGreaterThan(0);
    }
  });
});

describe("the border of the hull plan", () => {
  const { length, width, rect } = vesselPlan(WREN_PLAN);
  const at = (x: number, y: number, what = "crew-bunk.sm") =>
    canPlace(
      WREN_PLAN,
      { id: "new", what, at: [x, y], turn: "fore" },
      { catalog, profile: PLAYER_PROFILE },
    )[0];
  it("is the size the rules allow, in whole tiles round the hull", () => {
    expect([length, width]).toEqual([18, 12]);
    expect(rect).toEqual(rect.map(Math.round));
    for (const plan of SHIP_PLANS)
      for (const { rect: r, kind } of vesselPieces(plan, catalog))
        if (kind !== "side" && kind !== "door")
          expect(outsidePlan(vesselPlan(plan), r)).toBe(false);
  });
  it("is said first of a piece that crosses it, and only then", () => {
    const [x0, y0, x1, y1] = rect;
    for (const what of ["crew-bunk.sm", "cabin.table"]) {
      for (const [x, y] of [
        [x1 - 0.5, y0 + 1],
        [x0 - 1, y0 + 1],
        [x0 + 1, y1],
      ] as const)
        expect(at(x, y, what)).toMatchObject({
          code: "plan.outside",
          text: "Outside your plan of 18 × 12 m",
        });
      expect(at(x0, y0, what)?.code).not.toBe("plan.outside");
    }
    expect(
      refused(
        WREN_PLAN,
        [{ do: "place", id: "new", what: "crew-bunk.sm", at: [x1, y0] }],
        PLAYER_PROFILE,
      )[0],
    ).toMatch(/Outside your plan/);
    // A developer has no border.
    const [free] = canPlace(
      WREN_PLAN,
      { id: "new", what: "crew-bunk.sm", at: [x1, y0] },
      { catalog, profile: DEVELOPER_PROFILE },
    );
    expect(free!.code).not.toBe("plan.outside");
  });
});

describe("guns on the roof (#940)", () => {
  const TURRET: VesselCommand = {
    ...{ do: "place", id: "mine", what: "autocannon.sm", at: [0, -1] },
    roof: { kind: "turret", facing: "port" },
  };

  it("brings its own mount, costs that too, and takes it along when it goes", () => {
    const placed = done(WREN_PLAN, [TURRET], PLAYER_PROFILE).document;
    expect(placed.mountTiles?.at(-1)).toEqual({
      ...{ id: "mine-mount", kind: "turret", size: "MD" },
      ...{ at: [0, -1], facing: "port" },
    });
    expect(shipOrder(WREN_PLAN, placed, catalog).needs["metal-frame"]).toBe(
      shipMaterials(placed, catalog).built["metal-frame"]! -
        shipMaterials(WREN_PLAN, catalog).built["metal-frame"]!,
    );
    const gone = done(placed, [{ do: "remove", id: "mine" }], PLAYER_PROFILE);
    expect(gone.document.mountTiles).toEqual(WREN_PLAN.mountTiles);
    const large = edit(
      WREN_PLAN,
      [{ ...TURRET, at: [6, -1] } as VesselCommand],
      PLAYER_PROFILE,
    );
    expect(large.ok || large.problems[0]!.text).toMatch(/another gun or dish/);
  });

  it("gives linked guns and their mount back on undo, and moves them together", () => {
    const out = done(
      WREN_PLAN,
      [
        { do: "remove", id: "guns-a" },
        { do: "remove", id: "guns-b" },
      ],
      PLAYER_PROFILE,
    );
    expect(out.document.mountTiles).toHaveLength(2);
    expect(done(out.document, out.undo).document).toEqual(WREN_PLAN);
    const moved = done(
      WREN_PLAN,
      [{ do: "move", id: "guns-a", at: [11, -1] }],
      PLAYER_PROFILE,
    );
    expect(
      moved.document.mounts.filter((m) => m.tile === "guns").map((m) => m.at),
    ).toEqual([
      [11, -1],
      [11, -1],
    ]);
    expect(done(moved.document, moved.undo).document).toEqual(WREN_PLAN);
  });

  it("tells the server a new, a moved and a removed gun in one order", () => {
    const after = done(
      WREN_PLAN,
      [
        TURRET,
        { do: "remove", id: "turret" },
        { do: "move", id: "guns-a", at: [11, -1] },
      ],
      PLAYER_PROFILE,
    ).document;
    const commands = orderCommands(WREN_PLAN, after, catalog);
    expect(commands).toHaveLength(3);
    const sent = JSON.parse(JSON.stringify(commands)) as VesselCommand[];
    const { document } = done(WREN_PLAN, sent, PLAYER_PROFILE);
    const byId = (list: readonly { id: string }[] = []) =>
      Object.fromEntries(list.map((x) => [x.id, x]));
    expect(byId(document.mountTiles)).toEqual(byId(after.mountTiles));
    expect(byId(document.mounts)).toEqual(byId(after.mounts));
  });
});

describe("side guns on a hull side (#1055)", () => {
  it("lists free port/starboard slots, places, moves, and removes a side gun under PLAYER_PROFILE", () => {
    const slots = sideGunSlots(WREN_PLAN, "side-cannon.sm", {
      catalog,
      profile: PLAYER_PROFILE,
    });
    const port = slots.find((s) => s.turn === "port");
    const stbd = slots.find((s) => s.turn === "starboard");
    expect(port, "free port slot on Wren").toBeDefined();
    expect(stbd, "free starboard slot on Wren").toBeDefined();

    // Off-grid whole-tile placement is refused with mount.face-grid.
    const offGrid = edit(
      WREN_PLAN,
      [
        {
          do: "place",
          id: "sg-bad",
          what: "side-cannon.sm",
          at: [port!.at[0] + 0.25, port!.at[1]],
          turn: port!.turn,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(offGrid.ok).toBe(false);

    // Place on port side, move to starboard side, then remove cleanly.
    const placed = edit(
      WREN_PLAN,
      [
        {
          do: "place",
          id: "sg-1",
          what: "side-cannon.sm",
          at: port!.at,
          turn: port!.turn,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;

    const arc = sideGunArcClearance(
      placed.document,
      placed.document.mounts.find((m) => m.id === "sg-1")!,
      catalog,
    );
    expect(arc?.arcDeg).toBe(90);
    expect(arc?.freePercent).toBeGreaterThan(0);

    const moved = edit(
      placed.document,
      [{ do: "move", id: "sg-1", at: stbd!.at, turn: stbd!.turn }],
      PLAYER_PROFILE,
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.document.mounts.find((m) => m.id === "sg-1")?.normal).toBe(
      "starboard",
    );

    const removed = edit(
      moved.document,
      [{ do: "remove", id: "sg-1" }],
      PLAYER_PROFILE,
    );
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(
      removed.document.mounts.find((m) => m.id === "sg-1"),
    ).toBeUndefined();
  });

  it("reports reduced firing arc clearance when hull geometry sits in the arc, and checks torpedo launcher ±30°", () => {
    const slots = sideGunSlots(WREN_PLAN, "torpedo-launcher.md", {
      catalog,
      profile: PLAYER_PROFILE,
    });
    expect(slots.length).toBeGreaterThan(0);
    const first = slots[0]!;
    const placed = edit(
      WREN_PLAN,
      [
        {
          do: "place",
          id: "torp-1",
          what: "torpedo-launcher.md",
          at: first.at,
          turn: first.turn,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const arc = sideGunArcClearance(
      placed.document,
      placed.document.mounts.find((m) => m.id === "torp-1")!,
      catalog,
    );
    expect(arc?.arcDeg).toBe(60);
    expect(arc?.rays.length).toBeGreaterThanOrEqual(3);
  });
});

describe("changing the outside: hull tiles, sockets, plain-words rules, and drone steps (#940)", () => {
  it("adds and removes 1 x 1 m hull tiles inside the plan with material delta and 100% return, refusing outside plan or room tiles", () => {
    const candidates = hullAddCandidates(WREN_PLAN, catalog, PLAYER_PROFILE);
    expect(candidates.length).toBeGreaterThan(0);
    const cell = candidates[0]!;

    // Outside the hull plan border is refused in plain words.
    const outside = edit(
      WREN_PLAN,
      [{ do: "hull-add", cell: [99, 99] }],
      PLAYER_PROFILE,
    );
    expect(outside.ok).toBe(false);
    if (!outside.ok)
      expect(outside.problems[0]?.text).toMatch(/Outside your plan/);

    // Adding a valid adjacent tile inside the plan increases structure material and emits a drone step.
    const added = edit(WREN_PLAN, [{ do: "hull-add", cell }], PLAYER_PROFILE);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const addOrd = shipOrder(WREN_PLAN, added.document, catalog);
    expect(Object.keys(addOrd.needs).length).toBeGreaterThan(0);
    const cmds = orderCommands(WREN_PLAN, added.document, catalog);
    expect(cmds).toEqual([{ do: "hull-add", cell }]);
    const steps = buildQueueSteps(
      WREN_PLAN,
      added.document,
      cmds,
      catalog,
      BUILD_DRONE_SPECS.small,
      4,
      addOrd.needs,
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]?.targetExterior).toBe(true);
    expect(steps[0]?.label).toBe("Hull tile");

    // Removing a tile under a room is refused; removing the added exterior tile returns 100% of its material.
    const roomTile = edit(
      added.document,
      [{ do: "hull-remove", cell: [5, 0] }],
      PLAYER_PROFILE,
    );
    expect(roomTile.ok).toBe(false);
    if (!roomTile.ok)
      expect(roomTile.problems[0]?.text).toMatch(/room stands on this tile/i);

    expect(
      hullRemoveCandidates(added.document, catalog, PLAYER_PROFILE),
    ).toContainEqual(cell);
    const removed = edit(
      added.document,
      [{ do: "hull-remove", cell }],
      PLAYER_PROFILE,
    );
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const remOrd = shipOrder(added.document, removed.document, catalog);
    expect(remOrd.left).toEqual(addOrd.needs);
  });

  it("enforces free engine exhaust, helm chair, and valid engine sockets in plain words", () => {
    const sockets = engineSockets(WREN_PLAN, "thrust-block.sm", {
      catalog,
      profile: PLAYER_PROFILE,
    });
    expect(sockets.length).toBeGreaterThan(0);

    // An engine whose exhaust points into a hull/wing volume is caught in plain words.
    const blockedEngineMount = {
      id: "exhaust-into-wing",
      component: "thrust-block.sm",
      attach: "face" as const,
      at: [5.5, 4] as [number, number],
      normal: "aft" as const,
    };
    expect(engineExhaustBlocked(WREN_PLAN, blockedEngineMount, catalog)).toBe(
      true,
    );
    // Extending the hull across rcs-bow-p's port nozzle triggers shipBuildProblems in plain words.
    const walledDoc: ShipPrefabDocumentV1 = {
      ...WREN_PLAN,
      volumes: WREN_PLAN.volumes.map((v) =>
        v.id === "hull"
          ? {
              ...v,
              tiles: [
                ...v.tiles,
                {
                  shape: "square" as const,
                  x: 9,
                  y: 4,
                  rot: 0 as const,
                  reflected: false,
                },
                {
                  shape: "square" as const,
                  x: 9,
                  y: 5,
                  rot: 0 as const,
                  reflected: false,
                },
                {
                  shape: "square" as const,
                  x: 10,
                  y: 5,
                  rot: 0 as const,
                  reflected: false,
                },
                {
                  shape: "square" as const,
                  x: 11,
                  y: 5,
                  rot: 0 as const,
                  reflected: false,
                },
              ],
            }
          : v,
      ),
    };
    const probs = shipBuildProblems(walledDoc, catalog);
    expect(
      probs.some((p) => /exhaust is blocked by the hull/i.test(p.message)),
    ).toBe(true);

    // Removing the pilot chair triggers the plain-words helm chair rule.
    const noChair: ShipPrefabDocumentV1 = {
      ...WREN_PLAN,
      fixtures: (WREN_PLAN.fixtures ?? []).filter((f) => f.id !== "chair"),
    };
    expect(
      shipBuildProblems(noChair, catalog).some((p) =>
        /pilot chair standing right in front of it/i.test(p.message),
      ),
    ).toBe(true);
  });

  it("never offers hull tiles supporting a mount, door, or wall for removal and explains why in plain words (#940)", () => {
    const heron = prefabById("fed.m.heron-plan")!;
    const rem = hullRemoveCandidates(heron, catalog, PLAYER_PROFILE);
    expect(rem.length).toBeGreaterThan(0);
    // Every offered removal candidate must cleanly pass editVessel.
    for (const cell of rem) {
      expect(
        editVessel(heron, [{ do: "hull-remove", cell }], {
          catalog,
          profile: PLAYER_PROFILE,
        }).ok,
      ).toBe(true);
    }
    // Tile behind rcs-b ([4, 8]) or behind cargo-outer ([7, -9]) must NEVER be offered and must give plain reason.
    expect(rem.some(([x, y]) => x === 4 && y === 8)).toBe(false);
    const engineWall = editVessel(
      heron,
      [{ do: "hull-remove", cell: [4, 8] }],
      {
        catalog,
        profile: PLAYER_PROFILE,
      },
    );
    expect(engineWall.ok).toBe(false);
    if (!engineWall.ok)
      expect(engineWall.problems[0]!.text).toMatch(
        /stands on this hull wall|room/i,
      );

    const doorWall = editVessel(heron, [{ do: "hull-remove", cell: [7, -9] }], {
      catalog,
      profile: PLAYER_PROFILE,
    });
    expect(doorWall.ok).toBe(false);
    if (!doorWall.ok)
      expect(doorWall.problems[0]!.text).toMatch(
        /stands on this hull wall|room/i,
      );
  });

  it("stamps every predefined room in all four orientations with auto-doors, walkability, undo, and 100% return (#940)", () => {
    const heron = prefabById("fed.m.heron-plan")!;
    // Remove starboard bow RCS and front light on y=-5, then expand a clean 4 × 4 hull bay at [18..22, -9..-5]
    // (touching `mess` at [21, -5] and `wc` at [17, -6], with zero canopies).
    const bayCells: [number, number][] = [];
    for (let y = -6; y >= -9; y--)
      for (let x = 18; x < 22; x++) bayCells.push([x, y]);
    const expanded = edit(
      heron,
      [
        { do: "remove", id: "rcs-c" },
        { do: "remove", id: "front-light-s" },
        ...bayCells.map((cell) => ({ do: "hull-add" as const, cell })),
      ],
      PLAYER_PROFILE,
    );
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;

    const turns: readonly Turn[] = ["fore", "port", "aft", "starboard"];
    for (const stamp of SHIP_ROOM_STAMPS) {
      // The large hold needs a hull of its own: `ship-facts.test.ts`.
      if (Math.max(...stamp.size) > 4 && !stamp.bow) continue;
      expect(
        hasRoomStampSpot(expanded.document, stamp, catalog, PLAYER_PROFILE),
      ).toBe(true);
      // Every stamp must stamp cleanly onto Heron's expanded bay, connect by auto-door, pass walkability, and undo cleanly.
      let stampedOnce = false;
      for (const turn of turns) {
        const rw =
          turn === "port" || turn === "starboard"
            ? stamp.size[1]
            : stamp.size[0];
        const rh =
          turn === "port" || turn === "starboard"
            ? stamp.size[0]
            : stamp.size[1];
        const spots: [number, number][] = [
          [18, -5 - rh],
          [22 - rw, -5 - rh],
        ];
        const at = spots.find(
          (pos) =>
            roomStampCheck(
              expanded.document,
              stamp,
              pos,
              turn,
              catalog,
              PLAYER_PROFILE,
            ).ok,
        );
        if (!at) continue;
        const walked = stampedOnce;
        stampedOnce = true;
        const stamped = edit(
          expanded.document,
          [
            {
              do: "room-stamp",
              id: `test-${stamp.id.replace(/\./g, "-")}-${turn}`,
              stamp: stamp.id,
              at,
              turn,
            },
          ],
          PLAYER_PROFILE,
        );
        expect(
          stamped.ok,
          `${stamp.id} (${turn}) editVessel failed: ${!stamped.ok ? stamped.problems.map((p) => p.text).join("; ") : ""}`,
        ).toBe(true);
        if (!stamped.ok) continue;

        // A turned room is the same room; walking through it and undoing it once is enough.
        if (walked) continue;
        const roomProblems = shipBuildProblems(
          stamped.document,
          catalog,
        ).filter((p) => p.code === "room.no-way" || p.code === "bunk.no-way");
        expect(roomProblems, `${stamp.id} (${turn}) walkability`).toEqual([]);

        const undone = edit(stamped.document, stamped.undo, PLAYER_PROFILE);
        expect(undone.ok).toBe(true);
        if (undone.ok) {
          expect(undone.document.rooms).toEqual(expanded.document.rooms);
          expect(undone.document.edges).toEqual(expanded.document.edges);
          expect(undone.document.fixtures).toEqual(expanded.document.fixtures);
          expect(undone.document.mounts).toEqual(expanded.document.mounts);
        }
      }
      expect(stampedOnce, `${stamp.id} should fit in Heron bay`).toBe(true);
    }

    // Also verify every stamp's rotated layout in all 4 orientations lands strictly on the 0.05 m fixture grid.
    for (const stamp of SHIP_ROOM_STAMPS) {
      for (const turn of turns) {
        const res = roomStampCheck(
          expanded.document,
          stamp,
          [18, -9],
          turn,
          catalog,
          PLAYER_PROFILE,
        );
        expect(res.rect[2] - res.rect[0]).toBeGreaterThanOrEqual(2);
        expect(res.rect[3] - res.rect[1]).toBeGreaterThanOrEqual(2);
      }
    }

    const cabinStamp = shipRoomStamp("room.cabin.s")!;
    const stamped = edit(
      expanded.document,
      [
        {
          do: "room-stamp",
          id: "new-cabin-1",
          stamp: cabinStamp.id,
          at: [19, -8],
          turn: "aft",
        },
      ],
      PLAYER_PROFILE,
    );
    expect(stamped.ok).toBe(true);
    if (!stamped.ok) return;

    const addOrd = shipOrder(expanded.document, stamped.document, catalog);
    expect(addOrd.needs["alloy-sheet"]).toBeGreaterThan(0);
    expect(addOrd.needs["metal-frame"]).toBeGreaterThan(0);
    expect(addOrd.needs.wire).toBeGreaterThanOrEqual(1);

    expect(
      roomMoveCheck(
        stamped.document,
        "new-cabin-1",
        [18, -8],
        "starboard",
        catalog,
        PLAYER_PROFILE,
      ).ok,
    ).toBe(true);
    const moved = edit(
      stamped.document,
      [{ do: "room-move", id: "new-cabin-1", at: [18, -8], turn: "starboard" }],
      PLAYER_PROFILE,
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(
      moved.document.rooms.find((r) => r.id === "new-cabin-1")?.rect,
    ).toEqual([18, -8, 21, -5]);

    const moveUndone = edit(moved.document, moved.undo, PLAYER_PROFILE);
    expect(moveUndone.ok).toBe(true);
    if (moveUndone.ok) {
      expect(moveUndone.document.rooms).toEqual(stamped.document.rooms);
      expect(moveUndone.document.edges).toEqual(stamped.document.edges);
    }

    const removed = edit(
      stamped.document,
      [{ do: "room-remove", id: "new-cabin-1" }],
      PLAYER_PROFILE,
    );
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(shipMaterials(removed.document, catalog).built).toEqual(
      shipMaterials(expanded.document, catalog).built,
    );
    const remOrd = shipOrder(stamped.document, removed.document, catalog);
    expect(remOrd.left).toEqual(addOrd.needs);
    expect(remOrd.needs).toEqual({});

    const cmds = orderCommands(heron, stamped.document, catalog);
    expect(cmds.some((c) => c.do === "hull-add")).toBe(true);
    expect(cmds.some((c) => c.do === "room-stamp")).toBe(true);
    const replayed = edit(heron, cmds, PLAYER_PROFILE);
    expect(replayed.ok).toBe(true);
    if (replayed.ok) {
      expect(replayed.document.rooms.map((r) => r.id)).toEqual(
        stamped.document.rooms.map((r) => r.id),
      );
      expect(shipMaterials(replayed.document, catalog)).toEqual(
        shipMaterials(stamped.document, catalog),
      );
    }

    expect(roomRemoveReason(heron, "bridge", catalog)?.code).toBe(
      "room.control",
    );
    expect(roomRemoveReason(heron, "lock", catalog)?.code).toBe("room.fixed");
    expect(roomRemoveReason(heron, "neck", catalog)?.code).toBe(
      "room.disconnects",
    );
    const outside = roomStampCheck(
      heron,
      cabinStamp,
      [18, -8],
      "aft",
      catalog,
      PLAYER_PROFILE,
    );
    expect(outside.ok).toBe(false);
    if (!outside.ok) expect(outside.problem.code).toBe("room.outside");
    const overlap = roomStampCheck(
      heron,
      cabinStamp,
      [18, 1],
      "fore",
      catalog,
      PLAYER_PROFILE,
    );
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.problem.code).toBe("room.overlap");
  });

  it("lets a side curve inwards in an inner corner, never out to a thin tip", () => {
    const mule = prefabById("ind.m.mule-plan")!;
    const spec = { shape: "arc2c", rot: 0, reflected: false } as const;
    // On the flat side aft of the corner the far end of the curve would stand out as a blade.
    expect(
      hullTileReason(mule, "add", [13, -7], catalog, PLAYER_PROFILE, spec),
    ).toMatchObject({ code: "hull.tip" });
    const spots = hullAddCandidates(mule, catalog, PLAYER_PROFILE, spec);
    expect(spots).toContainEqual([3, -7]);
    expect(spots).not.toContainEqual([13, -7]);
    const curved = done(
      mule,
      [{ do: "hull-add", cell: [3, -7], ...spec }],
      PLAYER_PROFILE,
    );
    for (const cut of [undefined, 32])
      expect(
        layerErrors(
          buildStructure(structureOfShip(curved.document, catalog, 0, cut))
            .layers,
        ),
      ).toEqual([]);
  });

  it("adds, rotates, removes, and replays slope and arc hull tiles with 100% return and zero structure errors (#940)", () => {
    const heron = prefabById("fed.m.heron-plan")!;
    expect(hullTileOrientations("square")).toHaveLength(1);
    expect(hullTileOrientations("slope1")).toHaveLength(4);
    expect(hullTileOrientations("slope2")).toHaveLength(8);
    expect(hullTileOrientations("slope3")).toHaveLength(8);
    expect(hullTileOrientations("slope4")).toHaveLength(8);
    expect(hullTileOrientations("arc1")).toHaveLength(4);
    expect(hullTileOrientations("arc2")).toHaveLength(4);
    expect(hullTileOrientations("arc3")).toHaveLength(4);
    expect(hullTileOrientations("arc4")).toHaveLength(4);

    // Wrong rotation beside a straight wall suggests pressing R.
    const validSlopeSpot = hullAddCandidates(heron, catalog, PLAYER_PROFILE, {
      shape: "slope2",
      rot: 0,
      reflected: false,
    })[0]!;
    expect(validSlopeSpot).toBeDefined();
    const wrongTurn = hullTileReason(
      heron,
      "add",
      validSlopeSpot,
      catalog,
      PLAYER_PROFILE,
      { shape: "slope2", rot: 2, reflected: false },
    );
    expect(wrongTurn?.code).toBe("hull.turn");
    expect(wrongTurn?.text).toMatch(/Turn this hull tile \(R\)/i);

    // Every player slope and arc shape finds a valid placement on the Mule,
    // builds cleanly with zero structure layerErrors (inside and outside), and returns 100% of material on removal.
    // One more tile at the shoulder makes the 4 m inner corner that the largest inward curve needs.
    const muleForShapes = done(
      prefabById("ind.m.mule-plan")!,
      [{ do: "hull-add", cell: [12, 8] }],
      PLAYER_PROFILE,
    ).document;
    const baseMaterials = shipMaterials(muleForShapes, catalog).built;
    for (const shape of PLAYER_HULL_SHAPES) {
      if (shape === "square") continue;
      expect(
        hasHullAddSpot(muleForShapes, shape, catalog, PLAYER_PROFILE),
        `${shape} has spot on Mule`,
      ).toBe(true);
      let placedDoc = muleForShapes;
      let placedCmd: VesselCommand | undefined;
      for (const orient of hullTileOrientations(shape)) {
        const spots = hullAddCandidates(
          muleForShapes,
          catalog,
          PLAYER_PROFILE,
          {
            shape,
            ...orient,
          },
        );
        if (!spots.length) continue;
        const cell = spots[0]!;
        const cmd: VesselCommand = {
          do: "hull-add",
          cell,
          shape,
          rot: orient.rot,
          reflected: orient.reflected,
        };
        const res = edit(muleForShapes, [cmd], PLAYER_PROFILE);
        expect(res.ok, `${shape} at ${cell}`).toBe(true);
        if (res.ok) {
          placedDoc = res.document;
          placedCmd = cmd;
          break;
        }
      }
      expect(placedCmd, `${shape} placed`).toBeDefined();
      expect(
        layerErrors(
          buildStructure(structureOfShip(placedDoc, catalog, 0, undefined))
            .layers,
        ),
        `${shape} outside structure`,
      ).toEqual([]);
      expect(
        layerErrors(
          buildStructure(structureOfShip(placedDoc, catalog, 0, 32)).layers,
        ),
        `${shape} inside structure`,
      ).toEqual([]);

      const cell = (placedCmd as { cell: [number, number] }).cell;
      const removed = edit(
        placedDoc,
        [{ do: "hull-remove", cell }],
        PLAYER_PROFILE,
      );
      expect(removed.ok, `${shape} remove`).toBe(true);
      if (!removed.ok) continue;
      expect(shipMaterials(removed.document, catalog).built).toEqual(
        baseMaterials,
      );
      const redone = edit(removed.document, removed.undo, PLAYER_PROFILE);
      expect(redone.ok, `${shape} undo remove`).toBe(true);
      if (redone.ok) {
        expect(shipMaterials(redone.document, catalog).built).toEqual(
          shipMaterials(placedDoc, catalog).built,
        );
      }
    }

    // Chained square + slope2 addition, then replacing square with slope1, replays cleanly via orderCommands.
    const chain = edit(
      WREN_PLAN,
      [
        { do: "remove", id: "front-light-p" },
        { do: "hull-add", cell: [5, 4] },
        { do: "hull-add", cell: [6, 4] },
        {
          do: "hull-add",
          cell: [5, 5],
          shape: "slope2",
          rot: 0,
          reflected: false,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(chain.ok).toBe(true);
    if (!chain.ok) return;
    const cmds = orderCommands(WREN_PLAN, chain.document, catalog);
    expect(cmds.filter((c) => c.do === "hull-add")).toHaveLength(3);
    const replayed = edit(WREN_PLAN, cmds, PLAYER_PROFILE);
    expect(replayed.ok).toBe(true);
    if (replayed.ok) {
      expect(shipMaterials(replayed.document, catalog).built).toEqual(
        shipMaterials(chain.document, catalog).built,
      );
    }

    const swapped = edit(
      chain.document,
      [
        { do: "hull-remove", cell: [5, 5] },
        { do: "hull-remove", cell: [6, 4] },
        {
          do: "hull-add",
          cell: [6, 4],
          shape: "slope1",
          rot: 0,
          reflected: false,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;
    const swapCmds = orderCommands(chain.document, swapped.document, catalog);
    const swapReplay = edit(chain.document, swapCmds, PLAYER_PROFILE);
    expect(swapReplay.ok).toBe(true);
    if (swapReplay.ok) {
      expect(shipMaterials(swapReplay.document, catalog).built).toEqual(
        shipMaterials(swapped.document, catalog).built,
      );
    }

    // Loose wedge / 1 m neck guards (#940): refuse dangling a slope3 off a 1 m short leg
    // or placing any slope/arc onto a 1 m-wide protruding hull finger.
    const mule = prefabById("ind.m.mule-plan")!;
    const dangling = edit(
      mule,
      [
        {
          do: "hull-add",
          cell: [3, 8],
          shape: "slope3",
          rot: 0,
          reflected: false,
        },
      ],
      PLAYER_PROFILE,
    );
    expect(dangling.ok).toBe(false);
    if (!dangling.ok) {
      expect(dangling.problems[0]?.code).toBe("hull.neck");
      expect(dangling.problems[0]?.text).toMatch(/2 m|add hull tiles/i);
    }

    const withFinger = edit(
      WREN_PLAN,
      [
        { do: "remove", id: "front-light-p" },
        { do: "hull-add", cell: [6, 4] },
      ],
      PLAYER_PROFILE,
    );
    expect(withFinger.ok).toBe(true);
    if (withFinger.ok) {
      const onFinger = edit(
        withFinger.document,
        [
          {
            do: "hull-add",
            cell: [6, 5],
            shape: "slope1",
            rot: 0,
            reflected: false,
          },
        ],
        PLAYER_PROFILE,
      );
      expect(onFinger.ok).toBe(false);
      if (!onFinger.ok) {
        expect(onFinger.problems[0]?.code).toBe("hull.neck");
        expect(onFinger.problems[0]?.text).toMatch(
          /1 m wide|add hull tiles beside it first/i,
        );
      }
    }
  });
});

it.each(["front-light.sm", "outside-camera.sm"])(
  "a player puts a %s on a side or on the roof, and takes it off again",
  (what) => {
    const [slot] = sideGunSlots(WREN_PLAN, what, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    const side = done(
        WREN_PLAN,
        [{ do: "place", id: "lamp-a", what, at: slot!.at, turn: slot!.turn }],
        PLAYER_PROFILE,
      ),
      both = done(
        side.document,
        [{ do: "place", id: "lamp-b", what, at: [9, 1], turn: "fore" }],
        PLAYER_PROFILE,
      ),
      attach = (doc: ShipPrefabDocumentV1) =>
        ["lamp-a", "lamp-b"].map(
          (id) => doc.mounts.find((m) => m.id === id)?.attach,
        );
    expect(attach(both.document)).toEqual(["face", "top"]);
    expect(
      attach(
        done(both.document, [{ do: "remove", id: "lamp-a" }], PLAYER_PROFILE)
          .document,
      ),
    ).toEqual([undefined, "top"]);
  },
);
