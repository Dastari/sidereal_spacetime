import { afterEach, describe, expect, it, vi } from "vitest";
import { every } from "@sidereal/content/test-every";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { sampleContraband, sampleLaw } from "./contraband-gallery";
import {
  type ContrabandView,
  createContrabandWindow,
} from "./contraband-window";
import { inventoryIconUrl } from "./inventory";
import { itemDetails } from "./item-details";
import { kitFixture } from "./kit/test-fixture";
import { clockText, createLawWindow, type LawView } from "./law-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const ID = "contraband-bilgefire";
type Size = [number, number];
function place(
  sells: boolean,
  patch: Partial<ContrabandView> = {},
  size: Size = [1280, 720],
) {
  const f = kitFixture(...size);
  vi.stubGlobal("Image", class {});
  const { view } = sampleContraband(f.ui, sells),
    actions = { trade: vi.fn(), close: vi.fn() },
    window = createContrabandWindow(() => ({ ...view(), ...patch }), actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { ...f, window, actions };
}
function law(
  finds: number,
  patch: Partial<LawView> = {},
  size: Size = [1280, 720],
) {
  const f = kitFixture(...size);
  vi.stubGlobal("Image", class {});
  const { view } = sampleLaw(f.ui, finds),
    actions = { answer: vi.fn(), leave: vi.fn(), close: vi.fn() },
    window = createLawWindow(() => ({ ...view(), ...patch }), actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { ...f, window, actions };
}
const sample = (carried: number, left: number) => [
  { definition: inventoryDefinition(ID)!, price: 20, left, carried },
];

describe("a hidden place", () => {
  it("trades one with one press", () =>
    every([true, false], (sells) => {
      const f = place(sells);
      f.click(`contraband-${ID}`);
      expect(f.actions.trade).toHaveBeenCalledWith(ID, sells ? 20 : 48);
    }));
  it("sends nothing while it may not be bought or sold", () =>
    every(
      [
        [true, { connected: false }],
        [true, { balance: 19 }],
        [true, { balance: undefined }],
        [true, { closed: "Nothing here now" }],
        [true, { pending: true }],
        [true, { offers: sample(0, 0) }],
        [false, { offers: sample(0, 6) }],
      ] as const,
      (sells, patch) => {
        const f = place(sells, patch);
        f.click(`contraband-${ID}`);
        expect(f.actions.trade).not.toHaveBeenCalled();
      },
    ));
  it("stays open while a trade runs, and closes otherwise", () => {
    const busy = place(true, { pending: true });
    busy.window.close();
    expect(busy.actions.close).not.toHaveBeenCalled();
    const f = place(true);
    f.window.close();
    expect(f.actions.close).toHaveBeenCalled();
  });
});

describe("the Common Watch", () => {
  const buttons = (f: ReturnType<typeof law>) =>
    f.ui.hits
      .map((h) => h.id)
      .filter((id) => /^law-(hand-over|pay|wait|leave)$/.test(id));
  it("asks only for the goods the first time", () => {
    const f = law(1);
    expect(buttons(f)).toEqual(["law-hand-over"]);
    f.click("law-hand-over");
    expect(f.actions.answer).toHaveBeenCalledWith("hand-over");
  });
  it("offers a fine or a wait after that", () => {
    const f = law(2);
    expect(buttons(f)).toEqual(["law-pay", "law-wait"]);
    f.click("law-pay");
    f.click("law-wait");
    expect(f.actions.answer.mock.calls).toEqual([["pay"], ["wait"]]);
  });
  it("always leaves the wait to who cannot pay", () => {
    const f = law(3, { balance: 2 });
    f.click("law-pay");
    expect(f.actions.answer).not.toHaveBeenCalled();
    f.click("law-wait");
    expect(f.actions.answer).toHaveBeenCalledWith("wait");
  });
  it("sends nothing while a purchase cannot go", () =>
    every(
      [{ here: false }, { connected: false }, { pending: true }],
      (patch) => {
        const f = law(2, patch);
        f.click("law-pay");
        f.click("law-wait");
        expect(f.actions.answer).not.toHaveBeenCalled();
      },
    ));
  it("shows the time that is left, and a way to stop", () => {
    const f = law(2, { waiting: true, waitLeftMs: 64_200 });
    expect(buttons(f)).toEqual(["law-leave"]);
    f.click("law-leave");
    expect(f.actions.leave).toHaveBeenCalled();
    expect([64_200, 5_000, 0].map(clockText)).toEqual(["1:05", "0:05", "0:00"]);
  });
  it("keeps every button inside a phone screen", () => {
    for (const f of [
      law(2, {}, [320, 568]),
      law(2, { waiting: true }, [320, 568]),
    ])
      for (const hit of f.ui.hits.filter((h) => h.id.startsWith("law-"))) {
        expect(hit.rect.x + hit.rect.w).toBeLessThanOrEqual(320);
        expect(hit.rect.y + hit.rect.h).toBeLessThanOrEqual(568);
      }
  });
});

describe("the bottle", () => {
  it("says on its card what it does, what it costs, and where it is banned", () => {
    const d = itemDetails(inventoryDefinition(ID)!);
    expect(d.usable).toBe(true);
    expect(d.description).toContain("Banned at Keystone");
    expect(d.stats.map((s) => [s.label, s.value])).toEqual([
      ["Boost", "1 min 30 s"],
      ["Stuns", "50% shorter"],
      ["Health returns", "50% faster"],
      ["Comedown", "4 min"],
      ["Stuns, comedown", "50% longer"],
      ["Health returns, comedown", "Not at all"],
      ["Reload, comedown", "25% slower"],
      ["Footprint", "1 × 2"],
    ]);
  });
  it("has a picture of its own model", () => {
    expect(inventoryIconUrl(inventoryDefinition(ID)!)).toMatch(
      /\/icons\/bilgefire\.png\?v=/,
    );
  });
});
