import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: () => {},
  canConsume: () => true,
  canReadGame: () => true,
}));
const power = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock("./station-power", async (original) => ({
  ...(await original<object>()),
  stationPowered: (_c: unknown, _s: string, use: { kind: string }) =>
    !power.off.has(use.kind),
}));
// These reach the counters, the berths and from there this module, before the power above is in
// place.
vi.mock("./rules/quests", () => ({}));
vi.mock("./station-hooks", () => ({ onStationSectionPower: () => {} }));
// Who is admitted to space has its own tests.
vi.mock("./shared-world-views", () => ({
  spaceObserver: (ctx: any) => ({
    cells: neighboringSpatialCells(spatialCell(ctx.db.shipWorldMotion.rows[0])),
  }),
}));
vi.mock("./construction-pilot-authority", () => ({
  recoverConstructionPilotAuthority: () => {},
  constructionPilotRepository: (ctx: any) => ctx.db.constructionPilotSeat,
}));
vi.mock("./construction-pilot", () => ({
  constructionPilotCanControl: (seats: any, id: string) =>
    !!seats.characterId.find(id),
}));

import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  SPATIAL_CELL_WIDTH_METERS,
  neighboringSpatialCells,
  spatialCell,
} from "@sidereal/sim/spatial-cells";
import { fitBerth } from "@sidereal/sim/station-docking";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import {
  moveCargoContainer,
  placeCargoContainer,
  resolveContainerAccess,
} from "./cargo-containers";
import {
  logicDeviceState,
  logicDoorOpen,
  shipPrefabBinding,
} from "./ship-logic";
import { shipDockingProfile } from "./station-berths";
import { leaveStationBerth } from "./station-docking";
import {
  ownStationCargo,
  orderDockCrane,
  previewDockCrane,
  releaseStationCargo,
  stepStationCargo,
  storedAtStation,
  visibleStationCargo,
  withdrawStationCargo,
} from "./station-cargo";
import {
  engageTractorBeam,
  snapTractorCargoToGrid,
  stepTractorBeams,
} from "./tractor-beam";
import { mockTable } from "./station-test-tables";

const STATION = "keystone";
const bay = plan.cargoBays![0]!;
const HOST = { x: 5000, y: -3000, heading: 0.7 };
const pin = SHIP_PLAN_PINS.find(
  ({ prefabId }) => prefabId === "fed.l.albatross-plan",
)!;
const documentJson = JSON.stringify(
  prefabConstructionDocument(
    prefabById(pin.prefabId)!,
    prefabComponentCatalogFor(pin.catalogRevision),
  ),
);
const DECK: string = JSON.parse(documentJson).layout.decks[0].id;
const owner = Identity.fromString("1".repeat(64)),
  other = Identity.fromString("2".repeat(64));

/** Free places in the hold, found by the first test that needs them. */
const places: (readonly [number, number])[] = [];

function fixture(startMicros = 100_000_000n) {
  const tables: Record<string, [string, Record<string, string>?, string[]?]> = {
    character: ["id", { by_owner: "owner", by_ship: "shipId" }],
    characterVitals: ["characterId"],
    combatAim: ["characterId"],
    lifecycleOutbox: ["id"],
    objectLifecycle: ["id"],
    lifecycleEvent: ["id"],
    lifecycleCursor: ["id"],
    ship: ["id", { by_owner: "owner" }],
    shipInventoryGrant: ["id", { by_grantee: "granteeOwner" }],
    constructionInstance: ["id", { by_owner: "owner" }],
    constructionDeck: ["id", { by_instance: "instanceId" }],
    constructionDoor: ["id", { by_deck: "deckId" }],
    constructionFlightBinding: ["shipId"],
    constructionFlightDirty: ["shipId"],
    constructionLocation: ["characterId", { by_instance: "instanceId" }],
    constructionPilotSeat: ["characterId"],
    constructionCargoAssembly: [
      "containerId",
      { by_instance: "instanceId", by_deck: "deckId" },
    ],
    constructionCargoGrid: [
      "id",
      { by_instance: "instanceId", by_deck: "deckId" },
    ],
    constructionCargoPlacement: [
      "containerId",
      { by_instance: "instanceId", by_deck: "deckId" },
    ],
    shipFurnishingState: ["shipId"],
    worldAdmission: ["characterId", { by_owner: "owner" }],
    shipWorldMotion: ["shipId", { by_system: "systemId" }],
    shipLogicState: ["key", { by_ship: "shipId" }],
    shipLogicTimer: ["key", { by_ship: "shipId" }],
    shipDockingReceipt: ["key", { by_actor: "actorId" }],
    shipCargoContainer: ["id", { by_ship: "shipId" }],
    shipCargoReceipt: ["id", { by_actor: "actorId" }],
    inventoryContainer: ["id", { by_parent_item: "parentItemId" }],
    inventoryContainerScope: ["containerId"],
    inventoryItem: ["id", { by_container: "containerId" }],
    tractorBeamLink: ["characterId", { by_target: "targetId" }],
    tractorBeamMotion: ["characterId"],
    tractorBeamReceipt: ["key", { by_character: "characterId" }],
    retiredIdentity: ["source"],
    evaBody: ["characterId", { by_anchor: "anchorId" }],
    stationPlanHost: ["stationId", { by_system: "systemId" }],
    stationPowerFault: ["id"],
    stationTester: ["owner"],
    stationVisit: ["characterId", { by_station: "stationId" }],
    stationDoorState: ["id", { by_station: "stationId" }],
    stationLiftState: ["id", { by_station: "stationId" }],
    stationGateState: ["id", { by_station: "stationId" }],
    stationRoomFight: ["id", { by_station: "stationId" }],
    stationBerthClaim: ["shipId", { by_station: "stationId" }],
    stationBerthState: ["key", { by_station: "stationId" }],
    stationCargoRelease: [
      "containerId",
      { by_station: "stationId", by_owner: "owner" },
    ],
    stationBeamJob: [
      "containerId",
      { by_station: "stationId", by_owner: "owner", by_ship: "shipId" },
      ["emitterKey"],
    ],
    stationCrate: [
      "containerId",
      { by_station: "stationId", by_owner: "owner", by_place: "place" },
    ],
  };
  const db: any = {};
  for (const [name, [key, indexes, unique]] of Object.entries(tables))
    db[name] = mockTable(key, indexes, unique);
  const { filter } = db.tractorBeamLink.by_target;
  db.tractorBeamLink.by_target.filter = ([, id]: string[]) => filter(id);
  db.stationPlanHost.insert({
    stationId: STATION,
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
  let now = startMicros,
    serial = 0;
  const ctx = (sender = owner): any => ({
    db,
    sender,
    timestamp: { microsSinceUnixEpoch: now },
    newUuidV4: () => ({ toString: () => `uuid-${++serial}` }),
  });
  const world = (x: number, y: number) => {
    const c = Math.cos(HOST.heading),
      s = Math.sin(HOST.heading);
    return { x: HOST.x + x * c - y * s, y: HOST.y + x * s + y * c };
  };
  const person = (id: string, who: Identity, shipId: string) => {
    db.character.insert({
      id,
      owner: who,
      name: id,
      shipId,
      localX: 0,
      localY: -1,
      connected: true,
    });
    db.worldAdmission.insert({
      characterId: id,
      owner: who,
      systemId: "sol",
      shipId: "ship",
      revision: 1n,
    });
    if (shipId === "ship")
      db.constructionLocation.insert({
        characterId: id,
        instanceId: shipId,
        deckId: DECK,
      });
  };
  db.ship.insert({ id: "ship", owner, name: "Freighter", revision: 1n });
  db.constructionInstance.insert({
    id: "ship",
    owner,
    workspaceId: "trusted-starter-templates",
    blueprintId: `trusted-prefab:${pin.prefabId}@${pin.catalogRevision}`,
    blueprintSha256: pin.blueprintSha256,
    documentJson,
    spawnX: 0,
    spawnY: 0,
    revision: 1n,
  });
  db.constructionDeck.insert({
    id: DECK,
    instanceId: "ship",
    sourceDeckId: "deck-0",
    elevation: 0,
    ceiling: 3,
  });
  person("owner", owner, "ship");
  db.constructionPilotSeat.insert({ characterId: "owner", shipId: "ship" });
  const binding = shipPrefabBinding(db, "ship")!,
    fit = fitBerth(plan, bay.berth, shipDockingProfile(binding));
  if (!fit.ok) throw Error(fit.code);
  const { pose, entryId } = fit.fit;
  db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: "sol",
    cellX: 0n,
    cellY: 0n,
    ...world(pose.x, pose.y),
    vx: 0,
    vy: 0,
    heading: pose.heading + HOST.heading,
    omega: 0,
  });
  db.stationBerthClaim.insert({
    shipId: "ship",
    stationId: STATION,
    berthKey: `${STATION}/${bay.berth}`,
    berthId: bay.berth,
    entryId,
    kind: "cargo",
    characterId: "owner",
    phase: "docked",
    toX: pose.x,
    toY: pose.y,
    toHeading: pose.heading,
    revision: 1n,
  });
  const door = binding.logic!.doors.find(({ doorId }) => doorId === entryId)!;
  const setDoor = (open: boolean) => {
    const state = logicDeviceState(db, binding, door.deviceId);
    const key = `ship/${door.deviceId}`;
    db.shipLogicState.key.delete(key);
    db.shipLogicState.insert({
      key,
      shipId: "ship",
      deviceId: door.deviceId,
      instanceRevision: 1n,
      stateJson: JSON.stringify({ ...state, open }),
      revision: 1n,
    });
    if (logicDoorOpen(db, binding, entryId) !== open) throw Error("door");
  };
  const op = () => `op-${++serial}`;
  /** Crates in the hold by the reducer that players use, first place that is free. */
  const crates = (n: number) => {
    const ids: string[] = [],
      reasons = new Set<string>();
    const grid = [];
    for (let y = 8; y >= 3; y -= 0.5)
      for (let x = 16; x < 18; x += 1) grid.push([x, y] as const);
    // Nearest to the cargo door first.
    const from = ([x, y]: readonly [number, number]) =>
      Math.hypot(x + 0.5 - 18, y - 10);
    grid.sort((a, b) => from(a) - from(b));
    for (const [x, y] of places.length < n ? grid : places)
      try {
        if (ids.length === n) break;
        const before = db.shipCargoContainer.rows.length;
        placeCargoContainer(ctx(), {
          shipId: "ship",
          deckId: DECK,
          sizeClass: "cargo-crate-small",
          x,
          y,
          quarterTurns: 0,
          label: "",
          expectedRevision: db.ship.id.find("ship").revision,
          operationId: op(),
        });
        const row = db.shipCargoContainer.rows[before];
        // Side by side, so that each has a free way.
        if (row.baseZM) {
          db.shipCargoContainer.id.delete(row.id);
          db.inventoryContainer.id.delete(row.id);
          db.inventoryContainerScope.containerId.delete(row.id);
        } else {
          ids.push(row.id);
          if (places.length < ids.length) places.push([x, y]);
          db.inventoryItem.insert({
            id: `item-${row.id}`,
            containerId: row.id,
            definitionId: "x",
            quantity: 7,
            characterId: "",
            equipmentSlot: "",
          });
        }
      } catch (error) {
        reasons.add(String(error));
        if (error instanceof TypeError) throw error;
      }
    if (ids.length < n)
      throw Error(`only ${ids.length} crates fit: ${[...reasons].join()}`);
    return ids;
  };
  return {
    db,
    ctx,
    person,
    setDoor,
    crates,
    crate: (id: string) => db.shipCargoContainer.id.find(id),
    job: (id: string) => db.stationBeamJob.containerId.find(id),
    stored: (id: string) => db.stationCrate.containerId.find(id),
    note: (id: string) => db.stationCargoRelease.containerId.find(id)?.note,
    release: (containerIds: string[], load = false, who = owner) =>
      releaseStationCargo(ctx(who), {
        stationId: STATION,
        bayId: bay.id,
        shipId: "ship",
        containerIds,
        load,
        operationId: op(),
      }),
    withdraw: (containerIds: string[], who = owner) =>
      withdrawStationCargo(ctx(who), { containerIds, operationId: op() }),
    leave: () => leaveStationBerth(ctx(), { operationId: op() }),
    op,
    run(seconds: number, until: () => unknown = () => false) {
      for (let i = 0; i < Math.round(seconds * 20); i++) {
        now += 50_000n;
        stepStationCargo(ctx(other));
        check();
        if (until()) return i / 20;
      }
      return seconds;
    },
  };
  /** After every step: each crate is one row, in one place, with its things in it. */
  function check() {
    for (const { id, containerId } of db.inventoryItem.rows) {
      if (id !== `item-${containerId}`) throw Error("item moved");
      const crate = db.shipCargoContainer.id.find(containerId),
        container = db.inventoryContainer.id.find(containerId),
        scope = db.inventoryContainerScope.containerId.find(containerId);
      if (!crate) throw Error("crate lost");
      const atStation = crate.shipId === STATION;
      if (
        container.shipId !== crate.shipId ||
        scope.instanceId !== crate.shipId ||
        scope.deckId !== crate.deckId ||
        (scope.lifecycle === "active") === atStation ||
        !!db.stationCrate.containerId.find(containerId) !== atStation
      )
        throw Error(`crate in two places: ${JSON.stringify(crate)}`);
    }
  }
}

describe("a station's cargo bay", () => {
  let f: ReturnType<typeof fixture>;
  beforeEach(() => {
    power.off.clear();
    f = fixture();
    f.setDoor(true);
  });

  function order(containerIds: string[], load = false, speed = 1) {
    const args = {
      containerIds,
      load,
      speed,
      shipId: "ship",
      stationId: STATION,
      bayId: bay.id,
    };
    const preview = previewDockCrane(f.ctx(), args);
    const request = { ...args, preview, operationId: f.op() };
    orderDockCrane(f.ctx(), request);
    orderDockCrane(f.ctx(), request);
    return JSON.parse(preview);
  }

  it("keeps one locked load across power, damage and people stops, restart and an offline owner", () => {
    const ids = f.crates(2),
      id = ids[0]!,
      next = ids[1]!;
    const slots = order(ids);
    expect(slots[0].x).not.toBe(slots[1].x);
    f.run(9);
    expect(f.db.stationBeamJob.rows).toHaveLength(1);
    const job = f.job(id);
    expect(job).toMatchObject({ heading: 1, craneSpeed: 1 });
    const [shown] = visibleStationCargo(f.ctx());
    expect(shown).toMatchObject({ containerId: id, craneSpeed: 1 });
    for (const field of ["owner", "shipId", "label", "contents", "deckId"])
      expect(shown).not.toHaveProperty(field);
    expect(f.crate(id).shipId).toBe("ship");
    const updates = vi.spyOn(f.db.stationBeamJob.containerId, "update");
    power.off.add("beam");
    f.run(2);
    expect(() => f.leave()).toThrow(/crane/);
    expect(f.job(id).heading).toBe(0);
    const held = f.job(id).atSeconds;
    f.db.stationPowerFault.insert({ id: STATION + "/broken/C1-crane" });
    power.off.clear();
    f.run(3);
    expect(f.note(id)).toBe("broken");
    expect(f.job(id).atSeconds).toBe(held);
    expect(updates).toHaveBeenCalledTimes(1);
    f.db.stationPowerFault.rows.length = 0;
    f.person("walker", other, STATION);
    f.db.stationVisit.insert({
      characterId: "walker",
      stationId: STATION,
      deck: 2,
      z: 0,
    });
    Object.assign(f.db.character.id.find("walker"), {
      localX: job.slotX + 0.5,
      localY: job.slotY + 0.5,
    });
    f.run(18);
    expect(f.note(id)).toBe("people");
    f.db.character.id.find("walker").localX = 5;
    f.db.character.id.find("owner").connected = false;
    // Rehydrate the persisted rows into a fresh server fixture with no running timers.
    const restored = fixture(
      f.ctx().timestamp.microsSinceUnixEpoch + 3_000_000n,
    );
    for (const key of Object.keys(f.db))
      restored.db[key].rows.splice(
        0,
        Infinity,
        ...f.db[key].rows.map((r: object) => ({ ...r })),
      );
    f = restored;
    f.run(60, () => f.crate(id).shipId === STATION);
    expect(f.job(id)).toBeDefined(); // the hook is still retracting
    expect(f.note(id)).toBeUndefined();
    f.run(100);
    for (const slot of slots) {
      expect(f.crate(slot.id)).toMatchObject({
        shipId: STATION,
        x: slot.x,
        y: slot.y,
      });
      expect(f.stored(slot.id).owner).toEqual(owner);
    }
    expect(f.db.stationBeamJob.rows).toHaveLength(0);
    f.db.character.id.find("owner").connected = true;
    const [aboard] = order([id], true, 1.5);
    f.run(60);
    expect(f.crate(id)).toMatchObject({
      shipId: "ship",
      x: aboard.x,
      y: aboard.y,
    });
    expect(f.db.inventoryItem.rows).toHaveLength(2);
    expect(f.crate(next).shipId).toBe(STATION);
  });
  it("lands on the shown snap and turn on both floors and refuses an occupied or off-grid edit", () => {
    const ids = f.crates(2);
    const req = {
      stationId: STATION,
      bayId: bay.id,
      shipId: "ship",
      containerIds: ids,
      load: false,
      speed: 1,
    };
    const targets = JSON.parse(previewDockCrane(f.ctx(), req));
    const confirm = () =>
      orderDockCrane(f.ctx(), {
        ...req,
        preview: JSON.stringify(targets),
        operationId: f.op(),
      });
    targets[0].x = targets[1].x;
    targets[0].y = targets[1].y;
    expect(confirm).toThrow(/clear/);
    targets[0].x = 12;
    expect(confirm).toThrow(/Outside/);
    targets[0].x = 40.25;
    expect(confirm).toThrow(/snapped/);
    targets[0].x = 40.5;
    targets[0].quarterTurns = 1;
    confirm();
    f.run(90);
    expect(f.crate(ids[0]!)).toMatchObject({
      x: 40.5,
      y: targets[0].y,
      quarterTurns: 1,
      shipId: STATION,
    });
    req.load = true;
    req.containerIds = ids.slice(0, 1);
    targets.length = 0;
    targets.push(...JSON.parse(previewDockCrane(f.ctx(), req)));
    targets[0].x = 16.5;
    targets[0].y = 6;
    targets[0].quarterTurns = 3;
    confirm();
    f.run(60);
    expect(f.crate(ids[0]!)).toMatchObject({
      x: 16.5,
      y: 6,
      quarterTurns: 3,
      shipId: "ship",
    });
  });
  it("rejects a guest, off-grid and stale previews, yields to hand moves and returns cancelled freight", () => {
    const ids = f.crates(2),
      id = ids[0]!,
      next = ids[1]!;
    f.person("guest", other, "ship");
    const args = {
      containerIds: ids,
      load: false,
      speed: 1,
      shipId: "ship",
      stationId: STATION,
      bayId: bay.id,
    };
    expect(() => previewDockCrane(f.ctx(other), args)).toThrow(/owner/);
    const before = { ...f.crate(id) },
      preview = previewDockCrane(f.ctx(), args);
    f.crate(id).x = 0;
    expect(() => previewDockCrane(f.ctx(), args)).toThrow(/grid/);
    Object.assign(f.crate(id), before);
    expect(() =>
      orderDockCrane(f.ctx(), {
        ...args,
        preview: preview + " ",
        operationId: f.op(),
      }),
    ).toThrow(/changed/);
    order(ids);
    f.crate(next).revision++;
    f.run(10);
    expect(f.note(next)).toBeUndefined();
    expect(() => f.withdraw([id], other)).toThrow(/Not your/);
    f.withdraw([id]);
    f.run(20);
    expect(f.crate(id)).toEqual(before);
    expect(f.db.stationBeamJob.rows).toEqual([]);
    order([id]);
    f.run(12);
    f.db.shipWorldMotion.shipId.delete("ship");
    f.db.stationBerthClaim.shipId.delete("ship");
    f.run(40);
    expect(f.crate(id).shipId).toBe(STATION);
    expect(f.crate(next).shipId).toBe("ship");
  });

  it("carries released crates to the landing zone, and the lifts take them to the store", () => {
    const ids = f.crates(4);
    f.release(ids);
    f.run(1);
    expect(f.db.stationBeamJob.rows).toHaveLength(1);
    // While it flies it still belongs to the ship, and nobody can open it.
    const first = f.db.stationBeamJob.rows[0].containerId;
    expect(f.crate(first).shipId).toBe("ship");
    const owned = f.db.character.id.find("owner");
    expect(() => resolveContainerAccess(f.ctx(), owned, first, 0n)).toThrow(
      /beam holds/,
    );
    f.run(6);
    const jobs = f.db.stationBeamJob.rows;
    expect(jobs.length).toBeGreaterThan(1);
    expect(new Set(jobs.map((j: any) => j.emitterKey)).size).toBe(jobs.length);
    f.run(200);
    expect(f.db.stationCargoRelease.rows).toEqual([]);
    expect(jobs).toEqual([]);
    for (const id of ids) {
      expect(f.crate(id).shipId).toBe(STATION);
      expect(f.stored(id)).toMatchObject({ place: "store", bayId: "C1" });
      const [x0, y0, x1, y1] = bay.store.rect,
        { x, y } = f.crate(id);
      expect(x >= x0 && y >= y0 && x < x1 && y < y1).toBe(true);
    }
    expect(ownStationCargo(f.ctx()).map(({ place }) => place)).toEqual([
      "store",
      "store",
      "store",
      "store",
    ]);
    expect(ownStationCargo(f.ctx(other))).toEqual([]);
  });

  it("loads them again by the same way, and they can be opened aboard", () => {
    const ids = f.crates(2);
    f.release(ids);
    f.run(120);
    f.release(ids, true);
    f.run(200);
    expect(f.db.stationCrate.rows).toEqual([]);
    expect(f.db.stationCargoRelease.rows).toEqual([]);
    for (const id of ids) {
      expect(f.crate(id).shipId).toBe("ship");
      expect(f.db.inventoryContainerScope.containerId.find(id).lifecycle).toBe(
        "active",
      );
      const owned = f.db.character.id.find("owner");
      expect(resolveContainerAccess(f.ctx(), owned, id, 0n).shipId).toBe(
        "ship",
      );
    }
  });

  it("listens to the ship's owner only, and only while the bay holds the ship", () => {
    const [id] = f.crates(1);
    f.person("guest", other, "ship");
    expect(() => f.release([id!], false, other)).toThrow(/owner/);
    f.release([id!]);
    expect(() => f.withdraw([id!], other)).toThrow(/Not your crate/);
    f.withdraw([id!]);
    f.db.stationBerthClaim.rows[0].phase = "departing";
    expect(() => f.release([id!])).toThrow(/not held/);
    expect(() => f.release(["nothing"])).toThrow();
  });

  it("takes a crate back into the hold when the owner withdraws it in the air", () => {
    const [id] = f.crates(1),
      before = { ...f.crate(id!) };
    f.release([id!]);
    f.run(4);
    expect(f.job(id!).heading).toBe(1);
    f.withdraw([id!]);
    f.run(0.1);
    expect(f.job(id!).heading).toBe(-1);
    f.run(20);
    expect(f.job(id!)).toBeUndefined();
    expect(f.crate(id!)).toEqual(before);
    expect(f.stored(id!)).toBeUndefined();
  });

  it("lands a withdrawn crate when the ship is gone", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(4);
    f.withdraw([id!]);
    f.run(1);
    f.db.stationBerthClaim.shipId.delete("ship");
    f.run(40, () => f.stored(id!));
    expect(f.crate(id!).shipId).toBe(STATION);
    expect(f.stored(id!).place).toBe("landing");
    expect(f.stored(id!).owner).toEqual(owner);
  });

  it("lands every crate in the air when the ship vanishes, and keeps the others aboard", () => {
    const ids = f.crates(4);
    f.release(ids);
    f.run(5);
    const flying = f.db.stationBeamJob.rows.map((j: any) => j.containerId);
    expect(flying).toHaveLength(2);
    f.db.shipWorldMotion.shipId.delete("ship");
    f.db.stationBerthClaim.shipId.delete("ship");
    f.run(60);
    for (const id of ids)
      expect(f.crate(id).shipId).toBe(flying.includes(id) ? STATION : "ship");
    expect(f.db.stationCargoRelease.rows).toEqual([]);
  });

  it("gives a crate to one of two who want it at once", () => {
    const [id, second] = f.crates(2);
    // Two releases of the same crate are one.
    f.release([id!]);
    f.release([id!]);
    expect(f.db.stationCargoRelease.rows).toHaveLength(1);
    f.run(3);
    expect(f.job(id!)).toBeDefined();
    const [a] = [f.db.character.id.find("owner")];
    expect(() =>
      moveCargoContainer(f.ctx(), {
        containerId: id!,
        deckId: DECK,
        x: 12,
        y: 5,
        quarterTurns: 0,
        expectedRevision: 1n,
        operationId: f.op(),
      }),
    ).toThrow(/beam holds/);
    f.db.constructionPilotSeat.characterId.delete("owner");
    expect(() =>
      engageTractorBeam(f.ctx(), {
        targetKind: "cargo_crate",
        targetId: id!,
        operationId: f.op(),
      } as any),
    ).toThrow();
    // The other way round: a person's beam was first.
    f.db.tractorBeamLink.insert({
      characterId: a.id,
      active: true,
      targetKind: "cargo_crate",
      targetId: second,
    });
    expect(() => f.release([second!])).toThrow(/holds this crate/);
    f.db.tractorBeamLink.characterId.delete(a.id);
    f.release([second!]);
    f.db.tractorBeamLink.insert({
      characterId: a.id,
      active: true,
      targetKind: "cargo_crate",
      targetId: second,
    });
    f.run(10);
    expect(f.job(second!)).toBeUndefined();
    expect(f.note(second!)).toBe("in-use");
  });

  it("hangs still without power and goes on when it is back", () => {
    const [id, next] = f.crates(2);
    f.release([id!, next!]);
    f.run(2);
    power.off.add("beam");
    f.run(1);
    const { atSeconds, heading } = f.job(id!);
    expect(heading).toBe(0);
    f.run(60);
    expect(f.job(id!).atSeconds).toBe(atSeconds);
    expect(f.note(next!)).toBe("power");
    power.off.clear();
    f.run(100);
    expect(f.crate(id!).shipId).toBe(STATION);
    expect(f.crate(next!).shipId).toBe(STATION);
  });

  it("takes a stack of crates down from the top", () => {
    const [spot] = f.crates(1),
      { x, y } = f.crate(spot!);
    f.db.shipCargoContainer.id.delete(spot);
    f.db.inventoryItem.id.delete(`item-${spot}`);
    const [low, high] = [0, 1].map(() => {
      placeCargoContainer(f.ctx(), {
        shipId: "ship",
        deckId: DECK,
        sizeClass: "cargo-crate-small",
        x,
        y,
        quarterTurns: 0,
        label: "",
        expectedRevision: f.db.ship.id.find("ship").revision,
        operationId: f.op(),
      });
      return f.db.shipCargoContainer.rows.at(-1);
    });
    expect([low.baseZM, high.baseZM]).toEqual([0, 1]);
    f.release([low.id, high.id]);
    f.run(1);
    // The crate below is not in the way of the one that stands on it.
    expect(f.note(high.id)).toBe("");
    expect(f.job(high.id)).toBeDefined();
    expect(f.job(low.id)).toBeUndefined();
    f.run(100);
    expect(f.crate(high.id).shipId).toBe(STATION);
    expect(f.crate(low.id).shipId).toBe(STATION);
  });

  it("lets a person take a stack apart and put it together with the hand beam", () => {
    const { db } = f;
    db.constructionPilotSeat.characterId.delete("owner");
    const spots = f.crates(2).map((id) => {
      const { x, y } = f.crate(id);
      db.shipCargoContainer.id.delete(id);
      db.inventoryItem.id.delete(`item-${id}`);
      return { x, y };
    });
    const [low, high] = [0, 1].map(() => {
      placeCargoContainer(f.ctx(), {
        shipId: "ship",
        deckId: DECK,
        sizeClass: "cargo-crate-small",
        ...spots[0]!,
        quarterTurns: 0,
        label: "",
        expectedRevision: db.ship.id.find("ship").revision,
        operationId: f.op(),
      });
      return db.shipCargoContainer.rows.at(-1).id;
    });
    const at = db.inventoryContainer.id.find(low);
    db.character.id.update({
      ...db.character.id.find("owner"),
      localX: at.localX + 1.5,
      localY: at.localY,
    });
    const engage = (targetId: string) =>
      engageTractorBeam(f.ctx(), {
        targetKind: "cargo_crate",
        targetId,
        expectedRevision: 0n,
        operationId: f.op(),
      });
    const put = (containerId: string, { x, y }: { x: number; y: number }) =>
      snapTractorCargoToGrid(f.ctx(), {
        containerId,
        gridX: x,
        gridY: y,
        quarterTurns: 0,
        expectedRevision: f.crate(containerId).revision,
        operationId: f.op(),
      });
    expect(() => engage(low)).toThrow(/on top of this container/);
    engage(high);
    // It holds while the crate below is still right under it.
    f.run(1, () => void stepTractorBeams(f.ctx()));
    expect(db.tractorBeamLink.characterId.find("owner")).toBeDefined();
    put(high, spots[1]!);
    expect(f.crate(high)).toMatchObject({ ...spots[1]!, baseZM: 0 });
    // Now the other one is free, and stands on it afterwards.
    engage(low);
    put(low, spots[1]!);
    expect(f.crate(low)).toMatchObject({ ...spots[1]!, baseZM: 1 });
  });

  it("waits behind a shut door", () => {
    const [id] = f.crates(1);
    f.setDoor(false);
    f.release([id!]);
    f.run(3);
    expect(f.job(id!)).toBeUndefined();
    expect(f.note(id!)).toBe("door");
    f.setDoor(true);
    f.run(0.6);
    expect(f.job(id!)).toBeDefined();
    expect(f.note(id!)).toBe("");
    f.setDoor(false);
    f.run(10);
    expect(f.job(id!).heading).toBe(0);
    f.setDoor(true);
    f.run(60);
    expect(f.crate(id!).shipId).toBe(STATION);
  });

  it("leaves crates aboard while the landing zone is full", () => {
    // No lifts, so nothing is cleared.
    power.off.add("lift");
    const ids = f.crates(3);
    let n = 0;
    for (let x = bay.landing[0]; x < bay.landing[2]; x += 2)
      for (let y = bay.landing[1]; y < bay.landing[3]; y += 2)
        f.db.shipCargoContainer.insert({
          ...f.crate(ids[0]!),
          id: `other-${n++}`,
          shipId: STATION,
          deckId: `${STATION}#2`,
          x,
          y,
        });
    // The deck id is the station's own; read it from a crate that landed.
    f.release([ids[0]!]);
    f.run(60);
    const { deckId } = f.crate(ids[0]!);
    for (const row of f.db.shipCargoContainer.rows)
      if (row.id.startsWith("other-")) row.deckId = deckId;
    const full = {
      stationId: STATION,
      bayId: bay.id,
      shipId: "ship",
      containerIds: [ids[1]!],
      load: false,
      speed: 1,
    };
    const preview = previewDockCrane(f.ctx(), full);
    expect(JSON.parse(preview)[0].reason).toMatch(/grid is full/);
    expect(() =>
      orderDockCrane(f.ctx(), { ...full, preview, operationId: f.op() }),
    ).toThrow(/metre clear/);
    f.release([ids[1]!]);
    f.run(10);
    expect(f.job(ids[1]!)).toBeUndefined();
    expect(f.note(ids[1]!)).toBe("full");
    expect(f.crate(ids[1]!).shipId).toBe("ship");
    for (const row of [...f.db.shipCargoContainer.rows])
      if (row.id.startsWith("other-"))
        f.db.shipCargoContainer.id.delete(row.id);
    f.run(60);
    expect(f.crate(ids[1]!).shipId).toBe(STATION);
  });

  it("returns a crate to the landing zone when its place in the hold was taken", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(60);
    f.release([id!], true);
    f.run(60, () => f.job(id!));
    f.run(3);
    const { deckX, deckY } = f.job(id!);
    // Something else stands there now, by whatever way.
    f.db.shipCargoContainer.insert({
      ...f.crate(id!),
      id: "intruder",
      shipId: "ship",
      deckId: DECK,
      x: deckX,
      y: deckY,
    });
    f.run(25);
    expect(f.crate(id!).shipId).toBe(STATION);
    expect(f.note(id!)).toBeUndefined();
    f.run(60);
    expect(f.crate(id!).shipId).toBe(STATION);
    expect(f.job(id!)).toBeUndefined();
  });

  it("keeps the ship while a crate flies, but not when the station fails", () => {
    const [id, second] = f.crates(2);
    f.release([id!, second!]);
    f.run(8, () => f.job(second!));
    f.run(0.5);
    expect(() => f.leave()).toThrow(/in the beams/);
    power.off.add("beam");
    f.run(0.1);
    f.leave();
    // The first hangs outside and lands later; the second had not left the hold.
    expect(f.job(second!)).toBeUndefined();
    expect(f.crate(second!).shipId).toBe("ship");
    expect(f.job(id!)).toBeDefined();
    f.db.stationBerthClaim.shipId.delete("ship");
    power.off.clear();
    f.run(60);
    expect(f.crate(id!).shipId).toBe(STATION);
    expect(f.crate(second!).shipId).toBe("ship");
  });

  it("does not come down on people", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(1);
    const { slotX, slotY } = f.job(id!);
    f.person("walker", other, STATION);
    Object.assign(f.db.character.id.find("walker"), {
      localX: slotX + 1,
      localY: slotY + 1,
    });
    f.db.stationVisit.insert({
      characterId: "walker",
      stationId: STATION,
      deck: 2,
      z: 0,
    });
    f.run(60);
    expect(f.job(id!).heading).toBe(0);
    f.db.character.id.find("walker").localX = slotX - 5;
    f.run(5);
    expect(f.crate(id!).shipId).toBe(STATION);
  });

  it("stays where it is when the station goes away", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(5);
    f.db.stationPlanHost.stationId.delete(STATION);
    f.run(1);
    expect(f.job(id!)).toBeUndefined();
    expect(f.crate(id!).shipId).toBe("ship");
  });

  it("tells others only about crates in the open bay", () => {
    const ids = f.crates(2);
    f.release([ids[0]!]);
    f.run(3);
    const [row] = visibleStationCargo(f.ctx());
    expect(row).toMatchObject({ containerId: ids[0], place: "beam" });
    expect(row).not.toHaveProperty("label");
    f.run(40, () => f.stored(ids[0]!));
    expect(storedAtStation(f.ctx(), STATION)).toEqual([]);
    expect(visibleStationCargo(f.ctx())[0]).toMatchObject({
      place: "landing",
    });
    f.run(60);
    expect(f.stored(ids[0]!).place).toBe("store");
    expect(storedAtStation(f.ctx(), STATION).map((c) => c.id)).toEqual([
      ids[0],
    ]);
    expect(storedAtStation(f.ctx(other), STATION)).toEqual([]);
    expect(visibleStationCargo(f.ctx())).toEqual([]);
    f.release([ids[1]!]);
    f.run(3);
    f.db.shipWorldMotion.rows[0].x += SPATIAL_CELL_WIDTH_METERS * 3;
    expect(visibleStationCargo(f.ctx())).toEqual([]);
  });

  it("moves the cargo lift cabin and doors with the crate, and draws it in the cabin (#588)", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(40, () => f.stored(id!));
    expect(f.stored(id!).place).toBe("landing");
    const phases = new Set<string>();
    let seenInCabin = false;
    f.run(40, () => {
      const lift = f.db.stationLiftState.id.find(`${STATION}/${bay.lifts[0]}`);
      if (lift) phases.add(lift.phase);
      const shown = visibleStationCargo(f.ctx()).find(
        (r) => r.containerId === id && r.place === "lift",
      );
      if (shown && shown.heading === 1) {
        seenInCabin = true;
        expect(shown.emitterId).toBe(bay.lifts[0]);
        expect(shown.doorX).toBe(2);
        expect(shown.doorY).toBe(1);
      }
      return f.stored(id!)?.place === "store";
    });
    expect(f.stored(id!).place).toBe("store");
    expect(phases.has("opening")).toBe(true);
    expect(phases.has("open")).toBe(true);
    expect(phases.has("closing")).toBe(true);
    expect(phases.has("moving")).toBe(true);
    expect(seenInCabin).toBe(true);
    // Loading back up moves the cabin up from deck 1 to deck 2.
    f.release([id!], true);
    let rodeUp = false;
    f.run(40, () => {
      const shown = visibleStationCargo(f.ctx()).find(
        (r) => r.containerId === id && r.place === "lift",
      );
      if (
        shown &&
        shown.doorX === 1 &&
        shown.doorY === 2 &&
        shown.heading === 1
      )
        rodeUp = true;
      return f.stored(id!)?.place === "landing";
    });
    expect(rodeUp).toBe(true);
  });

  it("pauses a cargo lift ride without power and resumes when power returns (#588)", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(40, () => f.stored(id!));
    // Wait until the crate boards the cabin and starts riding down.
    f.run(20, () => f.stored(id!)?.place === "lift");
    expect(f.stored(id!).place).toBe("lift");
    power.off.add("lift");
    f.run(30);
    // Without power the cabin stops at deck 2 (before reaching deck 1) and the crate stays in one row.
    expect(
      f.db.shipCargoContainer.rows.filter((r: any) => r.id === id),
    ).toHaveLength(1);
    power.off.clear();
    f.run(60, () => f.stored(id!)?.place === "store");
    expect(f.stored(id!).place).toBe("store");
    expect(
      f.db.shipCargoContainer.rows.filter((r: any) => r.id === id),
    ).toHaveLength(1);
  });

  it("still delivers the crate when a person stands in the cargo lift cabin (#588)", () => {
    const [id] = f.crates(1);
    f.release([id!]);
    f.run(40, () => f.stored(id!));
    // Place a person standing inside cargo-lift-1 (rect [56, 134, 62, 138]) on deck 2.
    f.person("rider", other, STATION);
    Object.assign(f.db.character.id.find("rider"), {
      localX: 59,
      localY: 136,
    });
    f.db.stationVisit.insert({
      characterId: "rider",
      stationId: STATION,
      deck: 2,
      z: 0,
      linkId: "cargo-lift-1",
      revision: 1n,
    });
    f.run(60, () => f.stored(id!)?.place === "store");
    expect(f.stored(id!).place).toBe("store");
    expect(f.db.stationVisit.characterId.find("rider").deck).toBe(1);
  });
});
