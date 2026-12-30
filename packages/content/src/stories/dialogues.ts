/**
 * What the people of a station talk about (#879), as data. Authored defaults, as in reactions.ts:
 * a published dialogue of the same id takes the place of one. Only the server reads this folder.
 *
 * Who sells something shows the goods at once when there is nothing new to say (`quiet`), and news
 * is told one time. Wherever the goods can be asked for, that is the first answer; an offer of work
 * asks only for a yes or a no.
 */
import type {
  Condition,
  Dialogue,
  DialogueNode,
  FactRef,
  HiddenPlace,
  QuestState,
} from "@sidereal/scripting/rules";

import { keepsakeTalks } from "./keepsakes";
import { GUN_JOBS } from "./keepsake-guns";
import { SUIT_JOBS } from "./keepsake-suits";
import { STAFF_TALKS } from "./staff-talks";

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

/** Something to tell everybody one time, or everybody for whom `when` holds. */
interface News {
  key: string;
  text: string;
  when?: Condition;
  /** Told again after this long. */
  minutes?: number;
  /** From then on the player knows where this is. */
  tells?: HiddenPlace;
  /** The player learns this (stories/knowledge.ts). */
  learns?: FactRef;
}
/** Said to whoever comes because of a quest. The word itself is the step, and it may be the last one. */
const during = (quest: string, text: string): News => ({
  key: `during-${quest}`,
  text,
  when: { any: [state(quest, "active"), state(quest, "ready")] },
  minutes: 3,
});
/** Where the pair of wild gates stands. Nobody says it twice, and nobody says it to somebody new. */
const wildGates = (text: string): News => ({
  key: "wild-gates",
  text,
  when: {
    all: [
      { is: "unknown-place", place: "wild-gates" },
      { is: "level", atLeast: 5 },
    ],
  },
  minutes: 60,
  tells: "wild-gates",
});
/** What somebody says around one quest of theirs. */
interface QuestTalk {
  quest: string;
  /** They speak of it on their own. For work that comes again, once an hour at most. */
  news?: string;
  /** How the player asks for it. */
  ask: string;
  offer: string;
  /** A question before they decide, and the answer to it. */
  why?: readonly [question: string, answer: string];
  accept: string;
  /** Said to somebody who has it now. */
  started: string;
  /** Said to somebody who failed. They can try again. */
  failed?: string;
  retry?: boolean;
  /** Said to somebody who comes back with everything. */
  back: string;
  report: string;
  /** What this person remembers of the report. */
  note?: string;
  /** What else the report does. A scene takes the screen, so the talk ends. */
  scene?: string;
  /** Left out with a scene: that says it. */
  thanks?: string;
  /** Another way to report it. The note stays with this person. */
  other?: { report: string; key: string; thanks: string };
}
const state = (quest: string, state: QuestState): Condition => ({
  is: "quest",
  quest,
  state,
});
const canTake = ({
  quest,
  failed,
  retry,
}: Pick<QuestTalk, "quest" | "failed" | "retry">): Condition =>
  failed || retry
    ? { any: [state(quest, "free"), state(quest, "failed")] }
    : state(quest, "free");
const asksFor = (
  q: Pick<QuestTalk, "quest" | "ask" | "failed" | "retry">,
): Choice => ({
  id: q.quest,
  kind: "quest",
  text: q.ask,
  when: canTake(q),
  go: `${q.quest}-offer`,
});
const reports = ({ quest, report }: QuestTalk): Choice => ({
  id: `${quest}-back`,
  kind: "quest",
  text: report,
  hint: "reward",
  when: state(quest, "ready"),
  go: `${quest}-back`,
});
const accepts = ({ quest, accept }: QuestTalk, text = accept): Choice => ({
  id: "accept",
  kind: "quest",
  text,
  do: [
    { do: "start-quest", quest },
    // The next time they come back is news again, whichever way it went.
    { do: "forget", key: `${quest}-back` },
    { do: "forget", key: `${quest}-failed` },
  ],
  go: `${quest}-started`,
});
// Separate one-off jobs need no news, failure speech or second way of reporting.
// Avoid copying a whole list of conditions into every greeting (16 KiB per talk).
const oddNodes = (
  {
    quest,
    offer,
    accept,
    report,
    thanks,
    note,
  }: ReturnType<typeof keepsakeTalks>[number],
  goods: readonly Choice[],
): Record<string, DialogueNode> => ({
  [`${quest}-offer`]: {
    cue: "offer",
    text: offer,
    quest,
    choices: [
      {
        id: "accept",
        kind: "quest",
        text: accept,
        do: [{ do: "start-quest", quest }],
        go: "end",
      },
      { id: "later", kind: "say", text: "Not now.", go: "again" },
    ],
  },
  [`${quest}-back`]: {
    text: "What did you find out?",
    choices: [
      ...goods,
      {
        id: "report",
        kind: "quest",
        text: report,
        hint: "reward",
        do: [
          { do: "finish-quest", quest },
          { do: "remember", key: note },
        ],
        go: `${quest}-thanks`,
      },
      bye("In a moment."),
    ],
  },
  [`${quest}-thanks`]: { text: thanks, choices: [...goods, bye()] },
});
const questNodes = (
  q: QuestTalk,
  goods: readonly Choice[],
): Record<string, DialogueNode> => ({
  ...(q.news && {
    [`${q.quest}-news`]: {
      cue: "news",
      text: q.news,
      do: [
        { do: "remember", key: `${q.quest}-news` },
        { do: "remember", key: "met" },
      ],
      choices: [
        ...goods,
        asksFor(q),
        { id: "else", kind: "say", text: "Something else.", go: "again" },
        bye(),
      ],
    },
  }),
  [`${q.quest}-offer`]: {
    cue: "offer",
    text: q.offer,
    quest: q.quest,
    choices: [
      accepts(q),
      ...(q.why
        ? [
            {
              id: "why",
              kind: "ask",
              text: q.why[0],
              go: `${q.quest}-why`,
            } as const,
          ]
        : []),
      { id: "later", kind: "say", text: "Not now.", go: "again" },
    ],
  },
  ...(q.why && {
    [`${q.quest}-why`]: {
      cue: "why",
      text: q.why[1],
      quest: q.quest,
      choices: [
        accepts(q),
        { id: "later", kind: "say", text: "Not now.", go: "again" },
      ],
    },
  }),
  [`${q.quest}-started`]: {
    cue: "started",
    mood: "friendly",
    text: q.started,
    choices: [...goods, bye("On my way.")],
  },
  ...(q.failed && {
    [`${q.quest}-failed`]: {
      cue: "news",
      mood: "worried",
      text: q.failed,
      do: [{ do: "remember", key: `${q.quest}-failed` }],
      choices: [
        ...goods,
        accepts(q, "Let me try again."),
        { id: "later", kind: "say", text: "Not now.", go: "again" },
      ],
    },
  }),
  [`${q.quest}-back`]: {
    cue: "back",
    mood: "friendly",
    text: q.back,
    do: [{ do: "remember", key: `${q.quest}-back` }],
    choices: [
      ...goods,
      {
        id: "report",
        kind: "quest",
        text: q.report,
        hint: "reward",
        do: [
          { do: "finish-quest", quest: q.quest },
          ...(q.note ? [{ do: "remember", key: q.note } as const] : []),
          ...(q.scene ? [{ do: "play-scene", scene: q.scene } as const] : []),
        ],
        go: q.scene ? "end" : `${q.quest}-thanks`,
      },
      ...(q.other
        ? [
            {
              id: "other",
              kind: "quest",
              text: q.other.report,
              hint: "reward",
              do: [
                { do: "finish-quest", quest: q.quest },
                { do: "remember", key: q.other.key },
              ],
              go: `${q.quest}-other`,
            } as const,
          ]
        : []),
      { id: "later", kind: "say", text: "In a moment.", go: "again" },
    ],
  },
  ...Object.fromEntries(
    [
      ...(q.scene ? [] : [["thanks", q.thanks]]),
      ...(q.other ? [["other", q.other.thanks]] : []),
    ].map(([key, text]): [string, DialogueNode] => [
      `${q.quest}-${key}`,
      {
        cue: "thanks",
        mood: "friendly",
        text: text!,
        choices: [
          ...goods,
          { id: "more", kind: "say", text: "Anything else?", go: "again" },
          bye("Any time."),
        ],
      },
    ]),
  ),
});

/** Said to somebody who comes back at once, and again, and again: a little drier each time. */
const DRY: readonly string[] = [
  "{player}. That was quick.",
  "It is all still where it was, {player}.",
  "I am starting to think that you like me.",
];
/** After this long it is no longer in a row. */
const IN_A_ROW_MINUTES = 3;
const dryNode = (i: number) => `again-${i + 2}`;

/** Somebody of the station: who they are, what they know about it, their goods and their work. */
function keeper(p: {
  name: string;
  people: string[];
  hello: string;
  again: string;
  /** Their own words for DRY. */
  dry?: readonly string[];
  work: string;
  tip: string;
  /** Said to somebody who asks for work and gets none here: who has some. */
  hires?: string;
  /** How one asks for the goods. `false`: they sell nothing. */
  goods?: string | false;
  quests?: readonly QuestTalk[];
  /** Their first words are worth hearing before the goods. */
  greets?: boolean;
  /** Said while the alarm of the station is on. */
  alarm?: string;
  /** Said to somebody the law looks for. */
  wanted?: string;
  news?: readonly News[];
  /** The quest that leads new players here for work. */
  newcomers?: string;
  /** A given-up introduction takes priority over shopping, with the other work still available. */
  restart?: {
    quest: string;
    greeting?: string;
    offer: string;
    accept: string;
    other: string;
  };
  /** A piece of music that moves with the talk, page by page. */
  music?: string;
}): Dialogue {
  const news = p.news ?? [],
    quests = p.quests ?? [],
    odd = keepsakeTalks([...SUIT_JOBS, ...GUN_JOBS], p.people[0]!).map((q) => ({
      ...q,
      retry: true,
    })),
    sells = p.goods !== false,
    // With more, the work has a page of its own.
    many = quests.length > 2,
    works = quests.map(asksFor),
    // What is done comes before what could be next.
    wants: Choice[] = [
      ...quests.map(reports),
      ...(odd.length
        ? [
            {
              id: "odd-jobs",
              kind: "quest",
              text: "Anything out of the ordinary?",
              // Nobody is asked in for an empty list.
              when: {
                is: "level",
                atLeast: Math.min(...odd.map(({ level }) => level)),
              },
              go: "odd-jobs",
            } as const,
          ]
        : []),
      ...(many
        ? [
            {
              id: "jobs",
              kind: "quest",
              text: "Do you have any work?",
              when: { any: quests.map(canTake) },
              go: "jobs",
            } as const,
          ]
        : works),
    ],
    goods = sells ? [shop(p.goods || undefined)] : [],
    dry = p.dry ?? DRY;
  const ask: Choice[] = [
    ...(p.hires
      ? [
          {
            id: "hires",
            kind: "ask",
            text: "Who has work here?",
            go: "hires",
          } as const,
        ]
      : []),
    {
      id: "work",
      kind: "ask",
      text: sells ? "How is business?" : "How is the shift?",
      go: "work",
    },
    {
      id: "tip",
      kind: "ask",
      text: "What should I see on this station?",
      go: "tip",
    },
  ];
  const others = (id: string) => ask.filter((one) => one.id !== id);
  return {
    name: p.name,
    ...(p.music && { music: p.music }),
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
      {
        when: { all: [{ is: "alarm" }, unheard("told-alarm", 2)] },
        go: "alarm",
      },
      ...quests.map(({ quest }) => ({
        when: { all: [state(quest, "ready"), unheard(`${quest}-back`)] },
        go: `${quest}-back`,
      })),
      ...quests.flatMap(({ quest, failed }) =>
        failed
          ? [
              {
                when: {
                  all: [state(quest, "failed"), unheard(`${quest}-failed`)],
                },
                go: `${quest}-failed`,
              },
            ]
          : [],
      ),
      ...news.flatMap(({ key, when, minutes }) =>
        when ? [{ when: { all: [when, unheard(key, minutes)] }, go: key }] : [],
      ),
      // Until it is handed in, neither the goods nor other work stand in front of it.
      ...[...quests, ...odd].map(({ quest }) => ({
        when: state(quest, "ready"),
        go: `${quest}-back`,
      })),
      ...(p.restart
        ? [{ when: state(p.restart.quest, "free"), go: "restart" }]
        : []),
      ...(p.greets ? [{ when: unheard("met"), go: "hello" }] : []),
      ...news.flatMap(({ key, when }) =>
        when ? [] : [{ when: unheard(key), go: key }],
      ),
      ...quests.flatMap(({ quest, news }) =>
        news
          ? [
              {
                when: {
                  all: [state(quest, "free"), unheard(`${quest}-news`, 60)],
                },
                go: `${quest}-news`,
              },
            ]
          : [],
      ),
      // A new player who looks for work gets the words before the goods.
      ...(p.newcomers
        ? [
            {
              when: {
                all: [
                  heard("met"),
                  { is: "quest", quest: p.newcomers, state: "active" },
                ],
              } as const,
              go: "again",
            },
          ]
        : []),
      ...dry
        .map((_, i) => ({
          when: {
            is: "remembers",
            key: "in-a-row",
            atLeast: i + 1,
            withinMinutes: IN_A_ROW_MINUTES,
          } as const,
          go: dryNode(i),
          ...(sells && { quiet: true }),
        }))
        .reverse(),
      { when: heard("met"), go: "again", ...(sells && { quiet: true }) },
      { go: "hello", ...(sells && { quiet: true }) },
    ],
    nodes: {
      ...(p.restart && {
        restart: {
          text: p.restart.greeting ?? p.again,
          choices: [
            ...goods,
            {
              id: "resume",
              kind: "quest",
              text: "Do you have work for me?",
              go: "resume",
            },
            { ...works[0]!, text: p.restart.other },
            { id: "else", kind: "say", text: "Something else.", go: "again" },
            bye(),
          ],
        } satisfies DialogueNode,
        resume: {
          cue: "offer",
          text: p.restart.offer,
          quest: p.restart.quest,
          choices: [
            {
              id: "accept",
              kind: "quest",
              text: p.restart.accept,
              do: [{ do: "start-quest", quest: p.restart.quest }],
              go: "end",
            },
            { id: "later", kind: "say", text: "Not now.", go: "restart" },
          ],
        } satisfies DialogueNode,
      }),
      hello: {
        cue: "greet",
        mood: "friendly",
        text: p.hello,
        do: [{ do: "remember", key: "met" }],
        choices: [...goods, ...wants, ...ask, bye()],
      },
      again: {
        cue: "greet",
        text: p.again,
        do: [
          { do: "remember", key: "met" },
          // Counted from here.
          { do: "forget", key: "in-a-row" },
          { do: "remember", key: "in-a-row" },
        ],
        choices: [...goods, ...wants, ...ask, bye()],
      },
      ...Object.fromEntries(
        dry.map((text, i): [string, DialogueNode] => [
          dryNode(i),
          {
            cue: "greet",
            text,
            do: [{ do: "remember", key: "in-a-row" }],
            // Short, like the words. The rest is one answer away.
            choices: [
              ...goods,
              { id: "else", kind: "say", text: "Something else.", go: "again" },
              bye(),
            ],
          },
        ]),
      ),
      ...(many && {
        jobs: {
          text: "Take your pick.",
          choices: [
            ...goods,
            ...works,
            { id: "later", kind: "say", text: "Not now.", go: "again" },
          ],
        } satisfies DialogueNode,
      }),
      ...Object.fromEntries(
        news.map(({ key, text, tells, learns }): [string, DialogueNode] => [
          key,
          {
            cue: "news",
            text,
            do: [
              { do: "remember", key },
              { do: "remember", key: "met" },
              ...(tells ? [{ do: "tell-place", place: tells } as const] : []),
              ...(learns ? [{ do: "learn", fact: learns } as const] : []),
            ],
            // The sign of a job hangs over them already: it is there to take. A list of odd jobs is
            // one answer away, or the talk grows over its limit.
            choices: [
              ...goods,
              ...(odd.length
                ? [
                    ...works,
                    {
                      id: "else",
                      kind: "say",
                      text: "Something else.",
                      go: "again",
                    } as const,
                  ]
                : [...wants, ...ask]),
              bye("Good to know."),
            ],
          },
        ]),
      ),
      ...(odd.length > 0 && {
        "odd-jobs": {
          text: "Keep this between us. If the list is empty we’re square.",
          choices: [
            ...goods,
            ...odd.map(asksFor),
            { id: "later", kind: "say", text: "Not now.", go: "again" },
          ],
        } satisfies DialogueNode,
      }),
      ...Object.assign(
        {},
        ...quests.map((q) => questNodes(q, goods)),
        ...odd.map((q) => oddNodes(q, goods)),
      ),
      work: {
        mood: "amused",
        text: sells ? `${p.work} {shelves}` : p.work,
        choices: [...goods, ...others("work"), bye("Good luck with that.")],
      },
      tip: {
        mood: "friendly",
        text: p.tip,
        choices: [
          ...goods,
          ...others("tip"),
          bye("Thanks. I will have a look."),
        ],
      },
      ...(p.hires && {
        hires: {
          text: p.hires,
          choices: [...goods, ...others("hires"), bye("I will ask there.")],
        } satisfies DialogueNode,
      }),
      armed: {
        mood: "alarmed",
        text: sells
          ? "Whoa. Point that somewhere else, please. Then we can deal."
          : "Put that away. Then we can talk.",
        do: [{ do: "remember", key: "told-armed" }],
        choices: [...goods, bye("Sorry.")],
      },
      alarm: {
        mood: "alarmed",
        text:
          p.alarm ??
          "Did you hear that? Stand here, not in the open. The {faction:security} is on its way.",
        do: [{ do: "remember", key: "told-alarm" }],
        choices: [
          ...goods,
          { id: "stay", kind: "say", text: "I will stay clear.", go: "again" },
          bye(),
        ],
      },
      wanted: {
        mood: "worried",
        text:
          p.wanted ??
          (odd.length
            ? "The {faction:security} is looking for you. I want no trouble here."
            : `The {faction:security} is looking for you. Sort that out in {place:keystone.security} first. I want no trouble ${sells ? "at my counter" : "here"}.`),
        do: [{ do: "remember", key: "told-wanted" }],
        choices: [...goods, bye("Fine.")],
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
    dry: [
      "Back already, {player}? The shelves have not moved.",
      "If this is an inspection, somebody forgot to tell me.",
      "One more round and I put you on the duty list, {player}.",
    ],
    work: "We always need somebody who flies round the station and looks awake. It pays in credits, and in Chits.",
    tip: "When I want peace, I go to {place:keystone.library}. When I want noise, {place:keystone.zenith}.",
    goods: "Show me the board and the stores.",
    quests: [
      {
        quest: "patrol-federation",
        ask: "Do you have a patrol for me?",
        offer:
          "Always. Four points around the station, and slow down at each of them. People sleep better when they see our lights.",
        accept: "I will fly it.",
        started:
          "Good. The first point is on your map as soon as you undock. Come back here for your pay.",
        back: "I saw your lights go round, {player}. All four points. That is what people need to see.",
        report: "Patrol done.",
        thanks:
          "Here is your pay. The Chits are good at this counter, and nowhere else. That is the trick of them.",
      },
      {
        quest: "locker-stock",
        news: "Good that you come, {player}. The locker is two medkits short, and I do not like how it looks at me.",
        ask: "Is there anything else to do?",
        offer:
          "There is a locker behind me without a single {item:medkit}. The last patrol emptied it. Two would do, and I do not ask where they come from.",
        accept: "I will bring you two.",
        started:
          "You find some at {person:keystone.kiosk-2|the wharf supplies}, if you have none to spare. Hurry, before somebody trips.",
        back: "Is that a medkit in your pack, or are you just glad to see me?",
        report: "Two medkits. Here you are.",
        thanks:
          "Now the locker looks like a locker. Take this, and stay in one piece.",
      },
    ],
    greets: true,
    news: [
      during(
        "no-address",
        "A circle with a piece missing? I have seen it once, on a hull that drifted past without a crew. The report said ice. I wrote that report, {player}, and it was not ice. Who is asking?",
      ),
    ],
  });
  const again = base.nodes.again!;
  return {
    ...base,
    nodes: {
      ...base.nodes,
      again: {
        ...again,
        choices: again.choices.map((choice) =>
          choice.id === "work"
            ? {
                id: "locker",
                kind: "ask",
                text: "What about that good locker?",
                when: { is: "standing", faction: "federation", atLeast: 100 },
                locked: "Earn 100 Orion Crest Chits first",
                go: "locker",
              }
            : choice,
        ),
      },
      locker: {
        mood: "friendly",
        text: "You have earned a look. Uniforms, the solid kind, and a few things in our colours that nobody else sells. Do not tell them I smiled.",
        choices: [shop("Open it."), bye("Another time.")],
      },
    },
  };
}

const GUARD_ALARM =
  "Not now, {player}. We have an alarm. Get behind something solid and stay there until we call it off.";
const GUARD_WANTED =
  "You are on our list, {player}. I can read it from here. Go to {place:keystone.security} and pay before one of the drones finds you.";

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
  "port-crew": keeper({
    name: "Hands on Nelcynda",
    people: ["nelcynda.fuel-hand"],
    hello:
      "Keep clear of the lift until it stops. See those dents in the doors? That was somebody who did not.",
    again: "Back in one piece, then.",
    work: "Ask at the cage across the hall. They sell the fuel, I only carry it.",
    hires:
      "{person:nelcynda.outpost-trader}, at the cage in the {place:nelcynda.hall}. Knock on the glass.",
    tip: "West through the old wash for P1. East past the red doors for P2. If the lamps go, stand still and wait. They come back.",
    goods: false,
  }),
  "port-plant": keeper({
    name: "The plant hand on Nelcynda",
    people: ["nelcynda.plant-hand"],
    hello: "Feel that through your boots? It is running. Do not ask me how.",
    again: "Mind the hot pipe.",
    work: "I come when it stops. Until then nobody pays me.",
    tip: "Follow the thick cable back to the hall. It goes there, I taped it myself.",
    goods: false,
  }),
  "port-trader": keeper({
    name: "Fuel and stores on Nelcynda",
    people: ["nelcynda.outpost-trader"],
    hello:
      "Say what you want through the glass, {player}. Fuel and stores here. Anything heavy goes to the {place:nelcynda.workshop}.",
    again: "How is the ship running?",
    dry: ["Same glass, same prices, {player}."],
    work: "We trade in fuel, spares and news. The last one is free.",
    tip: "Stay between the lights on your way in and out. Fire a gun and anyone who sees it can fire back.",
    restart: {
      quest: "port-message",
      greeting: "You lean on that glass like somebody who pays for it.",
      offer:
        "I still need someone to carry a message to the {place:nelcynda.workshop} and bring the answer back. Take the job and ask me for the message.",
      accept: "I will take the message.",
      other: "Can I take the station tour?",
    },
    quests: [
      {
        quest: "port-round",
        ask: "Do you have work for me?",
        offer:
          "You are new, so I say this once. I do not pay people I have to go and look for. Say hello at the bar, in the {place:nelcynda.workshop} and at the doctor’s, and come back here on your own feet. Then I know that you find a door in the dark.",
        accept: "I will find them.",
        started:
          "The bar is right behind you. The other two are where the light is bad.",
        back: "And back again. Nobody had to carry you.",
        report: "I have met them all.",
        thanks:
          "Here is your money. Now I know your face, and the people one needs here know it, too. Come and ask again when you have flown a little.",
      },
    ],
    news: [
      during(
        "port-message",
        "Two green lights on the pump. Tell {person:nelcynda.freight} in the {place:nelcynda.workshop} and bring me their answer. They know why it matters.",
      ),
      {
        key: "pipe",
        when: state("port-message", "done"),
        text: "The spare pipe holds? Then we can fill the next ship. Good work, {player}.",
      },
    ],
  }),
  "port-heavy-1": keeper({
    name: "The first heavy on Nelcynda",
    people: ["nelcynda.heavy-1"],
    hello:
      "We do not ask who you are, {player}. We only remember who shot at the counter.",
    again: "Still walking. Good. Keep it like that.",
    work: "I sit here. As long as I sit, everybody is polite.",
    hires:
      "Not me. {person:nelcynda.outpost-trader}, behind the glass over there. Be quick, and be polite.",
    tip: "Nobody asks for papers, and nobody wants to see your hold. But shoot at the people who work here, or at a ship on a pad, and we stand up.",
    alarm: "Whoever started this is going to be very sorry. Move, {player}.",
    goods: false,
  }),
  "port-heavy-2": keeper({
    name: "The second heavy on Nelcynda",
    people: ["nelcynda.heavy-2"],
    hello: "You are standing in my light. There is not much of it.",
    again: "You again. I had just stopped looking at you.",
    work: "I look at people. Most of them remember then that they have to be somewhere else.",
    hires:
      "The cage. {person:nelcynda.outpost-trader}. I can see it from here, and so can you.",
    tip: "Walk on the plates that are worn. The others may be loose.",
    alarm: "Behind the bar, {player}. Not at the bar. Behind it.",
    goods: false,
  }),
  "port-heavy-pier": keeper({
    name: "The heavy on the outer pier at Nelcynda",
    people: ["nelcynda.heavy-pier"],
    hello:
      "Mind the door, {player}. Last time it opened I got a crate in the ribs.",
    again: "Still got all my ribs. Thanks for asking.",
    work: "I keep T2 clear for the big ships. Class L or XL. Anything smaller takes T1 or a pad.",
    tip: "Coming in by suit? Slow down by the two white lamps under EVA. Use the door to call the lock. Give it a moment to put the air back in.",
    alarm: "Get clear of the doors, {player}.",
    goods: false,
  }),
  "port-heavy-row": keeper({
    name: "The heavy at the cabins on Nelcynda",
    people: ["nelcynda.heavy-row"],
    hello:
      "Walk softly, {player}. Somebody is asleep back there, and they threw a boot at the last one.",
    again: "Softly, I said.",
    work: "I watch the doors. Mostly I watch the floor. The floor is less trouble.",
    tip: "Pay for the bed before you lie down. Who pays after has to look for their boots first.",
    alarm:
      "Into a cabin, {player}, and shut the door. I will knock when it is over.",
    goods: false,
  }),
  "port-bar": keeper({
    name: "The bar on Nelcynda",
    people: ["nelcynda.bar-hand"],
    hello:
      "This bar used to carry ore. It still moves a little when the light comes back, so hold on to your cup.",
    again: "{player}. Same cup, I did not wash it.",
    work: "I pour what the last ship brought. Today that is brown.",
    hires:
      "{person:nelcynda.outpost-trader}, the cage across the hall. Small things first, for whoever is new. When you have a name, {person:nelcynda.freight} in the {place:nelcynda.workshop} pays better.",
    tip: "The boards over the pit say what is not happening tonight. Read the small one, too.",
    goods: false,
    news: [
      during(
        "port-round",
        "{person:nelcynda.outpost-trader} sends you round? Then you are hired already, you only do not know it. This is the bar. Now you have seen it.",
      ),
    ],
  }),
  "port-boards": keeper({
    name: "The board hand on Nelcynda",
    people: ["nelcynda.board-hand"],
    hello:
      "No race today, {player}. The pilot is asleep, the other pilot sold the ship, and all bets are lost.",
    again: "Still no race. I would tell you.",
    work: "I hang the boards. When somebody loses, they throw things at the boards. I hang them again.",
    hires:
      "The cage across the hall. {person:nelcynda.outpost-trader} always has something nobody else wants to carry.",
    tip: "If a board is torn, it told the truth.",
    goods: false,
  }),
  "port-stalls": keeper({
    name: "The stall hand on Nelcynda",
    people: ["nelcynda.stall-hand"],
    hello:
      "Look with your eyes. If you want to buy, go to the cage. If you have something to sell that nobody should see, go to the {place:nelcynda.workshop}.",
    again: "Nothing new. It is all old, that is why it is here.",
    work: "I sit beside other people’s things until they are mine.",
    hires:
      "{person:nelcynda.outpost-trader} at the cage. I would go myself, but then who sits here?",
    tip: "The doctor is behind the green tube. The door sticks, push it low.",
    goods: false,
  }),
  "port-clinic": keeper({
    name: "The medic on Nelcynda",
    people: ["nelcynda.port-clinic"],
    hello:
      "Sit where it is clean. No? Then stand. I sell what stops the bleeding, and I do not ask how it began.",
    again: "Walking by yourself, {player}. I like that in a customer.",
    work: "This was the lock where they washed the dust off the miners. The drain in the floor still helps.",
    tip: "When the light over the table dips, I stop and count to ten. Do the same out there.",
    news: [
      during(
        "port-round",
        "You found the door without bleeding on it. That puts you ahead of most. Remember the green tube, and come before it is bad.",
      ),
    ],
  }),
  "port-workshop": keeper({
    name: "Workshop on Nelcynda",
    people: ["nelcynda.freight"],
    hello:
      "Cargo behind the line. And stay off that hull, half of it is sold already.",
    again: "Here for a load, {player}?",
    work: "Half these plates used to be somebody’s ship. We keep the good bits.",
    tip: "Take the lift beside your pad to get back to your ship.",
    news: [
      during(
        "port-round",
        "On the round, are you? This is where your ship gets its parts back, or somebody else gets them. Watch the line on the floor.",
      ),
      during(
        "port-message",
        "Both green? Good. Tell {person:nelcynda.outpost-trader} the spare pipe is holding. We can leave the floor down this time.",
      ),
    ],
  }),
  "fuel-tumbe": keeper({
    name: "The fuel hand on Tumbe",
    people: ["tumbe.fuel-hand"],
    hello:
      "Another one who flew through that gate on purpose. Welcome to Tumbe, {player}. There is soup, there is fuel, and there is a door. That is the tour.",
    again: "Still in one piece, {player}? Good. Stay that way.",
    work: "The pumps knock, the hoses hold, and nobody has shot at us since breakfast. I call that a good shift.",
    tip: "The two big tanks behind the glass of the {place:tumbe.hall}. That is all the fuel on this side of the gate. When they are empty, we wait for the next hauler like everybody else.",
    goods: false,
    alarm: "Off the quay, {player}! Nobody comes to help us out here.",
    wanted:
      "Somebody on the other side of the gate looks for you, I hear. We have no police here. Pay for what you take, and nobody asks.",
    dry: [
      "Back already. The hose has not moved, {player}.",
      "If you want to help, hold this. No? I thought so.",
      "The third time in a row. I charge for company, you know.",
    ],
    quests: [
      {
        quest: "ice-for-the-pumps",
        ask: "Do you need a hand out here?",
        offer:
          "Water. The pumps drink more of it than we do, and it comes here as ice. The rocks at Gregale are full of it, north of the gate, and I cannot leave the hose. Ten pieces of {item:water-ice}, {player}. Look behind you now and then while you dig.",
        why: [
          "What is behind me?",
          "On a good day, nothing. On the other days, somebody who waits until your hold is full. That is less work than digging.",
        ],
        accept: "Ten pieces of ice.",
        started:
          "North of the gate, the pale rocks. A small mining laser is enough. And do not bring me snow. Somebody brought me snow once.",
        back: "You drip, {player}. I like that in a person.",
        report: "Ten pieces, still cold.",
        thanks:
          "That keeps the pumps quiet until tomorrow. Here is your money. And thank you. I do not say that twice.",
      },
      {
        quest: "toll-at-the-rocks",
        news: "You have guns on that ship, {player}. Good. The haulers have a jar on my counter, and it is for somebody with guns.",
        ask: "Is that jar a bounty on a pirate?",
        offer:
          "Somebody at the ice rocks takes toll from everybody with a full hold. The haulers have thrown five hundred together for the one who makes that ship give up. What lies in the wreck is yours, too, and that is worth more than the jar: rounds, scrap, and parts that still run.",
        why: [
          "How do I beat it?",
          "It warns you first, and then it goes for your guns and your engines. Shoot at the same places. When it cannot fly any more, it gives up. When it only runs, let it run, or be faster. And if it goes badly, fly away. It does not follow far.",
        ],
        accept: "I will have a word with it.",
        started:
          "Go with something in the hold, or it does not look at you. And search the wreck soon. After half an hour somebody else has done it.",
        back: "I saw the flashes from the quay. That was you, or it was you in pieces. I am glad it was you.",
        report: "It has given up.",
        thanks:
          "Then the jar is yours, {player}. It will fill again. There is always another one.",
      },
    ],
  }),
  "plant-tumbe": keeper({
    name: "The plant hand on Tumbe",
    people: ["tumbe.plant-hand"],
    hello:
      "Look through the glass as long as you like, {player}. Inside is for crew. One reactor, two pumps and me. If one of us stops, the lights go out.",
    again: "It still glows, {player}. That means it works.",
    work: "Quiet. Quiet is what I am paid for.",
    tip: "The other glass, at the end of the pier. You see a ship come in long before it sees you.",
    goods: false,
    alarm:
      "Do not shoot at that glass, {player}. Whatever you hit, we breathe it.",
    wanted: "I read gauges. I do not read lists.",
    dry: [
      "The needle has moved a little, {player}. I have not.",
      "There is a sign on that door. It says crew.",
      "You are standing in my light. I only have the one.",
    ],
    quests: [
      {
        quest: "something-knocks",
        ask: "Can I help in there?",
        offer:
          "In there? No. Out here, yes. Something knocks in the pipes, all night, and I cannot leave the reactor to look for it. Stand still on the quay, in the bunk room and in the wash room. Then tell me where it is loudest.",
        accept: "I will listen.",
        started:
          "Ten breaths in each room, and stand still. Everybody thinks that they can walk and listen.",
        back: "Well? And do not say everywhere. Everywhere I have already.",
        report: "It is the wash room.",
        thanks:
          "The wash room. It is always the wash room. Here, for your ears. It will be quiet for a day, and then it starts again.",
      },
    ],
  }),
  "trader-tumbe": keeper({
    name: "The trader on Tumbe",
    people: ["tumbe.outpost-trader"],
    hello:
      "Fuel, plates, rounds and something warm, {player}. What stands on the shelf is what there is. The next load comes when a hauler dares to bring it.",
    again: "{player}. Look first, then ask. The shelf does not lie.",
    work: "I sell everything that arrives. The trouble is the arriving.",
    tip: "The quantum canisters. A few come through the gate, and they do not stay long. If you want to go further than here, do not think about it for a week.",
    goods: "What came in?",
    alarm:
      "Get behind the counter, {player}. The plates in these crates have to be good for something.",
    wanted:
      "I know that face from a list. That list ends at the gate, and my prices do not change for it.",
    greets: true,
    news: [
      wildGates(
        "Not everything on this shelf came through the big gate, {player}. Out past Alisio hangs another one, tied together from scrap. It costs nothing, it shakes you like a tin of bolts, and it spits you out behind the moon of Bise. Here, I have marked it for you. The people who built it like to watch who uses it.",
      ),
    ],
    quests: [
      {
        quest: "paid-for-three",
        news: "You came through that gate on your own, {player}, so you can go back through it. Have you got a moment? It is about a load that never came.",
        ask: "What about that load?",
        offer:
          "I paid for three. Two came. Keystone says that all three left. {person:keystone.berth-steward} stands on the wharf there and sees every hauler come and go. Show these papers, and bring me an answer. A real one, with a number in it.",
        why: [
          "Why do you not call them?",
          "I did. The gate eats half of every word. They say that it was the other half.",
        ],
        accept: "Give me the papers.",
        started:
          "It is all in this pad. Do not let them tell you to wait. They are good at waiting over there.",
        back: "You went, and you came back. That is already more than the third load did. What do they say?",
        report: "It stood on the wharf for nine days.",
        thanks:
          "Nine days. On the wharf. I am going to write that on the wall. Here, {player}. That is what the answer was worth to me, and it is more than the load was.",
      },
    ],
  }),
  "workshop-tumbe": keeper({
    name: "The workshop counter on Tumbe",
    people: ["tumbe.freight"],
    hello:
      "If it is heavy and it is yours, it waits here, {player}. If your ship is broken, set it down on the pad and take the lift to it. Mind the edge.",
    again: "{player}. Something to pick up, or something to mend?",
    work: "Holes, mostly. The good ore is out there, and so is everybody who would rather take it than dig it.",
    tip: "Stand at the glass in the {place:tumbe.hangar-lobby} when a ship comes in. The whole pad goes down with it. No two plates of it are from the same yard, and it has not dropped anybody yet.",
    goods: "What is waiting here?",
    alarm: "Away from the glass, {player}, and find a door that shuts!",
    wanted:
      "I mend ships. What their pilots did before is between them and somebody else.",
    quests: [
      {
        quest: "floor-of-ships",
        ask: "Is there work in the hangars?",
        offer:
          "In the hangars, no. Outside, yes. That pad is made of ships that did not come back, and I am three plates short. Take three things out of wrecks, and tell me where the good metal lies. What you take is yours. I only want to know the way.",
        accept: "I will have a look.",
        started:
          "Wrecks lie where somebody was in a hurry. Do not be the next one.",
        failed:
          "I heard. You were in a hurry, {player}. The metal is still out there, if you are.",
        back: "There is grease on your nose. So you have found something.",
        report: "There is good metal out there.",
        thanks:
          "Then I know what I do tonight. Here is your pay. And wash your hands before you touch my counter.",
      },
    ],
  }),
  "general-keystone": keeper({
    name: "General goods on Keystone",
    people: ["keystone.general"],
    hello:
      "We have not talked before, {player}. If you are looking for the way, so is everybody. If you are looking for a rope, we will be friends.",
    again: "{player}. What do you need?",
    dry: [
      "{player}. The way is still on the wall.",
      "You have found me again. So you can find things.",
      "I am going to charge you for looking, {player}.",
    ],
    work: "Bad. People buy a map in their head and nothing in a bag.",
    tip: "The {place:keystone.atrium}. Go there. Everybody else does, and they leave me alone while they are at it.",
    greets: true,
    newcomers: "first-job",
    restart: {
      quest: "first-job",
      offer:
        "Still looking for your first job? Pick this up again, then ask me about work here on the station.",
      accept: "I will start again.",
      other: "Can I look round the station?",
    },
    quests: [
      {
        quest: "find-your-feet",
        ask: "Do you have work for me?",
        offer:
          "For somebody who does not know the way round here? Learn it first. I pay you for that, if it means that I never have to draw that map again.",
        accept: "All right, I will look round.",
        started:
          "Start at the {place:keystone.atrium}. Follow the signs on the walls. That is what they are for.",
        back: "You found your way back. That is more than most of them do.",
        report: "I have seen it all.",
        thanks: "Here. The next one who asks me for the way, I send to you.",
      },
      {
        quest: "quest-system-check",
        ask: "Run the quest system check.",
        offer:
          "Tester check: visit the Atrium with weapons holstered, talk to the freight clerk, buy water, and bring it back.",
        accept: "Start the check.",
        started: "Check started. Follow the steps in the quest log.",
        back: "All steps complete. Ready to finish the check.",
        report: "Complete quest system check.",
        thanks: "Quest system check finished.",
      },
    ],
  }),
  "food-keystone": keeper({
    name: "Food and drinks on Keystone",
    people: [
      "keystone.food-terrace",
      "keystone.kiosk-1",
      "keystone.kiosk-3",
      "keystone.kiosk-5",
      "keystone.kiosk-6",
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
      wildGates(
        "You fly far enough now to hear this, {player}. There is a second way to Acubens. Five old generators, behind the small moon of Bise. No fee, and nobody there writes anything down. I put a cross on your map. The pilot who told me drank with both hands, so hold on to something. And look round when you come out. Others know it too.",
      ),
      during(
        "no-address",
        "People draw that sign on the bar with a wet finger, and wipe it away when I look. One of them paid with a coin that no bank here knows. They say there is somebody behind it. They say a lot after ten, {player}.",
      ),
    ],
    quests: [
      {
        quest: "last-orders",
        news: "You have been here long enough to know the way, {player}. I have a list with five names on it, and tonight I would like to be rid of it.",
        ask: "What is it about that list?",
        offer:
          "Before this bar I had another one, down on the wharf. It closed on a busy night. Five people had ordered, and I never poured. The old sign hangs in my store room, and it still comes on at closing time. Bring them their drinks, all five. Twelve minutes, then the sign goes out again.",
        why: [
          "What do I get for it?",
          "The sign. And what we made out of it, in the slow weeks at the end: a whole suit, boots to helmet, and it lights up. I have never sold it. You cannot sell a thing like that, and neither will you.",
        ],
        accept: "Pour. I will carry.",
        started:
          "They are all in this box, with lids on. Coffee and tea go to the wharf, the water to the checkpoint, the fizz to {person:keystone.power}. The tonic is for the last one. You will see where, when you get there.",
        failed:
          "The sign went out, and somebody is still thirsty. It comes on again tomorrow, and for you it comes on now. Shall I pour once more?",
        back: "It is dark in the store room, and it feels right. All five, {player}? Make room in your pack before you say yes. It is a whole suit.",
        report: "All five. That was the last order.",
        thanks:
          "Then we are closed. Here, helmet and all. Turn the lights on now and then. Somebody down there will know the colour.",
      },
    ],
  }),
  "ships-keystone": keeper({
    name: "Ship dealers on Keystone",
    people: [
      "keystone.engines",
      "keystone.guns-and-shields",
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
    people: ["keystone.weapons", "keystone.armour", "keystone.gunsmith"],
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
    // Three quests fill what one dialogue may hold (16 kB), and the goods come first here anyway.
    dry: [],
    work: "A crate is honest. It weighs what it weighs. It is the people on the form that change.",
    tip: "Walk down {place:keystone.street} when a hauler unloads. Stay behind the yellow line. The crates do not look where they go.",
    goods: "Show me the freight.",
    quests: [
      {
        quest: "short-weight",
        news: "You look like somebody who can read a scale, {player}. Do you have a moment? It is about nine kilos.",
        ask: "What about those nine kilos?",
        offer:
          "One crate, every second week. Forty kilos on the form, thirty-one on the scales. Nobody complains, and that is the strange part. Take the list to {person:keystone.cargo-inspector} and have a look at the scales on the way.",
        why: [
          "Why does nobody complain?",
          "Because nobody ever missed anything. The receiver signs, the sender pays, and I have a list that does not add up. I do not like it when I am the only one who minds.",
        ],
        accept: "I will have a look.",
        started:
          "The scales are in {place:keystone.inspect}. Watch them for a moment before you trust them. Then give the list to the inspector.",
        back: "And? Is it the scales?",
        report: "The scales are right. The form is wrong.",
        thanks:
          "I was afraid of that. {person:keystone.cargo-inspector} asked for you. By name. I would go and see what it is about.",
      },
      {
        quest: "wharf-papers",
        news: "I have a hauler at the wharf that cannot leave, and a form with a hole in it. Can you walk quickly, {player}?",
        ask: "Is there a form to carry?",
        offer:
          "One signature is missing. {person:keystone.cargo-inspector} signs, {person:keystone.berth-steward} gets the form, and the hauler is gone before the next one wants the berth. You have ten minutes.",
        accept: "Give me the form.",
        started:
          "First the inspector, then the wharf. Not the other way round. It has been tried.",
        failed:
          "The hauler left without the form and will be back with a lawyer. I have written a new one. Do you want to try that again?",
        back: "I saw the hauler go. Did they both sign?",
        report: "Signed and delivered.",
        thanks: "Thank you. Here is your pay. I even have a form for that.",
      },
      {
        quest: "no-address",
        news: "I heard you carried a crate today, {player}. Do not look so surprised. I read the lists.",
        ask: "What about the crate without an address?",
        offer:
          "It had a sign on the lid. A circle with a piece missing, scratched in by hand. I have eleven thousand stamps in my book, and not that one. Ask {person:keystone.orion-quartermaster}, and then ask at {person:keystone.zenith-bar|the bar upstairs}. One of them knows it, and the other one hears it.",
        why: [
          "Why not ask the Watch?",
          "I did. They told me that there is no crate. That was quick, for people who need a week to find a lost bag.",
        ],
        accept: "I will ask them.",
        started:
          "Do not write it down. Tell them what it looks like, and watch their faces.",
        back: "Come closer. The inspector is here too. What did they say?",
        report: "Both of them know the sign.",
        scene: "no-address-end",
      },
    ],
  }),
  "noodles-keystone": keeper({
    name: "Noodle bar on Keystone",
    people: ["keystone.noodle-bar"],
    hello:
      "Next. Oh, you are new, {player}. Big bowl or small bowl? There is no small bowl.",
    again:
      "{player}. Sit down or carry something. I have no room for people who stand.",
    work: "Good. The soup has been on since the station opened, and nobody has complained who came back.",
    tip: "Eat here, look at {place:keystone.promw} while you do it, and you have seen the station. The rest is corridors.",
    goods: "What is in the pot?",
    quests: [
      {
        quest: "hot-noodles",
        news: "You. {player}. You have legs. I have a box that gets cold.",
        ask: "Do you have anything to deliver?",
        offer:
          "{person:keystone.crew-checkpoint} has a double shift and no break. The box is packed. Four minutes, then the noodles are glue, and I do not sell glue.",
        accept: "Give me the box.",
        started: "To {place:keystone.fcheck}, and keep it level. Go, go.",
        failed:
          "That took too long. I ate the box myself. There is a new one on the stove. Do you want to run again?",
        back: "I got a thumbs up on the camera. So it was still hot.",
        report: "Delivered, and still warm.",
        thanks: "Here, with the tip. The tip was small. It is a guard's tip.",
      },
    ],
  }),
  "power-keystone": keeper({
    name: "Power shop on Keystone",
    people: ["keystone.power"],
    hello: "Hello, {player}! Mind the cable. It is off. I think it is off.",
    again: "{player}, still in one piece! What can I do for you?",
    work: "Lovely. Everybody needs power, and nobody wants to know where it comes from.",
    tip: "Go down to {place:keystone.refinery} and put a hand on the wall. You feel the whole station hum. I find that very calming.",
    goods: "Show me the parts.",
    news: [
      during(
        "last-orders",
        "Citrus fizz! I did the wiring of that sign, you know. It was only meant to hold for a week. If it still comes on by itself, please do not touch the blue cable.",
      ),
    ],
    quests: [
      {
        quest: "leaking-pipe",
        news: "{player}, good! Are you afraid of a bit of steam? I have two pipes that lose pressure, and only one of me.",
        ask: "Which pipes need a hand?",
        offer:
          "One in {place:keystone.refinery}, one at {place:keystone.belts}. A {item:patch-kit} on each, and then stay with it until it holds. Twenty seconds or so. If you walk off too early, it starts again and laughs at you.",
        why: [
          "Where do I get patch kits?",
          "{person:keystone.eva} has them, and {person:keystone.hull-and-paint} too. Or let a machine downstairs make some, that is cheaper. The pay covers them, either way.",
        ],
        accept: "I will close them.",
        started:
          "Two kits, two pipes. The way down is the lift in {place:keystone.atrium}. Do not lean on anything that glows.",
        back: "The needle stands still! It has not done that for a week.",
        report: "Both of them hold.",
        thanks:
          "Beautiful. Here is your money, and the kits are in it. Until the next one. There is always a next one.",
      },
    ],
  }),
  "shiphall-keystone": keeper({
    name: "Ship broker on Keystone",
    people: ["keystone.ship-hall"],
    hello:
      "Hands off the paint, {player}. You can look at a ship without touching it. I do it all day.",
    again: "{player}. Are you buying, or are you keeping the floor warm?",
    work: "Everybody wants a new ship, and everybody wants to give me the old one for it. I have seen the old ones.",
    tip: "{place:keystone.refitgal}. Watch them take a ship apart. After that you ask better questions, and I have to answer fewer.",
    goods: "What do you have for sale?",
    quests: [
      {
        quest: "wreck-parts",
        news: "You go out there, {player}? Then you can do something useful for once.",
        ask: "What do you want from out there?",
        offer:
          "Wrecks. People try to sell me ships with parts from wrecks and swear that they are new. Take four things out of one, or out of several, and tell me what still works. Keep the things. I only want to know who is lying to me.",
        accept: "Four things. Fine.",
        started:
          "Be quick about it. Whatever drifts does not belong to anybody for long.",
        failed:
          "They told me the medic had you. The wreck will still be there. Probably. Do you want to go again?",
        back: "You smell like an old hull. Good. So, what still works out there?",
        report: "More than you would think.",
        thanks:
          "That is what I thought, and what they told me I was making up. Here. Now I can be rude to somebody with a reason.",
      },
    ],
  }),
  "range-keystone": keeper({
    name: "Range clerk on Keystone",
    people: ["keystone.kiosk-9"],
    hello:
      "Range and arena. Sign nothing, touch nothing, and shoot only on the other side of that door, {player}.",
    again: "{player}. Ammunition, or an opinion? I have both.",
    work: "Steady. People miss a lot. It is good for the ammunition.",
    tip: "{place:keystone.range} first, then {place:keystone.arena}. Most people do it the other way round. Then they come and buy armour.",
    goods: "Let me see your stock.",
    quests: [
      {
        quest: "range-wager",
        news: "Do you bet, {player}? No? Good. Then nobody will suspect you.",
        ask: "What is this about a bet?",
        offer:
          "I said that anybody can shoot down five drones in ten minutes. Anybody. The medic laughed. Go and be anybody.",
        why: [
          "What if I lose?",
          "Then I pay the medic, you pay nothing, and we do it again. I have been here for six years. I have time.",
        ],
        accept: "Five drones. Start the clock.",
        started:
          "It is running. The arena is through there. The drones shoot back, but not very well.",
        failed:
          "I had to pay. The medic was very polite about it, and that was the worst part. Once more?",
        back: "Five. I counted. The medic counted too.",
        report: "Collect your bet.",
        thanks:
          "Half of it is yours. I am not going to tell you the half of what.",
      },
    ],
  }),
  "arrivals-kiosk-keystone": keeper({
    name: "Kiosk in the arrivals hall",
    people: ["keystone.kiosk-4"],
    hello:
      "Welcome, {player}. Take your time. Everybody who comes out of that door is in a hurry, and none of them know where to.",
    again: "{player}, how nice. Did you find what you were looking for?",
    work: "Slow and friendly. I would not have it any other way.",
    tip: "Sit down in {place:keystone.lounge} and look at the ships for a while. It is free, and nobody will ask you to leave.",
    quests: [
      {
        quest: "three-bottles",
        news: "May I ask you something, {player}? Quietly. You can say no, and I will still like you.",
        ask: "What was it you wanted, quietly?",
        offer:
          "Three bottles of {item:contraband-bilgefire}. It is my brother's birthday, and he worked on the engine decks for thirty years. The Watch does not allow it here. If they find it on you, they keep it, and you pay. I would be sorry, but I could not help you.",
        why: [
          "Where would I even find that?",
          "I would not know. But the machine in {place:keystone.mess} has more buttons than it has drinks. And not every way from there to me leads through a scanner.",
        ],
        accept: "Three bottles. I was never here.",
        started:
          "Thank you. Look for the way that the freight takes. Crates do not have to empty their pockets.",
        failed:
          "I heard. I am so sorry. Was the fine very high? You do not have to try that again. But he is still only sixty once.",
        back: "You walk like somebody who carries something heavy and does not want to.",
        report: "Three bottles. Happy birthday.",
        thanks:
          "He will be so pleased. This is for you. And I sold you a hat, if anybody asks.",
      },
    ],
  }),
  // Guards and dock staff. They sell nothing, and they are at work.
  "gate-keystone": keeper({
    name: "Gate guard in arrivals",
    people: ["keystone.arrivals-gate"],
    goods: false,
    hello:
      "Good morning! Or evening. Bags on the belt, {player}, and a smile, if you have one with you.",
    again:
      "{player}! Back through my gate. Anything in your pockets that I should know about?",
    dry: [
      "{player}! Already? I am flattered.",
      "And again! Either you are lost, or I am very good company.",
      "I am out of jokes, {player}. The crab was the good one.",
    ],
    work: "Yesterday I found a live crab. In a boot. Best shift this month.",
    tip: "Do {place:keystone.atrium} first, everybody does. Then go up to {place:keystone.view}. I spend my breaks there.",
    wanted: GUARD_WANTED,
    alarm: GUARD_ALARM,
  }),
  "baggage-keystone": keeper({
    name: "Baggage guard in arrivals",
    people: ["keystone.arrivals-baggage"],
    goods: false,
    hello:
      "Baggage. If it beeps, it is yours, and we talk. If it does not beep, we do not have to talk, {player}.",
    again:
      "{player}. Anything to declare? No? Good. I had my form ready, but good.",
    dry: [
      "Still nothing to declare? Still good.",
      "I have a form for people who come back too often. It is a long form.",
      "{player}. Again. I have written it down. I write everything down.",
    ],
    work: "Bag. Bag. Bag. Crab. Bag.",
    tip: "The way out is behind you. That is the part that most people ask for.",
    wanted: GUARD_WANTED,
    alarm: GUARD_ALARM,
    quests: [
      {
        quest: "gun-platform",
        news: "You have a ship with guns on it, {player}. I saw it on the list. The Watch has work for that. I am supposed to say it with more enthusiasm.",
        ask: "What does the Watch pay for?",
        offer:
          "Gun platforms. Somebody left them out there, switched on, and they shoot at haulers. The Watch has two ships and a long list. Turn one of them off. The loud way is fine. Five hundred.",
        why: [
          "Who left them there?",
          "Everybody says somebody else. They have run for years, and somebody must be refilling them. That is above my pay. Most things are.",
        ],
        accept: "I will turn one off.",
        started:
          "Go with somebody, if you know somebody. They have four guns and thick plates, and they do not get bored. I envy that. Do not park in front of one.",
        failed:
          "The rescue boat billed us for you. I have put it with the others. The platform is still there, if you want to go again.",
        back: "One light less on the map. I noticed. I notice things, there is nothing else to do.",
        report: "It is off.",
        thanks:
          "Five hundred, as promised. Sign here. And here. No, that is mine.",
      },
    ],
  }),
  "checkpoint-keystone": keeper({
    name: "Checkpoint guard",
    people: ["keystone.crew-checkpoint"],
    goods: false,
    hello:
      "Crew checkpoint. You are not crew. That is fine, {player}, as long as we both know it.",
    again: "{player}. Still not crew.",
    dry: [
      "Nothing has changed, {player}.",
      "I checked the list again. No.",
      "The answer is the wall, {player}. Talk to the wall. I do.",
    ],
    work: "Nothing has happened here for four years. I take that personally, as a compliment.",
    tip: "I see this door. It is a good door. They tell me that there is also {place:keystone.atrium}.",
    wanted: GUARD_WANTED,
    alarm: GUARD_ALARM,
    news: [
      during(
        "last-orders",
        "Water. Yes. I was on duty, so I had water. Everybody laughed. I would like it noted that I was the only one who could walk home in a straight line.",
      ),
      during(
        "hot-noodles",
        "Is that from {person:keystone.noodle-bar}? Set it down here, slowly. I have been looking at this wall since noon, and it has started to look like soup.",
      ),
      {
        key: "counter-code",
        text: "You need the counter terminal? All right, here’s the code. Keep it off the public channel.",
        when: {
          all: [
            { is: "standing", faction: "security", atLeast: 100 },
            { is: "can-learn", fact: "keystone-terminals.counter" },
          ],
        },
        learns: "keystone-terminals.counter",
      },
      {
        key: "pirates-ice",
        text: "You fly, {player}? Then one thing. The pirates in the ice sit in the middle of the field. Not at the edge. I have it from the patrol. The patrol has it from being shot at.",
        when: {
          all: [
            { is: "knows", fact: "keystone-ice.seen" },
            { is: "can-learn", fact: "keystone-ice.middle" },
          ],
        },
        minutes: 60,
        learns: "keystone-ice.middle",
      },
    ],
  }),
  "inspector-keystone": keeper({
    name: "Cargo inspector of Keystone",
    people: ["keystone.cargo-inspector"],
    music: "28-conversation-v01",
    goods: false,
    hello:
      "Inspection. If it has a seal, do not touch the seal. If it has no seal, do not touch it at all.",
    again: "Yes, {player}? I have four minutes and nine crates.",
    dry: [
      "Three minutes now, {player}. Still nine crates.",
      "Two minutes. You are the reason.",
      "I have stamped you as seen, {player}. That is all I can do for you.",
    ],
    work: "On time. Two crates late, one crate early. The early one worries me more.",
    tip: "{place:keystone.street}, from the side. You see in ten minutes what this station eats in a day.",
    news: [
      during(
        "wharf-papers",
        "The form from the exchange. Here, here, and there. Now it is right. {person:keystone.berth-steward} gets it, and not later.",
      ),
      during(
        "short-weight",
        "Show me that list. Forty, thirty-one. Forty, thirty-one. The same crate, and always my stamp on it. I did not stamp this. Tell the exchange that the scales are right.",
      ),
      {
        key: "loader-named",
        text: "The loader works where I can see him now. He does not say good morning any more, and the crates weigh what they should. I had hoped to feel better about it.",
        when: { all: [heard("named-loader"), state("no-address", "done")] },
      },
      {
        key: "loader-kept",
        text: "The loader brought me a coffee this morning. He has never done that in six years. Did you tell him something that you did not tell me, {player}?",
        when: { all: [heard("kept-loader"), state("no-address", "done")] },
      },
    ],
    quests: [
      {
        quest: "night-shift",
        news: "You brought the list. Good. Close the door. There is no door, so come closer.",
        ask: "You asked for me?",
        offer:
          "My scales are right, so somebody opens that crate between here and the ship. If I stand on {place:keystone.street}, everybody works very hard. Nobody knows you yet. Wait there, see what moves, and walk after it.",
        why: [
          "Why not look at the cameras?",
          "I did. For nine minutes, every second week, they show an empty street. A very clean picture. I have never seen that street empty.",
        ],
        accept: "I will keep my eyes open.",
        started: "Take your time there. Look bored. Then follow the crate.",
        back: "You saw something. Say it quietly.",
        report: "It was the loader. He is paid to look away.",
        note: "named-loader",
        thanks:
          "He sits six metres from me. Six metres. All right. I say nothing yet. Go to him, {player}, and let him think that you keep his secret. I want to know who pays.",
        other: {
          report: "A crate moved. I did not see by whom.",
          key: "kept-loader",
          thanks:
            "Hm. You are a bad liar, and I will not ask why. Whoever it was, stay close to them. I want to know who pays, not who carries.",
        },
      },
    ],
  }),
  "loader-keystone": keeper({
    name: "Loader in the inspection hall",
    people: ["keystone.cargo-loader"],
    goods: false,
    hello: "Mind the forks. No, the other forks.",
    again: "{player}. You are standing on tomorrow's freight.",
    dry: [
      "Now you are standing on today's.",
      "Mind the forks. I said that already.",
      "I could load you, {player}. You would be in the next system by night.",
    ],
    work: "Heavy.",
    tip: "The bench over there. Sit on it. Then you are not in the way.",
    news: [
      during(
        "night-shift",
        "You have been looking at that crate for a while, {player}. So. It comes, I put it into the lift, and there is money in my locker. I never opened it. I have a daughter at the flight school, and you have seen what they pay here. What are you going to do now?",
      ),
    ],
    quests: [
      {
        quest: "second-slot",
        news: "You did not come back with the Watch. Then maybe you can carry something, {player}.",
        ask: "What do you need carried?",
        offer:
          "This one. It goes into the second slot of the hauler on the wharf, and {person:keystone.wharf-loader} knows which hauler. Six minutes, then it closes. My back is finished, and my nerves are too.",
        why: [
          "Who pays you?",
          "Nobody, as far as I can see. The money is there in the morning. I waited for them one night. In the morning the money was there, and I had been awake all night.",
        ],
        accept: "Give it to me.",
        started:
          "Do not shake it. I do not know what happens then, and I would like to keep it that way.",
        failed:
          "It is back. It stood here again this morning, the same crate, as if nobody had touched it. Please take it away from me.",
        back: "Is it gone?",
        report: "It is gone. There was a sign on the lid.",
        thanks:
          "I know. A circle with a piece missing. I never asked. Tell the exchange if you have to, they read everything anyway. Here, take the money. I do not want this one.",
      },
      {
        quest: "ore-for-the-belts",
        ask: "Does anybody here need ore?",
        offer:
          "The belts do. They run empty, and an empty belt squeaks, and I sit next to it. Ten pieces of {item:iron-ore}. Drop them here.",
        why: [
          "Where do I find ore?",
          "In the asteroid field south-east of the station, one or two kilometres out. It is on the map. You need a mining laser to cut the rock and a tractor beam to catch the pieces, or patience, and you fly up to each one. {person:keystone.guns-and-shields} sells small ones. {person:keystone.ship-hall} sells bigger ones and has them built in.",
        ],
        accept: "Ten pieces. All right.",
        started:
          "South-east, the asteroid field. Take an empty crate on your ship, the ore has to go somewhere. And ask {person:keystone.power} about a radiator. A laser gets hot, and then the whole ship gets hot, and then I get no ore.",
        back: "I hear a full pocket.",
        report: "Ten pieces of ore.",
        thanks: "Good. Listen. No squeaking. Here is your money.",
      },
    ],
  }),
  "steward-keystone": keeper({
    name: "Berth steward on the wharf",
    people: ["keystone.berth-steward"],
    goods: false,
    hello:
      "Welcome to the wharf, {player}. If you have a berth, I look after it. If you need one, I find you one.",
    again: "Hello, {player}. Your ship is fine. I looked.",
    dry: [
      "Still fine, {player}. I looked again.",
      "It has not moved. I would have heard it.",
      "Go and sit in it for a while, {player}. I think one of you is lonely.",
    ],
    work: "Full, thank you. I know every ship by the sound of its pumps. Some of them should see somebody about it.",
    tip: "Come here when a hauler leaves. It is very slow, and then suddenly there is a lot of sky.",
    news: [
      during(
        "last-orders",
        "Green tea, in one of the old cups. I sat by the window and watched the ships, and then the lights went out. I went home without it. Thank you, {player}. Really.",
      ),
      during(
        "wharf-papers",
        "Is that the form for the hauler? With the inspector's name on it, and I can let them go. They have been running their engines for an hour, the poor things.",
      ),
      during(
        "paid-for-three",
        "Tumbe? Oh dear. Let me look. It was loaded, {player}, and then the pilot saw that gate and turned round. The crate has stood here on the wharf for nine days, and nobody told them. Say that it goes out with the next hauler, and that I am sorry.",
      ),
    ],
    quests: [
      {
        quest: "kits-for-the-berths",
        news: "Do you know the machines downstairs, {player}? I need something from them, and I do not like to leave the wharf.",
        ask: "What do you need from the machines?",
        offer:
          "Four {item:patch-kit}s, one for each empty hook. Please have them made here, in the factory. The bought ones sit in a box for years, and then the seal is dry when somebody needs it.",
        why: [
          "How do I have something made?",
          "Take {item:alloy-sheet} and a {item:pressure-seal} to a machine in {place:keystone.factory} that makes kits. One of each gives two kits. Two batches, and we are done.",
        ],
        accept: "I will have them made.",
        started:
          "Two batches, four kits. Then every berth has one again, and I sleep better.",
        back: "They are still warm. That is how I like them.",
        report: "Four kits, made here.",
        thanks:
          "Thank you, {player}. I hope nobody ever needs them. That is the best thing you can say about a patch kit.",
      },
    ],
  }),
  "wharfloader-keystone": keeper({
    name: "Loader on the wharf",
    people: ["keystone.wharf-loader"],
    goods: false,
    hello: "Wharf. You walk on the yellow, I drive on the grey. Remember that.",
    again: "{player}. Yellow line.",
    dry: [
      "Yellow. Line.",
      "Still yellow.",
      "I will paint it round you, {player}.",
    ],
    work: "Ship in, ship out. Ask me again when one of them says thank you.",
    tip: "Not standing there.",
    news: [
      during(
        "last-orders",
        "Coffee? From the old place? I ordered that before they gave me this forklift. Set it on the grey. No, I will take it. Still black. Good.",
      ),
      during(
        "second-slot",
        "From upstairs? Second slot. Give it here. You did not see me, I did not see you, and that hauler was never late in its life. Tell them that it has no address again.",
      ),
    ],
  }),
  "quartermaster-keystone": quartermaster(),
  ...Object.fromEntries(
    STAFF_TALKS.map(({ id, person, ...talk }) => [
      id,
      keeper({ ...talk, people: [person], goods: false }),
    ]),
  ),
};
