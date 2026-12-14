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
import { drawSlotWell } from "./inventory-controls";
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

export function compartmentInterior(box: Rect): Rect {
  const header = box.h >= 68 ? 22 : 4;
  return {
    x: box.x + 5,
    y: box.y + header,
    w: box.w - 10,
    h: box.h - header - 5,
  };
}

type CompartmentStatus = "Open" | "Occupied" | "Held" | "Fits" | "Incompatible";

export function drawCompartment(
  ui: CanvasUI,
  box: Rect,
  index: number,
  size: ContainerSlotSpec["sizeClass"],
  status: CompartmentStatus,
) {
  const tone =
    status === "Incompatible"
      ? palette.red
      : status === "Fits"
        ? palette.green
        : status === "Held"
          ? palette.gold
          : palette.blue;
  const label =
    size === "long" ? "Long" : size === "compact" ? "Compact" : "Universal";
  const number = String(index + 1).padStart(2, "0");
  drawSlotWell(
    ui,
    { x: box.x + 2, y: box.y + 2, w: box.w - 4, h: box.h - 4 },
    status === "Fits",
  );
  const c = ui.ctx;
  c.save();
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
  if (status !== "Occupied" && status !== "Held") {
    const body = compartmentInterior(box);
    c.textAlign = "center";
    ui.text(
      status,
      body.x + body.w / 2,
      body.y + body.h / 2 - 7,
      13,
      status === "Open" ? palette.muted : tone,
      body.w - 4,
    );
  }
  c.restore();
  return `Compartment ${number} · ${label} · ${status}`;
}
