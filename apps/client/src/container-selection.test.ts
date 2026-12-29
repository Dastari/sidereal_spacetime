import { expect, test, vi } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  containerSelection,
  containerSelectionForShip,
  storageObjectDetails,
} from "./container-selection";
import { prefabObjectDetails, prefabShipOf } from "./prefab-objects";

test("every Wren storage click resolves current geometry identity to its disclosed root", () => {
  const doc = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const visit = {
    instanceId: "my-ship",
    deckId: "my-deck",
    documentJson: JSON.stringify(prefabConstructionDocument(doc, catalog)),
  };
  const toShip = prefabToShipMetres(doc);
  const objects = prefabShipObjects(doc, catalog);
  for (const [i, socket] of prefabCargoSockets(doc, 0, catalog).entries()) {
    if (socket.designId === "extinguisher-holder") {
      // Wall holders are separate scene rows, picked by their exact placement id.
      const placementId =
        visit.instanceId + ":" + visit.deckId + ":" + socket.key;
      expect(
        containerSelection(
          placementId,
          [{ id: "holder", kind: "grid", placementId }],
          visit,
        ),
      ).toEqual({ storage: true, containerId: "holder" });
      continue;
    }
    const object = objects.find(
      (o) =>
        (socket.mountId
          ? o.sourceId === socket.mountId
          : o.designId === socket.designId) &&
        Math.hypot(
          ...toShip([(o.min[0] + o.max[0]) / 2, (o.min[1] + o.max[1]) / 2]).map(
            (n, axis) => n - socket.centreM[axis],
          ),
        ) < 1e-6,
    )!;
    expect(object).toBeDefined();
    const id = `prefab:${object.id}`;
    const root = {
      id: `root-${i}`,
      kind: "grid",
      placementId: `my-ship:my-deck:${socket.key}`,
    };
    expect(containerSelection(id, [root], visit)).toEqual({
      storage: true,
      containerId: root.id,
    });
    expect(
      containerSelection(
        id,
        [{ ...root, placementId: `foreign:my-deck:${socket.key}` }],
        visit,
      ),
    ).toEqual({ storage: true, containerId: undefined });
    expect(containerSelection(id, [], visit)).toEqual({
      storage: true,
      containerId: undefined,
    });
  }
  expect(containerSelection("prefab:mount:reactor", [], visit)).toEqual({
    storage: false,
  });
  expect(containerSelection("prefab:socket:forged:0", [], visit)).toEqual({
    storage: false,
  });
});
test("legacy reachable containers retain their exact disclosed identity", () => {
  expect(
    containerSelection("known-crate", [
      { id: "root", placementId: "known-crate", kind: "grid" },
    ]),
  ).toEqual({ storage: true, containerId: "root" });
  expect(containerSelection(undefined, [])).toEqual({ storage: false });
});

test("Wayfarer storage inspection retains furnishing tools independently of inventory disclosure", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!;
  const catalog = defaultPrefabComponentCatalog();
  const visit = {
    instanceId: "owned-ship",
    deckId: "deck",
    documentJson: JSON.stringify(prefabConstructionDocument(doc, catalog)),
  };
  for (const socket of prefabCargoSockets(doc, 0, catalog)) {
    if (socket.designId === "extinguisher-holder") {
      // Wall holders are separate scene rows, picked by their exact placement id.
      const placementId =
        visit.instanceId + ":" + visit.deckId + ":" + socket.key;
      expect(
        containerSelection(
          placementId,
          [{ id: "holder", kind: "grid", placementId }],
          visit,
        ),
      ).toEqual({ storage: true, containerId: "holder" });
      continue;
    }
    const id = `prefab:socket:${socket.key}`;
    const details = prefabObjectDetails(
      id,
      doc,
      catalog,
      "owner",
      {},
      {
        localX: socket.centreM[0],
        localY: socket.centreM[1],
      },
    )!;
    expect(details).toBeDefined();
    const unavailable = storageObjectDetails(
      details,
      containerSelection(id, [], visit),
    )!;
    expect(unavailable.actions[0]).toEqual({
      id: "open-storage",
      label: `Open ${details.name.toUpperCase()}`,
      enabled: false,
    });
    expect(unavailable.actions.slice(1)).toEqual(details.actions);
    if (socket.key.startsWith("Cargo_crate_")) {
      expect(details.draggableCrate).toBe(true);
      expect(unavailable.actions).toHaveLength(1);
    } else if (socket.key !== "Galley_galley_floor_unit")
      // The kitchen cupboard is built in.
      expect(
        unavailable.actions.find((a) => a.id === "furnishing-move"),
      ).toMatchObject({ enabled: true });
    expect(unavailable.status).toBe(details.status);
    expect(unavailable.stats).toEqual(details.stats);
    const root = {
      id: "disclosed-root",
      kind: "grid",
      placementId: `owned-ship:deck:${socket.key}`,
    };
    const available = storageObjectDetails(
      details,
      containerSelection(id, [root], visit),
    )!;
    expect(available.actions[0].enabled).toBe(true);
    expect(available.actions.slice(1)).toEqual(details.actions);
    expect(available.status).toBe(details.status);
    const passenger = prefabObjectDetails(
      id,
      doc,
      catalog,
      "passenger",
      {},
      { localX: socket.centreM[0], localY: socket.centreM[1] },
    )!;
    expect(
      storageObjectDetails(passenger, {
        storage: true,
        containerId: root.id,
      })!.actions.map((a) => a.id),
    ).toEqual(["open-storage"]);
  }
});

test("moved storage retains its exact root and ordinary furniture has no inventory action", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!;
  const catalog = defaultPrefabComponentCatalog();
  const overrides = {
    Quarters_A_locker_lit: {
      dx: 0.75,
      dy: -0.25,
      yaw: Math.PI / 2,
      snap: true,
      deleted: false,
    },
  };
  const visit = {
    instanceId: "ship",
    deckId: "deck",
    documentJson: JSON.stringify(prefabConstructionDocument(doc, catalog)),
    furnishingsJson: JSON.stringify(overrides),
  };
  const id = "prefab:socket:Quarters_A_locker_lit";
  const root = {
    id: "same-root",
    kind: "grid",
    placementId: "ship:deck:Quarters_A_locker_lit",
  };
  expect(containerSelection(id, [root], visit)).toEqual({
    storage: true,
    containerId: root.id,
  });
  expect(
    containerSelection(
      id,
      [{ ...root, placementId: "foreign:deck:Quarters_A_locker_lit" }],
      visit,
    ),
  ).toEqual({ storage: true, containerId: undefined });
  const table = prefabObjectDetails(
    "prefab:socket:Lounge_coffee_table",
    doc,
    catalog,
    "owner",
  )!;
  expect(
    storageObjectDetails(
      table,
      containerSelection(table.placementId, [], visit),
    ),
  ).toBe(table);
});

test("parsed-binding resolver matches JSON wrapper without re-parsing and reflects live inventory changes immediately", () => {
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!;
  const catalog = defaultPrefabComponentCatalog();
  const overrides = {
    Quarters_A_locker_lit: {
      dx: 0.75,
      dy: -0.25,
      yaw: Math.PI / 2,
      snap: true,
      deleted: false,
    },
  };
  const documentJson = JSON.stringify(prefabConstructionDocument(doc, catalog));
  const furnishingsJson = JSON.stringify(overrides);
  const ship = prefabShipOf(documentJson, furnishingsJson)!;
  expect(ship).toBeDefined();

  const jsonVisit = {
    instanceId: "ship-live",
    deckId: "deck-0",
    documentJson,
    furnishingsJson,
  };
  const parsedVisit = {
    instanceId: "ship-live",
    deckId: "deck-0",
    ship,
  };

  const id = "prefab:socket:Quarters_A_locker_lit";
  const disclosedA = {
    id: "root-a",
    kind: "grid",
    placementId: "ship-live:deck-0:Quarters_A_locker_lit",
  };
  const disclosedB = {
    id: "root-b",
    kind: "grid",
    placementId: "ship-live:deck-0:Quarters_A_locker_lit",
  };
  const foreign = {
    id: "root-foreign",
    kind: "grid",
    placementId: "other-ship:deck-0:Quarters_A_locker_lit",
  };

  const parseSpy = vi.spyOn(JSON, "parse");
  try {
    // Out of reach -> no container disclosed.
    expect(containerSelectionForShip(id, [], parsedVisit)).toEqual({
      storage: true,
      containerId: undefined,
    });
    // Walks into reach -> live inventory row disclosed immediately.
    expect(containerSelectionForShip(id, [disclosedA], parsedVisit)).toEqual({
      storage: true,
      containerId: "root-a",
    });
    // Different root or foreign root -> reflects live inventory rows immediately.
    expect(containerSelectionForShip(id, [disclosedB], parsedVisit)).toEqual({
      storage: true,
      containerId: "root-b",
    });
    expect(containerSelectionForShip(id, [foreign], parsedVisit)).toEqual({
      storage: true,
      containerId: undefined,
    });
    // Non-storage furniture and mount match non-storage result.
    expect(
      containerSelectionForShip(
        "prefab:socket:Lounge_coffee_table",
        [disclosedA],
        parsedVisit,
      ),
    ).toEqual({ storage: false });
    expect(
      containerSelectionForShip(
        "prefab:mount:reactor",
        [disclosedA],
        parsedVisit,
      ),
    ).toEqual({ storage: false });
    // Parsed-binding resolver never re-parses JSON.
    expect(parseSpy).not.toHaveBeenCalled();
  } finally {
    parseSpy.mockRestore();
  }

  // Matches the JSON-accepting wrapper across all cargo sockets.
  for (const socket of prefabCargoSockets(doc, 0, catalog, overrides)) {
    const socketId = `prefab:socket:${socket.key}`;
    const root = {
      id: `root-${socket.key}`,
      kind: "grid",
      placementId: `ship-live:deck-0:${socket.key}`,
    };
    expect(containerSelectionForShip(socketId, [root], parsedVisit)).toEqual(
      containerSelection(socketId, [root], jsonVisit),
    );
    expect(containerSelectionForShip(socketId, [], parsedVisit)).toEqual(
      containerSelection(socketId, [], jsonVisit),
    );
  }
});
