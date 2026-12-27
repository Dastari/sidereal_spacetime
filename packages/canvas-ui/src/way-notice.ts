/**
 * What a place tells whoever is in it: one short line at the top edge when it is news, then a quiet
 * chip beside the name of the ship with the advice in its tooltip. Only real danger speaks again,
 * in red, for as long as it lasts.
 */
import { drawPlate } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { alpha, drawText, nameText, textWidth } from "./kit/display/text";
import { local } from "./kit/overlays/parts";
import { drawTooltip } from "./kit/overlays/popover";
import type { Rect } from "./layout";
import { stationWayNotice, type StationWayNotice } from "./station-lift";
import { palette, type CanvasUI } from "./toolkit";

/** So long a line stands that says nothing new. */
export const WAY_LINE_MS = 5000;
/** Whoever hops over the edge of a place within this time knows it already. */
export const WAY_KNOWN_MS = 5 * 60_000;
/** A door may tell a person again who went away and came back. */
const DOOR_KNOWN_MS = 1500;
/** The shield is about to fail, and it is out of danger again. */
const FAILS_S = 20,
  SAFE_S = 30;

export interface WayShown {
  /** `line` at the top edge, `chip` folded away. */
  readonly form: "line" | "chip";
  readonly icon: KitIcon;
  readonly title: string;
  /** For the line. */
  readonly text: string;
  /** The whole advice, for the tooltip of the chip. */
  readonly advice: string;
  readonly danger: boolean;
  /** When it has to be painted again, on the clock of `performance.now()`. */
  readonly until?: number;
}

/** Few words for the one line. What to do comes first where there is something to do. */
function shortHazard(
  n: Extract<StationWayNotice, { kind: "hazard" }>,
  now: number,
) {
  const wait = Math.ceil((n.startsAtMs - now) / 1000),
    fails = n.failsInS ?? 0,
    time =
      fails < 100 ? `${Math.ceil(fails)} s` : `${Math.floor(fails / 60)} min`;
  switch (n.stage) {
    case "ahead":
      return n.failsInS === undefined
        ? "Lightning strikes there"
        : fails === Infinity
          ? "Your shield holds there"
          : fails > 0
            ? `Your shield holds ${time} there`
            : "Your shield does not protect you. Turn away";
    case "calm":
      return "Lightning strikes here. Slow, lamps off";
    case "holds":
      return "Your shield holds";
    case "fails":
      return fails > 0
        ? `Shield fails in ${time}. Fly out`
        : "One side of the shield is down. Fly out";
    default:
      return wait > 0
        ? `Your ship wears in ${wait} s. Fly out`
        : n.stage === "bare"
          ? "No shield. Fly out"
          : "No shield, parts wear. Fly out";
  }
}
const iconOf = (n: StationWayNotice): KitIcon => {
  switch (n.kind) {
    case "hazard":
      return n.lightning || n.stage === "calm" ? "bolt" : "radiation";
    case "watch":
    case "case":
      return "eye";
    case "struck":
      return "warning";
    case "attacker":
      return "siren";
    case "no-power":
      return "bolt";
    default:
      return "lock";
  }
};
const keyOf = (n: StationWayNotice) => {
  switch (n.kind) {
    case "hazard":
      return n.title;
    case "area":
      return "area:" + n.room;
    case "gate":
      return "gate:" + n.reasons.join();
    case "no-power":
      return "no-power:" + n.way;
    case "watch":
      return "watch:" + n.stage;
    case "struck":
      return `struck:${n.step}`;
    default:
      return n.kind;
  }
};
/** These stay a chip, because they are true of the place or the person. A door has said its word. */
const folds = (n: StationWayNotice) =>
  n.kind === "hazard" ||
  n.kind === "area" ||
  n.kind === "case" ||
  (n.kind === "watch" && n.stage === "wary");
/** True as long as it is told: the last warnings of a station, and its clock. */
const lasting = (n: StationWayNotice) =>
  n.kind === "attacker" ||
  (n.kind === "watch" && n.stage !== "wary") ||
  (n.kind === "struck" && n.step >= 3);

/** Remembers what has been said. Read it on every paint with what holds now. */
export function createWayMemory() {
  /** When each place was last around the player, and until when its line stands. */
  const known = new Map<string, { seen: number; until: number }>();
  let danger = "",
    current = "";
  return {
    /** The player wants to read the line once more. */
    again(notice: StationWayNotice, now: number) {
      known.set(keyOf(notice), { seen: now, until: now + WAY_LINE_MS });
    },
    read(
      notice: StationWayNotice | undefined,
      now: number,
    ): WayShown | undefined {
      if (!notice || (notice.kind === "struck" && now >= notice.untilMs)) {
        danger = current = "";
        return;
      }
      const base = keyOf(notice),
        ahead = notice.kind === "hazard" && notice.stage === "ahead",
        key = ahead ? base + " ahead" : base,
        fails =
          notice.kind === "hazard" && notice.stage === "fails"
            ? (notice.failsInS ?? 0)
            : Infinity,
        harmed =
          notice.kind === "hazard" &&
          now >= notice.startsAtMs &&
          (notice.stage === "bare" ||
            notice.stage === "parts" ||
            fails <= (danger === base ? SAFE_S : FAILS_S));
      danger = harmed ? base : "";
      const { title, text } = stationWayNotice(notice, now),
        keeps = notice.kind === "hazard" ? WAY_KNOWN_MS : DOOR_KNOWN_MS;
      let was = known.get(key);
      // Whoever never left knows it, however long ago that was painted.
      if (!was || (current !== key && now - was.seen > keeps))
        known.set(key, (was = { seen: now, until: now + WAY_LINE_MS }));
      was.seen = now;
      current = key;
      // Whoever is inside need not hear of it outside, right behind the edge.
      if (notice.kind === "hazard" && !ahead)
        known.set(base + " ahead", { seen: now, until: 0 });
      const stays = harmed || lasting(notice),
        line = stays || now < was.until;
      if (!line && !folds(notice)) return;
      return {
        form: line ? "line" : "chip",
        icon: iconOf(notice),
        title:
          notice.kind === "hazard"
            ? nameText(notice.title) + (ahead ? " AHEAD" : "")
            : title,
        text: notice.kind === "hazard" ? shortHazard(notice, now) : text,
        advice: text,
        danger:
          harmed ||
          (notice.kind === "attacker"
            ? notice.armed && notice.hostileAtMs <= now
            : notice.kind === "watch"
              ? notice.stage !== "wary"
              : (notice.kind === "area" && notice.restricted) ||
                (notice.kind === "struck" && notice.step >= 3)),
        until: stays ? undefined : line ? was.until : undefined,
      };
    },
  };
}
const memory = (ui: CanvasUI) => local(ui, "way-notice", createWayMemory);
/** What to show of it now. A line that ends asks for its own last paint. */
export function wayShown(
  ui: CanvasUI,
  notice: StationWayNotice | undefined,
  now = performance.now(),
) {
  const shown = memory(ui).read(notice, now);
  if (shown?.until !== undefined) ui.wake(Math.max(50, shown.until - now));
  return shown;
}
/** Changes when other words have to be painted: seconds count only while they can be read. */
export function wayRevision(
  ui: CanvasUI,
  notice: StationWayNotice | undefined,
  now = performance.now(),
) {
  const shown = memory(ui).read(notice, now);
  if (!shown) return "";
  return shown.form === "line"
    ? shown.title + shown.text
    : shown.title + (ui.hover === WAY_CHIP ? shown.advice : "");
}

const LINE_H = 34,
  WIDEST = 560;
export const WAY_CHIP = "way-notice";
const toneOf = (shown: WayShown) => (shown.danger ? palette.red : palette.gold);
/** What the line needs to say it all in one row. */
export const wayLineWidth = (ui: CanvasUI, { title, text }: WayShown) =>
  Math.ceil(textWidth(ui, title, 15) + textWidth(ui, text, 14) + 62);
/** One row in the middle of `at`. Without room for it the words stand under the title. */
export function drawWayLine(
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  shown: WayShown,
): Rect {
  const most = Math.min(WIDEST, at.w),
    one = wayLineWidth(ui, shown),
    row = one <= most,
    w = row ? one : Math.min(most, 340),
    lines = row ? [] : ui.wrap(shown.text, w - 28, 14),
    r = {
      ...{ x: Math.round(at.x + (at.w - w) / 2), y: at.y, w },
      h: row ? LINE_H : 34 + 18 * lines.length,
    },
    color = toneOf(shown);
  drawPlate(ui, r, { accent: color, passive: true });
  drawIcon(ui, { x: r.x + 12, y: r.y + 8, w: 18, h: 18 }, shown.icon, {
    color,
  });
  const used = drawText(ui, shown.title, r.x + 36, r.y + 8, {
    ...{ size: 15, color, width: w - 48 },
  });
  if (row) drawText(ui, shown.text, r.x + 48 + used, r.y + 9, { size: 14 });
  lines.forEach((line, i) =>
    drawText(ui, line.trimEnd(), r.x + 14, r.y + 28 + 18 * i, {
      ...{ size: 14, width: w - 28 },
    }),
  );
  return r;
}
export const wayChipWidth = (ui: CanvasUI, shown: WayShown) =>
  Math.ceil(textWidth(ui, shown.title, 14)) + 44;
/** The place in one word. Its tooltip has the advice, and a press brings the line back. */
export function drawWayChip(
  ui: CanvasUI,
  at: Rect,
  shown: WayShown,
  notice: StationWayNotice,
): Rect {
  const color = toneOf(shown),
    lit = ui.hover === WAY_CHIP || (ui.keyboard && ui.focus === WAY_CHIP),
    named = at.w >= wayChipWidth(ui, shown);
  drawPlate(ui, at, { accent: alpha(color, lit ? 1 : 0.55), opacity: 0.8 });
  drawIcon(
    ui,
    { x: at.x + 11, y: at.y + at.h / 2 - 9, w: 18, h: 18 },
    shown.icon,
    { color },
  );
  if (named)
    drawText(ui, shown.title, at.x + 34, at.y + at.h / 2 - 8, {
      ...{ size: 14, color: lit ? palette.text : palette.muted },
    });
  ui.hits.push({
    id: WAY_CHIP,
    rect: at,
    label: `${shown.title}. ${shown.advice}`,
    action: () => {
      memory(ui).again(notice, performance.now());
      ui.invalidate();
    },
  });
  drawTooltip(
    ui,
    WAY_CHIP,
    { title: shown.title, text: shown.advice },
    // From the edge of the chip to the right: the panel of the ship beside it stays free.
    { side: "bottom", align: "start" },
  );
  return at;
}

/** For the gallery, and wherever a notice stands without its history. Returns its height. */
export function drawStationWayNotice(
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  notice: StationWayNotice,
) {
  const shown = createWayMemory().read(notice, performance.now());
  return shown ? drawWayLine(ui, at, shown).h : 0;
}
