/** The page of the builder with the nose, the wings and the drive of a fighter (#434). */
import type { DesignerModulesProps } from "@sidereal/canvas-ui/vessel-designer";
import {
  placedTilePolygon,
  type Pt,
} from "@sidereal/content/construction-grammar";
import {
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  FIGHTER_MODULES,
  FIGHTER_SLOTS,
  fighterModules,
  fighterSlotLabel,
  withFighterModule,
  type FighterSlot,
} from "@sidereal/sim/fighter-modules";
import { vesselPieces } from "@sidereal/sim/vessel-edit";
import type { ShipDesign } from "./design";

type Shapes =
  DesignerModulesProps["groups"][number]["options"][number]["shapes"];
/** The keel lies between 0 and 2, so its middle is the middle of the picture. */
const turned = (points: readonly Pt[]) =>
  points.map(([x, y]) => [x, y - 1] as const);

/** The whole ship from above, and on it what this module is. */
function picture(
  ship: ShipPrefabDocumentV1,
  slot: FighterSlot,
  catalog: PrefabComponentCatalog,
): Shapes {
  const hull = ship.volumes
      .map((v) => volumeGeometry(v).outline?.outer)
      .filter((o) => o !== undefined)
      .map((points) => ({ points: turned(points) })),
    nose = Math.max(
      ...ship.volumes.flatMap(({ tiles }) => tiles.map((t) => t.x)),
    ),
    part =
      slot === "drive"
        ? vesselPieces(ship, catalog)
            .filter((p) => p.kind === "side" && p.turn === "aft")
            .map(({ rect: [x0, y0, x1, y1] }): Pt[] => [
              ...([
                [x0, y0],
                [x1, y0],
                [x1, y1],
                [x0, y1],
              ] as Pt[]),
            ])
        : ship.volumes
            .filter((v) => (v.kind === "plate") === (slot === "wings"))
            .flatMap(({ tiles }) => tiles)
            .filter((t) => slot === "wings" || t.x === nose)
            .map(placedTilePolygon);
  return [
    ...hull,
    ...part.map((points) => ({ points: turned(points), strong: true })),
  ];
}

const pictures = new WeakMap<
  ShipPrefabDocumentV1,
  DesignerModulesProps["groups"]
>();

/** Undefined for every other ship. */
export function modulesView(
  design: ShipDesign,
  {
    locked,
    choose,
  }: {
    readonly locked: boolean;
    readonly choose: (slot: FighterSlot, to: string) => void;
  },
): DesignerModulesProps | undefined {
  const { ship, catalog } = design,
    now = fighterModules(ship);
  if (!now) return undefined;
  let groups = pictures.get(ship);
  if (!groups) {
    groups = FIGHTER_SLOTS.map((slot) => ({
      ...{ id: slot, label: fighterSlotLabel(slot), value: now[slot] },
      options: Object.entries(FIGHTER_MODULES[slot]).map(([id, label]) => {
        const made = withFighterModule(ship, { slot, to: id, id: slot });
        return {
          ...{ id, label },
          shapes: picture(
            typeof made === "string" ? ship : made,
            ...([slot, catalog] as const),
          ),
        };
      }),
    }));
    pictures.set(ship, groups);
  }
  return {
    groups,
    choose: (slot, to) => choose(slot as FighterSlot, to),
    note: "The guns and thrusters go along to the new wings. A new drive brings the machine beside the seat that it needs. What comes off is given back.",
    disabled: locked,
  };
}
