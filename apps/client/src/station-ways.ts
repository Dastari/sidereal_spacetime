/** Doors, lifts and gates of the plan station the character is on (#490): what
 * E does here, the panel in a lift and what a shut door says. The server checks
 * every request again. */
import type {
  StationLiftPanelState,
  StationStaffControl,
  StationWayNotice,
} from "@sidereal/canvas-ui/station-lift";
import type { StationWaysState } from "@sidereal/render";
import {
  stationDoorDrive,
  stationPowerAnswers,
  type StationPowerLevel,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import { hostedStation, wingToStation } from "@sidereal/sim/station-structure";
import {
  stationLiveOfRows,
  type StationDoorRow,
  type StationGateRow,
  type StationLiftRow,
} from "@sidereal/sim/station-ways-client";
import {
  liftOf,
  stationLiftInReach,
  type StationDoorway,
} from "@sidereal/sim/station-ways";
import {
  settleStationWalk,
  stationWaysOf,
  wingPlace,
} from "@sidereal/sim/station-ways-passages";

export interface StationWaysInput {
  characterId: string;
  station: { stationId: string; planId: string; planRevision: number };
  visit: { visitId: string; deck: number };
  at: { x: number; y: number };
  doors: Iterable<StationDoorRow>;
  lifts: Iterable<StationLiftRow>;
  gates: Iterable<StationGateRow>;
  /** Staff of this station. The server says so and checks it again. */
  staff?: boolean;
  /** Sections that do not have all their power. */
  sections?: Iterable<Omit<StationSectionState, "level"> & { level: string }>;
  /** Milliseconds, about the server's time. */
  clock?: () => number;
}
export type StationWayAction =
  | { kind: "lift"; id: string; deck: number; label: string }
  | { kind: "door"; id: string; label: string }
  | { kind: "power-console"; id: string; label: string };
export interface StationWaysView {
  scene: StationWaysState;
  action?: StationWayAction;
  lift?: StationLiftPanelState;
  notice?: StationWayNotice;
  /** The lock or barrier that staff can work from here. */
  staff?: StationStaffControl;
}
/** Metres from a door or gate where it concerns the person. */
const DOOR_M = 2.2;
/** Staff stand closer to work a lock, so it is not offered in passing by. */
const LOCK_M = 1.6;
/** The server's reach to a switch panel, less a step. */
const CONSOLE_M = 2.4;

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
    view: StationWaysView = {
      scene: {
        visit: `${input.characterId}/${row.stationId}/${visit.visitId}`,
        deck: visit.deck,
        ...rows,
      },
    };
  const live = stationLiveOfRows(rows),
    ways = stationWaysOf(station),
    feet = settleStationWalk(station, live, { deck: visit.deck, ...at }, 0n),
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
        called: shaft.spec.decks.filter((deck) => state.calls & (1 << deck)),
      };
    else if (dead) view.notice = { kind: "no-power", way: "lift" };
    // With the doors open in front of us there is nothing to ask for.
    else if (
      state.phase === "moving" ||
      state.to !== place.deck ||
      state.phase === "closing" ||
      state.phase === "idle"
    )
      view.action = {
        kind: "lift",
        id,
        deck: place.deck,
        label: state.calls & (1 << place.deck) ? "Lift is coming" : "Call lift",
      };
    break;
  }

  const off = ({ axis, a, b }: Pick<StationDoorway, "axis" | "a" | "b">) => {
    const along = axis === 0 ? place.x : place.y,
      across = axis === 0 ? place.y : place.x;
    return Math.hypot(
      Math.max(a[axis] - along, 0, along - b[axis]),
      across - a[axis === 0 ? 1 : 0],
    );
  };
  let nearest = DOOR_M;
  for (const [id, way] of ways.doorways) {
    if (way.door.wing !== place.wing || way.door.deck !== place.deck) continue;
    const metres = off(way);
    if (metres > nearest) continue;
    nearest = metres;
    const state = live.door(id);
    const crank = stationDoorDrive(power.door(id), now) === "crank";
    view.notice = state?.refused
      ? { kind: state.locked ? "locked" : "staff-only" }
      : crank && !state?.open
        ? {
            kind: "no-power",
            way: way.pair && live.door(way.pair)?.open ? "airlock" : "door",
          }
        : undefined;
    if (input.staff && metres <= LOCK_M)
      view.staff = { kind: "door", id, shut: !!state?.locked };
    if (way.timing.mode === "none" || view.action?.kind === "lift") continue;
    view.action = crank
      ? { kind: "door", id, label: state?.open ? "Crank shut" : "Crank open" }
      : way.timing.mode === "button" && !state?.open
        ? { kind: "door", id, label: "Open door" }
        : undefined;
  }
  for (const { id, kind, wing, deck, at: spot } of station.plan.fixtures) {
    if (kind !== "power-console" || deck !== place.deck) continue;
    const [x, y] = wingToStation(
      station.plan.wings.find((w) => w.id === wing)!,
      spot,
    );
    if (Math.hypot(x - at.x, y - at.y) <= CONSOLE_M)
      view.action = { kind: "power-console", id, label: "Power console" };
  }
  for (const [id, gate] of ways.gates) {
    if (gate.wing !== place.wing || gate.deck !== place.deck) continue;
    const state = live.gate(id),
      metres = off(gate);
    if (input.staff && metres <= LOCK_M)
      view.staff = { kind: "gate", id, shut: !!state?.closed };
    if (!state || metres > DOOR_M) continue;
    if (state.closed) view.notice = { kind: "gate-closed" };
    else if (state.shows === "refused")
      view.notice = { kind: "gate", reasons: [] };
  }
  return view;
}
