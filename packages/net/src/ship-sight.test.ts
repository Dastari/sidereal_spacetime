import { crewSight } from "./crew-sight";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DbConnection } from "./generated";
import { createConnectionResources } from "./connection-resources";
import {
  HOLD_MS,
  RENEW_SPREAD_MS,
  shipSight,
  scannerBearings,
} from "./ship-sight";

type Row = Record<string, unknown>;
type Table = ReturnType<typeof table>;
/** Like a table of the SDK: without a key equal rows are counted, and nothing ever updates. */
function table(key?: string) {
  const rows = new Map<string, { row: Row; count: number }>(),
    inserts = new Set<(c: unknown, row: Row) => void>(),
    updates = new Set<(c: unknown, old: Row, row: Row) => void>(),
    deletes = new Set<(c: unknown, row: Row) => void>();
  const idOf = (row: Row) =>
    key
      ? String(row[key])
      : JSON.stringify(row, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
  return {
    listeners: () => inserts.size + updates.size + deletes.size,
    iter: () => [...rows.values()].map(({ row }) => row).values(),
    count: () => BigInt(rows.size),
    [key ?? "shipId"]: { find: (id: string) => rows.get(id)?.row ?? null },
    onInsert: (fn: never) => inserts.add(fn),
    onDelete: (fn: never) => deletes.add(fn),
    ...(key ? { onUpdate: (fn: never) => updates.add(fn) } : {}),
    removeOnInsert: (fn: never) => inserts.delete(fn),
    removeOnDelete: (fn: never) => deletes.delete(fn),
    removeOnUpdate: (fn: never) => updates.delete(fn),
    /** Changes the rows; the answer tells the listeners. */
    change(ops: { add: boolean; row: Row }[]) {
      const tell: (() => void)[] = [];
      for (const [i, { add, row }] of ops.entries()) {
        const id = idOf(row),
          old = rows.get(id);
        if (add) {
          if (old && !key) old.count++;
          else {
            rows.set(id, { row, count: 1 });
            const gone = key
              ? ops.find((op, j) => j < i && !op.add && idOf(op.row) === id)
              : undefined;
            if (gone)
              tell.push(() => updates.forEach((fn) => fn({}, gone.row, row)));
            else tell.push(() => inserts.forEach((fn) => fn({}, row)));
          }
        } else if (old && --old.count === 0) {
          rows.delete(id);
          if (key && ops.some((op) => op.add && idOf(op.row) === id)) continue;
          tell.push(() => deletes.forEach((fn) => fn({}, row)));
        }
      }
      return tell;
    },
  };
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
type Asked = {
  sql: string[];
  answer(ops?: [string, "+" | "-", Row][]): Promise<void>;
  fail(): Promise<void>;
  open: boolean;
};
function world() {
  const raw: Record<string, Table> = {
    currentInteriorCrew: table("characterId"),
    roomCrew: table(),
    ownCrewPass: table("pass"),
    ownCharacters: table("id"),
    visibleCrewPresentation: table("characterId"),
    roomLooks: table(),
    visibleCombatActions: table("characterId"),
    roomActions: table(),
    visibleActiveEffects: table("id"),
    roomEffects: table(),
    visibleDrones: table(),
    roomDrones: table(),
    nearShipMotion: table("shipId"),
    nearShipExhaust: table("shipId"),
    areaShipMotion: table(),
    areaShipExhaust: table(),
    nearMissiles: table("id"),
    nearOrdnanceImpacts: table("id"),
    nearShipShots: table("key"),
    nearShieldImpacts: table("key"),
    nearShipWounds: table("shipId"),
    areaMissiles: table(),
    areaOrdnanceImpacts: table(),
    areaShipShots: table(),
    areaShieldImpacts: table(),
    areaShipWounds: table(),
    ownShipOrdnance: table("id"),
    ownAreaPasses: table("pass"),
    ownScannerContacts: table("shipId"),
    ownWorldAdmission: table("characterId"),
    visibleShipDescriptions: table("shipId"),
    visibleShipMotion: table("shipId"),
    visibleShipExhaust: table("shipId"),
  };
  /** One transaction: every table has its new rows before anybody is told. */
  const tx = async (ops: [string, "+" | "-", Row][]) => {
    const names = [...new Set(ops.map(([name]) => name))],
      tell = names.flatMap((name) =>
        raw[name]!.change(
          ops
            .filter(([n]) => n === name)
            .map(([, sign, row]) => ({ add: sign === "+", row })),
        ),
      );
    for (const fn of tell) fn();
    await settle();
  };
  const asked: Asked[] = [];
  /** What the page said about its areas. */
  const ready: string[] = [];
  const connection = {
    isActive: true,
    reducers: {
      sayCrewReady: async ({ pass }: { pass: string }) => void ready.push(pass),
      sayAreasReady: async (what: Record<string, bigint>) =>
        void ready.push(`${what.since}@${what.cellX}/${what.cellY}`),
    },
    db: { ...raw },
    subscriptionBuilder() {
      let applied: () => void, failed: () => void;
      const builder = {
        onApplied: (fn: () => void) => ((applied = fn), builder),
        onError: (fn: () => void) => ((failed = fn), builder),
        subscribe(sql: string[]) {
          let state = "pending";
          const entry: Asked = {
            sql,
            open: true,
            async fail() {
              state = "ended";
              entry.open = false;
              failed();
              await settle();
            },
            async answer(ops = []) {
              state = "active";
              // The SDK says "applied" first, with the rows already there.
              const tell = ops.flatMap(([name, sign, row]) =>
                raw[name]!.change([{ add: sign === "+", row }]),
              );
              applied();
              for (const fn of tell) fn();
              await settle();
            },
          };
          asked.push(entry);
          return {
            isActive: () => state === "active",
            isEnded: () => state === "ended",
            unsubscribe() {
              if (state !== "active") throw Error("not active");
              state = "ended";
              entry.open = false;
            },
          };
        },
      };
      return builder;
    },
  };
  const sight = shipSight(connection as unknown as DbConnection),
    db = connection.db as unknown as DbConnection["db"],
    resources = createConnectionResources(),
    seen: string[] = [];
  const note = (what: string, row: unknown) =>
    seen.push(
      `${what} ${(row as Row).shipId}@${(row as Row).serverTick ?? (row as Row).levels}`,
    );
  db.visibleShipMotion.onInsert((_, row) => note("+", row));
  db.visibleShipMotion.onUpdate((_, _old, row) => note("=", row));
  db.visibleShipMotion.onDelete((_, row) => note("-", row));
  db.visibleShipExhaust.onInsert((_, row) => note("+jets", row));
  db.visibleShipExhaust.onUpdate((_, _old, row) => note("=jets", row));
  db.visibleShipExhaust.onDelete((_, row) => note("-jets", row));
  sight.start(resources);
  return {
    ...{ raw, tx, asked, connection, sight, db, resources, seen, ready },
    /** What was told since the last time. */
    told: () => seen.splice(0),
    areas: () => asked.filter(({ open, sql }) => open && sql[0]!.includes("(")),
  };
}
const at = (shipId: string, tick: number, x = tick): Row => ({
  ...{ shipId, x, y: 0, serverTick: BigInt(tick) },
});
const jets = (shipId: string, level: number): Row => ({
  ...{ shipId, sources: ["mount-a"], levels: [level], redline: false },
});
const pass = (area: string, period = 1, since = 7n): Row => ({
  ...{ pass: `${area}/${period}/ab`, area, since },
});
const known = (shipId: string): [string, "+", Row] => [
  ...(["visibleShipDescriptions", "+"] as const),
  { shipId },
];
/** Aboard a ship with one area, in which "b" flies. */
async function withPass() {
  const w = world();
  await w.asked[0]!.answer();
  await w.tx([
    ["nearShipMotion", "+", at("own", 1)],
    ["ownAreaPasses", "+", pass("s/0/0")],
    known("own"),
    known("b"),
  ]);
  await w.areas()[0]!.answer([
    ["areaShipMotion", "+", at("b", 1)],
    ["areaShipExhaust", "+", jets("b", 3)],
  ]);
  expect(w.told()).toEqual(["+ own@1", "+ b@1", "+jets b@3"]);
  return w;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("a ship that moves, also over a border between two subscriptions, is one update", async () => {
  const w = await withPass();
  await w.tx([
    ["areaShipMotion", "-", at("b", 1)],
    ["areaShipMotion", "+", at("b", 2)],
    ["areaShipExhaust", "-", jets("b", 3)],
    ["areaShipExhaust", "+", jets("b", 4)],
  ]);
  await w.tx([
    ["areaShipMotion", "+", at("b", 3)],
    ["areaShipMotion", "-", at("b", 2)],
    ["areaShipExhaust", "+", jets("b", 5)],
    ["areaShipExhaust", "-", jets("b", 4)],
  ]);
  expect(w.told()).toEqual(["= b@2", "=jets b@4", "= b@3", "=jets b@5"]);
  // Brought twice for a while, by the old and the new pass: the newest counts, and an old one that
  // goes away late changes nothing.
  await w.tx([["areaShipMotion", "+", at("b", 4)]]);
  await w.tx([["areaShipMotion", "-", at("b", 3)]]);
  expect(w.told()).toEqual(["= b@4"]);
  // Its engine stops: nobody waits for that.
  await w.tx([["areaShipExhaust", "-", jets("b", 5)]]);
  expect(w.told()).toEqual(["-jets b@5"]);
  // The own ship is in an area as well.
  await w.tx([["areaShipMotion", "+", at("own", 1)]]);
  expect(w.told()).toEqual([]);
  expect(w.db.visibleShipMotion.count()).toBe(2n);
  expect(w.db.visibleShipMotion.shipId.find("b")).toEqual(at("b", 4));
  expect([...w.db.visibleShipExhaust.iter()]).toEqual([]);
});

test("a ship that enters a cell in the step in which its pass comes stays until the cell answers", async () => {
  const w = await withPass();
  // The next step brings a new area, and the ship has just flown into that one.
  await w.tx([
    ["ownAreaPasses", "+", pass("s/1/0")],
    ["areaShipMotion", "-", at("b", 1)],
    ["areaShipExhaust", "-", jets("b", 3)],
  ]);
  await vi.advanceTimersByTimeAsync(150);
  expect(w.told()).toEqual([]);
  expect(w.db.visibleShipExhaust.shipId.find("b")).toEqual(jets("b", 3));
  await w.areas()[1]!.answer([["areaShipMotion", "+", at("b", 4)]]);
  expect(w.told()).toEqual(["= b@4", "-jets b@3"]);
  expect(w.sight.stats).toMatchObject({ held: 1, lostAfterHold: 0 });

  // Nothing comes: about a second later it is gone.
  await w.tx([["areaShipMotion", "-", at("b", 4)]]);
  await vi.advanceTimersByTimeAsync(HOLD_MS - 50);
  expect(w.told()).toEqual([]);
  await vi.advanceTimersByTimeAsync(200);
  expect(w.told()).toEqual(["- b@4"]);

  // The server says that it is out of sight: gone at once, also while it was kept.
  await w.tx([["areaShipMotion", "+", at("b", 6)]]);
  await w.tx([["areaShipMotion", "-", at("b", 6)]]);
  expect(w.told()).toEqual(["+ b@6"]);
  await w.tx([["visibleShipDescriptions", "-", { shipId: "b" }]]);
  expect(w.told()).toEqual(["- b@6"]);
  await vi.advanceTimersByTimeAsync(5 * HOLD_MS);
  expect(w.told()).toEqual([]);
});

test("an area shows only ships that the server names, whichever comes first", async () => {
  const w = await withPass();
  await w.tx([["areaShipMotion", "+", at("far", 1)]]);
  expect(w.db.visibleShipMotion.shipId.find("far")).toBeNull();
  expect(w.told()).toEqual([]);
  await w.tx([known("far")]);
  expect(w.told()).toEqual(["+ far@1"]);
  await w.tx([["visibleShipDescriptions", "-", { shipId: "far" }]]);
  expect(w.told()).toEqual(["- far@1"]);
  await w.tx([known("soon")]);
  await w.tx([["areaShipMotion", "+", at("soon", 1)]]);
  expect(w.told()).toEqual(["+ soon@1"]);
});

test("new areas come first, then the old ones go; each pass is renewed at a moment of its own", async () => {
  const w = await withPass();
  // Over a border: another area comes, the first one is out of reach.
  await w.tx([
    ["ownAreaPasses", "-", pass("s/0/0")],
    ["ownAreaPasses", "+", pass("s/1/0")],
    ["ownAreaPasses", "+", pass("s/2/0")],
  ]);
  const [old, one, two] = w.areas();
  expect(w.areas()).toHaveLength(3);
  await one!.answer();
  expect(old!.open).toBe(true);
  await two!.answer();
  expect(old!.open).toBe(false);

  // Next period: the passes in use are good for longer, so nothing happens at once.
  await w.tx([
    ["ownAreaPasses", "-", pass("s/1/0")],
    ["ownAreaPasses", "+", pass("s/1/0", 2)],
  ]);
  expect(w.areas()).toEqual([one, two]);
  await vi.advanceTimersByTimeAsync(RENEW_SPREAD_MS);
  const renewed = w.areas()[2]!;
  expect(renewed.sql).toEqual([
    "SELECT * FROM area_ship_motion('s/1/0/2/ab')",
    "SELECT * FROM area_ship_exhaust('s/1/0/2/ab')",
    "SELECT * FROM area_missiles('s/1/0/2/ab')",
    "SELECT * FROM area_ordnance_impacts('s/1/0/2/ab')",
    "SELECT * FROM area_ship_shots('s/1/0/2/ab')",
    "SELECT * FROM area_shield_impacts('s/1/0/2/ab')",
    "SELECT * FROM area_ship_wounds('s/1/0/2/ab')",
  ]);
  expect(one!.open).toBe(true);
  await renewed.answer();
  expect(w.areas()).toEqual([two, renewed]);
  // A page that slept through a whole period does not wait again.
  for (const period of [3, 4])
    await w.tx([
      ["ownAreaPasses", "-", pass("s/1/0", period - 1)],
      ["ownAreaPasses", "+", pass("s/1/0", period)],
    ]);
  expect(w.areas()).toHaveLength(3);
  expect(w.areas()[2]!.sql[0]).toContain("s/1/0/4/ab");
});

test("leaving the ship ends every area at once, and passes that come back lose no ship", async () => {
  const w = await withPass();
  // Into a station: from now on the server brings everything itself.
  await w.tx([
    ["ownAreaPasses", "-", pass("s/0/0")],
    ["nearShipMotion", "+", at("b", 2)],
  ]);
  expect(w.areas()).toEqual([]);
  await w.tx([
    ["areaShipMotion", "-", at("b", 1)],
    ["areaShipExhaust", "-", jets("b", 3)],
  ]);
  expect(w.told()).toEqual(["= b@2", "-jets b@3"]);
  // Without passes a ship without a row is out of sight.
  await w.tx([["nearShipMotion", "+", at("c", 2)], known("c")]);
  await w.tx([["nearShipMotion", "-", at("c", 2)]]);
  expect(w.told()).toEqual(["+ c@2", "- c@2"]);
  // Back in space: the own rows stop before the area has answered.
  await w.tx([
    ["nearShipMotion", "-", at("b", 2)],
    ["ownAreaPasses", "+", pass("s/0/0")],
  ]);
  await vi.advanceTimersByTimeAsync(HOLD_MS + 500);
  expect(w.told()).toEqual([]);
  await w.areas()[0]!.answer([["areaShipMotion", "+", at("b", 9)]]);
  expect(w.told()).toEqual(["= b@9"]);
});

test("the end of a connection leaves no subscription, timer or listener behind", async () => {
  const w = await withPass();
  await w.tx([["ownAreaPasses", "+", pass("s/1/0")]]);
  const [answered, late] = w.areas();
  w.resources.dispose();
  expect(answered!.open).toBe(false);
  await late!.answer();
  expect(w.asked.filter(({ open }) => open)).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  for (const source of Object.values(w.raw)) expect(source.listeners()).toBe(0);
});

test("rapid crossings announce only the latest complete centre after the server interval", async () => {
  const w = await withPass();
  for (const x of [1, 2]) {
    await w.tx([
      ["ownAreaPasses", "-", pass(`s/${x - 1}/0`)],
      ["ownAreaPasses", "+", pass(`s/${x}/0`)],
    ]);
    await w.areas().at(-1)!.answer();
  }
  await vi.advanceTimersByTimeAsync(999);
  expect(w.ready).toEqual(["7@0/0"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(w.ready).toEqual(["7@0/0", "7@2/0"]);
});

test("the server is told when all areas have answered, and when one of them ended", async () => {
  const w = world(),
    row = (shipId: string) => ({ characterId: "me", shipId });
  await w.asked[0]!.answer();
  const five = (x: number) =>
      [-2, -1, 0, 1, 2].map((step) => pass(`s/${x + step}/0`)),
    add = (row: Row) => ["ownAreaPasses", "+", row] as [string, "+", Row],
    end = (row: Row) => ["ownAreaPasses", "-", row] as [string, "-", Row];
  await w.tx([
    ["ownWorldAdmission", "+", row("own")],
    ["nearShipMotion", "+", at("own", 1)],
    ...five(0).map(add),
  ]);
  const areas = w.areas();
  for (const area of areas.slice(1)) await area.answer();
  expect(w.ready).toEqual([]);
  await areas[0]!.answer();
  expect(w.ready.splice(0)).toEqual(["7@0/0"]);
  // The own ship goes on from its area, although nothing describes it.
  await w.tx([["areaShipMotion", "+", at("own", 2)]]);
  await w.tx([["nearShipMotion", "-", at("own", 1)]]);
  await w.tx([
    ["areaShipMotion", "-", at("own", 2)],
    ["areaShipMotion", "+", at("own", 3)],
  ]);
  expect(w.told()).toEqual(["+ own@1", "= own@2", "= own@3"]);

  // Over a border after the server interval: wait for the new area to answer.
  await vi.advanceTimersByTimeAsync(1_000);
  await w.tx([end(pass("s/-2/0")), add(pass("s/3/0"))]);
  expect(w.ready).toEqual([]);
  await w.areas().at(-1)!.answer();
  expect(w.ready.splice(0)).toEqual(["7@1/0"]);

  // An area that ends is taken back at once, and asked for again.
  await w.areas()[1]!.fail();
  expect(w.ready.splice(0)).toEqual(["0@0/0"]);
  await vi.advanceTimersByTimeAsync(6_000);
  expect(w.ready).toEqual([]);
  await w.areas().at(-1)!.answer();
  expect(w.ready.splice(0)).toEqual(["7@1/0"]);

  // After a jump, or when the server forgot it: told anew.
  await vi.advanceTimersByTimeAsync(1_000);
  await w.tx([
    ...five(1).map(end),
    ...five(1).map((p) => add({ ...pass(p.area as string, 1, 9n) })),
  ]);
  expect(w.ready.splice(0)).toEqual(["9@1/0"]);
  await vi.advanceTimersByTimeAsync(2_000);
  await w.tx([["nearShipMotion", "+", at("own", 4)]]);
  expect(w.ready.splice(0)).toEqual(["9@1/0"]);
  expect(w.told()).toEqual(["= own@4"]);
  // Also when that comes right after it was told.
  await w.tx([["nearShipMotion", "-", at("own", 4)]]);
  await w.tx([["nearShipMotion", "+", at("own", 5)]]);
  expect(w.ready).toEqual([]);
  await vi.advanceTimersByTimeAsync(6_000);
  expect(w.ready).toEqual(["9@1/0"]);
});

test("nobody can read a part by mistake", () => {
  const { db } = world();
  for (const part of ["nearShipMotion", "areaShipMotion"] as const)
    expect(() => db[part]).toThrow(/only a part/);
});

test("one crew update across handover, no late acknowledgement or retained body on room loss", async () => {
  const w = world(),
    c = w.connection as unknown as DbConnection;
  const sight = crewSight(c)!;
  sight.start(w.resources);
  const seen: string[] = [],
    crew = c.db.currentInteriorCrew;
  crew.onInsert(() => seen.push("+"));
  crew.onUpdate(() => seen.push("="));
  crew.onDelete(() => seen.push("-"));
  const body = { characterId: "a", localX: 1 },
    moved = { ...body, localX: 2 };
  await w.tx([["currentInteriorCrew", "+", body]]);
  await w.asked.at(-1)!.answer([["ownCrewPass", "+", { pass: "old" }]]);
  const late = w.asked.at(-1)!;
  await w.tx([
    ["ownCrewPass", "-", { pass: "old" }],
    ["ownCrewPass", "+", { pass: "next" }],
  ]);
  await late.answer();
  expect(late.open).toBe(false);
  expect(w.ready).not.toContain("all old");
  await w.asked.at(-1)!.answer([["roomCrew", "+", body]]);
  expect(w.ready.at(-1)).toBe("all next");
  await w.tx([["currentInteriorCrew", "-", body]]);
  await w.tx([
    ["roomCrew", "-", body],
    ["roomCrew", "+", moved],
  ]);
  expect(crew.characterId.find("a")).toEqual(moved);
  await w.tx([
    ["ownCrewPass", "-", { pass: "next" }],
    ["roomCrew", "-", moved],
  ]);
  expect(crew.count()).toBe(0n);
  expect(seen).toEqual(["+", "=", "-"]);
  w.resources.dispose();
  for (const key of ["ownCrewPass", "currentInteriorCrew", "roomCrew"])
    expect(w.raw[key]!.listeners()).toBe(0);
});

test("looks and effects of a shared room: never the own look, the own shield as the server told it alone", async () => {
  const w = world(),
    c = w.connection as unknown as DbConnection;
  crewSight(c)!.start(w.resources);
  await w.tx([["ownCharacters", "+", { id: "me" }]]);
  await w.asked.at(-1)!.answer([["ownCrewPass", "+", { pass: "p" }]]);
  expect(w.asked.at(-1)!.sql).toHaveLength(5);
  const shield = { id: "me|shield|1", targetId: "me", shieldLeft: 7 };
  await w.tx([["visibleActiveEffects", "+", shield]]);
  await w.asked.at(-1)!.answer([
    ["roomLooks", "+", { characterId: "me", seated: false }],
    ["roomLooks", "+", { characterId: "a", seated: false }],
    ["roomEffects", "+", { ...shield, shieldLeft: 0 }],
  ]);
  const looks = c.db.visibleCrewPresentation;
  expect([...looks.iter()]).toEqual([{ characterId: "a", seated: false }]);
  expect(c.db.visibleActiveEffects.id.find(shield.id)).toEqual(shield);
  await w.tx([
    ["roomLooks", "-", { characterId: "a", seated: false }],
    ["roomLooks", "+", { characterId: "a", seated: true }],
  ]);
  expect(looks.characterId.find("a")).toMatchObject({ seated: true });
  w.resources.dispose();
});

test("a scanner bearing requires both a live personal hit and current motion within sight", async () => {
  const w = world(),
    c = w.connection as unknown as DbConnection;
  const read = () => scannerBearings(c, "me", "s", "own");
  const hit = { sourceId: "own", shipId: "b", hostile: true };
  const pose = { ...at("b", 1, 400), systemId: "s", y: 0 };
  await w.tx([
    [
      "ownWorldAdmission",
      "+",
      { characterId: "me", shipId: "own", systemId: "s" },
    ],
    ["nearShipMotion", "+", { ...at("own", 1, 0), systemId: "s", y: 0 }],
    ["ownAreaPasses", "+", pass("s/0/0")],
    known("b"),
    ["areaShipMotion", "+", pose],
  ]);
  expect(read()).toEqual([]);
  const queries = w.asked.length;
  await w.tx([["ownScannerContacts", "+", hit]]);
  expect(read()).toEqual([
    { shipId: "b", x: 400, y: 0, distance: 400, hostile: true },
  ]);
  expect(scannerBearings(c, "other", "s", "own")).toEqual([]);
  await w.tx([["ownScannerContacts", "-", hit]]);
  expect(read()).toEqual([]);
  await w.tx([
    ["ownScannerContacts", "+", hit],
    ["areaShipMotion", "-", pose],
  ]);
  expect(w.db.visibleShipMotion.shipId.find("b")).toBeTruthy();
  expect(read()).toEqual([]);
  await w.tx([["areaShipMotion", "+", { ...pose, x: 401 }]]);
  expect(read()).toEqual([]);
  expect(w.asked).toHaveLength(queries);
});

const missile = (id: string, x: number, step = 1): Row => ({
  ...{ id, shipId: "", x, y: 0, updatedMicros: BigInt(step) },
});
const shot = (shipId: string, n: number): Row => ({
  ...{ key: `${shipId}/gun`, shipId, sequence: BigInt(n), component: "laser" },
  activatedMicros: BigInt(n),
});
const wound = (shipId: string): Row => ({ shipId, wounds: "hole" });

test("a fight comes with the areas: only what is within sight, and of ships that are in sight", async () => {
  const w = await withPass(),
    ids = (rows: { iter(): Iterable<object> }) =>
      [...rows.iter()].map((row) => {
        const { id, key, shipId } = row as Record<string, string>;
        return `${id ?? key ?? ""}:${shipId}`;
      }),
    { visibleMissiles, visibleOrdnanceImpacts, visibleShipWounds } = w.db;
  // All lists of one cell answer together, before the page says that it is ready.
  expect(w.areas()[0]!.sql).toHaveLength(7);
  await w.tx([
    ["ownWorldAdmission", "+", { characterId: "me", shipId: "own" }],
    ["areaShipMotion", "+", at("own", 2, 0)],
    ["ownShipOrdnance", "+", { id: "ours", shipId: "own" }],
    ["areaMissiles", "+", missile("ours", 5)],
    ["areaMissiles", "+", missile("theirs", 399)],
    ["areaMissiles", "+", missile("far", 401)],
    ["areaShipShots", "+", shot("b", 1)],
    ["areaShipShots", "+", shot("stranger", 1)],
    ["areaShipWounds", "+", wound("stranger")],
  ]);
  expect(ids(visibleMissiles)).toEqual(["ours:own", "theirs:"]);
  expect(ids(w.db.visibleShipMountTraces)).toEqual(["b/gun:b"]);
  expect(w.db.visibleShipBarrels.key.find("b/gun")).toEqual(shot("b", 1));
  expect(ids(visibleShipWounds)).toEqual([]);
  const { nearShipShots } = w.raw;
  expect(nearShipShots!.count()).toBe(0n);
  // It flies out of sight, and ours bursts. The mark of ours is there first, or comes after.
  await w.tx([
    ["areaMissiles", "-", missile("theirs", 399)],
    ["areaMissiles", "+", missile("theirs", 402, 2)],
    ["areaMissiles", "-", missile("ours", 5)],
    ["areaOrdnanceImpacts", "+", missile("ours", 9)],
    ["areaOrdnanceImpacts", "+", missile("drone", 9)],
    known("stranger"),
  ]);
  expect(ids(visibleMissiles)).toEqual([]);
  expect(ids(visibleOrdnanceImpacts)).toEqual(["ours:own", "drone:"]);
  expect(ids(visibleShipWounds)).toEqual([":stranger"]);
  await w.tx([["ownShipOrdnance", "+", { id: "drone", shipId: "own" }]]);
  expect(ids(visibleOrdnanceImpacts)).toEqual(["ours:own", "drone:own"]);
  await w.tx([
    ["visibleShipDescriptions", "-", { shipId: "stranger" }],
    ["visibleShipDescriptions", "-", { shipId: "b" }],
  ]);
  expect(ids(visibleShipWounds)).toEqual([]);
  expect(ids(w.db.visibleShipMountTraces)).toEqual([]);
});

test("a ship that waits for its new cell keeps its wounds", async () => {
  const w = await withPass(),
    gone: string[] = [];
  await w.tx([["areaShipWounds", "+", wound("b")]]);
  w.db.visibleShipWounds.onDelete((_, { shipId }) => gone.push(shipId));
  await w.tx([
    ["ownAreaPasses", "+", pass("s/1/0")],
    ["areaShipMotion", "-", at("b", 1)],
    ["areaShipWounds", "-", wound("b")],
  ]);
  await vi.advanceTimersByTimeAsync(150);
  await w.areas()[1]!.answer([
    ["areaShipMotion", "+", at("b", 9)],
    ["areaShipWounds", "+", wound("b")],
  ]);
  expect([gone, w.db.visibleShipWounds.count()]).toEqual([[], 1n]);
  await w.tx([["areaShipWounds", "-", wound("b")]]);
  expect(gone).toEqual(["b"]);
});
