/** What a map may say about the ambience of an area, and what the server makes of its rules. */
import {
  AMBIENCE_MUSIC,
  ambienceLook,
  fullAreaAmbience,
  HAZARD_KINDS,
  type AreaAmbience,
} from "@sidereal/content/ambience";
import { AREA_SCREEN_EFFECTS } from "@sidereal/content/screen-effects";
import type { CompiledZone } from "./zones";

type Check = (v: unknown, name: string) => unknown;
const bad = (why: string): never => {
  throw Error(why);
};
const number =
  (min: number, max: number): Check =>
  (v, name) =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max
      ? v
      : bad(`Ambience: ${name} must be between ${min} and ${max}`);
const one = number(0, 1),
  rgb: Check = (v, name) =>
    Array.isArray(v) && v.length === 3
      ? v.map((c) => one(c, name))
      : bad(`Ambience: ${name} needs three numbers`);
const among =
  (allowed: (v: unknown) => boolean): Check =>
  (v, name) =>
    allowed(v) ? v : bad(`Ambience: unknown ${name}`);
/** Only the keys that are known, in one order, so equal areas are equal text. */
const object =
  (keys: Readonly<Record<string, Check>>): Check =>
  (v, name) => {
    if (!v || typeof v !== "object" || Array.isArray(v))
      return bad(`Ambience: ${name} is not readable`);
    const from = v as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(keys).flatMap(([key, check]) =>
        from[key] === undefined ? [] : [[key, check(from[key], key)]],
      ),
    );
  };
const AMBIENCE = object({
  intensityPct: number(0, 300),
  look: among((v) => typeof v === "string" && !!ambienceLook(v)),
  fog: object({
    ...{ density: one, color: rgb, glow: rgb },
    ...{ clearM: number(5, 5000), reachM: number(20, 20_000) },
    ...{ lanes: one, scaleM: number(10, 20_000), driftMs: number(0, 100) },
    ...{ rocks: one, threads: one, threadColor: rgb, fleck: rgb },
    ...{ weight: one, healS: number(0.5, 120), glitter: one, smoke: one },
  }),
  light: object({
    ...{ key: one, ambient: one, ambientTint: rgb, rockTint: rgb },
  }),
  dust: one,
  storm: object({ perMinute: number(0, 20), brightness: one, color: rgb }),
  music: among((v) => (AMBIENCE_MUSIC as readonly unknown[]).includes(v)),
  effects: object(
    Object.fromEntries(AREA_SCREEN_EFFECTS.map((name) => [name, one])),
  ),
  rules: object({
    speedLimitMs: number(5, 100_000),
    sensorShare: number(0.05, 1),
  }),
  hazards: object({
    harm: object({
      kind: among((v) => (HAZARD_KINDS as readonly unknown[]).includes(v)),
      ...{ perM2S: number(0, 5), edge: one },
    }),
    strikes: object({ perMinute: number(0, 6), damage: number(0, 1000) }),
  }),
});
/** The ambience with nothing in it that is not known. Throws what is wrong. */
export const readAreaAmbience = (v: unknown) =>
  AMBIENCE(v, "area") as AreaAmbience;

export interface AreaRules {
  speedLimitMs: number;
  sensorShare: number;
}
export const NO_AREA_RULES: AreaRules = {
  speedLimitMs: Infinity,
  sensorShare: 1,
};
/** The rules for a ship in these areas: of each kind the one of the highest area that has it. */
export function areaRules(
  zones: readonly Pick<
    CompiledZone,
    "id" | "level" | "priority" | "ambience"
  >[],
  active: readonly string[],
): AreaRules {
  const rules = { ...NO_AREA_RULES };
  let speed = -Infinity,
    sensors = -Infinity;
  for (const z of zones) {
    const own = z.ambience && fullAreaAmbience(z.ambience).rules;
    if (!own || !active.includes(z.id)) continue;
    // As the picture: first how deep it lies, then its priority.
    const rank = z.level * 1000 + (z.priority ?? 0);
    if (own.speedLimitMs !== undefined && rank >= speed)
      ((speed = rank), (rules.speedLimitMs = own.speedLimitMs));
    if (own.sensorShare !== undefined && rank >= sensors)
      ((sensors = rank), (rules.sensorShare = own.sensorShare));
  }
  return rules;
}
