/**
 * What the character knows (#1783): facts and leads for the quest window, areas for the chart, and the thing
 * they read at this moment. The server sends only what they have read or heard, as it was then.
 */
import type {
  BriefingReading,
  ScreenBriefing,
} from "@sidereal/content/screen-briefings";
import { readableOn } from "@sidereal/content/station-readables";
import { ago } from "@sidereal/canvas-ui/chart-memory";
import type { ChartLead } from "@sidereal/canvas-ui";
import {
  createReadingWindow,
  surestOf,
  SURE,
  type FactView,
  type LeadView,
  type ReadingView,
  type Sureness,
  type TopicKind,
  type TopicView,
} from "@sidereal/canvas-ui/talk";
import type { DbConnection } from "@sidereal/net";
import { serverSeconds } from "./station-docking";

type Rows = DbConnection["db"];
type RowOf<K extends "ownKnowledge" | "ownLeads" | "ownReading"> = Parameters<
  Parameters<Rows[K]["onInsert"]>[0]
>[1];
type FactRow = RowOf<"ownKnowledge">;
type LeadRow = RowOf<"ownLeads">;

export interface KnowledgeHost {
  connection(): DbConnection | null;
  /** The character that plays now. */
  who(): string | undefined;
  /** The plan they stand on, for the names of things. */
  plan(): string | undefined;
  systemId(): string | undefined;
  /** Is a lead followed? That is a wish of this browser (quests.ts). */
  follows(topic: string): boolean;
  /** Opens the chart there. */
  chart(lead: LeadRow): boolean;
  /** Something is new: for a sound and a line on the screen. Not for what was known when the game began. */
  onEvent?(event: KnowledgeEvent): void;
  failed(error: unknown): void;
}
export type KnowledgeEvent =
  | { kind: "fact"; name: string; text: string }
  | { kind: "lead"; topic: string; name: string }
  | { kind: "read"; what: "note" | "pad" };

const OLD_S = 6 * 3600;
const km = (m: number) =>
  m < 1000 ? `${Math.round(m / 10) * 10} m` : `${Math.round(m / 100) / 10} km`;

/** What a wall screen shows, for whoever reads it in a window. */
const briefingWords = (json: string) => {
  if (!json) return "";
  const { headline, facts, note } = JSON.parse(json) as ScreenBriefing;
  return [
    headline,
    ...facts.map(({ label, value }) => `${label}: ${value}`),
    ...(note ? [note] : []),
  ].join("\n");
};
export type Knowledge = ReturnType<typeof createKnowledge>;
export function createKnowledge(host: KnowledgeHost) {
  let owner: string | undefined,
    facts: FactRow[] = [],
    leads: LeadRow[] = [];
  /** Learned while the game was open. It stays marked until the window was looked at. */
  const fresh = new Set<string>();
  /** What was told already, and how far each lead is. */
  let told = new Map<string, string>(),
    pageTold = "";
  const clock = () => Math.max(serverSeconds([]), Date.now() / 1000);
  const rows = <K extends "ownKnowledge" | "ownLeads">(key: K) =>
    [
      ...((host.connection()?.db[key].iter() ?? []) as Iterable<RowOf<K>>),
    ] as RowOf<K>[];
  const same = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((row, i) => row === b[i]);

  /** Asked in every frame: works only when the server sent something. */
  function look() {
    const who = host.who();
    if (!who) return;
    const nowFacts = rows("ownKnowledge"),
      nowLeads = rows("ownLeads");
    if (who === owner && same(nowFacts, facts) && same(nowLeads, leads)) return;
    const first = who !== owner;
    owner = who;
    facts = nowFacts;
    leads = nowLeads;
    const before = told;
    told = new Map([
      ...facts.map((f) => [`fact:${f.fact}`, f.sure] as const),
      ...leads.map(
        (l) => [`lead:${l.topic}`, `${l.state}${l.radiusM}`] as const,
      ),
    ]);
    if (first) return fresh.clear();
    for (const f of facts)
      if (!before.has(`fact:${f.fact}`)) {
        fresh.add(f.fact);
        host.onEvent?.({ kind: "fact", name: f.topicName, text: f.text });
      }
    for (const l of leads)
      if (l.state === "open" && !before.has(`lead:${l.topic}`))
        host.onEvent?.({ kind: "lead", topic: l.topic, name: l.name });
  }
  const factView = (f: FactRow): FactView => {
    const age = clock() - Number(f.learnedMicros) / 1e6;
    return {
      ...{ id: f.fact, text: f.text, source: f.source, when: ago(age) },
      sure: f.sure as Sureness,
      ...(f.changes && age > OLD_S && { old: true }),
      ...(fresh.has(f.fact) && { fresh: true }),
    };
  };
  const about = (topic: string) =>
    facts
      .filter((f) => f.topic === topic)
      .sort((a, b) => Number(b.learnedMicros - a.learnedMicros));

  function topics(): TopicView[] {
    look();
    return [...new Set(facts.map(({ topic }) => topic))].map((id) => {
      const known = about(id);
      return {
        ...{ id, name: known[0]!.topicName, facts: known.map(factView) },
        kind: known[0]!.topicKind as TopicKind,
        ...(leads.some((l) => l.topic === id) && { lead: id }),
      };
    });
  }
  const here = (l: LeadRow) => l.systemId === host.systemId();
  function leadViews(): LeadView[] {
    look();
    return [...leads]
      .sort((a, b) => Number(b.changedMicros - a.changedMicros))
      .map((l) => ({
        ...{ id: l.topic, name: l.name, text: l.text },
        kind: l.kind as TopicKind,
        state: l.state as LeadView["state"],
        area: `Somewhere within ${km(l.radiusM)}${here(l) ? "" : ", in another system"}`,
        facts: about(l.topic).map(factView),
        missing: l.smaller ? 1 : 0,
        tracked: l.state === "open" && host.follows(l.topic),
        map: l.state === "open" && here(l),
      }));
  }
  /** The areas for the chart of this system. They stay as they were learned. */
  function chart(): ChartLead[] {
    look();
    return leads.flatMap((l) => {
      if (l.state !== "open" || !here(l)) return [];
      const known = about(l.topic).map(factView);
      return [
        {
          ...{ id: l.topic, name: l.name, x: l.x, y: l.y, radiusM: l.radiusM },
          note: `${known.length} ${known.length === 1 ? "fact" : "facts"} · ${SURE[surestOf(known)].label}`,
          ageS: clock() - Number(l.changedMicros) / 1e6,
        },
      ];
    });
  }

  const now = () => {
    const [row] = host.connection()?.db.ownReading.iter() ?? [];
    return row;
  };
  const shareOf = (row: RowOf<"ownReading">) => {
    const whole = Number(row.readyMicros - row.startedMicros) / 1e6,
      left = Number(row.readyMicros) / 1e6 - serverSeconds([row.startedMicros]);
    return Math.min(1, Math.max(0, 1 - left / whole));
  };
  const call = (use: (c: DbConnection) => Promise<unknown>) => {
    const c = host.connection();
    if (c?.isActive) use(c).catch(host.failed);
  };
  const leadOf = (piece: string) => {
    const row = now(),
      told = row?.piece === piece ? row.facts : [];
    return leads.find(
      (l) =>
        l.state === "open" &&
        told.some((fact) => fact.startsWith(`${l.topic}.`)),
    );
  };
  const readNow = (piece: string) =>
    call((c) => c.reducers.readThing({ piece }));
  const stopNow = () => {
    if (now()) call((c) => c.reducers.stopReading({}));
  };
  const showLead = (topic: string) => {
    const lead = leads.find((l) => l.topic === topic);
    return !!lead && here(lead) && host.chart(lead);
  };

  return {
    look,
    topics,
    leads: leadViews,
    chart,
    /** The window was open: nothing is new any more. */
    seen: () => fresh.clear(),
    lead: (topic: string) => leads.find((l) => l.topic === topic),
    openLeads: () => (look(), leads.filter((l) => l.state === "open")),
    showLead,
    cross: (topic: string, crossed: boolean) =>
      call((c) => c.reducers.crossLead({ topic, crossed })),
    // ------------------------------------------------ for a screen on a wall
    reading(piece: string): BriefingReading {
      const row = now();
      if (row?.piece !== piece || row.state === "caught")
        return { state: "unread" };
      if (row.state === "reading")
        return { state: "reading", share: shareOf(row) };
      const face = readableOn(host.plan() ?? "", piece)?.face;
      return row.briefing && face
        ? {
            state: "read",
            briefing: {
              ...(JSON.parse(row.briefing) as ScreenBriefing),
              ...{ id: piece, kind: face },
            },
          }
        : { state: "unread" };
    },
    read: readNow,
    stop: stopNow,
    /** False: this thing has led to no place, or not in this system. */
    leadsTo: (piece: string) => {
      const lead = leadOf(piece);
      return !!lead && here(lead);
    },
    showOnMap: (piece: string) => {
      const lead = leadOf(piece);
      return !!lead && showLead(lead.topic);
    },
    /** What two people say to each other near the player. */
    hearing: () => {
      const [row] = host.connection()?.db.ownHearing.iter() ?? [];
      return row && { id: row.npcId, text: row.text };
    },
    /** A note, a pad or a terminal, in a window. It closes when the player walks away. */
    open(piece: string, close: () => void, log: () => void) {
      const thing = readableOn(host.plan() ?? "", piece);
      readNow(piece);
      let began = false;
      const leave = () => {
        stopNow();
        close();
      };
      return createReadingWindow(
        (): ReadingView | undefined => {
          look();
          const row = now();
          if (row?.piece !== piece) {
            // The answer of the server is on its way, or they have walked on.
            if (began) queueMicrotask(close);
            return {
              ...{ name: thing?.name ?? "", kind: thing?.kind ?? "note" },
              ...{ state: "reading", share: 0 },
            };
          }
          began = true;
          const lead = row.state === "read" ? leadOf(piece) : undefined,
            what = thing?.kind;
          if (row.state === "read" && pageTold !== String(row.startedMicros)) {
            pageTold = String(row.startedMicros);
            if (what === "note" || what === "pad")
              host.onEvent?.({ kind: "read", what });
          }
          return {
            ...{ name: thing?.name ?? "", kind: what ?? "note" },
            state: row.state as ReadingView["state"],
            share: shareOf(row),
            text: row.text || briefingWords(row.briefing),
            facts: facts
              .filter((f) => row.facts.includes(f.fact))
              .map(factView),
            ...(lead && { lead: { name: lead.name, map: here(lead) } }),
          };
        },
        {
          close: leave,
          log: () => {
            leave();
            log();
          },
          map: () => {
            const lead = leadOf(piece);
            leave();
            if (lead) showLead(lead.topic);
          },
        },
      );
    },
  };
}
