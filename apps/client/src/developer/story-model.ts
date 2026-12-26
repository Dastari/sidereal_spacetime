/**
 * Pure model for the Stories room (#876 item 9, on #879): approved catalogues, graph layout for
 * conversations, quests, and reactions, vocabulary-locked condition/action editors, live
 * validation (including the repeatable-quest money-loop guard), semantic live diff, and try-out
 * simulators.
 */
import type {
  StoryGraphEdge,
  StoryGraphNode,
  StoryTimelineProps,
  StoryTraceRow,
} from "@sidereal/canvas-ui/developer";
import {
  nameText,
  type ChangeItem,
  type KitTone,
  type PropertyField,
  type PropertyGroup,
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
  canTakeQuest,
  QUEST_DEEDS,
  stepCount,
  ACTIONS,
  CHOICE_KINDS,
  CUES,
  CONDITIONS,
  HINTS,
  MOODS,
  QUEST_STEPS,
  SCENE_EASES,
  SCENE_FADE_TARGETS,
  SCENE_POSES,
  SCENE_WALK_SPEEDS,
  SIGNALS,
  TALK_END,
  asQuest,
  behaviourGraphIssues,
  behaviourIssues,
  broughtStep,
  countedSteps,
  dialogueGraphIssues,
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
  firstWords,
  opensShop,
  pageName,
  questIssues,
  questMusicOf,
  questState,
  questStep,
  sceneIssues,
  sceneStateAt,
  stepBehaviour,
  storyCrossLinks,
  storySetIssues,
  storyUsedBy,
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
  type Cue,
  type Mood,
  type Quest,
  type QuestProgress,
  QUEST_FAILS,
  RULE_LIMITS,
  type QuestReward,
  type QuestState,
  type QuestStep,
  type RuleIssue,
  type Scene,
  type SceneActor,
  type SceneCue,
  type SceneCueKind,
  type SceneEase,
  type SceneFadeTarget,
  type ScenePose,
  type SceneWalkSpeed,
  type SignalId,
  type StepQuest,
  type StoryAuditCode,
  type StoryAuditIssue,
  type StoryCollection,
  type StoryLinkRole,
  type StoryReference,
  type ValueSpec,
} from "@sidereal/scripting/rules";
import { knowsId, questEconomyIssues } from "@sidereal/sim/rule-definitions";
import { PINNED_STATION_PLANS } from "@sidereal/sim/station-structure";
import { factionName, isFaction, talkParts } from "../talk-text";
import type { MusicTrack } from "./music";

export type StoryKind = "dialogue" | "quest" | "behaviour" | "scene";
export type StoryValue = Dialogue | Quest | Behaviour | Scene;

export interface Option {
  readonly value: string;
  readonly label: string;
}

export interface StoryCatalogues {
  /** Includes `<plan>.*` wildcards for dialogues. */
  readonly people: readonly Option[];
  /** Concrete NPCs only (no wildcards), for quest givers, `talk` steps and scene cast. */
  readonly concretePeople: readonly Option[];
  /** Without the visitors: nobody can talk with those who only pass through. */
  readonly talkers: readonly Option[];
  readonly stations: readonly Option[];
  readonly places: readonly Option[];
  readonly jobs: readonly Option[];
  readonly items: readonly Option[];
  readonly currencies: readonly Option[];
  readonly factions: readonly Option[];
  readonly rooms: readonly Option[];
  readonly quests: readonly Option[];
  readonly scenes: readonly Option[];
}

let cachedCatalogues: StoryCatalogues | undefined;
let questOptions: readonly Option[] = [];
let questNames: ReadonlyMap<string, Quest> = new Map();
const questName = (id: string) => `“${questNames.get(id)?.name ?? id}”`;
let sceneOptions: readonly Option[] = [];
/** The quests that the server gave the editor. The stories never go into the browser's own code. */
export function setQuestOptions(quests: ReadonlyMap<string, Quest>) {
  questNames = quests;
  questOptions = [...quests].map(([value, { name }]) => ({
    value,
    label: `${name} (${value})`,
  }));
}
/** The scenes that the server gave the editor. */
export function setSceneOptions(scenes: ReadonlyMap<string, Scene>) {
  sceneOptions = [...scenes].map(([value, { name }]) => ({
    value,
    label: `${name} (${value})`,
  }));
}

export function roomsOfStation(stationId: string): readonly Option[] {
  const plan = PINNED_STATION_PLANS.find((p) => p.plan.id === stationId)?.plan;
  if (!plan) return storyCatalogues().rooms;
  return plan.rooms.map((r) => ({ value: r.id, label: `${r.name} (${r.id})` }));
}

/** Approved shelf only: real station NPCs, places, jobs, items, currencies, public factions, rooms, and quest IDs. */
export function storyCatalogues(): StoryCatalogues {
  if (cachedCatalogues) return cachedCatalogues;
  const people: Option[] = [];
  const concretePeople: Option[] = [],
    talkers: Option[] = [];
  const stations: Option[] = [];
  const places: Option[] = [];
  const roomMap = new Map<string, string>();
  for (const { plan } of PINNED_STATION_PLANS) {
    stations.push({ value: plan.id, label: `${plan.name} (${plan.id})` });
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
      if (npc.trade !== "visitor") talkers.push(opt);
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
    talkers,
    stations,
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
    get scenes() {
      return sceneOptions;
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
  if (kind === "scene") return sceneIssues(value, knowsId);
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
    case "developer":
      return "Has developer rights";
    case "alarm":
      return "There is an alarm on the station";
    case "in-room":
      return `In ${c.rooms.join(", ")}`;
    case "on-station":
      return `On station ${c.station}`;
    case "at-helm":
      return "At the helm";
    case "berth":
      return `Berth ${c.state} at ${c.station}`;
    case "has-item":
      return `Carries ${c.count ?? 1}× ${itemLabel(c.item)}`;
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
      return `Quest ${questName(c.quest)}: ${c.state}`;
    case "unknown-place":
      return `Does not know: ${readable(c.place)}`;
    case "knows":
      return `Knows: ${c.fact}`;
    case "can-learn":
      return `Can learn: ${c.fact}`;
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
    case "raise-alarm":
      return "Raise the alarm of the station";
    case "station-state":
      return `Station: ${a.level}${a.minutes ? ` (${a.minutes}m)` : ""}`;
    case "watch-warn":
      return "Warning by the Watch";
    case "open-shop":
      return "Open the shop";
    case "start-quest":
      return `Start quest ${questName(a.quest)}`;
    case "finish-quest":
      return `Finish quest ${questName(a.quest)}`;
    case "take-money":
      return `Take ${a.amount} ${a.currency}`;
    case "take-item":
      return `Take ${a.count ?? 1}× ${itemLabel(a.item)}`;
    case "give-money":
      return `Give ${a.amount} ${a.currency} (${a.once})`;
    case "give-item":
      return `Give ${a.count ?? 1}× ${a.item} (${a.once})`;
    case "play-scene":
      return `Play scene ${a.scene}`;
    case "tell-place":
      return `Tell where: ${readable(a.place)}`;
    case "learn":
      return `Learn: ${a.fact}`;
    case "stop-reading":
      return "Stop the reading";
  }
}

export function rewardSummary(r: QuestReward): string {
  const parts: string[] = [];
  if (r.credits) parts.push(`${r.credits} credits`);
  if (r.chits)
    parts.push(`${r.chits.amount} ${factionName(r.chits.faction)} chits`);
  if (r.experience) parts.push(`${r.experience} XP`);
  for (const item of r.items ?? [])
    parts.push(`${item.count}× ${itemLabel(item.item)}`);
  return parts.join(", ") || "Nothing";
}

const placeLabel = (id: string) => {
    const [station, room] = id.split(".");
    return (
      PINNED_STATION_PLANS.find((p) => p.plan.id === station)?.plan.rooms.find(
        (r) => r.id === room,
      )?.name ?? id
    );
  },
  itemLabel = (id: string) =>
    INVENTORY_DEFINITIONS.find((d) => d.id === id)?.name ?? id;

export function stepTargetLabel(step: QuestStep): string {
  switch (step.kind) {
    case "visit":
      return `Visit ${placeLabel(step.place)}`;
    case "talk":
      return `Talk to ${npcProfile(step.person)?.name ?? step.person}`;
    case "buy":
      return `Buy ${step.count}× ${itemLabel(step.item)}`;
    case "deed":
      return `${step.count}× ${QUEST_DEEDS.find((d) => d.id === step.deed)?.label ?? step.deed}`;
    case "bring":
      return `Bring ${step.count}× ${itemLabel(step.item)}`;
    case "until":
      return conditionSummary(step.when);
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
    case "developer":
      return { is: "developer" };
    case "alarm":
      return { is: "alarm" };
    case "in-room":
      return { is: "in-room", rooms: [cat.rooms[0]?.value ?? "atrium"] };
    case "on-station":
      return {
        is: "on-station",
        station: cat.stations[0]?.value ?? "keystone",
      };
    case "at-helm":
      return { is: "at-helm" };
    case "unknown-place":
      return { is: "unknown-place", place: "wild-gates" };
    case "knows":
      return { is: "knows", fact: "keystone-ice.seen" };
    case "can-learn":
      return { is: "can-learn", fact: "keystone-ice.seen" };
    case "berth":
      return {
        is: "berth",
        station: cat.stations[0]?.value ?? "keystone",
        state: "held",
      };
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
    case "raise-alarm":
      return { do: "raise-alarm" };
    case "station-state":
      return { do: "station-state", level: "evacuation" };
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
    case "play-scene":
      return { do: "play-scene", scene: "welcome-scene" };
    case "tell-place":
      return { do: "tell-place", place: "wild-gates" };
    case "learn":
      return { do: "learn", fact: "keystone-ice.seen" };
    case "stop-reading":
      return { do: "stop-reading" };
  }
}

/** The step with what it asks for as its words, until the author writes better ones. */
export function stepInWords(step: QuestStep, before?: QuestStep): QuestStep {
  return before &&
    (step.text !== before.text || before.text !== stepTargetLabel(before))
    ? step
    : { ...step, text: stepTargetLabel(step).slice(0, 120) };
}

export const defaultQuestStep = (
  id: string,
  kind: QuestStep["kind"],
): QuestStep => stepInWords(blankStep(id, kind));

function blankStep(id: string, kind: QuestStep["kind"]): QuestStep {
  const cat = storyCatalogues();
  switch (kind) {
    case "visit":
      return {
        id,
        kind: "visit",
        text: "",
        place: cat.places[0]?.value ?? "keystone.atrium",
      };
    case "talk":
      return {
        id,
        kind: "talk",
        text: "",
        person: cat.concretePeople[0]?.value ?? "keystone.general",
      };
    case "buy":
      return {
        id,
        kind: "buy",
        text: "",
        item: cat.items[0]?.value ?? "drink-water",
        count: 1,
      };
    case "deed":
      return {
        id,
        kind: "deed",
        text: "",
        deed: QUEST_DEEDS[0].id,
        count: 3,
      };
    case "bring":
      return {
        id,
        kind: "bring",
        text: "",
        item: cat.items[0]?.value ?? "medkit",
        count: 1,
      };
    case "until":
      return {
        id,
        kind: "until",
        text: "",
        when: { is: "at-helm" },
        leads: "helm",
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
    }
  | { readonly kind: "actor"; readonly actorId: string }
  | { readonly kind: "cue"; readonly cueId: string };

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
    case "actor":
      return `actor:${sel.actorId}`;
    case "cue":
      return `cue:${sel.cueId}`;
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
  audit: readonly StoryAuditIssue[] = [],
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const auto = autoLayoutDialogue(dialogue);
  const pos = (id: string) => {
    const ed = dialogue.nodes[id]?.editor;
    return ed ? { x: ed.x, y: ed.y } : (auto.get(id) ?? { x: 0, y: 0 });
  };
  const hasIssue = (prefix: string) =>
    issues.some((i) => i.path === prefix || i.path.startsWith(prefix + "."));
  const auditAt = (path: string) => audit.find((i) => i.path === path);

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
    const entryAudit = auditAt(`entries.${i}`);
    nodes.push({
      id,
      kind: "opening",
      title: `Opening ${i + 1}`,
      subtitle: conditionSummary(entry.when),
      icon: "flag",
      badge: entryAudit
        ? storyAuditBadge(entryAudit.code)
        : entry.quiet
          ? { label: "Shop first", tone: "neutral" }
          : undefined,
      tone: entryAudit ? "warning" : undefined,
      invalid: hasIssue(`entries.${i}`) || entryAudit?.severity === "error",
      x: Math.round(entryStart + i * entryGap),
      y: entryY,
    });
    if (Object.hasOwn(dialogue.nodes, entry.go)) {
      edges.push({
        id: `edge-${id}-${entry.go}`,
        from: id,
        to: `node:${entry.go}`,
        label: entry.when ? "if met" : "else",
        tone: entryAudit ? "warning" : entry.when ? "primary" : "neutral",
        dashed: !!entryAudit,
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
    const nodeAudit = auditAt(`nodes.${nodeId}`);
    nodes.push({
      id: `node:${nodeId}`,
      kind: "line",
      title: pageName(dialogue, nodeId),
      subtitle: snippet,
      icon: "chat",
      badge: nodeAudit
        ? storyAuditBadge(nodeAudit.code)
        : node.quest
          ? { label: "Quest", tone: "primary" }
          : node.mood && node.mood !== "neutral"
            ? { label: readable(node.mood), tone: "neutral" }
            : undefined,
      tone: nodeAudit?.severity === "warning" ? "warning" : undefined,
      active: activeNodeId === nodeId,
      invalid: hasIssue(`nodes.${nodeId}`) || nodeAudit?.severity === "error",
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
                : `To “${pageName(dialogue, choice.go)}”`,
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
            label: opensShop(choice) ? "Shop" : firstWords(choice.text, 16),
            dashed: true,
            tone: opensShop(choice) ? "success" : "neutral",
          });
        } else if (Object.hasOwn(dialogue.nodes, choice.go)) {
          edges.push({
            id: `e-${nodeId}-${ci}-${choice.go}`,
            from: `node:${nodeId}`,
            to: `node:${choice.go}`,
            label: firstWords(choice.text, 16),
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
            : step.kind === "until"
              ? "check"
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
  audit: readonly StoryAuditIssue[] = [],
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const auto = autoLayoutBehaviour(behaviour);
  const hasIssue = (prefix: string) =>
    issues.some((i) => i.path === prefix || i.path.startsWith(prefix + "."));
  const auditAt = (path: string) => audit.find((i) => i.path === path);
  const nodes: StoryGraphNode[] = [];
  const edges: StoryGraphEdge[] = [];

  for (const [stateId, state] of Object.entries(behaviour.states)) {
    const pos = state.editor ?? auto.get(stateId) ?? { x: 0, y: 0 };
    const stateAudit = auditAt(`states.${stateId}`);
    nodes.push({
      id: `state:${stateId}`,
      kind: "state",
      title: stateId,
      subtitle: `${state.rules.length} rule${state.rules.length === 1 ? "" : "s"}`,
      icon: stateId === behaviour.start ? "flag" : "siren",
      badge: stateAudit
        ? storyAuditBadge(stateAudit.code)
        : stateId === behaviour.start
          ? { label: "Start", tone: "success" }
          : undefined,
      tone: stateAudit?.severity === "warning" ? "warning" : undefined,
      active: activeStateId === stateId,
      invalid:
        hasIssue(`states.${stateId}`) || stateAudit?.severity === "error",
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
    case "scene":
      return cat.scenes;
    case "rooms":
      return cat.rooms;
    case "station":
      return cat.stations;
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
      const set = (rooms: readonly string[]) =>
        onChange?.(
          withKey(row, v.key, rooms) as unknown as Condition,
          `Set ${v.label}`,
        );
      out.push({
        id: `${prefix}-${v.key}-count`,
        label: `${v.label}: how many`,
        kind: "number",
        min: 1,
        max: RULE_LIMITS.rooms,
        step: 1,
        value: current.length,
        disabled,
        invalid: err(fieldPath),
        onChange: (n) =>
          set(
            Array.from(
              { length: Math.round(n) },
              (_, i) => current[i] ?? cat.rooms[0]!.value,
            ),
          ),
      });
      current.forEach((room, i) =>
        out.push({
          id: `${prefix}-${v.key}-${i}`,
          label: `Room ${i + 1}`,
          kind: "choice",
          value: room,
          options: cat.rooms,
          disabled,
          invalid: err(`${fieldPath}.${i}`),
          onChange: (next) =>
            set(current.map((old, at) => (at === i ? next : old))),
        }),
      );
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

/** How a quest begins and ends, in words. */
const QUEST_TERMS: readonly (readonly [
  id: string,
  label: string,
  of: (quest: StepQuest) => string,
])[] = [
  ["begins", "For every newcomer", (q) => (q.begins ? "Yes" : "No")],
  ["ends", "Over with its last step", (q) => (q.ends ? "Yes" : "No")],
  ["minutes", "Time limit", (q) => (q.minutes ? `${q.minutes} min` : "None")],
  [
    "fails",
    "Fails if",
    (q) =>
      QUEST_FAILS.filter((why) => q.fails?.includes(why)).join(", ") || "Never",
  ],
  [
    "gives",
    "Lent to the player",
    (q) =>
      q.gives?.map(({ item, count }) => `${count} ${item}`).join(", ") ||
      "Nothing",
  ],
];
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
    "In the game",
    before.off ? "No" : "Yes",
    after.off ? "No" : "Yes",
  );

  if (kind === "dialogue") {
    const b = before as Dialogue,
      a = after as Dialogue;
    push("music", "Music", b.music ?? "None", a.music ?? "None");
    if (JSON.stringify(b.people) !== JSON.stringify(a.people))
      push("people", "Who talks", b.people.join(", "), a.people.join(", "));
    // A new opening moves the ones below it. Only what differs in the middle is a change.
    const same = (x?: DialogueEntry, y?: DialogueEntry) =>
        !!x && JSON.stringify(x) === JSON.stringify(y),
      page = (of: Dialogue, go: string) =>
        go === TALK_END ? "the end" : `“${pageName(of, go)}”`,
      opening = (e?: DialogueEntry, of = a) =>
        e && `${conditionSummary(e.when)} → ${page(of, e.go)}`;
    let top = 0,
      below = 0;
    while (same(b.entries[top], a.entries[top])) top++;
    const most = Math.max(b.entries.length, a.entries.length) - top,
      least = Math.min(b.entries.length, a.entries.length) - top;
    while (
      below < least &&
      same(b.entries.at(-1 - below), a.entries.at(-1 - below))
    )
      below++;
    for (let i = top; i < top + most - below; i++)
      push(
        `entries.${i}`,
        `Opening ${i + 1}`,
        i < b.entries.length - below ? opening(b.entries[i], b) : undefined,
        i < a.entries.length - below ? opening(a.entries[i]) : undefined,
      );
    const keys = new Set([...Object.keys(b.nodes), ...Object.keys(a.nodes)]);
    for (const k of keys) {
      const bn = b.nodes[k],
        an = a.nodes[k],
        name = `“${pageName(an ? a : b, k)}”`;
      if (!bn && an) {
        push(
          `nodes.${k}`,
          `Page ${name}`,
          undefined,
          `“${an.text.slice(0, 32)}”`,
        );
        continue;
      }
      if (bn && !an) {
        push(`nodes.${k}`, `Page ${name}`, `“${bn.text.slice(0, 32)}”`);
        continue;
      }
      if (!bn || !an) continue;
      if (bn.text !== an.text)
        push(`nodes.${k}.text`, `Page ${name}: Text`, bn.text, an.text);
      if ((bn.mood ?? "neutral") !== (an.mood ?? "neutral"))
        push(
          `nodes.${k}.mood`,
          `Page ${name}: Face`,
          readable(bn.mood ?? "neutral"),
          readable(an.mood ?? "neutral"),
        );
      push(
        `nodes.${k}.cue`,
        `Page ${name}: Music`,
        bn.cue && readable(bn.cue),
        an.cue && readable(an.cue),
      );
      push(`nodes.${k}.quest`, `Page ${name}: Quest`, bn.quest, an.quest);
      if (JSON.stringify(bn.do ?? []) !== JSON.stringify(an.do ?? []))
        push(
          `nodes.${k}.do`,
          `Page ${name}: Actions`,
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
              `Page ${name} · Answer`,
              bc && `${bc.text} → ${page(b, bc.go)}`,
              ac && `${ac.text} → ${page(a, ac.go)}`,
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
      for (const [id, label, of] of QUEST_TERMS) push(id, label, of(b), of(a));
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
  } else if (kind === "behaviour") {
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
  } else if (kind === "scene") {
    const b = before as Scene,
      a = after as Scene;
    push("station", "Station", b.station, a.station);
    push("room", "Room", b.room, a.room);
    push(
      "durationMs",
      "Duration",
      `${(b.durationMs / 1000).toFixed(1)}s`,
      `${(a.durationMs / 1000).toFixed(1)}s`,
    );
    push("music", "Music", b.music || "None", a.music || "None");
    if (JSON.stringify(b.cast) !== JSON.stringify(a.cast)) {
      push(
        "cast",
        "Cast",
        `${b.cast.length} actor${b.cast.length === 1 ? "" : "s"}`,
        `${a.cast.length} actor${a.cast.length === 1 ? "" : "s"}`,
      );
    }
    if (JSON.stringify(b.cues) !== JSON.stringify(a.cues)) {
      push(
        "cues",
        "Timeline cues",
        `${b.cues.length} cue${b.cues.length === 1 ? "" : "s"}`,
        `${a.cues.length} cue${a.cues.length === 1 ? "" : "s"}`,
      );
    }
    if (JSON.stringify(b.onEnd ?? []) !== JSON.stringify(a.onEnd ?? [])) {
      push(
        "onEnd",
        "When done or skipped",
        `${b.onEnd?.length ?? 0} action${(b.onEnd?.length ?? 0) === 1 ? "" : "s"}`,
        `${a.onEnd?.length ?? 0} action${(a.onEnd?.length ?? 0) === 1 ? "" : "s"}`,
      );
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
  /** Not on a station: at the helm of a ship. */
  readonly flying?: boolean;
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
    room: () => (preset.flying ? undefined : preset.room),
    station: () => (preset.flying ? undefined : "keystone"),
    atHelm: () => !!preset.flying,
    berth: () => undefined,
    wanted: () => preset.wanted,
    tester: () => !!preset.tester,
    developer: () => !!preset.tester,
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
      `Showing “${pageName(dialogue, next)}”: ${node.choices.length - locked} open, ${locked} locked/hidden.`,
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
      if (st === "job" || !canTakeQuest(st)) {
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
        if (step.kind === "until")
          // The world would bring it about. One press is that.
          log("Done", "neutral", `As if: ${conditionSummary(step.when)}`);
        else if (step.when) {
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
              : step.kind === "deed"
                ? ({ ...step, kind: "deed" } as const)
                : step.kind === "buy"
                  ? ({ ...step, kind: "buy" } as const)
                  : undefined;
        // One press is the whole step, also where it counts seconds.
        const have = step.kind === "visit" ? stepCount(step) : 0;
        const next =
          step.kind === "until"
            ? { step: progress.step + 1, have: 0 }
            : event &&
              questStep(quest, { step: progress.step, have }, event, facts());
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
    /** Why it could go wrong now. */
    get fails(): readonly string[] {
      if (isJobQuest(quest) || !progress?.open) return [];
      return [
        ...(quest.minutes ? [`the ${quest.minutes} min are over`] : []),
        ...(quest.fails ?? []),
      ];
    },
    fail() {
      const why = this.fails[0];
      if (!why || !progress) return;
      progress = { ...progress, open: false, step: 0, have: 0, failed: why };
      log("Failed", "warning", `It goes wrong: ${why}. It can be taken again.`);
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
export const CUE_OPTIONS: readonly Option[] = [
  { value: "", label: "Goes on as before" },
  ...CUES.map((c) => ({ value: c, label: readable(c) })),
];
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

// ------------------------------------------------------------------ quest board & story audit

export function storyAuditBadge(code: StoryAuditCode): {
  readonly label: string;
  readonly tone: "danger" | "warning";
} {
  switch (code) {
    case "dead-end-cycle":
      return { label: "Dead end", tone: "danger" };
    case "conditional-dead-end":
      return { label: "Cond. exit", tone: "warning" };
    case "shadowed-opening":
      return { label: "Shadowed", tone: "warning" };
    case "unreachable-node":
      return { label: "Unreachable", tone: "warning" };
    case "unreachable-state":
      return { label: "Unreachable", tone: "warning" };
    case "trap-state":
      return { label: "Trap state", tone: "warning" };
    case "quest-not-offered":
      return { label: "Not offered", tone: "warning" };
    case "quest-no-finish":
      return { label: "No hand-in", tone: "warning" };
    case "quest-prereq-cycle":
      return { label: "Prereq cycle", tone: "danger" };
    case "unknown-quest-ref":
      return { label: "Missing quest", tone: "danger" };
    case "unknown-scene-ref":
      return { label: "Missing scene", tone: "danger" };
    case "duplicate-speaker":
      return { label: "Shared NPC", tone: "warning" };
  }
}

export function storyLinkRoleLabel(
  role: StoryLinkRole,
  direction: "incoming" | "outgoing",
): string {
  if (direction === "incoming") {
    switch (role) {
      case "offers":
        return "Offered by";
      case "finishes":
        return "Handed in to";
      case "requires":
        return "Required by";
      case "talk-step":
        return "Talk step in";
      case "plays-scene":
        return "Played by";
      case "shows":
        return "Shown in";
      case "checks":
        return "Checked by";
    }
  }
  switch (role) {
    case "offers":
      return "Offers";
    case "finishes":
      return "Finishes";
    case "requires":
      return "Requires";
    case "talk-step":
      return "Talk step";
    case "plays-scene":
      return "Plays scene";
    case "shows":
      return "Shows";
    case "checks":
      return "Checks";
  }
}

export function storyLinkRoleBadge(role: StoryLinkRole): {
  readonly label: string;
  readonly tone: KitTone;
} {
  switch (role) {
    case "offers":
      return { label: "Offers", tone: "primary" };
    case "finishes":
      return { label: "Finishes", tone: "success" };
    case "requires":
      return { label: "Requires", tone: "warning" };
    case "talk-step":
      return { label: "Talk step", tone: "primary" };
    case "plays-scene":
      return { label: "Scene", tone: "primary" };
    case "shows":
      return { label: "Shows", tone: "neutral" };
    case "checks":
      return { label: "Checks", tone: "neutral" };
  }
}

function dialogueSubtitle(d: Dialogue): string {
  const n = Object.keys(d.nodes).length;
  const first = d.people[0] ?? "";
  const who =
    d.people.length > 1
      ? `${d.people.length} NPCs`
      : first.endsWith(".*")
        ? `All on ${first.slice(0, -2)}`
        : (npcProfile(first)?.name ?? first);
  return `${who} · ${n} line${n === 1 ? "" : "s"}`;
}

function questSubtitle(q: Quest): string {
  if (isJobQuest(q)) return `Lv ${q.level} · Counter job`;
  const steps = `${q.steps.length} step${q.steps.length === 1 ? "" : "s"}`;
  const pay = q.reward.credits
    ? `${q.reward.credits} cr`
    : q.reward.experience
      ? `${q.reward.experience} XP`
      : "";
  return [`Lv ${q.level}`, steps, pay].filter(Boolean).join(" · ");
}

function behaviourSubtitle(b: Behaviour): string {
  const n = Object.keys(b.states).length;
  return `Station Watch · ${n} state${n === 1 ? "" : "s"}`;
}

export type StoryBoardFilter = "all" | "linked";

/** Overview graph of all conversations, quests and reactions and how they hang together. */
export function storyBoardGraph(
  stories: StoryCollection,
  issues: readonly StoryAuditIssue[],
  filter: StoryBoardFilter = "all",
): { nodes: StoryGraphNode[]; edges: StoryGraphEdge[] } {
  const links = storyCrossLinks(stories);
  const issuesByKey = new Map<string, StoryAuditIssue[]>();
  for (const issue of issues) {
    const key = `${issue.kind}:${issue.id}`;
    const list = issuesByKey.get(key) ?? [];
    list.push(issue);
    issuesByKey.set(key, list);
  }
  const worstOf = (key: string): StoryAuditIssue | undefined => {
    const list = issuesByKey.get(key);
    if (!list?.length) return undefined;
    return list.find((i) => i.severity === "error") ?? list[0];
  };

  // Classify dialogues into:
  // 1) quest-giving / quest-linked conversations (top lane, arrows flow down to quests)
  // 2) talk-step targets (lane below quests, arrows flow down from quests)
  // 3) standalone conversations (bottom lane when filter === "all")
  const giverDialogueIds = new Set<string>();
  const talkTargetIds = new Set<string>();
  for (const link of links) {
    if (link.fromKind === "dialogue" && link.toKind === "quest") {
      if (stories.quests.has(link.toId)) giverDialogueIds.add(link.fromId);
    } else if (
      link.fromKind === "quest" &&
      link.toKind === "dialogue" &&
      link.role === "talk-step"
    ) {
      if (stories.dialogues.has(link.toId)) talkTargetIds.add(link.toId);
    }
  }

  // Group quests by prerequisite depth (depth 0 = no quest prereqs).
  const prereqs = new Map<string, string[]>();
  for (const link of links) {
    if (
      link.fromKind === "quest" &&
      link.toKind === "quest" &&
      link.role === "requires" &&
      stories.quests.has(link.toId)
    ) {
      const list = prereqs.get(link.fromId) ?? [];
      if (!list.includes(link.toId)) list.push(link.toId);
      prereqs.set(link.fromId, list);
    }
  }
  const questDepth = new Map<string, number>();
  const depthOf = (qid: string, trail: Set<string>): number => {
    const cached = questDepth.get(qid);
    if (cached !== undefined) return cached;
    let d = 0;
    for (const req of prereqs.get(qid) ?? []) {
      if (trail.has(req)) continue;
      trail.add(req);
      d = Math.max(d, depthOf(req, trail) + 1);
      trail.delete(req);
    }
    questDepth.set(qid, d);
    return d;
  };
  for (const qid of stories.quests.keys()) depthOf(qid, new Set([qid]));

  const topDialogues = [...stories.dialogues.keys()].filter((id) =>
    giverDialogueIds.has(id),
  );
  const giverOrder = new Map(topDialogues.map((id, i) => [id, i]));
  const primaryGiverForQuest = (qid: string): number => {
    for (const link of links) {
      if (
        link.fromKind === "dialogue" &&
        link.toKind === "quest" &&
        link.toId === qid &&
        (link.role === "offers" || link.role === "finishes")
      ) {
        const ord = giverOrder.get(link.fromId);
        if (ord !== undefined) return ord;
      }
    }
    return topDialogues.length + 1;
  };

  const questsByDepth = new Map<number, string[]>();
  for (const qid of stories.quests.keys()) {
    const d = questDepth.get(qid) ?? 0;
    const list = questsByDepth.get(d) ?? [];
    list.push(qid);
    questsByDepth.set(d, list);
  }
  for (const list of questsByDepth.values()) {
    list.sort((a, b) => {
      const ga = primaryGiverForQuest(a),
        gb = primaryGiverForQuest(b);
      if (ga !== gb) return ga - gb;
      return a.localeCompare(b);
    });
  }

  const talkDialogues = [...stories.dialogues.keys()].filter(
    (id) => !giverDialogueIds.has(id) && talkTargetIds.has(id),
  );
  const otherDialogues = [...stories.dialogues.keys()].filter(
    (id) =>
      !giverDialogueIds.has(id) &&
      !talkTargetIds.has(id) &&
      (filter === "all" || issuesByKey.has(`dialogue:${id}`)),
  );
  const reactionIds = [...stories.behaviours.keys()].filter(
    (id) =>
      filter === "all" ||
      issuesByKey.has(`behaviour:${id}`) ||
      links.some((l) => l.fromKind === "behaviour" && l.fromId === id),
  );
  const sceneIds = [...(stories.scenes?.keys() ?? [])].filter(
    (id) =>
      filter === "all" ||
      issuesByKey.has(`scene:${id}`) ||
      links.some(
        (l) =>
          (l.fromKind === "scene" && l.fromId === id) ||
          (l.toKind === "scene" && l.toId === id),
      ),
  );

  const nodes: StoryGraphNode[] = [];
  const cardW = 232,
    cardH = 68,
    colGap = 252,
    rowGap = 152;
  const placeRow = (
    ids: readonly string[],
    y: number,
    build: (id: string, x: number, y: number) => StoryGraphNode,
    maxPerRow = 5,
    gap = colGap,
  ): number => {
    if (!ids.length) return y;
    let curY = y;
    for (let offset = 0; offset < ids.length; offset += maxPerRow) {
      const slice = ids.slice(offset, offset + maxPerRow);
      const startX = -((slice.length - 1) * gap) / 2;
      slice.forEach((id, i) => {
        nodes.push(build(id, Math.round(startX + i * gap), curY));
      });
      curY -= rowGap;
    }
    return curY;
  };

  const makeDialogueCard = (
    id: string,
    x: number,
    y: number,
  ): StoryGraphNode => {
    const d = stories.dialogues.get(id)!;
    const key = `dialogue:${id}`;
    const worst = worstOf(key);
    return {
      id: key,
      kind: "line",
      title: nameText(d.name),
      subtitle: dialogueSubtitle(d),
      icon: "chat",
      badge: worst
        ? storyAuditBadge(worst.code)
        : d.off
          ? { label: "Off", tone: "neutral" }
          : undefined,
      tone:
        worst?.severity === "warning"
          ? "warning"
          : giverDialogueIds.has(id)
            ? "primary"
            : "neutral",
      invalid: worst?.severity === "error",
      width: cardW,
      height: cardH,
      x,
      y,
    };
  };

  const makeQuestCard = (id: string, x: number, y: number): StoryGraphNode => {
    const q = stories.quests.get(id)!;
    const key = `quest:${id}`;
    const worst = worstOf(key);
    return {
      id: key,
      kind: "opening",
      title: nameText(q.name),
      subtitle: questSubtitle(q),
      icon: "task-list",
      badge: worst
        ? storyAuditBadge(worst.code)
        : q.off
          ? { label: "Off", tone: "neutral" }
          : isJobQuest(q)
            ? { label: "Job", tone: "neutral" }
            : undefined,
      tone: worst?.severity === "warning" ? "warning" : "primary",
      invalid: worst?.severity === "error",
      width: cardW,
      height: cardH,
      x,
      y,
    };
  };

  const makeBehaviourCard = (
    id: string,
    x: number,
    y: number,
  ): StoryGraphNode => {
    const b = stories.behaviours.get(id)!;
    const key = `behaviour:${id}`;
    const worst = worstOf(key);
    return {
      id: key,
      kind: "state",
      title: nameText(b.name),
      subtitle: behaviourSubtitle(b),
      icon: "siren",
      badge: worst
        ? storyAuditBadge(worst.code)
        : b.off
          ? { label: "Off", tone: "neutral" }
          : undefined,
      tone: worst?.severity === "warning" ? "warning" : "neutral",
      invalid: worst?.severity === "error",
      width: cardW,
      height: cardH,
      x,
      y,
    };
  };

  let nextY = 260;
  const topGap =
    topDialogues.length > 0 &&
    topDialogues.length <= 3 &&
    stories.quests.size >= 3
      ? colGap * 1.9
      : colGap;
  nextY = placeRow(topDialogues, nextY, makeDialogueCard, 4, topGap);

  const depths = [...questsByDepth.keys()].sort((a, b) => a - b);
  for (const d of depths) {
    nextY = placeRow(questsByDepth.get(d) ?? [], nextY, makeQuestCard, 4);
  }

  nextY = placeRow(talkDialogues, nextY, makeDialogueCard, 4);
  nextY = placeRow(otherDialogues, nextY, makeDialogueCard, 4);
  nextY = placeRow(reactionIds, nextY, makeBehaviourCard, 4);
  placeRow(
    sceneIds,
    nextY,
    (id, x, y): StoryGraphNode => {
      const sc = stories.scenes!.get(id)!;
      const key = `scene:${id}`;
      const worst = worstOf(key);
      return {
        id: key,
        kind: "note",
        title: nameText(sc.name),
        subtitle: `${sc.station}.${sc.room} · ${(sc.durationMs / 1000).toFixed(0)}s · ${sc.cues.length} cues`,
        icon: "video",
        badge: worst
          ? storyAuditBadge(worst.code)
          : sc.off
            ? { label: "Off", tone: "neutral" }
            : undefined,
        tone: worst?.severity === "warning" ? "warning" : "primary",
        invalid: worst?.severity === "error",
        width: cardW,
        height: cardH,
        x,
        y,
      };
    },
    4,
  );

  // Deduplicate cross-story edges per (from -> to) pair and merge roles cleanly.
  const present = new Set(nodes.map((n) => n.id));
  const grouped = new Map<
    string,
    {
      from: string;
      to: string;
      roles: Set<StoryLinkRole>;
      anyReachable: boolean;
    }
  >();
  for (const link of links) {
    const from = `${link.fromKind}:${link.fromId}`,
      to = `${link.toKind}:${link.toId}`;
    if (!present.has(from) || !present.has(to)) continue;
    const key = `${from}->${to}`;
    const entry = grouped.get(key) ?? {
      from,
      to,
      roles: new Set<StoryLinkRole>(),
      anyReachable: false,
    };
    entry.roles.add(link.role);
    if (link.reachable) entry.anyReachable = true;
    grouped.set(key, entry);
  }

  const edges: StoryGraphEdge[] = [];
  for (const [key, g] of grouped) {
    const hasOffer = g.roles.has("offers"),
      hasFinish = g.roles.has("finishes"),
      hasReq = g.roles.has("requires"),
      hasTalk = g.roles.has("talk-step"),
      hasScene = g.roles.has("plays-scene");
    let label = "Checks";
    let tone: KitTone = "neutral";
    let dashed = true;
    if (hasOffer && hasFinish) {
      label = "Give & finish";
      tone = "success";
      dashed = false;
    } else if (hasOffer) {
      label = "Offers";
      tone = "primary";
      dashed = false;
    } else if (hasFinish) {
      label = "Finishes";
      tone = "success";
      dashed = false;
    } else if (hasScene) {
      label = "Plays scene";
      tone = "primary";
      dashed = false;
    } else if (hasReq) {
      const cycle = issues.some(
        (i) => i.code === "quest-prereq-cycle" && `quest:${i.id}` === g.from,
      );
      label = cycle ? "Prereq cycle" : "Requires";
      tone = cycle ? "danger" : "warning";
      dashed = false;
    } else if (hasTalk) {
      label = "Talk step";
      tone = "primary";
      dashed = true;
    } else if (g.roles.has("shows")) {
      label = "Shows";
      tone = "neutral";
      dashed = true;
    }
    if (!g.anyReachable) {
      tone = "warning";
      dashed = true;
    }
    edges.push({
      id: `board-${key}`,
      from: g.from,
      to: g.to,
      label,
      tone,
      dashed,
    });
  }

  return { nodes, edges };
}

/** Formats whole-set audit findings into clickable rows for the Board's checks panel. */
export function storyAuditTraces(
  stories: StoryCollection,
  issues: readonly StoryAuditIssue[],
  openIssue: (issue: StoryAuditIssue) => void,
): StoryTraceRow[] {
  if (!issues.length) {
    const noun = (n: number, one: string, many: string) =>
      `${n} ${n === 1 ? one : many}`;
    return [
      {
        id: "audit-clean",
        time: "OK",
        badge: "All clean",
        tone: "success",
        text: `Checked ${noun(stories.dialogues.size, "conversation", "conversations")}, ${noun(stories.quests.size, "quest", "quests")} and ${noun(stories.behaviours.size, "reaction", "reactions")}: no dead ends, unreachable lines, unoffered quests or broken links.`,
      },
    ];
  }
  const ordered = [...issues].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1,
  );
  return ordered.map((issue, i) => {
    const badge = storyAuditBadge(issue.code);
    const storyTitle =
      issue.kind === "dialogue"
        ? (stories.dialogues.get(issue.id)?.name ?? issue.id)
        : issue.kind === "quest"
          ? (stories.quests.get(issue.id)?.name ?? issue.id)
          : issue.kind === "scene"
            ? (stories.scenes?.get(issue.id)?.name ?? issue.id)
            : (stories.behaviours.get(issue.id)?.name ?? issue.id);
    return {
      id: `audit-${i}-${issue.kind}-${issue.id}-${issue.code}`,
      time: issue.severity === "error" ? "Error" : "Warn",
      badge: badge.label,
      tone: badge.tone,
      text: `${nameText(storyTitle)}: ${issue.message}`,
      press: () => openIssue(issue),
    };
  });
}

export function sceneCueLabel(cue: SceneCue, scene: Scene): string {
  const actorName = (id: string) => {
    const a = scene.cast.find((x) => x.id === id);
    if (!a) return id;
    return a.person === "player"
      ? "Player"
      : (npcProfile(a.person)?.name ?? id);
  };
  switch (cue.kind) {
    case "camera":
      return `${cue.ease === "cut" ? "Cut" : "Pan"} (${cue.x.toFixed(0)}, ${cue.y.toFixed(0)})`;
    case "fade":
      return cue.to === "black" ? "Fade to black" : "Fade clear";
    case "move":
      return `${actorName(cue.actor)} → (${cue.x.toFixed(0)}, ${cue.y.toFixed(0)})`;
    case "turn":
      return cue.lookAt
        ? `${actorName(cue.actor)} looks at ${actorName(cue.lookAt)}`
        : `${actorName(cue.actor)} turns`;
    case "say":
      return `${actorName(cue.actor)}: ${cue.text.slice(0, 22)}${cue.text.length > 22 ? "…" : ""}`;
    case "music":
      return cue.track ? cue.track : "Stop music";
  }
}

export function defaultSceneCue(
  kind: SceneCueKind,
  scene: Scene,
  atMs: number,
): SceneCue {
  const used = new Set(scene.cues.map((c) => c.id));
  let id = `${kind}-1`;
  for (let n = 1; used.has(id); n++) id = `${kind}-${n}`;
  const firstActor = scene.cast[0]?.id ?? "host";
  const secondActor = scene.cast[1]?.id;
  const maxAt = Math.max(0, scene.durationMs - 1000);
  const clampedAt = Math.min(maxAt, Math.max(0, Math.round(atMs / 100) * 100));
  switch (kind) {
    case "camera":
      return {
        id,
        atMs: clampedAt,
        kind: "camera",
        x: scene.cast[0]?.x ?? 0,
        y: scene.cast[0]?.y ?? 0,
        distance: 9,
        pitch: 0.72,
        durationMs: Math.min(2000, Math.max(0, scene.durationMs - clampedAt)),
        ease: "smooth",
      };
    case "fade":
      return {
        id,
        atMs: clampedAt,
        kind: "fade",
        to: "black",
        durationMs: Math.min(800, Math.max(350, scene.durationMs - clampedAt)),
      };
    case "move": {
      const a = scene.cast[0];
      return {
        id,
        atMs: clampedAt,
        kind: "move",
        actor: firstActor,
        x: (a?.x ?? 0) + 1.5,
        y: a?.y ?? 0,
        durationMs: Math.min(1800, Math.max(500, scene.durationMs - clampedAt)),
        speed: "walk",
      };
    }
    case "turn":
      return {
        id,
        atMs: clampedAt,
        kind: "turn",
        actor: firstActor,
        ...(secondActor ? { lookAt: secondActor } : { facing: 0 }),
      };
    case "say":
      return {
        id,
        atMs: clampedAt,
        kind: "say",
        actor: firstActor,
        text: "Good to see you here, {player}.",
        mood: "friendly",
        durationMs: Math.min(3500, Math.max(800, scene.durationMs - clampedAt)),
      };
    case "music":
      return {
        id,
        atMs: clampedAt,
        kind: "music",
        track: scene.music ?? "",
      };
  }
}

export function buildSceneTimelineProps(p: {
  readonly id: string;
  readonly scene: Scene;
  readonly issues: readonly RuleIssue[];
  readonly playheadMs: number;
  readonly playing: boolean;
  readonly reducedMotion: boolean;
  readonly selection: StorySelection;
  readonly selectCue: (cueId: string | undefined) => void;
  readonly selectActor: (actorId: string) => void;
  readonly scrub: (timeMs: number) => void;
  readonly moveCue?: (cueId: string, atMs: number, done: boolean) => void;
}): StoryTimelineProps {
  const { scene, issues, playheadMs, playing, reducedMotion, selection } = p;
  const st = sceneStateAt(scene, playheadMs, { reducedMotion });
  const badCues = new Set<number>();
  for (const iss of issues) {
    const m = /^cues\.(\d+)/.exec(iss.path);
    if (m) badCues.add(Number(m[1]));
  }
  const actorLabel = (person: string) =>
    person === "player" ? "Player" : (npcProfile(person)?.name ?? person);

  return {
    key: `scene:${p.id}`,
    durationMs: scene.durationMs,
    playheadMs: st.timeMs,
    playing,
    reducedMotion,
    fadeAlpha: st.fadeAlpha,
    camera: {
      x: st.camera.x,
      y: st.camera.y,
      distance: st.camera.distance,
      yaw: st.camera.yaw,
    },
    actors: [...st.actors.values()].map((a) => ({
      id: a.id,
      label: actorLabel(a.person),
      isPlayer: a.person === "player",
      x: a.x,
      y: a.y,
      facing: a.facing,
      moving: a.moving,
      speaking: a.speaking,
      selected: selection.kind === "actor" && selection.actorId === a.id,
    })),
    ...(st.speech && {
      speech: {
        speaker: actorLabel(st.speech.person),
        text: st.speech.text,
        bubble: st.speech.bubble,
      },
    }),
    cues: scene.cues.map((cue, idx) => ({
      id: cue.id,
      kind: cue.kind,
      atMs: cue.atMs,
      durationMs: "durationMs" in cue ? cue.durationMs : 0,
      label: sceneCueLabel(cue, scene),
      invalid: badCues.has(idx),
    })),
    selectedCueId: selection.kind === "cue" ? selection.cueId : undefined,
    selectCue: p.selectCue,
    selectActor: p.selectActor,
    scrub: p.scrub,
    moveCue: p.moveCue,
  };
}

export const SCENE_POSE_OPTIONS: readonly Option[] = SCENE_POSES.map((v) => ({
  value: v,
  label: readable(v),
}));
export const SCENE_EASE_OPTIONS: readonly Option[] = SCENE_EASES.map((v) => ({
  value: v,
  label: readable(v),
}));
export const SCENE_FADE_OPTIONS: readonly Option[] = SCENE_FADE_TARGETS.map(
  (v) => ({
    value: v,
    label: v === "black" ? "Fade to black" : "Fade to clear",
  }),
);
export const SCENE_WALK_OPTIONS: readonly Option[] = SCENE_WALK_SPEEDS.map(
  (v) => ({
    value: v,
    label: readable(v),
  }),
);

export {
  behaviourGraphIssues,
  dialogueGraphIssues,
  sceneStateAt,
  storyCrossLinks,
  storySetIssues,
  storyUsedBy,
};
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
  Cue,
  Mood,
  Quest,
  QuestReward,
  QuestStep,
  Scene,
  SceneActor,
  SceneCue,
  SceneCueKind,
  SceneEase,
  SceneFadeTarget,
  ScenePose,
  SceneWalkSpeed,
  SignalId,
  StepQuest,
  StoryAuditCode,
  StoryAuditIssue,
  StoryCollection,
  StoryLinkRole,
  StoryReference,
};
