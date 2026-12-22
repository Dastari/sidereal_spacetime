import {
  moveMachineStack,
  stepManualInventory,
  type ManualInventory,
  type ManualWork,
} from "@sidereal/sim/machine-inventory";
import {
  type InventorySnapshot,
  type GridContainer,
} from "@sidereal/sim/inventory";
import { FACTORY_PROFILES } from "@sidereal/content/factory";
import { FACILITIES } from "@sidereal/content/industry-core";
import { sampleIron } from "./machines/samples";
import { requestImage } from "./service-window";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { drawStackBadge } from "./inventory-controls";
import type { Rect } from "./layout";
import {
  drawSlotInventory,
  heldStack,
  type SlotStack,
  type TransferSlot,
} from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

/** Isolated kit example. The host owns every stack and can reject a stale command. */
export function createSlotGallery(
  ui: CanvasUI,
  art: Readonly<Record<string, GlassMediaSource>>,
) {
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
  const definitions = Object.keys(names).map((id) => ({
    id,
    width: 1,
    height: id === "scanner" ? 2 : 1,
    massKg: 1,
    maxStack: id === "scanner" ? 1 : 64,
  }));
  const model: ManualInventory = {
    inputId: "input",
    outputId: "output",
    pocketsId: "bag",
    carryLimitKg: 128,
    density: {},
    definitions,
    product: sampleIron,
  };
  const container = (id: string, width = 1, height = 1): GridContainer => ({
    id,
    width,
    height,
    parentItemId: "",
    kind: "grid",
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    maxMassKg: 128,
  });
  function position(slot: string) {
    const index = slot.startsWith("bag-") ? Number(slot.slice(4)) : undefined;
    return {
      containerId: index === undefined ? slot : "bag",
      x: (index ?? 0) % 4,
      y: Math.floor((index ?? 0) / 4),
      rotated: false,
    };
  }
  const initial = (): InventorySnapshot => ({
    containers: [
      container("bag", 4, 3),
      container("input"),
      container("output"),
    ],
    items: [
      "iron-ore",
      "nickel-ore",
      "iron-ingot",
      "copper-ore",
      "raw-scrap",
      "scanner",
    ].map((definitionId, i) => ({
      id: "stack-" + i,
      definitionId,
      quantity: [24, 15, 6, 8, 11, 1][i],
      equipmentSlot: "",
      ...position(i === 2 ? "output" : "bag-" + i),
    })),
  });
  let zoom = 1,
    serial = 0,
    inventory = initial(),
    work: ManualWork = {},
    last = 0;
  function reset() {
    inventory = initial();
    work = {};
    last = 0;
  }
  return (r: Rect) => {
    const now = performance.now();
    const recipe = sampleIron.recipe!;
    const running = () =>
      !!work.job ||
      inventory.items.some(
        (i) =>
          i.containerId === "input" &&
          (i.quantity ?? 1) >= recipe.inputs["iron-ore"],
      );
    if (!running()) last = 0;
    else {
      last = Math.max(last || now, now - 60000);
      const profile = FACTORY_PROFILES.smelter;
      while (now - last >= 1000 && running()) {
        const next = stepManualInventory(
          inventory,
          model,
          work,
          {
            powerKj: FACILITIES.smelter[0],
            fuelKj: profile.fuelKw,
            coolingKj: profile.heatKw,
          },
          () => "cast-" + serial++,
        );
        inventory = next.snapshot;
        work = next.work;
        last += 1000;
      }
      if (running()) ui.invalidate();
    }
    const slots = new Map<string, SlotStack>();
    for (const item of inventory.items) {
      slots.set(
        item.containerId === "bag"
          ? "bag-" + (item.y * 4 + item.x)
          : item.containerId,
        {
          ...item,
          height: definitions.find((d) => d.id === item.definitionId)!.height,
        },
      );
    }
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
          inventory = moveMachineStack(
            inventory,
            model,
            source.id,
            position(id),
          );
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
      : running()
        ? "Casting · " +
          Math.ceil((work.job?.remainingMs ?? recipe.seconds * 1000) / 1000) +
          " s · " +
          recipe.output +
          " ingots"
        : "Drag 10 iron ore into the smelter for 8 ingots.";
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
