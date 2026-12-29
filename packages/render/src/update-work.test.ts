import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { expect, it, vi } from "vitest";
import { createFrameCapture } from "./frame-capture";
import { updateWork, type ObserveGap } from "./update-work";

it("charges the gap to the next completed frame, keeps update sections exclusive and detaches", () => {
  vi.useFakeTimers();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const instrument = new SceneInstrumentation(scene);
  const capture = createFrameCapture(scene, () => {});
  const stop = vi.fn();
  let add: Parameters<ObserveGap>[0];
  try {
    expect(updateWork.has(scene)).toBe(false);
    capture.start(
      instrument,
      () => undefined,
      (record) => {
        add = record;
        return stop;
      },
    );
    const clock = updateWork.get(scene)!;
    const start = performance.now();
    add!({ gapNetMs: 300 });
    clock.begin(start)("updateWalkMs", start + 2);
    capture.record(start, 5, 2, 3);
    vi.advanceTimersByTime(7);
    engine.endFrame();
    add!({ gapNetMs: 1, gapRows: 3 });
    add!({ gapNetMs: 2, gapAppMs: 4 });
    const mark = clock.begin(start + 60);
    mark("updateStationLightsMs", start + 61);
    mark("updateStationPeopleMs", start + 65);
    mark("updateStationLightsMs", start + 67);
    capture.record(start + 60, 11, 7, 4);
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(capture.json()!)).toMatchObject({
      metrics: {
        gapNetMs: { samples: 1, mean: 3 },
        updateStationPeopleMs: { samples: 2, mean: 2 },
      },
      longFrames: [
        {
          betweenFramesMs: 55,
          gapFrameTailMs: 2,
          gapUnattributedMs: 46,
          gapRows: 3,
          updateWalkMs: 0,
          updateStationLightsMs: 3,
          updateStationPeopleMs: 4,
        },
      ],
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(updateWork.has(scene)).toBe(false);
  } finally {
    capture.dispose();
    instrument.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});
