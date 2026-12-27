/**
 * What a place tells whoever is in it: one short line at the top edge when it is news, then a quiet
 * chip beside the name of the ship with the advice in its tooltip. A press sends either away for the
 * whole visit. Only real danger speaks again, in red, for as long as it lasts; a press folds it, and
 * then it speaks again when it gets worse. All of it stays at the top edge.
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

/** How bad it is, 0 while nothing presses. A higher one breaks the silence the player asked for. */
function gradeOf(n: StationWayNotice, now: number, failsS: number) {
  if (n.kind === "attacker") return n.armed && n.hostileAtMs <= now ? 2 : 1;
  if (n.kind !== "hazard") return lasting(n) ? 1 : 0;
  if (now < n.startsAtMs) return 0;
  switch (n.stage) {
    case "fails": {
      const left = n.failsInS ?? 0;
      return left <= 0 ? 2 : left <= failsS ? 1 : 0;
    }
    case "bare":
      return 3;
    case "parts":
      return 4;
    default:
      return 0;
  }
}

/** Remembers what has been said. Read it on every paint with what holds now. */
export function createWayMemory() {
  /** When each place was last around the player, until when its line stands, and whether the player
   * sent it away. */
  const known = new Map<
    string,
    { seen: number; until: number; gone?: boolean }
  >();
  /** The danger the player has folded, or sent away altogether. */
  let hushed:
      | {
          key: string;
          grade: number;
          away: boolean;
          seen: number;
        }
      | undefined,
    grade = 0,
    current = "";
  return {
    /** A press on the line or, `folded`, on the chip. */
    dismiss(notice: StationWayNotice, now: number, folded = false) {
      const key = current;
      if (!key) return;
      if (grade) hushed = { key, grade, away: folded, seen: now };
      if (grade && !folded) return;
      // Whoever sends the place ahead away has heard of the place itself.
      for (const k of [key, keyOf(notice)])
        known.set(k, { seen: now, until: 0, gone: true });
    },
    read(
      notice: StationWayNotice | undefined,
      now: number,
    ): WayShown | undefined {
      if (!notice || (notice.kind === "struck" && now >= notice.untilMs)) {
        grade = 0;
        current = "";
        return;
      }
      const base = keyOf(notice),
        hazard = notice.kind === "hazard",
        ahead = hazard && notice.stage === "ahead",
        key = ahead ? base + " ahead" : base;
      grade = gradeOf(notice, now, grade && current === key ? SAFE_S : FAILS_S);
      const { title, text } = stationWayNotice(notice, now),
        keeps = hazard ? WAY_KNOWN_MS : DOOR_KNOWN_MS;
      let was = known.get(key);
      // Whoever never left knows it, however long ago that was painted.
      if (!was || (current !== key && now - was.seen > keeps))
        known.set(key, (was = { seen: now, until: now + WAY_LINE_MS }));
      was.seen = now;
      current = key;
      if (hazard) {
        const other = known.get(base);
        // Right before the edge the ship has not left. Inside it need not hear of what is behind.
        if (!ahead) known.set(base + " ahead", { ...was, seen: now, until: 0 });
        else if (other) other.seen = now;
      }
      if (
        hushed &&
        (hushed.key !== key ||
          grade > hushed.grade ||
          now - hushed.seen > keeps)
      )
        hushed = undefined;
      if (hushed) {
        if (grade) hushed.seen = now;
        else hushed = undefined;
      }
      const line = grade ? !hushed : !was.gone && now < was.until;
      if (!line && (grade ? hushed!.away : was.gone || !folds(notice))) return;
      return {
        form: line ? "line" : "chip",
        icon: iconOf(notice),
        title: hazard
          ? nameText(notice.title) + (ahead ? " AHEAD" : "")
          : title,
        text: hazard ? shortHazard(notice, now) : text,
        advice: text,
        danger: hazard
          ? grade > 0
          : notice.kind === "attacker"
            ? grade > 1
            : grade > 0 || (notice.kind === "area" && notice.restricted),
        until: grade || !line ? undefined : was.until,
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
    : shown.title + shown.danger + (ui.hover === WAY_CHIP ? shown.advice : "");
}

const LINE_H = 34,
  WIDEST = 560,
  /** Room for the cross at the end of a line. */
  CLOSE = 22;
export const WAY_CHIP = "way-notice",
  WAY_LINE = "way-line";
/** Sends away what a press was on. */
export function dismissWay(
  ui: CanvasUI,
  notice: StationWayNotice,
  folded = false,
) {
  memory(ui).dismiss(notice, performance.now(), folded);
  ui.invalidate();
}
const litOn = (ui: CanvasUI, id: string) =>
  ui.hover === id || (ui.keyboard && ui.focus === id);
const toneOf = (shown: WayShown) => (shown.danger ? palette.red : palette.gold);
/** What the line needs to say it all in one row. */
export const wayLineWidth = (ui: CanvasUI, { title, text }: WayShown) =>
  Math.ceil(textWidth(ui, title, 15) + textWidth(ui, text, 14) + 62 + CLOSE);
/** One row in the middle of `at`. Without room for it the words stand under the title. */
export function drawWayLine(
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  shown: WayShown,
  /** Without it the line is only a picture. */
  notice?: StationWayNotice,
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
    color = toneOf(shown),
    lit = litOn(ui, WAY_LINE);
  drawPlate(ui, r, { accent: color });
  drawIcon(ui, { x: r.x + 12, y: r.y + 8, w: 18, h: 18 }, shown.icon, {
    color,
  });
  const used = drawText(ui, shown.title, r.x + 36, r.y + 8, {
    ...{ size: 15, color, width: w - 48 - CLOSE },
  });
  if (row) drawText(ui, shown.text, r.x + 48 + used, r.y + 9, { size: 14 });
  lines.forEach((line, i) =>
    drawText(ui, line.trimEnd(), r.x + 14, r.y + 28 + 18 * i, {
      ...{ size: 14, width: w - 28 },
    }),
  );
  if (!notice) return r;
  drawIcon(ui, { x: r.x + w - 28, y: r.y + 10, w: 14, h: 14 }, "close", {
    color: lit ? palette.text : palette.muted,
  });
  ui.hits.push({
    id: WAY_LINE,
    rect: ui.pointerType === "touch" ? { ...r, y: r.y - 5, h: r.h + 10 } : r,
    label: `${shown.title}. ${shown.advice}. Press to ${shown.danger ? "fold" : "hide"}`,
    action: () => dismissWay(ui, notice),
  });
  return r;
}
export const wayChipWidth = (ui: CanvasUI, shown: WayShown) =>
  Math.ceil(textWidth(ui, shown.title, 14)) + 44;
/** The place in one word. Its tooltip has the advice, and a press sends it away. */
export function drawWayChip(
  ui: CanvasUI,
  at: Rect,
  shown: WayShown,
  notice: StationWayNotice,
): Rect {
  const color = toneOf(shown),
    lit = litOn(ui, WAY_CHIP),
    named = at.w >= wayChipWidth(ui, shown);
  drawPlate(ui, at, { accent: alpha(color, lit ? 1 : 0.55), opacity: 0.8 });
  drawIcon(
    ui,
    { x: at.x + 11, y: at.y + at.h / 2 - 9, w: 18, h: 18 },
    // What a press does, for whoever is about to press.
    lit ? "close" : shown.icon,
    { color },
  );
  if (named)
    drawText(ui, shown.title, at.x + 34, at.y + at.h / 2 - 8, {
      ...{ size: 14, color: lit ? palette.text : palette.muted },
    });
  ui.hits.push({
    id: WAY_CHIP,
    rect: at,
    label: `${shown.title}. ${shown.advice}. Press to hide`,
    action: () => dismissWay(ui, notice, true),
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
