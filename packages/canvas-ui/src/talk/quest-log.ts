import { createScrollArea } from "../kit/data/scroll-area";
import { drawButton } from "../kit/display/button";
import { drawEmptyState, drawSurface } from "../kit/display/card";
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { controlHeight } from "../kit/display/layout";
import { drawKeyCaps } from "../kit/forms/settings";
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
}
export interface QuestLogView {
  readonly quests: readonly QuestView[];
  readonly limit: number;
  readonly pending: boolean;
  readonly connected: boolean;
}
export interface QuestLogActions {
  track(id: string): void;
  show(id: string): void;
  abandon(id: string): void;
  close(): void;
}

const ROW = 62;
const stateOf = (q: QuestView) => {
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
        [`Level ${q.level} · ${nameText(q.giver)}`, nameText(q.place)]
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
    const sure = asking === q.id,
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
      sure ? (r.w < 420 ? "Confirm" : "Yes, give it up") : "Give up",
      2,
      () => {
        if (sure) actions.abandon(q.id);
        asking = sure ? "" : q.id;
        ui.invalidate();
      },
      {
        variant: sure ? "danger" : "ghost",
        pending: view.pending,
        description: sure ? "Yes, give up this quest" : undefined,
      },
    );
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read(),
      { quests } = view;
    links = [];
    if (!quests.length) {
      drawEmptyState(ui, "quests-none", r, {
        icon: "task-list",
        title: "No quests",
        detail: "Talk to people. Some of them need help.",
      });
      return;
    }
    const q = quests.find((q) => q.id === chosen) ?? quests[0]!,
      side = r.w >= 620,
      listW = side ? Math.min(300, r.w * 0.38) : r.w,
      listH = side
        ? r.h
        : Math.min(
            24 + quests.length * (ROW + 8),
            Math.max(24 + ROW + 8, r.h * 0.36),
          );
    drawText(ui, `${quests.length} of ${view.limit}`, r.x + 2, r.y, {
      size: 14,
      color: palette.muted,
    });
    list.draw({ x: r.x, y: r.y + 24, w: listW, h: listH - 24 }, (v) => {
      quests.forEach((item, i) =>
        drawRow(
          ui,
          { x: v.x, y: v.y + i * (ROW + 8), w: v.w - 2, h: ROW },
          item,
          item === q,
        ),
      );
      return { h: quests.length * (ROW + 8) - 8 };
    });
    drawDetail(
      ui,
      side
        ? { x: r.x + listW + 22, y: r.y, w: r.w - listW - 22, h: r.h }
        : { x: r.x, y: r.y + listH + 12, w: r.w, h: r.h - listH - 12 },
      q,
      view,
    );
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

/** The keys somebody needs who has never played, by where they are. */
export const lessonKeys = (at: {
  readonly helm: boolean;
  /** The deck is in the picture, not the ship from outside. */
  readonly deck: boolean;
}): readonly (readonly [keys: string, does: string])[] =>
  at.helm
    ? [
        ["KeyW+KeyS", "Forward, back"],
        ["KeyA+KeyD", "Turn"],
        ["Tab", at.deck ? "Look outside" : "Look inside"],
      ]
    : [
        ["KeyW+KeyA+KeyS+KeyD", "Walk"],
        ["KeyE", "Use"],
      ];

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
    const step = q.ready ? undefined : q.steps.find((s) => !s.done),
      count = step?.of ? `${step.have ?? 0} / ${step.of}` : "",
      side = count ? textWidth(ui, count, 14) + 10 : 0,
      { lines } = clampLines(
        ui,
        step?.text ?? stateOf(q).text,
        r.w - 28 - side,
        2,
        14,
        "label",
      ),
      caps = q.lesson ? keys : [],
      text = 40 + lines.length * LINE,
      h = text + (caps.length && caps.length * KEY + 5);
    drawPlate(
      ui,
      { x: r.x, y, w: r.w, h },
      { accent: q.ready ? palette.green : palette.gold, passive: true },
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
        color: q.ready ? palette.green : palette.text,
      }),
    );
    if (count)
      drawText(ui, count, r.x + r.w - 12, y + 31, {
        size: 14,
        align: "right",
        color: palette.gold,
      });
    caps.forEach(([binding, does], i) => {
      const x = r.x + 14,
        at = y + text + i * KEY,
        used = drawKeyCaps(ui, x, at, binding);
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
