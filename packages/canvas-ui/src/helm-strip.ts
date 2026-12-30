/**
 * The ship at the top of the picture: its name, what it does now, the ways to fly and the pages.
 * What stands here is decided from the state alone, so the parts can be tested without a canvas.
 */
import { TRANSIT_SPEED } from "@sidereal/sim/flight-speeds";
import { actionHint } from "./input/actions";
import { helmSteeringHelp } from "./input/controls";
import { drawPlate, onPicture } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import {
  drawStripCells,
  drawStripLine,
  drawStripProgress,
  drawStripRule,
  stripLineWidth,
  stripTone,
  stripWidths,
  type StripCell,
  type StripLine,
} from "./kit/display/strip";
import { drawText, nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import type { ShipHudState } from "./ship-hud";
import { TROUBLE_ENDED_MS, type ShipTroubleState } from "./ship-trouble";
import { palette, type CanvasUI } from "./toolkit";

export interface HelmActions {
  cruise?: () => void;
  supercruise?: () => void;
  autopilot?: () => void;
  /** Why the autopilot cannot start now. */
  autopilotWhy?: string;
  pilotActive?: boolean;
  comms?: () => void;
  commsOpen?: boolean;
  navigation?: () => void;
  navigationOpen?: boolean;
}

const share = (part: number, whole: number) =>
  whole > 0 && Number.isFinite(part / whole)
    ? Math.max(0, Math.min(1, part / whole))
    : undefined;
const percent = (v: number) => Math.round(v * 100) + "%";
/** Kilometres from a thousand metres on: a ship in transit does two hundred of them a second. */
export const shipSpeed = (speed: number, digits = 0) =>
  speed < 999.5
    ? speed.toFixed(digits) + " m/s"
    : (speed / 1000).toFixed(speed < 99_950 ? 1 : 0) + " km/s";
export const stopDistanceText = (metres: number) =>
  metres < 999.5
    ? Math.max(0, Math.round(metres)) + " m"
    : (metres / 1000).toFixed(metres < 99_950 ? 1 : 0) + " km";
/** The speed of the field is the square of how far it has run up. */
const runUp = (speed: number) => Math.sqrt(share(speed, TRANSIT_SPEED) ?? 0);

/** The engines cannot do it now, in the words of a pilot. */
function engineWhy(state: ShipHudState) {
  if (state.flight !== "Core powered") return "The flight computer is off.";
  if (state.propellant && state.propellant.remainingL <= 0) return "No fuel.";
  return "The engines give no thrust now.";
}

/** The ways to fly, as one group. */
export function helmModes(
  state: ShipHudState,
  actions: HelmActions,
  hints?: CanvasUI["actionHints"],
): StripCell[] {
  const { cruiseAvailable, cruiseActive, transitSpeed, transitEnding } = state,
    transit = transitSpeed !== undefined,
    can = cruiseAvailable && !!actions.cruise,
    pilot = !!actions.pilotActive,
    steering = helmSteeringHelp(hints);
  return [
    {
      ...{ id: "ship-cruise", label: "Cruise", icon: "thruster" },
      hint: actionHint("X", "helm"),
      // The field has its own cell, and flies faster than cruise.
      state: !can ? "blocked" : cruiseActive && !transit ? "on" : "off",
      note: can
        ? ["Keeps the speed without a key.", steering].filter(Boolean).join(" ")
        : engineWhy(state),
      action: can ? actions.cruise : undefined,
    },
    {
      ...{ id: "ship-supercruise", label: "Transit", icon: "warp" },
      hint: actionHint("Q", "helm"),
      state: transit
        ? transitSpeed >= TRANSIT_SPEED && !transitEnding
          ? "on"
          : "charging"
        : cruiseAvailable && actions.supercruise
          ? "off"
          : "blocked",
      progress: transit ? runUp(transitSpeed) : undefined,
      note: transitEnding
        ? "The field runs down."
        : transit
          ? "Press again to drop out. Left and right trim the course."
          : cruiseAvailable
            ? "Fast flight over long ways."
            : engineWhy(state),
      action:
        !transitEnding && (cruiseAvailable || transit)
          ? actions.supercruise
          : undefined,
    },
    {
      id: "ship-autopilot",
      label: pilot ? "Stop the autopilot" : "Autopilot",
      icon: "autopilot",
      hint: actionHint("P", "helm"),
      state: pilot ? "on" : actions.autopilot ? "off" : "blocked",
      note: pilot
        ? steering
          ? "Steer to take over. " + steering
          : undefined
        : actions.autopilot
          ? "Flies to your mark on the map."
          : (actions.autopilotWhy ?? engineWhy(state)),
      action: actions.autopilot,
    },
  ];
}
/** What only the helm has. The windows of the player stand in the row at the top right. */
export function helmPages(actions: HelmActions): StripCell[] {
  const page = (
    id: string,
    key: string,
    label: string,
    icon: NonNullable<StripCell["icon"]>,
    note: string,
    action?: () => void,
    open?: boolean,
  ): StripCell => ({
    ...{ id: "ship-" + id, label, icon, note, action, quiet: true },
    hint: actionHint(key, "helm"),
    state: open ? "on" : action ? "off" : "blocked",
  });
  const { comms, commsOpen, navigation, navigationOpen } = actions;
  return [
    page(
      ...(["comms", "/", "Comms", "antenna"] as const),
      ...(["Call a station or a gate.", comms, commsOpen] as const),
    ),
    page(
      ...(["navigation", "N", "Destinations", "compass"] as const),
      ...(["Places near you.", navigation, navigationOpen] as const),
    ),
  ];
}

/** What stands in the one line of the ship: first what endangers it, then what it does, then what
 * can wait. Nothing when nothing happens. */
export function helmLine(
  state: ShipHudState,
  trouble?: ShipTroubleState,
  now = performance.now(),
): StripLine | undefined {
  const { afterburner: burner, transitSpeed, route, propellant, grid } = state,
    worst = trouble?.items.find((item) => item.danger),
    more = (trouble?.items.length ?? 0) - 1,
    others = more > 0 ? "+" + more : undefined,
    fuel = propellant && share(propellant.remainingL, propellant.capacityL);
  if (trouble?.work) {
    const { label, startedAt, finishAt } = trouble.work,
      left = Math.max(0, Math.ceil((finishAt - now) / 1000));
    return {
      ...{ text: label, value: left + " s", icon: "wrench" },
      progress: share(finishAt - startedAt - left * 1000, finishAt - startedAt),
    };
  }
  if (trouble?.ended && now - trouble.ended.at < TROUBLE_ENDED_MS)
    return {
      text: trouble.ended.text,
      tone: trouble.ended.good ? undefined : "warn",
    };
  if (worst)
    return {
      ...{ text: worst.title, value: others, icon: "siren", tone: "danger" },
    };
  if (state.brake && transitSpeed === undefined) {
    const emergency = state.brake.mode === "emergency";
    const stop =
      state.brake.stopM !== undefined && Number.isFinite(state.brake.stopM)
        ? stopDistanceText(state.brake.stopM)
        : undefined;
    return {
      text: emergency ? "EMERGENCY STOP" : "BRAKE",
      value: stop ?? (emergency && burner ? percent(burner.heat) : undefined),
      icon: emergency ? "flame" : "stop",
      tone: emergency ? "danger" : "warn",
      progress: emergency && burner ? burner.heat : undefined,
    };
  }
  if (burner?.locked && transitSpeed === undefined)
    return {
      ...{ text: "Engines hot", value: percent(burner.heat), icon: "flame" },
      ...{ tone: "danger", progress: burner.heat },
    };
  if (fuel !== undefined && fuel < 0.05)
    return {
      ...{ text: fuel > 0 ? "Fuel almost gone" : "No fuel", icon: "fuel" },
      ...{ value: fuel > 0 ? percent(fuel) : undefined, tone: "danger" },
    };
  if (route)
    return {
      ...{ text: nameText(route.goal), value: route.left },
      progress: route.progress,
    };
  if (transitSpeed !== undefined) {
    const full = transitSpeed >= TRANSIT_SPEED && !state.transitEnding;
    return {
      text: state.transitEnding ? "Slowing" : full ? "Transit" : "Charging",
      value: shipSpeed(transitSpeed),
      progress: full ? undefined : runUp(transitSpeed),
    };
  }
  if (burner?.active)
    return {
      ...{ text: "Burner", value: percent(burner.heat), icon: "flame" },
      ...{ tone: "warn", progress: burner.heat },
    };
  if (state.autopilot) return { text: state.autopilot };
  if (trouble?.items[0])
    return {
      ...{ text: trouble.items[0].title, value: others, icon: "warning" },
      tone: "warn",
    };
  if (grid?.brownout)
    return { text: "Too little power", icon: "bolt", tone: "warn" };
  if (fuel !== undefined && fuel < 0.15)
    return {
      ...{ text: "Fuel low", value: percent(fuel), icon: "fuel", tone: "warn" },
    };
  if (state.cruiseActive)
    return {
      text: "Cruise",
      value:
        state.cruiseSpeed !== undefined && Number.isFinite(state.cruiseSpeed)
          ? shipSpeed(state.cruiseSpeed)
          : undefined,
    };
  return undefined;
}

const GAP = 2,
  PAGE = 34,
  MODE = 40,
  RULE = 9,
  PAD = 8;
/** The place of the strip: always as wide, so nothing beside it moves when the words change. With
 * touch the rows are as high as a thumb needs. */
export const helmStripRect = (width: number, touch = false): Rect => ({
  ...{ x: 12, y: 12, h: touch ? 104 : 68 },
  w: Math.min(330, width - 91),
});
/** Two rows. Above the name and what goes on now; the rule under them is the bar of the time that is
 * left. Below the ways to fly, and the pages. */
export function drawHelmStrip(
  ui: CanvasUI,
  r: Rect,
  name: string,
  state: ShipHudState,
  actions: HelmActions,
  /** The damage in the line opens its whole list. */
  damage: {
    state?: ShipTroubleState;
    open?: boolean;
    toggle?: () => void;
  } = {},
  now = performance.now(),
  /** Straight on the picture, without a panel. */
  open = false,
): void {
  if (open && !ui.bare)
    return onPicture(ui, r, () =>
      drawHelmStrip(ui, r, name, state, actions, damage, now, true),
    );
  const { toggle } = damage,
    line = helmLine(state, damage.state, now),
    list = !!damage.state?.items.length && !!toggle,
    lit = list && (ui.hover === FOLD || (ui.keyboard && ui.focus === FOLD)),
    row = r.h > 80 ? 40 : 31,
    tight = r.w < 300,
    inner = r.x + (tight ? 32 : 38);
  if (!open)
    drawPlate(ui, r, {
      accent: line?.tone === "danger" ? palette.red : undefined,
    });
  drawIcon(
    ui,
    { x: r.x + (tight ? 7 : 10), y: r.y + row / 2 - 11.5, w: 21, h: 21 },
    "ship",
    { color: palette.blue },
  );
  const right = r.x + r.w - 12 - (list ? 18 : 0),
    size = tight ? 15 : 17,
    // A fault with long words gets the whole row: everybody knows their own ship.
    alone =
      (line?.tone === "warn" || line?.tone === "danger") &&
      stripLineWidth(ui, line) + 14 >
        right -
          inner -
          Math.min((r.w - 50) * 0.42, textWidth(ui, nameText(name), size)),
    used = alone
      ? -12
      : drawText(ui, name, inner, r.y + row / 2 - (tight ? 8 : 9.5), {
          ...{ name: true, size },
          width: line ? (r.w - 50) * 0.42 : right - inner,
        });
  if (line)
    drawStripLine(
      ui,
      {
        ...{ x: inner + used + 12, y: r.y + 1, h: row - 1 },
        w: right - inner - used - 12,
      },
      line,
    );
  if (list) {
    drawIcon(
      ui,
      { x: right + 3, y: r.y + row / 2 - 8.5, w: 16, h: 16 },
      damage.open ? "chevron-up" : "chevron-down",
      { color: lit ? palette.text : stripTone(line?.tone) },
    );
    ui.hits.push({
      id: FOLD,
      rect: {
        x: inner + used + 6,
        y: r.y,
        w: r.x + r.w - inner - used - 6,
        h: row + 1,
      },
      label: `Ship damage: ${damage.state!.items[0]!.title}. ${damage.open ? "Close the list" : `Show all ${damage.state!.items.length}`}`,
      action: toggle!,
    });
  }
  drawStripProgress(ui, { x: r.x + 10, y: r.y + row, w: r.w - 20, h: 2 }, line);
  if (damage.state?.work)
    ui.wake(1000 - (Math.max(0, now - damage.state.work.startedAt) % 1000) + 5);
  else if (damage.state?.ended && line)
    ui.wake(Math.max(50, damage.state.ended.at + TROUBLE_ENDED_MS - now));
  const send = (cell: StripCell): StripCell => ({
      ...cell,
      action: cell.action && (() => helmAction(ui, cell.action!)),
    }),
    modes = helmModes(state, actions, ui.actionHints).map(send),
    pages = helmPages(actions).map(send),
    most = r.w - 2 * PAD - RULE - (modes.length + pages.length - 2) * GAP,
    natural = [
      ...stripWidths(ui, modes, MODE),
      ...stripWidths(ui, pages, PAGE),
    ],
    fit = Math.min(1, most / natural.reduce((a, b) => a + b, 0)),
    widths = natural.map((w) => w * fit),
    y = r.y + row + 3,
    h = r.h - row - 5,
    at = drawStripCells(
      ui,
      { x: r.x + PAD, y, w: MODE, h },
      modes,
      GAP,
      widths.slice(0, modes.length),
    );
  drawStripRule(ui, at + 4, y + h / 2 - 9, 18);
  drawStripCells(
    ui,
    { x: at + RULE, y, w: PAGE, h },
    pages,
    GAP,
    widths.slice(modes.length),
  );
}
/** A command of the helm by pointer or key. It hands the keyboard back to flying. */
export function helmAction(ui: CanvasUI, action: () => void) {
  if (ui.modal || ui.hits.some((hit) => hit.id === ui.focus && hit.edit))
    return;
  ui.keyboard = false;
  ui.focus = "";
  action();
}
const FOLD = "ship-trouble-fold";
