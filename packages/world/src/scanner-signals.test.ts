import { expect, test } from "vitest";
import type { Signature } from "@sidereal/sim/sensor-signature";
import { refreshSignals, signalsFor } from "./scanner-signals";
import { placedShips } from "./ship-place";

const table = (key: string, rows: any[] = []) => ({
  rows,
  iter: () => [...rows],
  count: () => BigInt(rows.length),
  insert: (row: any) => rows.push(row),
  [key]: {
    find: (id: unknown) => rows.find((r) => r[key] === id),
    update: (row: any) =>
      rows.splice(
        rows.findIndex((r) => r[key] === row[key]),
        1,
        row,
      ),
  },
  by_system: { filter: (id: string) => rows.filter((r) => r.systemId === id) },
});
function world() {
  const ship = (shipId: string, x: number) => ({ shipId, systemId: "a", x });
  const db: any = {
    shipWorldMotion: table("shipId", [ship("me", 0), ship("far", 3_000)]),
    spaceContacts: table("observerId", [{ observerId: "me", systemId: "a" }]),
    shipRest: table("shipId", [
      { shipId: "me", power: true, flight: true },
      { shipId: "far", power: true, flight: true },
    ]),
    shipWeaponCycle: table("key"),
    shipRunningDark: table("shipId"),
    systemBody: table("id"),
    viewMark: table("id"),
  };
  let now = 1_000_000n;
  const second = (moved: string[] = []) => {
    now += 1_000_000n;
    const mark = db.viewMark.id.find("signals/a")?.mark;
    refreshSignals(
      { db, timestamp: { microsSinceUnixEpoch: now } } as any,
      new Set(moved),
    );
    return db.viewMark.id.find("signals/a")?.mark !== mark;
  };
  /** As the context that `auth.gameView` makes. */
  const view = {
    db: Object.create(db, placedShips(db)),
    sender: undefined,
  } as any;
  return { db, second, now: () => now, look: () => signalsFor(view, "a") };
}

test("everybody looks at one picture, and each target is measured once in it", () => {
  const w = world();
  expect(w.second(["a"])).toBe(true);
  let measured = 0;
  const measure = () => ++measured as unknown as Signature;
  const picture = w.look();
  picture.signatureOf("far", false, measure);
  w.db.shipWorldMotion.rows[1] = { shipId: "far", systemId: "a", x: 9_000 };
  expect(w.look()).toBe(picture);
  w.look().signatureOf("far", false, measure);
  expect(measured).toBe(1);

  w.second(["a"]);
  expect(w.look().ships.find((s) => s.shipId === "far")!.x).toBe(9_000);
  w.look().signatureOf("far", false, measure);
  expect(measured).toBe(2);
});

test("a system is looked at again while something in it changes, and not at rest", () => {
  const w = world();
  expect(w.second()).toBe(false);
  // Nobody looks out in the other system.
  expect(w.second(["b"])).toBe(false);

  w.db.shipRest.rows[1].power = false;
  expect(w.second()).toBe(true);
  w.db.shipRest.rows[1].power = true;
  expect(w.second()).toBe(false);

  w.db.shipWeaponCycle.insert({ key: "far|gun", shipId: "far", heatJ: 5 });
  expect(w.second()).toBe(true);
  w.db.shipWeaponCycle.rows[0].heatJ = 0;
  expect(w.second()).toBe(false);

  const sinceMicros = w.now();
  w.db.shipRunningDark.insert({
    ...{ shipId: "far", dark: false, sinceMicros, heat: 1 },
  });
  expect(w.second()).toBe(true);
});
