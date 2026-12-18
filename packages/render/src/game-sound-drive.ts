import type { MountAudio, SoundState } from "./game-sound";

/** Nozzle offset from the rendered ship origin, rotated into renderer X/-Z. */
export type DriveSound = {
  size: "MD" | "LG";
  throttle: number;
  x: number;
  z: number;
};

// Scatter pressure pulses and short, ragged ignition cracks across a circular
// buffer. Wrapping the tails keeps the pressure continuous at the loop seam.
function exhaustLoop(ctx: BaseAudioContext) {
  const rate = 12000,
    seconds = 6;
  const buffer = ctx.createBuffer(1, rate * seconds, rate);
  const pcm = buffer.getChannelData(0);
  for (let i = 0; i < seconds * 120; i++) {
    const bass = i % 3 === 0;
    const start = Math.floor(Math.random() * pcm.length);
    const length = Math.round(
      rate *
        (bass ? 0.12 + Math.random() * 0.11 : 0.009 + Math.random() * 0.035),
    );
    const hz = bass ? 44 + 38 * Math.random() : 180 + Math.random() * 760;
    const strength = bass
      ? 0.48 + Math.random() * 0.48
      : 0.12 + Math.random() ** 3 * 0.98;
    // Advance one resonator per grain so a first burn doesn't require a
    // trigonometric call for every sample in every overlapping pulse.
    const phase = (2 * Math.PI * hz) / rate;
    const resonance = 2 * Math.cos(phase);
    let before = -Math.sin(phase),
      wave = 0,
      grit = 0;
    for (let j = 0; j < length; j++) {
      const f = j / length;
      const decay = (1 - f) * (1 - f);
      const envelope =
        strength * Math.min(1, f * (bass ? 12 : 46)) * decay * decay;
      const next = resonance * wave - before;
      before = wave;
      wave = next;
      if (!bass) grit = 0.65 * grit + 0.35 * (Math.random() * 2 - 1);
      pcm[(start + j) % pcm.length] += envelope * (wave + 1.9 * grit);
    }
  }
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.78 * Math.tanh(pcm[i] * 0.63);
  return buffer;
}

export function createDriveRumble(
  ctx: BaseAudioContext,
  output: AudioNode,
  target: (param: AudioParam, value: number, time: number) => void,
) {
  // Prepare the shared waveform alongside the other beds, ahead of flight.
  const buffer = exhaustLoop(ctx);
  let listenerX = 0,
    listenerZ = 0,
    rightX = 1,
    rightZ = 0,
    zoom = 1;

  function voice(large: boolean) {
    const source = ctx.createBufferSource();
    const volume = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    volume.gain.value = 0;
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = large ? 0.72 : 0.96;
    source.connect(volume).connect(stereo).connect(output);
    source.start(0, large ? 2.47 : 0);
    return { source, volume, stereo };
  }

  // One voice per size, located at its thrust-weighted centre. Multiple
  // simultaneous drives add weight without multiplying mixer load or peaks.
  function bank(size: DriveSound["size"]) {
    const large = size === "LG";
    let sound: ReturnType<typeof voice> | undefined;
    let x = 0,
      z = 0,
      level = 0;
    function position() {
      if (!sound || !level) return;
      const dx = x - listenerX;
      const dz = z - listenerZ;
      const distance = Math.hypot(dx, dz);
      const pan = (dx * rightX + dz * rightZ) / Math.hypot(8 * zoom, distance);
      const gain = level / (zoom * (1 + distance / 55));
      target(sound.stereo.pan, Math.round(pan * 128) / 128, 0.045);
      target(sound.volume.gain, Math.round(gain * 1024) / 1024, 0.08);
    }
    return {
      position,
      update(state: SoundState) {
        x = z = level = 0;
        let weight = 0,
          throttle = 0;
        if (
          state.powered &&
          (state.scene === "helm" || state.scene === "deck")
        ) {
          for (const drive of state.drives ?? []) {
            if (drive.size !== size || !(drive.throttle > 0)) continue;
            const t = Math.min(1, drive.throttle);
            weight += t;
            throttle = Math.max(throttle, t);
            x += t * drive.x;
            z += t * drive.z;
          }
        }
        if (!weight) {
          if (sound) target(sound.volume.gain, 0, 0.18);
          return;
        }
        x /= weight;
        z /= weight;
        sound ??= voice(large);
        const body = Math.min(1.3, 1 + 0.15 * (weight - throttle));
        level =
          (large ? 0.36 : 0.27) *
          body *
          throttle *
          (state.scene === "deck" ? 0.54 : 1);
        target(
          sound.source.playbackRate,
          (large ? 0.72 : 0.96) + (0.13 * Math.round(throttle * 64)) / 64,
          0.21,
        );
        position();
      },
      dispose() {
        sound?.source.stop();
        sound?.source.disconnect();
        sound?.volume.disconnect();
        sound?.stereo.disconnect();
      },
    };
  }
  const medium = bank("MD"),
    large = bank("LG");
  return {
    listener(next: Parameters<MountAudio>[2]) {
      listenerX = next.target.x;
      listenerZ = next.target.z;
      rightX = Math.sin(next.alpha);
      rightZ = -Math.cos(next.alpha);
      zoom = Math.max(1, Math.sqrt(next.radius / 130));
      medium.position();
      large.position();
    },
    update(state: SoundState) {
      medium.update(state);
      large.update(state);
    },
    dispose() {
      medium.dispose();
      large.dispose();
    },
  };
}
