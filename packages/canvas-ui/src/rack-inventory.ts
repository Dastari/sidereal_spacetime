import { drawSlot, slotGrid } from "./slot-grid";
import { createGlassFocusRing } from "./glass-focus";
import { drawGlassMedia } from "./glass-media";
import { drawListRow } from "./kit/data/list-row";
import { drawButton } from "./kit/display/button";
import { drawEmptyState } from "./kit/display/card";
import { drawSeparator, drawText, nameText } from "./kit/display/text";
import { drawPager } from "./kit/overlays/toolbar";
import type { Rect } from "./layout";
import { requestImage } from "./service-window";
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
      const touch = ui.pointerType === "touch";
      ui.windowFrame("rack", title, r, true, () => {}, close, { touch });
      if (ui.hits[start]?.id === "rack-surface") ui.hits[start].skipTab = true;
      const x = r.x + 14,
        w = r.w - 28;
      const columns = slots.length === 4 ? 4 : 3;
      const rows = Math.max(1, Math.ceil(slots.length / columns));
      const width = (w + 6) / columns;
      const height = Math.min(96, Math.max(148, r.h - 330) / rows);
      const first = ui.hits.length;
      const targets: CanvasUI["hits"] = [];
      const grid = createGlassFocusRing(
        ui,
        () => targets,
        () => ui.invalidate(),
        { wrap: false },
      );
      const top = r.y + 54;
      const layout = slotGrid(
        { x, y: top },
        { columns, rows, width: width - 6, height: height - 6, gap: 6 },
      );
      slots.forEach((id, i) => {
        const item = items.find((entry) => entry.id === id);
        const rect = layout.at(i % columns, Math.floor(i / columns));
        const label = item?.name ?? (id === null ? "Empty" : "Unavailable");
        const key = slotId(i);
        drawSlot(ui, rect, {
          empty: id === null,
          selected: i === current,
          focused: ui.keyboard && ui.focus === key,
          hovered: ui.hover === key,
        });
        ui.hits.push({
          id: key,
          label: "Slot " + (i + 1) + ", " + label,
          rect,
          action: () => select(i),
          grid,
          a11y: {
            role: "slot",
            label,
            selected: i === current,
            position: { index: i, total: slots.length },
          },
        });
        drawText(ui, String(i + 1), rect.x + 7, rect.y + 5, {
          size: 12,
          color: palette.muted,
        });
        if (item?.icon && typeof Image !== "undefined")
          drawGlassMedia(
            ui,
            { x: rect.x + 16, y: rect.y + 5, w: rect.w - 22, h: rect.h - 10 },
            { image: requestImage(ui, item.icon), fit: "contain" },
          );
        else if (id !== null)
          drawText(
            ui,
            label,
            rect.x + rect.w / 2,
            rect.y + (rect.h - 13) / 2 + 5,
            {
              name: true,
              size: 13,
              align: "center",
              width: rect.w - 12,
              color: item ? palette.text : palette.muted,
            },
          );
      });
      const button = touch ? 44 : 34;
      const detail = top + rows * height + 6;
      const selectedItem = items.find((i) => i.id === occupied);
      drawText(
        ui,
        (selectedItem && nameText(selectedItem.name)) ??
          (occupied === null
            ? `Slot ${current + 1} is empty`
            : "Item unavailable"),
        x,
        detail + (button - 16) / 2,
        {
          size: 16,
          color: selectedItem ? palette.text : palette.muted,
          width: w - (selectedItem ? 104 : 0),
        },
      );
      if (selectedItem) {
        drawButton(
          ui,
          "rack-take",
          "Take",
          { x: x + w - 92, y: detail, w: 92, h: button },
          () => {
            if (
              current !== selected ||
              read().slots[current] !== selectedItem.id
            )
              return;
            act(selectedItem.id, -1);
            select(current);
          },
          { variant: "primary", icon: "upload", grid },
        );
      }
      let y = detail + button + 10;
      drawSeparator(ui, { x, y: y - 6, w, h: 2 });
      drawText(ui, "In stock", x, y + 3, { size: 16 });
      drawText(ui, String(stock.length), x + w, y + 4, {
        size: 15,
        color: palette.muted,
        align: "right",
      });
      y += 28;
      const bottom = r.y + r.h - 12;
      const rowH = touch ? 48 : 44;
      const fitting = (space: number) =>
        Math.max(1, Math.floor((space + 4) / (rowH + 4)));
      const whole = fitting(bottom - y);
      const paged = stock.length > whole;
      const pager = touch ? 44 : 30;
      const count = paged ? fitting(bottom - y - pager - 6) : whole;
      last = Math.max(0, Math.ceil(stock.length / count) - 1);
      page = Math.min(page, last);
      if (!stock.length)
        drawEmptyState(
          ui,
          "rack-empty",
          { x, y, w, h: Math.min(120, bottom - y) },
          { title: "Nothing in stock" },
        );
      stock.slice(page * count, (page + 1) * count).forEach((item, i) => {
        const canPlace = occupied === null && item.compatible;
        drawListRow(
          ui,
          "rack-stock-" + item.id,
          { x, y: y + i * (rowH + 4), w, h: rowH },
          {
            title: nameText(item.name),
            card: true,
            icon: item.icon
              ? (target, box) =>
                  drawGlassMedia(target, box, {
                    image: requestImage(target, item.icon),
                    fit: "contain",
                  })
              : undefined,
            meta: canPlace
              ? "Place"
              : item.compatible
                ? "Slot in use"
                : "Does not fit",
            disabled: !canPlace,
            onPress: () => {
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
      if (paged)
        drawPager(
          ui,
          "rack-pager",
          { x, y: bottom - pager, w, h: pager },
          {
            page: page + 1,
            pages: last + 1,
            change: (next) => turn(next - 1 - page),
          },
        );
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
