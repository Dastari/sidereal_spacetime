import type { ControlVariant } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  iconButton,
  inset,
  interaction,
  type KitIcon,
  moveFocus,
  plate,
  press,
  prose,
  proseHeight,
  rowHeight,
  textCentre,
  textWidth,
} from "./parts";
import { drawMenu, menuIsOpen, type MenuEntry, toggleMenu } from "./menu";
import { drawTooltip } from "./popover";

interface ToolBase {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  /** Show the label beside the icon. */
  readonly text?: boolean;
  readonly shortcut?: string;
  readonly disabledReason?: string;
  /** Tools with a lower number move into the menu first. */
  readonly priority?: number;
}
export type ToolbarItem =
  | (ToolBase & {
      readonly kind?: "button";
      readonly danger?: boolean;
      readonly action: () => void;
    })
  | (ToolBase & {
      readonly kind: "toggle";
      readonly active: boolean;
      readonly change: (active: boolean) => void;
    })
  | (ToolBase & {
      readonly kind: "menu";
      readonly entries: readonly MenuEntry[];
    })
  | {
      /** One choice of several, such as a tool mode. Moves as one unit. */
      readonly kind: "group";
      readonly id: string;
      readonly label: string;
      readonly value: string;
      readonly change: (id: string) => void;
      readonly items: readonly ToolBase[];
      readonly priority?: number;
    }
  | { readonly kind: "separator"; readonly id: string }
  | { readonly kind: "space"; readonly id: string };

const toolWidth = (ui: CanvasUI, t: ToolBase, h: number, menu = false) =>
  (t.text || !t.icon
    ? Math.ceil(textWidth(ui, t.label, 14)) + (t.icon ? 44 : 24)
    : h) + (menu ? 16 : 0);
const itemWidth = (ui: CanvasUI, item: ToolbarItem, h: number): number =>
  item.kind === "separator"
    ? 9
    : item.kind === "space"
      ? 0
      : item.kind === "group"
        ? item.items.reduce((w, t) => w + toolWidth(ui, t, h), 6)
        : toolWidth(ui, item, h, item.kind === "menu");
const priority = (item: ToolbarItem) =>
  "priority" in item ? (item.priority ?? 0) : 0;

function toMenu(item: ToolbarItem): MenuEntry[] {
  if (item.kind === "separator") return [{ kind: "separator", id: item.id }];
  if (item.kind === "space") return [];
  if (item.kind === "group")
    return [
      { kind: "label", id: item.id, label: item.label },
      ...item.items.map((t): MenuEntry => ({
        kind: "radio",
        id: t.id,
        label: t.label,
        shortcut: t.shortcut,
        disabledReason: t.disabledReason,
        checked: item.value === t.id,
        change: () => item.change(t.id),
      })),
    ];
  const { id, label, icon, shortcut, disabledReason } = item;
  const base = { id, label, icon, shortcut, disabledReason };
  if (item.kind === "toggle")
    return [
      { ...base, kind: "check", checked: item.active, change: item.change },
    ];
  if (item.kind === "menu")
    return [{ ...base, kind: "submenu", entries: item.entries }];
  return [{ ...base, danger: item.danger, action: item.action }];
}
/** Separators only between two groups of rows. */
const tidy = (entries: readonly MenuEntry[]) =>
  entries.filter(
    (e, i) =>
      e.kind !== "separator" ||
      (i > 0 && i < entries.length - 1 && entries[i - 1].kind !== "separator"),
  );

/** A row of tools. What does not fit moves into a menu, least important first.
 * It is one Tab stop; arrow keys move between tools. */
export function drawToolbar(
  ui: CanvasUI,
  id: string,
  r: Rect,
  items: readonly ToolbarItem[],
  options: { frame?: boolean } = {},
) {
  if (options.frame !== false) ui.panel(r);
  const pad = options.frame === false ? 0 : 6;
  const h = r.h - pad * 2;
  const gap = 3;
  const room = r.w - pad * 2;
  const widths = items.map((item) => itemWidth(ui, item, h));
  const kept = new Set(items.map((_, i) => i));
  const used = () =>
    [...kept].reduce((sum, i) => sum + widths[i] + gap, -gap) +
    (kept.size < items.length ? h + gap : 0);
  const order = items
    .map((item, i) => ({ i, p: priority(item) }))
    .filter(({ i }) => items[i].kind !== "space")
    .sort((a, b) => a.p - b.p || b.i - a.i);
  for (const { i } of order) {
    if (used() <= room) break;
    kept.delete(i);
  }
  const visible = items.flatMap((item, i) =>
    kept.has(i) ? [{ item, w: widths[i] }] : [],
  );
  // A separator that lost its neighbours would only be a stray line.
  const shown = visible.filter(
    ({ item }, i) =>
      item.kind !== "separator" ||
      (i > 0 &&
        i < visible.length - 1 &&
        visible[i - 1].item.kind !== "separator"),
  );
  const spaces = shown.filter(({ item }) => item.kind === "space").length;
  const slack = Math.max(0, room - used());
  const nav: { id: string; label: string; disabled?: boolean }[] = [];
  for (const { item } of shown) {
    if (item.kind === "separator" || item.kind === "space") continue;
    for (const t of item.kind === "group" ? item.items : [item])
      nav.push({
        id: `${id}-${t.id}`,
        label: t.label,
        disabled: !!t.disabledReason,
      });
  }
  const hidden = items.filter((_, i) => !kept.has(i));
  const more = { id: `${id}-more`, label: "More tools" };
  if (hidden.length) nav.push(more);
  const stop =
    nav.find((n) => n.id === ui.focus && !n.disabled) ??
    nav.find((n) => !n.disabled);
  let x = r.x + pad;
  const y = r.y + pad;
  const tool = (
    t: ToolBase,
    box: Rect,
    run: () => void,
    state: {
      selected?: boolean;
      danger?: boolean;
      role?: "toggle" | "option";
      menu?: boolean;
    } = {},
  ) => {
    const hit = `${id}-${t.id}`;
    const off = !!t.disabledReason;
    const s = interaction(ui, hit, off);
    const tone = state.danger ? colors.danger : colors.primary;
    plate(ui, box, { ...s, selected: state.selected, tone });
    const ink = off
      ? alpha(colors.textMuted, 0.5)
      : state.selected || s.hovered
        ? tone
        : state.danger
          ? colors.danger
          : colors.textSecondary;
    const cy = box.y + box.h / 2;
    const labelled = t.text || !t.icon;
    let tx = box.x + 12;
    if (t.icon) {
      const size = 18;
      const ix = labelled
        ? tx - 1
        : box.x + (box.w - (state.menu ? 16 : 0) - size) / 2;
      drawIcon(ui, { x: ix, y: cy - size / 2, w: size, h: size }, t.icon, ink);
      tx += 24;
    }
    if (labelled)
      ui.text(
        t.label,
        tx,
        cy - 7,
        14,
        off ? ink : state.selected ? colors.text : ink,
      );
    if (state.menu)
      drawIcon(
        ui,
        { x: box.x + box.w - 16, y: cy - 5, w: 10, h: 10 },
        "chevron-down",
        ink,
      );
    press(
      ui,
      hit,
      box,
      {
        role: state.role ?? "button",
        label: t.label,
        description: t.disabledReason,
        disabled: off,
        checked: state.role === "toggle" ? !!state.selected : undefined,
        selected: state.role === "option" ? state.selected : undefined,
      },
      run,
      {
        skipTab: stop?.id !== hit,
        key: (e) => moveFocus(ui, e, nav, { horizontal: true }),
      },
    );
    if (!labelled || off || t.shortcut)
      drawTooltip(
        ui,
        hit,
        {
          title: labelled ? undefined : t.label,
          text: t.disabledReason,
          shortcut: t.shortcut,
        },
        { side: "bottom" },
      );
  };
  for (const { item, w } of shown) {
    const box = { x, y, w, h };
    if (item.kind === "separator") {
      ui.ctx.fillStyle = alpha(colors.border, 0.6);
      ui.ctx.fillRect(x + 4, y + 5, 1, h - 10);
    } else if (item.kind === "space") {
      x += slack / spaces;
    } else if (item.kind === "group") {
      chamfer(ui, inset(box, 0.5), 6);
      ui.ctx.fillStyle = colors.input;
      ui.ctx.fill();
      ui.ctx.strokeStyle = alpha(colors.border, 0.6);
      ui.ctx.lineWidth = 1;
      ui.ctx.stroke();
      let gx = x + 3;
      for (const t of item.items) {
        const tw = toolWidth(ui, t, h);
        tool(t, { x: gx, y: y + 3, w: tw, h: h - 6 }, () => item.change(t.id), {
          selected: item.value === t.id,
          role: "option",
        });
        gx += tw;
      }
    } else if (item.kind === "menu") {
      const menu = `${id}-${item.id}-menu`;
      tool(item, box, () => toggleMenu(ui, menu, `${id}-${item.id}`), {
        selected: menuIsOpen(ui, menu),
        menu: true,
      });
      drawMenu(ui, menu, item.entries);
    } else if (item.kind === "toggle")
      tool(item, box, () => item.change(!item.active), {
        selected: item.active,
        role: "toggle",
      });
    else tool(item, box, item.action, { danger: item.danger });
    x += w + gap;
  }
  if (hidden.length) {
    const menu = `${id}-more-menu`;
    const box = { x: r.x + r.w - pad - h, y, w: h, h };
    const hit = iconButton(
      ui,
      more.id,
      more.label,
      "more",
      box,
      () => toggleMenu(ui, menu, more.id),
      { selected: menuIsOpen(ui, menu), expanded: menuIsOpen(ui, menu) },
    );
    hit.skipTab = stop?.id !== more.id;
    hit.key = (e) => moveFocus(ui, e, nav, { horizontal: true });
    drawMenu(ui, menu, tidy(hidden.flatMap(toMenu)), { align: "end" });
  }
}

export interface Crumb {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  /** Other places at this level, offered in a menu. */
  readonly siblings?: readonly {
    readonly id: string;
    readonly label: string;
  }[];
}
/** Where this screen sits. Middle levels fold into a menu when space runs out,
 * and on a phone only a way back and the current name remain. */
export function drawBreadcrumb(
  ui: CanvasUI,
  id: string,
  r: Rect,
  crumbs: readonly Crumb[],
  go: (id: string) => void,
) {
  if (!crumbs.length) return;
  const size = 15,
    sep = 20;
  const natural = (c: Crumb) =>
    Math.ceil(textWidth(ui, c.label, size)) +
    14 +
    (c.icon ? 21 : 0) +
    (c.siblings ? 16 : 0);
  const last = crumbs.length - 1;
  const cy = r.y + r.h / 2;
  let x = r.x;
  const crumb = (i: number, width: number) => {
    const c = crumbs[i];
    const hit = `${id}-${c.id}`;
    const current = i === last;
    const menu = `${hit}-menu`;
    const s = interaction(ui, hit);
    const box = { x, y: r.y, w: width, h: r.h };
    if (!current || c.siblings) plate(ui, inset(box, 0, 3), s);
    const tone = current
      ? colors.text
      : s.hovered
        ? colors.primary
        : colors.textSecondary;
    let tx = x + 7;
    if (c.icon) {
      drawIcon(ui, { x: tx, y: cy - 8, w: 16, h: 16 }, c.icon, tone);
      tx += 21;
    }
    const room = x + width - tx - 5 - (c.siblings ? 16 : 0);
    ui.text(c.label, tx, cy - 8, size, tone, room);
    if (c.siblings)
      drawIcon(
        ui,
        { x: x + width - 17, y: cy - 5, w: 10, h: 10 },
        "chevron-down",
        tone,
      );
    if (!current || c.siblings)
      press(
        ui,
        hit,
        box,
        {
          role: "button",
          label: c.label,
          selected: current,
          expanded: c.siblings ? menuIsOpen(ui, menu) : undefined,
        },
        () => (c.siblings ? toggleMenu(ui, menu, hit) : go(c.id)),
      );
    if (c.siblings)
      drawMenu(
        ui,
        menu,
        c.siblings.map((o) => ({
          kind: "radio",
          id: o.id,
          label: o.label,
          checked: o.id === c.id,
          change: () => go(o.id),
        })),
      );
    x += width;
    if (!current) {
      drawIcon(
        ui,
        { x: x + 5, y: cy - 5, w: 10, h: 10 },
        "chevron-right",
        colors.textMuted,
      );
      x += sep;
    }
  };
  const widths = crumbs.map(natural);
  const total = widths.reduce((a, b) => a + b + sep, -sep);
  if (total <= r.w) return crumbs.forEach((_, i) => crumb(i, widths[i]));
  if (r.w < 300 && last > 0) {
    // Too narrow for a path: one step back and the current place.
    const s = Math.min(r.h, 44);
    iconButton(
      ui,
      `${id}-back`,
      `Back to ${crumbs[last - 1].label}`,
      "chevron-left",
      { x, y: cy - s / 2, w: s, h: s },
      () => go(crumbs[last - 1].id),
    );
    x += s + 4;
    return crumb(last, Math.min(widths[last], r.w - s - 4));
  }
  const fold = 34;
  let tail = last;
  let used = widths[0] + sep + fold + sep + widths[last];
  while (tail - 1 > 0 && used + widths[tail - 1] + sep <= r.w)
    used += widths[--tail] + sep;
  crumb(0, Math.min(widths[0], r.w * 0.35));
  const folded = crumbs.slice(1, tail);
  if (folded.length) {
    const menu = `${id}-fold-menu`;
    iconButton(
      ui,
      `${id}-fold`,
      `${folded.length} more levels`,
      "more",
      { x, y: r.y + 3, w: fold, h: r.h - 6 },
      () => toggleMenu(ui, menu, `${id}-fold`),
      { selected: menuIsOpen(ui, menu), expanded: menuIsOpen(ui, menu) },
    );
    drawMenu(
      ui,
      menu,
      folded.map((c) => ({
        id: c.id,
        label: c.label,
        icon: c.icon,
        action: () => go(c.id),
      })),
    );
    x += fold;
    drawIcon(
      ui,
      { x: x + 5, y: cy - 5, w: 10, h: 10 },
      "chevron-right",
      colors.textMuted,
    );
    x += sep;
  }
  for (let i = tail; i <= last; i++)
    crumb(i, i === last ? Math.min(widths[i], r.x + r.w - x) : widths[i]);
}

/** Page numbers with gaps: 1 … 4 5 6 … 20. */
export function pageNumbers(page: number, pages: number, slots: number) {
  if (pages <= slots) return Array.from({ length: pages }, (_, i) => i + 1);
  const middle = Math.max(1, slots - 4);
  const from = clamp(page - Math.floor(middle / 2), 3, pages - middle - 1);
  // Near an end the gap there goes, which frees a place for one more number.
  const low = page <= middle + 1,
    high = !low && page >= pages - middle;
  const start = low ? 2 : high ? pages - middle - 1 : from;
  const count = low || high ? middle + 1 : middle;
  const list: (number | "gap")[] = [1];
  if (start > 2) list.push("gap");
  for (let i = 0; i < count; i++) list.push(start + i);
  if (start + count < pages) list.push("gap");
  list.push(pages);
  return list;
}
/** Page through a long list. Narrow boxes show the position instead of numbers. */
export function drawPager(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly page: number;
    readonly pages: number;
    readonly change: (page: number) => void;
    /** What the pages hold, such as "214 contacts". */
    readonly summary?: string;
    readonly disabled?: boolean;
  },
) {
  const pages = Math.max(1, p.pages),
    page = clamp(p.page, 1, pages);
  const s = r.h;
  const summary =
    p.summary && r.w > 480 ? textWidth(ui, p.summary, 14) + 24 : 0;
  if (summary)
    ui.text(
      p.summary!,
      r.x,
      r.y + r.h / 2 - 7,
      14,
      colors.textSecondary,
      summary,
    );
  const slots = Math.floor((r.w - summary - s * 2 - 12) / (s + 3));
  const key = (e: { key: string }) => {
    const to = {
      ArrowLeft: page - 1,
      ArrowRight: page + 1,
      Home: 1,
      End: pages,
    }[e.key];
    if (to === undefined || p.disabled) return false;
    p.change(clamp(to, 1, pages));
    return true;
  };
  const arrow = (x: number, by: 1 | -1) => {
    const off = !!p.disabled || page + by < 1 || page + by > pages;
    iconButton(
      ui,
      `${id}-${by < 0 ? "previous" : "next"}`,
      by < 0 ? "Previous page" : "Next page",
      by < 0 ? "chevron-left" : "chevron-right",
      { x, y: r.y, w: s, h: s },
      () => p.change(page + by),
      { disabled: off },
    ).key = key;
  };
  if (slots < 7) {
    const w = r.w - summary;
    arrow(r.x + summary, -1);
    textCentre(
      ui,
      `Page ${page} of ${pages}`,
      r.x + summary + w / 2,
      r.y + r.h / 2 - 7,
      14,
      colors.text,
      w - s * 2 - 10,
    );
    arrow(r.x + r.w - s, 1);
    return;
  }
  const list = pageNumbers(page, pages, Math.min(9, slots));
  let x = r.x + r.w - (list.length + 2) * (s + 3) + 3;
  arrow(x, -1);
  x += s + 3;
  for (const n of list) {
    const box = { x, y: r.y, w: s, h: s };
    x += s + 3;
    if (n === "gap") {
      textCentre(ui, "…", box.x + s / 2, r.y + s / 2 - 9, 15, colors.textMuted);
      continue;
    }
    const hit = `${id}-${n}`;
    const state = interaction(ui, hit, p.disabled);
    plate(ui, box, { ...state, selected: n === page });
    textCentre(
      ui,
      String(n),
      box.x + s / 2,
      r.y + s / 2 - 7,
      14,
      p.disabled
        ? colors.textMuted
        : n === page
          ? colors.text
          : colors.textSecondary,
    );
    press(
      ui,
      hit,
      box,
      {
        role: "button",
        label: `Page ${n}`,
        selected: n === page,
        disabled: p.disabled,
      },
      () => p.change(n),
      { key, skipTab: n !== page },
    );
  }
  arrow(x, 1);
}

export interface WizardStep {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly status?: "error" | "skipped";
}
/** Steps of a longer task. Finished steps can be opened again. Returns the height
 * used: a row when it fits, otherwise the current step and a row of marks. */
export function drawWizardSteps(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly steps: readonly WizardStep[];
    readonly value: string;
    readonly change?: (id: string) => void;
    readonly vertical?: boolean;
  },
) {
  const at = Math.max(
    0,
    p.steps.findIndex((s) => s.id === p.value),
  );
  const n = p.steps.length;
  const c = ui.ctx;
  const mark = (i: number, cx: number, cy: number) => {
    const step = p.steps[i];
    const done = i < at && !step.status;
    const tone =
      step.status === "error"
        ? colors.danger
        : i === at
          ? colors.primary
          : done
            ? colors.success
            : colors.border;
    const box = { x: cx - 13, y: cy - 13, w: 26, h: 26 };
    c.save();
    chamfer(ui, box, 7);
    c.fillStyle =
      i === at ? alpha(tone, 0.3) : done ? alpha(tone, 0.16) : colors.input;
    c.fill();
    c.strokeStyle = tone;
    c.lineWidth = i === at ? 2 : 1;
    if (i === at) {
      c.shadowColor = tone;
      c.shadowBlur = 6;
    }
    c.stroke();
    c.restore();
    const icon: KitIcon | undefined =
      step.status === "error"
        ? "warning"
        : step.status === "skipped"
          ? "minus"
          : done
            ? "check"
            : undefined;
    if (icon)
      drawIcon(
        ui,
        inset(box, 6),
        icon,
        tone === colors.border ? colors.textMuted : tone,
      );
    else
      textCentre(
        ui,
        String(i + 1),
        cx,
        cy - 7,
        14,
        i === at ? colors.text : colors.textMuted,
      );
  };
  const hit = (i: number, box: Rect) => {
    const step = p.steps[i];
    const open = !!p.change && i < at;
    const key = `${id}-${step.id}`;
    if (open) {
      const s = interaction(ui, key);
      if (s.hovered || s.focused) plate(ui, box, s);
    }
    if (open || i === at)
      press(
        ui,
        key,
        box,
        {
          role: "tab",
          label: step.label,
          description: step.status ?? (i < at ? "complete" : undefined),
          selected: i === at,
          position: { index: i, total: n },
        },
        open ? () => p.change!(step.id) : undefined,
        { skipTab: !open, cursor: open ? undefined : "default" },
      );
  };
  const ink = (i: number) =>
    p.steps[i].status === "error"
      ? colors.danger
      : i === at
        ? colors.text
        : i < at
          ? colors.textSecondary
          : colors.textMuted;
  if (p.vertical) {
    let y = r.y;
    p.steps.forEach((step, i) => {
      const w = r.w - 44;
      const h = Math.max(
        46,
        26 + proseHeight(ui, step.detail ?? "", w, 13) + 16,
      );
      hit(i, { x: r.x, y, w: r.w, h: h - 6 });
      if (i < n - 1) {
        c.fillStyle = i < at ? colors.success : alpha(colors.border, 0.6);
        c.fillRect(r.x + 17, y + 33, 2, h - 32);
      }
      mark(i, r.x + 18, y + 18);
      ui.text(step.label, r.x + 42, y + 10, 15, ink(i), w);
      prose(ui, step.detail ?? "", r.x + 42, y + 30, w, 13, colors.textMuted);
      y += h;
    });
    return y - r.y;
  }
  const each = r.w / n;
  const widest = Math.max(...p.steps.map((s) => textWidth(ui, s.label, 14)));
  const labelled = widest + 12 <= each;
  p.steps.forEach((step, i) => {
    const cx = r.x + each * (i + 0.5);
    if (i) {
      c.fillStyle = i <= at ? colors.success : alpha(colors.border, 0.6);
      c.fillRect(cx - each + 19, r.y + 17, Math.max(0, each - 38), 2);
    }
    if (labelled) hit(i, { x: cx - each / 2 + 3, y: r.y, w: each - 6, h: 56 });
    else
      hit(i, {
        x: cx - Math.min(22, each / 2),
        y: r.y,
        w: Math.min(44, each),
        h: 36,
      });
    mark(i, cx, r.y + 18);
    if (labelled)
      textCentre(ui, step.label, cx, r.y + 37, 14, ink(i), each - 10);
  });
  if (!labelled)
    textCentre(
      ui,
      `${at + 1} of ${n}  ·  ${p.steps[at].label}`,
      r.x + r.w / 2,
      r.y + 40,
      15,
      ink(at),
      r.w,
    );
  return 60;
}

/** A row of related actions, main action last. Returns the height used. */
export function drawActionRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  actions: readonly {
    id: string;
    label: string;
    variant?: ControlVariant;
    disabled?: boolean;
    pending?: boolean;
    leading?: boolean;
    action: () => void;
  }[],
) {
  const h = rowHeight(ui, 36);
  const widths = actions.map((a) =>
    Math.max(92, textWidth(ui, a.label, 16) + 36),
  );
  const total = widths.reduce((a, b) => a + b + 10, -10);
  const tight = total > r.w;
  const each = (r.w - (actions.length - 1) * 10) / actions.length;
  let left = r.x;
  let right =
    r.x +
    r.w -
    actions.reduce((w, a, i) => w + (a.leading ? 0 : widths[i] + 10), -10);
  actions.forEach((a, i) => {
    const w = tight ? each : widths[i];
    const start = tight || a.leading;
    const x = start ? left : right;
    if (start) left += w + 10;
    else right += w + 10;
    ui.button(`${id}-${a.id}`, a.label, { x, y: r.y, w, h }, a.action, {
      variant: a.variant ?? "secondary",
      disabled: a.disabled,
      pending: a.pending,
    });
  });
  return h;
}
