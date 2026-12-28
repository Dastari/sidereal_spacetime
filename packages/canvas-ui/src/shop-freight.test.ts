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
  const hauls = { take: vi.fn(), deliver: vi.fn(), drop: vi.fn() };
  const actions = { store: vi.fn(), load: vi.fn(), hauls, close: vi.fn() };
  const window = createFreightWindow(() => ({ ...view(), ...patch }), actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return { ...f, window, actions };
}

describe("freight window", () => {
  const crate = {
    shipId: "mule",
    stationId: "k",
    ship: "Mule",
    crateId: "hold",
    label: "1 · Large crate",
    revision: "56",
    kg: 3,
    blocked: "",
    goods: [{ key: "iron-ore#G2", quantity: 3 }],
  };
  it.each([
    [320, 568],
    [960, 540],
  ])("reviews a full ship before storing at %d × %d", (w, h) => {
    const f = open(
      { crates: [crate], delivery: { label: "Mule", blocked: true } },
      [w, h],
    );
    f.click("freight-unload");
    const said: string[] = [];
    f.ui.ctx.fillText = ((s: string) => void said.push(s)) as never;
    f.paint();
    expect(said).toContain("3 × Iron ore · G2");
    f.click("freight-back");
    f.paint();
    expect(f.actions.store).not.toHaveBeenCalled();
    f.click("freight-unload");
    f.paint();
    f.click("freight-store");
    expect(f.actions.store).toHaveBeenCalledExactlyOnceWith(crate);
  });
  it("keeps confirmation and cancel in view below a long manifest", () => {
    const f = open(
      { crates: [{ ...crate, goods: Array(24).fill(crate.goods[0]) }] },
      [960, 540],
    );
    f.click("freight-unload");
    f.paint();
    for (const id of ["freight-store", "freight-back"]) {
      const { rect } = f.find(id);
      expect(rect.y + rect.h).toBeLessThanOrEqual(540);
    }
    f.click("freight-store");
    expect(f.actions.store).toHaveBeenCalledOnce();
  });
  it("offers only eligible crates even when nothing is waiting", () => {
    const f = open({
      goods: [],
      crates: [{ ...crate, crateId: "other", blocked: "Sealed" }, crate],
    });
    f.click("freight-mode-waiting");
    f.paint();
    f.click("freight-unload");
    f.paint();
    expect(f.find("freight-review-other").disabled).toBe(true);
    f.click("freight-review-hold");
    f.paint();
    f.click("freight-store");
    expect(f.actions.store).toHaveBeenCalledExactlyOnceWith(crate);
  });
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
  it("shows the server refusal and disables Load for a docked ship without room (#2143)", () => {
    const f = open({
      delivery: {
        label: "Wren",
        blocked: true,
        explanation: "No room aboard WREN",
      },
    });
    const said: string[] = [];
    f.ui.ctx.fillText = ((s: string) => void said.push(s)) as never;
    f.paint();
    expect(said).toContain("No room aboard WREN");
    expect(f.find("freight-load-waiting-0").disabled).toBe(true);
  });
  it("keeps every button inside a phone screen", () => {
    const f = open({}, [320, 568]);
    for (const hit of f.ui.hits.filter((h) => h.id.startsWith("freight-load")))
      expect(hit.rect.x + hit.rect.w).toBeLessThanOrEqual(320);
    expect(f.find("freight-load-waiting-0")).toBeTruthy();
  });
  it("lets a player with several ships here choose which one gets the goods", () => {
    expect(open().ui.hits.some((h) => h.id === "freight-next-ship")).toBe(
      false,
    );
    const choose = vi.fn();
    const f = open(
      {
        delivery: {
          label: "Wren",
          blocked: false,
          choose,
          choices: [
            { label: "Wren", value: "wren", chosen: true },
            { label: "Curlew", value: "curlew", chosen: false },
          ],
        },
      },
      [320, 568],
    );
    expect(f.find("freight-next-ship").label).toContain("MORNING STAR");
    f.click("freight-next-ship");
    f.paint();
    f.click("delivery-options-row-curlew");
    expect(choose).toHaveBeenCalledWith("curlew");
  });
  it("gives out sealed crates, and asks once more before the deposit is lost", () => {
    const f = open({ goods: [] }),
      [iron] = sampleFreight(f.ui).view().hauls,
      { hauls } = f.actions;
    f.click("shop-order-iron-ingot");
    expect(hauls.take).toHaveBeenCalledWith("iron-ingot");
    const mine = (more: object) => {
      const g = open({
        goods: [],
        hauls: [{ ...iron!, state: "mine", ...more }],
      });
      return g;
    };
    const there = mine({ have: iron!.quantity });
    there.click("shop-order-iron-ingot");
    expect(there.actions.hauls.deliver).toHaveBeenCalledWith("iron-ingot");
    const away = mine({ haul: { ...iron!.haul, away: true } });
    expect(away.find("shop-order-iron-ingot").disabled).toBe(true);
    away.click("shop-order-drop-iron-ingot");
    away.paint();
    expect(away.actions.hauls.drop).not.toHaveBeenCalled();
    away.click("shop-order-drop-iron-ingot");
    expect(away.actions.hauls.drop).toHaveBeenCalledWith("iron-ingot");
  });
  it("shows an empty dock without buttons", () => {
    const f = open({ goods: [] });
    expect(f.ui.hits.some((h) => h.id.startsWith("freight-load"))).toBe(false);
  });
});
