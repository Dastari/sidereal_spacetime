import { expect, test } from "vitest";
import {
  allShipMotions,
  insertShipMotion,
  noticeForeignMotions,
  settleShipMotion,
  shipMotionOf,
  shipMotionsAt,
  shipMotionsIn,
  shipsForViews,
  writeShipMotion,
  type ShipMotionRow,
} from "./ship-motion";
import { rememberingRows } from "./step-memory";
import { emptyWindow } from "./simulation-stats";
import { lastStepMicros, saveStepWindow, stepWindow } from "./world-clock";

function rows<R extends object>(key: keyof R) {
  const all = new Map<unknown, R>();
  let writes = 0;
  const put = (row: R) => {
    writes++;
    all.set(row[key], { ...row });
  };
  return {
    all,
    writes: () => writes,
    iter: () => all.values(),
    insert: put,
    [key]: {
      find: (id: unknown) => all.get(id),
      update: put,
      delete: (id: unknown) => all.delete(id),
    },
  } as any;
}
function world() {
  const shipWorldMotion = rows<any>("shipId");
  const where = (test: (r: any) => boolean) =>
    [...shipWorldMotion.iter()].filter(test);
  shipWorldMotion.by_system = {
    filter: (id: string) => where((r) => r.systemId === id),
  };
  shipWorldMotion.by_cell = {
    filter: ([s, x, y]: [string, bigint, bigint]) =>
      where((r) => r.systemId === s && r.cellX === x && r.cellY === y),
  };
  return { shipWorldMotion, shipMotion: rows<any>("id") };
}
const at = (shipId: string, tick: number, x: number): ShipMotionRow => ({
  ...{ shipId, systemId: "sol", x, y: 2, vx: 3, vy: 4, heading: 5, omega: 6 },
  ...{ serverTick: BigInt(tick) },
  ...{ cellX: BigInt(Math.floor(x / 400)), cellY: 0n },
});

test("each step writes only the small row; the wide one follows every 100 ticks and on a new cell", () => {
  const db = world();
  insertShipMotion(db, at("a", 1, 0));
  expect(db.shipMotion.all.size).toBe(0);
  writeShipMotion(db, at("a", 2, 1));
  let wide = db.shipWorldMotion.writes();
  for (let tick = 3; tick < 102; tick++) {
    writeShipMotion(db, at("a", tick, tick));
    for (const found of [
      shipMotionOf<ShipMotionRow>(db, "a"),
      ...shipMotionsIn(db, "sol"),
      ...shipMotionsAt(db, ["sol", 0n, 0n]),
      ...allShipMotions<ShipMotionRow>(db),
    ])
      expect(found).toEqual(at("a", tick, tick));
  }
  expect(db.shipWorldMotion.writes()).toBe(wide);
  writeShipMotion(db, at("a", 102, 102));
  expect(db.shipWorldMotion.writes()).toBe(++wide);
  writeShipMotion(db, at("a", 103, 401));
  expect(db.shipWorldMotion.writes()).toBe(++wide);
  expect([...shipMotionsAt(db, ["sol", 1n, 0n])]).toEqual([at("a", 103, 401)]);
  // A clock that was set back, and a write outside physics.
  writeShipMotion(db, at("a", 9, 402));
  writeShipMotion(db, at("a", 9, 403), true);
  expect(db.shipWorldMotion.writes()).toBe(wide + 2);
  expect(shipMotionOf<ShipMotionRow>(db, "a")).toEqual(at("a", 9, 403));
});

test("a position set with SQL counts when motion_id is 0, and leaves no row behind", () => {
  const db = world();
  for (const id of ["a", "b"]) {
    insertShipMotion(db, at(id, 1, 0));
    writeShipMotion(db, at(id, 2, 1));
  }
  expect([...db.shipMotion.all.keys()]).toEqual([1, 2]);
  db.shipWorldMotion.shipId.update({ ...at("a", 2, 900), motionId: 0 });
  expect(shipMotionOf<ShipMotionRow>(db, "a")!.x).toBe(900);
  writeShipMotion(db, at("a", 3, 901));
  expect(db.shipMotion.all.size).toBe(2);
  expect(shipMotionOf<ShipMotionRow>(db, "a")!.x).toBe(901);
  expect(shipMotionOf<ShipMotionRow>(db, "b")!.x).toBe(1);
});

test("settling puts the exact motion into the wide row", () => {
  const db = world();
  insertShipMotion(db, at("a", 1, 0));
  for (const tick of [2, 3, 4]) writeShipMotion(db, at("a", tick, tick));
  settleShipMotion(db, "a");
  settleShipMotion(db, "a");
  expect(db.shipMotion.all.size).toBe(0);
  expect([...db.shipWorldMotion.iter()]).toEqual([
    { ...at("a", 4, 4), motionId: 0 },
  ]);
  expect(shipMotionOf<ShipMotionRow>(db, "missing")).toBeUndefined();
});

test("the clock goes on from the row of the release before", () => {
  const db = { simulationWindow: rows<any>("id"), worldStep: rows<any>("id") };
  expect(lastStepMicros(db)).toBeUndefined();
  db.simulationWindow.insert(emptyWindow(700n, 12));
  expect(lastStepMicros(db)).toBe(700n);
  saveStepWindow(db, { ...stepWindow(db)!, last: 750n });
  expect(stepWindow(db)).toEqual(emptyWindow(750n, 12));
  expect(db.simulationWindow.id.find(0).last).toBe(700n);
});

/** Counts how often the rows of the ships are asked for. */
function counted(db: ReturnType<typeof world>) {
  let reads = 0;
  for (const [table, key] of [
    [db.shipWorldMotion, "shipId"],
    [db.shipMotion, "id"],
  ] as const) {
    const { iter } = table,
      { find } = table[key];
    table.iter = () => (reads++, iter());
    table[key].find = (id: unknown) => (reads++, find(id));
  }
  return () => reads;
}
/** `motionId` is storage: a row that is still whole may carry it. */
const bare = (rows: Iterable<object>) =>
  [...rows].map((row) => ({ ...row, motionId: undefined }));
const all = (db: ReturnType<typeof world>) => ({
  every: bare(allShipMotions(db)),
  here: bare(shipMotionsIn(db, "sol")),
  there: bare(shipMotionsIn(db, "far")),
  near: bare(shipMotionsAt(db, ["sol", 0n, 0n])),
  one: bare([shipMotionOf(db, "a")!]),
  none: shipMotionOf(db, "nobody"),
});

test("a world step reads the ships once and still sees each of its own writes", () => {
  const db = world();
  for (let i = 0; i < 40; i++) insertShipMotion(db, at("s" + i, 1, i));
  insertShipMotion(db, at("a", 1, 0));
  writeShipMotion(db, at("a", 2, 3));
  const reads = counted(db);
  rememberingRows(db, () => {
    const agrees = () => {
      const remembered = all(db);
      // Another database object is never answered from memory.
      expect(remembered).toEqual(all({ ...db }));
    };
    const before = reads();
    for (let round = 0; round < 5; round++) all(db);
    expect(reads() - before).toBe(2);
    agrees();
    writeShipMotion(db, at("a", 3, 4));
    agrees();
    writeShipMotion(db, { ...at("a", 4, 900), systemId: "far" });
    agrees();
    insertShipMotion(db, at("new", 4, 7));
    agrees();
    // Rows of a settled ship may go by the name of their table.
    settleShipMotion(db, "s3");
    db.shipWorldMotion.all.delete("s3");
    agrees();
  });
  expect(shipMotionOf(db, "a")).toMatchObject({ systemId: "far", x: 900 });
});

test("views share one reading of the ships until one of them moves", () => {
  const db = { ...world(), viewMark: rows<any>("id") };
  for (let i = 0; i < 40; i++) insertShipMotion(db, at("s" + i, 1, i));
  const reads = counted(db),
    here = () => shipsForViews<ShipMotionRow>(db, "sol").at(0, 0);
  const x = () => here().find((s) => s.shipId === "s1")?.x;
  expect(x()).toBe(1);
  const once = reads();
  for (let viewer = 0; viewer < 20; viewer++) expect(x()).toBe(1);
  expect(reads()).toBe(once);

  // One mark for a whole step, however many ships it moves.
  const marks = db.viewMark.writes();
  rememberingRows(db, () => {
    for (let i = 0; i < 40; i++) writeShipMotion(db, at("s" + i, 2, i + 0.5));
  });
  expect(db.viewMark.writes() - marks).toBe(1);
  expect(x()).toBe(1.5);

  // An operator's SQL does not come through this file; the look once a second finds it.
  noticeForeignMotions(db);
  const quiet = db.viewMark.writes();
  noticeForeignMotions(db);
  expect(db.viewMark.writes()).toBe(quiet);
  db.shipWorldMotion.all.set("s1", { ...at("s1", 2, 9), motionId: 0 });
  noticeForeignMotions(db);
  expect(x()).toBe(9);
});
