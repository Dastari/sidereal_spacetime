/** Changing the world from developer mode (#876), against the real module. */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import * as worldModule from "./index";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationCameras } from "@sidereal/content/station-cameras";
import { stationServicesOf } from "@sidereal/content/station-services";
import { parseStationPlanBlueprint } from "@sidereal/sim/station-draft";
import { stationStructureFor } from "./station-plans";
import { stationPower } from "./station-power";
import type {
  DeveloperChange,
  DeveloperDone,
  DeveloperPlan,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import { setUpShelves } from "./station-economy";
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

    // Published revision is listed in World station designs, while live station is still on rev 1
    const designs = readDeveloperAnswer(
      worldModule.developerDesigns(asked(admin), {}),
    ) as { station: Array<{ id: string; name: string }> };
    const pubDesign = designs.station.find((s) => s.id === "keystone@1000001");
    expect(pubDesign?.name).toBe("Keystone (Dev rev 1)");
    expect(host().planRevision).toBe(1);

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

    // 2. Refused while someone is aboard the station
    const wing = KEYSTONE_PLAN.wings.find((w) => w.id === wharf.wing)!;
    const turn = (wing.angleDeg * Math.PI) / 180;
    const aboard = does({
      do: "stand",
      id: player.characterId,
      to: {
        vesselId: id!,
        deck: wharf.deck,
        x: wing.origin[0] + Math.cos(turn) * cx - Math.sin(turn) * cy,
        y: wing.origin[1] + Math.sin(turn) * cx + Math.cos(turn) * cy,
      },
    });
    expect(refused(applyChange)).toMatch("Player");
    undo(aboard.operationId);

    // 3. Refused while a berth is taken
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
    expect(refused(applyChange)).toMatch("docked");
    db().stationBerthClaim.shipId.delete(player.shipId);

    // 4. Refused while a production line is installed on the station
    db().factoryLine.insert({
      id: "line-block-test",
      instanceId: id!,
      deckId: "deck-2",
      designId: "smelter",
      name: "Test line",
      x: 0,
      y: 0,
      layoutJson: "{}",
      createdMicros: 1n,
    });
    expect(refused(applyChange)).toMatch("production lines");
    db().factoryLine.id.delete("line-block-test");

    // 5. Clear station: pre-confirm plan lists exact changes + public warning
    const preview = plan(applyChange);
    expect(preview.blocked).toBeUndefined();
    expect(preview.lines.join("\n")).toContain("Dev rev 1");
    expect(preview.lines.join("\n")).toContain("The Main Wharf");
    expect(preview.lines.join("\n")).toContain("MAIN WHARF");
    expect(preview.warnings.length).toBeGreaterThan(0);

    // 6. Apply revision: updates live stationPlanHost, writes audit record, resolves new layout
    const applied = does(applyChange);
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
    expect(parsedForPlayer.baseRevision).toBe(1);
    expect(parsedForPlayer.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "The Main Wharf",
    );
    // Shipped revision 1 is never served over the published-plan procedure.
    expect(
      worldModule.publishedStationPlan(asked(player), {
        planId: "keystone",
        planRevision: 1,
      }),
    ).toBe("");
    // Hidden ("off") station is NOT delivered to a normal player, but IS delivered to a developer.
    const rowNow = host();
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
    ).toBe(playerCanonical);
    db().stationPlanHost.stationId.update({ ...rowNow, stage: "public" });

    const auditRow = db().shipOperatorOperation.operationId.find(
      applied.operationId,
    );
    expect(auditRow).toBeTruthy();
    expect(auditRow.kind).toBe("developer-live");

    // 7. Undo reverts cleanly back to Shipped rev 1 via writeStation with its own audit record
    undo(applied.operationId);
    expect(host().planRevision).toBe(1);
    expect(
      stationStructureFor(db(), host())?.plan.rooms.find(
        (r) => r.id === "wharf",
      )?.name,
    ).toBe("The Wharf");
    expect(history()[0]?.undoes).toBe(applied.operationId);
  });
});
