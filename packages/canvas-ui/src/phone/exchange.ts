import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { drawButton } from "../kit/display/button";
import { drawListRow } from "../kit/data/list-row";
import { drawPlate } from "../kit/display/hud";
import { clampLines, drawText, nameText, textWidth } from "../kit/display/text";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { frame, room } from "../kit/phone/frame";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import type { PlayerTrade, TradeIntent } from "../player-trade";
import { canAccept, tradeBag, tradeSentence } from "../player-trade";
import { drawInventoryIcon, type InventoryState } from "../inventory";

export function chatPage(
  ui: CanvasUI,
  bounds: Rect,
  close: () => void,
  tabs: {
    items: { id: string; label: string; count?: number }[];
    value: string;
    change: (id: string) => void;
  },
) {
  const nav = local(ui, "chat-channels", () => ({
    open: false,
    scroll: scrollState(),
  }));
  const toggle = () => {
    nav.open = !nav.open;
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  };
  const current = tabs.items.find((i) => i.id === tabs.value)!;
  const r = frame(
    ui,
    {
      id: "chat",
      title: nav.open ? "Channels" : "Chat",
      headerAction: nav.open
        ? undefined
        : {
            id: "chat-channels",
            label: current.label,
            trailingIcon: "chevron-down",
            onActivate: toggle,
          },
    },
    nav.open ? toggle : close,
    bounds,
  );
  if (!nav.open) return r;
  scrollView(ui, "channel-list", r, nav.scroll, (area) => {
    const columns = area.w >= 480 ? 3 : area.w >= 280 ? 2 : 1;
    const w = (area.w + 8) / columns - 8;
    tabs.items.forEach(({ id, label, count }, i) =>
      drawButton(
        ui,
        "chat-tabs-" + id,
        label + (count ? " · " + count : ""),
        {
          x: area.x + (i % columns) * (w + 8),
          y: area.y + Math.floor(i / columns) * 56,
          w,
          h: 48,
        },
        () => {
          toggle();
          tabs.change(id);
        },
        { selected: id === tabs.value },
      ),
    );
    return Math.ceil(tabs.items.length / columns) * 56 - 8;
  });
}

/** High enough for a thumb. */
const ROW = 58;
type Edit = { id: string; value: string; max: bigint; label: string };
const state = (ui: CanvasUI) =>
  local(ui, "trade-page", () => ({
    key: "",
    bag: false,
    edit: undefined as Edit | undefined,
    review: scrollState(),
    items: scrollState(),
  }));
export function backTrade(ui: CanvasUI) {
  const nav = state(ui);
  if (nav.edit) nav.edit = undefined;
  else if (nav.bag) nav.bag = false;
  else return false;
  ui.focus = "";
  ui.keyboard = false;
  ui.invalidate();
  return true;
}
/** How long the end of a trade stays on the screen. */
const TOLD = 8000;
/** Somebody asks, or it is over: a card under the readings. The game goes on
 * behind it, so nobody can take a player's screen by asking. */
export function tradeCard(
  ui: CanvasUI,
  t: PlayerTrade,
  pending: boolean,
  send: (intent: TradeIntent) => void,
  leave: () => void,
  clock: (until: bigint) => number,
) {
  if (t.message) {
    // It has been said long enough: the card goes by itself.
    const told = local(ui, "trade-told", () => ({ id: "", until: 0 })),
      now = performance.now();
    if (told.id !== t.id) Object.assign(told, { id: t.id, until: now + TOLD });
    else if (now >= told.until && !pending) {
      told.until = now + TOLD;
      leave();
    }
    ui.wake(Math.max(50, told.until - now));
  }
  const space = room(ui);
  const upright = space.h > space.w;
  const w = Math.min(space.w, 380),
    pad = 14;
  const words = t.message
    ? tradeSentence(t, t.message)
    : t.incoming
      ? nameText(t.theirs.name) + " wants to trade."
      : "Waiting for " + nameText(t.theirs.name) + " to reply.";
  const time = t.expires ? clock(t.expires) + " s" : "";
  const taken = time ? textWidth(ui, "00 s", 16) + 12 : 0;
  const { lines } = clampLines(ui, words, w - 2 * pad - taken, 4, 17);
  const card = {
    x: space.x + (space.w - w) / 2,
    y: space.y + (upright ? 114 : 58),
    w,
    h: pad + lines.length * 21 + 10 + 48 + pad,
  };
  drawPlate(ui, card, { opacity: 0.96 });
  lines.forEach((line, i) =>
    drawText(ui, line, card.x + pad, card.y + pad + i * 21, { size: 17 }),
  );
  if (time) {
    drawText(ui, time, card.x + w - pad, card.y + pad, {
      size: 16,
      align: "right",
      color: palette.gold,
    });
    ui.wake(250);
  }
  const y = card.y + card.h - pad - 48,
    half = (w - 2 * pad - 8) / 2;
  const button = (
    id: string,
    label: string,
    right: boolean,
    run: () => void,
    whole = false,
  ) =>
    drawButton(
      ui,
      "trade-" + id,
      label,
      {
        ...{ x: card.x + pad + (right ? half + 8 : 0), y, h: 48 },
        w: whole ? w - 2 * pad : half,
      },
      run,
      {
        disabled: pending,
        variant: right ? "primary" : "secondary",
        fontSize: 16,
      },
    );
  if (t.expires && t.incoming) {
    button("cancel", "Decline", false, leave);
    button("confirm", "Trade", true, () =>
      send({
        ...{ id: t.id, revision: t.revision, action: "join" as const },
        ...{ itemId: "", amount: 0n },
      }),
    );
  } else button("finish", t.message ? "Done" : "Cancel", false, leave, true);
}
export function tradePage(
  ui: CanvasUI,
  t: PlayerTrade,
  inventory: InventoryState,
  pending: boolean,
  error: string,
  send: (intent: TradeIntent) => void,
  leave: () => void,
  clock: (until: bigint) => number,
) {
  const nav = state(ui);
  if (nav.key !== t.id) {
    nav.key = t.id;
    nav.bag = false;
    nav.edit = undefined;
    nav.review.offset = nav.items.offset = 0;
  }
  const command = (action: TradeIntent["action"], itemId = "", amount = 0n) => {
    if (pending) return;
    send({ action, itemId, amount, id: t.id, revision: t.revision });
  };
  const button = (
    id: string,
    label: string,
    box: Rect,
    run: () => void,
    disabled = false,
    primary = false,
  ) =>
    drawButton(ui, "trade-" + id, label, box, run, {
      disabled: disabled || pending,
      variant: primary ? "primary" : "secondary",
      fontSize: 16,
    });
  const edit = nav.edit;
  const vv = globalThis.visualViewport;
  const bounds =
    edit && vv
      ? {
          x: 0,
          y: vv.offsetTop / ui.scale,
          w: ui.width,
          h: vv.height / ui.scale,
        }
      : undefined;
  const tiny = bounds && room(ui, bounds).h < 196;
  const title =
    edit?.label ??
    (nav.bag ? "Your bag" : "Trade with " + nameText(t.theirs.name));
  const r = frame(
    ui,
    { id: "trade", title, closeDisabled: pending },
    leave,
    bounds,
  );
  const { x, y, w, h } = r;
  const half = (w - 8) / 2;
  const bottom = y + h - 48;
  const row = (top: number, right = false) => ({
    x: x + (right ? half + 8 : 0),
    y: top,
    w: half,
    h: 48,
  });
  const bag = tradeBag(inventory);
  const change = (id: string) => {
    const item = bag.find((i) => i.id === id);
    if (id && !item) return;
    const max = item ? BigInt(item.quantity ?? 1) : t.balance;
    nav.edit = {
      id,
      max,
      value: String(
        item
          ? (t.mine.items.find((i) => i.itemId === id)?.quantity ?? max)
          : t.mine.credits,
      ),
      label: item
        ? nameText(itemDefinitionOf(item)?.name ?? "Stack")
        : "Credits",
    };
    ui.invalidate();
  };
  if (edit) {
    const value = BigInt(edit.value || "0");
    const invalid = !edit.value || value > edit.max;
    const submit = () => {
      if (invalid || pending) return;
      command(edit.id ? "item" : "credits", edit.id, value);
      nav.bag = false;
      backTrade(ui);
    };
    const top = tiny ? Math.min(y, bottom) : y + 30;
    const field = { x: x + 56, y: top, w: w - 112, h: 48 };
    const step = (n: bigint) => {
      edit.value = String(n);
      ui.invalidate();
    };
    ui.input(
      "trade-amount",
      edit.label,
      edit.value,
      field,
      (v) => {
        edit.value = v;
        ui.invalidate();
      },
      20,
      {
        keyboard: "numeric",
        accept: (v) => v.replace(/[^0-9]/g, ""),
        submit,
        invalid,
      },
    );
    button(
      "less",
      "−",
      { x, y: top, w: 48, h: 48 },
      () => step(value - 1n),
      !value,
    );
    button(
      "more",
      "+",
      { x: x + w - 48, y: top, w: 48, h: 48 },
      () => step(value + 1n),
      value >= edit.max,
    );
    if (tiny) return;
    drawText(ui, (invalid ? "Maximum " : "Available ") + edit.max, x, y, {
      size: 16,
      color: invalid ? palette.red : palette.gold,
      width: w,
    });
    if (top + 104 <= bottom - 8) {
      button("zero", "Clear", row(top + 56), () => step(0n));
      button("all", "All", row(top + 56, true), () => step(edit.max));
    }
    button("cancel", "Back", row(bottom), leave);
    button(
      "confirm",
      value ? "Set offer" : "Remove",
      row(bottom, true),
      submit,
      invalid,
      true,
    );
    return;
  }
  /** What is offered or could be, as one row: a press changes how many. */
  const line = (
    box: Pick<Rect, "x" | "y" | "w">,
    item: { definitionId: string; grade?: number; quantity?: number },
    id: string,
    canEdit: boolean,
  ) => {
    const d = itemDefinitionOf(item);
    drawListRow(
      ui,
      "trade-item-" + id,
      { ...box, h: ROW },
      {
        title: nameText(d?.name ?? "Item"),
        detail: "Grade " + (item.grade ?? 1),
        meta: "×" + (item.quantity ?? 1),
        icon: (_, r) => d && drawInventoryIcon(ui, d, r),
        disabled: canEdit && pending,
        ...(canEdit && { onPress: () => change(id) }),
      },
    );
  };
  if (nav.bag) {
    scrollView(ui, "trade-items", r, nav.items, (area) => {
      bag.forEach((item, i) =>
        line({ ...area, y: area.y + i * ROW }, item, item.id, true),
      );
      return bag.length * ROW;
    });
    return;
  }
  const wait = clock(t.unlock);
  if (wait) ui.wake(200);
  const wide = w >= 550;
  const short = h < 245;
  const body = { ...r, h: h - (short ? 80 : 140) };
  scrollView(ui, "trade-review", body, nav.review, (area) => {
    const width = wide ? (area.w - 16) / 2 : area.w;
    function side(
      s: PlayerTrade["mine"],
      left: number,
      top: number,
      mine: boolean,
    ) {
      drawText(
        ui,
        (mine ? "Your offer" : nameText(s.name)) +
          (s.accepted ? " · Accepted" : " · Editing"),
        left,
        top,
        { width, size: 17, color: s.accepted ? palette.green : palette.blue },
      );
      drawText(ui, s.credits + " cr", left, top + 24, {
        width,
        size: 17,
        color: palette.gold,
      });
      s.items.forEach((item, i) =>
        line(
          { x: left, y: top + 50 + i * ROW, w: width },
          item,
          item.itemId,
          mine,
        ),
      );
      return 62 + s.items.length * ROW;
    }
    const first = side(t.mine, area.x, area.y, true);
    const other = side(
      t.theirs,
      area.x + (wide ? width + 16 : 0),
      area.y + (wide ? 0 : first),
      false,
    );
    return wide ? Math.max(first, other) : first + other;
  });
  drawText(
    ui,
    error || tradeSentence(t, t.change),
    x,
    bottom - (short ? 26 : 83),
    {
      size: 15,
      color: error ? palette.red : palette.muted,
      width: w,
    },
  );
  const tool = (right: boolean) =>
    short
      ? { x: x + (right ? (w + 8) / 3 : 0), y: bottom, w: (w - 16) / 3, h: 48 }
      : row(bottom - 56, right);
  button(
    "bag",
    "Add item",
    tool(false),
    () => {
      nav.bag = true;
      ui.invalidate();
    },
    !bag.length,
  );
  button("credits", "Credits", tool(true), () => change(""));
  if (!short) button("cancel", "Cancel", row(bottom), leave);
  button(
    "confirm",
    t.mine.accepted ? "Accepted" : wait ? "Wait " + wait + " s" : "Accept",
    short ? { ...tool(false), x: x + (2 * (w + 8)) / 3 } : row(bottom, true),
    () => command("accept"),
    !canAccept(t),
    true,
  );
}
