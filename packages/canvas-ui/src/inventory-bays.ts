/**
 * How the inventory window shows a weapon rack and a suit stand (#654): every
 * place where it hangs on the model, at the size the thing has in the backpack.
 * Which thing may go where is the slot policy's business; this only draws it.
 */
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  GOODS_SHELF_KIND,
  TANK_PLACE_KIND,
  MACHINE_BOX_KIND,
  isSuitLockerKind,
  slotName,
  slotRule,
  WEAPON_RACK_KIND,
  type ContainerSlotPolicy,
  type ContainerSlotSpec,
} from "@sidereal/sim/inventory-slot-policy";
import {
  AMMO_MAGAZINE_KIND,
  AMMO_STORE_KIND,
} from "@sidereal/sim/ship-ammo-store";
import { boxSide } from "@sidereal/sim/machine-box";
import { FIRE_HOLDER } from "@sidereal/sim/ship-fire";
import type { InventoryItem } from "./inventory";
import { itemRarity } from "./item-frame";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawText, nameLines } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawSlot } from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

export type BayView = "rack" | "stand";
export function bayView(
  policy: ContainerSlotPolicy | null | undefined,
): BayView | undefined {
  if (!policy) return undefined;
  if (
    [
      WEAPON_RACK_KIND,
      GOODS_SHELF_KIND,
      AMMO_STORE_KIND,
      AMMO_MAGAZINE_KIND,
      TANK_PLACE_KIND,
      MACHINE_BOX_KIND,
      FIRE_HOLDER,
    ].includes(policy.fixtureKind)
  )
    return "rack";
  return isSuitLockerKind(policy.fixtureKind) ? "stand" : undefined;
}

/** A place in the window, and where the thing in it is drawn. */
export interface Bay {
  readonly box: Rect;
  readonly art: Rect;
}
const GAP = 8;
/** Beside the picture there is room for words from this width on. */
const WORDS = 118;
/** Down the body on the left, what goes over it on the right. */
const STAND: readonly (readonly [string, string])[] = [
  ["helmet", "visor"],
  ["neck", "shoulders"],
  ["chest", "back"],
  ["uniform", "belt"],
  ["legs", "gloves"],
  ["boots", ""],
];
const standIcon = (slot: string) =>
  (slot === "uniform" ? "shirt" : `equipment-${slot}`) as KitIcon;

/** Lines for a name under a place this wide. */
const nameRows = (w: number) => (w < 110 ? 3 : w < 160 ? 2 : 1);
/** Places in a pane of this width, from its top left corner. */
export function layoutBays(
  policy: ContainerSlotPolicy,
  view: BayView,
  width: number,
  cell: number,
): { bays: Bay[]; height: number } {
  if (view === "stand") {
    const w = Math.floor((width - GAP) / 2),
      h = 74;
    const bays = policy.slots.map((slot) => {
      const row = Math.max(
          0,
          STAND.findIndex((pair) => pair.includes(slot.slotId)),
        ),
        box = {
          x: STAND[row]!.indexOf(slot.slotId) > 0 ? w + GAP : 0,
          y: row * (h + GAP),
          w,
          h,
        };
      return { box, art: { x: box.x + 7, y: box.y + 7, w: 60, h: 60 } };
    });
    return { bays, height: STAND.length * (h + GAP) - GAP };
  }
  const rows = [...new Set(policy.slots.map((s) => s.y))].sort((a, b) => a - b);
  const bays = new Map<ContainerSlotSpec, Bay>();
  let y = 0;
  for (const top of rows) {
    const row = policy.slots
        .filter((s) => s.y === top)
        .sort((a, b) => a.x - b.x),
      cells = row.reduce((n, s) => n + s.width, 0),
      // Smaller only where a row of hooks is wider than the pane.
      size = Math.min(cell, (width - GAP * (row.length - 1)) / cells),
      spare = (width - GAP * (row.length - 1) - cells * size) / row.length,
      beside = spare >= WORDS,
      tall = Math.max(...row.map((s) => s.height)) * size,
      narrowest = Math.min(...row.map((s) => s.width)) * size + spare,
      h = tall + (beside ? 0 : 10 + 14 * nameRows(narrowest));
    let x = 0;
    for (const slot of row) {
      const w = slot.width * size + spare;
      bays.set(slot, {
        box: { x, y, w, h },
        art: {
          x: x + (beside ? 0 : spare / 2),
          y: y + (tall - slot.height * size) / 2,
          w: slot.width * size,
          h: slot.height * size,
        },
      });
      x += w + GAP;
    }
    y += h + GAP;
  }
  return { bays: policy.slots.map((s) => bays.get(s)!), height: y - GAP };
}

/** The picture of a gun that hangs upright: as large as its place allows. */
export function hangsAt(slot: ContainerSlotSpec, { art }: Bay) {
  if (slot.height <= slot.width) return undefined;
  const h = art.h - 12,
    // Clearly taller than wide, or the picture would lie on its side.
    w = Math.min(art.w - 8, h / 1.25);
  return { x: art.x + (art.w - w) / 2, y: art.y + 8, w, h };
}

/** The cells that a thing covers in its place, at the size it has in the backpack. */
export function bayFootprint(
  slot: ContainerSlotSpec,
  { art }: Bay,
  item: InventoryItem,
): Rect {
  const d = itemDefinitionOf(item);
  if (!d) return art;
  const cell = art.w / slot.width,
    [w, h] = item.rotated ? [d.height, d.width] : [d.width, d.height];
  return {
    x: art.x + (item.x - slot.x) * cell + 2,
    y: art.y + (item.y - slot.y) * cell + 2,
    w: w * cell - 4,
    h: h * cell - 4,
  };
}

/** What a place is for, when nothing is in it. */
export const bayName = (slot: ContainerSlotSpec) =>
  slotName(slot) ?? "Any item";
/** Why the thing in the hand cannot go here, for the player. */
export function bayRefusal(
  slot: ContainerSlotSpec,
  taken: boolean,
  item?: { reservoir?: unknown; storage?: unknown },
) {
  return taken
    ? slot.name
      ? "This place is taken"
      : "Something is here already"
    : (slotRule(slot) ??
        (item?.reservoir && !slot.allowReservoir
          ? "No tanks or bottles here"
          : item?.storage && !slot.allowNestedStorage
            ? "No bags or crates here"
            : "Does not fit"));
}

export function drawBay(
  ui: CanvasUI,
  view: BayView,
  slot: ContainerSlotSpec,
  { box, art }: Bay,
  o: {
    stock?: InventoryItem;
    /** Set while something is in the hand. */
    fits?: boolean;
    held?: boolean;
    hovered?: boolean;
    /** As many as lie here at most, in a place for loose rounds. */
    most?: number | false;
  },
): string {
  const item = itemDefinitionOf(o.stock),
    name = bayName(slot),
    refused = o.fits === false;
  // Things in a rack have a frame of their own size, so nobody takes the row for their size.
  if (view === "stand")
    drawSlot(ui, box, {
      empty: !o.stock,
      hovered: o.hovered,
      selected: o.held,
      rarity: o.stock ? itemRarity(o.stock.definitionId) : undefined,
      feedback: o.fits ? "accept" : undefined,
    });
  const c = ui.ctx;
  c.save();
  if (refused) c.globalAlpha *= 0.5;
  if (view === "rack") {
    // The same cells as in the backpack, so the size of the place is plain.
    const cell = art.w / slot.width;
    for (let y = 0; y < slot.height; y++)
      for (let x = 0; x < slot.width; x++)
        drawSlot(
          ui,
          {
            x: art.x + x * cell + 2,
            y: art.y + y * cell + 2,
            w: cell - 4,
            h: cell - 4,
          },
          { well: true, feedback: o.fits ? "accept" : undefined },
        );
  } else if (!o.stock) {
    drawSlot(ui, art, { well: true });
    drawIcon(
      ui,
      { x: art.x + 12, y: art.y + 12, w: 36, h: 36 },
      standIcon(slot.slotId),
      { color: palette.muted },
    );
  }
  const beside = view === "stand" || art.x + art.w + WORDS <= box.x + box.w + 1;
  if (beside) {
    const x = art.x + art.w + 10,
      w = box.x + box.w - x - 10,
      title = item?.name ?? name,
      { lines, size } = nameLines(ui, title, w, 2, view === "stand" ? 15 : 17),
      // A machine names its places after its goods, so the name says it already.
      use =
        slot.name && (boxSide(slot.slotId) === "in" ? "Goes in" : "Made here"),
      note = item
        ? view === "stand"
          ? name
          : o.most && o.most > 1
            ? `${o.stock!.quantity ?? 1} of ${o.most}`
            : `${use ?? name} · ${item.massKg * (use ? (o.stock!.quantity ?? 1) : 1)} kg`
        : use
          ? `Empty · ${use.toLowerCase()}`
          : "Empty";
    let y = box.y + (box.h - lines.length * (size + 3) - 18) / 2;
    for (const line of lines) {
      drawText(ui, line, x, y, {
        size,
        width: w,
        color: item ? palette.text : palette.muted,
      });
      y += size + 3;
    }
    drawText(ui, note, x, y + 2, { size: 13, width: w, color: palette.muted });
  } else if (item || box.w >= 70) {
    // Too narrow for a name, an empty place says what it takes when somebody points at it.
    const { lines, size } = nameLines(
      ui,
      item?.name ?? name,
      box.w - (box.w < 70 ? 4 : 12),
      nameRows(box.w),
      13,
    );
    lines.forEach((line, i) =>
      drawText(
        ui,
        line,
        box.x + box.w / 2,
        box.y + box.h - 7 - (lines.length - i) * 14,
        {
          size,
          align: "center",
          color: item ? palette.text : palette.muted,
        },
      ),
    );
  }
  c.restore();
  return `${name}: ${item?.name ?? "empty"}`;
}
