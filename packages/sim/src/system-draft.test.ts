import { expect, test } from "vitest";
import {
  newAsteroidField,
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { SOLAR_SYSTEM } from "@sidereal/content/shared-system";
import { ACUBENS } from "@sidereal/content/star-systems";
import { readSystemMap } from "./system-map";
import {
  editSystemMap,
  plainSystemMap,
  readSystemCommands,
  systemCommands,
  systemDifference,
  type SystemCommand,
} from "./system-draft";

const home = plainSystemMap(
    newSystemMap(SOLAR_SYSTEM.systemId, SOLAR_SYSTEM.bodies as never),
  ),
  planet = home.bodies.find((b) => b.name === "Leste")!;
const step = (map: SystemMapDocument, ...commands: unknown[]) =>
  editSystemMap(map, readSystemCommands(commands));

test("every step can be taken back, to the same text", () => {
  const field = { ...newAsteroidField("ice", planet.x, planet.y), density: 30 };
  const commands = [
    { do: "put", list: "bodies", item: { ...planet, x: planet.x + 5000 } },
    { do: "put", list: "fields", item: field },
    { do: "take", list: "bodies", id: home.bodies.at(-1)!.id },
    { do: "set", to: { name: "Bosona", color: "#ffcc00" } },
  ];
  const { document, undo } = step(home, ...commands);
  expect(systemDifference(home, document)).toEqual([
    "The system is called Bosona",
    "Leste moves 5 km",
    `${home.bodies.at(-1)!.name} (planet) is gone`,
    "New asteroid field: Asteroid field",
  ]);
  const back = editSystemMap(document, undo, true);
  expect(JSON.stringify({ ...back.document, fields: [] })).toBe(
    JSON.stringify(home),
  );
  expect(editSystemMap(back.document, back.undo, true).document).toEqual(
    document,
  );
});

test("a step that breaks a rule is refused with its reason", () => {
  const put = (more: object) => () =>
    step(home, { do: "put", list: "bodies", item: { ...planet, ...more } });
  expect(put({ appearance: "cheese" })).toThrow("Leste needs a look");
  expect(put({ kind: "star" })).toThrow("Leste is a planet and stays one");
  expect(put({ x: 9e8 })).toThrow("outside the system sphere");
  expect(put({ name: "<b>" })).toThrow("Invalid name");
  expect(() => step(home, { do: "take", list: "bodies", id: "?" })).toThrow(
    "not on the map any more",
  );
  expect(() => step(home, { do: "take", list: "ships", id: "x" })).toThrow(
    "Invalid change",
  );
});

test("nothing that was not asked for gets into a map", () => {
  const { document } = step(home, {
    ...{ do: "put", list: "bodies" },
    item: { ...planet, owner: "me", x: planet.x + 1 },
  });
  expect(JSON.stringify(document)).not.toContain("owner");
});

test("the second system is a map like any other", () => {
  const plain = plainSystemMap(
    readSystemMap(JSON.stringify(ACUBENS.map)) as SystemMapDocument,
  );
  expect(plain).toEqual(ACUBENS.map);
  const move: SystemCommand = {
    ...{ do: "put", list: "fields" },
    item: { ...plain.fields[0]!, density: plain.fields[0]!.density / 2 },
  };
  expect(
    systemDifference(plain, editSystemMap(plain, [move]).document)[0],
  ).toMatch(/^Gregale ice rocks has \d+ asteroids instead of \d+$/);
});

test("the step between two maps makes the one out of the other", () => {
  const after = structuredClone(home);
  after.name = "Other";
  after.color = "#ffcc00";
  after.bodies[1]!.x += 5;
  after.bodies.pop();
  after.fields.push(newAsteroidField("ice", planet.x, planet.y));
  const commands = systemCommands(home, after);
  expect(commands).toHaveLength(4);
  expect(editSystemMap(home, commands).document).toEqual(after);
  expect(systemCommands(after, after)).toEqual([]);
  // What is left out in the second map is taken away.
  const { document } = editSystemMap(after, systemCommands(after, home));
  expect(document.color).toBeUndefined();
});
