import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { boardSheet } from "./board";
import { deckSheet } from "./deck";
import type { Branch, Person } from "./model";
import { phoneSheet } from "./phone";
import { cardSheet, signSheet } from "./cards";
import { starSheet } from "./star";
import { storyCards, storyLine, storyPhone, storySheet } from "./story";

export interface Ask {
  readonly p: Person;
  readonly skill: string;
  readonly q: URLSearchParams;
}
export const sheets: Record<string, (ui: CanvasUI, ask: Ask) => unknown> = {
  star: (ui, { p, skill }) => starSheet(ui, p, skill),
  board: (ui, { p, skill }) => boardSheet(ui, p, skill),
  phone: (ui, { p, skill, q }) =>
    phoneSheet(ui, p, skill, (q.get("branch") ?? "medicine") as Branch),
  card: (ui, { p }) => cardSheet(ui, p),
  signs: (ui) => signSheet(ui),
  cards: (ui, { q }) => storyCards(ui, q.get("story") ?? "medic"),
  line: (ui, { q }) => storyLine(ui, q.get("story") ?? "medic"),
  story: (ui, { q }) => storySheet(ui, q.get("story") ?? "medic"),
  storyphone: (ui, { q }) => storyPhone(ui, q.get("story") ?? "medic"),
  deck: (ui, { p, skill }) => deckSheet(ui, p, skill),
};
