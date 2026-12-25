/**
 * Gives a quest to somebody (#879): the pages and answers with which a person offers it, waits for it
 * and pays for it, added to what they say already. The words are a first draft that works as it is, so
 * the author only has to change the words.
 */
import {
  firstWords,
  isJobQuest,
  RULE_LIMITS,
  type Condition,
  type Dialogue,
  type DialogueChoice,
  type DialogueNode,
  type Quest,
} from "@sidereal/scripting/rules";

/** Pages for a raised weapon, the law or an alarm are no place to ask for work. */
const isGuard = (when: Condition | undefined): boolean =>
  !!when &&
  ("all" in when
    ? when.all.some(isGuard)
    : "is" in when && ["weapon-raised", "wanted", "alarm"].includes(when.is));

/** Where somebody stands when a talk begins: the last opening, and every other one that has a question
 * in common with it. In the order of the openings, so the greeting for a stranger comes last. */
function menus({ entries, nodes }: Dialogue): string[] {
  const home = entries.at(-1)?.go ?? "",
    asks = (id: string) =>
      (nodes[id]?.choices ?? []).flatMap((c) =>
        c.kind === "ask" || c.kind === "quest" ? [c.id] : [],
      ),
    shared = new Set(asks(home));
  return [
    ...new Set(
      entries.flatMap(({ go, when }) =>
        go === home || (!isGuard(when) && asks(go).some((id) => shared.has(id)))
          ? [go]
          : [],
      ),
    ),
  ];
}

const ASK = "Do you have something for me to do?";

/** The same talk with this quest in it and the id of the new offer, or nothing without room for it. */
export function offerQuest(
  talk: Dialogue,
  id: string,
  quest: Quest,
): { talk: Dialogue; page: string } | undefined {
  // Names of pages and answers are short and begin with a letter; those of quests need not.
  const short = id.replace(/^[^a-z]+|[^a-z0-9-]+/g, "").slice(0, 28) || "quest";
  let base = short;
  for (let n = 2; Object.hasOwn(talk.nodes, `${base}-offer`); n++)
    base = `${short}-${n}`;
  const at = menus(talk),
    back = at.at(-2) ?? at.at(-1),
    page = (name: string) => `${base}-${name}`,
    state = (state: "free" | "failed" | "ready"): Condition => ({
      is: "quest",
      quest: id,
      state,
    }),
    // One that can go wrong can be tried again.
    fails = !isJobQuest(quest) && !!(quest.minutes || quest.fails?.length),
    asks: DialogueChoice[] = [
      {
        id: page("ask"),
        kind: "quest",
        // With two quests of one person nobody could tell the questions apart.
        text: at.some((go) =>
          talk.nodes[go]?.choices.some((c) => c.text === ASK),
        )
          ? `Tell me about “${quest.name}”.`
          : ASK,
        when: fails ? { any: [state("free"), state("failed")] } : state("free"),
        go: page("offer"),
      },
      {
        id: page("report"),
        kind: "quest",
        text: "It is done.",
        hint: "reward",
        when: state("ready"),
        go: page("back"),
      },
    ],
    title = (what: string) => firstWords(`${what}: ${quest.name}`, 38),
    leave = (text: string): DialogueChoice => ({
      id: "bye",
      kind: "leave",
      text,
      go: "end",
    }),
    // Whoever comes back with it hears of it first, so a nearly full page needs only the question.
    opens = talk.entries.length < RULE_LIMITS.entries,
    room = (go: string) =>
      RULE_LIMITS.choices - (talk.nodes[go]?.choices.length ?? 0),
    fits = (go: string) =>
      !!talk.nodes[go] && room(go) >= (opens ? 1 : asks.length),
    // From a full page it is asked one question further on.
    open = at.flatMap((go) =>
      fits(go)
        ? [go]
        : (talk.nodes[go]?.choices
            .filter((c) => c.kind === "ask" && fits(c.go))
            .slice(0, 1)
            .map((c) => c.go) ?? []),
    );
  if (
    !back ||
    !open.length ||
    Object.keys(talk.nodes).length + 4 > RULE_LIMITS.nodes
  )
    return undefined;
  const pages: Record<string, DialogueNode> = {
    [page("offer")]: {
      title: title("Offer"),
      cue: "offer",
      // The window shows the summary under these words.
      text: "There is something you could do for me, {player}.",
      quest: id,
      choices: [
        {
          id: "accept",
          kind: "quest",
          text: "I will do it.",
          do: [{ do: "start-quest", quest: id }],
          go: page("started"),
        },
        { id: "later", kind: "say", text: "Not now.", go: back },
      ],
    },
    [page("started")]: {
      title: title("Taken"),
      cue: "started",
      mood: "friendly",
      text: "Good. Come back when it is done.",
      choices: [leave("On my way.")],
    },
    [page("back")]: {
      title: title("Back"),
      cue: "back",
      mood: "friendly",
      text: "You are back, {player}. Is it done?",
      choices: [
        {
          id: "report",
          kind: "quest",
          text: "It is done.",
          hint: "reward",
          do: [{ do: "finish-quest", quest: id }],
          go: page("thanks"),
        },
        { id: "later", kind: "say", text: "In a moment.", go: back },
      ],
    },
    [page("thanks")]: {
      title: title("Thanks"),
      cue: "thanks",
      mood: "friendly",
      text: "Thank you, {player}. This is for you.",
      choices: [leave("Any time.")],
    },
  };
  const first = talk.entries.findIndex(({ when }) => !isGuard(when));
  const next = {
    ...talk,
    entries: opens
      ? [
          ...talk.entries.slice(0, first),
          { when: state("ready"), go: page("back") },
          ...talk.entries.slice(first),
        ]
      : talk.entries,
    nodes: {
      ...Object.fromEntries(
        Object.entries(talk.nodes).map(([key, node]) => [
          key,
          open.includes(key)
            ? {
                ...node,
                // The goodbye stays the last answer.
                choices: [
                  ...node.choices.filter((c) => c.kind !== "leave"),
                  ...asks.slice(0, room(key)),
                  ...node.choices.filter((c) => c.kind === "leave"),
                ],
              }
            : node,
        ]),
      ),
      ...pages,
    },
  };
  return { talk: next, page: page("offer") };
}
