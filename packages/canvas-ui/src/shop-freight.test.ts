import { afterEach, describe, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createFreightWindow, type FreightView } from "./shop-freight";
import { sampleFreight } from "./shop-gallery";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function open(
  patch: Partial<FreightView> = {},
  size: [number, number] = [1280, 720],
) {
  const f = kitFixture(...size);
  vi.stubGlobal("Image", class {});
  const { view } = sampleFreight(f.ui, "Morning Star");
  const actions = { load: vi.fn(), close: vi.fn() };
  const window = createFreightWindow(() => ({ ...view(), ...patch }), actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { ...f, window, actions };
}

describe("freight window", () => {
  it("loads the goods whose button is pressed", () => {
    const f = open();
    f.click("freight-load-waiting-1");
    expect(f.actions.load).toHaveBeenCalledWith("waiting-1");
  });
  it.each([
    { ship: undefined },
    { connected: false },
    { closed: "Closed" },
    { pending: true },
  ])("sends nothing with %o", (patch) => {
    const f = open(patch);
    f.click("freight-load-waiting-0");
    expect(f.actions.load).not.toHaveBeenCalled();
  });
  it("keeps every button inside a phone screen", () => {
    const f = open({}, [320, 568]);
    for (const hit of f.ui.hits.filter((h) => h.id.startsWith("freight-load")))
      expect(hit.rect.x + hit.rect.w).toBeLessThanOrEqual(320);
    expect(f.find("freight-load-waiting-0")).toBeTruthy();
  });
  it("shows an empty dock without buttons", () => {
    const f = open({ goods: [] });
    expect(f.ui.hits.some((h) => h.id.startsWith("freight-load"))).toBe(false);
  });
});
