import { afterEach, expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";
import { buildRooms } from "@sidereal/sim/factory-build";
import { shipToPlanMetres } from "@sidereal/sim/prefab-deck-objects";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  openBuildLineService,
  piecesText,
  priceOf,
  type BuildLineRenderer,
} from "./build-line";

afterEach(() => vi.unstubAllGlobals());
const doc = prefabById("fed.l.bastion")!;
const catalog = "ship-components-v1@4";
const room = buildRooms(doc, prefabComponentCatalogFor(catalog)).find(
  ({ id }) => id === "cargo-s",
)!;

function setup(ingots = 30) {
  const [door] = room.doors;
  const actor = {
    id: "ada",
    shipId: "ship",
    localX: (door!.x0 + door!.x1) / 2,
    localY: (door!.y0 + door!.y1) / 2,
    connected: true,
  };
  const data: Record<string, unknown[]> = {
    ownCharacters: [actor],
    ownConstructionLocation: [
      { characterId: "ada", instanceId: "ship", deckId: "deck" },
    ],
    ownConstructionDecks: [{ id: "deck", elevation: 0 }],
    ownConstructionInstances: [
      {
        id: "ship",
        documentJson: JSON.stringify(
          prefabConstructionDocument(doc, prefabComponentCatalogFor(catalog)),
        ),
      },
    ],
    ownInventoryState: [{ revision: 7n }],
    ownInventoryContainers: [
      { id: "pockets", parentItemId: "", carried: true },
      { id: "locker", parentItemId: "", carried: false },
    ],
    ownInventoryItems: [
      {
        id: "a",
        definitionId: "iron-ingot",
        quantity: ingots,
        containerId: "pockets",
        equipmentSlot: "",
      },
      {
        id: "b",
        definitionId: "iron-ingot",
        quantity: 90,
        containerId: "locker",
        equipmentSlot: "",
      },
    ],
  };
  const buildFactoryLine = vi.fn(async (_: object) => {});
  const unsubscribe = vi.fn();
  const connection = {
    isActive: true,
    db: new Proxy(
      {},
      {
        get: (_, name: string) => ({
          iter: () => (data[name] ?? []).values(),
          onInsert() {},
          onUpdate() {},
          onDelete() {},
          removeOnInsert() {},
          removeOnUpdate() {},
          removeOnDelete() {},
        }),
      },
    ),
    reducers: { buildFactoryLine },
    subscriptionBuilder: () => {
      const builder = {
        onApplied: () => builder,
        subscribe: () => ({ isActive: () => true, unsubscribe }),
      };
      return builder;
    },
  } as unknown as DbConnection;
  const events = new Map<string, (e: object) => void>();
  const listen = {
    addEventListener: (type: string, fn: (e: object) => void) =>
      void events.set(type, fn),
    removeEventListener: (type: string) => void events.delete(type),
  };
  vi.stubGlobal("window", listen);
  const canvas = {
    ...listen,
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => false,
  } as unknown as HTMLCanvasElement;
  const toPlan = shipToPlanMetres(doc);
  const planLine = vi.fn<BuildLineRenderer["planLine"]>();
  let over = false;
  const service = openBuildLineService(connection, vi.fn(), vi.fn(), {
    canvas,
    renderer: () => renderer,
    blocked: () => over,
  });
  /** The pointer is given in metres of the room. */
  const renderer: BuildLineRenderer = {
    cargoRay: (x, y) => {
      const [px, py] = toPlan([room.x0 + x, room.y0 + y]);
      return { origin: [px, py, 5], direction: [0, 0, -1], floor: 0 };
    },
    planLine,
  };
  const buttons = new Map<string, { run: () => void; off: boolean }>();
  const ui = serviceTestUi(
    {
      button: ((
        id: string,
        _label: string,
        _r: unknown,
        run: () => void,
        o?: { disabled?: boolean; description?: string },
      ) => void buttons.set(id, { run, off: !!o?.disabled, ...o })) as never,
    },
    { width: 1280, height: 720 },
  );
  const paint = () => {
    buttons.clear();
    service.display.draw(ui);
    return buttons;
  };
  const point = (type: string, x: number, y: number) =>
    events.get(type)!({
      type,
      button: 0,
      buttons: type === "pointermove" ? 0 : 1,
      pointerId: 1,
      clientX: x,
      clientY: y,
      stopImmediatePropagation() {},
      preventDefault() {},
    });
  const drag = (from: [number, number], to = from) => {
    point("pointerdown", ...from);
    point("pointerup", ...to);
  };
  const said = () =>
    (paint().get("build-commit") as unknown as { description: string })
      .description;
  return {
    data,
    service,
    events,
    planLine,
    paint,
    point,
    drag,
    said,
    buildFactoryLine,
    over: (on: boolean) => (over = on),
  };
}

it("plans a crate and a belt, and sends exactly that", async () => {
  const t = setup();
  t.paint().get("build-tool-crate")!.run();
  t.point("pointermove", 2.1, 2.2);
  expect(t.said()).toContain("Choose a place");
  // It shows under the pointer before anything is chosen.
  expect(t.planLine.mock.lastCall![0]!.add.stores).toMatchObject([
    { x: 2, y: 2, turns: 1 },
  ]);
  // It lies along the wing by itself, and turns from there.
  for (const [shiftKey, turns] of [
    [false, 2],
    [true, 1],
  ] as const) {
    t.events.get("keydown")!({
      code: "KeyR",
      shiftKey,
      stopImmediatePropagation() {},
      preventDefault() {},
    });
    t.paint();
    expect(t.planLine.mock.lastCall![0]!.add.stores[0]!.turns).toBe(turns);
  }
  // Beside the room nothing is wrong with the plan.
  t.point("pointermove", -5, 2.2);
  expect(t.said()).toContain("Choose a place");
  t.drag([2.1, 2.2]);
  t.paint().get("build-tool-belt")!.run();
  t.drag([1.5, 2.5], [1.5, 4.5]);
  t.over(true);
  t.point("pointermove", 1.5, 4.5);
  expect(t.said()).toBe(
    "Fits: 2 belts and a crate. Costs 10 iron ingots. Carried: 30 iron ingots. In crates here: no metal.",
  );
  t.paint().get("build-commit")!.run();
  await Promise.resolve();
  expect(t.buildFactoryLine).toHaveBeenCalledOnce();
  const sent = t.buildFactoryLine.mock.calls[0]![0] as Record<string, unknown>;
  expect(sent).toMatchObject({
    roomId: "cargo-s",
    seenJson: "",
    expectedRevision: 7n,
  });
  expect(JSON.parse(sent.editsJson as string)).toEqual([
    { do: "crate", x: 2, y: 2, turns: 1 },
    { do: "belt", from: [1, 2], to: [1, 4] },
  ]);
  t.service.dispose();
  expect(t.planLine.mock.lastCall).toEqual([undefined]);
  expect(t.events.size).toBe(0);
});

it("lays a belt up to the level that is chosen on the way", () => {
  const t = setup();
  const key = (code: string) =>
    t.events.get("keydown")!({
      code,
      stopImmediatePropagation() {},
      preventDefault() {},
    });
  t.paint();
  t.point("pointerdown", 1.5, 2.5);
  t.point("pointermove", 1.5, 8.5);
  key("KeyF");
  key("KeyF");
  t.paint();
  const plan = t.planLine.mock.lastCall![0]!;
  expect(plan.level).toBe(2);
  expect(plan.add.pieces.filter(({ kind }) => kind === "ramp-up")).toHaveLength(
    2,
  );
  t.point("pointerup", 1.5, 8.5);
  // Around again to the deck.
  key("KeyF");
  t.paint().get("build-tool-splitter")!.run();
  t.drag([2.5, 2.5]);
  t.over(true);
  t.point("pointermove", 2.5, 2.5);
  expect(t.said()).toMatch(/2 ramps or lifts and a splitter/);
  t.paint().get("build-commit")!.run();
  const [sent] = t.buildFactoryLine.mock.calls[0] as [{ editsJson: string }];
  expect(JSON.parse(sent.editsJson)).toEqual([
    { do: "belt", from: [1, 2], to: [1, 8, 2] },
    { do: "splitter", x: 2, y: 2, level: 0, turns: 1 },
  ]);
});

it("counts the metal in the crates of this room, after what is carried", () => {
  const t = setup(5);
  const crate = (x: number, goodsJson: string) => ({
    containerId: String(x),
    deckId: "deck",
    x,
    y: room.y0 + 1,
    goodsJson,
  });
  t.data.ownBuildingMetal = [
    crate(room.x0 + 1, '{"iron-ingot":4}'),
    crate(room.x0 - 9, '{"iron-ingot":90}'),
  ];
  t.paint().get("build-tool-belt")!.run();
  t.drag([1.5, 2.5], [1.5, 10.5]);
  t.over(true);
  t.point("pointermove", 1.5, 4.5);
  expect(t.said()).toBe(
    "Fits: 9 belts. Costs 9 iron ingots. Carried: 5 iron ingots. In crates here: 4 iron ingots.",
  );
  t.over(false);
  t.drag([2.5, 2.5]);
  t.over(true);
  t.point("pointermove", 1.5, 4.5);
  expect(t.said()).toContain("You need 1 iron ingot more");
});

it("says what is missing and what cannot be, and sends neither", () => {
  const t = setup(5);
  t.paint().get("build-tool-crate")!.run();
  t.drag([2, 2]);
  t.over(true);
  t.point("pointermove", 2, 2);
  expect(t.said()).toContain("You need 3 iron ingots more");
  expect(t.paint().get("build-commit")!.off).toBe(true);
  t.over(false);
  // On top of it: red, and not added.
  t.point("pointermove", 2, 3);
  t.paint();
  expect(t.planLine.mock.lastCall![0]!.not.stores).toHaveLength(1);
  t.drag([2, 3]);
  expect(t.paint().get("build-clear")!.off).toBe(false);
  t.paint().get("build-clear")!.run();
  expect(t.paint().get("build-clear")!.off).toBe(true);
});

it("says why nothing can be built outside a cargo room", () => {
  const t = setup();
  Object.assign(t.data.ownCharacters![0]!, { localX: 0, localY: 0 });
  expect(t.said()).toContain("Go into a cargo room");
  t.data.ownConstructionLocation = [];
  expect(t.said()).toContain("Board a ship");
});

it("sets prices against what comes back", () => {
  const draft = {
    cost: { "iron-ingot": 9 },
    back: ["p1", "gift"],
  } as unknown as Parameters<typeof priceOf>[0];
  const paid = { p1: { "iron-ingot": 16, "copper-cathode": 4 } };
  expect(priceOf(draft, paid, [])).toEqual({
    text: "Gives back 7 iron ingots and 4 copper cathodes",
    metal: "Carried: no metal. In crates here: no metal.",
    missing: "",
  });
  expect(piecesText(["belt", "smelter", "belt", "crate"])).toBe(
    "2 belts, a crate and a smelter",
  );
});
