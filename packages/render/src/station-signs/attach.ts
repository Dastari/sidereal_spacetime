import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationView, StationViewFrame } from "../station/station-view";
import { createStationSigns, type StationSignsOptions } from "./index";

/**
 * All signs of the station the player walks in, hung on its view. Attach
 * before the view's first `update`, so every cut wall is heard of.
 */
export function attachStationSigns(
  scene: Scene,
  parent: TransformNode,
  view: StationView,
  options: Omit<StationSignsOptions, "parent"> = {},
) {
  const signs = createStationSigns(scene, view.station.plan, {
    ...options,
    parent,
  });
  let visible: ReadonlySet<string> = new Set();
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
    /** Once a frame, after the station view's own `update`. */
    update(
      frame: Pick<StationViewFrame, "deck" | "people" | "toCamera">,
      seconds: number,
      still: boolean,
    ) {
      signs.setView(Math.atan2(-frame.toCamera[0], -frame.toCamera[1]));
      signs.setPeople(
        frame.people
          .filter(({ deck }) => deck === frame.deck)
          .map(({ x, y }) => [x, y]),
      );
      signs.update(seconds, still);
    },
    dispose() {
      for (const off of stop) off();
      signs.dispose();
    },
  };
}
export type AttachedStationSigns = ReturnType<typeof attachStationSigns>;
