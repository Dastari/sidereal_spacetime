/** What each panel shows in the state the station is in now: which way out, which places are closed,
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
} from "@sidereal/content/station-wayfinding";
import {
  stationAlertRooms,
  stationRoutes,
  type StationRoutes,
} from "@sidereal/sim/station-escape";
import { stationToWing } from "@sidereal/sim/station-structure";
import type {
  ScreenWarning,
  WorldScreen,
} from "@sidereal/content/world-screens";
import type { GuideNow } from "./overhead";
import { PANEL_LOOKS, type RowNow, type WayOut } from "./pages";

/** Nobody can walk through a place that is closed for one of these reasons. A shop that does not
 * trade, or a room without light, can still be crossed. */
const SHUT: ReadonlySet<PlaceState> = new Set<PlaceState>([
  "locked",
  "no-air",
  "danger",
]);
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
        ? (reach ?? stationAlertRooms(plan, danger))
        : new Set<string>();
  const place = (room: string, at: StationPoint) => {
    const { wing, deck } = rooms.get(room)!;
    return { wing, deck, room, at };
  };
  /** Grey on the guides. A place in use or behind a busy air lock is still there. */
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
  function wayFrom(room: string, at: StationPoint): WayOut {
    const step = routes.out(place(room, at)),
      berth = plan.berths.find(({ id }) => id === step?.goal);
    return {
      at,
      aim: step?.aim,
      toDeck: step?.toDeck,
      metres: step?.distance ?? 0,
      // Who is led to a suit lock must know that no ship waits there.
      exit: berth?.kind === "eva" ? "AIRLOCK" : (step?.goal ?? ""),
      drill: now.drill,
    };
  }
  type Glass = Pick<WorldScreen, "room" | "at" | "facingDeg">;
  const warnings = new WeakMap<Glass, ScreenWarning>();
  // Only a public room, an advertised berth or a public lift can supply a place name.
  const publicRoom = (id: string) => {
    const room = rooms.get(id);
    return room?.access === "public" && !room.secret && room.kind !== "void"
      ? room
      : undefined;
  };
  const alarmPlace = (
    now.danger.length ? now.danger : now.closed.map((c) => c.place)
  )
    .map(publicRoom)
    .find(Boolean)?.name;
  function strip(sign: StationSign): GuideNow["strip"] {
    if (now.level === "alert") return { level: "alert", place: alarmPlace };
    if (now.level !== "notice") return;
    for (const { place } of now.closed) {
      const room = publicRoom(place);
      for (const facing of sign.across)
        for (const { to, more, link } of sign.faces[facing].rows) {
          if (
            room &&
            (to.room === place || more?.some((r) => r.room === place))
          )
            return { level: "notice", place: room.name };
          if (
            to.berths?.includes(place) &&
            plan.berths.some((b) => b.id === place && publicRoom(b.room))
          )
            return { level: "notice", place: `Berth ${place}` };
          if (
            link &&
            usual.to(placeOfSign(sign), to.room)?.node?.link?.id === place
          )
            return {
              level: "notice",
              place: link.kind === "stair" ? "Stairs" : "Lift",
            };
        }
    }
  }
  const placeOfSign = (sign: StationSign) => place(sign.room, sign.at);
  return {
    now,
    /** A glass faces its reader. Routes and signs use the wing frame and the
     * direction the reader looks. Compute once per glass and change of state. */
    warning(glass: Glass): ScreenWarning | undefined {
      const {
        room,
        at: [x, y],
        facingDeg,
      } = glass;
      if (!out && !near.has(room)) return;
      const known = warnings.get(glass);
      if (known) return known;
      const wing = plan.wings.find((w) => w.id === rooms.get(room)?.wing);
      if (!wing) return;
      const at = stationToWing(wing, [x, y]),
        way = wayFrom(room, at),
        facing = facingDeg + wing.angleDeg + 180;
      // A counter may face between the four bearings of an overhead sign.
      const aim =
        way.aim &&
        stationToWing({ ...wing, origin: at, angleDeg: -facing }, way.aim);
      const warning = {
        drill: way.drill,
        toDeck: way.toDeck,
        airlock: way.exit === "AIRLOCK",
        evacuation: out,
        arrow: aim && signArrow([0, 0], aim, 0),
      };
      warnings.set(glass, warning);
      return warning;
    },
    routes,
    /** Why nobody should go into a room now. */
    why: (room: string) => why.get(room),
    /** Everybody out: the way from this panel. */
    way(room: string, at: StationPoint): WayOut | undefined {
      if (!out) return undefined;
      return wayFrom(room, at);
    },
    guide(sign: StationSign): GuideNow {
      const way = this.way(sign.room, sign.at);
      if (way) return { way };
      return {
        strip: strip(sign),
        look: near.has(sign.room) ? PANEL_LOOKS.alert : undefined,
        row: changed ? (row, facing) => rowNow(sign, row, facing) : undefined,
      };
    },
  };
}
export type PanelsNow = ReturnType<typeof panelsNow>;
