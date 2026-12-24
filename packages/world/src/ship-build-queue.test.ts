import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { partMaterials } from "@sidereal/content/ship-materials";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipsAtCounter } from "./ship-build";
import { ownShipBuildQueue, shipBuildMode } from "./ship-build-queue";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { placeOnStation } from "./station-plan-host";
import { keepFreight } from "./station-freight";

const STATION = "queue-keystone";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let otherSession: ReturnType<typeof world.connectDevPlayer>;
let me: string, S: string;
let ops = 0;

const db = () => world.harness.db as any;
const operator = (run: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const nowMicros = () =>
  world.harness.withReducerTx(
    world.operatorAuth,
    (ctx) => ctx.timestamp.microsSinceUnixEpoch,
  );
const advanceTo = (target: bigint) => {
  const cur = nowMicros();
  if (target > cur) world.advanceMicros(target - cur);
};
const instance = () => db().constructionInstance.id.find(S);
const freightQty = (id: string) =>
  [...db().stationFreight.by_character.filter(me)].find(
    (r: any) => r.definitionId === id && r.stationId === STATION,
  )?.quantity ?? 0;

const BUNK_MATS = partMaterials("crew-bunk.sm", 145);
const BUNK_ORDER: VesselCommand[] = [
  { do: "remove", id: "locker-a" },
  { do: "remove", id: "locker-b" },
  { do: "move", id: "table", at: [5.9, 1] },
  {
    do: "place",
    id: "q-bunk",
    what: "crew-bunk.sm",
    at: [6, 3],
    turn: "starboard",
  },
];

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("queue-builder");
  ({ characterId: me, shipId: S } = world.enterPlayer(session, "QueueBuilder"));
  otherSession = world.connectDevPlayer("other-watcher");
  world.enterPlayer(otherSession, "OtherWatcher");

  // Place a cargo crate in the hold so we can verify crate material sourcing too.
  const { deckId } = db().gameShipAccess.shipId.find(S);
  for (
    let i = 0;
    ![...db().shipCargoContainer.by_ship.filter(S)].length && i < 1600;
    i++
  ) {
    const { revision } = db().ship.id.find(S);
    try {
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.placeCargoContainer(ctx, {
          shipId: S,
          deckId,
          sizeClass: "cargo-crate-quarter",
          quarterTurns: 0,
          x: (i % 40) - 20,
          y: 0.5 - Math.floor(i / 40),
          label: "BuildStores",
          expectedRevision: revision,
          operationId: `q-crate-${i}`,
        }),
      );
    } catch {
      continue;
    }
  }
  expect([...db().shipCargoContainer.by_ship.filter(S)]).toHaveLength(1);

  const layout = shopLayout(
    { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
    stationShop(SHIP_BUILD_SHOP_ID)!,
  )!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  const berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
  const entryId = shipPrefabBinding(db(), S)!.eva!.entries[0]!.id;
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      stationId: STATION,
      planId: KEYSTONE_PLAN.id,
      name: "Keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, S) as any).systemId,
      factionId: "",
      x: 5_000,
      y: 5_000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    });
    ctx.db.stationBerthClaim.insert({
      shipId: S,
      stationId: STATION,
      berthKey: `${STATION}/${berth.id}`,
      berthId: berth.id,
      wantedBerthId: "",
      entryId,
      kind: "collar",
      characterId: me,
      phase: "docked",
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
      queuedMicros: 0n,
      expiresMicros: 0n,
      phaseMicros: 0n,
      revision: 1n,
    });
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
  });
}, 120_000);

const counter = (): ShipsAtCounter =>
  JSON.parse(world.harness.withReducerTx(session.auth, shipsAtCounter));

it("defaults to instant mode and switches cleanly via audited operator reducer (#986)", () => {
  expect(shipBuildMode(db())).toBe("instant");
  expect(counter().buildMode).toBe("instant");
  // Queue refuses while server is in instant mode.
  const startArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    operationId: `denied-${++ops}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, startArgs),
    ),
  ).toThrow(/not enabled/i);
  // Non-operator cannot flip the switch.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.operatorSetShipBuildMode(ctx, {
        operationId: `bad-op-${++ops}`,
        mode: "queue",
      }),
    ),
  ).toThrow();
  // Operator flips to queue mode.
  operator((ctx) =>
    worldModule.operatorSetShipBuildMode(ctx, {
      operationId: `mode-queue-${++ops}`,
      mode: "queue",
    }),
  );
  expect(shipBuildMode(db())).toBe("queue");
  expect(counter().buildMode).toBe("queue");
}, 120_000);

it("requires all materials up front, reserves across all 4 sources, and refunds unbuilt on cancel", () => {
  const [matA, qtyA] = Object.entries(BUNK_MATS)[0]!;
  const [matB, qtyB] = Object.entries(BUNK_MATS)[1]!;
  // Missing material refuses with zero writes.
  const missingArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    operationId: `missing-${++ops}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, missingArgs),
    ),
  ).toThrow(/Missing material/);
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();

  // Spread required materials across all 4 sources:
  // 1) Station freight, 2) Ship hold socket container, 3) Crate aboard, 4) Personal pockets.
  const holdId = [...db().instanceInventoryBinding.by_instance.filter(S)][0]!
    .containerId;
  const crateId = [...db().shipCargoContainer.by_ship.filter(S)][0]!.id;
  const pocketId = [...db().inventoryContainer.by_character.filter(me)].find(
    (c: any) => c.kind === "grid",
  )!.id;

  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    // Put part of matA in station freight, part in ship hold, part in crate, part in personal pockets!
    const freightA = Math.max(1, qtyA - 30);
    keepFreight(ctx, actor, STATION, matA, "common", freightA, Infinity);
    ctx.db.inventoryItem.insert({
      id: "src-hold-a",
      characterId: "",
      definitionId: matA,
      containerId: holdId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    ctx.db.inventoryItem.insert({
      id: "src-crate-a",
      characterId: "",
      definitionId: matA,
      containerId: crateId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    ctx.db.inventoryItem.insert({
      id: "src-inv-a",
      characterId: me,
      definitionId: matA,
      containerId: pocketId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    keepFreight(ctx, actor, STATION, matB, "common", qtyB, Infinity);
  });

  // Start queue: station dock lends 4 small drones, all material reserved in one step.
  const startArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    operationId: `start-cancel-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, startArgs),
  );
  const q = db().shipBuildQueue.shipId.find(S)!;
  expect(q).toMatchObject({
    shipId: S,
    stationId: STATION,
    droneTier: "small",
    droneCount: 4,
    currentStep: 0,
    status: "active",
  });
  // All 4 sources were drawn down atomically.
  expect(freightQty(matA)).toBe(0);
  expect(freightQty(matB)).toBe(0);
  expect(db().inventoryItem.id.find("src-hold-a")).toBeNull();
  expect(db().inventoryItem.id.find("src-crate-a")).toBeNull();
  expect(db().inventoryItem.id.find("src-inv-a")).toBeNull();

  // Filtered view exposes queue ONLY to its owner, never to another player.
  const mine = world.harness.withReducerTx(session.auth, (ctx) =>
    ownShipBuildQueue(ctx),
  );
  const theirs = world.harness.withReducerTx(otherSession.auth, (ctx) =>
    ownShipBuildQueue(ctx),
  );
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ shipId: S, droneCount: 4, currentStep: 0 });
  expect(theirs).toEqual([]);

  // While a queue is running, instant changeShip is blocked cleanly.
  const blockedArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    expectedCredits: 0n,
    operationId: `blocked-instant-${++ops}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.changeShip(ctx, blockedArgs),
    ),
  ).toThrow(/build queue is already running/i);

  // Advance through the first removal step only, then cancel before the bunk is built.
  const wake0 = db().shipBuildWake.shipId.find(S)!;
  advanceTo(q.stepFinishesMicros + 1n);
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wake0 }));
  const qAfterStep0 = db().shipBuildQueue.shipId.find(S)!;
  expect(qAfterStep0.currentStep).toBe(1);
  // First step removed locker-a -> locker-a is already gone and its material returned.
  expect(
    shipPrefabBinding(db(), S)!.doc.fixtures?.some((f) => f.id === "locker-a"),
  ).toBe(false);

  // Cancel mid-queue: gives back 100% of reserved materials for the unbuilt bunk!
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      shipId: S,
      operationId: `cancel-${++ops}`,
    }),
  );
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(db().shipBuildWake.shipId.find(S)).toBeNull();
  expect(freightQty(matA)).toBeGreaterThanOrEqual(qtyA);
  expect(freightQty(matB)).toBeGreaterThanOrEqual(qtyB);
}, 120_000);

it("finishes piece by piece while offline/restarted and requires a powered drone bay away from station", () => {
  // Queue the remaining changes (remove locker-b, move table, install bunk).
  const remainingOrder: VesselCommand[] = [
    { do: "remove", id: "locker-b" },
    { do: "move", id: "table", at: [5.9, 1] },
    {
      do: "place",
      id: "q-bunk-2",
      what: "crew-bunk.sm",
      at: [6, 3],
      turn: "starboard",
    },
  ];
  const args = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(remainingOrder),
    operationId: `finish-all-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, args),
  );

  // Step through every wake (simulating offline progression — operator/scheduler only, no player input).
  let guard = 0;
  while (db().shipBuildQueue.shipId.find(S) && guard++ < 10) {
    const q = db().shipBuildQueue.shipId.find(S)!;
    const wake = db().shipBuildWake.shipId.find(S)!;
    // Early wake before finish time does NOT advance the step.
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
    expect(db().shipBuildQueue.shipId.find(S)!.currentStep).toBe(q.currentStep);
    // Wake at finish time commits exactly one piece.
    advanceTo(q.stepFinishesMicros + 1n);
    const nextWake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: nextWake }));
  }
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(
    shipPrefabBinding(db(), S)!.doc.mounts.filter(
      (m) => m.component === "crew-bunk.sm",
    ),
  ).toHaveLength(2);

  // Away from station: remove berth claim -> refuses without a drone bay!
  operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(S));
  const fieldCmd: VesselCommand[] = [
    {
      do: "place",
      id: "field-stool",
      what: "cabin.stool",
      at: [5.0, 1.0],
      turn: "port",
    },
  ];
  const fieldNoBayArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(fieldCmd),
    operationId: `field-no-bay-${++ops}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, fieldNoBayArgs),
    ),
  ).toThrow(/drone bay/i);

  // Install a powered drone-bay.md with 2 loaded repair drones + stock materials in ship hold.
  const holdId = [...db().instanceInventoryBinding.by_instance.filter(S)][0]!
    .containerId;
  operator((ctx) => {
    ctx.db.shipPowerDevice.insert({
      id: "test-bay-dev",
      shipId: S,
      mountId: "mount:test-bay",
      definition: "ship-components-v1@1/drone-bay.md@1",
      energyJ: 0,
      running: true,
      issuedMicros: 0n,
    });
    ctx.db.shipRepairBay.insert({
      deviceId: "test-bay-dev",
      shipId: S,
      mountId: "mount:test-bay",
      enabled: true,
      stateJson: JSON.stringify({
        stock: {},
        bench: { facility: "fabricator_sm" },
        bay: {
          origin: [0, 0, 0],
          rangeM: 25,
          slots: 2,
          activeKw: 20,
          drones: [{ slot: 0 }, { slot: 1 }],
        },
      }),
      revision: 1n,
    });
    for (const [idx, mat] of ["alloy-sheet", "metal-frame"].entries()) {
      ctx.db.inventoryItem.insert({
        id: `field-mat-${idx}`,
        characterId: "",
        definitionId: mat,
        containerId: holdId,
        equipmentSlot: "",
        x: idx,
        y: 0,
        rotated: false,
        quantity: 20,
      });
    }
  });
  const fieldStartArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(fieldCmd),
    operationId: `field-with-bay-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, fieldStartArgs),
  );
  const fq = db().shipBuildQueue.shipId.find(S)!;
  expect(fq).toMatchObject({
    shipId: S,
    stationId: "",
    droneTier: "small",
    droneCount: 2,
    status: "active",
  });
  // Cut power -> wake pauses cleanly with paused_no_power instead of building.
  const powerRev = instance().revision;
  operator((ctx) => {
    const existing = ctx.db.shipPowerLevel.shipId.find(S);
    if (existing)
      ctx.db.shipPowerLevel.shipId.update({
        ...existing,
        brownout: true,
        corePowered: false,
      });
    else
      ctx.db.shipPowerLevel.insert({
        shipId: S,
        brownout: true,
        corePowered: false,
        dark: false,
        inputHash: "",
        instanceRevision: powerRev,
        supplyJson: "{}",
      });
  });
  advanceTo(fq.stepFinishesMicros + 1n);
  const wakeNoPower = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeNoPower }));
  expect(db().shipBuildQueue.shipId.find(S)).toMatchObject({
    status: "paused_no_power",
    currentStep: 0,
  });
  // Restore power -> wake completes the stool cleanly!
  operator((ctx) => {
    const existing = ctx.db.shipPowerLevel.shipId.find(S)!;
    ctx.db.shipPowerLevel.shipId.update({
      ...existing,
      brownout: false,
      corePowered: true,
    });
  });
  advanceTo(
    db().shipBuildQueue.shipId.find(S)!.stepFinishesMicros + 20_000_000n,
  );
  const wakeResumed = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeResumed }));
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(
    shipPrefabBinding(db(), S)!.doc.fixtures?.some(
      (f) => f.design === "cabin.stool",
    ),
  ).toBe(true);
}, 120_000);
