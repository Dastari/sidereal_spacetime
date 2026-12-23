import type { EquipmentSlot } from "@sidereal/content/character-components";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { createCrewFigure } from "./crew-figure";
import { drawInventoryIcon } from "./inventory";
import { itemCard, itemDetails } from "./item-details";
import { createQuantityPicker } from "./kit/choices/quantity";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawButton } from "./kit/display/button";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawSeparator, drawText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import {
  affordable,
  buyBlock,
  creditText,
  drawShopFront,
  iconPainter,
  type ShopActions,
  type ShopGood,
  type ShopResale,
  type ShopView,
  tileNavigation,
} from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

type Worn = ShopView["items"][number];
const TILE_H = 132;
const ALL = "All";
const lowerIsBetter = new Set([
  "Reload",
  "Energy cost",
  "Battery cost",
  "Mass",
]);

/** Named after a size, but a bigger one is not a better one. */
const notASum = new Set(["Footprint", "Size", "Supply"]);

/** The numbers two items share, as "yours to this". */
export function compareItems(
  mine: InventoryDefinition,
  other: InventoryDefinition,
) {
  const read = (d: InventoryDefinition) => [
    ...itemDetails(d).stats,
    { label: "Mass", value: `${d.massKg} kg` },
  ];
  const old = new Map(read(mine).map((s) => [s.label, s.value]));
  const total = (text: string) => {
    const parts = text.split("×").map((n) => parseFloat(n));
    return parts.some(Number.isNaN) ? NaN : parts.reduce((a, b) => a * b, 1);
  };
  return read(other).flatMap(({ label, value }) => {
    const before = old.get(label);
    if (before === undefined || before === value) return [];
    // "4 / 120" and "2 × 3" sizes are not one number, so they are shown plainly.
    const a = /\d\s*\/\s*\d/.test(before) ? NaN : total(before),
      b = /\d\s*\/\s*\d/.test(value) ? NaN : total(value);
    const plain =
      Number.isNaN(a) || Number.isNaN(b) || a === b || notASum.has(label);
    return [
      {
        label,
        before,
        value,
        tone: plain
          ? ("neutral" as const)
          : b > a === !lowerIsBetter.has(label)
            ? ("success" as const)
            : ("danger" as const),
      },
    ];
  });
}

/** Everything a full shop sells, one good in detail, and what it takes back. */
export function createShopWindow(
  read: () => ShopView,
  actions: ShopActions,
  start: { definitionId?: string } = {},
) {
  const sectionOf = (id?: string) =>
    (id && read().goods.find((g) => g.definition.id === id)?.section) || ALL;
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;
  let shelf: ReturnType<typeof createScrollArea>;
  let about: ReturnType<typeof createScrollArea>;
  let amount: ReturnType<typeof createQuantityPicker>;
  let figure: ReturnType<typeof createCrewFigure> | undefined;
  let mode: "buy" | "sell" = "buy",
    /** A good asked for by name opens in its own section, so it is in sight. */
    section = sectionOf(start.definitionId),
    chosen = start.definitionId ?? "",
    offered = "",
    quantity = 1,
    trying = false,
    /** On a narrow screen: the details have been opened over the shelf. */
    opened = !!start.definitionId;

  const pick = (good: ShopGood) => {
    if (chosen !== good.definition.id) {
      chosen = good.definition.id;
      quantity = 1;
      trying &&= wearable(good.definition);
      about.scrollTo({ y: 0 });
    }
    opened = true;
    owner?.invalidate();
  };
  const wearable = (d: InventoryDefinition) =>
    !!(d.wardrobeId && d.equipSlot && d.equipSlot !== "hand");
  const wornIn = (items: readonly Worn[], slot: EquipmentSlot | undefined) =>
    slot ? items.find((i) => i.equipmentSlot === slot) : undefined;
  /** What the good would replace: the same slot, or a carried weapon. */
  const rival = (view: ShopView, d: InventoryDefinition) => {
    const worn = itemDefinitionOf(wornIn(view.items, d.equipSlot));
    if (d.category !== "weapon") return worn;
    if (worn?.category === "weapon") return worn;
    return view.items
      .map((i) => itemDefinitionOf(i))
      .find((i) => i?.category === "weapon");
  };

  function tiles(
    ui: CanvasUI,
    r: Rect,
    list: readonly {
      id: string;
      definition: InventoryDefinition;
      price: string;
      note: string;
      dim: boolean;
      selected: boolean;
      run: () => void;
    }[],
  ) {
    shelf.draw(r, (view) => {
      const columns = Math.max(2, Math.floor((view.w + 8) / 126));
      const w = (view.w - 8 * (columns - 1)) / columns;
      const box = (i: number) => ({
        x: (i % columns) * (w + 8),
        y: Math.floor(i / columns) * (TILE_H + 8),
        w,
        h: TILE_H,
      });
      const grid = tileNavigation(
        ui,
        list.map((t) => t.id),
        columns,
        (i) => shelf.scrollIntoView(box(i)),
      );
      list.forEach((tile, i) => {
        const at = box(i);
        const b = { ...at, x: view.x + at.x, y: view.y + at.y };
        ui.button(tile.id, tile.definition.name, b, tile.run, {
          variant: "ghost",
          selected: tile.selected,
          grid,
          description: `${tile.definition.name}, ${tile.price}${tile.note ? ", " + tile.note : ""}`,
          content: () => {
            ui.ctx.save();
            if (tile.dim) ui.ctx.globalAlpha *= 0.45;
            drawInventoryIcon(ui, tile.definition, {
              x: b.x + 10,
              y: b.y + 8,
              w: b.w - 20,
              h: 62,
            });
            const lines = clampLines(
              ui,
              tile.definition.name,
              b.w - 14,
              2,
              14,
              "label",
            ).lines;
            lines.forEach((line, n) =>
              drawText(ui, line, b.x + b.w / 2, b.y + 74 + n * 16, {
                size: 14,
                align: "center",
                color: palette.text,
              }),
            );
            drawText(ui, tile.price, b.x + 8, b.y + TILE_H - 21, {
              size: 14,
              color: palette.gold,
              width: b.w - 16,
            });
            if (tile.note)
              drawText(ui, tile.note, b.x + b.w - 8, b.y + TILE_H - 20, {
                size: 13,
                align: "right",
                color: palette.muted,
                width: Math.max(0, b.w - 70),
              });
            ui.ctx.restore();
          },
        });
      });
      return { h: Math.ceil(list.length / columns) * (TILE_H + 8) - 8 };
    });
  }

  function details(ui: CanvasUI, r: Rect, view: ShopView, good: ShopGood) {
    const d = good.definition;
    const h = controlHeight(ui, "lg");
    const max = affordable(view, good);
    const several = (d.maxStack ?? 1) > 1;
    quantity = Math.max(1, Math.min(quantity, Math.max(1, max)));
    const actionsH = h + 8 + (several ? 150 : 0);
    const area = { ...r, h: Math.max(80, r.h - actionsH - 6) };
    if (trying && wearable(d)) {
      figure ??= createCrewFigure(ui, "shop-figure");
      const tried: Worn = {
        id: "try-on",
        definitionId: d.id,
        containerId: "",
        equipmentSlot: d.equipSlot!,
        x: 0,
        y: 0,
        rotated: false,
      };
      drawText(ui, d.name, area.x, area.y, { size: 18, width: area.w });
      figure.draw(
        { ...area, y: area.y + 26, h: area.h - 26 },
        [...view.items.filter((i) => i.equipmentSlot !== d.equipSlot), tried],
        view.cosmetics,
      );
    } else {
      figure?.release();
      const mine = rival(view, d);
      const rows = mine && mine.id !== d.id ? compareItems(mine, d) : [];
      about.draw(area, (page) => {
        const card = itemCard(ui, d, page.w, {
          icon: drawInventoryIcon,
          level: good.level === undefined ? undefined : `Level ${good.level}`,
        });
        const at = { x: page.x, y: page.y, w: page.w, h: card.height };
        drawSurface(ui, at, { kind: "raised" });
        card.draw(at);
        let y = card.height + 14;
        const line = (text: string, color: string = palette.muted) => {
          drawText(ui, text, page.x + 2, page.y + y, {
            size: 14,
            color,
            width: page.w - 4,
          });
          y += 24;
        };
        if (good.freight) {
          line("Too heavy to carry.", palette.gold);
          line("It goes into your docked ship if a crate has room.");
          line("Otherwise it waits at the Freight exchange.");
        }
        if (mine)
          line(
            mine.id === d.id
              ? "You already have one of these"
              : rows.length
                ? `Compared with your ${mine.name}`
                : `Same values as your ${mine.name}`,
          );
        for (const row of rows) {
          drawText(ui, row.label, page.x + 2, page.y + y, {
            size: 14,
            color: palette.muted,
            width: page.w * 0.4,
          });
          const now = drawText(ui, row.value, page.x + page.w - 2, page.y + y, {
            size: 15,
            align: "right",
            color:
              row.tone === "success"
                ? palette.green
                : row.tone === "danger"
                  ? palette.red
                  : palette.text,
            width: page.w * 0.3,
          });
          drawText(
            ui,
            `${row.before}  →`,
            page.x + page.w - now - 12,
            page.y + y,
            {
              size: 14,
              align: "right",
              color: palette.muted,
              width: page.w * 0.3,
            },
          );
          y += 23;
        }
        return { h: y };
      });
    }
    let y = r.y + r.h - actionsH;
    if (several) {
      amount.draw(
        { x: r.x, y, w: r.w, h: 0 },
        {
          label: "How many",
          value: quantity,
          max,
          limit: max ? undefined : buyBlock(view, good),
          change: (n) => {
            quantity = n;
            ui.invalidate();
          },
        },
      );
      y += 150;
    }
    const canTry = wearable(d);
    const tryW = canTry ? Math.min(128, r.w * 0.36) : 0;
    if (canTry)
      drawButton(
        ui,
        "shop-try",
        trying ? "Details" : "Try on",
        { x: r.x, y, w: tryW, h },
        () => {
          trying = !trying;
          ui.invalidate();
        },
        { icon: trying ? "info" : "shirt" },
      );
    const block = buyBlock(view, good, quantity);
    const gap = canTry ? 8 : 0;
    drawButton(
      ui,
      "shop-buy",
      block && !view.pending
        ? block
        : `Buy for ${creditText(good.price * quantity)}`,
      { x: r.x + tryW + gap, y, w: r.w - tryW - gap, h },
      () => actions.buy(d.id, quantity, good.price),
      {
        variant: "primary",
        pending: view.pending,
        disabled: !!block,
        fontSize: 17,
        description: `Buy ${quantity} ${d.name} for ${creditText(good.price * quantity)}`,
      },
    );
  }

  function sale(ui: CanvasUI, r: Rect, view: ShopView, item: ShopResale) {
    figure?.release();
    const h = controlHeight(ui, "lg");
    about.draw({ ...r, h: r.h - h - 14 }, (page) => {
      const card = itemCard(ui, item.definition, page.w, {
        icon: drawInventoryIcon,
      });
      const at = { x: page.x, y: page.y, w: page.w, h: card.height };
      drawSurface(ui, at, { kind: "raised" });
      card.draw(at);
      return { h: card.height };
    });
    drawButton(
      ui,
      "shop-sell",
      `Sell for ${creditText(item.credits)}`,
      { x: r.x, y: r.y + r.h - h, w: r.w, h },
      () => actions.sell(item.itemId, item.credits),
      {
        variant: "primary",
        icon: "credits",
        pending: view.pending,
        disabled: !view.connected || !!view.closed,
        reason: view.closed,
      },
    );
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    const control = controlHeight(ui);
    const front = { x: r.x, y: r.y, w: r.w, h: 52 };
    drawShopFront(
      ui,
      front,
      view,
      "shop",
      view.allowance ? actions.allowance : undefined,
    );
    let y = r.y + 60;
    drawTabs(
      ui,
      "shop-mode",
      { x: r.x, y, w: Math.min(r.w, 230), h: control },
      {
        variant: "pill",
        items: [
          { id: "buy", label: "Buy", icon: iconPainter("cart") },
          {
            id: "sell",
            label: "Sell",
            icon: iconPainter("credits"),
            count: view.resale.length,
          },
        ],
        value: mode,
        change: (id) => {
          mode = id as typeof mode;
          opened = false;
          ui.invalidate();
        },
      },
    );
    if (view.notice) {
      const x = r.x + Math.min(r.w, 230) + 14;
      drawText(ui, view.notice.text, x, y + (control - 15) / 2, {
        size: 15,
        color: view.notice.tone === "success" ? palette.green : palette.red,
        width: Math.max(0, r.x + r.w - x),
      });
    }
    y += control + 10;
    const body = { x: r.x, y, w: r.w, h: r.y + r.h - y };
    const wide = r.w >= 700;
    const panel = wide ? 344 : r.w;
    const left = wide ? { ...body, w: body.w - panel - 17 } : body;
    const right = wide
      ? { ...body, x: body.x + body.w - panel, w: panel }
      : { ...body, y: body.y + control + 8, h: body.h - control - 8 };
    const back = () => {
      drawButton(
        ui,
        "shop-back",
        "All goods",
        { x: body.x, y: body.y, w: 124, h: control },
        () => {
          opened = false;
          figure?.release();
          ui.invalidate();
        },
        { icon: "chevron-left", variant: "ghost" },
      );
    };
    const empty = (title: string, detail: string) =>
      drawEmptyState(
        ui,
        "shop-empty",
        { ...left, h: Math.min(220, left.h) },
        {
          icon: "store",
          title,
          detail,
        },
      );
    if (wide)
      drawSeparator(
        ui,
        { x: right.x - 9, y: right.y, w: 1, h: right.h },
        { vertical: true },
      );
    if (mode === "sell") {
      const list = view.resale;
      const item = list.find((i) => i.itemId === offered) ?? list[0];
      if (!list.length)
        return empty(
          "Nothing to sell here",
          "This shop buys the kind of goods it sells. Things you were given for free have no price.",
        );
      if (wide || !opened)
        tiles(
          ui,
          left,
          list.map((i) => ({
            id: `shop-resale-${i.itemId}`,
            definition: i.definition,
            price: creditText(i.credits),
            note: "",
            dim: false,
            selected: wide && i === item,
            run: () => {
              offered = i.itemId;
              opened = true;
              ui.invalidate();
            },
          })),
        );
      if (!wide && opened) back();
      if (wide || opened) sale(ui, right, view, item!);
      return;
    }
    if (!view.goods.length)
      return empty(view.closed ?? "The shelves are empty", "");
    const kinds = [...new Set(view.goods.map((g) => g.section))];
    const sections = kinds.length > 1 ? [ALL, ...kinds] : kinds;
    const good = view.goods.find((g) => g.definition.id === chosen);
    if (!sections.includes(section)) section = sections[0]!;
    const inSection = (g: ShopGood) => section === ALL || g.section === section;
    const shown = view.goods.filter(inSection);
    const current = good ?? (wide ? shown[0] : undefined);
    if (wide || !opened || !current) {
      const tabs = sections.length > 1 ? control + 8 : 0;
      if (tabs)
        drawTabs(
          ui,
          "shop-section",
          { ...left, h: control },
          {
            items: sections.map((id) => ({ id, label: id })),
            value: section,
            change: (id) => {
              section = id;
              shelf.scrollTo({ y: 0 });
              const first = view.goods.find(inSection);
              if (first && wide) pick(first);
              ui.invalidate();
            },
          },
        );
      tiles(
        ui,
        { ...left, y: left.y + tabs, h: left.h - tabs },
        shown.map((g) => ({
          id: `shop-good-${g.definition.id}`,
          definition: g.definition,
          price: creditText(g.price),
          note: g.left === 0 ? "Sold out" : g.left <= 5 ? `${g.left} left` : "",
          dim: g.left === 0,
          selected: wide && g === current,
          run: () => pick(g),
        })),
      );
    }
    if (!wide && opened && current) back();
    if (current && (wide || opened)) details(ui, right, view, current);
  }

  function adopt(ui: CanvasUI) {
    if (owner === ui) return;
    figure?.release();
    figure = undefined;
    owner = ui;
    manager = createWindowManager(ui, { layout: "free" });
    shelf = createScrollArea(ui, "shop-shelf", { label: "goods" });
    about = createScrollArea(ui, "shop-about", { label: "item details" });
    amount = createQuantityPicker(ui, "shop-quantity");
  }

  return {
    close: () => {
      if (!read().pending) actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    /** Show one good, for example the one the player walked up to. */
    show(definitionId: string) {
      mode = "buy";
      section = sectionOf(definitionId);
      chosen = definitionId;
      quantity = 1;
      opened = true;
      owner?.invalidate();
    },
    dispose: () => figure?.release(),
    /** The contents without a window around them, for the gallery. */
    paint(ui: CanvasUI, r: Rect) {
      adopt(ui);
      paint(ui, r);
    },
    draw(ui: CanvasUI) {
      adopt(ui);
      const view = read();
      const w = Math.min(980, ui.width - 24),
        h = Math.min(660, ui.height - 92);
      const rect = { x: (ui.width - w) / 2, y: 56, w, h };
      if (!manager.isOpen("shop")) manager.open("shop", rect);
      manager.draw(
        [
          {
            id: "shop",
            title: view.name,
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 300,
            minimizable: false,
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
