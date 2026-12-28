import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import type { DbConnection } from "@sidereal/net";
import { buildRooms } from "@sidereal/sim/factory-build";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";
import { gameAudio } from "./game-audio";
vi.mock("./game-audio", () => ({
  gameAudio: { prepare: vi.fn(), play: vi.fn() },
}));
import { openBuildLineService } from "./build-line";

/** The build window of somebody in the first cargo room of a ship: what it says under
 * a tool before a place is chosen, and after clicks on cells of the room. */
function says(prefabId: string, tool: string, smeltersElsewhere = 0) {
  return openIn(prefabId, tool, smeltersElsewhere).said();
}
function openIn(
  prefabId: string,
  tool: string,
  smeltersElsewhere = 0,
  outside?: { group: string; highestPlan: string },
) {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
    },
  );
  const document = prefabById(prefabId)!,
    catalog = "ship-components-v1@4";
  const room = buildRooms(document, prefabComponentCatalogFor(catalog))[0]!;
  const [localX, localY] = [(room.x0 + room.x1) / 2, (room.y0 + room.y1) / 2];
  const layout = {
    bounds: { x0: 0, y0: 0, x1: 1, y1: 1 },
    pieces: [],
    walls: [],
    walkways: [],
    stores: [],
    machines: Array.from({ length: smeltersElsewhere }, (_, i) => ({
      ...{ id: "m" + i, facility: "smelter", size: "sm" },
      ...{ x: 0, y: 0, turns: 0 },
    })),
  };
  const rows: Record<string, unknown[]> = {
    ownInventoryState: [{ revision: 2n }],
    ownBuildingMetal:
      tool === "crate"
        ? []
        : [
            {
              deckId: "d",
              x: localX,
              y: localY,
              goodsJson: JSON.stringify({ "iron-ingot": 100 }),
            },
          ],
    ownCharacters: [
      {
        id: "c",
        shipId: "s",
        connected: true,
        localX: outside ? room.x0 - 100 : localX,
        localY,
      },
    ],
    ownHullPlans: outside
      ? [{ highestPlan: outside.highestPlan, canUseAboveS: true }]
      : [],
    ownConstructionLocation: [
      { characterId: "c", instanceId: "s", deckId: "d" },
    ],
    ownConstructionDecks: [{ id: "d", elevation: 0 }],
    ownConstructionInstances: [
      {
        id: "s",
        documentJson: JSON.stringify({ prefab: { document, catalog } }),
      },
    ],
    visibleFactoryLines: [
      {
        id: "s/far",
        instanceId: "s",
        deckId: "d",
        x: -500,
        y: 0,
        layoutJson: JSON.stringify(layout),
      },
    ],
  };
  const subscription = {
    onApplied: () => subscription,
    subscribe: () => ({ isActive: () => false }),
  };
  const submit = vi.fn(async () => {});
  const connection = {
    reducers: { buildFactoryLine: submit },
    isActive: true,
    subscriptionBuilder: () => subscription,
    db: new Proxy(
      {},
      {
        get: (_, name: string) => ({
          iter: () => rows[name] ?? [],
          onInsert() {},
          onUpdate() {},
          onDelete() {},
        }),
      },
    ),
  } as unknown as DbConnection;
  const buttons = new Map<string, () => void>();
  let said = "",
    bill = "";
  const ui = serviceTestUi({
    button: ((
      id: string,
      _label: string,
      _r: unknown,
      run: () => void,
      o?: { description?: string },
    ) => {
      buttons.set(id, run);
      if (id === "build-tool-" + tool) bill = o?.description ?? "";
      if (id === "build-commit") said = o?.description ?? "";
    }) as never,
  });
  const canvas = Object.assign(new EventTarget(), {
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => false,
  }) as unknown as HTMLCanvasElement;
  const zero = prefabToShipMetres(document)([0, 0]);
  const { display } = openBuildLineService(connection, vi.fn(), vi.fn(), {
    canvas,
    renderer: () => ({
      // Straight down, with the pointer in metres of the ship.
      cargoRay: (x, y) => ({
        origin: [y - zero[1], zero[0] - x, 10],
        direction: [0, 0, -1],
        floor: 0,
      }),
      planLine() {},
    }),
    blocked: () => false,
  });
  display.draw(ui);
  if (!buttons.has("build-tool-" + tool)) {
    buttons.get("build-group-" + (outside?.group ?? "Small"))!();
    display.draw(ui);
  }
  buttons.get("build-tool-" + tool)!();
  const read = () => (display.draw(ui), said);
  /** The mouse in a cell of the room, counted from its corner. */
  const mouse = (type: string, cx: number, cy: number) =>
    canvas.dispatchEvent(
      Object.assign(new Event("pointer" + type, { cancelable: true }), {
        ...{ button: 0, buttons: 0, pointerId: 1, pointerType: "mouse" },
        clientX: Math.ceil(room.x0) + cx + 0.5,
        clientY: Math.ceil(room.y0) + cy + 0.5,
      }),
    );
  return {
    said: read,
    bill: () => (display.draw(ui), bill),
    mouse,
    submit,
    commit: () => buttons.get("build-commit")!(),
  };
}

test("a piece just placed is not called wrong until the mouse has moved on", () => {
  const { said, mouse } = openIn("fed.l.albatross-plan", "crate");
  mouse("move", 3, 3);
  expect(said()).toMatch(/^It fits here/);
  mouse("down", 3, 3);
  mouse("up", 3, 3);
  expect(said()).toMatch(/^You need 8 iron ingots more/);
  mouse("move", 4, 3);
  mouse("move", 3, 3);
  expect(said()).toMatch(/^Another machine or crate stands there/);
});

test("an empty hold explains which crates supply building metal", () => {
  expect(says("fed.l.albatross-plan", "crate")).toContain(
    "your bag, a line crate or a crate fully on this hold’s cargo grid",
  );
  expect(says("fed.l.albatross-plan", "smelter")).toContain("In crates");
});

test("before a place is chosen it says whether room, power or cooling stops a machine", () => {
  expect(says("fed.l.albatross-plan", "smelter")).toMatch(/^Choose a place/);
  expect(says("fed.m.crest-plan", "smelter")).toMatch(
    /^No room for it here: it needs 3 × 2 m and a way to walk up to it\. /,
  );
  expect(says("fed.l.albatross-plan", "smelter", 15)).toMatch(
    /^Not enough cooling: with it there is \d+ kW more heat/,
  );
});

test.each([
  ["belt", "snap"],
  ["splitter", "gate"],
  ["merger", "merge"],
])(
  "acknowledges a %s once after the server accepts the layout",
  async (tool, cue) => {
    vi.mocked(gameAudio.play).mockClear();
    const { mouse, submit, commit, said } = openIn(
      "fed.l.albatross-plan",
      tool,
    );
    mouse("down", 3, 3);
    mouse("up", tool === "belt" ? 6 : 3, 3);
    // It can be built, but it leads nowhere yet.
    expect(said()).toMatch(/^It fits, but a belt still ends at nothing/);
    commit();
    expect(submit).toHaveBeenCalledOnce();
    expect(gameAudio.play).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(gameAudio.play).toHaveBeenCalledExactlyOnceWith(cue, 0.52);
    await Promise.resolve();
    expect(said()).toMatch(/^Built: /);
  },
);

test("a refused belt plan never sounds built", async () => {
  vi.mocked(gameAudio.play).mockClear();
  const { mouse, submit, commit, said } = openIn(
    "fed.l.albatross-plan",
    "belt",
  );
  mouse("down", 3, 3);
  mouse("up", 6, 3);
  expect(said()).toMatch(/^It fits/);
  submit.mockRejectedValueOnce(new Error("changed"));
  commit();
  await Promise.resolve();
  expect(submit).toHaveBeenCalledOnce();
  expect(gameAudio.play).not.toHaveBeenCalled();
});

test("outside the hold a bank still shows the hull plan it needs", () => {
  const aboard = (highestPlan: string) =>
    openIn("fed.l.albatross-plan", "largeSmelter", 0, {
      group: "Large",
      highestPlan,
    }).said();
  expect(aboard("S")).toContain("Unlock hull plan L at the Ship Hall");
  expect(aboard("L")).toContain("Go into a cargo room");
});

test("outside the starter hold the heavy fabricator flags the footprint before buying metal", () => {
  const aboard = (prefab: string, tool: string) =>
    openIn(prefab, tool, 0, { group: "Small", highestPlan: "S" }).said();
  expect(aboard("fed.s.wren-plan", "heavyFabricator")).toContain(
    "No hold fits 5 × 3 m.",
  );
  expect(aboard("fed.s.wren-plan", "smelter")).toContain(
    "Go into a cargo room",
  );
  expect(aboard("fed.l.albatross-plan", "heavyFabricator")).toContain(
    "Go into a cargo room",
  );
});

test("machine bills name the goods to buy even before entering the hold", () => {
  const build = openIn("fed.s.wren-plan", "heavyFabricator", 0, {
    group: "Small",
    highestPlan: "S",
  });
  expect(build.bill()).toContain("62 iron ingots, 16 copper cathodes");
});
