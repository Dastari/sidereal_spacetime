import {
  itemDefinitionOf,
  itemHoldOf,
  weaponDefinitionOf,
} from "@sidereal/content/item-presentation";
import { uniqueModel } from "@sidereal/sim/item-rolls";
import { drawInventoryIcon, isCarried, type InventoryState } from "./inventory";
import { drawItemTooltip } from "./item-details";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { drawText, nameText, clampLines } from "./kit/display/text";
import { drawCreditsField, drawNumberField } from "./kit/forms/number-fields";
import type { KitPage } from "./kit/gallery-page";
import type { Rect } from "./layout";
import { drawTransferSlot } from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

type Line = {
  itemId: string;
  definitionId: string;
  quantity: number;
  grade: number;
};
type Side = { name: string; items: Line[]; credits: bigint; accepted: boolean };
export interface PlayerTrade {
  id: string;
  revision: bigint;
  incoming: boolean;
  expires: bigint;
  unlock: bigint;
  message: string;
  change: string;
  mine: Side;
  theirs: Side;
  balance: bigint;
}
export type TradeIntent = {
  id: string;
  revision: bigint;
  action: "cancel" | "join" | "accept" | "credits" | "item" | "dismiss";
  itemId: string;
  amount: bigint;
};
type Item = {
  id: string;
  definitionId: string;
  quantity?: number;
  grade?: number;
};
const clock = (until: bigint) =>
  Math.max(0, Math.ceil((Number(until) / 1000 - Date.now()) / 1000));
const offered = (side: Side) => side.items.length > 0 || side.credits > 0n;
export const canAccept = (t: PlayerTrade) =>
  !t.message &&
  !t.expires &&
  !clock(t.unlock) &&
  !t.mine.accepted &&
  (offered(t.mine) || offered(t.theirs));
export function tradeBag(bag: InventoryState) {
  const occupied = new Set(bag.items.map((i) => i.containerId));
  const full = new Set(
    bag.containers
      .filter((c) => c.amountLitres > 0 || occupied.has(c.id))
      .map((c) => c.parentItemId),
  );
  return bag.items.filter(
    (i) =>
      !i.equipmentSlot &&
      isCarried(bag, i) &&
      !full.has(i.id) &&
      !itemHoldOf(i) &&
      !uniqueModel(i.definitionId),
  );
}

/** What the server says about a trade begins with a name, which stands in capitals. */
export const tradeSentence = (
  t: Pick<PlayerTrade, "mine" | "theirs">,
  text: string,
) => {
  const name = [t.mine.name, t.theirs.name].find(
    (n) => n && text.startsWith(n + " "),
  );
  return name ? nameText(name) + text.slice(name.length) : text;
};
export function createPlayerTrade(
  ui: CanvasUI,
  send: (intent: TradeIntent) => void,
) {
  let manager = createWindowManager(ui);
  let session = "",
    revision: bigint | undefined,
    page = 0,
    editor:
      | { id: string; value: number | null; max: number; label: string }
      | undefined;
  let tip: (() => void) | undefined;
  const showTip = () => tip?.();
  function command(
    t: PlayerTrade,
    action: TradeIntent["action"],
    itemId = "",
    amount = 0,
  ) {
    send({
      id: t.id,
      revision: t.revision,
      action,
      itemId,
      amount: BigInt(amount),
    });
  }
  function leave(t: PlayerTrade) {
    // A page that was open when it ended is over with it.
    if (ui.phone?.backTrade(ui) && !t.message) return;
    if (editor && !t.message) {
      editor = undefined;
      ui.invalidate();
      return;
    }
    command(t, t.message ? "dismiss" : "cancel");
  }
  function paint(
    r: Rect,
    t: PlayerTrade,
    bag: InventoryState,
    pending: boolean,
    error: string,
  ) {
    const { x, w, y, h } = r,
      phone = !!ui.phone,
      tall = w < 500,
      short = h < 358 && !tall;
    const bottom = y + h - 46,
      half = (w - 12) / 2;
    const button = (
      id: string,
      label: string,
      box: Rect,
      run: () => void,
      primary = false,
      disabled = false,
    ) =>
      drawButton(ui, "trade-" + id, label, box, run, {
        variant: primary ? "primary" : "secondary",
        disabled: disabled || pending,
        fontSize: phone ? 15 : 16,
      });
    const footer = (
      label: string,
      run: () => void,
      disabled = false,
      back = "Cancel",
    ) => {
      button("cancel", back, { x, y: bottom, w: half, h: 44 }, () => leave(t));
      button(
        "confirm",
        label,
        { x: x + half + 12, y: bottom, w: half, h: 44 },
        run,
        true,
        disabled,
      );
    };
    if (t.message || t.expires) {
      const request = t.incoming
        ? nameText(t.theirs.name) + " wants to trade."
        : "Waiting for " + nameText(t.theirs.name) + " to reply.";
      const lines = clampLines(
        ui,
        t.message ? tradeSentence(t, t.message) : request,
        w - 16,
        Math.max(1, Math.floor((h - 60) / 22)),
        17,
      ).lines;
      lines.forEach((line, i) =>
        drawText(ui, line, x + 8, y + 8 + i * 22, { size: 17, width: w - 16 }),
      );
      if (t.expires) {
        drawText(ui, clock(t.expires) + " s left", x + 8, bottom - 32, {
          size: 16,
          color: palette.gold,
        });
        ui.wake(250);
      }
      if (t.incoming && t.expires)
        footer("Trade", () => command(t, "join"), false, "Decline");
      else
        button(
          "finish",
          t.message ? "Done" : "Cancel",
          { x, y: bottom, w, h: 44 },
          () => leave(t),
        );
      return;
    }
    const bagItems = tradeBag(bag);
    const edit = (id: string) => {
      const item = bagItems.find((i) => i.id === id),
        prior = t.mine.items.find((i) => i.itemId === id);
      if (!item) return;
      const max = item.quantity ?? 1;
      if (max === 1) {
        command(t, "item", id, prior ? 0 : 1);
        return;
      }
      editor = {
        id,
        value: prior?.quantity ?? max,
        max,
        label: nameText(itemDefinitionOf(item)?.name ?? "Stack"),
      };
      ui.invalidate();
    };
    function slot(
      id: string,
      box: Rect,
      item?: Item,
      mine = false,
      bagSlot = false,
    ) {
      const d = item && itemDefinitionOf(item);
      drawTransferSlot(
        ui,
        box,
        {
          id,
          label: d ? nameText(d.name) : "Empty slot",
          stack: item,
          activate: item && (mine || bagSlot) ? () => edit(item.id) : undefined,
          receive: mine ? (stack) => edit(stack.id) : undefined,
          disabled: pending,
        },
        () => {
          if (!item || !d) return;
          drawInventoryIcon(ui, d, {
            x: box.x + 4,
            y: box.y + 4,
            w: box.w - 8,
            h: box.h - 8,
          });
          if ((item.quantity ?? 1) > 1)
            drawText(
              ui,
              String(item.quantity),
              box.x + box.w - 4,
              box.y + box.h - 17,
              { size: 14, align: "right", color: palette.text },
            );
          if (ui.hover === id && ui.pointerType !== "touch")
            tip = () =>
              drawItemTooltip(ui, d, box, {
                icon: drawInventoryIcon,
                itemId: item.id,
                weapon: weaponDefinitionOf(item),
                quantity: item.quantity,
                grade: item.grade,
              });
        },
      );
    }
    const width = tall ? w : half,
      size = Math.min(58, Math.floor((width - 31) / 6)),
      sideH = size + (short ? 78 : 92);
    function side(s: Side, at: number, top: number, mine: boolean) {
      drawSurface(
        ui,
        { x: at, y: top, w: width, h: sideH },
        { kind: "inset", tone: s.accepted ? "success" : "neutral" },
      );
      drawText(ui, mine ? "YOUR OFFER" : nameText(s.name), at + 8, top + 7, {
        size: 15,
        color: mine ? palette.blue : palette.text,
        width: width - 98,
      });
      drawText(
        ui,
        s.accepted ? "Accepted" : "Editing",
        at + width - 8,
        top + 7,
        {
          align: "right",
          size: 13,
          color: s.accepted ? palette.green : palette.muted,
        },
      );
      for (let i = 0; i < 6; i++) {
        const line = s.items[i];
        slot(
          "trade-" + (mine ? "mine" : "theirs") + i,
          { x: at + 8 + i * (size + 3), y: top + 27, w: size, h: size },
          line && { ...line, id: line.itemId },
          mine,
        );
      }
      const cy = top + size + 32;
      if (mine)
        button(
          "credits",
          s.credits + " cr  ·  Edit",
          { x: at + 7, y: cy, w: width - 14, h: sideH - size - 38 },
          () => {
            const max = Number(
              t.balance > BigInt(Number.MAX_SAFE_INTEGER)
                ? BigInt(Number.MAX_SAFE_INTEGER)
                : t.balance,
            );
            editor = {
              id: "",
              label: "Credits · " + t.balance + " available",
              value: Number(s.credits),
              max,
            };
            ui.invalidate();
          },
        );
      else
        drawText(ui, s.credits + " cr", at + width / 2, cy + (short ? 9 : 14), {
          align: "center",
          size: 18,
          color: palette.gold,
        });
    }
    if (editor) {
      const e = editor;
      const lines = clampLines(ui, e.label, w, 2, 18).lines;
      lines.forEach((line, i) =>
        drawText(ui, line, x, y + 8 + i * 23, { size: 18, width: w }),
      );
      const field = { x, y: y + 62, w };
      const props = {
        label: e.label,
        layout: "bare" as const,
        value: e.value,
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
        clearable: true,
        error:
          e.value !== null && e.value > e.max
            ? e.id
              ? "Only " + e.max + " in this stack"
              : "Not enough credits"
            : undefined,
        stepper: true,
        step: 1,
        change: (v: number | null) => {
          e.value = v;
          ui.invalidate();
        },
      };
      if (e.id) drawNumberField(ui, "trade-quantity", field, props);
      else drawCreditsField(ui, "trade-money", field, props);
      const remove = e.id && t.mine.items.some((i) => i.itemId === e.id);
      if (remove)
        button(
          "remove",
          "Remove from offer",
          { x, y: y + 138, w, h: 44 },
          () => {
            command(t, "item", e.id);
            editor = undefined;
          },
        );
      footer(
        "Set offer",
        () => {
          command(t, e.id ? "item" : "credits", e.id, e.value ?? 0);
          editor = undefined;
        },
        e.value === null || e.value > e.max,
        "Back",
      );
      return;
    }
    side(t.mine, x, y, true);
    side(t.theirs, tall ? x : x + half + 12, tall ? y + sideH + 8 : y, false);
    const by = y + (tall ? 2 * sideH + 8 : sideH) + 8;
    const available = bottom - by - 34;
    const rowSize = Math.max(38, Math.min(phone ? 50 : 58, available - 25));
    const columns = Math.max(1, Math.floor((w - 100) / (rowSize + 4)));
    const rows = Math.max(1, Math.floor((available - 21) / (rowSize + 4)));
    const room = rows * columns;
    const count = Math.max(1, Math.ceil(bagItems.length / room));
    page = Math.min(page, count - 1);
    const bagTop = by + (available > rowSize + 20 ? 23 : 0);
    if (bagTop > by)
      drawText(ui, "YOUR BAG  ·  Choose an item to offer", x, by, {
        size: 14,
        color: palette.muted,
        width: w,
      });
    const turn = (direction: number) => {
      page += direction;
      ui.invalidate();
    };
    if (count > 1) {
      button(
        "previous",
        "‹",
        { x, y: bagTop, w: 42, h: rowSize },
        () => turn(-1),
        false,
        page === 0,
      );
      button(
        "next",
        "›",
        { x: x + w - 42, y: bagTop, w: 42, h: rowSize },
        () => turn(1),
        false,
        page === count - 1,
      );
    }
    bagItems.slice(page * room, (page + 1) * room).forEach((item, i) =>
      slot(
        "trade-bag-" + item.id,
        {
          x: x + (count > 1 ? 48 : 0) + (i % columns) * (rowSize + 4),
          y: bagTop + Math.floor(i / columns) * (rowSize + 4),
          w: rowSize,
          h: rowSize,
        },
        item,
        false,
        true,
      ),
    );
    if (!bagItems.length)
      drawText(ui, "No loose items", x, bagTop + 8, {
        size: 14,
        color: palette.muted,
      });
    const left = clock(t.unlock);
    if (left) ui.wake(200);
    drawText(ui, error || tradeSentence(t, t.change), x, bottom - 24, {
      size: 14,
      width: w,
      color: error ? palette.red : left ? palette.gold : palette.muted,
    });
    footer(
      t.mine.accepted ? "Accepted" : left ? "Wait " + left + " s" : "Accept",
      () => command(t, "accept"),
      !canAccept(t),
    );
  }
  return {
    paint,
    leave,
    draw(t: PlayerTrade, bag: InventoryState, pending: boolean, error: string) {
      const small = !!t.message || !!t.expires;
      const key = t.id + (small ? "-request" : "-terms");
      // Both layouts reuse the confirm button. A release after the review
      // delay must never accept an offer that changed during the press.
      if (key !== session || revision !== t.revision) {
        ui.resetButtonPress("trade-confirm");
        revision = t.revision;
      }
      if (key !== session) {
        session = key;
        page = 0;
        editor = undefined;
        manager = createWindowManager(ui);
      }
      if (ui.phone && small)
        return ui.phone.tradeCard(ui, t, pending, send, () => leave(t), clock);
      if (ui.phone)
        return ui.phone.tradePage(
          ui,
          t,
          bag,
          pending,
          error,
          send,
          () => leave(t),
          clock,
        );
      const w = Math.min(t.message ? 580 : small ? 450 : 796, ui.width - 20),
        h = Math.min(small ? 280 : 438, ui.height - 32);
      const rect = { x: (ui.width - w) / 2, y: (ui.height - h) / 2, w, h };
      if (!manager.isOpen("trade")) manager.open("trade", rect);
      tip = undefined;
      manager.draw([
        {
          id: "trade",
          title: t.message
            ? "Trade"
            : t.expires
              ? "Trade request"
              : "Trade with " + nameText(t.theirs.name),
          rect,
          resizable: false,
          minimizable: false,
          maximizable: false,
          onClose: () => leave(t),
          draw: ({ viewport, content }) => {
            const minimum = small
              ? 210
              : editor
                ? 235
                : content.w < 500
                  ? 460
                  : 270;
            const height = Math.max(viewport.h, minimum);
            paint({ ...content, h: height }, t, bag, pending, error);
            return height;
          },
        },
      ]);
      showTip();
    },
  };
}

export const tradePage: KitPage = {
  id: "player-trade",
  title: "Trade between players",
  create(ui) {
    const side = { accepted: false, items: [], credits: 0n, name: "Player" };
    const trade: PlayerTrade = {
      id: "sample",
      incoming: false,
      mine: { ...side },
      theirs: { ...side, credits: 30n },
      revision: 1n,
      change: "Choose items or credits to offer.",
      message: "",
      balance: 100n,
      unlock: 0n,
      expires: 0n,
    };
    const item = {
      id: "sample",
      definitionId: "medkit",
      quantity: 3,
      grade: 1,
      containerId: "bag",
      equipmentSlot: "" as const,
      x: 0,
      y: 0,
      rotated: false,
    };
    const sample = createPlayerTrade(ui, ({ action, amount }) => {
      if (action === "credits" || action === "item") {
        trade.revision++;
        ui.resetButtonPress("trade-confirm");
      }
      if (action === "credits") trade.mine.credits = amount;
      if (action === "item")
        trade.mine.items = amount
          ? [{ ...item, itemId: item.id, quantity: Number(amount) }]
          : [];
      trade.mine.accepted = action === "accept";
      ui.invalidate();
    });
    return ({ area }) => {
      sample.paint(
        { ...area, h: 390 },
        trade,
        {
          items: [item],
          containers: [
            {
              id: "bag",
              kind: "grid",
              name: "Bag",
              width: 4,
              height: 4,
              parentItemId: "",
              carried: true,
              maxMassKg: 12,
              capacityLitres: 0,
              amountLitres: 0,
              liquidType: "",
              placementId: "",
            },
          ],
          revision: "1",
          hotbar: [],
          carriedMassKg: 1,
          carryLimitKg: 12,
        },
        false,
        "",
      );
      return 390;
    };
  },
};
