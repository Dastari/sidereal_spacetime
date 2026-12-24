/** Changing the world from developer mode (#876), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import * as worldModule from "./index";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type {
  DeveloperChange,
  DeveloperDone,
  DeveloperPlan,
} from "@sidereal/sim/developer-change";
import { leftCharacterSafety } from "./developer-safety";
import { shipMotionOf } from "./ship-motion";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
const DESIGN = `${KEYSTONE_PLAN.id}@${KEYSTONE_PLAN.revision}`;
type Who = { session: TestSession; characterId: string; shipId: string };
let world: WorldTestContext, admin: Who, player: Who, systemId: string;
let operations = 0;
const db = () => world.harness.db as any;
const tables = () =>
  Object.keys((worldModule.default as any).schemaType.tables) as string[];
const text = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    typeof x === "bigint"
      ? `${x}n`
      : typeof x === "number" && Number.isNaN(x)
        ? "NaN"
        : x,
  );
/** Every row of the database, without the receipts of this tool. */
const everything = () =>
  Object.fromEntries(
    tables()
      .filter((n) => !/^(shipOperatorOperation|shipWipeArchive)$/.test(n))
      .map((n) => [n, [...db()[n].iter()].map(text).sort()]),
  );
const run = (session: TestSession, call: (ctx: any) => void) =>
  world.harness.withReducerTx(session.auth, call);
const asked = (who: Who) => world.harness.procedureContext(who.session.auth);
const grant = (who: Who, capability: string, revoked = false) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDeveloperGrant(ctx, {
      operationId: "grant-" + String(++operations).padStart(4, "0"),
      principal: who.session.identity.toHexString(),
      ...{ capability, expiresMicros: FOREVER, revoked },
    }),
  );
const plan = (change: DeveloperChange, who = admin) =>
  readDeveloperAnswer(
    worldModule.developerPlan(asked(who), {
      changeJson: JSON.stringify(change),
    }),
  ) as DeveloperPlan;
const history = (who = admin) =>
  readDeveloperAnswer(
    worldModule.developerHistory(asked(who), {}),
  ) as DeveloperDone[];
const change = (
  what: DeveloperChange,
  basis = plan(what).basis,
  who = admin,
  operationId = "change-" + String(++operations).padStart(4, "0"),
) => {
  world.advanceMicros(1000n);
  run(who.session, (ctx) =>
    worldModule.developerChange(ctx, {
      ...{ operationId, basis, changeJson: JSON.stringify(what) },
    }),
  );
  return operationId;
};
/** Does it, after a look at what it would do. */
const does = (what: DeveloperChange) => {
  const planned = plan(what);
  expect(planned.blocked).toBeUndefined();
  change(what, planned.basis);
  return { ...planned, ...history()[0]! };
};
const undo = (operationId: string) => does({ do: "undo", operationId });
const refused = (what: DeveloperChange) => {
  const { blocked } = plan(what);
  expect(() => change(what, "")).toThrow(blocked);
  return blocked;
};
const at = (x: number, y: number, heading = 0) => ({
  ...{ systemId, x, y, heading },
});
/** How many rows name a ship, by table. Work that waits for the next step does not count. */
const rowsOf = (id: string) =>
  Object.fromEntries(
    Object.entries(everything())
      .map(([n, rows]) => [n, rows.filter((r) => r.includes(id)).length])
      .filter(
        ([n, count]) =>
          count &&
          !/lifecycle|dirty|shipRest|characterSight|characterCargoReach|scannerSight|spaceContacts/i.test(
            String(n),
          ),
      ),
  );
const makeShip = (name = "Target", x = 3000, design = "fed.s.wren") =>
  does({ do: "make", kind: "ship", design, name, to: at(x, 0, 1) });
const makeStation = (x = 9000) =>
  does({
    ...{ do: "make", kind: "station", design: DESIGN, name: "Test post" },
    to: at(x, 0),
  });
const stand = (who: Who) =>
  run(who.session, (ctx) => {
    const helm = ctx.db.station.shipId.find(who.shipId);
    if (helm?.occupantId === who.characterId)
      ctx.db.station.id.update({ ...helm, occupantId: undefined });
    ctx.db.constructionPilotSeat.characterId.delete(who.characterId);
  });

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  const join = (name: string): Who => {
    const session = world.connectDevPlayer(name);
    return { session, ...world.enterPlayer(session, name) };
  };
  admin = join("Admin");
  player = join("Player");
  systemId = db().shipWorldMotion.shipId.find(admin.shipId).systemId;
  grant(admin, "developer.inspect");
  grant(admin, "developer.edit");
  stand(admin);
  stand(player);
}, 60_000);

describe("rights and receipts", () => {
  const remove: DeveloperChange = { do: "remove", kind: "ship", id: "x" };
  test("only the right to change the world changes it", () => {
    const calls = (who: Who) => [
      () => plan(remove, who),
      () => change(remove, "", who),
      () => history(who),
      () => readDeveloperAnswer(worldModule.developerDesigns(asked(who), {})),
    ];
    for (const call of calls(player))
      expect(call).toThrow("Developer access required");
    // Somebody who may only look is refused as well.
    grant(player, "developer.inspect");
    for (const call of calls(player))
      expect(call).toThrow("Developer access required");
    grant(admin, "developer.edit", true);
    for (const call of calls(admin))
      expect(call).toThrow("Developer access required");
  });
  test("a trial run says what would happen and leaves nothing behind", () => {
    const { id } = makeShip();
    const before = everything(),
      kept = [...db().shipWipeArchive.iter()].length;
    for (const what of [
      { do: "remove", kind: "ship", id },
      { do: "design", kind: "ship", id, design: "cw.s.patrol" },
      {
        ...{ do: "design", kind: "ship", id: player.shipId },
        design: "rj.m.marauder",
      },
      { do: "move", kind: "ship", id, to: at(4000, 0) },
      {
        ...{ do: "make", kind: "station", design: DESIGN, name: "Post" },
        to: at(9000, 0),
      },
    ] as DeveloperChange[]) {
      plan(what);
      expect(everything()).toEqual(before);
    }
    expect([...db().shipWipeArchive.iter()]).toHaveLength(kept);
    expect(history()).toHaveLength(1);
  });
  test("the same call twice does it once, and an ID serves one change", () => {
    const what: DeveloperChange = {
        ...{ do: "make", kind: "ship", design: "fed.s.wren", name: "Once" },
        to: at(3000, 0),
      },
      id = change(what);
    const ships = [...db().ship.iter()].length;
    change(what, "", admin, id);
    expect([...db().ship.iter()]).toHaveLength(ships);
    expect(() =>
      change({ do: "remove", kind: "ship", id: "x" }, "", admin, id),
    ).toThrow("another change");
  });
  test("what changed after the look has to be looked at again", () => {
    const { id } = makeShip(),
      what: DeveloperChange = {
        do: "name",
        kind: "ship",
        id: id!,
        name: "Two",
      },
      { basis } = plan(what);
    change({ do: "name", kind: "ship", id: id!, name: "One" });
    expect(() => change(what, basis)).toThrow("Something has changed");
    expect(db().ship.id.find(id).name).toBe("One");
  });
});

describe("ships", () => {
  test("a new ship belongs to nobody, can be moved, and goes with undo", () => {
    const before = everything(),
      made = makeShip(),
      id = made.id!;
    expect(db().gameShipAccess.shipId.find(id)).toBeFalsy();
    expect(shipMotionOf<any>(db(), id)).toMatchObject({ x: 3000, heading: 1 });
    const moved = does({ do: "move", kind: "ship", id, to: at(3100, 0, 1) });
    expect(moved.lines).toEqual(["Target moves 100 m"]);
    expect(moved.warnings).toEqual([]);
    undo(moved.operationId);
    expect(shipMotionOf<any>(db(), id)).toMatchObject({ x: 3000 });
    undo(made.operationId);
    const after = everything();
    for (const name of tables())
      // The history of objects and the numbers of a system only ever grow.
      if (!/lifecycle|worldSystem|spaceContacts/i.test(name))
        expect(after[name], name).toEqual(before[name]);
    expect(history().map(({ undone }) => undone)).toEqual([
      ...[false, false, true, true],
    ]);
  });
  test("nothing is put on top of something else", () => {
    makeShip();
    expect(
      refused({
        ...{ do: "make", kind: "ship", design: "fed.s.wren", name: "Second" },
        to: at(3005, 0),
      }),
    ).toMatch(/^Target is in the way\. \d+ m more room is needed$/);
    makeStation();
    expect(
      refused({ do: "move", kind: "ship", id: admin.shipId, to: at(9000, 0) }),
    ).toMatch(/^Test post is in the way\. \d+ m more/);
  });
  test("a removed ship comes back exactly as it was", () => {
    const { id } = makeShip(),
      own = () =>
        Object.fromEntries(
          Object.entries(everything())
            .map(([n, rows]) => [n, rows.filter((r) => r.includes(id!))])
            .filter(
              ([n, rows]) => rows!.length && !/lifecycle/i.test(n as string),
            ),
        );
    const before = own();
    expect(Object.keys(before).length).toBeGreaterThan(8);
    const gone = does({ do: "remove", kind: "ship", id: id! });
    expect(gone.lines[0]).toMatch("Undo brings it back");
    expect(own()).toEqual({});
    const back = undo(gone.operationId);
    // Its motion is written anew, at the same place.
    const still = ({ shipWorldMotion, shipMotion, ...rest }: any) => rest;
    expect(still(own())).toEqual(still(before));
    expect(shipMotionOf<any>(db(), id!)).toMatchObject({ x: 3000, heading: 1 });
    // Undo of the undo: gone again.
    undo(back.operationId);
    expect(own()).toEqual({});
  });
  test("a player's ship is never taken away, and a busy one is left alone", () => {
    expect(refused({ do: "remove", kind: "ship", id: player.shipId })).toMatch(
      "belongs to Player",
    );
    expect(
      refused({
        ...{ do: "design", kind: "ship", id: player.shipId },
        design: "rj.m.marauder",
      }),
    ).toMatch("Player is playing");
  });
  test("a ship of nobody changes its design and gets the old one back", () => {
    const id = makeShip().id!,
      sha = () => db().constructionInstance.id.find(id).blueprintSha256,
      revision = () => db().constructionInstance.id.find(id).revision,
      old = sha();
    const swapped = does({
      ...{ do: "design", kind: "ship", id },
      design: "cw.s.patrol",
    });
    expect(sha()).not.toBe(old);
    expect(revision()).toBe(2n);
    expect(db().ship.id.find(id).name).toBe("Target");
    undo(swapped.operationId);
    expect(sha()).toBe(old);
    // Two designs of one name are told apart.
    expect(
      plan({ do: "design", kind: "ship", id, design: "fed.s.wren-plan" })
        .lines[0],
    ).toMatch("from Wren (fed.s.wren) to Wren (fed.s.wren-plan)");
    // A number is never used for two layouts.
    expect(revision()).toBe(3n);
    expect(
      db().constructionFlightBinding.shipId.find(id).instanceRevision,
    ).toBe(3n);
  });
  test("the own ship changes its design with the character aboard, and back", () => {
    world.stepWorldTicks(20);
    const { shipId, characterId } = admin,
      items = () =>
        [...db().inventoryItem.iter()]
          .map((i: any) => `${i.id} ${i.containerId} ${i.quantity}`)
          .sort(),
      before = items(),
      parts = rowsOf(shipId),
      person = db().character.id.find(characterId);
    const what: DeveloperChange = {
      ...{ do: "design", kind: "ship", id: shipId },
      design: "rj.m.marauder",
    };
    const swapped = does(what);
    expect(db().ship.id.find(shipId)).toBeTruthy();
    expect(db().character.id.find(characterId).shipId).toBe(shipId);
    const back = undo(swapped.operationId);
    expect(items()).toEqual(before);
    expect(db().character.id.find(characterId)).toMatchObject({
      ...{ shipId, localX: person.localX, localY: person.localY },
    });
    expect(db().gameShipAccess.shipId.find(shipId).instanceRevision).toBe(3n);
    // Nothing is left over from the other design, and nothing is missing.
    expect(rowsOf(shipId)).toEqual(parts);
    // The world goes on with it: its flight and systems are worked out anew.
    world.stepWorldTicks(40);
    expect(db().constructionFlightDirty.shipId.find(shipId)).toBeFalsy();
    expect(db().shipSystemsDirty.shipId.find(shipId)).toBeFalsy();
    expect(db().constructionFlightBinding.shipId.find(shipId).lifecycle).toBe(
      "active",
    );
    expect(db().shipSystemsState.shipId.find(shipId).instanceRevision).toBe(3n);
    undo(back.operationId);
    expect(db().constructionInstance.id.find(shipId).revision).toBe(4n);
  });
  test("a character that a change takes along is still protected, one that walked is not", () => {
    const { shipId, characterId } = admin,
      safety = () => {
        let result: ReturnType<typeof leftCharacterSafety>;
        run(admin.session, (ctx) => {
          result = leftCharacterSafety(ctx, characterId);
        });
        return result;
      },
      place = () => {
        const { localX, localY } = db().character.id.find(characterId);
        return [localX, localY];
      },
      swap = () =>
        does({
          ...{ do: "design", kind: "ship", id: shipId },
          design: "rj.m.marauder",
        });
    run(admin.session, (ctx) => worldModule.enterDeveloper(ctx, {}));
    world.advanceMicros(40_000_000n);
    const before = place(),
      swapped = swap();
    expect(place()).not.toEqual(before);
    expect(safety()).toEqual({ safe: true });
    undo(swapped.operationId);
    expect(place()).toEqual(before);
    expect(safety()).toEqual({ safe: true });
    run(admin.session, (ctx) => {
      const actor = ctx.db.character.id.find(characterId);
      ctx.db.character.id.update({ ...actor, localX: actor.localX + 1 });
    });
    swap();
    expect(safety()).toMatchObject({ safe: false, why: "moved" });
  });
  test("a copy has the design and not the owner", () => {
    const { id } = does({
      ...{ do: "copy", kind: "ship", id: player.shipId, name: "Twin" },
      to: at(5000, 0),
    });
    const sha = (s: string) =>
      db().constructionInstance.id.find(s).blueprintSha256;
    expect(sha(id!)).toBe(sha(player.shipId));
    expect(db().gameShipAccess.shipId.find(id)).toBeFalsy();
  });
});

describe("stations and people", () => {
  test("a station starts unseen, is shown, moved, copied and removed", () => {
    const { id } = makeStation(),
      host = () => db().stationPlanHost.stationId.find(id);
    expect(host()).toMatchObject({ name: "Test post", stage: "testers" });
    const moved = does({
      ...{ do: "move", kind: "station", id: id! },
      to: at(9000, 500, 1),
    });
    expect(host()).toMatchObject({ y: 500, heading: 1 });
    undo(moved.operationId);
    expect(host()).toMatchObject({ y: 0, heading: 0 });
    expect(
      does({ do: "stage", id: id!, stage: "public" }).warnings,
    ).not.toEqual([]);
    expect(refused({ do: "remove", kind: "station", id: id! })).toMatch(
      "Switch it off first",
    );
    const off = does({ do: "stage", id: id!, stage: "off" });
    const gone = does({ do: "remove", kind: "station", id: id! });
    expect(host()).toBeFalsy();
    undo(gone.operationId);
    expect(host()).toMatchObject({ stage: "off", name: "Test post" });
    undo(off.operationId);
    expect(host().stage).toBe("public");
    const copy = does({
      ...{ do: "copy", kind: "station", id: id!, name: "Second post" },
      to: at(9000, 5000),
    });
    expect(db().stationPlanHost.stationId.find(copy.id)).toMatchObject({
      ...{ planId: KEYSTONE_PLAN.id, stage: "testers" },
    });
    expect(
      refused({
        ...{ do: "copy", kind: "station", id: id!, name: "Third post" },
        to: at(9050, 5000),
      }),
    ).toMatch("is in the way");
  });
  test("a person goes to a station and back to where they stood", () => {
    const { id } = makeStation();
    does({ do: "stage", id: id!, stage: "public" });
    const before = db().character.id.find(player.characterId),
      room = KEYSTONE_PLAN.rooms[0]!,
      wing = KEYSTONE_PLAN.wings.find((w) => w.id === room.wing)!;
    const turn = (wing.angleDeg * Math.PI) / 180,
      mx = (room.rect[0] + room.rect[2]) / 2,
      my = (room.rect[1] + room.rect[3]) / 2;
    const moved = does({
      ...{ do: "stand", id: player.characterId },
      to: {
        ...{ vesselId: id!, deck: room.deck },
        x: wing.origin[0] + Math.cos(turn) * mx - Math.sin(turn) * my,
        y: wing.origin[1] + Math.sin(turn) * mx + Math.cos(turn) * my,
      },
    });
    expect(moved.warnings).toEqual([
      "Player is playing now and will notice it",
    ]);
    expect(db().character.id.find(player.characterId).shipId).toBe(id);
    expect(refused({ do: "stage", id: id!, stage: "off" })).toMatch("Player");
    expect(
      refused({ do: "move", kind: "station", id: id!, to: at(9000, 900) }),
    ).toMatch("Player");
    undo(moved.operationId);
    const after = db().character.id.find(player.characterId);
    expect(after.shipId).toBe(player.shipId);
    expect(
      Math.hypot(after.localX - before.localX, after.localY - before.localY),
    ).toBeLessThan(1);
  });
  test("nobody is put into a wall or on somebody else's ship", () => {
    expect(
      refused({
        ...{ do: "stand", id: player.characterId },
        to: { vesselId: player.shipId, deck: 0, x: 900, y: 900 },
      }),
    ).toBe("There is no free floor at that spot");
    expect(
      refused({
        ...{ do: "stand", id: player.characterId },
        to: { vesselId: admin.shipId, deck: 0, x: 0, y: 0 },
      }),
    ).toMatch("their own ship");
  });
});
