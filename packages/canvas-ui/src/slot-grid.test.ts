import { expect, test, vi } from "vitest";
import type { CanvasUI } from "./toolkit";
import {
  drawTransferSlot,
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
      drawTransferSlot(ui, { x: i * 110, y: 0, w: 72, h: 72 }, slot);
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
test("rejects a stack above its requested limit", () => {
  expect(slotRefusal({ ...iron, quantity: 65 }, { maxUnits: 64 })).toBeTruthy();
});
