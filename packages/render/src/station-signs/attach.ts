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
}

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
  return {
    ...signs,
    /** Signs say what the doors, gates and berths really do, and shine only as
     * bright as their room. */
    setNews({
      doors = NONE,
      gates = NONE,
      berths = NONE,
      supplies = NONE,
      light = ALL_LIT,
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
          gateShut: (id) => stationGateRed(live.gate(id)),
        });
      }
      if (berths !== known.berths) signs.setBerths(berths);
      if (supplies !== known.supplies) signs.setSupplies(supplies);
      if (light !== known.light) signs.setLight(light);
      known = { doors, gates, berths, supplies, light };
    },
    /** Once a frame, after the station view's own `update`. */
    update(
      frame: Pick<StationViewFrame, "toCamera">,
      seconds: number,
      still: boolean,
    ) {
      signs.setView(Math.atan2(-frame.toCamera[0], -frame.toCamera[1]));
      return signs.update(seconds, still);
    },
    dispose() {
      for (const off of stop) off();
      signs.dispose();
    },
  };
}
export type AttachedStationSigns = ReturnType<typeof attachStationSigns>;
