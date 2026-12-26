/** Where something goes that follows the pointer (#876): the grid, the turning and the outline. */
import { prefabById } from "@sidereal/content/prefabs";
import type {
  DeveloperChange,
  FloorPlace,
  SpacePlace,
  VesselKind,
} from "@sidereal/sim/developer-change";
import { turnOf } from "@sidereal/sim/developer-change";
import { prefabHull } from "@sidereal/sim/eva";
import type { Facility } from "@sidereal/content/industry-core";
import {
  handMachineSize,
  handPlace,
  type HandTurns,
} from "@sidereal/sim/hand-machines";
import {
  pinnedStationPlan,
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";

type Point = readonly [number, number];
export interface Outline {
  /** Closed shapes in the thing's own frame. */
  readonly shapes: readonly (readonly Point[])[];
  /** Its middle there; the pointer holds it here. */
  readonly middle: Point;
}
const NOTHING: Outline = { shapes: [], middle: [0, 0] };
function around(shapes: readonly (readonly Point[])[], middle?: Point) {
  const all = shapes.flat();
  if (!all.length) return NOTHING;
  const span = (axis: 0 | 1) => {
    let low = Infinity,
      high = -Infinity;
    for (const p of all) {
      low = Math.min(low, p[axis]);
      high = Math.max(high, p[axis]);
    }
    return (low + high) / 2;
  };
  return { shapes, middle: middle ?? ([span(0), span(1)] as const) };
}
/** Ships turn around their own origin. */
export function shipOutline(design: string): Outline {
  const doc = prefabById(design);
  return doc
    ? around(
        prefabHull(doc).map(({ outline }) => outline.outer as Point[]),
        [0, 0],
      )
    : NOTHING;
}
/** `design` is `plan@revision`. */
export function stationOutline(design: string): Outline {
  const cut = design.lastIndexOf("@"),
    plan = pinnedStationPlan(
      design.slice(0, cut),
      Number(design.slice(cut + 1)),
    )?.plan;
  return plan
    ? around(
        plan.wings.map((wing) => {
          const [x0, y0, x1, y1] = wing.bounds;
          return (
            [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1],
            ] as [number, number][]
          ).map((p) => wingToStation(wing, p));
        }),
      )
    : NOTHING;
}

/** A small machine, looking along x. */
export function machineOutline(facility: Facility): Outline {
  const [w, d] = handMachineSize(facility, 0),
    [x, y] = [w / 2, d / 2];
  return {
    shapes: [
      [
        [-x, -y],
        [x, -y],
        [x, y],
        [-x, y],
      ],
    ],
    middle: [0, 0],
  };
}

export const GRID_M = 1;
const STEP = Math.PI / 12;
const snap = (v: number, step: number) => {
  const at = Math.round(v / step) * step;
  return at === 0 ? 0 : at;
};
/** One step of 15°, onto the even angles. */
export const turned = (heading: number, steps: number) =>
  turnOf(snap(heading + steps * STEP, STEP));
export function toWorld(
  at: { x: number; y: number; heading: number },
  [x, y]: Point,
) {
  const c = Math.cos(at.heading),
    s = Math.sin(at.heading);
  return { x: at.x + c * x - s * y, y: at.y + s * x + c * y };
}
/** The place of a thing whose middle is held at a point. */
export function heldAt(
  pointer: { x: number; y: number },
  heading: number,
  { middle }: Outline,
  free: boolean,
) {
  const off = toWorld({ x: 0, y: 0, heading }, middle),
    x = pointer.x - off.x,
    y = pointer.y - off.y;
  return {
    x: free ? x : snap(x, GRID_M),
    y: free ? y : snap(y, GRID_M),
    heading,
  };
}

/** What is in the hand. */
export type Carried = {
  readonly title: string;
  readonly outline: Outline;
  readonly systemId: string;
  heading: number;
  /** Where it is now. A new thing is nowhere yet. */
  readonly from?: { x: number; y: number; heading: number };
} & (
  | {
      readonly kind: VesselKind;
      readonly change: (to: SpacePlace) => DeveloperChange;
    }
  | {
      readonly kind: "person";
      /** Undefined: there is no floor there. */
      readonly change: (to: {
        x: number;
        y: number;
      }) => DeveloperChange | undefined;
      /** What it says while it waits for a place. */
      readonly hint?: string;
      readonly accept?: string;
    }
  | {
      /** It turns by quarters, and stands on the grid of its station. */
      readonly kind: "machine";
      readonly facility: Facility;
      readonly change: (to: {
        x: number;
        y: number;
        heading: number;
      }) => DeveloperChange | undefined;
    }
);
const QUARTER = Math.PI / 2;
/** How a thing at this heading is turned on the floor of a vessel. */
export const quarters = (heading: number, vessel: { heading: number }) =>
  (((Math.round((heading - vessel.heading) / QUARTER) % 4) + 4) %
    4) as HandTurns;
/** The place of a machine on the floor of a station. Nothing: it does not stand there. */
export function machineAt(
  floor: { x: number; y: number; heading: number; deck: number; id: string },
  design: string,
  facility: Facility,
  pointer: { x: number; y: number },
  heading: number,
) {
  const cut = design.lastIndexOf("@"),
    station = stationStructure(
      design.slice(0, cut),
      Number(design.slice(cut + 1)),
    ),
    turns = quarters(heading, floor),
    place =
      station &&
      handPlace(
        station,
        facility,
        floorPlace(floor, floor.deck, pointer),
        turns,
      );
  if (!place || "wrong" in place) return undefined;
  return {
    ...toWorld(floor, place.at),
    heading: turnOf(floor.heading + turns * QUARTER),
  };
}
/** The same point in the frame of a vessel. */
export function floorPlace(
  vessel: { id: string; x: number; y: number; heading: number },
  deck: number,
  p: { x: number; y: number },
): FloorPlace {
  const c = Math.cos(vessel.heading),
    s = Math.sin(vessel.heading),
    dx = p.x - vessel.x,
    dy = p.y - vessel.y;
  return {
    ...{ vesselId: vessel.id, deck },
    x: dx * c + dy * s,
    y: dy * c - dx * s,
  };
}
const metres = (m: number) =>
  m < 1000
    ? `${m < 10 ? m.toFixed(1) : Math.round(m)} m`
    : `${(m / 1000).toFixed(1)} km`;
export function carriedWords(
  c: Carried,
  at: { x: number; y: number; heading: number },
) {
  const turn = Math.round(
    (turnOf(at.heading - (c.from?.heading ?? 0)) * 180) / Math.PI,
  );
  return [
    c.from ? metres(Math.hypot(at.x - c.from.x, at.y - c.from.y)) : "",
    turn ? `${Math.abs(turn)}° ${turn > 0 ? "left" : "right"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
