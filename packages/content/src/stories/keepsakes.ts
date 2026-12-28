/** Server-only. The offer, conversation and single award share the same story id. */
import type { Goods, QuestStep, StepQuest } from "@sidereal/scripting/rules";

type Port = "tumbe" | "nelcynda";
type Hand = "fuel-hand" | "plant-hand" | "freight" | "outpost-trader";
export interface Keepsake {
  id: string;
  name: string;
  giver: `${Port}.${Hand}`;
  level: number;
  ask: string;
  summary: string;
  report: string;
  thanks: string;
  steps: QuestStep[];
  minutes?: number;
  gives?: Goods[];
  items: Goods[];
}

export const one = (item: string) => ({ item, count: 1 });
export function keepsakeQuests(
  jobs: readonly Keepsake[],
): Record<string, StepQuest> {
  return Object.fromEntries(
    jobs.map(
      ({ id, name, giver, level, summary, steps, items, gives, minutes }) => [
        id,
        {
          name,
          giver,
          level,
          summary,
          ...(minutes && { minutes }),
          ...(gives && { gives }),
          steps: steps.map((step, index) => ({
            ...step,
            id: `task-${index + 1}`,
            hidden: index > 0,
          })),
          reward: { items },
        },
      ],
    ),
  );
}
export function keepsakeTalks(jobs: readonly Keepsake[], person: string) {
  return jobs
    .filter((q) => q.giver === person)
    .map((q) => ({
      quest: q.id,
      level: q.level,
      ask: q.ask,
      offer: q.summary,
      accept: "I’ll do it.",
      report: q.report,
      thanks: q.thanks,
      note: `kept-${q.id}`,
    }));
}

export function atPort(plan: Port) {
  return {
    visit: (
      room: string,
      text: string,
      seconds: number,
      take?: string,
    ): QuestStep => ({
      id: room,
      kind: "visit",
      place: `${plan}.${room}`,
      text,
      seconds,
      ...(take && { takes: one(take) }),
    }),
    talk: (who: Hand, text: string, take?: string): QuestStep => ({
      id: who,
      kind: "talk",
      person: `${plan}.${who}`,
      text,
      ...(take && { takes: one(take) }),
    }),
    buy: (item: string, text: string): QuestStep => ({
      id: item,
      kind: "buy",
      item,
      count: 1,
      text,
      leads: `person:${plan}.outpost-trader`,
    }),
    mine: (item: string, count: number, text: string): QuestStep => ({
      id: item,
      kind: "deed",
      deed: "mine",
      item,
      count,
      text,
    }),
    salvage: (count: number, text: string): QuestStep => ({
      id: "wreck",
      kind: "deed",
      deed: "salvage",
      count,
      text,
    }),
    fly: (to: Port, text: string): QuestStep => ({
      id: "fly",
      kind: "until",
      when: { is: "on-station", station: to },
      leads: `station:${to}`,
      text,
    }),
  };
}
