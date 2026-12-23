import type { HitMaterial } from "@sidereal/content/weapon-feel";

/**
 * Moments of handheld weapon presentation, for sound and other listeners. Plain data: a listener
 * can never change a shot. Every event follows an action the server already accepted, on the frame
 * its visual happens. Positions are ship-local metres (the frame of `CombatActionState.originX`).
 */
export type WeaponEventSurface =
  "metal" | "glass" | "soft" | "body" | "armor" | "shield";

export type WeaponEventDetail =
  /** Once per accepted shot, not per pellet. The end is the furthest ray end. */
  | { kind: "shot"; endX?: number; endY?: number }
  /**
   * `refill` follows a shot while the coils light up again. `start` and `cancel` are reserved for
   * weapons that charge before firing; nothing the server accepts today produces them.
   */
  | {
      kind: "charge";
      phase: "start" | "cancel" | "refill";
      durationMs: number;
    }
  /** A casing leaves or a vent opens. */
  | { kind: "eject"; vent: boolean }
  /** A casing reaches the floor for the first time. */
  | { kind: "casing" }
  /** Once per shot, at the nearest struck end, when its visual arrives. */
  | {
      kind: "impact";
      surface: WeaponEventSurface;
      /** The same hit in finer steps, where the client knows. */
      material?: HitMaterial;
    }
  | { kind: "reload"; step: "out" | "in" | "ready" }
  /** The player's own empty trigger, once per pull. */
  | { kind: "dry" }
  /** The weapon starts on its way to the hand, or away from it. */
  | { kind: "equip" }
  | { kind: "holster" }
  | { kind: "swing" }
  | { kind: "throw" }
  /** A thrown charge going off where the server says it did. */
  | { kind: "blast"; radiusM: number };

export type WeaponEvent = {
  characterId: string;
  /** `<damage>.<family>`, `legend.<slug>`, or `close.<item>` for stun gun, baton and grenade. */
  profile: string;
  /** Inventory definition of the weapon, when known: its sound may differ from its look. */
  weaponId?: string;
  x: number;
  y: number;
  /** How late the moment is being delivered. */
  ageMs?: number;
} & WeaponEventDetail;

export type WeaponEventListener = (event: WeaponEvent) => void;
