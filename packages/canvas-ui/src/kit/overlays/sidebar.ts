import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  colors,
  drawIcon,
  glide,
  iconButton,
  type KitIcon,
  overline,
  rowHeight,
  rule,
  scrollState,
  scrollView,
} from "./parts";
import { createSheet } from "./dialog";
import { drawVerticalTabs, type NavSection } from "./tabs";

export interface SidebarProps {
  readonly title: string;
  readonly icon?: KitIcon;
  readonly sections: readonly NavSection[];
  readonly value: string;
  readonly change: (id: string) => void;
  readonly collapsed: boolean;
  readonly collapse: (collapsed: boolean) => void;
  /** Pinned under the list, such as the signed-in player. */
  readonly footer?: {
    readonly height: number;
    readonly draw: (r: Rect, collapsed: boolean) => void;
  };
}
export const SIDEBAR_WIDTH = 220,
  SIDEBAR_RAIL = 60;

/** Main navigation beside the page. Collapsed, it is a rail of icons with
 * tooltips. Returns the width used, which moves while it opens. */
export function createSidebar(ui: CanvasUI, id: string) {
  const scroll = scrollState();
  return {
    draw(r: Rect, p: SidebarProps) {
      const w = Math.round(
        glide(
          ui,
          `${id}-width`,
          p.collapsed ? SIDEBAR_RAIL : Math.min(SIDEBAR_WIDTH, r.w),
        ),
      );
      // Labels need room, so they appear once the panel is nearly open.
      const slim = w < SIDEBAR_WIDTH - 50;
      const box = { ...r, w };
      ui.panel(box);
      const size = rowHeight(ui, 32);
      if (slim)
        iconButton(
          ui,
          `${id}-toggle`,
          `Expand ${p.title}`,
          "sidebar",
          { x: r.x + (w - size) / 2, y: r.y + 10, w: size, h: size },
          () => p.collapse(false),
          { expanded: false },
        );
      else {
        if (p.icon)
          drawIcon(
            ui,
            { x: r.x + 16, y: r.y + 16, w: 20, h: 20 },
            p.icon,
            colors.primary,
          );
        overline(
          ui,
          p.title,
          r.x + (p.icon ? 46 : 16),
          r.y + 19,
          w - (p.icon ? 46 : 16) - size - 14,
        );
        iconButton(
          ui,
          `${id}-toggle`,
          `Collapse ${p.title}`,
          "sidebar",
          { x: r.x + w - size - 8, y: r.y + 10, w: size, h: size },
          () => p.collapse(true),
          { expanded: true },
        );
      }
      const top = r.y + size + 20;
      rule(ui, r.x + 8, top - 5, w - 16);
      const foot = p.footer ? p.footer.height + 9 : 6;
      scrollView(
        ui,
        id,
        { x: r.x + 8, y: top, w: w - 16, h: r.y + r.h - foot - top },
        scroll,
        (content) =>
          drawVerticalTabs(ui, id, content, { ...p, collapsed: slim }),
      );
      if (p.footer) {
        const y = r.y + r.h - p.footer.height - 6;
        rule(ui, r.x + 8, y - 3, w - 16);
        p.footer.draw({ x: r.x + 8, y, w: w - 16, h: p.footer.height }, slim);
      }
      return w;
    },
  };
}

/** The same navigation as a sheet, for screens too narrow for a sidebar. It
 * closes after a choice. */
export function createSectionDrawer(ui: CanvasUI, id: string) {
  const sheet = createSheet(ui, id);
  return {
    isOpen: sheet.isOpen,
    open: sheet.open,
    close: sheet.close,
    draw: (
      p: Pick<SidebarProps, "title" | "icon" | "sections" | "value" | "change">,
    ) =>
      sheet.draw({
        side: "left",
        size: 290,
        title: p.title,
        icon: p.icon,
        initialFocus: ui.keyboard ? `${id}-${p.value}` : undefined,
        draw: (r) =>
          drawVerticalTabs(ui, id, r, {
            sections: p.sections,
            value: p.value,
            manual: true,
            change: (value) => {
              sheet.close();
              p.change(value);
            },
          }),
      }),
  };
}
