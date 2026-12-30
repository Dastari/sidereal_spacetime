import { newestPlan } from "./ships-newest";
import { publishedDesignAboard } from "./developer-draft-vessel";
import { patrolMinutes, STATION_JOBS } from "@sidereal/content/station-jobs";
/** Changing the world from developer mode (#876), against the real module. */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import { stationDeckId, wingToStation } from "@sidereal/sim/station-structure";
import * as worldModule from "./index";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { newSystemMap } from "@sidereal/content/system-map";
import { PUMP_ID } from "@sidereal/content/service-depots";
import { stationCameras } from "@sidereal/content/station-cameras";
import { stationServicesOf } from "@sidereal/content/station-services";
import { parseStationPlanBlueprint } from "@sidereal/sim/station-draft";
import { stationPosts } from "@sidereal/sim/station-posts";
import { stationStructureFor } from "./station-plans";
import { changeSight } from "./station-sight-changes";
import { stationPower } from "./station-power";
import { SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { updateShipWorldPose } from "./eva-docking";
import { issueSocketStock } from "./ship-cargo-operator";
import { placeCargoContainer } from "./cargo-containers";
import { prefabOrigin, readShipPrefab } from "@sidereal/content/ship-prefab";
import { vesselPieces } from "@sidereal/sim/vessel-edit";
import type {
  DeveloperChange,
  DeveloperDone,
  DeveloperPlan,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import {
  CHIT_LIMIT,
  chitsOf,
  CREDITS,
  type Currency,
} from "@sidereal/content/currencies";
import type { EconomyAnswer } from "@sidereal/sim/economy-edit";
import { setUpShelves } from "./station-economy";
import { moneyOf } from "./wallet";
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
          !/lifecycle|dirty|shipRest|characterSight|deckAutoDoors|characterCargoReach|scannerSight|spaceContacts|shipVicinity|viewMark/i.test(
            String(n),
          ),
      ),
  );
const makeShip = (name = "Target", x = 3000, design = "fed.s.wren-plan") =>
  does({ do: "make", kind: "ship", design, name, to: at(x, 0, 1) });
const makeStation = (x = 9000) =>
  does({
    ...{ do: "make", kind: "station", design: DESIGN, name: "Test post" },
    to: at(x, 0),
  });
/** The middle of the first room of the station. */
const STATION_FLOOR = (() => {
  const room = KEYSTONE_PLAN.rooms[0]!,
    wing = KEYSTONE_PLAN.wings.find((w) => w.id === room.wing)!,
    turn = (wing.angleDeg * Math.PI) / 180,
    mx = (room.rect[0] + room.rect[2]) / 2,
    my = (room.rect[1] + room.rect[3]) / 2;
  return {
    deck: room.deck,
    x: wing.origin[0] + Math.cos(turn) * mx - Math.sin(turn) * my,
    y: wing.origin[1] + Math.sin(turn) * mx + Math.cos(turn) * my,
  };
})();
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
      { do: "design", kind: "ship", id, design: "cw.s.patrol-plan" },
      {
        ...{ do: "design", kind: "ship", id: player.shipId },
        design: "rj.m.marauder-plan",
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
        ...{
          do: "make",
          kind: "ship",
          design: "fed.s.wren-plan",
          name: "Once",
        },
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
    // The record of an ended long flight stays; only a running one is in the way.
    const flight = {
      ...{ shipId: id, systemId, characterId: "", connectionId: "" },
      ...{ initialHeading: 0, goalX: undefined, goalY: undefined },
      ...{ speed: 0, holdTicks: 0, reason: "", ending: "" },
    };
    db().shipTransit.insert(flight);
    const to = at(3100, 0, 1);
    expect(refused({ do: "move", kind: "ship", id, to })).toMatch("travelling");
    db().shipTransit.shipId.update({ ...flight, reason: "Arrived" });
    const moved = does({ do: "move", kind: "ship", id, to });
    expect(moved.lines).toEqual(["Target moves 100 m"]);
    db().shipTransit.shipId.delete(id);
    expect(moved.warnings).toEqual([]);
    undo(moved.operationId);
    expect(shipMotionOf<any>(db(), id)).toMatchObject({ x: 3000 });
    undo(made.operationId);
    const after = everything();
    for (const name of tables())
      // The history of objects and the numbers of a system only ever grow.
      if (
        !/lifecycle|worldSystem|spaceContacts|shipVicinity|viewMark/i.test(name)
      )
        expect(after[name], name).toEqual(before[name]);
    expect(history().map(({ undone }) => undone)).toEqual([
      ...[false, false, true, true],
    ]);
  });
  test("a ship goes to another star system with everybody aboard, and back with undo", () => {
    const admission = (who: Who) =>
        db().worldAdmission.characterId.find(who.characterId),
      home = db().worldSystem.id.find(systemId),
      far = { ...home, id: "test-far" },
      go = { do: "move", kind: "ship", id: player.shipId } as const,
      to = { ...at(500, 40, 1), systemId: far.id },
      before = shipMotionOf<any>(db(), player.shipId);
    expect(refused({ ...go, to })).toBe("There is no such star system");
    db().worldSystem.insert(far);
    db().systemMapDefinition.insert({
      ...{ id: far.id, revision: 1n },
      documentJson: JSON.stringify({
        ...newSystemMap(far.id, []),
        name: "Far Test",
      }),
    });
    const moved = does({ ...go, to });
    expect(moved.lines[0]).toMatch(/ goes to another star system: Far Test$/);
    expect(moved.warnings).toHaveLength(1);
    expect(shipMotionOf<any>(db(), player.shipId)).toMatchObject(to);
    expect(admission(player).systemId).toBe(far.id);
    expect(admission(admin).systemId).toBe(systemId);
    undo(moved.operationId);
    const { x, y } = before!;
    expect(shipMotionOf<any>(db(), player.shipId)).toMatchObject({
      ...{ systemId, x, y },
    });
    expect(admission(player).systemId).toBe(systemId);
    // Somebody who is on a station would lose their ship.
    const { id } = makeStation();
    does({ do: "stage", id: id!, stage: "public" });
    does({
      ...{ do: "stand", id: player.characterId },
      to: { ...STATION_FLOOR, vesselId: id! },
    });
    expect(refused({ ...go, to })).toMatch(/ would stay behind\. /);
  });
  test("nothing is put on top of something else", () => {
    makeShip();
    expect(
      refused({
        ...{
          do: "make",
          kind: "ship",
          design: "fed.s.wren-plan",
          name: "Second",
        },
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
              ([n, rows]) =>
                // The mark counts on, so a ship that comes back never has an old number.
                rows!.length && !/lifecycle|viewMark/i.test(n as string),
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
        design: "rj.m.marauder-plan",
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
      design: "cw.s.patrol-plan",
    });
    expect(sha()).not.toBe(old);
    expect(revision()).toBe(2n);
    expect(db().ship.id.find(id).name).toBe("Target");
    undo(swapped.operationId);
    expect(sha()).toBe(old);
    // A number is never used for two layouts.
    expect(revision()).toBe(3n);
    expect(
      db().constructionFlightBinding.shipId.find(id).instanceRevision,
    ).toBe(3n);
  });
  test("a ship of an earlier plan can change to one of today, and nothing changes back (#509)", () => {
    const id = admin.shipId,
      go = (design: string) =>
        ({ do: "design", kind: "ship", id, design }) as DeveloperChange;
    // Two designs of one name are told apart.
    expect(plan(go("fed.s.wren-plan")).lines[0]).toMatch(
      "from Wren (fed.s.wren) to Wren (fed.s.wren-plan)",
    );
    for (const design of ["rj.m.marauder", "fed.m.heron-fleet"]) {
      expect(refused(go(design))).toMatch("from before the ships of today");
      expect(
        refused({
          ...{ do: "make", kind: "ship", design, name: "Old" },
          to: at(3000, 0),
        }),
      ).toMatch("from before the ships of today");
    }
    const { ship } = JSON.parse(
      worldModule.developerDesigns(asked(admin), {}),
    ) as { ship: { id: string }[] };
    expect(ship.map(({ id }) => id)).not.toContain("fed.s.wren");
    expect(ship.map(({ id }) => id)).toContain("fed.s.wren-plan");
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
      design: "rj.m.marauder-plan",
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
          design: "rj.m.marauder-plan",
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
    const copy = (id: string): DeveloperChange => ({
      ...{ do: "copy", kind: "ship", id, name: "Twin" },
      to: at(5000, 0),
    });
    // The Wren of an earlier plan is not made again.
    expect(refused(copy(player.shipId))).toMatch(
      "from before the ships of today",
    );
    does({
      ...{ do: "design", kind: "ship", id: admin.shipId },
      design: "fed.s.wren-plan",
    });
    const { id } = does(copy(admin.shipId));
    const sha = (s: string) =>
      db().constructionInstance.id.find(s).blueprintSha256;
    expect(sha(id!)).toBe(sha(admin.shipId));

    expect(db().gameShipAccess.shipId.find(id)).toBeFalsy();
  });
});

/** A production line of one machine. */
const LINE = JSON.stringify({
  ...{ pieces: [], stores: [], walls: [], tanks: [], walkways: [] },
  ...{ bounds: { x0: 0, y0: 0, x1: 4, y1: 4 }, ceilingM: 3 },
  machines: [
    { id: "m", facility: "smelter", size: "sm", x: 0, y: 0, turns: 0 },
  ],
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
  test("a shop shuts and a shelf is filled, with a record, and both are taken back", () => {
    const { id } = makeStation();
    const shopsOf = (who = admin) =>
      readDeveloperAnswer<DeveloperShops>(
        worldModule.developerShops(asked(who), {}),
      ).stations.find((s) => s.id === id)!.shops;
    const shop = { id: id!, shopId: "general" };
    run(admin.session, (ctx) => setUpShelves(ctx, id!, KEYSTONE_PLAN.id));
    expect(() => shopsOf(player)).toThrow("Developer access required");
    const general = () => shopsOf().find((s) => s.id === "general")!;
    const [shelf] = general().shelves;
    const { definitionId, quality, most } = shelf!;
    const quantity = shelf!.quantity ? 0 : 1;
    const stock = { do: "stock", ...shop, definitionId, quality } as const;

    const shut = does({ do: "shop", ...shop, open: false });
    expect(general().open).toBe(false);
    expect(refused({ do: "shop", ...shop, open: false })).toMatch("already");
    undo(shut.operationId);
    expect(general().open).toBe(true);

    const records = () => db().stationStockChange.count();
    const before = records();
    const set = does({ ...stock, quantity });
    expect(set.warnings).toHaveLength(1);
    expect(general().shelves[0]!.quantity).toBe(quantity);
    expect(records()).toBe(before + 1n);
    expect(refused({ ...stock, quantity: most + 1 })).toMatch("No more than");
    undo(set.operationId);
    expect(general().shelves[0]!.quantity).toBe(shelf!.quantity);

    // The pumps at the berths have a tank, but no door.
    const pump = () => shopsOf().find((s) => s.id === PUMP_ID)!;
    const [tank] = pump().shelves;
    expect(pump().open).toBeUndefined();
    does({
      ...{ do: "stock", id: id!, shopId: PUMP_ID, quantity: 7 },
      ...{ definitionId: tank!.definitionId, quality: tank!.quality },
    });
    expect(pump().shelves[0]!.quantity).toBe(7);
    expect(refused({ ...shop, do: "shop", shopId: PUMP_ID, open: false })).toBe(
      "There is no such shop on this station",
    );
  });

  test("a station sends patrol ships or none, and so many are ready", () => {
    const { id } = makeStation(),
      patrol = () =>
        readDeveloperAnswer<DeveloperShops>(
          worldModule.developerShops(asked(admin), {}),
        ).stations.find((s) => s.id === id)!.patrol;
    expect(patrol()).toEqual({ on: false, ships: 2, most: 2, flying: [] });
    const send = does({ do: "patrol", id: id!, on: true, ships: 1 });
    expect(send.lines).toHaveLength(2);
    expect(patrol()).toMatchObject({ on: true, ships: 1 });
    expect(refused({ do: "patrol", id: id!, on: true, ships: 1 })).toMatch(
      "so already",
    );
    expect(refused({ do: "patrol", id: id!, on: true, ships: 3 })).toMatch(
      "at most 2",
    );
    undo(send.operationId);
    expect(patrol()).toMatchObject({ on: false, ships: 2 });
  });

  test("the operator and developer editor share one private limit, including zero and undo", () => {
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorSetPlayerLimit(ctx, {
        operationId: "limit-from-operator",
        places: 2,
      }),
    );
    const waiting = world.connectDevPlayer("waiting");
    expect(db().playerPlace.owner.find(waiting.identity)?.place).toBe(1);
    const open = does({
      do: "economy",
      edits: [{ of: { good: "setting:entry:players" }, field: "price", to: 0 }],
    });
    expect(db().gameReadAccess.owner.find(waiting.identity)?.allowed).toBe(
      true,
    );
    undo(open.operationId);
    expect(db().gameReadAccess.owner.find(waiting.identity)?.allowed).toBe(
      true,
    );
    expect(
      db().playerPlace.owner.find(world.connectDevPlayer("later").identity)
        ?.place,
    ).toBe(1);
  });

  test("prices change for everybody at once, with a record, and are taken back", () => {
    const { id } = makeStation();
    run(admin.session, (ctx) => setUpShelves(ctx, id!, KEYSTONE_PLAN.id));
    const answer = (who = admin) =>
      readDeveloperAnswer<EconomyAnswer>(
        worldModule.developerEconomy(asked(who), {}),
      );
    expect(() => answer(player)).toThrow("Developer access required");
    const initial = answer();
    expect(initial.quests?.["first-job"]?.xp).toBeGreaterThan(0);
    const station = initial.stations.find((s) => s.id === id)!,
      [, good] = station.shelves.find(([shop]) => shop === "general")!;
    expect(station.purse).toBeGreaterThan(0);
    const edit = { of: { good }, field: "price", to: 1.5 } as const,
      dearer: DeveloperChange = { do: "economy", edits: [edit] };
    const seen = () =>
      (worldModule.visibleEconomy as any)(
        world.harness.viewContext(player.session.auth),
      );

    // A look writes nothing, and leaves no other price behind in the program.
    const before = everything();
    expect(plan(dearer).lines[0]).toMatch("price");
    expect(everything()).toEqual(before);
    expect(answer().factors).toEqual({});
    expect(() => plan(dearer, player)).toThrow();

    const done = does(dearer);
    expect(done).toMatchObject({ kind: "goods", mine: true });
    expect(answer()).toMatchObject({
      ...{ key: done.operationId, factors: { [good]: { price: 1.5 } } },
    });
    expect(seen()).toEqual([
      { definitionId: good, price: 1.5, stock: 1, swing: 1 },
    ]);
    expect(refused(dearer)).toBe("These are the numbers already");
    expect(
      refused({
        do: "economy",
        edits: [{ of: { class: "metal" }, field: "price", times: 0.05 }],
      }),
    ).toMatch("money out of nothing");

    // Somebody else changed the same number since: taking the first back would lose that.
    const again = does({ do: "economy", edits: [{ ...edit, to: 2 }] });
    expect(refused({ do: "undo", operationId: done.operationId })).toMatch(
      "changed again since",
    );
    undo(again.operationId);
    expect(answer().factors).toEqual({ [good]: { price: 1.5 } });
    undo(done.operationId);
    expect(answer().factors).toEqual({});
    expect(seen()).toEqual([]);

    const wait = () => STATION_JOBS[0]!.waitMs;
    expect(wait()).toBe(900_000);
    const faster: DeveloperChange = {
      do: "economy",
      edits: [{ of: { class: "settings:Jobs" }, field: "price", times: 0.8 }],
    };
    expect(() => plan(faster, player)).toThrow();
    const timed = does(faster);
    expect(seen()).toEqual([
      { definitionId: patrolMinutes.id, price: 0.8, stock: 1, swing: 1 },
    ]);
    expect(wait()).toBe(720_000);
    expect(
      refused({
        do: "economy",
        edits: [{ of: { good: patrolMinutes.id }, field: "price", to: 0 }],
      }),
    ).toMatch("between");
    undo(timed.operationId);
    expect(seen()).toEqual([]);
    expect(wait()).toBe(900_000);
    const secret = "setting:finds:gear";
    expect(answer().privateSettings).toContainEqual(
      expect.objectContaining({ id: "finds:gear", base: 0.15 }),
    );
    expect(answer().privateSettings).toContainEqual(
      expect.objectContaining({ id: "rarity-found:rare", base: 110 }),
    );
    const loot = does({
      do: "economy",
      reason: "Adjust wreck rewards",
      edits: [
        { of: { good: secret }, field: "price", to: 2 },
        { of: { good: "setting:rarity-found:rare" }, field: "price", to: 0.5 },
        {
          of: { good: "setting:shop_stock:emptyShare" },
          field: "price",
          to: 0.5,
        },
        {
          of: { good: "setting:shop_stock:reserveMinutes" },
          field: "price",
          to: 0.5,
        },
      ],
    });
    expect(loot.lines).toContain("Adjust wreck rewards");
    expect(answer().factors[secret]).toEqual({ price: 2 });
    expect(seen()).toEqual([
      {
        definitionId: "setting:shop_stock:reserveMinutes",
        price: 0.5,
        stock: 1,
        swing: 1,
      },
    ]);
    undo(loot.operationId);
    expect(answer().factors).toEqual({});
  });

  test("a player gets money and loses it again, and only the record of the wallet grows", () => {
    const { characterId: id } = player,
      has = (currency: Currency) => moneyOf(db(), id, currency),
      chits = chitsOf("federation"),
      before = has(CREDITS).balance,
      give = (currency: Currency, amount: number): DeveloperChange => ({
        ...{ do: "money", id, currency, amount },
      });
    const untouched = everything();
    expect(plan(give(CREDITS, 250)).warnings.join()).toMatch("from nowhere");
    expect(everything()).toEqual(untouched);
    expect(() => plan(give(CREDITS, 250), player)).toThrow();

    const done = does(give(CREDITS, 250));
    expect(has(CREDITS).balance).toBe(before + 250n);
    undo(done.operationId);
    expect(has(CREDITS).balance).toBe(before);
    expect(refused(give(CREDITS, -Number(before) - 1))).toMatch("Not enough");
    expect(plan(give(CREDITS, 50_000)).sure).toBeUndefined();
    expect(plan(give(CREDITS, 500_000)).sure).toMatch("Yes, 500,000 credits");
    // A present opens nothing that somebody has to earn.
    does(give(chits, 30));
    expect(has(chits)).toMatchObject({ balance: 30n, earned: 0n });
    expect(refused(give(chits, CHIT_LIMIT))).toMatch("cannot hold");
  });

  test("a small machine comes onto the floor for everybody, and goes while nothing lies in it", () => {
    const { id } = makeStation(),
      room = KEYSTONE_PLAN.rooms.find((r) => r.id === "factory")!,
      wing = KEYSTONE_PLAN.wings.find((w) => w.id === room.wing)!,
      spot = (x: number, y: number) => {
        const [sx, sy] = wingToStation(wing, [x, y]);
        return { vesselId: id!, deck: room.deck, x: sx, y: sy };
      },
      [x0, y0, x1, y1] = room.rect,
      machine = (at: ReturnType<typeof spot>, turns: 0 | 1 = 1) =>
        ({ do: "machine", id: id!, facility: "smelter", turns, at }) as const;
    // Into the wall, and outside.
    expect(refused(machine(spot(x0 + 0.5, (y0 + y1) / 2)))).toMatch(/there$/);
    expect(refused(machine(spot(x0 - 500, y0)))).toBe(
      "There is no floor there",
    );
    let free: ReturnType<typeof spot> | undefined;
    for (let x = x0 + 5; x < x1 - 5 && !free; x += 4)
      for (let y = y0 + 5; y < y1 - 5 && !free; y += 4)
        if (!plan(machine(spot(x, y))).blocked) free = spot(x, y);
    const put = does(machine(free!)),
      [line] = [...db().factoryLine.by_instance.filter(id!)];
    expect(put.lines.join()).toMatch(
      /small smelter stands in .* for everybody/i,
    );
    // Whoever looks at the station from developer mode sees it, wherever their character is.
    grant(admin, "developer.inspect");
    const host = db().stationPlanHost.stationId.find(id!),
      seen = readDeveloperAnswer<{
        lines: { id: string; layoutJson: string }[];
      }>(
        worldModule.developerLook(asked(admin), {
          ...{ systemId: host.systemId, x: 0, y: 0, radiusM: 1e8 },
          ...{ vesselId: id!, still: true },
        }),
      ).lines;
    expect(seen.map((l) => l.id)).toEqual([line.id]);
    // Nothing else goes there now, not even half.
    expect(refused(machine({ ...free!, x: free!.x + 1 }))).toMatch(
      /way there$/,
    );

    const gone = does({ do: "no-machine", id: id!, at: free! });
    expect(db().factoryLine.id.find(line.id)).toBeNull();
    undo(gone.operationId);
    const run = db().factoryRun.lineId.find(line.id)!,
      state = JSON.parse(run.stateJson);
    state.plants.smelter.input = { "iron-ore": 5 };
    db().factoryRun.lineId.update({ ...run, stateJson: JSON.stringify(state) });
    expect(refused({ do: "no-machine", id: id!, at: free! })).toMatch(
      /goods are in this machine/,
    );
    db().factoryRun.lineId.update(run);
    undo(put.operationId);
    expect([...db().factoryLine.by_instance.filter(id!)]).toEqual([]);
  });

  test("a person goes to a station and back to where they stood", () => {
    const { id } = makeStation();
    does({ do: "stage", id: id!, stage: "public" });
    const before = db().character.id.find(player.characterId),
      moved = does({
        ...{ do: "stand", id: player.characterId },
        to: { ...STATION_FLOOR, vesselId: id! },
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

  test("applies a published station revision behind writeStation with refusals, pre-confirm diff, audit, and undo", () => {
    grant(admin, "developer.design");
    const { id } = makeStation();
    const host = () => db().stationPlanHost.stationId.find(id);
    does({ do: "stage", id: id!, stage: "public" });

    // Publish a Keystone station draft (Dev rev 1 = 1_000_001)
    const draftId = randomUUID();
    const wharf = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!;
    const cx = Math.floor((wharf.rect[0] + wharf.rect[2]) / 2);
    const cy = Math.floor((wharf.rect[1] + wharf.rect[3]) / 2);
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "draft-open-" + String(++operations),
        expectedRevision: 0n,
        changeJson: JSON.stringify({
          do: "open",
          kind: "station",
          name: "Keystone Update",
          design: KEYSTONE_PLAN.id,
        }),
      }),
    );
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "draft-edit-" + String(++operations),
        expectedRevision: 1n,
        changeJson: JSON.stringify({
          do: "edit",
          commands: [
            {
              do: "set-room",
              id: "wharf",
              patch: { name: "The Main Wharf", glassMode: "open" },
            },
            {
              do: "add-fixture",
              fixture: {
                id: "work-test-machine",
                kind: "work-machine",
                connection: "smelter",
                wing: "main",
                room: "h1",
                deck: 2,
                at: [2.5, 106.5],
                rotationDeg: 0,
              },
            },
            {
              do: "add-fixture",
              fixture: {
                id: "sign-world-apply",
                wing: wharf.wing,
                deck: wharf.deck,
                room: wharf.id,
                kind: "sign",
                at: [cx, cy],
                rotationDeg: 0,
                text: "MAIN WHARF",
              },
            },
          ],
        }),
      }),
    );
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "draft-pub-" + String(++operations),
        expectedRevision: 2n,
        changeJson: JSON.stringify({ do: "publish" }),
      }),
    );

    // Published revision is listed in World station designs, while live station is still on rev 3
    const designs = readDeveloperAnswer(
      worldModule.developerDesigns(asked(admin), {}),
    ) as { station: Array<{ id: string; name: string }> };
    const pubDesign = designs.station.find((s) => s.id === "keystone@1000001");
    expect(pubDesign?.name).toBe("Keystone (Dev rev 1)");
    expect(host().planRevision).toBe(3);

    const applyChange: DeveloperChange = {
      do: "design",
      kind: "station",
      id: id!,
      design: "keystone@1000001",
    };

    // 1. Refused for a non-developer without developer.edit
    expect(() => plan(applyChange, player)).toThrow(
      "Developer access required",
    );

    // 2. Nobody has to leave for it: not who stands in that room, nor a docked ship
    const wing = KEYSTONE_PLAN.wings.find((w) => w.id === wharf.wing)!;
    const [x, y] = wingToStation(wing, [cx, cy]);
    const elsewhere = { ...db().character.id.find(player.characterId) };
    does({
      do: "stand",
      id: player.characterId,
      to: { vesselId: id!, deck: wharf.deck, x, y },
    });
    const berth = KEYSTONE_PLAN.berths[0]!;
    db().stationBerthClaim.insert({
      shipId: player.shipId,
      stationId: id!,
      berthKey: `${id!}/${berth.id}`,
      berthId: berth.id,
      wantedBerthId: berth.id,
      entryId: "",
      kind: berth.kind,
      characterId: player.characterId,
      phase: "clamped",
      collarM: 0,
      shiftM: 0,
      fromX: 0,
      fromY: 0,
      fromVx: 0,
      fromVy: 0,
      fromHeading: 0,
      fromOmega: 0,
      toX: 0,
      toY: 0,
      toHeading: 0,
      moveSeconds: 0,
      collarOut: true,
      doorOpened: false,
      queuedMicros: 1n,
      phaseMicros: 1n,
      expiresMicros: FOREVER,
      revision: 1n,
    });
    expect(plan(applyChange).lines).toContain(
      "Nobody is in the way, so everybody aboard and every docked ship can stay",
    );

    // 3. Refused while a production line stands in a room that changes
    db().factoryLine.insert({
      id: "line-block-test",
      instanceId: id!,
      deckId: stationDeckId(id!, wharf.deck),
      designId: "smelter",
      name: "Test line",
      ...{ x, y, layoutJson: LINE, createdMicros: 1n },
    });
    expect(refused(applyChange)).toMatch(
      `The production line Test line stands in ${wharf.name}`,
    );
    db().factoryLine.id.delete("line-block-test");

    // 4. The pre-confirm plan lists exact changes + public warning
    const preview = plan(applyChange);
    expect(preview.blocked).toBeUndefined();
    expect(preview.lines.join("\n")).toContain("Dev rev 1");
    expect(preview.lines.join("\n")).toContain("The Main Wharf");
    expect(preview.lines.join("\n")).toContain("MAIN WHARF");
    expect(preview.warnings.length).toBeGreaterThan(0);

    // 5. Apply revision: updates live stationPlanHost, writes audit record, resolves new layout
    const lines = () => [...db().factoryLine.by_instance.filter(id!)];
    expect(lines()).toHaveLength(0);
    const applied = does(applyChange);
    expect(lines()).toHaveLength(1);
    expect(host().planRevision).toBe(1_000_001);
    const compiled = stationStructureFor(db(), host());
    expect(compiled?.plan.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "The Main Wharf",
    );
    expect(
      compiled?.plan.fixtures.some((f) => f.id === "sign-world-apply"),
    ).toBe(true);
    expect(compiled?.furnish).toBeDefined();
    expect(
      stationServicesOf("keystone", 1_000_001, compiled?.plan.baseRevision),
    ).toBeDefined();
    expect(
      stationCameras("keystone", 1_000_001, compiled?.plan.baseRevision).length,
    ).toBeGreaterThan(0);
    // Power queries work seamlessly on the published revision.
    expect(stationPower({ db: db() } as any, id!).room("wharf").level).toBe(
      "mains",
    );

    // 6b. One-time publishedStationPlan delivery:
    // Visible public station is delivered to a normal player (no developer grants).
    const playerCanonical = worldModule.publishedStationPlan(asked(player), {
      planId: "keystone",
      planRevision: 1_000_001,
    });
    expect(playerCanonical.length).toBeGreaterThan(0);
    const parsedForPlayer = parseStationPlanBlueprint(playerCanonical);
    expect(parsedForPlayer.revision).toBe(1_000_001);
    expect(parsedForPlayer.rooms.every((r) => r.secret && !r.factionId)).toBe(
      true,
    );
    expect(parsedForPlayer.baseRevision).toBe(KEYSTONE_PLAN.revision);
    expect(playerCanonical).not.toMatch(
      /The Main Wharf|sign-world-apply|work-test-machine/,
    );
    const visible = () =>
      world.harness.withReducerTx(player.session.auth, (ctx) =>
        worldModule.ownStationRooms(ctx),
      );
    const seen = visible();
    expect(seen.find((r) => r.roomId === "wharf")?.contentJson).toContain(
      "sign-world-apply",
    );
    expect(JSON.stringify(seen)).not.toContain("work-test-machine");
    // Stand on the street one metre outside the shut staff entrance.
    const way = compiled!.plan.doors.find((d) => d.id === "h1--street")!;
    const [sx, sy] = wingToStation(wing, [way.at[0] + 1, way.at[1]]);
    const move = does({
      do: "stand",
      id: player.characterId,
      to: { vesselId: id!, deck: way.deck, x: sx, y: sy },
    });
    expect(way.kind).toBe("staff");
    const sent = () => visible().find((r) => r.roomId === "h1");
    expect(sent()).toBeUndefined();
    const door = {
      id: id + "/" + way.id,
      stationId: id!,
      wayId: way.id,
      open: true,
      fromOpen: 1,
      sinceMicros: 0n,
      clearedMicros: 0n,
      locked: false,
      refused: false,
    };
    run(admin.session, (ctx) =>
      changeSight(ctx.db, id!, () => ctx.db.stationDoorState.insert(door)),
    );
    expect(sent()?.contentJson).toContain("work-test-machine");
    run(admin.session, (ctx) =>
      changeSight(ctx.db, id!, () =>
        ctx.db.stationDoorState.id.delete(door.id),
      ),
    );
    expect(sent()).toBeUndefined();
    undo(move.operationId);
    expect(
      playerCanonical.length +
        seen.reduce((n, r) => n + r.contentJson.length, 0),
    ).toBeLessThan(
      worldModule.publishedStationPlan(asked(admin), {
        planId: "keystone",
        planRevision: 1_000_001,
      }).length,
    );
    // Shipped revision 1 is never served over the published-plan procedure.
    expect(
      worldModule.publishedStationPlan(asked(player), {
        planId: "keystone",
        planRevision: 3,
      }),
    ).toBe("");
    // Hidden ("off") station is NOT delivered to a normal player who is not aboard, but IS delivered to a developer.
    const rowNow = host();
    db().stationBerthClaim.shipId.delete(player.shipId);
    for (const visit of [...db().stationVisit.by_station.filter(id!)])
      db().stationVisit.delete(visit);
    db().character.id.update(elsewhere);
    db().stationPlanHost.stationId.update({ ...rowNow, stage: "off" });
    expect(
      worldModule.publishedStationPlan(asked(player), {
        planId: "keystone",
        planRevision: 1_000_001,
      }),
    ).toBe("");
    expect(
      worldModule.publishedStationPlan(asked(admin), {
        planId: "keystone",
        planRevision: 1_000_001,
      }),
    ).toContain("work-test-machine");
    expect(visible()).toEqual([]);
    db().stationPlanHost.stationId.update({ ...rowNow, stage: "public" });

    const auditRow = db().shipOperatorOperation.operationId.find(
      applied.operationId,
    );
    expect(auditRow).toBeTruthy();
    expect(auditRow.kind).toBe("developer-live");

    // Undo cannot throw away a player's input. Once empty, the whole revision goes.
    const runRow = db().factoryRun.lineId.find(lines()[0]!.id)!,
      state = JSON.parse(runRow.stateJson);
    state.plants.smelter.input = { "iron-ore": 5 };
    db().factoryRun.lineId.update({
      ...runRow,
      stateJson: JSON.stringify(state),
    });
    expect(refused({ do: "undo", operationId: applied.operationId })).toMatch(
      /goods are in this machine/,
    );
    expect(host().planRevision).toBe(1_000_001);
    db().factoryRun.lineId.update(runRow);
    undo(applied.operationId);
    expect(lines()).toHaveLength(0);
    expect(host().planRevision).toBe(3);
    expect(
      stationStructureFor(db(), host())?.plan.rooms.find(
        (r) => r.id === "wharf",
      )?.name,
    ).toBe("The Wharf");
    expect(history()[0]?.undoes).toBe(applied.operationId);
  });

  test("other people come to a station that is in use, but never into somebody's place", () => {
    grant(admin, "developer.design");
    // A name of its own: compiled plans are kept by station and revision.
    const { id } = does({
      ...{ do: "make", kind: "station", design: DESIGN, name: "Shift post" },
      to: at(9000, 0),
    });
    const host = () => db().stationPlanHost.stationId.find(id);
    does({ do: "stage", id: id!, stage: "public" });
    const publish = (kind: string, commands: readonly unknown[]) => {
      const draftId = randomUUID();
      for (const [n, what] of [
        { do: "open", kind, name: "Next shift", design: KEYSTONE_PLAN.id },
        { do: "edit", commands },
        { do: "publish" },
      ].entries())
        run(admin.session, (ctx) =>
          worldModule.developerDraftChange(ctx, {
            draftId,
            operationId: "shift-draft-" + String(++operations),
            expectedRevision: BigInt(n),
            changeJson: JSON.stringify(what),
          }),
        );
    };
    const gate = stationPosts(KEYSTONE_PLAN).find(
      (post) => post.id === "arrivals-gate",
    )!;
    if (!("at" in gate.place)) throw new Error("The gate guard stands");
    const [x, y] = gate.place.at,
      { deck } = gate.place,
      next = [x + 1.5, y] as const;
    publish("people", [
      { do: "put", post: { ...gate, place: { ...gate.place, at: next } } },
    ]);
    const shift: DeveloperChange = {
      ...{ do: "design", kind: "station", id: id! },
      design: "keystone@1000001",
    };
    // A player, a production line: in use.
    does({
      ...{ do: "stand", id: player.characterId },
      to: { vesselId: id!, deck, x: next[0], y: next[1] },
    });
    db().factoryLine.insert({
      ...{ id: "line", instanceId: id!, designId: "smelter", name: "Line" },
      ...{ deckId: stationDeckId(id!, deck), x: next[0], y: next[1] },
      ...{ layoutJson: LINE, createdMicros: 1n },
    });
    expect(refused(shift)).toMatch("Player is where Gate guard will be");
    const own = db().character.id.find(player.characterId);
    db().character.id.update({ ...own, localY: own.localY - 2 });
    const applied = does(shift);
    expect(applied.lines.join()).toContain("Only the people change");
    expect(host().planRevision).toBe(1_000_001);
    expect(db().character.id.find(player.characterId).shipId).toBe(id);
    undo(applied.operationId);
    expect(host().planRevision).toBe(3);
  });
});

describe("apply published developer:vessel design to a live ship", () => {
  const publishVesselDraft = (
    sourceDesign: string,
    commands: readonly unknown[],
    name = "Wren Update",
  ) => {
    const draftId = randomUUID();
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "v-open-" + String(++operations),
        expectedRevision: 0n,
        changeJson: JSON.stringify({
          do: "open",
          kind: "vessel",
          name,
          design: sourceDesign,
        }),
      }),
    );
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "v-edit-" + String(++operations),
        expectedRevision: 1n,
        changeJson: JSON.stringify({
          do: "edit",
          commands,
        }),
      }),
    );
    run(admin.session, (ctx) =>
      worldModule.developerDraftChange(ctx, {
        draftId,
        operationId: "v-pub-" + String(++operations),
        expectedRevision: 2n,
        changeJson: JSON.stringify({ do: "publish" }),
      }),
    );
    const bps = [...db().constructionBlueprint.iter()]
      .filter(
        (b: { workspaceId: string }) => b.workspaceId === "developer:vessel",
      )
      .sort((a: { sourceRevision: bigint }, b: { sourceRevision: bigint }) =>
        a.sourceRevision < b.sourceRevision ? 1 : -1,
      );
    return `bp:${bps[0]!.id}`;
  };

  test("refuses while flying, jumping, docked/passing through, or while build, repair, fuel, or cargo jobs run", () => {
    grant(admin, "developer.design");
    // Switch admin's ship to fed.s.wren-plan so it carries an editable prefab document
    does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: "fed.s.wren-plan",
    });
    const bpDesign = publishVesselDraft("fed.s.wren-plan", [
      { do: "move", id: "chair-a", at: [5.4, 0.4] },
    ]);
    const liveRev = Number(
      db().constructionInstance.id.find(admin.shipId).revision,
    );
    const applyReq: DeveloperChange = {
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpDesign,
      expectedRevision: liveRev,
    };

    // Published design is listed in developerDesigns
    const listed = readDeveloperAnswer(
      worldModule.developerDesigns(asked(admin), {}),
    ) as { ship: Array<{ id: string; name: string }> };
    expect(listed.ship.some((s) => s.id === bpDesign)).toBe(true);

    // 1. Stale expectedRevision refused
    expect(refused({ ...applyReq, expectedRevision: liveRev + 99 })).toMatch(
      "expected revision",
    );

    // 2. Moving / turning refused
    const origMotion = { ...shipMotionOf<any>(db(), admin.shipId) };
    run(admin.session, (ctx) =>
      updateShipWorldPose(
        ctx,
        ctx.db.shipWorldMotion.shipId.find(admin.shipId)!,
        {
          x: origMotion.x,
          y: origMotion.y,
          heading: origMotion.heading,
          vx: 12,
          vy: 0,
          omega: 0,
        },
      ),
    );
    expect(refused(applyReq)).toMatch("moving");
    run(admin.session, (ctx) =>
      updateShipWorldPose(
        ctx,
        ctx.db.shipWorldMotion.shipId.find(admin.shipId)!,
        {
          x: origMotion.x,
          y: origMotion.y,
          heading: origMotion.heading,
          vx: 0,
          vy: 0,
          omega: 0,
        },
      ),
    );

    // 3. Active jump sequence refused
    db().shipJumpDrive.insert({
      shipId: admin.shipId,
      installed: true,
      tankSize: "medium",
      tankCapacityL: 140,
      fuelL: 140,
      phase: "charging",
      phaseStartedAtMicros: 1n,
      phaseDurationMicros: 10n,
      lastSteppedMicros: 1n,
      cooldownUntilMicros: 0n,
      sequenceId: 1n,
      activePilotCharacterId: admin.characterId,
      originSystemId: systemId,
      targetSystemId: systemId,
      targetX: 0,
      targetY: 0,
      targetName: "",
      arrivalX: 0,
      arrivalY: 0,
      arrivalHeading: 0,
      energyChargedMJ: 0,
      energyRequiredMJ: 100,
      powerAvailableKw: 100,
      fuelPlannedL: 10,
      reasonCode: "",
      revision: 1n,
    });
    expect(refused(applyReq)).toMatch("jump");
    db().shipJumpDrive.shipId.delete(admin.shipId);

    // 5. Active airlock cycle refused
    db().evaAirlockCycle.insert({
      characterId: admin.characterId,
      lockKey: `${admin.shipId}:entry-1`,
      owner: admin.session.identity,
      shipId: admin.shipId,
      airlockId: "entry-1",
      direction: "out",
      startedMicros: 1n,
      endsMicros: 100n,
    });
    expect(refused(applyReq)).toMatch("airlock");
    db().evaAirlockCycle.characterId.delete(admin.characterId);

    // 6. Active ship build queue job refused
    db().shipBuildQueue.insert({
      shipId: admin.shipId,
      characterId: admin.characterId,
      stationId: "",
      operationId: "build-q-1",
      droneTier: "small",
      droneCount: 2,
      targetDocumentJson: "{}",
      stepsJson: "[]",
      currentStep: 0,
      stepStartedMicros: 1n,
      stepFinishesMicros: 100n,
      workSecondsUsed: 0,
      reservedJson: "{}",
      spentJson: "{}",
      craftedJson: "[]",
      status: "active",
      statusReason: "",
      materialsRevision: 1,
      createdMicros: 1n,
      revision: 1n,
      heldJson: "",
      newShipJson: "",
      boughtJson: "",
    });
    expect(refused(applyReq)).toMatch("build job");
    db().shipBuildQueue.shipId.delete(admin.shipId);

    // 7. Active repair bay job refused
    db().shipRepairBay.insert({
      deviceId: "repair-bay-1",
      shipId: admin.shipId,
      mountId: "mount-1",
      enabled: true,
      revision: 1n,
      stateJson: JSON.stringify({
        stock: {},
        bench: { facility: "fabricator_sm" },
      }),
    });
    expect(refused(applyReq)).toMatch("repair job");
    db().shipRepairBay.deviceId.delete("repair-bay-1");

    // 8. Active depot refuelling refused
    const depot = SERVICE_DEPOTS[systemId];
    if (depot) {
      run(admin.session, (ctx) =>
        updateShipWorldPose(
          ctx,
          ctx.db.shipWorldMotion.shipId.find(admin.shipId)!,
          {
            x: depot.x,
            y: depot.y,
            heading: 0,
            vx: 0,
            vy: 0,
            omega: 0,
          },
        ),
      );
      db().shipPropellant.insert({
        id: "tank-refuel-test",
        shipId: admin.shipId,
        capacityL: 100,
        remainingL: 5,
      });
      expect(refused(applyReq)).toMatch("fuel");
      db().shipPropellant.id.delete("tank-refuel-test");
      run(admin.session, (ctx) =>
        updateShipWorldPose(
          ctx,
          ctx.db.shipWorldMotion.shipId.find(admin.shipId)!,
          {
            x: origMotion.x,
            y: origMotion.y,
            heading: origMotion.heading,
            vx: 0,
            vy: 0,
            omega: 0,
          },
        ),
      );
    }

    // 9. Active cargo transfer job refused
    db().stationCargoRelease.insert({
      containerId: "crate-job-1",
      stationId: "keystone-1",
      bayId: "bay-1",
      shipId: admin.shipId,
      owner: admin.session.identity,
      load: false,
      note: "",
      queuedMicros: 1n,
      destination: "",
      craneSpeed: 0,
      revision: 1n,
    });
    expect(refused(applyReq)).toMatch("cargo transfer");
    db().stationCargoRelease.containerId.delete("crate-job-1");
  });

  test("preserves item, crate, and fitting IDs; refuses unplaced entries until explicitly resolved; restores exact state on undo and refuses stale undo", () => {
    grant(admin, "developer.design");
    // Ensure admin's ship uses editable fed.s.wren-plan
    does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: "fed.s.wren-plan",
    });

    // Snapshot neighbouring player ship so we prove it stays completely untouched
    const neighbourBefore = rowsOf(player.shipId);
    const neighbourCharBefore = {
      ...db().character.id.find(player.characterId),
    };

    const catalog = defaultPrefabComponentCatalog();
    const rawInst = JSON.parse(
      db().constructionInstance.id.find(admin.shipId).documentJson,
    ) as { prefab: { document: unknown } };
    const binding = { doc: readShipPrefab(rawInst.prefab.document) };
    const sockets = prefabCargoSockets(binding.doc, 0, catalog);
    const plainBox = sockets.find((s) => !FITTED_STORAGE[s.designId])!;

    // Stock an item into a storage that takes everything so we can verify its exact UUID is preserved
    let stockedContainerId = "";
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      stockedContainerId = issueSocketStock(
        ctx,
        admin.shipId,
        plainBox.key,
        "Hold Storage",
        JSON.stringify(["medkit"]),
      );
    });
    const stockedItems = [
      ...db().inventoryItem.by_container.filter(stockedContainerId),
    ];
    expect(stockedItems).toHaveLength(1);
    const preservedItemId = stockedItems[0]!.id as string;

    // Place a floor crate on the deck so we verify crate UUID preservation
    const deckId = [
      ...db().constructionDeck.by_instance.filter(admin.shipId),
    ][0]!.id as string;
    const adminRow = db().character.id.find(admin.characterId);
    let cratePlaced = false;
    for (let gx = 4; gx <= 12 && !cratePlaced; gx++) {
      for (let gy = -4; gy <= 3 && !cratePlaced; gy++) {
        try {
          run(admin.session, (ctx) =>
            placeCargoContainer(ctx, {
              operationId: "crate-" + gx + "-" + gy,
              shipId: admin.shipId,
              deckId,
              sizeClass: "small",
              x: gx,
              y: gy,
              quarterTurns: 0,
              label: "Supply Crate",
              expectedRevision: 0n,
            }),
          );
          cratePlaced = true;
        } catch {
          // Try next grid cell
        }
      }
    }
    const cratesBefore = [
      ...db().shipCargoContainer.by_ship.filter(admin.shipId),
    ];
    const preservedCrateId = cratesBefore[0]?.id as string | undefined;

    // Record fitting IDs & helm ID before apply
    const fittingsBefore = new Map(
      [...db().constructionFlightFitting.by_ship.filter(admin.shipId)].map(
        (f: { sourceDeviceId: string; id: string }) => [f.sourceDeviceId, f.id],
      ),
    );
    const helmIdBefore = db().station.shipId.find(admin.shipId)!.id as string;
    const shaBefore = db().constructionInstance.id.find(admin.shipId)
      .blueprintSha256 as string;

    // Kits in a drone bay and a cover, which no part of the design names.
    const stock = (deviceId: string, mountId: string) => ({
      ...{ deviceId, shipId: admin.shipId, mountId: `mount:${mountId}` },
      ...{ enabled: false, revision: 1n },
      stateJson: JSON.stringify({ stock: { "patch-kit": 6 }, bench: {} }),
    });
    run(admin.session, (ctx) => {
      ctx.db.shipRepairBay.insert(stock("bay-stays", "fuel"));
      ctx.db.shipCover.insert({
        ...{ key: `${admin.shipId}/engines`, shipId: admin.shipId },
        ...{ kind: "engines", itemId: "c", fittedMicros: 0n, source: "" },
      });
    });
    const keepsBoth = () => {
      expect(db().shipRepairBay.deviceId.find("bay-stays")).toBeTruthy();
      expect([...db().shipCover.by_ship.filter(admin.shipId)]).toHaveLength(1);
    };

    // 1. Clean edit: move chair-a (nothing removed, nothing blocked) -> applies with zero unplaced
    const bpClean = publishVesselDraft(
      "fed.s.wren-plan",
      [{ do: "move", id: "chair-a", at: [5.4, 0.4] }],
      "Wren Clean Rev 1",
    );
    const rev1 = Number(
      db().constructionInstance.id.find(admin.shipId).revision,
    );
    const cleanPlan = plan({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpClean,
      expectedRevision: rev1,
    });
    expect(cleanPlan.blocked).toBeUndefined();
    expect(cleanPlan.unplaced).toBeUndefined();

    const appliedClean = does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpClean,
      expectedRevision: rev1,
    });

    keepsBoth();
    // Every matching fitting ID, helm ID, container ID, item ID, and crate ID is preserved!
    expect(db().station.shipId.find(admin.shipId)!.id).toBe(helmIdBefore);
    for (const [src, fid] of fittingsBefore) {
      const nowFit = [
        ...db().constructionFlightFitting.by_ship.filter(admin.shipId),
      ].find((f: { sourceDeviceId: string }) => f.sourceDeviceId === src);
      expect(nowFit?.id).toBe(fid);
    }
    expect(db().inventoryContainer.id.find(stockedContainerId)).toBeTruthy();
    expect(db().inventoryItem.id.find(preservedItemId)).toBeTruthy();
    if (preservedCrateId) {
      expect(db().shipCargoContainer.id.find(preservedCrateId)).toBeTruthy();
    }
    // Crew stayed at exact coordinates (walkable in new design)
    expect(db().character.id.find(admin.characterId)).toMatchObject({
      localX: adminRow.localX,
      localY: adminRow.localY,
    });
    // Neighbouring ship & player completely untouched!
    expect(rowsOf(player.shipId)).toEqual(neighbourBefore);
    expect(db().character.id.find(player.characterId)).toEqual(
      neighbourCharBefore,
    );

    // The next update of the ships leaves the published design in place, and it is named.
    const newest = () => {
      let row: { action: string; then?: string; target?: string } = {
        action: "",
      };
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        row = JSON.parse(newestPlan(ctx, admin.shipId));
      });
      return row;
    };
    const published = db().constructionInstance.id.find(admin.shipId)
      .blueprintSha256 as string;
    expect(newest().target).toBe(published);
    run(admin.session, (ctx) =>
      expect(publishedDesignAboard(ctx.db, admin.shipId)).toMatchObject({
        revision: 1,
      }),
    );

    // 2. Undo restores exact prior blueprint & IDs
    const undoneClean = undo(appliedClean.operationId);
    expect(
      db().constructionInstance.id.find(admin.shipId).blueprintSha256,
    ).toBe(shaBefore);
    expect(newest().target).not.toBe(published);
    run(admin.session, (ctx) =>
      expect(publishedDesignAboard(ctx.db, admin.shipId)).toBeUndefined(),
    );
    expect(db().inventoryItem.id.find(preservedItemId)).toBeTruthy();
    expect(db().station.shipId.find(admin.shipId)!.id).toBe(helmIdBefore);

    // 3. Stale undo refusal: if ship changes again after an apply, undoing the earlier apply is refused
    const rev2 = Number(
      db().constructionInstance.id.find(admin.shipId).revision,
    );
    const firstApply = does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpClean,
      expectedRevision: rev2,
    });
    const bpSecond = publishVesselDraft(
      "fed.s.wren-plan",
      [{ do: "move", id: "chair-a", at: [5.2, 0.2] }],
      "Wren Clean Rev 2",
    );
    does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpSecond,
    });
    expect(
      refused({ do: "undo", operationId: firstApply.operationId }),
    ).toMatch("changed since then");

    // 4. Removed fitting + removed storage cabinet with item + crew standing where a piece stands
    const removableMount = binding.doc.mounts.find((m) => m.id === "boost");
    expect(removableMount).toBeDefined();
    const removedFitEntry = [...fittingsBefore.entries()].find(([src]) =>
      src.includes("boost"),
    );
    expect(removedFitEntry).toBeDefined();
    const removedFitId = removedFitEntry![1];

    // Stock a second locker (`locker-b`) so we test removing a stocked locker
    const [ox, oy] = prefabOrigin(binding.doc);
    const lockerBPiece = vesselPieces(binding.doc, catalog).find(
      (p) => p.id === "locker-b",
    )!;
    const lockerBMid: [number, number] = [
      (lockerBPiece.rect[0] + lockerBPiece.rect[2]) / 2,
      (lockerBPiece.rect[1] + lockerBPiece.rect[3]) / 2,
    ];
    const lockerBSocket = sockets.find((s) => {
      const px = ox + s.centreM[1];
      const py = oy - s.centreM[0];
      return Math.hypot(px - lockerBMid[0], py - lockerBMid[1]) < 0.05;
    });
    expect(lockerBSocket).toBeDefined();
    let lockerBItemId = "";
    if (lockerBSocket) {
      let lockerBCid = "";
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        lockerBCid = issueSocketStock(
          ctx,
          admin.shipId,
          lockerBSocket.key,
          "Aft Locker",
          JSON.stringify(["medkit"]),
        );
      });
      lockerBItemId = [
        ...db().inventoryItem.by_container.filter(lockerBCid),
      ][0]!.id as string;
    }

    // Stand admin right on the spot where `table` will move ([6, 0.3]) -> ship-local [-(0.3 - oy), 6 - ox]
    const blockedSpot: [number, number] = [-(0.3 - oy), 6 - ox];
    run(admin.session, (ctx) => {
      const c = ctx.db.character.id.find(admin.characterId)!;
      ctx.db.character.id.update({
        ...c,
        localX: blockedSpot[0],
        localY: blockedSpot[1],
      });
    });

    const bpRemoved = publishVesselDraft(
      "fed.s.wren-plan",
      [
        { do: "move", id: "table", at: [6, 0.3] },
        { do: "remove", id: removableMount!.id },
        ...(lockerBSocket ? [{ do: "remove", id: "locker-b" }] : []),
      ],
      "Wren Removed Mount And Locker",
    );
    const revNow = Number(
      db().constructionInstance.id.find(admin.shipId).revision,
    );
    const blockedPlan = plan({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpRemoved,
      expectedRevision: revNow,
    });
    expect(blockedPlan.blocked).toBeDefined();
    expect(blockedPlan.unplaced?.some((u) => u.kind === "crew")).toBe(true);
    expect(blockedPlan.unplaced?.some((u) => u.kind === "fitting")).toBe(true);
    if (lockerBItemId) {
      expect(
        blockedPlan.unplaced?.some(
          (u) => u.kind === "item" && u.id === lockerBItemId,
        ),
      ).toBe(true);
    }
    expect(
      refused({
        do: "design",
        kind: "ship",
        id: admin.shipId,
        design: bpRemoved,
        expectedRevision: revNow,
      }),
    ).toBeDefined();

    // Resolve every unplaced entry explicitly (move crew to spawn, move item to surviving storage, uninstall fitting)
    const placements = Object.fromEntries(
      (blockedPlan.unplaced ?? []).map((u) => [
        u.key,
        u.kind === "item" &&
        u.options.some((o) => o.value === "move-to-storage")
          ? "move-to-storage"
          : u.options[0]!.value,
      ]),
    );
    run(admin.session, (ctx) =>
      ctx.db.shipRepairBay.insert(stock("bay-goes", removableMount!.id)),
    );
    expect(
      plan({
        ...{ do: "design", kind: "ship", id: admin.shipId },
        ...{ design: bpRemoved, expectedRevision: revNow, placements },
      }).warnings.join(),
    ).toMatch(/drone bay .*Patch kit ×6/i);
    const appliedRemoved = does({
      do: "design",
      kind: "ship",
      id: admin.shipId,
      design: bpRemoved,
      expectedRevision: revNow,
      placements,
    });

    // Crew moved safely to spawn; removed fitting uninstalled; item from removed locker kept its exact UUID!
    const movedChar = db().character.id.find(admin.characterId);
    expect([movedChar.localX, movedChar.localY]).not.toEqual(blockedSpot);
    expect(db().constructionFlightFitting.id.find(removedFitId)).toBeFalsy();
    if (lockerBItemId) {
      const relocatedItem = db().inventoryItem.id.find(lockerBItemId);
      expect(relocatedItem).toBeTruthy();
      expect(relocatedItem.containerId).not.toBe("");
    }

    // Undo restores the removed fitting UUID, exact crew spot, and original locker!
    undo(appliedRemoved.operationId);
    expect(db().constructionFlightFitting.id.find(removedFitId)).toBeTruthy();
    expect(db().character.id.find(admin.characterId)).toMatchObject({
      localX: blockedSpot[0],
      localY: blockedSpot[1],
    });
    void undoneClean;
  });
});
