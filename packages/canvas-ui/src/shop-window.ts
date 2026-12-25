import type { EquipmentSlot } from "@sidereal/content/character-components";
import {
  CREDITS,
  type Currency,
  moneyText,
} from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  itemDefinitionOf,
  itemRollOf,
  type ItemRollView,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import { ITEM_STATS } from "@sidereal/content/item-rolls";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import {
  promisedRoll,
  requiredLevel,
  rolledWeapon,
  statFigure,
} from "@sidereal/sim/item-rolls";
import { createCrewFigure } from "./crew-figure";
import { drawInventoryIcon } from "./inventory";
import { itemCard, itemDetails } from "./item-details";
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
} from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import {
  affordable,
  buyBlock,
  creditText,
  drawPartScale,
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
import { drawShopJobs } from "./shop-jobs";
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
const lowerIsBetter = new Set([
  "Reload",
  "Energy cost",
  "Battery cost",
  "Mass",
]);

/** Named after a size, but a bigger one is not a better one. */
const notASum = new Set([
  "Footprint",
  "Size",
  "In a crate",
  "Covers",
  "Real size",
  "Real height",
  "Supply",
]);

/** What a real item adds to its model. */
interface Figures {
  readonly weapon?: WeaponDefinition;
  readonly roll?: Pick<ItemRollView, "points">;
}
/** The numbers two items share, as "yours to this". */
export function compareItems(
  mine: InventoryDefinition,
  other: InventoryDefinition,
  figures: { mine?: Figures; other?: Figures } = {},
) {
  // A bonus counts as nothing where the other item has none.
  const health = !!(figures.mine?.roll || figures.other?.roll);
  const read = (d: InventoryDefinition, f: Figures = {}) => [
    ...itemDetails(d, f.weapon).stats,
    ...(health && d.category !== "weapon"
      ? [
          {
            label: "Bonus health",
            value: `${statFigure("health", f.roll?.points.health ?? 0)}`,
          },
        ]
      : []),
    { label: "Mass", value: `${d.massKg} kg` },
  ];
  const old = new Map(read(mine, figures.mine).map((s) => [s.label, s.value]));
  const total = (text: string) => {
    const parts = text.split("×").map((n) => parseFloat(n));
    return parts.some(Number.isNaN) ? NaN : parts.reduce((a, b) => a * b, 1);
  };
  return read(other, figures.other).flatMap(({ label, value }) => {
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

/** The quality of an owned item in words and colour. Common says nothing. */
const rarityNote = ({ definition, itemId }: ShopResale) => {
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
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;
  let shelf: ReturnType<typeof createScrollArea>;
  let about: ReturnType<typeof createScrollArea>;
  let board: ReturnType<typeof createScrollArea>;
  let amount: ReturnType<typeof createQuantityPicker>;
  let sellAmount: ReturnType<typeof createQuantityPicker>;
  let sellQuantity = 1;
  let soldId = "";
  let figure: ReturnType<typeof createCrewFigure> | undefined;
  let mode: "buy" | "sell" | "jobs" | "plans" = "buy",
    /** A good asked for by name opens in its own section, so it is in sight. */
    section = sectionOf(start.definitionId),
    chosen = start.definitionId ?? "",
    quality: ShopGood["quality"] = "common",
    offered = "",
    quantity = 1,
    trying = false,
    /** The job that is about to be given up. */
    dropping = "",
    /** On a narrow screen: the details have been opened over the shelf. */
    opened = !!start.definitionId,
    /** Selected crafted material for hull plan trial delivery (#987). */
    trialDefId = "",
    /** Selected target hull plan per berthed ship (#987). */
    resizeChoice: Record<string, HullPlanId> = {};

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
    const worn = wornIn(view.items, d.equipSlot);
    if (d.category !== "weapon") return worn;
    const isWeapon = (i?: Worn) => itemDefinitionOf(i)?.category === "weapon";
    return isWeapon(worn) ? worn : view.items.find(isWeapon);
  };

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
          description: `${tile.definition.name}, ${moneyText(tile.currency, tile.amount)}${tile.note ? ", " + tile.note : ""}`,
          content: () => {
            ui.ctx.save();
            if (tile.dim) ui.ctx.globalAlpha *= 0.45;
            drawInventoryIcon(ui, tile.definition, {
              x: b.x + 10,
              y: b.y + 8,
              w: b.w - 20,
              h: 62,
            });
            const { lines, size } = nameLines(
              ui,
              tile.definition.name,
              b.w - 14,
              2,
              14,
            );
            lines.forEach((line, n) =>
              drawText(ui, line, b.x + b.w / 2, b.y + 74 + n * 16, {
                size,
                align: "center",
                color: palette.text,
              }),
            );
            drawMoney(
              ui,
              tile.currency,
              tile.amount,
              b.x + 8,
              b.y + TILE_H - 21,
              {
                width: b.w - 16,
                // The picture says which Chits; the word would push out the note.
                ...(tile.currency === CREDITS
                  ? {}
                  : { text: tile.amount.toLocaleString("en-AU") }),
              },
            );
            if (tile.note)
              drawText(ui, tile.note, b.x + b.w - 8, b.y + TILE_H - 20, {
                size: 13,
                align: "right",
                color: tile.noteColor ?? palette.muted,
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
      const held = rival(view, d);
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
          promise: promise && [
            `+${promise.more} more ${promise.more === 1 ? "bonus" : "bonuses"}, drawn when you buy`,
          ],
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
          line("It goes into your docked ship if a crate has room.");
          line("Otherwise it waits at the Freight exchange.");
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
        : `Buy for ${priceText(view, good.price * quantity)}`,
      { x: r.x + tryW + gap, y, w: r.w - tryW - gap, h },
      () => actions.buy(d.id, quantity, good.price, good.quality),
      {
        variant: "primary",
        pending: view.pending,
        disabled: !!block,
        fontSize: 17,
        description: `Buy ${quantity} ${d.name} for ${priceText(view, good.price * quantity)}`,
      },
    );
  }

  function sale(ui: CanvasUI, r: Rect, view: ShopView, item: ShopResale) {
    figure?.release();
    const h = controlHeight(ui, "lg");
    const { cargo } = item;
    const several = !!cargo && cargo.most > 1 && !item.refusal;
    if (soldId !== item.itemId) {
      soldId = item.itemId;
      sellQuantity = cargo?.most ?? 1;
    }
    sellQuantity = Math.max(1, Math.min(sellQuantity, cargo?.most ?? 1));
    const credits = cargo ? cargo.total(sellQuantity) : item.credits;
    about.draw({ ...r, h: r.h - h - 14 }, (page) => {
      // Where it lies and how many come first: they are what decides here.
      let y = 0;
      if (cargo) {
        const { lines } = clampLines(ui, cargo.place, page.w - 4, 4, 14);
        for (const text of lines) {
          drawText(ui, text, page.x + 2, page.y + y + 2, {
            size: 14,
            color: item.refusal ? palette.gold : palette.muted,
          });
          y += 19;
        }
        y += 10;
      }
      if (several)
        y +=
          sellAmount.draw(
            { x: page.x, y: page.y + y, w: page.w, h: 0 },
            {
              label: "How many",
              value: sellQuantity,
              max: cargo.most,
              change: (n) => {
                sellQuantity = n;
                ui.invalidate();
              },
            },
          ) + 14;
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
    drawButton(
      ui,
      "shop-sell",
      item.refusal ??
        `Sell ${several ? `${sellQuantity} ` : ""}for ${creditText(credits)}`,
      { x: r.x, y: r.y + r.h - h, w: r.w, h },
      () =>
        cargo
          ? actions.sell(item.itemId, credits, sellQuantity)
          : actions.sell(item.itemId, item.credits),
      {
        variant: "primary",
        icon: "credits",
        pending: view.pending,
        disabled: !view.connected || !!view.closed || !!item.refusal,
        reason: view.closed ?? item.refusal,
      },
    );
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    const control = controlHeight(ui);
    const wide = r.w >= 700;
    // A phone held sideways: every row counts, so two of them share one.
    const low = r.h < 360 && r.w >= 560;
    const front = { x: r.x, y: r.y, w: r.w, h: low ? 44 : 52 };
    const frontH = drawShopFront(
      ui,
      front,
      view,
      "shop",
      // Test money is in credits, which a faction does not take.
      view.allowance && !view.faction ? actions.allowance : undefined,
    );
    let y = front.y + frontH + 8;
    if (view.faction)
      y += drawShopSteps(ui, { x: r.x, y, w: r.w, h: 0 }, view, low) + 8;
    const tabItems = [
      { id: "buy", label: "Buy", icon: iconPainter("cart") },
      view.faction
        ? {
            id: "jobs",
            label: "Jobs",
            icon: iconPainter("waypoint"),
            count:
              view.jobs?.filter((j) => j.state === "done").length || undefined,
          }
        : {
            id: "sell",
            label: "Sell",
            icon: iconPainter("credits"),
            count: view.resale.length,
          },
      ...(view.hullPlans
        ? [{ id: "plans", label: "Plans", icon: iconPainter("ship") }]
        : []),
    ];
    const modes = {
      x: r.x,
      y,
      w: Math.min(r.w, tabItems.length > 2 ? 330 : 230),
      h: control,
    };
    drawTabs(ui, "shop-mode", modes, {
      variant: "pill",
      items: tabItems,
      value: mode,
      change: (id) => {
        mode = id as typeof mode;
        opened = false;
        dropping = "";
        ui.invalidate();
      },
    });
    y += control + 10;
    if (view.notice) {
      const x = modes.x + modes.w + 14;
      // On a low screen the choice of quality stands in the same row, at the right.
      const end = r.x + r.w - (low ? PANEL_W + 17 : 0);
      y += drawShopNotice(
        ui,
        view.notice,
        low && !wide ? undefined : { ...modes, x, w: end - x },
        { x: r.x, y, w: r.w },
      );
    }
    // On a narrow screen the details take all the room there is.
    if (view.trade && mode !== "jobs" && mode !== "plans" && (wide || !opened))
      y +=
        drawShopTrade(ui, { x: r.x, y, w: r.w }, view.trade, mode, {
          low,
          call: view.allowance ? actions.callShip : undefined,
          callBlocked: view.pending || !view.connected,
        }) + 8;
    const body = { x: r.x, y, w: r.w, h: r.y + r.h - y };
    const panel = wide ? PANEL_W : r.w;
    const left = wide ? { ...body, w: body.w - panel - 17 } : body;
    const under = { y: body.y + control + 8, h: body.h - control - 8 };
    const right = wide
      ? { ...body, x: body.x + body.w - panel, w: panel }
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
    if (mode === "plans" && view.hullPlans) {
      figure?.release();
      const plans = view.hullPlans;
      board.draw(body, (page) => ({
        h: drawShopHullPlans(ui, { ...page, h: 0 }, plans, {
          block: !view.connected ? "Offline" : view.closed,
          pending: view.pending,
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
        }),
      }));
      return;
    }
    if (mode === "jobs") {
      figure?.release();
      board.draw(body, (page) => ({
        h: drawShopJobs(ui, { ...page, h: 0 }, view.jobs ?? [], {
          block: !view.connected ? "Offline" : view.closed,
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
    if (mode === "sell") {
      const list = view.resale;
      const item = list.find((i) => i.itemId === offered) ?? list[0];
      if (!list.length)
        return empty(
          "Nothing to sell here",
          "This shop buys the kind of goods it sells: what you carry, and what stands in a container on the cargo grid of your docked ship. Bound items and things you were given for free have no price.",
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
            ...(i.cargo ? { note: `× ${i.cargo.quantity}` } : {}),
            dim: !!i.cargo && !!i.refusal,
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
    /** Every quality of one model that is for sale here. */
    const versions = (id?: string) =>
      view.goods.filter((g) => g.definition.id === id);
    const version = (id?: string) => {
      const all = versions(id);
      return all.find((g) => g.quality === quality) ?? all[0];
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
          variant: "pill",
          items: choice.map((v) => ({
            id: v.quality,
            label: ITEM_RARITY_PALETTES[v.quality].label,
          })),
          value: current.quality,
          change: (id) => {
            quality = id as typeof quality;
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
    shelf = createScrollArea(ui, "shop-shelf", { label: "goods" });
    about = createScrollArea(ui, "shop-about", { label: "item details" });
    board = createScrollArea(ui, "shop-board", { label: "jobs" });
    amount = createQuantityPicker(ui, "shop-quantity");
    sellAmount = createQuantityPicker(ui, "shop-sell-quantity");
  }

  return {
    close: () => {
      if (!read().pending) actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    /** What this counter pays for. */
    showJobs() {
      mode = "jobs";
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
