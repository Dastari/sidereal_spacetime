import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { cargoLayout, suggestCargoCell } from "./cargo-service-layout";
import { openCargoService } from "./cargo-service";

const hold = {
  id: "hold",
  deckId: "deck",
  shipId: "ship",
  label: "Cold storage",
  revision: 8n,
  quarterTurns: 0,
  sizeClass: "cargo-crate-medium",
  x: 2,
  y: 1,
};
const bag = {
  id: "bag",
  kind: "grid",
  carried: true,
  width: 6,
  height: 3,
  maxMassKg: 30,
  parentItemId: "",
  name: "Pockets",
};
const stack = {
  id: "source",
  containerId: "bag",
  equipmentSlot: "",
  definitionId: "power-cell",
  x: 0,
  y: 0,
  rotated: false,
  quantity: 4,
};
function setup() {
  const data = {
    ownCharacters: [
      { id: "ada", shipId: "ship", localX: 2, localY: 1, connected: true },
    ],
    ownShips: [{ id: "ship", name: "Wayfarer", revision: 42n }],
    ownConstructionLocation: [
      {
        characterId: "ada",
        visitId: "visit",
        instanceId: "ship",
        deckId: "deck",
      },
    ],
    ownConstructionDecks: [
      { instanceId: "ship", id: "deck", name: "Ground", elevation: 0 },
    ],
    ownConstructionInstances: [],
    ownShipCargoContainers: [{ ...hold }],
    ownInventoryItems: [{ ...stack }],
    ownInventoryContainers: [{ ...bag }],
    ownCarriedInventoryRevisions: [
      { id: "bag", kind: "container", revision: 4n },
    ],
    ownReachableCargoContainers: [
      {
        ...bag,
        id: "hold",
        carried: false,
        revision: 8n,
        name: "Cold storage",
      },
    ],
    ownReachableCargoItems: [
      {
        ...stack,
        id: "supply",
        containerId: "hold",
        quantity: 1,
        definitionId: "medkit",
      },
    ],
  };
  const reducers = {
    placeCargoContainer: vi.fn().mockResolvedValue(undefined),
    moveCargoContainer: vi.fn().mockResolvedValue(undefined),
    transferBetweenContainers: vi.fn().mockResolvedValue(undefined),
  };
  const connection = {
    isActive: true,
    db: Object.fromEntries(
      Object.entries(data).map(([key, rows]) => [
        key,
        { iter: () => rows.values() },
      ]),
    ),
    reducers,
  };
  const close = vi.fn(),
    invalidate = vi.fn();
  const { display, dispose } = openCargoService(
    connection as unknown as DbConnection,
    close,
    invalidate,
  );
  function paint() {
    const buttons = new Map<string, { run: () => void; disabled: boolean }>();
    const fields = new Map<string, (v: string) => void>();
    const messages: string[] = [];
    display.draw({
      width: 980,
      height: 780,
      windowFrame() {},
      text() {},
      paragraph(text: string) {
        messages.push(text);
      },
      scrollRegion(_: unknown, draw: () => void) {
        draw();
      },
      button(
        id: string,
        _label: string,
        _rect: unknown,
        run: () => void,
        options: { disabled: boolean },
      ) {
        buttons.set(id.replace(/^cargo-/, ""), {
          run,
          disabled: options.disabled,
        });
      },
      input(
        id: string,
        _label: string,
        _value: string,
        _r: unknown,
        change: (v: string) => void,
      ) {
        fields.set(id.replace(/^cargo-/, ""), change);
      },
    } as unknown as Parameters<typeof display.draw>[0]);
    return { buttons, fields, messages };
  }
  function press(id: string) {
    const button = paint().buttons.get(id);
    expect(button?.disabled, id).toBe(false);
    button!.run();
  }
  const change = (id: string, v: string) => paint().fields.get(id)!(v);
  function transfer() {
    press("items");
    press("item-source");
    press("to-hold");
  }
  return {
    press,
    change,
    transfer,
    data,
    connection,
    reducers,
    paint,
    display,
    dispose,
    close,
    invalidate,
  };
}

it("offers every size and places only a valid rotated footprint using the ship revision", () => {
  const { press, change, paint, reducers, data } = setup();
  press("place");
  expect(
    [...paint().buttons.keys()].filter((k) => k.startsWith("cargo-")),
  ).toHaveLength(4);
  press("cargo-crate-medium");
  change("label", "  Rations ");
  change("x", "2");
  change("y", "1");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  change("x", "15");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  press("rotate");
  const stale = paint().buttons.get("submit")!;
  data.ownShips[0].revision++;
  stale.run();
  expect(reducers.placeCargoContainer).not.toHaveBeenCalled();
  press("submit");
  expect(reducers.placeCargoContainer).toHaveBeenCalledWith({
    shipId: "ship",
    deckId: "deck",
    sizeClass: "cargo-crate-medium",
    x: 15,
    y: 1,
    quarterTurns: 1,
    label: "Rations",
    expectedRevision: 43n,
    operationId: expect.any(String),
  });
  expect(data.ownShipCargoContainers).toEqual([hold]);
});

it("repositions the existing container on another deck with its own revision", () => {
  const { press, paint, reducers, data, change } = setup();
  data.ownConstructionDecks.push({
    id: "other",
    name: "Upper",
    instanceId: "ship",
    elevation: 3,
  });
  press("move-hold");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  press("deck");
  press("rotate");
  change("x", "3");
  press("submit");
  expect(reducers.moveCargoContainer).toHaveBeenCalledWith({
    containerId: "hold",
    deckId: "other",
    expectedRevision: 8n,
    quarterTurns: 1,
    x: 3,
    y: 1,
    operationId: expect.any(String),
  });
  expect(data.ownShipCargoContainers).toEqual([hold]);
});

it("does not use manifest metadata to authorize transfer, or show unavailable contents", () => {
  const { data, paint, press } = setup();
  data.ownReachableCargoContainers.length = 0;
  data.ownShips.length = 0;
  expect(paint().buttons.get("place")?.disabled).toBe(true);
  expect(paint().buttons.get("items")?.disabled).toBe(true);
  expect(paint().messages.join(" ")).toContain("1.8 m");
  press("move-hold");
  expect(paint().buttons.has("rotate")).toBe(true);
});

it("stows a partial stack with both container revisions and a rotated one-based grid choice", () => {
  const { press, transfer, data, reducers, change, paint } = setup();
  transfer();
  change("quantity", "0");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  change("quantity", "2");
  press("mode");
  change("column", "4");
  change("row", "2");
  press("turn-item");
  press("submit");
  expect(reducers.transferBetweenContainers).toHaveBeenCalledWith({
    sourceContainerId: "bag",
    destinationContainerId: "hold",
    itemId: "source",
    quantity: 2,
    expectedSourceRevision: 4n,
    expectedDestinationRevision: 8n,
    x: 3,
    y: 1,
    rotated: true,
    operationId: expect.any(String),
  });
  expect(data.ownInventoryItems).toEqual([stack]);
});

it("retrieves a reachable item with automatic placement and skips equipped gear", () => {
  const { press, paint, reducers, data } = setup();
  data.ownInventoryItems.push({
    ...stack,
    id: "equipped",
    equipmentSlot: "hand",
  });
  press("items");
  expect(paint().buttons.has("item-equipped")).toBe(false);
  press("item-supply");
  press("to-bag");
  press("submit");
  expect(reducers.transferBetweenContainers).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceContainerId: "hold",
      destinationContainerId: "bag",
      itemId: "supply",
      quantity: 1,
      expectedSourceRevision: 8n,
      expectedDestinationRevision: 4n,
      x: -1,
      y: -1,
      rotated: false,
    }),
  );
});

it.each(["reach", "revision", "deck", "quantity", "disconnect", "closed"])(
  "rejects a stale confirmation after %s changes",
  (kind) => {
    const { transfer, data, connection, paint, reducers, dispose } = setup();
    transfer();
    const submit = paint().buttons.get("submit")!;
    if (kind === "reach") data.ownReachableCargoContainers.length = 0;
    if (kind === "revision") data.ownReachableCargoContainers[0].revision++;
    if (kind === "deck") data.ownConstructionLocation[0].deckId = "other";
    if (kind === "quantity") data.ownInventoryItems[0].quantity--;
    if (kind === "disconnect") connection.isActive = false;
    if (kind === "closed") dispose();
    submit.run();
    expect(reducers.transferBetweenContainers).not.toHaveBeenCalled();
  },
);

it("prevents duplicate dispatch, reports rejection and retries the same operation", async () => {
  const { transfer, paint, reducers, display, close, press } = setup();
  reducers.transferBetweenContainers.mockRejectedValueOnce(
    new Error("Storage full"),
  );
  transfer();
  const click = paint().buttons.get("submit")!.run;
  click();
  click();
  display.close();
  expect(close).not.toHaveBeenCalled();
  expect(reducers.transferBetweenContainers).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(paint().messages).toContain("Storage full"));
  press("submit");
  const [a, b] = reducers.transferBetweenContainers.mock.calls;
  expect(a).toEqual(b);
});

it("transfers between two visible holds using their manifest revisions", () => {
  const { press, reducers, data } = setup();
  data.ownShipCargoContainers.push({
    ...hold,
    id: "locker",
    label: "Spare parts",
    x: 5,
    revision: 20n,
  });
  data.ownReachableCargoContainers.push({
    ...data.ownReachableCargoContainers[0],
    id: "locker",
    revision: 19n,
  });
  data.ownReachableCargoContainers[0].revision = 9n;
  press("items");
  press("item-supply");
  press("to-locker");
  press("submit");
  expect(reducers.transferBetweenContainers).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceContainerId: "hold",
      destinationContainerId: "locker",
      expectedSourceRevision: 8n,
      expectedDestinationRevision: 20n,
    }),
  );
});

it("finds an unoccupied proposal when rotation or editing causes an overlap", () => {
  const { press, paint, change, reducers } = setup();
  press("place");
  press("cargo-crate-large");
  change("x", "2");
  change("y", "1");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  press("suggest");
  expect(paint().buttons.get("submit")?.disabled).toBe(false);
  expect(reducers.placeCargoContainer).not.toHaveBeenCalled();
});

it("never sends stale moves after another operator changes a manifest row", () => {
  const { press, paint, reducers, data } = setup();
  press("move-hold");
  press("rotate");
  const submit = paint().buttons.get("submit")!;
  data.ownShipCargoContainers[0].revision++;
  submit.run();
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
  expect(paint().messages.join(" ")).toContain("Storage changed");
});

it("checks the complete item footprint, occupied cells and visible mass before dispatch", () => {
  const { press, change, paint, reducers, data } = setup();
  data.ownInventoryItems[0].definitionId = "medkit";
  data.ownInventoryItems[0].quantity = 1;
  press("items");
  press("item-source");
  press("to-hold");
  press("mode");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  change("column", "6");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  change("column", "3");
  expect(paint().buttons.get("submit")?.disabled).toBe(false);
  data.ownReachableCargoContainers[0].maxMassKg = 1;
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  expect(reducers.transferBetweenContainers).not.toHaveBeenCalled();
});

it("suggests space beside a crew member instead of covering the actor or crossing Wren's hull", () => {
  const wren = PREFAB_SHIPS.find((p) => p.id === "fed.s.wren")!;
  const plan = cargoLayout(
    JSON.stringify(
      prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
    ),
  );
  const deck = { id: "main", elevation: 0 },
    [x, y] = prefabToShipMetres(wren)([8.5, 3.5]);
  const at = plan.actorCell(x, y);
  expect(at).toEqual({ x: 8, y: 3 });
  const clear = plan.clearance(deck, x, y, 1, 1)!;
  expect(clear(8, 3)).toBe(false);
  expect(clear(11, 0)).toBe(false);
  const suggested = suggestCargoCell(
    at,
    deck.id,
    "cargo-crate-small",
    0,
    plan.bounds(deck),
    [],
    undefined,
    clear,
  )!;
  expect(clear(suggested.x, suggested.y)).toBe(true);
  expect(plan.clearance({ ...deck, elevation: 3 }, x, y, 1, 1)).toBeUndefined();
});
