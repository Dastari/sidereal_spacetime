import type { HitMaterial } from "@sidereal/content/weapon-feel";
import type { MaterialContact, MaterialSounds } from "./material-sound";
import { voiceLimit, weaponRank as rank, suitCutoff } from "./sound-engine";
import {
  splitProfile,
  weaponClips,
  weaponSoundProfile,
  type Surface,
  type WeaponPart,
} from "./weapon-sound-profiles";
import { muffled } from "./muffle";
import { sampleBank, SAMPLE_CACHE_BYTES } from "./sample-bank";
type Space = "interior" | "open" | "vacuum";
type Clip = { buffer: AudioBuffer; index: number; count: number };
export const weaponUrl = (name: string) =>
  `/audio/weapons/${name.startsWith("quiet.") && !name.endsWith(".room") ? "r003" : "r002"}/${name}.opus`;
const path = weaponUrl;
/** One weapon moment. Presentation only: it is sent after the server has accepted the action. */
export type WeaponCue = {
  /** `<damage>.<family>` or `legend.<slug>` */
  profile: string;
  characterId: string;
  action?: "stun" | "baton" | "grenade";
  /** Seconds from now, at most 4. */
  delay?: number;
} & (
  | { kind: "shot" }
  | { kind: "pass" }
  | { kind: "blast" }
  | {
      kind: "impact";
      surface: Surface;
      material?: HitMaterial;
      surfaceId?: string;
      contact?: MaterialContact;
    }
  | { kind: "part"; part: WeaponPart; seconds?: number; soft?: boolean }
);
export type WeaponPlace = {
  own: boolean;
  /** -1 left .. 1 right */
  pan: number;
  /** Metres from the listener. */
  distance: number;
  /** Shut doors and walls on the way, see `muffled`. */
  muffle?: number;
};
const own: WeaponPlace = { own: true, pan: 0, distance: 0 };

/** Players and tails together. Warnings and interface sounds have their own allowance. */
export const WEAPON_VOICES = voiceLimit.weapons;
/** Rendered sounds kept in memory; the least recently used go first. */
export const WEAPON_CACHE_BYTES = SAMPLE_CACHE_BYTES;
/** Who keeps a voice when all are taken. Your own weapon always does. */
type Rank = keyof typeof rank;
type Voice = {
  source: AudioBufferSourceNode;
  nodes: AudioNode[];
  volume: GainNode;
  level: number;
  shooter: string;
  kind: "shot" | "tail" | "charge" | "reload" | "small" | "other";
  importance: number;
  started: number;
};
type Listener = Pick<
  BaseAudioContext,
  | "currentTime"
  | "decodeAudioData"
  | "createBufferSource"
  | "createGain"
  | "createStereoPanner"
  | "createBiquadFilter"
  | "createDynamicsCompressor"
  | "createWaveShaper"
>;

/** Straight through at normal levels, then rounds off; nothing can leave above `top`. */
function ceiling(top: number) {
  const curve = new Float32Array(2049);
  const knee = top * 0.62;
  for (let i = 0; i < curve.length; i++) {
    const x = (i / 1024 - 1) * 4;
    const a = Math.abs(x);
    curve[i] =
      a <= knee
        ? x
        : Math.sign(x) *
          (knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
  }
  return curve;
}

export function createWeaponSound(
  ctx: Listener,
  output: AudioNode,
  random: () => number = Math.random,
  bank = sampleBank(ctx),
  blast?: (when: number, metres: number, obstruction?: number) => void,
  contacts?: () => MaterialSounds | undefined,
) {
  let disposed = false;
  let space: Space = "interior";
  // voices -> glue -> make-up trim -> ceiling -> out (dips under alarms) -> effects volume
  const mix = ctx.createGain(),
    suit = ctx.createBiquadFilter(),
    glue = ctx.createDynamicsCompressor(),
    trim = ctx.createGain(),
    limit = ctx.createWaveShaper(),
    out = ctx.createGain();
  suit.type = "lowpass";
  suit.frequency.value = suitCutoff;
  suit.Q.value = 1;
  glue.threshold.value = -16;
  glue.knee.value = 10;
  glue.ratio.value = 3;
  glue.attack.value = 0.004;
  glue.release.value = 0.14;
  // Browsers add make-up gain to a compressor. Take it out again, and scale into the shaper's range.
  trim.gain.value = 0.25 * 0.6;
  limit.curve = ceiling(0.9);
  out.gain.value = 1;
  suit.connect(mix);
  mix.connect(glue).connect(trim).connect(limit).connect(out);
  out.connect(output);

  const voices = new Set<Voice>();
  const spinning = new Map<string, { cue: WeaponCue; place: WeaponPlace }>();
  const clip = (name: string, index: number, count = 5): Clip | undefined => {
    const buffer = bank.get(path(name));
    return buffer && { buffer, index, count };
  };
  function cueName(cue: WeaponCue) {
    const { key, damage, family, cylinder } = weaponSoundProfile(cue.profile);
    if (cue.kind === "shot") return cue.action ?? key;
    if (cue.kind === "impact") return `impact.${damage}.${cue.surface}`;
    if (cue.kind !== "part") return `${cue.kind}.${damage}`;
    if (cue.part === "spin" || cue.part === "spin-down") return cue.part;
    if (cue.part === "charge" && family === "heavy-gun") return "spin";
    if (
      cylinder &&
      (cue.part === "out" || cue.part === "in" || cue.part === "ready")
    )
      return `cylinder.${cue.part}`;
    return `part.${damage}.${cue.part}`;
  }

  /** Any take except the ones just heard. */
  const heard = new Map<string, number[]>();
  function pick(key: string, takes: number) {
    let last = heard.get(key);
    if (!last) heard.set(key, (last = []));
    const free: number[] = [];
    for (let i = 0; i < takes; i++) if (!last.includes(i)) free.push(i);
    const take = free[Math.floor(random() * free.length * 0.9999)];
    last.push(take);
    if (last.length > takes >> 1) last.shift();
    if (heard.size > 128) heard.delete(heard.keys().next().value!);
    return take;
  }

  function release(v: Voice, seconds: number) {
    voices.delete(v);
    v.volume.gain.setTargetAtTime(0, ctx.currentTime, seconds / 3);
    v.source.stop(ctx.currentTime + seconds * 1.7);
  }
  function room(importance: number) {
    if (voices.size < WEAPON_VOICES) return true;
    let least: Voice | undefined,
      lowest = importance;
    for (const v of voices) {
      // A sound that has mostly played is worth less than a new one.
      const worth =
        v.importance / (1 + Math.max(0, ctx.currentTime - v.started) * 1.5);
      if (worth < lowest) {
        lowest = worth;
        least = v;
      }
    }
    if (!least) return false;
    release(least, 0.012);
    return true;
  }
  function start(
    sample: Clip | undefined,
    place: WeaponPlace,
    order: Rank,
    level: number,
    options: {
      shooter: string;
      kind?: Voice["kind"];
      rate?: number;
      cutoff?: number;
      delay?: number;
      muffled?: boolean;
    },
  ) {
    // Your own weapon is in your hands, whatever room its muzzle is in.
    const { gain, cutoff } = muffled(place.own ? 0 : place.muffle);
    level *= gain;
    if (!sample || !(level > 0.004)) return;
    const importance =
      rank[order] * (place.own ? 1 : 0.4 + 0.6 * Math.min(1, level));
    if (!room(importance)) return;
    const source = ctx.createBufferSource(),
      volume = ctx.createGain(),
      side = ctx.createStereoPanner();
    const { buffer, index, count } = sample;
    source.buffer = buffer;
    source.playbackRate.value = options.rate ?? 1;
    volume.gain.value = level;
    side.pan.value = Number.isFinite(place.pan)
      ? Math.max(-1, Math.min(1, place.pan)) * (options.muffled ? 0.35 : 1)
      : 0;
    const nodes: AudioNode[] = [source, volume, side];
    let head: AudioNode = source;
    const corner = Math.min(options.cutoff || Infinity, cutoff);
    if (corner < 15000) {
      const far = ctx.createBiquadFilter();
      far.type = "lowpass";
      far.frequency.value = corner;
      far.Q.value = -2;
      nodes.push(far);
      head = source.connect(far);
    }
    // Preserve the front of a pressure wave. The automatic-fire compressor
    // would level it with a pistol. The common master limiter still applies.
    const wave = order === "blast" && !options.muffled;
    if (wave) {
      const bass = ctx.createBiquadFilter();
      bass.type = "lowshelf";
      bass.frequency.value = 125;
      bass.gain.value = 9;
      nodes.push(bass);
      head = head.connect(bass);
    }
    head.connect(volume).connect(side);
    side.connect(options.muffled ? suit : wave ? out : mix);
    const at =
      ctx.currentTime + Math.min(4, Math.max(0, options.delay ?? 0) || 0);
    const voice: Voice = {
      source,
      nodes,
      volume,
      level,
      shooter: options.shooter,
      kind: options.kind ?? "other",
      importance,
      started: at,
    };
    voices.add(voice);
    const unpin = bank.hold(buffer);
    source.onended = () => {
      unpin();
      voices.delete(voice);
      for (const n of nodes) n.disconnect();
    };
    // Ten ms of guard ahead of each onset, twenty after. Offset is in buffer seconds.
    const stride = buffer.duration / count;
    source.start(at, index * stride + 0.009, stride - 0.019);
    if (order === "blast") blast?.(at, place.distance, place.muffle);
  }
  const spread = (amount: number) => 1 + (random() * 2 - 1) * amount;

  // A long burst from your own weapon settles back a little, so it does not wear you out.
  let heat = 0,
    heatAt = 0;
  // Alternate feed rails, a three-lug bolt and a six-position rotor. Accents
  // follow accepted rounds only. A pause or a swap resets the mechanism.
  const accents: Partial<
    Record<ReturnType<typeof splitProfile>["family"], number[]>
  > = {
    smg: [1, 0.92],
    carbine: [1, 0.93, 0.97],
    "assault-rifle": [1, 0.96, 0.91],
    "heavy-gun": [1, 0.94, 0.91, 0.98, 0.92, 0.95],
  };
  const lastShot = new Map<
    string,
    { at: number; name: string; index: number }
  >();

  function shot(
    name: string,
    id: string,
    shooter: string,
    place: WeaponPlace,
    wait: number,
  ) {
    spinning.delete(shooter);
    const now = ctx.currentTime;
    const p = weaponSoundProfile(id);
    const { damage, family } = splitProfile(id);
    const previous = lastShot.get(shooter);
    const since = now - (previous?.at ?? -9);
    const index =
      previous?.name === name && since < 0.22 ? previous.index + 1 : 0;
    const cycle = accents[family];
    lastShot.delete(shooter);
    lastShot.set(shooter, { at: now, name, index });
    if (lastShot.size > 64) lastShot.delete(lastShot.keys().next().value!);
    const vacuum = space === "vacuum";
    const d = Math.max(0, place.distance) || 0;
    // Only a shot through the same hull or suit reaches you with no air between.
    if (vacuum && !place.own && d > 12) return;
    // Only the end of a burst rings: each new shot takes over from the tail before it.
    let shots = 0,
      oldest: Voice | undefined;
    for (const v of voices) {
      if (v.shooter !== shooter) continue;
      if (v.kind === "tail") release(v, 0.09);
      if (v.kind === "charge" || v.kind === "reload") release(v, 0.03);
      if (v.kind === "shot") {
        shots++;
        oldest ??= v;
      }
    }
    if (shots >= voiceLimit.burst && oldest) release(oldest, 0.02);

    const take = pick(`${shooter}:${id}`, p.takes);
    const rate = spread(damage === "laser" ? 0.013 : 0.026);
    const round = clip(name, take);
    let level = cycle
        ? cycle[index % cycle.length] * spread(0.045)
        : spread(0.1),
      cutoff = 0;
    if (place.own) {
      heat = Math.min(
        1,
        heat * Math.exp(-(now - heatAt) / 1.1) +
          (family === "melee" ? 0 : 0.13),
      );
      heatAt = now;
      level *= 1 - 0.27 * heat;
      if (heat > 0.3) cutoff = 17000 - 8500 * heat;
    } else {
      level *= 0.8 / (1 + d / 7);
      cutoff = 15000 / (1 + Math.pow(d / 9, 1.2));
    }
    // Break up a perfectly even rhythm, which the ear hears as a note.
    const delay =
      wait +
      (since < 0.16 ? random() * 0.004 : 0) +
      (place.own ? 0 : Math.min(0.06, d / 340));
    const suppressed = name.startsWith("quiet.");
    if (suppressed) level *= 0.84;
    const options = { shooter, rate, cutoff, delay };
    const order: Rank = place.own ? "own" : "shot";
    if (vacuum) {
      start(round, place, order, place.own ? level : level * 0.35, {
        ...options,
        kind: "shot",
        cutoff: 0,
        muffled: true,
      });
      return;
    }
    start(round, place, order, level, {
      ...options,
      kind: "shot",
    });
    const tail = clip(name + ".room", space === "interior" ? 0 : 1, 2);
    if (tail)
      start(
        tail,
        place,
        place.own ? "handling" : "tail",
        (suppressed ? 0.25 : 1) *
          (place.own ? 1 : (0.8 * (1 + Math.min(1, d / 18))) / (1 + d / 22)),
        { ...options, kind: "tail", cutoff: cutoff && Math.max(900, cutoff) },
      );
  }

  function sound(key: string) {
    return clip(key, pick(key, 5));
  }
  function play(cue: WeaponCue, place: WeaponPlace = own) {
    if (disposed || place.muffle === Infinity) return;
    // The spent cases stay in a cylinder until it is opened.
    if (
      cue.kind === "part" &&
      (cue.part === "eject" || cue.part === "casing") &&
      weaponSoundProfile(cue.profile).cylinder
    )
      return;
    const name = cueName(cue);
    const { profile: id, characterId: shooter } = cue;
    const delay = cue.delay ?? 0;
    if (
      space === "vacuum" &&
      !place.own &&
      place.distance > (cue.kind === "shot" ? 12 : 6)
    )
      return;
    if (
      cue.kind === "shot" &&
      space !== "vacuum" &&
      !bank.get(path(name + ".room"))
    )
      void bank.preload(path(name + ".room"), false, "play");
    const layers = contacts?.()?.weapon(
      cue,
      WEAPON_VOICES - voices.size,
      space === "vacuum",
    );
    if (!layers && !bank.get(path(name))) {
      void bank.preload(path(name), false, "play");
      return;
    }
    if (cue.kind === "shot") return shot(name, id, shooter, place, delay);
    const d = Math.max(0, place.distance) || 0;
    const vacuum = space === "vacuum";
    if (vacuum && !place.own && d > 6) return;
    const base = {
      shooter,
      delay: delay + (place.own ? 0 : Math.min(0.06, d / 340)),
      cutoff: d > 1.5 ? 15000 / (1 + Math.pow(d / 9, 1.2)) : 0,
      muffled: vacuum,
      rate: spread(0.045),
    };
    const near = 1 / (1 + d / 7);
    const { weight, cylinder } = weaponSoundProfile(id);
    if (layers) {
      for (const layer of layers)
        start(layer, place, "impact", near * layer.gain, {
          ...base,
          rate: layer.rate,
        });
    } else if (cue.kind === "impact")
      start(
        sound(name),
        place,
        "impact",
        near * Math.min(1.25, 0.6 + 0.4 * weight) * spread(0.12),
        // A heavier round hits lower and harder.
        { ...base, rate: base.rate * Math.pow(weight, -0.35) },
      );
    else if (cue.kind === "pass") {
      if (!vacuum) start(sound(name), place, "pass", 1 / (1 + d / 1.6), base);
    } else if (cue.kind === "blast")
      start(
        sound(name),
        place,
        "blast",
        vacuum ? 1 / (1 + d / 12) : 2.2 / (1 + (d / 8) ** 1.65),
        {
          ...base,
          cutoff: Math.min(base.cutoff || Infinity, 16000 / (1 + (d / 7) ** 2)),
          delay: delay + Math.min(0.35, d / 340),
        },
      );
    else {
      const { part } = cue;
      const small = part === "casing" || part === "eject" || part === "drop";
      if (
        part === "out" &&
        !cylinder &&
        splitProfile(id).damage === "ballistic" &&
        !["shotgun", "launcher", "melee"].includes(splitProfile(id).family)
      ) {
        play({ ...cue, part: "drop", delay: delay + 0.37, soft: true }, place);
      }
      if (name === "spin") {
        spinning.set(shooter, { cue, place });
        if (spinning.size > 64) spinning.delete(spinning.keys().next().value!);
      } else if (name === "spin-down") spinning.delete(shooter);
      const charge = part === "charge" || part === "spin";
      const loading =
        part === "drop" || part === "out" || part === "in" || part === "ready";
      if (small) {
        // A few cases on the floor say it all; sixteen a second would be a rattle.
        let count = 0;
        for (const v of voices) if (v.kind === "small") count++;
        if (count >= voiceLimit.small) return;
      }
      if (charge)
        for (const v of voices)
          if (v.kind === "charge" && v.shooter === shooter) release(v, 0.03);
      start(
        sound(name),
        place,
        small ? "small" : place.own ? "handling" : "small",
        near * (place.own ? 1 : 0.7) * (cue.soft ? 0.35 : 1) * spread(0.1),
        {
          ...base,
          kind: charge
            ? "charge"
            : small && !loading
              ? "small"
              : loading
                ? "reload"
                : "other",
          rate: charge
            ? Math.max(0.5, Math.min(2.5, 1 / (cue.seconds || 1)))
            : base.rate * Math.pow(weight, -0.32),
        },
      );
    }
  }
  return {
    play,
    /** End a charge or reload that was broken off, including steps still to come. */
    cancel(characterId: string) {
      const motor = spinning.get(characterId);
      spinning.delete(characterId);
      for (const v of voices)
        if (
          v.shooter === characterId &&
          (v.kind === "charge" || v.kind === "reload")
        )
          release(v, 0.05);
      if (motor)
        play(
          {
            kind: "part",
            part: "spin-down",
            profile: motor.cue.profile,
            characterId,
          },
          motor.place,
        );
    },
    /** Queue the held weapon before its first accepted event. */
    warm(id: string) {
      if (disposed || !id) return;
      for (const name of weaponClips(id)) void bank.preload(path(name));
    },
    space(next: Space) {
      space = next;
    },
    /** Dip weapons under something that must be heard: alarms, speech, interface. */
    duck(level: number, seconds: number) {
      if (disposed) return;
      const now = ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(level, now, 0.02);
      out.gain.setTargetAtTime(1, now + seconds, 0.16);
    },
    clear() {
      spinning.clear();
      for (const v of voices) {
        v.source.stop();
        for (const n of v.nodes) n.disconnect();
      }
      voices.clear();
      heat = 0;
      lastShot.clear();
    },
    stats: () => ({ voices: voices.size, ...bank.stats() }),
    dispose() {
      if (disposed) return;
      this.clear();
      disposed = true;
      heard.clear();
      for (const n of [suit, mix, glue, trim, limit, out]) n.disconnect();
    },
  };
}
export type WeaponSound = ReturnType<typeof createWeaponSound>;
