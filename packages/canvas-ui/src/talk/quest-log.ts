import { createScrollArea } from "../kit/data/scroll-area";
import { drawButton } from "../kit/display/button";
import { drawEmptyState, drawSurface } from "../kit/display/card";
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { controlHeight } from "../kit/display/layout";
import { drawInputHint } from "../kit/display/input-hint";
import type { ActionId } from "../input/actions";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { iconPainter } from "../shop-parts";
import { type CanvasUI, palette } from "../toolkit";
import { createWindowManager } from "../window-manager";
import { drawFactionEmblem } from "../faction-emblem";
import {
  drawLinkCard,
  drawLinkText,
  layoutLinkText,
  linkTextHeight,
} from "./link-text";
import { drawReward } from "./quest-card";
import type { QuestReward, TalkFaction, TalkPart } from "./view";

export interface QuestStepView {
  readonly text: string;
  readonly done: boolean;
  /** "2 of 4", where a step counts something. */
  readonly have?: number;
  readonly of?: number;
}
export interface QuestView {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  /** Who gave it, and where they are. */
  readonly giver: string;
  readonly place: string;
  readonly faction?: TalkFaction;
  readonly parts: readonly TalkPart[];
  /** Up to the one the player is at. Later steps stay on the server. */
  readonly steps: readonly QuestStepView[];
  readonly reward: QuestReward;
  readonly ready: boolean;
  readonly tracked: boolean;
  /** There is a way to its next place from here. */
  readonly way: boolean;
  /** The first job of a new player: the keys of the moment stand under it. */
  readonly lesson?: boolean;
  /** Seconds left to do it, where there is a limit. */
  readonly leftS?: number;
  /** Why it failed, in words. It can be taken again. */
  readonly failed?: string;
  /** Its giver does not have it any more. */
  readonly gone?: boolean;
  /** No quest at all: only a thought of what could be done, in one quiet line. */
  readonly idea?: boolean;
}
/** Somebody on this station who has something to do for the player. */
export interface QuestWorkView {
  readonly id: string;
  readonly name: string;
  readonly giver: string;
  readonly place: string;
  readonly way: boolean;
}
export interface QuestLogView {
  readonly quests: readonly QuestView[];
  readonly work?: readonly QuestWorkView[];
  readonly limit: number;
  readonly pending: boolean;
  readonly connected: boolean;
}
export interface QuestLogActions {
  track(id: string): void;
  show(id: string): void;
  abandon(id: string): void;
  /** Lights the way to somebody with work. */
  visit?(id: string): void;
  close(): void;
}

const ROW = 62,
  WORK_ROW = 52,
  /** The line above the work of the station. */
  HEAD = 34;
export const timeLeft = (s: number) =>
  s >= 3600
    ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min left`
    : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")} left`;
/** The last minute is red. */
const timeColor = (s: number) => (s < 60 ? palette.red : palette.gold);
const stateOf = (q: QuestView) => {
  if (q.failed) return { text: `Failed. ${q.failed}`, color: palette.red };
  if (q.ready)
    return { text: `Report to ${nameText(q.giver)}`, color: palette.green };
  const step = q.steps.find((s) => !s.done);
  return {
    text: step
      ? step.of
        ? `${step.text} (${step.have ?? 0}/${step.of})`
        : step.text
      : "",
    color: palette.muted,
  };
};

function drawStep(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  s: QuestStepView,
  size = 16,
) {
  const box = size + 2;
  if (s.done)
    drawIcon(ui, { x, y: y - 1, w: box, h: box }, "check", {
      color: palette.green,
      weight: 1.3,
    });
  else {
    const c = ui.ctx;
    c.save();
    c.strokeStyle = palette.gold;
    c.lineWidth = 1.5;
    c.strokeRect(x + 2.5, y + 1.5, box - 6, box - 6);
    c.restore();
  }
  const count = s.of ? `${s.done ? s.of : (s.have ?? 0)} / ${s.of}` : "",
    side = count ? textWidth(ui, count, size) + 12 : 0,
    lines = clampLines(ui, s.text, w - box - 10 - side, 2, size, "label").lines;
  lines.forEach((line, i) =>
    drawText(ui, line, x + box + 8, y + i * (size + 4), {
      size,
      color: s.done ? palette.muted : palette.text,
    }),
  );
  if (count)
    drawText(ui, count, x + w, y, {
      size,
      align: "right",
      color: s.done ? palette.green : palette.gold,
    });
  return lines.length * (size + 4) + 7;
}

/** All quests of the player: a list, and everything about the chosen one. */
export function createQuestLog(
  read: () => QuestLogView,
  actions: QuestLogActions,
) {
  let owner: CanvasUI | undefined,
    manager: ReturnType<typeof createWindowManager>,
    list: ReturnType<typeof createScrollArea>,
    detail: ReturnType<typeof createScrollArea>,
    chosen = "",
    asking = "";
  let links: Parameters<typeof drawLinkCard>[2] = [];

  function drawRow(ui: CanvasUI, r: Rect, q: QuestView, selected: boolean) {
    const id = `quest-row-${q.id}`,
      state = stateOf(q),
      lit = selected || ui.hover === id || ui.focus === id;
    drawSurface(ui, r, { kind: "raised", active: selected, cut: 8 });
    if (lit && !selected) {
      ui.ctx.fillStyle = alpha(palette.blue, 0.12);
      ui.ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
    }
    if (q.faction)
      drawFactionEmblem(
        ui,
        { x: r.x + 8, y: r.y + 14, w: 34, h: 34 },
        q.faction.emblem,
        q.faction.color,
      );
    else drawIcon(ui, { x: r.x + 13, y: r.y + 19, w: 24, h: 24 }, "task-list");
    if (q.tracked)
      drawIcon(ui, { x: r.x + r.w - 26, y: r.y + 10, w: 16, h: 16 }, "eye", {
        color: palette.gold,
      });
    drawText(ui, q.name, r.x + 50, r.y + 11, {
      name: true,
      size: 17,
      width: r.w - 84,
      least: 14,
    });
    drawText(ui, state.text, r.x + 50, r.y + 35, {
      size: 14,
      color: state.color,
      width: r.w - 62,
    });
    ui.hits.push({
      id,
      label: `${q.name}. ${state.text}`,
      rect: r,
      action: () => {
        chosen = q.id;
        asking = "";
        ui.invalidate();
      },
    });
  }

  function drawWorkRow(
    ui: CanvasUI,
    r: Rect,
    one: QuestWorkView,
    selected: boolean,
  ) {
    const id = `quest-row-${one.id}`;
    drawSurface(ui, r, { kind: "raised", active: selected, cut: 8 });
    if (!selected && (ui.hover === id || ui.focus === id)) {
      ui.ctx.fillStyle = alpha(palette.blue, 0.12);
      ui.ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
    }
    drawIcon(ui, { x: r.x + 13, y: r.y + 15, w: 22, h: 22 }, "task-list", {
      color: palette.gold,
    });
    drawText(ui, one.giver, r.x + 50, r.y + 8, {
      name: true,
      size: 16,
      width: r.w - 62,
      least: 13,
    });
    drawText(ui, one.place, r.x + 50, r.y + 29, {
      name: true,
      size: 14,
      color: palette.muted,
      width: r.w - 62,
      least: 12,
    });
    ui.hits.push({
      id,
      label: `${one.giver}, ${one.place}. Has work`,
      rect: r,
      action: () => {
        chosen = one.id;
        asking = "";
        ui.invalidate();
      },
    });
  }
  function drawWorkDetail(ui: CanvasUI, r: Rect, one: QuestWorkView) {
    const h = controlHeight(ui, "md");
    drawText(ui, one.giver, r.x, r.y, {
      name: true,
      size: 23,
      color: palette.gold,
      width: r.w,
      least: 17,
    });
    drawText(ui, one.place, r.x, r.y + 31, {
      name: true,
      size: 15,
      color: palette.blue,
      width: r.w,
    });
    clampLines(
      ui,
      `Has work for you: ${nameText(one.name)}. Talk to them to hear what it is and what it pays.`,
      r.w,
      4,
      16,
      "label",
    ).lines.forEach((line, i) =>
      drawText(ui, line, r.x, r.y + 60 + i * 20, { size: 16 }),
    );
    drawButton(
      ui,
      "quest-visit",
      "Show the way",
      { x: r.x, y: r.y + r.h - h, w: Math.min(r.w, 200), h },
      () => actions.visit?.(one.id),
      {
        icon: "map-pin",
        variant: "secondary",
        disabled: !one.way,
        reason: one.way ? undefined : "No way on foot from here",
      },
    );
  }

  function drawDetail(ui: CanvasUI, r: Rect, q: QuestView, view: QuestLogView) {
    const h = controlHeight(ui, "md"),
      foot = r.y + r.h - h;
    detail.draw({ x: r.x, y: r.y, w: r.w, h: r.h - h - 12 }, (v) => {
      let y = v.y;
      const w = v.w - 6;
      drawText(ui, q.name, v.x, y, {
        name: true,
        size: 23,
        color: palette.gold,
        width: w,
        least: 17,
      });
      y += 31;
      drawText(
        ui,
        [
          `Level ${q.level} · ${nameText(q.giver)}`,
          nameText(q.place),
          q.leftS === undefined || q.failed ? "" : timeLeft(q.leftS),
        ]
          .filter(Boolean)
          .join(", "),
        v.x,
        y,
        {
          size: 15,
          color: q.faction?.color ?? palette.blue,
          width: w,
        },
      );
      y += 28;
      const text = layoutLinkText(ui, q.parts, w, 16);
      links = text.links;
      drawLinkText(ui, "quest", text, v.x, y, Infinity, detail.viewport);
      y += linkTextHeight(text) + 14;
      if (q.failed) {
        const words = clampLines(
          ui,
          q.gone
            ? stateOf(q).text
            : `${stateOf(q).text} ${nameText(q.giver)} gives it to you again.`,
          w,
          3,
          16,
          "label",
        ).lines;
        for (const line of words) {
          drawText(ui, line, v.x, y, { size: 16, color: palette.red });
          y += 20;
        }
        y += 10;
      }
      const head = (label: string) => {
        drawText(ui, label, v.x, y, { size: 15, color: palette.blue });
        ui.ctx.fillStyle = alpha(palette.blue, 0.35);
        const at = v.x + textWidth(ui, label, 15) + 10;
        ui.ctx.fillRect(at, y + 8, v.x + w - at, 1);
        y += 26;
      };
      head("What to do");
      for (const step of q.steps) y += drawStep(ui, v.x, y, w, step);
      y += 8;
      head("What it pays");
      y += drawReward(ui, { x: v.x, y, w, h: 0 }, q.reward) + 6;
      return { h: y - v.y };
    });
    const sure = asking === q.id || !!q.failed,
      blocked = !view.connected,
      gap = 10,
      bw = (r.w - gap * 2) / 3,
      button = (
        id: string,
        label: string,
        i: number,
        press: () => void,
        o: Parameters<typeof drawButton>[5],
      ) =>
        drawButton(
          ui,
          `quest-${id}`,
          label,
          { x: r.x + i * (bw + gap), y: foot, w: bw, h },
          press,
          {
            disabled: blocked,
            reason: blocked ? "Offline" : undefined,
            ...o,
          },
        );
    button(
      "track",
      q.tracked ? "Following" : "Follow",
      0,
      () => actions.track(q.id),
      {
        icon: "eye",
        selected: q.tracked,
        variant: "secondary",
      },
    );
    button(
      "show",
      r.w < 420 ? "Way" : "Show the way",
      1,
      () => actions.show(q.id),
      {
        icon: "map-pin",
        variant: "secondary",
        ...(!q.way && {
          disabled: true,
          reason: blocked ? "Offline" : "No way on foot from here",
        }),
      },
    );
    button(
      "abandon",
      q.failed
        ? "Put away"
        : sure
          ? r.w < 420
            ? "Confirm"
            : "Yes, give it up"
          : "Give up",
      2,
      () => {
        if (sure) actions.abandon(q.id);
        asking = sure ? "" : q.id;
        ui.invalidate();
      },
      {
        variant: q.failed ? "secondary" : sure ? "danger" : "ghost",
        pending: view.pending,
        description: sure && !q.failed ? "Yes, give up this quest" : undefined,
      },
    );
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read(),
      { quests, work = [] } = view;
    links = [];
    if (!quests.length && !work.length) {
      drawEmptyState(ui, "quests-none", r, {
        icon: "task-list",
        title: "No quests",
        detail: "Talk to people. Some of them need help.",
      });
      return;
    }
    const one =
        work.find((w) => w.id === chosen) ??
        (quests.length ? undefined : work[0]),
      q = one ? undefined : (quests.find((q) => q.id === chosen) ?? quests[0]!),
      rows =
        quests.length * (ROW + 8) +
        (work.length ? HEAD + work.length * (WORK_ROW + 6) : 0),
      side = r.w >= 620,
      listW = side ? Math.min(300, r.w * 0.38) : r.w,
      listH = side
        ? r.h
        : Math.min(24 + rows, Math.max(24 + ROW + 8, r.h * 0.36));
    drawText(
      ui,
      `${quests.filter((q) => !q.failed).length} of ${view.limit}`,
      r.x + 2,
      r.y,
      {
        size: 14,
        color: palette.muted,
      },
    );
    list.draw({ x: r.x, y: r.y + 24, w: listW, h: listH - 24 }, (v) => {
      quests.forEach((item, i) =>
        drawRow(
          ui,
          { x: v.x, y: v.y + i * (ROW + 8), w: v.w - 2, h: ROW },
          item,
          item === q,
        ),
      );
      const top = v.y + quests.length * (ROW + 8);
      if (work.length)
        drawText(ui, "Work on this station", v.x + 2, top + 8, {
          size: 15,
          color: palette.blue,
        });
      work.forEach((item, i) =>
        drawWorkRow(
          ui,
          {
            x: v.x,
            y: top + HEAD + i * (WORK_ROW + 6),
            w: v.w - 2,
            h: WORK_ROW,
          },
          item,
          item === one,
        ),
      );
      return { h: rows - 6 };
    });
    const rest = side
      ? { x: r.x + listW + 22, y: r.y, w: r.w - listW - 22, h: r.h }
      : { x: r.x, y: r.y + listH + 12, w: r.w, h: r.h - listH - 12 };
    if (one) drawWorkDetail(ui, rest, one);
    else drawDetail(ui, rest, q!, view);
  }
  function adopt(ui: CanvasUI) {
    if (owner === ui) return;
    owner = ui;
    manager = createWindowManager(ui);
    list = createScrollArea(ui, "quest-list", { label: "Quests" });
    detail = createScrollArea(ui, "quest-detail", { label: "Quest" });
  }
  return {
    close: () => {
      actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    paint: (ui: CanvasUI, r: Rect) => {
      adopt(ui);
      paint(ui, r);
      drawLinkCard(ui, "quest", links);
    },
    draw(ui: CanvasUI) {
      adopt(ui);
      const w = Math.min(860, ui.width - 16),
        h = Math.min(540, ui.height - 76),
        rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("quests")) manager.open("quests", rect);
      manager.draw(
        [
          {
            id: "quests",
            title: "Quests",
            icon: iconPainter("task-list"),
            rect,
            minimumWidth: 320,
            minimumHeight: 360,
            minimizable: false,
            maximizable: false,
            onClose: actions.close,
            draw: ({ viewport }) => {
              paint(ui, viewport);
              return viewport.h;
            },
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
      drawLinkCard(ui, "quest", links);
    },
  };
}

/** What somebody has to press who has never played, by where they are. */
export const lessonKeys = (at: {
  readonly helm: boolean;
  /** The deck is in the picture, not the ship from outside. */
  readonly deck: boolean;
  /** No station has been asked yet, and one can be called. */
  readonly call?: boolean;
  /** At the berth: there is nothing left to fly. */
  readonly docked?: boolean;
  /** The station moves the ship, into its berth or out of it: no key does anything. */
  readonly held?: boolean;
  /** The station can fly the ship in, or does so. Then any flight key takes over, so none is named. */
  readonly control?: "offered" | "flies";
}): readonly (readonly [actions: readonly ActionId[], does: string])[] =>
  at.helm && at.docked
    ? [[["interact"], "Leave the helm"]]
    : at.helm && at.held
      ? []
      : at.helm
        ? [
            ...(at.deck ? ([[["view"], "Look outside"]] as const) : []),
            ...(at.call ? ([[["comms"], "Call the station"]] as const) : []),
            ...(at.control === "offered"
              ? ([[["interact"], "Dock for me"]] as const)
              : []),
            ...(at.control === "flies"
              ? []
              : ([
                  [["forward", "back"], "Forward, back"],
                  [["left", "right"], "Turn"],
                ] as const)),
            ...(at.deck ? [] : ([[["view"], "Look inside"]] as const)),
          ]
        : [
            [["forward", "left", "back", "right"], "Walk"],
            [["interact"], "Use"],
          ];

/** Changes when the tracker or the notice has to be painted again, also while nothing else happens. */
export const questRevision = (
  quests: readonly QuestView[],
  notice?: QuestNoticeView,
) =>
  [
    notice && `${notice.title}:${notice.detail}`,
    ...quests
      .filter((q) => q.tracked)
      .map(({ id, steps, ready, failed, leftS, idea }) =>
        [
          idea ? steps[0]?.text : id,
          steps.map((s) => `${s.done}${s.have}`).join(),
          ready,
          failed,
          leftS !== undefined && Math.floor(leftS),
        ].join(":"),
      ),
  ].join("|");
/** The followed quests at the edge of the screen: the name and what is next, nothing more. A small
 * screen has room for `most` of them. The first job shows `keys` too. */
export function drawQuestTracker(
  ui: CanvasUI,
  r: Rect,
  quests: readonly QuestView[],
  most = 3,
  keys: ReturnType<typeof lessonKeys> = [],
) {
  const LINE = 18,
    KEY = 29;
  let y = r.y;
  for (const q of quests.filter((q) => q.tracked).slice(0, most)) {
    const step = q.ready || q.failed ? undefined : q.steps.find((s) => !s.done),
      left = q.failed ? undefined : q.leftS,
      count = step?.of ? `${step.have ?? 0} / ${step.of}` : "",
      side = count ? textWidth(ui, count, 14) + 10 : 0,
      { lines } = clampLines(
        ui,
        step?.text ?? stateOf(q).text,
        r.w - 28 - side,
        3,
        14,
        "label",
      );
    if (q.idea) {
      const h = 18 + lines.length * LINE;
      drawPlate(
        ui,
        { x: r.x, y, w: r.w, h },
        { accent: palette.line, passive: true },
      );
      lines.forEach((line, i) =>
        drawText(ui, line, r.x + 14, y + 9 + i * LINE, {
          size: 14,
          color: palette.muted,
        }),
      );
      y += h + 8;
      continue;
    }
    const tone = q.failed
        ? palette.red
        : q.ready
          ? palette.green
          : palette.text,
      caps = q.lesson ? keys : [],
      text = 40 + (lines.length + (left === undefined ? 0 : 1)) * LINE,
      h = text + (caps.length && caps.length * KEY + 5);
    drawPlate(
      ui,
      { x: r.x, y, w: r.w, h },
      {
        accent: q.ready || q.failed ? tone : palette.gold,
        passive: true,
      },
    );
    drawText(ui, q.name, r.x + 14, y + 8, {
      name: true,
      size: 16,
      color: palette.gold,
      width: r.w - 26,
      least: 13,
    });
    lines.forEach((line, i) =>
      drawText(ui, line, r.x + 14, y + 31 + i * LINE, {
        size: 14,
        color: tone,
      }),
    );
    if (left !== undefined)
      drawText(ui, timeLeft(left), r.x + 14, y + 31 + lines.length * LINE, {
        size: 14,
        color: timeColor(left),
      });
    if (count)
      drawText(ui, count, r.x + r.w - 12, y + 31, {
        size: 14,
        align: "right",
        color: palette.gold,
      });
    caps.forEach(([actions, does], i) => {
      const x = r.x + 14,
        at = y + text + i * KEY,
        // The stick of a gamepad moves, whatever its buttons do.
        hints =
          ui.inputModality === "gamepad" && actions.length > 1
            ? [{ pad: "ls" } as const]
            : actions.map((action) => ({ action }));
      let used = 0;
      for (const hint of hints)
        used += drawInputHint(ui, x + used, at, hint, { size: 24 }) + 5;
      used -= 5;
      drawText(ui, does, x + used + 10, at + 4, {
        size: 14,
        color: palette.muted,
        width: r.w - 38 - used,
      });
    });
    y += h + 8;
  }
  return y - r.y;
}

export interface QuestNoticeView {
  readonly title: string;
  readonly detail: string;
  /** On the clock of `performance.now()`. */
  readonly until: number;
}
export const QUEST_NOTICE_H = 60;
/** "Step done" and what comes next, for a few seconds. */
export function drawQuestNotice(
  ui: CanvasUI,
  r: Rect,
  { title, detail, until }: QuestNoticeView,
) {
  drawPlate(ui, r, { accent: palette.green, passive: true });
  drawIcon(ui, { x: r.x + 14, y: r.y + 17, w: 26, h: 26 }, "check", {
    color: palette.green,
    weight: 1.3,
  });
  const w = r.w - 64;
  drawText(ui, title, r.x + 52, r.y + (detail ? 10 : 20), {
    size: 17,
    width: w,
  });
  if (detail)
    drawText(ui, detail, r.x + 52, r.y + 34, {
      size: 14,
      color: palette.gold,
      width: w,
    });
  ui.wake(Math.max(50, until - performance.now()));
}
