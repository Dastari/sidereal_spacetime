import type { RemoteCrewState, SceneState } from "@sidereal/render";
import {
  hasStationPlan,
  hostedStation,
  stationDeckElevation,
  stationDeckId,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { presentationLook } from "../crewmates";
import { seatOnStation } from "../station-seat";
import type {
  LookAnswer,
  LookLine,
  LookPerson,
  LookStation,
  VesselAnswer,
} from "./answers";

/** What the renderer is asked to build in full. */
export type DeveloperPlace =
  /** The vessel the game has loaded already, so nothing is read or built again. */
  | { readonly kind: "own"; readonly id: string }
  | {
      readonly kind: "ship";
      readonly id: string;
      readonly ship: NonNullable<VesselAnswer["ship"]>;
    }
  | { readonly kind: "station"; readonly id: string }
  | { readonly kind: "open"; readonly x: number; readonly y: number };

export interface DeveloperVesselInput {
  construction?: {
    instanceId: string;
    documentJson: string;
    furnishingsJson: string;
    furnishingRevision: bigint;
    deckId: string;
  };
  station?: {
    id: string;
    planId: string;
    planRevision: number;
    factionId: string;
  };
}
export function vesselInputOf(
  place: DeveloperPlace,
  stations: readonly LookStation[],
): DeveloperVesselInput {
  if (place.kind === "ship") {
    const { ship } = place;
    return {
      construction: {
        instanceId: ship.instanceId,
        documentJson: ship.documentJson,
        furnishingsJson: ship.furnishingsJson,
        furnishingRevision: BigInt(ship.furnishingRevision),
        deckId: ship.deckId,
      },
    };
  }
  const s =
    place.kind === "station" && stations.find(({ id }) => id === place.id);
  return s && hasStationPlan(s.planId, s.planRevision)
    ? {
        station: {
          ...{ id: s.id, planId: s.planId, planRevision: s.planRevision },
          factionId: s.factionId,
        },
      }
    : {};
}

export const structureOf = (s: LookStation) =>
  hostedStation({
    stationId: s.id,
    planId: s.planId,
    planRevision: s.planRevision,
  });
const planOf = (s: LookStation) => structureOf(s)?.plan;

const spans = new Map<string, { x: number; y: number; radius: number }>();
/** Where the middle of a station is in the world. Its own place is a corner of its plan. */
export function stationMiddle(s: LookStation) {
  const key = `${s.planId}:${s.planRevision}`;
  let span = spans.get(key);
  if (!span) {
    const points = [...(structureOf(s)?.rooms.values() ?? [])].flatMap(
      ({ polygon }) => polygon,
    );
    if (!points.length) return { x: s.x, y: s.y, radius: 60 };
    const [low, high] = [Math.min, Math.max].map((pick) =>
      [0, 1].map((axis) =>
        points.reduce((v, p) => pick(v, p[axis]!), points[0]![axis]!),
      ),
    ) as [number[], number[]];
    const x = (low[0]! + high[0]!) / 2,
      y = (low[1]! + high[1]!) / 2;
    span = {
      ...{ x, y },
      radius: Math.max(...points.map((p) => Math.hypot(p[0] - x, p[1] - y))),
    };
    spans.set(key, span);
  }
  const [x, y] = shipToWorld(
    { ...{ vx: 0, vy: 0, omega: 0 }, x: s.x, y: s.y, heading: s.heading },
    [span.x, span.y],
  );
  return { x, y, radius: span.radius };
}
/** Every deck of a station, lowest first, and the one its docks are on. */
export function stationDecks(s: LookStation) {
  const plan = planOf(s);
  return plan
    ? {
        decks: [...new Set(plan.wings.flatMap((w) => w.decks))].sort(
          (a, b) => a - b,
        ),
        dock: stationDockDeck(plan),
        floorM: (deck: number) => stationDeckElevation(plan, deck),
      }
    : undefined;
}
/** The deck that stays open when the rooms of the same station are read again, after a change to it. */
export const keptDeck = (
  was: DeveloperPlace,
  next: DeveloperPlace,
  deck: number | undefined,
  station: LookStation | undefined,
) =>
  deck !== undefined &&
  was.kind !== "open" &&
  next.kind !== "open" &&
  was.id === next.id &&
  station &&
  stationDecks(station)?.decks.includes(deck)
    ? deck
    : undefined;

const looks = new Map<string, ReturnType<typeof presentationLook>>();
/** The same clothes are read once, not ten times a second. */
function lookOf(p: LookPerson) {
  const key = p.appearanceJson + p.equipmentJson;
  let look = looks.get(key);
  if (!look) {
    if (looks.size > 500) looks.clear();
    looks.set(
      key,
      (look = presentationLook(p.appearanceJson, p.equipmentJson)),
    );
  }
  return look;
}
export function peopleAboard(
  people: readonly LookPerson[],
  station?: LookStation,
): RemoteCrewState[] {
  return people
    .filter((p) => !p.outside)
    .map((p) => {
      const { crewAppearance, heldItem } = lookOf(p),
        seat =
          p.seated && station
            ? seatOnStation(
                {
                  ...station,
                  stationId: station.id,
                } as unknown as Parameters<typeof seatOnStation>[0],
                p.elevation,
                p.localX,
                p.localY,
              )
            : undefined;
      return {
        id: p.characterId,
        name: p.name,
        ...{ localX: p.localX, localY: p.localY, elevation: p.elevation },
        ...{ connected: p.connected, sprinting: p.sprinting },
        ...{ seated: p.seated, dead: p.dead },
        ...{ aimActive: p.aimActive, aimAngle: p.aimAngle },
        shotSequence: BigInt(p.shotSequence),
        shot:
          p.shotSequence !== "0"
            ? { x: p.shotX, y: p.shotY, struck: p.shotStruck }
            : undefined,
        appearance: crewAppearance,
        heldItem,
        seatFacing: seat?.facing,
        seatContact: seat,
      };
    });
}

/** The machines of a vessel as the renderer reads them. Nobody works at them from here. */
export const linesOf = (
  lines: readonly LookLine[] = [],
  place: DeveloperPlace,
): FactoryLineRow[] =>
  place.kind === "open"
    ? []
    : lines
        .filter(({ instanceId }) => instanceId === place.id)
        .map((line) => ({
          ...line,
          savedMicros: BigInt(line.savedMicros),
          ...{ cratesJson: "{}", mayOrder: false },
        }));

/** The state the renderer draws while the tool is open. */
export function developerScene(
  game: SceneState,
  place: DeveloperPlace,
  look: LookAnswer | undefined,
  view: {
    /** The place is built, so rooms and people may be shown in it. */
    readonly built: boolean;
    readonly rooms: boolean;
    readonly deck?: number;
    /** What the camera looks at: rooms are built and opened round it. */
    readonly at: {
      readonly x: number;
      readonly y: number;
      readonly halfExtent: number;
    };
  },
): SceneState {
  const stations = look?.stations ?? [],
    station =
      place.kind === "open"
        ? undefined
        : stations.find(({ id }) => id === place.id),
    decks = station && stationDecks(station),
    deck = view.deck ?? decks?.dock,
    crewmates = peopleAboard(look?.people ?? [], station).filter(
      (p) =>
        !decks ||
        deck === undefined ||
        Math.abs(p.elevation - decks.floorM(deck)) < 0.5,
    );
  const calm = {
    selectedObject: undefined,
    selfCharacterId: undefined,
    seated: false,
    seatContact: undefined,
    combat: undefined,
    eva: null,
    awaitingInterior: false,
    walkSpeeds: undefined,
    vault: undefined,
    stationGuide: undefined,
    // Its doors and lifts move with the visit of one player.
    stationWays: undefined,
    overview: { reachM: view.at.halfExtent * 2.2 + 12 },
    stations: stations.map((s) => ({ ...s })),
    stationPeople: [],
    crewmates,
  };
  const onDeck =
    station && deck !== undefined && decks
      ? {
          constructionDeckId: stationDeckId(station.id, deck),
          constructionSupportElevation: decks.floorM(deck),
        }
      : undefined;
  const under = (vessel: { x: number; y: number; heading: number }) => {
    const [localX, localY] = worldToShip(
      { ...{ vx: 0, vy: 0, omega: 0 }, ...vessel },
      [view.at.x, view.at.y],
    );
    return { localX, localY };
  };
  if (place.kind === "own")
    return {
      ...game,
      ...calm,
      ...under(game),
      ...(onDeck && game.constructionDeckId ? onDeck : {}),
      // The game leaves these out while its own picture is from outside.
      interior: view.rooms && view.built && !!game.constructionDeckId,
    };
  const ship =
      place.kind === "ship"
        ? look?.ships.find(({ id }) => id === place.id)
        : undefined,
    at =
      ship ??
      station ??
      (place.kind === "open" ? place : { x: game.x, y: game.y }),
    moving = { heading: 0, omega: 0, vx: 0, vy: 0, ...at };
  return {
    ...calm,
    ...{ x: moving.x, y: moving.y, heading: moving.heading },
    ...{ vx: moving.vx, vy: moving.vy, omega: moving.omega },
    ...{ ...under(moving), inspect: false, grid: false },
    mountShipId: place.kind === "open" ? undefined : place.id,
    shipName: place.kind === "ship" ? place.ship.name : undefined,
    flightStamp:
      ship && look
        ? { scope: "developer:" + ship.id, tick: BigInt(look.tick) }
        : undefined,
    interior: place.kind !== "open" && view.rooms && view.built,
    ...(place.kind === "ship" &&
      view.built && {
        constructionDeckId: place.ship.deckId,
        constructionSupportElevation: place.ship.floorM,
        furnishings: {
          instanceId: place.ship.instanceId,
          revision: BigInt(place.ship.furnishingRevision),
          json: place.ship.furnishingsJson,
        },
      }),
    ...(view.built && onDeck),
    ...{ vistaId: game.vistaId, spaceRegion: game.spaceRegion },
    ...{ reducedMotion: game.reducedMotion, reducedFlash: game.reducedFlash },
    bodies: [],
  };
}
