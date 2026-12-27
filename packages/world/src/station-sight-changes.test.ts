import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { berthFrame } from "@sidereal/sim/station-docking";
import { hatchRoomId, stationHatches } from "@sidereal/sim/station-airlock";
import {
  registerPublishedStationPlan,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { saveCharacter } from "./character-place";
import { putRows, takeRows } from "./developer-rows";
import { operatorPlaceFactoryLine, operatorPlaceStation } from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { stationPassages } from "./station-passages";
import {
  placeInStationRoom,
  placeOnStation,
  stepStationActor,
} from "./station-plan-host";
import {
  dropBerthClaim,
  dropHatch,
  openForSight,
  renewStationSights,
  saveBerthClaim,
  saveHatch,
} from "./station-sight-changes";
import { stationPlaceOf } from "./station-visit";
import {
  callLift,
  checkStationSights,
  closeGate,
  lockDoor,
  stepStationWaysFor,
} from "./station-ways";
import { show } from "./view-scenario-test-support";

const stationId = "test-keystone";
/** Alice and Bob on the station. `run` is one transaction: at its end every row is right. */
function pair() {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const [alice, bob] = ["Alice", "Bob"].map((name) => {
    const player = w.connectDevPlayer(name);
    return { ...player, id: w.enterPlayer(player, name).characterId };
  }) as [never, never] as {
    id: string;
    auth: ReturnType<typeof w.connectDevPlayer>["auth"];
  }[];
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    operatorPlaceStation(ctx, {
      ...{ operationId: "place-keystone", stationId, planId: "keystone" },
      ...{ planRevision: 3, name: "Keystone", factionId: "federation" },
      ...{
        systemId: ctx.db.worldAdmission.characterId.find(alice!.id)!.systemId,
      },
      ...{ stage: "public", x: 5000, y: 5000, heading: 0 },
    });
    for (const { id } of [alice!, bob!])
      expect(placeInStationRoom(ctx, id, stationId, "general")).toBe(true);
    ctx.db.stationTester.insert({
      owner: ctx.db.character.id.find(alice!.id)!.owner,
      addedMicros: 1n,
      visitor: false,
    });
  });
  type Ctx = Parameters<Parameters<typeof w.harness.withReducerTx>[1]>[0];
  const sight = (id = alice!.id) =>
    w.harness.db.stationSight.characterId.find(id)!;
  /** Characters whose row is written while `change` runs. */
  const written = (ctx: Ctx, change: (ctx: Ctx) => void) => {
    const { stationSight } = ctx.db,
      who: string[] = [];
    const note =
      (write: (row: never) => unknown) => (row: { characterId: string }) => {
        who.push(row.characterId);
        return write(row as never);
      };
    const db = Object.create(ctx.db, {
      stationSight: {
        value: {
          ...stationSight,
          iter: () => stationSight.iter(),
          insert: note((row) => stationSight.insert(row)),
          characterId: {
            find: (id: string) => stationSight.characterId.find(id),
            delete: (id: string) => stationSight.characterId.delete(id),
            update: note((row) => stationSight.characterId.update(row)),
          },
        },
      },
    });
    change(Object.assign(Object.create(ctx), { db }));
    return who;
  };
  const run = (change: (ctx: Ctx) => void, by = w.operatorAuth) =>
    w.harness.withReducerTx(by, (ctx) => {
      const who = written(ctx, change);
      const here = stationPlaceOf(ctx, alice!.id)!;
      expect(openForSight(ctx.db, stationId, here.station)).toEqual(
        stationPassages(ctx, stationId).doors,
      );
      // The check of the second finds nothing to do.
      expect(written(ctx, (again) => checkStationSights(again.db))).toEqual([]);
      return who;
    });
  const stand = (id: string, deck: number, x: number, y: number) =>
    run((ctx) =>
      expect(placeOnStation(ctx, id, stationId, { deck, x, y })).toBe(true),
    );
  const steps = (n: number, by: (ctx: Ctx) => void = () => {}) => {
    const who = new Set<string>();
    for (let i = 0; i < n; i++)
      for (const id of run((ctx) => {
        // Half a second at a time.
        const timestamp = {
          ...ctx.timestamp,
          microsSinceUnixEpoch:
            ctx.timestamp.microsSinceUnixEpoch + BigInt(++clock) * 500_000n,
        };
        const late = Object.assign(Object.create(ctx), { timestamp });
        by(late);
        stepStationWaysFor(late, stationId);
      }))
        who.add(id);
    return who;
  };
  let clock = 0;
  return { ...w, alice: alice!, bob: bob!, sight, run, stand, steps };
}
const seen = (row: { roomsJson: string }) =>
  JSON.parse(row.roomsJson) as string[];

test("a door that opens and shuts renews who looks at it and nobody at the other end of the station", () => {
  const { alice, bob, sight, stand, steps, harness } = pair();
  stand(alice.id, 2, 134, 58.5);
  expect(seen(sight())).not.toContain("atrium");
  expect([...steps(2)]).toEqual([alice.id]);
  expect(seen(sight())).toContain("atrium");
  expect(sight(bob.id).roomId).toBe("general");
  stand(alice.id, 2, 134, 50);
  steps(20);
  expect(
    harness.db.stationDoorState.id.find(`${stationId}/atrium--lobby`)?.open,
  ).toBeFalsy();
  expect(seen(sight())).not.toContain("atrium");
});

test("a door without power and one that staff lock leave the rows right", () => {
  const { alice, sight, run, stand, steps, harness } = pair();
  stand(alice.id, 2, 134, 58.5);
  steps(2);
  run((ctx) => {
    const as = Object.assign(Object.create(ctx), {
      sender: ctx.db.character.id.find(alice.id)!.owner,
    });
    lockDoor(as, { doorId: "atrium--lobby", locked: true });
  });
  // Every section is dark: who stands there keeps the door open, and then it shuts behind them.
  run((ctx) => {
    for (const row of [...ctx.db.stationSectionPower.iter()])
      ctx.db.stationSectionPower.id.update({
        ...row,
        ...{ level: "emergency", motion: false, reason: "breaker" },
      });
  });
  steps(4);
  stand(alice.id, 2, 134, 50);
  steps(20);
  expect(
    [...harness.db.stationDoorState.iter()].filter(({ open }) => open),
  ).toEqual([]);
  expect(seen(sight())).not.toContain("atrium");
});

test("a lift that leaves hides its rider from everybody and everybody from its rider", () => {
  const { alice, bob, sight, run, stand, steps, harness } = pair();
  const liftId = "l1-lift-2",
    lift = () => harness.db.stationLiftState.id.find(`${stationId}/${liftId}`);
  const call = (deck: number) =>
    run((ctx) => {
      callLift(
        Object.assign(Object.create(ctx), {
          sender: ctx.db.character.id.find(alice.id)!.owner,
        }),
        { liftId, deck },
      );
    });
  const inCabin = () =>
    harness.db.stationVisit.characterId.find(alice.id)?.linkId === liftId;
  stand(alice.id, 3, 114.4, 92);
  call(3);
  for (let i = 0; i < 20 && lift()?.phase !== "open"; i++) steps(1);
  expect(lift()?.phase).toBe("open");
  // Into the cabin: the row is right in the step in which they are in it.
  for (let i = 0, inside = 0; i < 60 && inside < 8; i++) {
    run((ctx) => {
      stepStationActor(
        ctx,
        ctx.db.character.id.find(alice.id)!,
        { dx: 1, dy: 0, sprint: false },
        0.05,
      );
    });
    if (inCabin()) inside++;
  }
  expect(inCabin()).toBe(true);
  expect(JSON.parse(sight().seenRoomsJson)).not.toEqual([]);
  call(1);
  const who = new Set<string>(),
    phases = new Set<string>();
  const there = () => lift()?.phase === "open" && lift()?.toDeck === 1;
  for (let i = 0; i < 80 && !there(); i++) {
    for (const id of steps(1)) who.add(id);
    phases.add(lift()!.phase);
    if (lift()!.phase === "moving")
      expect([seen(sight()), sight().seenRoomsJson]).toEqual([[], "[]"]);
  }
  expect([...phases]).toEqual(expect.arrayContaining(["moving", "open"]));
  expect(sight().deck).toBe(1);
  expect(seen(sight())).not.toEqual([]);
  expect(who).toEqual(new Set([alice.id]));
  expect(sight(bob.id).roomId).toBe("general");
});

test("a hatch and the ship behind it open and shut the way for who stands there, in the same transaction", () => {
  const { alice, bob, sight, run } = pair();
  let berthId = "",
    room = "";
  run((ctx) => {
    const { station } = stationPlaceOf(ctx, alice.id)!,
      hatch = stationHatches(station.plan)[0]!,
      { at, out } = berthFrame(station.plan, hatch);
    ({ id: berthId, room } = hatch);
    ctx.db.stationVisit.characterId.update({
      ...ctx.db.stationVisit.characterId.find(alice.id)!,
      deck: station.plan.rooms.find(({ id }) => id === room)!.deck,
    });
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(alice.id)!,
      localX: at[0] + out[0] * 1.2,
      localY: at[1] + out[1] * 1.2,
    });
  });
  const looks = () => [seen(sight()), JSON.parse(sight().seenRoomsJson)];
  const chamber = hatchRoomId(berthId);
  const shut = () => expect(looks()).toEqual([[chamber], [chamber]]),
    open = () => {
      expect(seen(sight())).toContain(room);
      expect(looks()[1]).toEqual([chamber, room]);
    };
  shut();
  const hatch = {
    ...{ key: `${stationId}/${berthId}`, stationId, berthId, phase: "open" },
    ...{ direction: "", characterId: "", sinceMicros: 0n, clearMicros: 0n },
    revision: 1n,
  };
  expect(run((ctx) => saveHatch(ctx.db, hatch))).toEqual([alice.id]);
  open();
  expect(run((ctx) => dropHatch(ctx.db, hatch))).toEqual([alice.id]);
  shut();

  // Bob's ship is at the berth and puts its collar on.
  const shipId = "ship-at-the-hatch";
  let claim!: Parameters<typeof saveBerthClaim>[1];
  run((ctx) => {
    const own = [...ctx.db.constructionInstance.iter()][0]!;
    ctx.db.constructionInstance.insert({ ...own, id: shipId });
    claim = {
      ...{ shipId, stationId, characterId: bob.id, berthId },
      ...{ berthKey: `${stationId}/${berthId}`, wantedBerthId: "" },
      ...{ entryId: "", kind: "collar", phase: "clamping", clearance: "" },
      ...{ collarM: 3, shiftM: 0, collarOut: false, doorOpened: false },
      ...{ toX: 0, toY: 0, toHeading: 0, fromX: 0, fromY: 0, fromHeading: 0 },
      ...{ moveSeconds: 0, queuedMicros: 0n, phaseMicros: 0n },
      ...{ expiresMicros: 0n, revision: 1n },
    } as never;
    saveBerthClaim(ctx.db, claim);
  });
  shut();
  const docked = { ...claim, phase: "docked", collarOut: true };
  expect(run((ctx) => saveBerthClaim(ctx.db, docked))).toEqual([alice.id]);
  open();
  // Something of the ship that nobody sees through.
  expect(
    run((ctx) => saveBerthClaim(ctx.db, { ...docked, expiresMicros: 9n })),
  ).toEqual([]);
  run((ctx) => saveBerthClaim(ctx.db, { ...docked, phase: "releasing" }));
  shut();
  run((ctx) => saveBerthClaim(ctx.db, docked));
  run((ctx) => dropBerthClaim(ctx.db, shipId));
  shut();
  // An operator puts it back, and takes it away again.
  run((ctx) =>
    putRows(ctx, [{ table: "stationBerthClaim", row: docked as never }]),
  );
  open();
  run((ctx) =>
    takeRows(
      ctx,
      "take-away",
      new Map([
        [
          "stationBerthClaim",
          [ctx.db.stationBerthClaim.shipId.find(shipId)! as never],
        ],
      ]),
    ),
  );
  shut();
});

test("machines and gates stop feet, not eyes", () => {
  const { alice, sight, run, stand, harness, operatorAuth } = pair();
  run((ctx) => {
    expect(placeInStationRoom(ctx, alice.id, stationId, "factory")).toBe(true);
  });
  const before = sight();
  harness.withReducerTx(operatorAuth, (ctx) =>
    operatorPlaceFactoryLine(ctx, {
      operationId: "place-line",
      instanceId: stationId,
      designId: "keystone-iron",
    }),
  );
  run(() => {});
  expect(sight()).toEqual(before);
  let gate!: { id: string; deck: number; at: readonly [number, number] };
  run((ctx) => {
    const { station } = stationPlaceOf(ctx, alice.id)!,
      [id, { wing, deck, a }] = [...stationWaysOf(station).gates][0]!,
      at = station.plan.wings.find((w) => w.id === wing)!;
    gate = { id, deck, at: wingToStation(at, a) };
  });
  stand(alice.id, gate.deck, gate.at[0] + 1.5, gate.at[1] + 1.5);
  expect(
    run((ctx) =>
      closeGate(
        Object.assign(Object.create(ctx), {
          sender: ctx.db.character.id.find(alice.id)!.owner,
        }),
        { gateId: gate.id, closed: true },
      ),
    ),
  ).toEqual([]);
  expect([...harness.db.stationGateState.iter()]).toMatchObject([
    { closed: true },
  ]);
});

test("another revision of the plan makes the old rows nobody's answer and renews them", () => {
  const { alice, bob, run, harness } = pair();
  const { plan } = stationStructure("keystone", 3)!;
  registerPublishedStationPlan({ ...plan, revision: 4 }, 3);
  const host = harness.db.stationPlanHost.stationId.find(stationId)!;
  const revision = (planRevision: number) =>
    run((ctx) => {
      ctx.db.stationPlanHost.stationId.update({ ...host, planRevision });
      renewStationSights(ctx.db, stationId);
    });
  expect(revision(4)).toEqual(expect.arrayContaining([alice.id, bob.id]));
});

const views = [
  "visibleStationShops",
  "visibleShopShelves",
  "visibleRackSlots",
  "visibleStationCargo",
  "visibleFactoryLines",
  "visibleStationDoors",
  "visibleStationLifts",
  "visibleStationGates",
  "visibleCrewPresentation",
  "visibleCombatActions",
  "visibleActiveEffects",
  "visibleCrewStance",
  "visibleCrewWork",
  "visibleCrewCarry",
];
test("a view reads no row of a door, lift, hatch or berth that its reader cannot see", () => {
  const { alice, sight, steps, stand, bob, harness } = pair();
  // Bob holds a door open at the other end of the station.
  stand(bob.id, 2, 134, 58.5);
  steps(2);
  const raw = harness.viewContext(alice.auth),
    { station } = harness.withReducerTx(alice.auth, (ctx) => ({
      station: stationPlaceOf(ctx, alice.id)!.station,
    })),
    { doorways, shafts } = stationWaysOf(station),
    rooms = seen(sight()),
    near = new Set(
      [
        ...[...doorways]
          .filter(([, { door }]) =>
            rooms.some((r) => r === door.a || r === door.b),
          )
          .map(([id]) => id),
        ...[...shafts]
          .filter(([, { link }]) =>
            link.stops.some((s) => rooms.includes(s.room)),
          )
          .map(([id]) => id),
      ].map((id) => `${stationId}/${id}`),
    );
  expect(near.has(`${stationId}/atrium--lobby`)).toBe(false);
  const asked: string[] = [];
  const watched = (name: "stationDoorState" | "stationLiftState") => ({
    value: {
      ...raw.db[name],
      id: {
        find: (id: string) => {
          if (!near.has(id)) asked.push(id);
          return raw.db[name].id.find(id as never);
        },
      },
      by_station: {
        filter: () => {
          asked.push(`all of ${name}`);
          return [];
        },
      },
    },
  });
  const none = (name: string) => ({
    get() {
      asked.push(name);
      return undefined;
    },
  });
  const ctx = {
    ...raw,
    db: Object.create(raw.db, {
      stationDoorState: watched("stationDoorState"),
      stationLiftState: watched("stationLiftState"),
      stationHatch: none("stationHatch"),
      stationBerthClaim: none("stationBerthClaim"),
    }),
  };
  for (const name of views) {
    expect(show(name, ctx), name).toMatch(/^\[/);
    expect(asked, name).toEqual([]);
  }
});

test("nobody writes a door, lift, hatch or claim past station-sight-changes.ts", () => {
  const TABLES =
    /(?<!Tables)\.(stationDoorState|stationLiftState|stationHatch|stationBerthClaim)\b(.{0,30})/gs;
  // Looked for by a key or a station, counted, or asked whether the table is there.
  const READ =
    /^[?!]?(\.by_station\b|\.iter\(|\.count\(|\.\w+\??\s*\.find\(|\)|\|\||\s|;)/;
  const found = readdirSync(import.meta.dirname)
    .filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.includes("test") &&
        file !== "station-sight-changes.ts",
    )
    .flatMap((file) => {
      const text = readFileSync(`${import.meta.dirname}/${file}`, "utf8");
      return [...text.matchAll(TABLES)]
        .filter(([, , after]) => !READ.test(after!.trimStart()))
        .map(([, name, after]) => `${file} ${name}${after!.match(/^\S*/)![0]}`);
    });
  // These run inside `changeSight`: `saveDoor`, `saveLift` and the step. The others are reads.
  expect(found.sort()).toEqual([
    "station-ways.ts stationDoorState,",
    "station-ways.ts stationDoorState,",
    "station-ways.ts stationDoorState.id.delete(keyOf(stationId,",
    "station-ways.ts stationLiftState,",
    "station-ways.ts stationLiftState,",
  ]);
});
