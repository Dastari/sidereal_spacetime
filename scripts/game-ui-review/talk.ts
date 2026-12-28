/** Invented talks for the pictures of #879. Nothing here is a real quest of the game. */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { STATION_READABLES } from "@sidereal/content/station-readables";
import { READINGS, TOPICS } from "@sidereal/content/stories/knowledge";
import { npcProfile } from "@sidereal/content/npcs";
import {
  createQuestLog,
  createReadingWindow,
  createTalkPortrait,
  type FactView,
  type LeadView,
  type LogTab,
  type QuestLogView,
  type QuestView,
  type TalkChoice,
  type TalkPart,
  type TalkView,
  type TopicView,
  type WarningView,
} from "../../packages/canvas-ui/src/talk";
import { sampleShop } from "../../packages/canvas-ui/src/shop-gallery";
import { createKioskWindow } from "../../packages/canvas-ui/src/shop-kiosk";
import { createShopWindow } from "../../packages/canvas-ui/src/shop-window";

const crest = {
  name: "Orion Crest",
  color: "#37caff",
  emblem: "planet",
} as const;
const medkit = inventoryDefinition("medkit");
const item = (id: string, label?: string): TalkPart => {
  const definition = inventoryDefinition(id);
  return {
    label: label ?? definition.name,
    link: { kind: "item", definition },
  };
};
const place = (label: string, text: string): TalkPart => ({
  label,
  link: {
    kind: "place",
    id: label,
    card: {
      title: label,
      subtitle: "Place on Keystone",
      text,
      rows: [{ label: "Way", value: "85 m, one deck down" }],
      note: "Press to set a pin on your map.",
    },
    pin() {},
  },
});
const base = {
  key: "a",
  name: "Ahmed Marrero",
  role: "Quartermaster",
  faction: crest,
  mood: "neutral",
  history: [
    {
      own: false,
      text: "Orion Crest supplies. If it is on the list, I have it.",
    },
    { own: true, text: "Do you have any work?" },
  ],
  pending: false,
  connected: true,
} as const;
const choice = (
  n: number,
  kind: TalkChoice["kind"],
  text: string,
  more: Partial<TalkChoice> = {},
): TalkChoice => ({ n, kind, text, ...more });
const reward: QuestView["reward"] = {
  money: [
    { currency: "credits", amount: 450 },
    { currency: "chits:federation", amount: 8 },
  ],
  experience: 120,
  items: [{ definition: medkit, count: 2 }],
};

export const talks: Record<string, TalkView> = {
  /** As the game says it, to somebody who comes for the first time. */
  counter: {
    ...base,
    key: "counter",
    mood: "friendly",
    history: [],
    parts: [
      "We have not talked before. Ahmed Marrero, I keep the stores of ",
      {
        label: "Orion Crest",
        link: {
          kind: "faction",
          id: "federation",
          card: { title: "Orion Crest" },
        },
      },
      " here. Fly for us, Rhea, and I open the good locker.",
    ],
    choices: [
      choice(1, "shop", "Show me the board and the stores."),
      choice(2, "ask", "How is business?"),
      choice(3, "ask", "What should I see on this station?"),
      choice(4, "leave", "I have to go."),
    ],
  },
  greeting: {
    ...base,
    mood: "friendly",
    parts: [
      "Good, somebody with two free hands. The clinic is short of ",
      item("medkit", "field medkits"),
      ", and the crate is still sitting in ",
      place("Hangar 2", "Second hangar on the left of Freight Street."),
      ". Nobody down there will move it without a signature.",
    ],
    choices: [
      choice(1, "quest", "I can carry a crate. Tell me more.", {
        hint: "reward",
      }),
      choice(2, "ask", "Why does nobody move it?"),
      choice(3, "threat", "Pay me now, or your medkits stay there.", {
        hint: "fight",
      }),
      choice(4, "pay", "Show me the officers' stock.", {
        locked: "Needs a better standing with Orion Crest",
      }),
      choice(5, "shop", "Let me see your goods."),
      choice(6, "leave", "Not now."),
    ],
  },
  offer: {
    ...base,
    key: "b",
    mood: "friendly",
    parts: [
      "Good, somebody with two free hands. The clinic has asked three times, and I have nobody to send.",
    ],
    offer: {
      name: "Medicine for the wharf",
      summary:
        "The clinic is waiting for four field medkits. The crate stands in Hangar 2, and the clerk there wants a signature.",
      level: 3,
      repeat: "Once",
      steps: [
        "Get the signature from the freight clerk",
        "Fetch 4 field medkits from Hangar 2",
        "Bring them to the quartermaster",
      ],
      reward,
    },
    choices: [
      choice(1, "quest", "I will do it."),
      choice(2, "ask", "Is it dangerous?"),
      choice(3, "leave", "Find somebody else."),
    ],
  },
  angry: {
    ...base,
    key: "c",
    mood: "annoyed",
    parts: [
      "You want to try that here? Two guards stand behind you, and I know your name, Rhea Calder. Say that again, slowly.",
    ],
    choices: [
      choice(1, "threat", "You heard me.", { hint: "fight" }),
      choice(2, "pay", "My mistake. Take this for your trouble.", {
        hint: "price",
        hintText: "250",
      }),
      choice(3, "leave", "Forget it.", { hint: "ends" }),
    ],
  },
};
const quests: QuestView[] = [
  {
    id: "medicine",
    name: "Medicine for the wharf",
    level: 3,
    giver: "Ahmed Marrero",
    place: "Orion Crest supplies",
    faction: crest,
    parts: [
      "The clinic on Keystone is short of ",
      item("medkit", "field medkits"),
      ". The crate stands in ",
      place("Hangar 2", "Second hangar on the left of Freight Street."),
      ", and the freight clerk there wants a signature first.",
    ],
    steps: [
      { text: "Get the signature from the freight clerk", done: true },
      {
        text: "Fetch field medkits from Hangar 2",
        done: false,
        have: 2,
        of: 4,
      },
    ],
    reward,
    ready: false,
    tracked: true,
    way: true,
  },
  {
    id: "patrol",
    name: "Patrol around the station",
    level: 1,
    giver: "Ahmed Marrero",
    place: "Orion Crest supplies",
    faction: crest,
    parts: ["Fly to four points around the station."],
    steps: [{ text: "Fly to the points", done: true, of: 4 }],
    reward: { money: [{ currency: "credits", amount: 600 }], items: [] },
    ready: true,
    tracked: true,
    way: true,
  },
  {
    id: "spice",
    name: "The missing spice",
    level: 2,
    giver: "Noodle cook",
    place: "Market Row",
    parts: ["The cook waits for a crate of spice."],
    steps: [{ text: "Ask at the bonded store", done: false }],
    reward: { money: [{ currency: "credits", amount: 180 }], items: [] },
    ready: false,
    tracked: false,
    way: true,
  },
  {
    id: "haul",
    name: "Crate for Tumbe",
    level: 1,
    giver: "Freight clerk",
    place: "Freight counter",
    parts: [
      "The crate did not get to Tumbe. Your deposit of 1,200 cr has paid for the goods. The freight counter has other crates.",
    ],
    steps: [{ text: "Hand the crate over on Tumbe", done: false }],
    reward: { money: [{ currency: "credits", amount: 420 }], items: [] },
    failed: "The crate was lost.",
    gone: true,
    ready: false,
    tracked: false,
    way: false,
  },
];
const from = (source: string, when: string) => ({ source, when });
/** What the game tells about the pirates near Keystone, as somebody learned it. */
const ICE = TOPICS["keystone-ice"]!;
const learned = (
  id: string,
  source: string,
  when: string,
  more: Partial<FactView> = {},
): FactView => ({
  ...{ id, text: ICE.facts[id]!.text, sure: ICE.facts[id]!.sure },
  ...{ source, when, ...more },
});
const heard = [
  learned("middle", "Folded note, EVA & lockers, Keystone", "just now", {
    fresh: true,
    sure: "likely",
  }),
  learned("patrol", "Overheard, The Wharf, Keystone", "2 h ago"),
  learned("seen", "Briefing screen, Ready room, Keystone", "9 h ago", {
    old: true,
  }),
  learned("beginners", "Briefing screen, Ready room, Keystone", "9 h ago"),
];
/** Only a sample, to show one that is over. */
const late: FactView = {
  id: "late",
  text: "A supply ship is late, and nobody has seen it since the gate.",
  ...from("Overheard, Arrivals hall, Keystone", "yesterday"),
  sure: "rumour",
  old: true,
};
const leads: LeadView[] = [
  {
    ...{ id: "ice", name: ICE.name, kind: ICE.kind, state: "open" },
    ...{ text: ICE.lead!.text, area: "Somewhere within 1.2 km" },
    ...{ facts: heard, missing: 0, tracked: true, map: true },
  },
  {
    id: "supply",
    name: "Late supply ship",
    kind: "ship",
    state: "gone",
    text: "It has come in since then.",
    area: "",
    facts: [late],
    missing: 0,
    tracked: false,
    map: false,
  },
];
const topics: TopicView[] = [
  { id: "ice", name: ICE.name, kind: ICE.kind, facts: heard, lead: "ice" },
  {
    id: "patrol",
    name: "Patrol of Keystone",
    kind: "group",
    facts: [
      {
        id: "p",
        text: "A patrol flies out when a ship calls for help near the station.",
        ...from("Told by AHMED MARRERO", "yesterday"),
        sure: "likely",
      },
    ],
  },
  {
    id: "supply",
    name: "Late supply ship",
    kind: "ship",
    facts: [late],
  },
];
const firstJob: QuestView = {
  ...quests[1]!,
  ...{ id: "first-job", name: "Your first job", lesson: true, leads: true },
  ...{ tracked: true, ready: false },
  steps: [{ text: "Request docking at KEYSTONE", done: false }],
};
const log: QuestLogView = {
  quests,
  leads,
  topics,
  past: [
    {
      ...{ id: "feet", name: "Find your feet", level: 1, times: 1 },
      ...{ giver: "Ahmed Marrero", place: "Orion Crest supplies" },
      ...{ state: "done", when: "2 h ago", reward },
      parts: ["See the shops and come back."],
    },
    {
      ...{ id: "noodles", name: "Hot noodles", level: 1, times: 3 },
      ...{ giver: "Noodle cook", place: "Market Row" },
      ...{ state: "done", when: "yesterday", reward },
      parts: ["The checkpoint is hungry."],
      again: "Can be taken again",
    },
    {
      ...{ id: "bottles", name: "Three bottles", level: 2, times: 1 },
      ...{ giver: "Barkeeper", place: "Bar" },
      ...{ state: "failed", when: "3 days ago", reward },
      parts: ["The bottles were found at the checkpoint."],
      again: "Can be taken again",
    },
  ],
  limit: 10,
  pending: false,
  connected: true,
};
export function createTalkReview(changed: () => void) {
  let view: TalkView | undefined,
    warning: WarningView | undefined,
    tracking: boolean | "first" = false;
  const portrait = createTalkPortrait({
    look: () => npcProfile("keystone.orion-quartermaster")!.look,
    still: () => false,
    changed,
  });
  return {
    actions: {
      talk: {
        read: () => view,
        portrait: portrait.source,
        choose() {},
        leave() {
          view = undefined;
          changed();
        },
      },
      warning: () => warning,
      quests: () =>
        tracking === "first"
          ? [firstJob]
          : tracking
            ? [
                ...quests.map((q, i) => ({ ...q, leads: i === 0 })),
                {
                  ...quests[0]!,
                  ...{
                    id: "lead:ice",
                    name: "Pirates in the ice",
                    search: true,
                  },
                  steps: [
                    {
                      text: ICE.lead!.text,
                      done: false,
                    },
                  ],
                },
              ]
            : [],
      questTracker: { follow() {}, choose() {} },
    },
    talk(name?: string) {
      view = name ? talks[name] : undefined;
      changed();
    },
    async ready() {
      for (let i = 0; i < 240 && !portrait.ready; i++)
        await new Promise((done) => setTimeout(done, 250));
      return portrait.ready;
    },
    warn(next?: WarningView) {
      warning = next;
      changed();
    },
    /** `first`: the job of a new player, with the keys that they have not used yet. */
    track(on: boolean | "first") {
      tracking = on;
      changed();
    },
    /** The goods, with the talk behind them. */
    shop(shopId: string, close: () => void) {
      const { view, actions } = sampleShop({ invalidate: changed }, shopId),
        read = () => ({ ...view(), allowance: false, talk: close });
      return shopId.startsWith("kiosk")
        ? createKioskWindow(read, { ...actions, close })
        : createShopWindow(read, { ...actions, close });
    },
    /** A note, a pad or the terminal, with the words of the game. */
    page(kind: string, state: "reading" | "read" | "caught") {
      const thing = STATION_READABLES.find((r) => r.kind === kind)!,
        [page] = READINGS[`${thing.planId}:${thing.piece}`]!;
      return createReadingWindow(
        () => ({
          ...{ name: thing.name, kind: thing.kind, state, share: 0.6 },
          text: page!.text,
          facts: (page!.tells ?? []).map((fact) =>
            learned(fact.split(".")[1]!, thing.name, "just now", {
              fresh: true,
            }),
          ),
          lead: { name: ICE.name, map: true },
        }),
        { close() {}, map() {}, log() {} },
      );
    },
    log: (close: () => void, tab?: LogTab) =>
      createQuestLog(
        () => log,
        { track() {}, show() {}, abandon() {}, close },
        { tab },
      ),
  };
}
