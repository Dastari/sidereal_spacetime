import { afterEach, describe, expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createSceneTimeline } from "./scene-timeline";

describe("createSceneTimeline", () => {
  let kit: ReturnType<typeof kitFixture> | undefined;
  afterEach(() => {
    kit?.ui.dispose();
    vi.unstubAllGlobals();
    kit = undefined;
  });

  test("renders stage actors and 6 tracks, selects cues/actors, scrubs ruler, and drags cues snapped to 100 ms", () => {
    kit = kitFixture(960, 560);
    const { ui } = kit;
    const timeline = createSceneTimeline(ui, "test-timeline");
    const selectCue = vi.fn();
    const selectActor = vi.fn();
    const scrub = vi.fn();
    const moveCue = vi.fn();

    ui.draw = () => {
      timeline.draw(
        { x: 0, y: 0, w: 960, h: 560 },
        {
          key: "scene:demo",
          durationMs: 12_000,
          playheadMs: 3_000,
          playing: false,
          reducedMotion: false,
          fadeAlpha: 0,
          camera: { x: 0, y: 1, distance: 9, yaw: 0 },
          actors: [
            {
              id: "host",
              label: "Oliver Shevchuk",
              isPlayer: false,
              x: 0,
              y: 0,
              facing: 0,
              moving: false,
              speaking: true,
              selected: true,
            },
            {
              id: "visitor",
              label: "Player",
              isPlayer: true,
              x: 0,
              y: 2,
              facing: Math.PI,
              moving: false,
              speaking: false,
            },
          ],
          speech: {
            speaker: "Oliver Shevchuk",
            text: "Welcome to Keystone.",
            bubble: false,
          },
          cues: [
            {
              id: "cam-1",
              kind: "camera",
              atMs: 0,
              durationMs: 2_000,
              label: "Atrium shot",
            },
            {
              id: "line-1",
              kind: "say",
              atMs: 2_500,
              durationMs: 4_000,
              label: "Welcome line",
            },
          ],
          selectedCueId: "line-1",
          selectCue,
          selectActor,
          scrub,
          moveCue,
        },
      );
    };

    ui.paint();

    const actorHit = ui.hits.find(
      (h) => h.id === "test-timeline-stage-actor-visitor",
    );
    expect(actorHit).toBeDefined();
    actorHit!.action?.();
    expect(selectActor).toHaveBeenCalledWith("visitor");

    const cueHit = ui.hits.find((h) => h.id === "test-timeline-cue-line-1");
    expect(cueHit).toBeDefined();
    cueHit!.action?.();
    expect(selectCue).toHaveBeenCalledWith("line-1");

    // Drag cue horizontally -> snaps to 100 ms and calls moveCue(id, atMs, done).
    cueHit!.drag?.(80, 0);
    cueHit!.drop?.(0, 0);
    expect(moveCue).toHaveBeenCalled();
    const lastCall = moveCue.mock.calls.at(-1)!;
    expect(lastCall[0]).toBe("line-1");
    expect(lastCall[1] % 100).toBe(0);
    expect(lastCall[1]).toBeGreaterThan(2_500);
    expect(lastCall[2]).toBe(true);

    // Clicking ruler scrubs playhead.
    const ruler = ui.hits.find((h) => h.id === "test-timeline-ruler");
    expect(ruler).toBeDefined();
    vi.spyOn(ui, "pointerPosition").mockReturnValue({
      x: ruler!.rect.x + ruler!.rect.w * 0.5,
      y: ruler!.rect.y + 4,
    });
    ruler!.action?.();
    expect(scrub).toHaveBeenCalledWith(6_000);
  });
});
