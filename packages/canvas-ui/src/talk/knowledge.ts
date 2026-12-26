/**
 * What a character has learned (#1783), as the quest window shows it: facts about one thing with where they
 * come from, and leads, which are places to look at. The server sends only what was learned.
 */
import { drawIcon, type KitIcon } from "../kit/display/icon";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import { type CanvasUI, palette } from "../toolkit";

export type TopicKind =
  "place" | "ship" | "person" | "group" | "goods" | "danger";
/** How sure it is: heard somewhere, from somebody who should know, or seen by the character. */
export type Sureness = "rumour" | "likely" | "certain";
export interface FactView {
  readonly id: string;
  readonly text: string;
  /** "Overheard in the Wharf, Keystone". */
  readonly source: string;
  /** "2 h ago". */
  readonly when: string;
  readonly sure: Sureness;
  /** Things may have changed since then. */
  readonly old?: boolean;
  /** Learned since the window was open last. */
  readonly fresh?: boolean;
}
export interface TopicView {
  readonly id: string;
  readonly name: string;
  readonly kind: TopicKind;
  readonly facts: readonly FactView[];
  /** The lead that these facts have added up to. */
  readonly lead?: string;
}
/** open: worth a look. found: something was there. gone: nothing is there any more. crossed: put away. */
export type LeadState = "open" | "found" | "gone" | "crossed";
export interface LeadView {
  readonly id: string;
  readonly name: string;
  readonly kind: TopicKind;
  readonly state: LeadState;
  /** What to do about it, in one or two sentences. */
  readonly text: string;
  /** "An area of 6 km near Keystone". */
  readonly area: string;
  readonly facts: readonly FactView[];
  /** So many more would make the area smaller. */
  readonly missing: number;
  readonly tracked: boolean;
  /** The chart of this system can show it. */
  readonly map: boolean;
}

export const TOPIC_KINDS: Readonly<
  Record<TopicKind, { label: string; icon: KitIcon; color: string }>
> = {
  place: { label: "Places", icon: "planet", color: palette.blue },
  ship: { label: "Ships", icon: "freighter", color: palette.text },
  person: { label: "People", icon: "user", color: palette.green },
  group: { label: "Groups", icon: "users", color: palette.gold },
  goods: { label: "Goods and prices", icon: "crate", color: palette.gold },
  danger: { label: "Dangers", icon: "warning", color: palette.red },
};
/** The colour of leads, here and on the map: no other mark has it. */
export const LEAD_COLOR = "#5ff0b4";
export const SURE: Readonly<Record<Sureness, { label: string; dots: number }>> =
  {
    rumour: { label: "Rumour", dots: 1 },
    likely: { label: "Likely", dots: 2 },
    certain: { label: "Certain", dots: 3 },
  };
/** One to three filled dots and the word for them. Returns the width. */
export function drawSureness(
  ui: CanvasUI,
  x: number,
  y: number,
  sure: Sureness,
) {
  const { label, dots } = SURE[sure],
    c = ui.ctx;
  for (let i = 0; i < 3; i++) {
    c.beginPath();
    c.arc(x + 4 + i * 11, y + 9, 3.5, 0, Math.PI * 2);
    c.fillStyle = i < dots ? LEAD_COLOR : alpha(palette.muted, 0.3);
    c.fill();
  }
  drawText(ui, label, x + 38, y, { size: 14, color: LEAD_COLOR });
  return 38 + textWidth(ui, label, 14);
}
/** One fact: what it says, and under it where it comes from. Returns the height. */
export function drawFact(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  fact: FactView,
) {
  const lines = clampLines(ui, fact.text, w - 16, 5, 16, "body").lines,
    top = y;
  lines.forEach((line, i) =>
    drawText(ui, line, x + 14, y + i * 21, { size: 16, face: "body" }),
  );
  y += lines.length * 21 + 3;
  const from = clampLines(
    ui,
    `${fact.source}, ${fact.when}${fact.old ? ". May have changed" : ""}`,
    w - 16,
    2,
    14,
    "label",
  ).lines;
  from.forEach((line, i) =>
    drawText(ui, line, x + 14, y + i * 18, {
      size: 14,
      color: fact.old ? palette.gold : palette.muted,
    }),
  );
  y += from.length * 18;
  ui.ctx.fillStyle = fact.fresh ? LEAD_COLOR : alpha(palette.blue, 0.5);
  ui.ctx.fillRect(x, top + 2, 3, y - top - 4);
  return y - top + 14;
}
export const surestOf = (facts: readonly FactView[]): Sureness =>
  facts.some((f) => f.sure === "certain")
    ? "certain"
    : // Two people who say the same are more than a rumour.
      facts.some((f) => f.sure === "likely") || facts.length > 1
      ? "likely"
      : "rumour";
export const leadLine = (lead: LeadView) =>
  ({
    open: { text: lead.area, color: palette.muted },
    found: { text: "Found", color: palette.green },
    gone: { text: "Nothing there any more", color: palette.muted },
    crossed: { text: "Crossed off", color: palette.muted },
  })[lead.state];
export const topicLine = (topic: TopicView) =>
  `${topic.facts.length} ${topic.facts.length === 1 ? "fact" : "facts"} · ${SURE[surestOf(topic.facts)].label}`;
export const drawKindIcon = (
  ui: CanvasUI,
  x: number,
  y: number,
  kind: TopicKind,
  color?: string,
) =>
  drawIcon(ui, { x, y, w: 26, h: 26 }, TOPIC_KINDS[kind].icon, {
    color: color ?? TOPIC_KINDS[kind].color,
  });
/** For a screen reader and for the row of the list. */
export const topicLabel = (topic: TopicView) =>
  `${nameText(topic.name)}. ${topicLine(topic)}`;
