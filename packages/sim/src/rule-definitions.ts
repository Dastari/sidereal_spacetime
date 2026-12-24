/**
 * Rules as content definitions (#879): the same check for the editor, for saving and for the
 * server. The words are in `@sidereal/scripting/rules`; this file knows which ids exist.
 */
import { CURRENCIES } from "@sidereal/content/currencies";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { npcsOf } from "@sidereal/content/npcs";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import {
  behaviourIssues,
  dialogueIssues,
  questIssues,
  RULE_LIMITS,
  type KnowsId,
} from "@sidereal/scripting/rules";
import {
  flag,
  list,
  num,
  text,
  type FieldSpec,
} from "./content-definition-schema";
import type { DefinitionKindSpec } from "./content-definitions";
import { PINNED_STATION_PLANS } from "./station-structure";

let ids: Partial<Record<Parameters<KnowsId>[0], ReadonlySet<string>>>;
/** Does an id exist? For quests only the form is checked here: the server knows which are published,
 * and asks for them when something is published that names one. */
export const knowsId: KnowsId = (kind, id) => {
  if (kind === "quest") return /^[a-z][a-z0-9-]{0,79}$/.test(id);
  if (!ids) {
    const rooms = PINNED_STATION_PLANS.flatMap(({ plan }) =>
      plan.rooms.map((room) => [plan.id, room.id] as const),
    );
    ids = {
      job: new Set(STATION_JOBS.map((job) => job.id)),
      item: new Set(INVENTORY_DEFINITIONS.map((d) => d.id)),
      currency: new Set(CURRENCIES.map((c) => c.id)),
      // A secret faction is never named in a text.
      faction: new Set([
        ...Object.entries(FACTION_EMBLEMS).flatMap(([key, f]) =>
          f.secret ? [] : [key],
        ),
        "frontier",
        "choir",
      ]),
      room: new Set(rooms.map(([, room]) => room)),
      // `<plan>.*` is everybody there.
      person: new Set(
        PINNED_STATION_PLANS.flatMap(({ plan }) => [
          `${plan.id}.*`,
          ...npcsOf(plan.id).map((npc) => npc.id),
        ]),
      ),
      place: new Set(rooms.map(([plan, room]) => `${plan}.${room}`)),
    };
  }
  return ids[kind]?.has(id) ?? false;
};

const FIELDS: readonly FieldSpec[] = [
  text("name", "Name", 80, { required: true, minLength: 1 }),
  text("about", "What it is for", 400),
  flag("off", "Switched off"),
  text("by", "Who reacts", 40, {
    required: true,
    options: ["station-watch"],
  }),
  text("start", "First state", 40, { required: true }),
  { key: "states", type: "json", label: "States", required: true },
];
export const BEHAVIOUR_KIND: DefinitionKindSpec = {
  kind: "behaviour",
  label: "Reactions",
  description:
    "How people of a station react to a player: states, signals, conditions and actions.",
  stage: "seeded",
  landsIn: "#879",
  studioEditor: "ST-7",
  runtimeConsumer: "The Watch of a station",
  seededFrom: "Authored defaults on the server, used until one is published",
  validator: "behaviour/v1",
  fields: FIELDS,
  rules: (value) => behaviourIssues(value, knowsId),
  template: () => ({
    name: "New reaction",
    off: true,
    by: "station-watch",
    start: "calm",
    states: { calm: { rules: [] } },
  }),
};

export const DIALOGUE_KIND: DefinitionKindSpec = {
  kind: "dialogue",
  label: "Dialogues",
  description: "What people say, the answers a player has, and what they do.",
  stage: "seeded",
  landsIn: "#879",
  studioEditor: "ST-8",
  runtimeConsumer: "The people of a station",
  seededFrom: "Authored defaults on the server, used until one is published",
  validator: "dialogue/v1",
  fields: [
    text("name", "Name", 80, { required: true, minLength: 1 }),
    text("about", "What it is for", 400),
    flag("off", "Switched off"),
    list(
      "people",
      "Who talks like this",
      text("person", "Person", 80),
      1,
      RULE_LIMITS.people,
      {
        required: true,
      },
    ),
    list(
      "entries",
      "Openings",
      { key: "entry", type: "json", label: "Opening" },
      1,
      RULE_LIMITS.entries,
      { required: true },
    ),
    { key: "nodes", type: "json", label: "Nodes", required: true },
  ],
  rules: (value) => dialogueIssues(value, knowsId),
  template: () => ({
    name: "New dialogue",
    off: true,
    people: ["keystone.*"],
    entries: [{ go: "hello" }],
    nodes: {
      hello: {
        text: "Hello, {player}.",
        choices: [{ id: "bye", kind: "leave", text: "Goodbye.", go: "end" }],
      },
    },
  }),
};

export const QUEST_KIND: DefinitionKindSpec = {
  kind: "quest",
  label: "Quests",
  description: "What somebody asks for, step by step, and what it pays.",
  stage: "seeded",
  landsIn: "#879",
  studioEditor: "ST-8",
  runtimeConsumer: "Quests of the players",
  seededFrom: "Authored defaults on the server, used until one is published",
  validator: "quest/v1",
  fields: [
    text("name", "Name", 60, { required: true, minLength: 1 }),
    text("about", "What it is for", 400),
    flag("off", "Switched off"),
    text("summary", "What the player reads", RULE_LIMITS.textLength, {
      required: true,
    }),
    text("giver", "Who gives it", 80, { required: true }),
    num("level", "From level", 1, 100, { required: true, integer: true }),
    text("job", "Job of a counter", 80),
    { key: "when", type: "json", label: "Condition" },
    num("repeatMinutes", "Again after (minutes)", 5, 43_200, { integer: true }),
    list(
      "steps",
      "Steps",
      { key: "step", type: "json", label: "Step" },
      1,
      RULE_LIMITS.steps,
    ),
    { key: "reward", type: "json", label: "Reward" },
  ],
  rules: (value) => questIssues(value, knowsId),
  template: () => ({
    name: "New quest",
    off: true,
    summary: "What has to be done, and why.",
    giver: "keystone.general",
    level: 1,
    steps: [
      {
        id: "go",
        kind: "visit",
        place: "keystone.atrium",
        text: "Walk to the Atrium",
      },
    ],
    reward: { credits: 50 },
  }),
};
