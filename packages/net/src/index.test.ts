import { describe, expect, it, vi } from "vitest";
import { createConnectionResources } from "./connection-resources";
import { GAME_VIEW_KEYS, gameViewKeys } from "./game-subscriptions";
import {
  bindGameTableRevisions,
  connect,
  EMPTY_DOMAIN_REVISIONS,
  GAME_TABLE_DOMAINS,
  getDomainRevisions,
  REVISION_DOMAINS,
  type GameViewKey,
  type RevisionDomain,
  type SubscribableTable,
} from "./index";

type TableKey =
  | GameViewKey
  | "ownWorldAdmission"
  | "visibleShipDescriptions"
  | (typeof JOINED)[number];
const JOINED = [
  "visibleShipExhaust",
  "visibleShipMountTraces",
  "visibleMissiles",
  "visibleOrdnanceImpacts",
  "visibleShieldImpacts",
  "visibleShipWounds",
] as const;

interface MockTable extends SubscribableTable {
  readonly inserts: Set<() => void>;
  readonly updates: Set<() => void>;
  readonly deletes: Set<() => void>;
  emitInsert(): void;
  emitUpdate(): void;
  emitDelete(): void;
}

function createMockTable(): MockTable {
  const inserts = new Set<() => void>();
  const updates = new Set<() => void>();
  const deletes = new Set<() => void>();
  return {
    inserts,
    updates,
    deletes,
    onInsert(fn) {
      inserts.add(fn);
    },
    onUpdate(fn) {
      updates.add(fn);
    },
    onDelete(fn) {
      deletes.add(fn);
    },
    removeOnInsert(fn) {
      inserts.delete(fn);
    },
    removeOnUpdate(fn) {
      updates.delete(fn);
    },
    removeOnDelete(fn) {
      deletes.delete(fn);
    },
    emitInsert() {
      for (const fn of [...inserts]) fn();
    },
    emitUpdate() {
      for (const fn of [...updates]) fn();
    },
    emitDelete() {
      for (const fn of [...deletes]) fn();
    },
  };
}

function createMockDb(): Record<TableKey, MockTable> {
  const db = {} as Record<TableKey, MockTable>;
  for (const key of gameViewKeys(true)) db[key] = createMockTable();
  db.ownWorldAdmission = createMockTable();
  db.visibleShipDescriptions = createMockTable();
  for (const key of JOINED) db[key] = createMockTable();
  return db;
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("domain subscription revisions", () => {
  it("maps and binds every subscribed game view and the joined exhaust", () => {
    for (const key of GAME_VIEW_KEYS) {
      expect(GAME_TABLE_DOMAINS[key]).toBeDefined();
    }
    expect(GAME_TABLE_DOMAINS.nearbyFieldAsteroids).toBe("asteroids");
    expect(GAME_TABLE_DOMAINS.ownInventoryItems).toBe("inventory");
    expect(GAME_TABLE_DOMAINS.ownGameShipAccess).toBe("admission");

    const db = createMockDb();
    const resources = createConnectionResources();
    bindGameTableRevisions({ db, resources, constructionReview: false });

    for (const key of gameViewKeys(false)) {
      expect(db[key].inserts.size).toBe(
        key === "ownSimulationStats" || key === "ownArrivalScenery" ? 0 : 1,
      );
    }
    for (const key of JOINED)
      for (const on of ["inserts", "updates", "deletes"] as const)
        expect(db[key][on].size, key).toBe(1);
    expect(db.ownConstructionGrants.inserts.size).toBe(0);
    expect(db.ownWorldAdmission.inserts.size).toBe(1);
    expect(db.visibleShipDescriptions.inserts.size).toBe(1);

    resources.dispose();
    for (const table of Object.values(db)) {
      expect(table.inserts.size).toBe(0);
      expect(table.updates.size).toBe(0);
      expect(table.deletes.size).toBe(0);
    }
  });

  it("immediately bumps revisions.exhaust and notifies on visibleShipExhaust insert/update/delete alone", async () => {
    const db = createMockDb();
    const resources = createConnectionResources();
    const onChange = vi.fn<(domains: ReadonlySet<RevisionDomain>) => void>();
    const exhaustListener = vi.fn();
    const inventoryListener = vi.fn();
    const handle = bindGameTableRevisions({ db, resources, onChange });
    handle.subscribe(["exhaust"], exhaustListener);
    handle.subscribe(["inventory"], inventoryListener);

    expect(handle.revisions()).toBe(EMPTY_DOMAIN_REVISIONS);
    expect(getDomainRevisions(null)).toBe(EMPTY_DOMAIN_REVISIONS);

    expect(GAME_VIEW_KEYS).toContain("ownSimulationStats");
    db.ownSimulationStats.emitInsert();
    db.ownSimulationStats.emitUpdate();
    db.ownSimulationStats.emitDelete();
    expect(GAME_VIEW_KEYS).toContain("ownArrivalScenery");
    db.ownArrivalScenery.emitInsert();
    db.ownArrivalScenery.emitUpdate();
    db.ownArrivalScenery.emitDelete();
    await flushMicrotasks();
    expect(handle.revisions()).toBe(EMPTY_DOMAIN_REVISIONS);
    expect(onChange).not.toHaveBeenCalled();

    db.visibleShipExhaust.emitInsert();
    const afterInsert = handle.revisions();
    expect(afterInsert.exhaust).toBe(1);
    expect(afterInsert.global).toBe(1);
    expect(afterInsert.inventory).toBe(0);
    expect(afterInsert.asteroids).toBe(0);
    expect(afterInsert.flight).toBe(0);
    // Repeated reads without mutation reuse the exact frozen snapshot object.
    expect(handle.revisions()).toBe(afterInsert);
    expect(handle.domainRevisions).toBe(afterInsert);

    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect([...onChange.mock.calls[0]![0]]).toEqual(["exhaust"]);
    expect(exhaustListener).toHaveBeenCalledTimes(1);
    expect(inventoryListener).not.toHaveBeenCalled();

    db.visibleShipExhaust.emitUpdate();
    expect(handle.revisions().exhaust).toBe(2);
    expect(handle.revisions().global).toBe(2);
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(exhaustListener).toHaveBeenCalledTimes(2);

    db.visibleShipExhaust.emitDelete();
    expect(handle.revisions().exhaust).toBe(3);
    expect(handle.revisions().global).toBe(3);
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(exhaustListener).toHaveBeenCalledTimes(3);
    expect(inventoryListener).not.toHaveBeenCalled();
  });

  it("isolates unrelated domains and coalesces same-turn non-admission mutations", async () => {
    const db = createMockDb();
    const resources = createConnectionResources();
    const onChange = vi.fn<(domains: ReadonlySet<RevisionDomain>) => void>();
    const exhaustOnly = vi.fn();
    const asteroidsOnly = vi.fn();
    const inventoryOrAsteroids = vi.fn();
    const handle = bindGameTableRevisions({ db, resources, onChange });
    handle.subscribe(["exhaust"], exhaustOnly);
    handle.subscribe(["asteroids"], asteroidsOnly);
    handle.subscribe(["inventory", "asteroids"], inventoryOrAsteroids);

    db.ownInventoryItems.emitInsert();
    db.ownInventoryItems.emitUpdate();
    db.ownInventoryContainers.emitUpdate();

    const rev = handle.revisions();
    expect(rev.inventory).toBe(3);
    expect(rev.global).toBe(3);
    expect(rev.exhaust).toBe(0);
    expect(rev.asteroids).toBe(0);
    expect(rev.flight).toBe(0);
    expect(rev.shipLogic).toBe(0);
    expect(rev.appearance).toBe(0);
    expect(rev.world).toBe(0);
    expect(rev.admission).toBe(0);
    expect(rev.combat).toBe(0);
    expect(rev.eva).toBe(0);

    // Coalesced into a single microtask notification for the turn.
    expect(onChange).not.toHaveBeenCalled();
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect([...onChange.mock.calls[0]![0]]).toEqual(["inventory"]);
    expect(exhaustOnly).not.toHaveBeenCalled();
    expect(asteroidsOnly).not.toHaveBeenCalled();
    expect(inventoryOrAsteroids).toHaveBeenCalledTimes(1);

    // Mixed turn updates coalesce into one notification with both changed domains.
    db.visibleShipExhaust.emitUpdate();
    db.nearbyFieldAsteroids.emitInsert();
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(new Set(onChange.mock.calls[1]![0])).toEqual(
      new Set(["exhaust", "asteroids"]),
    );
    expect(exhaustOnly).toHaveBeenCalledTimes(1);
    expect(asteroidsOnly).toHaveBeenCalledTimes(1);
    expect(inventoryOrAsteroids).toHaveBeenCalledTimes(2);
  });

  it("reports the exact changed table keys to onChange and clears them on markAll", async () => {
    const db = createMockDb();
    const resources = createConnectionResources();
    const onChange =
      vi.fn<
        (
          domains: ReadonlySet<RevisionDomain>,
          tables?: ReadonlySet<string>,
        ) => void
      >();
    const handle = bindGameTableRevisions({ db, resources, onChange });

    db.ownShips.emitUpdate();
    db.visibleShipExhaust.emitUpdate();
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(new Set(onChange.mock.calls[0]![1])).toEqual(
      new Set(["ownShips", "visibleShipExhaust"]),
    );

    handle.markAll();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![1]).toBeUndefined();
  });

  it("notifies admission revocations and grant changes immediately without microtask delay", async () => {
    const db = createMockDb();
    const resources = createConnectionResources();
    const onChange = vi.fn<(domains: ReadonlySet<RevisionDomain>) => void>();
    const admissionListener = vi.fn();
    const handle = bindGameTableRevisions({
      db,
      resources,
      constructionReview: true,
      onChange,
    });
    handle.subscribe(["admission"], admissionListener);

    // Queue a non-admission update first, then revoke admission in the same turn.
    db.visibleShipExhaust.emitUpdate();
    expect(onChange).not.toHaveBeenCalled();

    db.ownWorldAdmission.emitDelete();
    // Must fire synchronously BEFORE any microtask runs.
    expect(handle.revisions().admission).toBe(1);
    expect(handle.revisions().exhaust).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(admissionListener).toHaveBeenCalledTimes(1);
    expect(new Set(onChange.mock.calls[0]![0])).toEqual(
      new Set(["exhaust", "admission"]),
    );

    // Previously queued microtask must not double-fire.
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(1);

    // Other admission/grant tables also fire immediately synchronously.
    db.ownGameShipAccess.emitDelete();
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(handle.revisions().admission).toBe(2);

    db.ownIdentityLinks.emitDelete();
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(handle.revisions().admission).toBe(3);

    db.ownPassengerGrants.emitDelete();
    expect(onChange).toHaveBeenCalledTimes(4);
    expect(handle.revisions().admission).toBe(4);

    db.ownConstructionGrants.emitDelete();
    expect(onChange).toHaveBeenCalledTimes(5);
    expect(handle.revisions().admission).toBe(5);
  });

  it("runs catalog and item presentation installers before notifying and cancels work on dispose", async () => {
    const db = createMockDb();
    const resources = createConnectionResources();
    const events: string[] = [];
    const onChange = vi.fn(() => events.push("notify"));
    const onComponentSnapshotsChanged = vi.fn(() => events.push("snapshots"));
    const onItemPresentationChanged = vi.fn(() => events.push("presentation"));
    const handle = bindGameTableRevisions({
      db,
      resources,
      onChange,
      onComponentSnapshotsChanged,
      onItemPresentationChanged,
    });

    db.componentCatalogSnapshots.emitInsert();
    db.componentCatalogSnapshots.emitInsert();
    db.publishedItemDefinitions.emitUpdate();
    expect(handle.revisions().appearance).toBe(2);
    expect(handle.revisions().inventory).toBe(1);

    await flushMicrotasks();
    expect(onComponentSnapshotsChanged).toHaveBeenCalledTimes(1);
    expect(onItemPresentationChanged).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["snapshots", "presentation", "notify"]);

    // markAll bumps every domain synchronously.
    handle.markAll();
    const afterAll = handle.revisions();
    for (const domain of REVISION_DOMAINS) {
      expect(afterAll[domain]).toBeGreaterThanOrEqual(1);
    }
    expect(onChange).toHaveBeenCalledTimes(2);

    // Pending notifications are dropped when disposed.
    db.visibleShipExhaust.emitUpdate();
    resources.dispose();
    await flushMicrotasks();
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

it("reports a game connection that was ended, so that the session opens a new one", () => {
  vi.stubGlobal("window", { location: { href: "http://game.example.test/" } });
  vi.stubGlobal("location", { search: "" });
  vi.stubEnv("VITE_DATABASE", "world");
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal(
    "WebSocket",
    class {
      close() {}
    },
  );
  const onStatus = vi.fn();
  connect(vi.fn(), onStatus).disconnect();
  expect(onStatus.mock.calls).toEqual([["offline"]]);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
