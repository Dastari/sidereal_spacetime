/**
 * What a place in space is like: fog, light, dust, lightning, music and effects over the picture. A star
 * system has one for all of it, and an area on its map (`MapZone`, `AsteroidField`) changes any part of it.
 * The picture behind everything stays `backgroundId`. Numbers only; `sim/ambience` mixes them.
 */
import type { AreaScreenEffect } from "./screen-effects";

/** Red, green and blue as on the screen, 0 to 1. */
export type AmbienceRgb = readonly [number, number, number];

/** Which music belongs to a place. "flight" is the usual one of the system. */
export const AMBIENCE_MUSIC = ["flight", "field", "dark"] as const;
export type AmbienceMusic = (typeof AMBIENCE_MUSIC)[number];

export interface AmbienceFog {
  /** 0: none. 1: at `reachM` from the ship nothing is seen any more. */
  readonly density: number;
  /** The fog itself, where no light falls on it. */
  readonly color: AmbienceRgb;
  /** The light that comes up through it from the sky behind. Rocks stand before it as dark shapes. */
  readonly glow: AmbienceRgb;
  /** Metres round the own ship that stay clear, and metres after which everything is gone. */
  readonly clearM: number;
  readonly reachM: number;
  /** 0: the same everywhere. 1: thick banks with clear lanes between them. */
  readonly lanes: number;
  /** Size of the banks, metres. */
  readonly scaleM: number;
  /** How fast they drift, metres a second. */
  readonly driftMs: number;
  /** How many rocks lie deep in it, far below the ships, 0 to 1. Only a picture. */
  readonly rocks?: number;
  /** White-hot threads that crawl through the banks, 0 to 1, and the colour of their light. */
  readonly threads?: number;
  readonly threadColor?: AmbienceRgb;
  /** The colour of the flecks beside the ship. */
  readonly fleck?: AmbienceRgb;
  /** Flecks of ice that flash up as they turn in the light, 0 to 1. */
  readonly glitter?: number;
  /** How it gives way to what moves in it: 0 light and quick, 1 slow and heavy. */
  readonly weight?: number;
  /** Seconds until a hole in it has closed. */
  readonly healS?: number;
  /** Moving fog: 0 for streaks, 1 for smoke. Blend continuously at area edges. */
  readonly smoke?: number;
}
export interface AmbienceLight {
  /** How much of the star's light arrives, 0 to 1. */
  readonly key: number;
  /** The light from all sides, as a share of the usual, and its colour. */
  readonly ambient: number;
  readonly ambientTint: AmbienceRgb;
  /** What is left of the colour of rocks in the fog. */
  readonly rockTint?: AmbienceRgb;
}
export interface AmbienceStorm {
  /** Lightning close by, a minute, 6 at the most; between two there is one far away. */
  readonly perMinute: number;
  readonly brightness: number;
  readonly color: AmbienceRgb;
}
/** What the server does with ships there. Not set: nothing changes. */
export interface AmbienceRules {
  /** Ships are slowed down to this speed, metres a second. */
  readonly speedLimitMs?: number;
  /** Scanners reach this share of their usual distance, above 0 up to 1. */
  readonly sensorShare?: number;
}
/** What harms all the time. Shields take it first, spread over the hull they cover. */
export const HAZARD_KINDS = ["plasma", "radiation", "thermal"] as const;
export type HazardKind = (typeof HAZARD_KINDS)[number];
export interface AreaHarm {
  readonly kind: HazardKind;
  /** Damage a second for each square metre of hull, in the heart of the area. */
  readonly perM2S: number;
  /** The share of it at the edge, 0 to 1. */
  readonly edge: number;
}
/** What the server does to ships with a pilot in the area. Everybody is told in good time before. */
export interface AreaHazards {
  readonly harm?: AreaHarm;
  /** Lightning that strikes ships. `perMinute` is for a loud ship in the heart of the area. */
  readonly strikes?: { readonly perMinute: number; readonly damage: number };
}
/** What an area changes. Everything that is left out stays as it is around the area. */
export interface AreaAmbience {
  /** Multiplier for this area only. An omitted value keeps the original map. */
  readonly intensityPct?: number;
  /** `id` of a ready look in `AMBIENCE_LOOKS`. What else is set here changes that look. */
  readonly look?: string;
  readonly fog?: Partial<AmbienceFog>;
  readonly light?: Partial<AmbienceLight>;
  /** Flecks beside the ship, 0 to 1. */
  readonly dust?: number;
  readonly storm?: Partial<AmbienceStorm>;
  readonly music?: AmbienceMusic;
  /** Effects over the whole picture and how strong they are, 0 to 1. */
  readonly effects?: Partial<Readonly<Record<AreaScreenEffect, number>>>;
  readonly rules?: AmbienceRules;
  readonly hazards?: AreaHazards;
}
export interface AmbienceLook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** The picture behind everything that belongs to it. */
  readonly backgroundId?: string;
  readonly ambience: Omit<AreaAmbience, "look">;
}

/** Open space: what a system is like when nothing is said about it. */
export const CLEAR_AMBIENCE = {
  fog: {
    ...{ density: 0, color: [0, 0, 0], glow: [0, 0, 0] },
    ...{ clearM: 40, reachM: 400, lanes: 0.6, scaleM: 180, driftMs: 2 },
    ...{ rocks: 0, threads: 0, threadColor: [1, 1, 1], fleck: [0, 0, 0] },
    ...{ weight: 0.5, healS: 8, glitter: 0, smoke: 0 },
  } as AmbienceFog,
  light: {
    ...{ key: 1, ambient: 1, ambientTint: [1, 1, 1] },
    rockTint: [0.5, 0.72, 0.7],
  } as AmbienceLight,
  storm: {
    ...{ perMinute: 0, brightness: 0, color: [1, 1, 1] },
  } as AmbienceStorm,
};

/** Ready looks for the editor. Working names; proposals until the owner has seen them. */
export const AMBIENCE_LOOKS: readonly AmbienceLook[] = [
  {
    id: "clear",
    name: "Clear space",
    description: "No fog, no lightning, the usual light.",
    ambience: {
      fog: { density: 0 },
      light: { ...CLEAR_AMBIENCE.light },
      storm: { perMinute: 0, brightness: 0 },
      effects: {},
    },
  },
  {
    id: "dark-field",
    name: "Dark field",
    description:
      "Thick dark green fog with lightning in it. Rocks come out of it as black shapes.",
    backgroundId: "green-storm",
    ambience: {
      fog: {
        smoke: 0,
        ...{ density: 0.85, color: [0.006, 0.058, 0.048] },
        ...{ glow: [0.045, 0.4, 0.18], clearM: 38, reachM: 260 },
        ...{ lanes: 0.85, scaleM: 130, driftMs: 3.5, rocks: 0.6 },
        ...{ fleck: [0.059, 0.52, 0.234], weight: 0.55, healS: 9 },
      },
      light: {
        ...{ key: 0.16 },
        ...{ ambient: 0.4, ambientTint: [0.45, 1, 0.65] },
      },
      dust: 0.35,
      // Close by every 14 to 30 s, and one far away between two.
      storm: { perMinute: 60 / 22, brightness: 1, color: [0.24, 1, 0.46] },
      music: "dark",
      // Not `dark`: it blackens the edge of the picture, where rocks and shots come from.
      effects: { interference: 0.12 },
      // Seldom: a loud ship in the heart is struck about once in four minutes.
      hazards: { strikes: { perMinute: 0.25, damage: 90 } },
    },
  },
  {
    id: "blue-bank",
    name: "Blue bank",
    description: "A cold cloud one can see through.",
    backgroundId: "veil-expanse",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 0.45, color: [0.02, 0.06, 0.13] },
        ...{ glow: [0.08, 0.24, 0.42], clearM: 60, reachM: 520 },
        ...{ lanes: 0.9, scaleM: 260, driftMs: 2 },
        ...{ fleck: [0.104, 0.312, 0.546], weight: 0.5, healS: 10 },
      },
      light: { key: 0.7, ambient: 0.8, ambientTint: [0.7, 0.88, 1] },
      dust: 0.5,
    },
  },
  {
    id: "rust-belt",
    name: "Rust belt",
    description: "Dry red dust between weathered stones.",
    backgroundId: "ash-belt",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 0.5, color: [0.09, 0.035, 0.015] },
        ...{ glow: [0.42, 0.17, 0.06], clearM: 50, reachM: 420 },
        ...{ lanes: 0.7, scaleM: 220, driftMs: 5 },
        ...{ fleck: [0.546, 0.221, 0.078], weight: 0.4, healS: 8 },
      },
      light: { key: 0.75, ambient: 0.8 },
      dust: 1,
    },
  },
  {
    id: "plasma-storm",
    name: "Plasma storm",
    description:
      "Violet and pink clouds with white-hot threads. It eats at shields all the time.",
    backgroundId: "plasma-storm",
    ambience: {
      fog: {
        smoke: 0,
        ...{ density: 0.72, color: [0.055, 0.008, 0.08] },
        ...{ glow: [0.68, 0.1, 0.6], clearM: 42, reachM: 320 },
        ...{ lanes: 0.85, scaleM: 150, driftMs: 9, rocks: 0.3 },
        ...{ threads: 0.9, threadColor: [1, 0.34, 0.8] },
        ...{ fleck: [1, 0.36, 0.78], weight: 0.15, healS: 3 },
      },
      light: {
        ...{ key: 0.3, ambient: 0.55, ambientTint: [1, 0.6, 0.95] },
        rockTint: [0.72, 0.46, 0.7],
      },
      dust: 0.7,
      storm: { perMinute: 3.6, brightness: 0.9, color: [1, 0.3, 0.76] },
      music: "dark",
      effects: { interference: 0.16 },
      rules: { sensorShare: 0.6 },
      // The Wayfarer passes the edge for ever, and stays in the heart for half a minute.
      hazards: { harm: { kind: "plasma", perM2S: 0.12, edge: 0.33 } },
    },
  },
  {
    id: "grey-fog",
    name: "Grey fog",
    description: "Calm and thick. Nobody sees far, and nothing in it hurts.",
    backgroundId: "grey-fog",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 1, color: [0.4, 0.415, 0.435] },
        ...{ glow: [0.42, 0.436, 0.46], clearM: 16, reachM: 105 },
        ...{ lanes: 0.45, scaleM: 170, driftMs: 1.2, rocks: 0 },
        ...{ fleck: [0.3, 0.31, 0.33], weight: 0.9, healS: 22 },
      },
      light: {
        ...{ key: 0.35, ambient: 0.95, ambientTint: [0.96, 0.98, 1] },
        rockTint: [0.78, 0.8, 0.84],
      },
      dust: 0.2,
      storm: { perMinute: 0, brightness: 0 },
      music: "field",
      effects: {},
      rules: { sensorShare: 0.35 },
    },
  },
  {
    id: "ice-haze",
    name: "Ice haze",
    description: "Fine ice that glitters in the light.",
    backgroundId: "ice-haze",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 0.78, color: [0.15, 0.21, 0.28] },
        ...{ glow: [0.56, 0.74, 0.95], clearM: 40, reachM: 270 },
        ...{ lanes: 0.7, scaleM: 240, driftMs: 1.5, rocks: 0.2 },
        ...{ fleck: [0.95, 1, 1], weight: 0.35, healS: 12, glitter: 1 },
      },
      light: {
        ...{ key: 0.95, ambient: 1, ambientTint: [0.82, 0.93, 1] },
        rockTint: [0.86, 0.95, 1],
      },
      dust: 1,
      storm: { perMinute: 0, brightness: 0 },
      music: "field",
      // Space is cold already: no more than a trace of frost in the corners.
      effects: { cold: 0.09 },
    },
  },
  {
    id: "ember-dust",
    name: "Ember dust",
    description: "Glowing dust. It heats every hull in it.",
    backgroundId: "ember-dust",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 0.6, color: [0.085, 0.024, 0.006] },
        ...{ glow: [0.56, 0.18, 0.03], clearM: 48, reachM: 380 },
        ...{ lanes: 0.95, scaleM: 170, driftMs: 8, rocks: 0.3 },
        ...{ threads: 0.12, threadColor: [1, 0.5, 0.1] },
        ...{ fleck: [1, 0.5, 0.1], weight: 0.25, healS: 6 },
      },
      light: {
        ...{ key: 0.7, ambient: 0.7, ambientTint: [1, 0.72, 0.48] },
        rockTint: [0.8, 0.55, 0.42],
      },
      dust: 1,
      storm: { perMinute: 0, brightness: 0 },
      music: "field",
      effects: { heat: 0.3 },
      hazards: { harm: { kind: "thermal", perM2S: 0.05, edge: 0.2 } },
    },
  },
  {
    id: "black-field",
    name: "Black field",
    description: "Dead still and black. Only what the own ship lights is seen.",
    backgroundId: "black-field",
    ambience: {
      fog: {
        smoke: 1,
        ...{ density: 1, color: [0.002, 0.002, 0.003] },
        ...{ glow: [0.024, 0.024, 0.034], clearM: 36, reachM: 170 },
        ...{ lanes: 0.3, scaleM: 260, driftMs: 0.4, rocks: 0 },
        ...{ fleck: [0.05, 0.05, 0.06], weight: 1, healS: 30 },
      },
      light: {
        ...{ key: 0.05, ambient: 0.28, ambientTint: [0.85, 0.88, 1] },
        rockTint: [0.4, 0.4, 0.44],
      },
      dust: 0.1,
      storm: { perMinute: 0, brightness: 0 },
      music: "dark",
      effects: {},
      rules: { sensorShare: 0.12 },
    },
  },
];
export const ambienceLook = (id: string | undefined) =>
  AMBIENCE_LOOKS.find((look) => look.id === id);

/** The kinds of fields in a mixture of backdrops, with their shares. */
export const ambienceLooksIn = (
  backdrop: readonly {
    readonly id: string;
    readonly weight: number;
    readonly gain?: number;
  }[],
) =>
  backdrop.flatMap(({ id, weight, gain = 1 }) => {
    const look = AMBIENCE_LOOKS.find((l) => l.backgroundId === id);
    return look ? [{ look: look.id, weight: weight * gain }] : [];
  });

/** An area's own values on top of the ready look it names. */
export function fullAreaAmbience(a: AreaAmbience): AreaAmbience {
  const look = ambienceLook(a.look)?.ambience;
  if (!look) return a;
  const both = <T extends object>(x?: T, y?: T) =>
    x || y ? ({ ...x, ...y } as T) : undefined;
  return {
    ...a,
    fog: both(look.fog, a.fog),
    light: both(look.light, a.light),
    storm: both(look.storm, a.storm),
    effects: both(look.effects, a.effects),
    rules: both(look.rules, a.rules),
    hazards: both(look.hazards, a.hazards),
    dust: a.dust ?? look.dust,
    music: a.music ?? look.music,
  };
}
/** What an area really does to ships. A harm or a strike that is set to nothing is none. */
export function areaHazards(
  a: AreaAmbience | undefined,
): AreaHazards | undefined {
  const factor = (a?.intensityPct ?? 100) / 100;
  if (!factor) return;
  const { harm, strikes } = (a && fullAreaAmbience(a).hazards) ?? {},
    hurts = !!harm?.perM2S,
    hits = !!strikes?.perMinute && !!strikes.damage;
  return hurts || hits
    ? {
        ...(hurts ? { harm: { ...harm, perM2S: harm.perM2S * factor } } : {}),
        ...(hits
          ? {
              strikes: {
                perMinute: strikes.perMinute * factor,
                damage: strikes.damage * factor,
              },
            }
          : {}),
      }
    : undefined;
}
