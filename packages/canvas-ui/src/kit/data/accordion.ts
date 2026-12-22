import type { Rect } from "../../layout";
import type { CanvasUI, GridNavigation } from "../../toolkit";
import { drawGlassFocusRing } from "../../glass-focus";
import {
  isEnter,
  isPressed,
  isSpace,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";
import {
  alpha,
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawDataIcon,
  drawGlyph,
  framePath,
  type DataBadge,
  type DataIcon,
} from "./paint";

export interface AccordionSection {
  readonly id: string;
  readonly title: string;
  readonly meta?: string;
  readonly icon?: DataIcon;
  readonly badge?: DataBadge;
  readonly disabled?: boolean;
  /** Draw the content and return its height. */
  readonly draw: (r: Rect) => number;
}

/** Sections that open under their heading. Returns the height used. */
export function createAccordion(
  ui: CanvasUI,
  id: string,
  options: {
    /** Allow several open at once. */
    multiple?: boolean;
    open?: readonly string[];
    onOpen?: (open: ReadonlySet<string>) => void;
    reducedMotion?: () => boolean;
  } = {},
) {
  const open = new Set(options.open);
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  /** Shown fraction of each section on its way open or closed. */
  const shown = new Map<string, number>();
  const heights = new Map<string, number>();
  let last = 0;
  let sections: readonly AccordionSection[] = [];
  const toggle = (section: string) => {
    const was = open.has(section);
    if (!options.multiple) open.clear();
    if (was) open.delete(section);
    else open.add(section);
    options.onOpen?.(new Set(open));
    ui.invalidate();
  };
  const move = (from: number, by: number) => {
    const count = sections.length;
    for (let n = 1; n <= count; n++) {
      const next = sections[(from + by * n + count * n) % count];
      if (next.disabled) continue;
      ui.focus = `${id}-${next.id}`;
      ui.keyboard = true;
      return true;
    }
    return true;
  };
  const nav: GridNavigation = {
    hint: "Up and Down move. Enter opens or closes",
    enter: (backward) => {
      move(backward ? 0 : -1, backward ? -1 : 1);
    },
    key: () => false,
  };
  return {
    isOpen: (section: string) => open.has(section),
    toggle,
    draw(
      r: { x: number; y: number; w: number },
      list: readonly AccordionSection[],
    ) {
      sections = list;
      const now = performance.now(),
        dt = Math.min(50, now - last);
      last = now;
      const head = targetSize(ui, 38);
      let y = r.y;
      list.forEach((section, index) => {
        const isOpen = open.has(section.id),
          headId = `${id}-${section.id}`;
        const goal = isOpen ? 1 : 0;
        let t = shown.get(section.id) ?? goal;
        if (reduced()) t = goal;
        else if (t !== goal) {
          t = goal ? Math.min(1, t + dt / 160) : Math.max(0, t - dt / 160);
          ui.fluid = true;
          ui.invalidate();
        }
        shown.set(section.id, t);
        const box = { x: r.x, y, w: r.w, h: head };
        const off = !!section.disabled;
        const hovered = !off && ui.hover === headId;
        const c = ui.ctx;
        c.save();
        framePath(ui, box, 0.5, 6);
        c.fillStyle = isPressed(ui, headId)
          ? colors.raised
          : hovered
            ? alpha(colors.primary, 0.16)
            : alpha(colors.border, isOpen ? 0.22 : 0.1);
        c.fill();
        c.strokeStyle = alpha(
          isOpen || hovered ? colors.primary : colors.border,
          off ? 0.3 : isOpen ? 0.8 : 0.6,
        );
        c.lineWidth = 1;
        c.stroke();
        c.restore();
        const ink = off ? colors.textMuted : colors.text;
        drawGlyph(
          ui,
          { x: box.x + 11, y, w: 13, h: head },
          off ? "lock" : isOpen ? "down" : "right",
          off ? colors.textMuted : colors.primary,
        );
        let x = box.x + 33,
          right = box.x + box.w - 12;
        if (section.icon) {
          drawDataIcon(
            ui,
            { x, y: y + (head - 18) / 2, w: 18, h: 18 },
            section.icon,
            colors.primary,
            off,
          );
          x += 26;
        }
        if (section.badge) {
          const w = Math.min(badgeWidth(ui, section.badge), (right - x) * 0.45);
          drawBadge(ui, right - w, y + (head - 19) / 2, section.badge, {
            max: w,
            disabled: off,
          });
          right -= w + 9;
        }
        if (section.meta) {
          const w = Math.min(120, (right - x) * 0.4);
          boxText(
            ui,
            section.meta,
            { x: right - w, y, w, h: head },
            13,
            colors.textSecondary,
            "end",
          );
          right -= w + 8;
        }
        boxText(ui, section.title, { x, y, w: right - x, h: head }, 16, ink);
        if (ui.focus === headId && ui.keyboard)
          drawGlassFocusRing(ui, box, { inset: 1 });
        pushControl(ui, {
          id: headId,
          label: section.title,
          rect: box,
          grid: nav,
          disabled: off,
          a11y: {
            role: "button",
            label: section.title,
            valueText: section.badge?.label ?? section.meta,
            expanded: isOpen,
            disabled: off,
            position: { index, total: list.length },
          },
          action: () => toggle(section.id),
          key: (e) => {
            if (e.key === "ArrowDown") return move(index, 1);
            if (e.key === "ArrowUp") return move(index, -1);
            if (e.key === "Home") return move(-1, 1);
            if (e.key === "End") return move(list.length, -1);
            if ((isEnter(e) || isSpace(e)) && ownsKeyboard(ui)) {
              if (!e.repeat) toggle(section.id);
              return true;
            }
            return false;
          },
        });
        y += head;
        if (t > 0) {
          const eased = 1 - (1 - t) ** 3;
          const inner = { x: r.x + 12, y: y + 10, w: r.w - 24, h: 0 };
          const known = heights.get(section.id);
          const full = () => (heights.get(section.id) ?? 0) + 18;
          if (t === 1) heights.set(section.id, section.draw(inner));
          else if (known !== undefined)
            ui.scrollRegion({ x: r.x, y, w: r.w, h: full() * eased }, () =>
              heights.set(section.id, section.draw(inner)),
            );
          // The first frame only measures, so nothing flashes at full height.
          else
            ui.scrollRegion({ x: r.x, y, w: r.w, h: 0 }, () =>
              heights.set(section.id, section.draw(inner)),
            );
          y += full() * (t === 1 ? 1 : known === undefined ? 0 : eased);
        }
        y += 6;
      });
      return Math.max(0, y - r.y - 6);
    },
  };
}
