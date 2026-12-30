import { SETTINGS_PAGES, PAGE_ICONS } from "../settings/pages";
import type { SettingsPage } from "../settings/pages";
import type { MenuPage, SystemMenuProps } from "../system-menu";
import type { CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import type { KitIcon } from "../kit/display/icon";
import { drawButton } from "../kit/display/button";
import { thumbButton } from "../kit/phone/thumb";
import { frame } from "../kit/phone/frame";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { rect } from "./play";

export interface MenuNav {
  readonly page: MenuPage;
  readonly show: (page: MenuPage | "Settings") => void;
  readonly choose: (page: SettingsPage) => void;
  readonly back: () => void;
  readonly draw: (area: Rect) => void;
  /** Puts the page back to the usual. Nothing to put back: undefined. */
  readonly reset: () => (() => void) | undefined;
}
/** All windows as signs for the thumb, and behind the last of them the settings. */
export function menu(ui: CanvasUI, p: SystemMenuProps, nav: MenuNav) {
  if (nav.page === "Home" && p.commands) return home(ui, p, nav);
  if (nav.page === "Ship")
    return nav.draw(frame(ui, { id: "system-menu", title: "Ship" }, nav.back));
  const back = nav.page === "Account" ? undefined : nav.reset();
  const a = frame(
    ui,
    {
      ...{ id: "system-menu", title: "Settings" },
      headerAction: back && {
        ...{ id: "settings-reset", label: "Reset page", compactLabel: "Reset" },
        onActivate() {
          back();
          ui.invalidate();
        },
      },
    },
    nav.back,
  );
  const tall = a.h > a.w,
    gap = tall ? 6 : 4,
    count = SETTINGS_PAGES.length,
    columns = tall ? 3 : a.h < count * (44 + gap) - gap ? 2 : 1,
    rows = Math.ceil(count / columns),
    side = columns === 1 ? Math.min(164, a.w * 0.3) : Math.min(230, a.w * 0.4),
    width = tall ? a.w : side,
    w = (width + gap) / columns - gap,
    h = tall ? 48 : Math.min(48, (a.h + gap) / rows - gap);
  SETTINGS_PAGES.forEach((id, i) =>
    drawButton(
      ui,
      "tab-" + id,
      id,
      rect(
        a.x + (i % columns) * (w + gap),
        a.y + Math.floor(i / columns) * (h + gap),
        i === count - 1 && i % columns === 0 ? width : w,
        h,
      ),
      () => nav.choose(id),
      {
        icon: w >= 118 ? PAGE_ICONS[id] : undefined,
        align: w >= 118 ? "start" : "center",
        ...{ selected: id === nav.page, fontSize: 16, a11y: { role: "tab" } },
      },
    ),
  );
  const top = tall ? rows * (h + gap) + 8 : 0,
    left = tall ? 0 : side + 20;
  nav.draw(rect(a.x + left, a.y + top, a.w - left, a.h - top));
}
function home(ui: CanvasUI, p: SystemMenuProps, nav: MenuNav) {
  const page = frame(ui, { id: "system-menu", title: "Menu" }, nav.back);
  type Tile = [string, string, KitIcon, () => void, boolean?];
  const entries: Tile[] = [
    ...p.commands!.map((c): Tile => [c.id, c.label, c.icon, c.run, c.selected]),
    ["phone-settings", "Settings", "settings", () => nav.show("Settings")],
  ];
  const columns = page.w < 376 ? 2 : page.w >= 570 ? 5 : page.w >= 460 ? 4 : 3,
    rows = Math.ceil(entries.length / columns),
    gap = 10;
  const height = Math.min(
    106,
    Math.max(
      ui.scale > 1 ? 52 : 68,
      Math.floor((page.h - (rows - 1) * gap) / rows),
    ),
  );
  const scroll = local(ui, "phone-home", scrollState);
  scrollView(ui, "home-tiles", page, scroll, (r) => {
    const w = (r.w + gap) / columns - gap;
    entries.forEach(([id, label, icon, act, selected], i) => {
      const box = {
        x: r.x + (i % columns) * (w + gap),
        y: r.y + Math.floor(i / columns) * (height + gap),
        w,
        h: height,
      };
      thumbButton(ui, id, label, icon, box, act, { selected });
    });
    return rows * (height + gap) - gap;
  });
}
