/**
 * Which full screen effects the state of the player asks for. Everything here is read from rows the server
 * sent; nothing is decided. One story: the breath is held, the picture closes in while health runs out, the
 * lids shut, and they open again where the player wakes up.
 */
import type {
  ScreenEffect,
  ScreenEffectName,
} from "@sidereal/content/screen-effects";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";

export interface BodyReading {
  readonly vitals?: {
    readonly health: number;
    readonly radiationDose?: number;
    readonly maxHealth: number;
    readonly state: string;
    readonly downedUntilMicros: bigint;
  };
  /** When bad air does its next harm; 0 while the air is good. */
  readonly exposureDueMicros: bigint;
  readonly suit?: {
    readonly oxygenLitres: number;
    readonly powerJ: number;
    readonly helmetSealed: boolean;
    readonly nightVision: boolean;
  };
  /** A helmet with a visor is on the head. */
  readonly visor: boolean;
  /** Night-vision goggles are on the head. */
  readonly goggles?: boolean;
  readonly outside: boolean;
  /** At the helm the ship has a night vision of its own. */
  readonly seated: boolean;
  /** When the stun ends, in `performance.now()` milliseconds. */
  readonly stunnedUntil?: number;
  /** Seconds this character can hold their breath. */
  readonly breathS: number;
  /** The ship's grid cannot feed everything. */
  readonly brownout?: boolean;
  /** Health of each electronic part of the ship at whose helm the player sits. */
  readonly electronics?: ReadonlyMap<string, number>;
}

/** The suit warns with the picture too when this share of its oxygen is left: about four minutes. */
const THIN = 0.05;
/** Below this share of health the edges turn red. */
const HURT = 0.38;
/** How long a hit on the electronics disturbs the picture at the helm. */
const SHOCK_MS = 1400;
const share = (part: number, whole: number) =>
  whole > 0 ? Math.max(0, Math.min(1, part / whole)) : 0;

/** Parts of a ship that make the picture at the helm. */
export const isElectronics = (componentId: string) =>
  /(helm|console|computer|scanner|avionics|comms|sensor)/.test(componentId);

/** Whether the night vision works where the player is now, and why not. */
export function nightVisionReady(
  body: Pick<BodyReading, "seated" | "visor" | "goggles" | "suit">,
): { ready: boolean; reason?: string } {
  if (body.seated || body.goggles) return { ready: true };
  if (!body.visor)
    return { ready: false, reason: "Put on a helmet with a visor." };
  if (!body.suit?.helmetSealed)
    return { ready: false, reason: "Close the visor first." };
  if (body.suit.powerJ <= 0)
    return { ready: false, reason: "The suit has no power." };
  return { ready: true };
}

export function createBodyEffects(
  read: () => BodyReading | undefined,
  /** The switch of the night vision at the helm. On foot the suit has its own (`own_eva_suit`). */
  helmNightVision: () => boolean,
  now = () => performance.now(),
  wallMicros = () => Date.now() * 1000,
) {
  let parts: ReadonlyMap<string, number> | undefined,
    shockAt = -Infinity;
  return (): readonly ScreenEffect[] => {
    const body = read();
    if (!body) {
      parts = undefined;
      return [];
    }
    const out: ScreenEffect[] = [],
      ask = (name: ScreenEffectName, strength: number) => {
        if (strength > 0) out.push({ name, strength: Math.min(1, strength) });
      };
    const { vitals, suit } = body;
    if (vitals?.state === "dead") {
      parts = undefined;
      const left = (Number(vitals.downedUntilMicros) - wallMicros()) / 1e6;
      // The body stays in sight until just before the player wakes up elsewhere.
      ask("blackout", left > 0.9 ? 0.62 : 1);
      return out;
    }
    const health = vitals ? share(vitals.health, vitals.maxHealth) : 1;
    let air = 0;
    if (body.exposureDueMicros > 0n) {
      const left = (Number(body.exposureDueMicros) - wallMicros()) / 1e6;
      // While the breath is held the clock counts; after that health does.
      air =
        left > 0.4
          ? 0.28 + 0.25 * (1 - share(left, body.breathS))
          : 0.55 + 0.45 * (1 - health);
    } else if (body.outside && suit?.helmetSealed)
      air =
        0.26 *
        (1 -
          share(suit.oxygenLitres, THIN * EVA_SUIT_RESOURCES.maxOxygenLitres));
    ask("low-air", air);
    ask("poison", (vitals?.radiationDose ?? 0) / 100);
    ask("hurt", (1 - share(health, HURT)) * (air > 0.3 ? 0.4 : 0.9));
    const stunned = (body.stunnedUntil ?? 0) - now();
    if (stunned > 0) ask("stun", Math.min(0.85, 0.25 + stunned / 1000));
    if (body.seated) {
      for (const [id, hp] of body.electronics ?? [])
        if (hp < (parts?.get(id) ?? hp)) shockAt = now();
      const shock = 1 - (now() - shockAt) / SHOCK_MS;
      ask("interference", Math.max(0.75 * shock, body.brownout ? 0.22 : 0));
    }
    parts = body.seated ? body.electronics : undefined;
    if (
      nightVisionReady(body).ready &&
      (body.seated ? helmNightVision() : suit?.nightVision)
    )
      ask("night-vision", 1);
    return out;
  };
}

const KEY = "sidereal.screenEffects";
/** The player's own strength of the effects, 0..1. Kept in this browser like the other picture settings. */
export function readEffectAmount(): number {
  try {
    const saved = localStorage.getItem(KEY),
      value = saved === null ? 1 : Number(saved);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  } catch {
    return 1;
  }
}
export function writeEffectAmount(amount: number) {
  try {
    localStorage.setItem(KEY, String(Math.max(0, Math.min(1, amount))));
  } catch {
    // Storage is blocked: the choice still holds until the page closes.
  }
}
