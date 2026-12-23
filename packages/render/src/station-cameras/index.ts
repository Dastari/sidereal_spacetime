/** The watchers of a station as a player sees them (#728): its security cameras,
 * and on the floor the area a camera or a drone sees. Presentation only. */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import { cameraEyes, cameraWatcher } from "@sidereal/sim/station-cameras";
import {
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import type { StationPassages } from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import type { SightKind, Watcher } from "@sidereal/sim/watch-sight";
import type { DronePose } from "../station-drones/motion";
import type { StationView } from "../station/station-view";
import { loadStationKit, type StationKit } from "../station-kit/kit-file";
import { createSeenAreas } from "./areas";
import {
  createCameraModels,
  STATION_CAMERAS_URL,
  type CameraPose,
} from "./models";
import {
  isNews,
  noticedNow,
  shownAreas,
  type StationWatchState,
} from "./shown";

export { STATION_CAMERAS_URL } from "./models";
export {
  noticedNow,
  type Noticed,
  type OwnNotice,
  type StationWatchState,
} from "./shown";

/** Lamps of a camera: calm, making up its mind, and sure. */
const LAMPS = {
  unaware: [0.2, 0.72, 1],
  suspicious: [1, 0.55, 0.08],
  alerted: [1, 0.16, 0.08],
} as const;

/** What kind of eye a drone has. The Common Watch wears signal lamps. */
export const droneEye = (d: Pick<DronePose, "type" | "signal">): SightKind =>
  d.signal ? "patrol" : d.type;

export interface WatchFrame {
  /** Undefined: the player is not on this station. */
  deck: number | undefined;
  floorM: number;
  at: { x: number; y: number };
  rooms: ReadonlySet<string>;
  drones: readonly DronePose[];
  sections?: readonly StationSectionState[];
  watch?: StationWatchState;
  passages: () => StationPassages;
  /** The server's clock, milliseconds: cameras turn by it. */
  nowMs: number;
  dt: number;
  far: boolean;
}

export function attachStationCameras(
  scene: Scene,
  parent: TransformNode,
  view: Pick<StationView, "station" | "materials">,
  /** The camera pieces, for tests and review pages. */
  given?: StationKit,
) {
  const { station } = view,
    { plan } = station,
    eyes = cameraEyes(station),
    areas = createSeenAreas(scene, parent);
  let models: ReturnType<typeof createCameraModels> | undefined,
    disposed = false,
    drawn = "",
    latest: WatchFrame | undefined;
  const load = (kit: StationKit) => {
    if (!disposed)
      models = createCameraModels(scene, parent, kit, plan, view.materials);
  };
  if (given) load(given);
  else if (eyes.size)
    void loadStationKit([STATION_CAMERAS_URL]).then(load, (error) =>
      console.warn("station cameras unavailable", error),
    );

  let sections: readonly StationSectionState[] | undefined;
  const power = stationPowerAnswers(plan, (id) =>
    sections?.find((s) => s.sectionId === id),
  );
  /** Walls of a deck as its doors stand, kept while they stay so. */
  let walls: { key: string; beam?: PrefabBeamModel } = { key: "" };
  const wallsOf = (deck: number, passages: StationPassages) => {
    const key = `${deck}:${[...passages.doors].sort().join()}`;
    if (key !== walls.key)
      walls = { key, beam: stationBeamModel(station, deck, passages) };
    return walls.beam;
  };
  return {
    /** Once per frame, after the drones moved. True when other meshes are drawn. */
    update(f: WatchFrame): boolean {
      sections = f.sections;
      const broken = new Set(f.watch?.broken),
        poses: CameraPose[] = [],
        watchers: Watcher[] = [],
        stages = new Map(
          f.watch?.notices
            .filter(({ seen }) => seen)
            .map((n) => [n.watcherId, noticedNow(n, f.nowMs).stage]),
        );
      if (f.deck !== undefined)
        for (const eye of eyes.values()) {
          if (eye.deck !== f.deck || !f.rooms.has(eye.room)) continue;
          const works =
              !broken.has(eye.id) && power.room(eye.room).level !== "emergency",
            watcher = cameraWatcher(eye, f.nowMs);
          if (works) watchers.push(watcher);
          poses.push({
            eye,
            yaw: works ? watcher.yaw : eye.yaw,
            broken: broken.has(eye.id),
            lamp: works ? LAMPS[stages.get(eye.id) ?? "unaware"] : undefined,
          });
        }
      const next = models?.update(poses, f.floorM, f.far ? 1 : 0) ?? "";
      let changed = next !== drawn;
      drawn = next;
      if (f.watch && f.deck !== undefined)
        for (const d of f.drones)
          if (!d.wreck && d.light !== "off")
            watchers.push({
              id: d.id,
              kind: droneEye(d),
              x: d.x,
              y: d.y,
              yaw: d.yaw,
            });
      latest = f;
      const room =
          f.deck === undefined
            ? undefined
            : station.roomAt(f.deck, f.at.x, f.at.y),
        dark = !!room && power.room(room.id).level === "emergency";
      const shown = f.watch
        ? shownAreas(
            watchers,
            { ...f.watch, conduct: { ...f.watch.conduct, dark } },
            f.at,
            f.nowMs,
          )
        : [];
      changed =
        areas.update(
          shown,
          f.floorM,
          shown.length ? wallsOf(f.deck!, f.passages()) : walls.beam,
          (id) => eyes.get(id),
          f.dt,
        ) || changed;
      return changed;
    },
    /** The strongest attention on the player, for the window. */
    noticed() {
      if (!latest?.watch || latest.deck === undefined) return undefined;
      const { nowMs, watch } = latest;
      return watch.notices
        .map((n) => ({ n, now: noticedNow(n, nowMs) }))
        .filter(({ n, now }) => isNews(n, now, watch.conduct))
        .sort((a, b) => b.now.level - a.now.level)
        .map(({ n, now }) => ({
          ...now,
          seen: n.seen,
          by:
            n.watcherKind === "camera"
              ? ("camera" as const)
              : n.watcherKind === "keeper"
                ? ("person" as const)
                : ("drone" as const),
        }))[0];
    },
    dispose() {
      disposed = true;
      models?.dispose();
      areas.dispose();
    },
  };
}
export type StationCameras = ReturnType<typeof attachStationCameras>;
