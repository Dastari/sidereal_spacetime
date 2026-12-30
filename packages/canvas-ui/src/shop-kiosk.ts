import { uiTheme } from "@sidereal/ui/theme";
import { drawInventoryIcon } from "./inventory";
import { drawButton } from "./kit/display/button";
import { controlHeight } from "./kit/display/layout";
import { drawText, nameLines, nameText } from "./kit/display/text";
import { shapeRoom } from "./later-builds";
import {
  buyBlock,
  creditText,
  drawShopFront,
  iconPainter,
  type ShopActions,
  type ShopGood,
  type ShopView,
  tileNavigation,
} from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";
import { createWindowManager } from "./window-manager";

const FRONT = 48;
const TILE_LEAST = 72;
/** Six quick things on one small panel: press a product, press Buy. */
export function createKioskWindow(read: () => ShopView, actions: ShopActions) {
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;
  let chosen = "";

  function tile(
    ui: CanvasUI,
    r: Rect,
    good: ShopGood,
    selected: boolean,
    grid: ReturnType<typeof tileNavigation>,
  ) {
    const d = good.definition;
    const note =
      good.left === 0 ? "Sold out" : good.left <= 5 ? `${good.left} left` : "";
    ui.button(
      `kiosk-${d.id}`,
      d.name,
      r,
      () => {
        chosen = d.id;
        ui.invalidate();
      },
      {
        variant: "secondary",
        selected,
        grid,
        description: `${d.name}, ${creditText(good.price)}${note ? ", " + note : ""}`,
        content: () => {
          const c = ui.ctx;
          const { w } = shapeRoom(r, uiTheme.shape.action);
          c.save();
          if (!good.left) c.globalAlpha *= 0.45;
          const { lines: text, size } = nameLines(ui, d.name, w - 12, 2, 14);
          const art = Math.max(20, r.h - 62);
          drawInventoryIcon(ui, d, {
            x: r.x + 8,
            y: r.y + 7,
            w: r.w - 16,
            h: art,
          });
          text.forEach((line, i) =>
            drawText(ui, line, r.x + w / 2, r.y + art + 9 + i * 15, {
              size,
              align: "center",
              color: palette.text,
            }),
          );
          drawText(
            ui,
            note || creditText(good.price),
            r.x + w / 2,
            r.y + r.h - 18,
            {
              size: 14,
              align: "center",
              color: note === "Sold out" ? palette.muted : palette.gold,
              width: w - 10,
            },
          );
          c.restore();
        },
      },
    );
  }
  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    const front = drawShopFront(
      ui,
      { x: r.x, y: r.y, w: r.w, h: FRONT },
      view,
      "kiosk",
      view.allowance ? actions.allowance : undefined,
    );
    const buyH = controlHeight(ui, "lg");
    const goods = view.goods;
    const top = r.y + front + 8;
    const bottom = r.y + r.h - buyH - 34;
    // A phone held sideways has no height for two rows of products, but room for one long one.
    const columns =
      bottom - top < TILE_LEAST * 2 + 8 && r.w >= 480
        ? Math.max(3, goods.length)
        : 3;
    const rows = Math.max(1, Math.ceil(goods.length / columns));
    const w = (r.w - 8 * (columns - 1)) / columns;
    const h = Math.max(TILE_LEAST, (bottom - top - 8 * (rows - 1)) / rows);
    const good = goods.find((g) => g.definition.id === chosen);
    const grid = tileNavigation(
      ui,
      goods.map((g) => `kiosk-${g.definition.id}`),
      columns,
      () => {},
    );
    goods.forEach((g, i) =>
      tile(
        ui,
        {
          x: r.x + (i % columns) * (w + 8),
          y: top + Math.floor(i / columns) * (h + 8),
          w,
          h,
        },
        g,
        g === good,
        grid,
      ),
    );
    const line = view.notice ?? {
      text:
        view.closed ??
        (good?.origin
          ? nameText(good.origin)
          : (good?.definition.name ?? "Choose something")),
      tone: undefined,
    };
    drawText(ui, line.text, r.x + 2, r.y + r.h - buyH - 24, {
      size: 14,
      color:
        line.tone === "success"
          ? palette.green
          : line.tone === "danger"
            ? palette.red
            : palette.muted,
      width: r.w - 4,
    });
    const block = good && buyBlock(view, good);
    drawButton(
      ui,
      "kiosk-buy",
      good
        ? block && !view.pending
          ? block
          : `Buy for ${creditText(good.price)}`
        : "Buy",
      { x: r.x, y: r.y + r.h - buyH, w: r.w, h: buyH },
      () =>
        good && actions.buy(good.definition.id, 1, good.price, good.quality),
      {
        variant: "primary",
        pending: view.pending,
        disabled: !good || !!block,
        description: good
          ? `Buy ${good.definition.name} for ${creditText(good.price)}`
          : "Buy, choose a product first",
      },
    );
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
      }
      const view = read();
      const w = Math.min(ui.height < 460 ? 620 : 460, ui.width - 16),
        h = Math.min(448, ui.height - 76);
      const rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("kiosk")) manager.open("kiosk", rect);
      manager.draw(
        [
          {
            id: "kiosk",
            look: "place",
            title: ui.phone ? view.name : "Shop",
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 300,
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
    },
  };
}
