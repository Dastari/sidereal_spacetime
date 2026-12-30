import { createScrollArea } from "../kit/data/scroll-area";
import { drawButton, drawIconButton } from "../kit/display/button";
import { drawEmptyState } from "../kit/display/card";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { controlHeight } from "../kit/display/layout";
import {
  drawSeparator,
  nameLines,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import { interaction, plate, press } from "../kit/overlays/parts";
import { drawTabs } from "../kit/overlays/tabs";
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
import {
  drawFact,
  drawKindIcon,
  drawSureness,
  type FactView,
  LEAD_COLOR,
  leadLine,
  type LeadView,
  surestOf,
  TOPIC_KINDS,
  type TopicKind,
  topicLine,
  type TopicView,
} from "./knowledge";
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
  /** Its next place can be shown: a way on this station, or a point on the chart. */
  readonly way: boolean;
  /** That is a point on the chart. */
  readonly map?: boolean;
  /** The station where its giver is. */
  readonly station?: string;
  /** "Taken 20 min ago". */
  readonly taken?: string;
  /** The marker leads to this one. */
  readonly leads?: boolean;
  /** Rounded remaining distance on the station route that is lit. */
  readonly routeLength?: string;
  /** The first job of a new player: the keys of the moment stand under it. */
  readonly lesson?: boolean;
  /** Seconds left to do it, where there is a limit. */
  readonly leftS?: number;
  /** Why it failed, in words. It can be taken again. */
  readonly failed?: string;
  /** Its giver does not have it any more. */
  readonly gone?: boolean;
  /** A lead that is followed: an area to look at. */
  readonly search?: boolean;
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
/** One that is over, one row for each quest however often it was done. */
export interface QuestPastView {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly giver: string;
  readonly place: string;
  readonly state: "done" | "failed" | "given-up";
  /** "2 h ago". */
  readonly when: string;
  readonly times: number;
  readonly parts: readonly TalkPart[];
  readonly reward: QuestReward;
  /** "Can be taken again", or when. */
  readonly again?: string;
}
export type LogTab = "open" | "leads" | "knowledge" | "finished";
export interface QuestLogView {
  readonly quests: readonly QuestView[];
  readonly past?: readonly QuestPastView[];
  readonly leads?: readonly LeadView[];
  readonly topics?: readonly TopicView[];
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
  /** Leads are followed like quests, shown on the chart, and crossed off or taken up again. */
  trackLead?(id: string): void;
  showLead?(id: string): void;
  crossLead?(id: string): void;
  close(): void;
}

const ROW = 62,
  /** The line above a group. */
  HEAD = 34,
  GAP = 4;
export const timeLeft = (s: number) =>
  s >= 3600
    ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min left`
    : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")} left`;
/** The last minute is red. */
export const timeColor = (s: number) => (s < 60 ? palette.red : palette.gold);
export const stateOf = (q: QuestView) => {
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
  drawIcon(
    ui,
    { x, y: y - 1, w: box, h: box },
    s.done ? "check" : "chevron-right",
    {
      color: s.done ? palette.green : palette.blue,
      weight: 1.3,
    },
  );
  const count = s.of ? `${s.done ? s.of : (s.have ?? 0)} / ${s.of}` : "",
    side = count ? textWidth(ui, count, size) + 12 : 0,
    lines = clampLines(
      ui,
      s.text,
      w - box - 10 - side,
      Infinity,
      size,
      "label",
    ).lines;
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
  return lines.length * (size + 4) + 10;
}

type Entry =
  | { kind: "head"; id: string; label: string }
  | { kind: "quest"; id: string; quest: QuestView }
  | { kind: "work"; id: string; work: QuestWorkView }
  | { kind: "lead"; id: string; lead: LeadView }
  | { kind: "topic"; id: string; topic: TopicView }
  | { kind: "past"; id: string; past: QuestPastView };
type Item = Exclude<Entry, { kind: "head" }>;
const PAST = {
  done: { text: "Finished", icon: "check", color: palette.green },
  failed: { text: "Failed", icon: "close", color: palette.red },
  "given-up": { text: "Given up", icon: "undo", color: palette.muted },
} as const;
const pastLine = ({ state, when, times }: QuestPastView) =>
  `${PAST[state].text} ${when}${state === "done" && times > 1 ? ` · ${times} times` : ""}`;

/** What stands in the list of a tab, in groups. A group without anything has no line. */
export function logEntries(view: QuestLogView, tab: LogTab): Entry[] {
  const group = <T extends { readonly id: string }>(
    label: string,
    all: readonly T[],
    entry: (one: T) => Entry,
  ): Entry[] =>
    all.length ? [{ kind: "head", id: label, label }, ...all.map(entry)] : [];
  const { quests, work = [], leads = [], topics = [], past = [] } = view;
  if (tab === "open") {
    const quest = (one: QuestView): Entry => ({
        kind: "quest",
        id: one.id,
        quest: one,
      }),
      open = quests.filter((q) => !q.failed);
    return [
      ...group(
        "Followed",
        // The one that the marker leads to stands first.
        open
          .filter((q) => q.tracked)
          .sort((a, b) => Number(!!b.leads) - Number(!!a.leads)),
        quest,
      ),
      ...group(
        "Not followed",
        open.filter((q) => !q.tracked),
        quest,
      ),
      ...group(
        "Failed",
        quests.filter((q) => q.failed),
        quest,
      ),
      ...group("Work on this station", work, (one) => ({
        kind: "work",
        id: one.id,
        work: one,
      })),
    ];
  }
  if (tab === "leads") {
    const lead = (one: LeadView): Entry => ({
        kind: "lead",
        id: one.id,
        lead: one,
      }),
      open = leads.filter((l) => l.state === "open");
    return [
      ...group("Worth a look", open, lead),
      ...group(
        "Over",
        leads.filter((l) => l.state !== "open"),
        lead,
      ),
    ];
  }
  if (tab === "knowledge")
    return (Object.keys(TOPIC_KINDS) as TopicKind[]).flatMap((kind) =>
      group(
        TOPIC_KINDS[kind].label,
        topics.filter((t) => t.kind === kind),
        (topic) => ({ kind: "topic", id: topic.id, topic }),
      ),
    );
  const row = (one: QuestPastView): Entry => ({
    kind: "past",
    id: `past:${one.id}`,
    past: one,
  });
  return [
    ...group(
      "Finished",
      past.filter((q) => q.state === "done"),
      row,
    ),
    ...group(
      "Failed or given up",
      past.filter((q) => q.state !== "done"),
      row,
    ),
  ];
}
const NOTHING: Readonly<Record<LogTab, { title: string; detail: string }>> = {
  open: {
    title: "No quests",
    detail: "Talk to people. Some of them need help.",
  },
  leads: {
    title: "No leads",
    detail:
      "Read screens and notes, and listen to people. What you learn about one thing can add up to a place to look at.",
  },
  knowledge: {
    title: "Nothing learned yet",
    detail:
      "Read screens and notes, and listen to people. What they tell is kept here.",
  },
  finished: {
    title: "Nothing finished yet",
    detail: "Quests that are over stand here.",
  },
};

/** The quests of the player and what they know: a list, and everything about the chosen one. */
export function createQuestLog(
  read: () => QuestLogView,
  actions: QuestLogActions,
  /** Where it opens. */
  at: { readonly tab?: LogTab; readonly id?: string } = {},
) {
  let owner: CanvasUI | undefined,
    manager: ReturnType<typeof createWindowManager>,
    list: ReturnType<typeof createScrollArea>,
    detail: ReturnType<typeof createScrollArea>,
    tab: LogTab = at.tab ?? "open",
    chosen = at.id ?? "",
    asking = "";
  let links: Parameters<typeof drawLinkCard>[2] = [];

  /** An icon, a name, a line under it, and the eye of what can be followed. */
  function drawRow(
    ui: CanvasUI,
    r: Rect,
    item: Item,
    selected: boolean,
    connected: boolean,
  ) {
    const id = `quest-row-${item.id}`,
      { name, line, color, mark, follow } = rowOf(ui, item);
    plate(ui, r, { ...interaction(ui, id), selected });
    mark({ x: r.x + 12, y: r.y + 18, w: 26, h: 26 });
    const side = follow ? (ui.phone ? 56 : 40) : 0;
    const width = r.w - 58 - side,
      whole = textWidth(ui, line, 14) <= width,
      lines = whole
        ? [line]
        : clampLines(ui, line, width, 2, 13, "label").lines;
    drawText(ui, name, r.x + 50, r.y + (whole ? 11 : 6), {
      name: true,
      size: 17,
      width,
      least: 14,
    });
    lines.forEach((one, i) =>
      drawText(ui, one, r.x + 50, r.y + (whole ? 35 : 26 + i * 16), {
        size: whole ? 14 : 13,
        color,
        width,
      }),
    );
    press(
      ui,
      id,
      r,
      {
        role: "button",
        label: `${nameText(name)}. ${line}`,
        selected,
      },
      () => {
        chosen = item.id;
        detail.scrollTo({ y: 0 });
        asking = "";
        ui.invalidate();
      },
    );
    // After the row, so that it lies over it.
    if (follow)
      drawIconButton(
        ui,
        `quest-eye-${item.id}`,
        follow.on ? "eye" : "eye-off",
        follow.on
          ? `Stop following ${nameText(name)}`
          : `Follow ${nameText(name)}`,
        ui.phone
          ? { x: r.x + r.w - 52, y: r.y + (r.h - 48) / 2, w: 48, h: 48 }
          : { x: r.x + r.w - 44, y: r.y + (r.h - 38) / 2, w: 38, h: 38 },
        follow.press,
        {
          variant: "ghost",
          bare: true,
          selected: follow.on,
          disabled: !connected,
        },
      );
  }
  function rowOf(ui: CanvasUI, item: Item) {
    const icon = (which: KitIcon, color: string) => (r: Rect) =>
      drawIcon(ui, r, which, { color });
    switch (item.kind) {
      case "quest": {
        const q = item.quest,
          { text, color } = stateOf(q),
          { faction } = q;
        return {
          name: q.name,
          line: text,
          color,
          mark: faction
            ? (r: Rect) =>
                drawFactionEmblem(
                  ui,
                  { x: r.x - 4, y: r.y - 4, w: 34, h: 34 },
                  faction.emblem,
                  faction.color,
                )
            : icon("task-list", palette.gold),
          follow: q.failed
            ? undefined
            : { on: q.tracked, press: () => actions.track(q.id) },
        };
      }
      case "work":
        return {
          name: item.work.giver,
          line: nameText(item.work.place),
          color: palette.muted,
          mark: icon("task-list", palette.gold),
        };
      case "lead": {
        const { lead } = item,
          { text, color } = leadLine(lead);
        return {
          name: lead.name,
          line: text,
          color,
          mark: icon(
            "search",
            lead.state === "open" ? LEAD_COLOR : palette.muted,
          ),
          follow:
            lead.state === "open"
              ? { on: lead.tracked, press: () => actions.trackLead?.(lead.id) }
              : undefined,
        };
      }
      case "topic": {
        const { topic } = item,
          fresh = topic.facts.some((f) => f.fresh);
        return {
          name: topic.name,
          line: `${fresh ? "New · " : ""}${topicLine(topic)}`,
          color: fresh ? LEAD_COLOR : palette.muted,
          mark: (r: Rect) => drawKindIcon(ui, r.x, r.y, topic.kind),
        };
      }
      case "past": {
        const { past } = item,
          { icon: sign, color } = PAST[past.state];
        return {
          name: past.name,
          line: pastLine(past),
          color: palette.muted,
          mark: icon(sign, color),
        };
      }
    }
  }

  /** Name and one line under it. Returns where the rest begins. */
  function drawHead(
    ui: CanvasUI,
    v: Rect,
    name: string,
    line: string,
    color: string = palette.blue,
  ) {
    const title = nameLines(ui, name, v.w, 2, ui.phone ? 24 : 27);
    let y = v.y;
    for (const part of title.lines) {
      drawText(ui, part, v.x, y, { size: title.size });
      y += title.size + 4;
    }
    y += 4;
    for (const part of clampLines(ui, line, v.w, Infinity, 15, "label").lines) {
      drawText(ui, part, v.x, y, { size: 15, color });
      y += 20;
    }
    return y + 14;
  }
  function drawSection(ui: CanvasUI, v: Rect, y: number, label: string) {
    drawText(ui, label, v.x, y, { size: 18, color: palette.blue });
    return y + 28;
  }
  const drawWords = (
    ui: CanvasUI,
    v: Rect,
    y: number,
    text: string,
    color: string = palette.text,
  ) => {
    const { lines } = clampLines(ui, text, v.w, 6, 16, "label");
    lines.forEach((line, i) =>
      drawText(ui, line, v.x, y + i * 20, { size: 16, color }),
    );
    return y + lines.length * 20 + 10;
  };
  const drawParts = (
    ui: CanvasUI,
    v: Rect,
    y: number,
    parts: readonly TalkPart[],
  ) => {
    const text = layoutLinkText(ui, parts, v.w, 16);
    links = text.links;
    drawLinkText(ui, "quest", text, v.x, y, Infinity, detail.viewport);
    return y + linkTextHeight(text) + 14;
  };
  const drawFacts = (
    ui: CanvasUI,
    v: Rect,
    y: number,
    facts: readonly FactView[],
  ) => facts.reduce((at, fact) => at + drawFact(ui, v.x, at, v.w, fact), y);

  /** What is written about the chosen one; the buttons stand under it. */
  function drawAbout(ui: CanvasUI, v: Rect, item: Item): number {
    switch (item.kind) {
      case "quest": {
        const q = item.quest;
        let y = drawHead(
          ui,
          v,
          q.name,
          [
            `Level ${q.level} · ${nameText(q.giver)}`,
            nameText(q.place),
            q.station && nameText(q.station),
            (q.leftS === undefined || q.failed) && q.taken,
          ]
            .filter(Boolean)
            .join(", "),
          q.faction?.color,
        );
        // A deadline and the person waiting for a hand-in must survive a long
        // station name, even when the list has been replaced by phone detail.
        if (q.leftS !== undefined && !q.failed)
          y = drawWords(ui, v, y, timeLeft(q.leftS), timeColor(q.leftS));
        if (q.ready && !q.failed)
          y = drawWords(ui, v, y, stateOf(q).text, palette.green);
        if (q.failed)
          y = drawWords(
            ui,
            v,
            y,
            q.gone
              ? stateOf(q).text
              : `${stateOf(q).text} ${nameText(q.giver)} gives it to you again.`,
            palette.red,
          );
        y = drawParts(ui, v, y, q.parts);
        y = drawSection(ui, v, y + 4, "Objectives");
        for (const step of q.steps) y += drawStep(ui, v.x, y, v.w, step);
        y = drawSection(ui, v, y + 8, "Rewards");
        return y + drawReward(ui, { ...v, y, h: 0 }, q.reward) + 6;
      }
      case "work": {
        const { giver, place, name } = item.work,
          y = drawHead(ui, v, giver, nameText(place));
        return drawWords(
          ui,
          v,
          y,
          `Has work for you: ${nameText(name)}. Talk to them to hear what it is and what it pays.`,
        );
      }
      case "lead": {
        const { lead } = item,
          { text, color } = leadLine(lead);
        let y = drawHead(
          ui,
          v,
          lead.name,
          text,
          lead.state === "open" ? LEAD_COLOR : color,
        );
        drawSureness(ui, v.x, y, surestOf(lead.facts));
        y = drawWords(ui, v, y + 30, lead.text);
        if (lead.state === "open" && lead.missing)
          y = drawWords(
            ui,
            v,
            y,
            "If you learn more about it, the area gets smaller.",
            palette.muted,
          );
        return drawFacts(
          ui,
          v,
          drawSection(ui, v, y + 4, "What you know about it"),
          lead.facts,
        );
      }
      case "topic": {
        const { topic } = item,
          y = drawHead(ui, v, topic.name, TOPIC_KINDS[topic.kind].label);
        drawSureness(ui, v.x, y, surestOf(topic.facts));
        return drawFacts(ui, v, y + 34, topic.facts);
      }
      case "past": {
        const { past } = item;
        let y = drawHead(
          ui,
          v,
          past.name,
          [
            `Level ${past.level} · ${nameText(past.giver)}`,
            nameText(past.place),
          ]
            .filter(Boolean)
            .join(", "),
        );
        y = drawWords(ui, v, y, pastLine(past), PAST[past.state].color);
        y = drawParts(ui, v, y, past.parts);
        y = drawSection(
          ui,
          v,
          y,
          past.state === "done" ? "Base reward" : "Rewards",
        );
        y += drawReward(ui, { ...v, y, h: 0 }, past.reward) + 10;
        return past.again
          ? drawWords(ui, v, y, past.again, palette.muted)
          : y + 6;
      }
    }
  }

  interface Key {
    id: string;
    label: string;
    /** On a narrow screen. */
    short?: string;
    press: () => void;
    options?: Parameters<typeof drawButton>[5];
  }
  function keysOf(ui: CanvasUI, item: Item, view: QuestLogView): Key[] {
    const ask = (id: string, sure: () => void) => () => {
      if (asking === id) sure();
      asking = asking === id ? "" : id;
      ui.invalidate();
    };
    switch (item.kind) {
      case "quest": {
        const q = item.quest,
          sure = asking === q.id || !!q.failed;
        return [
          {
            id: "track",
            label: q.tracked ? "Following" : "Follow",
            press: () => actions.track(q.id),
            options: {
              icon: q.tracked ? "eye" : "eye-off",
              selected: q.tracked,
              variant: "secondary",
            },
          },
          {
            id: "show",
            label: q.map ? "Show on map" : "Show the way",
            short: q.map ? "Map" : "Show route",
            press: () => actions.show(q.id),
            options: {
              icon: q.map ? "star-map" : "map-pin",
              variant: "primary",
              ...(!q.way && {
                disabled: true,
                reason: "Nothing to show for this step",
              }),
            },
          },
          {
            id: "abandon",
            label: q.failed ? "Put away" : sure ? "Yes, give it up" : "Give up",
            short: q.failed ? "Put away" : sure ? "Confirm" : "Give up",
            press: q.failed
              ? () => actions.abandon(q.id)
              : ask(q.id, () => actions.abandon(q.id)),
            options: {
              variant: q.failed ? "secondary" : sure ? "danger" : "ghost",
              bare: !sure,
              pending: view.pending,
              description:
                sure && !q.failed ? "Yes, give up this quest" : undefined,
            },
          },
        ];
      }
      case "work":
        return [
          {
            id: "visit",
            label: "Show the way",
            press: () => actions.visit?.(item.work.id),
            options: {
              icon: "map-pin",
              variant: "primary",
              ...(!item.work.way && {
                disabled: true,
                reason: "No way on foot from here",
              }),
            },
          },
        ];
      case "lead": {
        const { lead } = item,
          open = lead.state === "open",
          map: Key = {
            id: "lead-map",
            label: "Show on map",
            short: "Map",
            press: () => actions.showLead?.(lead.id),
            options: {
              icon: "star-map",
              variant: "secondary",
              ...(!lead.map && {
                disabled: true,
                reason: "In another star system",
              }),
            },
          },
          cross: Key = {
            id: "lead-cross",
            label: open ? "Cross off" : "Take up again",
            short: open ? "Cross off" : "Again",
            press: () => actions.crossLead?.(lead.id),
            options: { variant: "ghost", pending: view.pending },
          };
        return open
          ? [
              {
                id: "lead-track",
                label: lead.tracked ? "Following" : "Follow",
                press: () => actions.trackLead?.(lead.id),
                options: {
                  icon: lead.tracked ? "eye" : "eye-off",
                  selected: lead.tracked,
                  variant: "secondary",
                },
              },
              map,
              cross,
            ]
          : lead.state === "crossed"
            ? [cross]
            : [];
      }
      case "topic": {
        const id = item.topic.lead,
          lead = id && view.leads?.find((l) => l.id === id);
        return lead
          ? [
              {
                id: "topic-lead",
                label: "Open the lead",
                press: () => {
                  tab = "leads";
                  chosen = lead.id;
                  ui.invalidate();
                },
                options: { icon: "search", variant: "secondary" },
              },
            ]
          : [];
      }
      case "past":
        return [];
    }
  }
  function drawDetail(ui: CanvasUI, r: Rect, item: Item, view: QuestLogView) {
    const h = ui.phone ? 48 : controlHeight(ui, "md"),
      keys = keysOf(ui, item, view),
      foot = r.y + r.h - h,
      blocked = !view.connected;
    detail.draw(
      { x: r.x, y: r.y, w: r.w, h: r.h - (keys.length ? h + 12 : 0) },
      (v) => ({
        h: drawAbout(ui, { x: v.x, y: v.y, w: v.w - 6, h: 0 }, item) - v.y,
      }),
    );
    const gap = 10,
      bw = ui.phone
        ? (r.w - gap * (keys.length - 1)) / Math.max(1, keys.length)
        : (r.w - gap * 2) / 3;
    keys.forEach(({ id, label, short, press, options }, i) =>
      drawButton(
        ui,
        `quest-${id}`,
        r.w < 420 ? (short ?? label) : label,
        { x: r.x + i * (bw + gap), y: foot, w: bw, h },
        press,
        {
          ...options,
          ...(r.w < 420 && short && { a11y: { label } }),
          ...(bw < 130 && { icon: undefined, fontSize: 15 }),
          ...(blocked && { disabled: true, reason: "Offline" }),
        },
      ),
    );
  }

  function paint(ui: CanvasUI, r: Rect) {
    const view = read(),
      { quests, leads = [], topics = [], past = [] } = view,
      tabH = ui.phone ? 48 : controlHeight(ui, "md");
    links = [];
    if (ui.phone && chosen) {
      const item = logEntries(view, tab).find(
        (e): e is Item => e.kind !== "head" && e.id === chosen,
      );
      if (item) return drawDetail(ui, r, item, view);
      chosen = asking = "";
    }
    if (ui.phone)
      ui.phone.pageLinks(
        ui,
        "quest-tab",
        r,
        [
          "open",
          ...(view.leads ? ["leads"] : []),
          ...(view.topics ? ["knowledge"] : []),
          "finished",
        ],
        tab,
        (key) => {
          tab = key as LogTab;
          chosen = asking = "";
          list.scrollTo({ y: 0 });
          detail.scrollTo({ y: 0 });
        },
      );
    else
      drawTabs(
        ui,
        "quest-tab",
        { x: r.x, y: r.y, w: r.w, h: tabH },
        {
          value: tab,
          change: (id) => {
            tab = id as LogTab;
            chosen = asking = "";
            list.scrollTo({ y: 0 });
            detail.scrollTo({ y: 0 });
            ui.invalidate();
          },
          items: [
            { id: "open", label: "Open", count: quests.length || undefined },
            ...(view.leads
              ? [
                  {
                    id: "leads",
                    label: "Leads",
                    count:
                      leads.filter((l) => l.state === "open").length ||
                      undefined,
                  },
                ]
              : []),
            ...(view.topics
              ? [
                  {
                    id: "knowledge",
                    label: "Knowledge",
                    count: topics.length || undefined,
                  },
                ]
              : []),
            {
              id: "finished",
              label: "Finished",
              count: past.length || undefined,
            },
          ],
        },
      );
    const body = { ...r, y: r.y + tabH + 12, h: r.h - tabH - 12 },
      entries = logEntries(view, tab),
      items = entries.filter((e): e is Item => e.kind !== "head"),
      item = items.find((e) => e.id === chosen) ?? items[0];
    if (!item) {
      drawEmptyState(ui, "quests-none", body, {
        icon: tab === "open" || tab === "finished" ? "task-list" : "search",
        ...NOTHING[tab],
      });
      return;
    }
    const height = (e: Entry) => (e.kind === "head" ? HEAD : ROW + GAP),
      rows = entries.reduce((sum, e) => sum + height(e), 0),
      side = !ui.phone && body.w >= 620,
      listW = side ? Math.min(330, body.w * 0.38) : body.w,
      listH =
        ui.phone || side
          ? body.h
          : Math.min(rows, Math.max(ROW * 2, body.h * 0.36));
    list.draw({ x: body.x, y: body.y, w: listW, h: listH }, (v) => {
      let y = v.y;
      for (const e of entries) {
        if (e.kind === "head") {
          drawText(ui, e.label, v.x + 2, y + 7, {
            size: 17,
            color: palette.blue,
          });
          if (e.label === "Followed" || e.label === "Not followed") {
            // Said once, where the first group begins.
            if (e === entries[0])
              drawText(
                ui,
                `${quests.filter((q) => !q.failed).length} of ${view.limit} taken`,
                v.x + v.w - 6,
                y + 7,
                { size: 14, align: "right", color: palette.muted },
              );
          }
        } else
          drawRow(
            ui,
            { x: v.x, y, w: v.w - 2, h: ROW },
            e,
            !ui.phone && e.id === item.id,
            view.connected,
          );
        y += height(e);
      }
      return { h: rows };
    });
    if (ui.phone) return;
    if (side)
      drawSeparator(
        ui,
        { x: body.x + listW + 10, y: body.y, w: 1, h: body.h },
        { vertical: true },
      );
    drawDetail(
      ui,
      side
        ? {
            x: body.x + listW + 22,
            y: body.y,
            w: body.w - listW - 22,
            h: body.h,
          }
        : {
            x: body.x,
            y: body.y + listH + 12,
            w: body.w,
            h: body.h - listH - 12,
          },
      item,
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
      if (owner?.phone && chosen) {
        chosen = asking = "";
        owner.invalidate();
      } else actions.close();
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
      const w = Math.min(960, ui.width - 16),
        h = Math.min(600, ui.height - 76),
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
            onClose: () => {
              if (ui.phone && chosen) {
                chosen = asking = "";
                ui.invalidate();
              } else actions.close();
            },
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
