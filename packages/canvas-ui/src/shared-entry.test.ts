import { afterEach, describe, it, expect, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawSharedEntry,
  sharedEntryHeight,
  type SharedEntryState,
} from "./shared-entry";
const base: SharedEntryState = {
  admitted: false,
  ready: true,
  canJoin: true,
  pending: false,
  contactCount: 0,
  message: "",
  reviewRequired: false,
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function draw(patch: Partial<SharedEntryState> = {}, brief = false) {
  const f = kitFixture(320, 400);
  const text = vi.spyOn(f.ui, "text");
  const actions = { join: vi.fn(), review: vi.fn() };
  const state = { ...base, ...patch };
  let height = 0;
  f.ui.draw = () => {
    text.mockClear();
    height = drawSharedEntry(
      f.ui,
      { x: 0, y: 0, w: 262 },
      state,
      actions,
      brief,
    );
  };
  f.paint();
  const copy = text.mock.calls.map(([line]) => line).join("");
  return { ...f, actions, height, copy, state };
}
describe("shared-system navigation action", () => {
  it("does not join on painting and gives the explicit action a relocation explanation", () => {
    const f = draw();
    expect(f.actions.join).not.toHaveBeenCalled();
    expect(f.copy).toContain("Move this ship");
    f.click("shared-world-join");
    expect(f.actions.join).toHaveBeenCalledOnce();
  });
  it.each([
    { ready: false },
    { canJoin: false },
    { pending: true },
    { reviewRequired: true },
  ])("disables unsafe or duplicate entry %j", (patch) => {
    const f = draw(patch);
    f.click("shared-world-join");
    expect(f.actions.join).not.toHaveBeenCalled();
  });
  it("offers a separate explicit review after a stale journal", () => {
    const f = draw({ reviewRequired: true });
    f.click("shared-world-review");
    expect(f.actions.review).toHaveBeenCalledOnce();
  });
  it("shows only the review when brief, since joining has to wait for it", () => {
    const f = draw({ reviewRequired: true }, true);
    expect(f.has("shared-world-join")).toBe(false);
    f.click("shared-world-review");
    expect(f.actions.review).toHaveBeenCalledOnce();
  });
  it("shows accepted contacts without a second join button", () => {
    const f = draw({ admitted: true, contactCount: 2 });
    expect(f.copy).toBe("Shared system · 2 nearby ships");
    expect(f.has("shared-world-join")).toBe(false);
  });
  it("keeps the reason and the button when brief, at the height it measures", () => {
    const patch = { canJoin: false, message: "Return from review first." };
    const full = draw(patch);
    const brief = draw(patch, true);
    expect(brief.height).toBeLessThan(full.height);
    expect(brief.copy).toContain("Return from review first.");
    expect(brief.copy).not.toContain("Move this ship");
    for (const f of [full, brief]) {
      expect(sharedEntryHeight(f.ui, 262, f.state, f === brief)).toBe(f.height);
      const { y, h } = f.find("shared-world-join").rect;
      expect(y + h).toBeLessThan(f.height);
    }
  });
});
