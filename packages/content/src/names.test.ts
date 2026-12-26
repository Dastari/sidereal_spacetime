import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import registry from "./names.json";
import { itemNames, namesInGame } from "./names-in-game";
import { KEYSTONE_PLAN } from "./station-plan";
import { DIALOGUES } from "./stories/dialogues";
import { QUESTS } from "./stories/quests";
import { REACTIONS } from "./stories/reactions";

/**
 * Names come from sources, not from an AI's memory (#899). How to draw one: wiki `Design/Names`.
 *
 * `names.json`: `names` have a source; `shelf` are approved names that wait for something new:
 * take the first free one of its row and move it to `names`; `before` were in the game on 2026-12-24 and were checked;
 * `working` are plain words that only say what a thing is, until the owner has seen it and it gets a name;
 * `warning` are the words that AI models give again and again (sessions out of 60);
 * `plain` are words of that list that the game uses as ordinary words.
 */
const HOW =
  "Take the first free name of its row on `shelf` in packages/content/src/names.json (wiki Design/Names). " +
  "Nothing fits: draw one from a real source, use a plain working name, and ask the owner.";
const game = namesInGame();
const sourced = [...registry.names, ...Object.values(registry.shelf).flat()];
const known = new Set([
  ...sourced.map((n) => n.name),
  ...registry.before,
  ...registry.working,
]);
const plain = new Set(registry.plain);
const stock = (name: string) =>
  name
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(
      (word) => Object.hasOwn(registry.warning, word) && !plain.has(word),
    );

/** What is wrong with these names, as sentences. */
function problems(names: readonly { kind: string; name: string }[]) {
  const first = new Map<string, string>();
  return names.flatMap(({ kind, name }) => {
    const other = first.get(name);
    first.set(name, kind);
    return [
      ...(known.has(name) ? [] : [`The ${kind} "${name}" has no source.`]),
      ...(other ? [`"${name}" is a ${other} and a ${kind}.`] : []),
    ];
  });
}

test("every ship, faction, station, planet, sky, gun and set has a sourced name of its own", () => {
  expect(problems(game), HOW).toEqual([]);
});

test("a name from the shelf may be used", () => {
  expect(problems([{ kind: "ship", name: "Curlew" }])).toEqual([]);
});

test("a name without a source and a name used twice are found", () => {
  expect(
    problems([
      { kind: "ship", name: "Teal" },
      { kind: "ship", name: "Starfall" },
      { kind: "gun", name: "Teal" },
    ]),
  ).toEqual([
    'The ship "Starfall" has no source.',
    '"Teal" is a ship and a gun.',
  ]);
  expect(stock("Umbra cannon, solar")).toEqual(["umbra"]);
});

test("new names say where they come from and are easy to read", () => {
  const role =
    /^(Industrial|Naval|Research|Salvage|Logistics|Syndicate|Synod|Vitreous)$/;
  for (const { name, meaning, source, seed } of sourced) {
    expect(source, name).toMatch(/^https:\/\//);
    expect(meaning, name).not.toBe("");
    expect(seed, name).toMatch(/^names-\d+:/);
    const words = name.split(" ").filter((word) => !role.test(word));
    expect(words.join(" "), name).toMatch(/^[A-Za-z ]{3,10}$/);
    expect(stock(words.join(" ")), name).toEqual([]);
  }
  expect(known.size).toBe(
    sourced.length + registry.before.length + registry.working.length,
  );
});

/** Words with a capital inside a sentence. Links like {person:…} name their thing by its id. */
const namesIn = (text: string) =>
  [
    ...text
      .replace(/\{[^}|]*\|?([^}]*)\}/g, "$1")
      .matchAll(/(?<=[a-z0-9,;:] )[A-Z][a-z]+(?: [A-Z][a-z]+)*/g),
  ].map(([name]) => name);

test("talks and quests name only what the game knows, and no quest has a stock name", () => {
  const texts: string[] = [];
  const read = (value: unknown): void => {
    if (typeof value === "string") texts.push(value);
    else if (value && typeof value === "object")
      Object.values(value).forEach(read);
  };
  read([DIALOGUES, QUESTS, REACTIONS]);
  const words = new Set(
    [
      ...game.map(({ name }) => name),
      ...KEYSTONE_PLAN.rooms.map(({ name }) => name),
      "Chits",
    ].flatMap((name) => name.split(" ")),
  );
  const unknown = (name: string) =>
    name.split(" ").some((word) => !words.has(word));
  expect(namesIn("Ask {person:x|them} about the Starfall.")).toEqual([
    "Starfall",
  ]);
  expect(texts.flatMap(namesIn).filter(unknown), HOW).toEqual([]);
  expect(
    Object.values(QUESTS)
      .map(({ name }) => name)
      .filter((name) => stock(name).length),
  ).toEqual([]);
});

test("no item brings back a stock name", () => {
  expect(
    [...new Set(itemNames())].filter((name) => stock(name).length),
    `These words come back in every AI's list. ${HOW} An ordinary word goes to \`plain\`.`,
  ).toEqual([]);
});

// The station people have their own file, with sources (wiki Design/Names/People).
const people = new URL("./people-names.json", import.meta.url);
test.runIf(existsSync(people))(
  "no person has a stock name or shares one",
  () => {
    const { posts } = JSON.parse(readFileSync(people, "utf8")) as {
      posts: Record<string, string>;
    };
    const names = Object.values(posts);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => stock(name).length)).toEqual([]);
  },
);
