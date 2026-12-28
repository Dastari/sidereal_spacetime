import { designLineNodes, editDesignLines } from "@sidereal/sim/vessel-lines";
import { expect, test, vi } from "vitest";
import { prefabById, WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileShownShip } from "@sidereal/sim/visitor-document";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { DEVELOPER_PROFILE, editVessel } from "@sidereal/sim/vessel-edit";
import {
  createShipDesign,
  hasFloorFor,
  HULL_ADD_TOOL,
  HULL_REMOVE_TOOL,
  hullShapeToolId,
  roomStampToolId,
} from "./design";
import { looseShow } from "./bench";
import { modulesView } from "./modules-view";
import { previewDocument } from "./ships";
import { pieceUnder, planFrame } from "./plan-frame";
import { counterPrices, createReviewLock } from "./prices";
import {
  controlWarning,
  orderView,
  pieceView,
  shelfGroups,
  statsOf,
  worldView,
} from "./view";

/** Every time that the whole plan of a ship is worked through: the slow part of the builder. Unlike a clock
 * this is the same on a busy machine (#1552). */
const work = vi.hoisted(() => {
  const calls: string[] = [];
  const counted = <T extends object>(real: T, ...names: (keyof T)[]): T => {
    const all = { ...real };
    for (const name of names) {
      const run = real[name] as (...args: unknown[]) => unknown;
      all[name] = ((...args: unknown[]) => {
        calls.push(String(name));
        return run(...args);
      }) as T[keyof T];
    }
    return all;
  };
  return { calls, counted };
});
vi.mock("@sidereal/content/ship-prefab", async (load) =>
  work.counted(
    await load<typeof import("@sidereal/content/ship-prefab")>(),
    "deriveInterior",
  ),
);
vi.mock("@sidereal/sim/ship-build-check", async (load) =>
  work.counted(
    await load<typeof import("@sidereal/sim/ship-build-check")>(),
    "fastShipBuildProblems",
    "shipBuildProblems",
  ),
);
vi.mock("@sidereal/sim/vessel-edit", async (load) =>
  work.counted(
    await load<typeof import("@sidereal/sim/vessel-edit")>(),
    "editVessel",
    "roomStampCheck",
  ),
);

/** A counter with full shelves. */
const counter = (own = 0) =>
  counterPrices(
    { planId: "keystone", nowMicros: "0", shelves: [], coming: [] },
    defaultPrefabComponentCatalog(),
    (id) => (id === "part.crew-bunk.sm" ? own : 0),
    () => 0,
  );
const open = () => createShipDesign(WREN_PLAN, defaultPrefabComponentCatalog());

test("a second bunk goes in where the lockers stood, and undo brings all back", () => {
  const design = open();
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  expect(design.preview()?.why).toBeTruthy();
  expect(design.place()).not.toEqual([]);
  expect(design.takeOut("locker-a")).toEqual([]);
  expect(design.takeOut("locker-b")).toEqual([]);
  design.lift("table");
  design.point([6.3, 1.45]);
  expect(design.place()).toEqual([]);
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
  expect(orderView(design, counter().quote).total).toBe(1030);
  while (design.undoLabel) design.undo();
  expect(design.ship).toEqual(WREN_PLAN);
  while (design.redoLabel) design.redo();
  expect(design.pieces.filter((p) => p.what === "crew-bunk.sm")).toHaveLength(
    2,
  );
});
test("a fighter gets another nose and drive on a page of its own, and undo gives them back", () => {
  const design = createShipDesign(
      prefabById("fed.xs.fighter-plan")!,
      defaultPrefabComponentCatalog(),
    ),
    chosen: string[] = [],
    view = () =>
      modulesView(design, {
        locked: false,
        choose: (slot, to) => {
          chosen.push(...design.setModule(slot, to).map(({ text }) => text));
        },
      })!;
  expect(view().groups.map((g) => g.value)).toEqual(["lance", "delta", "twin"]);
  // It has a seat and no bed (#1644).
  expect(statsOf(design)).toMatchObject({ beds: 0, crew: 1 });
  // Every picture shows the ship, and on it the part.
  for (const { options } of view().groups)
    for (const { shapes } of options) {
      expect(shapes.some((s) => s.strong)).toBe(true);
      expect(shapes.some((s) => !s.strong)).toBe(true);
    }
  view().choose("nose", "hammer");
  view().choose("drive", "ion");
  expect(chosen).toEqual([]);
  expect(design.undoLabel).toBe("Drive: ion drive");
  const { changes } = orderView(design, counter().quote);
  expect(changes.slice(0, 2)).toMatchObject([
    { label: "Nose", before: "Long point", after: "Blunt" },
    { label: "Drive", before: "Two short engines", after: "Ion drive" },
  ]);
  expect(changes.some(({ id }) => id.startsWith("hull-tiles"))).toBe(false);
  while (design.undoLabel) design.undo();
  expect(design.ship).toEqual(design.original);
  // A Wren is not put together from such parts.
  expect(modulesView(open(), { locked: false, choose: () => {} })).toBe(
    undefined,
  );
});
test("a swap offers only what fits in that place", () => {
  const design = open(),
    drive = design.pieces.find((p) => p.what === "thrust-block.sm")!;
  design.startSwap(drive.id, [
    "thrust-block.sm",
    "thrust-block.xl",
    "reactor.sm",
  ]);
  expect(design.swapping).toEqual([]);
  const gun = design.pieces.find((p) => p.what === "autocannon.sm")!;
  design.startSwap(gun.id, ["pd-turret.sm", "reactor.sm", "autocannon.sm"]);
  expect(design.swapping).not.toContain("reactor.sm");
  expect(design.swapping).not.toContain("autocannon.sm");
});
test("the list has outside parts too, and says why a part cannot be had", () => {
  const design = open(),
    groups = shelfGroups(design, {
      part: (id) => ({
        ...{ price: 100, left: id === "battery.sm" ? 0 : 5 },
        again: "in 2 h",
      }),
      furniture: () => 10,
    }),
    part = (id: string) =>
      groups.flatMap((g) => g.parts).find((p) => p.id === id)!;
  expect(part("battery.sm").off).toBe("Sold out, more in 2 h");
  expect(part("crew-bunk.sm")).toMatchObject({ size: "2 × 1 tiles" });
  expect(part("crew-bunk.sm").off).toBeUndefined();
  expect(hasFloorFor(design, [4, 4])).toBe(true);
  expect(hasFloorFor(design, [12, 12])).toBe(false);
  // A gun brings its own mount for the roof, but there is no place at all for a large drive.
  expect(part("autocannon.sm").off).toBeUndefined();
  expect(part("thrust-block.xl").off).toBe("No place for it on this ship");
  for (const p of groups.flatMap((g) => g.parts))
    expect(p.picture ?? p.id, p.id).toBeTruthy();
});
test("a developer has every part without a price, and somebody else keeps the steps", () => {
  const catalog = defaultPrefabComponentCatalog(),
    sent: unknown[] = [];
  const design = createShipDesign(WREN_PLAN, catalog, DEVELOPER_PROFILE, {
    commit: (commands) => sent.push(commands),
    undo: () => sent.push("undo"),
    redo: () => sent.push("redo"),
    ...{ undoLabel: () => "Took out Table", redoLabel: () => undefined },
  });
  const parts = shelfGroups(design).flatMap((g) => g.parts);
  expect(parts.length).toBeGreaterThan(catalog.list().length);
  expect(parts.every(({ price }) => price === "")).toBe(true);
  expect(design.takeOut("table")).toEqual([]);
  expect(design.pieces.some(({ id }) => id === "table")).toBe(false);
  design.undo();
  expect(sent).toEqual([[{ do: "remove", id: "table" }], "undo"]);
  expect(design.undoLabel).toBe("Took out Table");
  // The keeper has the last word.
  design.lift("chair-a");
  design.take(WREN_PLAN, []);
  expect(design.pieces.some(({ id }) => id === "table")).toBe(true);
  expect(design.held?.id).toBe("chair-a");
});
test("a roof gun replaces one of its size, or brings its own mount to a free place", () => {
  const design = open(),
    guns = () => design.pieces.filter((p) => p.kind === "roof" && p.on);
  design.pick("laser-cannon.sm");
  design.point([9, 0]);
  expect(design.preview()?.replaces).toBeTruthy();
  expect(design.place()).toEqual([]);
  // Two guns on one mount have to be alike, so both change.
  expect(design.pieces.some((p) => p.id.startsWith("guns-"))).toBe(false);
  expect(guns().filter((p) => p.what === "laser-cannon.sm")).toHaveLength(2);

  const before = guns().length;
  design.pick("autocannon.sm");
  expect(design.held?.roof?.kind).toBe("turret");
  design.point([6, 1]);
  expect(design.preview()?.why).toMatch(/stands in another gun/);
  design.point([12, 0]);
  design.switchMount();
  design.turnHeld();
  expect(design.held?.roof).toEqual({ kind: "fixed", facing: "port" });
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
  design.drop();
  expect(guns()).toHaveLength(before + 1);
  const mine = guns().at(-1)!;
  expect(design.ship.mountTiles?.at(-1)).toMatchObject({
    ...{ id: mine.on, kind: "fixed", facing: "port", size: "SM" },
  });
  // Taken out, the mount goes with it.
  expect(design.takeOut(mine.id)).toEqual([]);
  expect(design.ship.mountTiles).toHaveLength(3);
});
test("the shelf and the order show the prices of the counter", () => {
  const offer = counter(1).part("crew-bunk.sm")!;
  expect(offer).toMatchObject({ price: 1030, own: 1 });
  expect(offer.left).toBeGreaterThan(0);
  expect(counter().part("reactor.xl")).toBeUndefined();
  expect(counter().furniture("cabin.table")).toBeGreaterThan(0);
  const design = open();
  design.takeOut("locker-a");
  design.takeOut("locker-b");
  design.lift("table");
  design.point([6.3, 1.45]);
  design.place();
  design.pick("crew-bunk.sm");
  design.turnHeld(3);
  design.point([7, 3]);
  design.place();
  // One that waits at the Freight exchange is used first.
  expect(orderView(design, counter(1).quote)).toMatchObject({ total: 0 });
  // The ship on the picture shows the design: the moved table at its new place only.
  const { pieces, hidden } = looseShow(design);
  expect([...hidden!].sort()).toEqual(["locker-a", "locker-b", "table"]);
  expect(
    pieces.filter(({ tint }) => tint === "plan").map(({ piece }) => piece.what),
  ).toEqual(expect.arrayContaining(["crew-bunk.sm", "cabin.table"]));
});
test("the pointer finds the piece one sees, also behind a low one", () => {
  const frame = planFrame(WREN_PLAN, { x: 500, y: -200, heading: 0.7 }),
    world = frame.toWorld([3, 1.5]);
  frame.toPlan(world).forEach((v, i) => expect(v).toBeCloseTo([3, 1.5][i]!));
  const low = { rect: [0, 0, 1, 1], height: 0.5 },
    high = { rect: [1, 0, 2, 1], height: 2 };
  // Looking down at a slant: high up the look is over the far piece.
  const look = (x: number) => (z: number) => [x + z * 0.5, 0.5] as const;
  expect(pieceUnder([low, high], look(0.5))).toBe(high);
  expect(pieceUnder([low, high], look(-0.1))).toBe(low);
  expect(pieceUnder([low, high], look(-3))).toBeUndefined();
});

test("before the order it says what is lost, and that every round comes back", () => {
  const design = open(),
    contents = {
      turret: { rounds: { "ship-ammo-ac-30mm": 1498 } },
      fuel: { fuelL: 900 },
    };
  const now = () => orderView(design, counter().quote, contents);
  expect(now().lost).toBeUndefined();
  expect(design.takeOut("turret")).toEqual([]);
  expect(now().changes).toContainEqual(
    expect.objectContaining({
      label: "30 mm autocannon × 1,498",
      after: "Freight exchange",
    }),
  );
  expect(now().lost).toBeUndefined();
  expect(design.takeOut("fuel")).toEqual([]);
  expect(now().lost?.detail).toMatch(/900 L of fuel/);
});

test("review price lock warns and requires a fresh click when the price moves", () => {
  const lock = createReviewLock();
  lock.open(1030);
  expect(lock.view(1030)).toEqual({});
  // Price moves while the page is open.
  const moved = lock.view(1288);
  expect(moved.acceptLabel).toBe("Accept new price");
  expect(moved.changed?.detail).toContain("1,030 cr");
  expect(moved.changed?.detail).toContain("1,288 cr");
  // First click acknowledges the new price instead of paying silently.
  expect(lock.click(1288)).toBeUndefined();
  expect(lock.view(1288)).toEqual({});
  // Second click pays the acknowledged price.
  expect(lock.click(1288)).toBe(1288);
  // Closing clears the lock.
  lock.close();
  expect(lock.locked).toBeUndefined();
});

test("places, moves, shows firing arc & power/heat, and removes a side gun on the hull (#1055)", () => {
  const design = open();
  const beforeStats = statsOf(design, design.original);
  expect(design.hasPlace("side-cannon.sm")).toBe(true);

  design.pick("side-cannon.sm");
  expect(design.sideSlots.length).toBeGreaterThan(0);
  const port = design.sideSlots.find((s) => s.turn === "port")!;
  const stbd = design.sideSlots.find((s) => s.turn === "starboard")!;
  design.point(port.at);
  const pre = design.preview();
  expect(pre?.why).toBeUndefined();
  expect(pre?.firingArc?.arcDeg).toBe(90);

  const wvHeld = worldView(design, (x, y) => ({ x, y }));
  expect(wvHeld.places?.length).toBe(design.sideSlots.length);
  expect(wvHeld.firingArc?.arcDeg).toBe(90);

  expect(design.place()).toEqual([]);
  design.drop();
  const added = design.pieces.find((p) => p.what === "side-cannon.sm")!;
  expect(added).toBeDefined();
  const afterStats = statsOf(design, design.ship);
  expect(afterStats.powerDrawW).toBeGreaterThan(beforeStats.powerDrawW);
  expect(afterStats.heatGenerationW).toBeGreaterThan(
    beforeStats.heatGenerationW,
  );
  expect(looseShow(design).pieces.some((p) => p.piece.id === added.id)).toBe(
    true,
  );

  // Selected side gun exposes firing arc, Move, Swap and Take out.
  design.select(added.id);
  const pv = pieceView(
    design,
    () => [],
    () => {},
  );
  expect(pv?.detail).toMatch(/Port side · Firing arc \d+% free \(±45°\)/);
  expect(pv?.actions.map((a) => a.id)).toEqual(
    expect.arrayContaining(["move", "swap", "out"]),
  );

  // Move to starboard side, then take out.
  design.lift(added.id);
  design.point(stbd.at);
  expect(design.place()).toEqual([]);
  expect(design.pieces.find((p) => p.id === added.id)?.turn).toBe("starboard");

  expect(design.takeOut(added.id)).toEqual([]);
  expect(design.pieces.find((p) => p.id === added.id)).toBeUndefined();
});

test("adds and removes exterior hull tiles with material cost / 100% back and lists engine sockets (#940)", () => {
  const design = open();
  design.pick(HULL_ADD_TOOL);
  expect(design.hullCells.length).toBeGreaterThan(0);
  const [hx, hy] = design.hullCells[0]!;
  design.point([hx + 0.5, hy + 0.5]);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);

  const addView = orderView(design, counter().quote);
  expect(addView.total).toBeGreaterThan(0);
  expect(addView.changes.some((c) => c.label === "HULL TILE")).toBe(true);

  design.pick(HULL_REMOVE_TOOL);
  expect(design.hullCells).toContainEqual([hx, hy]);
  design.point([hx + 0.5, hy + 0.5]);
  expect(design.place()).toEqual([]);
  expect(design.ship.volumes[0]!.tiles.length).toBe(
    design.original.volumes[0]!.tiles.length,
  );

  design.pick("thrust-block.sm");
  expect(design.engineSlots.length).toBeGreaterThan(0);
});

test("stamps, rotates, moves, and removes rooms from the Rooms shelf with dynamic floors and 100% back (#940)", () => {
  const catalog = defaultPrefabComponentCatalog();
  const heron = prefabById("fed.m.heron-plan")!;
  const design = createShipDesign(heron, catalog);
  const beforeFloors = design.floors.length;

  const initialGroups = shelfGroups(design, counter());
  const roomsGroup = initialGroups.find((g) => g.id === "rooms");
  expect(roomsGroup).toBeDefined();
  expect(roomsGroup!.parts.length).toBeGreaterThanOrEqual(10);
  const cabinTool = roomStampToolId("room.cabin.s");
  expect(roomsGroup!.parts.find((p) => p.id === cabinTool)?.off).toMatch(
    /Add free hull tiles/i,
  );

  const queueRooms = shelfGroups(design, undefined, { ownPart: () => 0 }).find(
    (g) => g.id === "rooms",
  );
  expect(queueRooms?.parts.find((p) => p.id === cabinTool)?.price).toMatch(
    /alloy|frame|material/i,
  );

  // Clear starboard bow RCS and front light, and expand a 4 × 4 free hull bay on Heron's starboard side ([18..22, -9..-5]).
  expect(design.takeOut("rcs-c")).toEqual([]);
  expect(design.takeOut("front-light-s")).toEqual([]);
  design.pick(HULL_ADD_TOOL);
  for (let y = -6; y >= -9; y--) {
    for (let x = 18; x < 22; x++) {
      design.point([x + 0.5, y + 0.5]);
      expect(design.place()).toEqual([]);
    }
  }
  expect(design.hasPlace(cabinTool)).toBe(true);

  design.pick(cabinTool);
  expect(design.roomCells.length).toBeGreaterThanOrEqual(16);
  design.turnHeld(2); // "aft" so open side meets mess along y=-5
  design.point([20.5, -6.5]);
  const prev = design.preview();
  expect(prev?.why).toBeUndefined();
  expect(prev?.door?.neighborId).toBe("mess");
  expect(design.place()).toEqual([]);
  const stamped = design.ship.rooms.find(
    (r) => !design.original.rooms.some((o) => o.id === r.id),
  )!;
  expect(stamped).toBeDefined();
  expect(design.floors.length).toBe(beforeFloors + 9);

  const ord = orderView(design, counter().quote);
  expect(ord.total).toBeGreaterThan(0);
  expect(ord.changes.some((c) => c.id === `room-add-${stamped.id}`)).toBe(true);

  design.selectRoom(stamped.id);
  const pv = pieceView(
    design,
    () => [],
    () => {},
  );
  expect(pv?.actions.map((a) => a.id)).toEqual(
    expect.arrayContaining(["move", "out"]),
  );

  design.liftRoom(stamped.id);
  design.turnHeld(1); // "starboard" so open side meets wc along x=18
  design.point([19.5, -6.5]);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
  expect(design.ship.rooms.find((r) => r.id === stamped.id)?.rect).toEqual([
    18, -8, 21, -5,
  ]);

  expect(design.takeOutRoom(stamped.id)).toEqual([]);
  expect(design.ship.rooms.find((r) => r.id === stamped.id)).toBeUndefined();
  expect(design.floors.length).toBe(beforeFloors);
});

test("a room in the hand costs one small check for each move, never a look at the whole ship (#940)", () => {
  const catalog = defaultPrefabComponentCatalog();
  const project = (x: number, y: number, z: number) => ({
    x: x * 20,
    y: y * 20 - z * 5,
  });
  for (const prefabId of ["fed.m.heron-fleet", "fed.l.albatross-fleet"]) {
    const design = createShipDesign(prefabById(prefabId)!, catalog);
    shelfGroups(design, counter());
    design.pick(roomStampToolId("room.cabin.s"));
    design.point([10, 0]);
    design.preview();
    for (let i = 0; i < 12; i++) {
      work.calls.length = 0;
      design.point([6 + i * 0.7, -4 + (i % 4) * 1.3]);
      design.preview();
      worldView(design, project);
      expect(work.calls, `${prefabId}, move ${i}`).toEqual(["roomStampCheck"]);
    }
  }
});

test("places, rotates with R, previews polygon, and removes slope and arc hull tiles (#940)", () => {
  const catalog = defaultPrefabComponentCatalog();
  const mule = prefabById("ind.m.mule-plan")!;
  const design = createShipDesign(mule, catalog);

  const outside = shelfGroups(design, counter()).find(
    (g) => g.id === "outside",
  );
  expect(outside).toBeDefined();
  const slope2Tool = hullShapeToolId("slope2");
  const arc2Tool = hullShapeToolId("arc2");
  expect(outside!.parts.some((p) => p.id === slope2Tool)).toBe(true);
  expect(outside!.parts.some((p) => p.id === arc2Tool)).toBe(true);
  // A piece that curves inwards is offered, and says what it needs while the ship has no inner corner for it.
  expect(
    outside!.parts.find((p) => p.id === hullShapeToolId("arc4c"))?.off,
  ).toMatch(/inner corner/);

  // Pick Slope 1:2, rotate with R until a valid anchor exists along Heron's side, inspect polygon preview, place.
  design.pick(slope2Tool);
  const pv = pieceView(
    design,
    () => [],
    () => {},
  );
  expect(pv?.actions.some((a) => a.id === "turn" && a.hint === "R")).toBe(true);

  let foundCell: [number, number] | undefined;
  for (let i = 0; i < 8; i++) {
    if (design.hullCells.length > 0) {
      foundCell = design.hullCells[0];
      break;
    }
    design.turnHeld();
  }
  expect(foundCell).toBeDefined();
  // Point at center of the 2x1 or 1x2 slope so snapped anchor lands on foundCell.
  design.point([foundCell![0] + 0.5, foundCell![1] + 0.5]);
  // Re-align pointer if the 2-cell dimension centered off by 1.
  let prev = design.preview();
  if (prev?.why) {
    design.point([foundCell![0] + 1, foundCell![1] + 0.5]);
    prev = design.preview();
  }
  if (prev?.why) {
    design.point([foundCell![0] + 0.5, foundCell![1] + 1]);
    prev = design.preview();
  }
  expect(prev?.why).toBeUndefined();
  expect(prev?.polygon).toHaveLength(3);
  const wv = worldView(design, (x, y, z) => ({ x: x * 20, y: y * 20 - z * 5 }));
  expect(wv.held?.boxes[0]?.polygon).toHaveLength(3);
  expect(design.place()).toEqual([]);

  const ord = orderView(design, counter().quote);
  expect(ord.changes.some((c) => c.label === "SLOPE 1:2 HULL TILE")).toBe(true);

  // Remove the slope with HULL_REMOVE_TOOL and verify polygonal remove preview + 100% back.
  design.pick(HULL_REMOVE_TOOL);
  expect(design.hullRemoveTiles.some((t) => t.shape === "slope2")).toBe(true);
  design.point([foundCell![0] + 0.5, foundCell![1] + 0.5]);
  const remPrev = design.preview();
  expect(remPrev?.why).toBeUndefined();
  expect(remPrev?.polygon).toHaveLength(3);
  expect(design.place()).toEqual([]);
  expect(design.ship.volumes[0]!.tiles.length).toBe(
    design.original.volumes[0]!.tiles.length,
  );

  // Also test Arc r2 placement on Heron and verify curved polygon preview (> 4 vertices).
  design.pick(arc2Tool);
  let arcCell: [number, number] | undefined;
  for (let i = 0; i < 4; i++) {
    if (design.hullCells.length > 0) {
      arcCell = design.hullCells[0];
      break;
    }
    design.turnHeld();
  }
  expect(arcCell).toBeDefined();
  design.point([arcCell![0] + 1, arcCell![1] + 1]);
  const arcPrev = design.preview();
  expect(arcPrev?.why).toBeUndefined();
  expect(arcPrev?.polygon?.length ?? 0).toBeGreaterThan(4);
  expect(design.place()).toEqual([]);
});

test("shows where lines meet a part, and advises a coolant line without stopping anything (#989)", () => {
  const design = open(),
    show = () => worldView(design, (x, y, z) => ({ x, y: y - z })),
    note = () =>
      pieceView(
        design,
        () => [],
        () => {},
      )?.note;
  // An engine that stands on the ship: its points lie on the hull face, not in the room or in space.
  const drive = design.pieces.find((p) => p.what === "thrust-block.sm")!;
  design.select(drive.id);
  const points = show().connections!;
  expect(points.map(({ label }) => label)).toEqual([
    ...["Power", "Data", "Coolant", "Fuel"],
  ]);
  for (const { at } of points) {
    expect(at[0]).toBeCloseTo(drive.at[0]);
    expect(Math.abs(at[1] - drive.at[1])).toBeLessThanOrEqual(0.5);
  }
  // A part in the hand shows its own, and they go along with it.
  design.pick("radiator.sm");
  design.point([1.5, 1.5]);
  const first = show().connections!;
  expect(first.map(({ label }) => label)).toEqual(["Coolant"]);
  design.point([3.5, 1.5]);
  expect(show().connections![0]!.at[0]).toBeCloseTo(first[0]!.at[0] + 2);
  // Far from every hot machine it says so; the design has no problem by it.
  const spots = [1.5, 3.5, 5.5, 7.5, 9.5].map((x) => {
    design.point([x, 1.5]);
    return note()!;
  });
  expect(spots.some(({ advice }) => !advice)).toBe(true);
  design.point([40, 40]);
  expect(note()).toEqual({
    text: "No hot machine within 3 m: it will need a coolant line",
    advice: true,
  });
  expect(design.problems).toEqual([]);
});

/** What the renderer asks before it draws a ship; without it the whole ship is gone from the picture. */
test("a changed design is drawn in the place of the ship it changes", () => {
  const design = open(),
    ship = {
      shipId: "0b8f2b1e-1a55-4c0e-9d0a-2f6f0c1d7a11",
      deckId: "5d1c7f04-93a1-4b6e-8b1d-6a1f6f0e2b22",
    };
  const room = design.ship.rooms.find(({ type }) => type === "cargo")!;
  expect(design.takeOutRoom(room.id)).toEqual([]);
  const { layout } = JSON.parse(
    compileShownShip(previewDocument(design.ship, design.catalog, ship))
      .canonical,
  ) as { layout: { id: string; decks: { id: string }[]; rooms: unknown[] } };
  expect(layout.id).toBe(ship.shipId);
  expect(layout.decks.map(({ id }) => id)).toContain(ship.deckId);
  expect(layout.rooms).toHaveLength(design.ship.rooms.length);
});

test("what a line or own pipes need stays as it is, and the builder says why (#1492)", () => {
  const catalog = defaultPrefabComponentCatalog(),
    locks = [
      { room: "hold", inside: true as const, why: "A line stands here" },
      { room: "wash", inside: true as const, why: "A line stands here" },
      { room: "eng", why: "Pipes run here" },
      { piece: "battery", why: "A cable ends here" },
    ],
    design = createShipDesign(
      ...([WREN_PLAN, catalog, undefined, undefined, locks] as const),
    ),
    said = () =>
      pieceView(
        design,
        () => [],
        () => {},
      )!;
  for (const [id, why] of [
    ["shower", "A line stands here"],
    ["battery", "A cable ends here"],
  ] as const) {
    expect(design.takeOut(id)[0]?.text).toBe(why);
    design.select(id);
    expect(said()).toMatchObject({ detail: why, actions: [] });
  }
  design.selectRoom("eng");
  expect(said().detail).toContain("Pipes run here");
  // Nothing new in the room of the line either, and the ghost says so before the click.
  design.pick("battery.sm");
  design.point([4.5, -2.5]);
  expect(design.preview()?.why).toBe("A line stands here");
  expect(design.place()[0]?.text).toBe("A line stands here");
  design.drop();
  // The rest of the ship is free, also the furniture above the pipes.
  expect(design.takeOut("life")).toEqual([]);
  expect(design.takeOut("locker-a")).toEqual([]);
});

test("one door, one wall out, one wall up, and the order says the same (#1494)", () => {
  const design = open(),
    said = () =>
      pieceView(
        design,
        () => [],
        () => {},
      )!;
  const use = (tool: string, at: [number, number], turn = 0) => {
    design.pick(tool);
    if (turn) design.turnHeld();
    design.point(at);
    const { why, pieces } = design.preview()!;
    expect(why).toBeUndefined();
    expect(design.place()).toEqual([]);
    return pieces[0]!.rect.map((n) => Math.round(n));
  };
  // A door into the hold, where the pointer is nearest to the wall.
  expect(use("__wall-door__", [4.4, -1.2])).toEqual([4, -1, 5, -1]);
  expect(said().detail).toMatch(/2 m wide/);
  // All of the wall to the washroom.
  expect(use("__wall-open__", [8.2, 3.5])).toEqual([8, 2, 8, 4]);
  for (const id of ["table", "chair-a", "chair-b"])
    expect(design.takeOut(id)).toEqual([]);
  // Between the two parts of the cabin.
  expect(use("__wall-wall__", [5.6, 1.1], 1)).toEqual([4, 1, 8, 1]);
  expect(design.held).toBeUndefined();
  const built = editVessel(design.original, design.commands(), {
    ...{ catalog: design.catalog, profile: design.profile },
  });
  if (!built.ok) throw Error(built.problems[0]!.text);
  const inside = (doc: ShipPrefabDocumentV1) => [
    doc.rooms.map((r) => [r.label, r.rect]),
    doc.edges.map((e) => `${e.type} ${e.a} ${e.b}`).sort(),
  ];
  expect(inside(built.document)).toEqual(inside(design.ship));
  expect(orderView(design, counter().quote).changes?.length).toBeGreaterThan(3);
  while (design.undoLabel) design.undo();
  expect(inside(design.ship)).toEqual(inside(WREN_PLAN));
});

test("pipes and cables are one more step of the design, unless some were laid at the console", () => {
  const catalog = defaultPrefabComponentCatalog(),
    nodes = designLineNodes(WREN_PLAN, catalog.revision),
    laid = nodes
      .flatMap((a) => nodes.map((b) => [a.id, b.id] as const))
      .map(([from, to]) =>
        editDesignLines(
          WREN_PLAN,
          { do: "lay-line", kind: "power", from, to, corners: [] },
          catalog,
        ),
      )
      .find((done) => "document" in done);
  if (!laid || !("document" in laid)) throw Error("Nothing could be laid");
  const design = open();
  expect(design.setLines(laid.document)).toEqual([]);
  expect(design.undoLabel).toBe("Pipes and cables");
  expect(design.commands()).toEqual([
    { do: "under-floor", lines: laid.document.serviceLines },
  ]);
  expect(orderView(design, counter().quote).changes).toContainEqual(
    expect.objectContaining({ label: "Pipes and cables", before: "STANDARD" }),
  );
  design.undo();
  expect(design.ship.serviceLines).toBeUndefined();
  const why = "You laid pipes at the console",
    kept = createShipDesign(
      ...([WREN_PLAN, catalog, undefined, undefined] as const),
      [{ lines: true, why }],
    );
  expect(kept.linesLock).toBe(why);
  expect(kept.setLines(laid.document)[0]?.text).toBe(why);
});

test("both sides at once: tiles, lamps, machines and what is taken out", () => {
  const design = open(),
    ids = () => design.pieces.map(({ id }) => id),
    place = (what: string, at: [number, number], turns = 0) => {
      design.pick(what);
      if (turns) design.turnHeld(turns);
      design.point(at);
      const seen = design.preview()!;
      expect(seen.why).toBeUndefined();
      expect(design.place()).toEqual([]);
      return seen;
    };
  design.bothSides(true);
  expect(design.middle).toBe(0);
  // The two boosters go out together, and one undo brings both back.
  expect(design.takeOut("main-s")).toEqual([]);
  expect(ids()).not.toContain("main-p");
  design.undo();
  expect(ids()).toEqual(expect.arrayContaining(["main-s", "main-p"]));
  // One in the middle has no twin.
  expect(design.takeOut("boost")).toEqual([]);
  expect(ids()).toContain("main-p");
  design.undo();

  const before = design.ship.volumes[0]!.tiles.length;
  design.pick(HULL_ADD_TOOL);
  const [cell] = design.hullCells.filter(([, y]) => y > 0);
  const tile = place(HULL_ADD_TOOL, [cell![0] + 0.5, cell![1] + 0.5]);
  expect(tile.twins).toHaveLength(1);
  const cells = design.ship.volumes.flatMap(({ tiles }) =>
    tiles.map(({ x, y }) => `${x},${y}`),
  );
  expect(cells).toContain(`${cell![0]},${cell![1]}`);
  expect(cells).toContain(`${cell![0]},${-cell![1] - 1}`);
  design.pick(HULL_REMOVE_TOOL);
  design.point([cell![0] + 0.5, cell![1] + 0.5]);
  expect(design.place()).toEqual([]);
  expect(design.ship.volumes[0]!.tiles).toHaveLength(before);

  // Lamps on the two sides are moved together, one of them by hand.
  const lamps = design.pieces.filter((p) => p.id.startsWith("front-light"));
  expect(lamps).toHaveLength(2);
  design.select(lamps[0]!.id);
  expect(design.nudge(1, 0)[0]?.text).toBe(
    "On the other side: Front light SM blocks the airlock button",
  );
  expect(design.nudge(-1, 0)).toEqual([]);
  for (const { id, at } of lamps)
    expect(design.pieces.find((p) => p.id === id)!.at).toEqual([
      at[0] - 1,
      at[1],
    ]);
  design.undo();
  expect(design.pieces.find((p) => p.id === lamps[1]!.id)!.at).toEqual(
    lamps[1]!.at,
  );
});

test("a whole room goes in, moves and comes out on both sides", () => {
  const core = prefabById("ind.s.station-core")!,
    design = createShipDesign(core, defaultPrefabComponentCatalog()),
    tool = roomStampToolId("room.corridor.3x2"),
    rooms = () =>
      design.ship.rooms
        .filter((r) => r.stamp === "room.corridor.3x2")
        .map(({ rect }) => rect)
        .sort((a, b) => a[1] - b[1]);
  design.bothSides(true);
  design.pick(HULL_ADD_TOOL);
  for (let x = 5; x < 13; x++) {
    design.point([x + 0.5, 4.5]);
    expect(design.place()).toEqual([]);
  }
  design.pick(tool);
  // The cargo hold has its grid along this wall, and says so.
  design.point([6.5, 4]);
  expect(design.preview()?.why).toBe(
    "On the other side: The cargo grid in the neighbouring room blocks the doorway",
  );
  design.point([11.5, 4]);
  const seen = design.preview()!;
  expect(seen.why).toBeUndefined();
  expect(seen.twins?.map(({ piece }) => piece.rect)).toEqual([
    [10, -5, 13, -3],
  ]);
  expect(design.place()).toEqual([]);
  expect(rooms()).toEqual([
    [10, -5, 13, -3],
    [10, 3, 13, 5],
  ]);
  // One step to undo.
  design.undo();
  expect(rooms()).toEqual([]);
  design.redo();
  const mine = design.ship.rooms.find(
    (r) => r.stamp === "room.corridor.3x2" && r.rect[1] === 3,
  );
  design.liftRoom(mine!.id);
  design.point([10.5, 4]);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
  expect(rooms().map(([x]) => x)).toEqual([9, 9]);
  expect(design.takeOutRoom(mine!.id)).toEqual([]);
  expect(rooms()).toEqual([]);
});

test("several presses of an arrow key are one step to undo", () => {
  const design = open(),
    at = () => design.pieces.find(({ id }) => id === "table")!.at,
    from = at();
  design.select("table");
  for (const _ of [1, 2]) expect(design.nudge(0, -1)).toEqual([]);
  expect(at()[1]).toBeCloseTo(from[1] - 0.5);
  design.undo();
  expect(at()).toEqual(from);
  expect(design.undoLabel).toBeUndefined();
  design.redo();
  expect(at()[1]).toBeCloseTo(from[1] - 0.5);
});

test("the other side says when it has no place, and nothing is built", () => {
  const design = open();
  design.bothSides(true);
  design.pick("battery.sm");
  const free = [];
  for (let x = 0; x < 12; x += 1)
    for (let y = -5; y < 6; y += 1) {
      design.point([x + 0.5, y + 0.5]);
      const { why } = design.preview() ?? {};
      if (why?.startsWith("On the other side: ")) free.push([x, y]);
    }
  expect(free.length).toBeGreaterThan(0);
  design.point([free[0]![0]! + 0.5, free[0]![1]! + 0.5]);
  expect(design.place()[0]?.text).toMatch(/^On the other side: /);
  expect(design.ship).toEqual(WREN_PLAN);
  design.bothSides(false);
  expect(design.preview()?.why).toBeUndefined();
  expect(design.place()).toEqual([]);
});

test("a core from the warning is one undoable edit at the quoted price", () => {
  const design = open(),
    prices = counter(),
    offer = prices.part("computer-core.sm")!;
  expect(controlWarning(design, offer, undefined, false)).toBeUndefined();
  const before = orderView(design, prices.quote);
  expect(design.addComputer()).toBeUndefined();
  const after = orderView(design, prices.quote);
  expect(after.total - before.total).toBe(offer.price);
  expect(after.order.goesIn.map((p) => p.what)).toEqual(["computer-core.sm"]);
  expect(design.problems).toEqual([]);
  design.undo();
  expect(design.changed).toBe(false);
});
test("a control warning quotes a purchase, an owned part or an empty shelf", () => {
  const design = createShipDesign(
    {
      ...WREN_PLAN,
      mounts: WREN_PLAN.mounts.filter(
        (m) => m.component !== "computer-core.sm",
      ),
    },
    defaultPrefabComponentCatalog(),
  );
  const offer = { left: 1, price: 750, own: 0 },
    add = vi.fn();
  const warning = controlWarning(design, offer, add, false)!;
  expect(warning.detail).toContain("750 cr");
  expect(warning.tone).toBe("warning");
  warning.action!.run();
  expect(add).toHaveBeenCalledOnce();
  expect(
    controlWarning(design, { ...offer, own: 1 }, add, false)?.detail,
  ).toContain("Use your core");
  expect(controlWarning(design, undefined, add, false)?.detail).toContain(
    "None for sale",
  );
  expect(controlWarning(design, offer, add, true)?.detail).toContain(
    "Buy separately",
  );
  expect(
    controlWarning(design, offer, add, false, "Make room")?.action,
  ).toBeUndefined();
});
