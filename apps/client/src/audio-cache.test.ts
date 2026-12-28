import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import type { SceneState } from "@sidereal/render";
import {
  createMixer,
  createSoundscape,
  type SoundState,
} from "@sidereal/render/game-sound";
import { shipUrl } from "@sidereal/render/ship-sound";
import { createGameAudio } from "./game-audio";
import { createWorldSound } from "./game-audio-events";

afterEach(() => vi.unstubAllGlobals());

// Let the same client events as a flight choose the cues. Include a live
// launcher, quest, visor, thrust and stellar beds while charging the ring.
function flight() {
  let state!: SoundState;
  const update = createWorldSound({
    ...createGameAudio(),
    play: () => {},
    update: (v) => {
      if (v) state = v;
    },
  });
  const ship = {
    selfCharacterId: "me",
    mountShipId: "ship",
    shipSystems: { shipId: "ship", revision: 1n },
    seated: true,
    flightActuators: [{ throttle: 1 }],
    x: 0,
    y: 0,
    localX: 0,
    localY: 0,
    heading: 0,
    pilotMounts: [{ component: "cannon.sm", mount: "a" }],
  } as unknown as SceneState;
  const work = {
    shipId: "ship",
    quests: [{ questId: "q", state: "active", steps: [{ have: 0 }] }],
    pirates: [],
    shapes: [],
    rocks: [],
    impacts: [],
    launchers: [{}],
    items: [],
    pressure: [],
    holes: 0,
    beams: [],
    veins: [],
    chunks: new Map(),
    holds: new Map(),
  } as unknown as Parameters<typeof update>[1]["work"];
  update(ship, { cruise: true, shield: 1, helmetSealed: false, work });
  update.equipmentMoment([], false, true);
  update.starMoment({ id: "sun", sort: "sun", near: 0.6, sweep: 0 });
  const helm = state;
  update.gateMoment({
    gates: [
      {
        id: "g",
        look: "ring",
        phase: "charging",
        shipId: "ship",
        length: 4,
        elapsed: 1,
        x: 0,
        y: 0,
        heading: 0,
        busy: false,
        arriving: 0,
        factionId: "",
      },
    ],
  });
  const charge = state;
  update.gateMoment({
    gates: [],
    jump: {
      phase: "travel",
      elapsed: 1,
      length: 12,
      ship: { length: 10, width: 4 },
    },
  });
  return { helm, charge, travel: state };
}

it.each([32, 64])(
  "flies a minute at the helm and through a jump without fetching any clip twice at %i MB",
  async (limit) => {
    const { helm, charge, travel } = flight();
    const requests: string[] = [],
      decoded: string[] = [],
      played: string[] = [];
    vi.stubGlobal("navigator", {
      maxTouchPoints: limit === 32 ? 1 : 0,
      deviceMemory: 8,
    });
    vi.stubGlobal("fetch", async (path: string) => {
      requests.push(path);
      return {
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode(path).buffer,
      };
    });
    // The catalogue records frames per take. The decoder loads all takes.
    class Decoder {
      constructor(
        _channels = 1,
        _length = 1,
        readonly rate = 48000,
      ) {}
      async decodeAudioData(bytes: ArrayBuffer) {
        const path = new TextDecoder().decode(bytes);
        decoded.push(path);
        const file = new URL(
          "../public" + path.replace(/[^/]+$/, "bank.json"),
          import.meta.url,
        );
        const cue = path.split("/").pop()!.split(".")[0];
        const bank = JSON.parse(readFileSync(file, "utf8"));
        const { frames, channels, count } = bank[cue];
        return {
          path,
          length: (frames * count * this.rate) / 48000,
          numberOfChannels: channels,
          duration: (frames * count) / 48000,
        };
      }
    }
    vi.stubGlobal("OfflineAudioContext", Decoder);
    const param = {
      value: 1,
      setTargetAtTime() {},
      cancelScheduledValues() {},
      setValueAtTime() {},
      linearRampToValueAtTime() {},
    };
    const node = () => ({
      attack: { ...param },
      release: { ...param },
      detune: { ...param },
      setPeriodicWave() {},
      gain: { ...param },
      pan: { ...param },
      playbackRate: { ...param },
      frequency: { ...param },
      delayTime: { ...param },
      Q: { ...param },
      threshold: { ...param },
      ratio: { ...param },
      knee: { ...param },
      buffer: undefined as { path: string } | undefined,
      start() {
        if (this.buffer?.path) played.push(this.buffer.path);
      },
      connect: (out: unknown) => out,
      disconnect() {},
      stop() {},
    });
    const clock = Object.assign(new Decoder(), {
      currentTime: 0,
      createPeriodicWave: node,
      createOscillator: node,
      createBuffer: (_channels: number, frames: number) => ({
        getChannelData: () => new Float32Array(frames),
      }),
      createGain: node,
      createBiquadFilter: node,
      createDelay: node,
      createBufferSource: node,
      createStereoPanner: node,
      createDynamicsCompressor: node,
      createWaveShaper: node,
    });
    const ctx = clock as unknown as BaseAudioContext;
    const mix = createMixer(ctx);
    const sound = createSoundscape(ctx, mix.buses, mix.wave);
    let peak = 0,
      settled = 0;
    try {
      // Start after the separate first-minute network allowance has expired.
      for (let frame = 0; frame < 60 * 60; frame++) {
        clock.currentTime = 61 + frame / 60;
        sound.update(
          frame < 900 || frame >= 2400 ? helm : frame < 1800 ? charge : travel,
        );
        if (frame === 600) sound.play("missile-load");
        if (frame === 1200) sound.play("hull-hit");
        if (frame === 1500) sound.play("jump-enter");
        if (frame === 2250) sound.play("jump-exit");
        if (frame === 2700) sound.play("warning");
        if (frame === 3000) sound.prepare("door-open");
        if (frame === 3300) sound.play("door-open");
        await Promise.resolve();
        // The phone may restore a played clip or fill a newly freed gap.
        // Between those events no further decodes should take place.
        if (frame % 300 === 200) settled = decoded.length;
        if (frame % 300 === 299) expect(decoded.length).toBe(settled);
        peak = Math.max(peak, sound.weaponStats().bytes);
      }
      if (limit === 64) expect(peak).toBeGreaterThan(49_000_000);
      expect(peak).toBeLessThanOrEqual(limit * 1_000_000);
      expect(sound.weaponStats().waiting).toBe(0);
      expect(requests.length).toBeGreaterThan(50);
      expect(new Set(requests).size).toBe(requests.length);
      if (limit === 64) expect(new Set(decoded).size).toBe(decoded.length);
      for (const cue of [
        "hull-hit",
        "warning",
        "door-open",
        "missile-load",
        "jump-enter",
        "jump-exit",
        "gate-hum",
        "jump-travel",
      ] as const)
        expect(played).toContain(shipUrl(cue));
    } finally {
      sound.dispose();
    }
  },
);
