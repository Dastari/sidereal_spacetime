import { voiceLimit } from "./sound-engine";
import type { shipSamples } from "./ship-sound";

// Unrebased renderer coordinates, exactly as sampled at tracer release.
// The renderer pools paths, so an active voice must keep its own copy.
type Path = {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
};
export type RoundEmitter = (
  path: Path,
  travelMs: number,
  ageMs: number,
  local: boolean,
  heavy: boolean,
  flak?: boolean,
) => void;
export type MountAudio = (
  originX: number,
  originY: number,
  camera: {
    target: { x: number; y: number; z: number };
    alpha: number;
    radius: number;
  },
) => RoundEmitter | undefined;

type Voice = {
  release: () => void;
  source: AudioBufferSourceNode;
  volume: GainNode;
  stereo: StereoPannerNode;
  path: Path;
  fired: number;
  travel: number;
  level: number;
  pan: number;
  gain: number;
};

export function createRoundAudio(
  ctx: BaseAudioContext,
  output: AudioNode,
  samples: ReturnType<typeof shipSamples>,
) {
  // Independent budgets keep a distant fusillade from eating local muzzle
  // attacks or the normal warning/UI allocation. No queued catch-up bursts.
  const muzzles = new Set<Voice>(),
    passes = new Set<Voice>();
  let x = 0,
    y = 0,
    z = 0,
    rightX = 1,
    rightZ = 0,
    zoom = 1,
    previous = ctx.currentTime,
    lead = 0.045;

  function position(v: Voice, initial: boolean) {
    const now = ctx.currentTime;
    if (v.travel && now >= v.fired + v.travel - 0.01) return;
    const p = v.path;
    const d = v.travel
      ? p.length * Math.min(1, Math.max(0, (now - v.fired) / v.travel))
      : 0;
    const dx = p.x - x + p.dx * d,
      dz = p.z - z + p.dz * d;
    const distance = Math.hypot(dx, dz, p.y - y);
    const pan = (dx * rightX + dz * rightZ) / Math.hypot(6 * zoom, distance);
    const level = v.level / (zoom * (1 + distance / (v.travel ? 14 : 55)));
    if (initial) {
      v.volume.gain.value = level;
      v.stereo.pan.value = pan;
    } else {
      if (v.gain !== level) v.volume.gain.setTargetAtTime(level, now, 0.009);
      if (v.pan !== pan) v.stereo.pan.setTargetAtTime(pan, now, 0.009);
    }
    v.gain = level;
    v.pan = pan;
  }

  function play(
    cue: "flak" | "pdc" | "cannon" | "flyby",
    path: Path,
    local: boolean,
    fired: number,
    travel = 0,
    delay = 0,
  ) {
    const bank = travel ? passes : muzzles;
    if (bank.size >= (local ? voiceLimit.round : voiceLimit.remote)) return;
    const sample = samples.sample(cue);
    if (!sample) return;
    const { buffer, offset, duration } = sample;
    const source = ctx.createBufferSource(),
      volume = ctx.createGain(),
      stereo = ctx.createStereoPanner();
    source.buffer = buffer;
    source.playbackRate.value = 0.91 + 0.18 * Math.random();
    const voice = {
      release: sample.release,
      source,
      volume,
      stereo,
      fired,
      travel,
      pan: 0,
      gain: 0,
      path: { ...path },
      level:
        ((cue === "cannon" ? 0.8 : 1) * (travel || local ? 1 : 0.72)) /
        Math.sqrt(1 + bank.size * 0.13),
    };
    position(voice, true);
    source.connect(volume).connect(stereo).connect(output);
    bank.add(voice);
    source.onended = () => {
      sample.release();
      bank.delete(voice);
      source.disconnect();
      volume.disconnect();
      stereo.disconnect();
    };
    source.start(fired + delay, offset, duration);
    if (travel) {
      // Stop cleanly even when the path ends beside the listener.
      volume.gain.setTargetAtTime(0, fired + travel - 0.01, 0.002);
      source.stop(fired + travel);
    }
  }

  const emit: RoundEmitter = (path, travelMs, ageMs, local, heavy, flak) => {
    // A short scheduling lead absorbs frame jitter. Discard expired attacks
    // after a stall instead of firing several at the same audio sample.
    if (ageMs > 90 || !Number.isFinite(path.length)) return;
    const fired = ctx.currentTime + Math.max(0, lead - ageMs / 1000);
    play(heavy ? "cannon" : flak ? "flak" : "pdc", path, local, fired);
    if (!path.length) return;
    // Put the passing crack just before closest approach, then follow the
    // coasting round. Never play a flyby beyond the confirmed end of a path.
    const dx = x - path.x,
      dz = z - path.z;
    const along = Math.min(
      path.length,
      Math.max(0, dx * path.dx + dz * path.dz),
    );
    if (Math.hypot(dx - along * path.dx, dz - along * path.dz) > 90) return;
    const travel = travelMs / 1000;
    const delay = Math.max(0.012, (travel * along) / path.length - 0.025);
    play("flyby", path, local, fired, travel, delay);
  };

  const frame: MountAudio = (originX, originY, camera) => {
    // Listen at the orbit focus so the high tactical camera can still
    // distinguish adjacent mounts. Screen-right is independent of elevation.
    x = originX + camera.target.x;
    y = camera.target.y;
    z = -originY + camera.target.z;
    rightX = Math.sin(camera.alpha);
    rightZ = -Math.cos(camera.alpha);
    zoom = Math.max(1, Math.sqrt(camera.radius / 130));
    // Preserve inter-round spacing when several releases fall in one slow
    // frame. Ease back to the normal lead to avoid bunching on recovery.
    const now = ctx.currentTime;
    lead = Math.min(0.09, Math.max(0.045, lead - 0.002, now - previous));
    previous = now;
    for (const v of muzzles) position(v, false);
    for (const v of passes) position(v, false);
    return emit;
  };
  function clear() {
    for (const bank of [muzzles, passes]) {
      for (const v of bank) {
        v.release();
        v.source.stop();
        v.source.disconnect();
      }
      bank.clear();
    }
  }
  return { frame, clear };
}
