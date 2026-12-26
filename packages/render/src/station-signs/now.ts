/** What each panel shows in the state the station is in now: which way out, which rows are struck out,
 * and which way round. Asked once when a panel is made, never once a frame. */
import {
  PLACE_LOOKS,
  type ClosedPlace,
  type PlaceState,
  type StationNow,
} from "@sidereal/content/station-panels";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  signArrow,
  type SignRow,
  type StationFacing,
  type StationSign,
  type StationWays,
} from "@sidereal/content/station-wayfinding";
import {
  stationRoutes,
  type StationRoutes,
} from "@sidereal/sim/station-escape";
import type { GuideNow } from "./overhead";
import { PANEL_LOOKS, type RowNow, type WayOut } from "./pages";

/** Nobody can walk through a place that is closed for one of these reasons. A shop that does not
 * trade, or a room without light, can still be crossed. */
const SHUT: ReadonlySet<PlaceState> = new Set<PlaceState>([
  "locked",
  "no-air",
  "danger",
]);
/** Panels in the rooms beside the place itself go on with it. */
function besides(ways: StationWays, danger: ReadonlySet<string>) {
  const near = new Set(danger);
  for (const { rooms, across } of ways.nodes.values())
    if (rooms.some((room) => danger.has(room)))
      for (const room of [
        ...rooms,
        ...across.flatMap(({ node }) => ways.nodes.get(node)!.rooms),
      ])
        near.add(room);
  return near;
}

const plainRoutes = new WeakMap<StationPlan, StationRoutes>();
export function panelsNow(
  plan: StationPlan,
  now: StationNow,
  /** Doors that are locked. */
  doors: ReadonlySet<string>,
  /** Rooms whose panels warn; by itself the rooms beside the place. */
  reach?: ReadonlySet<string>,
) {
  const rooms = new Map(plan.rooms.map((room) => [room.id, room])),
    danger = new Set(now.danger),
    why = new Map<string, PlaceState>(
      now.closed.map(({ place, why }: ClosedPlace) => [place, why]),
    );
  for (const room of danger) why.set(room, "danger");
  const blocked = new Set(
    [...why].flatMap(([place, state]) => (SHUT.has(state) ? [place] : [])),
  );
  let plain = plainRoutes.get(plan);
  if (!plain) plainRoutes.set(plan, (plain = stationRoutes(plan)));
  const usual = plain;
  // Lifts, berths and rooms have ids of their own; each rule takes those it knows.
  // While everybody leaves, no lock holds a door that lies on the way out.
  const routes = stationRoutes(plan, {
    doors:
      now.level === "evacuation" ? undefined : new Set([...doors, ...blocked]),
    rooms: blocked,
    links: new Set(why.keys()),
    berths: new Set(why.keys()),
  });
  const out = now.level === "evacuation",
    near =
      now.level === "alert"
        ? (reach ?? besides(routes.ways, danger))
        : new Set<string>();
  const place = (room: string, at: StationPoint) => {
    const { wing, deck } = rooms.get(room)!;
    return { wing, deck, room, at };
  };
  /** Struck out on the guides. A place in use or behind a busy air lock is still there. */
  const shut = (id: string) => {
    const state = why.get(id);
    return !!state && state !== "cycling" && PLACE_LOOKS[state].loud;
  };
  const changed = why.size > 0 || doors.size > 0;
  function rowNow(
    sign: StationSign,
    { arrow, to, more }: SignRow,
    facing: StationFacing,
  ): RowNow {
    const at = place(sign.room, sign.at);
    const reachable = (room: string) =>
      !shut(room) && (room === sign.room || !!routes.to(at, room));
    const berthsShut = !!to.berths?.length && to.berths.every(shut);
    // An area is closed when none of its rooms can be reached.
    const goal = [
      to.room,
      ...(to.district
        ? plan.rooms
            .filter((r) => r.district === to.district && r.access === "public")
            .map(({ id }) => id)
        : []),
    ].find(reachable);
    const closedRooms = new Set(
      (more ?? []).flatMap(({ room }) => (reachable(room) ? [] : [room])),
    );
    if (berthsShut || goal === undefined)
      return {
        arrow,
        closed: berthsShut
          ? why.get(to.berths![0]!)
          : (why.get(to.room) ?? "closed"),
        closedRooms,
      };
    if (goal === sign.room) return { arrow, closedRooms };
    const step = routes.to(at, goal)!,
      before = usual.to(at, goal);
    if (step.node?.id === before?.node?.id) return { arrow, closedRooms };
    return {
      arrow: signArrow(sign.at, step.aim, facing),
      detour: true,
      closedRooms,
    };
  }
  return {
    now,
    routes,
    /** Why nobody should go into a room now. */
    why: (room: string) => why.get(room),
    /** Everybody out: the way from this panel. */
    way(room: string, at: StationPoint): WayOut | undefined {
      if (!out) return undefined;
      const step = routes.out(place(room, at)),
        berth = plan.berths.find(({ id }) => id === step?.goal);
      return {
        at,
        aim: step?.aim,
        metres: step?.distance ?? 0,
        // Who is led to a suit lock must know that no ship waits there.
        exit: berth?.kind === "eva" ? "AIRLOCK" : (step?.goal ?? ""),
        drill: now.drill,
      };
    },
    guide(sign: StationSign): GuideNow {
      const way = this.way(sign.room, sign.at);
      if (way) return { way };
      return {
        look: near.has(sign.room) ? PANEL_LOOKS.alert : undefined,
        row: changed ? (row, facing) => rowNow(sign, row, facing) : undefined,
      };
    },
  };
}
export type PanelsNow = ReturnType<typeof panelsNow>;
