import { actionHint } from "./input/actions";
import { drawSlot, slotGrid, type SlotFeedback } from "./slot-grid";
import { abilityOnKey, abilityPlace, drawAbilitySlot } from "./ability-bar";
import { barWidth, drawBar, type BarPlace } from "./bar";
import type { AbilityState } from "./skills-window";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import type { Rect } from "./layout";
import { ITEM_RARITY_PALETTES, itemRarity } from "./item-frame";
import { drawStackBadge } from "./inventory-controls";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { uiTheme } from "@sidereal/ui/theme";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { drawInputHint } from "./kit/display/input-hint";
import { drawText } from "./kit/display/text";
import type { RingTimer } from "./kit/display/ring-timer";
import { SHIP_RING, showsYou, YOU_WIDTH, youRect } from "./you";

const { colors } = uiTheme;

export const HELM_STATUS = { w: 244, h: 111 } as const;
const STATUS_EDGE = 16,
  STATUS_WIDTH = 320,
  STATUS_GAP = 12,
  /** Narrowest action bar kept beside the status panel (47 px slots). */
  MIN_BESIDE_BAR = 560;
/** What the plate or the ring at the left takes of the width. */
const statusEnd = (width: number, height: number) =>
  showsYou(width, height)
    ? YOU_WIDTH
    : STATUS_EDGE + statusWidth(width, height);
// On short landscape screens, keep a second column for context prompts.
const statusWidth = (width: number, height: number) =>
  Math.min(
    width >= 1150 ? STATUS_WIDTH : 284,
    width - 2 * STATUS_EDGE,
    height < 450
      ? Math.max(228, width - 2 * STATUS_EDGE - STATUS_GAP - 200)
      : STATUS_WIDTH,
  );
/** A wide screen and a tablet show what the hands hold as rings (`bar.ts`). */
export const showsRings = (ui: CanvasUI) =>
  !ui.phone &&
  (showsYou(ui.width, ui.height) ||
    (ui.pointerType === "touch" && ui.width >= 600 && ui.height >= 800));
/** Under the thumbs of a tablet the bar begins right of the player and their ship. Held upright it has
 * the whole width, and the two stand in a row over it. */
const TABLET_BAR = YOU_WIDTH + SHIP_RING.w + 22,
  TABLET_WIDE = 900;
export const tabletLift = (width: number) => (width < TABLET_WIDE ? 116 : 0);
const tabletBar = (width: number, height: number, full: number, h: number) => {
  const x = Math.max(width < TABLET_WIDE ? 12 : TABLET_BAR, (width - full) / 2),
    w = Math.min(full, width - 12 - x);
  return { x, y: height - 10 - h, w, h };
};
/** Room for all that the rings can hold, so that nothing beside them moves when one comes or goes. */
export function ringBarRect(
  width: number,
  height: number,
  abilities?: readonly AbilityState[],
  tablet = false,
): Rect {
  const w = barWidth(
    7 + [0, 1, 2].filter((i) => abilityOnKey(abilities, "foot", i)).length,
  );
  if (tablet) return tabletBar(width, height, w, 87);
  // In a small window it begins right of what a suit has left, and is smaller before it runs over.
  const x = Math.max((width - w) / 2, YOU_WIDTH + 134);
  return { x, y: height - 97, w: Math.min(w, width - 16 - x), h: 87 };
}
/** The action bar is centred; when the centred bar would run into the
 * bottom-left player status it starts after it (narrowing to fit), and only
 * narrow screens keep it centred with the status stacked above. */
export function actionBarRect(width: number, height: number): Rect {
  const full = Math.min(710, width - 24),
    centred = (width - full) / 2,
    reserve = statusEnd(width, height) + STATUS_GAP,
    beside = Math.min(710, width - reserve - 12);
  if (centred >= reserve || beside < MIN_BESIDE_BAR)
    return { x: centred, y: height - 97, w: full, h: 87 };
  return { x: reserve, y: height - 97, w: beside, h: 87 };
}
/** Room for the eleven keys of a ship with ping and lamps, and for the words above them. */
const HELM_BAR_WIDTH = 460;
/** The smaller helm row never shifts off the centreline. */
export function helmBarRect(
  width: number,
  height: number,
  touch = false,
): Rect {
  const minSide = 228 + STATUS_EDGE + STATUS_GAP;
  const idealSide =
    Math.min(HELM_STATUS.w, statusWidth(width, height)) +
    STATUS_EDGE +
    STATUS_GAP;
  const w =
    width < 2 * minSide + 400
      ? Math.min(width - 24, HELM_BAR_WIDTH)
      : Math.min(HELM_BAR_WIDTH, Math.max(400, width - 2 * idealSide));
  // A finger needs more than the pointer.
  const h = touch ? 72 : 62;
  return { x: (width - w) / 2, y: height - 10 - h, w, h };
}
/** The same as rings, with the line over them. It grows with the screen, clear of the ship beside it. */
export function helmRingRect(
  width: number,
  height: number,
  tablet = false,
): Rect {
  if (tablet)
    return tabletBar(
      width,
      height,
      Math.min(680, Math.max(540, width - 820)),
      117,
    );
  const w = Math.min(680, Math.max(HELM_BAR_WIDTH, width - 820));
  return { x: (width - w) / 2, y: height - 127, w, h: 117 };
}
export const PLAYER_STATUS_HEIGHT = 232;
/** Player status (name, vitals) sits bottom-left beside the action bar, sharing
 * its bottom edge; on narrow screens it stacks above the bar instead. */
export function playerStatusRect(
  width: number,
  height: number,
  helm = false,
  tablet = false,
): Rect {
  if (tablet) {
    const you = youRect(height, tabletLift(width));
    return helm ? { x: YOU_WIDTH + 10, y: you.y, ...SHIP_RING } : you;
  }
  const bar = helm ? helmBarRect(width, height) : actionBarRect(width, height);
  if (showsYou(width, height)) {
    if (!helm) return youRect(height);
    // The ship stands beside the player, or over them where the keys leave no room.
    const at = YOU_WIDTH + 10,
      room = at + SHIP_RING.w + 8 <= bar.x,
      you = youRect(height);
    return {
      x: room ? at : you.x,
      y: room ? you.y : you.y - 8 - SHIP_RING.h,
      ...SHIP_RING,
    };
  }
  const beside = bar.x - STATUS_EDGE - STATUS_GAP;
  const full = Math.min(
    helm ? HELM_STATUS.w : STATUS_WIDTH,
    statusWidth(width, height),
  );
  const stacked = beside < (helm ? 228 : full);
  const w = stacked ? full : Math.min(full, beside);
  const bottom = stacked ? bar.y - STATUS_GAP : bar.y + bar.h;
  // Leave room above stacked readings for either the helm navigation panel
  // or the crew interaction, airlock and combat prompts on portrait screens.
  const portrait = width < w + STATUS_EDGE + STATUS_GAP + 200;
  const top = helm ? (portrait ? 338 : 100) : portrait ? 270 : 70;
  const h = Math.min(
    helm ? HELM_STATUS.h : PLAYER_STATUS_HEIGHT,
    Math.max(helm ? 86 : 120, bottom - top),
  );
  return { x: STATUS_EDGE, y: bottom - h, w, h };
}
/** Keep context actions beside the lower instruments if possible. A full
 * control bar can force the instruments to stack at compact widths. */
export function contextHudRects(
  width: number,
  height: number,
  combat: boolean,
  helm = false,
) {
  const status = playerStatusRect(width, height, helm);
  const bar = helm ? helmBarRect(width, height) : actionBarRect(width, height);
  const available = status.x + status.w + STATUS_GAP;
  const stacked = width < available + 200 + STATUS_EDGE;
  const weapon = {
    x: stacked
      ? Math.max(STATUS_EDGE, (width - 300) / 2)
      : Math.max(available, (width - 300) / 2),
    y: stacked ? status.y - 72 : height - 170,
    w: Math.min(300, width - (stacked ? STATUS_EDGE : available) - STATUS_EDGE),
    h: 64,
  };
  const interaction = {
    x: Math.max(STATUS_EDGE, width - 200),
    y:
      width < available + 200
        ? status.y - 47
        : width - 200 < bar.x + bar.w + 8
          ? height - 146
          : height - 63,
    w: Math.min(184, width - 2 * STATUS_EDGE),
    h: 39,
  };
  if (
    combat &&
    weapon.x + weapon.w + 8 > interaction.x &&
    interaction.y + interaction.h + 8 > weapon.y &&
    interaction.y < weapon.y + weapon.h + 8
  )
    interaction.y = weapon.y - interaction.h - 8;
  const airlock = { ...interaction, y: interaction.y - 47, h: 43 };
  return { interaction, weapon, airlock };
}
/** A panel at the right edge over the prompt of the keys, clear of the bar with the quick slots. */
export function sidePanelRect(
  screenWidth: number,
  {
    interaction,
    bar,
    between,
  }: { interaction: Rect; bar: Rect; between?: Pick<Rect, "x" | "w"> },
  top: number,
  { w, h }: Pick<Rect, "w" | "h">,
): Rect {
  const x = between
      ? between.x + (between.w - w) / 2
      : screenWidth - STATUS_EDGE - w,
    bottom = Math.min(
      interaction.y - 10,
      x < bar.x + bar.w + 8 ? bar.y - 8 : Infinity,
    );
  return { x, y: Math.max(top, bottom - h), w, h };
}
function drawActionWell(
  ui: CanvasUI,
  box: Rect,
  id: string,
  {
    disabled,
    occupied,
    selected,
    binding = false,
    feedback,
    rarity = "common",
  }: {
    disabled: boolean;
    occupied: boolean;
    selected: boolean;
    binding?: boolean;
    feedback?: SlotFeedback;
    rarity?: ReturnType<typeof itemRarity>;
  },
) {
  const focus = ui.focus === id,
    hover = ui.hover === id;
  drawSlot(ui, box, {
    rarity,
    disabled,
    selected,
    hovered: hover,
    focused: focus,
    active: !disabled && binding,
    feedback,
    empty: !occupied,
    well: !occupied && !focus && !hover && !feedback,
  });
}

type Entry =
  | {
      id: string;
      definition: InventoryDefinition;
      equipped: boolean;
      quantity?: number;
      supply?: boolean;
      timer?: RingTimer;
    }
  | undefined;
/** Eight action positions and two distinct quick-item positions. Only assigned
 * server slots invoke action intents; future slots stay explicitly disabled. Returns what it takes. */
export function drawActionBar(
  ui: CanvasUI,
  r: Rect,
  options: {
    entries: Entry[];
    quick: Entry[];
    pending: boolean;
    assign: boolean;
    quickAllowed?: boolean;
    /** What is held fits into the first five places. */
    actionAllowed?: boolean;
    binding?: boolean;
    icon: (ui: CanvasUI, d: InventoryDefinition, r: Rect) => void;
    activate: (index: number) => void;
    clear: (index: number) => void;
    activateQuick: (index: number) => void;
    abilities?: readonly AbilityState[];
    useAbility?: (id: string) => void;
    /** What is left in the thing in the hands, while it is up. */
    held?: {
      readonly part: number;
      readonly low: boolean;
      readonly timer?: RingTimer;
    };
    /** Below 1 the bar rests. */
    strength?: number;
  },
): Rect | undefined {
  const refused = !!options.binding && options.actionAllowed === false;
  /** One place, whatever it looks like. */
  const placeOf = (entry: Entry, index: number, isQuick: boolean) => {
    const key = isQuick ? (index ? "0" : "9") : String(index + 1),
      disabled = options.pending || (!isQuick && index >= 5),
      closed = isQuick ? options.quickAllowed === false : refused,
      feedback: SlotFeedback | undefined = !options.binding
        ? undefined
        : disabled || (closed && !isQuick)
          ? "disabled"
          : closed
            ? "reject"
            : "accept",
      label = isQuick
        ? `${key}: ${entry?.definition.name ?? "empty quick slot"}; ${options.binding ? "bind selected item" : entry?.supply ? "review supply" : entry ? "inspect item" : "open inventory"}`
        : `${key}: ${entry?.definition.name ?? (index >= 5 ? "place for an ability from the Skills window" : "empty; choose an item in the inventory")}${options.assign && index < 5 ? "; assign selected item" : ""}`,
      rarity = entry ? itemRarity(entry.definition.id, entry.id) : "common";
    return {
      ...{ id: (isQuick ? "quick-slot-" : "tool-") + index, disabled, closed },
      ...{ feedback, rarity, hint: actionHint(key, "foot") },
      label: label + (entry ? " · " + ITEM_RARITY_PALETTES[rarity].label : ""),
      action: () =>
        isQuick ? options.activateQuick(index) : options.activate(index),
    };
  };
  const clearButton = (index: number, at: Rect) =>
    ui.button("clear-tool-" + index, "×", at, () => options.clear(index), {
      disabled: options.pending,
    });
  if (showsRings(ui)) {
    const places: BarPlace[] = [];
    const add = (entry: Entry, index: number, isQuick: boolean) => {
      const ability =
        !isQuick && index >= 5
          ? abilityOnKey(options.abilities, "foot", index - 5)
          : undefined;
      if (ability)
        places.push(
          abilityPlace(ui, "foot", index - 5, ability, options.useAbility),
        );
      // An empty place is there only for whoever arranges the bar.
      else if (entry || (options.assign && (isQuick || index < 5))) {
        const { closed: _, rarity, ...place } = placeOf(entry, index, isQuick);
        places.push({
          ...place,
          ...{ empty: !entry, icon: entry ? undefined : "add" },
          picture: entry && ((box) => options.icon(ui, entry.definition, box)),
          on: !!entry?.equipped && !options.assign,
          part: entry?.equipped ? options.held?.part : undefined,
          low: options.held?.low,
          timer:
            entry?.timer ?? (entry?.equipped ? options.held?.timer : undefined),
          count: isQuick ? entry?.quantity : undefined,
          tint:
            rarity === "common" ? undefined : ITEM_RARITY_PALETTES[rarity].edge,
          apart: isQuick && places.every((p) => !p.id.startsWith("quick")),
        });
      }
    };
    options.entries.forEach((entry, i) => add(entry, i, false));
    options.quick.forEach((entry, i) => add(entry, i, true));
    const taken = drawBar(ui, r, places, options.strength);
    if (options.assign)
      options.entries.slice(0, 5).forEach((entry, i) => {
        const at = entry && ui.hits.find((h) => h.id === "tool-" + i)?.rect;
        if (at)
          clearButton(i, { x: at.x + at.w - 13, y: at.y - 3, w: 18, h: 18 });
      });
    return taken;
  }
  // Keep all ten key targets at full height. On narrow screens the number
  // gets its own row above the item instead of landing on top of the icon.
  const narrow = r.w < 515,
    gap = narrow ? 2 : 5,
    pad = narrow ? 5 : 9;
  const split = narrow ? 6 : 10;
  const size = (r.w - 4 * pad - 8 * gap - split) / 10;
  const mainW = 8 * size + 7 * gap + 2 * pad;
  const main = { ...r, w: mainW },
    quick = { ...r, x: r.x + mainW + split, w: r.w - mainW - split };
  drawPlate(ui, main);
  drawPlate(ui, quick);
  const caption = { size: 13, color: palette.blue, tracking: 0.8 };
  drawText(ui, "ACTIONS", main.x + 11, main.y + 6, caption);
  drawText(
    ui,
    quick.w < 105 ? "QUICK" : "QUICK SLOTS",
    quick.x + 10,
    quick.y + 6,
    {
      ...caption,
      width: quick.w - 14,
    },
  );
  if (options.assign && !refused && main.w >= 210)
    drawText(
      ui,
      options.binding ? "Choose a slot" : "Drag to assign",
      main.x + main.w - 11,
      main.y + 6,
      { size: 13, color: palette.muted, align: "right", width: main.w - 90 },
    );
  function cell(entry: Entry, box: Rect, index: number, isQuick = false) {
    const ability =
      !isQuick && index >= 5
        ? abilityOnKey(options.abilities, "foot", index - 5)
        : undefined;
    if (ability) {
      drawAbilitySlot(
        ui,
        box,
        "foot",
        index - 5,
        ability,
        options.useAbility,
        narrow,
      );
      return;
    }
    const { closed, hint, label, action, ...place } = placeOf(
        entry,
        index,
        isQuick,
      ),
      { id, disabled } = place;
    drawActionWell(ui, box, id, {
      ...place,
      occupied: !!entry,
      selected: !!entry?.equipped,
      binding: !!options.binding && !closed,
    });
    const cx = box.x + box.w / 2;
    // Without a key above it the picture has the whole place.
    const keyed = ui.pointerType !== "touch",
      cy = box.y + box.h / 2 + (keyed ? (narrow ? 8 : 4) : 0);
    const side = Math.max(
      1,
      Math.min(box.w - 5, box.h - (narrow && keyed ? 22 : 10)),
    );
    if (entry) {
      options.icon(ui, entry.definition, {
        x: cx - side / 2,
        y: cy - side / 2,
        w: side,
        h: side,
      });
    } else if (!isQuick) {
      // The first five take an item; the others wait for an ability.
      const open = index < 5,
        mark = Math.min(side, 18);
      drawIcon(
        ui,
        { x: cx - mark / 2, y: cy - mark / 2, w: mark, h: mark },
        open ? "add" : "lock",
        {
          color:
            open && options.binding && !closed ? palette.blue : colors.border,
        },
      );
    }
    drawInputHint(ui, narrow ? cx - 8 : box.x + 4, box.y + 3, hint, {
      size: 16,
      disabled,
    });
    if (isQuick && (entry?.quantity ?? 0) > 1 && size >= 32)
      drawStackBadge(ui, box, entry?.quantity);
    else if (entry?.equipped && !options.assign)
      ui.text("◆", box.x + box.w - 13, box.y + box.h - 15, 10, palette.blue);
    ui.hits.push({ id, label, rect: box, disabled, action });
    if (options.assign && entry && !isQuick && index < 5)
      clearButton(index, {
        ...{ x: box.x + box.w - 15, y: box.y + box.h - 16, w: 15, h: 15 },
      });
  }
  for (const quickRow of [false, true]) {
    const group = quickRow ? quick : main;
    const grid = slotGrid(
      { x: group.x + pad, y: group.y + 24 },
      {
        columns: quickRow ? 2 : 8,
        rows: 1,
        width: size,
        height: group.h - 30,
        gap,
      },
    );
    for (let i = 0; i < grid.columns; i++)
      cell(
        (quickRow ? options.quick : options.entries)[i],
        grid.at(i, 0),
        i,
        quickRow,
      );
  }
  return r;
}
