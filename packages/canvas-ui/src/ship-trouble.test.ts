import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawShipTrouble,
  SHIP_TROUBLE_LINE_H,
  type ShipTrouble,
} from "./ship-trouble";

const fault = (id: string, patch?: string): ShipTrouble => ({
  id,
  icon: "hull",
  title: `${id} is broken`,
  detail: "port side",
  danger: id === "worst",
  patch,
});
const items = [
  fault("worst", "cell-1"),
  fault("next"),
  fault("third"),
  fault("last"),
];
const area = { x: 12, y: 60, w: 900, h: 400 };

test("the damage plate offers a patch only in reach, keeps the worst on top and shows the work", () => {
  const { ui } = kitFixture();
  const words = vi.spyOn(ui, "text");
  const patch = vi.fn(),
    cancel = vi.fn(),
    open = vi.fn(),
    order = vi.fn();
  const draw = (state: Parameters<typeof drawShipTrouble>[2], h = area.h) => {
    ui.hits = [];
    words.mockClear();
    const r = drawShipTrouble(
      ui,
      { ...area, h },
      state,
      { patch, cancel, open, drones: order },
      1000,
    );
    return { r, ids: ui.hits.map((hit) => hit.id) };
  };

  expect(draw({ items: [] }).r).toBeUndefined();

  const full = draw({ items });
  expect(full.ids).toEqual(["patch-worst", "ship-trouble-more"]);
  ui.hits[0]!.action?.();
  expect(patch).toHaveBeenCalledWith("cell-1");

  // Out of reach it says that hands can do it.
  draw({ items: [{ ...fault("worst"), far: true }] });
  expect(words.mock.calls.map(([text]) => text)).toContain("Go close to patch");

  // Little room: fewer rows, and the plate stays inside.
  const small = draw({ items }, 130);
  expect(small.r!.h).toBeLessThanOrEqual(130);
  expect(small.ids).toContain("patch-worst");

  // One pair of hands: no second patch while one is going on.
  const work = { label: "Patching", startedAt: 0, finishAt: 5000 };
  expect(draw({ items, work }).ids).toEqual([
    "repair-cancel",
    "ship-trouble-more",
  ]);
  // Drones have a row of their own, also when only the worst fault still fits.
  const drones = { title: "Repair drones", detail: "Ready", order: "send" };
  const sent = draw({ items, drones } as never, 170);
  expect(sent.r!.h).toBeLessThanOrEqual(170);
  expect(sent.ids).toEqual([
    "patch-worst",
    "repair-drones",
    "ship-trouble-more",
  ]);
  ui.hits[1]!.action?.();
  expect(order).toHaveBeenCalledWith("send");
  // What they wait for is read to its end, in more lines than one.
  const short = draw({ items, drones } as never).r!.h,
    detail =
      "1124 Security officer gloves and 24 more — craft from Armour lining and Pressure seal, by hand or in a workshop of the station.";
  expect(
    draw({ items, drones: { ...drones, detail, waiting: true } } as never).r!.h,
  ).toBeGreaterThan(short);
  const read = words.mock.calls.map(([text]) => text).join(" ");
  expect(read.replace(/\s+/g, " ")).toContain(detail);
  // The end of the work stays readable after the last fault is gone.
  const ended = { at: 900, text: "Repair finished", good: true };
  expect(draw({ items: [], ended }).r).toBeDefined();
  expect(draw({ items: [], ended: { ...ended, at: -9000 } }).r).toBeUndefined();
});

test("on a narrow screen it is one line with the worst fault, its patch, and a tap for the list", () => {
  const { ui } = kitFixture(),
    words = vi.spyOn(ui, "text"),
    patch = vi.fn(),
    set = vi.fn();
  const draw = (open: boolean, more = {}) => {
    ui.hits = [];
    words.mockClear();
    const r = drawShipTrouble(
      ui,
      area,
      { items, ...more },
      { patch, cancel: vi.fn(), fold: { open, set } },
      1000,
    )!;
    return {
      r,
      ids: ui.hits.map((hit) => hit.id),
      said: words.mock.calls.map(([text]) => text).join(" "),
    };
  };
  const line = draw(false);
  expect(line.r.h).toBe(SHIP_TROUBLE_LINE_H);
  expect(line.ids).toEqual(["ship-trouble-fold", "patch-worst"]);
  expect(line.said).toContain("worst is broken");
  expect(line.said).toContain("+3");
  ui.hits[1]!.action?.();
  expect(patch).toHaveBeenCalledWith("cell-1");
  ui.hits[0]!.action?.();
  expect(set).toHaveBeenLastCalledWith(true);

  // The work of one's own hands is told there too; to stop it, open the list.
  const work = { label: "Patching", startedAt: 0, finishAt: 5000 };
  const busy = draw(false, { work });
  expect(busy.said).toContain("Patching · 4 s");
  expect(busy.ids).toEqual(["ship-trouble-fold"]);

  const list = draw(true, { work });
  expect(list.r.h).toBeGreaterThan(150);
  expect(list.ids).toContain("repair-cancel");
  ui.hits[0]!.action?.();
  expect(set).toHaveBeenLastCalledWith(false);
});

test("quick pay wraps the shortage and passes the displayed limit on a phone", () => {
  const { ui } = kitFixture(320, 568),
    words = vi.spyOn(ui, "text"),
    drones = vi.fn(),
    detail = "33 of 35 repairs. 2 left out. Short of copper cathode.";
  drawShipTrouble(
    ui,
    { ...area, w: 286 },
    {
      items,
      drones: { title: "Partial repair", detail, order: "pay", credits: 10281 },
    },
    { drones, fold: { open: true, set() {} } },
  );
  const button = ui.hits.find((h) => h.id === "repair-drones")!;
  expect(
    words.mock.calls
      .map(([text]) => text)
      .join(" ")
      .replace(/\s+/g, " "),
  ).toContain(detail);
  expect(button.label).toContain("10,281 cr");
  button.action!();
  expect(drones).toHaveBeenCalledExactlyOnceWith("pay", 10281);
});
