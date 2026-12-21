/** The bar that lists open windows, and the full-screen window switcher. */
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  iconButton,
  interaction,
  local,
  moveFocus,
  narrow,
  plate,
  press,
  textWidth,
  viewportOf,
} from "./parts";
import {
  drawContextMenu,
  drawMenu,
  type MenuEntry,
  menuIsOpen,
  toggleMenu,
} from "./menu";
import { popupPanel } from "./place";
import { drawTooltip } from "./popover";
import type { DockItem } from "./window-desktop";

export interface DockProps {
  readonly items: readonly DockItem[];
  readonly activate: (id: string) => void;
  /** Entries for right-click, Shift+F10 or a held touch. */
  readonly menu?: (id: string) => readonly MenuEntry[];
  readonly side?: "bottom" | "left" | "right";
  /** Names beside the icons. Side docks only show icons. */
  readonly labels?: boolean;
  /** Opens the window switcher from the end of the dock. */
  readonly switcher?: () => void;
  readonly empty?: string;
}
export const dockSize = (ui: CanvasUI) =>
  ui.pointerType === "touch" || narrow(ui) ? 56 : 50;

/** Draw the dock. Each button is `<id>-<window id>`, which is where minimised
 * windows fly to when the manager's `dockId` is the same id. */
export function drawDock(ui: CanvasUI, id: string, r: Rect, p: DockProps) {
  const vertical = p.side === "left" || p.side === "right";
  const cross = (vertical ? r.w : r.h) - 12;
  const labels = !vertical && p.labels !== false && !narrow(ui);
  const gap = 4;
  const size = (i: DockItem) =>
    labels ? Math.min(210, Math.ceil(textWidth(ui, i.title, 14)) + 50) : cross;
  const tail = p.switcher ? cross + gap + 8 : 0;
  const room = (vertical ? r.h : r.w) - 12 - tail;
  const wanted = p.items.reduce((n, i) => n + size(i) + gap, -gap);
  // Names go first, then buttons move into a menu.
  const compact = labels && wanted > room;
  const each = (i: DockItem) => (compact ? cross : size(i));
  let used = p.items.reduce((n, i) => n + each(i) + gap, -gap);
  let shown = p.items.length;
  if (used > room)
    while (shown > 0 && used + cross + gap > room)
      used -= each(p.items[--shown]) + gap;
  // The active window always has a button of its own.
  const list = [...p.items];
  const active = list.findIndex((i) => i.active);
  if (active >= shown && shown > 0)
    list.splice(shown - 1, 0, ...list.splice(active, 1));
  const rest = list.slice(shown);

  popupPanel(ui, r);
  if (!p.items.length)
    ui.text(
      p.empty ?? "No open windows",
      r.x + 16,
      r.y + r.h / 2 - 8,
      14,
      colors.textMuted,
      r.w - 32 - tail,
    );
  let at = 6;
  const cell = (length: number): Rect => {
    const box = vertical
      ? { x: r.x + 6, y: r.y + at, w: cross, h: length }
      : { x: r.x + at, y: r.y + 6, w: length, h: cross };
    at += length + gap;
    return box;
  };
  const buttons = list
    .slice(0, shown)
    .map((i) => ({ id: `${id}-${i.id}`, label: i.title }));
  for (const item of list.slice(0, shown)) {
    const box = cell(each(item));
    const key = `${id}-${item.id}`;
    const wide = labels && !compact;
    const s = interaction(ui, key);
    plate(ui, box, { ...s, selected: item.active });
    drawIcon(
      ui,
      {
        x: wide ? box.x + 10 : box.x + (box.w - 20) / 2,
        y: box.y + (box.h - 20) / 2,
        w: 20,
        h: 20,
      },
      item.icon ?? "tile",
      item.active
        ? colors.primary
        : item.minimised
          ? colors.textMuted
          : colors.textSecondary,
    );
    if (wide)
      ui.text(
        item.title,
        box.x + 38,
        box.y + box.h / 2 - 8,
        14,
        item.minimised ? colors.textMuted : colors.text,
        box.w - 46,
      );
    stateMarks(ui, box, item, p.side ?? "bottom");
    const state = describe(item);
    press(
      ui,
      key,
      box,
      {
        role: "button",
        label: item.title,
        description: state,
        selected: item.active,
      },
      () => p.activate(item.id),
    );
    const hit = ui.hits.at(-1)!;
    hit.key = (e) => moveFocus(ui, e, buttons, { horizontal: !vertical });
    if (!wide || state !== "Open")
      drawTooltip(
        ui,
        key,
        { title: item.title, text: state },
        { side: vertical ? (p.side === "left" ? "right" : "left") : "top" },
      );
    if (p.menu)
      drawContextMenu(ui, key, p.menu(item.id), {
        title: item.title,
        side: "top",
      });
  }
  if (rest.length) {
    const more = `${id}-more`;
    const box = cell(cross);
    const s = interaction(ui, more);
    plate(ui, box, { ...s, selected: menuIsOpen(ui, `${more}-menu`) });
    ui.text(
      `+${rest.length}`,
      box.x + (box.w - textWidth(ui, `+${rest.length}`, 14)) / 2,
      box.y + box.h / 2 - 8,
      14,
      colors.primary,
    );
    press(
      ui,
      more,
      box,
      { role: "button", label: `${rest.length} more windows` },
      () => toggleMenu(ui, `${more}-menu`, more),
    );
    drawMenu(
      ui,
      `${more}-menu`,
      rest.map((i) => ({
        id: i.id,
        label: i.title,
        icon: i.icon ?? "tile",
        hint: i.minimised ? "Minimised" : undefined,
        action: () => p.activate(i.id),
      })),
      { side: "top", align: "end" },
    );
  }
  if (p.switcher) {
    const box = vertical
      ? { x: r.x + 6, y: r.y + r.h - 6 - cross, w: cross, h: cross }
      : { x: r.x + r.w - 6 - cross, y: r.y + 6, w: cross, h: cross };
    ui.ctx.fillStyle = alpha(colors.border, 0.5);
    if (vertical) ui.ctx.fillRect(box.x + 4, box.y - 6, box.w - 8, 1);
    else ui.ctx.fillRect(box.x - 6, box.y + 4, 1, box.h - 8);
    iconButton(ui, `${id}-switch`, "Show all windows", "tile", box, p.switcher);
    drawTooltip(ui, `${id}-switch`, "Show all windows", {
      side: vertical ? "right" : "top",
    });
  }
}

const describe = (i: DockItem) =>
  [
    i.minimised
      ? "Minimised"
      : i.active
        ? "In front"
        : i.pinned
          ? "On top"
          : "Open",
    i.busy && "working",
    i.unsaved && "not saved",
    i.status?.label,
  ]
    .filter(Boolean)
    .join(", ");

/** A bar for open windows, a short one for minimised, and a corner for state. */
function stateMarks(
  ui: CanvasUI,
  r: Rect,
  i: DockItem,
  side: "bottom" | "left" | "right",
) {
  const c = ui.ctx;
  const long = i.active ? 26 : i.minimised ? 5 : 12;
  c.fillStyle = i.active
    ? colors.primary
    : alpha(colors.primary, i.minimised ? 0.45 : 0.7);
  if (side === "bottom")
    c.fillRect(r.x + (r.w - long) / 2, r.y + r.h - 3, long, 2);
  else
    c.fillRect(
      side === "left" ? r.x + 1 : r.x + r.w - 3,
      r.y + (r.h - long) / 2,
      2,
      long,
    );
  const mark = { x: r.x + r.w - 13, y: r.y + 4, w: 9, h: 9 };
  if (i.busy) {
    const turn = ui.still() ? 0.6 : performance.now() / 260;
    c.strokeStyle = colors.primary;
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(mark.x + 4.5, mark.y + 4.5, 3.6, turn, turn + 4.4);
    c.stroke();
    if (!ui.still()) ui.invalidate();
  } else if (i.unsaved || i.status) {
    c.fillStyle = i.unsaved ? colors.warning : i.status!.tone;
    c.beginPath();
    // Unsaved is a diamond and status a disc, so colour is not the only sign.
    if (i.unsaved) {
      c.moveTo(mark.x + 4.5, mark.y);
      c.lineTo(mark.x + 9, mark.y + 4.5);
      c.lineTo(mark.x + 4.5, mark.y + 9);
      c.lineTo(mark.x, mark.y + 4.5);
      c.closePath();
    } else c.arc(mark.x + 4.5, mark.y + 4.5, 3.2, 0, Math.PI * 2);
    c.fill();
  }
}

export interface WindowSwitcherProps {
  readonly items: readonly DockItem[];
  readonly choose: (id: string) => void;
  readonly close?: (id: string) => void;
  /** Rectangles to draw as a small map, from the window manager. */
  readonly rect?: (id: string) => Rect | undefined;
}
/** All windows as cards. `open` again moves to the next card, so a repeated
 * shortcut walks through them and Enter chooses. */
export function createWindowSwitcher(ui: CanvasUI, id: string) {
  let open = false;
  let latest: WindowSwitcherProps | undefined;
  const key = (w: string) => `${id}-${w}`;
  const shut = () => {
    open = false;
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    open(step: 1 | -1 = 1) {
      const items = latest?.items ?? [];
      const at = open
        ? items.findIndex((i) => key(i.id) === ui.focus)
        : items.findIndex((i) => i.active);
      open = true;
      if (items.length) {
        const next = items[(at + step + items.length) % items.length];
        local(ui, id, () => ({ start: "" })).start = key(next.id);
        ui.focus = key(next.id);
        ui.keyboard = true;
      }
      ui.invalidate();
    },
    close: shut,
    draw(p: WindowSwitcherProps) {
      latest = p;
      if (!open) return;
      const v = viewportOf(ui);
      const small = narrow(ui);
      const cols = small
        ? 2
        : Math.min(4, Math.max(1, p.items.length), Math.floor(v.w / 230));
      const gap = 12;
      const cw = small ? (v.w - 24 - 32 - gap) / 2 : 200,
        ch = small ? 128 : 146;
      const rows = Math.max(1, Math.ceil(p.items.length / cols));
      const w = cols * cw + (cols - 1) * gap + 32,
        h = Math.min(v.h - 24, rows * ch + (rows - 1) * gap + 72);
      const r = { x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h };
      const list = p.items.map((i) => ({ id: key(i.id), label: i.title }));
      ui.overlay({
        id,
        rect: r,
        backdrop: true,
        motion: "fade",
        initialFocus: local(ui, id, () => ({ start: "" })).start || undefined,
        dismiss: shut,
        key: (e) => {
          if (
            moveFocus(ui, e, list, { horizontal: true }) ||
            (e.key.startsWith("Arrow") && jump(ui, e.key, list, cols))
          )
            return true;
          const item = p.items.find((i) => key(i.id) === ui.focus);
          if (e.key === "Delete" && item && p.close) {
            shut();
            p.close(item.id);
            return true;
          }
          return false;
        },
        draw: () => {
          popupPanel(ui, r);
          ui.text("Open windows", r.x + 16, r.y + 15, 17, colors.text, w - 80);
          iconButton(
            ui,
            `${id}-close`,
            "Close",
            "close",
            { x: r.x + r.w - 44, y: r.y + 8, w: 34, h: 30 },
            shut,
          );
          if (!p.items.length)
            ui.text(
              "No windows are open.",
              r.x + 16,
              r.y + 56,
              14,
              colors.textMuted,
              w - 32,
            );
          p.items.forEach((item, i) => {
            const card = {
              x: r.x + 16 + (i % cols) * (cw + gap),
              y: r.y + 52 + Math.floor(i / cols) * (ch + gap),
              w: cw,
              h: ch,
            };
            if (card.y + card.h > r.y + r.h - 8) return;
            drawCard(ui, key(item.id), card, item, p, v, () => {
              shut();
              p.choose(item.id);
            });
          });
        },
      });
    },
  };
}

function jump(
  ui: CanvasUI,
  pressed: string,
  list: readonly { id: string }[],
  cols: number,
) {
  const at = list.findIndex((i) => i.id === ui.focus);
  const to = at + (pressed === "ArrowDown" ? cols : -cols);
  if (list[to]) ui.focus = list[to].id;
  ui.keyboard = true;
  ui.invalidate();
  return true;
}

function drawCard(
  ui: CanvasUI,
  id: string,
  r: Rect,
  item: DockItem,
  p: WindowSwitcherProps,
  desk: Rect,
  action: () => void,
) {
  const s = interaction(ui, id);
  plate(ui, r, { ...s, selected: item.active, outline: true });
  const map = { x: r.x + 10, y: r.y + 10, w: r.w - 20, h: r.h - 56 };
  chamfer(ui, map, 4);
  ui.ctx.fillStyle = alpha(colors.background, 0.55);
  ui.ctx.fill();
  // The icon sits inside the window's outline, or in the middle without one.
  let mark = map;
  const box = p.rect?.(item.id);
  if (box && !item.minimised) {
    const k = Math.min(map.w / desk.w, map.h / desk.h);
    const ox = map.x + (map.w - desk.w * k) / 2,
      oy = map.y + (map.h - desk.h * k) / 2;
    mark = { x: ox + box.x * k, y: oy + box.y * k, w: box.w * k, h: box.h * k };
    chamfer(ui, mark, 3);
    ui.ctx.fillStyle = alpha(colors.primary, 0.16);
    ui.ctx.fill();
    ui.ctx.strokeStyle = colors.primary;
    ui.ctx.lineWidth = 1;
    ui.ctx.stroke();
  }
  const m = clamp(Math.min(mark.w, mark.h) - 6, 12, 28);
  drawIcon(
    ui,
    {
      x: mark.x + mark.w / 2 - m / 2,
      y: mark.y + mark.h / 2 - m / 2,
      w: m,
      h: m,
    },
    item.icon ?? "tile",
    item.minimised ? colors.textMuted : colors.primary,
  );
  ui.text(item.title, r.x + 12, r.y + r.h - 40, 14, colors.text, r.w - 24);
  ui.text(
    describe(item),
    r.x + 12,
    r.y + r.h - 21,
    12,
    item.unsaved ? colors.warning : colors.textMuted,
    r.w - 24,
  );
  press(
    ui,
    id,
    r,
    { role: "option", label: item.title, description: describe(item) },
    action,
  );
}
