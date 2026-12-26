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
import { attachScreens, type ScreensFrame } from "./place-screens";

export interface StationScreensState {
  /** Only for screens the player may look at from where they stand. */
  feeds: readonly ScreenFeedRow[];
}
/** Whom the server put on the pictures: station metres, and the floor they are on. */
export interface ScreenPerson {
  localX: number;
  localY: number;
  elevation: number;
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
    eyes = cameraEyes(station);
  /** The place, and which of its cameras when there are several. */
  const names = new Map(
    [...eyes].map(([id, { room }]) => {
      const name = plan.rooms.find((r) => r.id === room)?.name ?? "",
        all = [...eyes].filter(([, eye]) => eye.room === room),
        at = all.findIndex(([other]) => other === id) + 1;
      return [id, all.length > 1 ? `${name} ${at}` : name];
    }),
  );
  let people: readonly ScreenPerson[] = [];
  const floorM = (deck: number) => station.decks.get(deck)!.elevationM;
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
            people: people.flatMap((p) =>
              Math.abs(p.elevation - floorM(eye.deck)) < 0.6 &&
              station.roomAt(eye.deck, p.localX, p.localY)?.id === eye.room
                ? [{ x: p.localX, y: p.localY, z: p.elevation }]
                : [],
            ),
          }
        );
      },
      named: (camera) => names.get(camera) ?? "",
      shows: ({ room }) => view.rooms.visible.has(room),
      /** The normal of a wall looks into the room, as the glass does. */
      isLow({ room, facingDeg, hung }: StationScreen) {
        const a = (facingDeg * Math.PI) / 180;
        return hung && low.has(wallOf(room, Math.sin(a), Math.cos(a)));
      },
      withRoom: view.withRoom,
      keep: view.keepForScreens,
    },
    options,
  );
  return {
    ...screens,
    frame(f: ScreensFrame & { people?: readonly ScreenPerson[] }) {
      people = f.people ?? [];
      return screens.frame(f);
    },
    dispose() {
      stopCut();
      screens.dispose();
    },
  };
}
export type StationScreens = ReturnType<typeof attachStationScreens>;
