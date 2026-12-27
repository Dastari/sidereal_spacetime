import { createBlastResponse } from "./blast-response";
import { starShade } from "./star-sound";
import { COMPARTMENT_PRESSURE as pressure } from "@sidereal/sim/compartment-pressure";
import { createRoomEcho } from "./room-echo";
import type { SoundState } from "./game-sound";
import type { ShipCue as SoundCue } from "./ship-sound-catalogue";
export type SoundOutput = "automatic" | "headphones" | "speakers" | "surround";
export function layout(mode: SoundOutput, max: number) {
  if (mode === "headphones") return "headphones";
  if (mode === "speakers" || !(max >= 6)) return "speakers";
  return max >= 8 ? 8 : 6;
}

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
  "touch-glass",
  "bearing",
  "ping-send",
  "ping-return",
  "ping-distant",
  "helm-danger",
  "trade-change",
  "chat-arrival",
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
const acoustic: Record<SoundState["scene"], number> = {
  menu: 9500,
  deck: 6700,
  training: 9700,
  helm: 7700,
  eva: 3300,
};

const bodyCues = new Set<SoundCue>([
  "sleeve",
  "body-fall",
  "suit-fasten",
  "helmet-seat",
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
  if (!who && contactCues.has(cue)) return "contact";
  return "scene";
}

/** Missing or invalid telemetry must never keep the last compartment's vacuum. */
export function airFraction(s: SoundState) {
  if (
    s.dead ||
    s.scene === "menu" ||
    s.jump === "travel" ||
    s.scene === "training"
  )
    return 1;
  if (s.scene === "eva") return 0;
  const kpa = s.pressureKpa;
  return kpa !== undefined && Number.isFinite(kpa)
    ? Math.max(0, Math.min(1, kpa / pressure.nominalKpa))
    : 1;
}
const contactCues = new Set<SoundCue>([
  "gun-torn",
  "plate-torn",
  "hull-hit",
  "impact-armour",
  "impact-composite",
  "impact-frame",
  "frame",
  "hull-deep",
  "creak",
  "explosion",
  "strike-hull",
  "hull-breach",
  "part-lost",
  "cutter-bite",
  "puff",
  "hatch",
  "airlock",
  "drive-enter",
  "drive-exit",
  "jump-enter",
  "jump-exit",
  "jump-pull",
  "jump-front",
]);

export function createSceneMix(ctx: BaseAudioContext, buses: Buses) {
  const full = (ctx.sampleRate || 48000) / 2;
  function medium(output: AudioNode) {
    const tone = ctx.createBiquadFilter(),
      feed = ctx.createGain();
    tone.Q.value = -3;
    tone.frequency.value = full;
    feed.connect(tone).connect(output);
    return { feed, tone };
  }
  const blast = createBlastResponse(ctx, buses.effects, buses.ambience);
  const outside = medium(blast.world),
    background = medium(blast.background);
  const score = starShade(ctx, buses.music),
    shade = starShade(ctx, background.feed);
  const stellar = ctx.createGain();
  stellar.connect(background.feed);
  const world = outside.feed;
  const echo = createRoomEcho(ctx, world);
  const weapon = ctx.createGain();
  weapon.connect(outside.tone);
  weapon.connect(echo.weapon);
  function filtered(out: AudioNode, reflect = false) {
    const node = ctx.createBiquadFilter();
    node.type = "lowpass";
    node.Q.value = -3;
    node.connect(out);
    if (reflect) {
      node.frequency.value = acoustic.menu;
      node.connect(echo.send);
    }
    return node;
  }
  // Preserve the approved tone and slider of every recording, including
  // breathing on Ambience and one's own footsteps on Effects.
  const boots = ctx.createGain(),
    breath = ctx.createGain();
  boots.connect(blast.world);
  breath.connect(buses.ambience);
  const scene = filtered(world, true),
    contact = filtered(outside.tone, true),
    body = filtered(boots, true);
  // Both paths share one source and playback clock. Crossfade the sends,
  // including calls already in flight, without filtering the room twice.
  const comms = ctx.createGain(),
    airLoss = ctx.createGain(),
    warningTrim = ctx.createGain(),
    roomSpeech = ctx.createGain(),
    receiver = ctx.createGain(),
    high = ctx.createBiquadFilter(),
    radio = ctx.createWaveShaper(),
    speaker = filtered(buses.effects);
  comms.connect(roomSpeech).connect(scene);
  comms.connect(receiver);
  // Only the radio removes the notice's strong 89 Hz pulse.
  airLoss.connect(roomSpeech);
  warningTrim.gain.value = 1.39;
  airLoss.connect(warningTrim).connect(receiver);
  receiver.gain.value = 0;
  high.type = "highpass";
  high.frequency.value = 230;
  high.Q.value = -3;
  speaker.frequency.value = 3700;
  const curve = new Float32Array(513);
  for (let i = 0; i < curve.length; i++) {
    const x = i / 256 - 1;
    curve[i] = Math.tanh(1.15 * x);
  }
  radio.curve = curve;
  receiver.connect(high).connect(radio).connect(speaker);
  function fade(param: AudioParam, on: boolean, now: number) {
    if (air < 0) {
      param.value = on ? 1 : 0;
      return;
    }
    const level = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(level, now);
    param.linearRampToValueAtTime(on ? 1 : 0, now + 0.2);
  }
  const cabin = filtered(shade.input),
    suit = filtered(breath);
  // Keep each source on its original slider, even inside the helmet.
  function helmetSend(input: AudioNode, out: AudioNode) {
    const delay = ctx.createDelay(0.02),
      wet = ctx.createGain();
    delay.delayTime.value = 0.007;
    wet.gain.value = 0;
    input.connect(delay).connect(wet).connect(out);
    return { delay, wet };
  }
  const foot = helmetSend(body, boots),
    mask = helmetSend(suit, breath);
  let air = -1,
    closed = false,
    low = false,
    touch = false,
    vacuum = false;

  let previous: SoundState["scene"] = "menu",
    lastTone = 0;
  return {
    echoReady: echo.ready,
    blast,
    world,
    contact,
    vacuum: () => vacuum,
    touching: () => touch,
    canHear(bus: ReturnType<typeof category>, cue: SoundCue, who?: string) {
      if (!vacuum) return true;
      if (bus === "comms") return closed;
      if (who) return false;
      if (bus === "contact")
        return touch || cue === "cutter-bite" || cue === "puff";
      return bus !== "scene";
    },
    weapon,
    scene,
    body,
    comms,
    airLoss,
    cabin,
    suit,
    stellar,
    ui: buses.ui,
    music: score.input,
    ambience: background.feed,
    update(
      s: SoundState,
      weaponSpace: (space: (typeof spaces)[keyof typeof spaces]) => void,
    ) {
      const now = ctx.currentTime;
      const fraction = airFraction(s);
      const active = !s.dead && s.scene !== "menu" && s.jump !== "travel";
      const sealed = active && !!s.helmetSealed;
      const oxygen = active && !!s.lowOxygen;
      const coupled = active && !!s.hullContact;
      const empty = fraction <= 0.005;
      blast.update(active && (!empty || coupled));
      if (
        air !== fraction ||
        closed !== sealed ||
        low !== oxygen ||
        touch !== coupled
      ) {
        if (air < 0 || sealed !== closed || empty !== vacuum) {
          fade(roomSpeech.gain, !sealed && !empty, now);
          fade(receiver.gain, sealed, now);
        }
        air = fraction;
        closed = sealed;
        low = oxygen;
        touch = coupled;
        const cutoff = Math.min(
          closed ? 6000 : full,
          400 * (full / 400) ** air,
        );
        outside.tone.frequency.setTargetAtTime(cutoff, now, 0.08);
        background.tone.frequency.setTargetAtTime(cutoff, now, 0.08);
        world.gain.setTargetAtTime(Math.sqrt(air), now, 0.09);
        background.feed.gain.setTargetAtTime(Math.sqrt(air), now, 0.09);
        boots.gain.setTargetAtTime(1 + 0.24 * (1 - air), now, 0.09);
        breath.gain.setTargetAtTime(
          1 + 0.31 * (1 - air) + (low ? 0.22 : 0),
          now,
          0.11,
        );
        mask.wet.gain.setTargetAtTime(closed ? 0.105 : 0, now, 0.07);
        foot.wet.gain.setTargetAtTime(closed ? 0.105 : 0, now, 0.07);
      }
      if (previous !== s.scene || vacuum !== empty) {
        vacuum = empty;
        previous = s.scene;
        weaponSpace(vacuum ? "vacuum" : spaces[previous]);
        const tone = acoustic[previous];
        scene.frequency.setTargetAtTime(tone, now, 0.17);
        contact.frequency.setTargetAtTime(tone, now, 0.17);
        body.frequency.setTargetAtTime(tone, now, 0.17);
      }
      echo.update(
        !active || empty || s.scene === "eva" ? undefined : s.surroundings,
      );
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
      for (const n of [
        contact,
        airLoss,
        warningTrim,
        roomSpeech,
        receiver,
        high,
        radio,
        speaker,
        outside.tone,
        background.tone,
        background.feed,
        boots,
        breath,
        mask.wet,
        mask.delay,
        foot.wet,
        foot.delay,
      ])
        n.disconnect();
      blast.dispose();
      echo.dispose();
      score.dispose();
      shade.dispose();
      for (const n of [scene, world, body, comms, stellar, cabin, suit, weapon])
        n.disconnect();
    },
  };
}
