import { expect, it } from "vitest";
import { prefabById } from "../packages/content/src/prefabs";
import { LAB_WEAPONS } from "../packages/content/src/weapons";
import { KEYSTONE_PLAN } from "../packages/content/src/station-plan";
import { parseShipPrefabJson } from "../packages/content/src/ship-prefab";
import {
  parseStationPlanJson,
  STATION_BLUEPRINT_SCHEMA,
} from "../packages/sim/src/station-draft";
import { peopleForPlan, peopleOfPlan } from "../packages/sim/src/people-draft";
import { DEFINITIONS_FILE, designFiles, type DesignRows } from "./design-files";

const none: DesignRows = { maps: [], blueprints: [], definitions: [] };
const byPath = (rows: Partial<DesignRows>) =>
  new Map(designFiles({ ...none, ...rows }).map((f) => [f.path, f]));

it("keeps the newest revision of every ship and station, as files that the game reads back", () => {
  const ship = prefabById("fed.s.wren")!,
    of = (name: string) =>
      JSON.stringify({ prefab: { document: { ...ship, name } } }),
    people = peopleForPlan(peopleOfPlan(KEYSTONE_PLAN)),
    station = (revision: number) => ({
      ...{ workspace: "developer:station", design: KEYSTONE_PLAN.id, revision },
      json: JSON.stringify({
        ...{ schema: STATION_BLUEPRINT_SCHEMA, baseRevision: 1 },
        plan: { ...KEYSTONE_PLAN, revision, people },
      }),
    });
  const vessel = { workspace: "developer:vessel", design: ship.id };
  const files = byPath({
    blueprints: [
      { ...vessel, revision: 10, json: of("Newest") },
      { ...vessel, revision: 9, json: of("Older") },
      station(1_000_002),
      station(1_000_001),
      // Workspaces of players are not the project's.
      { ...vessel, workspace: "somebody", revision: 11, json: "{}" },
    ],
  });
  const text = (path: string) => JSON.stringify(files.get(path)!.value);
  expect(
    parseShipPrefabJson(text(`published/ships/${ship.id}.json`)).name,
  ).toBe("Newest");
  const plan = `published/stations/${KEYSTONE_PLAN.id}`;
  expect(parseStationPlanJson(text(`${plan}.json`)).revision).toBe(1_000_002);
  expect(files.get(`${plan}.people.json`)!.value).toEqual(
    peopleOfPlan({ ...KEYSTONE_PLAN, people }),
  );
  expect(files.size).toBe(4);
  const kept = files.get(`${plan}.json`)!;
  expect(kept.differences(undefined)).toHaveLength(1);
  expect(kept.differences(JSON.parse(text(`${plan}.json`)))).toEqual([]);
});

it("keeps only the definitions that differ from what ships with the game", () => {
  const [id, shipped] = Object.entries(LAB_WEAPONS)[0]!,
    row = (
      id: string,
      revision: number,
      value: object,
      status = "published",
    ) => ({
      ...{ kind: "weapon", id, revision, status, json: JSON.stringify(value) },
    });
  const { value, differences, lost } = byPath({
    definitions: [
      row(id, 1, shipped),
      row("changed", 2, { damage: 5 }),
      row("changed", 3, { damage: 9 }, "retired"),
      row("gone", 1, { damage: 1 }, "retired"),
    ],
  }).get(DEFINITIONS_FILE)!;
  expect(value).toEqual({ weapon: { changed: { damage: 5 } } });
  expect(differences({})).toEqual(["weapon changed is missing"]);
  expect(differences({ weapon: { gone: {} } })).toEqual([
    "weapon changed is missing",
    "weapon gone is not published any more",
  ]);
  expect(differences(value)).toEqual([]);
  // A new database never had it. Then the file is the only copy.
  const old = { weapon: { gone: {}, only: { damage: 7 } } };
  expect(differences({ ...value, ...old }).join()).not.toContain("only");
  expect(lost!(old)).toEqual({
    names: ["weapon only"],
    value: { weapon: { changed: { damage: 5 }, only: { damage: 7 } } },
  });
});
