import { themed } from "@sidereal/ui/theme";
import { framed } from "../../later-builds";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  glide,
  iconButton,
  inset,
  interaction,
  type KitIcon,
  moveFocus,
  overline,
  plate,
  press,
  rowHeight,
  rule,
  tag,
  textCentre,
  textWidth,
} from "./parts";
import { drawMenu, menuIsOpen, type MenuEntry, toggleMenu } from "./menu";
import { drawTooltip } from "./popover";

export interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly count?: number;
  /** A state worth finding before opening the item. */
  readonly marker?: "unsaved" | "error" | "saved";
  readonly disabledReason?: string;
}
const markerTone = themed(() => ({
  unsaved: colors.warning,
  error: colors.danger,
  saved: colors.success,
}));
export const compactCount = (n: number) =>
  n > 999 ? `${Math.floor(n / 1000)}k` : String(n);

function badges(ui: CanvasUI, item: NavItem, right: number, cy: number) {
  let w = 0;
  if (item.count !== undefined)
    w += tag(ui, compactCount(item.count), right, cy) + 6;
  if (item.marker) {
    const size = 14;
    drawIcon(
      ui,
      { x: right - w - size, y: cy - size / 2, w: size, h: size },
      item.marker === "saved"
        ? "check"
        : item.marker === "error"
          ? "warning"
          : "dot",
      markerTone[item.marker],
    );
    w += size + 4;
  }
  return w;
}
const badgeWidth = (ui: CanvasUI, item: NavItem) =>
  (item.count !== undefined
    ? Math.max(18, textWidth(ui, compactCount(item.count), 12) + 10) + 6
    : 0) + (item.marker ? 18 : 0);
const spoken = (item: NavItem) =>
  [
    item.count !== undefined && `${item.count}`,
    item.marker === "error" ? "has a problem" : item.marker,
    item.disabledReason,
  ]
    .filter(Boolean)
    .join(", ") || undefined;

/** Which tabs show and which go into the menu. The current one always shows. */
export function fitTabs(
  widths: readonly number[],
  selected: number,
  width: number,
  more: number,
  gap: number,
) {
  const all = widths.map((_, i) => i);
  if (widths.reduce((a, b) => a + b + gap, -gap) <= width)
    return { shown: all, hidden: [] as number[] };
  const room = width - more - gap;
  const shown = new Set<number>();
  let used = 0;
  if (selected >= 0) {
    shown.add(selected);
    used = widths[selected] + gap;
  }
  for (const i of all) {
    if (shown.has(i)) continue;
    if (used + widths[i] > room) break;
    shown.add(i);
    used += widths[i] + gap;
  }
  return {
    shown: all.filter((i) => shown.has(i)),
    hidden: all.filter((i) => !shown.has(i)),
  };
}

export interface TabsProps {
  readonly items: readonly NavItem[];
  readonly value: string;
  readonly change: (id: string) => void;
  readonly variant?: "underline" | "pill";
  /** A few tabs that share the whole width, so that none goes into a menu. */
  readonly even?: boolean;
  /** Letter size of even tabs. */
  readonly size?: number;
  /** Show a close button on each tab. */
  readonly close?: (id: string) => void;
  /** Show a button that adds a tab. */
  readonly add?: () => void;
}
/** Horizontal tabs. Tabs that do not fit move into a menu. Arrow keys choose, and
 * Delete closes a closable tab. */
export function drawTabs(ui: CanvasUI, id: string, r: Rect, p: TabsProps) {
  const pill = p.variant === "pill";
  const gap = pill ? 4 : 2;
  const close = p.close ? 24 : 0;
  const width = (item: NavItem) =>
    Math.ceil(textWidth(ui, item.label, 15)) +
    26 +
    (item.icon ? 23 : 0) +
    badgeWidth(ui, item) +
    (badgeWidth(ui, item) ? 4 : 0) +
    close;
  const addW = p.add ? r.h + gap : 0;
  const more = 44;
  const room = r.w - addW;
  const share = (room + gap) / Math.max(1, p.items.length) - gap;
  const widths = p.items.map((i) =>
    p.even ? share : Math.min(room - more, width(i)),
  );
  // All in one size: the longest word sets it.
  let letters = p.size ?? 15;
  if (p.even)
    while (
      letters > 12 &&
      p.items.some((i) => textWidth(ui, i.label, letters) > share - 4)
    )
      letters--;
  const selected = p.items.findIndex((i) => i.id === p.value);
  const { shown, hidden } = fitTabs(widths, selected, room, more, gap);
  const nav = shown.map((i) => ({
    id: `${id}-${p.items[i].id}`,
    label: p.items[i].label,
    disabled: !!p.items[i].disabledReason,
  }));
  const c = ui.ctx;
  if (pill) {
    chamfer(ui, inset(r, 0.5), 7);
    c.fillStyle = alpha(colors.input, 0.8);
    c.fill();
    c.strokeStyle = alpha(colors.border, 0.6);
    c.lineWidth = 1;
    if (framed()) c.stroke();
  } else rule(ui, r.x, r.y + r.h - 1, r.w);
  let x = r.x;
  const rects = shown.map((i) => {
    const rect = { x, y: r.y, w: widths[i], h: r.h };
    x += widths[i] + gap;
    return rect;
  });
  const at = rects[shown.indexOf(selected)];
  if (at) {
    // One indicator travels between tabs instead of blinking from place to place.
    const ix = r.x + glide(ui, `${id}-x`, at.x - r.x),
      iw = glide(ui, `${id}-w`, at.w);
    if (pill)
      plate(
        ui,
        { x: ix + 3, y: r.y + 3, w: iw - 6, h: r.h - 6 },
        { selected: true },
      );
    else {
      c.save();
      c.fillStyle = colors.primary;
      c.shadowColor = colors.primary;
      c.shadowBlur = 6;
      c.fillRect(ix, r.y + r.h - 3, iw, 3);
      c.restore();
    }
  }
  shown.forEach((i, n) => {
    const item = p.items[i];
    const rect = rects[n];
    const hit = nav[n].id;
    const off = nav[n].disabled;
    const current = i === selected;
    const s = interaction(ui, hit, off);
    const face = pill
      ? inset(rect, 3)
      : { ...rect, y: rect.y + 2, h: rect.h - 6 };
    plate(ui, face, { ...s, hovered: s.hovered && !current });
    const tone = off
      ? alpha(colors.textMuted, 0.55)
      : current
        ? colors.text
        : s.hovered
          ? colors.primary
          : colors.textSecondary;
    const cy = r.y + r.h / 2 - (pill ? 0 : 1);
    let tx = p.even
      ? rect.x + (rect.w - textWidth(ui, item.label, letters)) / 2 - 12
      : rect.x + 13;
    if (item.icon) {
      drawIcon(
        ui,
        { x: tx, y: cy - 8, w: 16, h: 16 },
        item.icon,
        current ? colors.primary : tone,
      );
      tx += 23;
    }
    const right = rect.x + rect.w - 11 - close;
    const taken = badges(ui, item, right, cy);
    if (p.even)
      textCentre(
        ...([
          ui,
          item.label,
          rect.x + rect.w / 2 + (item.icon ? 11 : 0),
        ] as const),
        ...([cy - letters / 2 - 0.5, letters, tone, rect.w] as const),
      );
    else ui.text(item.label, tx, cy - 8, 15, tone, right - taken - tx + 2);
    press(
      ui,
      hit,
      rect,
      {
        role: "tab",
        label: item.label,
        description: spoken(item),
        selected: current,
        disabled: off,
        position: { index: i, total: p.items.length },
      },
      () => p.change(item.id),
      {
        skipTab: !current && selected >= 0 && !off,
        key: (e) => {
          if (moveFocus(ui, e, nav, { horizontal: true })) {
            const next = shown.find(
              (k) => `${id}-${p.items[k].id}` === ui.focus,
            );
            if (next !== undefined) p.change(p.items[next].id);
            return true;
          }
          if (e.key !== "Delete" || !p.close) return false;
          p.close(item.id);
          return true;
        },
      },
    );
    if (off) drawTooltip(ui, hit, item.disabledReason!);
    if (p.close)
      iconButton(
        ui,
        `${hit}-close`,
        `Close ${item.label}`,
        "close",
        { x: rect.x + rect.w - close - 5, y: cy - 11, w: 22, h: 22 },
        () => p.close!(item.id),
      ).skipTab = true;
  });
  if (hidden.length) {
    const menu = `${id}-more-menu`;
    const box = { x: r.x + r.w - addW - more, y: r.y + 3, w: more, h: r.h - 6 };
    iconButton(
      ui,
      `${id}-more`,
      `${hidden.length} more`,
      "more",
      box,
      () => toggleMenu(ui, menu, `${id}-more`),
      { expanded: menuIsOpen(ui, menu), selected: menuIsOpen(ui, menu) },
    );
    drawMenu(
      ui,
      menu,
      hidden.map((i): MenuEntry => {
        const item = p.items[i];
        return {
          id: item.id,
          label: item.label,
          icon: item.icon,
          hint: item.count === undefined ? undefined : compactCount(item.count),
          disabledReason: item.disabledReason,
          action: () => p.change(item.id),
        };
      }),
      { align: "end" },
    );
  }
  if (p.add)
    iconButton(
      ui,
      `${id}-add`,
      "Add tab",
      "plus",
      {
        x: hidden.length ? r.x + r.w - r.h + 3 : x,
        y: r.y + 3,
        w: r.h - 6,
        h: r.h - 6,
      },
      p.add,
    );
}

export interface NavSection {
  readonly title?: string;
  readonly items: readonly NavItem[];
}
/** Section names down the side of a dialog or window. Returns the height used. */
export function drawVerticalTabs(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly sections: readonly NavSection[];
    readonly value: string;
    readonly change: (id: string) => void;
    /** Icons only, with the name in a tooltip. */
    readonly collapsed?: boolean;
    /** Where focus alone should not switch, such as page navigation. */
    readonly manual?: boolean;
  },
) {
  const h = rowHeight(ui, 36);
  const nav = p.sections
    .flatMap((s) => s.items)
    .map((i) => ({
      id: `${id}-${i.id}`,
      label: i.label,
      disabled: !!i.disabledReason,
      value: i.id,
    }));
  const known = nav.some((n) => n.value === p.value);
  let y = r.y;
  const c = ui.ctx;
  p.sections.forEach((section, at) => {
    if (section.title && !p.collapsed) {
      y += at ? 12 : 0;
      overline(
        ui,
        section.title,
        r.x + 11,
        y + 3,
        r.w - 16,
        colors.textMuted,
        11,
      );
      y += 22;
    } else if (at) {
      rule(ui, r.x + 8, y + 6, r.w - 16);
      y += 13;
    }
    for (const item of section.items) {
      const hit = `${id}-${item.id}`;
      const off = !!item.disabledReason;
      const current = item.id === p.value;
      const s = interaction(ui, hit, off);
      const box = { x: r.x, y, w: r.w, h };
      plate(ui, box, { ...s, selected: false, hovered: s.hovered && !current });
      if (current) {
        const iy = r.y + glide(ui, `${id}-y`, y - r.y);
        plate(ui, { ...box, y: iy }, { selected: true, focused: s.focused });
        c.fillStyle = colors.primary;
        c.fillRect(r.x, iy + 8, 3, h - 16);
      }
      const tone = off
        ? alpha(colors.textMuted, 0.55)
        : current
          ? colors.text
          : s.hovered
            ? colors.primary
            : colors.textSecondary;
      const cy = y + h / 2;
      if (p.collapsed) {
        const icon = { x: r.x + r.w / 2 - 10, y: cy - 10, w: 20, h: 20 };
        if (item.icon)
          drawIcon(ui, icon, item.icon, current ? colors.primary : tone);
        else textCentre(ui, item.label[0], r.x + r.w / 2, cy - 8, 16, tone);
        // The full marks, so a problem and a count differ in shape as well.
        const corner = r.x + r.w - 3;
        if (item.marker)
          badges(ui, { ...item, count: undefined }, corner, y + 10);
        else if (item.count !== undefined) {
          c.fillStyle = colors.primary;
          c.fillRect(corner - 9, y + 7, 5, 5);
        }
      } else {
        if (item.icon)
          drawIcon(
            ui,
            { x: r.x + 12, y: cy - 9, w: 18, h: 18 },
            item.icon,
            current ? colors.primary : tone,
          );
        const tx = r.x + (item.icon ? 40 : 13);
        const taken = badges(ui, item, r.x + r.w - 9, cy);
        ui.text(item.label, tx, cy - 8, 15, tone, r.x + r.w - 12 - taken - tx);
      }
      press(
        ui,
        hit,
        box,
        {
          role: "tab",
          label: item.label,
          description: spoken(item),
          selected: current,
          disabled: off,
          position: {
            index: nav.findIndex((n) => n.id === hit),
            total: nav.length,
          },
        },
        () => p.change(item.id),
        {
          skipTab: known && !current && !p.manual,
          key: (e) => {
            if (!moveFocus(ui, e, nav, { letters: true })) return false;
            const next = nav.find((n) => n.id === ui.focus);
            if (next && !p.manual) p.change(next.value);
            return true;
          },
        },
      );
      if (off || p.collapsed)
        drawTooltip(
          ui,
          hit,
          {
            title: p.collapsed ? item.label : undefined,
            text: item.disabledReason,
          },
          { side: "right" },
        );
      y += h + 3;
    }
  });
  return y - r.y;
}

/** Main places along the bottom of a phone. Extra ones move into More. */
export function drawBottomTabBar(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly items: readonly NavItem[];
    readonly value: string;
    readonly change: (id: string) => void;
  },
) {
  const most = clamp(Math.floor(r.w / 64), 2, 5);
  const fits = p.items.length <= most;
  const shown = fits ? p.items : p.items.slice(0, most - 1);
  const rest = p.items.slice(shown.length);
  const inRest = rest.find((i) => i.id === p.value);
  const cells = fits ? shown.length : most;
  const w = r.w / cells;
  ui.panel(r, true);
  const menu = `${id}-more-menu`;
  const nav = shown.map((i) => ({ id: `${id}-${i.id}`, label: i.label }));
  if (!fits) nav.push({ id: `${id}-more`, label: "More" });
  const cell = (
    n: number,
    item: NavItem,
    current: boolean,
    run: () => void,
    expanded?: boolean,
  ) => {
    const hit = `${id}-${item.id}`;
    const box = { x: r.x + n * w, y: r.y, w, h: r.h };
    const off = !!item.disabledReason;
    const s = interaction(ui, hit, off);
    plate(ui, inset(box, 4), { ...s, selected: false });
    const tone = off
      ? alpha(colors.textMuted, 0.6)
      : current
        ? colors.primary
        : s.hovered
          ? colors.text
          : colors.textSecondary;
    const mid = box.x + w / 2;
    if (item.icon)
      drawIcon(
        ui,
        { x: mid - 11, y: r.y + r.h / 2 - 19, w: 22, h: 22 },
        item.icon,
        tone,
      );
    textCentre(
      ui,
      item.label,
      mid,
      r.y + r.h / 2 + 6,
      12,
      current ? colors.text : tone,
      w - 8,
    );
    badges(ui, item, Math.min(mid + 30, box.x + w - 4), r.y + 13);
    if (current) {
      ui.ctx.fillStyle = colors.primary;
      ui.ctx.fillRect(mid - 16, r.y + 2, 32, 3);
    }
    press(
      ui,
      hit,
      box,
      {
        role: "tab",
        label: item.label,
        description: spoken(item),
        disabled: off,
        selected: current,
        expanded,
        position: { index: n, total: cells },
      },
      run,
      { key: (e) => moveFocus(ui, e, nav, { horizontal: true }) },
    );
  };
  shown.forEach((item, n) =>
    cell(n, item, item.id === p.value, () => p.change(item.id)),
  );
  if (!fits) {
    cell(
      cells - 1,
      {
        id: "more",
        label: inRest?.label ?? "More",
        icon: inRest?.icon ?? "more",
      },
      !!inRest,
      () => toggleMenu(ui, menu, `${id}-more`),
      menuIsOpen(ui, menu),
    );
    drawMenu(
      ui,
      menu,
      rest.map((item) => ({
        kind: "radio",
        id: item.id,
        label: item.label,
        checked: item.id === p.value,
        disabledReason: item.disabledReason,
        change: () => p.change(item.id),
      })),
      { side: "top", align: "end" },
    );
  }
}
