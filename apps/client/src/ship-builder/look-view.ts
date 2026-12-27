/** The page of the builder with colours, cockpit and lettering (#1493). */
import { nameText, type ChangeItem } from "@sidereal/canvas-ui/kit";
import type { DesignerLookProps } from "@sidereal/canvas-ui/vessel-designer";
import {
  EMBLEM_IDS,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  offeredEmblems,
  offeredThemes,
  SHIP_THEMES,
} from "@sidereal/content/ship-themes";
import { shipMaterials } from "@sidereal/content/ship-materials";
import {
  COCKPIT_LABELS,
  LETTERING_PAINT,
  shipLookOf,
  themeLabel,
  type LookChange,
  type ShipLook,
} from "@sidereal/sim/ship-look";
import { cockpitChoices } from "@sidereal/sim/structure/from-ship";
import type { ShipDesign } from "./design";

/** The themes are written in linear light, a canvas paints sRGB. */
const screenColour = (linear: readonly number[]) =>
  `#${linear
    .map((v) =>
      Math.round(
        255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const colours = (current: ShipThemeId) =>
  offeredThemes(current).map((id) => {
    const { primary, secondary, accent } = SHIP_THEMES[id].slots;
    return {
      ...{ id, label: themeLabel(id) },
      bands: [primary, secondary, accent].map((s) => screenColour(s.colour)),
    };
  });
/** What a keyboard gives and a hull can carry. */
export const hullText = (typed: string, most: number) =>
  typed
    .toUpperCase()
    .replace(/[^A-Z0-9 ._/-]/g, "")
    .slice(0, most);

const fitting = new WeakMap<
  ShipPrefabDocumentV1,
  ReturnType<typeof cockpitChoices>
>();

export function lookView(
  design: ShipDesign,
  {
    themes,
    locked,
    change,
    typed,
  }: {
    readonly themes?: readonly string[];
    readonly locked: boolean;
    readonly change: (look: Partial<ShipLook>) => void;
    /** The same for what is typed: the ship follows when the hands rest. */
    readonly typed: (look: Partial<ShipLook>) => void;
  },
): DesignerLookProps {
  const { ship, catalog } = design,
    look = shipLookOf(ship),
    first = shipLookOf(design.original);
  let cockpits = fitting.get(ship);
  if (!cockpits)
    fitting.set(
      ship,
      (cockpits = look.cockpit ? cockpitChoices(ship, catalog) : []),
    );
  const paint = shipMaterials(ship, catalog).built["hull-paint"] ?? 0;
  return {
    colours: colours(first.theme).filter(
      (c) => !themes || c.id === first.theme || themes.includes(c.id),
    ),
    colour: look.theme,
    setColour: (theme) => change({ theme: theme as ShipThemeId }),
    ...(look.cockpit && cockpits.length > 1
      ? {
          cockpits: cockpits.map((id) => ({ id, label: COCKPIT_LABELS[id] })),
          cockpit: look.cockpit,
        }
      : {}),
    setCockpit: (cockpit) =>
      change({ cockpit: cockpit as NonNullable<ShipLook["cockpit"]> }),
    name: look.name,
    setName: (name) => typed({ name: hullText(name, 16) }),
    number: look.number,
    setNumber: (number) => typed({ number: hullText(number, 10) }),
    emblems: offeredEmblems(EMBLEM_IDS, first.emblem),
    emblem: look.emblem,
    setEmblem: (emblem) => change({ emblem }),
    note: ship.station
      ? `Study patterns at a research desk. A new finish takes ${paint} kg of hull paint and new lettering takes ${LETTERING_PAINT} kg.`
      : design.profile.unbuilt
        ? "Only the look: it changes nothing about how the ship flies. A new hull is painted anyway, so this costs nothing extra."
        : `Only the look: it changes nothing about how the ship flies. New colours take ${paint} kg of hull paint, new lettering ${LETTERING_PAINT} kg.`,
    disabled: locked,
  };
}

/** One line for the page before the order: how it was and how it will be. */
export const lookLine = (
  change: LookChange,
  before: ShipLook,
  after: ShipLook,
): Pick<ChangeItem, "label" | "before" | "after"> => {
  const painted = ({ name, number }: ShipLook) =>
      [name, number]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(", ") || "Nothing",
    cockpit = ({ cockpit: id }: ShipLook) => (id ? COCKPIT_LABELS[id] : "");
  if (change === "colours")
    return {
      label: "Colours",
      before: nameText(themeLabel(before.theme)),
      after: nameText(themeLabel(after.theme)),
    };
  if (change === "cockpit")
    return {
      ...{ label: "Cockpit", before: cockpit(before), after: cockpit(after) },
    };
  const same = painted(before) === painted(after);
  return {
    label: "On the hull",
    before: same ? "Old emblem" : painted(before),
    after: same ? "New emblem" : painted(after),
  };
};
