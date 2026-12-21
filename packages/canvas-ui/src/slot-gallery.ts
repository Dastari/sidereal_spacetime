import { requestImage } from "./service-window";
import { drawGlassMedia } from "./glass-media";
import { drawStackBadge } from "./inventory-controls";
import type { Rect } from "./layout";
import type { ProcessorArt } from "./production-panel";
import {
  drawSlotInventory,
  heldStack,
  type SlotStack,
  type TransferSlot,
} from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

/** Isolated kit example. The host owns every stack and can reject a stale command. */
export function createSlotGallery(ui: CanvasUI, art: ProcessorArt) {
  const slots = new Map<string, SlotStack>();
  const names: Record<string, string> = {
    "iron-ore": "Iron ore",
    "nickel-ore": "Nickel ore",
    "copper-ore": "Copper ore",
    "iron-ingot": "Iron ingot",
    "raw-scrap": "Scrap",
    scanner: "Survey scanner",
  };
  const assetFor = (id: string) =>
    id === "scanner" && typeof Image !== "undefined"
      ? {
          image: requestImage(
            ui,
            "/assets/crew/items/r001/icons/grid/scanner.png",
          ),
          fit: "contain" as const,
        }
      : art[id];
  let zoom = 1;
  function reset() {
    slots.clear();
    slots.set("bag-5", { id: "scanner", definitionId: "scanner", height: 2 });
    ["iron-ore", "nickel-ore", "iron-ingot", "copper-ore", "raw-scrap"].forEach(
      (definitionId, i) => {
        const id = i === 2 ? "output" : "bag-" + i;
        slots.set(id, { id, definitionId, quantity: [24, 15, 6, 8, 11][i] });
      },
    );
  }
  reset();
  return (r: Rect) => {
    const { x, y, w, h } = r;
    const stacked = w < 480;
    const area = stacked ? w : (w - 16) * 0.58;
    const max = Math.min(
      (area - 20) / 4,
      (h - (stacked ? 164 : 94)) / (stacked ? 5 : 3),
      112,
    );
    const pitch = Math.max(20, Math.floor(max * zoom));
    const scale = pitch / 54;
    const pos = (
      id: string,
      label: string,
      filter: Partial<TransferSlot> = {},
    ): TransferSlot => {
      const stack = slots.get(id);
      return {
        id: "demo-" + id,
        label: label + (stack ? " · " + names[stack.definitionId] : ""),
        stack,
        draggable: !!stack,

        receive: (source) => {
          const previous = [...slots].find(
            ([, value]) => value.id === source.id,
          )?.[0];
          if (!previous || slots.has(id)) return;
          slots.delete(previous);
          slots.set(id, source);
        },
        ...filter,
      };
    };
    function paint(rect: Rect, slot: TransferSlot) {
      const stack = slot.stack;
      if (stack) {
        const asset = assetFor(stack.definitionId);
        if (asset && stack.definitionId === "scanner") {
          const glyph = {
            x: rect.x + 4,
            y: rect.y + 6,
            w: rect.w - 8,
            h: rect.h - 12,
          };
          drawGlassMedia(ui, glyph, asset);
          ui.text(
            "1 × 2",
            rect.x + 6,
            rect.y + rect.h - 22,
            13,
            palette.text,
            rect.w - 12,
          );
        } else if (asset)
          drawGlassMedia(
            ui,
            { x: rect.x + 5, y: rect.y + 4, w: rect.w - 10, h: rect.h - 11 },
            asset,
          );
        else
          ui.text(
            names[stack.definitionId],
            rect.x + 6,
            rect.y + 8,
            12,
            palette.text,
            rect.w - 12,
          );
        drawStackBadge(ui, rect, stack.quantity);
      } else if (slot.disabled)
        ui.text(
          "×",
          rect.x + rect.w / 2 - 5,
          rect.y + rect.h / 2 - 11,
          19,
          palette.muted,
        );
    }
    const top = y + 48;
    const mid = stacked ? x : x + area + 16;
    const machineY = stacked ? top + pitch * 3 + 12 : top;
    const mw = stacked ? w : w - area - 16;
    ui.text(
      "Backpack",
      stacked ? x : x + (area - pitch * 4 + 6 * scale) / 2,
      y + 9,
      18,
      palette.text,
      w - 188,
    );
    ui.button(
      "slot-zoom",
      zoom === 1 ? "Compact" : "Large",
      { x: x + w - 180, y, w: 92, h: 38 },
      () => {
        zoom = zoom === 1 ? 0.8 : 1;
        ui.invalidate();
      },
    );
    ui.button("slot-reset", "Reset", { x: x + w - 82, y, w: 82, h: 38 }, () => {
      reset();
      ui.invalidate();
    });
    drawSlotInventory(
      ui,
      { x: x + (area - pitch * 4 + 6 * scale) / 2, y: top },
      { columns: 4, rows: 3, scale, gap: 6 },
      (i) => pos("bag-" + i, "Backpack " + (i + 1), { disabled: i >= 10 }),
      paint,
    );
    ui.panel({
      x: mid,
      y: machineY,
      w: mw,
      h: stacked ? pitch + 76 : 3 * pitch,
    });
    ui.text(
      "Small smelter",
      mid + 14,
      machineY + 10,
      18,
      palette.text,
      mw - 28,
    );
    const line = machineY + (stacked ? 63 : Math.max(56, pitch));
    for (const input of [true, false]) {
      const left = input ? mid + 16 : mid + mw - pitch - 10;
      const label = input ? "Iron ore" : "Output";
      ui.text(label, left, line - 20, 13, palette.blue, pitch + 10);
      drawSlotInventory(
        ui,
        { x: left, y: line },
        { columns: 1, rows: 1, scale },
        () =>
          input
            ? pos("input", label, { allow: ["iron-ore"] })
            : pos("output", label, { receive: undefined }),
        paint,
      );
    }
    const pic = art.smelter;
    if (pic && mw - pitch * 2 > 64)
      drawGlassMedia(
        ui,
        {
          x: mid + pitch + 16,
          y: line - 20,
          w: mw - 2 * pitch - 32,
          h: pitch + 22,
        },
        pic,
      );
    const stack = heldStack(ui);
    const note = stack
      ? names[stack.definitionId] + "  ·  Gold fits    Red refuses"
      : "Drag iron ore into the smelter or collect the ingots.";
    ui.text(
      note,
      x,
      Math.min(y + h - 18, stacked ? line + pitch + 24 : top + 3 * pitch + 15),
      14,
      stack ? palette.gold : palette.muted,
      w,
    );
    if (stack) {
      const point = ui.pointerPosition();
      const image = assetFor(stack.definitionId);
      if (image)
        drawGlassMedia(
          ui,
          { x: point.x - 23, y: point.y - 52, w: 46, h: 46 },
          image,
        );
    }
  };
}
