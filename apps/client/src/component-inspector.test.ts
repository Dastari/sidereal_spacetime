import { test, expect, vi } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  componentDirectory,
  type ComponentReadings,
} from "./component-inspector";

const catalogRevision = defaultPrefabComponentCatalog().revision;
const doc = PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!;
const blank: ComponentReadings = {
  routes: [],
  exhaust: [],
  slots: [],
  devices: [],
  damage: [],
  logic: [],
  cargo: [],
};
const shipId = "mine";
const read = (data: Partial<ComponentReadings>) =>
  componentDirectory({ doc, catalogRevision }, shipId, { ...blank, ...data });
const reactor = doc.mounts.find((m) => m.component.startsWith("reactor."))!;
const mountId = "mount:" + reactor.id;
test("all prefab mounts and logic devices appear exactly once without inventing telemetry", () => {
  for (const prefab of PREFAB_SHIPS) {
    const rows = componentDirectory(
      { doc: prefab, catalogRevision },
      shipId,
      blank,
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(
      prefab.mounts.length + (prefab.logic?.devices.length ?? 0),
    );
    expect(rows.every((r) => r.status === "No live reading")).toBe(true);
  }
});
test("match power by ship, installation and definition revision, keep broken links on a vacated socket", () => {
  const def = shipComponentCatalogFor(catalogRevision).components.find(
    (d) => d.id === reactor.component,
  )!;
  const device = {
    shipId,
    mountId,
    definition: catalogRevision + "/" + def.id + "@" + def.revision,
    running: true,
    energyJ: 0,
  };
  const route = {
    shipId,
    fromNodeId: "junction:1",
    toNodeId: mountId,
    networkKind: "power",
    severed: true,
  };
  const lookup = (data: Partial<ComponentReadings>) =>
    read(data).find((r) => r.id === mountId)!;
  expect(lookup({ devices: [device] }).status).toContain("Generator running");
  expect(lookup({ devices: [{ ...device, definition: "old" }] }).status).toBe(
    "No live reading",
  );
  const empty = lookup({
    devices: [device],
    routes: [route, { ...route, shipId: "other" }],
    slots: [
      {
        shipId,
        mountId: reactor.id,
        componentDefinitionId: "",
        socketedItemId: "",
        frameKind: "interior",
      },
    ],
  });
  expect(empty.status).toBe("Unoccupied");
  expect(empty.ports).toEqual([]);
  expect(empty.links).toEqual(["Severed · power ↔ junction:1"]);
});
test("scope cargo and signal states to one instance even with repeated device IDs", () => {
  const door = doc.logic!.devices.find((d) => d.kind === "door")!;
  const signal = {
    shipId,
    deviceId: door.id,
    kind: door.kind,
    state: "locked",
  };
  const cargo = {
    shipId,
    label: "Hold",
    id: "1",
    gridWidth: 4,
    gridHeight: 5,
    maxMassKg: 10,
    deckId: "main",
  };
  const items = read({
    logic: [signal, { ...signal, shipId: "other", state: "open" }],
    cargo: [cargo, { ...cargo, shipId: "other", label: "Private" }],
  });
  const row = items.find((r) => r.id === "logic:" + door.id)!;
  expect(row.status).toBe("locked");
  expect(row.links).toContain("Drives · " + door.door);
  expect(items.filter((r) => r.group === "Cargo").map((r) => r.name)).toEqual([
    "Hold",
  ]);
});

test("group visible nozzle output by exact actuator source without cross-ship readings", () => {
  const jet = { shipId, sourceId: "mount-main-s", throttle: 0.25 };
  const row = read({
    exhaust: [
      jet,
      { ...jet, sourceId: "mount-main-s#reverser", throttle: 0.75 },
      { ...jet, shipId: "other", throttle: 1 },
      { ...jet, sourceId: "mount-main-star", throttle: 1 },
    ],
  }).find((d) => d.id === "mount:main-s");
  expect(row?.status).toBe("Peak nozzle · 75%");
});

test("owner service handles live power ticks, access loss and listener disposal", async () => {
  const { openShipSystemsService } = await import("./ship-systems-service");
  const power = {
    shipId,
    instanceRevision: 3n,
    corePowered: true,
    generationW: 7000,
    demandW: 4200,
  };
  const rows: Record<string, unknown[]> = {
    ownCharacters: [{ id: "actor", connected: true, shipId }],
    ownShips: [{ id: shipId }],
    ownConstructionInstances: [
      {
        id: shipId,
        revision: 3n,
        documentJson: JSON.stringify({
          prefab: { document: doc, catalog: catalogRevision },
        }),
      },
    ],
    ownShipPower: [power],
  };
  const updates = new Map<string, () => void>();
  const db = new Proxy(
    {},
    {
      get(_, name: string) {
        return {
          iter: () => rows[name] ?? [],
          onInsert: vi.fn(),
          onDelete: vi.fn(),
          onUpdate: (cb: () => void) => updates.set(name, cb),
          removeOnInsert: vi.fn(),
          removeOnDelete: vi.fn(),
          removeOnUpdate: (cb: () => void) => {
            expect(updates.get(name)).toBe(cb);
            updates.delete(name);
          },
        };
      },
    },
  );
  let apply = () => {};
  const unsubscribe = vi.fn();
  const builder = {
    onApplied(cb: () => void) {
      apply = cb;
      return this;
    },
    onError() {
      return this;
    },
    subscribe() {
      return { isActive: () => true, unsubscribe };
    },
  };
  const invalidate = vi.fn();
  const svc = openShipSystemsService(
    { db, subscriptionBuilder: () => builder } as unknown as Parameters<
      typeof openShipSystemsService
    >[0],
    { close: vi.fn(), error: vi.fn(), canvas: () => null, invalidate },
  );
  apply();
  invalidate.mockClear();
  updates.get("ownShipPower")!();
  expect(invalidate).not.toHaveBeenCalled();
  power.demandW = 3000;
  updates.get("ownShipPower")!();
  expect(invalidate).toHaveBeenCalledTimes(1);
  const labels: string[] = [];
  const ui = {
    width: 900,
    height: 800,
    windowFrame() {},
    scrollRegion(_: unknown, f: () => void) {
      f();
    },
    text() {},
    button(id: string) {
      labels.push(id);
    },
  } as unknown as Parameters<typeof svc.display.draw>[0];
  svc.display.draw(ui);
  expect(labels).toContain("systems-tab-Mounts");
  rows.ownShips = [];
  updates.get("ownShips")!();
  labels.length = 0;
  svc.display.draw(ui);
  expect(labels).not.toContain("systems-tab-Mounts");
  updates.get("visibleShipLogic")!();
  svc.dispose();
  invalidate.mockClear();
  await Promise.resolve();
  expect(invalidate).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(updates.size).toBe(0);
});
