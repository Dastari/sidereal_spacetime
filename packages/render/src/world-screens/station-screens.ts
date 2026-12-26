/** The screens of a hosted station (#1761). Which pictures are on them, and who may
 * see those, comes from the server. */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationScreens,
  type StationScreen,
} from "@sidereal/content/station-screens";
import type { ScreenFeedRow } from "@sidereal/content/world-screens";
import {
  CAMERA_LENS_M,
  cameraEyes,
  cameraWatcher,
} from "@sidereal/sim/station-cameras";
import type { StationView } from "../station/station-view";
import { attachScreens } from "./place-screens";

export interface StationScreensState {
  /** Only for screens the player may look at from where they stand. */
  feeds: readonly ScreenFeedRow[];
}
export function attachStationScreens(
  scene: Scene,
  parent: TransformNode,
  view: StationView,
  options: {
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
  } = {},
) {
  const { station } = view,
    { plan } = station,
    eyes = cameraEyes(station),
    floorM = (deck: number) => station.decks.get(deck)!.elevationM;
  // Glass on a wall goes with the wall.
  const low = new Set<string>(),
    wallOf = (room: string, x: number, y: number) =>
      `${room}:${Math.round(x)}:${Math.round(y)}`,
    stopCut = view.rooms.onCut((room, [x, y], isLow) => {
      if (isLow) low.add(wallOf(room, x, y));
      else low.delete(wallOf(room, x, y));
    });
  const screens = attachScreens(
    scene,
    parent,
    {
      owner: { kind: "station", id: view.input.id },
      screens: stationScreens(plan.id),
      floorM,
      pose(id, nowMs) {
        const eye = eyes.get(id);
        return (
          eye && {
            ...{ room: eye.room, x: eye.x, y: eye.y },
            z: floorM(eye.deck) + CAMERA_LENS_M,
            yaw: cameraWatcher(eye, nowMs).yaw,
          }
        );
      },
      /** Which of its cameras, as a room may have more than one. */
      named(camera) {
        const eye = eyes.get(camera),
          room = plan.rooms.find(({ id }) => id === eye?.room);
        return {
          name: room?.name ?? "",
          code: room ? `${room.code} / ${camera.match(/\d+$/)?.[0] ?? 1}` : "",
        };
      },
      shows: ({ room }) => view.rooms.visible.has(room),
      /** The normal of a wall looks out of the room or into it: both are asked. */
      isLow({ room, facingDeg, hung }: StationScreen) {
        const a = (facingDeg * Math.PI) / 180,
          x = Math.sin(a),
          y = Math.cos(a);
        return (
          hung && (low.has(wallOf(room, x, y)) || low.has(wallOf(room, -x, -y)))
        );
      },
      withRoom: view.withRoom,
      keep: view.keepForScreens,
    },
    options,
  );
  return {
    ...screens,
    dispose() {
      stopCut();
      screens.dispose();
    },
  };
}
export type StationScreens = ReturnType<typeof attachStationScreens>;
