/**
 * (#3338) The common list of glass that breaks, as this package draws it: what stands under a pane, how far its pieces
 * get and on which side. The rules say which panes there are and how they are now (`@sidereal/sim/breakable-glass`).
 */
import { MODEL_GLASS } from "@sidereal/content/model-glass";
import { stationFurnishWalls } from "@sidereal/content/station-furnish";
import {
  glassOfScreen,
  shipGlassLookup,
  stationGlassLookup,
  type BreakableGlass,
  type GlassUse,
} from "@sidereal/sim/breakable-glass";
import {
  shipPageScreens,
  stationPageScreens,
  type PageScreenPlace,
} from "@sidereal/sim/page-screens";
import { FLOOR_TOP_M } from "@sidereal/sim/prefab-beam";
import type { CompiledStation } from "@sidereal/sim/station-structure-core";
import { stationToWing } from "@sidereal/sim/station-structure";
import { stairCount, type StationStair } from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { paneBetween } from "./from-server";
import type { ShipPlan } from "./on-scene";
import type { Pane } from "./panes";

type Place = Omit<
  Pane,
  "id" | "on" | "room" | "middle" | "way" | "half" | "low" | "high"
>;
/** So near stands what holds the glass, and so far past its ends its pieces may roll. Glass that is so thin and stands
 * so near to other glass has a hole that is just as thin. */
const PLACES: Readonly<Record<Exclude<GlassUse, "window">, Place>> = {
  rail: { kind: "tempered", clearM: [0.1, 0.1], pastM: [0.6, 0.6] },
  stair: { kind: "tempered", clearM: [0.1, 0.1], pastM: [0.5, 0.5] },
  // The posts of the shaft stand at both ends.
  lift: { kind: "tempered", clearM: [0.12, 0.12], pastM: [-0.05, -0.05] },
  door: { kind: "tempered", clearM: [0.08, 0.08], pastM: [0.25, 0.25] },
  divider: { kind: "tempered", clearM: [0.08, 0.08], pastM: [0.3, 0.3] },
  case: {
    ...{ kind: "tempered", front: true },
    ...{ clearM: [0.14, 0], pastM: [0.25, 0.25] },
  },
  screen: {
    ...{ kind: "screen", front: true },
    ...{ clearM: [0.05, 0], pastM: [0.3, 0.3] },
  },
};
const EXACT_M = 0.04;

/** A pane of the list where it stands. */
export function paneOfGlass(
  glass: BreakableGlass,
  /** `floor`: the height of its deck in the ship or station. */
  { on, floor }: { on: string; floor: number },
  more: Partial<Pane> = {},
): Pane | undefined {
  if (glass.use === "window") return;
  const { id, room, a, b, riseM = 0, leanDeg, dropM, faces } = glass;
  return {
    ...paneBetween(a, b, {
      ...{ id, on, room: `d${glass.deck}:${room}`, floor },
      ...PLACES[glass.use],
      low: glass.low + riseM / 2,
      high: glass.high + riseM / 2,
    }),
    ...{ use: glass.use, exactM: EXACT_M, riseM, leanDeg, dropM, faces },
    ...(glass.use === "screen" &&
      !glass.shows && {
        paint: true,
        tallM:
          (glass.high - glass.low) / Math.cos(((leanDeg ?? 0) * Math.PI) / 180),
      }),
    ...more,
  };
}

/** The steps beside a pane, for its pieces to lie on: on which side of it they are, and how they climb along it. */
function stepsBeside(
  station: CompiledStation,
  { link, run, rise, lower, margins }: StationStair,
  glass: BreakableGlass,
): Pick<Pane, "steps"> {
  const wing = station.plan.wings.find(({ id }) => id === link.wing),
    [x0, y0, x1, y1] = link.rect;
  if (!wing || !link.up) return {};
  const upright = link.up === "n" || link.up === "s",
    /** Metres from the foot of the stair, and from the middle of its steps. */
    from = (p: readonly [number, number]) => {
      const [x, y] = stationToWing(wing, [p[0], p[1]]);
      return {
        n: y - y0,
        e: x - x0,
        s: y1 - y,
        w: x1 - x,
      }[link.up!];
    },
    across = (p: readonly [number, number]) => {
      const [x, y] = stationToWing(wing, [p[0], p[1]]),
        [u, u0, u1] = upright ? [x, x0, x1] : [y, y0, y1];
      return u - (u0 + margins[0] + u1 - margins[1]) / 2;
    },
    [a, b] = [from(glass.a), from(glass.b)],
    long = Math.hypot(glass.b[0] - glass.a[0], glass.b[1] - glass.a[1]) || 1,
    riserM = rise / stairCount(rise),
    // Is somebody to the right of a to b nearer to the middle of the stair?
    beside = (sign: number): [number, number] => [
      (glass.a[0] + glass.b[0]) / 2 +
        (sign * 0.2 * (glass.b[1] - glass.a[1])) / long,
      (glass.a[1] + glass.b[1]) / 2 -
        (sign * 0.2 * (glass.b[0] - glass.a[0])) / long,
    ];
  const well = glass.deck !== lower,
    along = Math.abs(b - a) > long / 2,
    front = along
      ? Math.abs(across(beside(1))) < Math.abs(across(beside(-1)))
      : // Across the stair: the side where it goes on.
        Math.abs(from(beside(1)) - run / 2) <
        Math.abs(from(beside(-1)) - run / 2);
  return {
    steps: {
      ...{ riserM, topM: rise, front },
      middleM: (((a + b) / 2) * rise) / run,
      slope: (((b - a) / long) * rise) / run,
      // The rail round the hole in the upper deck looks down on them.
      belowM: well ? rise : 0,
    },
  };
}

const BAR = MODEL_GLASS["bar.case.1"]?.[0]?.low ?? 0;
/** What of a pane only the plan of its station knows. */
function placeInStation(
  station: CompiledStation,
  glass: BreakableGlass,
): Partial<Pane> {
  const { id, use, low, leanDeg } = glass,
    [, first = "", second = ""] = id.split(":");
  if (use === "stair" || id.startsWith("rail:well:")) {
    const link = use === "stair" ? first : second,
      stair = [...stationWaysOf(station).stairs.values()].find(
        (s) => s.link.id === link,
      );
    return stair ? stepsBeside(station, stair, glass) : {};
  }
  if (use === "door") {
    const door = station.plan.doors.find((d) => d.id === first);
    // Both leaves go into the wall beside them, each half as far as the door is wide.
    return { opensM: ((door?.width ?? 0) / 2) * (second === "0" ? -1 : 1) };
  }
  if (use === "case")
    return {
      onWall: stationFurnishWalls(station.furnish, first).has(Number(second)),
      // The small case for cakes stands on a bar: what bursts out of it lies before it.
      ...(leanDeg && low > 0.6
        ? { ledge: [low - BAR, 0.24], clearM: [0.04, 0] }
        : {}),
    };
  return {};
}
/** The glass of a screen, wherever it is: on a station, a ship or a machine. */
export function screenPane(
  place: PageScreenPlace,
  at: { on: string; floor: number },
): Pane | undefined {
  const glass = glassOfScreen(place);
  return paneOfGlass(glass, at, {
    tallM: place.heightM,
    onWall: place.mount === "wall" || place.mount === "panel",
    // On a desk or a counter some splinters stay lying before it.
    ...(place.mount === "desk" && { ledge: [glass.low - 0.09, 0.2] }),
  });
}
const screenOf = (list: readonly PageScreenPlace[], id: string) =>
  list.find((s) => id === `screen:${s.id}`);

type Panes = Map<string, Pane | undefined>;
const known = new WeakMap<object, Panes>();
const panesOf = (place: object) => {
  const of: Panes = known.get(place) ?? new Map();
  known.set(place, of);
  return of;
};
/** A pane of a station by its id, or nothing when the picture has no such glass. */
export function stationGlassOf(
  station: CompiledStation,
  on: string,
  id: string,
): Pane | undefined {
  const of = panesOf(station);
  if (of.has(id)) return of.get(id);
  const glass = stationGlassLookup(station).byId.get(id),
    deck = glass && station.decks.get(glass.deck),
    at = { on, floor: deck?.elevationM ?? 0 },
    screen =
      glass?.use === "screen"
        ? screenOf(stationPageScreens(station), id)
        : undefined,
    pane = screen
      ? screenPane(screen, at)
      : glass && paneOfGlass(glass, at, placeInStation(station, glass));
  of.set(id, pane);
  return pane;
}
/** The same for what is not a window aboard a ship. */
export function shipGlassOf(
  { doc, catalog }: ShipPlan,
  on: string,
  id: string,
  room: string,
): Pane | undefined {
  const of = panesOf(doc);
  if (of.has(id)) return of.get(id);
  const glass = shipGlassLookup(doc, catalog).byId.get(id),
    at = { on, floor: FLOOR_TOP_M },
    screen =
      glass?.use === "screen" ? screenOf(shipPageScreens(doc), id) : undefined,
    pane = screen ? screenPane(screen, at) : glass && paneOfGlass(glass, at);
  if (pane) pane.room = room;
  of.set(id, pane);
  return pane;
}
