/**
 * A station plan compiled once per revision into what the server and the client
 * both need: walls and openings per deck, room lookup, blockers and the outside
 * edge. Pure; no live state. Every position is in the ONE station frame in
 * metres (+X east, +Y north), also inside a turned wing, so nobody changes
 * coordinates when they walk through a joint.
 */
import { HOME_PAD_PLAN } from "@sidereal/content/home-pad";
import { workSize } from "./station-work";
import { rockDistanceM } from "./station-rock";
import { overheadBlockers } from "./gantry";
import { hearPeople } from "@sidereal/content/npcs";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationPeople } from "@sidereal/content/station-posts";
import {
  prepareShopOffers,
  STATION_SHOPS,
} from "@sidereal/content/station-shops";
import {
  STATION_NAME,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  NELCYNDA_PLAN,
  NELCYNDA_V2,
  recordStationBaseRevision,
  type StationFixture,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
  NELCYNDA_FURNISH,
  NELCYNDA_FURNISH_V2,
  HOME_PAD_FURNISH,
  type StationFurnish,
  STATION_FURNISH_NOT_OVER,
  STATION_FURNISH_RUNS,
} from "@sidereal/content/station-furnish";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import type { DeckObstacle } from "./construction-collision";
import {
  SIGN_POST_HALF_M,
  compileStationShellSteps,
  rectsWithout,
  stationRectCorners as corners,
  stationToWing,
  wingToStation,
  type CompiledStation,
  type StationOpening,
  type StationPassages,
} from "./station-structure-core";

export {
  BERTH_HATCH_M,
  SIGN_POST_HALF_M,
  STATION_BODY_RADIUS_M,
  STATION_WALL_HALF_M,
  berthFrameCore,
  compileStationShell,
  compileStationShellSteps,
  rectsWithout,
  stationDeckElevation,
  stationDockDeck,
  stationRectCorners,
  stationToWing,
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
  type CompiledStationRoom,
  type StationBlocker,
  type StationBoundaryKind,
  type StationLinkArea,
  type StationLocation,
  type StationOpening,
  type StationPassages,
  type StationWall,
} from "./station-structure-core";

export const stationLinkKey = (linkId: string, deck: number) =>
  `${linkId}@${deck}`;
export const CLOSED_PASSAGES: StationPassages = { doors: new Set() };
/** The same passages with more things standing on the floor. */
export const withStationObstacles = (
  passages: StationPassages,
  standing: (deck: number) => DeckObstacle[],
): StationPassages => ({
  ...passages,
  extra: (deck, at, link, load) => {
    const more = passages.extra?.(deck, at, link, load);
    return {
      ...more,
      obstacles: [...(more?.obstacles ?? []), ...standing(deck)],
    };
  },
});
export const stationOpeningAlwaysOpen = (kind: StationOpening["kind"]) =>
  kind === "arch" || kind === "counter" || kind === "joint";

/** The deck string used in every shared row: crew, shots, ground items. In a hangar that each ship has
 * for itself it names the ship as well, so nothing there is ever on the same deck as somewhere else. */
export const stationDeckId = (stationId: string, deck: number, hangarId = "") =>
  `${stationId}/deck-${deck}${hangarId ? `/of-${hangarId}` : ""}`;
/** The deck of a visit, as every shared row names it. */
export const visitDeckId = (visit: {
  stationId: string;
  deck: number;
  hangarId?: string;
}) => stationDeckId(visit.stationId, visit.deck, visit.hangarId);
export function readStationDeckId(id: string) {
  const match = /^(.{1,120}?)\/deck-(-?[0-9]{1,2})(?:\/of-(.{1,120}))?$/.exec(
    id,
  );
  return match
    ? {
        stationId: match[1]!,
        deck: Number(match[2]),
        hangarId: match[3] ?? "",
      }
    : undefined;
}

/** Round things, as a polygon of twelve sides. */
const circle = (r: number): StationPoint[] =>
  Array.from({ length: 12 }, (_, i) => {
    const a = ((i + 0.5) * Math.PI) / 6;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });

/** Footprint (w, d) and height of each fixture kind that has none in the plan. */
const FIXTURE_SIZE: Record<string, [number, number, number]> = {
  "armoury-crate": [1.4, 0.9, 1.1],
  "kiosk-shop": [3, 3, 2.8],
  "map-kiosk": [0.8, 0.8, 2],
  "drone-dock": [1.6, 1.6, 1.2],
};
/** Size of a fixture that people walk around. Undefined: nothing in the way. */
export const stationFixtureSize = (fixture: StationFixture) =>
  fixture.size ?? FIXTURE_SIZE[fixture.kind] ?? workSize(fixture);
/** Metres from somebody to the casing of a fixture on their deck. */
export function stationFixtureGapM(
  plan: StationPlan,
  fixture: StationFixture,
  spot: { deck: number; x: number; y: number },
) {
  const wing = plan.wings.find(({ id }) => id === fixture.wing);
  if (!wing || fixture.deck !== spot.deck) return Infinity;
  const here = stationToWing(wing, [spot.x, spot.y]),
    turn = ((fixture.rotationDeg ?? 0) * Math.PI) / 180,
    dx = here[0] - fixture.at[0],
    dy = here[1] - fixture.at[1],
    [w, d] = stationFixtureSize(fixture) ?? [0, 0];
  return Math.hypot(
    Math.max(0, Math.abs(dx * Math.cos(turn) + dy * Math.sin(turn)) - w / 2),
    Math.max(0, Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) - d / 2),
  );
}

export function compileStation(
  plan: StationPlan,
  furnish?: StationFurnish,
): CompiledStation {
  const work = compileSteps(plan, furnish);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** The synchronous simulation and a travelling client's idle work use the same compiler. */
function* compileSteps(
  plan: StationPlan,
  furnish?: StationFurnish,
): Generator<void, CompiledStation> {
  const { station, wings, decks } = yield* compileStationShellSteps(
    plan,
    furnish,
  );
  for (const room of plan.rooms)
    if (room.kind === "void") {
      // A stair or lift that ends in the void has its own floor there.
      const landings = plan.links
        .filter(
          (link) =>
            link.wing === room.wing &&
            link.stops.some(({ deck }) => deck === room.deck),
        )
        .map(({ rect }) => rect);
      rectsWithout(room.rect, landings).forEach((rect, i) =>
        decks.get(room.deck)!.blockers.push({
          id: `${room.id}:${i}`,
          deck: room.deck,
          room: room.id,
          kind: "void",
          polygon: corners(rect).map((p) =>
            wingToStation(wings.get(room.wing)!, p),
          ),
          heightM: 0,
        }),
      );
    }
  for (const fixture of plan.fixtures) {
    yield;
    for (const [i, [x, y]] of (fixture.posts ?? []).entries())
      decks.get(fixture.deck)!.blockers.push({
        id: `${fixture.id}:post-${i + 1}`,
        deck: fixture.deck,
        room: fixture.room,
        kind: "sign-post",
        heightM: 2.6,
        polygon: corners([
          x - SIGN_POST_HALF_M,
          y - SIGN_POST_HALF_M,
          x + SIGN_POST_HALF_M,
          y + SIGN_POST_HALF_M,
        ]).map((p) => wingToStation(wings.get(fixture.wing)!, p)),
      });
    // The server installs a real line, with its own collision, at this mark.
    if (fixture.kind === "work-machine") continue;
    const size = stationFixtureSize(fixture);
    if (!size) continue;
    const wing = wings.get(fixture.wing)!,
      turn = (fixture.rotationDeg * Math.PI) / 180,
      c = Math.cos(turn),
      s = Math.sin(turn),
      [w, d, heightM] = size;
    decks.get(fixture.deck)!.blockers.push({
      id: fixture.id,
      deck: fixture.deck,
      room: fixture.room,
      kind: fixture.kind,
      heightM: heightM + (fixture.raisedM ?? 0),
      polygon: (fixture.kind === "tree"
        ? circle(w / 2)
        : corners([-w / 2, -d / 2, w / 2, d / 2])
      ).map(([x, y]) =>
        wingToStation(wing, [
          fixture.at[0] + c * x - s * y,
          fixture.at[1] + s * x + c * y,
        ]),
      ),
    });
  }
  // Legs, pillars and columns of what hangs overhead (#1823).
  yield;
  for (const { id, wing, deck, room, boxes } of overheadBlockers(plan)) {
    yield;
    boxes.forEach(({ rect, heightM }, i) =>
      decks.get(deck)!.blockers.push({
        id: `${id}:leg-${i}`,
        deck,
        room,
        kind: "overhead",
        heightM,
        polygon: corners(rect).map((p) => wingToStation(wings.get(wing)!, p)),
      }),
    );
  }
  for (const [id, boxes] of Object.entries(furnish?.blockers ?? {})) {
    yield;
    const room = plan.rooms.find((spec) => spec.id === id);
    if (!room) continue;
    const wing = wings.get(room.wing)!,
      rows = furnish!.rooms[id] ?? [],
      kept = rows.filter(([piece]) => piece in STATION_FURNISH_NOT_OVER),
      belts = rows.filter(([piece]) => STATION_FURNISH_RUNS.has(piece));
    boxes.forEach(([x, y, w, d, heightM, turnDeg = 0], i) => {
      const c = Math.cos((turnDeg * Math.PI) / 180),
        s = Math.sin((turnDeg * Math.PI) / 180),
        here = (row: (typeof rows)[number]) =>
          Math.hypot(row[1] - x, row[2] - y) < 0.05;
      decks.get(room.deck)!.blockers.push({
        id: `${id}:furnish:${i}`,
        deck: room.deck,
        room: id,
        kind: "furnish",
        heightM,
        ...(kept.some(here) && { notOver: true }),
        ...(belts.some(here) && { runs: true }),
        polygon: corners([-w / 2, -d / 2, w / 2, d / 2]).map(([u, v]) =>
          wingToStation(wing, [x + c * u - s * v, y + s * u + c * v]),
        ),
      });
    });
  }
  // What a shop needs besides the furniture above: its person, and all of its
  // shelves on a station without a furniture list.
  for (const shop of STATION_SHOPS) {
    yield;
    if (shop.planId !== plan.id || !("room" in shop.place)) continue;
    yield* prepareShopOffers(shop);
    const layout = shopLayout({ plan, furnish }, shop);
    for (const piece of layout?.pieces ?? []) {
      if (piece.placed) continue;
      const turn = (piece.rotationDeg * Math.PI) / 180,
        c = Math.cos(turn),
        s = Math.sin(turn),
        [w, d, heightM] = piece.size;
      decks.get(layout!.deck)!.blockers.push({
        id: `shop:${piece.id}`,
        deck: layout!.deck,
        room: layout!.rooms[0]!,
        kind: `shop-${piece.kind}`,
        heightM,
        polygon: corners([-w / 2, -d / 2, w / 2, d / 2]).map(([x, y]) =>
          wingToStation(wings.get(layout!.wing)!, [
            piece.at[0] + c * x - s * y,
            piece.at[1] + s * x + c * y,
          ]),
        ),
      });
    }
  }

  // People at their posts (#877). Guards look like guards, but what a camera or
  // drone sees past them must not depend on who stands there.
  yield;
  for (const { id, place, round } of stationPeople(plan).posts) {
    yield;
    // Who has a round is not there all day.
    if (round || "seat" in place) continue;
    const [x, y] = place.at,
      room = station.roomAt(place.deck, x, y);
    if (!room) continue;
    decks.get(place.deck)!.blockers.push({
      id: `post:${id}`,
      deck: place.deck,
      room: room.id,
      kind: "post",
      heightM: 0,
      polygon: corners([-0.25, -0.25, 0.25, 0.25]).map(([u, v]) => [
        x + u,
        y + v,
      ]),
    });
  }
  return station;
}

/** Which plan a hosted station uses. Players will change the plan of their own
 * station, so the station is part of the question. */
export interface StationPlanRef {
  stationId: string;
  planId: string;
  planRevision: number;
}
/** Finds a plan document. Called once per station and revision while it is in
 * use, so it may read a table and parse text. */
export type StationPlanSource = (
  ref: StationPlanRef,
) => StationPlanDocument | undefined;
export interface StationPlanDocument {
  plan: StationPlan;
  furnish?: StationFurnish;
}

/** Plans that ship with the game. */
export const PINNED_STATION_PLANS: readonly StationPlanDocument[] = [
  { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
  { plan: NELCYNDA_PLAN, furnish: NELCYNDA_FURNISH },
  { plan: TUMBE_PLAN, furnish: TUMBE_FURNISH },
  ...Object.values(GATE_LOOKS).map(({ plan }) => ({ plan })),
];
const registeredPlans = new Map<string, StationPlanDocument>();

/** Discard a client-loaded plan and all of its room patches on a change of reader. */
export function forgetPublishedStationPlan(key: string) {
  if (!registeredPlans.delete(key)) return;
  for (const cached of byStation.keys())
    if (cached.endsWith("|" + key)) byStation.delete(cached);
}

/** Registers a runtime-published station plan document for client-side `hostedStation` lookups. */
export function registerStationPlanDocument(doc: StationPlanDocument): void {
  const baseRev = doc.plan.baseRevision;
  if (baseRev !== undefined) {
    recordStationBaseRevision(doc.plan.id, doc.plan.revision, baseRev);
  }
  const key = `${doc.plan.id}@${doc.plan.revision}`;
  registeredPlans.set(key, doc);
  for (const cached of [...byStation.keys()]) {
    if (cached.endsWith(`|${key}`)) byStation.delete(cached);
  }
}

/** Registers a published station plan, inheriting furnishing and revision-keyed fallbacks from its shipped base revision. */
export function registerPublishedStationPlan(
  plan: StationPlan,
  baseRevision?: number,
): void {
  const baseRev = baseRevision ?? plan.baseRevision ?? 1;
  const normalized: StationPlan =
    plan.baseRevision === baseRev ? plan : { ...plan, baseRevision: baseRev };
  hearPeople(normalized);
  registerStationPlanDocument({
    plan: normalized,
    furnish: furnishOf(normalized),
  });
}

/** True when this plan revision is already available locally (shipped or registered). */
export const hasStationPlan = (planId: string, revision: number): boolean =>
  !!pinnedStationPlan(planId, revision);

/** An older revision that no longer ships loads as the one that does: a station that was saved with it
 * still stands, and people on it still have a floor. */
export const pinnedStationPlan = (
  planId: string,
  revision: number,
): StationPlanDocument | undefined =>
  (planId === HOME_PAD_PLAN.id && revision === HOME_PAD_PLAN.revision
    ? { plan: HOME_PAD_PLAN, furnish: HOME_PAD_FURNISH }
    : undefined) ??
  registeredPlans.get(`${planId}@${revision}`) ??
  (planId === NELCYNDA_V2.id && revision === NELCYNDA_V2.revision
    ? { plan: NELCYNDA_V2, furnish: NELCYNDA_FURNISH_V2 }
    : undefined) ??
  PINNED_STATION_PLANS.find(
    ({ plan }) => plan.id === planId && plan.revision >= revision,
  );

const furnished = new WeakMap<StationPlan, StationFurnish>();
/** The furniture of a plan that was made in the game: what ships with the plan it
 * came from, and its own rooms in place of those (#876). */
export function furnishOf(plan: StationPlan): StationFurnish | undefined {
  const shipped = pinnedStationPlan(
      plan.id,
      plan.baseRevision ?? plan.revision,
    )?.furnish,
    { furnish: own } = plan;
  if (!own) return shipped;
  let all = furnished.get(plan);
  if (!all) {
    const { rooms, blockers, hung, high, goods } = shipped ?? {};
    all = {
      ...shipped,
      schema: "sidereal.station-furnish/1",
      plan: plan.id,
      revision: plan.revision,
      rooms: { ...rooms, ...own.rooms },
      blockers: { ...blockers, ...own.blockers },
      hung: { ...hung, ...own.hung },
      high: { ...high, ...own.high },
      goods: { ...goods, ...own.goods },
    };
    furnished.set(plan, all);
  }
  return all;
}

const byPlan = new WeakMap<StationPlan, CompiledStation | "broken">();
const byStation = new Map<string, CompiledStation | "broken">();
/** Warm only an existing public plan. Abandoning an iterator publishes nothing.
 * Immediate requests can still build at once, and then win the cache race. */
export function* prepareStationPlan(ref: StationPlanRef): Generator<void> {
  const document = pinnedStationPlan(ref.planId, ref.planRevision);
  if (!document || byPlan.has(document.plan)) return;
  const { plan, furnish } = document;
  const work = compileSteps(plan, furnish);
  try {
    while (!byPlan.has(plan)) {
      const step = work.next();
      if (step.done) {
        byPlan.set(plan, step.value);
        return;
      }
      yield;
    }
  } catch {
    // An invalid revision must not prevent a later corrected plan from loading.
    byPlan.set(plan, "broken");
  }
}
const homeNames = new Map<string, string>();
/** What the owner calls a station that they built. Its signs and its roof say it from the next look on;
 * walls, rooms and ways stay those that every station of the plan shares. */
export function nameHomeStations(
  rows: Iterable<{ stationId: string; planId: string; name: string }>,
) {
  for (const { stationId, planId, name: full } of rows) {
    if (planId !== HOME_PAD_PLAN.id) continue;
    // The list of stations tells the hangar from its core by this ending.
    const name = full.replace(/ · Hangar$/, "");
    if (homeNames.get(stationId) === name) continue;
    homeNames.set(stationId, name);
    for (const key of [...byStation.keys()])
      if (key.startsWith(`${stationId}|`)) byStation.delete(key);
  }
}
export const homeStationName = (stationId: string) => homeNames.get(stationId);
function named(station: CompiledStation, stationId: string): CompiledStation {
  const { plan } = station;
  if (!plan.home) return station;
  const name = homeNames.get(stationId) ?? plan.name;
  return {
    ...station,
    plan: {
      ...plan,
      name,
      fixtures: plan.fixtures.map((f) =>
        f.text === STATION_NAME ? { ...f, text: name } : f,
      ),
    },
  };
}
/** Enough for every station of a system; an old revision falls out. */
const STATIONS_KEPT = 64;
/**
 * The compiled layout of a hosted station, built once per plan revision.
 * Undefined when nobody has the plan or it cannot be built: one bad plan never
 * stops the world. On the server ask `stationStructureFor`, which also reads
 * plans from the database.
 */
export function hostedStation(
  ref: StationPlanRef,
  source?: StationPlanSource,
): CompiledStation | undefined {
  const key = `${ref.stationId}|${ref.planId}@${ref.planRevision}`;
  let station = byStation.get(key);
  if (!station) {
    const document =
      source?.(ref) ?? pinnedStationPlan(ref.planId, ref.planRevision);
    if (!document) return undefined;
    const { plan, furnish } = document;
    station = byPlan.get(plan);
    if (!station) {
      try {
        station = compileStation(plan, furnish);
      } catch {
        station = "broken";
      }
      byPlan.set(plan, station);
    }
    if (station !== "broken") station = named(station, ref.stationId);
    if (byStation.size >= STATIONS_KEPT)
      byStation.delete(byStation.keys().next().value!);
    byStation.set(key, station);
  }
  return station === "broken" ? undefined : station;
}
/** The compiled layout of a plan that ships with the game. */
export const stationStructure = (planId: string, revision: number) =>
  hostedStation({ stationId: "", planId, planRevision: revision });

/** How near a ship must be to send someone over, until docking replaces it. */
export const STATION_ENTRY_RANGE_M = 250;
/** Metres from a world point to a placed station, 0 when over its rooms or the rock round them. */
export function stationDistanceM(
  host: StationPlanRef & { x: number; y: number; heading: number },
  point: { x: number; y: number },
  station = hostedStation(host),
) {
  if (!station) return Infinity;
  const c = Math.cos(host.heading),
    s = Math.sin(host.heading),
    dx = point.x - host.x,
    dy = point.y - host.y,
    at: StationPoint = [dx * c + dy * s, dy * c - dx * s];
  return Math.min(
    rockDistanceM(station.plan, at),
    ...station.plan.wings.map((wing) => {
      const [x, y] = stationToWing(wing, at),
        [x0, y0, x1, y1] = wing.bounds;
      return Math.hypot(
        Math.max(x0 - x, 0, x - x1),
        Math.max(y0 - y, 0, y - y1),
      );
    }),
  );
}
