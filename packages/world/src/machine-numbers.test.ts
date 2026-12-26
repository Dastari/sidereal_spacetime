/** Factory machines as developer mode publishes them (#876), against the real module. */
import { beforeEach, expect, test } from "vitest";
import {
  machineNumbers,
  shippedMachineNumbers,
} from "@sidereal/content/machine-numbers";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import type {
  DefinitionDetail,
  DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import { settleLine } from "./factory-lines";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const LINE = "keystone-test/keystone-iron",
  SMELTER = shippedMachineNumbers("smelter");
let world: WorldTestContext, admin: TestSession;
let operations = 0;
const op = () => "machine-test-" + String(++operations).padStart(4, "0");
type Module = typeof worldModule;
const operator = <K extends keyof Module>(name: K, args: object) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    (worldModule[name] as any)(ctx, { operationId: op(), ...args });
  });
const as = (name: keyof Module, args: object) =>
  world.harness.withReducerTx(admin.auth, (ctx) => {
    (worldModule[name] as any)(ctx, { operationId: op(), ...args });
  });
const ask = <T>(call: (ctx: any) => string) =>
  readDeveloperAnswer<T>(call(world.harness.procedureContext(admin.auth)));
const db = () => world.harness.db;
const row = (id = "smelter") =>
  ask<DefinitionRow[]>((ctx) =>
    worldModule.developerDefinitions(ctx, { kind: "facility" }),
  ).find((d) => d.id === id)!;
function draft(changes: object, definitionId = "smelter") {
  as("saveDefinitionDraft", {
    ...{ kind: "facility", definitionId },
    payloadJson: JSON.stringify({ ...SMELTER, ...changes }),
    expectedRevision: BigInt(row(definitionId)?.revision ?? 0),
  });
}
function publish(changes: object) {
  draft(changes);
  const { revision, draftSha256 } = row();
  as("publishDefinition", {
    ...{ kind: "facility", definitionId: "smelter" },
    expectedRevision: BigInt(revision),
    expectedDraftSha256: draftSha256,
  });
}
/** The line as it is now; undefined: it cannot go on. */
const look = () => {
  let floor: ReturnType<typeof settleLine>;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    floor = settleLine(ctx, LINE);
  });
  return floor;
};
const ingots = () => {
  look();
  return [
    ...db().inventoryItemMembership.by_container.filter(LINE + "/goods"),
  ].reduce(
    (n, { itemId }) => n + (db().inventoryItem.id.find(itemId)!.quantity ?? 1),
    0,
  );
};
/** What the line makes in this time. */
const makes = (seconds: number) => {
  const before = ingots();
  world.advanceMicros(BigInt(seconds) * 1_000_000n);
  return ingots() - before;
};
const loadW = () => db().factoryLoad.lineId.find(LINE)!.loadW;

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  admin = world.connectDevPlayer("Admin");
  world.enterPlayer(admin, "Admin");
  operator("operatorPlaceStation", {
    ...{ stationId: "keystone-test", planId: "keystone", planRevision: 3 },
    systemId: [...db().worldSystem.iter()][0]!.id,
    ...{ name: "Keystone", factionId: "", x: 0, y: 0, heading: 0 },
    stage: "testers",
  });
  operator("operatorPlaceFactoryLine", {
    ...{ instanceId: "keystone-test", designId: "keystone-iron" },
  });
  for (const capability of ["definition.write", "definition.publish"])
    operator("operatorSetDefinitionGrant", {
      ...{ principal: admin.identity.toHexString(), kind: "facility" },
      ...{ capability, expiresMicros: 18446744073709551615n, revoked: false },
    });
  operator("operatorSupplyFactoryLine", {
    ...{ lineId: LINE, storeId: "ore" },
    ...{ definitionId: "iron-ore", quantity: 1200 },
  });
  makes(60);
}, 60_000);

test("a published machine counts at once for the ones that stand", () => {
  const [before, slow] = [loadW(), makes(160)];
  expect(slow).toBeGreaterThan(0);
  draft({ speed: 2, powerKw: SMELTER.powerKw + 40 });
  expect(machineNumbers("smelter")).toEqual(SMELTER);
  publish({ speed: 2, powerKw: SMELTER.powerKw + 40 });
  makes(20);
  expect(loadW()).toBe(before + 40_000);
  expect(makes(160)).toBe(2 * slow);
  const browser = world.harness.withReducerTx(admin.auth, (ctx) =>
    (worldModule.publishedItemDefinitions as any)(ctx, {}),
  ) as { kind: string; revision: bigint; payloadJson: string }[];
  expect(
    browser
      .filter(({ kind }) => kind === "facility")
      .map(({ payloadJson }) => JSON.parse(payloadJson).speed),
  ).toEqual([1, 2]);
  expect(
    ask<DefinitionDetail>((ctx) =>
      worldModule.developerDefinition(ctx, { kind: "facility", id: "smelter" }),
    ).uses,
  ).toEqual({ 2: expect.any(Number) });

  as("retireDefinition", {
    ...{ kind: "facility", definitionId: "smelter", revision: 2n },
    expectedRevision: BigInt(row().revision),
  });
  expect(machineNumbers("smelter")).toEqual(SMELTER);
  expect(() =>
    as("retireDefinition", {
      ...{ kind: "facility", definitionId: "smelter", revision: 1n },
      expectedRevision: BigInt(row().revision),
    }),
  ).toThrow(/Cannot retire/);
});

test("a line goes on when a machine gets less room than it holds", () => {
  const run = db().factoryRun.lineId.find(LINE)!,
    full = JSON.parse(run.stateJson);
  full.plants.smelter.output = { "iron-ingot": 60 };
  db().factoryRun.lineId.update({ ...run, stateJson: JSON.stringify(full) });
  publish({ bufferUnits: 20 });
  expect(look()).toBeDefined();
  expect(makes(60)).toBeGreaterThan(20);
});

test("what no recipe fits into, and a machine that is none, are refused", () => {
  expect(() => draft({ bufferUnits: 1 })).toThrow(/largest batch/);
  expect(() => draft({}, "toaster")).toThrow(/needs a model/);
  expect(() => draft({ speed: 0 })).toThrow();
});
