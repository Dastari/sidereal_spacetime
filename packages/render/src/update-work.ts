import type { Scene } from "@babylonjs/core/scene";

// Each mark ends the named section. Keep the same columns on a ship, in
// transit and on a station, even if the scene changes during a recording.
const sections = () => ({
  updatePreparationMs: 0,
  updateMotionMs: 0,
  updatePassagesMs: 0,
  updateStationAudioMs: 0,
  updateWalkMs: 0,
  updateCabinMs: 0,
  updatePlayerMs: 0,
  updateOutsideCrewMs: 0,
  updateCameraMs: 0,
  updateStationSightMs: 0,
  updateRoomsMs: 0,
  updateStationLightsMs: 0,
  updateStationFlickerMs: 0,
  updateStationEquipmentMs: 0,
  updateStationRoutesMs: 0,
  updateStationProximityMs: 0,
  updateStationChatterMs: 0,
  updateStationPeopleMs: 0,
  updateStationDoorsMs: 0,
  updateSignsMs: 0,
  updateInteriorSightMs: 0,
  updateRemoteCrewMs: 0,
  updatePrewarmMs: 0,
  updateShipSystemsMs: 0,
  updateDockStateMs: 0,
  updateCutawayMs: 0,
  updateEnvironmentMs: 0,
  updateLocalLightsMs: 0,
  updatePresentationMs: 0,
  updateWatchMs: 0,
  updateFactoriesMs: 0,
  updateStationExteriorsMs: 0,
  updateGatesMs: 0,
  updateEffectsMs: 0,
  updateRemoteShipsMs: 0,
  updateDistantHullMs: 0,
  updateLandingGearMs: 0,
  updateDocksMs: 0,
  updateSpaceObjectsMs: 0,
  updateCombatMs: 0,
  updateLampsMs: 0,
  updateAppearanceMs: 0,
  prepareRenderMs: 0,
  targetViewMs: 0,
  stationScreensMs: 0,
  shipScreensMs: 0,
});
export type UpdateMark = (
  section: keyof ReturnType<typeof sections>,
  end?: number,
) => void;

const gap = () => ({
  gapRows: 0,
  gapNetMs: 0,
  gapStoresMs: 0,
  gapAppMs: 0,
  gapSceneMs: 0,
  gapSoundMs: 0,
  gapGuiMs: 0,
});
export type GapWork = ReturnType<typeof gap>;
export type ObserveGap = (add: (work: Partial<GapWork>) => void) => () => void;

export const updateWork = new WeakMap<Scene, ReturnType<typeof watchUpdates>>();

export function watchUpdates(
  scene: Scene,
  observe?: ObserveGap,
  now = () => performance.now(),
) {
  let times = sections(),
    between = gap(),
    cursor = 0;
  const keys = Object.keys(between) as (keyof GapWork)[];
  const missing = Object.fromEntries(keys.map((key) => [key, undefined]));
  let submitted: number | undefined;
  const engine = scene.getEngine();
  // WebGPU flushes its commands and frees deferred resources before this
  // notification. This tail also includes the recorder itself.
  const end = engine.onEndFrameObservable.add(() => {
    submitted ??= now();
  });
  const detach = observe?.((work) => {
    for (const key of keys) between[key] += work[key] ?? 0;
  });
  const mark: UpdateMark = (section, end = now()) => {
    times[section] += end - cursor;
    cursor = end;
  };
  return {
    begin(start: number) {
      times = sections();
      cursor = start;
      return mark;
    },
    take(start: number, previousEnd?: number) {
      const tail =
        previousEnd === undefined || submitted === undefined
          ? undefined
          : Math.max(0, submitted - previousEnd);
      const result = {
        ...times,
        gapFrameTailMs: tail,
        gapUnattributedMs:
          previousEnd === undefined
            ? undefined
            : Math.max(
                0,
                start -
                  previousEnd -
                  (tail ?? 0) -
                  between.gapNetMs -
                  between.gapStoresMs -
                  between.gapAppMs -
                  between.gapSceneMs -
                  between.gapSoundMs -
                  between.gapGuiMs,
              ),
        ...(previousEnd === undefined || !observe ? missing : between),
      };
      submitted = undefined;
      between = gap();
      return result;
    },
    stop() {
      engine.onEndFrameObservable.remove(end);
      detach?.();
    },
  };
}
