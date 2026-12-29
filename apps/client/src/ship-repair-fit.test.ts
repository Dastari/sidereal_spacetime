import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { prefabMountObjectId } from "@sidereal/sim/prefab-ship-systems";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import {
  availablePatchKits,
  describeFrameKind,
  enrichMountDirectoryEntries,
  withRepairBays,
  hullDamageDirectoryEntries,
  runInstallMountFrame,
  runRepairShipVoxel,
  runSocketShipComponent,
  runUnsocketShipComponent,
} from "./ship-repair-fit";

function makeDb(tables: Record<string, unknown[]>) {
  return new Proxy(
    {},
    {
      get: (_, key: string) => ({
        iter: () => (tables[key] ?? [])[Symbol.iterator](),
      }),
    },
  ) as DbConnection["db"];
}

const doc = prefabById("fed.s.wren")!,
  hauler = prefabById("fed.m.wayfarer-plan")!;
const [gridX, gridY] = prefabCargoGrids(hauler, 0)[0]!.rect;

test("hullDamageDirectoryEntries checks reach + patch kit count across bag, bay, and crates", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const db = makeDb({
    ownCharacters: [
      { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
    ],
    ownInventoryContainers: [
      { id: "pack", parentItemId: "", kind: "grid", carried: true },
    ],
    ownInventoryItems: [
      {
        id: "bag-kit",
        definitionId: "patch-kit",
        containerId: "pack",
        equipmentSlot: "",
        quantity: 1,
      },
    ],
    ownRepairBays: [{ deviceId: "bay-1", shipId: "ship-1", patches: 1 }],
    ownShips: [{ id: "ship-1" }],
    ownShipCargoContainers: [
      {
        ...{
          id: "crate-1",
          shipId: "ship-1",
          deckId: "d",
          sizeClass: "cargo-crate-half",
        },
        ...{ x: gridX, y: gridY, quarterTurns: 0, sealed: false },
      },
    ],
    ownReachableCargoItems: [
      {
        id: "crate-kit",
        definitionId: "patch-kit",
        containerId: "crate-1",
        equipmentSlot: "",
        quantity: 1,
      },
    ],
    ownShipVoxelDamage: [
      {
        id: "ship-1:0:16:0:16",
        shipId: "ship-1",
        cellKey: "0:16:0:16",
        deckIndex: 0,
        vx: 16,
        vy: 0,
        vz: 16,
        integrity: 0.4,
        revision: 3n,
      },
      {
        id: "ship-1:0:20:0:16",
        shipId: "ship-1",
        cellKey: "0:20:0:16",
        deckIndex: 0,
        vx: 20,
        vy: 0,
        vz: 16,
        integrity: 0.6,
        revision: 2n,
      },
      {
        id: "ship-1:0:128:0:16",
        shipId: "ship-1",
        cellKey: "0:128:0:16",
        deckIndex: 0,
        vx: 128,
        vy: 0,
        vz: 16,
        integrity: 0.5,
        revision: 1n,
      },
    ],
  });

  // As on the server: a crate counts only on a cargo grid, and the first Wren has none.
  expect(availablePatchKits(db, "ship-1", hauler)).toBe(3);
  expect(availablePatchKits(db, "ship-1", doc)).toBe(2);
  const entries = hullDamageDirectoryEntries(db, "ship-1", doc);
  expect(entries).toHaveLength(3);
  // Plain-word names by nearest room + side, numbered only when two read the same.
  expect(entries[0]?.name).toBe("Hull, hall, starboard side 1");
  expect(entries[1]?.name).toBe("Hull, hall, starboard side 2");
  expect(entries[2]?.name).toMatch(/^Hull, .+, starboard side$/);
  expect(entries[2]?.name).not.toMatch(/\d$/);
  expect(entries[0]?.status).toMatch(/^\d+\.\d m$/);
  expect(entries[0]?.details).toEqual([]);
  expect(entries[0]?.hullRepair?.inReach).toBe(true);
  expect(entries[0]?.hullRepair?.refusal).toBeUndefined();
  expect(entries[0]?.hullRepair?.materialNote).toBe("1 PATCH KIT · YOU HAVE 2");
  expect(entries[2]?.hullRepair?.inReach).toBe(false);
  expect(entries[2]?.hullRepair?.refusal).toMatch(/4\.0 m/);

  // Without any patch kits, an in-reach spot shows the exact refusal line.
  const emptyDb = makeDb({
    ownCharacters: [
      { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
    ],
    ownShipVoxelDamage: [
      {
        id: "ship-1:0:16:0:16",
        shipId: "ship-1",
        deckIndex: 0,
        vx: 16,
        vy: 0,
        vz: 16,
        integrity: 0.4,
        revision: 3n,
      },
    ],
  });
  const emptyEntries = hullDamageDirectoryEntries(emptyDb, "ship-1");
  expect(emptyEntries[0]?.hullRepair?.materialNote).toBe(
    "1 PATCH KIT · YOU HAVE 0",
  );
  expect(emptyEntries[0]?.hullRepair?.refusal).toBe(
    "No patch kit in your bag or aboard",
  );

  const c = {
    db,
    reducers: {
      async repairShipVoxel(args: Record<string, unknown>) {
        calls.push(["repairShipVoxel", args]);
      },
    },
  } as unknown as DbConnection;
  await runRepairShipVoxel(c, "ship-1:0:16:0:16", 0.6);
  expect(calls[0]![1]).toMatchObject({
    shipId: "ship-1",
    vx: 16,
    amount: 0.6,
    expectedRevision: 3n,
  });
});

test("mount fitting evaluates bag compatibility and calls install/socket/unsocket reducers", async () => {
  const catalog = buildShipComponentCatalog();
  const validComp = catalog.components.find(
    (c) =>
      c.status !== "future" &&
      c.family === "power" &&
      c.sizeClass === "SM" &&
      c.mount.sockets.includes("interior"),
  )!;
  const calls: [string, Record<string, unknown>][] = [];
  const slots = [
    {
      shipId: "ship-1",
      mountId: "aux-1",
      deckId: "deck-1",
      frameKind: "interior.sm",
      socketedItemId: "",
      componentDefinitionId: "",
      revision: 2n,
    },
  ];
  const db = makeDb({
    ownShipMountSlots: slots,
    ownInventoryContainers: [
      {
        id: "pack",
        parentItemId: "bag",
        kind: "grid",
        carried: true,
      },
    ],
    ownInventoryItems: [
      {
        id: "item-1",
        definitionId: `ship-component:${validComp.id}`,
        containerId: "pack",
        equipmentSlot: "",
        quantity: 1,
      },
    ],
  });

  const enriched = enrichMountDirectoryEntries(
    [
      {
        id: "mount:aux-1",
        group: "Mounts",
        name: "Aux Bay",
        status: "Empty",
        details: [],
        links: [],
        ports: [],
      },
    ],
    db,
    "ship-1",
    "deck-1",
    true,
  );
  expect(enriched[0]?.mountFit?.frameLabel).toBe("Small interior mount");
  expect(describeFrameKind("roof.turret.md")).toBe("Medium turret roof mount");
  expect(enriched[0]?.mountFit?.bagParts[0]).toMatchObject({
    itemId: "item-1",
    compatible: true,
  });

  // A part of the ship's plan offers no frame: that would only take the part out.
  const reactor = {
    id: "mount:reactor",
    group: "Mounts" as const,
    definition: validComp.id,
    name: validComp.name,
    status: "Works",
    details: [],
    links: [],
    ports: [],
  };
  expect(
    enrichMountDirectoryEntries([reactor], db, "ship-1", "deck-1", true),
  ).toEqual([reactor]);

  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
      },
    },
  );
  const c = { db, reducers } as unknown as DbConnection;
  await runInstallMountFrame(c, {
    shipId: "ship-1",
    mountId: "aux-2",
    deckId: "deck-1",
    frameKind: "interior.sm",
  });
  await runSocketShipComponent(c, {
    shipId: "ship-1",
    mountId: "aux-1",
    itemId: "item-1",
  });
  await runUnsocketShipComponent(c, { shipId: "ship-1", mountId: "aux-1" });

  expect(calls.map(([n]) => n)).toEqual([
    "installMountFrame",
    "socketShipComponent",
    "unsocketShipComponent",
  ]);
  expect(calls[0]![1]).toMatchObject({ expectedRevision: 0n });
  expect(calls[1]![1]).toMatchObject({
    expectedRevision: 2n,
    itemId: "item-1",
  });
  expect(calls[2]![1]).toMatchObject({
    expectedRevision: 2n,
    targetContainerId: "pack",
  });
});

test("the entry of a drone bay on the Mounts page finds the bay of this ship (#1241)", () => {
  const bay = (shipId: string, canTransfer: boolean) => ({
    ...{ shipId, canTransfer, deviceId: `bay of ${shipId}` },
    // As the server writes it.
    ...{ mountId: prefabMountObjectId("drones"), enabled: true, patches: 2 },
  });
  const db = makeDb({
    ownRepairBays: [bay("ship-2", false), bay("ship-1", true)],
  });
  const entry = (mount: string) => ({
    ...{ id: prefabMountObjectId(mount), group: "Mounts" as const },
    ...{ name: mount, status: "", details: [], links: [], ports: [] },
  });
  const [drones, core] = withRepairBays(
    [entry("drones"), entry("core")],
    db,
    "ship-1",
  );
  expect(drones!.repairBay).toEqual({
    ...{ deviceId: "bay of ship-1", enabled: true, patches: 2 },
    inReach: true,
  });
  expect(core!.repairBay).toBeUndefined();
});
