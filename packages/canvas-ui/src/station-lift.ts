import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { drawText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

/** The panel inside a station lift, and the short notices at station doors. The
 * server decides where the cabin goes; a press only asks. */
export interface StationLiftPanelState {
  liftId: string;
  /** Every deck it stops at, in any order. */
  stops: readonly { deck: number; name: string }[];
  /** Deck the cabin stands at, or passes now. */
  at: number;
  phase: "idle" | "opening" | "open" | "closing" | "moving";
  /** Where it goes while it moves. */
  to: number;
  /** Decks somebody asked for. */
  called: readonly number[];
  /** More people than it carries: it waits with open doors. */
  full?: boolean;
  /** This player asked for a deck, and stands in the doors. */
  inDoors?: boolean;
  /** The deck where the lit way of this player goes on. */
  way?: number;
  /** No power: it stands open at a deck and its buttons are dark. */
  dead?: boolean;
}
const ROW = 46,
  HEAD = 40,
  GAP = 6;

export function stationLiftStatus(state: StationLiftPanelState): string {
  if (state.phase === "moving")
    return `${state.to > state.at ? "Up" : state.to < state.at ? "Down" : "Arriving"} · Deck ${state.to}`;
  if (state.dead) return "No power";
  if (state.full) return "Too many people";
  if (state.inDoors) return "Step inside";
  if (state.phase === "closing") return "Doors closing";
  return `Deck ${state.at}`;
}
export const stationLiftPanelHeight = (stops: number) =>
  HEAD + stops * (ROW + GAP) + 10;

/** Top deck first, like the building. Returns the rectangle it took. */
export function drawStationLiftPanel(
  ui: CanvasUI,
  area: Rect,
  state: StationLiftPanelState,
  choose: (deck: number) => void,
): Rect {
  const stops = [...state.stops].sort((a, b) => b.deck - a.deck),
    r = { ...area, h: stationLiftPanelHeight(stops.length) },
    moving = state.phase === "moving",
    warns = state.full || state.dead || (!moving && state.inDoors);
  drawPlate(ui, r, {
    accent: warns ? palette.gold : palette.blue,
  });
  const status = drawText(
    ui,
    stationLiftStatus(state),
    r.x + r.w - 14,
    r.y + 13,
    {
      size: 14,
      align: "right",
      color: warns ? palette.gold : palette.muted,
      width: r.w - 70,
    },
  );
  drawText(ui, "LIFT", r.x + 14, r.y + 13, {
    size: 14,
    color: palette.blue,
    tracking: 0.8,
    width: r.w - status - 34,
  });
  stops.forEach(({ deck, name }, i) => {
    const here = !moving && deck === state.at,
      way = deck === state.way && !here && !state.dead,
      called = state.called.includes(deck) || (moving && deck === state.to);
    const at = {
      x: r.x + 10,
      y: r.y + HEAD + i * (ROW + GAP),
      w: r.w - 20,
      h: ROW,
    };
    ui.button(
      `station-lift-${state.liftId}-${deck}`,
      `${deck}  ${nameText(name)}`,
      at,
      () => choose(deck),
      {
        selected: called,
        disabled: here || state.dead,
        description: state.dead
          ? "No power. Use the stairs"
          : here
            ? "You are on this deck"
            : called
              ? "The lift will stop here"
              : `Go to deck ${deck}${way ? ". Your way goes on there" : ""}`,
      },
    );
    if (way)
      drawIcon(
        ui,
        { x: at.x + at.w - 34, y: at.y + (ROW - 22) / 2, w: 22, h: 22 },
        "star",
        { color: palette.gold },
      );
  });
  return r;
}

/** A lock or gate that staff can work from where they stand. */
export interface StationStaffControl {
  kind: "door" | "gate";
  id: string;
  /** Locked, or the gate is closed. */
  shut: boolean;
}
export function stationStaffLabel({ kind, shut }: StationStaffControl) {
  if (kind === "gate") return shut ? "Open gate" : "Close gate";
  return shut ? "Unlock door" : "Lock door";
}
export function drawStationStaffButton(
  ui: CanvasUI,
  r: Rect,
  control: StationStaffControl,
  set: (control: StationStaffControl, shut: boolean) => void,
) {
  const { kind, id, shut } = control;
  drawButton(
    ui,
    `station-staff-${kind}-${id}`,
    stationStaffLabel(control),
    r,
    () => set(control, !shut),
    {
      icon: shut ? "unlock" : "lock",
      align: "center",
      fontSize: 15,
      a11y: {
        description: shut
          ? "Visitors may pass again"
          : "Visitors stay outside; anybody may walk out",
      },
    },
  );
}

/** What a door, gate or lift landing tells the person in front of it. */
export type StationWayNotice =
  | { kind: "area"; restricted: boolean; room: string }
  | { kind: "staff-only" }
  /** The hangar behind this door opens to those whose ship is down there. */
  | { kind: "no-ship" }
  | { kind: "locked" }
  | { kind: "no-power"; way: "door" | "lift" | "airlock" }
  | { kind: "gate"; reasons: readonly string[] }
  | { kind: "gate-closed" }
  /** The Common Watch keeps an eye on this person, warns them, or answers their attack. */
  | { kind: "watch"; stage: "wary" | "warned" | "answered" }
  /** The Watch found goods on this person, who has not answered yet. */
  | { kind: "case" }
  | {
      /** To the pilot of a ship that hit a station, a jump gate, or a ship at a berth. */
      kind: "struck";
      /** What was hit is a jump gate. */
      gate: boolean;
      /** What was hit is a ship under the protection of a station: "supply ship". */
      ship?: string;
      /** 1: a friendly word, 2: stop, 3: the last warning. */
      step: number;
      /** On the clock of `performance.now()`. */
      untilMs: number;
    }
  | {
      /** To the pilot of a ship that goes on after the last warning. */
      kind: "attacker";
      station: string;
      /** A gun of the station is switched on. */
      armed: boolean;
      /** On the clock of `performance.now()`: when its guns may shoot, and
       * when the station lets the matter rest. */
      hostileAtMs: number;
      untilMs: number;
    }
  | {
      /** To the pilot of a ship at a place that harms ships: a star, a storm. */
      kind: "hazard";
      /** What it is: "Radiation of Bosona", "Plasma storm". */
      title: string;
      /** ahead: it is still outside. Inside: how the shield stands against it; there is none and nothing
       * wears yet; the outside parts wear. calm: inside, and nothing harms but lightning. */
      stage: "ahead" | "holds" | "fails" | "bare" | "parts" | "calm";
      /** Seconds until the first side of the shield is gone. Ahead: in the heart of it, at the least; Infinity
       * when it stands there. */
      failsInS?: number;
      /** Lightning strikes ships there. */
      lightning?: boolean;
      /** On the clock of `performance.now()`: nothing happens before. */
      startsAtMs: number;
    };
const units = (seconds: number) => `${Math.floor(seconds / 60)} min`;
const REASONS: Record<string, string> = {
  "weapon-drawn": "Put your weapon away",
  wanted: "You are wanted here",
  "no-permit": "You need a permit",
};
export function stationWayNotice(
  notice: StationWayNotice,
  nowMs = performance.now(),
): {
  title: string;
  text: string;
} {
  switch (notice.kind) {
    case "area":
      return {
        title: notice.restricted ? "Restricted" : "Private",
        text:
          nameText(notice.room) +
          (notice.restricted ? " · Guards shoot on sight" : " · Crew only"),
      };
    case "staff-only":
      return { title: "Staff only", text: "You may not open this door" };
    case "no-ship":
      return {
        title: "Your ship is not here",
        text: "Each ship has a hangar of its own behind this door",
      };
    case "locked":
      return { title: "Locked", text: "Station staff can unlock this door" };
    case "no-power":
      return {
        title: "No power",
        text:
          notice.way === "lift"
            ? "Use the stairs"
            : notice.way === "airlock"
              ? "Crank once to shut the other door, again to open this one"
              : "Turn the crank to move this door",
      };
    case "struck": {
      const it = notice.ship || (notice.gate ? "gate" : "station");
      if (notice.step <= 1)
        return {
          title: `Careful, you hit the ${it}`,
          text: "That can happen. Mind where you aim",
        };
      return notice.step === 2
        ? {
            title: `Stop firing at the ${it}`,
            text: "Turn your guns another way",
          }
        : {
            title: "Last warning",
            text: `Hit the ${it} again and ${notice.ship ? "its station" : "it"} treats you as an attacker`,
          };
    }
    case "attacker": {
      const warning = Math.ceil((notice.hostileAtMs - nowMs) / 1000);
      if (warning > 0 && notice.armed)
        return {
          title: `${notice.station} warns you`,
          text: `Hold your fire · Its guns wake in ${warning} s`,
        };
      const left = Math.max(0, Math.ceil((notice.untilMs - nowMs) / 1000));
      return {
        title: `${notice.station}: you are an attacker`,
        text: `${notice.armed ? "Its guns may shoot ·" : "The mark ends in"} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
      };
    }
    case "hazard": {
      const wait = Math.ceil((notice.startsAtMs - nowMs) / 1000),
        fails = notice.failsInS ?? 0,
        time = fails < 100 ? `${Math.ceil(fails)} s` : units(fails),
        bolt = "Lightning strikes ships here. Fly slowly, lamps off";
      if (notice.stage === "ahead")
        return {
          title: `${notice.title} ahead`,
          text:
            notice.failsInS === undefined
              ? "Lightning strikes ships there"
              : fails === Infinity
                ? "It wears shields down. Yours holds, also in its heart"
                : fails > 0
                  ? `It wears your shield down. In its heart that holds ${time} or longer`
                  : "It wears ships down, and no shield protects yours. Turn away",
        };
      return {
        title: notice.title,
        text:
          notice.stage === "calm"
            ? bolt
            : wait > 0
              ? `Your ship wears in ${wait} s`
              : notice.stage === "holds"
                ? "Shield holds. A side that is hit does not recharge for 5 s"
                : notice.stage === "fails"
                  ? fails > 0
                    ? `Shield fails in ${time}. Fly out in time`
                    : "One side of your shield is down. Fly out"
                  : notice.stage === "bare"
                    ? "You have no shield. Fly out"
                    : "No shield, outside parts wear. Fly out",
      };
    }
    case "gate-closed":
      return { title: "Gate closed", text: "Use a gate with a green arrow" };
    case "case":
      return {
        title: "Common Watch",
        text: "You carry banned goods. Answer in Security or Arrivals",
      };
    case "watch":
      return {
        title: "Common Watch",
        text:
          notice.stage === "wary"
            ? "Put your weapon away. We are watching you"
            : notice.stage === "warned"
              ? "Stop. Attack again and we return fire"
              : "Hold your fire and we hold ours",
      };
    case "gate":
      return {
        title: "Stop",
        text:
          notice.reasons
            .map((r) =>
              Object.hasOwn(REASONS, r) ? REASONS[r]! : "Not allowed",
            )
            .join(" · ") || "Not allowed",
      };
  }
}
/** Draws as many lines as the words need, and says how high it is. */
export function drawStationWayNotice(
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  notice: StationWayNotice,
) {
  const { title, text } = stationWayNotice(notice),
    lines = ui.wrap(text, at.w - 28, 14),
    r = { ...at, h: 40 + 18 * lines.length };
  const accent =
    (notice.kind === "area" && !notice.restricted) ||
    notice.kind === "no-power" ||
    (notice.kind === "struck" && notice.step < 3) ||
    (notice.kind === "watch" && notice.stage === "wary") ||
    (notice.kind === "hazard" &&
      (["ahead", "holds", "calm"].includes(notice.stage) ||
        notice.startsAtMs > performance.now())) ||
    (notice.kind === "attacker" &&
      (!notice.armed || notice.hostileAtMs > performance.now()))
      ? palette.gold
      : palette.red;
  drawPlate(ui, r, { accent, passive: true });
  drawText(ui, title, r.x + 14, r.y + 9, {
    size: 16,
    color: accent,
    width: r.w - 28,
  });
  lines.forEach((line, i) =>
    drawText(ui, line.trimEnd(), r.x + 14, r.y + 31 + 18 * i, {
      size: 14,
      color: palette.text,
      width: r.w - 28,
    }),
  );
  return r.h;
}
