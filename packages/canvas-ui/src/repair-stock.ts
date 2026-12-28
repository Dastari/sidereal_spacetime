import { REPAIR_STOCK_MAX_STACK } from "@sidereal/content/inventory";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import { requiredLevel } from "@sidereal/sim/item-rolls";
import {
  itemDefinitionOf,
  itemRollOf,
  viewerLevel,
} from "@sidereal/content/item-presentation";
import {
  isRepairPace,
  repairRecipe,
  type RepairPace,
} from "@sidereal/sim/manufacturing";
import { uiTheme } from "@sidereal/ui/theme";
import type { InventoryState } from "./inventory";
import { drawSegmented } from "./kit/choices/toggles";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { drawIcon } from "./kit/display/icon";
import { autoGrid } from "./kit/display/layout";
import { drawText } from "./kit/display/text";
import {
  drawPanelTitle,
  drawStateStrip,
  type StateStripProps,
} from "./machines/parts";
import { inSentence } from "./machines/status";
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
  /** Drones the bay has, with what each one is doing. */
  dronesJson?: string;
  componentId?: string;
  /** How it works its batches (#471): "", "rush" or "thrift". */
  pace?: string;
};
/** Rush Job: what the player has learned, and the command. */
export interface RepairPaceChoice {
  owned: readonly string[] | undefined;
  set?: (bay: RepairStock, pace: RepairPace) => void;
}
const paceOf = ({ pace = "" }: RepairStock) => (isRepairPace(pace) ? pace : "");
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

const PRODUCTS = {
  "patch-kit": { heading: "Patch kits" },
  "repair-drone": { heading: "Repair drones" },
} as const;
type Made = keyof typeof PRODUCTS;
const PACE_TEXT: Readonly<Record<RepairPace, string>> = {
  "": "Batches take their normal time and materials.",
  rush: "Half the time, for one more of each material.",
  thrift: "Twice the time, for one more product.",
};
const PHASES: Readonly<Record<string, string>> = {
  docked: "Docked",
  launch: "Leaving",
  outbound: "Flying out",
  welding: "Welding",
  return: "Returning",
};
/** Without a new countdown for this long, the batch is not moving. */
const STALL_MS = 5000;
const progress = new WeakMap<
  CanvasUI,
  Map<string, { remainingMs: number; at: number }>
>();
function stalled(ui: CanvasUI, bay: RepairStock) {
  let seen = progress.get(ui);
  if (!seen) progress.set(ui, (seen = new Map()));
  const now = performance.now();
  ui.wake(1000);
  const last = seen.get(bay.deviceId);
  if (last?.remainingMs !== bay.remainingMs) {
    seen.set(bay.deviceId, { remainingMs: bay.remainingMs, at: now });
    return false;
  }
  return now - last.at > STALL_MS;
}

const itemName = (id: string) =>
  itemDefinitionOf({ definitionId: id })?.name ?? id.replaceAll("-", " ");
/** Bay slots by component size. The server sends the drones it has, not the slots. */
const droneSlots = (bay: RepairStock) =>
  bay.componentId?.endsWith(".md")
    ? 2
    : bay.componentId?.endsWith(".lg")
      ? 4
      : undefined;
function dronesOf(bay: RepairStock): { slot: number; phase: string }[] {
  return bay.dronesJson ? JSON.parse(bay.dronesJson) : [];
}

/** What the bay still makes once the batch it is on is done. */
function wantedOf(bay: RepairStock, stock: Record<string, number>) {
  const slots = droneSlots(bay);
  return (Object.keys(PRODUCTS) as Made[]).filter((made) => {
    const coming = bay.manufacturing === made ? 1 : 0;
    return made === "patch-kit"
      ? (stock[made] ?? 0) +
          repairRecipe(made, paceOf(bay)).output * (1 + coming) <=
          bay.patchCapacity
      : slots === undefined || dronesOf(bay).length + coming < slots;
  });
}

function bayStrip(
  ui: CanvasUI,
  bay: RepairStock,
  stock: Record<string, number>,
  waiting: boolean,
): StateStripProps {
  const job =
    bay.manufacturing === "patch-kit" || bay.manufacturing === "repair-drone"
      ? bay.manufacturing
      : undefined;
  // A batch begun at another pace may have more time left than this one takes.
  const done = job
    ? Math.max(
        0,
        1 - bay.remainingMs / (repairRecipe(job, paceOf(bay)).seconds * 1000),
      )
    : 0;
  if (waiting)
    return {
      icon: "clock",
      tone: "primary",
      title: "Moving stock",
      text: "Waiting for the server.",
      pending: true,
      progress: done,
    };
  if (!bay.enabled)
    return {
      icon: "pause",
      tone: "primary",
      title: "Repairs are paused",
      text: "Choose Resume repairs on the bay to start again.",
      progress: done,
    };
  if (job) {
    const text =
      job === "patch-kit" ? "Making patch kits" : "Making a repair drone";
    const value = `${Math.ceil(bay.remainingMs / 1000)} s`;
    return stalled(ui, bay)
      ? {
          icon: "warning",
          tone: "warning",
          title: "The batch has stopped",
          text: "Check the bay for damage and missing power.",
          value,
          progress: done,
        }
      : {
          icon: "gear",
          tone: "success",
          title: text,
          text: "The next batch starts by itself.",
          value,
          progress: done,
        };
  }
  const wanted = wantedOf(bay, stock);
  if (!wanted.length)
    return {
      icon: "check",
      tone: "success",
      title: "Fully stocked",
      text: "It has every patch kit and drone it can hold.",
    };
  const short = (made: Made) =>
    Object.entries(repairRecipe(made, paceOf(bay)).inputs).filter(
      ([part, n]) => (stock[part] ?? 0) < n,
    );
  const ready = wanted.find((made) => !short(made).length);
  if (ready)
    return {
      icon: "clock",
      tone: "neutral",
      title: "Ready",
      text: `The parts for ${ready === "patch-kit" ? "patch kits" : "a repair drone"} are loaded. It starts when the bay has power.`,
    };
  const [made] = wanted;
  const parts = short(made).map(
    ([part, n]) => `${n - (stock[part] ?? 0)} ${inSentence(itemName(part))}`,
  );
  const list =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : parts[0];
  return {
    icon: "warning",
    tone: "warning",
    title: "Needs parts",
    text: `Load ${list} to make ${made === "patch-kit" ? "patch kits" : "a repair drone"}, or keep the parts in a container on the cargo grid.`,
  };
}

export function drawRepairStock(
  ui: CanvasUI,
  r: Rect,
  state: InventoryState,
  bay: RepairStock,
  /** Missing while an earlier command waits for the server. */
  transfer: ((input: RepairTransfer) => void) | undefined,
  paint: (definitionId: string, box: Rect) => void,
  choice?: RepairPaceChoice,
) {
  const { x, w } = r;
  const prefix = stockWindow(bay.deviceId);
  const stock: Record<string, number> = JSON.parse(bay.stockJson);
  const touch = ui.pointerType === "touch";
  let y =
    r.y +
    drawStateStrip(ui, prefix, r, bayStrip(ui, bay, stock, !transfer), 66) +
    18;
  const setPace = choice?.set;
  if (setPace && choice.owned?.includes("rush-job")) {
    y += drawPanelTitle(ui, { x, y, w, h: 0 }, "Pace", "Rush Job");
    const mastered = choice.owned.includes("rush-job+");
    drawSegmented<RepairPace>(
      ui,
      prefix + "-pace",
      { x, y, w, h: touch ? 44 : 36 },
      {
        label: "Pace",
        options: [
          { value: "rush", label: "Rush" },
          { value: "", label: "Normal" },
          {
            value: "thrift",
            label: "Slow",
            disabled: !mastered,
          },
        ],
        value: paceOf(bay),
        change: (pace) => setPace(bay, pace),
        disabled: !transfer,
      },
    );
    y += (touch ? 44 : 36) + 6;
    drawText(ui, PACE_TEXT[paceOf(bay)], x, y, {
      size: 14,
      width: w,
      color: palette.muted,
    });
    y += 34;
  }
  const drones = dronesOf(bay);
  const slots = droneSlots(bay);
  if (bay.dronesJson !== undefined) {
    y += drawPanelTitle(
      ui,
      { x, y, w, h: 0 },
      "Drones",
      slots ? `${drones.length} of ${slots}` : `${drones.length}`,
    );
    const cells = autoGrid({ x, y, w, h: 0 }, slots ?? drones.length, {
      minimum: 96,
      height: 32,
      gap: 6,
    });
    cells.rects.forEach((box, i) => {
      const drone = drones.find((d) => d.slot === i) ?? undefined;
      drawSurface(ui, box, { kind: drone ? "raised" : "dashed", cut: 6 });
      drawIcon(ui, { x: box.x + 8, y: box.y + 7, w: 18, h: 18 }, "drone", {
        color: drone ? palette.blue : uiTheme.colors.textMuted,
      });
      drawText(
        ui,
        drone ? (PHASES[drone.phase] ?? drone.phase) : "Empty",
        box.x + 32,
        box.y + 8,
        {
          size: 14,
          width: box.w - 38,
          color: drone ? palette.text : palette.muted,
        },
      );
    });
    y += cells.height + 16;
  }
  const carried = new Set(
    state.containers.filter((c) => c.carried).map((c) => c.id),
  );
  const packed = state.items.filter(
    (i) =>
      i.definitionId === "repair-drone" &&
      carried.has(i.containerId) &&
      !i.equipmentSlot,
  );
  if (packed.length) {
    const full =
      slots !== undefined &&
      drones.length + Number(bay.manufacturing === "repair-drone") >= slots;
    const warning = "Fitting is permanent. Removing the bay returns parts.";
    for (const line of ui.wrap(warning, w, 14, "label")) {
      drawText(ui, line, x, y, { size: 14, width: w, color: palette.muted });
      y += 20;
    }
    for (const item of packed) {
      const roll = itemRollOf(item);
      const needed = roll && requiredLevel(roll.itemLevel);
      const tooHigh = !!needed && (viewerLevel() ?? 0) < needed;
      if (!full && roll) {
        drawText(ui, roll.quality + " · Level " + roll.itemLevel, x, y, {
          size: 14,
          width: w,
          color: palette.text,
        });
        y += 22;
      }
      drawButton(
        ui,
        prefix + "-load-drone-" + item.id,
        full
          ? "No free drone slot"
          : tooHigh
            ? "Needs level " + needed
            : "Load repair drone",
        { x, y, w, h: 44 },
        () =>
          transfer?.({
            ...command(state, bay, item.definitionId, 1),
            itemId: item.id,
          }),
        {
          disabled: !bay.canTransfer || !transfer || full || tooHigh,
          icon: "drone",
          description:
            "Install the drone from your bag. Taking out the bay returns parts.",
        },
      );
      y += 54;
      if (full) break;
    }
  }
  const wanted = wantedOf(bay, stock);
  // The narrowest phones get the buttons under the name, so nothing is cut.
  const under = w < 340;
  function stockRow(part: string, needed: number, calm = true) {
    const id = prefix + "-" + part;
    const count = stock[part] ?? 0;
    const name = itemName(part);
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
    const bh = touch ? 44 : 36;
    const line = touch ? 60 : 54;
    const h = under ? line + bh + 4 : line;
    drawTransferSlot(
      ui,
      { x, y: y + (line - 50) / 2, w: 50, h: 50 },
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
        ui.ctx.save();
        if (!count) ui.ctx.globalAlpha *= 0.35;
        paint(part, b);
        ui.ctx.restore();
        drawStackBadge(ui, b, count);
      },
    );
    // Touch buttons have wider ends; "Load 64" still has to fit.
    const bw = touch ? 72 : 74,
      loadW = touch ? 88 : bw;
    const left = under ? x + 60 : x + w - bw - loadW - 6,
      by = under ? y + line : y + (h - bh) / 2;
    const space = Math.max(1, under ? w - 60 : left - x - 70);
    const short = !calm && count < needed;
    drawText(ui, name, x + 60, y + (line - 38) / 2, {
      name: true,
      size: 16,
      width: space,
    });
    drawText(
      ui,
      needed
        ? `${count} stored, uses ${needed}`
        : `${count} of ${capacity} stored`,
      x + 60,
      y + (line - 38) / 2 + 22,
      {
        size: 14,
        width: space,
        color: short ? uiTheme.colors.warning : palette.muted,
      },
    );
    const amount = load?.quantity ?? 1;
    drawButton(
      ui,
      id + "-load",
      load ? `Load ${amount}` : "Load",
      { x: left, y: by, w: loadW, h: bh },
      () => {
        if (load) input(load.id, amount);
      },
      {
        disabled: !transfer || !load,
        fontSize: 15,
        description: `Load ${load ? amount + " " : ""}${name}`,
        reason: load
          ? undefined
          : items.length
            ? "Your stack does not fit in the bay"
            : "None in your bag",
      },
    );
    drawButton(
      ui,
      id + "-take",
      "Take 1",
      { x: left + loadW + 6, y: by, w: bw, h: bh },
      take,
      {
        disabled: !transfer || !count,
        fontSize: 15,
        description: `Take 1 ${name}`,
      },
    );
    y += h + 4;
  }
  for (const made of Object.keys(PRODUCTS) as Made[]) {
    const recipe = repairRecipe(made, paceOf(bay));
    y += drawPanelTitle(
      ui,
      { x, y, w, h: 0 },
      PRODUCTS[made].heading,
      `Makes ${recipe.output} in ${recipe.seconds} s`,
    );
    for (const [part, n] of Object.entries(recipe.inputs))
      stockRow(part, n, !wanted.includes(made));
    // Finished kits wait here. A finished drone goes straight to its slot.
    if (made === "patch-kit") stockRow(made, 0);
    y += 10;
  }
  return y - r.y;
}
