import { voiceLimit } from "./sound-engine";
import type { Facility } from "@sidereal/content/industry-core";
import type { MachineSize } from "@sidereal/content/factory";
import type { SoundState, MountAudio } from "./game-sound";
import { muffled } from "./muffle";
import { starLayers, type StarReading } from "./star-sound";
import { sampleBank } from "./sample-bank";
import {
  takes,
  revisedShipSounds,
  workShipSounds,
  miningShipSounds,
  pressureShipSounds,
  fieldSounds,
  environmentSounds,
  handlingSounds,
  flightSounds,
  soundscapeSounds,
  equipmentSounds,
  stellarSounds,
  stormShipSounds,
  actionShipSounds,
  LOOP_GUARD,
  hasLoop,
  loopSeconds,
  type ShipCue,
  type ShipLoop,
} from "./ship-sound-catalogue";

export type DriveSound = {
  size: "SM" | "MD" | "LG";
  throttle: number;
  x: number;
  z: number;
};
type Located = {
  distance: number;
  pan: number;
  /** Shut doors and walls on the way, see `muffled`. */
  muffle?: number;
};
export type Machine = Located & {
  id: string;
  facility: Facility;
  size: MachineSize;
  state:
    | "start"
    | "idle"
    | "working"
    | "starved"
    | "blocked"
    | "stopping"
    | "fault"
    | "batch-done";
  power: number;
};
export type Belt = Located & {
  kind:
    | "straight"
    | "corner-left"
    | "corner-right"
    | "ramp-up"
    | "ramp-down"
    | "lift-up"
    | "lift-down"
    | "splitter"
    | "merger"
    | "sorter"
    | "buffer";
  state:
    "running" | "idle" | "blocked" | "unpowered" | "damaged" | "obstructed";
  /** Surface metres per second and fraction of occupied slots. */
  speed: number;
  load: number;
};
// Smaller values win. A sustained warning only sounds on entry.
const periods = {
  incoming: 2.6,
  critical: 3,
  breach: 3.7,
  fire: 4,
  "reactor-alarm": 4.2,
  oxygen: 4.4,
  warning: 5,
  lock: 5.5,
  intruder: 6,
  caution: 8,
  docking: 10,
  notice: 15,
};
type Alarm = keyof typeof periods;
type BeltEvent = Located & {
  cue:
    | "gate"
    | "merge"
    | "item"
    | "feed"
    | "corner"
    | "ramp-roller"
    | "jam"
    | "power-loss";
};
/** Something that keeps running where it stands: a lift cabin, a drone, its siren, a jump gate. */
export type LocatedLoop = Located & {
  kind:
    | "port-mains"
    | "port-pipes"
    | "port-draft"
    | "port-races"
    | "port-fan"
    | "coil-field"
    | "storm-bed"
    | "vision-hum"
    | "mask-breath"
    | "pulse"
    | "static-bed"
    | "spot-turn"
    | "own-hangar"
    | "lift-cabin"
    | "drone-hover"
    | "drone-heavy"
    | "drone-siren"
    | "gate-hum"
    | "jump-travel"
    | "tractor-hold"
    | "rock-beam"
    | "builder-fly"
    | "builder-weld"
    | "hologram-hold"
    | "hull-air"
    | "plasma-surge"
    | "shield-simmer"
    | "shield-strain"
    | "grey-fog"
    | "text-idle"
    | "crane-travel"
    | "winch-up"
    | "winch-down";
  /** 0..1 before distance. */
  level?: number;
  rate?: number;
  /** When its first second was, in seconds of `performance.now()`: beds that share it sound
   * together, whenever each of them begins. Without it a bed begins anywhere. */
  sinceS?: number;
};
export type ShipTelemetry = StarReading & {
  loops?: readonly LocatedLoop[];
  /** Loops of the field in which the ship is, 0 to 1 each. A name without a recording is silent. */
  fields?: Readonly<Record<string, number>>;
  /** Cues to warm before an action. Cold one-shots are dropped. */
  soon?: readonly ShipCue[];
  room?: "bridge" | "quarters" | "cargo" | "corridor" | "engine-room";
  alarms?: readonly Alarm[];
  /** The occupied room already has a dedicated air warning. */
  localPressureWarning?: boolean;
  machines?: readonly Machine[];
  belts?: readonly Belt[];
  beltBeat?: { beat: number; events: readonly BeltEvent[] };
  reactorRate?: number;
  boost?: number;
  retro?: Omit<DriveSound, "size">;
  jets?: number;
  breach?: boolean;
  exterior?: boolean;
};
const finite = (v: number) => (Number.isFinite(v) ? v : 0);
const unit = (v: number) => Math.min(1, Math.max(0, finite(v)));
const range = (v: Located) => 1 / (1 + Math.max(0, finite(v.distance)) / 8);
/** Range and what is in the way: how loud it arrives. */
const heard = (v: Located) => range(v) * muffled(v.muffle).gain;
export function beltMix(belts: readonly Belt[]) {
  let weight = 0,
    load = 0,
    pan = 0,
    speed = 0,
    lift = 0,
    muffle = 0;
  for (const b of belts) {
    if (b.state !== "running" || !(b.speed > 0)) continue;
    const w = heard(b) ** 2;
    if (!w) continue;
    weight += w;
    muffle += (b.muffle ?? 0) * w;
    load += unit(b.load) * w;
    speed += finite(b.speed) * w;
    pan += finite(b.pan) * w;
    if (b.kind.startsWith("lift")) lift = Math.max(lift, w);
  }
  const divisor = weight || 1;
  return {
    level: Math.min(0.76, Math.sqrt(weight) * 0.29),
    load: load / divisor,
    pan: pan / divisor,
    rate: Math.min(1.8, 0.46 + (0.42 * speed) / divisor),
    lift,
    muffle: muffle / divisor,
  };
}
// A later cut supersedes the same key in an earlier bank. Resolve this once,
// without fetching audio or searching every revision in the frame loop.
const shipRevision = new Map<string, string>();
for (const [revision, keys] of [
  ["r003", revisedShipSounds],
  ["r004", workShipSounds],
  ["r005", miningShipSounds],
  ["r006", pressureShipSounds],
  ["r007", actionShipSounds],
  ["r008", stormShipSounds],
  ["r009", stellarSounds],
  ["r010", equipmentSounds],
  ["r011", fieldSounds],
  ["r012", environmentSounds],
  ["r013", handlingSounds],
  ["r014", soundscapeSounds],
  ["r015", flightSounds],
] as const)
  for (const key of keys) shipRevision.set(key, revision);

export const shipUrl = (key: ShipCue | ShipLoop) =>
  key === "air-loss" || key === "departure"
    ? `/audio/notices/r001/${key}.opus`
    : `/audio/ship/${shipRevision.get(key) ?? "r002"}/${key}.opus`;

export function shipSamples(ctx: BaseAudioContext) {
  const bank = sampleBank(ctx),
    last = new Map<ShipCue, number>();
  function prepare(key: ShipCue | ShipLoop) {
    return bank.preload(shipUrl(key));
  }
  function sample(key: ShipCue) {
    const buffer = bank.get(shipUrl(key));
    if (!buffer) {
      void prepare(key);
      return;
    }
    const count = takes[key],
      prev = last.get(key) ?? -1;
    const i =
      prev < 0
        ? Math.floor(Math.random() * count)
        : count === 1
          ? 0
          : (prev + 1 + Math.floor(Math.random() * (count - 1))) % count;
    last.set(key, i);
    const duration = buffer.duration / count;
    return {
      buffer,
      offset: duration * i,
      duration,
      release: bank.hold(buffer),
    };
  }
  return { sample, prepare, ready: (key: ShipCue) => !!bank.get(shipUrl(key)) };
}

export function shipBeds(
  ctx: BaseAudioContext,
  output: AudioNode,
  stars: AudioNode,
  suit: AudioNode,
  play: (
    cue: ShipCue,
    level?: number,
    pan?: number,
    delay?: number,
    rate?: number,
    from?: { muffle?: number },
  ) => void,
) {
  const bank = sampleBank(ctx);
  const voices = new Map<
    string,
    {
      source: AudioBufferSourceNode;
      volume: GainNode;
      pan: StereoPannerNode;
      /** Only for a bed that stands somewhere. */
      dull?: BiquadFilterNode;
      release: () => void;
    }
  >();
  const fading = new Set<() => void>();
  const targets = new WeakMap<AudioParam, number>();
  function target(param: AudioParam, v: number, time = 0.12) {
    v = Math.round(finite(v) * 1024) / 1024;
    if (targets.get(param) === v) return;
    targets.set(param, v);
    param.setTargetAtTime(v, ctx.currentTime, time);
  }
  const used = new Set<string>();
  let camera: Parameters<MountAudio>[2] | undefined;
  let current: SoundState | undefined;
  let disposed = false;
  const waiting = new Set<ShipLoop>();
  /** `level` is what arrives; `muffle` only makes it dull. */
  function bed(
    key: ShipLoop,
    level: number,
    rate = 1,
    pan = 0,
    muffle?: number,
    sinceS?: number,
  ) {
    // The beam goes completely silent between passes. Keep its recording
    // running through the null so its phase follows the other layers.
    if (!(level > 0.0005) && key !== "pulsar-beam") return;
    used.add(key);
    let v = voices.get(key);
    if (!v) {
      if (waiting.has(key) || voices.size + fading.size >= voiceLimit.beds)
        return;
      const buffer = bank.get(shipUrl(key));
      if (!buffer) {
        waiting.add(key);
        void bank.preload(shipUrl(key), true).then(() => {
          waiting.delete(key);
          if (!disposed && current && bank.get(shipUrl(key))) update(current);
        });
        return;
      }
      const source = ctx.createBufferSource(),
        volume = ctx.createGain(),
        stereo = ctx.createStereoPanner();
      volume.gain.value = 0;
      // The file repeats a little of itself at both ends, so neither the codec
      // nor resampling can leave a click at the join.
      const seconds = loopSeconds(key);
      source.loop = true;
      source.loopStart = LOOP_GUARD;
      source.loopEnd = LOOP_GUARD + seconds;
      source.buffer = buffer;
      let dull: BiquadFilterNode | undefined;
      if (muffle !== undefined) {
        dull = ctx.createBiquadFilter();
        dull.type = "lowpass";
        dull.Q.value = -3;
        dull.frequency.value = muffled(muffle).cutoff;
      }
      const side = source.connect(volume).connect(stereo);
      (dull ? side.connect(dull) : side).connect(
        stellarSounds.has(key)
          ? stars
          : key === "mask-breath" ||
              key === "pulse" ||
              key === "suit" ||
              key === "vision-hum"
            ? suit
            : output,
      );
      const into =
        sinceS === undefined
          ? Math.random() * seconds
          : Math.max(0, performance.now() / 1000 - sinceS) % seconds;
      source.start(0, LOOP_GUARD + into);
      v = { source, volume, pan: stereo, dull, release: bank.hold(buffer) };
      voices.set(key, v);
    }
    target(v.volume.gain, unit(level), key === "pulsar-beam" ? 0.045 : 0.12);
    // With the leaves: nine tenths of the way in 0.3 s.
    if (v.dull) target(v.dull.frequency, muffled(muffle).cutoff);
    target(v.source.playbackRate, rate, 0.21);
    target(v.pan.pan, Math.max(-1, Math.min(1, pan)), 0.045);
  }
  function drivePosition(x: number, z: number) {
    x -= camera?.target.x ?? 0;
    z -= camera?.target.z ?? 0;
    const zoom = Math.max(1, Math.sqrt((camera?.radius ?? 130) / 130));
    const a = camera?.alpha ?? Math.PI / 2,
      d = Math.hypot(x, z);
    return {
      pan: (x * Math.sin(a) - z * Math.cos(a)) / Math.hypot(8 * zoom, d),
      falloff: zoom * (1 + d / 55),
    };
  }
  function drives(s: SoundState) {
    if (!s.powered || s.scene === "menu" || s.scene === "training") return;
    const suit = s.scene === "eva";
    const thrust = unit(s.thrust);
    bed(
      "jet-burst",
      0.44 * unit(s.jets ?? (suit ? thrust : 0)),
      0.84 + thrust * 0.37,
    );
    if (suit && !s.drives?.length) return;
    const proximity = suit ? 0.14 : s.scene === "deck" ? 0.48 : 1;
    const speed = unit(s.speed / 110);
    bed(
      "idle",
      proximity * (0.29 - 0.23 * thrust),
      0.83 + 0.16 * speed + 0.21 * thrust,
    );
    bed("cruise", s.cruise ? 0.6 * proximity : 0, 0.93 + speed * 0.18);
    const retro = s.retro,
      burn = retro ? unit(retro.throttle) : thrust;
    const place = retro && drivePosition(retro.x, retro.z);
    bed(
      retro ? "burn-retro" : "burn",
      (proximity *
        (0.55 * unit((burn - 0.6) / 0.4) + 0.41 * unit(s.boost ?? 0))) /
        (place?.falloff ?? 1),
      0.92 + 0.19 * burn,
      place?.pan,
    );
    for (const size of ["SM", "MD", "LG"] as const) {
      let w = 0,
        x = 0,
        z = 0,
        t = 0;
      for (const d of s.drives ?? []) {
        if (d.size !== size) continue;
        const a = unit(d.throttle);
        w += a;
        t = Math.max(t, a);
        x += a * finite(d.x);
        z += a * finite(d.z);
      }
      if (!w) {
        if (size !== "MD" || s.drives?.length || suit) continue;
        t = thrust;
        w = 1;
      }
      const { pan, falloff } = drivePosition(x / w, z / w);
      const body = Math.min(1.3, 1 + 0.15 * (w - t));
      bed(
        size === "SM" ? "drive-sm" : size === "LG" ? "drive-lg" : "drive-md",
        (t * proximity * body * (size === "LG" ? 0.73 : 0.57)) / falloff,
        (size === "LG" ? 0.72 : size === "SM" ? 1.08 : 0.84) + 0.31 * t,
        pan,
      );
    }
  }
  let alarm: Alarm | undefined;
  let beat: number | undefined;
  function beltEvents(next: ShipTelemetry["beltBeat"]) {
    const last = beat;
    beat = next?.beat;
    if (!next || last === undefined || next.beat <= last) return;
    // One simultaneous network step can contain hundreds of changes.
    // Keep only the nearest of each kind, then two distinct details.
    const nearest = new Map<BeltEvent["cue"], BeltEvent>();
    for (const e of next.events) {
      if (
        e.distance < 18 &&
        heard(e) > (nearest.has(e.cue) ? heard(nearest.get(e.cue)!) : 0)
      )
        nearest.set(e.cue, e);
    }
    const ranked = [...nearest.values()].sort((a, b) => heard(b) - heard(a));
    for (const [i, e] of ranked.slice(0, 2).entries())
      play(
        e.cue,
        (e.cue === "jam" ? 0.68 : 0.62) * range(e),
        e.pan,
        i * 0.058,
        1,
        e,
      );
  }
  const previous = new Map<string, Machine["state"]>();
  let starStart = 0,
    radiationStart = 0;
  function layer(key: ShipLoop, gain: number, pan: number, offset: number) {
    const shield = key.startsWith("radiation-");
    const start = shield ? radiationStart : starStart;
    // Keep the informational shield crackle independent of dialogue.
    const level = current?.dialogue && !shield ? 0.2 : 0.6;
    bed(key, gain * level, 1, pan, undefined, start - offset);
  }
  function update(s: SoundState) {
    const before = current;
    current = s;
    used.clear();
    const menu = s.scene === "menu",
      eva = s.scene === "eva";

    if (!menu) {
      const room = eva
        ? "suit"
        : (s.room ?? (s.scene === "helm" ? "bridge" : "corridor"));
      bed(
        room,
        !s.powered && !eva
          ? 0.17
          : room === "bridge"
            ? 0.46
            : room === "corridor"
              ? 0.47
              : 0.56,
      );
      if (!eva && s.powered) {
        bed("reactor", 0.27, s.reactorRate);
        bed("air", 0.32);
        if (s.room === "engine-room") bed("coolant", 0.53);
      }
      if (s.breach) bed("rush", 0.65);
      drives(s);
      if (
        s.star?.id !== before?.star?.id ||
        s.star?.sort !== before?.star?.sort
      )
        starStart = performance.now() / 1000;
      if (
        s.radiation?.inside &&
        (!before?.radiation?.inside ||
          s.radiation.harmMicros !== before.radiation.harmMicros)
      )
        radiationStart = performance.now() / 1000;
      starLayers(s, layer);
      for (const [name, level] of Object.entries(s.fields ?? {}))
        if (hasLoop(name)) bed(name, level * (s.dialogue ? 0.5 : 1));
      if (before && before.scene === s.scene) {
        if (!!before.boost !== !!s.boost) {
          const source = s.boost ? s.retro : before.retro;
          play(
            s.boost ? (source ? "jet-light" : "boost") : "boost-off",
            0.72,
            source && drivePosition(source.x, source.z).pan,
          );
        }
        if (before.thrust < 0.78 && s.thrust >= 0.78 && !eva)
          play("creak", 0.52);
        if (!before.jets && s.jets) play("puff", 0.51);
      }
      beltEvents(s.beltBeat);
      const b = beltMix(s.belts ?? []);
      bed("belt", b.level * (0.51 + 0.49 * b.load), b.rate, b.pan, b.muffle);
      bed("rollers", b.load * b.level * 0.73, b.rate * 1.03, b.pan, b.muffle);
      bed("lift", b.lift * 0.48, b.rate, b.pan, b.muffle);
      // A swarm is one bed at its loudest member, not a pile of copies.
      const near = new Map<LocatedLoop["kind"], LocatedLoop>();
      for (const l of s.loops ?? []) {
        const best = near.get(l.kind);
        if (l.distance < 60 && heard(l) > (best ? heard(best) : 0))
          near.set(l.kind, l);
      }
      // The emergency loop already follows the oxygen reading. Never double it.
      if (
        (eva || s.helmetSealed) &&
        !s.dead &&
        s.jump !== "travel" &&
        !near.has("mask-breath")
      )
        bed("mask-breath", 0.145, 0.88);
      for (const [kind, l] of near)
        bed(
          kind,
          heard(l) *
            unit(l.level ?? 1) *
            (s.dialogue &&
            (equipmentSounds.has(kind) || soundscapeSounds.has(kind))
              ? 0.3
              : 1),
          Math.min(
            kind === "mask-breath" ? 2 : 1.5,
            Math.max(0.6, finite(l.rate ?? 1) || 1),
          ),
          l.pan,
          l.muffle ?? 0,
          l.sinceS,
        );
      const close = [...(s.machines ?? [])]
        .sort((a, b) => heard(b) - heard(a))
        .slice(0, 3);
      const running = new Set<ShipLoop>();
      for (const m of close) {
        const key = m.state === "working" ? m.facility : "machine-idle";
        const last = previous.get(m.id);
        // Live floors go straight to working. A continuous order can cross
        // batch-done on every cycle without restarting its motor.
        if (
          m.facility === "fabricator_sm" &&
          m.state === "working" &&
          last &&
          last !== "working" &&
          last !== "batch-done" &&
          last !== "start" &&
          m.power > 0
        )
          play("machine-start", range(m) * 0.74, m.pan, 0, 1, m);
        if (
          last &&
          last !== m.state &&
          m.state !== "working" &&
          m.state !== "idle"
        )
          play(
            m.state === "start" ? "machine-start" : m.state,
            range(m),
            m.pan,
            0,
            1,
            m,
          );
        if (
          !running.has(key) &&
          m.state !== "stopping" &&
          m.state !== "fault"
        ) {
          const speed = { sm: 1.23, md: 1, lg: 0.83, xl: 0.69 }[m.size];
          bed(
            key,
            heard(m) * unit(m.power) * 0.81,
            speed * (0.67 + 0.33 * unit(m.power)),
            m.pan,
            m.muffle ?? 0,
          );
          running.add(key);
        }
      }
      previous.clear();
      for (const m of close) previous.set(m.id, m.state);
      let call: Alarm | undefined;
      for (const a of s.alarms ?? [])
        if (!call || periods[a] < periods[call]) call = a;
      // Remember the ship warning even when its local replacement takes
      // precedence. Leaving that room must not call the same event again.
      if (
        call &&
        call !== alarm &&
        !(call === "oxygen" && s.localPressureWarning)
      )
        play(
          call === "reactor-alarm" ? "guide-alert" : call,
          call === "oxygen"
            ? 0.92
            : call === "warning"
              ? 0.82
              : call === "incoming"
                ? 0.94
                : 0.65,
        );
      alarm = call;
    } else {
      beat = undefined;
      alarm = undefined;
      previous.clear();
    }
    for (const [key, v] of voices)
      if (!used.has(key)) {
        target(v.volume.gain, 0, 0.085);
        v.source.stop(ctx.currentTime + 0.48);
        const release = () => {
          fading.delete(release);
          v.release();
          v.source.onended = null;
          v.source.disconnect();
          v.dull?.disconnect();
          v.volume.disconnect();
          v.pan.disconnect();
        };
        fading.add(release);
        v.source.onended = release;
        voices.delete(key);
      }
  }
  return {
    update,
    listener(c: Parameters<MountAudio>[2]) {
      camera = c;
      if (current) drives(current);
    },
    dispose() {
      disposed = true;

      for (const release of fading) release();
      fading.clear();
      for (const v of voices.values()) {
        v.release();
        v.source.stop();
        v.source.disconnect();
        v.dull?.disconnect();
        v.volume.disconnect();
        v.pan.disconnect();
      }
      voices.clear();
    },
  };
}
