import { knowsStation } from "./rules/work-visibility";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
/** The ships somebody has in sight. Unless a test says otherwise, all of them. */
const sight = vi.hoisted(() => ({ ships: undefined as string[] | undefined }));
vi.mock("./shared-world-views", async (original) => ({
  ...(await original<typeof import("./shared-world-views")>()),
  visibleShipIds: (ctx: any) =>
    sight.ships ?? [...ctx.db.shipWorldMotion.iter()].map((m: any) => m.shipId),
}));
vi.mock("./auth", () => ({ requireGame: () => {}, canConsume: () => true }));
vi.mock("./input-control", () => ({ consumeInputControl: () => true }));
vi.mock("./interactions", () => ({ leaveCouch: () => {} }));
vi.mock("./construction-pilot-authority", () => ({
  recoverConstructionPilotAuthority: () => {},
  constructionPilotRepository: (ctx: any) => ctx.db.constructionPilotSeat,
}));
vi.mock("./construction-pilot", () => ({
  constructionPilotCanControl: (seats: any, id: string) =>
    !!seats.characterId.find(id),
}));
vi.mock("./ship-operator", () => ({
  archiveJson: (value: unknown) =>
    JSON.stringify(value, (_, v) => (typeof v === "bigint" ? `${v}` : v)),
  priorOperation: () => undefined,
  requireShipOperator: (ctx: any) => {
    if (!ctx.operator) throw Error("Ship operator required");
  },
}));
// The ship's own floor is not what is tested here: every point of it is free.
vi.mock("./character-death", () => ({
  freeDeckSpot: (_c: any, _a: any, _i: any, _d: any, _l: any, p: number[]) => ({
    x: p[0],
    y: p[1],
  }),
}));

import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { HOME_PAD_PLAN, homePadId } from "@sidereal/content/home-pad";
import { hangarsOf } from "./station-hangars";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { headingOf, rotate } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  STATION_AIRLOCK,
  hatchFront,
  hatchOffsets,
  stationChamber,
  stationHatches,
} from "@sidereal/sim/station-airlock";
import {
  STATION_DOCKING,
  berthFrame,
  fitBerth,
  shipBerths,
} from "@sidereal/sim/station-docking";
import { FED_WREN_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { FEDERATION_FLEET_PINS } from "./faction-fleet-pins";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  logicDoorOpen,
  shipPrefabBinding,
  signalShipLogic,
  stepShipLogic,
} from "./ship-logic";
import { CREW_WARDROBE, EVA_SUIT_SET } from "@sidereal/content/crew-wardrobe";
import { ATTACKER_BERTH_TEXT } from "@sidereal/sim/station-defence";
import { reseatInBerth } from "./ship-berth-seat";
import { isShipClamped, shipDockingProfile } from "./station-berths";
import {
  cancelStationBerth,
  giveUpHangar,
  leaveStationBerth,
  bringBelow,
  moorShip,
  ownStationBerths,
  requestStationBerth,
  setStationBerthClosed,
  stepStationBerths,
  tryBoardFromStation,
  tryStepAshore,
  visibleStationBerths,
} from "./station-docking";
import { chooseHangar, letIntoHangar, ownHangars } from "./hangar-guests";
import { hangarOf, shipsInHangarsOf } from "./station-hangars";
import { layHangarFloor } from "./hangar-floor";
import { settlePassengerAshore } from "./construction-passenger-authority";
import { turnWalk } from "./walk-floor";
import { floatFree, stepEva, tryStepOut } from "./eva";
import { useStationAirlock } from "./station-airlock";
import { stepStationHatches, visibleStationHatches } from "./station-hatches";
import {
  enterStation,
  leaveStation,
  placeCharacter,
  placeOnStation,
  writeStation,
  stepStationActor,
} from "./station-plan-host";
import { stationPassages } from "./station-passages";
import { stepStationWaysFor } from "./station-ways";
import { currentInteriorCrew } from "./construction-passenger-views";
import { allShipMotions, everyShipIn, shipMotionsIn } from "./ship-motion";
import { PAD, PAD_SECONDS } from "@sidereal/sim/station-pad";
import { stationFrame, stationPlace, stationSight } from "./station-visit";
import { isCompartmentSealed } from "./compartment-pressure";
import { mockTable } from "./station-test-tables";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  readGroundPlacement,
  writeGroundPlacement,
} from "@sidereal/sim/ground-placement";
import {
  shipToStation,
  stationToShip,
} from "@sidereal/sim/station-berth-floor";
import {
  STATION_BODY_RADIUS_M,
  stationDeckId,
} from "@sidereal/sim/station-structure";

const STATION = "keystone";
/** The station stands turned and away from the origin, so that a mixed-up frame shows. */
const HOST = { x: 5000, y: -3000, heading: 0.7 };
const wren = prefabById("fed.s.wren")!;
// The server keeps parsed ships by id and revision, so the two kinds differ in it.
const SMALL = {
  revision: 1n,
  pin: FED_WREN_PIN,
  documentJson: JSON.stringify(
    prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
  ),
};
const kestrel = FEDERATION_FLEET_PINS.find(
  ({ prefabId }) => prefabId === "fed.l.kestrel-fleet",
)!;
const LARGE = {
  revision: 2n,
  pin: kestrel,
  documentJson: JSON.stringify(
    prefabConstructionDocument(
      PREFAB_SHIPS.find((ship) => ship.id === kestrel.prefabId)!,
      prefabComponentCatalogFor(kestrel.catalogRevision),
    ),
  ),
};
const bastion = SHIP_PLAN_PINS.find(
  (p) => p.prefabId === "fed.l.bastion-plan",
)!;
const BASTION = {
  pin: bastion,
  revision: 4n,
  documentJson: JSON.stringify(
    prefabConstructionDocument(
      prefabById(bastion.prefabId)!,
      prefabComponentCatalogFor(bastion.catalogRevision),
    ),
  ),
};
/** The Wren as the drones moor it when there is no engine in it yet (#1491). */
const NO_ENGINE = {
  ...SMALL,
  revision: 3n,
  documentJson: JSON.stringify(
    prefabConstructionDocument(
      {
        ...wren,
        mounts: wren.mounts.filter(
          (m) => !defaultPrefabComponentCatalog().get(m.component)?.thrustN,
        ),
      },
      defaultPrefabComponentCatalog(),
    ),
  ),
};

function fixture(stationId = STATION) {
  const tables: Record<string, [string, Record<string, string>?]> = {
    character: ["id", { by_owner: "owner" }],
    characterVitals: ["characterId"],
    lifecycleOutbox: ["id"],
    objectLifecycle: ["id"],
    lifecycleEvent: ["id"],
    lifecycleCursor: ["id"],
    ship: ["id", { by_owner: "owner" }],
    input: ["characterId"],
    constructionInstance: ["id", { by_owner: "owner" }],
    constructionDeck: ["id", { by_instance: "instanceId" }],
    constructionFlightBinding: ["shipId"],
    constructionFlightDirty: ["shipId"],
    constructionLocation: ["characterId", { by_instance: "instanceId" }],
    constructionPassengerVisit: ["characterId", { by_ship: "shipId" }],
    constructionPassengerGrant: [
      "id",
      { by_ship: "shipId", by_grantee: "granteeOwner" },
    ],
    authSession: ["id", { by_owner: "owner" }],
    constructionPilotSeat: ["characterId"],
    couchSeat: ["characterId"],
    constructionFlightReview: ["characterId"],
    station: ["shipId"],
    gameShipAccess: ["shipId", { by_owner: "owner" }],
    shipMountSlot: ["id", { by_ship: "shipId" }],
    characterCargoReach: ["id"],
    worldAdmission: ["characterId", { by_owner: "owner" }],
    shipWorldMotion: ["shipId", { by_system: "systemId", by_cell: "systemId" }],
    shipLogicState: ["key", { by_ship: "shipId" }],
    shipLogicTimer: ["key", { by_ship: "shipId" }],
    shipDockingLink: ["id", { by_ship_a: "shipAId", by_ship_b: "shipBId" }],
    shipDockingReceipt: ["key", { by_actor: "actorId" }],
    shipOperatorOperation: ["operationId"],
    combatAim: ["characterId"],
    evaBody: ["characterId", { by_anchor: "anchorId" }],
    evaSuit: ["characterId"],
    evaAirlockCycle: ["characterId"],
    inventoryItem: ["id", { by_character: "characterId" }],
    evaTetherLink: [
      "id",
      {
        by_owner: "sourceOwner",
        by_target: "targetId",
        by_system: "systemId",
      },
    ],
    retiredIdentity: ["source"],
    stationPlanHost: ["stationId", { by_system: "systemId" }],
    transitGateStructure: ["gateId", { by_system: "systemId" }],
    stationTester: ["owner"],
    stationVisit: ["characterId", { by_station: "stationId" }],
    stationBerthClaim: ["shipId", { by_station: "stationId" }],
    stationBerthState: ["key", { by_station: "stationId" }],
    stationAttacker: ["id", { by_ship: "shipId", by_station: "stationId" }],
    ownStation: ["shipId"],
    shipPowerState: ["shipId"],
    stationHatch: ["key", { by_station: "stationId" }],
    hangarGuest: ["id", { by_ship: "shipId", by_character: "characterId" }],
    shipInventoryGrant: [
      "id",
      { by_grantee: "granteeOwner", by_ship: "shipId" },
    ],
    armouryCopy: ["itemId", { by_character: "characterId" }],
    stationBeamJob: ["containerId", { by_ship: "shipId" }],
    inventoryContainer: ["id", { by_ship: "shipId" }],
    storageBinding: ["id"],
    stationDoorState: ["id", { by_station: "stationId" }],
    stationLiftState: ["id", { by_station: "stationId" }],
    stationGateState: ["id", { by_station: "stationId" }],
  };
  const db: any = {};
  for (const [name, [key, indexes]] of Object.entries(tables))
    db[name] = mockTable(key, indexes);
  db.stationBerthClaim.berthKey = {
    find: (key: string) =>
      [...db.stationBerthClaim.iter()].find((row) => row.berthKey === key),
  };
  db.storageBinding.containerId = {
    find: (id: string) =>
      [...db.storageBinding.iter()].find((row) => row.containerId === id),
  };
  db.stationPlanHost.insert({
    stationId,
    planId: plan.id,
    planRevision: plan.revision,
    systemId: "sol",
    name: "Keystone",
    factionId: "",
    stage: "public",
    revision: 1n,
    updatedMicros: 0n,
    ...HOST,
  });
  let now = 100_000_000n,
    serial = 0;
  const context = (sender: Identity, operator = false): any => ({
    db,
    sender,
    operator,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({ toString: () => `uuid-${++serial}` }),
  });
  const world = (at: readonly [number, number]) => {
    const c = Math.cos(HOST.heading),
      s = Math.sin(HOST.heading);
    return {
      x: HOST.x + at[0] * c - at[1] * s,
      y: HOST.y + at[0] * s + at[1] * c,
    };
  };
  /** A pilot in the seat of their own Wren, at a pose in the station frame. */
  const install = (
    n: number,
    at: { x: number; y: number; heading: number },
    { pin, documentJson, revision } = SMALL,
  ) => {
    const owner = Identity.fromString(String(n).repeat(64)),
      id = `char-${n}`,
      shipId = `ship-${n}`,
      deckId = `${shipId}:deck`;
    db.ship.insert({ id: shipId, owner, name: shipId, revision: 1n });
    db.character.insert({
      id,
      owner,
      name: id,
      shipId,
      localX: 0,
      localY: 0,
      connected: true,
      sprinting: false,
    });
    db.constructionInstance.insert({
      id: shipId,
      owner,
      workspaceId: "trusted-starter-templates",
      blueprintId: `trusted-prefab:${pin.prefabId}@${pin.catalogRevision}`,
      blueprintSha256: pin.blueprintSha256,
      documentJson,
      spawnX: 0,
      spawnY: 0,
      revision,
    });
    db.constructionDeck.insert({
      id: deckId,
      instanceId: shipId,
      sourceDeckId: "deck-0",
      elevation: 0,
    });
    db.constructionFlightBinding.insert({ shipId, lifecycle: "active" });
    db.constructionLocation.insert({
      characterId: id,
      visitId: `visit-${n}`,
      instanceId: shipId,
      deckId,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      revision: 1n,
    });
    db.gameShipAccess.insert({
      id: `access-${n}`,
      shipId,
      instanceId: shipId,
      deckId,
      characterId: id,
      owner,
      templateSha256: pin.blueprintSha256,
      instanceRevision: revision,
      lifecycle: "active",
      revoked: false,
    });
    db.worldAdmission.insert({
      characterId: id,
      owner,
      systemId: "sol",
      shipId,
      revision: 1n,
    });
    db.constructionPilotSeat.insert({ characterId: id, shipId });
    db.shipWorldMotion.insert({
      shipId,
      systemId: "sol",
      cellX: 0n,
      cellY: 0n,
      ...world([at.x, at.y]),
      vx: 0,
      vy: 0,
      heading: at.heading + HOST.heading,
      omega: 0,
      serverTick: 1n,
    });
    db.input.insert({
      characterId: id,
      throttle: 1,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      updatedMicros: 0n,
      walkOwedMicros: 0n,
    });
    return { owner, id, shipId };
  };
  const operation = () => `op-${++serial}`;
  return {
    db,
    context,
    install,
    ask: (who: { owner: Identity }, berthId = "") =>
      requestStationBerth(context(who.owner), {
        stationId,
        berthId,
        operationId: operation(),
      }),
    leave: (who: { owner: Identity }) =>
      leaveStationBerth(context(who.owner), { operationId: operation() }),
    cancel: (who: { owner: Identity }) =>
      cancelStationBerth(context(who.owner), { operationId: operation() }),
    close: (berthId: string, closed = true) =>
      setStationBerthClosed(
        context(Identity.fromString("9".repeat(64)), true),
        {
          operationId: operation(),
          stationId: STATION,
          berthId,
          closed,
        },
      ),
    claim: (who: { shipId: string }) =>
      db.stationBerthClaim.shipId.find(who.shipId),
    now: () => now,
    /** Time passes with one step at its end. */
    skip(seconds: number) {
      now += BigInt(seconds) * 1_000_000n;
      stepStationBerths(context(Identity.fromString("9".repeat(64))));
    },
    /** World steps of 50 ms; the physics does nothing here. */
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 20); i++) {
        now += 50_000n;
        const ctx = context(Identity.fromString("9".repeat(64)));
        stepStationBerths(ctx);
        stepShipLogic(ctx);
        stepStationHatches(ctx);
        stepEva(ctx);
      }
    },
    at: (who: { shipId: string }) => {
      const { x, y, heading } = db.shipWorldMotion.shipId.find(who.shipId),
        dx = x - HOST.x,
        dy = y - HOST.y,
        c = Math.cos(HOST.heading),
        s = Math.sin(HOST.heading);
      return {
        x: dx * c + dy * s,
        y: dy * c - dx * s,
        heading: heading - HOST.heading,
      };
    },
    /** `floorId`: the floor on which the command was made, as a client of today says it. */
    walk(who: { id: string }, dx: number, dy: number, steps = 1, floorId = "") {
      for (let i = 0; i < steps; i++) {
        const ctx = context(Identity.fromString("9".repeat(64))),
          actor = db.character.id.find(who.id),
          command = turnWalk(db, actor.shipId, {
            dx,
            dy,
            sprint: false,
            walkFloorId: floorId,
          });
        if (tryStepOut(ctx, actor, command)) continue;
        if (tryBoardFromStation(ctx, actor, command)) continue;
        if (stepStationActor(ctx, actor, command, 0.05)) continue;
        actor.localX += command.dx * 0.12;
        actor.localY += command.dy * 0.12;
      }
      return db.character.id.find(who.id);
    },
  };
}
type Fixture = ReturnType<typeof fixture>;

/** The rest pose of a Wren at a berth, moved out by some metres. */
const poseAt = (berthId: string, out: number, kind = SMALL) => {
  const probe = fixture();
  probe.install(1, { x: 0, y: 0, heading: 0 }, kind);
  const ship = shipDockingProfile(shipPrefabBinding(probe.db, "ship-1")!);
  const result = fitBerth(plan, berthId, ship);
  if (!result.ok)
    throw Error(`${berthId}: ${result.code} ${JSON.stringify(ship.airlocks)}`);
  const f = berthFrame(
    plan,
    shipBerths(plan).find(({ id }) => id === berthId)!,
  );
  const { pose } = result.fit;
  return {
    x: pose.x + f.out[0] * out,
    y: pose.y + f.out[1] * out,
    heading: pose.heading,
  };
};
const dock = (f: Fixture, n: number, berthId: string, kind = SMALL) => {
  const who = f.install(n, poseAt(berthId, 5, kind), kind);
  f.ask(who, berthId);
  f.run(20);
  return who;
};

describe("station berths", () => {
  let f: Fixture;
  beforeEach(() => {
    f = fixture();
  });

  it("rechecks the Bastion's L1 reservation before the clamps commit the pose (#2990)", () => {
    const who = f.install(1, poseAt("L1", 5, BASTION), BASTION);
    f.ask(who, "L1");
    const { toX, toY, shiftM, collarM } = f.claim(who);
    expect(shiftM).toBeGreaterThan(0);
    // A saved reservation made by the old hull-only fitter.
    f.db.stationBerthClaim.shipId.update({
      ...f.claim(who),
      toX: 236,
      toY: 125,
      shiftM: 0,
      collarM: 6,
    });
    f.run(20);
    expect(f.claim(who)).toMatchObject({
      phase: "docked",
      toX,
      toY,
      shiftM,
      collarM,
      collarOut: true,
      doorOpened: true,
    });
    expect(f.at(who).x).toBeCloseTo(toX, 5);
    expect(f.at(who).y).toBeCloseTo(toY, 5);
  });

  it("reseats the ship and collar for a change of engines alone", () => {
    const who = dock(f, 1, "L1", BASTION);
    const { doc, catalog } = shipPrefabBinding(f.db, who.shipId)!;
    const stripped = {
      ...doc,
      mounts: doc.mounts.filter(
        (m) => m.attach !== "face" || m.normal !== "aft",
      ),
    };
    const original = f.claim(who);
    reseatInBerth(f.context(who.owner), who.shipId, doc, stripped, catalog);
    const next = f.claim(who);
    expect(next.collarM).toBeLessThan(original.collarM);
    expect(f.at(who).x).toBeCloseTo(next.toX, 5);
  });

  it("docks a ship however many are parked at the station", () => {
    const [first, second] = shipBerths(plan).filter((b) => b.kind === "pad"),
      resting = dock(f, 1, first.id);
    f.run(20);
    const parked = { ...f.claim(resting) };
    expect(parked).toMatchObject({ collarOut: true, doorOpened: true });
    const { shipWorldMotion, constructionInstance, constructionFlightBinding } =
      f.db;
    for (let i = 0; i < 130; i++) {
      const shipId = `parked-${i}`;
      for (const [table, key] of [
        [shipWorldMotion, "shipId"],
        [constructionInstance, "id"],
        [constructionFlightBinding, "shipId"],
      ] as const)
        table.insert({ ...table[key].find(resting.shipId), [key]: shipId });
      f.db.stationBerthClaim.insert({
        ...parked,
        ...{ shipId, berthKey: parked.berthKey.replace("ship-1", shipId) },
      });
    }
    const next = f.install(2, poseAt(second.id, 5));
    f.ask(next, second.id);
    f.run(3);
    expect(f.db.stationBerthClaim.shipId.find("parked-129")).toBeTruthy();
    expect(f.claim(next).phase).toBe("sinking");
  });

  it("reserves, takes over gently, holds, and opens both doors", () => {
    const start = poseAt("N2", 6),
      rest = poseAt("N2", 0),
      who = f.install(1, start);
    f.ask(who, "N2");
    expect(f.claim(who)).toMatchObject({ phase: "assigned", berthId: "N2" });
    f.run(0.05);
    expect(f.claim(who).phase).toBe("clamping");
    expect(f.db.input.characterId.find(who.id).throttle).toBe(0);
    let last = f.at(who);
    for (let i = 0; i < 400 && f.claim(who).phase === "clamping"; i++) {
      f.run(0.05);
      const next = f.at(who);
      expect(Math.hypot(next.x - last.x, next.y - last.y)).toBeLessThan(0.2);
      last = next;
    }
    expect(f.claim(who).phase).toBe("docked");
    f.run(STATION_DOCKING.collarSeconds + 1);
    expect(f.claim(who)).toMatchObject({ collarOut: true, doorOpened: true });
    expect(f.at(who).x).toBeCloseTo(rest.x, 6);
    expect(f.at(who).y).toBeCloseTo(rest.y, 6);
    expect(isShipClamped(f.db, who.shipId)).toBe(true);
    const ctx = f.context(who.owner),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      { entryId } = f.claim(who),
      room = binding.eva.entries.find(({ id }) => id === entryId)!.room!;
    expect(logicDoorOpen(f.db, binding, entryId)).toBe(true);
    expect(stationPassages(ctx, STATION).doors.has("N2")).toBe(true);
    // The open door does not let the ship's air out.
    expect(isCompartmentSealed(ctx, who.shipId, room)).toBe(true);
  });

  it("lets the pilot walk onto the Wharf and back at one point of the world", () => {
    const who = dock(f, 1, "N2");
    const claim = f.claim(who),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      entry = binding.eva.entries.find(({ id }) => id === claim.entryId)!,
      actor = f.db.character.id.find(who.id);
    f.db.constructionPilotSeat.characterId.delete(who.id);
    Object.assign(actor, { localX: entry.inside[0], localY: entry.inside[1] });
    const c = Math.cos(claim.toHeading),
      s = Math.sin(claim.toHeading);
    const point = (body: any) =>
      body.shipId === STATION
        ? [body.localX, body.localY]
        : [
            claim.toX + body.localX * c - body.localY * s,
            claim.toY + body.localX * s + body.localY * c,
          ];
    let last = point(actor);
    const follow = (dx: number, dy: number, until: string) => {
      for (let i = 0; i < 80; i++) {
        const body = f.walk(who, dx, dy),
          next = point(body);
        expect(
          Math.hypot(next[0]! - last[0]!, next[1]! - last[1]!),
        ).toBeLessThan(0.3);
        last = next;
        if (body.shipId === until) return true;
      }
      return false;
    };
    const [nx, ny] = entry.normal;
    expect(follow(nx, ny, STATION)).toBe(true);
    expect(f.db.stationVisit.characterId.find(who.id)).toMatchObject({
      stationId: STATION,
      returnShipId: who.shipId,
    });
    // On through the tube and the hatch into the Wharf.
    const berth = berthFrame(
      plan,
      shipBerths(plan).find(({ id }) => id === "N2")!,
    );
    const inward = [-berth.out[0], -berth.out[1]] as const;
    f.walk(who, inward[0], inward[1], 60);
    const inside = f.db.character.id.find(who.id);
    expect(
      (inside.localX - berth.at[0]) * inward[0] +
        (inside.localY - berth.at[1]) * inward[1],
    ).toBeGreaterThan(1);
    last = point(inside);
    expect(follow(berth.out[0], berth.out[1], who.shipId)).toBe(true);
    expect(f.db.stationVisit.characterId.find(who.id)).toBeUndefined();
  });

  // #745: the hatch of a ship that stands in its own hangar at every quarter turn, at a slant.
  describe("a ship turned by quarter turns", () => {
    /** In and out again with every command 200 ms late. Returns how often the floor changed each way. */
    const visit = (
      heading: number,
      slant: number,
      across: number,
      tells: boolean,
    ) => {
      const f = fixture(),
        who = f.install(1, poseAt("P1", 0));
      f.ask(who, "P1");
      for (let i = 0; i < 60 && !f.claim(who).doorOpened; i++) f.run(1);
      const claim = f.claim(who);
      expect(claim).toMatchObject({ phase: "docked", doorOpened: true });
      f.db.constructionPilotSeat.characterId.delete(who.id);
      f.db.stationBerthClaim.shipId.update({ ...claim, toHeading: heading });
      f.run(1);
      const entry = shipPrefabBinding(f.db, who.shipId)!.eva.entries.find(
          ({ id }) => id === claim.entryId,
        )!,
        actor = () => f.db.character.id.find(who.id);
      const turned = ([x, y]: readonly number[], by: number) => [
        x! * Math.cos(by) - y! * Math.sin(by),
        x! * Math.sin(by) + y! * Math.cos(by),
      ];
      // `way` is in the directions of the station, whatever floor the walker is on.
      const go = (way: readonly number[], until: string) => {
        const sent: { d: readonly number[]; floorId: string }[] = [];
        let changes = 0,
          there = 0;
        // The key is held a little longer than the walker needs.
        for (let i = 0; i < 50 && there < 8; i++) {
          const { shipId } = actor(),
            aboard = shipId === who.shipId;
          sent.push({
            d: aboard ? turned(way, -heading) : way,
            floorId: shipId,
          });
          const late = sent[i - 4];
          if (late)
            f.walk(who, late.d[0]!, late.d[1]!, 1, tells ? late.floorId : "");
          if (actor().shipId !== shipId) changes++;
          if (actor().shipId === until) there++;
          // The deck of this fixture has no walls. These are the sides of the hatch and the hull.
          const at = actor();
          if (at.shipId === who.shipId) {
            const d = [at.localX - entry.hatch[0], at.localY - entry.hatch[1]],
              dot = (v: readonly number[]) => d[0]! * v[0]! + d[1]! * v[1]!,
              along = Math.max(-0.35, Math.min(0.35, dot(entry.along))),
              out = Math.min(-0.3, dot(entry.normal));
            Object.assign(at, {
              localX:
                entry.hatch[0] + entry.along[0] * along + entry.normal[0] * out,
              localY:
                entry.hatch[1] + entry.along[1] * along + entry.normal[1] * out,
            });
          }
        }
        expect(actor().shipId).toBe(until);
        return changes;
      };
      const out = turned(entry.normal, heading);
      Object.assign(actor(), {
        localX: entry.inside[0] - entry.along[0] * across,
        localY: entry.inside[1] - entry.along[1] * across,
      });
      const ashore = go(turned(out, slant), STATION);
      return [ashore, go(turned(out, Math.PI + slant), who.shipId)];
    };
    const cases = [-60, -45, -20, 0, 20, 45, 60].flatMap((slant) =>
      [-0.3, 0, 0.3].map((across) => [(slant * Math.PI) / 180, across]),
    );

    it("takes nobody back who goes through the hatch at any quarter turn", () => {
      for (const degrees of [0, 90, 180, 270]) {
        const heading = (degrees * Math.PI) / 180;
        for (const [slant, across] of cases)
          expect(
            visit(heading, slant!, across!, true),
            `${degrees}deg ${slant} ${across}`,
          ).toEqual([1, 1]);
      }
    });
    it("needs to know the floor on rotated headings", () => {
      for (const degrees of [90, 180, 270]) {
        const heading = (degrees * Math.PI) / 180;
        const moves = cases.map(([slant, across]) => {
          try {
            return Math.max(...visit(heading, slant!, across!, false));
          } catch {
            return 9;
          }
        });
        expect(Math.max(...moves), `${degrees}deg`).toBeGreaterThan(1);
      }
    });
  });

  it("a non-tester guest can step ashore from a tester's ship and see just this host", () => {
    const pilot = dock(f, 1, "N1", SMALL);
    const guest = f.install(2, { x: 900, y: 900, heading: 0 });
    f.db.stationPlanHost.stationId.find(STATION).stage = "testers";
    f.db.stationTester.insert({ owner: pilot.owner });
    const entry = shipPrefabBinding(f.db, pilot.shipId)!.eva.entries.find(
      (e) => e.id === f.claim(pilot).entryId,
    )!;
    f.db.constructionPilotSeat.characterId.delete(guest.id);
    Object.assign(f.db.character.id.find(guest.id), {
      shipId: pilot.shipId,
      localX: entry.inside[0],
      localY: entry.inside[1],
    });
    Object.assign(f.db.constructionLocation.characterId.find(guest.id), {
      instanceId: pilot.shipId,
      deckId: pilot.shipId + ":deck",
    });
    const sees = () =>
      knowsStation(f.context(guest.owner), guest.owner, STATION);
    expect(sees()).toBe(false);
    for (
      let i = 0;
      i < 60 && f.db.character.id.find(guest.id).shipId !== STATION;
      i++
    )
      f.walk(guest, entry.normal[0], entry.normal[1]);
    expect(f.db.stationVisit.characterId.find(guest.id)).toMatchObject({
      stationId: STATION,
      returnShipId: pilot.shipId,
    });
    expect(sees()).toBe(true);
  });
  it.each([
    ["L1", LARGE],
    ["N1", SMALL],
  ])("lets people out at %s, and the ship away again", (berthId, kind) => {
    const who = dock(f, 1, berthId, kind);
    const claim = f.claim(who);
    expect(claim).toMatchObject({ phase: "docked", doorOpened: true });
    const entry = shipPrefabBinding(f.db, who.shipId)!.eva.entries.find(
      ({ id }) => id === claim.entryId,
    )!;
    const actor = f.db.character.id.find(who.id);
    f.db.constructionPilotSeat.characterId.delete(who.id);
    Object.assign(actor, { localX: entry.inside[0], localY: entry.inside[1] });
    for (let i = 0; i < 60 && actor.shipId !== STATION; i++)
      Object.assign(actor, f.walk(who, entry.normal[0], entry.normal[1]));
    expect(actor.shipId).toBe(STATION);
    // A few steps on from the ship's door, still on a floor of the station.
    const c = Math.cos(claim.toHeading),
      s = Math.sin(claim.toHeading),
      out = [
        entry.normal[0] * c - entry.normal[1] * s,
        entry.normal[0] * s + entry.normal[1] * c,
      ] as const;
    const from = [actor.localX, actor.localY];
    const later = f.walk(who, out[0], out[1], 20);
    expect(
      Math.hypot(later.localX - from[0]!, later.localY - from[1]!),
    ).toBeGreaterThan(1.5);
    // Back aboard, and the ship may go.
    for (let i = 0; i < 80 && later.shipId === STATION; i++)
      Object.assign(later, f.walk(who, -out[0], -out[1]));
    expect(later.shipId).toBe(who.shipId);
    f.db.constructionPilotSeat.insert({
      characterId: who.id,
      shipId: who.shipId,
    });
    Object.assign(f.db.character.id.find(who.id), { localX: 0, localY: 0 });
    f.leave(who);
    f.run(14);
    expect(f.claim(who).phase).toBe("departing");
  });

  it.each(["open", "revoked", "expired", "old save", "another system"])(
    "preserves a passenger's own shuttle route through a station visit (%s)",
    (mode) => {
      const pilot = dock(f, 1, "N2"),
        guest = f.install(2, { x: 900, y: 900, heading: 0 }),
        { db } = f,
        ctx = f.context(guest.owner),
        actor = () => db.character.id.find(guest.id),
        visit = () => db.stationVisit.characterId.find(guest.id),
        passenger = () =>
          db.constructionPassengerVisit.characterId.find(guest.id),
        admission = () => db.worldAdmission.characterId.find(guest.id),
        claim = f.claim(pilot),
        entry = shipPrefabBinding(db, pilot.shipId)!.eva.entries.find(
          (e) => e.id === claim.entryId,
        )!,
        instance = db.constructionInstance.id.find(pilot.shipId),
        deckId = pilot.shipId + ":deck",
        shipId = pilot.shipId,
        grant = {
          id: "ticket",
          rights: 1,
          oneVisit: true,
          accepted: true,
          owner: pilot.owner,
          shipId,
          deckId,
          granteeId: guest.id,
          granteeOwner: guest.owner,
          revision: 1n,
          instanceRevision: instance.revision,
          expiresMicros: f.now() + 60_000_000n,
        };
      db.authSession.insert({ id: "session", owner: guest.owner, game: true });
      Object.assign(db.constructionFlightBinding.shipId.find(shipId), {
        owner: pilot.owner,
        instanceId: shipId,
        deckId,
        instanceRevision: instance.revision,
        blueprintSha256: instance.blueprintSha256,
      });
      db.constructionPassengerGrant.insert(grant);
      db.constructionPilotSeat.characterId.delete(guest.id);
      Object.assign(actor(), {
        shipId,
        localX: entry.inside[0],
        localY: entry.inside[1],
      });
      Object.assign(db.constructionLocation.characterId.find(guest.id), {
        instanceId: shipId,
        deckId,
      });
      const original = {
        characterId: guest.id,
        owner: guest.owner,
        shipId,
        deckId,
        grantId: grant.id,
        sourceShipId: guest.shipId,
        sourceX: 0.5,
        sourceY: 0,
      };
      db.constructionPassengerVisit.insert(original);
      Object.assign(admission(), { shipId });
      if (mode === "another system")
        db.shipWorldMotion.shipId.find(guest.shipId).systemId = "home";
      const out = () => {
        for (let i = 0; i < 60 && actor().shipId === shipId; i++)
          f.walk(guest, ...entry.normal);
        expect(visit()).toMatchObject({
          returnShipId: guest.shipId,
          returnX: 0.5,
          returnY: 0,
        });
        expect(admission()).toMatchObject({
          shipId: guest.shipId,
          systemId: "sol",
        });
        expect(passenger()).toBeUndefined();
      };
      out();
      expect(db.constructionPassengerGrant.id.find(grant.id)).toBeDefined();
      if (mode === "old save") {
        db.constructionPassengerVisit.insert({
          ...original,
          recoveryReason: "Original passenger return relation changed",
        });
        Object.assign(visit(), { returnShipId: shipId, returnX: 4 });
        Object.assign(admission(), { shipId });
        expect(settlePassengerAshore(ctx, guest.id)).toBe(true);
        expect(settlePassengerAshore(ctx, guest.id)).toBe(false);
        expect(visit()).toMatchObject({
          returnShipId: guest.shipId,
          returnX: 0.5,
        });
        expect(admission().shipId).toBe(guest.shipId);
      }
      if (mode === "revoked") db.constructionPassengerGrant.id.delete(grant.id);
      if (mode === "expired")
        db.constructionPassengerGrant.id.find(grant.id).expiresMicros = f.now();
      const c = Math.cos(claim.toHeading),
        s = Math.sin(claim.toHeading),
        [x, y] = entry.normal;
      for (let i = 0; i < 30 && actor().shipId === STATION; i++)
        f.walk(guest, y * s - x * c, -x * s - y * c);
      if (mode === "revoked" || mode === "expired")
        expect(actor().shipId).toBe(STATION);
      else {
        expect(actor().shipId).toBe(shipId);
        expect(passenger()).toMatchObject({
          grantId: grant.id,
          sourceShipId: guest.shipId,
          sourceX: 0.5,
        });
        out();
      }
      const board = plan.fixtures.find((row) => row.kind === "berth-board")!;
      Object.assign(actor(), { localX: board.at[0], localY: board.at[1] - 2 });
      leaveStation(ctx);
      expect(actor().shipId).toBe(guest.shipId);
      expect(db.constructionPassengerGrant.id.find(grant.id)).toBeUndefined();
      expect(admission().systemId).toBe(
        mode === "another system" ? "home" : "sol",
      );
      expect(visit()).toBeUndefined();
    },
  );

  it("refuses to undock with somebody in the collar, then shuts, retracts and pushes off", () => {
    const who = dock(f, 1, "N2"),
      claim = f.claim(who),
      berth = berthFrame(
        plan,
        shipBerths(plan).find(({ id }) => id === "N2")!,
      );
    const other = f.install(2, { x: 900, y: 900, heading: 0 });
    f.db.stationVisit.insert({
      characterId: other.id,
      owner: other.owner,
      stationId: STATION,
      visitId: "v",
      deck: plan.rooms.find(
        ({ id }) => id === plan.berths.find((b) => b.id === "N2")!.room,
      )!.deck,
    });
    const at = (out: number) => ({
      shipId: STATION,
      localX: berth.at[0] + berth.out[0] * out + berth.along[0] * claim.shiftM,
      localY: berth.at[1] + berth.out[1] * out + berth.along[1] * claim.shiftM,
    });
    const body = f.db.character.id.find(other.id);
    Object.assign(body, at(claim.collarM - 1));
    expect(() => f.leave(who)).toThrow("Someone is in the collar");
    Object.assign(body, at(-6));
    f.leave(who);
    expect(stationPassages(f.context(who.owner), STATION).doors.has("N2")).toBe(
      false,
    );
    f.run(0.5);
    expect(
      logicDoorOpen(f.db, shipPrefabBinding(f.db, who.shipId)!, claim.entryId),
    ).toBe(false);
    f.run(12);
    expect(f.claim(who).phase).toBe("departing");
    expect(isShipClamped(f.db, who.shipId)).toBe(false);
    const rest = poseAt("N2", 0),
      pose = f.at(who);
    expect(Math.hypot(pose.x - rest.x, pose.y - rest.y)).toBeGreaterThan(12);
    // The berth is free for the next ship once this one is clear.
    const motion = f.db.shipWorldMotion.shipId.find(who.shipId);
    f.db.shipWorldMotion.shipId.update({ ...motion, x: motion.x + 500 });
    f.run(0.05);
    expect(f.claim(who)).toBeUndefined();
  });

  it("holds neither a visitor nor a ship in the collar (#2488)", () => {
    const berth = berthFrame(
        plan,
        shipBerths(plan).find(({ id }) => id === "N2")!,
      ),
      outOf = ({ localX, localY }: any) =>
        (localX - berth.at[0]) * berth.out[0] +
        (localY - berth.at[1]) * berth.out[1];
    const visit = (who: any, out: number, connected: boolean) => {
      const guest = f.install(2, { x: 900, y: 900, heading: 0 }),
        { shiftM } = f.claim(who);
      f.db.constructionPilotSeat.characterId.delete(guest.id);
      f.db.stationVisit.insert({
        characterId: guest.id,
        owner: guest.owner,
        stationId: STATION,
        visitId: "v",
        deck: plan.rooms.find(
          ({ id }) => id === plan.berths.find((b) => b.id === "N2")!.room,
        )!.deck,
        z: 0,
        linkId: "",
        hangarId: "",
        returnShipId: guest.shipId,
        returnX: 0,
        returnY: 0,
        revision: 1n,
      });
      Object.assign(f.db.character.id.find(guest.id), {
        connected,
        shipId: STATION,
        localX: berth.at[0] + berth.out[0] * out + berth.along[0] * shiftM,
        localY: berth.at[1] + berth.out[1] * out + berth.along[1] * shiftM,
      });
      return () => f.db.character.id.find(guest.id);
    };
    // Logged out on the way: they lie inside of the hatch, and the ship leaves.
    let who = dock(f, 1, "N2");
    const away = visit(who, f.claim(who).collarM - 1, false);
    f.leave(who);
    expect(outOf(away())).toBeLessThan(-1);
    f.run(12);
    expect(f.claim(who).phase).toBe("departing");

    // The ship is sold and its collar gone: the next step is on the floor of the station.
    f = fixture();
    who = dock(f, 1, "N2");
    const left = visit(who, f.claim(who).collarM - 1, true);
    f.db.stationBerthClaim.shipId.delete(who.shipId);
    f.db.shipWorldMotion.shipId.delete(who.shipId);
    f.walk(left(), -berth.out[0], -berth.out[1], 10);
    expect(outOf(left())).toBeLessThan(-1.5);
  });

  it("keeps a new ship without an engine at its berth, and says what is missing", () => {
    const who = dock(f, 1, "N2", NO_ENGINE);
    expect(f.claim(who).phase).toBe("docked");
    expect(() => f.leave(who)).toThrow(
      /^This ship cannot fly yet\. Still missing: .*engine/,
    );
    expect(f.claim(who).phase).toBe("docked");
  });

  it("gives every ship its own berth, and one small ship never blocks another berth", () => {
    const ids = [];
    for (let n = 1; n <= 5; n++) {
      const who = f.install(n, { x: 700 + 60 * n, y: 700, heading: 0 });
      f.ask(who);
      ids.push(f.claim(who).berthId);
    }
    expect(new Set(ids).size).toBe(5);
    const late = f.install(6, { x: 700, y: 640, heading: 0 });
    f.ask(late, ids[0]);
    expect(f.claim(late)).toMatchObject({ phase: "hold", berthId: "" });
    // The pilot may take another berth instead of waiting (#1682).
    f.ask(late);
    expect(f.claim(late).phase).toBe("assigned");
    f.ask(late, ids[0]);
    f.cancel({ owner: f.db.ship.id.find("ship-1").owner });
    f.run(1);
    expect(f.claim(late)).toMatchObject({ phase: "assigned", berthId: ids[0] });
  });

  it("puts a ship back on hold when traffic control closes its berth", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.close("N2");
    f.run(1);
    const next = f.claim(who);
    expect(next.phase).toBe("assigned");
    expect(next.berthId).not.toBe("N2");
    expect(visibleStationBerths(f.context(who.owner))).toContainEqual(
      expect.objectContaining({ berthId: "N2", state: "closed" }),
    );
  });

  it("gives an attacker no berth, and lets one at its berth stay and leave", () => {
    const mark = (who: { shipId: string }, seconds: number) =>
      f.db.stationAttacker.insert({
        id: `${STATION}/${who.shipId}`,
        stationId: STATION,
        shipId: who.shipId,
        sinceMicros: f.now(),
        untilMicros: f.now() + BigInt(seconds) * 1_000_000n,
      });
    const docked = dock(f, 1, "N2"),
      coming = f.install(2, { x: 700, y: 700, heading: 0 }),
      waiting = f.install(3, { x: 760, y: 700, heading: 0 }),
      late = f.install(4, { x: 820, y: 700, heading: 0 });
    f.ask(coming, "N3");
    f.ask(waiting, "N3");
    expect(f.claim(coming).phase).toBe("assigned");
    expect(f.claim(waiting).phase).toBe("hold");
    for (const who of [docked, coming, waiting, late]) mark(who, 120);
    expect(() => f.ask(late)).toThrow(ATTACKER_BERTH_TEXT);
    f.run(0.05);
    expect(f.claim(coming)).toBeUndefined();
    expect(f.claim(waiting)).toBeUndefined();
    expect(f.claim(docked).phase).toBe("docked");
    f.leave(docked);
    expect(f.claim(docked).phase).toBe("releasing");
    // The mark has run out, even if its row is still there.
    f.skip(121);
    f.ask(late);
    expect(f.claim(late).phase).toBe("assigned");
  });

  it("drops a reservation nobody used", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.skip(299);
    expect(f.claim(who)).toBeDefined();
    f.skip(2);
    expect(f.claim(who)).toBeUndefined();
    // Close by it stays longer, but not for ever.
    const idle = f.install(2, poseAt("N3", 60));
    f.ask(idle, "N3");
    f.skip(500);
    expect(f.claim(idle)).toBeDefined();
    f.skip(110);
    expect(f.claim(idle)).toBeUndefined();
  });

  it("does not keep a berth or a place in the queue for a pilot who is gone", () => {
    const who = f.install(1, poseAt("N2", 60)),
      waiting = f.install(2, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    f.ask(waiting, "N2");
    expect(f.claim(waiting).phase).toBe("hold");
    const online = (p: { id: string }, connected: boolean) =>
      Object.assign(f.db.character.id.find(p.id), { connected });
    online(who, false);
    f.skip(20);
    // Back in time: the full reservation runs again.
    online(who, true);
    f.skip(40);
    expect(f.claim(who)).toMatchObject({ phase: "assigned", berthId: "N2" });
    online(who, false);
    f.skip(1);
    f.skip(31);
    expect(f.claim(who)).toBeUndefined();
    f.run(1);
    expect(f.claim(waiting)).toMatchObject({
      phase: "assigned",
      berthId: "N2",
    });
  });

  it("asks only the pilot, near a station they may know of", () => {
    const who = f.install(1, { x: 700, y: 700, heading: 0 });
    f.db.stationPlanHost.rows[0].stage = "testers";
    expect(() => f.ask(who)).toThrow("No such station");
    f.db.stationTester.insert({ owner: who.owner });
    expect(() => f.ask(who, "nope")).toThrow("No such berth");
    const far = f.install(2, { x: 9000, y: 0, heading: 0 });
    f.db.stationTester.insert({ owner: far.owner });
    expect(() => f.ask(far)).toThrow("Fly closer");
    f.db.constructionPilotSeat.characterId.delete(who.id);
    expect(() => f.ask(who)).toThrow("Take the pilot seat first");
  });

  it("names a ship to others only once it is at the berth", () => {
    const who = f.install(1, poseAt("N2", 40)),
      other = f.install(2, { x: 700, y: 700, heading: 0 });
    f.ask(who, "N2");
    const [seen] = visibleStationBerths(f.context(other.owner));
    expect(seen).toMatchObject({
      berthId: "N2",
      state: "assigned",
      shipId: "",
    });
    expect(ownStationBerths(f.context(other.owner))).toEqual([]);
    expect(ownStationBerths(f.context(who.owner))[0]).toMatchObject({
      shipId: who.shipId,
      phase: "assigned",
    });
    dock(f, 3, "N3");
    expect(visibleStationBerths(f.context(other.owner))).toContainEqual(
      expect.objectContaining({ berthId: "N3", shipId: "ship-3" }),
    );
    // From where it is not in sight the berth is only taken (#1786).
    sight.ships = [];
    onTestFinished(() => void (sight.ships = undefined));
    expect(visibleStationBerths(f.context(other.owner))).toContainEqual(
      expect.objectContaining({ berthId: "N3", shipId: "" }),
    );
  });

  it("fills an airlock that is out of air before the door opens", () => {
    const who = f.install(1, poseAt("N2", 6)),
      binding = shipPrefabBinding(f.db, who.shipId)!,
      ctx = f.context(who.owner),
      [chamber] = binding.logic!.chambers;
    signalShipLogic(ctx, who.shipId, chamber!.controllerId, "open_outer");
    f.run(10);
    f.ask(who, "N2");
    f.run(40);
    const claim = f.claim(who);
    expect(claim).toMatchObject({ phase: "docked", doorOpened: true });
    expect(logicDoorOpen(f.db, binding, claim.entryId)).toBe(true);
  });
});

describe("the operator puts somebody in a room", () => {
  const operator = Identity.fromString("9".repeat(64));
  let serial = 0;
  const place = (f: Fixture, id: string, roomId = "wharf", allowed = true) =>
    placeCharacter(f.context(operator, allowed), {
      operationId: `op-place-${++serial}`,
      characterId: id,
      stationId: STATION,
      roomId,
    });

  it("brings them there, offline too, and keeps their ship as the way back", () => {
    const f = fixture(),
      who = f.install(1, { x: 95, y: -70, heading: 2.25 });
    expect(() => place(f, who.id)).toThrow("Stand up first");
    f.db.constructionPilotSeat.characterId.delete(who.id);
    f.db.character.id.find(who.id).connected = false;
    expect(() => place(f, who.id, "wharf", false)).toThrow("operator");
    expect(() => place(f, who.id, "nowhere")).toThrow("Unknown room");
    place(f, who.id, "eva");
    expect(f.db.character.id.find(who.id).shipId).toBe(STATION);
    expect(f.db.stationVisit.characterId.find(who.id)).toMatchObject({
      deck: 2,
      returnShipId: who.shipId,
    });
    const [audit] = [...f.db.shipOperatorOperation.iter()];
    expect(audit).toMatchObject({
      kind: "place-character",
    });
    expect(JSON.parse(audit.summaryJson).after.returnShipId).toBe(who.shipId);
    // To another room of the same station, with the same way back.
    place(f, who.id, "guns");
    expect(f.db.stationVisit.characterId.find(who.id).returnShipId).toBe(
      who.shipId,
    );
  });

  it("refuses who is outside, away, or may not see the station", () => {
    const f = fixture(),
      who = f.install(1, { x: 95, y: -70, heading: 0 });
    f.db.constructionPilotSeat.characterId.delete(who.id);
    const host = f.db.stationPlanHost.stationId.find(STATION);
    host.stage = "testers";
    expect(() => place(f, who.id)).toThrow("may not see");
    host.stage = "public";
    f.db.evaBody.insert({ characterId: who.id });
    expect(() => place(f, who.id)).toThrow("Come back inside first");
    f.db.evaBody.characterId.delete(who.id);
    f.db.shipWorldMotion.shipId.find(who.shipId).systemId = "elsewhere";
    f.db.worldAdmission.characterId.find(who.id).systemId = "elsewhere";
    expect(() => place(f, who.id)).toThrow("another system");
    expect([...f.db.stationVisit.iter()]).toEqual([]);
  });
});

describe("a hatch without a ship is an airlock (#772)", () => {
  const OPERATOR = Identity.fromString("9".repeat(64));
  const hatchOf = (id: string) => plan.berths.find((b) => b.id === id)!;
  /** Their ship is parked away from the hull; they stand in front of a hatch. */
  function visitor(berthId = "EVA-S", f = fixture(), n = 1) {
    const hatch = hatchOf(berthId),
      frame = berthFrame(plan, hatch),
      { endM } = stationChamber(hatch.kind),
      who = f.install(n, { x: 95 + 40 * n, y: -70, heading: 2.25 });
    f.db.constructionPilotSeat.characterId.delete(who.id);
    placeCharacter(f.context(OPERATOR, true), {
      operationId: `op-visitor-${n}`,
      characterId: who.id,
      stationId: STATION,
      roomId: hatch.room,
    });
    const actor = () => f.db.character.id.find(who.id),
      /** Metres along the wall and out from it. */
      stand = (out: number, side = 0) =>
        Object.assign(actor(), {
          localX: frame.at[0] + frame.along[0] * side + frame.out[0] * out,
          localY: frame.at[1] + frame.along[1] * side + frame.out[1] * out,
        }),
      use = () =>
        useStationAirlock(f.context(who.owner), { stationId: STATION }),
      body = () => f.db.evaBody.characterId.find(who.id),
      ashore = () => !!f.db.stationVisit.characterId.find(who.id),
      wear = () => {
        for (const { id, slot } of CREW_WARDROBE.filter(
          (item) => item.set === EVA_SUIT_SET,
        ))
          f.db.inventoryItem.insert({
            id: `${n}-${id}`,
            characterId: who.id,
            definitionId: `wardrobe-${id}`,
            equipmentSlot: slot,
          });
      },
      phase = () => f.db.stationHatch.key.find(`${STATION}/${berthId}`)?.phase,
      /** Where they are, on foot or floating. */
      place = () => {
        let at: [number, number] = [actor().localX, actor().localY];
        if (body()) {
          const dx = body().x - HOST.x,
            dy = body().y - HOST.y,
            c = Math.cos(HOST.heading),
            s = Math.sin(HOST.heading);
          at = [dx * c + dy * s, dy * c - dx * s];
        }
        return hatchOffsets(frame, at);
      },
      walk = (out: number, seconds: number) => {
        for (let i = 0; i < seconds * 20; i++) {
          stepStationActor(
            f.context(who.owner),
            { ...actor() },
            { dx: frame.out[0] * out, dy: frame.out[1] * out, sprint: false },
            0.05,
          );
          f.run(0.05);
        }
      },
      /** The longest way they go in one step, over this time. */
      longestStep = (seconds: number) => {
        let most = 0,
          last = place();
        for (let i = 0; i < seconds * 20; i++) {
          f.run(0.05);
          const now = place();
          most = Math.max(
            most,
            Math.hypot(now.side - last.side, now.out - last.out),
          );
          last = now;
        }
        return most;
      };
    return {
      f,
      who,
      hatch,
      endM,
      actor,
      stand,
      use,
      body,
      ashore,
      wear,
      phase,
      place,
      walk,
      longestStep,
    };
  }

  it("lets somebody in a suit walk into every station airlock chamber, float out and come back, without a jump", () => {
    for (const { id } of stationHatches(plan)) {
      const v = visitor(id);
      v.wear();
      v.stand(-2);
      v.f.run(0.1);
      expect(v.phase(), id).toBe("open");
      v.walk(1, 3);
      // As far as the shut outer door, on their own feet.
      expect(v.place().out, id).toBeGreaterThan(v.endM - 0.7);
      expect(v.place().out, id).toBeLessThan(v.endM);
      v.use();
      expect(v.phase(), id).toBe("venting");
      // Both doors are shut now.
      expect(
        [...stationPassages(v.f.context(OPERATOR), STATION).doors],
        id,
      ).toEqual([]);
      const step = v.longestStep(2.9);
      expect(step, id).toBe(0);
      expect(v.ashore(), id).toBe(true);
      expect(v.longestStep(4), id).toBeLessThan(0.12);
      expect(v.ashore(), id).toBe(false);
      expect(v.actor().shipId, id).toBe(v.who.shipId);
      expect(v.body(), id).toMatchObject({
        phase: "free",
        exitShipId: v.who.shipId,
      });
      // Out through the middle of the door, just outside, looking out.
      const { side, out } = v.place();
      expect(Math.abs(side), id).toBeLessThan(0.3);
      expect(out, id).toBeGreaterThan(v.endM + 0.7);
      expect(out, id).toBeLessThan(v.endM + 3.4);
      const { out: normal } = berthFrame(plan, v.hatch);
      expect(v.body().heading, id).toBeCloseTo(
        headingOf(rotate(normal, HOST.heading)),
        6,
      );
      v.f.run(6);
      expect(v.phase(), id).toBeUndefined();

      v.use();
      expect(v.longestStep(9), id).toBeLessThan(0.3);
      expect(v.body(), id).toBeUndefined();
      expect(v.ashore(), id).toBe(true);
      expect(v.f.db.stationVisit.characterId.find(v.who.id), id).toMatchObject({
        returnShipId: v.who.shipId,
        deck: 2,
      });
      expect(v.phase(), id).toBe("open");
      v.walk(-1, 3);
      expect(v.place().out, id).toBeLessThan(-1);
      v.stand(-10);
      v.f.run(3);
      expect(v.phase(), id).toBeUndefined();
    }
  });

  // Metres along the wall: beside the hull the ship holds them, at the next berth the station does.
  it.each([
    [8, "ship-1"],
    [34, ""],
  ])("carries somebody through the door with a ship %i m away", (m, holder) => {
    const v = visitor("N1"),
      { at, along, out } = berthFrame(plan, v.hatch),
      c = Math.cos(HOST.heading),
      s = Math.sin(HOST.heading),
      [x, y] = [0, 1].map((i) => at[i]! + along[i]! * m + out[i]! * 10);
    // Their own ship, found by its place in space.
    const ships = v.f.db.shipWorldMotion,
      ship = Object.assign(ships.shipId.find(v.who.shipId), {
        x: HOST.x + x! * c - y! * s,
        y: HOST.y + x! * s + y! * c,
      }),
      { cellX, cellY } = spatialCell(ship);
    ships.by_cell.filter = ([, i, j]: bigint[]) =>
      i === BigInt(cellX) && j === BigInt(cellY) ? [ship] : [];
    v.wear();
    v.stand(2);
    v.use();
    v.f.run(12);
    expect(v.phase()).toBeUndefined();
    expect(v.place().out).toBeGreaterThan(v.endM + 0.7);
    expect(v.body()).toMatchObject({
      phase: holder ? "local" : "free",
      anchorShipId: holder,
    });
    v.use();
    expect(v.longestStep(9)).toBeLessThan(0.3);
    expect(v.body()).toBeUndefined();
    expect(v.ashore()).toBe(true);
  });

  it("holds who waits at walking pace, and lets go when the door shuts or they leave, die or disconnect", () => {
    const v = visitor("N1"),
      frame = berthFrame(plan, v.hatch),
      { db } = v.f,
      id = v.who.id;
    v.wear();
    v.stand(2);
    v.use();
    v.f.run(12);
    const waiting = v.body(),
      keys = db.input.characterId.find(id),
      key = `${STATION}/N1`,
      /** Their speed along the wall and out from it after the hatch's own step. */
      held = (phase: string, out: number, side = 2) => {
        const [x, y] = rotate(
          [0, 1].map(
            (i) => frame.at[i]! + frame.along[i]! * side + frame.out[i]! * out,
          ) as [number, number],
          HOST.heading,
        );
        db.evaBody.characterId.update({
          ...waiting,
          x: HOST.x + x,
          y: HOST.y + y,
          vx: 9,
          vy: 9,
        });
        const { microsSinceUnixEpoch } = v.f.context(v.who.owner).timestamp;
        db.stationHatch.key.delete(key);
        db.stationHatch.insert({
          key,
          stationId: STATION,
          berthId: "N1",
          revision: 1n,
          phase,
          direction: "in",
          characterId: id,
          sinceMicros: microsSinceUnixEpoch,
          clearMicros: 0n,
        });
        stepStationHatches(v.f.context(v.who.owner));
        const { vx, vy } = v.body();
        return vx === 9 && vy === 9 ? undefined : Math.hypot(vx, vy);
      },
      waits = () => [held("venting", v.endM + 3), held("space", 2, 0.5)];

    for (const speed of waits()) {
      expect(speed).toBeGreaterThan(0.5);
      expect(speed).toBeLessThanOrEqual(STATION_AIRLOCK.driftMs + 1e-9);
    }
    // Far from the door, and with the door shut again.
    expect(held("venting", v.endM + 6)).toBeUndefined();
    expect(held("filling", v.endM + 3)).toBeUndefined();
    expect(held("filling", 2)).toBeUndefined();

    const free = [undefined, undefined];
    db.input.characterId.update({ ...keys, characterId: id, dx: 0, dy: 1 });
    expect(waits()).toEqual(free);
    db.input.characterId.update({ ...keys, characterId: id, dx: 0, dy: 0 });
    expect(waits()).not.toContain(undefined);
    Object.assign(v.actor(), { connected: false });
    expect(waits()).toEqual(free);
    Object.assign(v.actor(), { connected: true });
    expect(waits()).not.toContain(undefined);
    db.characterVitals.characterId.delete(id);
    db.characterVitals.insert({ characterId: id, state: "dead" });
    expect(waits()).toEqual(free);
  });

  it.each([3, 6, 20])(
    "takes in who waits at the door while a ship passes at %s m/s, and nobody who rides along farther out",
    (speed) => {
      const v = visitor("N1"),
        frame = berthFrame(plan, v.hatch),
        { db } = v.f,
        inWorld = ([x, y]: number[]) =>
          rotate([x!, y!], HOST.heading) as [number, number],
        from = (along: number, out: number) => {
          const [x, y] = inWorld(
            [0, 1].map(
              (i) =>
                frame.at[i]! + frame.along[i]! * along + frame.out[i]! * out,
            ),
          );
          return { x: HOST.x + x, y: HOST.y + y };
        };
      v.wear();
      v.stand(2);
      v.use();
      v.f.run(12);
      v.f.db.evaBody.characterId.update({ ...v.body(), ...from(0, 7.5) });

      const other = v.f.install(2, { x: 300, y: 300, heading: 0 }),
        ship = db.shipWorldMotion.shipId.find(other.shipId),
        [vx, vy] = inWorld(frame.along.map((n) => n * speed));
      // Passes in front of the hatch while the air goes out and the door is open.
      Object.assign(ship, from(-5 * speed, 24), { vx, vy });
      db.shipWorldMotion.by_cell.filter = ([, i, j]: bigint[]) => {
        const { cellX, cellY } = spatialCell(ship);
        return i === BigInt(cellX) && j === BigInt(cellY) ? [ship] : [];
      };
      db.evaSuit.insert({
        ...db.evaSuit.characterId.find(v.who.id),
        characterId: other.id,
      });
      db.evaBody.insert({
        ...v.body(),
        ...from(-5 * speed, 40),
        characterId: other.id,
        exitShipId: other.shipId,
        vx,
        vy,
        refVx: vx,
        refVy: vy,
        phase: "free",
      });
      v.use();
      const rode = new Set<string>();
      for (let i = 0; i < 9 * 20; i++) {
        const before = v.body();
        ship.x += vx / 20;
        ship.y += vy / 20;
        v.f.run(0.05);
        for (const body of [...db.evaBody.iter()]) {
          if (body.phase !== "local") continue;
          rode.add(body.characterId);
          // The place in space is the true one on every step.
          const [x, y] = rotate([body.localX, body.localY], ship.heading);
          expect(body.x).toBeCloseTo(ship.x + x, 6);
          expect(body.y).toBeCloseTo(ship.y + y, 6);
        }
        const after = v.body();
        if (before && after)
          expect(
            Math.hypot(after.x - before.x, after.y - before.y),
          ).toBeLessThan(0.35);
      }
      expect(rode.has(other.id)).toBe(true);
      expect(v.body()).toBeUndefined();
      expect(v.ashore()).toBe(true);
      // Still beside the ship, where they were.
      const along = db.evaBody.characterId.find(other.id);
      expect(Math.hypot(along.x - ship.x, along.y - ship.y)).toBeCloseTo(16, 0);
      expect(db.stationVisit.characterId.find(other.id)).toBeUndefined();
    },
  );

  it("opens to nobody without a suit, and says what to do", () => {
    const v = visitor();
    v.stand(-1);
    v.f.run(0.2);
    expect(v.phase()).toBeUndefined();
    expect(v.use).toThrow("space suit first, or have your ship dock here");
    v.stand(-6);
    expect(v.use).toThrow("Go to the airlock first");
    // A test suit goes back to its case at the door, so it is no suit.
    v.wear();
    for (const { id } of [...v.f.db.inventoryItem.iter()])
      v.f.db.armouryCopy.insert({ itemId: id, characterId: v.who.id });
    v.stand(-1);
    v.f.run(0.2);
    expect(v.phase()).toBeUndefined();
    expect(v.use).toThrow("your own sealed space suit");
  });

  it("does not let the air out while somebody without a suit is in the chamber", () => {
    const v = visitor("N1"),
      other = visitor("N1", v.f, 2);
    v.wear();
    v.stand(2);
    other.stand(2, 1);
    v.f.run(0.1);
    expect(v.phase()).toBe("open");
    expect(v.use).toThrow("no sealed space suit");
    other.stand(0, 1);
    expect(v.use).toThrow("Somebody stands in the door");
    other.wear();
    other.stand(2, 1);
    v.use();
    // Together they go out, side by side.
    v.f.run(7);
    expect(v.body()).toBeDefined();
    expect(other.body()).toBeDefined();
  });

  it("is not held by who left the game in its door or its chamber (#2489)", () => {
    const v = visitor("N1"),
      other = visitor("N1", v.f, 2);
    v.wear();
    v.stand(2);
    other.stand(2, 1);
    other.actor().connected = false;
    v.f.run(0.1);
    // They have no suit, and nobody waits for them.
    v.use();
    expect(other.place().out).toBeLessThan(-0.9);
    v.f.run(7);
    expect(v.body()).toBeDefined();
    // Nor does the inner door stay open for somebody in it.
    v.f.run(20);
    other.actor().connected = true;
    other.wear();
    other.stand(0);
    v.f.run(5);
    expect(v.phase()).toBe("open");
    other.actor().connected = false;
    v.f.run(5);
    expect(v.phase()).toBeUndefined();
    expect(other.place().out).toBeLessThan(-0.9);
  });

  it("takes a page from before along that asks from in front of the hatch", () => {
    const v = visitor();
    v.wear();
    v.stand(-1.2);
    v.use();
    expect(v.place().out).toBeGreaterThan(0.6);
    v.f.run(6);
    expect(v.body()).toBeDefined();
  });

  it("stays shut to space while a ship has the hatch, for its crew and for others", () => {
    const f = fixture(),
      pilot = dock(f, 5, "N2"),
      v = visitor("N2", f);
    v.wear();
    v.stand(-1);
    f.run(0.1);
    expect(v.use).toThrow("Another ship is docked here");
    expect(v.phase()).toBeUndefined();
    // The visitor's own ship, once it is at the hatch: walk.
    const visit = f.db.stationVisit.characterId.find(v.who.id);
    visit.returnShipId = pilot.shipId;
    expect(v.use).toThrow("Walk through");
    visit.returnShipId = v.who.shipId;
    // A reservation and a closed berth.
    const next = f.install(6, poseAt("N3", 40));
    f.ask(next, "N3");
    const w = visitor("N3", f, 3);
    w.wear();
    w.stand(-1);
    expect(w.use).toThrow("A ship is coming");
    f.cancel(next);
    f.close("N3");
    expect(w.use).toThrow("closed this hatch");
  });

  it("gives the air back when a ship arrives in the middle", () => {
    const f = fixture(),
      v = visitor("N2", f);
    v.wear();
    v.stand(2);
    f.run(0.1);
    v.use();
    f.run(1);
    const who = dock(f, 5, "N2");
    expect(f.claim(who).phase).toBe("docked");
    expect(v.ashore()).toBe(true);
    expect(v.body()).toBeUndefined();
    expect(v.phase()).toBeUndefined();
    // They stand on the ship's walkway and can walk off it.
    v.walk(-1, 3);
    expect(v.place().out).toBeLessThan(-0.5);
  });

  it("does not leave anybody without a ship, or gone, in the open chamber", () => {
    for (const spoil of ["ship", "away", "suit"] as const) {
      const v = visitor("L1");
      v.wear();
      v.stand(2);
      v.f.run(0.1);
      v.use();
      v.f.run(1.5);
      if (spoil === "ship") v.f.db.gameShipAccess.shipId.delete(v.who.shipId);
      if (spoil === "away") v.actor().connected = false;
      if (spoil === "suit")
        v.f.db.inventoryItem.id.delete([...v.f.db.inventoryItem.iter()][0].id);
      v.f.run(0.1);
      expect(v.phase()).toBe("filling");
      v.f.run(6);
      expect(v.ashore()).toBe(true);
      expect(v.body()).toBeUndefined();
      // Back online the door opens for them again.
      v.actor().connected = true;
      v.f.run(0.1);
      expect(v.phase()).toBe("open");
      if (spoil === "ship") expect(v.use).toThrow("not there any more");
    }
  });

  it("shuts the outer door behind somebody whose connection is lost outside", () => {
    const v = visitor();
    v.wear();
    v.stand(2);
    v.f.run(0.1);
    v.use();
    v.f.run(3.2);
    expect(v.body()).toBeDefined();
    v.actor().connected = false;
    v.f.run(14);
    expect(v.phase()).toBeUndefined();
    expect(v.place().out).toBeGreaterThan(v.endM);
  });

  it("takes nobody in who is fast, tied, far away or not allowed to know", () => {
    const v = visitor();
    v.wear();
    v.stand(2);
    v.use();
    v.f.run(12);
    const at = { ...v.body() };
    Object.assign(v.body(), { vx: 4 });
    expect(v.use).toThrow("Slow down first");
    Object.assign(v.body(), { vx: 0 });
    v.f.db.evaTetherLink.insert({
      id: v.who.id,
      sourceOwner: v.who.owner,
      targetId: "x",
      systemId: "sol",
    });
    expect(v.use).toThrow("tether");
    v.f.db.evaTetherLink.id.delete(v.who.id);
    Object.assign(v.body(), { x: at.x + 9 });
    expect(v.use).toThrow("Float to the airlock first");
    Object.assign(v.body(), at);
    v.f.db.stationPlanHost.stationId.find(STATION).stage = "testers";
    expect(v.use).toThrow("No such station");
    expect(visibleStationHatches(v.f.context(v.who.owner))).toEqual([]);
  });

  it("keeps the chamber solid from outside while its door is shut", () => {
    const v = visitor();
    v.wear();
    v.stand(2);
    v.use();
    v.f.run(12);
    const { out } = berthFrame(plan, v.hatch),
      c = Math.cos(HOST.heading),
      s = Math.sin(HOST.heading);
    for (let i = 0; i < 60; i++) {
      Object.assign(v.body(), {
        vx: -(out[0] * c - out[1] * s) * 2,
        vy: -(out[0] * s + out[1] * c) * 2,
      });
      v.f.run(0.05);
    }
    expect(v.place().out).toBeGreaterThan(v.endM + 0.2);
  });

  it("shows a hatch in use to everybody who may see the station, without names", () => {
    const v = visitor();
    v.wear();
    v.stand(2);
    v.f.run(0.1);
    v.use();
    expect(visibleStationHatches(v.f.context(v.who.owner))).toEqual([
      {
        key: `${STATION}/EVA-S`,
        stationId: STATION,
        berthId: "EVA-S",
        phase: "venting",
        direction: "out",
        sinceMicros: expect.any(BigInt),
        revision: expect.any(BigInt),
      },
    ]);
  });

  it("shows people in the chamber to the room only while the inner door is open", () => {
    const f = fixture(),
      a = visitor("N1", f),
      b = visitor("N1", f, 2),
      c = visitor("N1", f, 3),
      sees = (who: typeof a, other: typeof a) => {
        const ctx = f.context(who.who.owner);
        return stationSight(ctx, stationPlace(ctx, who.actor())!).seesPerson(
          stationPlace(ctx, other.actor())!,
        );
      };
    for (const v of [a, b]) v.wear();
    a.stand(2);
    b.stand(2, 1);
    c.stand(-3);
    f.run(0.1);
    expect([sees(a, b), sees(a, c), sees(c, a)]).toEqual([true, true, true]);
    a.use();
    f.run(1);
    expect(a.phase()).toBe("venting");
    expect([sees(a, b), sees(a, c), sees(c, a)]).toEqual([true, false, false]);
  });

  it("sends a shuttle from the berth boards only, and puts nobody on the station", () => {
    const v = visitor("N2"),
      leave = () => leaveStation(v.f.context(v.who.owner)),
      board = plan.fixtures.find(({ kind }) => kind === "berth-board")!;
    v.stand(-1);
    expect(leave).toThrow("departures boards");
    Object.assign(v.actor(), { localX: board.at[0], localY: board.at[1] - 2 });
    leave();
    expect(v.ashore()).toBe(false);
    expect(v.actor().shipId).toBe(v.who.shipId);
    expect(() =>
      enterStation(v.f.context(v.who.owner), { stationId: STATION }),
    ).toThrow("Dock at the station");
    expect(v.ashore()).toBe(false);
    expect(hatchFront(plan, v.hatch)[1]).toBeLessThan(v.hatch.at[1]);
  });
});

describe("landing pad with a hangar for each ship", () => {
  const OPERATOR = Identity.fromString("9".repeat(64)),
    PAD_BAY = [1, -23, 53, 17] as const;
  const padWorld = () => {
    const f = fixture();
    const host = f.db.stationPlanHost.stationId.find(STATION);
    f.db.stationPlanHost.stationId.update({ ...host, planRevision: 3 });
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 20; i++) {
        f.run(0.05);
        stepStationWaysFor(f.context(OPERATOR), STATION);
      }
    };
    /** Flown in over the pad, taken, and down. */
    const land = (n: number) => {
      const who = f.install(n, {
        x: 26,
        y: -2,
        heading: headingOf([1, 0]),
      });
      f.ask(who, "P1");
      expect(f.claim(who).phase).toBe("assigned");
      run(1);
      return who;
    };
    const down = (who: ReturnType<typeof land>) => {
      for (let i = 0; i < 30 && f.claim(who).phase !== "docked"; i++) run(1);
      // Until the pad is up again.
      run(PAD.moveSeconds + 0.1);
      expect(f.claim(who)).toMatchObject({ phase: "docked", doorOpened: true });
    };
    const entryOf = (who: { shipId: string }) => {
      const { entryId } = f.claim(who);
      return shipPrefabBinding(f.db, who.shipId)!.eva.entries.find(
        ({ id }) => id === entryId,
      )!;
    };
    /** Out of the seat and down the stairs, some steps into the hangar. */
    const out = (who: ReturnType<typeof land>) => {
      f.db.constructionPilotSeat.characterId.delete(who.id);
      const entry = entryOf(who),
        actor = f.db.character.id.find(who.id);
      Object.assign(actor, {
        localX: entry.inside[0],
        localY: entry.inside[1],
      });
      for (let i = 0; i < 60; i++) {
        const now = f.db.character.id.find(who.id);
        if (now.shipId === STATION) break;
        f.walk(who, entry.normal[0], entry.normal[1]);
      }
      expect(f.db.character.id.find(who.id).shipId).toBe(STATION);
      const top = { ...f.db.stationVisit.characterId.find(who.id) },
        [x, y] = rotate(entry.normal, f.claim(who).toHeading);
      f.walk(who, x, y, 40);
      return top;
    };
    const go = (who: { id: string }, to: readonly [number, number]) => {
      for (let i = 0; i < 600; i++) {
        const { localX, localY } = f.db.character.id.find(who.id),
          d = Math.hypot(to[0] - localX, to[1] - localY);
        if (d < 0.2) return true;
        f.walk(who, (to[0] - localX) / d, (to[1] - localY) / d);
        run(0.05);
      }
      return false;
    };
    const crew = (who: { owner: Identity }) =>
      currentInteriorCrew(f.context(who.owner)).map((row) => row.characterId);
    const spot = (who: { id: string }) =>
      f.db.stationVisit.characterId.find(who.id);
    return { f, run, land, down, out, go, crew, spot, entryOf };
  };

  it("lets nobody past the door of a ship into the space under its hull", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const { toX, toY, toHeading } = w.f.claim(a),
      pose = { x: toX, y: toY, heading: toHeading },
      entry = w.entryOf(a);
    // At a slant nobody is taken aboard: that needs a clear push towards the ship.
    for (const slant of [1, -1])
      for (const inward of [0.1, 0.25]) {
        w.out(a);
        // Just behind the door, where somebody stands who has left the ship.
        const top = shipToStation(pose, [
          entry.hatch[0] - entry.normal[0] * 0.1,
          entry.hatch[1] - entry.normal[1] * 0.1,
        ]);
        expect(w.go(a, top)).toBe(true);
        const [dx, dy] = rotate(
          [0, 1].map(
            (n) =>
              entry.along[n]! * slant * Math.sqrt(1 - inward ** 2) -
              entry.normal[n]! * inward,
          ) as [number, number],
          toHeading,
        );
        w.f.walk(a, dx, dy, 200);
        const body = w.f.db.character.id.find(a.id);
        expect(body.shipId).toBe(STATION);
        // And from where that ends the way down the stairs is free.
        const [ox, oy] = rotate(entry.normal, toHeading);
        w.f.walk(a, ox, oy, 60);
        const [x, y] = stationToShip(pose, [
          w.f.db.character.id.find(a.id).localX,
          w.f.db.character.id.find(a.id).localY,
        ]);
        expect(
          (x - entry.hatch[0]) * entry.normal[0] +
            (y - entry.hatch[1]) * entry.normal[1],
          `slant ${slant}, inward ${inward}`,
        ).toBeGreaterThan(2);
        // Home for the next round.
        w.f.walk(a, -ox, -oy, 200);
        expect(w.f.db.character.id.find(a.id).shipId).toBe(a.shipId);
      }
  });

  it("takes a ship down out of space, and the pad is free for the next", () => {
    const w = padWorld(),
      a = w.land(1);
    expect(w.f.claim(a).phase).toBe("clamping");
    for (let i = 0; i < 20 && w.f.claim(a).phase !== "sinking"; i++) w.run(1);
    expect(w.f.claim(a).phase).toBe("sinking");
    // On its way down everybody still sees it, and nobody else gets the pad.
    expect([...shipMotionsIn(w.f.db, "sol")]).toHaveLength(1);
    w.run(PAD_SECONDS + 0.2);
    expect([...shipMotionsIn(w.f.db, "sol")]).toHaveLength(0);
    // Its machines go on, and it is not lost.
    expect([...everyShipIn(w.f.db, "sol")]).toHaveLength(1);
    expect([...allShipMotions(w.f.db as never)]).toHaveLength(1);
    // The hatch is shut. The pad goes up again, and until then nobody has it.
    const b = w.f.install(2, { x: 26, y: -2, heading: headingOf([1, 0]) }),
      rows = () =>
        visibleStationBerths(w.f.context(b.owner)).map(
          ({ berthId, state, shipId }) => [berthId, state, shipId],
        );
    w.f.ask(b, "P1");
    expect(w.f.claim(b).phase).toBe("hold");
    expect(rows()).toEqual([["P1", "returning", ""]]);
    w.run(PAD.moveSeconds - 1);
    expect(w.f.claim(b).phase).toBe("hold");
    w.run(2);
    expect(w.f.claim(b)).toMatchObject({ phase: "clamping", berthId: "P1" });
    // The boards do not name the ship that is down.
    expect(
      visibleStationBerths(w.f.context(b.owner)).map(({ shipId }) => shipId),
    ).toEqual([b.shipId]);
    expect(
      JSON.stringify(ownStationBerths(w.f.context(b.owner)), big),
    ).not.toContain(a.shipId);
    // And from inside its hangar a ship sees nobody in space.
  });

  it("keeps two parties apart in the same room, and brings them together outside its lock", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const b = w.land(2);
    w.down(b);
    const top = w.out(a);
    expect(top).toMatchObject({ deck: -1, hangarId: a.shipId });
    // On the top step they stand as high as the ship's door.
    expect(top.z).toBeCloseTo(-12.6, 1);
    w.out(b);
    const middle = [47, 15] as const;
    expect(w.go(a, middle)).toBe(true);
    expect(w.spot(a).z).toBe(-15);
    expect(w.go(b, middle)).toBe(true);
    // Both stand on the same tile, and neither knows it.
    expect(w.crew(a)).toEqual([a.id]);
    expect(w.crew(b)).toEqual([b.id]);
    const deckOf = (who: typeof a) =>
      currentInteriorCrew(w.f.context(who.owner))[0]!.deckId;
    expect(deckOf(a)).not.toBe(deckOf(b));
    // Through the lock into the passage that everybody shares.
    expect(w.go(a, [47, 24])).toBe(true);
    expect(w.spot(a).hangarId).toBe("");
    // From the passage nobody looks into a hangar, also through an open door.
    expect(w.crew(a)).toEqual([a.id]);
    expect(w.go(b, [48, 24])).toBe(true);
    expect(w.crew(a).sort()).toEqual([a.id, b.id]);
    // Back in: each comes to their own ship again.
    expect(w.go(a, middle)).toBe(true);
    expect(w.spot(a).hangarId).toBe(a.shipId);
    expect(w.crew(b)).toEqual([b.id]);
  });

  it("puts who steps out down in the door itself, also at its edge and behind somebody", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const entry = w.entryOf(a),
      { toX: x, toY: y, toHeading: heading } = w.f.claim(a),
      edge = (entry.clearHalfM ?? 0.65) - 0.3,
      inDoor = (side: number) =>
        [0, 1].map(
          (n) =>
            entry.hatch[n]! + entry.along[n]! * side - entry.normal[n]! * 0.3,
        ) as [number, number];
    const [aheadX, aheadY] = shipToStation({ x, y, heading }, inDoor(0));
    w.f.db.character.insert({
      ...w.f.db.character.id.find(a.id),
      id: "ahead",
      shipId: STATION,
      localX: aheadX,
      localY: aheadY,
    });
    for (const side of [-edge, 0, edge]) {
      w.f.db.stationVisit.characterId.delete(a.id);
      const [localX, localY] = inDoor(side),
        actor = {
          ...w.f.db.character.id.find(a.id),
          shipId: a.shipId,
          localX,
          localY,
        };
      w.f.db.character.id.update(actor);
      // Somebody stands right there.
      w.f.db.stationVisit.characterId.delete("ahead");
      w.f.db.stationVisit.insert({
        characterId: "ahead",
        owner: OPERATOR,
        stationId: STATION,
        visitId: "v",
        deck: -1,
        z: -12.6,
        linkId: "",
        returnShipId: a.shipId,
        returnX: 0,
        returnY: 0,
        revision: 1n,
        hangarId: a.shipId,
      });
      expect(tryStepAshore(w.f.context(OPERATOR), actor, entry as never)).toBe(
        "ashore",
      );
      const now = w.f.db.character.id.find(a.id),
        want = shipToStation({ x, y, heading }, [localX, localY]);
      expect(
        Math.hypot(now.localX - want[0], now.localY - want[1]),
        `${side} m beside the middle`,
      ).toBeLessThan(0.05);
    }
  });

  it("keeps what lies on the floor of a hangar for the next visit, under the other pad too", () => {
    const w = padWorld(),
      { db } = w.f,
      a = w.land(1),
      deckId = (of: string) => stationDeckId(STATION, -1, of),
      lies = () => {
        const { localX, localY } = db.inventoryContainer.id.find("box"),
          { placementId } = db.storageBinding.containerId.find("box");
        return { localX, localY, deckId: readGroundPlacement(placementId)! };
      };
    w.down(a);
    db.inventoryContainer.insert({
      ...{ id: "box", shipId: STATION, parentItemId: "", carried: false },
      ...{ localX: 40, localY: 10 },
    });
    db.storageBinding.insert({
      ...{ id: "b", characterId: a.id, containerId: "box" },
      placementId: writeGroundPlacement({
        ...{ version: 2, itemId: "i", instanceId: STATION, elevationM: -15 },
        deckId: deckId(a.shipId),
      }),
    });
    w.f.leave(a);
    for (let i = 0; i < 20 && w.f.claim(a).phase !== "rising"; i++) w.run(1);
    // Nobody can come where it lies now, also not the next ship below this pad.
    expect(lies().deckId).toMatchObject({ deckId: deckId(a.id) });
    const { hangar } = plan.berths.find((b) => b.id === "P2")!,
      room = plan.rooms.find(({ id }) => id === hangar)!;
    db.stationBerthClaim.shipId.delete(a.shipId);
    const bring = (who: typeof a) =>
      moorShip(
        w.f.context(who.owner),
        w.f.db.stationPlanHost.stationId.find(STATION),
        who.shipId,
        who.id,
      );
    expect(bring(a)).toBe("P1");
    expect(w.f.claim(a)).toMatchObject({ phase: "docked", kind: "pad" });
    expect(lies()).toMatchObject({
      ...{ localX: 40, localY: 10 },
      deckId: { deckId: deckId(a.shipId), elevationM: -15 },
    });
    giveUpHangar(w.f.context(a.owner), a.shipId);
    layHangarFloor(w.f.context(a.owner), plan, {
      ...w.f.claim(a),
      berthId: "P2",
    });
    const { localX: x, localY: y } = lies();
    expect(x > room.rect[0] && x < room.rect[2]).toBe(true);
    expect(y > room.rect[1] && y < room.rect[3]).toBe(true);
    // Such a ship needs no pad: another one is just coming down on it.
    w.run(10);
    const b = w.land(2),
      c = w.f.install(3, { x: 400, y: 0, heading: 0 });
    expect(bring(c)).toBe("P1");
    expect(w.f.claim(c).phase).toBe("docked");
    expect(w.f.claim(b)).toMatchObject({ berthId: "P1", phase: "clamping" });
  });

  it("lets a guest in by name at the lock, until the pass is taken back or the ship leaves", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const b = w.f.install(2, { x: 400, y: 0, heading: 0 }),
      { db } = w.f,
      lock = [47, 20] as const,
      inside = [47, 14] as const,
      stand = (who: typeof a, at: readonly [number, number]) =>
        expect(
          placeOnStation(w.f.context(OPERATOR), who.id, STATION, {
            ...{ deck: -1, x: at[0], y: at[1] },
          }),
        ).toBe(true),
      hangars = (who: typeof a) => ownHangars(w.f.context(who.owner)),
      pass = (allowed: boolean, by = a) =>
        letIntoHangar(w.f.context(by.owner), {
          ...{ shipId: a.shipId, characterId: b.id, allowed },
        });
    for (const { id } of [a, b])
      db.constructionPilotSeat.characterId.delete(id);
    stand(a, lock);
    stand(b, [80, 22]);
    expect(() => pass(true)).toThrow("not at the lock");
    stand(b, [lock[0] + 1.5, lock[1]]);
    expect(() => pass(true, b)).toThrow("Only the owner");
    expect(w.go(b, inside)).toBe(false);
    pass(true);
    expect(hangars(a)).toMatchObject([
      { mine: true, enters: true, guests: [{ characterId: b.id }] },
    ]);
    expect(hangars(b)).toMatchObject([
      { shipId: a.shipId, mine: false, enters: true, guests: [] },
    ]);
    stand(b, lock);
    expect(w.go(b, inside)).toBe(true);
    expect(w.spot(b)).toMatchObject({ hangarId: a.shipId });
    // The ship that nobody else is told of: it is not in space.
    expect(shipsInHangarsOf(db, b.id)).toEqual([a.shipId]);
    pass(false);
    expect(w.spot(b)).toMatchObject({ hangarId: "", deck: -1 });
    expect(hangars(b)).toEqual([]);
    stand(b, lock);
    stand(a, lock);
    pass(true);
    giveUpHangar(w.f.context(a.owner), a.shipId);
    expect([...db.hangarGuest.iter()]).toEqual([]);
  });

  it("leads into the hangar that was chosen at the lock", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const second = w.f.install(3, { x: 400, y: 0, heading: 0 }),
      { db } = w.f,
      ship = db.ship.id.find(second.shipId);
    db.ship.id.update({ ...ship, owner: a.owner });
    moorShip(
      w.f.context(a.owner),
      db.stationPlanHost.stationId.find(STATION),
      second.shipId,
      a.id,
    );
    db.constructionPilotSeat.characterId.delete(a.id);
    placeOnStation(w.f.context(OPERATOR), a.id, STATION, {
      ...{ deck: -1, x: 47, y: 20 },
    });
    expect(hangarOf(w.f.context(a.owner), a.id, STATION, "P1")).toBe(a.shipId);
    chooseHangar(w.f.context(a.owner), { shipId: second.shipId });
    expect(w.go(a, [47, 14])).toBe(true);
    expect(w.spot(a)).toMatchObject({ hangarId: second.shipId });
  });

  it("takes a station of an older plan as it is now, and lets no old plan be placed", () => {
    const f = fixture(),
      host = () => f.db.stationPlanHost.stationId.find(STATION),
      place = (planRevision: number) => {
        const { revision: _, updatedMicros: __, ...row } = host();
        writeStation(f.context(OPERATOR), { ...row, planRevision });
      };
    f.db.worldSystem ??= mockTable("id");
    if (!f.db.worldSystem.id.find("sol"))
      f.db.worldSystem.insert({ id: "sol" });
    f.db.stationPlanHost.stationId.update({ ...host(), planRevision: 1 });
    // Docked at a collar all the while.
    const a = dock(f, 1, "N1");
    const claim = { ...f.claim(a) };
    expect(claim).toMatchObject({ phase: "docked", kind: "collar" });
    // There are pads on it, and a ship below keeps its hangar.
    const b = f.install(2, { x: 26, y: -2, heading: 0 });
    f.ask(b, "P1");
    expect(f.claim(b)).toMatchObject({ berthId: "P1", kind: "pad" });
    for (const old of [1, 2])
      expect(() => place(old)).toThrow("Unknown station plan revision");
    place(plan.revision);
    expect(host().planRevision).toBe(plan.revision);
    expect(f.claim(a)).toEqual(claim);
    expect(f.claim(b)).toMatchObject({ berthId: "P1", kind: "pad" });
  });

  it("brings a docked ship below for the operator, with everybody aboard", () => {
    const f = fixture(),
      a = dock(f, 1, "N1"),
      crew = { ...f.db.character.id.find(a.id) },
      bring = (operationId: string) =>
        bringBelow(Object.assign(f.context(OPERATOR), { operator: true }), {
          operationId,
          shipId: a.shipId,
        });
    expect(() =>
      bringBelow(f.context(a.owner), {
        ...{ operationId: "bring-0001", shipId: a.shipId },
      }),
    ).toThrow("operator");
    bring("bring-0002");
    expect(f.claim(a)).toMatchObject({ phase: "docked", kind: "pad" });
    expect(f.db.character.id.find(a.id)).toEqual(crew);
    expect(() => bring("bring-0003")).toThrow("in its own hangar already");
  });

  it("does not let anybody in who has no ship there", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    w.out(a);
    expect(w.go(a, [47, 24])).toBe(true);
    const claim = w.f.claim(a);
    w.f.db.ship.id.update({
      ...w.f.db.ship.id.find(a.shipId),
      owner: OPERATOR,
    });
    expect(w.go(a, [47, 15])).toBe(false);
    expect(w.spot(a).hangarId).toBe("");
    expect(w.f.db.character.id.find(a.id).localY).toBeGreaterThan(18);
    expect(claim.phase).toBe("docked");
  });

  it("waits for a free pad, goes up, and lets the ship back out", () => {
    const w = padWorld(),
      a = w.land(1);
    w.down(a);
    const b = w.land(2);
    // Somebody of the first ship is left in the hangar.
    w.f.db.stationVisit.insert({
      characterId: "left",
      owner: OPERATOR,
      stationId: STATION,
      visitId: "v",
      deck: -1,
      z: -10,
      linkId: "",
      returnShipId: a.shipId,
      returnX: 0,
      returnY: 0,
      revision: 1n,
      hangarId: a.shipId,
    });
    w.f.db.character.insert({
      ...w.f.db.character.id.find(a.id),
      id: "left",
      owner: OPERATOR,
      shipId: STATION,
      localX: 47,
      localY: 17,
      connected: false,
    });
    // Who is there is not left behind without a word; who is offline comes out by the lock.
    const left = w.f.db.character.id.find("left"),
      ghost = { ...left, id: "ghost", name: "Ghost", connected: true };
    w.f.db.character.insert(ghost);
    w.f.db.stationVisit.insert({
      ...w.spot({ id: "left" }),
      characterId: "ghost",
    });
    expect(() => w.f.leave(a)).toThrow("Ghost is still in your hangar");
    w.f.db.stationVisit.characterId.delete("ghost");
    w.f.leave(a);
    w.run(6);
    // The other ship is on the pad: not yet.
    expect(w.f.claim(a).phase).toBe("releasing");
    // Who wants to leave comes before who waits for a berth.
    const c = w.f.install(3, { x: -70, y: -2, heading: headingOf([1, 0]) });
    w.f.ask(c, "P1");
    w.down(b);
    expect(w.f.claim(a).phase).toBe("rising");
    expect(w.f.claim(c).phase).toBe("hold");
    w.f.db.stationBerthClaim.shipId.delete(c.shipId);
    w.f.db.shipWorldMotion.shipId.delete(c.shipId);
    expect(
      [...shipMotionsIn<{ shipId: string }>(w.f.db, "sol")].map(
        (m) => m.shipId,
      ),
    ).toEqual([a.shipId]);
    expect(w.spot({ id: "left" })).toMatchObject({ hangarId: "", deck: -1 });
    expect(w.f.db.character.id.find("left").localY).toBeGreaterThan(18);
    w.run(PAD_SECONDS + 0.2);
    expect(w.f.claim(a).phase).toBe("departing");
    expect(isShipClamped(w.f.db, a.shipId)).toBe(false);
    const { x, y } = w.f.at(a);
    expect(x > PAD_BAY[0] && x < PAD_BAY[2]).toBe(true);
    expect(y > PAD_BAY[1] && y < PAD_BAY[3]).toBe(true);
    // The bay is free once the ship has backed out of its mouth, not only far away.
    const motions = w.f.db.shipWorldMotion,
      back = (m: number) => {
        const motion = motions.shipId.find(a.shipId),
          [dx, dy] = rotate([0, -m], motion.heading);
        motions.shipId.update({
          ...motion,
          x: motion.x + dx,
          y: motion.y + dy,
        });
        w.run(0.1);
      };
    back(20);
    expect(w.f.claim(a).phase).toBe("departing");
    back(20);
    expect(w.f.claim(a) ?? undefined).toBeUndefined();
  });
});
const big = (_: string, value: unknown) =>
  typeof value === "bigint" ? String(value) : value;

it("flies a Wren through a private home pad and launches on the one emergency ascent", () => {
  const core = "core",
    id = homePadId(core),
    f = fixture(id),
    db = f.db;
  const host = db.stationPlanHost.stationId.find(id);
  db.stationPlanHost.stationId.update({
    ...host,
    planId: HOME_PAD_PLAN.id,
    planRevision: HOME_PAD_PLAN.revision,
  });
  const a = f.install(1, { x: 20, y: 0, heading: headingOf([1, 0]) }),
    b = f.install(2, { x: -80, y: 0, heading: 0 });
  db.ship.insert({ id: core, owner: a.owner });
  db.ownStation.insert({
    shipId: core,
    characterId: a.id,
    padReserveSpent: false,
  });
  const power = {
    shipId: core,
    corePowered: true,
    brownout: false,
    supplyJson: '{"home-hangar":1}',
  };
  expect(() => f.ask(b, "P1")).toThrow(/No such station/);
  expect(() => f.ask(a, "P1")).toThrow(/power/);
  db.shipPowerState.insert(power);
  f.ask(a, "P1");
  expect(f.claim(a).phase).toBe("assigned");
  f.run(3);
  expect(f.claim(a).phase).toBe("sinking");
  db.shipPowerState.shipId.update({ ...power, brownout: true });
  f.run(18);
  expect(f.claim(a)).toMatchObject({
    kind: "pad",
    phase: "docked",
    doorOpened: true,
  });
  expect(hangarsOf(f.context(b.owner), b.id, id)).toHaveLength(0);
  expect(hangarsOf(f.context(a.owner), a.id, id)[0]?.claim.shipId).toBe(
    a.shipId,
  );
  expect(visibleStationBerths(f.context(b.owner))).toEqual([]);
  const entry = shipPrefabBinding(db, a.shipId)!.eva.entries.find(
    (e) => e.id === f.claim(a).entryId,
  )!;
  const body = db.character.id.find(a.id);
  db.constructionPilotSeat.characterId.delete(a.id);
  Object.assign(body, { localX: entry.inside[0], localY: entry.inside[1] });
  for (let i = 0; i < 60 && db.character.id.find(a.id).shipId === a.shipId; i++)
    f.walk(a, ...entry.normal);
  expect(db.stationVisit.characterId.find(a.id)).toMatchObject({
    stationId: id,
    deck: -1,
    hangarId: a.shipId,
  });
  const [dx, dy] = rotate(entry.normal, f.claim(a).toHeading);
  f.walk(a, dx, dy, 40);
  for (let i = 0; i < 200 && db.character.id.find(a.id).shipId === id; i++)
    f.walk(a, -dx, -dy);
  expect(db.character.id.find(a.id).shipId).toBe(a.shipId);
  // Finish walking off the threshold so the hatch can shut behind the pilot.
  f.walk(a, -entry.normal[0], -entry.normal[1], 14);
  db.constructionPilotSeat.insert({ characterId: a.id, shipId: a.shipId });
  f.leave(a);
  f.run(PAD_SECONDS + STATION_DOCKING.collarSeconds + 2);
  expect(db.ownStation.shipId.find(core).padReserveSpent).toBe(true);
  expect(f.claim(a).phase).toBe("departing");
});
describe("landing on foot at the force curtain", () => {
  function approach(id: string) {
    const f = fixture(),
      { db } = f,
      who = f.install(1, { x: 150, y: -100, heading: 0 });
    db.constructionPilotSeat.characterId.delete(who.id);
    db.constructionLocation.characterId.delete(who.id);
    for (const { id, slot } of CREW_WARDROBE.filter(
      (item) => item.set === EVA_SUIT_SET,
    ))
      db.inventoryItem.insert({
        id,
        characterId: who.id,
        definitionId: "wardrobe-" + id,
        equipmentSlot: slot,
      });
    const actor = () => db.character.id.find(who.id);
    const frame = berthFrame(
      plan,
      plan.berths.find((b) => b.id === id)!,
    );
    const [dx, dy] = rotate(frame.out, HOST.heading),
      [x, y] = rotate(frame.at, HOST.heading);
    floatFree(f.context(who.owner), actor(), {
      systemId: "sol",
      shipId: who.shipId,
      deckId: "deck",
      x: HOST.x + x + dx * 0.4,
      y: HOST.y + y + dy * 0.4,
      vx: -dx * 12,
      vy: -dy * 12,
      heading: 0,
    });
    const body = () => db.evaBody.characterId.find(who.id),
      suit = () => db.evaSuit.characterId.find(who.id);
    Object.assign(suit(), { mode: "free", helmetSealed: true });
    const visit = () => db.stationVisit.characterId.find(who.id);
    const at = () =>
      hatchOffsets(
        frame,
        rotate([body().x - HOST.x, body().y - HOST.y], -HOST.heading),
      );
    function walk(direction: number, along = 0, ticks = 24) {
      for (let i = 0; i < ticks; i++) {
        const motion = {
          characterId: who.id,
          updatedMicros: f.now(),
          dx: dx * direction + dy * along,
          dy: dy * direction - dx * along,
          turn: 0,
        };
        if (db.input.characterId.find(who.id))
          db.input.characterId.update(motion);
        else db.input.insert(motion);
        f.run(0.05);
      }
    }
    return { f, who, visit, body, suit, walk, actor, at };
  }
  it("stands only on the apron, then walks out after closure with both tanks empty", () => {
    const { f, visit, body, walk, suit } = approach("P1");
    f.run(0.05);
    expect(body().phase).toBe("bay");
    expect(visit()).toBeFalsy();
    walk(-1);
    const at = rotate([body().x - HOST.x, body().y - HOST.y], -HOST.heading);
    expect(at[0]).toBeCloseTo(1 + 3 - 0.3);
    f.close("P1");
    Object.assign(suit(), { oxygenLitres: 0, propellantKg: 0, powerJ: 0 });
    walk(1);
    expect(body().phase).toBe("free");
    expect(
      rotate([body().x - HOST.x, body().y - HOST.y], -HOST.heading)[0],
    ).toBeLessThan(1);
    expect(suit().oxygenLitres).toBeGreaterThan(0);
    expect(suit().helmetSealed).toBe(true);
  });
  it("walks the rim during a landing, reconnects at the rear and leaves by the other side", () => {
    const { f, who, visit, body, walk, actor, at } = approach("P1");
    f.run(0.05);
    walk(-1);
    walk(-1, 1, 125);
    expect(at().side).toBeCloseTo(19.2);
    expect(at().out).toBeLessThan(-3);
    const pilot = f.install(2, poseAt("P1", 5));
    f.ask(pilot, "P1");
    f.run(3);
    expect(f.claim(pilot).phase).toBe("sinking");
    walk(0, -1);
    expect(at().side).toBeCloseTo(17.3);
    expect(body().phase).toBe("bay");
    walk(-1, 0, 220);
    expect(at().out).toBeCloseTo(-51.2);
    walk(0, -1, 72);
    walk(1);
    expect(at().out).toBeCloseTo(-49.3);
    const saved = at();
    actor().connected = false;
    walk(0, 1);
    f.run(0.5);
    actor().connected = true;
    f.run(0.5);
    expect(at()).toEqual(saved);
    expect(body()).toMatchObject({ phase: "bay", exitShipId: who.shipId });
    expect(f.claim(pilot).phase).toBe("docked");
    expect(hangarsOf(f.context(who.owner), who.id, STATION)).toHaveLength(0);
    expect(visit()).toBeFalsy();
    walk(0, -1, 90);
    expect(at().side).toBeCloseTo(-19.2);
    walk(1, 0, 200);
    expect(at().out).toBeCloseTo(-1.3);
    expect(body().phase).toBe("bay");
    walk(1, 0, 6);
    expect(body()).toMatchObject({ phase: "free", exitShipId: who.shipId });
    expect(at().out).toBeGreaterThan(0);
    expect(visit()).toBeFalsy();
  });
  it("turns a cargo arrival into an ordinary public walk and uses the same return ship", () => {
    const { f, who, body, visit, actor } = approach("C1");
    f.run(0.05);
    expect(body()).toBeFalsy();
    expect(visit()).toMatchObject({
      deck: 2,
      returnShipId: who.shipId,
      hangarId: "",
    });
    expect(actor().localY).toBeCloseTo(143.35);
    useStationAirlock(f.context(who.owner), { stationId: STATION });
    expect(visit()).toBeFalsy();
    expect(body()).toMatchObject({ phase: "free", exitShipId: who.shipId });
  });
  it("stops a suit before a closed curtain, a moving goods lift or a hostile port", () => {
    for (const reason of ["closed", "moving", "hostile"]) {
      const { f, who, body, visit } = approach("C1");
      if (reason === "closed") f.close("C1");
      if (reason === "moving")
        f.db.stationLiftState.insert({
          id: STATION + "/cargo-lift-1",
          phase: "moving",
        });
      if (reason === "hostile")
        f.db.stationAttacker.insert({
          id: STATION + "/" + who.shipId,
          untilMicros: f.now() + 1000000n,
        });
      f.run(0.05);
      expect(body()?.phase, reason).toBe("curtain");
      expect(visit()).toBeFalsy();
      expect(
        rotate([body().x - HOST.x, body().y - HOST.y], -HOST.heading)[1],
      ).toBeGreaterThan(144);
    }
  });
  it("treats only the surface claim as occupied and never boards the private ship", () => {
    for (const hidden of [false, true]) {
      const { f, who, body, visit } = approach("P2");
      f.db.stationBerthClaim.insert({
        shipId: "other",
        kind: "pad",
        stationId: STATION,
        berthId: "P2",
        berthKey: hidden ? "below/other" : STATION + "/P2",
        phase: hidden ? "docked" : "rising",
      });
      stepEva(f.context(who.owner));
      expect(body()?.phase).toBe(hidden ? "bay" : "curtain");
      expect(visit()).toBeFalsy();
    }
  });

  it("walks from the cargo curtain to the street through its regular door", () => {
    const { f, who, actor } = approach("C1");
    f.run(0.05);
    const go = (x: number, y: number) => {
      for (let i = 0; i < 260; i++) {
        const dx = x - actor().localX,
          dy = y - actor().localY;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.12) return;
        stepStationActor(
          f.context(who.owner),
          actor(),
          { dx: dx / dist, dy: dy / dist, sprint: false },
          0.05,
        );
        f.run(0.05);
        stepStationWaysFor(f.context(who.owner), STATION);
      }
      throw new Error(
        "Stopped at " +
          [actor().localX, actor().localY] +
          " on the way to " +
          [x, y],
      );
    };
    go(55, 143.35);
    go(55, 133);
    go(59, 133);
    go(59, 130);
    expect(actor().localY).toBeLessThan(132);
  });
});
