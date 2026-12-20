import { canvasFont } from "./typography";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  fitDefinitionInSlot,
  slotForPlacement,
  validateContainerAgainstSlotPolicy,
  type ContainerSlotPolicy,
  type ContainerSlotSpec,
} from "@sidereal/sim/inventory-slot-policy";
import type {
  InventoryItem,
  InventoryState,
  InventoryContainer,
} from "./inventory";
import { itemCategory } from "./item-details";
import { drawHudIcon } from "./hud-icons";
import { ITEM_RARITY_PALETTES, itemRarity } from "./item-frame";
import { drawSlot, drawSlotWell } from "./slot-grid";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export const UNAVAILABLE = "Compartment data unavailable";

/** Validate the predicted contents using the exact same rules as stocking.
 * Exclude the moving UUID, including when moving within this fixture. */
export function compartmentError(
  state: InventoryState,
  container: InventoryContainer,
  placement?: InventoryItem,
) {
  const policy = container.slotPolicy;
  if (!policy) return UNAVAILABLE;
  const contents = state.items.filter(
    (i) => i.containerId === container.id && i.id !== placement?.id,
  );
  if (placement) contents.push(placement);
  const check = validateContainerAgainstSlotPolicy(
    container,
    policy,
    contents,
    itemDefinitionOf,
    new Set(state.containers.map((c) => c.parentItemId)),
  );
  if (!check.ok) return check.message;
}

/** The whole bay is the target, including space outside the item's footprint. */
export function compartmentAt(
  policy: ContainerSlotPolicy,
  x: number,
  y: number,
) {
  return slotForPlacement(policy, x, y, 1, 1);
}

export function compartmentRotation(
  slot: ContainerSlotSpec,
  item: InventoryItem,
  rotated: boolean,
) {
  const d = itemDefinitionOf(item);
  if (!d) return rotated;
  if (rotated && d.height <= slot.width && d.width <= slot.height) return true;
  return fitDefinitionInSlot(slot, d)?.rotated ?? rotated;
}

function showsDetails(box: Rect) {
  return box.w >= 160 && box.h >= 84;
}

export function compartmentInterior(box: Rect): Rect {
  if (showsDetails(box)) {
    const w = Math.min(148, Math.max(54, Math.floor(box.w * 0.29)));
    const h = Math.min(w, 84, box.h - 20);
    return {
      x: box.x + 10,
      y: box.y + (box.h - h) / 2,
      w,
      h,
    };
  }
  const header = box.h >= 68 ? 22 : 4;
  return {
    x: box.x + 5,
    y: box.y + header,
    w: box.w - 10,
    h: box.h - header - (box.h >= 90 ? 21 : 5),
  };
}

type CompartmentStatus =
  "Empty" | "Occupied" | "Held" | "Fits" | "Incompatible";

export function drawCompartment(
  ui: CanvasUI,
  box: Rect,
  index: number,
  size: ContainerSlotSpec["sizeClass"],
  status: CompartmentStatus,
  details?: { slot: ContainerSlotSpec; stock?: InventoryItem; dim: boolean },
) {
  const tone =
    status === "Incompatible"
      ? palette.red
      : status === "Fits"
        ? palette.gold
        : status === "Held"
          ? palette.gold
          : palette.blue;
  const label =
    size === "long" ? "Long" : size === "compact" ? "Compact" : "Universal";
  const number = String(index + 1).padStart(2, "0");
  drawSlot(
    ui,
    { x: box.x + 2, y: box.y + 2, w: box.w - 4, h: box.h - 4 },
    {
      well: true,
      feedback:
        status === "Fits"
          ? "accept"
          : status === "Incompatible"
            ? "reject"
            : undefined,
    },
  );
  const c = ui.ctx;
  c.save();
  const body = compartmentInterior(box);
  const description = `Compartment ${number} · ${label} · ${status}`;
  if (showsDetails(box) && details) {
    const { slot, stock, dim } = details;
    const item = itemDefinitionOf(stock);
    const x = body.x + body.w + 12;
    const width = box.x + box.w - x - 12;
    const wide = width >= 204;
    const capacity = `${slot.width} × ${slot.height}`;
    const ink = dim ? palette.muted : palette.text;
    const textY = box.y + box.h / 2;
    const heading = wide
      ? `BAY ${number}   /   ${label}  ·  ${capacity}`
      : `${number}  /  ${label}`;
    ui.text(heading, x, textY - 32, 12, tone, width);
    if (item && stock) {
      const rarity = ITEM_RARITY_PALETTES[itemRarity(item.id)];
      const footprint = stock.rotated
        ? `${item.height} × ${item.width}`
        : `${item.width} × ${item.height}`;
      if (dim) c.globalAlpha *= 0.45;
      // Wrap long names once in multi-column bays without displacing
      // the footprint and mass row. The hit label keeps the full name.
      const titleSize = wide ? 19 : width < 110 ? 14 : 15;
      c.font = canvasFont(titleSize);
      if (
        !wide &&
        item.name.includes(" ") &&
        c.measureText(item.name).width > width
      ) {
        const words = item.name.split(" ");
        let split = 1;
        while (
          split + 1 < words.length &&
          c.measureText(words.slice(0, split + 1).join(" ")).width <= width
        )
          split++;
        ui.text(words.slice(0, split).join(" "), x, textY - 17, 14, ink, width);
        ui.text(words.slice(split).join(" "), x, textY - 2, 14, ink, width);
      } else ui.text(item.name, x, textY - 10, titleSize, ink, width);
      const mass = `${item.massKg} kg`;
      const stats = wide
        ? `${itemCategory(item)}   ·   ${footprint} cells   ·   ${mass}`
        : `${footprint}  ·  ${mass}`;
      ui.text(stats, x, textY + 16, wide ? 14 : 12, palette.muted, width);
      if (width >= 258) {
        c.textAlign = "right";
        ui.text(
          status === "Held" ? "Held" : rarity.label,
          x + width,
          textY - 32,
          13,
          status === "Held" ? palette.gold : rarity.bright,
          90,
        );
      }
    } else {
      drawSlotWell(ui, body, status === "Fits");
      c.save();
      c.globalAlpha *= 0.55;
      drawHudIcon(
        ui,
        {
          x: body.x + body.w / 2 - 14,
          y: body.y + body.h / 2 - 14,
          w: 28,
          h: 28,
        },
        "cargo",
        { color: tone },
      );
      c.restore();
      ui.text(
        status === "Empty"
          ? "Empty bay"
          : status === "Incompatible" && width < 93
            ? "No fit"
            : status,
        x,
        textY - 10,
        wide ? 19 : 15,
        status === "Empty" ? palette.muted : tone,
        width,
      );
      ui.text(
        wide ? "Holds one compatible item" : `1 item · ${capacity}`,
        x,
        textY + 16,
        wide ? 14 : 12,
        palette.muted,
        width,
      );
    }
    c.restore();
    return description + " · " + capacity;
  }
  if (box.h >= 68) {
    c.fillStyle = tone;
    c.fillRect(box.x + 6, box.y + 8, 2, 10);
    ui.text(number, box.x + 12, box.y + 6, 12, tone);
    if (box.w >= 80) {
      c.textAlign = "right";
      ui.text(
        label,
        box.x + box.w - 9,
        box.y + 6,
        12,
        palette.muted,
        box.w - 40,
      );
    }
  }
  if (details && box.h >= 90) {
    const { slot, stock, dim } = details;
    const caption =
      itemDefinitionOf(stock)?.name ?? `${slot.width} × ${slot.height}`;
    c.textAlign = "center";
    ui.text(
      caption,
      body.x + body.w / 2,
      box.y + box.h - 18,
      12,
      stock && !dim ? palette.text : palette.muted,
      body.w - 2,
    );
  }
  if (status !== "Occupied" && status !== "Held") {
    c.textAlign = "center";
    ui.text(
      status,
      body.x + body.w / 2,
      body.y + body.h / 2 - 7,
      13,
      status === "Empty" ? palette.muted : tone,
      body.w - 4,
    );
  }
  c.restore();
  return description;
}
