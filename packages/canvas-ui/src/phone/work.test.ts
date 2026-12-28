import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBuildLineView, type BuildLineState } from "../build-line";
import { kitFixture } from "../kit/test-fixture";
import { drawSlotPlan, slotPlanHeight } from "../slot-plan";
import { drawPartRepair } from "../ship-part-repair";
import * as phone from "./index";

/** The phone layout belongs to a small screen that is touched. */
beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("separates placement from review and refuses a changed plan", () => {
  const f = kitFixture(390, 844);
  f.ui.phone = phone;
  const build = vi.fn();
  let state: BuildLineState = {
    tools: [{ id: "belt", name: "Belt", icon: "move", text: "1 iron ingot" }],
    selected: "belt",
    choose: vi.fn(),
    note: "Room",
    status: "Fits",
    tone: "ok",
    price: "1 ingot",
    metal: "2 ingots",
    planned: true,
    plan: "a",
    canBuild: true,
    pending: false,
    level: { name: "Level 1", text: "On the deck", next: vi.fn() },
    turn: vi.fn(),
    clear: vi.fn(),
    build,
  };
  const view = createBuildLineView(() => state, vi.fn());
  f.ui.draw = () => view.draw(f.ui);
  f.paint();
  expect(f.ui.allowScenePointer).toBe(true);
  f.click("build-tools");
  expect(f.ui.allowScenePointer).toBe(false);
  f.click("build-tool-belt");
  f.click("build-review");
  expect(f.ui.allowScenePointer).toBe(false);
  const commit = f.find("build-commit").action;
  state = { ...state, plan: "b" };
  commit!();
  expect(build).not.toHaveBeenCalled();
  f.paint();
  f.click("build-commit");
  expect(build).toHaveBeenCalledOnce();
});
it("pages the cargo grid by whole thumb targets and preserves repair actions", () => {
  const f = kitFixture(390, 844),
    work = vi.fn(),
    move = vi.fn();
  f.ui.phone = phone;
  const p = {
    id: "slots",
    columns: 12,
    rows: 3,
    items: [{ id: "one", label: "Box", x: 0, y: 0, w: 1, h: 1, turns: 0 }],
    selected: "one",
    select: vi.fn(),
    move,
  };
  f.ui.draw = () => {
    const h = slotPlanHeight(354, p, true);
    drawSlotPlan(f.ui, { x: 18, y: 40, w: 354, h }, p);
    drawPartRepair(
      f.ui,
      { x: 18, y: 40 + h, w: 354 },
      {
        targetId: "engine",
        condition: 0,
        distanceM: 1,
        reachM: 2,
        kitsNeeded: 1,
        kitsHave: 0,
        patchS: 2,
        repairS: 4,
      },
      { ready: true, work },
    );
  };
  f.paint();
  expect(f.find("slots-one").rect.w).toBe(48);
  f.click("slots-pan-1");
  f.click("slots");
  expect(move.mock.calls[0]![1]).toBeGreaterThanOrEqual(3);
  expect(f.find("patch-by-hand-engine").rect.h).toBe(48);
  f.click("patch-by-hand-engine");
  expect(work).toHaveBeenCalledWith("engine", false);
});
