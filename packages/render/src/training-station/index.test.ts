import { afterEach, expect, it, vi } from "vitest";
import {
  canCarryFlashlight,
  createTrainingStation,
  type Reading,
  type Settings,
} from "./index";

const frame = vi.hoisted(() => vi.fn<(draw: () => void) => void>());
vi.mock("@babylonjs/core/Engines/engine", async () => {
  const { NullEngine } = await import("@babylonjs/core/Engines/nullEngine");
  return {
    Engine: class extends NullEngine {
      constructor() {
        super();
      }
      override runRenderLoop(draw: () => void) {
        frame(draw);
      }
    },
  };
});
vi.mock("../crew-displays", () => ({
  createCrewDisplay: async () => undefined,
}));
const update = vi.hoisted(() => vi.fn());
vi.mock("../crew-arena", async (original) => ({
  ...(await original<typeof import("../crew-arena")>()),
  createArenaCrew: async () => ({
    setAppearance: vi.fn(),
    update,
    setEmpty: vi.fn(),
    dispose: vi.fn(),
  }),
}));

const settings: Settings = {
  selected: "compact-carbine",
  combat: true,
  crouching: false,
  pitch: 0.82,
  lane: "Range",
  revision: 0,
  targetRate: 1,
};

function open(variant: "station" | "studio") {
  const canvas = new EventTarget() as HTMLCanvasElement;
  const report = vi.fn();
  const reportRange = vi.fn<(reading: Reading) => void>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const station = createTrainingStation(
    canvas,
    {},
    { variant, report, reportRange },
  );
  station.configure(settings, {});
  return { station, report, reportRange, draw: frame.mock.calls.at(-1)![0] };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("permits the flashlight only on practice items with a one-hand model", async () => {
  for (const id of ["compact-pistol", "heavy-handgun", "pistol", "stun-gun"])
    expect(canCarryFlashlight(id)).toBe(true);
  expect(canCarryFlashlight("rifle")).toBe(false);
  expect(canCarryFlashlight("unknown")).toBe(false);
  const { station, report, draw } = open("station");
  try {
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(""));
    for (const selected of ["compact-pistol", "compact-carbine"]) {
      station.configure(
        { ...settings, selected, secondaryHandOccupied: true },
        {},
      );
      draw();
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          secondaryHandOccupied: selected === "compact-pistol",
        }),
      );
    }
  } finally {
    station.dispose();
  }
});

it("stops even when the host leaves before the model loads", async () => {
  const { station, report, reportRange } = open("station");
  station.keys.add("KeyW");
  station.dispose();
  station.dispose();
  await vi.waitFor(() => expect(station.scene.isDisposed).toBe(true));
  expect(station.keys.size).toBe(0);
  expect(report).not.toHaveBeenCalled();
  expect(reportRange).not.toHaveBeenCalled();
});

it("keeps Atlas and game controls, gear and scene resources local to each visit", async () => {
  for (const variant of ["station", "studio"] as const) {
    const { station, report, reportRange, draw } = open(variant);
    try {
      await vi.waitFor(() => expect(report).toHaveBeenCalledWith(""));
      expect(!!station.scene.getMeshByName("guide light")).toBe(
        variant === "station",
      );
      draw();
      expect(reportRange).toHaveBeenLastCalledWith(
        expect.objectContaining({ worn: "original", near: -1 }),
      );
      station.keys.add("KeyW");
      station.keys.add("KeyA");
      window.dispatchEvent(Object.assign(new Event("keyup"), { code: "KeyA" }));
      expect([...station.keys]).toEqual(["KeyW"]);
      window.dispatchEvent(new Event("blur"));
      expect(station.keys.size).toBe(0);
      const wheel = Object.assign(new Event("wheel", { cancelable: true }), {
        deltaY: -100,
      });
      const before = station.scene.activeCamera!.orthoTop!;
      station.zoom(wheel as WheelEvent);
      draw();
      expect(wheel.defaultPrevented).toBe(true);
      expect(station.scene.activeCamera!.orthoTop).toBeLessThan(before);
      station.wear("t2");
      station.configure({ ...settings, lane: "Lockers", revision: 1 }, {});
      draw();
      expect(reportRange).toHaveBeenLastCalledWith(
        expect.objectContaining({ worn: "t2", near: 1 }),
      );
    } finally {
      station.dispose();
    }
    expect(station.scene.isDisposed).toBe(true);
  }
});
