/** The screens of a hosted station (#1761). Which pictures are on them, and who may
 * see those, comes from the server. */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { registerSceneWatcher } from "../scene-watchers";
import { cameraLook } from "@sidereal/content/camera-looks";
import { cameraNames, stationCameras } from "@sidereal/content/station-cameras";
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
import {
  createStationDrones,
  type StationDrones,
} from "../station-drones/view";
import { droneModelUrl } from "../station-drones/scene";
import type { StationView } from "../station/station-view";
import { attachScreens, type ScreensFrame } from "./place-screens";

interface Patrol {
  droneType: string;
  x: number;
  y: number;
  yaw: number;
}
type Picture = ScreenFeedRow & { drones?: readonly Patrol[] };
export interface StationScreensState {
  /** Only for screens the player may look at from where they stand. */
  feeds: readonly Picture[];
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
    showKeepers?: (room: string) => void;
    withSigns?: (
      room: string,
      draw: (meshes: readonly AbstractMesh[]) => void,
    ) => void;
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
  } = {},
) {
  const { station } = view,
    { plan } = station,
    eyes = cameraEyes(station);
  const cameras = stationCameras(plan.id, plan.revision),
    names = cameraNames(plan.rooms, cameras);
  let people: readonly ScreenPerson[] = [];
  const floorM = (deck: number) => station.decks.get(deck)!.elevationM;
  // One pool for all screens. Populate it only on a camera refresh and
  // disable it again before the main scene can draw.
  let patrols: StationDrones | undefined, group: TransformNode | undefined;
  let pictures: readonly Picture[] = [],
    now = 0;
  function withPatrol(
    room: string,
    draw: (meshes: readonly AbstractMesh[]) => void,
  ) {
    const drones = pictures.find(
      (p) =>
        p.state === "live" &&
        p.drones?.length &&
        eyes.get(p.cameraId)?.room === room,
    )?.drones;
    if (!drones?.length) return draw([]);
    if (!group) {
      group = new TransformNode("camera-patrol", scene);
      group.parent = parent;
      patrols = createStationDrones(scene, group, { modelUrl: droneModelUrl });
    }
    group.setEnabled(true);
    try {
      patrols!.update(
        drones.map(({ droneType, x, y, yaw }, i) => ({
          id: `${room}/${i}/${droneType}`,
          droneType,
          x,
          y,
          yaw,
          aim: yaw,
          ducked: false,
          intent: "calm",
          health: 1,
          maxHealth: 1,
          guard: 0,
          shotSequence: 0,
          hitSequence: 0,
          raysJson: "[]",
          paint: "security",
        })),
        now,
        0.2,
        {
          floorM: floorM(station.rooms.get(room)!.deck),
          far: true,
          reducedFlash: true,
        },
      );
      draw(group.getChildMeshes().filter((m) => m.isEnabled() && m.isVisible));
    } finally {
      group.setEnabled(false);
    }
  }
  // Glass on a wall goes with the wall.
  const low = new Map<string, number>(),
    wallBit = (x: number, y: number) => {
      const rx = Math.round(x),
        ry = Math.round(y);
      return (rx > 0 ? 1 : rx < 0 ? 2 : 0) | (ry > 0 ? 4 : ry < 0 ? 8 : 0);
    },
    stopCut = view.rooms.onCut((room, [x, y], isLow) => {
      const bit = wallBit(x, y);
      if (!bit) return;
      const cur = low.get(room) ?? 0;
      const next = isLow ? cur | bit : cur & ~bit;
      if (next) low.set(room, next);
      else low.delete(room);
    });
  /** The normal of a wall looks into the room, as the glass does. */
  const wallIsLow = ({
    room,
    facingDeg,
  }: Pick<StationScreen, "room" | "facingDeg">) => {
    const mask = low.get(room);
    if (!mask) return false;
    const deg = ((facingDeg % 360) + 360) % 360;
    const bit =
      deg === 0
        ? 4
        : deg === 90
          ? 1
          : deg === 180
            ? 8
            : deg === 270
              ? 2
              : wallBit(
                  Math.sin((facingDeg * Math.PI) / 180),
                  Math.cos((facingDeg * Math.PI) / 180),
                );
    return (mask & bit) === bit && bit !== 0;
  };
  let watchedRooms: ReadonlySet<string> = new Set();
  const invStation = new Matrix();
  const localPos = new Vector3();
  const stopCrewWatch = registerSceneWatcher(scene, {
    active: () => parent.isEnabled() && watchedRooms.size > 0,
    watchesAllShadows: true,
    watchesPoint(worldPos, _radiusM, root) {
      if (!parent.isEnabled() || watchedRooms.size === 0) return false;
      for (let node = root?.parent; node; node = node.parent) {
        if (node.name.startsWith("station-room:")) {
          return watchedRooms.has(node.name.slice("station-room:".length));
        }
        if (node === parent) break;
      }
      parent.computeWorldMatrix(false).invertToRef(invStation);
      Vector3.TransformCoordinatesToRef(worldPos, invStation, localPos);
      for (const id of watchedRooms) {
        const room = station.rooms.get(id);
        if (!room) continue;
        const elevation = floorM(room.deck);
        const height = Math.max(
          plan.clearHeightM,
          (room.storeys ?? 1) * plan.deckPitchM,
        );
        if (localPos.y < elevation - 1 || localPos.y > elevation + height + 1)
          continue;
        if (station.roomAt(room.deck, localPos.x, -localPos.z)?.id === id)
          return true;
      }
      return false;
    },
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
      look: (id) =>
        cameraLook(
          plan,
          plan.screenTheme,
          cameras.find((c) => c.id === id),
        ),
      named: (camera) => names.get(camera) ?? "",
      shows: ({ room }) => view.rooms.visible.has(room),
      isLow: (screen) => screen.hung && wallIsLow(screen),
      withRoom(room, draw) {
        options.showKeepers?.(room);
        return view.withRoom(room, (meshes) =>
          withPatrol(room, (patrol) => {
            const paint = (signs: readonly AbstractMesh[]) =>
              draw([...meshes, ...patrol, ...signs]);
            if (options.withSigns) options.withSigns(room, paint);
            else paint([]);
          }),
        );
      },
      keep(rooms) {
        watchedRooms = rooms.size ? new Set(rooms.keys()) : new Set();
        view.keepForScreens(rooms);
      },
    },
    options,
  );
  return {
    ...screens,
    /** For the pages of the interface that hang there as well. */
    onLowWall: wallIsLow,
    frame(
      f: ScreensFrame & {
        people?: readonly ScreenPerson[];
        feeds?: readonly Picture[];
      },
    ) {
      pictures = f.feeds ?? [];
      now = f.nowMs;
      people = f.people ?? [];
      return screens.frame(f);
    },
    dispose() {
      stopCrewWatch();
      stopCut();
      patrols?.dispose();
      group?.dispose();
      screens.dispose();
    },
  };
}
export type StationScreens = ReturnType<typeof attachStationScreens>;
