/**
 * Which ship the builder has on its bench (#1491): one that lies at a berth, the one that the drones
 * build now, or the bare hull of a new one. A new ship is made to look like a ship of the server, so
 * that the rest of the window does not have to know the difference.
 */
import type {
  ChooserGroup,
  ChooserShip,
  DesignerChecklistProps,
} from "@sidereal/canvas-ui/vessel-designer";
import { HOME_PAD } from "@sidereal/content/home-pad";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabBounds,
  prefabOrigin,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { SHIP_STARTS, shipStart } from "@sidereal/content/ship-starts";
import { shipMaterials } from "@sidereal/content/ship-materials";
import {
  canUseHullPlanSize,
  hullPlanRank,
  hullPlanSpec,
  type HullPlanId,
} from "@sidereal/sim/hull-plans";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabConstructionDocument,
  prefabDocumentAsShip,
} from "@sidereal/sim/prefab-construction";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { isUnfinishedShip } from "@sidereal/sim/ship-build-check";
import type { ShipsAtCounter } from "@sidereal/sim/ship-build-quote";
import { flightNeeds, newShipSoFar } from "@sidereal/sim/ship-new";
import { pictureOfDesign } from "../ship-picture";
import { materialCostLabel } from "./view";

export type CounterShip = ShipsAtCounter["ships"][number];
export interface BuilderShip extends CounterShip {
  readonly fleet?: import("@sidereal/sim/drone-rules").DroneSpec[];
  /** The hull of a ship that is not there yet. */
  readonly startId?: string;
  /** The drones build it now. */
  readonly building?: true;
}

/** The production lines of a ship as the renderer takes them, at their place in the ship as it is
 * drawn: its middle moves with the hull. */
export function linesDrawn(
  { shipId, deckId, lines = [] }: CounterShip,
  built: ShipPrefabDocumentV1,
  drawn: ShipPrefabDocumentV1,
): FactoryLineRow[] {
  const [ox, oy] = prefabOrigin(built),
    [nx, ny] = prefabOrigin(drawn);
  return lines.map((line) => ({
    ...line,
    ...{ instanceId: shipId, deckId, cratesJson: "{}", mayOrder: false },
    ...{ x: line.x + ny - oy, y: line.y + ox - nx },
    savedMicros: BigInt(line.savedMicros),
  }));
}

const NEW = "new:";
/** Standing height above the deck of a ship that has not been made yet. */
const FLOOR_M = 6 / 32;

/** The design as the renderer takes it, under the ids of the ship it belongs to. */
export const previewDocument = (
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  { shipId, deckId }: Pick<CounterShip, "shipId" | "deckId">,
) =>
  JSON.stringify(
    prefabDocumentAsShip(
      prefabConstructionDocument(doc, catalog, { unbuilt: true }),
      shipId,
      deckId,
    ),
  );

const madeUp = (
  { newShip }: ShipsAtCounter,
  shipId: string,
  doc: ShipPrefabDocumentV1,
  rest: Pick<BuilderShip, "startId" | "building" | "name" | "revision">,
): BuilderShip => {
  const { x, y, heading, catalog, materialSources } = newShip!,
    deckId = `${shipId}:deck`;
  return {
    ...{ shipId, deckId, floorM: FLOOR_M, x, y, heading, materialSources },
    ...(newShip?.home && { ...newShip.home, droneSource: "bay" as const }),
    documentJson: previewDocument(doc, shipBuildCatalogFor(catalog), {
      ...{ shipId, deckId },
    }),
    ...{ contents: {}, problem: "" },
    ...rest,
  };
};

/** The bare hull of a plan. */
export function newShipOn(
  answer: ShipsAtCounter,
  startId: string,
): BuilderShip | undefined {
  const start = answer.newShip && shipStart(startId);
  if (start && answer.newShip?.home && sizeOff(answer, start.sizeClass))
    return undefined;
  return (
    start &&
    madeUp(answer, NEW + startId, start, {
      ...{ startId, name: "New ship", revision: "0" },
    })
  );
}
/** The ship that the drones build now, as far as it is. */
export function shipInWorks(answer: ShipsAtCounter): BuilderShip | undefined {
  const { building, catalog } = answer.newShip ?? {},
    start = building && shipStart(building.startId);
  if (!building || !start) return undefined;
  const { shipId, startId, name, done } = building;
  return madeUp(
    answer,
    shipId,
    newShipSoFar(start, done, shipBuildCatalogFor(catalog!)),
    { ...{ startId, name, building: true }, revision: `0.${done.length}` },
  );
}
/** The ship with this id as the server has it now. */
export const shipById = (
  answer: ShipsAtCounter,
  id: string,
): BuilderShip | undefined =>
  answer.ships.find((s) => s.shipId === id) ??
  (id.startsWith(NEW)
    ? newShipOn(answer, id.slice(NEW.length))
    : answer.newShip?.building?.shipId === id
      ? shipInWorks(answer)
      : undefined);

/** Why no ship of this size can be begun, in words for the player. */
function sizeOff({ hullPlans }: ShipsAtCounter, size: HullPlanId) {
  const may = canUseHullPlanSize({
    targetSizeClass: size,
    highestPlan: hullPlans?.highestPlan ?? "S",
    canUseAboveS: !!hullPlans && !hullPlans.gatedAboveS,
  });
  if (may.ok) return undefined;
  return hullPlans?.gatedAboveS
    ? may.reason
    : `You need the hull plan ${size}. The Ship Hall shows how to earn it`;
}

/** What the window opens with, and whether to ask first; or why it cannot open. */
export function shipToBuild(
  answer: ShipsAtCounter,
): { ship: BuilderShip; choose: boolean } | { why: string } {
  const works = shipInWorks(answer),
    here = answer.ships.length + (works ? 1 : 0),
    ship =
      answer.ships.find(
        (s) => s.shipId === answer.selectedShipId && !s.problem,
      ) ??
      answer.ships.find(({ problem }) => !problem) ??
      works;
  if (ship) return { ship, choose: here > 1 };
  const fresh =
    answer.newShip && !answer.newShip.problem
      ? newShipOn(answer, SHIP_STARTS[0]!)
      : undefined;
  return fresh
    ? { ship: fresh, choose: true }
    : {
        why:
          answer.ships[0]?.problem ||
          answer.newShip?.problem ||
          "Your ship has to lie at a berth of this station",
      };
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US"),
  metres = (n: number) => `${Math.round(n * 10) / 10}`;
const hullOf = (doc: ShipPrefabDocumentV1) =>
  volumeGeometry(doc.volumes.find((v) => v.kind === "hull" && !v.deck)!);
const looks = new WeakMap<
  ShipPrefabDocumentV1,
  Pick<ChooserShip, "outline"> & {
    size: string;
    lengthM: number;
    beamM: number;
  }
>();
const lookOf = (doc: ShipPrefabDocumentV1) => {
  const known = looks.get(doc);
  if (known) return known;
  const hull = hullOf(doc),
    [x0, y0, x1, y1] = prefabBounds([hull]),
    look = {
      outline: hull.outline!.outer,
      ...{ lengthM: x1 - x0, beamM: y1 - y0 },
      size: `${metres(x1 - x0)} × ${metres(y1 - y0)} m`,
    };
  looks.set(doc, look);
  return look;
};

/** Every ship of the player here, and every hull one can begin with. */
export function chooserGroups(answer: ShipsAtCounter): ChooserGroup[] {
  const docOf = (ship: CounterShip) =>
    (
      JSON.parse(ship.documentJson) as {
        prefab: { document: ShipPrefabDocumentV1 };
      }
    ).prefab.document;
  const mine = (ship: BuilderShip): ChooserShip => {
    const doc = docOf(ship),
      look = lookOf(doc),
      { outline, size } = look,
      catalog = shipBuildCatalogFor(
        (JSON.parse(ship.documentJson) as { prefab: { catalog: string } })
          .prefab.catalog,
      ),
      open = isUnfinishedShip(doc, catalog)
        ? flightNeeds(doc, catalog).filter((n) => !n.done)
        : [];
    return {
      ...{ id: ship.shipId, name: ship.name, outline },
      picture: pictureOfDesign(doc, catalog, look),
      detail: ship.stationPlan
        ? `Plan ${ship.stationPlan} · ${size}`
        : `Size ${doc.sizeClass} · ${size}`,
      ...(ship.problem ? { off: ship.problem } : {}),
      facts: [
        {
          label: "Size",
          price: `${ship.stationPlan ?? doc.sizeClass}, ${size}`,
        },
        {
          label: "Rooms",
          price: whole(doc.rooms.filter((r) => !r.deck).length),
        },
      ],
      ...(ship.building
        ? {
            note: {
              title: "The drones build this ship",
              detail: answer.newShip?.home
                ? "When finished it docks at a free collar or waits alongside for boarding by EVA."
                : "It is moored at a free berth when it is done.",
            },
          }
        : open.length
          ? {
              note: {
                title: "This ship cannot fly yet",
                detail: `Still missing: ${open.map((n) => n.label.toLowerCase()).join(", ")}.`,
              },
            }
          : {}),
      accept: ship.building ? "Show this ship" : "Work on this ship",
    };
  };
  const works = shipInWorks(answer),
    { newShip } = answer,
    groups: ChooserGroup[] = [];
  if (answer.ships.length)
    groups.push({
      ...{ id: "here", label: "At this station" },
      ships: answer.ships.map(mine),
    });
  const core = answer.ships.find((s) => s.pad);
  if (core?.pad) {
    const { bill, kw, problem } = core.pad;
    const { length, stern, halfWidth: w, lobbyHalf: h, coreEnd } = HOME_PAD;
    groups.push({
      id: "landing",
      label: "Station expansion",
      ships: [
        {
          id: "home-pad",
          name: "Pad and hangar",
          detail: "XL station · XS and S ships",
          outline: [
            [coreEnd, -h],
            [stern, -h],
            [stern, -w],
            [length, -w],
            [length, w],
            [stern, w],
            [stern, h],
            [coreEnd, h],
          ],
          off: problem || undefined,
          facts: [
            { label: "Power", price: kw + " kW" },
            ...Object.entries(bill).map(([id, n]) => ({
              label: id[0]!.toUpperCase() + id.slice(1).replaceAll("-", " "),
              price: whole(n),
            })),
          ],
          ...(!problem && {
            note: {
              title: "At the bow",
              detail:
                "Uses the listed cargo. Walk forward from Build Control to reach the lift.",
            },
          }),
          accept: "Build landing pad",
        },
      ],
    });
  }
  if (works)
    groups.push({ id: "works", label: "Being built", ships: [mine(works)] });
  if (!newShip || works) return groups;
  const catalog = shipBuildCatalogFor(newShip.catalog),
    sizes = [...new Set(SHIP_STARTS.map((id) => shipStart(id)!.sizeClass))];
  sizes.sort((a, b) => hullPlanRank(a) - hullPlanRank(b));
  for (const size of sizes) {
    if (newShip.home && sizeOff(answer, size)) continue;
    const spec = hullPlanSpec(size),
      off = newShip.problem || sizeOff(answer, size);
    groups.push({
      id: `new-${size}`,
      label: `New ship, plan ${size}`,
      note: `Up to ${spec.maxLengthM} × ${spec.maxWidthM} m. You begin with the bare hull and may change its shape.`,
      ships: SHIP_STARTS.filter((id) => shipStart(id)!.sizeClass === size).map(
        (id): ChooserShip => {
          const doc = shipStart(id)!,
            { outline, size: length } = lookOf(doc);
          return {
            ...{ id: NEW + id, name: `${prefabById(id)!.name} hull`, outline },
            detail: length,
            ...(off ? { off } : {}),
            facts: [
              { label: "Size", price: length },
              {
                label: "Hull plan",
                price: `${size}, up to ${spec.maxLengthM} × ${spec.maxWidthM} m`,
              },
              {
                label: "Material for the bare hull",
                price: materialCostLabel(shipMaterials(doc, catalog).built),
              },
              { label: "Largest mount", price: spec.maxMount },
            ],
            note: {
              title: "You put in everything else",
              detail: newShip.home
                ? "Finish the flight checklist. Station drones draw from cargo grids here and on your docked ships."
                : "First a bridge and an airlock. Then the drones can begin, and the ship stands at a free berth when they are done. Reactor, engine and the rest may follow there.",
            },
            accept: "Begin with this hull",
          };
        },
      ),
    });
  }
  return groups;
}

const needs = new WeakMap<
  ShipPrefabDocumentV1,
  DesignerChecklistProps | undefined
>();
/** What is still missing before the ship can fly; nothing for a ship that can. */
export function flightChecklist(
  design: ShipPrefabDocumentV1,
  before: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  fresh: boolean,
): DesignerChecklistProps | undefined {
  if (needs.has(design)) return needs.get(design);
  const list = (): DesignerChecklistProps | undefined => {
    if (!fresh && !isUnfinishedShip(before, catalog)) return undefined;
    const all = flightNeeds(design, catalog),
      open = all.find((n) => !n.done),
      first = all.some((n) => n.first && !n.done);
    return {
      title: first
        ? "Before the drones can begin"
        : open
          ? "Before the ship can fly"
          : "The ship can fly with this",
      items: all.map(({ id, label, done }) => ({ id, label, done })),
      next:
        open &&
        (fresh && !first
          ? `The drones can begin now. The rest may also follow at the berth. Next: ${open.hint[0]!.toLowerCase()}${open.hint.slice(1)}.`
          : `Next: ${open.hint[0]!.toLowerCase()}${open.hint.slice(1)}.`),
    };
  };
  const made = list();
  needs.set(design, made);
  return made;
}
/** The drones can begin with this design. */
export const canBegin = (
  design: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) => flightNeeds(design, catalog).every((n) => !n.first || n.done);
