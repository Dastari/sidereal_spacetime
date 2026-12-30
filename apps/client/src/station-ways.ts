/** Doors, lifts and gates of the plan station the character is on (#490): what
 * they offer (#864), the panel in a lift and what a shut door says. The server checks
 * every request again. */
import type {
  StationLiftPanelState,
  StationStaffControl,
  StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import type {
  StationBatteryRow,
  StationCraneRow,
  StationMachineRow,
  StationWaysState,
} from "@sidereal/render";
import {
  stationDoorDrive,
  stationPowerAnswers,
  type StationPowerLevel,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import { hostedStation } from "@sidereal/sim/station-structure";
import {
  stationLiveOfRows,
  type StationDoorRow,
  type StationGateRow,
  type StationLiftRow,
} from "@sidereal/sim/station-ways-client";
import {
  DOOR_BUTTON_REACH_M,
  HANGAR_LOCK_REACH_M,
  hangarLockGapM,
  LIFT_CALL_REACH_M,
  liftOf,
  stationLiftGapM,
  stationLiftInReach,
  stationShaftBlocked,
  type StationDoorway,
} from "@sidereal/sim/station-ways";
import {
  settleStationWalk,
  stationWaysOf,
  wingPlace,
} from "@sidereal/sim/station-ways-passages";
import { padAbove } from "@sidereal/sim/station-pad";
import type { DbConnection } from "@sidereal/net";
import type { TipOffer } from "./object-tip";

/** A stopped device may simply be switched off. Only staff see the cause. */
export function brokenEquipment(db: DbConnection["db"], stationId: string) {
  const faults = db.ownStationPower?.stationId.find(stationId)?.faults;
  if (faults?.length)
    return faults.filter((f) => f.kind === "broken").map((f) => f.id);
}
export interface StationWaysInput {
  characterId: string;
  station: { stationId: string; planId: string; planRevision: number };
  visit: { visitId: string; deck: number; linkId?: string };
  at: { x: number; y: number };
  doors: Iterable<StationDoorRow>;
  lifts: Iterable<StationLiftRow>;
  gates: Iterable<StationGateRow>;
  /** Staff of this station. The server says so and checks it again. */
  staff?: boolean;
  /** There is a hangar for them under this landing pad. */
  hangar?: (padId: string) => boolean;
  /** Sections that do not have all their power. */
  sections?: Iterable<Omit<StationSectionState, "level"> & { level: string }>;
  /** What the lamps of its batteries show. */
  batteries?: Iterable<StationBatteryRow>;
  /** Which of its other machines run. */
  machines?: Iterable<StationMachineRow>;
  brokenEquipment?: readonly string[];
  /** What its cranes do. */
  cranes?: Iterable<StationCraneRow>;
  /** The lit way of this player. */
  way?: StationGuide;
  /** Milliseconds, about the server's time. */
  clock?: () => number;
}
export interface StationWaysView {
  scene: StationWaysState;
  /** Doors and lifts close enough to concern the person, by their id on the plan. */
  near: readonly { sort: "door" | "link"; id: string }[];
  /** The button or crank of a door, from any distance. Nothing for a door that
   * opens by itself. */
  door(id: string): TipOffer | undefined;
  /** The call button of a lift. In its cabin there is the panel instead. */
  call(id: string): TipOffer | undefined;
  lift?: StationLiftPanelState;
  notice?: StationWayNotice;
  /** They stand at the lock of the hangars under this pad. */
  hangarLock?: { padId: string; near(at: { x: number; y: number }): boolean };
  /** The lock or barrier that staff can work from here. */
  staff?: StationStaffControl;
}
/** Staff stand closer to work a lock, so it is not offered in passing by. */
const LOCK_M = 1.6;

export function stationWaysView(
  input: StationWaysInput,
): StationWaysView | undefined {
  const { station: row, visit, at } = input,
    station = hostedStation(row);
  if (!station) return undefined;
  const rows = {
      doors: [...input.doors],
      lifts: [...input.lifts],
      gates: [...input.gates],
      sections: [...(input.sections ?? [])].map((s) => ({
        ...s,
        level: s.level as StationPowerLevel,
      })),
    },
    near: { sort: "door" | "link"; id: string }[] = [],
    view: StationWaysView = {
      scene: {
        visit: `${input.characterId}/${row.stationId}/${visit.visitId}`,
        deck: visit.deck,
        linkId: visit.linkId,
        ...rows,
        batteries: [...(input.batteries ?? [])],
        machines: [...(input.machines ?? [])],
        brokenEquipment: input.brokenEquipment,
        cranes: [...(input.cranes ?? [])],
      },
      near,
      door: () => undefined,
      call: () => undefined,
    };
  const live = stationLiveOfRows(rows),
    ways = stationWaysOf(station),
    feet = settleStationWalk(
      station,
      live,
      { deck: visit.deck, ...at },
      0n,
      visit.linkId,
    ),
    place = wingPlace(station, { deck: feet.deck, ...at }, feet.linkId);
  if (!place) return view;
  const sections = new Map(rows.sections.map((s) => [s.sectionId, s])),
    power = stationPowerAnswers(station.plan, (id) => sections.get(id)),
    now = BigInt(Math.round((input.clock ?? Date.now)() * 1000));

  for (const [id, shaft] of ways.shafts) {
    const reach = stationLiftInReach(shaft, place);
    if (!reach) continue;
    const state = liftOf(shaft, live),
      dead = power.link(id).level !== "mains";
    if (reach === "cabin")
      view.lift = {
        liftId: id,
        stops: shaft.link.stops.map(({ deck, room }) => ({
          deck,
          name: station.rooms.get(room)?.name ?? "",
        })),
        at: state.phase === "moving" ? state.from : state.to,
        to: state.to,
        phase: state.phase,
        ...(dead ? { dead } : {}),
        // The doors do not shut on them, and the lift waits.
        ...(state.calls && stationShaftBlocked(shaft, place.deck, [place])
          ? { inDoors: true }
          : {}),
        way: input.way?.legs.find(({ link }) => link?.id === id)?.link?.toDeck,
        called: shaft.spec.decks.filter((deck) => state.calls & (1 << deck)),
      };
    else {
      near.push({ sort: "link", id });
      if (dead) view.notice = { kind: "no-power", way: "lift" };
    }
    break;
  }
  view.call = (id) => {
    const shaft = ways.shafts.get(id);
    if (!shaft || shaft.link.kind === "hoist" || place.link === id)
      return undefined;
    const state = liftOf(shaft, live);
    // With the doors open in front of us there is nothing to ask for.
    if (state.to === place.deck && /^open/.test(state.phase)) return undefined;
    const here = state.to === place.deck && state.phase !== "moving";
    return {
      id: "lift",
      verb: "lift",
      // It stands behind these doors.
      label: here ? "Open" : "Call",
      object: "Lift",
      spoken: here ? "Open lift" : "Call lift",
      distanceM: stationLiftGapM(shaft, place),
      reachM: LIFT_CALL_REACH_M,
      refusal:
        power.link(id).level !== "mains"
          ? "No power"
          : state.calls & (1 << place.deck)
            ? "On its way"
            : undefined,
      run: { kind: "lift", id, deck: place.deck },
    };
  };

  const off = ({ axis, a, b }: Pick<StationDoorway, "axis" | "a" | "b">) => {
    const along = axis === 0 ? place.x : place.y,
      across = axis === 0 ? place.y : place.x;
    return Math.hypot(
      Math.max(a[axis] - along, 0, along - b[axis]),
      across - a[axis === 0 ? 1 : 0],
    );
  };
  const warn = (id: string) => {
    const room = ways.rooms.get(id);
    if (
      room &&
      !room.secret &&
      (room.area === "restricted" || room.area === "private")
    )
      view.notice = {
        kind: "area",
        room: room.name,
        restricted: room.area === "restricted",
      };
  };
  warn(station.roomAt(feet.deck, at.x, at.y)?.id ?? "");
  let nearest = DOOR_BUTTON_REACH_M;
  for (const [id, way] of ways.doorways) {
    if (way.door.wing !== place.wing || way.door.deck !== place.deck) continue;
    const metres = off(way);
    if (metres > nearest) continue;
    nearest = metres;
    const state = live.door(id);
    const crank = stationDoorDrive(power.door(id), now) === "crank";
    view.notice = state?.refused
      ? {
          kind: state.locked ? "locked" : way.pad ? "no-ship" : "staff-only",
        }
      : crank && !state?.open
        ? {
            kind: "no-power",
            way: way.pair && live.door(way.pair)?.open ? "airlock" : "door",
          }
        : undefined;
    if (!state?.locked && !crank && !way.pad) warn(way.inner);
    if (input.staff && metres <= LOCK_M)
      view.staff = { kind: "door", id, shut: !!state?.locked };
    if (way.timing.mode !== "none") near.push({ sort: "door", id });
  }
  if (!padAbove(station.plan, station.roomAt(feet.deck, at.x, at.y)?.id))
    for (const { id: padId, kind } of station.plan.berths) {
      if (kind !== "pad") continue;
      const near = (who: { x: number; y: number }) => {
        const spot = wingPlace(station, { deck: feet.deck, ...who });
        return (
          !!spot && hangarLockGapM(ways, padId, spot) <= HANGAR_LOCK_REACH_M
        );
      };
      if (near(at)) view.hangarLock = { padId, near };
    }
  const doorOffer = (id: string): TipOffer | undefined => {
    const way = ways.doorways.get(id);
    if (!way || way.timing.mode === "none") return undefined;
    const state = live.door(id),
      crank = stationDoorDrive(power.door(id), now) === "crank",
      [x0, y0, x1, y1] = ways.rooms.get(way.inner)!.rect,
      leaving =
        place.x >= x0 && place.x <= x1 && place.y >= y0 && place.y <= y1,
      refusal =
        leaving || (way.pad ? input.hangar?.(way.pad) : input.staff)
          ? undefined
          : state?.locked
            ? "Locked"
            : way.staffOnly
              ? way.pad
                ? "Your ship is not here"
                : "Staff only"
              : undefined;
    const label = crank
      ? state?.open
        ? "Crank shut"
        : "Crank open"
      : // One that opens by itself only has words when it does not.
        way.timing.mode === "button"
        ? !state?.open && "Open"
        : state?.refused && refusal && "Open";
    if (!label) return undefined;
    return {
      id: "door",
      verb: "door",
      label,
      object: "Door",
      spoken: `${label} door`,
      distanceM:
        way.door.wing === place.wing && way.door.deck === place.deck
          ? off(way)
          : Infinity,
      reachM: DOOR_BUTTON_REACH_M,
      refusal,
      run: { kind: "door", id },
    };
  };
  view.door = (id) => {
    // An airlock is one door to look at, and has a leaf on either side.
    const [a, b] = [doorOffer(id), doorOffer(`${id}~b`)];
    return a && b ? (b.distanceM < a.distanceM ? b : a) : (a ?? b);
  };
  for (const [id, gate] of ways.gates) {
    if (gate.wing !== place.wing || gate.deck !== place.deck) continue;
    const state = live.gate(id),
      metres = off(gate);
    if (input.staff && metres <= LOCK_M)
      view.staff = { kind: "gate", id, shut: !!state?.closed };
    if (!state || metres > DOOR_BUTTON_REACH_M) continue;
    if (state.closed) view.notice = { kind: "gate-closed" };
    else if (state.shows === "refused")
      view.notice = { kind: "gate", reasons: [] };
  }
  return view;
}
