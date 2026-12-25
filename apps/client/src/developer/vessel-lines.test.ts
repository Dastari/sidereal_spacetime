/** Under the floor of a ship design (#876): every line is a step of the draft. */
import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "@sidereal/canvas-ui/test-fixture";
import { EDITABLE_PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  designLines,
  editDesignLines,
  type VesselLineCommand,
} from "@sidereal/sim/vessel-lines";
import { createDesignLines, designControl, unjoined } from "./vessel-lines";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const catalog = defaultPrefabComponentCatalog(),
  WREN = EDITABLE_PREFAB_SHIPS.find(({ id }) => id === "fed.s.wren-plan")!;

test("a designer lays a line from machine to machine, and is told why one has to stay", () => {
  let doc = WREN,
    undo: (() => void) | undefined;
  const sent: VesselLineCommand[] = [],
    close = vi.fn(),
    // Between the bars of developer mode, on a small screen.
    room = { x: 0, y: 52, w: 960, h: 460 },
    lines = createDesignLines({
      ...{ catalog, close, document: () => doc, busy: () => false },
      ...{ undo: () => undo, changed: () => {}, bounds: () => room },
      step(command) {
        sent.push(command);
        const done = editDesignLines(doc, command, catalog);
        if ("refusal" in done) throw new Error(done.refusal);
        const before = doc;
        doc = done.document;
        undo = () => void (doc = before);
      },
    }),
    f = kitFixture(960, 540),
    text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    text.mockClear();
    lines.draw(f.ui);
  };
  f.paint();
  const said = () => text.mock.calls.map(([line]) => line).join(" ");
  // No tabs and nothing to pay: only the floor.
  expect(f.has("control-tab-Machines")).toBe(false);
  expect(f.has("control-lay-save")).toBe(false);
  expect(said()).toContain("The standard lines");
  for (const { id, rect } of f.ui.hits)
    if (id?.startsWith("control-")) {
      expect(rect.y, id).toBeGreaterThanOrEqual(room.y);
      expect(rect.y + rect.h, id).toBeLessThanOrEqual(room.y + room.h);
    }

  // A phone held sideways: the buttons stand beside the map.
  const above = room.h;
  room.h = 310;
  f.paint();
  const stacked = ["undo", "standard", "cancel"].map(
    (id) => f.find(`control-lay-${id}`).rect.x,
  );
  expect(new Set(stacked).size).toBe(1);
  room.h = above;
  f.paint();

  const [a, b] = designLines(WREN, catalog.revision).routes.filter(
    (r) => r.networkKind === "power",
  );
  f.click(`control-node-${a!.toNodeId}`);
  f.click(`control-node-${b!.toNodeId}`);
  expect(sent).toEqual([
    {
      ...{ do: "lay-line", kind: "power", corners: [] },
      ...{ from: a!.toNodeId, to: b!.toNodeId },
    },
  ]);
  expect(said()).toContain("run on these lines");
  // The same once more is refused here and never sent.
  f.click(`control-node-${a!.toNodeId}`);
  f.click(`control-node-${b!.toNodeId}`);
  expect(sent).toHaveLength(1);
  expect(said()).toContain("joined already");
  f.click("control-lay-undo");
  expect(doc).toBe(WREN);
  f.click("control-lay-cancel");
  expect(close).toHaveBeenCalled();
});

test("the standard lines reach every machine, and say under which rooms they run", () => {
  const { runs, entries } = designControl(WREN, catalog);
  expect(entries.flatMap(({ missing }) => missing)).toEqual([]);
  expect(runs.some(({ under }) => under)).toBe(true);
  expect(unjoined(WREN, catalog)).toEqual([]);
});
