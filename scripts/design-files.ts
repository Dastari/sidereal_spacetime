/**
 * What the project keeps of the designs that were published in developer mode (#876). Pure: rows of a
 * database in, files out. `design-export.ts` reads the one and writes the other.
 *
 * Every file is what the game takes back: ships and stations with "Import", people and maps with
 * "Read from a file". Definitions come back by themselves, as drafts to publish again.
 */
import {
  canonicalShipPrefabJson,
  parseShipPrefabJson,
} from "../packages/content/src/ship-prefab";
import {
  HOME_SYSTEM,
  STAR_SYSTEMS,
} from "../packages/content/src/star-systems";
import type { SystemMapDocument } from "../packages/content/src/system-map";
import {
  ECONOMY_FIELD_IDS,
  type EconomyFactors,
  type EconomyField,
} from "../packages/content/src/economy-factors";
import { CONTENT_DEFINITION_SEED } from "../packages/content/src/content-definition-seed";
import { stableStringify } from "../packages/sim/src/layout-geometry";
import { peopleOfPlan } from "../packages/sim/src/people-draft";
import {
  DEVELOPER_STATION_WORKSPACE,
  parseStationPlanBlueprint,
} from "../packages/sim/src/station-draft";
import {
  plainSystemMap,
  systemDifference,
} from "../packages/sim/src/system-draft";
import { validateSystemMap } from "../packages/sim/src/system-map";

/** As in `developer-draft-vessel.ts`, which only the server can load. */
const VESSEL_WORKSPACE = "developer:vessel";
export const DEFINITIONS_FILE = "published/definitions.json";
export const ECONOMY_FILE = "published/economy.json";

export interface DesignRows {
  readonly maps: readonly { id: string; revision: number; json: string }[];
  readonly blueprints: readonly {
    workspace: string;
    design: string;
    revision: number;
    json: string;
  }[];
  readonly definitions: readonly {
    kind: string;
    id: string;
    revision: number;
    status: string;
    json: string;
  }[];
  /** Undefined: nobody has changed the economy of this database, so the file is what holds. */
  readonly economy?: readonly ({ id: string } & Record<EconomyField, number>)[];
}
export interface DesignFile {
  /** Under packages/content/src. */
  readonly path: string;
  readonly title: string;
  readonly value: object;
  /** What the file says otherwise, one line each. Empty: it says the same. */
  readonly differences: (old: unknown) => readonly string[];
  /** Copies in the file that this database never had. They stay: after a lost database they are the
   * only ones, until somebody publishes them again. */
  readonly lost?: (old: unknown) => {
    readonly names: readonly string[];
    readonly value: object;
  };
}

const same = (a: unknown, b: unknown) =>
  stableStringify(a) === stableStringify(b);
const fileName = (id: string) => {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id))
    throw Error(`"${id}" cannot be the name of a file`);
  return id;
};
/** The newest revision of each thing. */
function newest<T extends { readonly revision: number }>(
  rows: readonly T[],
  key: (row: T) => string,
): T[] {
  const best = new Map<string, T>();
  for (const row of rows)
    if (row.revision > (best.get(key(row))?.revision ?? -1))
      best.set(key(row), row);
  return [...best.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}
const whole = (path: string, title: string, value: object): DesignFile => ({
  ...{ path, title, value },
  differences: (old) =>
    old === undefined
      ? ["There is no file yet"]
      : same(old, value)
        ? []
        : ["The file is older"],
});

export function designFiles(rows: DesignRows): DesignFile[] {
  const files: DesignFile[] = [];
  for (const { id, revision, json } of rows.maps) {
    const value = plainSystemMap(JSON.parse(json) as SystemMapDocument),
      key =
        id === HOME_SYSTEM
          ? "home"
          : (STAR_SYSTEMS.find((s) => s.id === id)?.key ?? id),
      path = `systems/${fileName(key)}.json`;
    validateSystemMap(value);
    files.push({
      ...{ path, value },
      title: `Map of ${value.name}, revision ${revision}`,
      differences(old) {
        if (old === undefined) return ["There is no file yet"];
        if ((old as SystemMapDocument).id !== id)
          throw Error(`${path} belongs to another star system`);
        return same(old, value)
          ? []
          : systemDifference(old as SystemMapDocument, value);
      },
    });
  }
  for (const { workspace, design, revision, json } of newest(
    rows.blueprints,
    (b) => `${b.workspace}/${b.design}`,
  )) {
    if (workspace === VESSEL_WORKSPACE) {
      const { prefab } = JSON.parse(json) as { prefab: { document: object } },
        value = parseShipPrefabJson(JSON.stringify(prefab.document));
      files.push(
        whole(
          `published/ships/${fileName(design)}.json`,
          `Ship ${value.name}, revision ${revision}`,
          JSON.parse(canonicalShipPrefabJson(value)) as object,
        ),
      );
    } else if (workspace === DEVELOPER_STATION_WORKSPACE) {
      const plan = parseStationPlanBlueprint(json);
      files.push(
        whole(
          `published/stations/${fileName(design)}.json`,
          `Station ${plan.name}, revision ${revision}`,
          plan,
        ),
      );
      // A layout that is read back takes the people of the station as it is, so they need a file.
      if (plan.people)
        files.push(
          whole(
            `published/stations/${fileName(design)}.people.json`,
            `People of ${plan.name}, revision ${revision}`,
            peopleOfPlan(plan),
          ),
        );
    }
  }
  const shipped = new Map(
      CONTENT_DEFINITION_SEED.map((d) => [
        `${d.kind}/${d.definitionId}`,
        d.payload,
      ]),
    ),
    kept: Record<string, Record<string, unknown>> = {};
  for (const { kind, id, json } of newest(
    rows.definitions.filter((d) => d.status === "published"),
    (d) => `${d.kind}/${d.id}`,
  )) {
    const value: unknown = JSON.parse(json);
    if (!same(value, shipped.get(`${kind}/${id}`)))
      (kept[kind] ??= {})[id] = value;
  }
  const known = new Set(rows.definitions.map((d) => `${d.kind}/${d.id}`)),
    names = (of: typeof kept) =>
      Object.entries(of).flatMap(([kind, all]) =>
        Object.keys(all).map((id) => [kind, id] as const),
      ),
    onlyIn = (before: typeof kept) =>
      names(before).filter(([kind, id]) => !known.has(`${kind}/${id}`));
  files.push({
    ...{ path: DEFINITIONS_FILE, title: "Definitions", value: kept },
    differences(old) {
      const before = (old ?? {}) as typeof kept;
      return [
        ...names(kept)
          .filter(([kind, id]) => !same(before[kind]?.[id], kept[kind]![id]))
          .map(
            ([kind, id]) =>
              `${kind} ${id} ${before[kind]?.[id] ? "is older" : "is missing"}`,
          ),
        ...names(before)
          .filter(
            ([kind, id]) => !kept[kind]?.[id] && known.has(`${kind}/${id}`),
          )
          .map(([kind, id]) => `${kind} ${id} is not published any more`),
      ];
    },
    lost(old) {
      const before = (old ?? {}) as typeof kept,
        value = structuredClone(kept);
      for (const [kind, id] of onlyIn(before))
        (value[kind] ??= {})[id] = before[kind]![id];
      return {
        value,
        names: onlyIn(before).map(([kind, id]) => `${kind} ${id}`),
      };
    },
  });
  if (rows.economy) {
    const value: EconomyFactors = Object.fromEntries(
      [...rows.economy]
        // Live settings can include server-only rules. Never bake them into the browser bundle.
        .filter(({ id }) => !id.startsWith("setting:"))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((row) => [
          row.id,
          Object.fromEntries(
            ECONOMY_FIELD_IDS.filter((f) => row[f] !== 1).map((f) => [
              f,
              row[f],
            ]),
          ),
        ]),
    );
    files.push({
      ...{ path: ECONOMY_FILE, title: "Economy", value },
      differences(old) {
        const before = (old ?? {}) as EconomyFactors;
        return [...new Set([...Object.keys(before), ...Object.keys(value)])]
          .filter((id) => !same(before[id], value[id]))
          .map(
            (id) =>
              `${id}: ${stableStringify(before[id] ?? {})} is now ${stableStringify(value[id] ?? {})}`,
          );
      },
    });
  }
  return files;
}
