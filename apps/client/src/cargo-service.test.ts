import { afterEach, expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { freightPaintKey } from "@sidereal/content/freight-paint";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { cargoCard } from "./grid-storage";
import { cargoLayout, suggestCargoCell } from "./cargo-service-layout";
import {
  cargoDragTarget,
  crateGrip,
  snapCargoRay,
  type DeckCargoHost,
} from "./deck-cargo";
import { openCargoService, type CargoServiceHost } from "./cargo-service";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";

const hold = {
  id: "hold",
  deckId: "deck",
  shipId: "ship",
  label: "Cold storage",
  baseZm: 0,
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

function setup(
  host?: Parameters<typeof openCargoService>[3],
  prepare?: (data: Record<string, unknown[]>) => void,
) {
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
    ownReachableCargoSlotPolicies: [] as {
      containerId: string;
      fixtureKind: string;
      revision: bigint;
    }[],
    ownInventoryState: [{ revision: 11n }],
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
  prepare?.(data);
  const reducers = {
    exchangeSuitLocker: vi.fn().mockResolvedValue(undefined),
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
    host,
  );
  // One interface for all paints, so that a scrolled window stays scrolled.
  const ui = serviceTestUi({}, { width: host ? 320 : 980 });
  function paint() {
    const buttons = new Map<string, { run: () => void; disabled: boolean }>();
    const descriptions = new Map<string, string>();
    const fields = new Map<string, (v: string) => void>();
    const messages: string[] = [];
    const painted: string[] = [];
    // As the game draws a service: closed to the scene unless the service opens it.
    Object.assign(ui, {
      modal: true,
      allowScenePointer: false,
      sceneKeyCodes: undefined,
    });
    display.draw(
      Object.assign(ui, {
        paragraph(text: string) {
          messages.push(text);
        },
        text(text: string) {
          painted.push(text);
        },
        button(
          id: string,
          _label: string,
          _rect: unknown,
          run: () => void,
          options: { disabled: boolean; description?: string },
        ) {
          descriptions.set(id, options.description ?? _label);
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
      }),
    );
    return { buttons, fields, messages, descriptions, painted };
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
    ui,
    display,
    dispose,
    close,
    invalidate,
  };
}

it("uses only the validated ship theme for all twelve freight images and never requests a wall mask", () => {
  const { data, press, paint, display } = setup();
  const urls = new Set<string>();
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 128;
      naturalHeight = 128;
      complete = true;
      set src(url: string) {
        urls.add(url);
      }
    },
  );
  data.ownShips[0].name = "federation";
  press("place");
  paint();
  expect(urls.size).toBeGreaterThan(0);
  expect([...urls].some((url) => url.endsWith(".mask.png"))).toBe(false);
  const wren = prefabById("fed.s.wren")!;
  const documentJson = JSON.stringify(
    prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
  );
  expect(cargoLayout(documentJson).paintKey).toBe(freightPaintKey(wren.theme));
  expect(cargoLayout('{"theme":"federation"}').paintKey).toBe("");
  Object.assign(data.ownConstructionInstances, [{ id: "ship", documentJson }]);
  paint();
  display.scroll(Infinity);
  paint();
  const bases = [...urls].filter((url) => !url.endsWith(".mask.png"));
  expect(bases).toHaveLength(12);
  expect(urls.size).toBe(24);
  for (const base of bases) {
    expect(base).toMatch(/\/cargo-(crate|tank)-[a-z]+\.png$/);
    expect(urls.has(base.replace(/\.png$/, ".mask.png"))).toBe(true);
  }
});

it("offers every size and places only a valid rotated footprint using the ship revision", () => {
  const { press, change, paint, reducers, data, display } = setup();
  press("place");
  const first = paint().buttons;
  display.scroll(Infinity);
  const last = paint().buttons;
  expect(
    [...new Set([...first.keys(), ...last.keys()])].filter((k) =>
      k.startsWith("cargo-"),
    ),
  ).toHaveLength(13);
  display.scroll(-Infinity);
  press("cargo-crate-medium");
  change("label", "  Rations ");
  change("x", "2.5");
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
  const { press, paint, change, reducers, display } = setup();
  press("place");
  paint();
  display.scroll(Infinity);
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
  expect(paint().messages.join(" ")).toContain("storage changed");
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
  const wren = prefabById("fed.s.wren")!;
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
  // A step into a valid cell invalidates the stationary preview cache.
  const [movedX, movedY] = prefabToShipMetres(wren)([
    suggested.x + 0.5,
    suggested.y + 0.5,
  ]);
  expect(
    plan.clearance(deck, movedX, movedY, 1, 1)!(suggested.x, suggested.y),
  ).toBe(false);
  expect(clear(suggested.x, suggested.y)).toBe(true);
  expect(plan.clearance({ ...deck, elevation: 3 }, x, y, 1, 1)).toBeUndefined();
});

afterEach(() => vi.unstubAllGlobals());

function onDeck(
  extra: Partial<CargoServiceHost> = {},
  prepare?: Parameters<typeof setup>[1],
) {
  vi.stubGlobal("window", new EventTarget());
  const canvas = Object.assign(new EventTarget(), {
    focus: vi.fn(),
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const view = {
    clearCargoPreview: vi.fn(),
    previewCargo: vi.fn(() => true),
    cargoRay: (x: number, y: number) => ({
      origin: [x, y, 7] as [number, number, number],
      direction: [0, 0, -1] as [number, number, number],
      floor: 2,
    }),
  };
  const host: DeckCargoHost = {
    canvas: canvas as unknown as HTMLCanvasElement,
    blocked: () => blocked(),
    renderer: () => view,
  };
  let blocked = () => false;
  const openStorage = vi.fn(() => true);
  const service = setup(Object.assign(host, { openStorage }, extra), prepare);
  blocked = () => service.ui.modal && !service.ui.allowScenePointer;
  function pointer(type: string, x: number, y: number, id = 5) {
    canvas.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), {
        pointerId: id,
        clientX: x,
        clientY: y,
        button: 0,
      }),
    );
  }
  function key(code: string, repeat = false) {
    window.dispatchEvent(
      Object.assign(new Event("keydown", { cancelable: true }), {
        code,
        repeat,
      }),
    );
  }
  return { ...service, canvas, view, host, pointer, key, openStorage };
}

it("projects even and odd footprints onto the current floor and rejects missed rays", () => {
  const ray = {
    origin: [-5.5, 0, 6] as [number, number, number],
    direction: [1, 1, -1] as [number, number, number],
    floor: 2,
  };
  expect(snapCargoRay(ray, 1, 2)).toEqual({ x: -2, y: 3 });
  expect(snapCargoRay({ ...ray, floor: 4 }, 2, 1)).toEqual({ x: -4.5, y: 1.5 });
  for (const dz of [0, 1, Number.NaN])
    expect(
      snapCargoRay({ ...ray, direction: [0, 0, dz] }, 1, 1),
    ).toBeUndefined();
});

it("snaps a drag to the rendered footprint and writes once after confirmation", async () => {
  const { press, paint, key, pointer, view, canvas, reducers, host } = onDeck();
  press("place");
  press("cargo-crate-medium");
  press("on-deck");
  paint();
  host.blocked = () => true;
  pointer("pointerdown", 1, 3);
  expect(canvas.setPointerCapture).not.toHaveBeenCalled();
  host.blocked = () => false;
  pointer("pointerdown", 3.5, 1.5);
  expect(paint().buttons.get("deck-confirm")?.disabled).toBe(true);
  expect(view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 2.5, y: 1 }),
    false,
  );
  pointer("pointermove", 7, 3.5);
  pointer("pointermove", 12, 2, 6);
  pointer("pointerup", 7, 3.5);
  expect(canvas.releasePointerCapture).toHaveBeenCalledWith(5);
  const stale = paint().buttons.get("deck-confirm")!;
  key("KeyR");
  key("KeyR", true);
  key("KeyD");
  stale.run();
  expect(reducers.placeCargoContainer).not.toHaveBeenCalled();
  press("deck-confirm");
  expect(reducers.placeCargoContainer).toHaveBeenCalledWith(
    expect.objectContaining({
      x: 6.5,
      y: 3,
      quarterTurns: 1,
      expectedRevision: 42n,
    }),
  );
  stale.run();
  expect(reducers.placeCargoContainer).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  expect(view.clearCargoPreview).toHaveBeenCalled();
});

it("restores the form on cancel, releases capture and rejects changed targets", () => {
  const {
    press,
    paint,
    pointer,
    view,
    canvas,
    data,
    display,
    reducers,
    dispose,
  } = onDeck();
  press("move-hold");
  press("on-deck");
  paint();
  pointer("pointerdown", 7, 3.5);
  paint();
  display.close();
  expect(canvas.releasePointerCapture).toHaveBeenCalledWith(5);
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  press("on-deck");
  press("deck-rotate");
  const apply = paint().buttons.get("deck-confirm")!;
  expect(apply.disabled).toBe(false);
  data.ownShipCargoContainers[0].revision++;
  apply.run();
  expect(paint().buttons.get("deck-confirm")?.disabled).toBe(true);
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
  expect(view.clearCargoPreview).toHaveBeenCalledTimes(2);
  dispose();
  pointer("pointerdown", 8, 2);
  expect(canvas.setPointerCapture).toHaveBeenCalledTimes(1);
});

it("requires a successful preview on the same renderer and visit", () => {
  const { press, paint, host, view, data, reducers } = onDeck();
  press("place");
  press("cargo-crate-medium");
  press("on-deck");
  view.previewCargo.mockReturnValueOnce(false);
  expect(paint().buttons.get("deck-confirm")?.disabled).toBe(true);
  const apply = paint().buttons.get("deck-confirm")!;
  expect(apply.disabled).toBe(false);
  host.renderer = () => undefined;
  apply.run();
  host.renderer = () => view;
  data.ownConstructionLocation[0].visitId = "another";
  apply.run();
  expect(reducers.placeCargoContainer).not.toHaveBeenCalled();
});

it("shares occupied floor feedback between room coordinates and the drag preview", () => {
  const { data, press, change, paint, dispose, view } = onDeck();
  const doc = prefabById("fed.s.wren")!;
  const [localX, localY] = prefabToShipMetres(doc)([8.5, 3.5]);
  Object.assign(data.ownCharacters[0], { localX, localY });
  Object.assign(data.ownConstructionInstances, [
    {
      id: "ship",
      documentJson: JSON.stringify(
        prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
      ),
    },
  ]);
  press("place");
  press("cargo-crate-small");
  change("x", "8");
  change("y", "3");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  expect(paint().messages.join(" ")).toContain("clear floor");
  press("on-deck");
  expect(paint().buttons.get("deck-confirm")?.disabled).toBe(true);
  expect(view.previewCargo).toHaveBeenCalledWith(
    expect.objectContaining({ x: 8, y: 3 }),
    false,
  );
  press("deck-cancel");
  press("suggest");
  expect(paint().buttons.get("submit")?.disabled).toBe(false);
  dispose();
});

it("distinguishes identical accessible cases by name, grid and height without guessing hidden placements", () => {
  const { data, paint, openStorage, press, dispose } = onDeck();
  data.ownShipCargoContainers.push({ ...hold, id: "upper", baseZm: 1 });
  data.ownReachableCargoContainers.push({
    ...data.ownReachableCargoContainers[0],
    id: "upper",
  });
  const rows = paint().descriptions;
  expect(rows.get("cargo-open-hold")).toContain(
    "COLD STORAGE. Floor. Open  ·  64 slots",
  );
  expect(rows.get("cargo-open-upper")).toContain(
    "COLD STORAGE 2. +1 m. Open  ·  64 slots",
  );
  data.ownShipCargoContainers.pop();
  expect(paint().descriptions.get("cargo-open-upper")).toBe(
    "Open COLD STORAGE",
  );
  press("open-upper");
  expect(openStorage).toHaveBeenCalledWith("upper");
  dispose();
});

it("opens a disclosed root, excluding nested cargo and revoked access even between paints", () => {
  const { data, paint, close, openStorage, press, dispose } = onDeck();
  data.ownReachableCargoContainers.push({
    ...data.ownReachableCargoContainers[0],
    id: "pack",
    parentItemId: "suit",
  });
  const options = paint().buttons;
  expect(options.has("open-pack")).toBe(false);
  const root = data.ownReachableCargoContainers.shift()!;
  options.get("open-hold")!.run();
  expect(openStorage).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  data.ownReachableCargoContainers.push(root);
  press("open-hold");
  expect(openStorage).toHaveBeenCalledWith("hold");
  expect(close).toHaveBeenCalledOnce();
  dispose();
});

it("targets the highest lid under an oblique ray and ignores the moving case", () => {
  const ray = {
    origin: [0.25, 1.25, 4] as [number, number, number],
    direction: [1, 0, -1] as [number, number, number],
    floor: 0,
  };
  const tier = { ...hold, id: "tier", baseZM: 1 };
  expect(snapCargoRay(ray, 0.5, 0.5, [tier, hold])).toEqual({ x: 2, y: 1 });
  expect(snapCargoRay(ray, 0.5, 0.5, [hold, tier], "tier")).toEqual({
    x: 3,
    y: 1,
  });
  expect(snapCargoRay(ray, 0.5, 0.5, [])).toEqual({ x: 4, y: 1 });
});

it("previews a half case stacked across deck subcells, refuses stale support and sends XY only", () => {
  const { press, change, paint, view, data, reducers } = onDeck();
  press("place");
  press("cargo-crate-half");
  change("x", "2.25");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  change("x", "2.5");
  change("y", "1.5");
  press("on-deck");
  const action = paint().buttons.get("deck-confirm")!;
  expect(view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 2.5, y: 1.5, baseZM: 1 }),
    true,
  );
  data.ownShipCargoContainers.length = 0;
  action.run();
  expect(reducers.placeCargoContainer).not.toHaveBeenCalled();
  press("deck-confirm");
  expect(reducers.placeCargoContainer).toHaveBeenCalledWith(
    expect.objectContaining({ x: 2.5, y: 1.5 }),
  );
  expect(reducers.placeCargoContainer.mock.calls[0][0]).not.toHaveProperty(
    "baseZM",
  );
});

it("locks a base with a load above", () => {
  const { press, paint, data } = setup();
  data.ownShipCargoContainers.push({
    ...hold,
    id: "upper",
    sizeClass: "cargo-crate-flat",
    baseZm: 1,
  });
  press("move-hold");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  for (const id of ["on-deck", "rotate", "suggest"])
    expect(paint().buttons.has(id)).toBe(false);
});

it("rejects even a fully supported case under a low ceiling and suggests a clear alternative", () => {
  const { press, change, paint, data } = setup();
  Object.assign(data.ownConstructionDecks[0], { ceiling: 1.5 });
  press("place");
  press("cargo-crate-half");
  change("x", "2");
  change("y", "1");
  expect(paint().messages.join(" ")).toContain("ceiling");
  expect(paint().buttons.get("submit")?.disabled).toBe(true);
  press("suggest");
  expect(paint().buttons.get("submit")?.disabled).toBe(false);
});

it("keeps a rejected fifth case on the top lid with confirmation disabled", () => {
  const { press, change, paint, data, view, dispose } = onDeck();
  data.ownShipCargoContainers.push(
    { ...hold, id: "second", sizeClass: "cargo-crate-half", baseZm: 1 },
    { ...hold, id: "third", sizeClass: "cargo-crate-quarter", baseZm: 1.5 },
    { ...hold, id: "fourth", sizeClass: "cargo-crate-quarter", baseZm: 2 },
  );
  press("place");
  press("cargo-crate-quarter");
  change("x", "2");
  change("y", "1");
  press("on-deck");
  expect(paint().buttons.get("deck-confirm")?.disabled).toBe(true);
  expect(view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 2, y: 1, baseZM: 2.5 }),
    false,
  );
  dispose();
});

it.each(["suit-locker-glass", "suit-locker-open", "suit-mannequin"])(
  "confirms a complete exchange with both inventory revisions for %s",
  (fixtureKind) => {
    const { data, press, reducers, paint } = setup();
    expect(paint().buttons.has("locker-hold")).toBe(false);
    data.ownReachableCargoSlotPolicies.push({
      fixtureKind,
      containerId: "hold",
      revision: 3n,
    });
    data.ownReachableCargoItems[0].definitionId = "crew-marine-helmet";
    press("locker-hold");
    press("submit");
    expect(reducers.exchangeSuitLocker).toHaveBeenCalledWith({
      operationId: expect.any(String),
      expectedCharacterRevision: 11n,
      expectedSourceRevision: 8n,
      sourceContainerId: "hold",
    });
  },
);
it.each(["policy", "inventory", "reach"])(
  "rejects an outdated suit swap after a change to %s",
  (kind) => {
    const { data, press, reducers, paint } = setup();
    data.ownReachableCargoSlotPolicies.push({
      fixtureKind: "suit-mannequin",
      containerId: "hold",
      revision: 3n,
    });
    press("locker-hold");
    const submit = paint().buttons.get("submit")!;
    if (kind === "policy") data.ownReachableCargoSlotPolicies.length = 0;
    if (kind === "inventory") data.ownInventoryState[0].revision++;
    if (kind === "reach") data.ownReachableCargoContainers.length = 0;
    submit.run();
    expect(reducers.exchangeSuitLocker).not.toHaveBeenCalled();
  },
);

function pointerEvent(type: string, x: number, y: number, id = 5) {
  return Object.assign(new Event(type, { cancelable: true }), {
    pointerId: id,
    clientX: x,
    clientY: y,
    button: 0,
  }) as unknown as PointerEvent;
}
function directDrag(
  x = 7,
  y = 3.5,
  prepare?: Parameters<typeof setup>[1],
  reject = vi.fn(),
  [pressX, pressY]: [number, number] = [3, 1.5],
) {
  const drag = {
    containerId: "hold",
    press: pointerEvent("pointerdown", pressX, pressY),
    current: pointerEvent("pointermove", x, y),
  };
  return { ...onDeck({ drag, reject }, prepare), reject };
}

it("offers a boxed part for fitting or moving, without spare slots or haul advice", () => {
  const { data, paint, press, connection } = setup();
  Object.assign(data.ownShipCargoContainers[0], {
    label: "Boxed thrust block",
    sizeClass: "ship-part-box",
    sealed: true,
    maxMassKg: 3800,
  });
  data.ownReachableCargoContainers.length = 0;
  const db = connection.db as unknown as DbConnection["db"];
  const card = cargoCard(db, "cargo:hold");
  expect(card?.stats).toEqual([{ label: "Mass", value: "3800 kg" }]);
  expect(card?.about).toContain("Build on this station");
  expect(card?.schematic).toMatchObject({ widthM: 2, depthM: 2 });
  expect(paint().descriptions.get("cargo-move-hold")).toContain("3800 kg");
  press("move-hold");
  expect(paint().messages.join(" ")).toContain("3800 kg");
  expect(paint().messages.join(" ")).not.toContain("shops");
  data.ownShipCargoContainers[0].sizeClass = "cargo-crate-large";
  expect(cargoCard(db, "cargo:hold")?.about).toContain("haul");
});

it("drags floor freight and boxed parts on the viewed deck", () => {
  const rows = [
    { id: "a", deckId: "deck", sizeClass: "cargo-crate-medium" },
    { id: "b", deckId: "upper", sizeClass: "cargo-crate-medium" },
    { id: "w", deckId: "deck", sizeClass: "cargo-wall-rack" },
    { id: "part", deckId: "deck", sizeClass: "ship-part-box" },
  ];
  expect(cargoDragTarget(rows, "cargo:a", "deck")).toBe("a");
  expect(cargoDragTarget(rows, "cargo:part", "deck")).toBe("part");
  expect(cargoDragTarget(rows, "cargo:b", "deck")).toBeUndefined();
  expect(cargoDragTarget(rows, "cargo:w", "deck")).toBeUndefined();
  expect(cargoDragTarget(rows, "prefab:a", "deck")).toBeUndefined();
  expect(cargoDragTarget(rows, "cargo:a", undefined)).toBeUndefined();
});

it("opens straight into a held drag, turns with Q/E/R and commits on release", async () => {
  const { canvas, view, pointer, key, paint, reducers, close, ui } =
    directDrag();
  // Capture the held press at once and preview where the pointer already is.
  expect(canvas.setPointerCapture).toHaveBeenCalledWith(5);
  // Direct world gestures draw just the preview with no panel or toolbar.
  const { buttons, painted } = paint();
  expect(view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "hold", x: 6, y: 3 }),
    true,
  );
  expect(painted.join(" ")).toContain("Fits here, beside the cargo grid");
  expect(buttons.has("move-hold")).toBe(false);
  expect(buttons.has("deck-confirm")).toBe(false);
  // The keys of its hint reach it too.
  for (const code of ["KeyQ", "KeyE", "KeyR"])
    expect(ui.sceneKeyCodes?.has(code), code).toBe(true);
  pointer("pointermove", 8, 2.5);
  paint();
  expect(view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 7, y: 2 }),
    true,
  );
  const turns = () => {
    paint();
    return (
      view.previewCargo.mock.lastCall as unknown as [{ quarterTurns: number }]
    )[0].quarterTurns;
  };
  key("KeyE");
  key("KeyE", true);
  expect(turns()).toBe(1);
  key("KeyQ");
  key("KeyQ");
  expect(turns()).toBe(3);
  key("KeyR");
  expect(turns()).toBe(0);
  expect(canvas.releasePointerCapture).not.toHaveBeenCalled();
  paint();
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
  pointer("pointerup", 8, 2.5);
  expect(reducers.moveCargoContainer).toHaveBeenCalledTimes(1);
  expect(reducers.moveCargoContainer).toHaveBeenCalledWith(
    expect.objectContaining({
      containerId: "hold",
      deckId: "deck",
      x: 7,
      y: 2,
      quarterTurns: 0,
      expectedRevision: 8n,
    }),
  );
  expect(canvas.releasePointerCapture).toHaveBeenCalledWith(5);
  await Promise.resolve();
  await Promise.resolve();
  expect(close).toHaveBeenCalled();
  expect(view.clearCargoPreview).toHaveBeenCalled();
});

it("stays under the pointer where it was grabbed, on the floor and while it turns (#1241)", () => {
  // Obliquely from above, as the game looks at the deck.
  const ray = (x: number, y: number, z: number) => ({
    origin: [x, y - 5, z + 5] as [number, number, number],
    direction: [0, 1, -1] as [number, number, number],
    floor: 2,
  });
  // The lid, 1 m high, near its right end.
  const grip = crateGrip(ray(3.8, 1.2, 3), hold)!;
  expect(grip.map((n) => +n.toFixed(6))).toEqual([0.8, -0.3, 1]);
  const at = (x: number, y: number) =>
    snapCargoRay(ray(x, y, 3), 2, 1, [], hold.id, grip);
  expect(at(3.8, 1.2)).toEqual({ x: 2, y: 1 });
  expect(at(4.8, 0.7)).toEqual({ x: 3, y: 0.5 });
  // The front, half a metre up.
  expect(crateGrip(ray(3, 1, 2.5), hold)!.map((n) => +n.toFixed(6))).toEqual([
    0, -0.5, 0.5,
  ]);
  expect(crateGrip(ray(9, 9, 3), hold)).toBeUndefined();

  // Grabbed 0.5 m left of its middle: after a quarter turn that spot lies below the middle.
  const { paint, view, key } = directDrag(
    6.5,
    3.5,
    undefined,
    vi.fn(),
    [2.5, 1.5],
  );
  const shown = () => {
    paint();
    const [{ x, y, quarterTurns }] = view.previewCargo.mock
      .lastCall as unknown as [typeof hold];
    return [x, y, quarterTurns];
  };
  expect(shown()).toEqual([6, 3, 0]);
  key("KeyE");
  expect(shown()).toEqual([6, 3, 1]);
});

it("snaps back without writing when released where it started", () => {
  const { pointer, reducers, close, view, paint } = directDrag(3, 1.5);
  // Its own place is no refusal: letting go there changes nothing.
  expect(paint().painted.join(" ")).toContain(
    "Stands here now, beside the cargo grid",
  );
  expect(view.previewCargo).toHaveBeenLastCalledWith(expect.anything(), true);
  pointer("pointerup", 3, 1.5);
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
  expect(view.clearCargoPreview).toHaveBeenCalled();
});

it("snaps back on an occupied footprint or a cancelled pointer", () => {
  const blocked = directDrag(7, 3.5, (data) =>
    data.ownShipCargoContainers.push({
      ...hold,
      id: "other",
      label: "Other",
      x: 6.5,
      y: 3,
    }),
  );
  expect(blocked.paint().painted.join(" ")).toContain(
    "It would hang over the crate below.",
  );
  expect(blocked.view.previewCargo).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 6, y: 3 }),
    false,
  );
  blocked.pointer("pointerup", 7, 3.5);
  expect(blocked.reducers.moveCargoContainer).not.toHaveBeenCalled();
  expect(blocked.close).toHaveBeenCalledTimes(1);
  const lost = directDrag();
  lost.pointer("pointercancel", 7, 3.5);
  expect(lost.reducers.moveCargoContainer).not.toHaveBeenCalled();
  expect(lost.close).toHaveBeenCalledTimes(1);
});

it("snaps back and reports a server rejection", async () => {
  const { pointer, reducers, close, reject, view } = directDrag();
  reducers.moveCargoContainer.mockRejectedValueOnce(
    new Error("Cargo container revision conflict"),
  );
  pointer("pointerup", 7, 3.5);
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  expect(reject).toHaveBeenCalledWith("Cargo container revision conflict");
  expect(view.clearCargoPreview).toHaveBeenCalled();
});

it("snaps back when the press ended before the editor opened", async () => {
  vi.stubGlobal("window", new EventTarget());
  const { close, reducers, canvas } = (() => {
    const drag = {
      containerId: "hold",
      press: pointerEvent("pointerdown", 3, 1.5),
      current: pointerEvent("pointermove", 7, 3.5),
    };
    const canvas = Object.assign(new EventTarget(), {
      focus: vi.fn(),
      setPointerCapture: vi.fn(() => {
        throw new Error("InvalidStateError");
      }),
      hasPointerCapture: () => false,
      releasePointerCapture: vi.fn(),
    });
    const service = setup({
      canvas: canvas as unknown as HTMLCanvasElement,
      blocked: () => false,
      renderer: () => ({
        clearCargoPreview: vi.fn(),
        previewCargo: vi.fn(() => true),
        cargoRay: () => undefined,
      }),
      drag,
    });
    return { ...service, canvas };
  })();
  canvas.dispatchEvent(pointerEvent("pointerup", 7, 3.5));
  await Promise.resolve();
  expect(close).toHaveBeenCalledTimes(1);
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
});

it("refuses to drag a base carrying a load and explains why", () => {
  const { reject, close, canvas } = directDrag(7, 3.5, (data) =>
    data.ownShipCargoContainers.push({
      ...hold,
      id: "top",
      label: "Top",
      baseZm: 1,
    }),
  );
  expect(canvas.setPointerCapture).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
  expect(reject).toHaveBeenCalledWith(expect.any(String));
});

it("losing window focus cancels a direct cargo drag without writing", () => {
  const { reducers, close } = directDrag();
  window.dispatchEvent(new Event("blur"));
  expect(close).toHaveBeenCalledOnce();
  expect(reducers.moveCargoContainer).not.toHaveBeenCalled();
});
