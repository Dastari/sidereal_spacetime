/**
 * What is selected in space, small enough to fly with: its name and side, how far and how fast, what
 * is left of its shield and hull, and the few things that can be done with it now. It stands under
 * the strip of the ship and is as wide. Everything else is one press away, in the whole window.
 * What stands on it is decided from the state alone, so it can be tested without a canvas.
 */
import {
  dockingChip,
  dockingKey,
  leavesBerth,
  dockingWords,
  cargoButtons,
  primary,
  type DockingPanelActions,
} from "./docking-panel";
import { showsRings } from "./action-bar";
import { helmStripRect } from "./helm-strip";
import { drawMeterBar } from "./kit/charts/meters";
import { drawPlate, drawShade, onPicture } from "./kit/display/hud";
import { thumbButton } from "./kit/phone/thumb";
import { drawRingGauge } from "./kit/display/ring-gauge";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import {
  drawStripCell,
  stripCellWidth,
  type StripCell,
} from "./kit/display/strip";
import {
  actionLabel,
  actionSpoken,
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
  toneColor,
  type KitTone,
} from "./kit/display/text";
import { actionHint } from "./input/actions";
import type { Rect } from "./layout";
import type { ObjectDetailsState } from "./object-details";
import { hullTone } from "./target-reticle";
import type { TargetReading, TargetView } from "./target-window";
import { palette, type CanvasUI } from "./toolkit";

/** The part of a ship or a station under the guns now. */
export interface AimedTargetPart {
  readonly name: string;
  readonly percent: number;
}
export interface CardMeter {
  readonly label: string;
  /** Percent. Undefined: nobody aboard knows. */
  readonly percent?: number;
  /** Nothing is under the guns, which is not the same as not known. */
  readonly empty?: boolean;
  readonly kind: "shield" | "hull";
}
export interface CardAction {
  readonly id: string;
  readonly label: string;
  /** Full spoken words for screen readers when `label` is shortened under a heading. */
  readonly spoken?: string;
  readonly icon?: KitIcon;
  readonly key?: string;
  readonly note?: string;
  readonly run: () => void;
}
export interface TargetCardModel {
  readonly id: string;
  readonly name: string;
  readonly icon: KitIcon;
  /** Class and side in a few words. */
  readonly line: string;
  readonly chip?: { readonly text: string; readonly tone: KitTone };
  readonly meters: readonly CardMeter[];
  /** What to do next, or what went wrong. */
  readonly note?: string;
  readonly refused?: boolean;
  readonly pending?: boolean;
  readonly actions: readonly CardAction[];
}

const ICONS: readonly (readonly [RegExp, KitIcon])[] = [
  [/^(fly|stop-flight)$/, "autopilot"],
  [/^gate-/, "jump-gate"],
  [/^undock/, "undock"],
  [/^dock/, "dock"],
  [/^(mine|carve)/, "mining"],
  [/^drone/, "drone"],
  [/^station-guests$/, "users"],
];
const iconOf = (id: string) => ICONS.find(([is]) => is.test(id))?.[1];

/** What can be done now, the most useful first. What cannot be done stands in the whole window, with
 * the reason. */
export function cardActions(
  view: TargetView | undefined,
  choose: (rowId: string) => void,
  docking: DockingPanelActions,
  heading?: string,
): CardAction[] {
  if (!view) return [];
  const out: CardAction[] = [],
    berth = view.docking,
    add = (
      id: string,
      label: string,
      run: () => void,
      more: Partial<CardAction> = {},
    ) =>
      out.push({
        id,
        label: nameText(label),
        spoken: more.spoken ?? label,
        icon: iconOf(id),
        run,
        ...more,
      });
  if (berth) {
    const docked = leavesBerth(berth),
      key = dockingKey(berth);
    for (const { id, text } of berth.cargo ? cargoButtons(berth.cargo) : [])
      add(
        id,
        text,
        id === "dock-stop"
          ? docking.stopCargo
          : () => docking.moveCargo(id === "dock-load"),
        {
          icon:
            ({ "dock-unload": "upload", "dock-load": "download" } as const)[
              id
            ] ?? "cargo",
        },
      );
    if (
      berth.control &&
      (docked || (berth.phase === "assigned" && !berth.flies))
    )
      add(
        docked ? "dock-out" : "dock-self",
        docked ? "Undock for me" : "Dock for me",
        docked ? docking.undockByItself : () => docking.dockByItself(true),
        {
          icon: docked ? "undock" : "dock",
          key: key === "self" ? "E" : undefined,
          note: docked
            ? "The station flies your ship out, clear of the others."
            : "The station flies your ship into its berth.",
        },
      );
    const command = primary(berth);
    if (command && !command.gate)
      add(
        command.id,
        command.text,
        {
          "dock-leave": docking.leaveBerth,
          "dock-by-hand": () => docking.dockByItself(false),
          "dock-cancel": docking.cancelBerth,
        }[command.id] ?? (() => docking.requestBerth("")),
        {
          icon:
            command.id === "dock-leave"
              ? "undock"
              : command.id === "dock-cancel"
                ? "close"
                : command.id === "dock-by-hand"
                  ? "joystick"
                  : "dock",
          key: key === "ask" ? "E" : undefined,
          note:
            command.id === "dock-ask"
              ? "Any berth that fits. More lists them all."
              : undefined,
        },
      );
  }
  const rows = view.rows.filter(({ allowed }) => allowed);
  for (const row of [
    ...rows.filter(({ key }) => key === "E"),
    ...rows.filter(({ key }) => key !== "E"),
  ])
    add(row.id, actionLabel(row, heading), () => choose(row.id), {
      key: row.key,
      spoken: actionSpoken(row),
    });
  return out;
}

const METER = { Shields: "shield", Hull: "hull" } as const;
export function targetCard(
  state: ObjectDetailsState,
  view: TargetView | undefined,
  actions: readonly CardAction[],
  /** The guns can pick a part of it. */
  aim?: { readonly part?: AimedTargetPart },
): TargetCardModel {
  const meters: CardMeter[] = [];
  for (const { label, meter, unknown } of state.stats) {
    const kind = METER[label as keyof typeof METER];
    if (kind && (meter !== undefined || unknown))
      meters.push({
        kind,
        label: kind === "shield" ? "Shield" : "Hull",
        percent: unknown ? undefined : Math.round(meter! * 100),
      });
  }
  const blind = meters.some(({ percent }) => percent === undefined);
  // It keeps its place while the pointer looks for a part, so nothing jumps.
  if (aim && (meters.length || aim.part))
    meters.push({
      kind: "hull",
      label: aim.part?.name ?? "Aimed part",
      percent: aim.part?.percent,
      empty: !aim.part,
    });
  const berth = view?.docking,
    error = view?.error || berth?.error;
  return {
    id: state.placementId,
    name: state.name,
    icon: state.brief?.icon ?? "scan",
    line: state.brief?.line ?? state.category,
    chip: (berth && dockingChip(berth)) ?? view?.chip,
    meters,
    note:
      error ||
      (berth ? dockingWords(berth) : view?.note) ||
      (blind ? state.summary : undefined) ||
      undefined,
    refused: !!error,
    pending: berth?.pending,
    actions,
  };
}

const PAD = 12,
  HEAD = 54,
  METERS = 27,
  LINE = 18;
export const CARD_MORE = "target-more",
  CARD_CLOSE = "object-details-close";
/** On a phone: one plate over the thumbs. Its left side opens all orders, its right side is the first
 * of them. */
export function drawPhoneTarget(
  ui: CanvasUI,
  r: Rect,
  model: TargetCardModel,
  readings: readonly TargetReading[],
  /** `below`: the orders open under it. */
  open: {
    readonly on: boolean;
    readonly below?: boolean;
    /** There are no orders: its left side lets it go. */
    readonly close?: boolean;
    readonly toggle: () => void;
  },
) {
  const { chip, note, refused } = model,
    first = open.on || model.pending ? undefined : model.actions[0],
    color = chip ? toneColor(chip.tone) : palette.blue,
    act = first
      ? Math.min(r.w * 0.42, Math.max(76, textWidth(ui, first.label, 14) + 12))
      : 0,
    side = Math.min(r.h, 58),
    at = { x: r.x, y: r.y + (r.h - side) / 2, w: side, h: side },
    x = r.x + side + 8,
    end = r.x + r.w - act - (act ? 10 : 0),
    w = end - x;
  drawShade(ui, { ...r, w: r.w - act }, 0.6);
  drawTargetRing(ui, at, model, color, 20);
  // The name first: the colour of the sign says what the word would.
  const word =
      chip && textWidth(ui, chip.text, 14) <= w * 0.42 ? chip.text : "",
    said = word ? textWidth(ui, word, 14) + 8 : 0,
    name = Math.min(textWidth(ui, nameText(model.name), 17), w - 24 - said);
  drawText(ui, model.name, x, r.y + 7, {
    ...{ name: true, size: 17, width: name + 1, least: 13 },
  });
  if (word) drawText(ui, word, x + name + 8, r.y + 10, { size: 14, color });
  drawIcon(
    ui,
    { x: x + name + said + 8, y: r.y + 10, w: 14, h: 14 },
    open.close
      ? "close"
      : !open.on === !!open.below
        ? "chevron-down"
        : "chevron-up",
    { color: palette.muted },
  );
  const parts: { text: string; size: number; color: string; icon?: KitIcon }[] =
    [
      ...readings
        .slice(0, 2)
        .filter(({ value }) => value !== "—")
        .map(({ value }, i) => ({
          ...{ text: value, size: i ? 14 : 17 },
          color: i ? palette.muted : palette.text,
        })),
      ...model.meters
        .filter(({ percent }) => percent !== undefined)
        .map((meter) => ({
          ...{ text: meter.percent + "%", icon: meter.kind },
          ...{ size: 14, color: hue(meter) },
        })),
    ];
  // How whole it is goes before how fast it flies.
  const long = (part: (typeof parts)[number]) =>
    textWidth(ui, part.text, part.size) + (part.icon ? 18 : 0) + 11;
  if (
    parts.reduce((sum, part) => sum + long(part), 0) > w + 11 &&
    parts.length > 2 &&
    !parts[1]!.icon
  )
    parts.splice(1, 1);
  let from = x;
  for (const part of parts) {
    if (from + long(part) > end + 12) break;
    if (part.icon) {
      drawIcon(ui, { x: from, y: r.y + 34, w: 14, h: 14 }, part.icon, part);
      from += 18;
    }
    from +=
      drawText(ui, part.text, from, r.y + (part.size > 14 ? 31 : 33), part) +
      11;
  }
  if (!model.meters.some(({ percent }) => percent !== undefined)) {
    // Whole words or none. While the orders are open the advice stands over them.
    const words = [
      open.on ? undefined : note,
      refused ? "Not possible now" : model.line,
    ].find((text) => text && textWidth(ui, text, 14) <= end - from);
    if (words)
      drawText(ui, words, from, r.y + 33, {
        ...{ size: 14, color: refused ? palette.red : palette.muted },
      });
  }
  ui.hits.push({
    id: "phone-strip",
    rect: { ...r, w: r.w - act },
    label: open.close
      ? `Let go of ${nameText(model.name)}`
      : `${nameText(model.name)}. ${open.on ? "Close the orders" : "All orders"}`,
    action: open.toggle,
  });
  if (first)
    thumbButton(
      ui,
      "phone-first",
      first.label,
      first.icon ?? "chevron-right",
      { x: r.x + r.w - act, y: r.y, w: act, h: r.h },
      first.run,
    );
}
/** Its hull as the ring, its shield as the one around it, in the middle what it is. */
function drawTargetRing(
  ui: CanvasUI,
  at: Rect,
  { meters, icon }: TargetCardModel,
  color: string,
  size: number,
) {
  const hull = meters.find(({ label }) => label === "Hull"),
    shield = meters.find(({ label }) => label === "Shield"),
    ring = drawRingGauge(ui, at, {
      part: hull?.percent === undefined ? undefined : hull.percent / 100,
      color: hull ? hue(hull) : color,
      plain: !hull,
      faces: shield && [
        {
          part: shield.percent === undefined ? undefined : shield.percent / 100,
        },
      ],
    });
  drawIcon(
    ui,
    { x: ring.x - size / 2, y: ring.y - size / 2, w: size, h: size },
    icon,
    { color },
  );
}
/** Without a panel: the ring at the left, the words beside it, the orders under both. */
const RING = 78,
  BESIDE = RING + 10;
const aimedAt = (model: TargetCardModel) =>
  model.meters.find(({ label }) => label !== "Shield" && label !== "Hull");
/** The name, the numbers, and how whole it is. */
const openHead = (model: TargetCardModel) => 66 + (aimedAt(model) ? 20 : 0);
const actionRow = (touch: boolean) => (touch ? 46 : 34);
/** At the place of the ship's own strip, `y` below it. Its height follows what there is to say. */
export function targetCardRect(
  ui: CanvasUI,
  model: TargetCardModel,
  y: number,
): Rect {
  const touch = ui.pointerType === "touch",
    { x, w } = helmStripRect(ui.width, touch),
    lines = noteLines(ui, model, w).length;
  if (showsRings(ui)) {
    const beside = noteLines(ui, model, w - BESIDE + PAD * 2).length;
    return {
      ...{ x, y, w },
      h: Math.max(
        RING,
        openHead(model) + (beside ? beside * LINE + 4 : 0) + actionRow(touch),
      ),
    };
  }
  return {
    ...{ x, y, w },
    h:
      HEAD +
      (touch ? 8 : 0) +
      (model.meters.length ? METERS : 0) +
      (lines ? lines * LINE + 4 : 0) +
      actionRow(touch),
  };
}
/** The card in the room down to `floor`: without the advice, then without the meters, where all of it
 * does not fit. */
export function fitTargetCard(
  ui: CanvasUI,
  model: TargetCardModel,
  y: number,
  floor: number,
) {
  for (const less of [
    model,
    { ...model, note: undefined },
    { ...model, note: undefined, meters: [] },
  ]) {
    const r = targetCardRect(ui, less, y);
    if (y + r.h <= floor) return { r, model: less };
  }
  return undefined;
}
const noteLines = (ui: CanvasUI, { note }: TargetCardModel, w: number) =>
  note ? clampLines(ui, note, w - PAD * 2, 2, 14, "label").lines : [];

const hue = ({ kind, percent }: CardMeter) =>
  percent === undefined
    ? palette.muted
    : kind === "shield"
      ? palette.blue
      : hullTone(percent);
function drawCardMeter(ui: CanvasUI, r: Rect, meter: CardMeter) {
  const { label, percent, empty } = meter,
    color = hue(meter),
    value = empty ? "—" : percent === undefined ? "?" : percent + "%",
    used = drawText(ui, value, r.x + r.w, r.y, {
      ...{ size: 13, align: "right", color },
    });
  drawText(ui, label, r.x, r.y, {
    ...{ size: 13, color: palette.muted, width: r.w - used - 6, least: 10 },
  });
  drawMeterBar(
    ui,
    { x: r.x, y: r.y + 17, w: r.w, h: 4 },
    empty ? 0 : percent === undefined ? NaN : percent / 100,
    color,
  );
}
/** The distance bright, the speed quiet, and beside a berth how far to the side. Returns their width. */
function drawNumbers(
  ui: CanvasUI,
  right: number,
  y: number,
  readings: readonly TargetReading[],
) {
  let x = right;
  const [first, second, third] = readings;
  // Right in front of the berth it is 0, and says nothing.
  if (third?.label === "Sideways" && !/^0(\.0+)? m$/.test(third.value))
    x -=
      drawText(ui, third.value + " aside", x, y + 2, {
        ...{ size: 13, align: "right", color: palette.muted },
      }) + 10;
  if (second)
    x -=
      drawText(ui, second.value === "—" ? "Speed ?" : second.value, x, y + 1, {
        ...{ size: 14, align: "right", color: palette.muted },
      }) + 10;
  if (first)
    x -= drawText(ui, first.value, x, y - 1, { size: 17, align: "right" });
  return right - x;
}

/** The first action has its words. The others have theirs while there is room, else their sign. What
 * has neither room nor sign is in the whole window. */
export function cardCells(
  ui: CanvasUI,
  actions: readonly CardAction[],
  room: number,
  least: number,
  most = 3,
): { cell: StripCell; w: number }[] {
  const out: { cell: StripCell; w: number }[] = [];
  let left = room;
  for (const action of actions.slice(0, most)) {
    const { id, label, spoken, icon, key, note, run } = action,
      cell: StripCell = {
        ...{
          id: cardHit(id),
          label: spoken ?? label,
          icon,
          note,
          action: run,
        },
        hint: key ? actionHint(key, "helm") : undefined,
      },
      worded = { ...cell, text: label },
      full = stripCellWidth(ui, worded, least) + 6,
      sign = stripCellWidth(ui, cell, least);
    if (full <= left || !out.length) {
      out.push({ cell: worded, w: Math.min(full, left) });
      left -= full + 2;
      // A second cross beside the one that lets go would be a trap.
    } else if (icon && icon !== "close" && sign <= left) {
      out.push({ cell, w: sign });
      left -= sign + 2;
    }
  }
  return out;
}
/** The names these controls have in the whole window. */
const cardHit = (id: string) =>
  /^dock-(?!lock)/.test(id) ? id : "object-action-" + id;

/** The same without a panel, as the own ship has it: the ring is its hull, the one around it its
 * shield. */
function drawOpenTarget(
  ui: CanvasUI,
  r: Rect,
  model: TargetCardModel,
  readings: readonly TargetReading[],
  { more, close }: { more: () => void; close: () => void },
): Rect {
  const { chip, meters } = model,
    color = chip ? toneColor(chip.tone) : palette.blue,
    hull = meters.find(({ label }) => label === "Hull"),
    shield = meters.find(({ label }) => label === "Shield"),
    aimed = aimedAt(model),
    at = { x: r.x, y: r.y, w: RING, h: RING },
    x = r.x + BESIDE,
    w = r.w - BESIDE;
  drawTargetRing(ui, at, model, color, 28);
  // Everything stands in one column beside the ring, so that it is one thing without a box.
  let left =
    x +
    drawText(ui, model.name, x, r.y + 2, {
      ...{ name: true, size: 18, width: w - 32 - (chip ? 60 : 0) },
    }) +
    10;
  if (chip)
    left +=
      drawText(ui, chip.text, left, r.y + 5, {
        ...{ size: 14, color, width: x + w - 32 - left, least: 11 },
      }) + 2;
  const lit =
    ui.hover === CARD_CLOSE || (ui.keyboard && ui.focus === CARD_CLOSE);
  drawIcon(ui, { x: left + 9, y: r.y + 7, w: 12, h: 12 }, "close", {
    color: lit ? palette.text : palette.muted,
  });
  ui.hits.push({
    id: CARD_CLOSE,
    rect:
      ui.pointerType === "touch"
        ? { x: left - 5, y: r.y, w: 44, h: 42 }
        : { x: left, y: r.y, w: 30, h: 30 },
    label: `Let go of ${nameText(model.name)}`,
    action: close,
  });
  const numbers = { x, y: r.y + 24, w, h: 22 };
  left = x;
  const [first, second, third] = readings;
  if (first)
    left += drawText(ui, first.value, left, r.y + 25, { size: 17 }) + 12;
  if (second)
    left +=
      drawText(
        ui,
        second.value === "—" ? "Speed ?" : second.value,
        left,
        r.y + 27,
        { size: 14, color: palette.muted },
      ) + 12;
  // Right in front of the berth it is 0, and says nothing.
  if (third?.label === "Sideways" && !/^0(\.0+)? m$/.test(third.value))
    drawText(ui, third.value + " aside", left, r.y + 27, {
      ...{ size: 14, color: palette.muted },
      width: r.x + r.w - left,
      least: 11,
    });
  let y = r.y + 47;
  const words: { text: string; color: string }[] = [hull, shield].flatMap(
    (meter) =>
      meter
        ? [
            {
              text: `${meter.label} ${meter.percent === undefined ? "?" : meter.percent + "%"}`,
              color: hue(meter),
            },
          ]
        : [],
  );
  left = x;
  // Its class says little once its hull is known.
  for (const { text, color } of words.length
    ? words
    : [{ text: model.line, color: palette.muted }])
    left +=
      drawText(ui, text, left, y, {
        ...{ size: 14, color, least: 11, width: r.x + r.w - left },
      }) + 14;
  if (aimed) {
    y += 20;
    drawIcon(ui, { x, y: y + 1, w: 14, h: 14 }, "crosshair", {
      color: aimed.empty ? palette.muted : hue(aimed),
    });
    drawText(
      ui,
      aimed.empty
        ? "Nothing under the guns"
        : `${aimed.label} ${aimed.percent === undefined ? "?" : aimed.percent + "%"}`,
      x + 20,
      y,
      {
        ...{ size: 14, width: r.w - BESIDE - 20, least: 11 },
        color: aimed.empty ? palette.muted : hue(aimed),
      },
    );
  }
  y = r.y + openHead(model);
  const lines = noteLines(ui, model, w + PAD * 2);
  lines.forEach((line, i) =>
    drawText(ui, line, x, y + 2 + i * LINE, {
      ...{ size: 14, color: model.refused ? palette.red : palette.text },
    }),
  );
  if (lines.length) y += lines.length * LINE + 4;
  drawOrders(ui, { ...r, x: x - 17, w: w + 17 }, y, model, more);
  return numbers;
}

/** Returns where its numbers stand, which run while the rest stands still. */
export function drawTargetCard(
  ui: CanvasUI,
  r: Rect,
  model: TargetCardModel,
  readings: readonly TargetReading[],
  press: { more: () => void; close: () => void },
): Rect {
  if (showsRings(ui))
    return onPicture(ui, r, () =>
      drawOpenTarget(ui, r, model, readings, press),
    );
  const { more, close } = press;
  const touch = ui.pointerType === "touch",
    { chip } = model,
    color = chip ? toneColor(chip.tone) : palette.blue,
    // A thumb needs a larger cross.
    cross = touch ? 44 : 32,
    lit = ui.hover === CARD_CLOSE || (ui.keyboard && ui.focus === CARD_CLOSE),
    right = r.x + r.w - cross;
  drawPlate(ui, r, {
    accent: chip?.tone === "danger" ? palette.red : undefined,
  });
  drawIcon(ui, { x: r.x + 10, y: r.y + 7, w: 21, h: 21 }, model.icon, {
    color,
  });
  const said = chip
    ? drawText(ui, chip.text, right, r.y + 10, {
        ...{ size: 14, align: "right", color, width: r.w * 0.42, least: 11 },
      }) + 10
    : 0;
  drawText(ui, model.name, r.x + 38, r.y + 8, {
    ...{ name: true, size: 17, width: right - r.x - 38 - said },
  });
  drawIcon(
    ui,
    { x: right + cross / 2 - 8, y: r.y + 9, w: 14, h: 14 },
    "close",
    { color: lit ? palette.text : palette.muted },
  );
  ui.hits.push({
    id: CARD_CLOSE,
    rect: { x: right, y: r.y, w: cross, h: touch ? 40 : 30 },
    label: `Let go of ${nameText(model.name)}`,
    action: close,
  });
  let y = r.y + 32 + (touch ? 8 : 0);
  const row = { x: r.x + PAD, y: y - 2, w: r.w - PAD * 2, h: 22 },
    used = drawNumbers(ui, r.x + r.w - PAD, y, readings);
  drawText(ui, model.line, row.x, y + 1, {
    ...{ size: 14, color: palette.muted, least: 11 },
    width: row.w - (used ? used + 10 : 0),
  });
  y += HEAD - 32;
  if (model.meters.length) {
    const n = Math.max(2, model.meters.length),
      w = (row.w - 12 * (n - 1)) / n;
    model.meters.forEach((meter, i) =>
      drawCardMeter(ui, { x: row.x + i * (w + 12), y, w, h: METERS }, meter),
    );
    y += METERS;
  }
  const lines = noteLines(ui, model, r.w);
  for (const line of lines) {
    drawText(ui, line, row.x, y, {
      ...{ size: 14, color: model.refused ? palette.red : palette.text },
    });
    y += LINE;
  }
  if (lines.length) y += 4;
  ui.ctx.fillStyle = alpha(palette.line, 0.45);
  ui.ctx.fillRect(r.x + 10, y, r.w - 20, 1);
  drawOrders(ui, r, y, model, more);
  return row;
}
/** The orders in one row, at the end of it all the others. */
function drawOrders(
  ui: CanvasUI,
  r: Rect,
  y: number,
  model: TargetCardModel,
  more: () => void,
) {
  const touch = ui.pointerType === "touch",
    h = actionRow(touch) - 2,
    all: StripCell = {
      ...{ id: CARD_MORE, label: "More", text: "MORE", icon: "chevron-down" },
      ...{ quiet: true, note: "Everything about it.", action: more },
    },
    wide = stripCellWidth(ui, all) + 6,
    end = r.x + r.w - 8 - wide;
  let x = r.x + 8;
  for (const { cell, w } of cardCells(
    ui,
    model.actions,
    end - x - 6,
    touch ? 44 : 34,
  )) {
    drawStripCell(
      ui,
      { x, y: y + 1, w, h },
      // An order is on its way.
      model.pending ? { ...cell, state: "blocked", action: undefined } : cell,
    );
    x += w + 2;
  }
  // Without a panel it stands right behind them, or it would be a thing of its own.
  drawStripCell(ui, { x: ui.bare ? x + 4 : end, y: y + 1, w: wide, h }, all);
}
/** Changes when more than the numbers of the card must be painted. */
export const aimRevision = (part: AimedTargetPart | undefined) =>
  part ? part.name + part.percent : "";
