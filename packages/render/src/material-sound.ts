import {
  HIT_MATERIAL,
  SURFACE_MATERIALS,
} from "@sidereal/content/surface-materials";
import type { ShipCue } from "./ship-sound-catalogue";
import type { WeaponCue } from "./weapon-sound";
import { weaponSoundProfile } from "./weapon-sound-profiles";
import { sampleBank } from "./sample-bank";

// Counts are per file. The second half of an answer is the hard set.
const counts = {
  boot: 4,
  clamp: 5,
  release: 4,
  small: 4,
  crate: 4,
  bullet: 5,
  splash: 6,
  plate: 8,
  grating: 8,
  panel: 8,
  rubber: 8,
  carpet: 8,
  glass: 8,
} as const;
type Clip = keyof typeof counts;
type Strike = "boot" | "clamp" | "release" | "small" | "crate" | "bullet";
const materials = new Map(SURFACE_MATERIALS.map((m) => [m.id, m]));

/** Disclosed material ids. Mass is the moving part at contact, speed normal to the surface. */
export interface MaterialContact {
  object: string;
  surface: string;
  kg: number;
  speedMps: number;
  wet?: boolean;
}

export interface ContactLayer {
  buffer: AudioBuffer;
  index: number;
  count: number;
  rate: number;
  gain: number;
  delay: number;
}

const steps: Partial<Record<ShipCue, Strike>> = {
  step: "boot",
  "soft-carpet": "boot",
  grating: "boot",
  land: "boot",
  magboot: "clamp",
  "crate-set": "crate",
  item: "small",
};
const bound = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

export function materialSounds(
  ctx: Parameters<typeof sampleBank>[0],
  random = Math.random,
) {
  const bank = sampleBank(ctx);
  const last = new Map<Clip, number>();
  function select(
    strike: Strike,
    hit: MaterialContact,
    vacuum: boolean,
    limit: number,
  ) {
    const a = materials.get(hit.object),
      b = materials.get(hit.surface);
    if (!a || !b || !Object.hasOwn(counts, b.sound)) return;
    if (vacuum && strike === "bullet") return [];
    const answer = b.sound as Clip;
    const { kg, speedMps } = hit;
    if (!(kg > 0 && speedMps > 0 && Number.isFinite(kg * speedMps))) return;
    const energy = 0.5 * kg * speedMps ** 2;
    const hard = energy >= 13;
    const layers: Clip[] = [strike, answer];
    if (strike === "clamp") layers.push("release");
    if (hit.wet && !vacuum) layers.push("splash");
    if (layers.length > limit) return;
    // Never queue the event. Request every missing file and leave this hit to the normal player.
    const buffers = new Map<Clip, AudioBuffer>();
    for (const name of layers) {
      const url = "/audio/contacts/r001/" + name + ".opus";
      const buffer = bank.get(url);
      if (buffer) buffers.set(name, buffer);
      else void bank.preload(url, false, "play");
    }
    if (buffers.size !== layers.length) return;
    const weight = Math.log2(kg / 6),
      speed = Math.log2(speedMps / 1.3);
    const pitch = bound(-0.18 * weight - 0.12 * speed, -0.85, 0.85);
    const strength = bound((energy / 5) ** 0.15, 0.48, 1.48);
    const variation = 10 ** ((random() * 4 - 2) / 20);
    return layers.map((name): ContactLayer => {
      const reply = name === answer;
      const count = counts[name],
        size = reply ? count / 2 : count;
      const start = reply && hard ? size : 0;
      const prev = (last.get(name) ?? -1) - start;
      let index = Math.floor(
        random() * (prev >= 0 && prev < size ? size - 1 : size),
      );
      if (prev >= 0 && index >= prev) index++;
      index += start;
      last.set(name, index);
      const colour = reply
        ? -0.49 * Math.log2(b.kgM2 / 12)
        : 0.23 * (a.hard + b.hard - 6);
      const semitones = bound(pitch + colour + 2 * random() - 1, -3, 3);
      // A yielding floor softens the attack. Leave the surface audible under the muzzle report.
      let gain = 1;
      if (reply) gain = vacuum ? 0.55 : strike === "bullet" ? 2.5 : 1;
      else if (name === "splash") gain = 1.08;
      else if (b.hard === 1) gain = 0.52;
      return {
        buffer: buffers.get(name)!,
        count,
        index,
        rate: 2 ** (semitones / 12),
        gain: gain * strength * variation,
        delay: name === "release" ? 0.205 : 0,
      };
    });
  }
  return {
    ship(
      cue: ShipCue,
      hit: MaterialContact | undefined,
      level: number,
      vacuum: boolean,
      limit: number,
    ) {
      let strike = steps[cue];
      if (!strike || (!hit && strike === "small")) return;
      // A disclosed heavy load uses the box recording even on the generic drop event.
      if (hit && cue === "item" && hit.kg >= 10) strike = "crate";
      // The old footstep event gives us gait volume, but no measured vertical velocity.
      const standard =
        strike === "crate"
          ? { object: "shell", surface: "deckplate", kg: 42, speedMps: 1.5 }
          : {
              object: strike === "clamp" ? "steel" : "rubber",
              surface:
                cue === "soft-carpet"
                  ? "carpet"
                  : cue === "grating"
                    ? "grating"
                    : "deckplate",
              kg: cue === "land" ? 55 : 6,
              speedMps: cue === "land" ? 3 : 2.3 * level,
            };
      return select(strike, hit ?? standard, vacuum, limit);
    },
    weapon(cue: WeaponCue, limit: number, vacuum: boolean) {
      if (cue.kind !== "impact") return;
      const { damage, weight } = weaponSoundProfile(cue.profile);
      if (damage !== "ballistic") return;
      const surface =
        cue.material !== undefined
          ? HIT_MATERIAL[cue.material]
          : cue.surface === "metal"
            ? "steel"
            : cue.surface === "glass"
              ? "glass"
              : undefined;
      const contact =
        cue.contact ??
        (surface && {
          object: "copper",
          surface,
          kg: 0.008 * weight,
          speedMps: 330,
        });
      return contact ? select("bullet", contact, vacuum, limit) : undefined;
    },
  };
}
export type MaterialSounds = ReturnType<typeof materialSounds>;
