/** The settings: a sheet at the right edge, so the picture shows what they change. On a phone a page
 * of its own, reached from the list of all windows. The page of the ship stands in the same place. */
import { uiTheme } from "@sidereal/ui/theme";
import { createControlsMenu } from "./controls-menu";
import type { PlayerControls } from "./input/controls";
import { createScrollArea, GUTTER } from "./kit/data/scroll-area";
import type { KitIcon } from "./kit/display";
import { drawSettingList } from "./kit/forms/setting-list";
import { drawEdgeSheet, edgeSheetGround } from "./kit/overlays/edge-sheet";
import type { Rect } from "./layout";
import {
  drawPageReset,
  drawSettingsPage,
  pageReset,
  SETTINGS_PAGES,
  type SettingsPage,
  type SettingsProps,
} from "./settings/pages";
import { drawShipPage, type ShipPageProps } from "./settings/ship-page";
import type { CanvasUI } from "./toolkit";

/** A window or a mode in the list of the phone. */
export interface MenuCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  readonly selected?: boolean;
  readonly run: () => void;
}
export interface SystemMenuProps extends SettingsProps {
  readonly close: () => void;
  /** The sound of a press. */
  readonly click?: () => void;
  /** The phone shows them all as its first page. */
  readonly commands?: readonly MenuCommand[];
  readonly controls?: PlayerControls;
  readonly resetCamera?: () => void;
  /** The other view, for whoever has no key for it. */
  readonly view?: { readonly label: string; readonly run: () => void };
  /** The page of the ship. Not before the game. */
  readonly ship?: ShipPageProps;
}
export type MenuPage = "Home" | "Ship" | SettingsPage;
const ID = "settings";

export function createSystemMenu(ui: CanvasUI) {
  /** On a phone in the game the list of all windows comes first. */
  let homed = false,
    page: MenuPage = "Display",
    /** Where the settings were when they were last open. */
    last: SettingsPage = "Display";
  const keys = createControlsMenu(ui);
  const scroll = createScrollArea(ui, "menu-page", {
    label: "settings",
    ground: () => (ui.phone ? uiTheme.surface.scrim : edgeSheetGround()),
  });
  const show = (next: MenuPage | "Settings") => {
    page = next === "Settings" ? last : next;
    if (page !== "Home" && page !== "Ship") last = page;
    scroll.scrollTo({ y: 0 });
    ui.focus = "";
    ui.invalidate();
  };
  const choose = (p: SystemMenuProps, next: SettingsPage) => {
    if (next === page) return;
    p.click?.();
    page = last = next;
    scroll.scrollTo({ y: 0 });
    ui.invalidate();
  };
  const controls = (r: Rect, p: SystemMenuProps) => {
    let y = r.y;
    const { resetCamera, view } = p;
    y += drawSettingList(ui, r, [
      ...(resetCamera
        ? [
            {
              ...({ kind: "press", id: "camera", label: "Camera" } as const),
              note: "Back to the first zoom and angle.",
              ...{ text: "Reset camera", run: resetCamera },
            },
          ]
        : []),
      ...(view
        ? [
            {
              ...({ kind: "press", id: "open-view", label: "View" } as const),
              ...{ text: view.label, run: view.run },
            },
          ]
        : []),
    ]);
    if (y > r.y) y += 18;
    return p.controls ? y + keys({ ...r, y }, p.controls) - r.y : y - r.y;
  };
  const drawPage = (p: SystemMenuProps, area: Rect) =>
    scroll.draw(area, ({ x, y }) => {
      // The bar keeps its room, so rows, tabs and the close sign end on one line.
      const r = { x, y, w: area.w - GUTTER, h: 0 };
      if (page === "Ship" && p.ship) return drawShipPage(ui, r, p.ship);
      if (last === "Controls") return controls(r, p);
      return drawSettingsPage(ui, r, last, p);
    });
  const reset = (p: SystemMenuProps) =>
    last === "Controls"
      ? p.controls?.bindings.anyChanged()
        ? () => p.controls!.bindings.reset()
        : undefined
      : pageReset(last, p);
  const back = () => {
    if (!ui.phone || page === "Home" || !homed) return false;
    show("Home");
    return true;
  };
  return {
    draw(p: SystemMenuProps) {
      homed = !!p.commands;
      if (ui.phone)
        return ui.phone.menu(ui, p, {
          page,
          show,
          choose: (next) => choose(p, next),
          back: () => {
            if (!back()) p.close();
          },
          draw: (area) => drawPage(p, area),
          reset: () => reset(p),
        });
      if (page === "Home") page = last;
      const ship = page === "Ship";
      const sheet = drawEdgeSheet(ui, ID, {
        title: ship ? "Ship" : "Settings",
        close: p.close,
        footer: !ship && page !== "Account",
        tabs: ship
          ? undefined
          : {
              items: SETTINGS_PAGES.map((id) => ({ id, label: id })),
              value: page,
              change: (id) => choose(p, id as SettingsPage),
            },
      });
      drawPage(p, sheet.page);
      if (!ship) drawPageReset(ui, sheet.footer, last, reset(p));
    },
    show,
    /** One step back inside the pages of the phone. False: it closes. */
    back,
    get page() {
      return page;
    },
    /** Wheel movement without a pointer position. */
    scroll: (delta: number) => scroll.scrollBy(0, delta),
  };
}
