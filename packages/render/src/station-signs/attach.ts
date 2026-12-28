import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationView, StationViewFrame } from "../station/station-view";
import { stationGateRed } from "@sidereal/sim/station-checkpoint";
import type { BerthNow } from "@sidereal/content/station-berth-board";
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import {
  stationLiveOfRows,
  type StationDoorRow,
  type StationGateRow,
} from "@sidereal/sim/station-ways-client";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import {
  PLACE_LOOKS,
  STATION_AT_REST,
  STATION_LEVELS,
  type PlaceState,
} from "@sidereal/content/station-panels";
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationAlarmReach } from "@sidereal/sim/station-alarm-rooms";
import type { StationRoomLight } from "../station-power-lights";
import { createStationSigns, type StationSignsOptions } from "./index";

/** What the server says of doors, gates, berths and power; the same object while
 * nothing changes. */
export interface StationSignNews {
  doors?: readonly StationDoorRow[];
  gates?: readonly StationGateRow[];
  berths?: readonly BerthNow[];
  supplies?: readonly SupplyNow[];
  /** The light of each room; a room that is not in it has all its power. */
  light?: ReadonlyMap<string, StationRoomLight>;
  state?: StationStateRow;
  /** Where something happened a moment ago. */
  alarm?: { deck: number; x: number; y: number };
  /** Where the player stands: the panels there turn first. */
  from?: { deck: number; at: StationPoint };
}
/** The row of the server (`own_station_state`). */
export interface StationStateRow {
  level: string;
  danger: readonly string[];
  closed: readonly { place: string; why: string }[];
  sinceMs: number;
  drill: boolean;
}
const levelOf = (level = "normal") =>
  STATION_LEVELS.find((one) => one === level) ?? "normal";
/** What this server says and this client does not know yet counts as closed. */
const whyOf = (why: string): PlaceState =>
  Object.hasOwn(PLACE_LOOKS, why) ? (why as PlaceState) : "closed";

const NONE: readonly never[] = [];
const ALL_LIT: ReadonlyMap<string, StationRoomLight> = new Map();

/** All signs of the station the player walks in, hung on its view. */
export function attachStationSigns(
  scene: Scene,
  parent: TransformNode,
  view: StationView,
  options: Omit<StationSignsOptions, "parent"> = {},
) {
  const signs = createStationSigns(scene, view.station.plan, {
    furnish: view.station.furnish,
    ...options,
    parent,
  });
  let visible: ReadonlySet<string> = new Set(),
    known: StationSignNews = {};
  const ways = stationWaysOf(view.station);
  const stop = [
    view.rooms.onVisible((next) => {
      for (const id of visible)
        if (!next.has(id)) signs.setRoomVisible(id, false);
      for (const id of next) signs.setRoomVisible(id, true);
      visible = new Set(next);
    }),
    view.rooms.onCut(signs.setWallLow),
  ];
  let escape: ReturnType<typeof signs.escape>;
  return {
    ...signs,
    /** The ways out while everybody has to leave; the same object until they change. */
    escape: () => escape,
    /** Signs say what the doors, gates and berths really do, and shine only as
     * bright as their room. */
    setNews({
      doors = NONE,
      gates = NONE,
      berths = NONE,
      supplies = NONE,
      light = ALL_LIT,
      state,
      alarm,
      from,
    }: StationSignNews) {
      if (doors !== known.doors || gates !== known.gates) {
        const live = stationLiveOfRows({ doors, gates, lifts: [] });
        signs.setWays({
          // The same as the lamps of the door: red for a lock and for a refusal.
          doorShut(id, from) {
            const state = live.door(id);
            return (
              !!state &&
              (state.locked || state.refused) &&
              from !== ways.doorways.get(id)?.inner
            );
          },
          // The lock stands in the second room of its door: `~b` are the leaves on that side.
          doorWaits: (id, from) =>
            ways.doorways.has(`${id}~b`) &&
            !!live.door(
              view.station.plan.doors.find((door) => door.id === id)?.a === from
                ? `${id}~b`
                : id,
            )?.open,
          gateShut: (id) => stationGateRed(live.gate(id)),
        });
      }
      if (berths !== known.berths) signs.setBerths(berths);
      if (supplies !== known.supplies) signs.setSupplies(supplies);
      if (light !== known.light) signs.setLight(light);
      if (state !== known.state || alarm !== known.alarm) {
        const level = levelOf(state?.level),
          // An alarm on its own is an alert where it is.
          alone = !!alarm && level !== "evacuation",
          { station } = view,
          room = alone && station.roomAt(alarm.deck, alarm.x, alarm.y)?.id;
        signs.setStation(
          {
            ...STATION_AT_REST,
            ...state,
            level: alone ? "alert" : level,
            closed: (state?.closed ?? []).map(({ place, why }) => ({
              place,
              why: whyOf(why),
            })),
            danger: [...(state?.danger ?? []), ...(room ? [room] : [])],
          },
          from,
          alone ? stationAlarmReach(station, alarm).rooms : undefined,
        );
      }
      known = { doors, gates, berths, supplies, light, state, alarm };
      escape = signs.escape();
    },
    /** Once a frame, after the station view's own `update`. */
    update(
      frame: Pick<StationViewFrame, "toCamera">,
      seconds: number,
      still: boolean,
      ms?: number,
    ) {
      signs.setView(Math.atan2(-frame.toCamera[0], -frame.toCamera[1]));
      return signs.update(seconds, still, ms);
    },
    dispose() {
      for (const off of stop) off();
      signs.dispose();
    },
  };
}
export type AttachedStationSigns = ReturnType<typeof attachStationSigns>;
