import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { hullHit, deckHits } from "./surface-damage";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import {
  designLineNodes,
  designLines,
  editDesignLines,
} from "@sidereal/sim/vessel-lines";
import { orderCommands, shipOrder } from "@sidereal/sim/ship-order";
import { beforeAll, expect, it, vi } from "vitest";
import * as worldModule from "./index";
import { EXPERIENCE } from "@sidereal/content/progression";
import {
  partMaterials,
  STRUCTURE_MATERIALS,
} from "@sidereal/content/ship-materials";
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
import {
  editVessel,
  hullAddCandidates,
  hullRemoveCandidates,
  hullTileOrientations,
  PLAYER_PROFILE,
  type VesselCommand,
  vesselPieces,
  wallAt,
} from "@sidereal/sim/vessel-edit";
import {
  prefabToShipMetres,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import { walkFrom } from "@sidereal/sim/ship-build-check";
import {
  buildDroneSceneState,
  parseBuildTarget,
} from "@sidereal/sim/ship-build-queue";
import { metresToVoxel } from "@sidereal/sim/ship-voxel-damage";
import { crateInTheWork } from "@sidereal/sim/ship-crates-aboard";
import { addGridCrate } from "./grid-storage-test-fixture";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipsAtCounter } from "./ship-build";
import {
  ownRepairOffer,
  ownStationRepairOffer,
  ownStationRepairReport,
  ownShipBuildQueue,
  shipBuildMode,
} from "./ship-build-queue";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { setUpShelves } from "./station-economy";
import {
  keptWithShip,
  noteShipIssue,
  ownersPart,
  takeKept,
} from "./ship-kept-material";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { devicesOf, tanksOf } from "./ship-running";
import { placeOnStation } from "./station-plan-host";
import { craftedFreight, keepFreight, loadFreight } from "./station-freight";
import { insertPart } from "./ship-parts-kept";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";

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
  // Two small crates take the two cells of the cargo grid, in place of the medium one it comes with.
  operator((ctx) => {
    const [{ id }] = ctx.db.shipCargoContainer.by_ship.filter(S) as any;
    ctx.db.shipCargoContainer.id.delete(id);
    ctx.db.inventoryContainerScope.containerId.delete(id);
    ctx.db.inventoryContainer.id.delete(id);
    addGridCrate(ctx.db, S, "grid-crate");
    addGridCrate(ctx.db, S, "grid-hold", 1);
  });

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

it("defaults to queue mode for players, gates instant refit to developers/testers, and switches via operator reducer (#986)", () => {
  expect(shipBuildMode(db())).toBe("queue");
  expect(counter().buildMode).toBe("queue");
  expect(counter().canInstantBuild).toBe(false);
  // Regular player cannot use instant refit in default queue mode.
  const instantDeniedArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    expectedCredits: 100_000n,
    operationId: `instant-denied-${++ops}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.changeShip(ctx, instantDeniedArgs),
    ),
  ).toThrow(/developers and testers only/i);
  // Non-operator cannot flip the switch.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.operatorSetShipBuildMode(ctx, {
        operationId: `bad-op-${++ops}`,
        mode: "instant",
      }),
    ),
  ).toThrow();
  // Operator can flip to instant mode (and queue refuses while in instant mode).
  operator((ctx) =>
    worldModule.operatorSetShipBuildMode(ctx, {
      operationId: `mode-instant-${++ops}`,
      mode: "instant",
    }),
  );
  expect(shipBuildMode(db())).toBe("instant");
  expect(counter().buildMode).toBe("instant");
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
  // Flip back to queue mode for the rest of the suite.
  operator((ctx) =>
    worldModule.operatorSetShipBuildMode(ctx, {
      operationId: `mode-queue-${++ops}`,
      mode: "queue",
    }),
  );
  expect(shipBuildMode(db())).toBe("queue");
  expect(counter().buildMode).toBe("queue");
}, 120_000);

it("requires all materials up front, reserves across all 3 sources, and refunds unbuilt on cancel", () => {
  const [matA, qtyA] = Object.entries(BUNK_MATS)[0]!;
  const [matB, qtyB] = Object.entries(BUNK_MATS)[1]!;
  // Missing material starts cleanly in paused_missing_material with plain-words source guidance,
  // and cancelling while waiting leaves zero leftover state.
  const missingArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(BUNK_ORDER),
    operationId: `missing-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, missingArgs),
  );
  const waitingRow = db().shipBuildQueue.shipId.find(S)!;
  expect(waitingRow.status).toBe("paused_missing_material");
  expect(waitingRow.statusReason).toMatch(/Waiting for \d+ .+ — .+/);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      shipId: S,
      operationId: `cancel-waiting-${++ops}`,
    }),
  );
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();

  // Spread required materials across all 3 sources: station freight, a crate on the cargo grid and
  // personal pockets. What lies in a locker of the ship does not count (#1241).
  const holdId = [...db().instanceInventoryBinding.by_instance.filter(S)][0]!
    .containerId;
  const crateId = [...db().shipCargoContainer.by_ship.filter(S)].find(
    (c: any) => c.id !== "grid-hold",
  )!.id;
  const pocketId = [...db().inventoryContainer.by_character.filter(me)].find(
    (c: any) => c.kind === "grid",
  )!.id;

  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    // Put part of matA in station freight, part in a locker, part in crate, part in personal pockets!
    const freightA = Math.max(1, qtyA - 20);
    keepFreight(ctx, actor, STATION, matA, "common", freightA, Infinity);
    ctx.db.inventoryItem.insert({
      grade: 1,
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
      grade: 1,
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
      grade: 1,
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
    droneTier: "station",
    droneCount: 4,
    currentStep: 0,
    status: "active",
  });
  // All 3 sources were drawn down atomically; the locker keeps its goods.
  expect(freightQty(matA)).toBe(0);
  expect(freightQty(matB)).toBe(0);
  expect(db().inventoryItem.id.find("src-hold-a")?.quantity).toBe(10);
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

  // While a queue is running, instant changeShip is blocked cleanly even for testers.
  operator((ctx) =>
    ctx.db.stationTester.insert({
      owner: ctx.db.character.id.find(me)!.owner,
      addedBy: ctx.sender,
      addedMicros: 1n,
    }),
  );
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
  operator((ctx) =>
    ctx.db.stationTester.owner.delete(ctx.db.character.id.find(me)!.owner),
  );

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
  expect(
    db().characterSkill.key.find(JSON.stringify([me, "engineering"]))
      ?.experience,
  ).toBe(BigInt(EXPERIENCE.fitPart));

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
  const holdId = "grid-hold";
  operator((ctx) => {
    insertPart(ctx.db, "shipPowerDevice", {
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
        grade: 1,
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
    droneTier: "common",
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
  // Restore power -> first wake resumes from preserved remaining time, next wake commits the stool!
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
  expect(db().shipBuildQueue.shipId.find(S)?.status).toBe("active");
  advanceTo(db().shipBuildQueue.shipId.find(S)!.stepFinishesMicros + 1n);
  const wakeFinish = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeFinish }));
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(
    shipPrefabBinding(db(), S)!.doc.fixtures?.some(
      (f) => f.design === "cabin.stool",
    ),
  ).toBe(true);
}, 120_000);

const installTestDroneBay = (ctx: any) => {
  if (!ctx.db.shipPowerDevice.id.find("test-bay-dev")) {
    insertPart(ctx.db, "shipPowerDevice", {
      id: "test-bay-dev",
      shipId: S,
      mountId: "mount:test-bay",
      definition: "ship-components-v1@1/drone-bay.md@1",
      energyJ: 0,
      running: true,
      issuedMicros: 0n,
    });
  }
  if (!ctx.db.shipRepairBay.deviceId.find("test-bay-dev")) {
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
  }
};

it("preserves crafted provenance on cancel both away from station and through station freight (#1081, #986)", () => {
  // Currently away from station (berth claim was deleted in previous test).
  const holdId = "grid-hold";
  // Clear old hold items first so we know exact pin sources.
  operator((ctx) => {
    installTestDroneBay(ctx);
    for (const item of [...ctx.db.inventoryItem.by_container.filter(holdId)]) {
      ctx.db.inventoryItem.id.delete(item.id);
      ctx.db.inventoryItemMembership.itemId.delete(item.id);
      ctx.db.inventoryItemPin.itemId.delete(item.id);
    }
    // Insert crafted alloy-sheet + normal metal-frame.
    ctx.db.inventoryItem.insert({
      grade: 1,
      id: "crafted-alloy-1",
      characterId: "",
      definitionId: "alloy-sheet",
      containerId: holdId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    ctx.db.inventoryItemPin.insert({
      itemId: "crafted-alloy-1",
      definitionId: "alloy-sheet",
      itemRevision: 1n,
      weaponRevision: 0n,
      source: CRAFTED_ITEM_SOURCE,
      pinnedMicros: 0n,
    });
    ctx.db.inventoryItem.insert({
      grade: 1,
      id: "shop-frame-1",
      characterId: "",
      definitionId: "metal-frame",
      containerId: holdId,
      equipmentSlot: "",
      x: 1,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    ctx.db.inventoryItemPin.insert({
      itemId: "shop-frame-1",
      definitionId: "metal-frame",
      itemRevision: 1n,
      weaponRevision: 0n,
      source: "shop",
      pinnedMicros: 0n,
    });
  });

  const stoolCmd: VesselCommand[] = [
    {
      do: "place",
      id: "crafted-check-stool",
      what: "cabin.stool",
      at: [6.8, 0.4],
      turn: "port",
    },
  ];
  // 1) Away from station: reserve crafted alloy-sheet, cancel -> returned item stays "crafted".
  const awayArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(stoolCmd),
    operationId: `crafted-away-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, awayArgs),
  );
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      shipId: S,
      operationId: `crafted-away-cancel-${++ops}`,
    }),
  );
  const returnedAlloy = [
    ...db().inventoryItem.by_container.filter(holdId),
  ].find((i: any) => i.definitionId === "alloy-sheet");
  expect(returnedAlloy).toBeTruthy();
  expect(db().inventoryItemPin.itemId.find(returnedAlloy.id)?.source).toBe(
    CRAFTED_ITEM_SOURCE,
  );

  // 2) Docked at station: reserve crafted alloy-sheet -> cancel sends to stationFreight
  //    marked crafted -> loadFreight onto ship keeps "crafted" source (cannot launder to "shop").
  const berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
  const entryId = shipPrefabBinding(db(), S)!.eva!.entries[0]!.id;
  operator((ctx) => {
    // Clear existing station freight for alloy-sheet so we test a clean freight row.
    for (const f of [...ctx.db.stationFreight.by_character.filter(me)]) {
      if (
        f.definitionId === "alloy-sheet" ||
        f.definitionId === "metal-frame"
      ) {
        ctx.db.stationFreight.id.delete(f.id);
        ctx.db.stationFreightOrigin.freightId.delete(f.id);
      }
    }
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
  });

  const dockedArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(stoolCmd),
    operationId: `crafted-docked-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, dockedArgs),
  );
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      shipId: S,
      operationId: `crafted-docked-cancel-${++ops}`,
    }),
  );
  const freightAlloy = [...db().stationFreight.by_character.filter(me)].find(
    (f: any) => f.definitionId === "alloy-sheet" && f.stationId === STATION,
  );
  expect(freightAlloy).toBeTruthy();
  expect(
    db().stationFreightOrigin.freightId.find(freightAlloy.id)?.source,
  ).toBe(CRAFTED_ITEM_SOURCE);

  // Withdraw from station freight into ship crate via loadFreight -> must stay "crafted"!
  const crateId = [...db().shipCargoContainer.by_ship.filter(S)].find(
    (c: any) => c.id !== "grid-hold",
  )!.id;
  operator((ctx) => {
    // Empty crate so loadFreight places cleanly into it.
    for (const item of [...ctx.db.inventoryItem.by_container.filter(crateId)]) {
      ctx.db.inventoryItem.id.delete(item.id);
      ctx.db.inventoryItemMembership.itemId.delete(item.id);
      ctx.db.inventoryItemPin.itemId.delete(item.id);
    }
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    loadFreight(
      ctx,
      ctx.db.character.id.find(me)!,
      STATION,
      { freightId: freightAlloy.id, shipId: S },
      `load-crafted-${++ops}`,
    ),
  );
  const loadedAlloy = [...db().inventoryItem.by_container.filter(crateId)].find(
    (i: any) => i.definitionId === "alloy-sheet",
  );
  expect(loadedAlloy).toBeTruthy();
  expect(db().inventoryItemPin.itemId.find(loadedAlloy.id)?.source).toBe(
    CRAFTED_ITEM_SOURCE,
  );

  // A pack that was made and left lying on a machine has its room and its roll in the crate too (#1436).
  world.harness.withReducerTx(session.auth, (ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    keepFreight(
      ctx,
      actor,
      STATION,
      "wardrobe-study-eva-pilot-back",
      "common",
      1,
      undefined,
      1,
    );
    const [{ id: freightId }] = [
      ...ctx.db.stationFreight.by_character.filter(me),
    ].filter((f: any) => f.definitionId === "wardrobe-study-eva-pilot-back");
    loadFreight(
      ctx,
      actor,
      STATION,
      { freightId, shipId: S },
      `load-pack-${++ops}`,
    );
  });
  const pack = [...db().inventoryItem.iter()].find(
    (i: any) =>
      i.definitionId === "wardrobe-study-eva-pilot-back" && !i.characterId,
  )!;
  expect(db().itemRoll.itemId.find(pack.id)).toMatchObject({ makerId: me });
  const inside = [...db().inventoryContainer.iter()].filter(
    (c: any) => c.parentItemId === pack.id,
  );
  expect(inside).toMatchObject([{ kind: "grid", shipId: S }]);
}, 120_000);

it("keeps bought and made units apart through freight, crates and cancelled orders (#2287)", () => {
  // Docked, as the test before left it.
  const id = "alloy-sheet",
    crateId = [...db().shipCargoContainer.by_ship.filter(S)].find(
      (c: any) => c.id !== "grid-hold",
    )!.id;
  const clear = () =>
    operator((ctx) => {
      for (const box of ["grid-hold", crateId])
        for (const item of [...ctx.db.inventoryItem.by_container.filter(box)])
          for (const table of ["inventoryItemMembership", "inventoryItemPin"])
            ctx.db[table].itemId.delete(item.id) &&
              ctx.db.inventoryItem.id.delete(item.id);
      for (const row of [...ctx.db.stationFreight.by_character.filter(me)]) {
        ctx.db.stationFreight.id.delete(row.id);
        ctx.db.stationFreightOrigin.freightId.delete(row.id);
      }
    });
  const waiting = () =>
      [...db().stationFreight.by_character.filter(me)].find(
        (row: any) => row.definitionId === id,
      ),
    /** [all, crafted] at the Freight exchange. */
    freight = () => [waiting().quantity, craftedFreight(db(), waiting())],
    aboard = () => {
      const sums: Record<string, number> = {};
      for (const box of ["grid-hold", crateId])
        for (const item of db().inventoryItem.by_container.filter(box))
          if (item.definitionId === id) {
            const { source } = db().inventoryItemPin.itemId.find(item.id);
            sums[source] = (sums[source] ?? 0) + item.quantity;
          }
      return sums;
    };
  const stools = [6.8, 6.2, 5.6].map((x, i) => ({
    ...{ do: "place", id: `exact-stool-${i}`, what: "cabin.stool" },
    ...{ at: [x, 0.4], turn: "port" },
  }));
  const order = (commands: unknown[] = stools) => {
    const { revision } = instance();
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, {
        shipId: S,
        expectedInstanceRevision: revision,
        commandsJson: JSON.stringify(commands),
        operationId: `exact-${++ops}`,
      }),
    );
    return JSON.parse(db().shipBuildQueue.shipId.find(S).reservedJson)[id];
  };
  const cancel = () =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.cancelShipBuildQueue(ctx, {
        shipId: S,
        operationId: `exact-cancel-${++ops}`,
      }),
    );
  const keep = (n: number, crafted: number) =>
    operator((ctx) =>
      keepFreight(
        ctx,
        ctx.db.character.id.find(me)!,
        ...([STATION, id, "common", n, Infinity, crafted] as const),
      ),
    );

  clear();
  keep(500, 0);
  const need = order();
  cancel();
  expect(need).toBeGreaterThan(1);
  expect(freight()).toEqual([500, 0]);

  // One made unit goes into the order with the bought ones, whatever came first.
  for (const crafted of [
    [0, 4],
    [4, 0],
  ]) {
    clear();
    for (const n of crafted) keep(n || need - 1, n);
    expect(order()).toBe(need);
    expect(freight()).toEqual([3, 3]);
    cancel();
    expect(freight()).toEqual([need + 3, 4]);
  }

  // A row from before the count: all of it was made. What comes now was not.
  const { id: freightId } = waiting();
  operator((ctx) =>
    ctx.db.stationFreightOrigin.freightId.update({
      ...{ freightId, source: CRAFTED_ITEM_SOURCE, crafted: 0 },
    }),
  );
  keep(5, 0);
  expect(freight()).toEqual([need + 8, need + 3]);

  clear();
  keep(need - 1, 0);
  keep(4, 4);
  world.harness.withReducerTx(session.auth, (ctx) =>
    loadFreight(
      ctx,
      ctx.db.character.id.find(me)!,
      STATION,
      { freightId, shipId: S },
      `exact-load-${++ops}`,
    ),
  );
  expect(waiting()).toBeUndefined();
  expect(aboard()).toEqual({ crafted: 4, shop: need - 1 });

  // The same out of the crates, with no station near.
  operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(S));
  expect(order()).toBe(need);
  expect(aboard()).not.toEqual({ crafted: 4, shop: need - 1 });
  cancel();
  expect(aboard()).toEqual({ crafted: 4, shop: need - 1 });

  // Bought units are built in first. What comes out of the ship again is no work of the player.
  const finish = () => {
    for (let i = 0; i < 9 && db().shipBuildQueue.shipId.find(S); i++) {
      advanceTo(db().shipBuildQueue.shipId.find(S).stepFinishesMicros + 1n);
      const wake = db().shipBuildWake.shipId.find(S);
      operator((ctx) => {
        installTestDroneBay(ctx);
        worldModule.wakeShipBuildQueue(ctx, { wake });
      });
    }
    expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  };
  const fixtures = () =>
      (shipPrefabBinding(db(), S)!.doc.fixtures ?? []).map(({ id }) => id),
    before = fixtures();
  order();
  finish();
  expect(aboard()).toEqual({ crafted: 3 });
  operator(installTestDroneBay);
  const built = fixtures().filter((id) => !before.includes(id));
  expect(built).toHaveLength(3);
  order(built.map((id) => ({ do: "remove", id })));
  finish();
  expect(aboard()).toEqual({ crafted: 3, shop: need });
}, 120_000);

it("refuses cancel away from a station when containers are full instead of overlapping at (0,0) (#986)", () => {
  // Undock again so returns go to ship hold / crates / inventory.
  const holdId = "grid-hold";
  const crateId = [...db().shipCargoContainer.by_ship.filter(S)].find(
    (c: any) => c.id !== "grid-hold",
  )!.id;
  const pocketIds = [...db().inventoryContainer.by_character.filter(me)]
    .filter((c: any) => c.kind === "grid")
    .map((c: any) => c.id);

  operator((ctx) => {
    ctx.db.stationBerthClaim.shipId.delete(S);
    installTestDroneBay(ctx);
    // Clear hold and stock exact materials for a stool.
    for (const item of [...ctx.db.inventoryItem.by_container.filter(holdId)]) {
      ctx.db.inventoryItem.id.delete(item.id);
      ctx.db.inventoryItemMembership.itemId.delete(item.id);
      ctx.db.inventoryItemPin.itemId.delete(item.id);
    }
    ctx.db.inventoryItem.insert({
      grade: 1,
      id: "overflow-alloy",
      characterId: "",
      definitionId: "alloy-sheet",
      containerId: holdId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 10,
    });
    ctx.db.inventoryItem.insert({
      grade: 1,
      id: "overflow-frame",
      characterId: "",
      definitionId: "metal-frame",
      containerId: holdId,
      equipmentSlot: "",
      x: 1,
      y: 0,
      rotated: false,
      quantity: 10,
    });
  });

  const stoolCmd: VesselCommand[] = [
    {
      do: "place",
      id: "overflow-check-stool",
      what: "cabin.stool",
      at: [6.8, 0.4],
      turn: "port",
    },
  ];
  const startArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    commandsJson: JSON.stringify(stoolCmd),
    operationId: `overflow-start-${++ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, startArgs),
  );
  // Pause the queue (power loss) and pack EVERY cell of hold, crates, and pockets with 1x1 filler.
  const qBefore = db().shipBuildQueue.shipId.find(S)!;
  const allContainerIds = [holdId, crateId, ...pocketIds];
  operator((ctx) => {
    ctx.db.shipBuildQueue.shipId.update({
      ...qBefore,
      status: "paused_no_power",
      statusReason: "Drone bay has no power",
    });
    let fillerSeq = 0;
    for (const cid of allContainerIds) {
      for (const item of [...ctx.db.inventoryItem.by_container.filter(cid)]) {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
        ctx.db.inventoryItemPin.itemId.delete(item.id);
      }
      const c = ctx.db.inventoryContainer.id.find(cid)!;
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          ctx.db.inventoryItem.insert({
            grade: 1,
            id: `filler-${cid}-${++fillerSeq}`,
            characterId: cid === holdId || cid === crateId ? "" : me,
            definitionId: "ration-pack",
            containerId: cid,
            equipmentSlot: "",
            x,
            y,
            rotated: false,
            quantity: 1,
          });
        }
      }
    }
  });

  // Cancel must refuse clearly, keep the queue paused with everything reserved, and NEVER overlap (0,0).
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.cancelShipBuildQueue(ctx, {
        shipId: S,
        operationId: `overflow-cancel-fail-${++ops}`,
      }),
    ),
  ).toThrow(/Make room for \d+ .+ first/);

  const qStillPaused = db().shipBuildQueue.shipId.find(S)!;
  expect(qStillPaused).toBeTruthy();
  expect(qStillPaused.status).toBe("paused_no_power");
  expect(qStillPaused.reservedJson).toBe(qBefore.reservedJson);
  // Verify cell (0,0) in hold still has only the single filler item (no overlapping stack!).
  const atOrigin = [...db().inventoryItem.by_container.filter(holdId)].filter(
    (i: any) => i.x === 0 && i.y === 0,
  );
  expect(atOrigin).toHaveLength(1);
  expect(atOrigin[0].definitionId).toBe("ration-pack");

  // Clear room in the hold -> cancel now succeeds and returns all reserved items cleanly!
  operator((ctx) => {
    for (const item of [...ctx.db.inventoryItem.by_container.filter(holdId)]) {
      ctx.db.inventoryItem.id.delete(item.id);
    }
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      shipId: S,
      operationId: `overflow-cancel-ok-${++ops}`,
    }),
  );
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const returned = [...db().inventoryItem.by_container.filter(holdId)];
  expect(returned.length).toBeGreaterThanOrEqual(1);
  // No overlapping coordinates.
  const coords = new Set(returned.map((i: any) => `${i.x},${i.y}`));
  expect(coords.size).toBe(returned.length);
}, 120_000);

function buildHullTile() {
  if (shipBuildMode(db()) !== "queue") {
    operator((ctx) =>
      worldModule.operatorSetShipBuildMode(ctx, {
        operationId: `mode-queue-hull-${++ops}`,
        mode: "queue",
      }),
    );
  }
  // Re-dock at station with queue mode enabled.
  const berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
  const binding = shipPrefabBinding(db(), S)!;
  const entryId = binding.eva!.entries[0]!.id;
  const candidates = hullAddCandidates(
    binding.doc,
    binding.catalog,
    PLAYER_PROFILE,
  );
  expect(candidates.length).toBeGreaterThan(0);
  const cell = candidates[0]!;
  const after = editVessel(binding.doc, [{ do: "hull-add", cell }], {
    catalog: binding.catalog,
    profile: PLAYER_PROFILE,
  });
  expect(after.ok).toBe(true);
  if (!after.ok) throw Error("No valid hull tile");
  const ord = shipOrder(binding.doc, after.document, binding.catalog);

  operator((ctx) => {
    if (!ctx.db.stationBerthClaim.shipId.find(S)) {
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
    }
    const actor = ctx.db.character.id.find(me)!;
    for (const [defId, qty] of Object.entries(ord.needs)) {
      keepFreight(ctx, actor, STATION, defId, "common", qty, Infinity);
    }
  });

  const beforeTiles = binding.doc.volumes[0]!.tiles.length;
  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision,
      commandsJson: JSON.stringify([{ do: "hull-add", cell }]),
      operationId: `hull-tile-queue-${++ops}`,
    }),
  );

  const q = db().shipBuildQueue.shipId.find(S)!;
  expect(q).toBeTruthy();
  advanceTo(q.stepFinishesMicros + 1n);
  const wake = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));

  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(shipPrefabBinding(db(), S)!.doc.volumes[0]!.tiles.length).toBe(
    beforeTiles + 1,
  );
  return cell;
}

it("builds an exterior hull tile via the drone build queue and applies it to the live ship (#940)", () => {
  buildHullTile();
}, 120_000);

it("an order that takes the floor from under a crate is refused at once, not halfway", () => {
  const { doc, catalog } = shipPrefabBinding(db(), S)!,
    crates = [...db().shipCargoContainer.by_ship.filter(S)],
    hold = doc.rooms.find(
      ({ rect: r }) =>
        crates[0]!.x >= r[0] &&
        crates[0]!.x < r[2] &&
        crates[0]!.y >= r[1] &&
        crates[0]!.y < r[3],
    )!;
  const expectedInstanceRevision = instance().revision,
    commands = [{ do: "room-remove" as const, id: hold.id }];
  // The ship builder says so before anything is ordered.
  const seen = counter().ships.find((s) => s.shipId === S)!;
  expect(crateInTheWork(seen.crates!, doc, [{ commands }], catalog)).toMatch(
    /in the way/,
  );
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, {
        ...{ shipId: S, expectedInstanceRevision },
        commandsJson: JSON.stringify(commands),
        operationId: `crate-queue-${++ops}`,
      }),
    ),
  ).toThrow(/in the way/);
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
}, 120_000);

it("drone build queue builds a stamped room with auto-door, pressurized air, and walkability (#940, #986)", () => {
  const binding = shipPrefabBinding(db(), S)!;
  const bayCells: [number, number][] = [
    [5, -5],
    [6, -5],
    [5, -6],
    [6, -6],
  ];
  const cmds = [
    // The new hull goes where a front light sits.
    { do: "remove" as const, id: "front-light-s" },
    ...bayCells.map((cell) => ({ do: "hull-add" as const, cell })),
    {
      do: "room-stamp" as const,
      id: "queued-corridor",
      stamp: "room.corridor.2x2",
      at: [5, -6] as [number, number],
      turn: "fore" as const,
    },
  ];
  const preview = editVessel(binding.doc, cmds, {
    catalog: binding.catalog,
    profile: PLAYER_PROFILE,
  });
  expect(preview.ok).toBe(true);
  if (!preview.ok) return;
  const ord = shipOrder(binding.doc, preview.document, binding.catalog);
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    for (const [defId, qty] of Object.entries(ord.needs)) {
      keepFreight(ctx, actor, STATION, defId, "common", qty, Infinity);
    }
  });

  const beforeRooms = binding.doc.rooms.length;
  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision,
      commandsJson: JSON.stringify(cmds),
      operationId: `room-queue-${++ops}`,
    }),
  );

  // Step through every drone build step until the queue finishes.
  for (let guard = 0; guard < 20; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }

  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const afterBind = shipPrefabBinding(db(), S)!;
  expect(afterBind.doc.rooms.length).toBe(beforeRooms + 1);
  const builtRoom = afterBind.doc.rooms.find(
    (r) => !binding.doc.rooms.some((o) => o.id === r.id),
  )!;
  expect(builtRoom.rect).toEqual([5, -6, 7, -4]);

  // Walk from spawn into the drone-built room and verify pressurized air.
  const frame = prefabWalkFrame(afterBind.doc, afterBind.catalog);
  const reached = walkFrom(frame, [instance().spawnX, instance().spawnY]);
  const centerShip = prefabToShipMetres(afterBind.doc)([6.0, -5.0]);
  expect(
    reached.some(
      ([rx, ry]) => Math.hypot(rx - centerShip[0], ry - centerShip[1]) < 0.35,
    ),
  ).toBe(true);
  const atmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(atmos.every((a: any) => a.pressureKpa > 90 && !a.vented)).toBe(true);
}, 120_000);

it("the drones set a door, take a wall out, part a room, and give back what is left (#1494)", () => {
  const { doc, catalog } = shipPrefabBinding(db(), S)!;
  const commands = [
    // From the hold into the cabin, and the new corridor open to the hold.
    { do: "wall" as const, a: [4, -1], b: [5, -1], to: "door" as const },
    { do: "wall" as const, a: [5, -4], b: [7, -4], to: "open" as const },
    // A wall right across the cabin, with a door in it.
    ...vesselPieces(doc, catalog)
      .filter(
        ({ kind, rect: [x0, y0, x1, y1] }) =>
          kind === "furniture" && x0 > 4 && x1 < 8 && y1 > 0 && y0 < 2,
      )
      .map(({ id }) => ({ do: "remove", id })),
    {
      ...{ do: "room-part", id: "cabin", newId: "mine" },
      ...{ a: [4, 1], b: [8, 1], door: [5.5, 1] },
    },
  ] as VesselCommand[];
  const planned = editVessel(doc, commands, {
    ...{ catalog, profile: PLAYER_PROFILE },
  });
  if (!planned.ok) throw Error(planned.problems[0]!.text);
  const { needs, left } = shipOrder(doc, planned.document, catalog);
  const held = (id: string) =>
    [...db().stationFreight.by_character.filter(me)]
      .filter((r: any) => r.definitionId === id)
      .reduce((sum: number, r: any) => sum + r.quantity, 0);
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    for (const [id, n] of Object.entries(needs))
      keepFreight(ctx, actor, STATION, id, "common", n, Infinity);
  });
  const had = Object.keys({ ...needs, ...left }).map((id) => [id, held(id)]);
  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      ...{ shipId: S, expectedInstanceRevision },
      commandsJson: JSON.stringify(commands),
      operationId: `walls-${++ops}`,
    }),
  );
  for (let guard = 0; guard < 20; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const built = shipPrefabBinding(db(), S)!;
  const at = (a: [number, number], b: [number, number]) =>
    wallAt(built.doc, built.catalog, a, b)?.kind;
  expect(at([4, -1], [5, -1])).toBe("door");
  expect(at([5, -4], [6, -4])).toBe("open");
  expect(at([5, 1], [6, 1])).toBe("door");
  expect(built.doc.rooms.filter((r) => /^CABIN/.test(r.label))).toMatchObject([
    { id: "cabin", rect: [4, 1, 8, 4] },
    { label: "CABIN 2", rect: [4, -1, 8, 1] },
  ]);
  for (const [id, n] of had as [string, number][])
    expect([id, held(id)]).toEqual([
      id,
      n - (needs[id] ?? 0) + (left[id] ?? 0),
    ]);
  // The air of the two rooms is one now, and stays in.
  const atmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(atmos.every((a: any) => a.pressureKpa > 90 && !a.vented)).toBe(true);
}, 120_000);

it("the drones lay the pipes and cables that somebody drew, also to a machine that is new", () => {
  const { doc, catalog } = shipPrefabBinding(db(), S)!,
    battery = doc.mounts.find((m) => m.component === "battery.sm")!;
  const swapped = editVessel(
    doc,
    [{ do: "replace", id: battery.id, newId: "other", what: "battery.sm" }],
    { catalog, profile: PLAYER_PROFILE },
  );
  if (!swapped.ok) throw Error(swapped.problems[0]!.text);
  const laid = designLineNodes(swapped.document, catalog.revision)
    .map(({ id }) =>
      editDesignLines(
        swapped.document,
        {
          ...{ do: "lay-line", kind: "power", corners: [] },
          ...{ from: "mount:other", to: id },
        },
        catalog,
      ),
    )
    .find((done) => "document" in done);
  if (!laid || !("document" in laid)) throw Error("Nothing could be laid");
  const { needs } = shipOrder(doc, laid.document, catalog);
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    for (const [id, n] of Object.entries(needs))
      keepFreight(ctx, actor, STATION, id, "common", n, Infinity);
  });
  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      ...{ shipId: S, expectedInstanceRevision },
      commandsJson: JSON.stringify(orderCommands(doc, laid.document, catalog)),
      operationId: `lines-${++ops}`,
    }),
  );
  for (let guard = 0; guard < 20; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const built = shipPrefabBinding(db(), S)!.doc,
    stands = built.mounts.find((m) => m.component === "battery.sm")!;
  const lines = (ship: typeof doc, id: string) =>
    designLines(ship, catalog.revision)
      .routes.map((r) =>
        [r.networkKind, r.fromNodeId, r.toNodeId]
          .join(" ")
          .replaceAll(`mount:${id}`, "the battery"),
      )
      .sort();
  expect(lines(built, stands.id)).toEqual(lines(laid.document, "other"));
  expect(built.serviceLines).toBeDefined();
}, 120_000);

it("a machine that comes out and goes in again is not paid out as well, and its fuel and charge come back", () => {
  const binding = shipPrefabBinding(db(), S)!,
    unit = binding.doc.mounts.find((m) => m.component === "battery.sm")!,
    tank = binding.doc.mounts.find((m) =>
      m.component.startsWith("fuel-tank."),
    )!;
  const again = [unit, tank].flatMap((m) => [
    { do: "remove" as const, id: m.id },
    {
      ...{ do: "place" as const, id: `${m.id}-again`, what: m.component },
      ...{ at: [m.at[0], m.at[1]] as [number, number] },
      turn: "fore" as const,
    },
  ]);
  const fuelL = () =>
    tanksOf(db(), S).reduce((sum, t) => sum + t.remainingL, 0);
  const chargeJ = () =>
    devicesOf(db(), S).reduce((sum, d) => sum + d.energyJ, 0);
  const full = { fuelL: fuelL(), chargeJ: chargeJ() };
  expect(full.fuelL).toBeGreaterThan(300);
  expect(full.chargeJ).toBeGreaterThan(0);
  // Something else too, or the ship would not change at all.
  const loose = binding.doc.fixtures!.find(
    ({ id }) =>
      editVessel(binding.doc, [{ do: "remove", id }], {
        catalog: binding.catalog,
        profile: PLAYER_PROFILE,
      }).ok,
  )!;
  const cmds = [...again, { do: "remove" as const, id: loose.id }];
  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      ...{ shipId: S, expectedInstanceRevision },
      ...{ commandsJson: JSON.stringify(cmds) },
      operationId: `again-queue-${++ops}`,
    }),
  );
  const paidOut = () =>
    [...db().stationFreight.by_character.filter(me)]
      .filter((f) => f.definitionId === "part.battery.sm")
      .reduce((n, f) => n + f.quantity, 0);
  const had = paidOut();
  for (let guard = 0; guard < 20; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const batteries = shipPrefabBinding(db(), S)!.doc.mounts.filter(
    (m) => m.component === "battery.sm",
  );
  expect(batteries).toHaveLength(1);
  expect(batteries[0]!.id).not.toBe(unit.id);
  expect(paidOut()).toBe(had);
  expect(fuelL()).toBeCloseTo(full.fuelL, 3);
  expect(chargeJ()).toBeGreaterThan(full.chargeJ * 0.9);
}, 120_000);

it("waits for missing material, pauses on undock/combat without losing progress, and applies #981 scrap rule to damaged pieces", () => {
  const binding = shipPrefabBinding(db(), S)!;
  // Pick a clear hull-add cell to test waiting-for-material + combat/undock pause & resume.
  const freeCell = hullAddCandidates(binding.doc, binding.catalog)[0]!;
  const stoolCmd: VesselCommand[] = [{ do: "hull-add", cell: freeCell }];
  // Clear station freight so material for the stool is missing at start.
  operator((ctx) => {
    for (const row of [...ctx.db.stationFreight.by_character.filter(me)]) {
      ctx.db.stationFreight.id.delete(row.id);
    }
    for (const c of [...ctx.db.inventoryContainer.by_character.filter(me)]) {
      for (const item of [...ctx.db.inventoryItem.by_container.filter(c.id)]) {
        if (!item.equipmentSlot) {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
        }
      }
    }
    for (const b of [
      ...ctx.db.instanceInventoryBinding.by_instance.filter(S),
    ]) {
      for (const item of [
        ...ctx.db.inventoryItem.by_container.filter(b.containerId),
      ]) {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      }
    }
    for (const crate of [...ctx.db.shipCargoContainer.by_ship.filter(S)]) {
      for (const item of [
        ...ctx.db.inventoryItem.by_container.filter(crate.id),
      ]) {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      }
    }
  });

  const startRev = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision: startRev,
      commandsJson: JSON.stringify(stoolCmd),
      operationId: `wait-resume-${++ops}`,
    }),
  );
  const qWait = db().shipBuildQueue.shipId.find(S)!;
  expect(qWait.status).toBe("paused_missing_material");
  expect(qWait.statusReason).toMatch(/Waiting for \d+ .+ — .+/);

  // At another station, with drones of her own: goods there and in the hold stay where they are, as
  // stopping the work brings its goods to the station where it began.
  const elsewhere = "another-station",
    claim = db().stationBerthClaim.shipId.find(S)!;
  operator((ctx) => {
    installTestDroneBay(ctx);
    ctx.db.stationBerthClaim.shipId.update({ ...claim, stationId: elsewhere });
    const actor = ctx.db.character.id.find(me)!;
    keepFreight(ctx, actor, elsewhere, "alloy-sheet", "common", 30, Infinity);
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  const qAway = db().shipBuildQueue.shipId.find(S)!;
  expect(qAway.reservedJson).toBe(qWait.reservedJson);
  expect(qAway.statusReason).toMatch(/^Dock at Keystone to go on\. Waiting/);
  expect(
    [...db().stationFreight.by_character.filter(me)].map((row) => [
      row.stationId,
      row.quantity,
    ]),
  ).toEqual([[elsewhere, 30]]);
  operator((ctx) => ctx.db.stationBerthClaim.shipId.update(claim));

  // Deliver the missing material to station freight and call resumeShipBuildQueue.
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    keepFreight(ctx, actor, STATION, "alloy-sheet", "common", 30, Infinity);
    keepFreight(ctx, actor, STATION, "metal-frame", "common", 20, Infinity);
    keepFreight(ctx, actor, STATION, "pressure-seal", "common", 10, Infinity);
    keepFreight(ctx, actor, STATION, "hull-paint", "common", 10, Infinity);
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  const qActive = db().shipBuildQueue.shipId.find(S)!;
  expect(qActive.status).toBe("active");

  // Combat interrupts cleanly -> paused_combat preserving remaining step time.
  const attackNow = qActive.stepStartedMicros + 500_000n;
  advanceTo(attackNow);
  operator((ctx) => {
    ctx.db.shipDefense.insert({
      shipId: S,
      attacker: "raider-1",
      untilMicros: attackNow + 30_000_000n,
      connection: "",
      dueMicros: attackNow,
      heading: 0,
      lastDamage: 5,
      pilotId: "",
      shotsLeft: 0,
      status: "",
      updatedMicros: attackNow,
    });
  });
  const wakeCombat = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeCombat }));
  expect(db().shipBuildQueue.shipId.find(S)?.status).toBe("paused_combat");

  // Clear combat, then simulate ship leaving berth without a powered bay -> paused_undocked.
  operator((ctx) => {
    ctx.db.shipDefense.shipId.delete(S);
    const claim = ctx.db.stationBerthClaim.shipId.find(S)!;
    ctx.db.stationBerthClaim.shipId.update({ ...claim, phase: "releasing" });
    for (const bay of [...ctx.db.shipRepairBay.by_ship.filter(S)]) {
      ctx.db.shipRepairBay.deviceId.update({ ...bay, enabled: false });
    }
  });
  const wakeUndock = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeUndock }));
  expect(db().shipBuildQueue.shipId.find(S)?.status).toBe("paused_undocked");

  // Re-dock -> resume -> completes cleanly with nothing lost!
  operator((ctx) => {
    const claim = ctx.db.stationBerthClaim.shipId.find(S)!;
    ctx.db.stationBerthClaim.shipId.update({ ...claim, phase: "docked" });
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  const qResumed = db().shipBuildQueue.shipId.find(S)!;
  expect(qResumed.status).toBe("active");
  advanceTo(qResumed.stepFinishesMicros + 1n);
  const wakeDone = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeDone }));
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();

  // #981 scrap rule: removing a 50%-damaged removable component returns intact material minus shed scrap,
  // NEVER a pristine finished part item.
  const latestBind = shipPrefabBinding(db(), S)!;
  const removable = latestBind.doc.mounts.find(
    (m) =>
      m.component === "crew-bunk.sm" &&
      latestBind.doc.mounts.filter((x) => x.component === "crew-bunk.sm")
        .length > 1,
  );
  expect(removable).toBeDefined();
  const mountId = removable!.id;
  const partItemId = `part.${removable!.component}`;
  const fullMats = partMaterials(
    removable!.component,
    latestBind.catalog.get(removable!.component)!.massKg,
  );
  const beforeIron = freightQty("iron-ingot");
  const beforePart = freightQty(partItemId);
  operator((ctx) => {
    ctx.db.shipComponentDamage.insert({
      vitalMicros: 0n,
      id: `${S}|mount:${mountId}`,
      shipId: S,
      objectId: `mount:${mountId}`,
      componentId: removable!.component,
      catalog: latestBind.catalog.revision,
      hp: 50,
      maxHp: 100,
      state: "damaged",
      performance: 0.5,
      updatedMicros: 1n,
      revision: 1n,
    });
    ctx.db.shipPieceShed.insert({
      key: `${S}|mount:${mountId}`,
      shipId: S,
      piece: `mount:${mountId}`,
      cells: 0,
      billJson: JSON.stringify({ "iron-ingot": 5 }),
      kitsSpent: 0,
    });
  });

  const dmgRev = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision: dmgRev,
      commandsJson: JSON.stringify([{ do: "remove", id: mountId }]),
      operationId: `dmg-remove-${++ops}`,
    }),
  );
  const qDmg = db().shipBuildQueue.shipId.find(S)!;
  advanceTo(qDmg.stepFinishesMicros + 1n);
  const wakeDmg = db().shipBuildWake.shipId.find(S)!;
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: wakeDmg }));
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  // No pristine finished part returned; intact iron returned is floor(full * 0.5) - 5 shed!
  expect(freightQty(partItemId)).toBe(beforePart);
  expect(freightQty("iron-ingot") - beforeIron).toBe(
    Math.max(0, Math.floor((fullMats["iron-ingot"] ?? 0) * 0.5) - 5),
  );
  expect(db().shipComponentDamage.id.find(`${S}|mount:${mountId}`)).toBeNull();
  expect(db().shipPieceShed.key.find(`${S}|mount:${mountId}`)).toBeNull();
}, 120_000);

it("drone build queue builds a slope and arc hull tile piece by piece with airtightness and walkability (#940, #986)", () => {
  const binding = shipPrefabBinding(db(), S)!;
  let slopeCmd: VesselCommand | undefined;
  for (const orient of hullTileOrientations("slope2")) {
    const spots = hullAddCandidates(
      binding.doc,
      binding.catalog,
      PLAYER_PROFILE,
      { shape: "slope2", ...orient },
    );
    if (spots.length) {
      slopeCmd = {
        do: "hull-add",
        cell: spots[0]!,
        shape: "slope2",
        rot: orient.rot,
        reflected: orient.reflected,
      };
      break;
    }
  }
  expect(slopeCmd).toBeDefined();
  const afterSlope = editVessel(binding.doc, [slopeCmd!], {
    catalog: binding.catalog,
    profile: PLAYER_PROFILE,
  });
  expect(afterSlope.ok).toBe(true);
  if (!afterSlope.ok) return;

  let arcCmd: VesselCommand | undefined;
  for (const orient of hullTileOrientations("arc1")) {
    const spots = hullAddCandidates(
      afterSlope.document,
      binding.catalog,
      PLAYER_PROFILE,
      { shape: "arc1", ...orient },
    );
    if (spots.length) {
      arcCmd = {
        do: "hull-add",
        cell: spots[0]!,
        shape: "arc1",
        rot: orient.rot,
        reflected: orient.reflected,
      };
      break;
    }
  }
  expect(arcCmd).toBeDefined();
  const cmds: VesselCommand[] = [slopeCmd!, arcCmd!];
  const preview = editVessel(binding.doc, cmds, {
    catalog: binding.catalog,
    profile: PLAYER_PROFILE,
  });
  expect(preview.ok).toBe(true);
  if (!preview.ok) return;

  const ord = shipOrder(binding.doc, preview.document, binding.catalog);
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    for (const [defId, qty] of Object.entries(ord.needs)) {
      keepFreight(ctx, actor, STATION, defId, "common", qty, Infinity);
    }
  });

  const expectedInstanceRevision = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision,
      commandsJson: JSON.stringify(cmds),
      operationId: `slope-arc-queue-${++ops}`,
    }),
  );

  const qStart = db().shipBuildQueue.shipId.find(S)!;
  const steps = JSON.parse(qStart.stepsJson) as { label: string }[];
  expect(steps).toHaveLength(2);
  expect(steps[0]?.label).toBe("Slope 1:2 hull tile");
  expect(steps[1]?.label).toBe("Arc r1 hull tile");

  for (let guard = 0; guard < 10; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }

  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const afterBind = shipPrefabBinding(db(), S)!;
  const hullTiles =
    afterBind.doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)
      ?.tiles ?? [];
  expect(hullTiles.some((t) => t.shape === "slope2")).toBe(true);
  expect(hullTiles.some((t) => t.shape === "arc1")).toBe(true);

  const frame = prefabWalkFrame(afterBind.doc, afterBind.catalog);
  expect(
    walkFrom(frame, [instance().spawnX, instance().spawnY]).length,
  ).toBeGreaterThan(10);
  const atmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(atmos.every((a: any) => a.pressureKpa > 90 && !a.vented)).toBe(true);
}, 120_000);

it("accepts newly bought finished parts (part.<id>) when resuming a queue paused for missing material (#986)", () => {
  const binding = shipPrefabBinding(db(), S)!;
  const beforeEngines = binding.doc.mounts.filter(
    (m) => m.component === "thrust-block.sm",
  ).length;
  const beforeRads = binding.doc.mounts.filter(
    (m) => m.component === "radiator.sm",
  ).length;
  let hullCell: [number, number] | undefined;
  for (let x = -8; x <= 12 && !hullCell; x++) {
    for (let y = -8; y <= 8 && !hullCell; y++) {
      const probe = editVessel(
        binding.doc,
        [{ do: "hull-add", cell: [x, y] }],
        { catalog: binding.catalog, profile: PLAYER_PROFILE },
      );
      if (probe.ok) hullCell = [x, y];
    }
  }
  expect(hullCell).toBeDefined();
  let radCmd: VesselCommand | undefined;
  let engCmd: VesselCommand | undefined;
  for (let x = 0; x <= 10 && !engCmd; x++) {
    for (let y = -6; y <= 6 && !engCmd; y++) {
      const candidate: VesselCommand = {
        do: "place",
        id: "resume-rad",
        what: "radiator.sm",
        at: [x, y],
        turn: "fore",
      };
      const withRad = editVessel(
        binding.doc,
        [{ do: "hull-add", cell: hullCell! }, candidate],
        { catalog: binding.catalog, profile: PLAYER_PROFILE },
      );
      if (!withRad.ok) continue;
      for (let ex = -2; ex <= 4 && !engCmd; ex++) {
        for (let ey = -6; ey <= 6 && !engCmd; ey++) {
          const eng: VesselCommand = {
            do: "place",
            id: "resume-eng",
            what: "thrust-block.sm",
            at: [ex, ey],
            turn: "aft",
          };
          const full = editVessel(
            binding.doc,
            [{ do: "hull-add", cell: hullCell! }, candidate, eng],
            { catalog: binding.catalog, profile: PLAYER_PROFILE },
          );
          if (full.ok) {
            radCmd = candidate;
            engCmd = eng;
          }
        }
      }
    }
  }
  expect(radCmd).toBeDefined();
  expect(engCmd).toBeDefined();
  const cmds: VesselCommand[] = [
    { do: "hull-add", cell: hullCell! },
    radCmd!,
    engCmd!,
  ];
  const expectedInstanceRevision = instance().revision;
  // Queue while owning zero material and zero finished parts -> starts in paused_missing_material.
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId: S,
      expectedInstanceRevision,
      commandsJson: JSON.stringify(cmds),
      operationId: `resume-parts-${++ops}`,
    }),
  );
  const qWait = db().shipBuildQueue.shipId.find(S)!;
  expect(qWait.status).toBe("paused_missing_material");

  // Player buys ONLY the hull materials + the two finished parts (not the raw part recipes!).
  const hullOnly = editVessel(binding.doc, [cmds[0]!], {
    catalog: binding.catalog,
    profile: PLAYER_PROFILE,
  });
  expect(hullOnly.ok).toBe(true);
  if (!hullOnly.ok) return;
  const hullNeeds = shipOrder(
    binding.doc,
    hullOnly.document,
    binding.catalog,
  ).needs;
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    for (const [defId, qty] of Object.entries(hullNeeds)) {
      keepFreight(ctx, actor, STATION, defId, "common", qty, Infinity);
    }
    keepFreight(ctx, actor, STATION, "part.radiator.sm", "common", 1, Infinity);
    keepFreight(
      ctx,
      actor,
      STATION,
      "part.thrust-block.sm",
      "common",
      1,
      Infinity,
    );
  });

  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  const qActive = db().shipBuildQueue.shipId.find(S)!;
  expect(qActive.status).toBe("active");

  // Run all 3 steps to completion and confirm hull tile, radiator, and engine are built!
  for (let guard = 0; guard < 10; guard++) {
    const q = db().shipBuildQueue.shipId.find(S);
    if (!q) break;
    advanceTo(q.stepFinishesMicros + 1n);
    const wake = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
  }
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  const afterBind = shipPrefabBinding(db(), S)!;
  expect(
    afterBind.doc.volumes
      .find((v) => v.kind === "hull" && v.deck === 0)
      ?.tiles.some((t) => t.x === hullCell![0] && t.y === hullCell![1]),
  ).toBe(true);
  expect(
    afterBind.doc.mounts.filter((m) => m.component === "radiator.sm").length,
  ).toBe(beforeRads + 1);
  expect(
    afterBind.doc.mounts.filter((m) => m.component === "thrust-block.sm")
      .length,
  ).toBe(beforeEngines + 1);
}, 120_000);

it("keeps the material of a further free ship with that ship, and uses it first (#988)", () => {
  const finish = (command: VesselCommand) => {
    const { revision } = instance();
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipBuildQueue(ctx, {
        shipId: S,
        expectedInstanceRevision: revision,
        commandsJson: JSON.stringify([command]),
        operationId: `issue-${++ops}`,
      }),
    );
    for (let n = 0; n < 4 && db().shipBuildQueue.shipId.find(S); n++) {
      const q = db().shipBuildQueue.shipId.find(S)!;
      expect(q.status).toBe("active");
      advanceTo(q.stepFinishesMicros + 1n);
      const wake = db().shipBuildWake.shipId.find(S)!;
      operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
    }
    expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  };
  const { doc, catalog } = shipPrefabBinding(db(), S)!;
  // When run alone the starter hull has no spare tile to remove.
  const [x, y] =
    hullRemoveCandidates(doc, catalog, PLAYER_PROFILE)[0] ?? buildHullTile();
  operator((ctx) => {
    noteShipIssue(ctx, S);
    // No stock kept yet. An owner's own material passes straight back.
    const issued = ctx.db.shipIssue.shipId;
    const writes = vi.fn();
    const observed = {
      db: Object.create(ctx.db, {
        shipIssue: {
          value: {
            shipId: { find: (id: string) => issued.find(id), update: writes },
          },
        },
      }),
    };
    const sheets = { "alloy-sheet": 3 };
    expect(takeKept(observed, S, sheets)).toEqual({});
    expect(ownersPart(observed, S, sheets)).toEqual(sheets);
    expect(writes).not.toHaveBeenCalled();
    for (const row of [...ctx.db.stationFreight.by_character.filter(me)])
      ctx.db.stationFreight.id.delete(row.id);
  });
  finish({ do: "hull-remove", cell: [x, y] });
  expect([...db().stationFreight.by_character.filter(me)]).toEqual([]);
  const kept = keptWithShip({ db: db() }, S);
  expect(Object.keys(kept).length).toBeGreaterThan(0);
  // Back on, with nothing but what lies ready for it.
  finish({ do: "hull-add", cell: [x, y] });
  expect(keptWithShip({ db: db() }, S)).toEqual({});
  expect([...db().stationFreight.by_character.filter(me)]).toEqual([]);
  operator((ctx) => ctx.db.shipIssue.shipId.delete(S));
}, 120_000);

it("repairs destroyed hull sections and machines via the same drone build queue in space, pauses under fire, and resumes cleanly (#986)", () => {
  // Undock the ship into open space and install a powered drone bay with 2 drones + materials in ship hold.
  const savedClaim = db().stationBerthClaim.shipId.find(S);
  const binding = shipPrefabBinding(db(), S)!;
  const targetMount = binding.doc.mounts.find(
    (m) => m.component === "radiator.md",
  )!;
  const [sx, sy] = prefabToShipMetres(binding.doc)([6.5, 2.5]);
  const [vx, vy, vz] = [
    metresToVoxel(sx),
    metresToVoxel(sy),
    metresToVoxel(1.2),
  ];
  const voxelId = `${S}:0:${vx},${vy},${vz}`;
  const compDamageId = `${S}|mount:${targetMount.id}`;

  const holdId = "grid-hold";
  expect(db().shipCargoContainer.id.find(holdId)).toBeDefined();
  const bayDeviceId = `repair-test-bay-${++ops}`;

  operator((ctx) => {
    if (savedClaim) ctx.db.stationBerthClaim.shipId.delete(S);
    insertPart(ctx.db, "shipPowerDevice", {
      id: bayDeviceId,
      shipId: S,
      mountId: "mount:test-bay",
      definition: "ship-components-v1@1/drone-bay.md@1",
      energyJ: 100_000,
      running: true,
      issuedMicros: 0n,
    });
    ctx.db.shipRepairBay.insert({
      deviceId: bayDeviceId,
      shipId: S,
      mountId: "mount:test-bay",
      enabled: true,
      revision: 1n,
      stateJson: JSON.stringify({
        stock: {},
        bench: { facility: "fabricator_sm" },
        bay: {
          origin: [0, 0, 0],
          rangeM: 25,
          slots: 2,
          activeKw: 25,
          drones: [
            { slot: 0, phase: "docked", quality: "uncommon", itemLevel: 3 },
            { slot: 1, phase: "docked", quality: "uncommon", itemLevel: 3 },
          ],
        },
      }),
    });
    // Stock the exact hull + component repair materials in the ship hold so drones haul from cargo.
    const neededDefs = new Set<string>([
      ...Object.keys(STRUCTURE_MATERIALS.roof(1)),
      ...Object.keys(STRUCTURE_MATERIALS.floor(1)),
      ...Object.keys(
        partMaterials(
          targetMount.component,
          binding.catalog.get(targetMount.component)?.massKg ?? 0,
        ),
      ),
    ]);
    let slotIdx = 0;
    for (const defId of neededDefs) {
      const itemId = `repair-mat-${defId}-${++ops}`;
      ctx.db.inventoryItem.insert({
        grade: 1,
        id: itemId,
        characterId: "",
        definitionId: defId,
        containerId: holdId,
        equipmentSlot: "",
        x: slotIdx % 4,
        y: Math.floor(slotIdx / 4),
        rotated: false,
        quantity: 200,
      });
      slotIdx++;
    }
    const t0 = ctx.timestamp.microsSinceUnixEpoch;
    // Destroy 1 hull voxel section (integrity = 0) and 1 roof radiator component (hp = 0, destroyed).
    ctx.db.shipVoxelDamage.insert({
      id: voxelId,
      shipId: S,
      deckIndex: 0,
      vx,
      vy,
      vz,
      integrity: 0,
      revision: 1n,
      updatedMicros: t0 - 60_000_000n,
    });
    ctx.db.shipComponentDamage.insert({
      vitalMicros: 0n,
      id: compDamageId,
      shipId: S,
      objectId: `mount:${targetMount.id}`,
      componentId: targetMount.component,
      catalog: binding.catalog.revision,
      hp: 0,
      maxHp: 120,
      state: "destroyed",
      performance: 0,
      revision: 1n,
      updatedMicros: BigInt(t0 - 60_000_000n),
    });
  });

  try {
    // Start unified drone repair in space (reusing ship_build_queue!).
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.startShipRepairQueue(ctx, {
        shipId: S,
        operationId: `space-repair-${++ops}`,
      }),
    );

    const viewRows = world.harness.withReducerTx(session.auth, (ctx) =>
      ownShipBuildQueue(ctx),
    );
    expect(viewRows).toHaveLength(1);
    const qRow = viewRows[0]!;
    expect(qRow.status).toBe("active");
    expect(qRow.stationId).toBe("");
    expect(qRow.totalSteps).toBe(2);
    expect(qRow.currentLabel).toMatch(/Repair hull/i);
    expect(qRow.nextLabel).toMatch(/Repair /i);

    // Verify the exact same view payload drives buildDroneSceneState with visible trips & real repair stage.
    const parsed = parseBuildTarget(qRow.currentTargetJson);
    expect(parsed?.kind).toBe("repair-hull");
    expect(parsed?.repair).toEqual({
      kind: "hull",
      cell: [6, 2],
    });
    const sceneMid = buildDroneSceneState(
      {
        droneCount: qRow.droneCount,
        droneTier: qRow.droneTier,
        droneLevel: parsed!.droneLevel,
        status: qRow.status,
        currentTarget: parsed!.target,
        supplyOrigin: parsed!.origin,
        stepUnits: parsed!.units,
        stepKind: parsed!.kind,
        stepRepair: parsed!.repair,
        stepStartedMicros: qRow.stepStartedMicros,
        stepFinishesMicros: qRow.stepFinishesMicros,
        workSecondsUsed: qRow.workSecondsUsed,
      },
      1000,
      qRow.stepStartedMicros + 4_000_000n,
    );
    expect(sceneMid.flights.length).toBe(2);
    expect(sceneMid.stage?.repair).toEqual({ kind: "hull", cell: [6, 2] });
    expect(sceneMid.stage?.paused).toBe(false);

    // Simulate ship taking weapon fire mid-repair -> pauses cleanly in `paused_combat`!
    const qBeforeFire = db().shipBuildQueue.shipId.find(S)!;
    const hitTime = qBeforeFire.stepStartedMicros + 5_000_000n;
    advanceTo(hitTime);
    operator((ctx) => {
      const dmg = ctx.db.shipComponentDamage.id.find(compDamageId)!;
      ctx.db.shipComponentDamage.id.update({
        ...dmg,
        revision: dmg.revision + 1n,
        updatedMicros: hitTime,
      });
    });
    const wakeDuringFire = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) =>
      worldModule.wakeShipBuildQueue(ctx, { wake: wakeDuringFire }),
    );
    const qPaused = db().shipBuildQueue.shipId.find(S)!;
    expect(qPaused.status).toBe("paused_combat");
    expect(qPaused.statusReason).toMatch(/under fire/i);
    // Nothing repaired while under fire!
    expect(db().shipVoxelDamage.id.find(voxelId)).toBeTruthy();
    expect(db().shipComponentDamage.id.find(compDamageId)).toBeTruthy();

    // Once fire subsides (>15 s later), wake resumes automatically, then finishes BOTH hull & machine!
    advanceTo(hitTime + 20_000_000n);
    const wakeResume = db().shipBuildWake.shipId.find(S)!;
    operator((ctx) =>
      worldModule.wakeShipBuildQueue(ctx, { wake: wakeResume }),
    );
    expect(db().shipBuildQueue.shipId.find(S)!.status).toBe("active");

    // Step 1 finishes: breached hull section is restored!
    const qStep1 = db().shipBuildQueue.shipId.find(S)!;
    advanceTo(qStep1.stepFinishesMicros + 1n);
    operator((ctx) =>
      worldModule.wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(S)!,
      }),
    );
    expect(db().shipVoxelDamage.id.find(voxelId)).toBeNull();
    // Step 2 is now active: repairing the destroyed radiator component with real component visual target!
    const viewStep2 = world.harness.withReducerTx(session.auth, (ctx) =>
      ownShipBuildQueue(ctx),
    )[0]!;
    const parsed2 = parseBuildTarget(viewStep2.currentTargetJson);
    expect(parsed2?.kind).toBe("repair-component");
    expect(parsed2?.repair).toEqual({
      kind: "component",
      mountId: targetMount.id,
    });

    // Step 2 finishes: destroyed component is restored and queue completes cleanly!
    const qStep2 = db().shipBuildQueue.shipId.find(S)!;
    advanceTo(qStep2.stepFinishesMicros + 1n);
    operator((ctx) =>
      worldModule.wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(S)!,
      }),
    );
    expect(db().shipComponentDamage.id.find(compDamageId)).toBeNull();
    expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  } finally {
    // Restore berth claim & clean up test bay/items for any subsequent tests.
    operator((ctx) => {
      if (savedClaim && !ctx.db.stationBerthClaim.shipId.find(S)) {
        ctx.db.stationBerthClaim.insert(savedClaim);
      }
      ctx.db.shipRepairBay.deviceId.delete(bayDeviceId);
      ctx.db.shipPowerDevice.id.delete(bayDeviceId);
      for (const item of [
        ...ctx.db.inventoryItem.by_container.filter(holdId),
      ]) {
        if (String(item.id).startsWith("repair-mat-")) {
          ctx.db.inventoryItem.id.delete(item.id);
        }
      }
    });
  }
}, 120_000);

it("mends a ship at a berth for credits, with material off the shelves (#1442)", () => {
  const { doc, catalog } = shipPrefabBinding(db(), S)!;
  const mount = doc.mounts.find((m) => m.component === "radiator.md")!;
  const damageId = `${S}|mount:${mount.id}`;
  const credits = () =>
    db().characterWallet.characterId.find(me)!.credits as bigint;
  const shelves = () =>
    ([...db().stationShopStock.iter()] as any[])
      .filter((r) => r.id.includes(STATION))
      .reduce<Record<string, number>>(
        (sum, r) => ({
          ...sum,
          [r.definitionId]: (sum[r.definitionId] ?? 0) + r.quantity,
        }),
        {},
      );
  const offers = () =>
    world.harness.withReducerTx(session.auth, ownRepairOffer);
  const details = (auth = session.auth) =>
    world.harness.withReducerTx(auth, ownStationRepairOffer);
  const reports = (auth = session.auth) =>
    world.harness.withReducerTx(auth, ownStationRepairReport);
  const where = db().character.id.find(me)!;
  operator((ctx) => {
    setUpShelves(ctx, STATION, KEYSTONE_PLAN.id);
    for (const row of [...ctx.db.stationShopStock.iter()] as any[])
      ctx.db.stationShopStock.id.update({ ...row, quantity: 700 });
    for (const row of [...ctx.db.stationFreight.by_character.filter(me)])
      ctx.db.stationFreight.id.delete(row.id);
    ctx.db.character.id.update({ ...where, shipId: S });
    ctx.db.shipComponentDamage.insert({
      vitalMicros: 0n,
      id: damageId,
      shipId: S,
      objectId: `mount:${mount.id}`,
      componentId: mount.component,
      catalog: catalog.revision,
      hp: 0,
      maxHp: 120,
      state: "destroyed",
      performance: 0,
      revision: 1n,
      updatedMicros: 0n,
    });
  });
  const setCredits = (amount: bigint) =>
    operator((ctx) => {
      const wallet = ctx.db.characterWallet.characterId.find(me)!;
      ctx.db.characterWallet.characterId.update({ ...wallet, credits: amount });
    });
  setCredits(1n);
  expect(offers()[0]).toMatchObject({ possible: 1, affordable: 0, credits: 0 });
  expect(offers()[0]).not.toHaveProperty("excluded");
  expect(details()[0]!.excluded).toEqual([
    { name: catalog.get(mount.component)!.label, count: 1, missing: [] },
  ]);
  expect(details(otherSession.auth)).toEqual([]);
  expect(reports()).toEqual([]);
  setCredits(100_000n);
  const [offer] = offers();
  expect(offer).toMatchObject({ repairs: 1, possible: 1, affordable: 1 });
  // On foot at the station, whose id then stands for the ship, the same offer stands, for the bench of the hangar (#2528).
  operator((ctx) => {
    const row = ctx.db.character.id.find(me)!;
    ctx.db.character.id.update({ ...row, shipId: STATION });
  });
  expect(offers()).toEqual([offer]);
  expect(offer!.credits).toBeGreaterThan(0);
  const buy = (mostCredits: number, operationId: string) =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.buyShipRepair(ctx, {
        ...{ shipId: S, stationId: STATION, mostCredits, operationId },
      }),
    );
  expect(() => buy(offer!.credits - 1, `repair-${++ops}`)).toThrow(
    /price has changed/i,
  );
  const before = credits(),
    stock = shelves(),
    goods = JSON.parse(offer!.goodsJson) as Record<string, number>,
    id = `repair-${++ops}`;
  // Stopped at once: the material goes back to its shelves for the same money. Handed out it would be
  // a cheap way to buy metal (#1441).
  buy(offer!.credits, `repair-${++ops}`);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.cancelShipBuildQueue(ctx, {
      ...{ shipId: S, operationId: `repair-stop-${++ops}` },
    }),
  );
  expect(shelves()).toEqual(stock);
  expect(reports()).toEqual([
    {
      shipId: S,
      requested: 1,
      ordered: 1,
      repaired: 0,
      charged: offer!.credits,
      refunded: offer!.credits - Number(before - credits()),
      outcome: "stopped",
      endedMicros: expect.any(BigInt),
    },
  ]);
  expect(reports(otherSession.auth)).toEqual([]);
  expect(before - credits()).toBeLessThanOrEqual(1n);
  expect([...db().stationFreight.by_character.filter(me)]).toEqual([]);
  setCredits(before);
  buy(offer!.credits, id);
  buy(offer!.credits, id);
  expect(before - credits()).toBe(BigInt(offer!.credits));
  const after = shelves();
  expect(Object.keys(goods).length).toBeGreaterThan(0);
  for (const [good, n] of Object.entries(goods))
    expect(stock[good]! - after[good]!, good).toBe(n);
  // One order at a time, and the drones do the rest.
  expect(reports()).toEqual([]);
  expect(details()).toEqual([]);
  expect(offers()).toEqual([]);
  const queued = () => db().shipBuildQueue.shipId.find(S)!,
    wake = () =>
      operator((ctx) =>
        worldModule.wakeShipBuildQueue(ctx, {
          wake: ctx.db.shipBuildWake.shipId.find(S)!,
        }),
      );
  const queue = queued();
  const lasts = BigInt(queue.stepFinishesMicros - queue.stepStartedMicros);
  expect(queue.status).toBe("active");
  expect(lasts).toBe(BigInt(offer!.seconds) * 1_000_000n);
  // The ship leaves half way and its owner signs out: the work stands still, and keeps its goods.
  const claim = db().stationBerthClaim.shipId.find(S)!,
    online = db().character.id.find(me)!;
  operator((ctx) => {
    ctx.db.stationBerthClaim.shipId.delete(S);
    ctx.db.character.id.update({ ...online, connected: false });
  });
  advanceTo(queue.stepStartedMicros + lasts / 2n);
  wake();
  expect(queued()).toMatchObject({
    status: "paused_undocked",
    reservedJson: queue.reservedJson,
  });
  advanceTo(queue.stepFinishesMicros + 3_600_000_000n);
  wake();
  expect(db().shipComponentDamage.id.find(damageId)).not.toBeNull();
  operator((ctx) => ctx.db.stationBerthClaim.insert(claim));
  wake();
  expect(queued().status).toBe("active");
  advanceTo(queued().stepFinishesMicros + 1n);
  wake();
  operator((ctx) => ctx.db.character.id.update(online));
  expect(db().shipComponentDamage.id.find(damageId)).toBeNull();
  expect(queued()).toBeNull();
  expect(before - credits()).toBe(BigInt(offer!.credits));
  expect([...db().stationFreight.by_character.filter(me)]).toEqual([]);

  expect(reports()[0]).toMatchObject({
    outcome: "complete",
    requested: 1,
    ordered: 1,
    repaired: 1,
    charged: offer!.credits,
    refunded: 0,
  });
  expect(reports(otherSession.auth)).toEqual([]);
  // Empty shelves: nothing is mended out of thin air.
  operator((ctx) => {
    for (const row of [...ctx.db.stationShopStock.iter()] as any[])
      if (
        row.definitionId in goods ||
        row.definitionId === shipPartItemId(mount.component)
      )
        ctx.db.stationShopStock.id.update({ ...row, quantity: 0 });
    ctx.db.shipComponentDamage.insert({
      vitalMicros: 0n,
      id: damageId,
      shipId: S,
      objectId: `mount:${mount.id}`,
      componentId: mount.component,
      catalog: catalog.revision,
      hp: 0,
      maxHp: 120,
      state: "destroyed",
      performance: 0,
      revision: 2n,
      updatedMicros: 0n,
    });
  });
  expect(offers()[0]).toMatchObject({ possible: 0, affordable: 0, credits: 0 });
  expect(JSON.parse(offers()[0]!.shortJson).length).toBeGreaterThan(0);
  expect(() => buy(100_000, `repair-${++ops}`)).toThrow(/material/i);
  expect(details()[0]!.excluded).toEqual([
    {
      name: catalog.get(mount.component)!.label,
      count: 1,
      missing: expect.arrayContaining(JSON.parse(offers()[0]!.shortJson)),
    },
  ]);
  // Owner material can mend a surface even though the radiator still needs supplies.
  operator((ctx) => {
    withEconomyFactors({ "setting:battle-marks:enabled": { price: 2 } }, () =>
      hullHit(ctx, S, [2, 0], "kinetic", [1, 0]),
    );
    keepFreight(
      ctx,
      ctx.db.character.id.find(me)!,
      STATION,
      "patch-kit",
      "common",
      1,
      Infinity,
    );
  });
  expect(details()[0]).toMatchObject({ repairs: 2, affordable: 1, credits: 0 });
  buy(0, `repair-${++ops}`);
  advanceTo(queued().stepFinishesMicros + 1n);
  wake();
  expect(reports()[0]).toMatchObject({
    outcome: "partial",
    requested: 2,
    ordered: 1,
    repaired: 1,
    charged: 0,
    refunded: 0,
  });
  expect(details()[0]).toMatchObject({ repairs: 1, affordable: 0 });
  // A target removed after payment did not get repaired. The existing refund is the source of truth.
  operator((ctx) => {
    for (const row of ctx.db.stationShopStock.iter())
      if (row.definitionId in goods)
        ctx.db.stationShopStock.id.update({ ...row, quantity: 700 });
  });
  const balance = credits(),
    price = details()[0]!.credits;
  buy(price, `repair-${++ops}`);
  operator((ctx) => ctx.db.shipComponentDamage.id.delete(damageId));
  advanceTo(queued().stepFinishesMicros + 1n);
  wake();
  expect(reports()[0]).toMatchObject({
    outcome: "partial",
    requested: 1,
    ordered: 1,
    repaired: 0,
    charged: price,
    refunded: price - Number(balance - credits()),
  });
  expect(details()).toEqual([]);
  operator((ctx) => {
    ctx.db.character.id.update(where);
  });
}, 120_000);

function gridPart(
  definitionId: string,
  containerId = "grid-hold",
  characterId = "",
) {
  const id = "restock-" + ++ops;
  operator((ctx) =>
    ctx.db.inventoryItem.insert({
      id,
      definitionId,
      containerId,
      characterId,
      x: 0,
      y: 0,
      rotated: false,
      grade: 1,
      equipmentSlot: "",
      quantity: 1,
    }),
  );
  return id;
}

it("puts in a finished machine that comes while the drones wait, and says the real time before (#1469)", () => {
  const { doc, catalog } = shipPrefabBinding(db(), S)!,
    mount = doc.mounts.find((m) => m.component === "radiator.md")!,
    part = shipPartItemId(mount.component),
    damageId = `${S}|mount:${mount.id}`,
    bayId = "fast-bay",
    where = db().character.id.find(me)!,
    queued = () => db().shipBuildQueue.shipId.find(S),
    lasts = () =>
      BigInt(queued().stepFinishesMicros - queued().stepStartedMicros),
    lose = (ctx: any) =>
      ctx.db.shipComponentDamage.insert({
        vitalMicros: 0n,
        ...{ id: damageId, shipId: S, objectId: `mount:${mount.id}` },
        ...{ componentId: mount.component, catalog: catalog.revision },
        ...{ hp: 0, maxHp: 120, state: "destroyed", performance: 0 },
        ...{ revision: 1n, updatedMicros: 0n },
      }),
    finish = () => {
      advanceTo(queued().stepFinishesMicros + 1n);
      operator((ctx) =>
        worldModule.wakeShipBuildQueue(ctx, {
          wake: ctx.db.shipBuildWake.shipId.find(S)!,
        }),
      );
      expect(queued()).toBeNull();
      expect(db().shipComponentDamage.id.find(damageId)).toBeNull();
    };
  operator((ctx) => {
    for (const row of [...ctx.db.stationFreight.by_character.filter(me)])
      ctx.db.stationFreight.id.delete(row.id);
    lose(ctx);
  });
  // Even while docked, the bay has no claim on a pack or a neighbouring ship.
  const bag = [...db().inventoryContainer.by_character.filter(me)].find(
    (c) => c.kind === "grid",
  )!;
  const personal = gridPart(part, bag.id, me);
  const other = "other-ship-box";
  operator((ctx) => {
    const copy = ctx.db.inventoryContainer.id.find("grid-hold")!;
    ctx.db.inventoryContainer.insert({
      ...copy,
      id: other,
      shipId: "other-ship",
    });
    ctx.db.shipCargoContainer.insert({
      ...ctx.db.shipCargoContainer.id.find("grid-hold")!,
      id: other,
      shipId: "other-ship",
    });
  });
  const neighbour = gridPart(part, other);
  // No material: the drones wait, for the metal of a new one.
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipRepairQueue(ctx, {
      ...{ shipId: S, operationId: `spare-${++ops}` },
    }),
  );
  expect(queued().status).toBe("paused_missing_material");
  const fromMetal = lasts();
  operator((ctx) =>
    keepFreight(
      ctx,
      ctx.db.character.id.find(me)!,
      ...([STATION, part, "common", 1, Infinity] as const),
    ),
  );
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  expect(queued().status).toBe("paused_missing_material");
  expect(db().inventoryItem.id.find(personal)).toBeTruthy();
  expect(db().inventoryItem.id.find(neighbour)).toBeTruthy();
  expect(freightQty(part)).toBe(1);
  const onboard = gridPart(part);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resumeShipBuildQueue(ctx, { shipId: S }),
  );
  expect(db().inventoryItem.id.find(onboard)).toBeNull();
  expect(queued().status).toBe("active");
  const [step] = JSON.parse(queued().stepsJson);
  expect(step.materialBill).toEqual({ [part]: 1 });
  expect(lasts()).toBe(BigInt(step.durationMicros));
  expect(lasts()).toBeLessThan(fromMetal / 2n);
  finish();
  expect(freightQty(part)).toBe(1);
  operator((ctx) => {
    for (const id of [personal, neighbour]) ctx.db.inventoryItem.id.delete(id);
    ctx.db.inventoryContainer.id.delete(other);
    ctx.db.shipCargoContainer.id.delete(other);
    for (const row of [...ctx.db.stationFreight.by_character.filter(me)])
      ctx.db.stationFreight.id.delete(row.id);
  });

  // A ship with faster drones than those of the station: the offer counts with them.
  operator((ctx) => {
    lose(ctx);
    ctx.db.character.id.update({ ...where, shipId: S });
    setUpShelves(ctx, STATION, KEYSTONE_PLAN.id);
    for (const row of [...ctx.db.stationShopStock.iter()] as any[])
      ctx.db.stationShopStock.id.update({ ...row, quantity: 700 });
    const wallet = ctx.db.characterWallet.characterId.find(me)!;
    ctx.db.characterWallet.characterId.update({ ...wallet, credits: 100_000n });
  });
  const offer = () =>
      world.harness.withReducerTx(session.auth, ownRepairOffer)[0]!,
    byStation = offer().seconds;
  operator((ctx) => {
    insertPart(ctx.db, "shipPowerDevice", {
      ...{ id: bayId, shipId: S, mountId: "mount:fast-bay" },
      definition: "ship-components-v1@1/drone-bay.md@1",
      ...{ energyJ: 100_000, running: true, issuedMicros: 0n },
    });
    const drone = { phase: "docked", quality: "rare", itemLevel: 30 };
    ctx.db.shipRepairBay.insert({
      ...{ deviceId: bayId, shipId: S, mountId: "mount:fast-bay" },
      ...{ enabled: true, revision: 1n },
      stateJson: JSON.stringify({
        ...{ stock: {}, bench: { facility: "fabricator_sm" } },
        bay: {
          ...{ origin: [0, 0, 0], rangeM: 25, slots: 4, activeKw: 25 },
          drones: [0, 1, 2, 3].map((slot) => ({ slot, ...drone })),
        },
      }),
    });
  });
  const { seconds, credits } = offer();
  expect(seconds).toBeLessThan(byStation);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.buyShipRepair(ctx, {
      ...{ shipId: S, stationId: STATION, mostCredits: credits },
      operationId: `fast-${++ops}`,
    }),
  );
  expect(lasts()).toBe(BigInt(seconds) * 1_000_000n);
  // Simulate a paid queue created before the additive job table existed.
  operator((ctx) => ctx.db.stationRepairJob.shipId.delete(S));
  finish();
  expect(
    world.harness.withReducerTx(session.auth, ownStationRepairReport),
  ).toEqual([]);
  operator((ctx) => {
    ctx.db.shipRepairBay.deviceId.delete(bayId);
    ctx.db.shipPowerDevice.id.delete(bayId);
    ctx.db.character.id.update(where);
  });
}, 120_000);

it("offers a marked hull at the yard and spends the reserved kit when the drone finishes", () => {
  operator((ctx) => {
    withEconomyFactors({ "setting:battle-marks:enabled": { price: 2 } }, () =>
      hullHit(ctx, S, [2, 0], "kinetic", [1, 0]),
    );
    keepFreight(
      ctx,
      ctx.db.character.id.find(me)!,
      STATION,
      "patch-kit",
      "common",
      1,
      Infinity,
    );
  });
  const kit = gridPart("patch-kit");
  const before = freightQty("patch-kit");
  expect(
    world.harness.withReducerTx(session.auth, ownRepairOffer)[0],
  ).toMatchObject({ repairs: 1, possible: 1 });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipRepairQueue(ctx, {
      shipId: S,
      operationId: "surface-queue",
    }),
  );
  const q = db().shipBuildQueue.shipId.find(S)!;
  expect(q.status).toBe("active");
  expect(JSON.parse(q.stepsJson)[0].materialBill).toEqual({ "patch-kit": 1 });
  expect(db().surfaceDamage.count()).toBe(1n);
  advanceTo(q.stepFinishesMicros + 1n);
  operator((ctx) =>
    worldModule.wakeShipBuildQueue(ctx, {
      wake: ctx.db.shipBuildWake.shipId.find(S)!,
    }),
  );
  expect(db().shipBuildQueue.shipId.find(S)).toBeNull();
  expect(db().surfaceDamage.count()).toBe(0n);
  expect(freightQty("patch-kit")).toBe(before);
  expect(db().inventoryItem.id.find(kit)).toBeNull();
}, 120_000);

it("yard drones wait for a crate in the pane and finish the same job when it moves", () => {
  const deckId = db().gameShipAccess.shipId.find(S).deckId;
  const { doc, catalog } = shipPrefabBinding(db(), S)!;
  const walls = deriveInterior(doc, 0, catalog).partitions;
  const i = walls.findIndex(
    (w) => w.type === "window" && w.rooms.every(Boolean),
  );
  const { a, b } = walls[i];
  const x = (a[0] + b[0]) / 2,
    y = (a[1] + b[1]) / 2;
  world.harness.withReducerTx(session.auth, (ctx) => {
    const actor = { ...ctx.db.character.id.find(me)!, shipId: S };
    const hit = {
      kind: "glass" as const,
      targetId: "wall-" + i,
      point: prefabToShipMetres(doc)([x, y]),
      normal: [1, 0, 0] as [number, number, number],
      distanceM: 1,
    };
    withEconomyFactors({ "setting:battle-marks:enabled": { price: 2 } }, () =>
      deckHits(ctx, actor, deckId, "compact-pistol", [hit, hit, hit], 0, false),
    );
  });
  gridPart("glass");
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.startShipRepairQueue(ctx, {
      shipId: S,
      operationId: "replace-pane",
    }),
  );
  const queue = () => db().shipBuildQueue.shipId.find(S);
  expect(JSON.parse(queue().stepsJson)[0].materialBill).toEqual({ glass: 1 });
  operator((ctx) =>
    ctx.db.shipCargoContainer.insert({
      id: "blocking-crate",
      shipId: S,
      deckId,
      x: x - 0.5,
      y: y - 0.5,
      sizeClass: "cargo-crate-tall",
      quarterTurns: 0,
      baseZM: 0,
      label: "Box",
      revision: 1n,
      updatedMicros: 0n,
    }),
  );
  const wake = () => {
    advanceTo(queue().stepFinishesMicros + 20_000_000n);
    operator((ctx) =>
      worldModule.wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(S)!,
      }),
    );
  };
  wake();
  expect(queue()).toMatchObject({
    currentStep: 0,
    status: "paused_occupied",
    statusReason: expect.stringMatching(/in the way/),
  });
  expect(db().surfaceDamage.count()).toBe(1n);
  operator((ctx) => ctx.db.shipCargoContainer.id.delete("blocking-crate"));
  wake();
  expect(queue().status).toBe("active");
  wake();
  expect(queue()).toBeNull();
  expect(db().surfaceDamage.count()).toBe(0n);
}, 120000);
