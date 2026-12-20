import { drawSlot, slotGrid } from "./slot-grid";
import { createGlassFocusRing } from "./glass-focus";
import { drawGlassMedia } from "./glass-media";
import { drawCapacity } from "./inventory-controls";
import type { Rect } from "./layout";
import { drawServiceChoice, requestImage } from "./service-window";
import { CanvasUI, palette } from "./toolkit";

export interface RackInventoryState {
  title: string;
  slots: readonly (string | null)[];
  items: readonly {
    id: string;
    name: string;
    icon: string;
    compatible: boolean;
  }[];
}
type RackAction = (id: string, slot: number) => void;

const slotId = (i: number) => "rack-slot-" + i;
const slotNumber = (i: number) => String(i + 1).padStart(2, "0");

/** Selection and paging are local. The owning inventory supplies all item locations. */
export function createRackInventory(
  ui: CanvasUI,
  read: () => RackInventoryState,
  act: RackAction,
  close: () => void,
) {
  let selected = Math.max(0, read().slots.indexOf(null));
  let page = 0;
  let last = 0;
  const turn = (delta: number) => {
    if (!delta) return;
    page = Math.max(0, Math.min(last, page + Math.sign(delta)));
    ui.invalidate();
  };
  const select = (i: number) => {
    selected = i;
    ui.focus = slotId(i);
    ui.invalidate();
  };
  return {
    scroll: turn,
    draw(r: Rect) {
      const { title, slots, items } = read();
      selected = Math.max(0, Math.min(slots.length - 1, selected));
      const current = selected;
      const occupied = slots[current];
      const stock = items.filter((item) => !slots.includes(item.id));
      const start = ui.hits.length;
      ui.windowFrame("rack", title, r, true, () => {}, close);
      if (ui.hits[start]?.id === "rack-surface") ui.hits[start].skipTab = true;
      const x = r.x + 15,
        w = r.w - 30;
      drawCapacity(
        ui,
        { x, y: r.y + 54, w, h: 29 },
        "Slots",
        slots.filter((id) => id !== null).length,
        slots.length,
      );
      const columns = slots.length === 4 ? 4 : 3;
      const rows = Math.max(1, Math.ceil(slots.length / columns));
      const width = (w + 6) / columns;
      const height = Math.min(88, Math.max(148, r.h - 350) / rows);
      const first = ui.hits.length;
      const targets: CanvasUI["hits"] = [];
      const grid = createGlassFocusRing(
        ui,
        () => targets,
        () => ui.invalidate(),
        { wrap: false },
      );
      const top = r.y + 95;
      const layout = slotGrid(
        { x, y: top },
        { columns, rows, width: width - 6, height: height - 6, gap: 6 },
      );
      slots.forEach((id, i) => {
        const item = items.find((entry) => entry.id === id);
        const active = i === current;
        const rect = layout.at(i % columns, Math.floor(i / columns));
        const label = item?.name ?? (id === null ? "Empty" : "Unavailable");
        const key = slotId(i);
        drawSlot(ui, rect, {
          well: true,
          active,
          focused: ui.focus === key,
          hovered: ui.hover === key,
        });
        ui.hits.push({
          id: key,
          label: "Slot " + slotNumber(i) + ", " + label,
          rect,
          action: () => select(i),
          grid,
          a11y: {
            role: "slot",
            label,
            position: { index: i, total: slots.length },
          },
        });
        ui.text(
          slotNumber(i),
          rect.x + 7,
          rect.y + 6,
          12,
          active ? palette.text : palette.blue,
        );
        if (item?.icon && typeof Image !== "undefined") {
          drawGlassMedia(
            ui,
            { x: rect.x + 18, y: rect.y + 5, w: rect.w - 24, h: rect.h - 10 },
            {
              image: requestImage(ui, item.icon),
              fit: "contain",
              fallback: "◇",
            },
          );
        } else {
          const empty = id === null;
          ui.text(
            empty ? "+" : label,
            empty ? rect.x + rect.w / 2 - 4 : rect.x + 8,
            rect.y + rect.h / 2 - 6,
            empty ? 18 : 12,
            palette.muted,
            rect.w - 16,
          );
        }
      });
      const detail = top + rows * height + 4;
      const selectedItem = items.find((i) => i.id === occupied);
      ui.text("SLOT " + slotNumber(current), x, detail + 2, 12, palette.blue);
      ui.text(
        selectedItem?.name ??
          (occupied === null ? "Choose from stock" : "Unavailable"),
        x,
        detail + 18,
        17,
        palette.text,
        w - 114,
      );
      ui.button(
        "rack-take",
        "Take",
        { x: x + w - 102, y: detail + 1, w: 102, h: 38 },
        () => {
          if (
            current !== selected ||
            !selectedItem ||
            read().slots[current] !== selectedItem.id
          )
            return;
          act(selectedItem.id, -1);
          select(current);
        },
        { variant: "primary", disabled: !selectedItem, grid },
      );
      const y = detail + 58;
      const count = Math.max(1, Math.floor((r.y + r.h - y - 48) / 70));
      last = Math.max(0, Math.ceil(stock.length / count) - 1);
      page = Math.min(page, last);
      ui.text("Stock  ·  " + stock.length, x, y + 6, 19, palette.text, w - 146);
      ui.button(
        "rack-prev",
        "‹",
        { x: x + w - 130, y, w: 34, h: 32 },
        () => turn(-1),
        { disabled: !page, grid },
      );
      ui.text(
        page + 1 + " / " + (last + 1),
        x + w - 84,
        y + 8,
        14,
        palette.muted,
        48,
      );
      ui.button(
        "rack-next",
        "›",
        { x: x + w - 34, y, w: 34, h: 32 },
        () => turn(1),
        { disabled: page >= last, grid },
      );
      if (!stock.length)
        ui.text("No spare items in stock.", x, y + 57, 15, palette.muted, w);
      stock.slice(page * count, (page + 1) * count).forEach((item, i) => {
        const canPlace = occupied === null && item.compatible;
        drawServiceChoice(
          ui,
          { x, y: y + 40 + i * 70, w, h: 64 },
          {
            id: "rack-stock-" + item.id,
            text: item.name,
            thumbnail: item.icon,
            badge: canPlace ? "Place" : item.compatible ? "Occupied" : "No fit",
            detail: !item.compatible
              ? "Requires a different display"
              : canPlace
                ? "Place in slot " + slotNumber(current)
                : "Select an empty slot or take its item",
            disabled: !canPlace,
            run: () => {
              const live = read();
              if (
                !canPlace ||
                selected !== current ||
                live.slots[current] !== null ||
                live.slots.includes(item.id) ||
                !live.items.some((s) => s.id === item.id && s.compatible)
              )
                return;
              act(item.id, current);
              select(current);
            },
          },
        );
        ui.hits.at(-1)!.grid = grid;
      });
      targets.push(...ui.hits.slice(first));
      // Paging and fresh inventory snapshots may remove the focused button.
      // Keep arrow navigation inside this display even on the last page.
      if (
        ui.focus?.startsWith("rack-") &&
        !ui.hits.some((hit) => hit.id === ui.focus && !hit.disabled)
      )
        ui.focus = slots.length ? slotId(current) : "rack-close";
    },
  };
}

/** Host-owned canvas for the same inventory used in the gallery. */
export function mountRackInventory(
  canvas: HTMLCanvasElement,
  read: () => RackInventoryState,
  act: RackAction,
  close: () => void,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label: read().title,
    scopedInput: true,
  });
  const panel = createRackInventory(ui, read, act, close);
  const resize = () => {
    ui.scale = Math.min(
      1,
      Math.max(1, canvas.clientWidth) / 316,
      Math.max(1, canvas.clientHeight) / 458,
    );
    ui.invalidate();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  ui.modal = true;
  ui.escape = close;
  ui.scroll = panel.scroll;
  ui.draw = () => panel.draw({ x: 2, y: 2, w: ui.width - 4, h: ui.height - 4 });
  ui.focus = slotId(Math.max(0, read().slots.indexOf(null)));
  ui.keyboard = true;
  canvas.tabIndex = 0;
  canvas.focus({ preventScroll: true });
  return {
    refresh: () => ui.invalidate(),
    dispose: () => {
      observer.disconnect();
      ui.dispose();
    },
  };
}
