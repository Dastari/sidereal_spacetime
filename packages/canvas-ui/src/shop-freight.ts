import { gradeMark, stockId } from "@sidereal/content/material-stock";
import {
  inventoryDefinition,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { STATION_HAULS } from "@sidereal/content/station-hauls";
import { drawInventoryIcon } from "./inventory";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawButton } from "./kit/display/button";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { drawText, nameText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import {
  drawShopOrders,
  orderReady,
  type ShopOrder,
  type ShopOrderActions,
} from "./shop-orders";
import {
  type ShopDelivery,
  deliveryList,
  drawShopFront,
  iconPainter,
  type ShopFront,
} from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface FreightCrate {
  stationId: string;
  shipId: string;
  ship: string;
  crateId: string;
  label: string;
  revision: string;
  kg: number;
  blocked: string;
  goods: readonly { key: string; quantity: number }[];
}

/** Purchases and goods left at the counter by this character. */
export interface FreightView extends ShopFront {
  readonly goods: readonly {
    readonly id: string;
    readonly definition: InventoryDefinition;
    readonly quantity: number;
    readonly grade?: number;
    readonly noRoom?: boolean;
  }[];
  /** Sealed crates for other stations, and those of the player on the way (#1438). */
  readonly hauls: readonly ShopOrder[];
  /** Name of the player's ship at a berth of this station. */
  readonly ship?: string;
  readonly delivery?: ShopDelivery;
  readonly crates?: readonly FreightCrate[];
}
export interface FreightActions {
  load(id: string): void;
  store?(crate: FreightCrate): void;

  readonly hauls: ShopOrderActions;
  close(): void;
}

const FRONT = 48;
const ROW = 72;
const mass = (kg: number) =>
  `${kg.toLocaleString("en-AU", { maximumFractionDigits: 1 })} kg`;

/** Keep the confirmation visible even when only a few rows fit. */
function drawMaterials(
  ui: CanvasUI,
  page: Pick<Rect, "x" | "y" | "w">,
  crate: FreightCrate,
) {
  let y = page.y;
  for (const text of ui.wrap(
    nameText(crate.ship) + " · " + crate.label,
    page.w,
    16,
    "body",
  )) {
    drawText(ui, text, page.x, y, {
      size: 16,
      width: page.w,
      color: palette.muted,
    });
    y += 22;
  }
  y += 6;
  const columns = page.w >= 720 ? 3 : page.w >= 540 ? 2 : 1;
  const width = (page.w - (columns - 1) * 16) / columns;
  for (let i = 0; i < crate.goods.length; i += columns) {
    let lines = 0;
    crate.goods.slice(i, i + columns).forEach((lot, col) => {
      const id = stockId(lot.key);
      const line =
        lot.quantity +
        " × " +
        (inventoryDefinition(id)?.name ?? id) +
        gradeMark(lot.key);
      const wrapped = ui.wrap(line, width, 16, "body");
      wrapped.forEach((text, j) =>
        drawText(ui, text, page.x + col * (width + 16), y + j * 21, {
          size: 16,
          width,
          color: palette.text,
        }),
      );
      lines = Math.max(lines, wrapped.length);
    });
    y += lines * 21 + 5;
  }
  return y - page.y;
}

/** The Freight exchange: crates to haul to another station, and what waits here for the player, with a
 * button to have it loaded into their docked ship. */
export function createFreightWindow(
  read: () => FreightView,
  actions: FreightActions,
) {
  let owner: CanvasUI | undefined;
  let destinations: ReturnType<typeof deliveryList>;
  let manager: ReturnType<typeof createWindowManager>;
  let list: ReturnType<typeof createScrollArea>;
  const start = read();
  let mode: "haul" | "waiting" =
      start.goods.length && !start.hauls.some(orderReady) ? "waiting" : "haul",
    storing: FreightCrate | "choose" | undefined,
    /** The crate that is about to be given up. */
    dropping = "";

  function paint(ui: CanvasUI, r: Rect) {
    list ??= createScrollArea(ui, "freight-goods");
    const view = read();
    if (!ui.phone)
      drawShopFront(ui, { x: r.x, y: r.y, w: r.w, h: FRONT }, view, "freight");
    const ship = view.ship && nameText(view.ship);
    const pick = storing
      ? undefined
      : (view.delivery?.retry ??
        (view.delivery?.choose
          ? () => destinations.open(view.delivery!)
          : undefined));
    const status = view.notice ?? {
      text:
        view.closed ??
        (storing
          ? "Store materials here and load them again later."
          : undefined) ??
        view.delivery?.explanation ??
        (view.delivery?.blocked && !view.delivery.choices
          ? view.delivery.label
          : undefined) ??
        (view.ship
          ? `${ship} is docked`
          : "Dock your ship at this station to load"),
      tone: undefined,
    };
    let area: Rect;
    if (ui.phone) {
      area = ui.phone.freightPage(
        ui,
        r,
        mode,
        (id) => {
          mode = id as typeof mode;
          storing = undefined;
          dropping = "";
          list.scrollTo({ y: 0 });
        },
        status.text,
        status.tone === "success"
          ? palette.green
          : status.tone === "danger"
            ? palette.red
            : palette.muted,
        ship,
        pick,
        view.pending,
      );
    } else {
      drawText(ui, status.text, r.x + 2, r.y + FRONT + 12, {
        size: 14,
        color:
          status.tone === "success"
            ? palette.green
            : status.tone === "danger"
              ? palette.red
              : palette.muted,
        width: r.w - 4,
      });
      const tabH = controlHeight(ui, "md");
      const choice =
        pick && mode === "waiting"
          ? Math.max(136, Math.min(260, r.w - 330))
          : 0;
      if (choice)
        drawButton(
          ui,
          "freight-next-ship",
          `Into ${ship ?? "your ship"}`,
          {
            ...{ x: r.x + r.w - choice + 8, y: r.y + FRONT + 36 },
            ...{ w: choice - 8, h: tabH },
          },
          pick!,
          {
            icon: "ship",
            disabled: view.pending,
            description: `Choose a ship. Current ship: ${ship}`,
          },
        );
      drawTabs(
        ui,
        "freight-mode",
        {
          x: r.x,
          y: r.y + FRONT + 36,
          w: Math.min(r.w - choice, 330),
          h: tabH,
        },
        {
          variant: "pill",
          items: [
            {
              id: "haul",
              label: "Haul",
              icon: iconPainter("ship"),
              count: view.hauls.length || undefined,
            },
            {
              id: "waiting",
              label: "Waiting",
              icon: iconPainter("crate"),
              count: view.goods.length || undefined,
            },
          ],
          value: mode,
          change(id) {
            mode = id as typeof mode;
            storing = undefined;
            dropping = "";
            ui.invalidate();
          },
        },
      );
      const top = FRONT + 46 + tabH;
      area = { x: r.x, y: r.y + top, w: r.w, h: r.h - top };
    }
    if (mode === "haul") {
      list.draw(area, (page) => ({
        h: drawShopOrders(ui, { ...page, h: 0 }, view.hauls, {
          block: !view.connected ? "Offline" : view.closed,
          pending: view.pending,
          hours: STATION_HAULS.hours,
          hauls: true,
          asking: dropping,
          ask(id) {
            dropping = id;
            ui.invalidate();
          },
          actions: {
            take: actions.hauls.take,
            deliver: actions.hauls.deliver,
            drop(id) {
              dropping = "";
              actions.hauls.drop(id);
            },
          },
        }),
      }));
      return;
    }
    const crates = view.crates;
    const h = ui.phone ? 48 : controlHeight(ui, "md");
    if (actions.store && crates?.length) {
      const change = (next: typeof storing) => {
        storing = next;
        list.scrollTo({ y: 0 });
        ui.invalidate();
      };
      const disabled = !view.connected || !!view.closed || view.pending;
      if (storing) {
        const selected = storing === "choose" ? undefined : storing;
        const bottom = area.y + area.h - h;
        const back = () =>
          change(selected && crates.length > 1 ? "choose" : undefined);
        drawButton(
          ui,
          "freight-back",
          selected && crates.length > 1 ? "Back" : "Cancel",
          { x: area.x, y: bottom, w: selected ? 86 : area.w, h },
          back,
          { disabled: view.pending },
        );
        if (selected)
          drawButton(
            ui,
            "freight-store",
            "Store all · " + mass(selected.kg),
            { x: area.x + 94, y: bottom, w: area.w - 94, h },
            () => {
              change(undefined);
              actions.store!(selected);
            },
            { variant: "primary", disabled },
          );
        list.draw({ ...area, h: area.h - h - 8 }, (page) => {
          if (selected) return { h: drawMaterials(ui, page, selected) };
          drawText(ui, "Choose a crate", page.x, page.y, {
            size: 16,
            width: page.w,
            color: palette.text,
          });
          let y = page.y + 28;
          for (const crate of crates) {
            const x = page.x + 10,
              w = page.w - 20;
            drawSurface(
              ui,
              { x: page.x, y, w: page.w, h: h + 70 },
              { kind: "raised" },
            );
            drawText(ui, nameText(crate.ship), x, y + 8, {
              size: 16,
              width: w,
              color: palette.text,
            });
            drawText(ui, crate.label, x, y + 31, {
              size: 14,
              width: w,
              color: palette.muted,
            });
            drawButton(
              ui,
              "freight-review-" + crate.crateId,
              crate.blocked || "Review · " + mass(crate.kg),
              { x, y: y + 58, w, h },
              () => change(crate),
              { disabled: disabled || !!crate.blocked },
            );
            y += h + 78;
          }
          return { h: y - page.y };
        });
        return;
      }
      drawButton(
        ui,
        "freight-unload",
        "Store from ship",
        { ...area, h },
        () =>
          change(
            crates.length === 1 && !crates[0]!.blocked ? crates[0] : "choose",
          ),
        { icon: "crate", disabled },
      );
      area = { ...area, y: area.y + h + 8, h: area.h - h - 8 };
    }
    if (!view.goods.length) {
      drawEmptyState(ui, "freight-empty", area, {
        icon: "crate",
        title: "Nothing waits for you",
        detail: "Stored goods and large purchases wait here.",
      });
      return;
    }
    const block = !view.connected
      ? "Offline"
      : (view.closed ??
        (view.delivery?.blocked
          ? (view.delivery.explanation ?? view.delivery.label)
          : view.ship
            ? undefined
            : "No ship docked"));
    list.draw(area, (page) => {
      view.goods.forEach((good, i) => {
        const { id, definition: d, quantity, grade, noRoom } = good;
        const row = {
          x: page.x,
          y: page.y + i * (ROW + 8),
          w: page.w,
          h: ROW,
        };
        drawSurface(ui, row, { kind: "raised" });
        drawInventoryIcon(ui, d, {
          x: row.x + 10,
          y: row.y + 10,
          w: ROW - 20,
          h: ROW - 20,
        });
        const button = 92;
        const text = row.x + ROW + 4;
        const width = row.w - ROW - button - 24;
        drawText(
          ui,
          (quantity > 1 ? `${quantity} × ${d.name}` : d.name) +
            gradeMark(d.id, grade),
          text,
          row.y + 15,
          { name: true, size: 16, color: palette.text, width },
        );
        drawText(
          ui,
          `${mass(d.massKg * quantity)} · ${d.width} × ${d.height} squares`,
          text,
          row.y + 40,
          { size: 14, color: palette.muted, width },
        );
        drawButton(
          ui,
          `freight-load-${id}`,
          "Load",
          {
            x: row.x + row.w - button - 10,
            y: row.y + (ROW - h) / 2,
            w: button,
            h,
          },
          () => actions.load(id),
          {
            variant: "primary",
            pending: view.pending,
            disabled: !!block || noRoom,
            reason: block ?? (noRoom ? "No room for this item" : undefined),
            description: `Load ${d.name}`,
          },
        );
      });
      return { h: view.goods.length * (ROW + 8) - 8 };
    });
  }
  return {
    close: () => {
      if (!read().pending) actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    /** The contents without a window around them, for the gallery. */
    paint,
    draw(ui: CanvasUI) {
      if (owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
        destinations = deliveryList(ui);
      }
      const view = read();
      const w = Math.min(660, ui.width - 16),
        h = Math.min(560, ui.height - 76);
      const rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("freight")) manager.open("freight", rect);
      manager.draw(
        [
          {
            id: "freight",
            title:
              ui.phone && ui.width >= 480 && view.balance !== undefined
                ? view.name +
                  " · " +
                  view.balance.toLocaleString("en-US") +
                  " cr"
                : ui.phone
                  ? view.name
                  : "Freight",
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 260,
            minimizable: false,
            maximizable: false,
            closeDisabled: view.pending,
            onClose: () => {
              if (!read().pending) actions.close();
            },
            draw: ({ viewport }) => {
              paint(ui, viewport);
              return viewport.h;
            },
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
      destinations.draw();
    },
  };
}
