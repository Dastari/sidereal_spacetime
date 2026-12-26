import { describe, expect, test } from "vitest";
import {
  behaviourIssues,
  explain,
  explanationLines,
  fillNames,
  holds,
  openQuestState,
  parseText,
  questIssues,
  questMusicOf,
  questStep,
  RULE_LIMITS,
  stepBehaviour,
  type Behaviour,
  type Condition,
  type Facts,
  type StepQuest,
} from "./index";

const facts = (over: Partial<Facts> = {}): Facts => ({
  weaponRaised: () => false,
  room: () => "arrivals",
  station: () => undefined,
  atHelm: () => false,
  berth: () => undefined,
  wanted: () => false,
  itemCount: () => 0,
  money: () => 0,
  level: () => 1,
  earned: () => 0,
  atWar: () => false,
  note: () => undefined,
  quest: () => "locked",
  ...over,
});
const knows = (kind: string, id: string) =>
  ["item:pistol", "currency:credits", "room:arrivals"].includes(
    `${kind}:${id}`,
  );

describe("text with links", () => {
  test("splits into words, names and links", () => {
    expect(
      parseText(
        "Bring {item:pistol|the gun} for {money:credits:600}, {player}.",
      ),
    ).toEqual([
      { type: "text", text: "Bring " },
      { type: "link", kind: "item", id: "pistol", label: "the gun" },
      { type: "text", text: " for " },
      { type: "link", kind: "money", id: "credits", amount: 600 },
      { type: "text", text: ", " },
      { type: "name", name: "player" },
      { type: "text", text: "." },
    ]);
  });
  test.each([
    ["{item:pistol", /not closed/],
    ["a } b", /without its/],
    ["{url:https://x}", /Unknown link/],
    ["{item:../x y}", /no valid id/],
    ["{money:credits}", /needs an amount/],
    ["{money:credits:-5}", /needs an amount/],
    ["{item:pistol|}", /not a plain text/],
  ])("refuses %s", (source, message) =>
    expect(() => parseText(source)).toThrow(message),
  );
  test("a player's name can bring no link into it", () => {
    const text = fillNames("Hello {player}", {
      player: "{item:pistol}",
      speaker: "x",
    });
    expect(parseText(text)).toEqual([
      { type: "text", text: "Hello item:pistol" },
    ]);
  });
});

describe("conditions", () => {
  test.each<[Condition, Partial<Facts>, boolean]>([
    [{ is: "weapon-raised" }, { weaponRaised: () => true }, true],
    [{ is: "in-room", rooms: ["arrivals"] }, {}, true],
    [{ is: "in-room", rooms: ["arena"] }, { room: () => undefined }, false],
    [{ is: "on-station", station: "hub" }, { station: () => "hub" }, true],
    [{ is: "on-station", station: "hub" }, {}, false],
    [{ is: "at-helm" }, { atHelm: () => true }, true],
    [
      { is: "berth", station: "hub", state: "asked" },
      { berth: () => "held" },
      true,
    ],
    [
      { is: "berth", station: "hub", state: "held" },
      { berth: () => "asked" },
      false,
    ],
    [{ is: "has-item", item: "pistol" }, { itemCount: () => 1 }, true],
    [
      { is: "has-item", item: "pistol", count: 2 },
      { itemCount: () => 1 },
      false,
    ],
    [
      { is: "has-money", currency: "credits", atLeast: 5 },
      { money: () => 5 },
      true,
    ],
    [{ is: "level", atLeast: 3 }, { level: () => 2 }, false],
    [
      { is: "standing", faction: "federation", atLeast: 10 },
      { earned: () => 10 },
      true,
    ],
    [{ is: "at-war", faction: "riftjack" }, { atWar: () => true }, true],
    [{ is: "tester" }, {}, false],
    [{ is: "tester" }, { tester: () => true }, true],
    [{ is: "developer" }, { tester: () => true }, false],
    [{ is: "developer" }, { developer: () => true }, true],
    [{ is: "remembers", key: "told" }, {}, false],
    [
      { is: "remembers", key: "told", withinMinutes: 5 },
      { note: () => ({ value: 1, ageMs: 301_000 }) },
      false,
    ],
    [{ all: [{ is: "wanted" }, { not: { is: "wanted" } }] }, {}, false],
    [{ any: [{ is: "wanted" }, { not: { is: "wanted" } }] }, {}, true],
  ])("%j", (condition, over, ok) => {
    expect(holds(condition, facts(over))).toBe(ok);
    // The words always agree with the answer.
    expect(explain(condition, facts(over)).ok).toBe(ok);
  });
  test("says why in plain words", () => {
    expect(
      explanationLines(
        explain(
          {
            all: [
              { is: "level", atLeast: 3 },
              { not: { is: "has-item", item: "pistol" } },
            ],
          },
          facts({ level: () => 2 }),
        ),
      ),
    ).toEqual([
      "no: 1 of 2 hold, needs all",
      "  no: Level is 2, needs 3",
      "  yes: Must not hold",
      "    no: Carries 0 of pistol, needs 1",
    ]);
  });
});

const guard: Behaviour = {
  name: "Guard",
  by: "station-watch",
  start: "calm",
  states: {
    calm: {
      rules: [
        {
          on: "weapon-seen",
          do: [{ do: "say", text: "Put it away", tone: "warning", seconds: 8 }],
          go: "told",
        },
      ],
    },
    told: { rules: [{ on: "weapon-seen", afterMs: 8_000, go: "calm" }] },
  },
};
test("a state moves by one rule at a time, by signal and by time", () => {
  const seen = new Set(["weapon-seen"] as const);
  expect(
    stepBehaviour(guard, undefined, new Set(), facts(), 0),
  ).toBeUndefined();
  expect(stepBehaviour(guard, undefined, seen, facts(), 0)?.state).toBe("told");
  const at = { state: "told", sinceMs: 1_000 };
  expect(stepBehaviour(guard, at, seen, facts(), 8_900)).toBeUndefined();
  expect(stepBehaviour(guard, at, seen, facts(), 9_000)?.state).toBe("calm");
});

describe("what an author may publish", () => {
  const issues = (over: object) =>
    behaviourIssues({ ...guard, ...over }, knows);
  const rule = (r: object) =>
    issues({ states: { ...guard.states, calm: { rules: [r] } } });
  test("a sound one", () => expect(behaviourIssues(guard, knows)).toEqual([]));
  test("the place in the editor is fine, anything else there is not", () => {
    const at = (editor: unknown) =>
      issues({ states: { ...guard.states, told: { rules: [], editor } } });
    expect(at({ x: 10, y: -4.5, note: "after the shout" })).toEqual([]);
    expect(at({ x: 10, run: 1 }).map((i) => i.path)).toEqual([
      "states.told.editor.run",
      "states.told.editor.y",
    ]);
  });
  test.each<[object, string, RegExp]>([
    [{ go: "told" }, "", /signal or a time/],
    [{ on: "weapon-seen" }, ".go", /repeats in every look/],
    [{ on: "weapon-seen", go: "nowhere" }, ".go", /Not one of the states/],
    [{ on: "eval", go: "told" }, ".on", /Unknown signal/],
    [{ afterMs: 5, go: "told" }, ".afterMs", /whole number/],
    [{ afterMs: 500, go: "told", x: 1 }, ".x", /Unknown field/],
    [
      { afterMs: 500, go: "told", do: [{ do: "print-money" }] },
      ".do.0.do",
      /Unknown action/,
    ],
    [
      {
        afterMs: 500,
        go: "told",
        do: [{ do: "say", tone: "calm", text: "{item:nothing}" }],
      },
      ".do.0.text",
      /Unknown item nothing/,
    ],
    [
      { afterMs: 500, go: "told", when: { is: "in-room", rooms: ["moon"] } },
      ".when.rooms",
      /rooms of a station/,
    ],
    [
      { afterMs: 500, go: "told", when: { is: "level", atLeast: 1.5 } },
      ".when.atLeast",
      /whole number/,
    ],
    [
      { afterMs: 500, go: "told", when: { all: [] } },
      ".when.all",
      /one condition/,
    ],
  ])("not %j", (r, path, message) => {
    const [first] = rule(r);
    expect(first!.path).toBe(`states.calm.rules.0${path}`);
    expect(first!.message).toMatch(message);
  });
  test("nothing without an end", () => {
    const deep = (n: number): object =>
      n ? { not: deep(n - 1) } : { is: "wanted" };
    expect(rule({ afterMs: 500, go: "told", when: deep(9) })[0]!.message).toBe(
      `At most ${RULE_LIMITS.conditionDepth} levels`,
    );
    const many = (n: number, one: unknown) =>
      Array.from({ length: n }, () => one);
    expect(
      rule({
        afterMs: 500,
        go: "told",
        when: { any: many(60, { is: "wanted" }) },
      }),
    ).toHaveLength(1);
    expect(
      rule({ afterMs: 500, go: "told", do: many(9, { do: "watch-warn" }) })[0]!
        .message,
    ).toMatch(/up to 8/);
    expect(
      issues({
        states: Object.fromEntries(
          Array.from({ length: 17 }, (_, i) => [`s${i}`, { rules: [] }]),
        ),
        start: "s0",
      })[0]!.message,
    ).toBe("1 to 16 states");
    // However broken, the list of what is wrong stays short.
    expect(
      behaviourIssues(
        Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`x${i}`, 1])),
        knows,
      ).length,
    ).toBeLessThanOrEqual(50);
  });
  test.each([null, 3, "x", [], { states: null }, { states: { a: null } }])(
    "and no surprise breaks the check: %j",
    (v) => expect(behaviourIssues(v, knows).length).toBeGreaterThan(0),
  );
});

describe("quest steps, conditions and music", () => {
  const questKnows = (kind: string, id: string) =>
    [
      "person:hub.giver",
      "place:hub.atrium",
      "item:pistol",
      "currency:credits",
    ].includes(`${kind}:${id}`);
  const sample: StepQuest = {
    name: "Sample",
    summary: "Walk in safely.",
    giver: "hub.giver",
    level: 1,
    music: "04-deep-space-v01",
    steps: [
      {
        id: "go",
        kind: "visit",
        place: "hub.atrium",
        when: { not: { is: "weapon-raised" } },
        music: "27-story-v01",
        text: "Walk to Atrium without a drawn weapon",
      },
      {
        id: "hand-in",
        kind: "bring",
        item: "pistol",
        count: 1,
        when: { not: { is: "wanted" } },
        text: "Bring the pistol while not wanted",
      },
    ],
    reward: { credits: 25 },
  };
  test("step conditions gate step advancement and bring readiness", () => {
    expect(questIssues(sample, questKnows)).toEqual([]);
    expect(
      questStep(
        sample,
        { step: 0, have: 0 },
        { kind: "visit", place: "hub.atrium" },
        facts({ weaponRaised: () => true }),
      ),
    ).toBeUndefined();
    expect(
      questStep(
        sample,
        { step: 0, have: 0 },
        { kind: "visit", place: "hub.atrium" },
        facts({ weaponRaised: () => false }),
      ),
    ).toEqual({ step: 1, have: 0 });
    expect(
      openQuestState(
        sample,
        { step: 1 },
        () => 1,
        facts({ wanted: () => true }),
      ),
    ).toBe("active");
    expect(
      openQuestState(
        sample,
        { step: 1 },
        () => 1,
        facts({ wanted: () => false }),
      ),
    ).toBe("ready");
  });
  test("step music overrides quest music and invalid track ids are refused", () => {
    expect(questMusicOf(sample, 0)).toBe("27-story-v01");
    expect(questMusicOf(sample, 1)).toBe("04-deep-space-v01");
    expect(
      questIssues({ ...sample, music: "Bad Track!" }, questKnows),
    ).toMatchObject([{ path: "music" }]);
    expect(
      questIssues(
        {
          ...sample,
          steps: [{ ...sample.steps[0]!, music: "../escape" }],
        },
        questKnows,
      ),
    ).toMatchObject([{ path: "steps.0.music" }]);
  });
  test("a quest without a report hands nothing over and pays experience only", () => {
    const last = { ...sample, ends: "last-step", steps: [sample.steps[0]!] };
    expect(questIssues(last, questKnows)).toMatchObject([
      { path: "reward.credits" },
    ]);
    const quiet = { ...last, reward: { experience: 40 } };
    expect(questIssues(quiet, questKnows)).toEqual([]);
    expect(
      questIssues({ ...quiet, steps: sample.steps }, questKnows),
    ).toMatchObject([{ path: "steps.1.kind" }]);
    // Given to everybody at the start, so nothing may stand in the way.
    expect(
      questIssues({ ...quiet, begins: "new-character", level: 2 }, questKnows),
    ).toMatchObject([{ path: "begins" }]);
  });
});
