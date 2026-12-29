/**
 * Walking, reach and shots on a compiled station. There is no station walker:
 * this only builds the `DeckCollisionFrame` and beam model that ships use.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  canOccupyDeck,
  type DeckColliderSegment,
  type DeckCollisionFrame,
  type DeckObstacle,
} from "./construction-collision";
import { stairProgress } from "./station-ways";
import { stationWaysOf, wingPlace } from "./station-ways-passages";
import { stairAxis, stairSolids, type StairLoad } from "./station-stairs";
import { gantryPace, stationGantries, type GantryModel } from "./gantry";
import {
  FLOOR_TOP_M,
  type BeamObject,
  beamHeightBand,
  type PrefabBeamModel,
} from "./prefab-beam";
import {
  STATION_BODY_RADIUS_M,
  STATION_WALL_HALF_M,
  stationDeckId,
  stationLinkKey,
  stationOpeningAlwaysOpen,
  stationToWing,
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
  type StationOpening,
  type StationPassages,
} from "./station-structure";

/** A frame around a point holds what is this near to its 1 m cell: enough for a
 * step (0.3 m, by a body 0.3 m wide) and to reach for something 1.8 m away. */
const REACH_M = 3;

interface Colliders {
  floors: StationPoint[][];
  segments: DeckColliderSegment[];
  obstacles: DeckObstacle[];
  /** Of the obstacles, made once: the frame is built again at every step of a door. */
  edges?: DeckColliderSegment[];
  fixed?: DeckColliderSegment[];
  openings: StationOpening[];
  links: { key: string; obstacle: DeckObstacle }[];
}
interface Index {
  plan: CompiledStation["plan"];
  revision: number;
  blockers: CompiledStationDeck["blockers"];
  whole: Colliders;
  cells: Map<string, Colliders>;
}
const indexes = {
  standing: new WeakMap<CompiledStationDeck, Index>(),
  crouched: new WeakMap<CompiledStationDeck, Index>(),
  loaded: new WeakMap<CompiledStationDeck, Index>(),
};

const obstacleEdges = (o: DeckObstacle): DeckColliderSegment[] =>
  o.vertices.map((a, i) => ({
    // The id format construction-collision uses to let a stuck body walk out.
    id: `obstacle:${JSON.stringify([o.id, i])}`,
    a,
    b: o.vertices[(i + 1) % o.vertices.length]!,
    halfWidthM: 0,
  }));
/** What a gantry has in the way, in the frame of the station. */
function gantrySegments(
  station: CompiledStation,
  { gantry }: GantryModel,
  segments: readonly DeckColliderSegment[],
): DeckColliderSegment[] {
  const wing = station.plan.wings.find(({ id }) => id === gantry.wing)!;
  return segments.map((s) => ({
    ...s,
    a: wingToStation(wing, s.a),
    b: wingToStation(wing, s.b),
  }));
}
const upstairs = new WeakMap<
  GantryModel,
  Pick<DeckCollisionFrame, "floors" | "segments">
>();
const paces = new WeakMap<
  CompiledStation,
  Map<number, DeckCollisionFrame["pace"]>
>();
/** How fast one walks on the stairs and ladders of the gantries of a deck, from the first step on. */
function gantryPaceOf(station: CompiledStation, deck: number, riding = false) {
  let known = paces.get(station);
  if (!known) paces.set(station, (known = new Map()));
  const key = deck * 2 + Number(riding);
  if (!known.has(key)) {
    const models = [...stationGantries(station.plan).values()]
      .filter(({ gantry }) => gantry.deck === deck && gantry.stairs.length)
      .map((model) => ({
        model,
        wing: station.plan.wings.find(({ id }) => id === model.gantry.wing)!,
      }));
    known.set(
      key,
      models.length
        ? (x, y) =>
            Math.min(
              ...models.map(({ model, wing }) =>
                gantryPace(model, ...stationToWing(wing, [x, y]), riding),
              ),
            )
        : undefined,
    );
  }
  return known.get(key);
}
/** The frame for somebody up on a gantry: its floors and rails, and nothing of the room below. */
function gantryFrame(station: CompiledStation, model: GantryModel) {
  let known = upstairs.get(model);
  if (!known) {
    const wing = station.plan.wings.find(({ id }) => id === model.gantry.wing)!;
    known = {
      floors: model.walk.floors.map(([x0, y0, x1, y1]) =>
        (
          [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ] as StationPoint[]
        ).map((p) => wingToStation(wing, p)),
      ),
      segments: gantrySegments(station, model, model.walk.segments),
    };
    upstairs.set(model, known);
  }
  return known;
}
function indexOf(
  station: CompiledStation,
  deck: CompiledStationDeck,
  load: StairLoad,
): Index {
  const known = indexes[station.plan.gantries?.length ? load : "standing"];
  let index = known.get(deck);
  if (
    index?.plan !== station.plan ||
    index.revision !== station.plan.revision ||
    index.blockers !== deck.blockers
  )
    known.set(
      deck,
      (index = {
        plan: station.plan,
        revision: station.plan.revision,
        blockers: deck.blockers,
        cells: new Map(),
        whole: {
          floors: deck.rooms.flatMap((room) => room.floors),
          segments: [
            ...deck.walls.map(({ id, a, b, kind }) => ({
              id,
              a,
              b,
              halfWidthM: kind === "rail" ? 0.05 : STATION_WALL_HALF_M,
            })),
            ...[...stationGantries(station.plan).values()]
              .filter(({ gantry }) => gantry.deck === deck.deck)
              .flatMap((model) =>
                gantrySegments(station, model, model.below[load]),
              ),
          ],
          obstacles: deck.blockers.map(
            ({ id, kind, polygon, heightM, notOver, runs }) => ({
              id,
              definitionId: kind,
              vertices: polygon,
              // A hole in the floor has no top. Without one nothing is climbed over.
              ...(heightM > 0 && !notOver && { topM: heightM }),
              ...(runs && { runs }),
            }),
          ),
          openings: deck.openings,
          links: deck.links.map((link) => ({
            key: stationLinkKey(link.id, deck.deck),
            obstacle: {
              id: `link:${link.id}`,
              definitionId: link.kind,
              vertices: link.polygon,
            },
          })),
        },
      }),
    );
  return index;
}
function near(index: Index, x: number, y: number): Colliders {
  const cx = Math.floor(x),
    cy = Math.floor(y),
    key = `${cx},${cy}`;
  let found = index.cells.get(key);
  if (found) return found;
  // Asked for every edge of the deck at each new cell: no lists made here.
  const touches = (points: readonly StationPoint[]) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, py] of points) {
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    return (
      x0 <= cx + 1 + REACH_M &&
      x1 >= cx - REACH_M &&
      y0 <= cy + 1 + REACH_M &&
      y1 >= cy - REACH_M
    );
  };
  const { whole } = index;
  found = {
    floors: whole.floors.filter(touches),
    segments: whole.segments.filter(({ a, b }) => touches([a, b])),
    obstacles: whole.obstacles.filter(({ vertices }) => touches(vertices)),
    openings: whole.openings.filter(({ a, b }) => touches([a, b])),
    links: whole.links.filter(({ obstacle }) => touches(obstacle.vertices)),
  };
  index.cells.set(key, found);
  return found;
}
/** `at` limits the frame to one walking step around that point. Without it the
 * frame holds the whole deck, for client prediction and long sight lines. */
export function stationDeckFrame(
  station: CompiledStation,
  stationId: string,
  deckNumber: number,
  passages: StationPassages,
  at?: { x: number; y: number },
  /** The link of who walks: on a gantry another floor and other rails count. */
  link = "",
  load: StairLoad = "standing",
): DeckCollisionFrame | undefined {
  const deck = station.decks.get(deckNumber);
  if (!deck) return undefined;
  const gantry = link ? stationGantries(station.plan).get(link) : undefined;
  if (gantry?.gantry.deck === deckNumber)
    return {
      shipId: stationId,
      deckId: stationDeckId(stationId, deckNumber),
      fingerprint: `${station.plan.id}@${station.plan.revision}`,
      elevationM: deck.elevationM,
      ...gantryFrame(station, gantry),
      pace: gantryPaceOf(station, deckNumber, true),
      obstacles: [],
    };
  const index = indexOf(station, deck, load),
    part = at ? near(index, at.x, at.y) : index.whole;
  const extra = passages.extra?.(deckNumber, at, link, load),
    stairs = extra?.pace,
    gantries = gantryPaceOf(station, deckNumber);
  // Ask the live passages on every sweep. In a cell without any extra geometry
  // the fixed walls and obstacle edges can keep their collision bounds.
  const fixed =
    !part.openings.length &&
    !part.links.length &&
    !extra?.obstacles?.length &&
    !extra?.segments?.length;
  const edges = (part.edges ??= part.obstacles.flatMap(obstacleEdges));
  const more = fixed
    ? []
    : [
        ...part.links
          .filter(({ key }) => !passages.ownLinks && !passages.links?.has(key))
          .map(({ obstacle }) => obstacle),
        ...(extra?.obstacles ?? []),
      ];
  return {
    shipId: stationId,
    deckId: stationDeckId(stationId, deckNumber),
    fingerprint: `${station.plan.id}@${station.plan.revision}`,
    elevationM: deck.elevationM,
    floors: extra?.floors?.length
      ? [...part.floors, ...extra.floors]
      : part.floors,
    obstacles: more.length ? [...part.obstacles, ...more] : part.obstacles,
    segments: fixed
      ? (part.fixed ??= edges.length
          ? [...part.segments, ...edges]
          : part.segments)
      : [
          ...part.segments,
          ...(extra?.segments ?? []),
          ...part.openings
            .filter(
              (o) =>
                !stationOpeningOpen(o, passages) &&
                !(passages.ownDoors && o.passable && o.kind !== "berth"),
            )
            .map(({ id, a, b }) => ({
              id: `opening:${id}`,
              a,
              b,
              halfWidthM: STATION_WALL_HALF_M,
            })),
          ...edges,
          ...more.flatMap(obstacleEdges),
        ],
    pace:
      stairs && gantries
        ? (x, y) => Math.min(stairs(x, y), gantries(x, y))
        : (stairs ?? gantries),
  };
}
export const stationOpeningOpen = (
  opening: Pick<StationOpening, "id" | "kind" | "passable">,
  passages: StationPassages,
) =>
  opening.passable &&
  (stationOpeningAlwaysOpen(opening.kind) || passages.doors.has(opening.id));

type FlightGroups = NonNullable<PrefabBeamModel["groups"]>;
const metal = new WeakMap<CompiledStationDeck, FlightGroups>();
function stairCover(station: CompiledStation, deck: CompiledStationDeck) {
  const known = metal.get(deck);
  if (known) return known;
  const parts: FlightGroups = [];
  function add(id: string, wingId: string, base: number) {
    const wing = station.plan.wings.find((w) => w.id === wingId)!;
    const objects: BeamObject[] = [],
      bounds: [number, number, number, number] = [
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
      ];
    parts.push({ objects, bounds });
    return (
      points: StationPoint[],
      bottom: number,
      top: number,
      slope?: number,
    ) => {
      const polygon = points.map((p) => wingToStation(wing, p));
      for (const [x, y] of polygon) {
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
      const obj: BeamObject = {
        id: "stair:" + id + ":" + objects.length,
        polygon,
        z: [FLOOR_TOP_M + base + bottom, FLOOR_TOP_M + base + top],
      };
      if (slope) {
        const dx = polygon[3][0] - polygon[0][0],
          dy = polygon[3][1] - polygon[0][1],
          k = slope / Math.hypot(dx, dy);
        obj.incline = [dx * k, dy * k];
      }
      objects.push(obj);
    };
  }
  const ways = stationWaysOf(station);
  for (const {
    link,
    lower,
    upper,
    rise,
    run,
    margins,
  } of ways.stairs.values()) {
    if (deck.deck !== lower && deck.deck !== upper) continue;
    stairSolids(
      link.rect,
      link.up!,
      rise,
      run,
      false,
      add(link.id, link.wing, deck.deck === lower ? 0 : -rise),
      margins,
    );
  }
  for (const { gantry } of ways.gantries.values()) {
    if (gantry.deck !== deck.deck) continue;
    for (const { rect, up, kind } of gantry.stairs)
      if (kind !== "ladder")
        stairSolids(
          rect,
          up,
          gantry.heightM,
          stairAxis(rect, up).run,
          true,
          add(gantry.id, gantry.wing, 0),
        );
  }
  metal.set(deck, parts);
  return parts;
}

/** Handheld shots stop at full-height walls and closed doors, and at fixtures
 * tall enough to reach the ray. Rails and holes let them through. */
export function stationBeamModel(
  station: CompiledStation,
  deckNumber: number,
  passages: StationPassages,
  /** How high over the floor of the deck the shot begins: what is lower does not stop it. */
  fromM = 0,
): PrefabBeamModel | undefined {
  const deck = station.decks.get(deckNumber);
  if (!deck) return undefined;
  const segment = (id: string, a: StationPoint, b: StationPoint) => ({
    id,
    kind: "wall" as const,
    a,
    b,
    halfM: STATION_WALL_HALF_M,
  });
  return {
    prefabId: station.plan.id,
    segments: [
      ...deck.walls
        .filter(({ kind }) => kind !== "rail")
        .map(({ id, a, b, glass }) =>
          glass
            ? { ...segment(id, a, b), kind: "glass" as const }
            : segment(id, a, b),
        ),
      ...deck.openings
        .filter((o) => !stationOpeningOpen(o, passages))
        .map(({ id, a, b, kind }) =>
          kind === "window"
            ? {
                ...segment(id, a, b),
                kind: "glass" as const,
                brokenWindow: passages.doors.has(id),
              }
            : segment(id, a, b),
        ),
    ],
    objects: deck.blockers
      .filter(({ heightM }) => heightM > fromM)
      .map(({ id, polygon, heightM }) => ({
        id,
        polygon,
        z: beamHeightBand(heightM),
      })),
    groups: stairCover(station, deck),
    hull: [],
    bow: [],
    bounds: [-512, -512, 512, 512],
  };
}

/** Less than the thinnest wall and a body together: nobody comes out on the other side of one. */
const OUT_OF_WALL_M = 0.2;
/** Where a body that overlaps a wall by a little comes free, or undefined. A door or a rail
 * that was moved in an update may stand where somebody already was, and no step begins inside a wall. */
export function outOfWall(
  frame: DeckCollisionFrame,
  [x, y]: StationPoint,
): StationPoint | undefined {
  for (let far = 0.025; far <= OUT_OF_WALL_M; far += 0.025)
    for (let n = 0; n < 16; n++) {
      const position: StationPoint = [
        x + far * Math.cos((n * Math.PI) / 8),
        y + far * Math.sin((n * Math.PI) / 8),
      ];
      if (
        canOccupyDeck(
          frame,
          { shipId: frame.shipId, deckId: frame.deckId, position },
          STATION_BODY_RADIUS_M,
        )
      )
        return position;
    }
  return undefined;
}

/** Unlike walking, being placed on a floor or standing up there has
 * no initial point outside the solid part of a flight. */
export function stationHeadroom(
  station: CompiledStation,
  at: { deck: number; x: number; y: number },
  load: StairLoad = "standing",
  radius = STATION_BODY_RADIUS_M,
) {
  return stationSupport(station, at, load, radius) === true;
}
/** A free floor wins over any flight above it. Only an explicit placement
 * on the low steps or at the upper opening can start on a tread. */
function stationSupport(
  station: CompiledStation,
  at: { deck: number; x: number; y: number },
  load: StairLoad,
  radius: number,
) {
  const ways = stationWaysOf(station);
  if (!ways.stairs.size && !ways.gantries.size) return true;
  const place = wingPlace(station, at);
  if (!place) return true;
  const { wing, deck, x, y } = place;
  for (const stair of ways.decks.get(wing + ":" + deck)?.stairs ?? []) {
    const lower = stair.lower === deck;
    if (lower && stair.ground[load].fits(x, y, radius)) continue;
    const [a, b, c, d] = stair.link.rect;
    if (x < a || x > c || y < b || y > d) {
      if (lower) return false;
      continue;
    }
    // A crate or a taller stance cannot turn a crouching place into a shortcut up.
    if (lower && stair.ground.crouched.fits(x, y, radius)) return false;
    const progress = stairProgress(stair, x, y);
    if (deck !== (progress < 0.5 ? stair.lower : stair.upper)) return false;
    return {
      linkId: stair.link.id,
      z: station.decks.get(stair.lower)!.elevationM + progress * stair.rise,
    };
  }
  for (const model of ways.gantriesOn.get(wing + ":" + deck) ?? []) {
    // A placement has no entry step to put it on a ladder or low bridge.
    const { gantry } = model;
    for (const {
      kind,
      rect: [a, b, c, d],
    } of gantry.stairs)
      if (
        (kind === "ladder" || gantry.heightM < 3) &&
        x >= a &&
        x <= c &&
        y >= b &&
        y <= d
      )
        return false;
    for (const ground of model.clearances)
      if (!ground[load].fits(x, y, radius)) return false;
  }
  return true;
}

/** A free place to stand within three rings of a point, for arrivals. */
export function freeStationSpot(
  station: CompiledStation,
  stationId: string,
  deck: number,
  passages: StationPassages,
  center: { x: number; y: number },
  taken: (x: number, y: number, z?: number) => boolean = () => false,
  placement?: { load: StairLoad },
): { x: number; y: number; tread?: { linkId: string; z: number } } | undefined {
  for (let ring = 0; ring <= 6; ring++)
    for (let n = 0; n < (ring ? 8 : 1); n++) {
      const x = center.x + ring * 0.75 * Math.cos((n * Math.PI) / 4),
        y = center.y + ring * 0.75 * Math.sin((n * Math.PI) / 4);
      const support = stationSupport(
        station,
        { deck, x, y },
        placement?.load ?? "standing",
        STATION_BODY_RADIUS_M,
      );
      if (!support || (support !== true && (!placement || ring))) continue;
      const tread = support === true ? undefined : support;
      const frame = stationDeckFrame(
        station,
        stationId,
        deck,
        passages,
        { x, y },
        tread?.linkId,
        placement?.load,
      );
      if (
        frame &&
        !taken(x, y, tread?.z) &&
        canOccupyDeck(
          frame,
          { shipId: stationId, deckId: frame.deckId, position: [x, y] },
          STATION_BODY_RADIUS_M,
        )
      )
        return tread ? { x, y, tread } : { x, y };
    }
  return undefined;
}

/** Reach of a door sensor, from the opening to the middle of a body. Longer than on a ship
 * (`AUTO_DOOR_APPROACH_M`, 1.7 m): the leaves are wider and the halls larger, so they need more time
 * to be out of the way of somebody who runs (#737). */
export const STATION_DOOR_SENSE_M = 2.2;
/** Doors with a person at them. Client and server derive the same set from the
 * same positions until doors have live state of their own. */
export function doorsNearPeople(
  station: CompiledStation,
  people: Iterable<{ deck: number; x: number; y: number }>,
): ReadonlySet<string> {
  const doors = new Set<string>();
  for (const { deck, x, y } of people)
    for (const { id, kind, passable, a, b } of station.decks.get(deck)
      ?.openings ?? []) {
      // A hatch to space is never opened by walking up to it.
      if (!passable || kind === "berth" || stationOpeningAlwaysOpen(kind))
        continue;
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        t = Math.max(
          0,
          Math.min(
            1,
            ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy),
          ),
        );
      if (
        Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) <= STATION_DOOR_SENSE_M
      )
        doors.add(id);
    }
  return doors;
}
