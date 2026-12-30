import type { ItemAction } from "../../item-actions";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  clamp,
  colors,
  drawIcon,
  drawShortcut,
  interaction,
  type KitIcon,
  local,
  moveFocus,
  overline,
  plate,
  press,
  rowHeight,
  rule,
  scrollState,
  scrollView,
  type ScrollState,
  shortcutWidth,
  textRight,
  textWidth,
  viewportOf,
} from "./parts";
import {
  placePopup,
  popupMotion,
  popupPanel,
  type PopupPlacement,
} from "./place";
import { anchorRect, type PopupAnchor } from "./popover";

interface RowBase {
  readonly id: string;
  readonly label: string;
  /** Full spoken words for screen readers when `label` is shortened under a heading. */
  readonly spoken?: string;
  readonly icon?: KitIcon;
  readonly detail?: string;
  /** Keys to show, such as "mod+s". Showing them does not register them. */
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  /** Why the row is unavailable. Disables it and is shown under the label. */
  readonly disabledReason?: string;
}
export type MenuEntry =
  | (RowBase & {
      readonly kind?: "item";
      readonly hint?: string;
      readonly action: () => void;
    })
  /** A toggle. It stays open when pressed. */
  | (RowBase & {
      readonly kind: "check";
      readonly checked: boolean;
      readonly change: (checked: boolean) => void;
    })
  | (RowBase & {
      readonly kind: "radio";
      readonly checked: boolean;
      readonly change: () => void;
    })
  | (RowBase & {
      readonly kind: "submenu";
      readonly entries: readonly MenuEntry[];
    })
  | {
      readonly kind: "label";
      readonly id: string;
      readonly label: string;
      /** A reading, not a heading: as written, so "km" stays "km". */
      readonly plain?: boolean;
    }
  | { readonly kind: "separator"; readonly id: string };
type MenuRow = Exclude<MenuEntry, { kind: "label" | "separator" }>;

/** Use the entries of an existing inventory or scene action menu. */
export const menuFromActions = (
  actions: readonly ItemAction[],
): readonly MenuEntry[] =>
  actions.flatMap((a, i): MenuEntry[] => {
    const base = {
      id: a.id,
      label: a.label,
      danger: a.danger,
      disabled: a.disabled,
    };
    const row: MenuEntry =
      a.checked !== undefined || a.selected !== undefined
        ? {
            ...base,
            kind: a.checked !== undefined ? "check" : "radio",
            checked: !!(a.checked ?? a.selected),
            change: a.action,
          }
        : { ...base, hint: a.hint, action: a.action };
    return a.dividerBefore && i > 0
      ? [{ kind: "separator", id: `${a.id}-divider` }, row]
      : [row];
  });

const isRow = (e: MenuEntry): e is MenuRow =>
  e.kind !== "label" && e.kind !== "separator";
const unavailable = (e: MenuRow) => !!(e.disabled || e.disabledReason);
const PAD = 6;

function entryHeight(ui: CanvasUI, e: MenuEntry) {
  if (e.kind === "separator") return 9;
  if (e.kind === "label") return 26;
  const second = e.disabledReason ?? e.detail;
  return rowHeight(ui, second ? 44 : 30);
}
/** Room for icons and marks, only in menus that have any. */
const gutter = (entries: readonly MenuEntry[]) =>
  entries.some((e) => isRow(e) && (e.icon || "checked" in e)) ? 34 : 14;

function menuSize(ui: CanvasUI, entries: readonly MenuEntry[], title = "") {
  const lead = gutter(entries);
  let w = Math.max(
      // Capitals, drawn spaced apart, as `overline` does it.
      title
        ? textWidth(ui, title.toUpperCase(), 13) + title.length * 1.4 + 32
        : 0,
      150,
    ),
    h = PAD * 2 + (title ? 28 : 0);
  for (const e of entries) {
    h += entryHeight(ui, e);
    if (!isRow(e)) {
      if (e.kind === "label")
        w = Math.max(
          w,
          e.plain
            ? textWidth(ui, e.label, 13) + 20 + PAD * 2
            : // The capitals are drawn spaced apart.
              textWidth(ui, e.label.toUpperCase(), 11) +
                e.label.length * 2.8 +
                20 +
                PAD * 2,
        );
      continue;
    }
    const end =
      e.kind === "submenu"
        ? 22
        : e.shortcut
          ? shortcutWidth(ui, e.shortcut, 11) + 18
          : "hint" in e && e.hint
            ? textWidth(ui, e.hint, 13) + 18
            : 0;
    w = Math.max(
      w,
      textWidth(ui, e.label, 15) + lead + 24 + end,
      textWidth(ui, e.disabledReason ?? e.detail ?? "", 12) + lead + 24,
    );
  }
  return { w: Math.min(Math.ceil(w), 320), h };
}

interface Level {
  scroll: ScrollState;
}
interface MenuState {
  owner: string;
  anchor?: PopupAnchor;
  /** Open submenu ids, outermost first. */
  path: string[];
  levels: Level[];
  /** A hovered row waiting to open or close a submenu. */
  aim?: { key: string; at: number };
}
const HOVER_OPEN = 130;

/** The open menu of this canvas. Only one trigger's menu can be open. */
const state = (ui: CanvasUI) =>
  local<MenuState>(ui, "menu", () => ({ owner: "", path: [], levels: [] }));

export interface MenuOptions extends PopupPlacement {
  readonly title?: string;
  readonly minWidth?: number;
  readonly arrow?: boolean;
  /** Areas that keep working while the menu is open. */
  readonly within?: readonly Rect[];
  /** Left or Right pressed where no submenu can use it, for a menu bar. */
  readonly sideways?: (step: 1 | -1) => void;
  readonly onClose?: () => void;
}

export const menuIsOpen = (ui: CanvasUI, id: string) => state(ui).owner === id;
export function closeMenu(ui: CanvasUI) {
  Object.assign(state(ui), { owner: "", path: [], levels: [], aim: undefined });
  ui.invalidate();
}
/** Open the menu drawn by `drawMenu` with the same id, at a control or a point. */
export function openMenu(ui: CanvasUI, id: string, anchor: PopupAnchor) {
  Object.assign(state(ui), {
    owner: id,
    anchor,
    path: [],
    levels: [],
    aim: undefined,
  });
  ui.invalidate();
}
export const toggleMenu = (ui: CanvasUI, id: string, anchor: PopupAnchor) =>
  menuIsOpen(ui, id) ? closeMenu(ui) : openMenu(ui, id, anchor);

/** Draw a menu if it is open. Entries are read again on every paint, so a row
 * that becomes unavailable cannot run its old command. */
export function drawMenu(
  ui: CanvasUI,
  id: string,
  entries: readonly MenuEntry[],
  options: MenuOptions = {},
) {
  const s = state(ui);
  if (s.owner !== id || !s.anchor) return false;
  const anchor = anchorRect(ui, s.anchor);
  if (!anchor || !entries.length) {
    closeMenu(ui);
    options.onClose?.();
    return false;
  }
  const close = () => {
    if (s.owner !== id) return;
    closeMenu(ui);
    options.onClose?.();
  };
  const setPath = (path: string[]) => {
    s.path = path;
    s.levels.length = Math.min(s.levels.length, path.length + 1);
    s.aim = undefined;
    ui.invalidate();
  };
  /** Submenu rows open on hover, after a pause long enough to cross diagonally. */
  const aim = (key: string, run: () => void) => {
    const now = performance.now();
    if (s.aim?.key !== key) {
      s.aim = { key, at: now + HOVER_OPEN };
      setTimeout(() => ui.invalidate(), HOVER_OPEN + 5);
    } else if (now >= s.aim.at) run();
  };

  const level = (
    depth: number,
    prefix: string,
    list: readonly MenuEntry[],
    at: Rect,
    place: MenuOptions,
  ) => {
    const scroll = (s.levels[depth] ??= { scroll: scrollState() }).scroll;
    const size = menuSize(ui, list, depth ? "" : options.title);
    const placed = placePopup(
      at,
      { w: Math.max(size.w, depth ? 0 : (options.minWidth ?? 0)), h: size.h },
      viewportOf(ui),
      place,
    );
    const r = placed.rect;
    const rows = list.filter(isRow).map((e) => ({
      id: `${prefix}-${e.id}`,
      label: e.label,
      disabled: unavailable(e),
    }));
    const overlayId = depth ? `${prefix}-menu` : id;
    ui.overlay({
      id: overlayId,
      rect: r,
      within: depth ? undefined : options.within,
      motion: popupMotion(placed.side),
      dismiss: (reason) => {
        if (depth && reason !== "blur") setPath(s.path.slice(0, depth - 1));
        else close();
      },
      key: (e) => {
        if (moveFocus(ui, e, rows, { letters: true })) return true;
        const row = list
          .filter(isRow)
          .find((x) => `${prefix}-${x.id}` === ui.focus);
        if (e.key === "ArrowRight") {
          if (row?.kind === "submenu" && !unavailable(row)) {
            ui.keyboard = true;
            setPath([...s.path.slice(0, depth), row.id]);
          } else options.sideways?.(1);
          return true;
        }
        if (e.key === "ArrowLeft") {
          if (depth) setPath(s.path.slice(0, depth - 1));
          else options.sideways?.(-1);
          return true;
        }
        return false;
      },
      draw: () => {
        popupPanel(ui, r, {
          placed: !depth && options.arrow ? placed : undefined,
        });
        const lead = gutter(list);
        let top = r.y + PAD;
        if (!depth && options.title) {
          overline(ui, options.title, r.x + 14, r.y + 12, r.w - 28);
          top += 28;
        }
        let open:
          { row: MenuRow & { kind: "submenu" }; rect: Rect } | undefined;
        scrollView(
          ui,
          overlayId,
          { x: r.x + PAD, y: top, w: r.w - PAD * 2, h: r.y + r.h - PAD - top },
          scroll,
          (content) => {
            let y = content.y;
            list.forEach((e) => {
              const h = entryHeight(ui, e);
              const row = { x: content.x, y, w: content.w, h };
              y += h;
              if (e.kind === "separator")
                return rule(ui, row.x + 6, row.y + 4, row.w - 12);
              if (e.kind === "label" && e.plain)
                return ui.text(
                  e.label,
                  row.x + 10,
                  row.y + 6,
                  13,
                  colors.textMuted,
                  row.w - 20,
                );
              if (e.kind === "label")
                return overline(
                  ui,
                  e.label,
                  row.x + 10,
                  row.y + 9,
                  row.w - 20,
                  colors.textMuted,
                  11,
                );
              const rowId = `${prefix}-${e.id}`;
              const isOpen = e.kind === "submenu" && s.path[depth] === e.id;
              if (isOpen) open = { row: e, rect: row };
              if (
                ui.hover === rowId &&
                ui.pointerType !== "touch" &&
                ui.inputModality === "pointer"
              ) {
                if (e.kind === "submenu" && !unavailable(e) && !isOpen)
                  aim(rowId, () => setPath([...s.path.slice(0, depth), e.id]));
                else if (!isOpen && s.path.length > depth)
                  aim(rowId, () => setPath(s.path.slice(0, depth)));
                else s.aim = undefined;
              }
              drawRow(ui, rowId, row, e, rows, lead, isOpen, () => {
                if (e.kind === "submenu")
                  setPath([...s.path.slice(0, depth), e.id]);
                else if (e.kind === "check") e.change(!e.checked);
                else {
                  close();
                  if (e.kind === "radio") e.change();
                  else e.action();
                }
                ui.invalidate();
              });
            });
            return y - content.y;
          },
        );
        if (open)
          level(
            depth + 1,
            `${prefix}-${open.row.id}`,
            open.row.entries,
            open.rect,
            // On a phone the submenu covers its parent instead of leaving the screen.
            { side: "right", align: "start", gap: 4 },
          );
      },
    });
  };
  level(0, id, entries, anchor, {
    side: "bottom",
    align: "start",
    gap: options.arrow ? 9 : 5,
    ...options,
  });
  return true;
}

function drawRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  e: MenuRow,
  rows: readonly { id: string }[],
  lead: number,
  open: boolean,
  action: () => void,
) {
  const disabled = unavailable(e);
  const s = interaction(ui, id, disabled);
  const tone = e.danger ? colors.danger : colors.primary;
  const lit = s.hovered || s.focused || open;
  plate(ui, inset1(r), { ...s, hovered: lit, tone });
  if (lit) {
    ui.ctx.fillStyle = tone;
    ui.ctx.fillRect(r.x + 1, r.y + 7, 2, r.h - 14);
  }
  const text = disabled
    ? alpha(colors.textMuted, 0.75)
    : e.danger
      ? colors.danger
      : colors.text;
  const mark = { x: r.x + 10, y: r.y + r.h / 2 - 8, w: 16, h: 16 };
  if (e.kind === "check" || e.kind === "radio") {
    if (e.checked)
      drawIcon(
        ui,
        mark,
        e.kind === "check" ? "check" : "dot",
        disabled ? text : colors.primary,
      );
    else if (e.kind === "radio") {
      ui.ctx.strokeStyle = colors.border;
      ui.ctx.beginPath();
      ui.ctx.arc(mark.x + 8, mark.y + 8, 3, 0, Math.PI * 2);
      ui.ctx.stroke();
    }
  } else if (e.icon)
    drawIcon(
      ui,
      mark,
      e.icon,
      disabled || e.danger ? text : lit ? tone : colors.textSecondary,
    );
  const right = r.x + r.w - 10;
  let end = 0;
  const cy = r.y + r.h / 2;
  if (e.kind === "submenu") {
    end = 18;
    drawIcon(
      ui,
      { x: right - 12, y: cy - 6, w: 12, h: 12 },
      "chevron-right",
      disabled ? text : lit ? tone : colors.textSecondary,
    );
  } else if (e.shortcut)
    end =
      drawShortcut(
        ui,
        e.shortcut,
        right,
        cy,
        11,
        disabled ? text : colors.textSecondary,
      ) + 10;
  else if ("hint" in e && e.hint) {
    end = textWidth(ui, e.hint, 13) + 10;
    textRight(ui, e.hint, right, cy - 7, 13, colors.textMuted);
  }
  const x = r.x + lead,
    w = right - x - end;
  const second = e.disabledReason ?? e.detail;
  ui.text(e.label, x, cy - (second ? 16 : 8), 15, text, w);
  if (second)
    ui.text(
      second,
      x,
      cy + 3,
      12,
      e.disabledReason ? colors.warning : colors.textMuted,
      right - x,
    );
  press(
    ui,
    id,
    r,
    {
      role: "option",
      label: e.spoken ?? e.label,
      description: second,
      disabled,
      checked: "checked" in e ? e.checked : undefined,
      expanded: e.kind === "submenu" ? open : undefined,
      position: {
        index: rows.findIndex((x) => x.id === id),
        total: rows.length,
      },
    },
    action,
  );
}
const inset1 = (r: Rect): Rect => ({ x: r.x, y: r.y + 1, w: r.w, h: r.h - 2 });

/** A button that opens a menu under itself. */
export function drawMenuButton(
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  entries: readonly MenuEntry[],
  options: MenuOptions & {
    disabled?: boolean;
    icon?: KitIcon;
    variant?: "secondary" | "ghost" | "primary";
  } = {},
) {
  const menu = `${id}-menu`;
  const open = menuIsOpen(ui, menu);
  ui.button(id, "", r, () => toggleMenu(ui, menu, id), {
    variant: options.variant ?? "secondary",
    disabled: options.disabled,
    selected: open,
    description: label,
    a11y: { role: "select", label, expanded: open },
  });
  ui.onButton(() => {
    const tone = options.disabled ? colors.textMuted : colors.text;
    let x = r.x + 12;
    if (options.icon) {
      drawIcon(
        ui,
        { x, y: r.y + r.h / 2 - 8, w: 16, h: 16 },
        options.icon,
        tone,
      );
      x += 23;
    }
    ui.text(label, x, r.y + r.h / 2 - 8, 15, tone, r.x + r.w - x - 26);
    drawIcon(
      ui,
      { x: r.x + r.w - 22, y: r.y + r.h / 2 - 6, w: 12, h: 12 },
      open ? "chevron-up" : "chevron-down",
      options.disabled ? tone : colors.primary,
    );
  });
  return drawMenu(ui, menu, entries, { minWidth: r.w, ...options });
}

/** Right-click, Shift+F10 and touch hold open the menu at the pointer. Call after
 * drawing the target; `target` is the id of its control. */
export function drawContextMenu(
  ui: CanvasUI,
  target: string,
  entries: readonly MenuEntry[],
  options: MenuOptions & {
    /** A plain area to respond on when the target has no control of its own. */
    area?: Rect;
    label?: string;
  } = {},
) {
  const menu = `${target}-context`;
  let hit = ui.hits.find((h) => h.id === target);
  if (!hit && options.area) {
    const s = interaction(ui, target);
    if (s.focused) plate(ui, options.area, { focused: true });
    hit = press(
      ui,
      target,
      options.area,
      { role: "region", label: options.label ?? "Actions" },
      () => {},
      { cursor: "default" },
    );
  }
  if (hit && !hit.disabled) {
    const hold = local(ui, "hold", () => ({ id: "", at: 0, x: 0, y: 0 }));
    const show = (x: number, y: number) =>
      openMenu(ui, menu, { x, y, w: 1, h: 1 });
    hit.context = (e) => show(e.x, e.y);
    const { press: pressed, action, drag } = hit;
    hit.press = () => {
      pressed?.();
      if (ui.pointerType !== "touch") return;
      const p = ui.pointerPosition();
      Object.assign(hold, { id: target, at: performance.now() + 480, ...p });
      setTimeout(() => ui.invalidate(), 490);
    };
    if (drag)
      hit.drag = (dx, dy) => {
        hold.id = "";
        drag(dx, dy);
      };
    if (action)
      hit.action = (e) => {
        // Lifting the finger that opened the menu is not a tap.
        if (hold.id === `${target}!`) hold.id = "";
        else action(e);
      };
    if (hold.id === target) {
      const p = ui.pointerPosition();
      if (
        !interaction(ui, target).pressed ||
        Math.hypot(p.x - hold.x, p.y - hold.y) > 8
      )
        hold.id = "";
      else if (performance.now() >= hold.at) {
        hold.id = `${target}!`;
        show(p.x, p.y);
      }
    }
  }
  return drawMenu(ui, menu, entries, { gap: 2, ...options });
}

export interface MenubarMenu {
  readonly id: string;
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  readonly disabled?: boolean;
}
/** A row of menus. It folds into one Menu button when the row does not fit. */
export function drawMenubar(
  ui: CanvasUI,
  id: string,
  r: Rect,
  menus: readonly MenubarMenu[],
) {
  const widths = menus.map((m) => Math.ceil(textWidth(ui, m.label, 15)) + 24);
  const total = widths.reduce((a, b) => a + b, 0);
  if (total > r.w)
    return void drawMenuButton(
      ui,
      `${id}-all`,
      "Menu",
      { ...r, w: Math.min(r.w, 110) },
      menus.map((m) => ({ ...m, kind: "submenu" })),
      { icon: "menu", variant: "ghost" },
    );
  let x = r.x;
  const titles = menus.map((m, i) => {
    const rect = { x, y: r.y, w: widths[i], h: r.h };
    x += widths[i];
    return { ...m, hit: `${id}-${m.id}`, menu: `${id}-${m.id}-menu`, rect };
  });
  const live = titles.filter((t) => !t.disabled);
  const opened = titles.find((t) => menuIsOpen(ui, t.menu));
  const step = (from: string, by: 1 | -1) => {
    const i = live.findIndex((t) => t.hit === from);
    return live[(i + by + live.length) % live.length];
  };
  for (const t of titles) {
    const s = interaction(ui, t.hit, t.disabled);
    const open = opened === t;
    // A mouse left resting on a title must not undo the arrow keys.
    if (opened && !open && s.hovered && ui.inputModality === "pointer") {
      // Hovering another title switches menus once one is open.
      openMenu(ui, t.menu, t.hit);
      ui.focus = "";
    }
    plate(ui, t.rect, { ...s, hovered: s.hovered || open });
    if (open) {
      ui.ctx.fillStyle = colors.primary;
      ui.ctx.fillRect(t.rect.x + 8, r.y + r.h - 2, t.rect.w - 16, 2);
    }
    ui.text(
      t.label,
      t.rect.x + 12,
      r.y + r.h / 2 - 8,
      15,
      t.disabled
        ? alpha(colors.textMuted, 0.6)
        : open || s.hovered
          ? colors.primary
          : colors.text,
    );
    press(
      ui,
      t.hit,
      t.rect,
      { role: "button", label: t.label, disabled: t.disabled, expanded: open },
      () => toggleMenu(ui, t.menu, t.hit),
      {
        // The bar is one Tab stop; arrows move along it.
        skipTab: t !== (live.find((l) => l.hit === ui.focus) ?? live[0]),
        key: (e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            ui.focus = step(t.hit, e.key === "ArrowRight" ? 1 : -1).hit;
            ui.keyboard = true;
            return true;
          }
          if (e.key !== "ArrowDown") return false;
          ui.keyboard = true;
          openMenu(ui, t.menu, t.hit);
          return true;
        },
      },
    );
  }
  for (const t of titles)
    drawMenu(ui, t.menu, t.entries, {
      within: titles.map((o) => o.rect),
      sideways: (by) => {
        const next = step(t.hit, by);
        ui.keyboard = true;
        // Escape then returns to the title whose menu is showing.
        ui.focus = next.hit;
        openMenu(ui, next.menu, next.hit);
      },
    });
}

export interface RadialItem {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  readonly disabledReason?: string;
  readonly danger?: boolean;
  readonly shortcut?: string;
  readonly action: () => void;
}
/** Quick actions around a point. Aim with the pointer, arrow keys or number keys. */
export function createRadialMenu(ui: CanvasUI, id: string) {
  let centre: { x: number; y: number } | undefined;
  let picked = -1;
  const close = () => {
    centre = undefined;
    ui.invalidate();
  };
  return {
    isOpen: () => !!centre,
    open(x: number, y: number) {
      centre = { x, y };
      picked = ui.keyboard ? 0 : -1;
      ui.invalidate();
    },
    close,
    draw(items: readonly RadialItem[], options: { title?: string } = {}) {
      if (!centre || !items.length) return;
      const outer = Math.min(136, (Math.min(ui.width, ui.height) - 24) / 2);
      const inner = outer * 0.42;
      const x = clamp(centre.x, outer + 12, ui.width - outer - 12),
        y = clamp(centre.y, outer + 12, ui.height - outer - 12);
      const slice = (Math.PI * 2) / items.length;
      const aimed = () => {
        const p = ui.pointerPosition();
        const away = Math.hypot(p.x - x, p.y - y);
        const angle = Math.atan2(p.y - y, p.x - x) + Math.PI / 2 + slice / 2;
        return away < inner || away > outer * 1.5
          ? -1
          : Math.floor(((angle + Math.PI * 2) % (Math.PI * 2)) / slice) %
              items.length;
      };
      if (ui.inputModality === "pointer") picked = aimed();
      const run = (i: number) => {
        const item = items[i];
        if (!item || item.disabledReason) return;
        close();
        item.action();
      };
      const rect = { x: x - outer, y: y - outer, w: outer * 2, h: outer * 2 };
      ui.overlay({
        id,
        rect,
        motion: "fade",
        dismiss: close,
        key: (e) => {
          const digit = Number(e.key);
          if (digit >= 1 && digit <= items.length) run(digit - 1);
          else if (e.key === "Enter" || e.key === " ") run(picked);
          else {
            const by = {
              ArrowRight: 1,
              ArrowDown: 1,
              ArrowLeft: -1,
              ArrowUp: -1,
            }[e.key];
            if (!by) return false;
            picked =
              picked < 0 ? 0 : (picked + by + items.length) % items.length;
          }
          return true;
        },
        draw: () => {
          const c = ui.ctx;
          items.forEach((item, i) => {
            const mid = i * slice - Math.PI / 2;
            const active = i === picked;
            const off = !!item.disabledReason;
            const tone = item.danger ? colors.danger : colors.primary;
            const grow = active && !off ? 5 : 0;
            const pad = items.length > 1 ? 0.025 : 0;
            c.save();
            c.beginPath();
            c.arc(
              x,
              y,
              outer + grow,
              mid - slice / 2 + pad,
              mid + slice / 2 - pad,
            );
            c.arc(
              x,
              y,
              inner,
              mid + slice / 2 - pad * 2,
              mid - slice / 2 + pad * 2,
              true,
            );
            c.closePath();
            c.fillStyle = alpha(colors.panel, 0.94);
            c.fill();
            if (active) {
              c.fillStyle = off
                ? alpha(colors.textMuted, 0.12)
                : alpha(tone, 0.24);
              c.fill();
            }
            c.strokeStyle = active && !off ? tone : colors.border;
            c.lineWidth = active ? 2 : 1;
            if (active && !off) {
              c.shadowColor = tone;
              c.shadowBlur = 8;
            }
            c.stroke();
            c.restore();
            const at = (inner + outer) / 2;
            const ix = x + Math.cos(mid) * at,
              iy = y + Math.sin(mid) * at;
            drawIcon(
              ui,
              { x: ix - 13, y: iy - 13, w: 26, h: 26 },
              item.icon,
              off ? alpha(colors.textMuted, 0.5) : active ? tone : colors.text,
            );
            const s = 26;
            press(
              ui,
              `${id}-${item.id}`,
              { x: ix - s, y: iy - s, w: s * 2, h: s * 2 },
              {
                role: "option",
                label: item.label,
                description: item.disabledReason,
                disabled: off,
                selected: active,
                position: { index: i, total: items.length },
              },
              () => run(i),
            );
          });
          c.save();
          c.beginPath();
          c.arc(x, y, inner - 6, 0, Math.PI * 2);
          c.fillStyle = alpha(colors.background, 0.94);
          c.fill();
          c.strokeStyle = colors.border;
          c.lineWidth = 1;
          c.stroke();
          c.textAlign = "center";
          const item = items[picked];
          const w = (inner - 12) * 2;
          const lines = ui.wrap(
            item?.label ?? options.title ?? "Choose",
            w,
            15,
          );
          const h =
            lines.length * 17 +
            (item?.disabledReason || item?.shortcut ? 15 : 0);
          lines.forEach((line, i) =>
            ui.text(
              line.trim(),
              x,
              y - h / 2 + i * 17,
              15,
              item ? colors.text : colors.textSecondary,
              w,
            ),
          );
          if (item?.disabledReason)
            ui.text(
              item.disabledReason,
              x,
              y + h / 2 - 14,
              12,
              colors.warning,
              w,
            );
          else if (item?.shortcut)
            ui.text(item.shortcut, x, y + h / 2 - 14, 12, colors.textMuted, w);
          c.restore();
          // A press anywhere in a slice counts, not only on its icon.
          ui.hits.push({
            id: `${id}-aim`,
            label: options.title ?? "Quick actions",
            rect,
            skipTab: true,
            // A tap lands without a paint in between, so aim again here.
            action: () => {
              const i = aimed();
              if (i < 0) close();
              else run(i);
            },
          });
        },
      });
    },
  };
}
