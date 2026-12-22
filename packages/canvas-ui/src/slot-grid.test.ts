import { expect, test, vi } from "vitest";
import type { CanvasUI } from "./toolkit";
import {
  drawSlotInventory,
  heldStack,
  slotGrid,
  slotRefusal,
  SLOT_ACCEPT,
  SLOT_REJECT,
  type TransferSlot,
} from "./slot-grid";
const iron = { id: "a", definitionId: "iron", quantity: 4, tags: ["ore"] };
function fixture() {
  const strokes: string[] = [];
  const ctx = new Proxy(
    {
      strokeStyle: "",
      stroke() {
        strokes.push(this.strokeStyle);
      },
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
    },
    { get: (o, k) => Reflect.get(o, k) ?? vi.fn() },
  );
  const ui = {
    ctx,
    hits: [],
    hover: "",
    invalidate: vi.fn(),
  } as unknown as CanvasUI;
  const send = vi.fn();
  const source: TransferSlot = {
    id: "bag",
    label: "Bag",
    draggable: true,
    stack: iron,
  };
  const dest: TransferSlot = {
    id: "ore",
    label: "Smelter",
    allow: ["iron"],
    receive: send,
  };
  const draw = () => {
    ui.hits.length = 0;
    strokes.length = 0;
    for (const [i, slot] of [source, dest].entries())
      drawSlotInventory(
        ui,
        { x: i * 110, y: 0 },
        { columns: 1, rows: 1, scale: 1.5 },
        () => slot,
      );
  };
  draw();
  return { source, dest, ui, send, strokes, draw };
}
test("scale and gutters apply to the same row and column addresses as hit rectangles", () => {
  const g = slotGrid(
    { x: 6, y: 9 },
    { rows: 2, columns: 3, gap: 4, scale: 1.5 },
  );
  expect(g.rect).toEqual({ x: 6, y: 9, w: 228, h: 150 });
  expect(g.at(2, 1)).toEqual({ x: 162, y: 87, w: 72, h: 72 });
  expect(() => g.at(3, 0)).toThrow();
  for (const scale of [0, NaN, -1, Infinity])
    expect(() =>
      slotGrid({ x: 0, y: 0 }, { rows: 1, columns: 1, scale }),
    ).toThrow();
});
test("deny overrides allow, typed filters compose with live rules", () => {
  expect(slotRefusal(iron, { allow: ["iron"], deny: ["iron"] })).toBeTruthy();
  expect(slotRefusal(iron, { allow: [] })).toBeTruthy();
  expect(slotRefusal(iron, { requireTag: "ore" })).toBeUndefined();
  expect(slotRefusal(iron, { requireTag: "gas" })).toBeTruthy();
  expect(slotRefusal(iron, { reason: () => "Full" })).toBe("Full");
});
test("independent windows share one drag and only the receiving host can change contents", () => {
  const { ui, draw, strokes, send, source } = fixture();
  const hit = ui.hits[0];
  hit.drag!(9, 0);
  draw();
  expect(strokes).toContain(SLOT_ACCEPT);
  hit.drop!(181, 71);
  hit.drop!(181, 71);
  expect(send).toHaveBeenCalledExactlyOnceWith(iron);
  expect(source.stack).toEqual(iron);
  expect(heldStack(ui)).toBeUndefined();
});
test.each(["disabled", "rejected", "cancelled", "hidden", "replaced", "edge"])(
  "no transfer when %s",
  (kind) => {
    const { ui, draw, strokes, send, source, dest } = fixture();
    const hit = ui.hits[0];
    hit.drag!(9, 0);
    ui.hover = dest.id;
    if (kind === "disabled") dest.disabled = true;
    if (kind === "rejected") dest.deny = ["iron"];
    if (kind === "cancelled") hit.cancel!();
    if (kind === "replaced") source.stack = { ...iron, id: "b" };
    draw();
    if (kind === "disabled") expect(strokes).toContain(SLOT_REJECT);
    if (kind === "rejected") expect(strokes).toContain(SLOT_REJECT);
    if (kind === "hidden") ui.hits.push({ ...ui.hits[1], id: "modal" });
    hit.drop!(kind === "edge" ? 182 : 120, 11);
    expect(send).not.toHaveBeenCalled();
    expect(heldStack(ui)).toBeUndefined();
  },
);
test("a stack of ore uses one cell next to a single multi-cell tool, at any scale", () => {
  const { ui, send } = fixture();
  const cells = [
    { ...iron, quantity: 64 },
    { ...iron, id: "tool", definitionId: "scanner", height: 2 },
    undefined,
    undefined,
    undefined,
    undefined,
  ];
  ui.hits.length = 0;
  drawSlotInventory(
    ui,
    { x: 0, y: 0 },
    { rows: 2, columns: 3, scale: 1.5, gap: 4 },
    (i) => ({
      id: "s" + i,
      label: "slot",
      stack: cells[i],
      draggable: true,
      receive: send,
    }),
  );
  expect(ui.hits.map((h) => h.id)).toEqual(["s0", "s1", "s2", "s3", "s5"]);
  expect(ui.hits[0].rect.h).toBe(72);
  expect(ui.hits[1].rect.h).toBe(150);
  const tool = ui.hits[1];
  tool.drag!(5, 0);
  tool.drop!(157, 83);
  expect(send).not.toHaveBeenCalled();
  tool.drag!(5, 0);
  tool.drop!(157, 3);
  expect(send).toHaveBeenCalledExactlyOnceWith(cells[1]);
});
test("rejects a blocked far cell and a stack above its requested limit", () => {
  const { ui, send } = fixture();
  expect(slotRefusal({ ...iron, quantity: 65 }, { maxUnits: 64 })).toBeTruthy();
  ui.hits.length = 0;
  drawSlotInventory(ui, { x: 0, y: 0 }, { rows: 1, columns: 5 }, (i) => ({
    id: "slot" + i,
    label: "slot",
    stack:
      i === 0
        ? { ...iron, width: 2 }
        : i === 4
          ? { ...iron, id: "other" }
          : undefined,
    disabled: i === 2,
    draggable: true,
    receive: send,
  }));
  const tool = ui.hits[0];
  tool.drag!(9, 0);
  tool.drop!(149, 12);
  expect(send).not.toHaveBeenCalled();
});
