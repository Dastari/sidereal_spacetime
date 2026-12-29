/** The ship window: what the own ship has, where it is, how it does and what can be done about it. */
import { createFlightDetails, detailNotes } from "../flight-diagnostics";
import {
  flightHistory,
  type Tab as DetailTab,
} from "../flight-diagnostics-model";
import type { GameUIState } from "../index";
import { createInstrumentWindow } from "../instruments";
import type { Rect } from "../layout";
import { uiTheme } from "@sidereal/ui/theme";
import { alpha } from "../kit/display/text";
import { frame, room } from "../kit/phone/frame";
import { palette, type CanvasUI } from "../toolkit";
import { forgetShip } from "./map";
import {
  inTrouble,
  mayRead,
  type OpenShipWindow,
  type ShipWindowSource,
} from "./model";
import { drawPhone, phoneBack } from "./phone";
import {
  button,
  newState,
  para,
  say,
  SHIP_TABS,
  type ShipPageInput,
  type ShipTab,
} from "./pieces";
import { drawSystems } from "./systems";
import { PAGES } from "./tabs";

export type * from "./model";
const DETAILS: Record<ShipTab, DetailTab> = {
  Overview: "Overview",
  Systems: "Systems",
  Propulsion: "Propulsion",
  Power: "Power",
  Heat: "Thermal",
  Signature: "Signature",
};

export function createShipWindow(
  ui: CanvasUI,
  /** Subscriptions and pictures exist only while it is open. */
  source: () => OpenShipWindow | undefined,
  /** Cargo, name and the other services: the page of the ship in the menu. */
  services?: () => void,
) {
  let open = false,
    view = newState(),
    game: ShipWindowSource | undefined,
    drawn: ReturnType<ShipWindowSource["read"]>,
    lastInput: ShipPageInput | undefined;
  const history = flightHistory(),
    details = createFlightDetails(ui, history);
  const panel = createInstrumentWindow(ui, "ship-window", {
    look: "place",
    // A wide screen gets a larger ship. Beside the messages at the right it may use the full height.
    w: () =>
      Math.max(1720, Math.min((ui.height - 32) * 2.45, ui.width - 2 * 386)),
    h: 1080,
    tabId: "ship-tab",
    onClose: () => close(),
  });
  /** Where the page of the desk finds no room, the layout of the phone does. */
  const small = () => !!ui.phone || ui.height < 600 || ui.width < 1100;
  const refresh = () => {
    drawn = undefined;
    if (open) ui.invalidate();
  };
  function close() {
    open = false;
    game?.dispose();
    game = drawn = lastInput = undefined;
    panel.hide();
    forgetShip(ui, "ship-map");
    ui.keyboard = false;
    ui.focus = "";
    ui.invalidate();
  }
  function sample(s: GameUIState) {
    const from =
      s.hasActor &&
      s.connected &&
      s.status === "ready" &&
      !s.eva &&
      s.vitals?.state !== "dead"
        ? s.flightTelemetry
        : undefined;
    if (open && (!from || from.id !== history.current?.id)) close();
    history.update(from?.id, from?.read, performance.now());
    if (open && !history.current) close();
  }
  const go = (next: Partial<typeof view>) => {
    if (next.tab && next.tab !== view.tab)
      view.scroll.about.offset = view.scroll.list.offset = 0;
    if (next.kind !== undefined && next.kind !== view.kind)
      view.scroll.about.offset = 0;
    Object.assign(view, next);
    ui.invalidate();
  };
  /** A page of old readings, with the way back. */
  function drawDetails(s: GameUIState, r: Rect) {
    const head = small() ? 0 : 54;
    if (head) {
      button(
        ui,
        "ship-back",
        view.tab,
        { x: r.x, y: r.y, w: 170, h: 42 },
        () => go({ details: false }),
        { icon: "chevron-left" },
      );
      para(
        ui,
        detailNotes[DETAILS[view.tab]],
        r.x + 188,
        r.y + 12,
        r.w - 188,
        15,
        palette.muted,
        2,
      );
    }
    details.draw(
      { ...r, y: r.y + head, h: r.h - head },
      s,
      DETAILS[view.tab],
      panel.readings,
    );
  }
  function input(s: GameUIState): ShipPageInput | undefined {
    const flight = history.current,
      ship = (drawn ??= game?.read());
    // The rights can change while the window is open.
    if (
      ship &&
      (!mayRead(ship, view.tab) || (view.details && ship.access === "pilot"))
    )
      Object.assign(view, {
        tab: mayRead(ship, view.tab) ? view.tab : "Overview",
        details: false,
      });
    return (
      flight &&
      ship &&
      game && {
        view,
        go,
        ship,
        flight,
        fuel: s.shipHud?.propellant,
        picture: game.picture,
        flip: game.flip,
        repair: game.repair,
        aimDrones: game.aimDrones,
      }
    );
  }
  return {
    get open() {
      return open;
    },
    /** On a small screen the ship needs all of it, and nothing else is seen beside the window. */
    get covers() {
      return open && (small() || ui.width < 1500 || ui.height < 860);
    },
    toggle(s: GameUIState) {
      if (open) {
        close();
        return true;
      }
      sample(s);
      const from = source();
      if (!history.current || !from) return false;
      open = true;
      view = newState();
      game = from(refresh, close);
      panel.show();
      ui.focus = "";
      ui.invalidate();
      return true;
    },
    close,
    /** Escape and the button of a controller: one step back, then out. */
    back() {
      if (view.details) return go({ details: false });
      const to = small() && lastInput ? phoneBack(lastInput) : undefined;
      if (to) return to();
      close();
    },
    revision(s: GameUIState) {
      sample(s);
      return open ? "ship:" + history.samples.at(-1)?.time : "";
    },
    /** `alerts` draws what may not wait at the top of a place, and says where the window may begin. */
    draw(s: GameUIState, alerts?: (at: Pick<Rect, "x" | "y" | "w">) => number) {
      if (!open || !history.current) return false;
      ui.modal = true;
      ui.setWorldCursor("default");
      const p = input(s);
      lastInput = p;
      const title = "Ship · " + s.shipName;
      const waiting = (r: Rect) =>
        say(
          ui,
          "Readings are on their way",
          r.x + r.w / 2,
          r.y + r.h / 2 - 12,
          20,
          palette.muted,
          {
            align: "center",
          },
        );
      const headerActions = services && [
        {
          id: "ship-services",
          label: s.ownsShip ? "Cargo, name and services" : "Services",
          compactLabel: "Services",
          onActivate() {
            close();
            services();
          },
        },
      ];
      if (small()) {
        if (alerts) {
          ui.ctx.fillStyle = alpha(uiTheme.colors.background, 0.96);
          ui.ctx.fillRect(0, 0, ui.width, ui.height);
        }
        const y = alerts?.(room(ui)) ?? 0,
          bounds = { x: 0, y, w: ui.width, h: ui.height - y };
        if (p)
          drawPhone(ui, title, p, close, (r) => drawDetails(s, r), {
            bounds,
            // On a phone they are in its own menu.
            headerActions: ui.phone ? undefined : headerActions,
          });
        else waiting(frame(ui, { id: "ship", title }, close, bounds));
        return true;
      }
      panel.draw({
        title,
        icon: "ship",
        tabs: SHIP_TABS.filter((id) => !p || mayRead(p.ship, id)).map((id) => ({
          id,
          label: id,
          count: id === "Systems" ? p?.ship.parts.length : undefined,
          marker:
            id === "Systems" && p?.ship.parts.some(inTrouble)
              ? ("error" as const)
              : undefined,
        })),
        headerActions,
        top: alerts?.({ x: 16, y: 12, w: ui.width - 32 }),
        tab: view.tab,
        change: (tab) => go({ tab: tab as ShipTab, details: false }),
        body: (r) => {
          if (!p) return waiting(r);
          const area = { ...r, y: r.y + 10, h: r.h - 10 };
          if (view.details) return drawDetails(s, area);
          if (view.tab === "Systems") return drawSystems(ui, area, p);
          PAGES[view.tab](ui, area, p);
        },
        note: p?.ship.error,
      });
      return true;
    },
  };
}
