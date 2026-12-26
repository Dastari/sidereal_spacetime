import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawHangarPanel,
  hangarPanelHeight,
  type HangarPanelState,
} from "./hangar-panel";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const mine = { shipId: "a", shipName: "Wren", enters: true },
  person = (id: string) => ({ id, name: `Guest ${id}` });

it("is not there while the player stands at the lock alone", () => {
  const own = { shipId: "a", waiting: [], guests: [] };
  expect(hangarPanelHeight({ hangars: [mine], own })).toBe(0);
});

it("lets people in and shuts them out by name, and chooses the hangar", () => {
  const choose = vi.fn(),
    letIn = vi.fn(),
    state: HangarPanelState = {
      hangars: [
        mine,
        { shipId: "b", shipName: "Heron", ownerName: "Guest 9", enters: false },
      ],
      own: { shipId: "a", waiting: [person("1")], guests: [person("2")] },
    },
    area = { x: 20, y: 10, w: 260, h: 0 };
  kit.ui.draw = () =>
    void drawHangarPanel(kit.ui, area, state, { choose, letIn });
  kit.paint();
  kit.click("hangar-in-1");
  kit.click("hangar-out-2");
  expect(letIn.mock.calls).toEqual([
    ["a", "1", true],
    ["a", "2", false],
  ]);
  // Not into the one where the lock leads already.
  kit.click("hangar-into-a");
  kit.click("hangar-into-b");
  expect(choose.mock.calls).toEqual([["b"]]);
  const last = kit.find("hangar-out-2").rect;
  expect(last.y + last.h).toBeLessThanOrEqual(
    area.y + hangarPanelHeight(state),
  );
});
