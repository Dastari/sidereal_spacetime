/**
 * Where the marker of the followed quest stands (#879): a point in space while the player flies, and a
 * thing or a person on the deck while they walk. Only for the eye; the server judges the step.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import type { ChartedField } from "@sidereal/sim/asteroid-fields";
import { canStartTalk, npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation, wingToStation } from "@sidereal/sim/station-structure";
import { middleOf } from "./places";
import type { QuestTarget } from "./quests";
import type { StationSpot } from "./station-arena";
import { stationNextStep } from "./station-map-service";
import type { StationGuide } from "@sidereal/content/station-wayfinding";

export interface LeadInput {
  target: QuestTarget | undefined;
  /** On a station: where. */
  spot?: StationSpot;
  /** There: in front of the hatch of the own ship. */
  ownShip?: { deck: number; x: number; y: number };
  /** The own ship is not at a berth here: the shuttle at the berth boards goes there. */
  shuttle?: boolean;
  /** The way there that is lit, to go along that one. */
  way?: StationGuide;
  /** On foot on the own ship. */
  aboard?: {
    helm?: { x: number; y: number };
    /** The way out while the ship is docked, and at which station. */
    exit?: { planId: string; x: number; y: number };
  };
  stations: readonly (Parameters<typeof middleOf>[0] & { name: string })[];
  /** The star system they are in, and the jump gates they know: also the far ends, in other systems. A
   * station that is not here lies behind one. */
  systemId?: string;
  gates?: Iterable<{ name: string; systemId: string; x: number; y: number }>;
  /** The asteroid fields on the chart, and the own ship. */
  fields?: readonly Pick<ChartedField, "name" | "at">[];
  ship?: { x: number; y: number };
  /** The gun platform of this system. */
  platform?: { x: number; y: number };
}
export interface QuestLead {
  /** In the world, in metres. */
  space?: { x: number; y: number; lines: readonly string[] };
  /** On the deck the player stands on, in the frame of the ship or station. The distance is given
   * where it is longer than the straight line. */
  deck?: {
    x: number;
    y: number;
    deck?: number;
    label: string;
    /** Length of the station route. Only its destination shows metres on the marker. */
    distance?: number;
    waypoint?: boolean;
    /** The room of the player, whose door it is. */
    room?: string;
  };
}
type Shown = { x: number; y: number };
/** Where a point of the deck is on the screen. One behind the camera has no place there: then far out
 * on the side where it lies. */
export function shownFrom(
  project: (x: number, y: number) => Shown | undefined,
  here: Shown,
  at: Shown,
): Shown | undefined {
  const shown = project(at.x, at.y);
  if (shown) return shown;
  const away = Math.hypot(at.x - here.x, at.y - here.y),
    a = away ? project(here.x, here.y) : undefined,
    b = project(
      here.x + ((at.x - here.x) / away) * 2,
      here.y + ((at.y - here.y) / away) * 2,
    );
  return a && b && { x: a.x + (b.x - a.x) * 1e3, y: a.y + (b.y - a.y) * 1e3 };
}

/** Where somebody of 1.8 m stands on the screen. */
export function bodyOnScreen(
  project: (heightM: number) => Shown | undefined,
): { x: number; y: number; w: number; h: number } | undefined {
  const head = project(1.8),
    feet = project(0);
  if (!head || !feet) return;
  const h = Math.max(1, feet.y - head.y),
    w = Math.max(12, h * 0.6);
  return { x: (head.x + feet.x - w) / 2, y: head.y, w, h };
}

const middle = (points: readonly (readonly [number, number])[]) => {
  const of = (i: 0 | 1) => {
    const all = points.map((p) => p[i]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  return { x: of(0), y: of(1) };
};

/** The berth board that is next to somebody, those of their own deck first. */
function nearestBoard(
  station: NonNullable<ReturnType<typeof hostedStation>>,
  spot: StationSpot,
) {
  const [near] = station.plan.fixtures
    .filter(({ kind }) => kind === "berth-board")
    .flatMap(({ wing, at, deck }) => {
      const frame = station.plan.wings.find(({ id }) => id === wing);
      if (!frame) return [];
      const [x, y] = wingToStation(frame, at);
      return [
        {
          ...{ x, y, deck },
          far:
            Math.hypot(x - spot.x, y - spot.y) + (deck === spot.deck ? 0 : 1e4),
        },
      ];
    })
    .sort((a, b) => a.far - b.far);
  return near && { x: near.x, y: near.y, deck: near.deck };
}

export function questLead(input: LeadInput): QuestLead {
  const { target, spot, ownShip, aboard, stations } = input;
  if (!target) return {};
  if (spot) {
    const station = hostedStation(spot.station);
    if (!station) return {};
    // What lies on another station is reached with the own ship.
    const place =
        target.kind === "station" && target.planId === station.plan.id
          ? target
          : undefined,
      ship = !place;
    // Without a berth there is no hatch to walk to: a shuttle goes from the nearest board.
    const board =
      ship && !ownShip && input.shuttle
        ? nearestBoard(station, spot)
        : undefined;
    if (ship && !ownShip && !board) return {};
    const person = place?.person
        ? npcPlaces(station).get(place.person)
        : undefined,
      point = place ? person : (ownShip ?? board),
      here = station.roomAt(spot.deck, spot.x, spot.y)?.id,
      goal = point
        ? station.roomAt(point.deck, point.x, point.y)?.id
        : place?.room,
      next =
        goal &&
        goal !== here &&
        !(person && canStartTalk(person, { ...spot, room: here }))
          ? stationNextStep(spot, goal, input.way)
          : undefined;
    if (next) {
      const { direction, ...step } = next;
      const room = station.plan.rooms.find((r) => r.id === goal);
      const label = direction
        ? direction.inside
          ? `Deck ${direction.deck}`
          : `${direction.kind === "lift" ? "Lift" : "Stairs"}, deck ${direction.deck}`
        : board
          ? "To the shuttle"
          : ship
            ? "To your ship"
            : room
              ? `To the ${nameText(room.name)}`
              : "Way through";
      return { deck: { ...step, label, waypoint: true, room: here } };
    }
    if (point) {
      const { x, y, deck } = point;
      return {
        deck: {
          x,
          y,
          deck,
          label: board ? "Shuttle" : ship ? "Your ship" : "Talk",
        },
      };
    }
    const room = goal ? station.rooms.get(goal) : undefined;
    // In the room itself nothing is left to point at.
    return room && here !== room.id
      ? {
          deck: { ...middle(room.polygon), deck: room.deck, label: "Go here" },
        }
      : {};
  }
  if (aboard) {
    const { helm, exit } = aboard;
    if (target.kind === "station" && exit?.planId === target.planId)
      return { deck: { x: exit.x, y: exit.y, label: "Way out" } };
    return helm ? { deck: { ...helm, label: "Helm" } } : {};
  }
  if (target.kind === "gun-platform")
    return input.platform
      ? { space: { ...input.platform, lines: ["Gun platform"] } }
      : {};
  if (target.kind === "field") {
    // The chart does not tell what a field holds. Whoever asks for ore means the rocks near them.
    const { fields = [] } = input,
      home = stations.find(({ planId }) => planId === target.planId),
      from = home ? middleOf(home) : input.ship;
    const [near] = fields
      .map(({ name, at: [x, y] }) => ({ x, y, lines: [nameText(name)] }))
      .sort((a, b) =>
        from
          ? Math.hypot(a.x - from.x, a.y - from.y) -
            Math.hypot(b.x - from.x, b.y - from.y)
          : 0,
      );
    return near ? { space: near } : {};
  }
  if (target.kind === "area" && target.systemId === input.systemId) {
    const { x, y, radiusM, name } = target,
      { ship } = input;
    // Inside there is nothing to point at: they have to look.
    return ship && Math.hypot(ship.x - x, ship.y - y) < radiusM
      ? {}
      : { space: { x, y, lines: [nameText(name), "Search this area"] } };
  }
  if (target.kind !== "station" && target.kind !== "area") return {};
  const row =
    target.kind === "station" &&
    stations.find(({ planId }) => planId === target.planId);
  if (row) return { space: { ...middleOf(row), lines: [nameText(row.name)] } };
  const [gate, ...more] = [...(input.gates ?? [])].filter(
    (g) => g.systemId === input.systemId,
  );
  return gate && !more.length
    ? { space: { x: gate.x, y: gate.y, lines: [nameText(gate.name)] } }
    : {};
}

/** The mark of the destination that a player set on the station map: door by door to that room, or to the
 * hatch of their ship. None where the followed quest leads to the same room, for it has a better one. */
export function chosenLead({
  spot,
  way,
  job,
  ownShip,
}: Pick<LeadInput, "spot" | "way" | "ownShip"> & {
  /** What the followed quest leads to. */
  job?: QuestTarget;
}): QuestLead["deck"] {
  const station = spot && hostedStation(spot.station);
  if (!station || !way) return undefined;
  const person =
      job?.kind === "station" && job.person
        ? npcPlaces(station).get(job.person)
        : undefined,
    jobRoom =
      job?.kind !== "station" || job.planId !== station.plan.id
        ? undefined
        : person
          ? station.roomAt(person.deck, person.x, person.y)?.id
          : job.room;
  if (!way.berth && jobRoom === way.to) return undefined;
  return questLead({
    ...{ spot, way, stations: [] },
    ...(way.berth
      ? { ownShip, target: { kind: "helm" } }
      : {
          target: { kind: "station", planId: station.plan.id, room: way.to },
        }),
  }).deck;
}
