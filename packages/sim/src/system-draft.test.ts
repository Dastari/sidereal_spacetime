import { expect, test } from "vitest";
import {
  newAsteroidField,
  newMapGate,
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { SOLAR_SYSTEM } from "@sidereal/content/shared-system";
import { ACUBENS } from "@sidereal/content/star-systems";
import { readSystemMap, validateSystemMap } from "./system-map";
import {
  editSystemMap,
  newStarSystem,
  plainSystemMap,
  readSystemCommands,
  systemCommands,
  systemDifference,
  systemsOverlap,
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

test("a star can be of another kind, as warm and as old as somebody says", () => {
  const sun = home.bodies.find((b) => b.kind === "star")!,
    put = (more: object, item: object = sun) =>
      step(home, { do: "put", list: "bodies", item: { ...item, ...more } });
  const { document } = put({
    ...{ appearance: "black-hole-r001", seed: 5 },
    star: { temperatureK: 5200, ageGyr: 9, owner: "me" },
  });
  expect(document.bodies.find((b) => b.id === sun.id)).toMatchObject({
    appearance: "black-hole-r001",
    star: { temperatureK: 5200, ageGyr: 9 },
  });
  expect(systemDifference(home, document)).toEqual([
    `${sun.name} looks like Black hole and burns another way`,
  ]);
  expect(JSON.stringify(document)).not.toContain("owner");
  expect(() => put({ star: { temperatureK: 3 } })).toThrow("Star temperature");
  expect(() => put({ star: { colour: "blue" } })).toThrow("star colour");
  expect(() => put({ star: { ageGyr: 1 } }, planet)).toThrow("is not a star");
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
  ).toMatch(/^Gregale ice rocks has \d+ rocks per square km instead of \d+$/);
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

test("gates and depots can be added, edited, removed, validated, and undone", () => {
  const gate = {
    ...newMapGate("gate-acubens", planet.x + 2000, planet.y),
    name: "Acubens gate",
    look: "ring",
    destinationSystemId: ACUBENS.id,
  };
  const depot = {
    ...{ id: "depot-berth", x: planet.x - 1500, y: planet.y },
    name: "Berth depot",
    radiusM: 320,
  };
  const added = step(
    home,
    { do: "put", list: "gates", item: gate },
    { do: "put", list: "depots", item: depot },
  );
  expect(systemDifference(home, added.document)).toEqual([
    "New jump gate: Acubens gate",
    "New service depot: Berth depot",
  ]);
  const edited = step(
    added.document,
    {
      do: "put",
      list: "gates",
      item: { ...gate, look: "halves", heading: 1.5 },
    },
    { do: "put", list: "depots", item: { ...depot, radiusM: 500 } },
  );
  expect(systemDifference(added.document, edited.document)).toEqual([
    expect.stringMatching(/^Acubens gate turns and looks like /),
    "Berth depot reaches 500 m",
  ]);
  // Undo back to home cleanly.
  const back1 = editSystemMap(edited.document, edited.undo, true);
  expect(back1.document).toEqual(added.document);
  const back2 = editSystemMap(back1.document, added.undo, true);
  expect(systemDifference(home, back2.document)).toEqual([]);
  expect(back2.document.gates).toEqual([]);
  expect(back2.document.depots).toEqual([]);
  // Validation rejects unknown gate look and out-of-range depot radius.
  expect(() =>
    step(home, {
      do: "put",
      list: "gates",
      item: { ...gate, look: "bogus" },
    }),
  ).toThrow("Unknown jump gate look");
  expect(() =>
    step(home, {
      do: "put",
      list: "depots",
      item: { ...depot, radiusM: 2 },
    }),
  ).toThrow("Depot radius");
});

test("puts a new star system where no other one is, up to the edge of the world", () => {
  const systems = [
    { center: { x: 0, y: 0, height: 0 }, radius: 76_000_000 },
    { center: { x: 655e6, y: -459e6, height: 0 }, radius: 40_000_000 },
  ];
  for (let i = 0; i < 12; i++) {
    const made = newStarSystem(`s-${i}`, `star-${i}`, systems);
    validateSystemMap(made);
    expect(systems.some((s) => systemsOverlap(s, made, 1e8))).toBe(false);
    systems.push(made);
  }
  expect(() =>
    newStarSystem("s", "star", [
      { center: { x: 0, y: 0, height: 0 }, radius: 2e9 },
    ]),
  ).toThrow("no room");
});
