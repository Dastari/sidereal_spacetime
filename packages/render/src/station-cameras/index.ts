/** The watchers of a station as a player sees them (#728): its security cameras,
 * and on the floor the area a camera or a drone sees. Presentation only. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { BeamObject, PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import {
  CAMERA_LENS_M,
  cameraEyes,
  cameraTurnLimit,
  cameraWatcher,
} from "@sidereal/sim/station-cameras";
import {
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import type { StationPassages } from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import { cameraDesks, onCameraShift } from "@sidereal/sim/station-posts";
import {
  clearLine,
  SIGHT,
  type SightKind,
  type Watcher,
} from "@sidereal/sim/watch-sight";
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
  type CameraFollows,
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

/** The cursor finds a camera this near to the middle of its head, a little less
 * than a shot does (`CAMERA_HIT_M`): what is under the cursor can be hit. */
const CURSOR_M = 0.34;
/** The laser ends on its housing. */
const HOUSING_M = 0.2;
/** A head never jumps, also when a row or a position comes late. */
const EASE_RATE = SIGHT.camera.turnRate * 1.6;

/** A camera was shot to pieces just now, or its loose wires touch again. */
export interface CameraFault {
  kind: "break" | "spark";
  id: string;
  /** Station frame, metres. */
  x: number;
  y: number;
  /** Its head, where it is drawn, and the floor below. */
  at: Vector3;
  /** Away from the wall. */
  away: Vector3;
  floorM: number;
}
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
  /** Production lines on the deck. The same list until one changes. */
  lines?: readonly BeamObject[];
  /** Where somebody is drawn, station frame. */
  person?: (characterId: string) => { x: number; y: number } | undefined;
  reducedMotion?: boolean;
  /** The server's clock, milliseconds: cameras turn by it. */
  nowMs: number;
  dt: number;
  far: boolean;
}

/** Loose wires touch again after this long. */
const SPARK_S = () => 4 + Math.random() * 6;

export function attachStationCameras(
  scene: Scene,
  parent: TransformNode,
  view: Pick<StationView, "station" | "materials">,
  /** The camera pieces, for tests and review pages. */
  given?: StationKit,
  onFault?: (fault: CameraFault) => void,
) {
  const { station } = view,
    { plan } = station,
    eyes = cameraEyes(station),
    areas = createSeenAreas(scene, parent);
  let models: ReturnType<typeof createCameraModels> | undefined,
    disposed = false,
    drawn = "",
    latest: WatchFrame | undefined,
    heads: readonly (CameraPose & { z: number })[] = [];
  /** What each camera in the picture did in the last frame. */
  let last = new Map<string, { yaw: number; fell?: number; spark: number }>();
  const desks = cameraDesks(station);
  // Local observation only. Do not query a remote chair again on a shift boundary.
  let sawEmpty = false;
  const cutRooms = new Set<string>();
  const inverse = new Matrix();
  /** The nearest head on a line: how far along, in lengths of `along`. Render
   * world in. A broken one is only found by who looks at it. */
  function meet(origin: Vector3, direction: Vector3, radiusM: number) {
    if (!heads.length) return undefined;
    parent.computeWorldMatrix(true).invertToRef(inverse);
    const from = Vector3.TransformCoordinates(origin, inverse),
      along = Vector3.TransformNormal(direction, inverse),
      square = along.lengthSquared();
    let best:
      { id: string; at: number; near: number; broken: boolean } | undefined;
    for (const { eye, z, fell } of heads) {
      const x = eye.x - from.x,
        y = z - from.y,
        n = -eye.y - from.z,
        at = (x * along.x + y * along.y + n * along.z) / square,
        past = x * x + y * y + n * n - at * at * square;
      if (at <= 0 || past > radiusM * radiusM || at > (best?.at ?? Infinity))
        continue;
      best = {
        id: eye.id,
        at,
        near: Math.max(0, at - Math.sqrt((radiusM * radiusM - past) / square)),
        broken: fell !== undefined,
      };
    }
    return best;
  }
  const load = (kit: StationKit) => {
    if (!disposed)
      models = createCameraModels(
        scene,
        parent,
        kit,
        plan,
        view.materials,
        eyes.values().next().value,
      );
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
  /** What hides on a deck as its doors and lines stand, kept while they stay so. */
  let walls: {
    key: string;
    lines?: readonly BeamObject[];
    beam?: PrefabBeamModel;
  } = { key: "" };
  const wallsOf = (
    deck: number,
    passages: StationPassages,
    lines: WatchFrame["lines"],
  ) => {
    const key = `${deck}:${[...passages.doors].sort().join()}`;
    if (key !== walls.key || lines !== walls.lines) {
      const beam = stationBeamModel(station, deck, passages);
      walls = {
        key,
        lines,
        beam: beam && {
          ...beam,
          objects: [...beam.objects, ...(lines ?? [])],
        },
      };
    }
    return walls.beam;
  };
  return {
    /** Once per frame, after the drones moved. True when other meshes are drawn. */
    update(f: WatchFrame): boolean {
      sections = f.sections;
      const broken = new Set(f.watch?.broken),
        follows = new Map(f.watch?.watching?.map((w) => [w.cameraId, w])),
        before = last,
        now: typeof last = new Map(),
        dt = Number.isFinite(f.dt) ? f.dt : 0,
        poses: (CameraPose & { z: number })[] = [],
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
            old = before.get(eye.id),
            follow = follows.get(eye.id),
            watcher = cameraWatcher(
              eye,
              f.nowMs,
              follow,
              follow?.seen ? f.person?.(follow.characterId) : undefined,
            );
          if (!works) watcher.yaw = old?.yaw ?? eye.yaw;
          else if (old) {
            const way = watcher.yaw - old.yaw,
              turn = Math.atan2(Math.sin(way), Math.cos(way)),
              most = EASE_RATE * dt;
            if (Math.abs(turn) > most)
              watcher.yaw = old.yaw + Math.sign(turn) * most;
          }
          if (works) watchers.push(watcher);
          const own = { yaw: watcher.yaw, spark: 0 } as {
            yaw: number;
            fell?: number;
            spark: number;
          };
          now.set(eye.id, own);
          const z = f.floorM + CAMERA_LENS_M,
            fault = (kind: CameraFault["kind"]) =>
              onFault?.({
                kind,
                id: eye.id,
                x: eye.x,
                y: eye.y,
                at: new Vector3(eye.x, z - 0.1, -eye.y),
                away: new Vector3(
                  Math.sin(eye.wallYaw),
                  0,
                  -Math.cos(eye.wallYaw),
                ),
                floorM: f.floorM,
              });
          if (broken.has(eye.id)) {
            // One that hung in pieces when it came into view just hangs there.
            const fresh = !!old && old.fell === undefined;
            own.fell = fresh ? 0 : (old?.fell ?? Infinity) + dt;
            own.spark = old && !fresh ? old.spark - dt : SPARK_S();
            if (fresh) fault("break");
            else if (own.spark <= 0) {
              own.spark = SPARK_S();
              fault("spark");
            }
          }
          poses.push({
            eye,
            z,
            yaw: watcher.yaw,
            fell:
              own.fell !== undefined && f.reducedMotion ? Infinity : own.fell,
            lamp: works
              ? LAMPS[stages.get(eye.id) ?? (follow ? "suspicious" : "unaware")]
              : undefined,
          });
        }
      last = now;
      heads = poses;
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
      if (!f.watch || f.deck === undefined) {
        sawEmpty = false;
        cutRooms.clear();
      } else if (
        f.watch.cutCameras &&
        room &&
        !desks.some((d) => d.room === room.id)
      )
        cutRooms.add(room.id);
      else if (
        desks.length &&
        room &&
        desks.every((d) => d.room === room.id && f.rooms.has(room.id))
      ) {
        const beam = wallsOf(f.deck, f.passages(), f.lines);
        if (
          f.watch.cutCameras ||
          (beam && desks.every((d) => clearLine(beam, f.at, 1.5, d, 1.25)))
        ) {
          sawEmpty = !!f.watch.cutCameras || !onCameraShift(f.nowMs) || dark;
        }
      }
      for (const n of f.watch?.notices ?? []) {
        if (!n.seen || n.watcherKind !== "camera") continue;
        sawEmpty = false;
        const known = eyes.get(n.watcherId);
        if (known) cutRooms.delete(known.room);
      }
      if (sawEmpty || cutRooms.size)
        for (const area of shown)
          if (
            area.watcher.kind === "camera" &&
            (sawEmpty || cutRooms.has(eyes.get(area.watcher.id)?.room ?? ""))
          )
            area.quiet = true;
      changed =
        areas.update(
          shown,
          f.floorM,
          shown.length ? wallsOf(f.deck!, f.passages(), f.lines) : walls.beam,
          (id) => {
            const eye = eyes.get(id);
            // While it follows somebody it turns further than it swings.
            return eye && follows.has(id)
              ? { yaw: eye.wallYaw, swing: cameraTurnLimit(eye) }
              : eye;
          },
          f.dt,
        ) || changed;
      return changed;
    },
    /** The camera under the cursor, and how far. */
    cursor: (origin: Vector3, direction: Vector3) =>
      meet(origin, direction, CURSOR_M),
    /** Where an aim line ends on one that still hangs. */
    beamClip(origin: Vector3, direction: Vector3, range: number) {
      const hit = meet(origin, direction, HOUSING_M);
      return hit && !hit.broken && hit.near < range ? hit.near : undefined;
    },
    parts: (id: string) => models?.parts(id),
    /** Middle of the head in the picture now, station frame, over the floor. */
    placeOf(id: string) {
      const pose = heads.find(({ eye }) => eye.id === id);
      return pose && { x: pose.eye.x, y: pose.eye.y, z: CAMERA_LENS_M };
    },
    /** Which way one looks in the picture. */
    yawOf: (id: string) => heads.find(({ eye }) => eye.id === id)?.yaw,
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
          reported: n.reason === "reported",
          guard: n.watcherKind === "guard",
          by:
            n.watcherKind === "camera"
              ? ("camera" as const)
              : n.watcherKind === "keeper" || n.watcherKind === "guard"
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
