import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  createRepairWindow,
  drawStationRepair,
  type RepairDeskView,
  type StationRepair,
} from "./station-repair";

const offer: StationRepair = {
  ...{ stationId: "keystone", stationName: "Keystone", seconds: 250 },
  ...{ repairs: 9, possible: 8, possibleCredits: 1840 },
  ...{ affordable: 6, credits: 1460, short: ["glass"] },
  goods: [{ name: "alloy sheet", quantity: 86 }],
};
test("the station says what it mends, for how much and with what, before anything is paid", () => {
  for (const [w, h] of [
    [1280, 720],
    [390, 844],
  ] as const) {
    const { ui } = kitFixture(w, h);
    const words: string[] = [];
    Object.assign(ui.ctx, { fillText: (s: string) => void words.push(s) });
    const pay = vi.fn(),
      draw = (s: StationRepair) => {
        ui.hits = [];
        words.length = 0;
        const height = drawStationRepair(
          ui,
          { x: 10, y: 0, w: Math.min(740, w - 20) },
          s,
          pay,
        );
        expect(height).toBeLessThan(260);
        return words.join(" ").replace(/\s+/g, " ");
      };
    const text = draw(offer);
    for (const part of [
      "6 of 9 repairs",
      "1,460 cr",
      "86 alloy sheet",
      "8 of 9 repairs would cost 1,840 cr",
      "glass",
    ])
      expect(text).toContain(part);
    ui.hits.find((hit) => hit.id === "station-repair")!.action!();
    expect(pay).toHaveBeenCalledOnce();

    expect(text).not.toContain("Hands can patch");
    const poor = draw({ ...offer, affordable: 0, credits: 0 });
    expect(poor).toContain("You do not have enough credits");
    // There is always a way on.
    expect(poor).toContain("Hands can patch a broken part for nothing");
    expect(ui.hits.find((hit) => hit.id === "station-repair")?.disabled).toBe(
      true,
    );
  }
});

test("the bench of the own hangar takes the price it shows, and says when nothing is left to do", () => {
  for (const [w, h] of [
    [1280, 720],
    [390, 844],
    [667, 375],
  ] as const) {
    const { ui } = kitFixture(w, h),
      words: string[] = [],
      pay = vi.fn(),
      close = vi.fn();
    Object.assign(ui.ctx, { fillText: (s: string) => void words.push(s) });
    let view: RepairDeskView = {
      ...{ ship: "Wren", offer, connected: true, pending: false },
    };
    const desk = createRepairWindow(() => view, { pay, close }),
      draw = () => {
        ui.hits = [];
        words.length = 0;
        desk.draw(ui);
        return words.join(" ").replace(/\s+/g, " ");
      };
    draw();
    draw();
    expect(ui.hits.map((hit) => hit.label).join()).toContain("Repair WREN");
    ui.hits.find((hit) => hit.id === "station-repair")!.action!();
    expect(pay).toHaveBeenCalledExactlyOnceWith(offer.credits);
    view = { ...view, offer: undefined, working: true };
    expect(draw()).toContain("drones are at work");
    view = { ...view, working: false };
    expect(draw()).toContain("nothing to repair");
    view = { ...view, pending: true };
    desk.close();
    expect(close).not.toHaveBeenCalled();
  }
});
