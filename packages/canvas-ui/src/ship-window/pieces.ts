/** What the pages of the ship window share, built from the interface kit. */
import { uiTheme } from "@sidereal/ui/theme";
import { PART_GROUPS } from "@sidereal/content/part-purposes";
import type { FlightReading } from "../flight-diagnostics-model";
import { requestIcon } from "../inventory";
import { drawButton, type KitButtonOptions } from "../kit/display/button";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import {
  alpha,
  clampLines,
  drawText,
  nameLines,
  textWidth,
  type TextOptions,
} from "../kit/display/text";
import { isPressed, pushControl } from "../kit/data/interaction";
import { drawItemSurface } from "../kit/data/paint";
import { scrollState } from "../kit/overlays/parts";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  figure,
  healthWords,
  inTrouble,
  kindState,
  ofKind,
  type Choice,
  type PartTone,
  type ShipCapacitor,
  type ShipPicture,
  type ShipStore,
  type ShipWindowPart,
  type ShipWindowReading,
} from "./model";

export const SHIP_TABS = [
  "Overview",
  "Systems",
  "Propulsion",
  "Power",
  "Heat",
  "Signature",
] as const;
export type ShipTab = (typeof SHIP_TABS)[number];
/** What the player looks at. */
export const newState = () => ({
  tab: "Overview" as ShipTab,
  choice: "all" as Choice,
  kind: "",
  /** The one of several equal parts that the buttons mean. */
  id: "",
  search: "",
  /** Cards that do not fit wait on further pages. */
  page: 0,
  details: false,
  scroll: { about: scrollState(), rail: scrollState(), list: scrollState() },
});
export type ShipWindowView = ReturnType<typeof newState>;
export interface ShipPageInput {
  readonly view: ShipWindowView;
  go(next: Partial<ShipWindowView>): void;
  readonly ship: ShipWindowReading;
  readonly flight: FlightReading;
  readonly fuel?: { readonly remainingL: number; readonly capacityL: number };
  picture(long: number): ShipPicture | undefined;
  flip(id: string, on: boolean): void;
  repair(targetId: string, withKits: boolean): void;
  aimDrones(targetId: string, first: boolean): void;
}

export const GROUP_ICONS: Record<(typeof PART_GROUPS)[number]["id"], KitIcon> =
  {
    weapons: "guns",
    shields: "shield",
    engines: "thruster",
    power: "bolt",
    cooling: "snowflake",
    cargo: "cargo",
    bridge: "helm",
    crew: "life-support",
    lights: "headlights",
  };
export const energy = () => uiTheme.colors.energy;
/** Whatever makes heat. */
export const WARM = "#ff9a4a";
export const toneInk = (tone: PartTone) =>
  tone === "good"
    ? palette.green
    : tone === "warning"
      ? palette.gold
      : tone === "danger"
        ? palette.red
        : palette.muted;
/** One colour rule for the part-health summary on Overview and Systems. */
export const healthInk = (
  health: Pick<
    ReturnType<typeof healthWords>,
    "known" | "bad" | "off" | "wait"
  >,
) =>
  !health.known
    ? palette.muted
    : health.bad
      ? palette.gold
      : health.off || health.wait
        ? palette.text
        : palette.green;
export const TONE_ICON: Record<PartTone, KitIcon | undefined> = {
  good: undefined,
  warning: "warning",
  danger: "error",
  off: "power",
  unknown: undefined,
};
export const partColor = (part: ShipWindowPart, usual = palette.blue) =>
  inTrouble(part) ? toneInk(part.tone) : usual;

export const say = (
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  size = 16,
  color = palette.text,
  more: TextOptions = {},
) => drawText(ui, words, x, y, { size, color, ...more });
/** Numbers stay with their units. */
const together = (words: string) =>
  words.replace(/(\d) (?=(m|t|kW|kJ|km|s|min|h|l)\b)/g, "$1\u00a0");
/** Lines of running text. Gives the height used. */
export function para(
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  w: number,
  size = 16,
  color = palette.muted,
  lines = 6,
) {
  const step = Math.round(size * 1.35),
    all = clampLines(ui, together(words), w, lines, size, "label").lines;
  all.forEach((line, i) => say(ui, line, x, y + i * step, size, color));
  return all.length * step;
}
/** The name of a part, on up to two lines and never cut. Gives the height used. */
export function partName(
  ui: CanvasUI,
  name: string,
  x: number,
  y: number,
  w: number,
  size: number,
  color = palette.text,
) {
  const fit = nameLines(ui, name, w, 2, size),
    step = Math.round(fit.size * 1.2);
  fit.lines.forEach((line, i) =>
    say(ui, line, x, y + i * step, fit.size, color),
  );
  return fit.lines.length * step;
}
export function heading(
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  w: number,
  trailing = "",
) {
  const end = trailing
    ? say(ui, trailing, x + w, y, 15, palette.muted, { align: "right" }) + 12
    : 0;
  say(ui, words, x, y, 15, palette.muted, { width: w - end, least: 13 });
  fill(ui, { x, y: y + 22, w, h: 1 }, alpha(palette.line, 0.7));
  return 34;
}
export const icon = (
  ui: CanvasUI,
  name: KitIcon,
  x: number,
  y: number,
  size: number,
  color = palette.blue,
) => drawIcon(ui, { x, y, w: size, h: size }, name, { color });
export const fill = (ui: CanvasUI, r: Rect, color: string) => {
  ui.ctx.fillStyle = color;
  ui.ctx.fillRect(r.x, r.y, r.w, r.h);
};
export function partPicture(ui: CanvasUI, part: ShipWindowPart, r: Rect) {
  const i = part.picture ? requestIcon(ui, part.picture) : undefined;
  if (!i?.complete || !i.naturalWidth) return;
  const s = Math.min(r.w / i.naturalWidth, r.h / i.naturalHeight),
    w = i.naturalWidth * s,
    h = i.naturalHeight * s;
  ui.ctx.imageSmoothingQuality = "high";
  ui.ctx.drawImage(i, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
}
/** A row or a card to choose, in the look of the worn theme. */
export function choice(
  ui: CanvasUI,
  id: string,
  label: string,
  rect: Rect,
  action: () => void,
  paint: (r: Rect) => void,
  options: { selected?: boolean; bare?: boolean } = {},
) {
  pushControl(ui, { id, label, rect, action });
  drawItemSurface(
    ui,
    rect,
    {
      selected: options.selected,
      hovered: ui.hover === id,
      focused: ui.focus === id && ui.keyboard,
      pressed: isPressed(ui, id),
    },
    { card: !options.bare, content: paint },
  );
}
export function bar(
  ui: CanvasUI,
  r: Rect,
  share: number,
  color: string,
  cells = 0,
) {
  fill(ui, r, alpha(palette.line, 0.35));
  fill(ui, { ...r, w: r.w * Math.max(0, Math.min(1, share)) }, color);
  for (let i = 1; i < cells; i++)
    fill(
      ui,
      { x: r.x + (r.w * i) / cells - 1, y: r.y, w: 2, h: r.h },
      uiTheme.colors.panel,
    );
}
export const button = (
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  run: () => void,
  options: KitButtonOptions = {},
) => drawButton(ui, id, label, r, run, { fontSize: 17, ...options });
export const percent = (share: number) => Math.round(share * 100);

/** One line of a kind: its picture, its name and how its parts do. */
export function kindRow(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  all: readonly ShipWindowPart[],
) {
  const state = kindState(all);
  partPicture(ui, all[0]!, { x, y: y - 4, w: 46, h: 46 });
  say(ui, fullName(all[0]!), x + 58, y, 17, palette.text, {
    width: w - 58,
    least: 13,
  });
  say(ui, state.words, x + 58, y + 21, 15, toneInk(state.tone), {
    width: w - 58,
    least: 13,
  });
  return 54;
}
export const fullName = ({ name, size }: ShipWindowPart) =>
  `${name} ${size}`.trim().toUpperCase();
export const manyNames = (all: readonly ShipWindowPart[]) =>
  (all.length > 1 ? `${all.length} × ` : "") + fullName(all[0]!);

// ---- the capacitor

const chargeInk = (share: number) => (share > 0.2 ? energy() : palette.red);
/** "Enough for 5 railgun shots". A gun never stops for want of it: then the generators fill the shot. */
export function shotsLeft({ shot, holds, slow }: ShipCapacitor) {
  if (!shot) return undefined;
  const n = Math.floor(holds / shot.kj);
  return n
    ? `Enough for ${n} ${shot.name} ${n === 1 ? "shot" : "shots"}`
    : slow
      ? `The ${shot.name} fires more slowly now`
      : `The ${shot.name} fires on generator power`;
}
export const flowWords = ({ flowKw, share, time }: ShipStore) =>
  Math.abs(flowKw) >= 0.5
    ? `${flowKw < 0 ? "▼" : "▲"} ${figure(Math.abs(flowKw))} kW ${flowKw < 0 ? "going out" : "coming in"}`
    : share >= 0.995
      ? "Full"
      : time
        ? ""
        : "Nothing flows now";
export function capacitorBlock(
  ui: CanvasUI,
  cap: ShipCapacitor,
  parts: readonly ShipWindowPart[],
  x: number,
  y: number,
  w: number,
) {
  const top = y,
    tone = chargeInk(cap.share),
    lx = x + 110,
    shots = shotsLeft(cap);
  say(ui, `${percent(cap.share)}%`, x, y, 40, tone, { width: 106, least: 28 });
  if (shots)
    say(ui, shots, lx, y + 3, 17, palette.text, { width: w - 110, least: 13 });
  say(
    ui,
    cap.time
      ? `${cap.flowKw > 0 ? "Full" : "Empty"} in ${cap.time}`
      : cap.share >= 0.995
        ? "Full"
        : "Fills when there is power to spare",
    lx,
    y + (shots ? 25 : 12),
    15,
    palette.muted,
    { width: w - 110, least: 12 },
  );
  y += 54;
  bar(ui, { x, y, w, h: 16 }, cap.share, tone, 5);
  y += 24;
  say(
    ui,
    `${figure(cap.holds)} of ${figure(cap.full)} kJ`,
    x,
    y,
    15,
    palette.muted,
  );
  // "Full" stands above already.
  if (cap.time || cap.share < 0.995)
    say(ui, flowWords(cap), x + w, y, 15, palette.text, {
      align: "right",
      width: w * 0.55,
      least: 12,
    });
  y += 32;
  if (cap.draws.length) {
    y += heading(ui, "Draws from it", x, y, w);
    for (const use of cap.draws) {
      const [part] = ofKind(parts, use.kind);
      if (part) partPicture(ui, part, { x, y: y - 3, w: 40, h: 40 });
      const end = use.now
        ? say(ui, use.now, x + w, y - 1, 15, tone, { align: "right" }) + 8
        : 0;
      say(ui, use.name.toUpperCase(), x + 52, y - 1, 16, palette.text, {
        width: w - 52 - end,
        least: 13,
      });
      say(ui, use.words, x + 52, y + 19, 14, palette.muted, {
        width: w - 52,
        least: 12,
      });
      y += 47;
    }
  }
  return y - top;
}
/** As many whole names as fit into the room, and how many more there are. */
function namesFor(ui: CanvasUI, names: readonly string[], room: number) {
  for (let n = names.length; n > 0; n--) {
    const words =
      names.slice(0, n).join(", ") +
      (n < names.length ? ` and ${names.length - n} more` : "");
    if (textWidth(ui, words, 13) <= room) return words;
  }
  return names.length ? `${names.length} draw from it` : "";
}
/** One line at the foot of Systems: the quick store, always in sight. */
export function capacitorStrip(
  ui: CanvasUI,
  cap: ShipCapacitor,
  r: Rect,
  open: () => void,
) {
  choice(ui, "ship-capacitor", "Capacitor, open Power", r, open, (r) => {
    const tone = energy(),
      middle = r.y + r.h / 2,
      shots = shotsLeft(cap),
      bx = r.x + 396,
      bw = Math.max(60, Math.min(330, (r.w - 424) * 0.42)),
      tx = bx + bw + 24,
      room = r.x + r.w - tx - 14;
    fill(ui, { ...r, w: 4 }, tone);
    icon(ui, "bolt", r.x + 18, middle - 15, 30, tone);
    say(ui, "CAPACITOR", r.x + 60, r.y + (shots ? 12 : 23), 17);
    if (shots)
      say(ui, shots, r.x + 60, r.y + 36, 15, palette.muted, {
        width: 232,
        least: 12,
      });
    say(
      ui,
      `${percent(cap.share)}%`,
      bx - 14,
      middle - 16,
      32,
      chargeInk(cap.share),
      {
        align: "right",
        width: 90,
        least: 24,
      },
    );
    bar(ui, { x: bx, y: middle - 7, w: bw, h: 14 }, cap.share, tone, 5);
    if (room < 90) return;
    const busy = cap.draws.filter((d) => d.now);
    say(
      ui,
      flowWords(cap) || "Draws from it",
      tx,
      r.y + 12,
      15,
      palette.muted,
      {
        width: room,
        least: 12,
      },
    );
    say(
      ui,
      busy.length
        ? busy.map((d) => `${d.name}: ${d.now}`).join(", ")
        : namesFor(
            ui,
            cap.draws.map((d) => d.name),
            room,
          ) || "Nothing draws from it",
      tx,
      r.y + 35,
      15,
      palette.text,
      { width: room, least: 12 },
    );
  });
}
