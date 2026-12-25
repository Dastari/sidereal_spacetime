import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  fitDefinitionInSlot,
  placeRefusal,
  slotForPlacement,
  slotName,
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
import { drawIcon } from "./kit/display/icon";
import { clampLines, drawText } from "./kit/display/text";
import { itemRarity } from "./item-frame";
import { drawSlot } from "./slot-grid";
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
  const closed = placement && placeRefusal(policy, placement.x, placement.y);
  if (closed) return closed;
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
    const w = Math.min(148, Math.max(54, Math.floor(box.w * 0.34)));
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

/** One bay of a rack: what it holds, or whether the held item belongs in it.
 * The whole bay is the item's frame. Returns the spoken name. */
export function drawCompartment(
  ui: CanvasUI,
  box: Rect,
  index: number,
  status: CompartmentStatus,
  details: {
    slot: ContainerSlotSpec;
    stock?: InventoryItem;
    /** Hidden by the search or filter. */
    dim: boolean;
    hovered?: boolean;
  },
) {
  const { slot, stock, dim } = details;
  const item = itemDefinitionOf(stock);
  const refused = status === "Incompatible";
  const label = slotName(slot) ?? "Any item";
  const number = String(index + 1).padStart(2, "0");
  const frame = { x: box.x + 2, y: box.y + 2, w: box.w - 4, h: box.h - 4 };
  drawSlot(ui, frame, {
    empty: !stock,
    hovered: details.hovered,
    selected: status === "Held",
    rarity:
      stock && !dim ? itemRarity(stock.definitionId, stock.id) : undefined,
    feedback: status === "Fits" ? "accept" : refused ? "reject" : undefined,
  });
  const c = ui.ctx;
  c.save();
  const body = compartmentInterior(box);
  const words = stock
    ? (item?.name ?? "Unknown item")
    : status === "Empty"
      ? "Empty"
      : refused
        ? "Does not fit"
        : "Place here";
  const tone = stock
    ? dim
      ? palette.muted
      : palette.text
    : status === "Empty"
      ? palette.muted
      : refused
        ? palette.red
        : palette.gold;
  const mark = (r: Rect) => {
    const s = Math.min(26, r.h - 8);
    if (!stock && s >= 14)
      drawIcon(
        ui,
        { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
        refused ? "close" : status === "Fits" ? "check" : "package",
        { color: tone },
      );
  };
  const corner = (x: number, y: number) =>
    drawText(ui, String(index + 1), x, y, {
      size: 12,
      color: palette.muted,
      align: "right",
    });
  if (showsDetails(box)) {
    const x = body.x + body.w + 12;
    const width = box.x + box.w - x - 12;
    corner(box.x + box.w - 10, box.y + 8);
    if (dim) c.globalAlpha *= 0.45;
    const wide = width >= 204;
    const text = wide ? 18 : 15;
    const { lines } = clampLines(ui, words, width - 10, 2, text);
    const facts = item
      ? wide
        ? `${itemCategory(item)} · ${item.massKg} kg`
        : `${item.massKg} kg`
      : "";
    const total = lines.length * (text + 3) + (facts ? 19 : 0);
    let y = box.y + (box.h - total) / 2;
    for (const line of lines) {
      drawText(ui, line, x, y, { size: text, color: tone });
      y += text + 3;
    }
    if (facts)
      drawText(ui, facts, x, y + 2, {
        size: 14,
        color: palette.muted,
        width,
      });
    mark(body);
  } else {
    // A small bay shows the item, and its name only where one fits below it.
    const named = box.h >= 90 && box.w >= 60;
    mark(body);
    if (named)
      drawText(ui, words, box.x + box.w / 2, box.y + box.h - 20, {
        size: 13,
        color: tone,
        align: "center",
        width: box.w - 12,
      });
    if (box.h >= 68) corner(box.x + box.w - 9, box.y + 7);
  }
  c.restore();
  return `Compartment ${number} · ${label} · ${status} · ${slot.width} × ${slot.height}`;
}
