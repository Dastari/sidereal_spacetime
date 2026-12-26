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
}
export interface AmbienceLight {
  /** How much of the star's light arrives, 0 to 1. */
  readonly key: number;
  /** The light from all sides, as a share of the usual, and its colour. */
  readonly ambient: number;
  readonly ambientTint: AmbienceRgb;
}
export interface AmbienceStorm {
  /** Lightning strikes a minute. Never more than three flashes a second are shown. */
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
/** What an area changes. Everything that is left out stays as it is around the area. */
export interface AreaAmbience {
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
}
export interface AmbienceLook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** The picture behind everything that belongs to it. */
  readonly backgroundId?: string;
  readonly ambience: Omit<AreaAmbience, "look" | "rules">;
}

/** Open space: what a system is like when nothing is said about it. */
export const CLEAR_AMBIENCE = {
  fog: {
    ...{ density: 0, color: [0, 0, 0], glow: [0, 0, 0] },
    ...{ clearM: 40, reachM: 400, lanes: 0.6, scaleM: 180, driftMs: 2 },
    rocks: 0,
  } as AmbienceFog,
  light: {
    ...{ key: 1, ambient: 1, ambientTint: [1, 1, 1] },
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
        ...{ density: 0.85, color: [0.006, 0.058, 0.048] },
        ...{ glow: [0.045, 0.4, 0.18], clearM: 38, reachM: 260 },
        ...{ lanes: 0.85, scaleM: 130, driftMs: 3.5, rocks: 0.6 },
      },
      light: {
        ...{ key: 0.16 },
        ...{ ambient: 0.4, ambientTint: [0.45, 1, 0.65] },
      },
      dust: 0.35,
      storm: { perMinute: 14, brightness: 1, color: [0.24, 1, 0.46] },
      music: "dark",
      // Not `dark`: it blackens the edge of the picture, where rocks and shots come from.
      effects: { interference: 0.12 },
    },
  },
  {
    id: "blue-bank",
    name: "Blue bank",
    description: "A cold cloud one can see through.",
    backgroundId: "veil-expanse",
    ambience: {
      fog: {
        ...{ density: 0.45, color: [0.02, 0.06, 0.13] },
        ...{ glow: [0.08, 0.24, 0.42], clearM: 60, reachM: 520 },
        ...{ lanes: 0.9, scaleM: 260, driftMs: 2 },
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
        ...{ density: 0.5, color: [0.09, 0.035, 0.015] },
        ...{ glow: [0.42, 0.17, 0.06], clearM: 50, reachM: 420 },
        ...{ lanes: 0.7, scaleM: 220, driftMs: 5 },
      },
      light: { key: 0.75, ambient: 0.8 },
      dust: 1,
    },
  },
];
export const ambienceLook = (id: string | undefined) =>
  AMBIENCE_LOOKS.find((look) => look.id === id);
