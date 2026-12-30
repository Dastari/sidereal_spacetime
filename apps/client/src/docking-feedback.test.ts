import { expect, it, vi } from "vitest";
import {
  createDockingFeedback,
  prepareDocking,
  type DockingVisit,
} from "./docking-feedback";
import type { SoundCue } from "@sidereal/render/game-sound";

function fixture(kind = "collar") {
  const play = vi.fn(),
    stop = vi.fn();
  const dock = createDockingFeedback({ play, stop });
  const at = (
    phase: string,
    elapsed = 0,
    collarOut = false,
    changes: Partial<DockingVisit> = {},
  ) => {
    const row = {
      shipId: "wren",
      stationId: "wharf",
      berthId: "N2",
      kind,
      phase,
      elapsed,
      collarOut,
      phaseMicros: 100n,
      pad: kind === "pad" ? { elapsed, approach: 6 } : undefined,
      ...changes,
    };
    dock.update(row, -0.3, true);
    const soon: SoundCue[] = [];
    prepareDocking(row, soon);
    return soon;
  };
  return {
    ...dock,
    at,
    play,
    stop,
    cues: () => play.mock.calls.map(([cue]) => cue),
  };
}

it("seeks into the recorded bridge and seals once on server confirmation, even if the clock runs ahead", () => {
  const d = fixture();
  expect(d.at("assigned")).toContain("dock-clamp");
  expect(d.at("clamping")).toEqual(["collar-out", "clamps", "collar-seal"]);
  expect(d.at("docked", 0.21)).toContain("collar-in");
  expect(d.play.mock.lastCall).toEqual([
    "collar-out",
    0.85,
    -0.3,
    0,
    1,
    { motion: { elapsed: 0.21, duration: 3.2 }, muffle: 0.24 },
  ]);
  d.at("docked", 3);
  expect(d.notice()).toBeUndefined();
  d.at("docked", 3.1, true);
  d.at("docked", 4, true);
  expect(d.notice()).toBe("wren:100");
  expect(d.at("releasing")).toContain("berth-push");
  expect(d.notice()).toBeUndefined();
  d.at("releasing", 0.3);
  d.at("releasing", 1);
  d.at("releasing", 2.5);
  d.at("releasing", 4);
  d.at("departing");
  expect(d.cues()).toEqual([
    "dock-clamp",
    "collar-out",
    "clamps",
    "collar-seal",
    "dock-release",
    "collar-in",
    "berth-push",
  ]);
  expect(d.stop).not.toHaveBeenCalled();
});

it("never replays a first snapshot, replaced visit, cancelled approach, interrupted extension or reconnect", () => {
  const d = fixture();
  d.at("docked", 1);
  d.at("docked", 3, true);
  d.reset();
  d.at("clamping");
  d.at("docked", 0, false, { berthId: "N3" });
  d.at("docked", 3, true, { berthId: "N3" });
  d.at("clamping");
  d.update(undefined);
  d.at("docked", 0);
  d.at("docked", 3, true);
  d.at("clamping");
  d.at("docked");
  d.at("releasing");
  d.at("docked", 4, true);
  expect(d.notice()).toBeUndefined();
  expect(d.cues()).toEqual(["collar-out", "dock-release"]);
  expect(d.stop).toHaveBeenCalledWith("collar-out");
});

it("silences obstructed retraction, resumes after clearance and ignores rejoining mid-release", () => {
  const d = fixture();
  d.at("docked", 5, true);
  for (const t of [0, 0.12, 0.02, 0.26, 0.01, 0.31]) d.at("releasing", t);
  expect(d.cues()).toEqual(["dock-release", "collar-in", "collar-in"]);
  expect(d.stop).toHaveBeenCalledWith("collar-in");
  d.reset();
  for (const t of [0, 0.4, 3]) d.at("releasing", t);
  expect(d.play).toHaveBeenCalledTimes(3);
});

it("locks the private hangar after sinking, independently of stairs or public platform return", () => {
  const d = fixture("pad");
  d.at("clamping");
  d.at("sinking");
  expect(d.notice()).toBeUndefined();
  d.at("docked");
  expect(d.notice()).toBe("wren:100");
  d.at("docked", 3, true);
  expect(d.cues()).toEqual([
    "pad-settle",
    "pad-down",
    "pad-lock",
    "stairs-out",
  ]);
  d.at("returning");
  d.at("docked", 10, true);
  expect(d.notice()).toBeUndefined();
});

it("completes a cargo berth at capture without a bridge or a second notice", () => {
  const d = fixture("cargo");
  d.at("clamping");
  d.at("docked");
  expect(d.notice()).toBe("wren:100");
  d.at("docked", 3, true);
  expect(d.cues()).toEqual(["confirm"]);
});
