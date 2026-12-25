import { readdirSync, readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  checkShipParts,
  deletePart,
  insertPart,
  noteShipParts,
  shipParts,
  trustShipParts,
  updatePart,
} from "./ship-parts-kept";
import { rememberingRows } from "./step-memory";

type Row = Record<string, any>;
function table() {
  let all = new Map<unknown, Row>(),
    reads = 0;
  return {
    reads: () => reads,
    /** What a transaction that was undone leaves behind: nothing. */
    undoing(run: () => void) {
      const before = new Map(all);
      run();
      all = before;
    },
    insert: (row: Row) => (all.set(row.id, { ...row }), row),
    id: {
      find: (id: unknown) => all.get(id),
      update: (row: Row) => (all.set(row.id, { ...row }), row),
      delete: (id: unknown) => all.delete(id),
    },
    by_ship: {
      filter: (shipId: string) => {
        reads++;
        return [...all.values()]
          .filter((row) => row.shipId === shipId)
          .map((row) => ({ ...row }));
      },
    },
  };
}
const device = (id: string, shipId: string, running = false) =>
  ({ id, shipId, mountId: id, running }) as never;
function ships(name: string) {
  const db: any = { viewMark: table(), shipPowerDevice: table() },
    list = (shipId = name) =>
      shipParts(db, shipId, "shipPowerDevice", () =>
        db.shipPowerDevice.by_ship.filter(shipId),
      ),
    running = () => list().map((row: Row) => row.running);
  insertPart(db, "shipPowerDevice", device("reactor", name));
  return {
    ...{ db, list, running },
    /** A step on its own, as the schedule runs it. */
    step<T>(run: () => T) {
      trustShipParts();
      return rememberingRows(db, run);
    },
    /** One more step in the same transaction. */
    more: <T>(run: () => T) => rememberingRows(db, run),
  };
}

test("steps read the devices of a ship once, until something writes one of them", () => {
  const { db, list, running, step } = ships("steady"),
    { reads } = db.shipPowerDevice;
  const first = step(list);
  for (let i = 0; i < 5; i++) expect(step(list)).toBe(first);
  expect(reads()).toBe(1);

  // The step that writes sees its own write, and so does the next one.
  step(() => {
    expect(running()).toEqual([false]);
    updatePart(db, "shipPowerDevice", device("reactor", "steady", true));
    expect(running()).toEqual([true]);
    updatePart(db, "shipPowerDevice", device("reactor", "steady", false));
    expect(running()).toEqual([false]);
  });
  expect(step(running)).toEqual([false]);

  // Reducers between the steps write as well, and they always read for themselves.
  insertPart(db, "shipPowerDevice", device("battery", "steady", true));
  expect(running()).toEqual([false, true]);
  expect(step(running)).toEqual([false, true]);
  deletePart(db, "shipPowerDevice", device("reactor", "steady"));
  expect(step(running)).toEqual([true]);

  // Whoever writes by the name of the table says so. Another ship keeps its rows.
  insertPart(db, "shipPowerDevice", device("other", "neighbour"));
  const neighbour = step(() => list("neighbour"));
  noteShipParts(db, "steady");
  db.shipPowerDevice.id.delete("battery");
  expect(step(running)).toEqual([]);
  expect(step(() => list("neighbour"))).toBe(neighbour);
});

test("rows of a transaction that was undone are never shown", async () => {
  const { db, list, step, more } = ships("undone"),
    ids = () => list().map(({ id }) => id);
  // The server runs the module more than once, each with a memory of its own.
  vi.resetModules();
  const other = await import("./ship-parts-kept");
  expect(step(ids)).toEqual(["reactor"]);
  const undone = (inside: string[]) =>
    db.viewMark.undoing(() =>
      db.shipPowerDevice.undoing(() => {
        // One transaction may hold several steps.
        step(() =>
          insertPart(db, "shipPowerDevice", device("ghost", "undone")),
        );
        expect(more(ids)).toEqual(inside);
      }),
    );
  undone(["reactor", "ghost"]);
  // The next real write gets the mark that the undone one had.
  other.insertPart(db, "shipPowerDevice", device("battery", "undone"));
  expect(step(ids)).toEqual(["reactor", "battery"]);
  undone(["reactor", "battery", "ghost"]);
  expect(step(ids)).toEqual(["reactor", "battery"]);
});

test("a write in the same transaction as an earlier one still moves the mark", () => {
  const { db, running, more } = ships("twice"),
    write = (on: boolean) =>
      updatePart(db, "shipPowerDevice", device("reactor", "twice", on)),
    mark = () => db.viewMark.id.find("parts|twice").mark;
  // As when a login wakes the world: no scheduled step has begun since the first write.
  write(true);
  const before = mark();
  more(() => {
    expect(running()).toEqual([true]);
    write(false);
  });
  expect(mark()).toBeGreaterThan(before);
});

test("a row an operator changed by hand is found within ten seconds", () => {
  const { db, running, step } = ships("by hand"),
    warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  step(running);
  const mark = () => db.viewMark.id.find("parts|by hand")?.mark ?? 0n,
    before = mark();
  db.shipPowerDevice.id.update(device("reactor", "by hand", true));
  let steps = 1;
  while (!step(running)[0] && steps < 1000) steps++;
  expect(steps).toBeLessThanOrEqual(201);
  expect(warned.mock.calls.flat().join()).toContain("without a mark");
  // The views hear of it as well.
  expect(mark()).toBeGreaterThan(before);
  warned.mockRestore();
});

test("every write of a kept row goes through ship-parts-kept.ts", () => {
  const here = new URL("./", import.meta.url);
  const direct = readdirSync(here).filter(
    (f) =>
      f.endsWith(".ts") &&
      !/test|ship-parts-kept/.test(f) &&
      /\.(shipPowerDevice|shipSystemsState|constructionFlight(Binding|Compiled|Fitting))\s*\.(insert|delete|clear|\w+\s*\.(update|delete))\b/.test(
        readFileSync(new URL(f, here), "utf8"),
      ),
  );
  expect(direct, "use insertPart, updatePart or deletePart").toEqual([]);
});

test("the check of the world step finds a row changed by hand within a second, also for views alone", () => {
  const { db, list, running, step } = ships("looked at"),
    mark = () => db.viewMark.id.find("parts|looked at").mark,
    second = () => {
      for (let i = 0; i < 20; i++) step(() => checkShipParts(db, i));
    };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  step(() => {});
  // Only a view asks for these rows, no step does.
  expect(running()).toEqual([false]);
  const before = mark(),
    shown = list();
  second();
  expect(mark(), "nothing changed").toBe(before);
  expect(list()).toBe(shown);
  db.shipPowerDevice.id.update(device("reactor", "looked at", true));
  second();
  expect(mark()).toBeGreaterThan(before);
  expect(running()).toEqual([true]);
});
