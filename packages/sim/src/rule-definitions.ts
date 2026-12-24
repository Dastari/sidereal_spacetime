/**
 * Rules as content definitions (#879): the same check for the editor, for saving and for the
 * server. The words are in `@sidereal/scripting/rules`; this file knows which ids exist.
 */
import { CURRENCIES } from "@sidereal/content/currencies";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { behaviourIssues, type KnowsId } from "@sidereal/scripting/rules";
import { flag, text, type FieldSpec } from "./content-definition-schema";
import type { DefinitionKindSpec } from "./content-definitions";
import { PINNED_STATION_PLANS } from "./station-structure";

let ids: Partial<Record<Parameters<KnowsId>[0], ReadonlySet<string>>>;
/** Does an id exist? People and quests come with the changes that bring them. */
export const knowsId: KnowsId = (kind, id) => {
  if (!ids) {
    const rooms = PINNED_STATION_PLANS.flatMap(({ plan }) =>
      plan.rooms.map((room) => [plan.id, room.id] as const),
    );
    ids = {
      item: new Set(INVENTORY_DEFINITIONS.map((d) => d.id)),
      currency: new Set(CURRENCIES.map((c) => c.id)),
      // A secret faction is never named in a text.
      faction: new Set([
        ...Object.entries(FACTION_EMBLEMS).flatMap(([key, f]) =>
          f.secret ? [] : [key],
        ),
        "frontier",
        "choir",
      ]),
      room: new Set(rooms.map(([, room]) => room)),
      place: new Set(rooms.map(([plan, room]) => `${plan}.${room}`)),
    };
  }
  return ids[kind]?.has(id) ?? false;
};

const FIELDS: readonly FieldSpec[] = [
  text("name", "Name", 80, { required: true, minLength: 1 }),
  text("about", "What it is for", 400),
  flag("off", "Switched off"),
  text("by", "Who reacts", 40, {
    required: true,
    options: ["station-watch"],
  }),
  text("start", "First state", 40, { required: true }),
  { key: "states", type: "json", label: "States", required: true },
];
export const BEHAVIOUR_KIND: DefinitionKindSpec = {
  kind: "behaviour",
  label: "Reactions",
  description:
    "How people of a station react to a player: states, signals, conditions and actions.",
  stage: "seeded",
  landsIn: "#879",
  studioEditor: "ST-7",
  runtimeConsumer: "The Watch of a station",
  seededFrom: "Authored defaults on the server, used until one is published",
  validator: "behaviour/v1",
  fields: FIELDS,
  rules: (value) => behaviourIssues(value, knowsId),
  template: () => ({
    name: "New reaction",
    off: true,
    by: "station-watch",
    start: "calm",
    states: { calm: { rules: [] } },
  }),
};
