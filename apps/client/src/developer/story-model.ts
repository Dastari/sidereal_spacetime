/**
 * Pure model for the Stories room (#876 item 9, on #879): approved catalogues, graph layout for
 * conversations, quests, and reactions, vocabulary-locked condition/action editors, live
 * validation (including the repeatable-quest money-loop guard), semantic live diff, and try-out
 * simulators.
 */
import type {
  StoryGraphEdge,
  StoryGraphNode,
  StoryTraceRow,
} from "@sidereal/canvas-ui/developer";
import type {
  ChangeItem,
  PropertyField,
  PropertyGroup,
} from "@sidereal/canvas-ui/kit";
import {
  plainText,
  type TalkChoiceKind,
  type TalkHint,
  type TalkMood,
  type TalkView,
} from "@sidereal/canvas-ui/talk";
import { CURRENCIES } from "@sidereal/content/currencies";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { npcProfile, npcsOf } from "@sidereal/content/npcs";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import {
  ACTIONS,
  CHOICE_KINDS,
  CONDITIONS,
  HINTS,
  MOODS,
  QUEST_STEPS,
  SIGNALS,
  TALK_END,
  asQuest,
  behaviourIssues,
  broughtStep,
  countedSteps,
  dialogueIssues,
  explain,
  explainBehaviour,
  explainNode,
  explainOpening,
  explainQuest,
  explanationLines,
  fillNames,
  isJobQuest,
  offeredChoices,
  openingOf,
  opensShop,
  questIssues,
  questMusicOf,
  questState,
  questStep,
  stepBehaviour,
  type Action,
  type ActionId,
  type ActionUse,
  type Behaviour,
  type BehaviourMoment,
  type BehaviourRule,
  type ChoiceKind,
  type Condition,
  type ConditionId,
  type Dialogue,
  type DialogueChoice,
  type DialogueEntry,
  type DialogueNode,
  type Facts,
  type Hint,
  type JobQuest,
  type Mood,
  type Quest,
  type QuestProgress,
  type QuestReward,
  type QuestState,
  type QuestStep,
  type RuleIssue,
  type SignalId,
  type StepQuest,
  type ValueSpec,
} from "@sidereal/scripting/rules";
import { knowsId, questEconomyIssues } from "@sidereal/sim/rule-definitions";
import { PINNED_STATION_PLANS } from "@sidereal/sim/station-structure";
import { factionName, isFaction, talkParts } from "../talk-text";
import type { MusicTrack } from "./music";

export type StoryKind = "dialogue" | "quest" | "behaviour";
export type StoryValue = Dialogue | Quest | Behaviour;

export interface Option {
  readonly value: string;
  readonly label: string;
}

export interface StoryCatalogues {
  /** Includes `<plan>.*` wildcards for dialogues. */
  readonly people: readonly Option[];
  /** Concrete NPCs only (no wildcards), for quest givers and `talk` steps. */
  readonly concretePeople: readonly Option[];
  readonly places: readonly Option[];
  readonly jobs: readonly Option[];
  readonly items: readonly Option[];
  readonly currencies: readonly Option[];
  readonly factions: readonly Option[];
  readonly rooms: readonly Option[];
  readonly quests: readonly Option[];
}

let cachedCatalogues: StoryCatalogues | undefined;
let questOptions: readonly Option[] = [];
/** The quests that the server gave the editor. The stories never go into the browser's own code. */
export function setQuestOptions(quests: ReadonlyMap<string, Quest>) {
  questOptions = [...quests].map(([value, { name }]) => ({
    value,
    label: `${name} (${value})`,
  }));
}

/** Approved shelf only: real station NPCs, places, jobs, items, currencies, public factions, rooms, and quest IDs. */
export function storyCatalogues(): StoryCatalogues {
  if (cachedCatalogues) return cachedCatalogues;
  const people: Option[] = [];
  const concretePeople: Option[] = [];
  const places: Option[] = [];
  const roomMap = new Map<string, string>();
  for (const { plan } of PINNED_STATION_PLANS) {
    people.push({
      value: `${plan.id}.*`,
      label: `Everybody on ${plan.name} (${plan.id}.*)`,
    });
    for (const npc of npcsOf(plan.id)) {
      const opt = {
        value: npc.id,
        label: `${npc.name} — ${npc.role} (${npc.id})`,
      };
      people.push(opt);
      concretePeople.push(opt);
    }
    for (const room of plan.rooms) {
      places.push({
        value: `${plan.id}.${room.id}`,
        label: `${room.name} (${plan.id}.${room.id})`,
      });
      if (!roomMap.has(room.id)) roomMap.set(room.id, room.name);
    }
  }
  const factions: Option[] = [
    ...Object.entries(FACTION_EMBLEMS).flatMap(([id, f]) =>
      f.secret ? [] : [{ value: id, label: factionName(id) }],
    ),
    { value: "frontier", label: factionName("frontier") },
    { value: "choir", label: factionName("choir") },
  ];
  cachedCatalogues = {
    people,
    concretePeople,
    places,
    jobs: STATION_JOBS.map((j) => ({
      value: j.id,
      label: `${j.name} (${j.id})`,
    })),
    items: INVENTORY_DEFINITIONS.map((d) => ({
      value: d.id,
      label: `${d.name} (${d.id})`,
    })),
    currencies: CURRENCIES.map((c) => ({ value: c.id, label: c.name })),
    factions,
    rooms: [...roomMap.entries()].map(([value, label]) => ({ value, label })),
    get quests() {
      return questOptions;
    },
  };
  return cachedCatalogues;
}

export function musicOptions(tracks: readonly MusicTrack[]): Option[] {
  return [
    { value: "", label: "None (default station/space music)" },
    ...tracks.map((t) => ({
      value: t.id,
      label: `${t.title} · ${t.tag} (${t.id})`,
    })),
  ];
}

/** Pick an approved concrete NPC to speak a dialogue during "Talk to them now". */
export function speakerCandidates(dialogue: Dialogue): readonly Option[] {
  const out: Option[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    const npc = npcProfile(id);
    if (!npc) return;
    seen.add(id);
    out.push({ value: npc.id, label: `${npc.name} (${npc.role})` });
  };
  for (const pattern of dialogue.people) {
    if (pattern.endsWith(".*")) {
      const planId = pattern.slice(0, -2);
      for (const npc of npcsOf(planId)) add(npc.id);
    } else {
      add(pattern);
    }
  }
  if (!out.length) {
    for (const { plan } of PINNED_STATION_PLANS) {
      const first = npcsOf(plan.id)[0];
      if (first) {
        add(first.id);
        break;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ validation

export function validateStory(kind: StoryKind, value: unknown): RuleIssue[] {
  if (kind === "dialogue") return dialogueIssues(value, knowsId);
  if (kind === "behaviour") return behaviourIssues(value, knowsId);
  const structural = questIssues(value, knowsId);
  return structural.length
    ? structural
    : questEconomyIssues(asQuest(value as object));
}

// ------------------------------------------------------------------ readable labels

const readable = (s: string) =>
  s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, " ");

export function conditionSummary(c: Condition | undefined): string {
  if (!c) return "Always";
  if ("all" in c) return c.all.map(conditionSummary).join(" & ");
  if ("any" in c) return c.any.map(conditionSummary).join(" or ");
  if ("not" in c) return `Not (${conditionSummary(c.not)})`;
  switch (c.is) {
    case "weapon-raised":
      return "Weapon raised";
    case "wanted":
      return "Wanted here";
    case "tester":
      return "Is a tester";
    case "in-room":
      return `In ${c.rooms.join(", ")}`;
    case "has-item":
      return `Carries ${c.count ?? 1}× ${c.item}`;
    case "has-money":
      return `${c.atLeast} ${c.currency}`;
    case "level":
      return `Level ≥ ${c.atLeast}`;
    case "standing":
      return `${factionName(c.faction)} ≥ ${c.atLeast}`;
    case "at-war":
      return `At war: ${factionName(c.faction)}`;
    case "remembers":
      return `Remembers ${c.key}${c.withinMinutes ? ` (${c.withinMinutes}m)` : ""}`;
    case "quest":
      return `Quest ${c.quest}: ${c.state}`;
  }
}

export function actionSummary(a: Action): string {
  switch (a.do) {
    case "say":
      return `Say (${a.tone}): “${a.text.slice(0, 28)}${a.text.length > 28 ? "…" : ""}”`;
    case "remember":
      return `Remember ${a.key}${a.add ? ` (+${a.add})` : ""}`;
    case "forget":
      return `Forget ${a.key}`;
    case "watch-warn":
      return "Warning by the Watch";
    case "open-shop":
      return "Open the shop";
    case "start-quest":
      return `Start quest ${a.quest}`;
    case "finish-quest":
      return `Finish quest ${a.quest}`;
    case "take-money":
      return `Take ${a.amount} ${a.currency}`;
    case "take-item":
      return `Take ${a.count ?? 1}× ${a.item}`;
    case "give-money":
      return `Give ${a.amount} ${a.currency} (${a.once})`;
    case "give-item":
      return `Give ${a.count ?? 1}× ${a.item} (${a.once})`;
  }
}

export function rewardSummary(r: QuestReward): string {
  const parts: string[] = [];
  if (r.credits) parts.push(`${r.credits} credits`);
  if (r.chits)
    parts.push(`${r.chits.amount} ${factionName(r.chits.faction)} chits`);
  if (r.experience) parts.push(`${r.experience} XP`);
  for (const item of r.items ?? []) parts.push(`${item.count}× ${item.item}`);
  return parts.join(", ") || "Nothing";
}

export function stepTargetLabel(step: QuestStep): string {
  switch (step.kind) {
    case "visit":
      return `Visit ${step.place}`;
    case "talk":
      return `Talk to ${npcProfile(step.person)?.name ?? step.person}`;
    case "buy":
      return `Buy ${step.count}× ${step.item}`;
    case "bring":
      return `Bring ${step.count}× ${step.item}`;
  }
}

// ------------------------------------------------------------------ defaults from allowed vocabulary

export function defaultCondition(id: ConditionId): Condition {
  const cat = storyCatalogues();
  switch (id) {
    case "weapon-raised":
      return { is: "weapon-raised" };
    case "wanted":
      return { is: "wanted" };
    case "tester":
      return { is: "tester" };
    case "in-room":
      return { is: "in-room", rooms: [cat.rooms[0]?.value ?? "atrium"] };
    case "has-item":
      return {
        is: "has-item",
        item: cat.items[0]?.value ?? "medkit",
        count: 1,
      };
    case "has-money":
      return {
        is: "has-money",
        currency: cat.currencies[0]?.value ?? "credits",
        atLeast: 100,
      };
    case "level":
      return { is: "level", atLeast: 1 };
    case "standing":
      return {
        is: "standing",
        faction: cat.factions[0]?.value ?? "federation",
        atLeast: 50,
      };
    case "at-war":
      return { is: "at-war", faction: cat.factions[0]?.value ?? "federation" };
    case "remembers":
      return { is: "remembers", key: "met" };
    case "quest":
      return {
        is: "quest",
        quest: cat.quests[0]?.value ?? "find-your-feet",
        state: "free",
      };
  }
}

export function allowedActions(use: ActionUse) {
  return ACTIONS.filter((a) => (a.uses as readonly ActionUse[]).includes(use));
}

export function defaultAction(id: ActionId): Action {
  const cat = storyCatalogues();
  switch (id) {
    case "say":
      return { do: "say", text: "Move along, {player}.", tone: "calm" };
    case "remember":
      return { do: "remember", key: "met" };
    case "forget":
      return { do: "forget", key: "met" };
    case "watch-warn":
      return { do: "watch-warn" };
    case "open-shop":
      return { do: "open-shop" };
    case "start-quest":
      return {
        do: "start-quest",
        quest: cat.quests[0]?.value ?? "find-your-feet",
      };
    case "finish-quest":
      return {
        do: "finish-quest",
        quest: cat.quests[0]?.value ?? "find-your-feet",
      };
    case "take-money":
      return {
        do: "take-money",
        currency: cat.currencies[0]?.value ?? "credits",
        amount: 50,
      };
    case "take-item":
      return {
        do: "take-item",
        item: cat.items[0]?.value ?? "medkit",
        count: 1,
      };
    case "give-money":
      return {
        do: "give-money",
        once: "gift-1",
        currency: cat.currencies[0]?.value ?? "credits",
        amount: 50,
      };
    case "give-item":
      return {
        do: "give-item",
        once: "gift-1",
        item: cat.items[0]?.value ?? "medkit",
        count: 1,
      };
  }
}

export function defaultQuestStep(
  id: string,
  kind: QuestStep["kind"],
): QuestStep {
  const cat = storyCatalogues();
  switch (kind) {
    case "visit":
      return {
        id,
        kind: "visit",
        place: cat.places[0]?.value ?? "keystone.atrium",
        text: "Walk to the Atrium",
      };
    case "talk":
      return {
        id,
        kind: "talk",
        person: cat.concretePeople[0]?.value ?? "keystone.general",
        text: "Talk to the shopkeeper",
      };
    case "buy":
      return {
        id,
        kind: "buy",
        item: cat.items[0]?.value ?? "drink-water",
        count: 1,
        text: "Buy supplies at a counter",
      };
    case "bring":
      return {
        id,
        kind: "bring",
        item: cat.items[0]?.value ?? "medkit",
        count: 1,
        text: "Bring the items back",
      };
  }
}

// ------------------------------------------------------------------ graph layout

export type StorySelection =
  | { readonly kind: "story" }
  | { readonly kind: "entry"; readonly index: number }
  | { readonly kind: "node"; readonly nodeId: string }
  | {
      readonly kind: "choice";
      readonly nodeId: string;
      readonly choiceId: string;
    }
  | { readonly kind: "step"; readonly index: number }
  | { readonly kind: "reward" }
  | { readonly kind: "state"; readonly stateId: string }
  | {
      readonly kind: "rule";
      readonly stateId: string;
      readonly index: number;
    };

export function selectionId(sel: StorySelection): string | undefined {
  switch (sel.kind) {
    case "story":
      return undefined;
    case "entry":
      return `entry:${sel.index}`;
    case "node":
      return `node:${sel.nodeId}`;
    case "choice":
      return `choice:${sel.nodeId}:${sel.choiceId}`;
    case "step":
      return `step:${sel.index}`;
    case "reward":
      return "quest-reward";
    case "state":
      return `state:${sel.stateId}`;
    case "rule":
      return `state:${sel.stateId}`;
  }
}

export function parseSelectionId(id: string | undefined): StorySelection {
  if (!id || id === "quest-start" || id === "quest-job")
    return { kind: "story" };
  if (id === "quest-reward") return { kind: "reward" };
  if (id.startsWith("step:"))
    return { kind: "step", index: Number(id.slice(5)) };
  if (id.startsWith("entry:"))
    return { kind: "entry", index: Number(id.slice(6)) };
  if (id.startsWith("node:")) return { kind: "node", nodeId: id.slice(5) };
  if (id.startsWith("choice:")) {
    const rest = id.slice(7),
      cut = rest.indexOf(":");
    if (cut > 0)
      return {
        kind: "choice",
        nodeId: rest.slice(0, cut),
        choiceId: rest.slice(cut + 1),
      };
  }
  if (id.startsWith("state:")) return { kind: "state", stateId: id.slice(6) };
  return { kind: "story" };
}

/** Deterministic layered layout for dialogue nodes without stored `editor.{x, y}`. */
export function autoLayoutDialogue(
  dialogue: Dialogue,
): ReadonlyMap<string, { readonly x: number; readonly y: number }> {
  const names = Object.keys(dialogue.nodes);
  const depth = new Map<string, number>();
  const queue: string[] = [];
  for (const e of dialogue.entries) {
    if (Object.hasOwn(dialogue.nodes, e.go) && !depth.has(e.go)) {
      depth.set(e.go, 0);
      queue.push(e.go);
    }
  }
  for (const name of names) {
    if (!depth.has(name)) {
      depth.set(name, 0);
      queue.push(name);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!,
      d = depth.get(id)!,
      node = dialogue.nodes[id];
    for (const c of node?.choices ?? []) {
      if (
        c.go !== TALK_END &&
        Object.hasOwn(dialogue.nodes, c.go) &&
        !depth.has(c.go)
      ) {
        depth.set(c.go, d + 1);
        queue.push(c.go);
      }
    }
  }
  const layers = new Map<number, string[]>();
  for (const [id, d] of depth) {
    const row = layers.get(d) ?? [];
    row.push(id);
    layers.set(d, row);
  }
  const out = new Map<string, { x: number; y: number }>();
  const colGap = 270,
    rowGap = 155;
  for (const [d, row] of layers) {
    const startX = -((row.length - 1) * colGap) / 2;
    row.forEach((id, i) => {
      out.set(id, { x: Math.round(startX + i * colGap), y: -d * rowGap });
    });
  }
  return out;
}

export function dialogueGraph(
  dialogue: Dialogue,
  issues: readonly RuleIssue[],
  selection: StorySelection,
  activeNodeId?: string,
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const auto = autoLayoutDialogue(dialogue);
  const pos = (id: string) => {
    const ed = dialogue.nodes[id]?.editor;
    return ed ? { x: ed.x, y: ed.y } : (auto.get(id) ?? { x: 0, y: 0 });
  };
  const hasIssue = (prefix: string) =>
    issues.some((i) => i.path === prefix || i.path.startsWith(prefix + "."));

  const nodes: StoryGraphNode[] = [];
  const edges: StoryGraphEdge[] = [];

  let topY = 0;
  for (const id of Object.keys(dialogue.nodes)) {
    const p = pos(id);
    if (p.y > topY) topY = p.y;
  }
  const entryY = topY + 130;
  const entryGap = 236;
  const entryStart = -((dialogue.entries.length - 1) * entryGap) / 2;
  dialogue.entries.forEach((entry, i) => {
    const id = `entry:${i}`;
    nodes.push({
      id,
      kind: "opening",
      title: `Opening ${i + 1}`,
      subtitle: conditionSummary(entry.when),
      icon: "flag",
      badge: entry.quiet ? { label: "Shop first", tone: "neutral" } : undefined,
      invalid: hasIssue(`entries.${i}`),
      x: Math.round(entryStart + i * entryGap),
      y: entryY,
    });
    if (Object.hasOwn(dialogue.nodes, entry.go)) {
      edges.push({
        id: `edge-${id}-${entry.go}`,
        from: id,
        to: `node:${entry.go}`,
        label: entry.when ? "if met" : "else",
        tone: entry.when ? "primary" : "neutral",
      });
    }
  });

  const focusedNode =
    selection.kind === "node"
      ? selection.nodeId
      : selection.kind === "choice"
        ? selection.nodeId
        : undefined;
  const expandAll = Object.keys(dialogue.nodes).length <= 4;

  let lowestY = Infinity;
  let needsEnd = false;

  for (const [nodeId, node] of Object.entries(dialogue.nodes)) {
    const p = pos(nodeId);
    if (p.y < lowestY) lowestY = p.y;
    const expand = expandAll || focusedNode === nodeId;
    const snippet =
      node.text.length > 34 ? `“${node.text.slice(0, 33)}…”` : `“${node.text}”`;
    nodes.push({
      id: `node:${nodeId}`,
      kind: "line",
      title: nodeId,
      subtitle: snippet,
      icon: "chat",
      badge: node.quest
        ? { label: "Quest", tone: "primary" }
        : node.mood && node.mood !== "neutral"
          ? { label: readable(node.mood), tone: "neutral" }
          : undefined,
      active: activeNodeId === nodeId,
      invalid: hasIssue(`nodes.${nodeId}`),
      draggable: true,
      x: p.x,
      y: p.y,
    });

    if (expand && node.choices.length) {
      const cGap = 224,
        cStart = p.x - ((node.choices.length - 1) * cGap) / 2,
        cY = p.y - 96;
      if (cY < lowestY) lowestY = cY;
      node.choices.forEach((choice, ci) => {
        const cid = `choice:${nodeId}:${choice.id}`;
        const label =
          choice.text.length > 26
            ? `“${choice.text.slice(0, 25)}…”`
            : `“${choice.text}”`;
        nodes.push({
          id: cid,
          kind: "choice",
          title: label,
          subtitle: choice.when
            ? conditionSummary(choice.when)
            : opensShop(choice)
              ? "Opens shop"
              : choice.go === TALK_END
                ? "Ends talk"
                : `To ${choice.go}`,
          icon:
            choice.kind === "shop"
              ? "store"
              : choice.kind === "quest"
                ? "task-list"
                : choice.kind === "leave"
                  ? "sign-out"
                  : choice.locked
                    ? "lock"
                    : "chat",
          invalid: hasIssue(`nodes.${nodeId}.choices.${ci}`),
          x: Math.round(cStart + ci * cGap),
          y: cY,
        });
        edges.push({
          id: `e-${nodeId}-${cid}`,
          from: `node:${nodeId}`,
          to: cid,
          tone: choice.locked ? "warning" : "primary",
        });
        if (choice.go === TALK_END) {
          needsEnd = true;
          edges.push({
            id: `e-${cid}-end`,
            from: cid,
            to: "end",
            dashed: true,
            tone: opensShop(choice) ? "success" : "neutral",
          });
        } else if (Object.hasOwn(dialogue.nodes, choice.go)) {
          edges.push({
            id: `e-${cid}-${choice.go}`,
            from: cid,
            to: `node:${choice.go}`,
          });
        }
      });
    } else {
      node.choices.forEach((choice, ci) => {
        if (choice.go === TALK_END) {
          needsEnd = true;
          edges.push({
            id: `e-${nodeId}-${ci}-end`,
            from: `node:${nodeId}`,
            to: "end",
            label: opensShop(choice) ? "Shop" : choice.id,
            dashed: true,
            tone: opensShop(choice) ? "success" : "neutral",
          });
        } else if (Object.hasOwn(dialogue.nodes, choice.go)) {
          edges.push({
            id: `e-${nodeId}-${ci}-${choice.go}`,
            from: `node:${nodeId}`,
            to: `node:${choice.go}`,
            label: choice.id,
          });
        }
      });
    }
  }

  if (needsEnd) {
    nodes.push({
      id: "end",
      kind: "end",
      title: "Goodbye",
      subtitle: "Ends the talk",
      icon: "sign-out",
      x: 0,
      y: (Number.isFinite(lowestY) ? lowestY : 0) - 125,
    });
  }

  return { nodes, edges };
}

/** Sequential graph of a quest: start conditions -> ordered steps -> reward (or counter job). */
export function questGraph(
  quest: Quest,
  issues: readonly RuleIssue[],
  activeStepIndex?: number,
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const hasIssue = (prefix: string) =>
    issues.some((i) => i.path === prefix || i.path.startsWith(prefix + "."));
  const giver = npcProfile(quest.giver);
  const startInvalid =
    hasIssue("name") ||
    hasIssue("summary") ||
    hasIssue("giver") ||
    hasIssue("level") ||
    hasIssue("music") ||
    hasIssue("when") ||
    hasIssue("repeatMinutes");

  const nodes: StoryGraphNode[] = [
    {
      id: "quest-start",
      kind: "opening",
      title: quest.name || "Untitled quest",
      subtitle: `${giver?.name ?? quest.giver} · Lv ${quest.level}${!isJobQuest(quest) && quest.when ? ` · ${conditionSummary(quest.when)}` : ""}`,
      icon: "task-list",
      badge: quest.music
        ? { label: "Music", tone: "primary" }
        : !isJobQuest(quest) && quest.repeatMinutes
          ? { label: `Every ${quest.repeatMinutes}m`, tone: "neutral" }
          : undefined,
      invalid: startInvalid,
      width: 268,
      x: 0,
      y: 160,
    },
  ];
  const edges: StoryGraphEdge[] = [];

  if (isJobQuest(quest)) {
    nodes.push({
      id: "quest-job",
      kind: "note",
      title: `Counter job: ${quest.job}`,
      subtitle: "Steps, cooldown and pay follow the station job",
      icon: "contract",
      invalid: hasIssue("job"),
      width: 268,
      x: 0,
      y: 20,
    });
    edges.push({
      id: "q-start-job",
      from: "quest-start",
      to: "quest-job",
      label: "runs job",
      tone: "primary",
    });
    return { nodes, edges };
  }

  const rowGap = 112;
  let prevId = "quest-start";
  let lowestY = 160;

  quest.steps.forEach((step, i) => {
    const id = `step:${i}`;
    const defaultY = 40 - i * rowGap;
    const x = step.editor?.x ?? 0;
    const y = step.editor?.y ?? defaultY;
    if (y < lowestY) lowestY = y;
    const icon =
      step.kind === "visit"
        ? "map-pin"
        : step.kind === "talk"
          ? "chat"
          : step.kind === "buy"
            ? "store"
            : "package";
    nodes.push({
      id,
      kind: "line",
      title: `${i + 1}. ${step.text || step.id}`,
      subtitle: step.when
        ? `${stepTargetLabel(step)} · If ${conditionSummary(step.when)}`
        : stepTargetLabel(step),
      icon,
      badge: step.music
        ? { label: "Music", tone: "primary" }
        : step.hidden
          ? { label: "Hidden", tone: "neutral" }
          : undefined,
      active: activeStepIndex === i,
      invalid: hasIssue(`steps.${i}`),
      draggable: true,
      width: 288,
      x,
      y,
    });
    edges.push({
      id: `q-edge-${prevId}-${id}`,
      from: prevId,
      to: id,
      label: step.when ? "conditional" : undefined,
      tone: activeStepIndex === i ? "warning" : "primary",
      active: activeStepIndex === i,
    });
    prevId = id;
  });

  nodes.push({
    id: "quest-reward",
    kind: "end",
    title: "Reward & hand-in",
    subtitle: rewardSummary(quest.reward),
    icon: "gift",
    badge: hasIssue("reward")
      ? { label: "Blocked", tone: "danger" }
      : undefined,
    invalid: hasIssue("reward"),
    width: 268,
    x: 0,
    y: lowestY - rowGap,
  });
  edges.push({
    id: `q-edge-${prevId}-reward`,
    from: prevId,
    to: "quest-reward",
    label: "report",
    tone: "success",
  });

  return { nodes, edges };
}

export function autoLayoutBehaviour(
  behaviour: Behaviour,
): ReadonlyMap<string, { readonly x: number; readonly y: number }> {
  const names = Object.keys(behaviour.states);
  const out = new Map<string, { x: number; y: number }>();
  const cols = Math.max(1, Math.min(3, names.length));
  names.forEach((name, i) => {
    const col = i % cols,
      row = Math.floor(i / cols);
    out.set(name, {
      x: Math.round((col - (cols - 1) / 2) * 300),
      y: Math.round(-row * 170),
    });
  });
  return out;
}

export function behaviourGraph(
  behaviour: Behaviour,
  issues: readonly RuleIssue[],
  activeStateId?: string,
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const auto = autoLayoutBehaviour(behaviour);
  const hasIssue = (prefix: string) =>
    issues.some((i) => i.path === prefix || i.path.startsWith(prefix + "."));
  const nodes: StoryGraphNode[] = [];
  const edges: StoryGraphEdge[] = [];

  for (const [stateId, state] of Object.entries(behaviour.states)) {
    const pos = state.editor ?? auto.get(stateId) ?? { x: 0, y: 0 };
    nodes.push({
      id: `state:${stateId}`,
      kind: "state",
      title: stateId,
      subtitle: `${state.rules.length} rule${state.rules.length === 1 ? "" : "s"}`,
      icon: stateId === behaviour.start ? "flag" : "siren",
      badge:
        stateId === behaviour.start
          ? { label: "Start", tone: "success" }
          : undefined,
      active: activeStateId === stateId,
      invalid: hasIssue(`states.${stateId}`),
      draggable: true,
      x: pos.x,
      y: pos.y,
    });
    state.rules.forEach((rule, i) => {
      const target = rule.go ?? stateId;
      if (!Object.hasOwn(behaviour.states, target)) return;
      const parts = [
        rule.on,
        rule.afterMs !== undefined ? `${Math.round(rule.afterMs / 1000)}s` : "",
      ].filter(Boolean);
      edges.push({
        id: `rule-${stateId}-${i}-${target}`,
        from: `state:${stateId}`,
        to: `state:${target}`,
        label: parts.join(" · ") || `Rule ${i + 1}`,
        tone: rule.do?.some((a) => a.do === "watch-warn")
          ? "danger"
          : rule.on === "weapon-lowered"
            ? "success"
            : "primary",
        active: activeStateId === stateId,
      });
    });
  }
  return { nodes, edges };
}

// ------------------------------------------------------------------ vocabulary-locked field builders

function valueOptions(
  spec: ValueSpec,
  cat: StoryCatalogues,
): readonly Option[] {
  switch (spec.type) {
    case "choice":
      return (spec.options ?? []).map((v) => ({
        value: v,
        label: readable(v),
      }));
    case "item":
      return cat.items;
    case "currency":
      return cat.currencies;
    case "faction":
      return cat.factions;
    case "quest":
      return cat.quests;
    case "rooms":
      return cat.rooms;
    default:
      return [];
  }
}

function withKey(
  obj: Readonly<Record<string, unknown>>,
  key: string,
  val: unknown,
): Record<string, unknown> {
  const next = { ...obj };
  if (val === undefined || val === "") delete next[key];
  else next[key] = val;
  return next;
}

/** Builds structured fields for a single Condition, allowing only the official CONDITIONS list. */
export function conditionFields(p: {
  readonly prefix: string;
  readonly condition: Condition | undefined;
  readonly issues: readonly RuleIssue[];
  readonly path: string;
  readonly onChange?: (next: Condition | undefined, label: string) => void;
}): PropertyField[] {
  const { prefix, condition, issues, path, onChange } = p;
  const cat = storyCatalogues();
  const disabled = !onChange;
  const err = (sub: string) =>
    issues.find((i) => i.path === sub || i.path.startsWith(sub + "."))?.message;

  const mode = !condition
    ? "none"
    : "all" in condition
      ? "all"
      : "any" in condition
        ? "any"
        : "not" in condition
          ? "not"
          : condition.is;

  const modeOptions: Option[] = [
    { value: "none", label: "No condition (always)" },
    ...CONDITIONS.map((c) => ({ value: c.id, label: c.label })),
    { value: "not", label: "Must not hold (not)" },
    { value: "all", label: "All of several conditions" },
    { value: "any", label: "Any of several conditions" },
  ];

  const out: PropertyField[] = [
    {
      id: `${prefix}-kind`,
      label: "Condition",
      kind: "choice",
      value: mode,
      options: modeOptions,
      disabled,
      invalid: err(path),
      onChange: (next) => {
        if (!onChange) return;
        if (next === "none") return onChange(undefined, "Clear condition");
        if (next === "not") {
          const inner: Condition =
            condition && !("not" in condition)
              ? condition
              : defaultCondition("remembers");
          return onChange({ not: inner }, "Negate condition");
        }
        if (next === "all" || next === "any") {
          const seed: Condition[] =
            condition && "all" in condition
              ? [...condition.all]
              : condition && "any" in condition
                ? [...condition.any]
                : condition
                  ? [condition]
                  : [defaultCondition("remembers")];
          return onChange(
            next === "all" ? { all: seed } : { any: seed },
            "Group conditions",
          );
        }
        onChange(defaultCondition(next as ConditionId), "Set condition");
      },
    },
  ];

  if (!condition) return out;

  if ("not" in condition) {
    out.push(
      ...conditionFields({
        prefix: `${prefix}-not`,
        condition: condition.not,
        issues,
        path: `${path}.not`,
        onChange: onChange
          ? (inner, label) =>
              onChange(inner ? { not: inner } : undefined, label)
          : undefined,
      }),
    );
    return out;
  }

  if ("all" in condition || "any" in condition) {
    const isAll = "all" in condition,
      key = isAll ? "all" : "any",
      list = isAll ? condition.all : condition.any;
    out.push({
      id: `${prefix}-count`,
      label: "Clauses",
      kind: "number",
      min: 1,
      max: 6,
      step: 1,
      value: list.length,
      disabled,
      onChange: (n) => {
        if (!onChange) return;
        const count = Math.max(1, Math.min(6, Math.round(n)));
        const nextList = Array.from({ length: count }, (_, i) =>
          i < list.length ? list[i]! : defaultCondition("remembers"),
        );
        onChange(
          key === "all" ? { all: nextList } : { any: nextList },
          "Change condition clauses",
        );
      },
    });
    list.forEach((sub, i) => {
      out.push(
        ...conditionFields({
          prefix: `${prefix}-${key}-${i}`,
          condition: sub,
          issues,
          path: `${path}.${key}.${i}`,
          onChange: onChange
            ? (nextSub, label) => {
                const nextList = nextSub
                  ? list.map((item, idx) => (idx === i ? nextSub : item))
                  : list.filter((_, idx) => idx !== i);
                if (!nextList.length) onChange(undefined, label);
                else
                  onChange(
                    key === "all" ? { all: nextList } : { any: nextList },
                    label,
                  );
              }
            : undefined,
        }),
      );
    });
    return out;
  }

  const spec = CONDITIONS.find((c) => c.id === condition.is);
  if (!spec) return out;
  const row = condition as unknown as Record<string, unknown>;
  for (const v of spec.values) {
    const fieldPath = `${path}.${v.key}`;
    if (v.type === "rooms") {
      const current = Array.isArray(row[v.key]) ? (row[v.key] as string[]) : [];
      out.push({
        id: `${prefix}-${v.key}`,
        label: v.label,
        kind: "choice",
        value: current[0] ?? cat.rooms[0]?.value ?? "",
        options: cat.rooms,
        disabled,
        invalid: err(fieldPath),
        onChange: (next) =>
          onChange?.(
            withKey(row, v.key, [next]) as unknown as Condition,
            `Set ${v.label}`,
          ),
      });
    } else if (v.type === "number") {
      const numVal =
        typeof row[v.key] === "number" ? (row[v.key] as number) : undefined;
      out.push({
        id: `${prefix}-${v.key}`,
        label: v.label,
        kind: v.required ? "number" : "text",
        ...(v.required
          ? {
              value: numVal ?? v.min ?? 1,
              min: v.min,
              max: v.max,
              step: 1,
              onChange: (next: number) =>
                onChange?.(
                  withKey(row, v.key, Math.round(next)) as unknown as Condition,
                  `Set ${v.label}`,
                ),
            }
          : {
              value: numVal !== undefined ? String(numVal) : "",
              max: 12,
              onChange: (typed: string) => {
                const n = Number(typed);
                onChange?.(
                  withKey(
                    row,
                    v.key,
                    typed.trim() && Number.isFinite(n)
                      ? Math.round(n)
                      : undefined,
                  ) as unknown as Condition,
                  `Set ${v.label}`,
                );
              },
            }),
        disabled,
        invalid: err(fieldPath),
      } as PropertyField);
    } else if (v.type === "key" || v.type === "line") {
      out.push({
        id: `${prefix}-${v.key}`,
        label: v.label,
        kind: "text",
        max: v.type === "key" ? 40 : 600,
        value: typeof row[v.key] === "string" ? (row[v.key] as string) : "",
        disabled,
        invalid: err(fieldPath),
        onChange: (next) =>
          onChange?.(
            withKey(
              row,
              v.key,
              next.trim() || undefined,
            ) as unknown as Condition,
            `Set ${v.label}`,
          ),
      });
    } else {
      const opts = valueOptions(v, cat);
      out.push({
        id: `${prefix}-${v.key}`,
        label: v.label,
        kind: "choice",
        value: typeof row[v.key] === "string" ? (row[v.key] as string) : "",
        options: opts,
        disabled,
        invalid: err(fieldPath),
        onChange: (next) =>
          onChange?.(
            withKey(row, v.key, next) as unknown as Condition,
            `Set ${v.label}`,
          ),
      });
    }
  }
  return out;
}

/** Builds structured fields for an Action list, strictly limited to ACTIONS allowed for `use`. */
export function actionListGroups(p: {
  readonly prefix: string;
  readonly title: string;
  readonly actions: readonly Action[] | undefined;
  readonly use: ActionUse;
  readonly allowShop: boolean;
  readonly issues: readonly RuleIssue[];
  readonly path: string;
  readonly onChange?: (
    next: readonly Action[] | undefined,
    label: string,
  ) => void;
}): PropertyGroup {
  const {
    prefix,
    title,
    actions = [],
    use,
    allowShop,
    issues,
    path,
    onChange,
  } = p;
  const cat = storyCatalogues();
  const disabled = !onChange;
  const permitted = allowedActions(use).filter(
    (a) => allowShop || a.id !== "open-shop",
  );
  const err = (sub: string) =>
    issues.find((i) => i.path === sub || i.path.startsWith(sub + "."))?.message;

  const fields: PropertyField[] = [
    {
      id: `${prefix}-count`,
      label: "Actions",
      kind: "number",
      min: 0,
      max: 8,
      step: 1,
      value: actions.length,
      disabled,
      invalid: err(path),
      onChange: (n) => {
        if (!onChange) return;
        const count = Math.max(0, Math.min(8, Math.round(n)));
        const fallback = permitted[0]?.id ?? "remember";
        const next = Array.from({ length: count }, (_, i) =>
          i < actions.length ? actions[i]! : defaultAction(fallback),
        );
        onChange(next.length ? next : undefined, "Change actions");
      },
    },
  ];

  actions.forEach((act, idx) => {
    const actPath = `${path}.${idx}`;
    const opts: Option[] = permitted.map((a) => ({
      value: a.id,
      label: a.label,
    }));
    if (!opts.some((o) => o.value === act.do)) {
      const existing = ACTIONS.find((a) => a.id === act.do);
      opts.unshift({ value: act.do, label: existing?.label ?? act.do });
    }
    fields.push({
      id: `${prefix}-${idx}-do`,
      label: `Action ${idx + 1}`,
      kind: "choice",
      value: act.do,
      options: opts,
      disabled,
      invalid: err(`${actPath}.do`),
      onChange: (nextId) => {
        if (!onChange) return;
        const next = actions.map((item, i) =>
          i === idx ? defaultAction(nextId as ActionId) : item,
        );
        onChange(next, "Change action");
      },
    });

    const spec = ACTIONS.find((a) => a.id === act.do);
    if (!spec) return;
    const row = act as unknown as Record<string, unknown>;
    for (const v of spec.values) {
      const vp = `${actPath}.${v.key}`;
      const update = (val: unknown) => {
        if (!onChange) return;
        const updated = withKey(row, v.key, val) as unknown as Action;
        onChange(
          actions.map((item, i) => (i === idx ? updated : item)),
          `Edit ${v.label}`,
        );
      };
      if (v.type === "number") {
        const cur =
          typeof row[v.key] === "number" ? (row[v.key] as number) : undefined;
        fields.push(
          v.required
            ? {
                id: `${prefix}-${idx}-${v.key}`,
                label: v.label,
                kind: "number",
                min: v.min,
                max: v.max,
                step: 1,
                value: cur ?? v.min ?? 1,
                disabled,
                invalid: err(vp),
                onChange: (next) => update(Math.round(next)),
              }
            : {
                id: `${prefix}-${idx}-${v.key}`,
                label: v.label,
                kind: "text",
                max: 10,
                value: cur !== undefined ? String(cur) : "",
                disabled,
                invalid: err(vp),
                onChange: (typed) => {
                  const n = Number(typed);
                  update(
                    typed.trim() && Number.isFinite(n)
                      ? Math.round(n)
                      : undefined,
                  );
                },
              },
        );
      } else if (v.type === "line" || v.type === "key") {
        fields.push({
          id: `${prefix}-${idx}-${v.key}`,
          label: v.label,
          kind: "text",
          max: v.type === "key" ? 40 : 600,
          value: typeof row[v.key] === "string" ? (row[v.key] as string) : "",
          disabled,
          invalid: err(vp),
          onChange: (next) => update(next || undefined),
        });
      } else {
        fields.push({
          id: `${prefix}-${idx}-${v.key}`,
          label: v.label,
          kind: "choice",
          value: typeof row[v.key] === "string" ? (row[v.key] as string) : "",
          options: valueOptions(v, cat),
          disabled,
          invalid: err(vp),
          onChange: (next) => update(next),
        });
      }
    }
  });

  return { id: prefix, title, fields };
}

// ------------------------------------------------------------------ semantic diff (compare with live)

export function storyDifferences(
  kind: StoryKind,
  before: StoryValue | undefined,
  after: StoryValue,
): ChangeItem[] {
  if (!before) return [];
  const out: ChangeItem[] = [];
  const push = (id: string, label: string, b?: string, a?: string) => {
    if (b === a) return;
    out.push({ id, label, before: b, after: a });
  };
  push("name", "Name", before.name, after.name);
  push("about", "About", before.about ?? "None", after.about ?? "None");
  push(
    "off",
    "Switched off",
    before.off ? "Yes" : "No",
    after.off ? "Yes" : "No",
  );

  if (kind === "dialogue") {
    const b = before as Dialogue,
      a = after as Dialogue;
    if (JSON.stringify(b.people) !== JSON.stringify(a.people))
      push("people", "Who talks", b.people.join(", "), a.people.join(", "));
    const maxE = Math.max(b.entries.length, a.entries.length);
    for (let i = 0; i < maxE; i++) {
      const be = b.entries[i],
        ae = a.entries[i];
      if (JSON.stringify(be) !== JSON.stringify(ae))
        push(
          `entries.${i}`,
          `Opening ${i + 1}`,
          be ? `${conditionSummary(be.when)} → ${be.go}` : "None",
          ae ? `${conditionSummary(ae.when)} → ${ae.go}` : "Removed",
        );
    }
    const keys = new Set([...Object.keys(b.nodes), ...Object.keys(a.nodes)]);
    for (const k of keys) {
      const bn = b.nodes[k],
        an = a.nodes[k];
      if (!bn && an) {
        push(
          `nodes.${k}`,
          `Line ${k}`,
          undefined,
          `Added (“${an.text.slice(0, 32)}”)`,
        );
        continue;
      }
      if (bn && !an) {
        push(`nodes.${k}`, `Line ${k}`, `“${bn.text.slice(0, 32)}”`, "Removed");
        continue;
      }
      if (!bn || !an) continue;
      if (bn.text !== an.text)
        push(`nodes.${k}.text`, `Line ${k}: Text`, bn.text, an.text);
      if ((bn.mood ?? "neutral") !== (an.mood ?? "neutral"))
        push(
          `nodes.${k}.mood`,
          `Line ${k}: Face`,
          readable(bn.mood ?? "neutral"),
          readable(an.mood ?? "neutral"),
        );
      if (JSON.stringify(bn.do ?? []) !== JSON.stringify(an.do ?? []))
        push(
          `nodes.${k}.do`,
          `Line ${k}: Actions`,
          (bn.do ?? []).map(actionSummary).join("; ") || "None",
          (an.do ?? []).map(actionSummary).join("; ") || "None",
        );
      if (JSON.stringify(bn.choices) !== JSON.stringify(an.choices)) {
        const bIds = new Map(bn.choices.map((c) => [c.id, c])),
          aIds = new Map(an.choices.map((c) => [c.id, c]));
        for (const cid of new Set([...bIds.keys(), ...aIds.keys()])) {
          const bc = bIds.get(cid),
            ac = aIds.get(cid);
          if (JSON.stringify(bc) !== JSON.stringify(ac))
            push(
              `nodes.${k}.choices.${cid}`,
              `Line ${k} · Choice ${cid}`,
              bc ? `${bc.text} → ${bc.go}` : "None",
              ac ? `${ac.text} → ${ac.go}` : "Removed",
            );
        }
      }
    }
  } else if (kind === "quest") {
    const b = before as Quest,
      a = after as Quest;
    push("summary", "Summary", b.summary, a.summary);
    push("giver", "Giver", b.giver, a.giver);
    push("level", "Level", String(b.level), String(a.level));
    push("music", "Music track", b.music ?? "None", a.music ?? "None");
    if (isJobQuest(b) || isJobQuest(a)) {
      push(
        "job",
        "Counter job",
        isJobQuest(b) ? b.job : "None",
        isJobQuest(a) ? a.job : "None",
      );
    } else {
      if (JSON.stringify(b.when) !== JSON.stringify(a.when))
        push(
          "when",
          "Condition",
          conditionSummary(b.when),
          conditionSummary(a.when),
        );
      push(
        "repeatMinutes",
        "Repeats after",
        b.repeatMinutes !== undefined ? `${b.repeatMinutes} min` : "Once",
        a.repeatMinutes !== undefined ? `${a.repeatMinutes} min` : "Once",
      );
      const maxS = Math.max(b.steps.length, a.steps.length);
      for (let i = 0; i < maxS; i++) {
        const bs = b.steps[i],
          as = a.steps[i];
        if (JSON.stringify(bs) !== JSON.stringify(as))
          push(
            `steps.${i}`,
            `Step ${i + 1}`,
            bs ? `${stepTargetLabel(bs)} (“${bs.text}”)` : "None",
            as ? `${stepTargetLabel(as)} (“${as.text}”)` : "Removed",
          );
      }
      if (JSON.stringify(b.reward) !== JSON.stringify(a.reward))
        push(
          "reward",
          "Reward",
          rewardSummary(b.reward),
          rewardSummary(a.reward),
        );
    }
  } else {
    const b = before as Behaviour,
      a = after as Behaviour;
    push("start", "First state", b.start, a.start);
    const keys = new Set([...Object.keys(b.states), ...Object.keys(a.states)]);
    for (const k of keys) {
      const bs = b.states[k],
        as = a.states[k];
      if (!bs && as) {
        push(
          `states.${k}`,
          `State ${k}`,
          undefined,
          `Added (${as.rules.length} rules)`,
        );
        continue;
      }
      if (bs && !as) {
        push(
          `states.${k}`,
          `State ${k}`,
          `${bs.rules.length} rules`,
          "Removed",
        );
        continue;
      }
      if (bs && as && JSON.stringify(bs.rules) !== JSON.stringify(as.rules)) {
        push(
          `states.${k}.rules`,
          `State ${k}: Rules`,
          `${bs.rules.length} rule${bs.rules.length === 1 ? "" : "s"}`,
          `${as.rules.length} rule${as.rules.length === 1 ? "" : "s"}`,
        );
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ player presets & try-out engines

export interface PlayerPreset {
  readonly id: string;
  readonly label: string;
  readonly playerName: string;
  readonly tester?: boolean;
  readonly weaponRaised: boolean;
  readonly wanted: boolean;
  readonly room: string;
  readonly level: number;
  readonly money: Readonly<Record<string, number>>;
  readonly items: Readonly<Record<string, number>>;
  readonly earned: Readonly<Record<string, number>>;
  readonly atWar: readonly string[];
  readonly quests: Readonly<Record<string, QuestState>>;
  readonly notes: Readonly<Record<string, number>>;
}

export const PLAYER_PRESETS: readonly PlayerPreset[] = [
  {
    id: "first",
    label: "First visit",
    playerName: "Visitor",
    weaponRaised: false,
    wanted: false,
    room: "atrium",
    level: 1,
    money: { credits: 500 },
    items: {},
    earned: { federation: 0 },
    atWar: [],
    quests: {
      "find-your-feet": "free",
      "patrol-federation": "free",
      "locker-stock": "free",
    },
    notes: {},
  },
  {
    id: "regular",
    label: "Regular",
    playerName: "Regular",
    weaponRaised: false,
    wanted: false,
    room: "atrium",
    level: 5,
    money: { credits: 2500 },
    items: {},
    earned: { federation: 40 },
    atWar: [],
    quests: {
      "find-your-feet": "done",
      "patrol-federation": "free",
      "locker-stock": "free",
    },
    notes: { met: 1 },
  },
  {
    id: "crest",
    label: "Orion Crest 100+",
    playerName: "Officer",
    weaponRaised: false,
    wanted: false,
    room: "atrium",
    level: 12,
    money: { credits: 8000 },
    items: { medkit: 2 },
    earned: { federation: 150 },
    atWar: [],
    quests: {
      "find-your-feet": "done",
      "patrol-federation": "ready",
      "locker-stock": "ready",
    },
    notes: { met: 3 },
  },
  {
    id: "tester",
    label: "Tester",
    playerName: "Tester",
    tester: true,
    weaponRaised: false,
    wanted: false,
    room: "atrium",
    level: 5,
    money: { credits: 1000 },
    items: {},
    earned: { federation: 25 },
    atWar: [],
    quests: {},
    notes: {},
  },
  {
    id: "armed",
    label: "Weapon raised",
    playerName: "Armed visitor",
    tester: true,
    weaponRaised: true,
    wanted: false,
    room: "atrium",
    level: 4,
    money: { credits: 600 },
    items: {},
    earned: {},
    atWar: [],
    quests: {},
    notes: {},
  },
  {
    id: "wanted",
    label: "Wanted",
    playerName: "Suspect",
    weaponRaised: false,
    wanted: true,
    room: "atrium",
    level: 4,
    money: { credits: 600 },
    items: {},
    earned: {},
    atWar: [],
    quests: {},
    notes: {},
  },
];

function nowClock() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function createFacts(
  preset: PlayerPreset,
  notes: Map<string, { value: number; atMs: number }>,
  quests: Map<string, QuestState>,
  nowMs: number,
  extraItems?: ReadonlyMap<string, number>,
): Facts {
  return {
    weaponRaised: () => preset.weaponRaised,
    room: () => preset.room,
    wanted: () => preset.wanted,
    tester: () => !!preset.tester,
    itemCount: (id) => (preset.items[id] ?? 0) + (extraItems?.get(id) ?? 0),
    money: (currency) => preset.money[currency] ?? 0,
    level: () => preset.level,
    earned: (factionId) => preset.earned[factionId] ?? 0,
    atWar: (factionId) => preset.atWar.includes(factionId),
    quest: (id) => quests.get(id) ?? preset.quests[id] ?? "free",
    note: (key) => {
      const n = notes.get(key);
      return n
        ? { value: n.value, ageMs: Math.max(0, nowMs - n.atMs) }
        : undefined;
    },
  };
}

/** Runs a draft dialogue locally in the real TalkWindow without touching the server. */
export function createDialogueTryout(
  dialogue: Dialogue,
  speakerId: string,
  preset: PlayerPreset,
) {
  let seq = 0,
    serial = 1,
    nodeId: string | undefined,
    shopOpened = false,
    ended = false;
  const nowMs = 600_000;
  const notes = new Map<string, { value: number; atMs: number }>(
    Object.entries(preset.notes).map(([k, value]) => [
      k,
      { value, atMs: nowMs - 60_000 },
    ]),
  );
  const quests = new Map<string, QuestState>(Object.entries(preset.quests));
  const history: { own: boolean; text: string }[] = [];
  const traces: StoryTraceRow[] = [];

  const log = (badge: string, tone: StoryTraceRow["tone"], text: string) => {
    traces.unshift({
      id: `try-${++seq}`,
      time: nowClock(),
      badge,
      tone,
      text,
    });
    if (traces.length > 40) traces.length = 40;
  };

  const facts = () => createFacts(preset, notes, quests, nowMs);

  const applyActions = (actions: readonly Action[] | undefined) => {
    for (const act of actions ?? []) {
      if (act.do === "remember") {
        const prev = notes.get(act.key)?.value ?? 0;
        notes.set(act.key, { value: prev + (act.add ?? 1), atMs: nowMs });
      } else if (act.do === "forget") {
        notes.delete(act.key);
      } else if (act.do === "open-shop") {
        shopOpened = true;
      } else if (act.do === "start-quest") {
        quests.set(act.quest, "active");
      } else if (act.do === "finish-quest") {
        quests.set(act.quest, "done");
      }
    }
  };

  const enterNode = (next: string) => {
    const node = dialogue.nodes[next];
    if (!node) {
      nodeId = undefined;
      ended = true;
      log(
        "Failed",
        "danger",
        `Node “${next}” does not exist in this dialogue.`,
      );
      return;
    }
    nodeId = next;
    serial++;
    applyActions(node.do);
    const nodeWhy = explainNode(dialogue, next, facts());
    const locked = nodeWhy.parts?.filter((p) => !p.ok).length ?? 0;
    log(
      "Line",
      "primary",
      `Showing ${next}: ${node.choices.length - locked} open, ${locked} locked/hidden.`,
    );
  };

  const open = openingOf(dialogue, facts());
  const openWhy = explainOpening(dialogue, facts());
  if (!open) {
    ended = true;
    log("Held back", "warning", openWhy.why);
  } else {
    log(
      open.quiet ? "Shop first" : "Started",
      open.quiet ? "neutral" : "success",
      `${openWhy.why} (${explanationLines(openWhy).slice(1, 3).join(" · ")})`,
    );
    enterNode(open.go);
  }

  const linkHost = {
    spot: () => undefined,
    guide: () => {},
  };

  const view = (): TalkView | undefined => {
    if (!nodeId || ended) return undefined;
    const node = dialogue.nodes[nodeId];
    if (!node) return undefined;
    const npc = npcProfile(speakerId);
    const speakerName = npc?.name ?? speakerId;
    const emblem =
      npc?.faction && isFaction(npc.faction)
        ? FACTION_EMBLEMS[npc.faction]
        : undefined;
    const filled = fillNames(node.text, {
      player: preset.playerName,
      speaker: speakerName,
    });
    const offered = offeredChoices(node, facts());
    return {
      key: `try:${speakerId}:${nodeId}:${serial}`,
      name: speakerName,
      role: npc?.role ?? "Station crew",
      ...(emblem && {
        faction: {
          name: factionName(npc!.faction!),
          color: emblem.color,
          emblem: emblem.emblem,
        },
      }),
      mood: (node.mood ?? "neutral") as TalkMood,
      parts: talkParts(filled, linkHost),
      choices: offered.map((o, i) => ({
        n: i + 1,
        kind: o.choice.kind as TalkChoiceKind,
        text: o.choice.text,
        ...(o.locked && { locked: o.locked }),
        ...(o.choice.hint && { hint: o.choice.hint as TalkHint }),
        ...(o.choice.hintText && { hintText: o.choice.hintText }),
      })),
      history,
      pending: false,
      connected: true,
    };
  };

  const choose = (n: number) => {
    const current = view();
    if (!current || !nodeId) return;
    const node = dialogue.nodes[nodeId];
    if (!node) return;
    const offered = offeredChoices(node, facts());
    const picked = offered[n - 1];
    if (!picked || picked.locked) return;
    history.push(
      { own: false, text: plainText(current.parts) },
      { own: true, text: picked.choice.text },
    );
    applyActions(picked.choice.do);
    if (picked.choice.do?.length) {
      log("Action", "primary", picked.choice.do.map(actionSummary).join(", "));
    }
    if (picked.choice.go === TALK_END) {
      ended = true;
      nodeId = undefined;
      log(
        shopOpened ? "Shop" : "Ended",
        "success",
        shopOpened
          ? "Answer opened the shop and paused the talk."
          : `Answer “${picked.choice.text}” ended the talk.`,
      );
    } else {
      enterNode(picked.choice.go);
    }
  };

  return {
    get nodeId() {
      return nodeId;
    },
    get ended() {
      return ended;
    },
    get traces(): readonly StoryTraceRow[] {
      return traces;
    },
    view,
    choose,
    leave() {
      ended = true;
      nodeId = undefined;
      log("Ended", "neutral", "Closed the test conversation.");
    },
  };
}

/** Walks a draft quest step-by-step using the real #879 quest evaluator and step conditions. */
export function createQuestTryout(quest: Quest, preset: PlayerPreset) {
  let seq = 0;
  const nowMs = 600_000;
  const notes = new Map<string, { value: number; atMs: number }>(
    Object.entries(preset.notes).map(([k, value]) => [
      k,
      { value, atMs: nowMs - 60_000 },
    ]),
  );
  const quests = new Map<string, QuestState>(Object.entries(preset.quests));
  const bag = new Map<string, number>();
  let progress: QuestProgress | undefined;
  const traces: StoryTraceRow[] = [];

  const log = (badge: string, tone: StoryTraceRow["tone"], text: string) => {
    traces.unshift({
      id: `qtry-${++seq}`,
      time: nowClock(),
      badge,
      tone,
      text,
    });
    if (traces.length > 40) traces.length = 40;
  };
  const facts = () => createFacts(preset, notes, quests, nowMs, bag);

  const currentState = (): QuestState | "job" =>
    isJobQuest(quest) ? "job" : questState(quest, progress, facts(), nowMs);

  if (isJobQuest(quest)) {
    log(
      "Job",
      "neutral",
      `Backed by counter job ${quest.job}. Steps and rewards come from the station job.`,
    );
  } else {
    const why = explainQuest(quest, progress, facts(), nowMs);
    log(
      why.ok ? "Ready" : "Locked",
      why.ok ? "success" : "warning",
      `${why.why} (${explanationLines(why).slice(1).join(" · ")})`,
    );
  }

  const activeStepIndex = (): number | undefined => {
    if (isJobQuest(quest) || !progress?.open) return undefined;
    const counted = countedSteps(quest);
    if (progress.step < counted.length) return progress.step;
    return broughtStep(quest) ? quest.steps.length - 1 : undefined;
  };

  return {
    get state() {
      return currentState();
    },
    get stepIndex() {
      return activeStepIndex();
    },
    get activeMusic() {
      const idx = activeStepIndex();
      return idx !== undefined ? questMusicOf(quest, idx) : (quest.music ?? "");
    },
    get traces(): readonly StoryTraceRow[] {
      return traces;
    },
    take() {
      if (isJobQuest(quest)) return;
      const st = currentState();
      if (st !== "free") {
        const why = explainQuest(quest, progress, facts(), nowMs);
        log(
          "Held back",
          "warning",
          `Cannot start as ${preset.label}: ${explanationLines(why).slice(1).join(" · ")}`,
        );
        return;
      }
      progress = { open: true, step: 0, have: 0, finished: 0, finishedMs: 0 };
      const track = questMusicOf(quest, 0);
      log(
        "Started",
        "success",
        `Accepted “${quest.name}” as ${preset.label}.${track ? ` Music: ${track}.` : ""}`,
      );
    },
    advanceStep() {
      if (isJobQuest(quest) || !progress?.open) return;
      const counted = countedSteps(quest);
      if (progress.step < counted.length) {
        const step = counted[progress.step]!;
        if (step.when) {
          const check = explain(step.when, facts());
          if (!check.ok) {
            log(
              "Held back",
              "warning",
              `Step ${progress.step + 1} (${step.id}) blocked: ${explanationLines(check).join(" · ")}`,
            );
            return;
          }
        }
        const event =
          step.kind === "visit"
            ? ({ kind: "visit", place: step.place } as const)
            : step.kind === "talk"
              ? ({ kind: "talk", person: step.person } as const)
              : ({ kind: "buy", item: step.item, count: step.count } as const);
        const next = questStep(quest, progress, event, facts());
        if (!next) {
          log(
            "Held back",
            "warning",
            `Step ${progress.step + 1} did not advance.`,
          );
          return;
        }
        if (step.kind === "buy") {
          bag.set(step.item, (bag.get(step.item) ?? 0) + step.count);
        }
        progress = { ...progress, ...next };
        const nextTrack =
          activeStepIndex() !== undefined
            ? questMusicOf(quest, activeStepIndex()!)
            : "";
        log(
          "Step",
          "success",
          `Completed step ${step.id} (${stepTargetLabel(step)}).${nextTrack ? ` Music: ${nextTrack}.` : ""}`,
        );
        return;
      }
      const brings = broughtStep(quest);
      if (brings) {
        if (brings.when) {
          const check = explain(brings.when, facts());
          if (!check.ok) {
            log(
              "Held back",
              "warning",
              `Bring step blocked: ${explanationLines(check).join(" · ")}`,
            );
            return;
          }
        }
        const have = facts().itemCount(brings.item);
        if (have < brings.count) {
          bag.set(
            brings.item,
            (bag.get(brings.item) ?? 0) + (brings.count - have),
          );
        }
        log(
          "Ready",
          "success",
          `Collected ${brings.count}× ${brings.item}. Ready to report to ${npcProfile(quest.giver)?.name ?? quest.giver}.`,
        );
      }
    },
    handIn() {
      if (isJobQuest(quest) || !progress?.open) return;
      if (currentState() !== "ready") {
        log("Held back", "warning", "Finish all steps before handing in.");
        return;
      }
      progress = {
        open: false,
        step: 0,
        have: 0,
        finished: progress.finished + 1,
        finishedMs: nowMs,
      };
      log(
        "Paid",
        "success",
        `Handed in! Reward: ${rewardSummary(quest.reward)}.${quest.repeatMinutes ? ` Again in ${quest.repeatMinutes} min.` : " One-time quest completed."}`,
      );
    },
  };
}

/** Runs a draft reaction locally with signals and elapsed time, logging every explanation. */
export function createBehaviourTryout(
  behaviour: Behaviour,
  preset: PlayerPreset,
) {
  let seq = 0,
    nowMs = 600_000,
    moment: BehaviourMoment = { state: behaviour.start, sinceMs: nowMs };
  const notes = new Map<string, { value: number; atMs: number }>(
    Object.entries(preset.notes).map(([k, value]) => [
      k,
      { value, atMs: nowMs - 60_000 },
    ]),
  );
  const quests = new Map<string, QuestState>(Object.entries(preset.quests));
  const traces: StoryTraceRow[] = [
    {
      id: "try-0",
      time: nowClock(),
      badge: "Started",
      tone: "success",
      text: `Ready in state ${behaviour.start} as ${preset.label}. Send a signal or advance time.`,
    },
  ];
  const log = (badge: string, tone: StoryTraceRow["tone"], text: string) => {
    traces.unshift({
      id: `try-${++seq}`,
      time: nowClock(),
      badge,
      tone,
      text,
    });
    if (traces.length > 40) traces.length = 40;
  };
  const facts = () => createFacts(preset, notes, quests, nowMs);

  const step = (signals: ReadonlySet<SignalId>, label: string) => {
    const why = explainBehaviour(behaviour, moment, signals, facts(), nowMs);
    const fired = stepBehaviour(behaviour, moment, signals, facts(), nowMs);
    if (!fired) {
      log(
        "Held back",
        "warning",
        `${label}: ${why.why} — ${explanationLines(why).slice(1, 3).join(" · ")}`,
      );
      return;
    }
    const prev = moment.state;
    for (const act of fired.rule.do ?? []) {
      if (act.do === "remember")
        notes.set(act.key, {
          value: (notes.get(act.key)?.value ?? 0) + (act.add ?? 1),
          atMs: nowMs,
        });
      else if (act.do === "forget") notes.delete(act.key);
    }
    moment = { state: fired.state, sinceMs: nowMs };
    const actionsText = (fired.rule.do ?? []).map(actionSummary).join("; ");
    log(
      "Fired",
      "success",
      `${label}: ${prev} → ${fired.state}${actionsText ? ` · ${actionsText}` : ""}`,
    );
  };

  return {
    get state() {
      return moment.state;
    },
    get ageSeconds() {
      return Math.round((nowMs - moment.sinceMs) / 1000);
    },
    get traces(): readonly StoryTraceRow[] {
      return traces;
    },
    signal(id: SignalId) {
      step(new Set([id]), `Signal ${id}`);
    },
    advance(seconds: number) {
      nowMs += seconds * 1000;
      step(
        new Set(),
        `After +${seconds}s (in ${moment.state} ${this.ageSeconds}s)`,
      );
    },
  };
}

export const MOOD_OPTIONS: readonly Option[] = MOODS.map((m) => ({
  value: m,
  label: readable(m),
}));
export const CHOICE_KIND_OPTIONS: readonly Option[] = CHOICE_KINDS.map((k) => ({
  value: k,
  label: readable(k),
}));
export const HINT_OPTIONS: readonly Option[] = [
  { value: "", label: "None" },
  ...HINTS.map((h) => ({ value: h, label: readable(h) })),
];
export const SIGNAL_OPTIONS: readonly Option[] = [
  { value: "", label: "None (timer only)" },
  ...SIGNALS.map((s) => ({ value: s.id, label: s.label })),
];
export const QUEST_STEP_KIND_OPTIONS: readonly Option[] = QUEST_STEPS.map(
  (k) => ({
    value: k,
    label: readable(k),
  }),
);
export type {
  Behaviour,
  BehaviourRule,
  ChoiceKind,
  Condition,
  Dialogue,
  DialogueChoice,
  DialogueEntry,
  DialogueNode,
  Hint,
  JobQuest,
  Mood,
  Quest,
  QuestReward,
  QuestStep,
  SignalId,
  StepQuest,
};
