import { shipPart } from "@sidereal/content/ship-part-items";
import { isDroneItemId } from "@sidereal/content/drone-rules";
import { gradeMark } from "@sidereal/content/material-stock";
import {
  CREDITS,
  type Currency,
  moneyText,
} from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  itemDefinitionOf,
  itemRollOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import {
  promisedRoll,
  requiredLevel,
  rolledWeapon,
} from "@sidereal/sim/item-rolls";
import { createCrewFigure } from "./crew-figure";
import { drawInventoryIcon } from "./inventory";
import { compareItems, wornRival } from "./item-compare";
import { itemCard } from "./item-details";
import { ITEM_RARITY_PALETTES, itemRarity } from "./item-frame";
import { createQuantityPicker } from "./kit/choices/quantity";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawButton } from "./kit/display/button";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import {
  clampLines,
  drawSeparator,
  drawText,
  nameLines,
  nameText,
  textWidth,
} from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import {
  affordable,
  buyBlock,
  creditText,
  drawPartScale,
  deliveryList,
  drawShopFront,
  drawShopNotice,
  drawShopSteps,
  iconPainter,
  locked,
  priceText,
  type ShopActions,
  type ShopGood,
  type ShopResale,
  type ShopView,
  tileNavigation,
} from "./shop-parts";
import type { HullPlanId } from "@sidereal/sim/hull-plans";
import { drawShopHullPlans } from "./shop-hull-plans";
import { STATION_ORDERS } from "@sidereal/content/station-orders";
import { drawShopJobs } from "./shop-jobs";
import { drawShopOrders, orderReady } from "./shop-orders";
import { createOwnStationPage } from "./shop-own-station";
import { usedBlock, type UsedPiece } from "./shop-second-hand";
import { drawShopYard } from "./shop-yard";
import { drawShopTrade, stockNotes } from "./shop-trade";
import { drawMoney } from "./money";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

type Worn = ShopView["items"][number];
const TILE_H = 132;
const BACK_W = 88;
/** The details beside the shelf, on a wide screen. */
const PANEL_W = 344;
const ALL = "All";
const kilograms = (n: number) => `${n.toLocaleString("en-AU")} kg`;
/** The quality of an owned item in words and colour. Common says nothing. */
const rarityNote = ({
  definition,
  itemId,
  bulk,
}: Pick<ShopResale, "definition" | "itemId" | "bulk">) => {
  if (bulk) return { note: bulk.have ? kilograms(bulk.have) : "" };
  const rarity = itemRarity(definition.id, itemId);
  const { label, edge } = ITEM_RARITY_PALETTES[rarity];
  return rarity === "common" ? { note: "" } : { note: label, noteColor: edge };
};

/** Everything a full shop sells, one good in detail, and what it takes back. */
export function createShopWindow(
  read: () => ShopView,
  actions: ShopActions,
  start: { definitionId?: string } = {},
) {
  const sectionOf = (id?: string) =>
    (id && read().goods.find((g) => g.definition.id === id)?.section) || ALL;
  let storeInfo = false;
  let owner: CanvasUI | undefined;
  let destinations: ReturnType<typeof deliveryList>;
  let manager: ReturnType<typeof createWindowManager>;
  let shelf: ReturnType<typeof createScrollArea>;
  let about: ReturnType<typeof createScrollArea>;
  let board: ReturnType<typeof createScrollArea>;
  let amount: ReturnType<typeof createQuantityPicker>;
  let station: ReturnType<typeof createOwnStationPage>;
  let figure: ReturnType<typeof createCrewFigure> | undefined;
  let mode: "buy" | "used" | "sell" | "jobs" | "orders" | "ships" | "plans" =
      // Whoever comes with the goods of an order wants to hand them over.
      !start.definitionId && read().orders?.some(orderReady) ? "orders" : "buy",
    /** A good asked for by name opens in its own section, so it is in sight. */
    section = sectionOf(start.definitionId),
    chosen = start.definitionId ?? "",
    quality: ShopGood["quality"] = "common",
    /** The player pressed this quality: it stays on show when it is sold out. */
    asked = false,
    offered = "",
    /** The second-hand piece on show. */
    used = "",
    /** Of ore or metal. Unset: as much as the shop takes. */
    weight: number | undefined,
    quantity = 1,
    trying = false,
    /** The job that is about to be given up. */
    dropping = "",
    /** The ship that is about to be bought. */
    buying = "",
    selling = "",
    /** The ship with which the others are compared. */
    than = "",
    /** On a narrow screen: the details have been opened over the shelf. */
    opened = !!start.definitionId,
    /** Selected crafted material for hull plan trial delivery (#987). */
    trialDefId = "",
    /** Selected target hull plan per berthed ship (#987). */
    resizeChoice: Record<string, HullPlanId> = {};

  const pick = (good: ShopGood) => {
    if (chosen !== good.definition.id) {
      chosen = good.definition.id;
      asked = false;
      quantity = 1;
      trying &&= wearable(good.definition);
      about.scrollTo({ y: 0 });
    }
    opened = true;
    owner?.invalidate();
  };
  const wearable = (d: InventoryDefinition) =>
    !!(d.wardrobeId && d.equipSlot && d.equipSlot !== "hand");
  function tiles(
    ui: CanvasUI,
    r: Rect,
    list: readonly {
      id: string;
      definition: InventoryDefinition;
      amount: number;
      currency: Currency;
      note: string;
      noteColor?: string;
      dim: boolean;
      selected: boolean;
      run: () => void;
    }[],
  ) {
    if (ui.phone) {
      shelf.draw(r, (view) => {
        const columns = view.w >= 560 ? 2 : 1,
          w = (view.w + 10) / columns - 10;
        list.forEach((tile, i) => {
          const b = {
            x: view.x + (i % columns) * (w + 10),
            y: view.y + Math.floor(i / columns) * 86,
            w,
            h: 76,
          };
          if (b.y + b.h < r.y || b.y > r.y + r.h) return;
          ui.button(tile.id, tile.definition.name, b, tile.run, {
            part: "row",
            shape: "square",
            selected: tile.selected,
            description: [
              tile.definition.name,
              moneyText(tile.currency, tile.amount),
              tile.note,
            ]
              .filter(Boolean)
              .join(", "),
            content: () => {
              drawInventoryIcon(ui, tile.definition, {
                x: b.x + 8,
                y: b.y + 10,
                w: 56,
                h: 56,
              });
              const price = moneyText(tile.currency, tile.amount);
              const priceW = textWidth(ui, price, 16) + 26;
              const room = b.w - 88;
              const beside = room - priceW >= 115;
              const titleW = beside ? room - priceW - 8 : room;
              const { lines, size } = nameLines(
                ui,
                tile.definition.name,
                titleW,
                beside && !tile.note ? 2 : 1,
                16,
              );
              const start =
                b.y +
                (beside && !tile.note ? (b.h - lines.length * 19) / 2 : 14);
              lines.forEach((line, n) =>
                drawText(ui, line, b.x + 74, start + n * 19, {
                  width: titleW,
                  size,
                  color: tile.dim ? palette.muted : palette.text,
                }),
              );
              drawMoney(
                ui,
                tile.currency,
                tile.amount,
                b.x + b.w - 14,
                b.y + (beside ? 30 : 44),
                {
                  size: 16,
                  align: "right",
                },
              );
              if (tile.note)
                drawText(ui, tile.note, b.x + 74, b.y + 44, {
                  width: room - priceW - 6,
                  size: 14,
                  color: tile.noteColor ?? palette.muted,
                });
            },
          });
        });
        return { h: Math.ceil(list.length / columns) * 86 - 10 };
      });
      return;
    }
    shelf.draw(r, (view) => {
      const columns = Math.max(2, Math.floor((view.w + 8) / 126));
      const w = (view.w - 8 * (columns - 1)) / columns;
      const box = (i: number) => ({
        x: (i % columns) * (w + 8),
        y: Math.floor(i / columns) * (TILE_H + 8),
        w,
        h: TILE_H,
      });
      // Keep every button for keyboard and controller navigation. Only the
      // visible rows and one row on either side need pictures and text.
      const margin = TILE_H + 8;
      const top = view.viewport.y - margin;
      const bottom = view.viewport.y + view.viewport.h + margin;
      const grid = tileNavigation(
        ui,
        list.map((t) => t.id),
        columns,
        (i) => shelf.scrollIntoView(box(i)),
      );
      list.forEach((tile, i) => {
        const at = box(i);
        const name = nameText(
          tile.definition.name + gradeMark(tile.definition.id),
        );
        const b = { ...at, x: view.x + at.x, y: view.y + at.y };
        ui.button(tile.id, name, b, tile.run, {
          part: "row",
          shape: "square",
          selected: tile.selected,
          grid,
          description: `${name}, ${moneyText(tile.currency, tile.amount)}${tile.note ? ", " + tile.note : ""}`,
          content: () => {
            if (b.y + b.h <= top || b.y >= bottom) return;
            const { lines, size } = nameLines(ui, name, b.w - 14, 2, 15);
            // Keep the full price and a destination such as Ship Hall. When
            // they need separate lines, take the extra space from the art.
            const paid = drawMoney(
              ui,
              tile.currency,
              tile.amount,
              b.x + 9,
              b.y + TILE_H - 23,
              {
                size: 15,
                width: b.w - 18,
                ...(tile.currency === CREDITS
                  ? {}
                  : { text: tile.amount.toLocaleString("en-AU") }),
              },
            );
            const separate =
              !!tile.note && textWidth(ui, tile.note, 13) > b.w - paid - 24;
            const shift = separate && lines.length === 2 ? 16 : 0;
            ui.ctx.save();
            if (tile.dim) ui.ctx.globalAlpha *= 0.55;
            drawInventoryIcon(ui, tile.definition, {
              x: b.x + 10,
              y: b.y + 8,
              w: b.w - 20,
              h: 62 - shift,
            });
            ui.ctx.restore();
            lines.forEach((line, n) =>
              drawText(ui, line, b.x + b.w / 2, b.y + 74 - shift + n * 16, {
                size,
                align: "center",
                color: palette.text,
              }),
            );
            if (tile.note)
              drawText(
                ui,
                tile.note,
                b.x + (separate ? b.w / 2 : b.w - 9),
                b.y + (separate ? 91 : TILE_H - 22),
                {
                  size: 13,
                  least: 11,
                  align: separate ? "center" : "right",
                  color: tile.noteColor ?? palette.muted,
                  width: separate ? b.w - 14 : b.w - paid - 22,
                },
              );
          },
        });
      });
      return { h: Math.ceil(list.length / columns) * (TILE_H + 8) - 8 };
    });
  }

  function pickerHeight(ui: CanvasUI) {
    // A slider on a phone is a full target high, a little more than elsewhere.
    return (ui.pointerType === "touch" ? 180 : 150) + (ui.phone ? 4 : 0);
  }

  function details(ui: CanvasUI, r: Rect, view: ShopView, good: ShopGood) {
    const d = good.definition;
    const h = ui.phone ? 48 : controlHeight(ui, "lg");
    const bulk = good.bulk?.room ? good.bulk : undefined;
    const max = bulk ? bulk.most : affordable(view, good);
    const several = (d.maxStack ?? 1) > 1;
    quantity = Math.max(1, Math.min(quantity, Math.max(1, max)));
    const delivers = !good.soldAt && (good.freight || !!bulk);
    const destination = delivers
      ? view.delivery?.(d.id, quantity, !!bulk)
      : undefined;
    const split = !!ui.phone && (several || delivers) && r.w >= 550;
    const reasonH = destination?.explanation ? 21 : 0;
    const buttonsH = reasonH + h + 8 + (delivers ? h + 6 : 0);
    const pickerH = pickerHeight(ui);
    // In a short column, scroll the quantity and item together. Keep the
    // selected ship, any refusal and the price visible throughout.
    const scrollAmount = several && !split && r.h - buttonsH - pickerH - 6 < 80;
    const actionsH = buttonsH + (several && !scrollAmount ? pickerH : 0);
    const drawAmount = (at: Pick<Rect, "x" | "y" | "w">) =>
      amount.draw(
        { ...at, h: 0 },
        {
          label: bulk ? "How much" : "How many",
          value: quantity,
          max,
          ...(bulk && { unit: "kg" }),
          limit: max ? undefined : buyBlock(view, good),
          change: (n) => {
            quantity = n;
            ui.invalidate();
          },
        },
      );
    const area = split
      ? { ...r, w: r.w * 0.49 }
      : { ...r, h: Math.max(0, r.h - actionsH - 6) };
    if (split) r = { ...r, x: r.x + area.w + 16, w: r.w - area.w - 16 };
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
      drawText(ui, d.name, area.x, area.y, {
        name: true,
        size: 18,
        width: area.w,
      });
      figure.draw(
        { ...area, y: area.y + 26, h: area.h - 26 },
        [...view.items.filter((i) => i.equipmentSlot !== d.equipSlot), tried],
        view.cosmetics,
      );
    } else {
      figure?.release();
      const held = wornRival(view.items, d);
      const mine = itemDefinitionOf(held);
      // The rest of its bonuses is drawn when it is bought.
      const promise = promisedRoll(d.id, good.level ?? 1, "shop", good.quality);
      const roll = promise && { ...promise, makerName: "" };
      const model = weaponDefinitionOf({ definitionId: d.id });
      const weapon = model && rolledWeapon(model, roll);
      const rows = mine
        ? compareItems(mine, d, {
            mine: { weapon: weaponDefinitionOf(held), roll: itemRollOf(held) },
            other: { weapon, roll },
          })
        : [];
      const needed = roll ? requiredLevel(roll.itemLevel) : 0;
      about.draw(area, (page) => {
        const card = itemCard(ui, d, page.w, {
          icon: drawInventoryIcon,
          roll,
          weapon,
          promise: promise?.more
            ? [
                `+${promise.more} more ${promise.more === 1 ? "bonus" : "bonuses"}, drawn when you buy`,
              ]
            : undefined,
        });
        let y = scrollAmount ? drawAmount(page) + 8 : 0;
        const line = (text: string, color: string = palette.muted) => {
          drawText(ui, text, page.x + 2, page.y + y, {
            size: 14,
            color,
            width: page.w - 4,
          });
          y += 24;
        };
        // What a trader decides by stands above the card: below it nobody sees it in a small window.
        const fitting = isDroneItemId(d.id)
          ? (view.droneAdvice?.() ??
            "Needs a powered drone bay. Open the bay in Ship systems to load it.")
          : shipPart(d.id)?.family === "weapon"
            ? (destination?.gunFit ??
              (view.service && view.hullPlans
                ? "Check the mount in Change your ship first. Buying a gun does not fit it."
                : "Check the mount in the ship builder first. Buying a gun does not fit it."))
            : undefined;
        if (fitting)
          for (const hint of ui.wrap(fitting, page.w - 4, 14, "label"))
            line(hint, palette.gold);
        if (good.origin) line(nameText(good.origin), palette.gold);
        if (good.news) line(good.news, palette.green);
        if (good.bulk)
          line(
            bulk
              ? `One ship has room for ${kilograms(bulk.room)}.`
              : "Dock with a crate on the grid to buy by weight.",
          );
        const at = { x: page.x, y: page.y + y, w: page.w, h: card.height };
        drawSurface(ui, at, { kind: "raised" });
        card.draw(at);
        y += card.height + 14;
        if (view.level !== undefined && view.level < needed)
          line(
            `Needs level ${needed}. You are level ${view.level}.`,
            palette.red,
          );
        if (locked(view, good)) {
          line(
            `For sale once you have earned ${good.opensAt!.toLocaleString("en-AU")} Chits here.`,
            palette.gold,
          );
          line(
            `So far you have earned ${view.faction!.earned.toLocaleString("en-AU")}.`,
          );
        }
        for (const note of stockNotes(good, view.trade))
          line(
            note.text,
            note.tone === "dear"
              ? palette.gold
              : note.tone === "cheap"
                ? palette.green
                : palette.muted,
          );
        if (view.faction) line("It binds to you when you buy it.");
        if (good.soldAt) line(`On show in the ${good.soldAt}.`, palette.gold);
        y += drawPartScale(ui, { ...page, y: page.y + y, h: 0 }, d.id);
        if (good.unshown && !good.soldAt)
          line("In the store room: it has no place in the shop.");
        if (good.freight && !good.soldAt) {
          line("Too heavy to carry.", palette.gold);
          line(
            `Collect station freight at the ${good.freightAt ?? "freight counter"}.`,
          );
        }
        if (mine)
          line(
            rows.length
              ? `Compared with your ${nameText(mine.name)}`
              : mine.id === d.id
                ? "You already have one of these"
                : `Same values as your ${nameText(mine.name)}`,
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
    if (several && !scrollAmount) {
      drawAmount({ ...r, y });
      y += pickerH;
    }
    if (delivers) {
      const where = destination?.label ?? "Checking delivery…",
        // Not a place yet, or the reason why there is none.
        label =
          destination?.retry || where.endsWith("…")
            ? where
            : "DELIVER TO: " + where;
      if (destination?.explanation) {
        drawText(ui, destination.explanation, r.x + 3, y, {
          size: 14,
          least: 11,
          width: r.w - 6,
          color: palette.gold,
        });
        y += reasonH;
      }
      if (destination?.choose || destination?.retry)
        drawButton(
          ui,
          "shop-delivery",
          label,
          { x: r.x, y, w: r.w, h },
          destination.retry ?? (() => destinations.open(destination)),
          {
            disabled: view.pending,
            description: label + " · Change delivery ship",
            icon: "chevron-right",
          },
        );
      else
        drawText(ui, label, r.x + 3, y + (h - 16) / 2, {
          size: 15,
          width: r.w - 6,
        });
      y += h + 6;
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
    // By the kilogram each one costs a little more than the one before.
    const credits = bulk ? bulk.credits(quantity) : good.price * quantity,
      price = priceText(view, credits),
      what = bulk ? kilograms(quantity) : `${quantity}`;
    const block =
      buyBlock(view, good, bulk ? 1 : quantity) ??
      ((view.balance ?? 0) < credits ? "Not enough credits" : undefined);
    const gap = canTry ? 8 : 0;
    drawButton(
      ui,
      "shop-buy",
      block && !view.pending
        ? block
        : bulk
          ? `Buy ${what} for ${price}`
          : `Buy for ${price}`,
      { x: r.x + tryW + gap, y, w: r.w - tryW - gap, h },
      () =>
        bulk
          ? actions.buyBulk?.(d.id, quantity, credits)
          : actions.buy(d.id, quantity, good.price, good.quality),
      {
        variant: "primary",
        pending: view.pending,
        disabled:
          !!block || (!!delivers && (!destination || destination.blocked)),
        fontSize: 17,
        description: `Buy ${what} ${d.name} for ${price}`,
      },
    );
  }

  function sale(ui: CanvasUI, r: Rect, view: ShopView, item: ShopResale) {
    figure?.release();
    const h = ui.phone ? 48 : controlHeight(ui, "lg");
    const { bulk } = item;
    const units = bulk && Math.max(1, Math.min(weight ?? bulk.most, bulk.most));
    const picking = bulk && !item.refusal ? pickerHeight(ui) : 0;
    about.draw({ ...r, h: r.h - h - 14 - picking }, (page) => {
      // Where it lies comes first: it decides whether it can be sold.
      let y = 0;
      if (item.cargo) {
        const { lines } = clampLines(ui, item.cargo, page.w - 4, 4, 14);
        for (const text of lines) {
          drawText(ui, text, page.x + 2, page.y + y + 2, {
            size: 14,
            color: item.refusal ? palette.gold : palette.muted,
          });
          y += 19;
        }
        y += 10;
      }
      const ref = { id: item.itemId, definitionId: item.definition.id };
      const card = itemCard(ui, item.definition, page.w, {
        icon: drawInventoryIcon,
        itemId: item.itemId,
        weapon: weaponDefinitionOf(ref),
      });
      const at = { x: page.x, y: page.y + y, w: page.w, h: card.height };
      drawSurface(ui, at, { kind: "raised" });
      card.draw(at);
      return { h: y + card.height };
    });
    if (picking)
      amount.draw(
        { x: r.x, y: r.y + r.h - h - picking, w: r.w, h: 0 },
        {
          label: "How much",
          value: units!,
          max: bulk!.most,
          unit: "kg",
          change: (n) => {
            weight = n;
            ui.invalidate();
          },
        },
      );
    const credits = bulk ? bulk.credits(units!) : item.credits;
    drawButton(
      ui,
      "shop-sell",
      item.refusal ??
        (bulk
          ? `Sell ${kilograms(units!)} for ${creditText(credits)}`
          : `Sell for ${creditText(credits)}`),
      { x: r.x, y: r.y + r.h - h, w: r.w, h },
      () => {
        weight = undefined;
        if (units) actions.sell(item.itemId, credits, units);
        else actions.sell(item.itemId, credits);
      },
      {
        variant: "primary",
        icon: "credits",
        pending: view.pending,
        disabled:
          !view.connected ||
          !!view.closed ||
          !!item.refusal ||
          (!!bulk && credits < 1),
        reason: view.closed ?? item.refusal,
      },
    );
  }

  /** One piece of the second-hand corner: the card with its own bonuses, and its price. */
  function usedPiece(ui: CanvasUI, r: Rect, view: ShopView, piece: UsedPiece) {
    figure?.release();
    const h = ui.phone ? 48 : controlHeight(ui, "lg"),
      ref = { id: piece.itemId, definitionId: piece.definition.id };
    about.draw({ ...r, h: r.h - h - 14 }, (page) => {
      drawText(
        ui,
        "Sold by a player. There is only this one.",
        page.x + 2,
        page.y + 2,
        {
          size: 14,
          color: palette.muted,
          width: page.w - 4,
        },
      );
      const card = itemCard(ui, piece.definition, page.w, {
          icon: drawInventoryIcon,
          itemId: piece.itemId,
          weapon: weaponDefinitionOf(ref),
        }),
        at = { x: page.x, y: page.y + 28, w: page.w, h: card.height };
      drawSurface(ui, at, { kind: "raised" });
      card.draw(at);
      const needed = requiredLevel(itemRollOf(ref)?.itemLevel ?? 1);
      if (view.level === undefined || view.level >= needed)
        return { h: 28 + card.height };
      drawText(
        ui,
        `Needs level ${needed}. You are level ${view.level}.`,
        page.x + 2,
        at.y + card.height + 12,
        { size: 14, color: palette.red, width: page.w - 4 },
      );
      return { h: 28 + card.height + 36 };
    });
    const block = usedBlock(piece, view);
    drawButton(
      ui,
      "shop-buy-used",
      block ?? `Buy for ${creditText(piece.credits)}`,
      { x: r.x, y: r.y + r.h - h, w: r.w, h },
      () => actions.buyUsed?.(piece.itemId, piece.credits),
      {
        variant: "primary",
        fontSize: 17,
        pending: view.pending,
        disabled: !!block,
        description: `Buy ${piece.definition.name} for ${creditText(piece.credits)}`,
      },
    );
  }

  let planSection = "Next";
  function go(to: typeof mode) {
    storeInfo = false;
    mode = to;
    opened = false;
    dropping = "";
    buying = selling = "";
    board?.scrollTo({ y: 0 });
    owner?.invalidate();
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    // The last one there was bought, by this customer or by another.
    if (mode === "used" && !view.used?.length) mode = "buy";
    const control = ui.phone ? 48 : controlHeight(ui);
    const wide = !ui.phone && r.w >= 700;
    const displayPlans = (body: Rect) => {
      if (!view.hullPlans) return;
      figure?.release();
      const plans = view.hullPlans;
      board.draw(body, (page) => ({
        h: drawShopHullPlans(ui, { ...page, h: 0 }, plans, {
          block: !view.connected ? "Offline" : view.closed,
          pending: view.pending,
          section: ui.phone ? planSection : undefined,
          selectedTrialDef: trialDefId,
          onSelectTrialDef: (defId) => {
            trialDefId = defId;
            ui.invalidate();
          },
          selectedResize: resizeChoice,
          onSelectResize: (shipId, plan) => {
            resizeChoice = { ...resizeChoice, [shipId]: plan };
            ui.invalidate();
          },
          claim: actions.hullPlans?.claim,
          deliverTrial: actions.hullPlans?.deliverTrial,
          resizeShip: actions.hullPlans?.resizeShip,
          build: view.service?.run,
          skills: view.skills,
        }),
      }));
      return;
    };
    if (ui.phone && mode === "plans" && view.hullPlans)
      return displayPlans(
        ui.phone.pageLinks(
          ui,
          "plan-page",
          r,
          ["Next", "Sizes", "Ships", "Guide"],
          planSection,
          (id) => {
            planSection = id;
            board.scrollTo({ y: 0 });
          },
        ),
      );
    const itemPage = !!ui.phone && opened;
    if (itemPage) {
      if (mode === "sell") {
        const item = view.resale.find((i) => i.itemId === offered);
        if (item) return sale(ui, r, view, item);
      } else if (mode === "used") {
        const piece = view.used?.find((p) => p.itemId === used);
        if (piece) return usedPiece(ui, r, view, piece);
      } else if (mode === "buy") {
        const choices = view.goods.filter((g) => g.definition.id === chosen);
        const current =
          choices.find((g) => g.quality === quality) ?? choices[0];
        if (current) {
          const section =
            choices.length > 1
              ? ui.phone!.pageLinks(
                  ui,
                  "shop-quality",
                  r,
                  choices.map((g) => g.quality),
                  current.quality,
                  (id) => {
                    quality = id as typeof quality;
                    asked = true;
                    quantity = 1;
                  },
                )
              : r;
          return details(ui, section, view, current);
        }
      }
      opened = false;
    }
    // A phone held sideways: every row counts, so two of them share one.
    const low = r.h < 360 && r.w >= 560;
    const splitStore = !!ui.phone && ui.height < 366;
    if (!splitStore) storeInfo = false;
    const front = {
      x: r.x,
      y: r.y,
      w: r.w,
      h: low ? (ui.phone ? 48 : 44) : 52,
    };
    const frontH =
      ui.phone &&
      !storeInfo &&
      (splitStore || (!view.talk && !view.service && !view.allowance))
        ? 0
        : drawShopFront(
            ui,
            front,
            view,
            "shop",
            // Test money is in credits, which a faction does not take.
            view.allowance && !view.faction ? actions.allowance : undefined,
          );
    let y = front.y + (ui.phone && !frontH ? 0 : frontH + 8);
    if (view.faction && (!splitStore || storeInfo))
      y += drawShopSteps(ui, { x: r.x, y, w: r.w, h: 0 }, view, low) + 8;
    if (splitStore && storeInfo) {
      if (view.trade && (mode === "buy" || mode === "sell"))
        drawShopTrade(ui, { x: r.x, y, w: r.w }, view.trade, mode, {
          low: false,
          call: view.allowance ? actions.callShip : undefined,
          callBlocked: view.pending || !view.connected,
        });
      return;
    }
    const tabItems = [
      { id: "buy", label: "Buy", icon: iconPainter("cart") },
      ...(view.used?.length
        ? [
            {
              id: "used",
              // On a phone held upright Sell has to stay in sight as well.
              label: ui.phone || r.w < 420 ? "Used" : "Second-hand",
              icon: iconPainter("star"),
              count: view.used.length,
            },
          ]
        : []),
      ...(view.faction || view.jobs?.length
        ? [
            {
              id: "jobs",
              label: "Jobs",
              icon: iconPainter("waypoint"),
              count:
                view.jobs?.filter((j) => j.state === "done").length ||
                undefined,
            },
          ]
        : []),
      ...(!view.faction
        ? [
            {
              id: "sell",
              label: "Sell",
              icon: iconPainter("credits"),
              count: view.resale.length,
            },
          ]
        : []),
      ...(view.orders
        ? [
            {
              id: "orders",
              label: "Orders",
              icon: iconPainter("cargo"),
              count:
                view.orders.filter((o) => o.state !== "taken").length ||
                undefined,
            },
          ]
        : []),
      ...(view.yard?.length || view.ownStations?.length
        ? [{ id: "ships", label: "Ships", icon: iconPainter("thruster") }]
        : []),
      ...(view.hullPlans
        ? [{ id: "plans", label: "Plans", icon: iconPainter("ship") }]
        : []),
    ];
    const modes = {
      x: r.x,
      y,
      w: Math.min(
        r.w,
        (tabItems.length > 3 ? 430 : tabItems.length > 2 ? 330 : 230) +
          (view.used?.length ? 70 : 0),
      ),
      h: control,
    };
    // On compact screens keep the primary pages in sight. The shared overflow
    // menu takes over when the counter also offers ships and plans.
    const even = !!ui.phone && tabItems.length <= 5;
    if (ui.phone || (!low && !view.notice)) modes.w = r.w;
    drawTabs(ui, "shop-mode", modes, {
      even,
      items: even ? tabItems.map(({ id, label }) => ({ id, label })) : tabItems,
      value: mode,
      change: (id) => go(id as typeof mode),
    });
    y += control + 10;
    if (view.notice) {
      const x = modes.x + (ui.phone ? r.w : modes.w) + 14;
      // On a low screen the choice of quality stands in the same row, at the right.
      const end = r.x + r.w - (low ? PANEL_W + 17 : 0);
      y += drawShopNotice(
        ui,
        view.notice,
        low && !wide ? undefined : { ...modes, x, w: end - x },
        { x: r.x, y, w: r.w },
      );
    }
    // On a short, wide screen trade news fits above the shelves, leaving
    // the whole height beside it for the order.
    const besideTrade = wide && mode === "buy" && r.y + r.h - y < 320;
    const tradeY = y;
    const shelfW = wide ? r.w - PANEL_W - 17 : r.w;
    // On a narrow screen the details take all the room there is.
    if (
      !splitStore &&
      view.trade &&
      (mode === "buy" || mode === "sell") &&
      (wide || !opened)
    )
      y +=
        drawShopTrade(
          ui,
          { x: r.x, y, w: besideTrade ? shelfW : r.w },
          view.trade,
          mode,
          {
            low,
            call: view.allowance ? actions.callShip : undefined,
            callBlocked: view.pending || !view.connected,
          },
        ) + 8;
    const body = { x: r.x, y, w: r.w, h: r.y + r.h - y };
    const panel = wide ? PANEL_W : r.w;
    const left = { ...body, w: shelfW };
    const under = { y: body.y + control + 8, h: body.h - control - 8 };
    const rightY = besideTrade ? tradeY : body.y;
    const right = wide
      ? {
          x: body.x + body.w - panel,
          w: panel,
          y: rightY,
          h: r.y + r.h - rightY,
        }
      : { ...body, ...(low ? {} : under) };
    /** The row with the way back and the choice of quality. */
    const barX = wide ? right.x : low ? modes.x + modes.w + 8 : body.x;
    const bar = {
      x: barX,
      y: low ? modes.y : body.y,
      w: r.x + r.w - barX,
      h: control,
    };
    const back = () => {
      drawButton(
        ui,
        "shop-back",
        "Back",
        { ...bar, w: BACK_W },
        () => {
          opened = false;
          figure?.release();
          ui.invalidate();
        },
        { icon: "chevron-left", variant: "ghost" },
      );
    };
    const empty = (title: string, detail: string, area = left) =>
      drawEmptyState(
        ui,
        "shop-empty",
        { ...area, h: Math.min(220, area.h) },
        {
          icon: "store",
          title,
          detail,
        },
      );
    if (mode === "plans" && view.hullPlans) return displayPlans(body);
    if (mode === "ships" && (view.yard?.length || view.ownStations?.length)) {
      figure?.release();
      const { yard = [], ownStations = [] } = view,
        shared = {
          block: !view.connected ? "Offline" : view.closed,
          ...{ balance: view.balance, pending: view.pending },
        };
      station.use(actions.ownStation ?? {});
      board.draw(body, (page) => ({
        h: drawShopYard(ui, { ...page, h: 0 }, yard, {
          station: ownStations.length
            ? {
                first: true,
                draw: (r) => station.drawCards(r, ownStations, shared),
              }
            : undefined,
          own: view.ownShips,
          fleet: view.hullPlans?.fleet,
          earn: view.earn,
          than,
          compare(id) {
            than = id;
            ui.invalidate();
          },
          plans: view.hullPlans && (() => go("plans")),
          selling,
          askSell(id) {
            selling = id;
            buying = "";
            ui.invalidate();
          },
          sell(id, credits) {
            selling = "";
            actions.sellShip?.(id, credits);
          },
          block: !view.connected ? "Offline" : view.closed,
          balance: view.balance,
          pending: view.pending,
          asking: buying,
          ask(id) {
            buying = id;
            selling = "";
            ui.invalidate();
          },
          buy(id, price) {
            buying = "";
            actions.buyShip?.(id, price);
          },
        }),
      }));
      return;
    }
    if (mode === "orders" && view.orders) {
      figure?.release();
      const { orders } = view;
      board.draw(body, (page) => ({
        h: drawShopOrders(ui, { ...page, h: 0 }, orders, {
          block: !view.connected ? "Offline" : view.closed,
          pending: view.pending,
          hours: STATION_ORDERS.hours,
          asking: dropping,
          ask(id) {
            dropping = id;
            ui.invalidate();
          },
          actions: {
            take: (id) => actions.orders?.take(id),
            deliver: (id) => actions.orders?.deliver(id),
            drop(id) {
              dropping = "";
              actions.orders?.drop(id);
            },
          },
        }),
      }));
      return;
    }
    if (mode === "jobs") {
      figure?.release();
      const block = !view.connected ? "Offline" : (view.closed ?? view.atShelf);
      const jobs = view.jobs;
      if (!jobs?.length) return empty(block ?? "No jobs now", "", body);
      board.draw(body, (page) => ({
        h: drawShopJobs(ui, { ...page, h: 0 }, jobs, {
          block,
          pending: view.pending,
          asking: dropping,
          ask(id) {
            dropping = id;
            ui.invalidate();
          },
          actions: {
            take: (id) => actions.jobs?.take(id),
            claim: (id) => actions.jobs?.claim(id),
            drop(id) {
              dropping = "";
              actions.jobs?.drop(id);
            },
          },
        }),
      }));
      return;
    }
    if (wide)
      drawSeparator(
        ui,
        { x: right.x - 9, y: right.y, w: 1, h: right.h },
        { vertical: true },
      );
    if (mode === "used") {
      const list = view.used!,
        piece = list.find((p) => p.itemId === used) ?? list[0]!;
      if (wide || !opened)
        tiles(
          ui,
          left,
          list.map((p) => ({
            id: `shop-used-${p.itemId}`,
            definition: p.definition,
            amount: p.credits,
            currency: CREDITS,
            ...rarityNote(p),
            dim: false,
            selected: wide && p === piece,
            run: () => {
              used = p.itemId;
              opened = true;
              ui.invalidate();
            },
          })),
        );
      if (!wide && opened) back();
      if (wide || opened) usedPiece(ui, right, view, piece);
      return;
    }
    if (mode === "sell") {
      const list = view.resale;
      const item = list.find((i) => i.itemId === offered) ?? list[0];
      if (!list.length)
        return empty(
          "Nothing to sell here",
          `This shop buys what it sells${view.buysOre ? ", and ore" : ""}: from your bag and the cargo grid of your docked ship. Not bound items or gifts.`,
        );
      if (wide || !opened)
        tiles(
          ui,
          left,
          list.map((i) => ({
            id: `shop-resale-${i.itemId}`,
            definition: i.definition,
            amount: i.credits,
            currency: CREDITS,
            ...rarityNote(i),
            dim: !!i.cargo && !!i.refusal,
            selected: wide && i === item,
            run: () => {
              if (offered !== i.itemId) weight = undefined;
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
    /** Every quality of one model that is for sale here. */
    const versions = (id?: string) =>
      view.goods.filter((g) => g.definition.id === id);
    const version = (id?: string) => {
      const all = versions(id),
        same = all.find((g) => g.quality === quality) ?? all[0];
      // The last one of a quality may just have been bought, with others still there.
      return same?.left || asked
        ? same
        : (all.find((g) => g.left > 0 && !locked(view, g)) ?? same);
    };
    const good = version(chosen);
    if (!sections.includes(section)) section = sections[0]!;
    const inSection = (g: ShopGood) => section === ALL || g.section === section;
    // One tile for a model; its details offer the qualities.
    const shown = view.goods.filter(
      (g, i, all) =>
        inSection(g) &&
        all.findIndex((o) => o.definition.id === g.definition.id) === i,
    );
    const current =
      good ?? (wide ? version(shown[0]?.definition.id) : undefined);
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
        shown.map((g) => {
          const { id } = g.definition;
          const left = versions(id).reduce((sum, v) => sum + v.left, 0);
          const shut = locked(view, g);
          // The plainest one that is there: its price stands on the tile.
          const there =
            versions(id).find((v) => v.left > 0 && !locked(view, v)) ?? g;
          return {
            id: `shop-good-${id}`,
            definition: g.definition,
            amount: there.price,
            currency: view.currency ?? CREDITS,
            note: g.soldAt
              ? g.soldAt.split(",")[0]!
              : shut
                ? `At ${g.opensAt!.toLocaleString("en-AU")}`
                : left === 0
                  ? "Sold out"
                  : left <= 5
                    ? `${left} left`
                    : "",
            dim: left === 0 || shut || !!g.soldAt,
            selected: wide && id === current?.definition.id,
            run: () => {
              if (!version(id)?.left) quality = there.quality;
              pick(g);
            },
          };
        }),
      );
    }
    if (!current || (!wide && !opened)) return;
    if (!wide) back();
    const choice = versions(current.definition.id);
    let room = right;
    if (choice.length > 1) {
      // Beside the way back on a narrow screen, above the card on a wide one.
      const used = wide ? 0 : BACK_W + 8;
      drawTabs(
        ui,
        "shop-quality",
        { ...bar, x: bar.x + used, w: bar.w - used },
        {
          items: choice.map((v) => ({
            id: v.quality,
            label: ITEM_RARITY_PALETTES[v.quality].label,
          })),
          value: current.quality,
          change: (id) => {
            quality = id as typeof quality;
            asked = true;
            quantity = 1;
            ui.invalidate();
          },
        },
      );
      if (wide && !low) room = { ...right, ...under };
    }
    details(ui, room, view, current);
  }

  function adopt(ui: CanvasUI) {
    if (owner === ui) return;
    figure?.release();
    figure = undefined;
    owner = ui;
    manager = createWindowManager(ui);
    destinations = deliveryList(ui);
    shelf = createScrollArea(ui, "shop-shelf", { label: "goods" });
    about = createScrollArea(ui, "shop-about", { label: "item details" });
    board = createScrollArea(ui, "shop-board", { label: "jobs" });
    amount = createQuantityPicker(ui, "shop-quantity");
    station = createOwnStationPage(ui);
  }

  function close() {
    if (owner?.phone && storeInfo && !read().pending) {
      storeInfo = false;
      owner.invalidate();
      return;
    }
    if (read().pending) return;
    if (owner?.phone && mode === "plans") return go("buy");
    if (owner?.phone && opened) {
      opened = false;
      figure?.release();
      owner.invalidate();
      return;
    }
    actions.close();
  }
  return {
    close: () => {
      close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    /** What this counter pays for. */
    showJobs() {
      mode = "jobs";
      owner?.invalidate();
    },
    /** What this counter asks for (#1438). */
    showOrders() {
      mode = "orders";
      owner?.invalidate();
    },
    /** The small ships of the yard (#1036). */
    showShips() {
      mode = "ships";
      owner?.invalidate();
    },
    /** Hull plan licences and requirements at the Ship Hall counter (#987). */
    showPlans() {
      mode = "plans";
      owner?.invalidate();
    },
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
        low = ui.height < 480,
        h = Math.min(660, ui.height - (low ? 12 : 92));
      const rect = { x: (ui.width - w) / 2, y: low ? 6 : 56, w, h };
      if (!manager.isOpen("shop")) manager.open("shop", rect);
      manager.draw(
        [
          {
            id: "shop",
            look: "place",
            headerAction:
              ui.phone && ui.height < 366 && !opened && mode !== "plans"
                ? {
                    id: "shop-info",
                    label: storeInfo ? "Stock" : "Store",
                    onActivate: () => {
                      storeInfo = !storeInfo;
                      ui.invalidate();
                    },
                  }
                : undefined,
            title:
              ui.phone &&
              (opened || (!view.talk && !view.service && !view.allowance)) &&
              view.balance !== undefined
                ? view.name + " · " + priceText(view, view.balance)
                : // Its name stands on the sign below.
                  ui.phone
                  ? view.name
                  : "Shop",
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 300,
            minimizable: false,
            closeDisabled: view.pending,
            onClose: close,
            draw: ({ viewport }) => {
              paint(ui, viewport);
              return viewport.h;
            },
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
      ui.dress("place", () => destinations.draw());
    },
  };
}
