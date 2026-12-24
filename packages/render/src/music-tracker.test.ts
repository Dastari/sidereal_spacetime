import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { compileSong, Player, SampleBank, type SongSource } from "soundplan";
import { expect, it, vi } from "vitest";
import { listMusic } from "./game-sound-bed";
import catalogue from "./music-catalogue.json";
import { allowWindow, checkTimeline, TrackerPlayer } from "./music-tracker";

const station = catalogue.find(({ id }) => id === "25-station-synth-v01")!;
const tracker = station.tracker!;
function asset(name: string) {
  const data = readFileSync(
    new URL("../../../apps/client/public/music/" + name, import.meta.url),
  );
  expect(createHash("sha256").update(data).digest("hex")).toBe(
    name.split(".")[0],
  );
  return data;
}
function recordingScore(): SongSource {
  return JSON.parse(asset(station.score).toString());
}

it("ships the station recording by default with a complete, matching optional bank", () => {
  expect(listMusic().find(({ id }) => id === station.id)).toMatchObject({
    bytes: station.bytes,
    format: station.format,
  });
  expect(catalogue.some((row) => row.tracker?.enabled)).toBe(false);
  const data = asset(tracker.file);
  const score = recordingScore();
  const { song, instruments, origin } = JSON.parse(data.toString());
  const notes = compileSong(song);
  const recorded = compileSong(score);
  expect(checkTimeline(recorded, notes)).toBe(score.recording![0]);
  expect(notes.notes).toHaveLength(313);
  const files = new SampleBank(instruments).files(notes);
  expect(files.size).toBe(104);
  expect(origin.sourceHash).toBe(station.sourceHash);
  expect(new Set(Object.keys(origin.edits))).toEqual(files);
  let bytes = data.length;
  for (const file of files) bytes += asset(file).length;
  expect(bytes).toBe(tracker.bytes);
  expect(() =>
    checkTimeline(recorded, { ...notes, lengthSeconds: 59.95 }),
  ).toThrow(/incompatible/i);
});

it("returns to the recording unless the next window is explicitly cleared", () => {
  const param = () => ({
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  });
  const recording = param(),
    notes = param();
  const queue = (t: number, extend: boolean) =>
    allowWindow(
      recording as unknown as AudioParam,
      notes as unknown as AudioParam,
      t,
      extend,
    );
  queue(1, false);
  expect(recording.linearRampToValueAtTime.mock.calls).toEqual([
    [0, 1.08],
    [1, 1.5],
  ]);
  expect(notes.linearRampToValueAtTime.mock.calls).toEqual([
    [1, 1.08],
    [0, 1.5],
  ]);
  queue(1.5, true);
  expect(recording.cancelScheduledValues.mock.calls[0]![0]).toBeLessThan(1.42);
  expect(recording.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 2);
  expect(notes.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 2);
});

it("loads the complete recording if the optional score fails verification", async () => {
  const score = recordingScore();
  const load = vi.spyOn(Player.prototype, "load").mockResolvedValue();
  const ctx = {
    createGain: () => ({ connect: vi.fn() }),
  } as unknown as BaseAudioContext;
  try {
    const player = new TrackerPlayer(
      ctx,
      {} as AudioNode,
      (f) => f,
      96000000,
      tracker.file,
      station.gainDb,
      async () => {
        throw Error("checksum");
      },
    );
    await player.load(score);
    expect(load).toHaveBeenCalledExactlyOnceWith(score);
  } finally {
    load.mockRestore();
  }
});
