/**
 * Rules as content definitions (#879): the same check for the editor, for saving and for the
 * server. The words are in `@sidereal/scripting/rules`; this file knows which ids exist.
 */
import { TALENTS } from "@sidereal/content/progression";
import { CURRENCIES } from "@sidereal/content/currencies";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import {
  INVENTORY_DEFINITIONS,
  type InventoryDefinition,
} from "@sidereal/content/inventory";
import { uniqueQuality } from "@sidereal/content/item-rolls";
import { npcsOf } from "@sidereal/content/npcs";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import {
  basePrice,
  shopOffers,
  STATION_SHOPS,
} from "@sidereal/content/station-shops";
import {
  asQuest,
  behaviourIssues,
  broughtStep,
  dialogueIssues,
  isJobQuest,
  questIssues,
  RULE_LIMITS,
  sceneIssues,
  type KnowsId,
  type Quest,
  type RuleIssue,
} from "@sidereal/scripting/rules";
import {
  flag,
  list,
  num,
  text,
  type FieldSpec,
} from "./content-definition-schema";
import type { DefinitionKindSpec } from "./content-definitions";
import { resaleWorth, SHOP_ITEM_SOURCE } from "./station-shops";
import { PINNED_STATION_PLANS } from "./station-structure";

let ids: Partial<Record<Parameters<KnowsId>[0], ReadonlySet<string>>>;
/** Does an id exist? For quests only the form is checked here: the server knows which are published,
 * and asks for them when something is published that names one. */
export const knowsId: KnowsId = (kind, id) => {
  if (kind === "quest" || kind === "scene")
    return /^[a-z][a-z0-9-]{0,79}$/.test(id);
  // Which facts there are is not for the browser.
  if (kind === "fact")
    return /^[a-z][a-z0-9-]{0,39}\.[a-z][a-z0-9-]{0,39}$/.test(id);
  if (!ids) {
    const rooms = PINNED_STATION_PLANS.flatMap(({ plan }) =>
      plan.rooms.map((room) => [plan.id, room.id] as const),
    );
    ids = {
      skill: new Set(TALENTS.filter((n) => !n.masters).map((n) => n.id)),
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
      station: new Set(PINNED_STATION_PLANS.map(({ plan }) => plan.id)),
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
    text("music", "Music that moves with it", 64),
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

/** Maximum liquid payout (credits + max item resale) per hour for repeatable on-station quests. */
export const REPEATABLE_QUEST_MAX_CREDITS_PER_HOUR = 600;
let defsById: ReadonlyMap<string, InventoryDefinition> | undefined;
let creditShopItems: ReadonlySet<string> | undefined;
function economyLookups() {
  if (!defsById) {
    defsById = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
    creditShopItems = new Set(
      STATION_SHOPS.filter((s) => !s.faction && !s.closed).flatMap((s) =>
        shopOffers(s).map((o) => o.definitionId),
      ),
    );
  }
  return { defs: defsById, sold: creditShopItems! };
}
/** What somebody hands to a player to carry. It is of no use to them, so nobody takes a job for it. */
export const PARCELS: readonly string[] = ["cargo-box", "data-pad"];
/** Anti-money-loop guard for repeatable quests: prevents shop buy/turn-in arbitrage and unbounded payouts. */
export function questEconomyIssues(quest: Quest): RuleIssue[] {
  if (isJobQuest(quest)) return [];
  const issues: RuleIssue[] = (quest.gives ?? []).flatMap(({ item }, i) =>
    PARCELS.includes(item)
      ? []
      : [
          {
            path: `gives.${i}.item`,
            message: `Only a parcel can be handed out: ${PARCELS.join(", ")}`,
          },
        ],
  );
  if (quest.repeatMinutes === undefined) return issues;
  const { defs, sold } = economyLookups();
  let rewardResale = 0;
  for (const [i, { item, count }] of (quest.reward.items ?? []).entries()) {
    if (uniqueQuality(item))
      issues.push({
        path: `reward.items.${i}.item`,
        message: "A repeatable quest cannot award a Unique item",
      });
    const def = defs.get(item);
    const worth = def && resaleWorth(def, "quest");
    if (worth)
      rewardResale += Math.ceil(Number(worth) * SHOP_PRICES.pay.empty) * count;
  }
  const liquidPayout = (quest.reward.credits ?? 0) + rewardResale;
  if (liquidPayout <= 0) return issues;
  if (
    liquidPayout * (60 / quest.repeatMinutes) >
    REPEATABLE_QUEST_MAX_CREDITS_PER_HOUR
  ) {
    issues.push({
      path: "reward",
      message: `Repeatable quest payout exceeds ${REPEATABLE_QUEST_MAX_CREDITS_PER_HOUR} credits per hour`,
    });
  }
  const brings = broughtStep(quest);
  if (brings) {
    const def = defs.get(brings.item);
    // Who has to cut it out of a rock first cannot buy it and hand it in again and again.
    const mined = quest.steps.some(
      (s) =>
        s.kind === "deed" &&
        s.deed === "mine" &&
        s.item === brings.item &&
        s.count >= brings.count,
    );
    if (def && !mined && sold.has(def.id)) {
      const minBuyCost =
        Math.floor(basePrice(def) * SHOP_PRICES.ask.full) * brings.count;
      if (liquidPayout > minBuyCost)
        issues.push({
          path: "reward",
          message:
            "Repeatable quest payout cannot exceed the shop cost of brought items",
        });
    }
  } else {
    const buys = quest.steps.filter((s) => s.kind === "buy");
    if (buys.length) {
      let unrecoverable = 0;
      for (const step of buys) {
        const def = defs.get(step.item);
        if (!def) continue;
        const minBuy = Math.floor(basePrice(def) * SHOP_PRICES.ask.full);
        const maxResell = resaleWorth(def, SHOP_ITEM_SOURCE);
        const resellPay = maxResell
          ? Math.ceil(Number(maxResell) * SHOP_PRICES.pay.empty)
          : 0;
        unrecoverable += Math.max(0, minBuy - resellPay) * step.count;
      }
      if (liquidPayout > unrecoverable)
        issues.push({
          path: "reward",
          message:
            "Repeatable buy quest payout cannot exceed the unrecoverable shop cost",
        });
    }
  }
  return issues;
}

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
    text("music", "Music track", 64),
    text("job", "Job of a counter", 80),
    { key: "when", type: "json", label: "Condition" },
    num("repeatMinutes", "Again after (minutes)", 5, 43_200, { integer: true }),
    num("minutes", "Time to do it (minutes)", 1, 1_440, { integer: true }),
    list(
      "gives",
      "Hands out to carry",
      { key: "parcel", type: "json", label: "Parcel" },
      1,
      RULE_LIMITS.rewardItems,
    ),
    list("fails", "Fails when", text("reason", "Reason", 40), 1, 2),
    text("begins", "Begins by itself (new-character)", 20),
    text("ends", "Ends by itself (last-step)", 20),
    list(
      "steps",
      "Steps",
      { key: "step", type: "json", label: "Step" },
      1,
      RULE_LIMITS.steps,
    ),
    { key: "reward", type: "json", label: "Reward" },
  ],
  rules: (value) => {
    const structural = questIssues(value, knowsId);
    return structural.length ? structural : questEconomyIssues(asQuest(value));
  },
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
        text: "Visit The Atrium",
      },
    ],
    reward: { credits: 50 },
  }),
};

export const SCENE_KIND: DefinitionKindSpec = {
  kind: "scene",
  label: "Scenes",
  description:
    "Short scripted station moments with camera moves, fades, cast walking, speech and server-side effects.",
  stage: "seeded",
  landsIn: "#876",
  studioEditor: "ST-8",
  runtimeConsumer: "Station scene playback for one player",
  seededFrom: "Drafted and published through content definitions",
  validator: "scene/v1",
  fields: [
    text("name", "Name", 80, { required: true, minLength: 1 }),
    text("about", "What it is for", 400),
    flag("off", "Switched off"),
    text("station", "Station", 40, { required: true }),
    text("room", "Room", 40, { required: true }),
    num(
      "durationMs",
      "Duration (ms)",
      RULE_LIMITS.sceneMinDurationMs,
      RULE_LIMITS.sceneMaxDurationMs,
      { required: true, integer: true },
    ),
    text("music", "Music track", 64),
    list(
      "cast",
      "Cast",
      { key: "actor", type: "json", label: "Actor" },
      1,
      RULE_LIMITS.sceneActors,
      { required: true },
    ),
    list(
      "cues",
      "Cues",
      { key: "cue", type: "json", label: "Cue" },
      1,
      RULE_LIMITS.sceneCues,
      { required: true },
    ),
    list(
      "onEnd",
      "When done or skipped",
      { key: "action", type: "json", label: "Action" },
      0,
      RULE_LIMITS.actions,
    ),
  ],
  rules: (value) => sceneIssues(value, knowsId),
  template: () => ({
    name: "New scene",
    off: true,
    station: "keystone",
    room: "atrium",
    durationMs: 12_000,
    cast: [
      {
        id: "host",
        person: "keystone.general",
        x: 0,
        y: 0,
        deck: 0,
        facing: 0,
      },
      {
        id: "visitor",
        person: "player",
        x: 0,
        y: 2,
        deck: 0,
        facing: Math.PI,
      },
    ],
    cues: [
      {
        id: "cam-open",
        atMs: 0,
        kind: "camera",
        x: 0,
        y: 1,
        distance: 9,
        pitch: 0.72,
        durationMs: 0,
        ease: "cut",
      },
      {
        id: "line-1",
        atMs: 600,
        kind: "say",
        actor: "host",
        text: "Welcome to Keystone, {player}.",
        mood: "friendly",
        durationMs: 4_000,
      },
    ],
  }),
};
