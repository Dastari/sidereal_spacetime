import { describe, expect, it, vi } from "vitest";
import type { DbConnection } from "./generated";
import { bindSharedWorld } from "./bind-shared-world";
import { shipSight } from "./ship-sight";
import { createSharedWorldPresentation } from "./shared-world-presentation";
import { createConnectionResources } from "./connection-resources";
import type { AcceptedEvaObserver } from "./world-subscriptions";
import type { SharedAdmission, SharedShipMotion } from "./shared-world-store";

const admission: SharedAdmission = {
  characterId: "8c01c482-bcf8-46c4-bad6-92c746b9b1ed",
  shipId: "fb1ddc75-9ffa-4807-80ad-38f59b0a4a11",
  systemId: "ad7bf00a-caa0-50ee-b307-332afaac71a1",
  revision: 1n,
};
const motion = (x = 0, serverTick = 1n): SharedShipMotion => ({
  shipId: admission.shipId,
  systemId: admission.systemId,
  x,
  y: 0,
  vx: 0,
  vy: 0,
  omega: 0,
  heading: 0,
  cellX: BigInt(Math.floor(x / 400)),
  cellY: 0n,
  serverTick,
});
function table<R extends object>(key: keyof R, seed: R[] = []) {
  const rows = new Map(seed.map((row) => [row[key], row]));
  const inserts = new Set<(ctx: unknown, row: R) => void>();
  const updates = new Set<(ctx: unknown, old: R, row: R) => void>();
  const deletes = new Set<(ctx: unknown, row: R) => void>();
  return {
    iter: () => rows.values(),
    count: () => BigInt(rows.size),
    [key]: { find: (id: unknown) => rows.get(id as R[keyof R]) },
    inserts,
    updates,
    deletes,
    onInsert: (fn: (ctx: unknown, row: R) => void) => inserts.add(fn),
    onUpdate: (fn: (ctx: unknown, old: R, row: R) => void) => updates.add(fn),
    onDelete: (fn: (ctx: unknown, row: R) => void) => deletes.add(fn),
    removeOnInsert: (fn: (ctx: unknown, row: R) => void) => inserts.delete(fn),
    removeOnUpdate: (fn: (ctx: unknown, old: R, row: R) => void) =>
      updates.delete(fn),
    removeOnDelete: (fn: (ctx: unknown, row: R) => void) => deletes.delete(fn),
    put(row: R) {
      const old = rows.get(row[key]);
      rows.set(row[key], row);
      if (old) for (const fn of [...updates]) fn({}, old, row);
      else for (const fn of [...inserts]) fn({}, row);
    },
    drop(row: R) {
      rows.delete(row[key]);
      for (const fn of [...deletes]) fn({}, row);
    },
  };
}
/** The other tables that ship-sight.ts joins; without a pass they stay empty. */
const sightTables = () => ({
  nearShipExhaust: table<{ shipId: string }>("shipId"),
  areaShipMotion: table<SharedShipMotion>("shipId"),
  areaShipExhaust: table<{ shipId: string }>("shipId"),
  ...Object.fromEntries(
    ["near", "area"].flatMap((side) =>
      [
        ...["Missiles", "OrdnanceImpacts", "ShipShots"],
        ...["ShieldImpacts", "ShipWounds"],
      ].map((list) => [side + list, table<{ shipId: string }>("shipId")]),
    ),
  ),
  ownShipOrdnance: table<{ shipId: string }>("shipId"),
  ownAreaPasses: table<{ pass: string; area: string; since: bigint }>("pass"),
});
const ofSight = (sql: string[]) =>
  sql.some((q) => q.includes("own_area_passes"));
const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
function fixture(seeded = false, aggregateUnsubscribeDeletes = false) {
  const db = {
    ownEvaBody: table<AcceptedEvaObserver>("characterId"),
    ownWorldAdmission: table<SharedAdmission>(
      "characterId",
      seeded ? [admission] : [],
    ),
    ...sightTables(),
    nearShipMotion: table<SharedShipMotion>("shipId", seeded ? [motion()] : []),
    visibleShipDescriptions: table("shipId", [
      {
        shipId: admission.shipId,
        displayName: "Wayfarer",
        publishedExteriorAssetId: "ship.wayfarer",
        appearanceRevision: 1n,
      },
    ]),
    visibleBodyMotion: table<SharedShipMotion & { bodyId: string }>("bodyId"),
    visibleBodyDescriptions: table("bodyId", [
      {
        bodyId: "body",
        kind: "planet",
        appearance: "ice",
        seed: 1,
        radius: 10,
        height: 0,
      },
    ]),
  };
  let sight = vi.fn();
  const queries: {
    sql: string[];
    unsubscribe: ReturnType<typeof vi.fn>;
    fail(): void;
  }[] = [];
  const connection = {
    db,
    subscriptionBuilder() {
      let applied: (() => void) | undefined;
      let error: ((ctx: { event: Error }) => void) | undefined;
      const builder = {
        onApplied(fn: () => void) {
          applied = fn;
          return builder;
        },
        onError(fn: typeof error) {
          error = fn;
          return builder;
        },
        subscribe(sql: string[]) {
          let ended = false;
          const unsubscribe = vi.fn((cb?: () => void) => {
            ended = true;
            if (
              aggregateUnsubscribeDeletes &&
              sql.some((q) => q.includes("own_world_admission"))
            ) {
              queueMicrotask(() => {
                for (const row of [...db.ownWorldAdmission.iter()])
                  db.ownWorldAdmission.drop(row);
                cb?.();
              });
            } else cb?.();
          });
          if (ofSight(sql)) sight = unsubscribe;
          else
            queries.push({
              sql,
              unsubscribe,
              fail: () => error?.({ event: new Error("scope failed") }),
            });
          applied?.();
          return {
            isActive: () => !ended,
            isEnded: () => ended,
            unsubscribe,
            unsubscribeThen: unsubscribe,
          };
        },
      };
      return builder;
    },
  } as unknown as DbConnection;
  const resources = createConnectionResources();
  const onError = vi.fn();
  shipSight(connection);
  /** Who listens to the joined table. */
  const joined = connection.db.visibleShipMotion,
    inserts = new Set<(ctx: unknown, row: SharedShipMotion) => void>(),
    { onInsert, removeOnInsert } = joined;
  joined.onInsert = (fn) => {
    inserts.add(fn as never);
    onInsert(fn);
  };
  joined.removeOnInsert = (fn) => {
    inserts.delete(fn as never);
    removeOnInsert(fn);
  };
  const binding = bindSharedWorld({ connection, resources, onError });
  return {
    ...{ db, queries, resources, onError, inserts },
    sightEnded: () => sight.mock.calls.length === 1,
    ...binding,
  };
}
describe("shared world SDK aggregate binding", () => {
  it("signals applied empty baseline readiness and revokes it on disposal", async () => {
    const f = fixture();
    const changed = vi.fn();
    f.readiness.subscribe(changed);
    expect(f.readiness.getSnapshot()).toBe(false);
    await flush();
    expect(f.readiness.getSnapshot()).toBe(true);
    expect(f.store.getSnapshot().admission).toEqual([]);
    expect(changed).toHaveBeenCalledOnce();
    f.dispose();
    expect(f.readiness.getSnapshot()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
  });
  it("hydrates an existing cache and opens cells only from accepted own motion", async () => {
    const f = fixture(true);
    await flush();
    expect(f.store.getSnapshot().admission).toEqual([admission]);
    expect(f.store.getSnapshot().shipMotion).toEqual([motion()]);
    expect(f.store.getSnapshot().bodyDescription).toHaveLength(1);
    expect(f.queries.map((q) => q.sql.length)).toEqual([4, 2, 9]);
    const unrelated = vi.fn();
    f.store.subscribeTable("admission", unrelated);
    f.db.nearShipMotion.put({ ...motion(800, 2n), shipId: "remote" });
    await flush();
    expect(f.queries).toHaveLength(3);
    expect(unrelated).not.toHaveBeenCalled();
    f.db.nearShipMotion.put(motion(401, 3n));
    await flush();
    expect(f.queries).toHaveLength(4);
    expect(f.queries[2].unsubscribe).toHaveBeenCalledOnce();
    f.db.nearShipMotion.put(motion(2000, 2n));
    await flush();
    expect(f.queries).toHaveLength(4);
    expect(
      f.store
        .getSnapshot()
        .shipMotion.find((r) => r.shipId === admission.shipId)?.x,
    ).toBe(401);
  });
  it("waits for admission, accepts updates and aggregate deletes", async () => {
    const f = fixture();
    f.db.nearShipMotion.put(motion());
    await flush();
    expect(f.queries).toHaveLength(1);
    f.db.ownWorldAdmission.put(admission);
    await flush();
    expect(f.queries).toHaveLength(3);
    const remote = { ...motion(), shipId: "remote" };
    f.db.nearShipMotion.put(remote);
    f.db.nearShipMotion.drop(remote);
    await flush();
    expect(f.store.getSnapshot().shipMotion).toEqual([motion()]);
    f.db.ownWorldAdmission.drop(admission);
    await flush();
    expect(f.store.getSnapshot().shipMotion).toEqual([]);
    expect(f.subscriptions.getState().handles).toBe(1);
  });
  it("keeps the ship in every picture on reboarding, including while renewing admission", async () => {
    const f = fixture(true);
    const presentation = createSharedWorldPresentation();
    presentation.select(f.store);
    await flush();
    const epoch = presentation.store.getEpoch();
    const seen: string[][] = [];
    presentation.store.subscribe(() =>
      seen.push(
        presentation.store.getSnapshot().shipMotion.map((r) => r.shipId),
      ),
    );
    f.db.ownWorldAdmission.put({ ...admission, revision: 2n });
    await flush();
    expect(seen).toEqual([[admission.shipId]]);
    expect(presentation.store.getEpoch()).toBe(epoch);
    expect(presentation.store.getSnapshot().admission[0].revision).toBe(2n);
    expect(f.subscriptions.acceptObserver(admission)).toBe(false);
    expect(f.queries).toHaveLength(3);
    for (const q of f.queries) expect(q.unsubscribe).not.toHaveBeenCalled();
    presentation.dispose();
    f.dispose();
  });
  it("rebinds and hydrates on ship replacement without replaying old epoch callbacks", async () => {
    const f = fixture(true);
    await flush();
    const oldInsert = [...f.inserts][0];
    const epoch = f.store.getEpoch();
    f.db.ownWorldAdmission.put({
      ...admission,
      shipId: "57eec72d-c53f-4df1-893a-adb83c25ba83",
      revision: 2n,
    });
    await flush();
    expect(f.store.getEpoch()).toBeGreaterThan(epoch);
    expect(f.store.getSnapshot().admission[0].revision).toBe(2n);
    expect(f.store.getSnapshot().shipDescription).toHaveLength(1);
    expect(f.store.getSnapshot().bodyDescription).toHaveLength(1);
    expect(f.inserts.size).toBe(1);
    oldInsert({}, { ...motion(1200, 99n), shipId: "late" });
    expect(
      f.store.getSnapshot().shipMotion.some((r) => r.shipId === "late"),
    ).toBe(false);
  });
  it("keeps the baseline across a ship handover and lets a character back in after the server took it out", async () => {
    const f = fixture(true, true);
    await flush();
    const firstBaseline = f.queries[0],
      oldEpoch = f.store.getEpoch();
    const next = {
      ...admission,
      shipId: "57eec72d-c53f-4df1-893a-adb83c25ba83",
      revision: 2n,
    };
    f.db.nearShipMotion.put({ ...motion(), shipId: next.shipId });
    f.db.ownWorldAdmission.put(next);
    await flush();
    expect(f.subscriptions.getState().running).toBe(true);
    expect(f.store.getEpoch()).toBeGreaterThan(oldEpoch);
    expect(f.store.getSnapshot().admission).toEqual([next]);
    expect(firstBaseline.unsubscribe).not.toHaveBeenCalled();
    expect(
      f.queries.filter((q) =>
        q.sql.some((sql) => sql.includes("own_world_admission")),
      ),
    ).toHaveLength(1);
    expect(f.readiness.getSnapshot()).toBe(true);
    expect(f.queries[1].unsubscribe).toHaveBeenCalledOnce();
    f.db.ownWorldAdmission.drop(next);
    await flush();
    expect(f.store.getSnapshot().admission).toEqual([]);
    expect(f.subscriptions.getState().handles).toBe(1);
    // A reconnect that raced the old socket: the server lets the character in
    // again on this same socket, and the world must come back with it.
    expect(f.readiness.getSnapshot()).toBe(true);
    expect(firstBaseline.unsubscribe).not.toHaveBeenCalled();
    f.db.ownWorldAdmission.put(next);
    await flush();
    expect(f.store.getSnapshot().admission).toEqual([next]);
    expect(
      f.store.getSnapshot().shipMotion.some((r) => r.shipId === next.shipId),
    ).toBe(true);
    expect(f.subscriptions.getState().handles).toBe(3);
  });
  it("isolates overlapping sockets and removes every SDK listener on disposal", async () => {
    const old = fixture(true),
      next = fixture(true);
    await flush();
    const late = [...old.inserts][0];
    old.resources.dispose();
    old.dispose();
    late({}, motion(999, 99n));
    expect(old.store.getSnapshot().shipMotion).toEqual([]);
    expect(next.store.getSnapshot().shipMotion).toEqual([motion()]);
    for (const cache of Object.values(old.db)) {
      expect(cache.inserts.size + cache.updates.size + cache.deletes.size).toBe(
        0,
      );
    }
    expect(old.inserts.size).toBe(0);
    expect(old.sightEnded()).toBe(true);
    expect(
      old.queries.every((q) => q.unsubscribe.mock.calls.length === 1),
    ).toBe(true);
  });
  it("does not rehydrate revoked rows after a subscription failure", async () => {
    const f = fixture(true);
    await flush();
    f.queries[0].fail();
    await flush();
    expect(f.onError).toHaveBeenCalledWith("scope failed");
    expect(f.store.getSnapshot().admission).toEqual([]);
    expect(f.store.getSnapshot().shipMotion).toEqual([]);
  });
});

const eva = (
  x = 1600,
  serverTick = 2n,
  revision = 1n,
): AcceptedEvaObserver => ({
  characterId: admission.characterId,
  systemId: admission.systemId,
  x,
  y: -401,
  serverTick,
  revision,
});
it("follows accepted EVA world cells, retains home motion and returns on authoritative deletion", async () => {
  const f = fixture(true);
  await flush();
  f.db.ownEvaBody.put(eva());
  await flush();
  expect(f.queries.at(-1)!.sql[0]).toContain("cell_x = 3 AND cell_y = -3");
  f.db.nearShipMotion.put(motion(-800, 50n));
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/4/-2`,
  );
  expect(f.store.getSnapshot().shipMotion[0].x).toBe(-800);
  f.db.ownEvaBody.put(eva(2000, 3n, 2n));
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/5/-2`,
  );
  f.db.ownEvaBody.put(eva(8000, 2n, 1n));
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/5/-2`,
  );
  f.db.ownEvaBody.drop(eva());
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/-2/0`,
  );
  f.db.ownEvaBody.put(eva(-401, 51n, 1n));
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/-2/-2`,
  );
  f.dispose();
});
it("hydrates EVA received before admission and ignores old-epoch EVA callbacks after replacement", async () => {
  const f = fixture();
  f.db.ownEvaBody.put(eva());
  f.db.nearShipMotion.put(motion());
  f.db.ownWorldAdmission.put(admission);
  await flush();
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/4/-2`,
  );
  const old = [...f.db.ownEvaBody.updates][0];
  f.db.ownWorldAdmission.put({ ...admission, revision: 2n });
  await flush();
  old({}, eva(), eva(8000, 99n, 100n));
  expect(f.subscriptions.getState().desiredCell).toBe(
    `${admission.systemId}/4/-2`,
  );
  f.db.ownWorldAdmission.drop({ ...admission, revision: 2n });
  await flush();
  f.db.ownEvaBody.put(eva(8000, 99n, 100n));
  expect(f.subscriptions.getState().desiredCell).toBeUndefined();
  f.dispose();
});
it("coalesces a 50-ship live tick into a single store and presentation flush without remote observe storms", async () => {
  const f = fixture(true);
  const presentation = createSharedWorldPresentation();
  presentation.select(f.store);
  await flush();
  const acceptSpy = vi.spyOn(f.subscriptions, "acceptObserver");
  const srcFlushes = vi.fn();
  const presFlushes = vi.fn();
  f.store.subscribe(srcFlushes);
  presentation.store.subscribe(presFlushes);
  for (let i = 1; i <= 50; i++) {
    f.db.nearShipMotion.put({
      ...motion(i * 10, 2n),
      shipId: `remote-${i}`,
    });
  }
  await flush();
  expect(srcFlushes).toHaveBeenCalledTimes(1);
  expect(presFlushes).toHaveBeenCalledTimes(1);
  expect(acceptSpy).not.toHaveBeenCalled();
  expect(presentation.store.getSnapshot().shipMotion).toHaveLength(51);
  presentation.dispose();
  f.dispose();
});

describe("shared world disconnect and reconnect replay/reconciliation", () => {
  it("clears stale store state on disconnect, replays retained baseline without duplicates, and reconciles moved cells", async () => {
    const f = fixture(true);
    await flush();
    expect(f.readiness.getSnapshot()).toBe(true);
    expect(f.store.getSnapshot().shipMotion).toEqual([motion()]);
    expect(f.queries).toHaveLength(3); // baseline, own, cells

    // Keep references to the baseline applied trigger so we can simulate SDK replay.
    const replayApplied = vi.fn();
    const origSubscribe = f.queries[0];
    expect(origSubscribe.unsubscribe).not.toHaveBeenCalled();

    // Simulate transport drop with preserved baseline (dev/SDK-replay mode).
    f.onDisconnect(true);
    expect(f.readiness.getSnapshot()).toBe(false);
    expect(f.store.getSnapshot().admission).toEqual([]);
    expect(f.store.getSnapshot().shipMotion).toEqual([]);
    expect(f.subscriptions.getState().running).toBe(false);
    expect(f.subscriptions.getState().suspended).toBe(true);
    // Own and cells scopes were retired; baseline stayed retained for SDK replay.
    expect(f.queries[0].unsubscribe).not.toHaveBeenCalled();
    expect(f.queries[1].unsubscribe).toHaveBeenCalledOnce();
    expect(f.queries[2].unsubscribe).toHaveBeenCalledOnce();

    // Pre-replay updates while suspended must not repopulate the store.
    f.db.nearShipMotion.put(motion(850, 10n));
    await flush();
    expect(f.store.getSnapshot().shipMotion).toEqual([]);

    // Now test OIDC proof-gated disconnect (retires baseline too) and resume after proof.
    f.onDisconnect(false);
    expect(f.queries[0].unsubscribe).toHaveBeenCalledOnce();
    expect(f.subscriptions.getState().handles).toBe(0);

    // Server moved the ship to cell x=2 while offline.
    f.db.nearShipMotion.put(motion(850, 11n));
    f.resumeAfterReconnect();
    await flush();

    expect(f.readiness.getSnapshot()).toBe(true);
    expect(f.subscriptions.getState().running).toBe(true);
    expect(f.store.getSnapshot().admission).toEqual([admission]);
    expect(f.store.getSnapshot().shipMotion[0]?.x).toBe(850);
    expect(f.subscriptions.getState().desiredCell).toBe(
      `${admission.systemId}/2/0`,
    );
    // Exactly one new baseline + one new own + one new cells scope opened.
    expect(f.queries).toHaveLength(6);
    void replayApplied;
    f.dispose();
  });

  it("reconciles SDK-replayed baseline without duplicating baseline queries and honors revoked admission", async () => {
    const db = {
      ownEvaBody: table<AcceptedEvaObserver>("characterId"),
      ownWorldAdmission: table<SharedAdmission>("characterId", [admission]),
      ...sightTables(),
      nearShipMotion: table<SharedShipMotion>("shipId", [motion()]),
      visibleShipDescriptions: table("shipId", [
        {
          shipId: admission.shipId,
          displayName: "Wayfarer",
          publishedExteriorAssetId: "ship.wayfarer",
          appearanceRevision: 1n,
        },
      ]),
      visibleBodyMotion: table<SharedShipMotion & { bodyId: string }>("bodyId"),
      visibleBodyDescriptions: table("bodyId", []),
    };
    const handles: {
      sql: string[];
      fireApplied(): void;
      unsubscribe: ReturnType<typeof vi.fn>;
    }[] = [];
    const connection = {
      isActive: true,
      db,
      subscriptionBuilder() {
        let applied: (() => void) | undefined;
        const builder = {
          onApplied(fn: () => void) {
            applied = fn;
            return builder;
          },
          onError() {
            return builder;
          },
          subscribe(sql: string[]) {
            let ended = false;
            const unsubscribe = vi.fn((cb?: () => void) => {
              ended = true;
              cb?.();
            });
            const entry = {
              sql,
              fireApplied: () => applied?.(),
              unsubscribe,
            };
            if (!ofSight(sql)) handles.push(entry);
            applied?.();
            return {
              isActive: () => !ended,
              isEnded: () => ended,
              unsubscribe,
              unsubscribeThen: unsubscribe,
            };
          },
        };
        return builder;
      },
    } as unknown as DbConnection;
    const resources = createConnectionResources();
    const binding = bindSharedWorld({ connection, resources });
    await flush();
    expect(handles).toHaveLength(3);
    expect(binding.readiness.getSnapshot()).toBe(true);

    // Disconnect (preserving baseline for SDK SubscribeBatch replay).
    (connection as { isActive: boolean }).isActive = false;
    binding.onDisconnect(true);
    expect(binding.readiness.getSnapshot()).toBe(false);
    expect(binding.store.getSnapshot().admission).toEqual([]);

    // Reconnect with unchanged admission row (SDK skipIdenticalUpdates emits no row event,
    // only baseline onApplied fires) and updated ship position.
    db.nearShipMotion.put(motion(1250, 20n));
    (connection as { isActive: boolean }).isActive = true;
    handles[0].fireApplied();
    await flush();

    // Baseline was replayed in place (not re-subscribed); own + cells reconciled to new cell.
    expect(
      handles.filter((h) =>
        h.sql.some((q) => q.includes("own_world_admission")),
      ),
    ).toHaveLength(1);
    expect(binding.readiness.getSnapshot()).toBe(true);
    expect(binding.store.getSnapshot().admission).toEqual([admission]);
    expect(binding.subscriptions.getState().desiredCell).toBe(
      `${admission.systemId}/3/0`,
    );

    // Second disconnect where server revoked admission while offline.
    (connection as { isActive: boolean }).isActive = false;
    binding.onDisconnect(true);
    db.ownWorldAdmission.drop(admission);
    (connection as { isActive: boolean }).isActive = true;
    handles[0].fireApplied();
    await flush();

    expect(binding.readiness.getSnapshot()).toBe(true);
    expect(binding.store.getSnapshot().admission).toEqual([]);
    expect(binding.subscriptions.getState().handles).toBe(1); // baseline only, no own/cells
    binding.dispose();
  });

  it("ignores a queued pre-disconnect baseline applied microtask so real reconnect replay still hydrates unchanged admission", async () => {
    const db = {
      ownEvaBody: table<AcceptedEvaObserver>("characterId"),
      ownWorldAdmission: table<SharedAdmission>("characterId", [admission]),
      ...sightTables(),
      nearShipMotion: table<SharedShipMotion>("shipId", [motion()]),
      visibleShipDescriptions: table("shipId", []),
      visibleBodyMotion: table<SharedShipMotion & { bodyId: string }>("bodyId"),
      visibleBodyDescriptions: table("bodyId", []),
    };
    const handles: {
      sql: string[];
      fireApplied(): void;
      unsubscribe: ReturnType<typeof vi.fn>;
    }[] = [];
    const connection = {
      isActive: true,
      db,
      subscriptionBuilder() {
        let applied: (() => void) | undefined;
        const builder = {
          onApplied(fn: () => void) {
            applied = fn;
            return builder;
          },
          onError() {
            return builder;
          },
          subscribe(sql: string[]) {
            let ended = false;
            const unsubscribe = vi.fn((cb?: () => void) => {
              ended = true;
              cb?.();
            });
            const entry = {
              sql,
              fireApplied: () => applied?.(),
              unsubscribe,
            };
            if (!ofSight(sql)) handles.push(entry);
            applied?.();
            return {
              isActive: () => !ended,
              isEnded: () => ended,
              unsubscribe,
              unsubscribeThen: unsubscribe,
            };
          },
        };
        return builder;
      },
    } as unknown as DbConnection;
    const resources = createConnectionResources();
    const binding = bindSharedWorld({ connection, resources });
    await flush();
    expect(binding.readiness.getSnapshot()).toBe(true);

    // Same-turn race: baseline applied fires (queuing its microtask), then the
    // socket immediately drops before microtasks drain.
    handles[0].fireApplied();
    (connection as { isActive: boolean }).isActive = false;
    binding.onDisconnect(true);
    await flush();

    // The stale pre-disconnect microtask must NOT clear suspended/running state.
    expect(binding.readiness.getSnapshot()).toBe(false);
    expect(binding.subscriptions.getState().suspended).toBe(true);
    expect(binding.subscriptions.getState().running).toBe(false);

    // When the real reconnect SubscribeBatchApplied arrives later with unchanged admission,
    // baseline replay must still see replayed=true, hydrate admission, and reopen own+cells.
    (connection as { isActive: boolean }).isActive = true;
    handles[0].fireApplied();
    await flush();

    expect(binding.readiness.getSnapshot()).toBe(true);
    expect(binding.subscriptions.getState().suspended).toBe(false);
    expect(binding.subscriptions.getState().running).toBe(true);
    expect(binding.store.getSnapshot().admission).toEqual([admission]);
    expect(binding.subscriptions.getState().handles).toBe(3);
    binding.dispose();
  });
});
