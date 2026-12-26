import type { SoundState } from "./game-sound";
import type { ShipCue as SoundCue } from "./ship-sound-catalogue";
export type SoundOutput = "automatic" | "headphones" | "speakers" | "surround";
export function layout(mode: SoundOutput, max: number) {
  if (mode === "headphones") return "headphones";
  if (mode === "speakers" || !(max >= 6)) return "speakers";
  return max >= 8 ? 8 : 6;
}

import { starShade } from "./star-sound";
export const suitCutoff = 480;
// Separate reservations prevent one family from consuming another's last
// voice. Earlier cutoffs reserve UI, local gunfire and the direct strike.
export const voiceLimit = {
  scene: 14,
  critical: 18,
  ui: 20,
  same: 4,
  round: 32,
  remote: 16,
  weapons: 28,
  burst: 3,
  small: 5,
  beds: 14,
  drive: 5,
  thunder: 36,
  echo: 24,
} as const;
export const weaponRank = {
  own: 100,
  shot: 60,
  blast: 80,
  pass: 50,
  impact: 45,
  handling: 40,
  tail: 30,
  small: 12,
};
/** Four volume groups into the master volume and a safety limiter. */
export function createMixer(ctx: BaseAudioContext) {
  const master = ctx.createGain(),
    limiter = ctx.createDynamicsCompressor(),
    field = ctx.createGain(),
    pressure = ctx.createGain();
  // Only the pressure wave bypasses this dip. The effects slider and master still apply.
  field.connect(master);
  pressure.connect(master);
  limiter.threshold.value = -6;
  limiter.ratio.value = 10;
  limiter.knee.value = 5;
  master.connect(limiter).connect(ctx.destination);
  const bus = () => {
    const gain = ctx.createGain();
    gain.connect(field);
    return gain;
  };
  // A DynamicsCompressorNode accepts at most two channels. Split only
  // at the master so discrete thunder shares every slider and jump dip.
  let channels = 2;
  let surround: AudioNode[] = [];
  function output(mode: SoundOutput): SoundOutput {
    const layoutMode = layout(mode, ctx.destination.maxChannelCount);
    const count = typeof layoutMode === "number" ? layoutMode : 2;
    if (count === channels) return mode;
    master.disconnect();
    limiter.disconnect();
    for (const n of surround) n.disconnect();
    surround = [];
    try {
      ctx.destination.channelCount = count;
      if (ctx.destination.channelCount !== count) throw Error("channel count");
      if (count > 2) {
        const split = ctx.createChannelSplitter(count),
          merge = ctx.createChannelMerger(count);
        surround.push(split, merge);
        master.connect(split);
        for (let i = 0; i < count; i++) {
          const mono = ctx.createDynamicsCompressor();
          mono.channelCount = 1;
          mono.channelCountMode = "explicit";
          mono.threshold.value = -9;
          mono.ratio.value = 14;
          mono.knee.value = 4;
          split.connect(mono, i);
          mono.connect(merge, 0, i);
          surround.push(mono);
        }
        merge.connect(ctx.destination);
        channels = count;
        return mode;
      }
    } catch {
      master.disconnect();
      for (const n of surround) n.disconnect();
      surround = [];
      mode = "speakers";
    }
    channels = 2;
    master.connect(limiter).connect(ctx.destination);
    return mode;
  }
  return {
    output,
    master,
    wave: { output: pressure, dip: field.gain },
    buses: { music: bus(), ambience: bus(), effects: bus(), ui: bus() },
  };
}
export type Buses = {
  music: AudioNode;
  ambience: AudioNode;
  effects: AudioNode;
  ui: AudioNode;
};
export const menuCues: SoundCue[] = [
  "click",
  "open",
  "close",
  "confirm",
  "error",
  "notify",
];
const uiCues = new Set<SoundCue>([
  ...menuCues,
  "target-inspect",
  "target-pick",
  "quest-accept",
  "quest-step",
  "quest-done",
  "hatch-refused",
  "buy",
  "sell",
  "snap",
]);
export const critical = new Set<string>([
  // What a strike does to the power of a ship.
  "trip-out",
  "trip-back",
  "radiation-warning",
  "hull-breach",
  "part-lost",
  "hold-full",
  "alarm-air",
  "air-loss",
  "alarm-magazine",
  "alarm-detected",
  "field-low",
  "shield-down",
  "shield-up",
  "critical",
  "incoming",
  "guide-alert",
  "guide-evacuate",
  "guide-clear",
  "strike-leader",
  "strike-shield",
  "strike-hull",
  "strike-rock",
  "crane-hold",
  "crane-power-loss",
  "shield-fray",
  "breach",
  "fire",
  "oxygen",
  "intruder",
  "repressurize",
  "warning",
  "lock",
  "hurt",
  "death",
  "shield",
  "explosion",
  "airlock",
  // No random pitch variation on a timed gate transition.
  "gate-charge",
  "gate-charge-ring",
  "jump-enter",
  "jump-exit",
  "drive-enter",
  "drive-exit",
  "jump-pull",
  "jump-front",
]);
/** Where a shot rings in each scene: a ship's rooms, an open station, or a suit in vacuum. */
const spaces: Record<SoundState["scene"], "interior" | "open" | "vacuum"> = {
  menu: "open",
  deck: "interior",
  training: "open",
  helm: "interior",
  eva: "vacuum",
};
const acoustic: Record<SoundState["scene"], [number, number]> = {
  menu: [9500, 0],
  deck: [6700, 0.19],
  training: [9700, 0.126],
  helm: [7700, 0.072],
  eva: [3300, 0.012],
};

const bodyCues = new Set<SoundCue>([
  "magboot",
  "step",
  "soft-carpet",
  "grating",
  "land",
  "crouch",
  "stand",
  "vault",
  "ladder-hand",
  "ladder-foot",
  "visor-close",
  "visor-open",
  "hurt",
  "death",
  "oxygen",
  "come-round",
  "fade-out",
]);
export function category(cue: SoundCue, who?: string) {
  if (uiCues.has(cue)) return "ui";
  if (!who && bodyCues.has(cue)) return "body";
  if (cue.startsWith("guide-") || cue === "air-loss" || cue === "departure")
    return "comms";
  return "scene";
}

export function createSceneMix(ctx: BaseAudioContext, buses: Buses) {
  const score = starShade(ctx, buses.music),
    shade = starShade(ctx, buses.ambience);
  const stellar = ctx.createGain();
  stellar.connect(buses.ambience);
  const world = ctx.createGain();
  world.connect(buses.effects);
  const room = ctx.createGain(),
    damp = ctx.createBiquadFilter();
  room.gain.value = 0;
  damp.frequency.value = 2840;
  room.connect(damp);
  const taps: AudioNode[] = [];
  for (const [offset, side] of [
    [0.043, -0.64],
    [0.078, 0.68],
  ]) {
    const delay = ctx.createDelay(0.1),
      pan = ctx.createStereoPanner();
    delay.delayTime.value = offset;
    pan.pan.value = side;
    damp.connect(delay).connect(pan).connect(world);
    taps.push(delay, pan);
  }
  function filtered(out: AudioNode, reflect = false) {
    const node = ctx.createBiquadFilter();
    node.type = "lowpass";
    node.Q.value = -3;
    node.connect(out);
    if (reflect) {
      node.frequency.value = acoustic.menu[0];
      node.connect(room);
    }
    return node;
  }
  // Preserve the approved tone and slider of every recording, including
  // breathing on Ambience and one's own footsteps on Effects.
  const scene = filtered(world, true),
    body = filtered(buses.effects, true),
    comms = filtered(buses.effects, true);
  const cabin = filtered(shade.input),
    suit = filtered(shade.input);
  let previous: SoundState["scene"] = "menu",
    lastTone = 0;
  return {
    world,
    scene,
    body,
    comms,
    cabin,
    suit,
    stellar,
    ui: buses.ui,
    music: score.input,
    ambience: buses.ambience,
    update(
      s: SoundState,
      weaponSpace: (space: (typeof spaces)[keyof typeof spaces]) => void,
    ) {
      const now = ctx.currentTime;
      if (previous !== s.scene) {
        previous = s.scene;
        weaponSpace(spaces[previous]);
        const [tone, echo] = acoustic[previous];
        scene.frequency.setTargetAtTime(tone, now, 0.17);
        body.frequency.setTargetAtTime(tone, now, 0.17);
        comms.frequency.setTargetAtTime(tone, now, 0.17);
        room.gain.setTargetAtTime(echo, now, 0.11);
      }
      const tone = s.scene === "eva" ? 1450 : s.exterior ? 10800 : 5900;
      if (tone !== lastTone) {
        lastTone = tone;
        cabin.frequency.setTargetAtTime(tone, now, 0.12);
        suit.frequency.setTargetAtTime(tone, now, 0.12);
      }
      const star =
        s.scene === "menu" ||
        s.scene === "training" ||
        s.scene === "eva" ||
        s.jump === "travel"
          ? undefined
          : s.star;
      score.update(star);
      shade.update(star);
    },
    dispose() {
      score.dispose();
      shade.dispose();
      for (const n of [
        scene,
        world,
        body,
        comms,
        stellar,
        cabin,
        suit,
        room,
        damp,
        ...taps,
      ])
        n.disconnect();
    },
  };
}
