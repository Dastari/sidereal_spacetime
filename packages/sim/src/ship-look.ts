/**
 * How a ship looks: its colours, what is painted on it and its cockpit (#1493). Nothing here changes
 * how it flies or fights. A look goes through the same commands as every other change of a ship.
 */
import { shownMarkings } from "@sidereal/content/display-names";
import { prefabById } from "@sidereal/content/prefabs";
import {
  COCKPIT_STYLES,
  EMBLEM_IDS,
  HULL_NAME,
  HULL_NUMBER,
  SHIP_THEME_IDS,
  type CockpitStyle,
  type EmblemId,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  offeredEmblems,
  offeredThemes,
  SHIP_THEMES,
} from "@sidereal/content/ship-themes";
import { cockpitChoices, plannedCockpit } from "./structure/from-ship";

export interface ShipLook {
  theme: ShipThemeId;
  /** Not for a ship whose cockpit cannot be exchanged. */
  cockpit?: CockpitStyle;
  name: string;
  number: string;
  emblem: EmblemId;
}
export const COCKPIT_LABELS: Record<CockpitStyle, string> = {
  ...{ canopy: "Canopy", dome: "Dome", strip: "Strip", upright: "Upright" },
};
/** Paint for a new name, number or emblem. */
export const LETTERING_PAINT = 1;

const isStyle = (kind: string | undefined): kind is CockpitStyle =>
  COCKPIT_STYLES.includes(kind as CockpitStyle);

export function shipLookOf(ship: ShipPrefabDocumentV1): ShipLook {
  const { name, number, emblem } = shownMarkings(ship),
    planned = plannedCockpit(ship.id);
  return {
    ...{ theme: ship.theme, name, number, emblem },
    ...(isStyle(planned) ? { cockpit: ship.cockpit ?? planned } : {}),
  };
}

export type LookChange = "colours" | "lettering" | "cockpit";
export function lookChanges(from: ShipLook, to: ShipLook): LookChange[] {
  const lettering =
    from.name !== to.name ||
    from.number !== to.number ||
    from.emblem !== to.emblem;
  return [
    ...(from.theme === to.theme ? [] : ["colours" as const]),
    ...(lettering ? ["lettering" as const] : []),
    ...(from.cockpit === to.cockpit ? [] : ["cockpit" as const]),
  ];
}

const WORDS: Record<LookChange, string> = {
  ...{ colours: "colours", lettering: "lettering", cockpit: "cockpit" },
};
/** "New colours and cockpit". */
export const lookLabel = (changes: readonly LookChange[]) =>
  `New ${
    changes
      .map((c) => WORDS[c])
      .join(", ")
      .replace(/, (?=[^,]*$)/, " and ") || "look"
  }`;

/** What a client sends, or undefined when it is not a look. */
export function readLook(value: unknown): ShipLook | undefined {
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return undefined;
  const { theme, cockpit, name, number, emblem, ...rest } = o;
  if (
    Object.keys(rest).length ||
    !SHIP_THEME_IDS.includes(theme as ShipThemeId) ||
    (cockpit !== undefined && !isStyle(cockpit as string)) ||
    typeof name !== "string" ||
    !HULL_NAME.test(name) ||
    typeof number !== "string" ||
    !HULL_NUMBER.test(number) ||
    !EMBLEM_IDS.includes(emblem as EmblemId)
  )
    return undefined;
  return {
    ...{ theme: theme as ShipThemeId, name, number },
    emblem: emblem as EmblemId,
    ...(cockpit === undefined ? {} : { cockpit: cockpit as CockpitStyle }),
  };
}

/** Why a ship cannot look like that. */
export function lookProblem(
  ship: ShipPrefabDocumentV1,
  look: ShipLook,
  catalog: PrefabComponentCatalog,
): string | undefined {
  const now = shipLookOf(ship);
  if (!offeredThemes(now.theme).includes(look.theme))
    return "These colours are not for sale";
  if (!offeredEmblems(EMBLEM_IDS, now.emblem).includes(look.emblem))
    return "This emblem is not for sale";
  if (look.cockpit === now.cockpit) return undefined;
  if (!look.cockpit || !now.cockpit)
    return "The cockpit of this ship cannot be exchanged";
  return cockpitChoices(ship, catalog).includes(look.cockpit)
    ? undefined
    : `The cockpit ${COCKPIT_LABELS[look.cockpit]} does not fit this ship`;
}

/** The ship with that look. What its design has anyway is not written down. */
export function withLook(
  ship: ShipPrefabDocumentV1,
  { theme, cockpit, name, number, emblem }: ShipLook,
): ShipPrefabDocumentV1 {
  const { cockpit: _, ...rest } = ship,
    design = prefabById(ship.id),
    planned = design && shownMarkings(design).name === name && name,
    same = shownMarkings(ship).name === name;
  return {
    ...{ ...rest, theme },
    markings: {
      name: planned ? design.markings.name : same ? ship.markings.name : name,
      ...{ number, emblem },
      ...(name && !planned && (!same || ship.markings.own)
        ? { own: true as const }
        : {}),
    },
    ...(cockpit && cockpit !== plannedCockpit(ship.id) ? { cockpit } : {}),
  };
}

/** The ship with the name that its owner gave it on the hull, if it can be painted. A hull without
 * lettering stays without. */
export function namedShip(
  ship: ShipPrefabDocumentV1,
  shipName: string,
): ShipPrefabDocumentV1 {
  const name = shipName.trim().toUpperCase(),
    look = shipLookOf(ship);
  return !look.name || !name || name === look.name || !HULL_NAME.test(name)
    ? ship
    : withLook(ship, { ...look, name });
}

/** What a ship is called after its hull was painted. */
export const nameAfterLook = (
  before: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  shipName: string,
) => {
  const name = shownMarkings(after).name.trim();
  return name && name !== shownMarkings(before).name ? name : shipName;
};

/** Without what the labels say to developers in brackets. */
export const themeLabel = (id: ShipThemeId) =>
  SHIP_THEMES[id].label.replace(/ \(.*\)$/, "");
