/**
 * What the people of a station talk about (#879), as data. Authored defaults, as in reactions.ts:
 * a published dialogue of the same id takes the place of one. Only the server reads this folder.
 *
 * Who sells something shows the goods at once when there is nothing new to say (`quiet`), and news
 * is told one time. Wherever the goods can be asked for, that is the first answer.
 */
import type {
  Condition,
  Dialogue,
  DialogueNode,
} from "@sidereal/scripting/rules";

type Choice = DialogueNode["choices"][number];
const bye = (text = "I have to go."): Choice => ({
  id: "bye",
  kind: "leave",
  text,
  go: "end",
});
const shop = (text = "Show me what you have."): Choice => ({
  id: "shop",
  kind: "shop",
  text,
  do: [{ do: "open-shop" }],
  go: "end",
});

const heard = (key: string, withinMinutes?: number): Condition => ({
  is: "remembers",
  key,
  ...(withinMinutes && { withinMinutes }),
});
const unheard = (key: string, withinMinutes?: number): Condition => ({
  not: heard(key, withinMinutes),
});

/** Something to tell everybody one time. */
interface News {
  key: string;
  text: string;
}
/** Somebody behind a counter: who they are, what they know about the station, and their goods. */
function keeper(p: {
  name: string;
  people: string[];
  hello: string;
  again: string;
  work: string;
  tip: string;
  goods?: string;
  /** Their first words are worth hearing before the goods. */
  greets?: boolean;
  news?: readonly News[];
}): Dialogue {
  const news = p.news ?? [];
  const ask: Choice[] = [
    { id: "work", kind: "ask", text: "How is business?", go: "work" },
    {
      id: "tip",
      kind: "ask",
      text: "What should I see on this station?",
      go: "tip",
    },
  ];
  return {
    name: p.name,
    people: p.people,
    entries: [
      {
        when: { all: [{ is: "weapon-raised" }, unheard("told-armed", 10)] },
        go: "armed",
      },
      {
        when: { all: [{ is: "wanted" }, unheard("told-wanted", 30)] },
        go: "wanted",
      },
      ...(p.greets ? [{ when: unheard("met"), go: "hello" }] : []),
      ...news.map(({ key }) => ({ when: unheard(key), go: key })),
      { when: heard("met"), go: "again", quiet: true },
      { go: "hello", quiet: true },
    ],
    nodes: {
      hello: {
        mood: "friendly",
        text: p.hello,
        do: [{ do: "remember", key: "met" }],
        choices: [shop(p.goods), ...ask, bye()],
      },
      again: {
        text: p.again,
        do: [{ do: "remember", key: "met" }],
        choices: [shop(p.goods), ...ask, bye()],
      },
      ...Object.fromEntries(
        news.map(({ key, text }): [string, DialogueNode] => [
          key,
          {
            text,
            do: [
              { do: "remember", key },
              { do: "remember", key: "met" },
            ],
            choices: [shop(p.goods), ...ask, bye("Good to know.")],
          },
        ]),
      ),
      work: {
        mood: "amused",
        text: p.work,
        choices: [shop(p.goods), ask[1]!, bye("Good luck with that.")],
      },
      tip: {
        mood: "friendly",
        text: p.tip,
        choices: [shop(p.goods), ask[0]!, bye("Thanks. I will have a look.")],
      },
      armed: {
        mood: "alarmed",
        text: "Whoa. Point that somewhere else, please. Then we can deal.",
        do: [{ do: "remember", key: "told-armed" }],
        choices: [shop(p.goods), bye("Sorry.")],
      },
      wanted: {
        mood: "worried",
        text: "The {faction:security} is looking for you. Sort that out in {place:keystone.security} first. I want no trouble at my counter.",
        do: [{ do: "remember", key: "told-wanted" }],
        choices: [shop(p.goods), bye("Fine.")],
      },
    },
  };
}

/** The quartermaster has more to say to somebody who has earned something. */
function quartermaster(): Dialogue {
  const base = keeper({
    name: "Quartermaster of Orion Crest on Keystone",
    people: ["keystone.orion-quartermaster"],
    hello:
      "We have not talked before. {speaker}, I keep the stores of {faction:federation} here. Fly for us, {player}, and I open the good locker.",
    again: "{player}! Good to see you. Work, or shopping?",
    work: "We always need somebody who flies round the station and looks awake. It pays in credits, and in Chits.",
    tip: "When I want peace, I go to {place:keystone.library}. When I want noise, {place:keystone.zenith}.",
    goods: "Show me the board and the stores.",
    greets: true,
  });
  const again = base.nodes.again!,
    [goods, ...rest] = again.choices;
  return {
    ...base,
    nodes: {
      ...base.nodes,
      again: {
        ...again,
        choices: [
          goods!,
          {
            id: "locker",
            kind: "ask",
            text: "What about that good locker?",
            when: { is: "standing", faction: "federation", atLeast: 100 },
            locked: "Earn 100 Orion Crest Chits first",
            go: "locker",
          },
          ...rest,
        ],
      },
      locker: {
        mood: "friendly",
        text: "You have earned a look. Uniforms, the solid kind, and a few things in our colours that nobody else sells. Do not tell them I smiled.",
        choices: [shop("Open it."), bye("Another time.")],
      },
    },
  };
}

export const DIALOGUES: Readonly<Record<string, Dialogue>> = {
  "counter-keystone": keeper({
    name: "Everybody behind a counter on Keystone",
    people: ["keystone.*"],
    hello:
      "Welcome to Keystone, {player}. If it is on the shelf, it is for sale. If it is nailed down, it is not.",
    again: "{player}, back again. What do you need?",
    work: "Ships come, ships go, and everybody forgets something. I sell the something.",
    tip: "Start at {place:keystone.atrium}. Every way crosses there. And take the lift up to {place:keystone.view} when somebody fights in the arena. It costs nothing to watch.",
  }),
  "food-keystone": keeper({
    name: "Food and drinks on Keystone",
    people: [
      "keystone.noodle-bar",
      "keystone.food-terrace",
      "keystone.kiosk-1",
      "keystone.kiosk-3",
      "keystone.kiosk-5",
      "keystone.kiosk-6",
      "keystone.kiosk-8",
      "keystone.kiosk-10",
      "keystone.kiosk-11",
    ],
    hello:
      "Sit, stand, float, I do not mind, {player}. But eat something. Ship rations keep you alive, and that is all they do.",
    again: "{player}. Hungry, or only looking? I trust hungry people.",
    work: "Pilots want it hot, dockers want it big, and officers want it on somebody else's bill.",
    tip: "{place:keystone.canteen} has the best seats, right over {place:keystone.promw}. You see who buys what, and who only looks.",
    goods: "What is on the menu?",
  }),
  "zenith-keystone": keeper({
    name: "Zenith bar",
    people: ["keystone.zenith-bar"],
    hello:
      "Evening. It is always evening up here. I listen for free, {player}. The glass costs money.",
    again: "{player}. What will it be tonight?",
    work: "Quiet. People come up here to be alone, and then complain that nobody talks to them.",
    tip: "Stay a while and look down from {place:keystone.eastgal}. The whole hall of ships lies below you, and nobody up here asks what you can pay.",
    goods: "Pour me something.",
    news: [
      {
        key: "news-watch",
        text: "A word before you order, {player}. The {faction:security} asks one time now. Eight seconds, and the weapon is away, or a drone keeps you company all evening. Bad for the mood up here.",
      },
    ],
  }),
  "ships-keystone": keeper({
    name: "Ship dealers on Keystone",
    people: [
      "keystone.engines",
      "keystone.power",
      "keystone.guns-and-shields",
      "keystone.ship-hall",
      "keystone.hull-and-paint",
    ],
    hello:
      "If you have a ship, {player}, I have parts for it. If you only dream of one, look around. Looking is free.",
    again: "{player}. Is something broken, or should it only go faster?",
    work: "Everybody asks how fast it goes. Nobody asks how it stops.",
    tip: "Go to {place:keystone.refitgal} and watch a ship being taken apart. After that you will read your repair bill with respect.",
    goods: "Show me the parts.",
  }),
  "guns-keystone": keeper({
    name: "Guns and armour on Keystone",
    people: [
      "keystone.weapons",
      "keystone.armour",
      "keystone.gunsmith",
      "keystone.kiosk-9",
    ],
    hello:
      "Rule one, {player}: in the halls it stays on your belt. Rule two: ask me before you ask the medic.",
    again: "{player}. What are we worried about today?",
    work: "The ones who talk about guns buy a small one. The quiet ones buy armour first.",
    tip: "Try it before you trust it. {place:keystone.range} is for shooting at things that do not shoot back. {place:keystone.arena} is for the other kind.",
    goods: "Let me see your stock.",
  }),
  "freight-keystone": keeper({
    name: "Freight clerk of Keystone",
    people: ["keystone.freight"],
    hello:
      "Freight exchange. Everything on this station came past this desk, {player}, and somebody signed for it.",
    again: "{player}. Empty hold or full hold? I like both.",
    work: "A crate is honest. It weighs what it weighs. It is the people on the form that change.",
    tip: "Walk down {place:keystone.street} when a hauler unloads. Stay behind the yellow line. The crates do not look where they go.",
    goods: "Show me the freight.",
  }),
  "quartermaster-keystone": quartermaster(),
};
