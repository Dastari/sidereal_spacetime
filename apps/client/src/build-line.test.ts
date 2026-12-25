import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import type { DbConnection } from "@sidereal/net";
import { buildRooms } from "@sidereal/sim/factory-build";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";
import { openBuildLineService } from "./build-line";

/** The build window of somebody in the first cargo room of a ship: what it says under
 * a tool before a place is chosen. */
function says(prefabId: string, tool: string, smeltersElsewhere = 0) {
  vi.stubGlobal("window", new EventTarget());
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
    ownCharacters: [{ id: "c", shipId: "s", connected: true, localX, localY }],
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
  const connection = {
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
  let said = "";
  const ui = serviceTestUi({
    button: ((
      id: string,
      _label: string,
      _r: unknown,
      run: () => void,
      o?: { description?: string },
    ) => {
      buttons.set(id, run);
      if (id === "build-commit") said = o?.description ?? "";
    }) as never,
  });
  const { display } = openBuildLineService(connection, vi.fn(), vi.fn(), {
    canvas: new EventTarget() as HTMLCanvasElement,
    renderer: () => undefined,
    blocked: () => false,
  });
  display.draw(ui);
  buttons.get("build-tool-" + tool)!();
  display.draw(ui);
  return said;
}

test("before a place is chosen it says whether room, power or cooling stops a machine", () => {
  expect(says("fed.l.albatross-plan", "smelter")).toMatch(/^Choose a place/);
  expect(says("fed.m.crest-plan", "smelter")).toMatch(
    /^No room for it here: it needs 3 × 2 m and a way to walk up to it\. /,
  );
  expect(says("fed.l.albatross-plan", "smelter", 15)).toMatch(
    /^Not enough cooling: with it the ship gets \d+ kW more heat/,
  );
});
