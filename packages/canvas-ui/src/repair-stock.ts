import { REPAIR_STOCK_MAX_STACK } from "@sidereal/content/inventory";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { InventoryState } from "./inventory";
import type { Rect } from "./layout";
import { drawTransferSlot, type SlotStack } from "./slot-grid";
import { drawStackBadge } from "./inventory-controls";
import { palette, type CanvasUI } from "./toolkit";

export type RepairStock = {
  deviceId: string;
  revision: bigint;
  canTransfer: boolean;
  stockJson: string;
  patchCapacity: number;
  manufacturing: string;
  remainingMs: number;
  enabled: boolean;
};
export type RepairTransfer = {
  deviceId: string;
  expectedRevision: bigint;
  expectedInventoryRevision: bigint;
  definitionId: string;
  itemId: string;
  quantity: number;
  containerId: string;
  x: number;
  y: number;
};
export const stockWindow = (id: string) => "repair-stock:" + id;

// A gesture belongs to the exact pair of snapshots that began it. A job can
// reserve ingredients while the player is still holding the pointer down.
function stockId(state: InventoryState, bay: RepairStock, part: string) {
  return JSON.stringify([
    bay.deviceId,
    String(bay.revision),
    state.revision,
    part,
  ]);
}
export function stockSource(state: InventoryState, stack: SlotStack) {
  return state.repairBays?.find(
    (bay) =>
      bay.canTransfer && stockId(state, bay, stack.definitionId) === stack.id,
  );
}

function command(
  state: InventoryState,
  bay: RepairStock,
  definitionId: string,
  quantity: number,
): RepairTransfer {
  return {
    deviceId: bay.deviceId,
    expectedRevision: bay.revision,
    expectedInventoryRevision: BigInt(state.revision),
    definitionId,
    itemId: "",
    quantity,
    containerId: "",
    x: 0,
    y: 0,
  };
}

export function withdrawStock(
  state: InventoryState,
  stack: SlotStack,
  containerId: string,
  x: number,
  y: number,
) {
  const bay = stockSource(state, stack);
  if (bay)
    return {
      ...command(state, bay, stack.definitionId, stack.quantity ?? 1),
      containerId,
      x,
      y,
    };
}

export function drawRepairStock(
  ui: CanvasUI,
  r: Rect,
  state: InventoryState,
  bay: RepairStock,
  transfer: ((input: RepairTransfer) => void) | undefined,
  paint: (definitionId: string, box: Rect) => void,
) {
  const { x, w } = r;
  let y = r.y;
  const prefix = stockWindow(bay.deviceId);
  const stock: Record<string, number> = JSON.parse(bay.stockJson);
  const job =
    bay.manufacturing === "patch-kit" || bay.manufacturing === "repair-drone"
      ? bay.manufacturing
      : undefined;
  const title = job === "repair-drone" ? "Repair drone" : "Patch kits";
  ui.text(
    job
      ? title + "  ·  " + Math.ceil(bay.remainingMs / 1000) + " s left"
      : bay.enabled
        ? "Automatic fabrication"
        : "Repairs paused",
    x,
    y,
    16,
    job ? palette.green : palette.text,
    w,
  );
  ui.bar(
    { x, y: y + 24, w, h: 7 },
    job ? 1 - bay.remainingMs / (REPAIR_RECIPES[job].seconds * 1000) : 0,
    palette.blue,
  );
  ui.text(
    "Drag a stack, load from your bag or take one.",
    x,
    y + 39,
    13,
    palette.text,
    w,
  );
  y += 65;
  const carried = new Set(
    state.containers.filter((c) => c.carried).map((c) => c.id),
  );
  function row(part: string, needed: number) {
    const id = prefix + "-" + part;
    const count = stock[part] ?? 0;
    const d = itemDefinitionOf({ definitionId: part });
    const name = d?.name ?? part.replaceAll("-", " ");
    const items = state.items.filter(
      (i) =>
        i.definitionId === part &&
        carried.has(i.containerId) &&
        !i.equipmentSlot,
    );
    const capacity =
      part === "patch-kit" ? bay.patchCapacity : REPAIR_STOCK_MAX_STACK;
    const fits = (n: number) => n + count <= capacity;
    const load = items.find((i) => fits(i.quantity ?? 1));
    const input = (itemId: string, quantity: number) =>
      transfer?.({ ...command(state, bay, part, quantity), itemId });
    const take = () => transfer?.(command(state, bay, part, 1));
    const box = { x, y, w: 46, h: 46 };
    drawTransferSlot(
      ui,
      box,
      {
        id,
        label: name + " · " + count,
        disabled: !transfer,
        allow: [part],
        stack: count
          ? {
              id: stockId(state, bay, part),
              definitionId: part,
              quantity: count,
            }
          : undefined,
        draggable: count > 0,
        reason: (s) =>
          !items.some(
            (i) => i.id === s.id && (i.quantity ?? 1) === (s.quantity ?? 1),
          )
            ? "Load from carried inventory"
            : !fits(s.quantity ?? 1)
              ? "Stack exceeds bay capacity"
              : undefined,
        receive: (s) => input(s.id, s.quantity ?? 1),
        activate: count ? take : undefined,
      },
      (b) => {
        if (count) paint(part, b);
        drawStackBadge(ui, b, count);
      },
    );
    const compact = w < 345,
      buttonWidth = compact ? 62 : 70;
    const left = x + w - buttonWidth * 2 - 6;
    const space = Math.max(1, left - x - 60);
    ui.text(name, x + 53, y + 3, compact ? 13 : 15, palette.text, space);
    ui.text(
      count + " / " + capacity + (needed ? "   × " + needed : ""),
      x + 53,
      y + 23,
      13,
      count >= needed ? palette.blue : palette.gold,
      space,
    );
    ui.bar(
      { x: x + 53, y: y + 40, w: space, h: 3 },
      Math.min(1, count / Math.max(1, capacity)),
      palette.blue,
    );
    ui.button(
      id + "-load",
      "Load",
      { x: left, y: y + 3, w: buttonWidth, h: 40 },
      () => {
        if (load) input(load.id, load.quantity ?? 1);
      },
      { disabled: !transfer || !load },
    );
    ui.button(
      id + "-take",
      "Take 1",
      { x: left + buttonWidth + 6, y: y + 3, w: buttonWidth, h: 40 },
      take,
      { disabled: !transfer || !count },
    );
    y += 52;
  }
  for (const product of ["patch-kit", "repair-drone"] as const) {
    const recipe = REPAIR_RECIPES[product];
    ui.text(
      (product === "patch-kit" ? "PATCH KITS" : "REPAIR DRONE") +
        "   ·   " +
        recipe.output +
        " per " +
        recipe.seconds +
        " s",
      x,
      y,
      14,
      palette.blue,
      w,
    );
    y += 23;
    for (const [part, n] of Object.entries(recipe.inputs)) row(part, n);
    if (product === "patch-kit") row(product, 0);
    y += 8;
  }
  return y - r.y;
}
