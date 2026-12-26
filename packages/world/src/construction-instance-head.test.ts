import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { constructionCollision } from "./construction-doors";
import { createWorldTestContext } from "./module-test-harness";
import { show } from "./view-scenario-test-support";

/** The context of a view that notes who reads the long rows and how often each row is asked for. */
function watched(ctx: any) {
  const plans: string[] = [],
    asked = new Map<string, number>();
  const real = ctx.db.constructionInstance,
    noted =
      (table: string, find: (key: unknown) => unknown) => (key: unknown) => {
        const name = `${table} ${String(key)}`;
        asked.set(name, (asked.get(name) ?? 0) + 1);
        return find(key);
      };
  const db = Object.create(ctx.db, {
    constructionInstance: {
      value: {
        ...real,
        id: { find: (id: string) => (plans.push(id), real.id.find(id)) },
        by_owner: {
          filter: (o: unknown) => (plans.push("all"), real.by_owner.filter(o)),
        },
      },
    },
    ...Object.fromEntries(
      ["worldAdmission", "constructionLocation", "stationVisit"].map((name) => [
        name,
        {
          value: {
            ...ctx.db[name],
            characterId: {
              find: noted(name, ctx.db[name].characterId.find),
            },
          },
        },
      ]),
    ),
  });
  return { ctx: { ...ctx, db }, plans, asked };
}

/** These run for every pilot at every step of a flight. */
const EVERY_STEP = [
  "visibleShipMotion",
  "visibleShipExhaust",
  "ownAuthoredFlightActuators",
  "ownActuatorOutputs",
  "ownShips",
];

test("views learn whose ship it is without its plan, and ask nothing twice", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const pilot = w.connectDevPlayer("head-pilot"),
    { shipId } = w.enterPlayer(pilot, "Pilot");
  w.harness.withReducerTx(w.operatorAuth, (ctx) =>
    ctx.db.constructionInstanceHead.id.delete(shipId),
  );
  // An upgrade adds the table empty; the first step fills it.
  w.stepWorldTicks(1);
  const {
    documentJson: _,
    idMapJson: __,
    ...rest
  } = db.constructionInstance.id.find(shipId);
  expect(db.constructionInstanceHead.id.find(shipId)).toEqual(rest);

  for (const name of EVERY_STEP) {
    const { ctx, plans, asked } = watched(w.harness.viewContext(pilot.auth));
    expect(show(name, ctx)).not.toMatch(/^threw/);
    expect(plans, name).toEqual([]);
    expect(Math.max(0, ...asked.values()), name).toBeLessThanOrEqual(1);
  }

  // A run remembers nothing for the next one.
  expect(
    show("visibleShipMotion", w.harness.viewContext(pilot.auth)),
  ).toContain(shipId);
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const character = [...ctx.db.character.by_owner.filter(pilot.identity)][0]!;
    ctx.db.worldAdmission.characterId.delete(character.id);
  });
  expect(show("visibleShipMotion", w.harness.viewContext(pilot.auth))).toBe(
    "[]",
  );
});

test("what is solid on a deck is worked out again only when something on it changed", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const { shipId } = w.enterPlayer(w.connectDevPlayer("deck-walker"), "Walker"),
    deckId = [...db.constructionDeck.iter()].find(
      (d: { instanceId: string }) => d.instanceId === shipId,
    ).id,
    solid = () =>
      constructionCollision(
        { db },
        db.constructionInstance.id.find(shipId),
        deckId,
      );
  const before = solid();
  expect(solid()).toBe(before);
  const crate = {
    ...{
      id: "crate",
      shipId,
      deckId,
      sizeClass: "cargo-crate-large",
      label: "",
    },
    ...{ x: 0, y: 0, baseZM: 0, quarterTurns: 0 },
    ...{ revision: 1n, updatedMicros: 0n },
  };
  db.shipCargoContainer.insert(crate);
  const full = solid();
  expect(full.obstacles.length).toBeGreaterThan(before.obstacles.length);
  db.shipCargoContainer.id.update({ ...crate, x: 1 });
  expect(solid()).not.toEqual(full);
  db.shipCargoContainer.id.delete("crate");
  expect(solid()).toEqual(before);
});

test("every write of a ship's plan goes through construction-instance-head.ts", () => {
  const here = new URL("./", import.meta.url);
  const direct = readdirSync(here).filter(
    (f) =>
      f.endsWith(".ts") &&
      !/test/.test(f) &&
      f !== "construction-instance-head.ts" &&
      /db\s*\.constructionInstance\s*\.(insert|delete|clear|id\s*\.(update|delete))\b/.test(
        readFileSync(new URL(f, here), "utf8"),
      ),
  );
  expect(direct, "use saveInstance or insertInstance").toEqual([]);
});
