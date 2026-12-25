import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawStationRepair, type StationRepair } from "./station-repair";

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

    expect(draw({ ...offer, affordable: 0, credits: 0 })).toContain(
      "You do not have enough credits",
    );
    expect(ui.hits.find((hit) => hit.id === "station-repair")?.disabled).toBe(
      true,
    );
  }
});
