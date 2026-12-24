import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { drawStatusMessage, type CollectionStatus } from "../kit/data/paint";
import { drawBadge } from "../kit/display/badge";
import type { KitIcon } from "../kit/display/icon";
import type { KitTone } from "../kit/display/text";
import { drawText, nameText } from "../kit/display/text";
import { drawSearchBox } from "../kit/forms/text-fields";
import { drawTabs, type NavItem } from "../kit/overlays/tabs";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawDeveloperPanel } from "./panel";

export interface DeveloperSubject {
  readonly id: string;
  readonly name: string;
  /** What it is, in a few words. */
  readonly kind: string;
  readonly icon: KitIcon;
  readonly badges?: readonly {
    readonly label: string;
    readonly tone?: KitTone;
  }[];
}
export interface DeveloperInspectorPage extends NavItem {
  /** Pass a new array when the values change. */
  readonly groups?: readonly PropertyGroup[];
  readonly status?: CollectionStatus;
}
export interface DeveloperInspectorProps {
  readonly subject: DeveloperSubject;
  readonly tools: readonly ToolbarItem[];
  readonly pages: readonly DeveloperInspectorPage[];
  readonly close: () => void;
}

/** Every value of the selected thing, on a few pages with one filter. */
export function createDeveloperInspector(ui: CanvasUI, id: string) {
  const grids = new Map<string, ReturnType<typeof createPropertyGrid>>();
  let page = "",
    filter = "";
  return {
    get page() {
      return page;
    },
    open(next: string) {
      page = next;
      ui.invalidate();
    },
    draw(r: Rect, p: DeveloperInspectorProps) {
      const body = drawDeveloperPanel(ui, id, r, {
        title: nameText(p.subject.name),
        icon: p.subject.icon,
        close: p.close,
      });
      let y = body.y;
      const line = drawText(ui, p.subject.kind, body.x, y + 4, {
        size: 13,
        color: palette.muted,
        width: body.w,
      });
      let x = body.x + line + 10;
      for (const badge of p.subject.badges ?? []) {
        const w = drawBadge(ui, x, y, badge.label, { tone: badge.tone });
        x += w + 6;
      }
      y += 28;
      drawToolbar(
        ui,
        id + "-tools",
        { x: body.x, y, w: body.w, h: 32 },
        p.tools,
        { frame: false },
      );
      y += 38;
      const shown = p.pages.find((x) => x.id === page) ?? p.pages[0];
      if (!shown) return;
      drawTabs(
        ui,
        id + "-pages",
        { x: body.x, y, w: body.w, h: 36 },
        {
          items: p.pages,
          value: shown.id,
          change: (next) => {
            page = next;
            ui.invalidate();
          },
        },
      );
      y += 44;
      y +=
        drawSearchBox(
          ui,
          id + "-filter",
          { x: body.x, y, w: body.w },
          {
            label: "Filter the values",
            placeholder: "Filter values",
            value: filter,
            change: (next) => {
              filter = next;
              ui.invalidate();
            },
          },
        ) + 6;
      const rest = {
        x: body.x - 4,
        y,
        w: body.w + 8,
        h: Math.max(0, body.y + body.h - y),
      };
      if (shown.status || !shown.groups?.length)
        return void drawStatusMessage(
          ui,
          `${id}-status`,
          rest,
          shown.status ?? { kind: "empty", title: "Nothing recorded" },
        );
      let grid = grids.get(shown.id);
      if (!grid)
        grids.set(
          shown.id,
          (grid = createPropertyGrid(ui, `${id}-${shown.id}`, {
            label: shown.label,
          })),
        );
      grid.draw(rest, { groups: shown.groups, filter });
    },
  };
}
