import { expect, test } from "vitest";
import type { ChartedBody } from "@sidereal/content/star-chart";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { WILD_GATES } from "@sidereal/content/wild-gates";
import * as worldModule from "./index";
import { FIND_M } from "./hidden-places";
import type { TestSession } from "./module-test-harness";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { ownStarLanes, ownStarSystems } from "./star-chart";

const [HOME, FAR] = WILD_GATES,
  THIRD = "third-system";
type Systems = ReturnType<typeof ownStarSystems>;
type Lanes = ReturnType<typeof ownStarLanes>;

test("the chart holds what the character knows, and nothing says that there is more", () => {
  const ship = pilotedShip("star-chart", FED_WREN_PLAN_PIN),
    { db, pilot, characterId } = ship,
    other = ship.connectDevPlayer("star-chart-other"),
    otherId = ship.enterPlayer(other, "Other").characterId,
    nobody = ship.connectDevPlayer("star-chart-nobody"),
    views = worldModule as unknown as Record<string, (ctx: object) => unknown>,
    chart = (of: TestSession) => {
      const ctx = ship.harness.viewContext(of.auth);
      return {
        systems: views.ownStarSystems!(ctx) as Systems,
        lanes: views.ownStarLanes!(ctx) as Lanes,
      };
    },
    ids = (of: TestSession) => ({
      systems: chart(of).systems.map((s) => s.id),
      lanes: chart(of).lanes.map((l) => l.id),
    }),
    onlyHome = { systems: [HOME_SYSTEM], lanes: [] };
  ship.stepWorldTicks(24);
  expect(ids(pilot)).toEqual(onlyHome);

  // A second system with a pair of gates that nobody was told about, and a third one behind it.
  ship.operator((ctx) => {
    worldModule.operatorOpenStarSystem(ctx, {
      ...{ operationId: "open-second", key: ACUBENS.key, open: true },
    });
    worldModule.operatorSetWildGates(ctx, {
      ...{ operationId: "wild-gates", on: true },
    });
    ctx.db.worldSystem.insert({
      ...ctx.db.worldSystem.id.find(ACUBENS.id)!,
      ...{ id: THIRD, name: "Third" },
    });
    const gate = ctx.db.transitGateStructure.gateId.find(FAR.id)!;
    const { look: _, ...plain } = JSON.parse(gate.specJson) as Record<
      string,
      unknown
    >;
    // A gate without a picture is no secret: everybody who comes to its system sees it.
    ctx.db.transitGateStructure.insert({
      ...gate,
      ...{ gateId: "open-gate", specJson: JSON.stringify(plain) },
      ...{ destinationSystemId: THIRD, destinationGateId: "" },
    });
  });
  ship.stepWorldTicks(48);
  for (const who of [pilot, other]) {
    expect(ids(who)).toEqual(onlyHome);
    // Not in another column either.
    expect(JSON.stringify(chart(who))).not.toMatch(
      /acubens|alisio|third|wild-gate|open-gate/i,
    );
  }
  expect(ids(nobody)).toEqual({ systems: [], lanes: [] });

  // One of them finds the gate: that lane and its two systems, and not what lies behind.
  ship.move({ x: HOME.x + FIND_M - 1000, y: HOME.y, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(48);
  const found = chart(pilot);
  expect(found.lanes).toHaveLength(1);
  expect(found.lanes[0]).toMatchObject({
    ...{ fromSystemId: HOME_SYSTEM, toSystemId: ACUBENS.id, open: true },
    ...{ fromGateId: HOME.id, look: "wild" },
  });
  expect(found.lanes[0]!.seconds).toBeGreaterThan(5);
  expect(found.systems).toMatchObject([
    { id: HOME_SYSTEM, visited: true, law: "watch" },
    { id: ACUBENS.id, visited: false, law: "wild", bodiesJson: "[]" },
  ]);
  expect(found.systems).toHaveLength(2);
  expect(JSON.stringify(found)).not.toMatch(/alisio-|third|open-gate|gregale/i);
  expect(ids(other)).toEqual(onlyHome);
  expect(ids(nobody)).toEqual({ systems: [], lanes: [] });

  // Told of one end only, the ID of the other one stays at home.
  ship.operator((ctx) => {
    for (const row of [...ctx.db.stationFound.iter()])
      if (row.stationId.startsWith(FAR.id))
        ctx.db.stationFound.key.delete(row.key);
  });
  expect(chart(pilot).lanes).toMatchObject([
    { id: HOME.id, fromGateId: HOME.id, toGateId: "" },
  ]);
  expect(JSON.stringify(chart(pilot))).not.toContain(FAR.id);

  // Who has been there knows its planets, and the open gate that stands there.
  ship.operator((ctx) =>
    ctx.db.systemVisit.insert({
      ...{ key: JSON.stringify([characterId, ACUBENS.id]), characterId },
      ...{ systemId: ACUBENS.id, firstMicros: 1n },
    }),
  );
  const been = chart(pilot),
    second = been.systems.find((s) => s.id === ACUBENS.id)!;
  expect(second.visited).toBe(true);
  expect(
    (JSON.parse(second.bodiesJson) as ChartedBody[]).map((b) => b.name),
  ).toEqual(expect.arrayContaining(["Acubens", "Alisio"]));
  expect(been.systems.map((s) => s.id)).toContain(THIRD);
  expect(been.systems.find((s) => s.id === THIRD)!.bodiesJson).toBe("[]");
  expect(been.lanes.map((l) => l.id)).toEqual(
    expect.arrayContaining(["open-gate"]),
  );
  expect(ids(other)).toEqual(onlyHome);

  // What was known of a gate ends with the gate.
  ship.operator((ctx) => {
    for (const id of [HOME.id, FAR.id, "open-gate"])
      ctx.db.transitGateStructure.gateId.delete(id);
  });
  expect(ids(pilot)).toEqual({
    systems: expect.arrayContaining([HOME_SYSTEM, ACUBENS.id]) as string[],
    lanes: [],
  });
  expect(ids(pilot).systems).toHaveLength(2);

  // Written once for each system, and never again.
  const visits = () => [...db.systemVisit.iter()];
  const before = visits();
  expect(before.filter((v) => v.characterId === otherId)).toHaveLength(1);
  ship.stepWorldTicks(60);
  expect(visits()).toEqual(before);

  // Somebody from before this was kept: their own map says where they flew.
  ship.operator((ctx) => {
    for (const row of [...ctx.db.systemVisit.by_character.filter(characterId)])
      ctx.db.systemVisit.key.delete(row.key);
    const [chunk] = [
      ...ctx.db.explorationChunk.by_character.filter(characterId),
    ];
    ctx.db.explorationChunk.insert({
      ...chunk!,
      ...{ key: "old-flight", systemId: ACUBENS.id },
    });
  });
  ship.stepWorldTicks(48);
  expect(
    visits()
      .filter((v) => v.characterId === characterId)
      .map((v) => v.systemId)
      .sort(),
  ).toEqual([HOME_SYSTEM, ACUBENS.id].sort());
}, 300_000);
