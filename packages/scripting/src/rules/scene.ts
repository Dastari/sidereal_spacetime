/**
 * Scripted station scenes (#876): short, calm camera/fade/actor/speech timelines played locally
 * on the client for one player when started by the server (`play-scene`).
 *
 * Pure and deterministic: `sceneStateAt(scene, timeMs, options)` is shared by live playback and
 * the Stories room timeline preview. The player can appear in `cast` (`person: "player"`) with
 * their own look; their authoritative character on the server never moves.
 */
import type { Mood } from "./dialogue";
import { fillNames } from "./text";
import type { Action } from "./vocabulary";

export const SCENE_POSES = ["stand", "sit"] as const;
export type ScenePose = (typeof SCENE_POSES)[number];

export const SCENE_EASES = ["smooth", "linear", "cut"] as const;
export type SceneEase = (typeof SCENE_EASES)[number];

export const SCENE_WALK_SPEEDS = ["walk", "stroll"] as const;
export type SceneWalkSpeed = (typeof SCENE_WALK_SPEEDS)[number];

export const SCENE_FADE_TARGETS = ["black", "clear"] as const;
export type SceneFadeTarget = (typeof SCENE_FADE_TARGETS)[number];

export const SCENE_CUE_KINDS = [
  "camera",
  "fade",
  "move",
  "turn",
  "say",
  "music",
] as const;
export type SceneCueKind = (typeof SCENE_CUE_KINDS)[number];

export interface SceneActor {
  readonly id: string;
  /** `"player"` uses the viewing player's own look; otherwise a concrete approved NPC id. */
  readonly person: "player" | string;
  /** Station-local f64 metres. */
  readonly x: number;
  readonly y: number;
  /** Deck index (multi-deck safe; defaults to 0). */
  readonly deck?: number;
  /** Facing angle in radians. */
  readonly facing: number;
  readonly pose?: ScenePose;
}

interface SceneCueBase {
  readonly id: string;
  readonly atMs: number;
}

export interface SceneCameraCue extends SceneCueBase {
  readonly kind: "camera";
  readonly x: number;
  readonly y: number;
  readonly deck?: number;
  readonly distance?: number;
  readonly pitch?: number;
  readonly yaw?: number;
  readonly durationMs: number;
  readonly ease?: SceneEase;
}

export interface SceneFadeCue extends SceneCueBase {
  readonly kind: "fade";
  readonly to: SceneFadeTarget;
  readonly durationMs: number;
}

export interface SceneMoveCue extends SceneCueBase {
  readonly kind: "move";
  readonly actor: string;
  readonly x: number;
  readonly y: number;
  readonly deck?: number;
  readonly durationMs: number;
  readonly speed?: SceneWalkSpeed;
}

export interface SceneTurnCue extends SceneCueBase {
  readonly kind: "turn";
  readonly actor: string;
  readonly facing?: number;
  readonly lookAt?: string;
}

export interface SceneSayCue extends SceneCueBase {
  readonly kind: "say";
  readonly actor: string;
  readonly text: string;
  readonly mood?: Mood;
  readonly durationMs: number;
  /** False (default): TalkWindow; true: floating speech bubble above the actor's head. */
  readonly bubble?: boolean;
}

export interface SceneMusicCue extends SceneCueBase {
  readonly kind: "music";
  /** Soundplan track id, or `""` to restore station/quest music. */
  readonly track: string;
}

export type SceneCue =
  | SceneCameraCue
  | SceneFadeCue
  | SceneMoveCue
  | SceneTurnCue
  | SceneSayCue
  | SceneMusicCue;

export interface Scene {
  readonly name: string;
  readonly about?: string;
  readonly off?: boolean;
  /** Approved station plan id (e.g. `"keystone"`). */
  readonly station: string;
  /** Primary room id on that station. */
  readonly room: string;
  readonly durationMs: number;
  /** Optional soundplan track id played during the scene. */
  readonly music?: string;
  readonly cast: readonly SceneActor[];
  readonly cues: readonly SceneCue[];
  /** Server-only effects applied once when the scene finishes or is skipped. Stripped before sending to clients. */
  readonly onEnd?: readonly Action[];
}

export interface ScenePlayerOrigin {
  readonly x: number;
  readonly y: number;
  readonly deck: number;
  readonly facing: number;
}

export interface SceneEvaluateOptions {
  readonly reducedMotion?: boolean;
  readonly playerOrigin?: ScenePlayerOrigin;
}

export interface SceneCameraState {
  readonly x: number;
  readonly y: number;
  readonly deck: number;
  readonly distance: number;
  readonly pitch: number;
  readonly yaw: number;
}

export interface SceneActorState {
  readonly id: string;
  readonly person: "player" | string;
  readonly x: number;
  readonly y: number;
  readonly deck: number;
  readonly facing: number;
  readonly pose: ScenePose;
  readonly moving: boolean;
  readonly speaking: boolean;
  readonly mood: Mood;
}

export interface SceneSpeechState {
  readonly cueId: string;
  readonly actorId: string;
  readonly person: "player" | string;
  readonly text: string;
  readonly mood: Mood;
  readonly bubble: boolean;
  readonly shown: number;
  readonly startedAtMs: number;
  readonly endsAtMs: number;
}

export interface ScenePlaybackState {
  readonly timeMs: number;
  readonly durationMs: number;
  readonly progress: number;
  readonly ended: boolean;
  readonly camera: SceneCameraState;
  readonly fadeAlpha: number;
  readonly actors: ReadonlyMap<string, SceneActorState>;
  readonly speech?: SceneSpeechState;
  readonly music?: string;
}

export const DEFAULT_SCENE_CAMERA: Readonly<{
  distance: number;
  pitch: number;
  yaw: number;
}> = {
  distance: 10,
  pitch: 0.72,
  yaw: 0,
};

/** Letters per second for speech reveal (matches `crew-talk.ts` calm pacing). */
const SPEECH_CPS = 24;
/** Tail ease-back window for the local player puppet at the end of a scene. */
const PLAYER_RETURN_MS = 600;
/** Brief calm fade dip used in reduced-motion mode instead of sliding camera moves. */
const REDUCED_CUT_FADE_MS = 360;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (u: number) => {
  const t = clamp01(u);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
};

/** Strips server-only `onEnd` actions and resolves `{player}`/`{speaker}` tokens before sending to one player. */
export function resolveSceneForPlayer(
  scene: Scene,
  names: {
    readonly player: string;
    readonly speakerName: (personId: string) => string;
  },
): Scene {
  const actorById = new Map(scene.cast.map((a) => [a.id, a]));
  const cues: SceneCue[] = scene.cues.map((cue) => {
    if (cue.kind !== "say") return cue;
    const actor = actorById.get(cue.actor);
    const speaker =
      !actor || actor.person === "player"
        ? names.player
        : names.speakerName(actor.person);
    return {
      ...cue,
      text: fillNames(cue.text, { player: names.player, speaker }),
    };
  });
  return {
    name: scene.name,
    ...(scene.about !== undefined && { about: scene.about }),
    ...(scene.off !== undefined && { off: scene.off }),
    station: scene.station,
    room: scene.room,
    durationMs: scene.durationMs,
    ...(scene.music !== undefined && { music: scene.music }),
    cast: scene.cast,
    cues,
  };
}

/**
 * Pure deterministic playback state at `timeMs` (`0..scene.durationMs`).
 * Shared by live client playback and timeline scrubbing in the Stories editor.
 */
export function sceneStateAt(
  scene: Scene,
  rawTimeMs: number,
  options: SceneEvaluateOptions = {},
): ScenePlaybackState {
  const durationMs = Math.max(1, scene.durationMs);
  const timeMs = Math.max(0, Math.min(durationMs, rawTimeMs));
  const reducedMotion = !!options.reducedMotion;
  const cues = [...scene.cues].sort((a, b) => a.atMs - b.atMs);

  // 1. Evaluate cast positions & poses at `timeMs`.
  const actors = new Map<
    string,
    {
      id: string;
      person: "player" | string;
      x: number;
      y: number;
      deck: number;
      facing: number;
      pose: ScenePose;
      moving: boolean;
      speaking: boolean;
      mood: Mood;
    }
  >();
  for (const a of scene.cast) {
    actors.set(a.id, {
      id: a.id,
      person: a.person,
      x: a.x,
      y: a.y,
      deck: a.deck ?? 0,
      facing: a.facing,
      pose: a.pose ?? "stand",
      moving: false,
      speaking: false,
      mood: "neutral",
    });
  }

  for (const cue of cues) {
    if (cue.kind !== "move" || cue.atMs > timeMs) continue;
    const actor = actors.get(cue.actor);
    if (!actor) continue;
    const endMs = cue.atMs + cue.durationMs;
    if (timeMs >= endMs || cue.durationMs <= 0) {
      const dx = cue.x - actor.x,
        dy = cue.y - actor.y;
      if (Math.hypot(dx, dy) > 1e-4) actor.facing = Math.atan2(dx, dy);
      actor.x = cue.x;
      actor.y = cue.y;
      if (cue.deck !== undefined) actor.deck = cue.deck;
      actor.pose = "stand";
      actor.moving = false;
    } else {
      const frac = smoothstep((timeMs - cue.atMs) / cue.durationMs);
      const dx = cue.x - actor.x,
        dy = cue.y - actor.y;
      if (Math.hypot(dx, dy) > 1e-4) actor.facing = Math.atan2(dx, dy);
      actor.x = lerp(actor.x, cue.x, frac);
      actor.y = lerp(actor.y, cue.y, frac);
      if (cue.deck !== undefined && frac >= 0.5) actor.deck = cue.deck;
      actor.pose = "stand";
      actor.moving = !reducedMotion;
    }
  }

  // Apply turn / lookAt cues in chronological order up to `timeMs`.
  for (const cue of cues) {
    if (cue.kind !== "turn" || cue.atMs > timeMs) continue;
    const actor = actors.get(cue.actor);
    if (!actor) continue;
    if (cue.lookAt) {
      const target = actors.get(cue.lookAt);
      if (target) {
        const dx = target.x - actor.x,
          dy = target.y - actor.y;
        if (Math.hypot(dx, dy) > 1e-4) actor.facing = Math.atan2(dx, dy);
      }
    } else if (cue.facing !== undefined) {
      actor.facing = cue.facing;
    }
  }

  // Player puppet returns smoothly to real authoritative position in the final 600ms (never moves server character).
  let returnFade = 0;
  if (options.playerOrigin) {
    const remaining = durationMs - timeMs;
    if (remaining <= PLAYER_RETURN_MS) {
      const u = clamp01(1 - remaining / PLAYER_RETURN_MS);
      const ease = smoothstep(u);
      for (const actor of actors.values()) {
        if (actor.person !== "player") continue;
        if (reducedMotion) {
          returnFade = Math.max(returnFade, Math.sin(u * Math.PI) * 0.65);
          if (u >= 0.5) {
            actor.x = options.playerOrigin.x;
            actor.y = options.playerOrigin.y;
            actor.deck = options.playerOrigin.deck;
            actor.facing = options.playerOrigin.facing;
          }
          actor.moving = false;
        } else {
          actor.x = lerp(actor.x, options.playerOrigin.x, ease);
          actor.y = lerp(actor.y, options.playerOrigin.y, ease);
          actor.facing = lerpAngle(
            actor.facing,
            options.playerOrigin.facing,
            ease,
          );
          if (ease >= 0.5) actor.deck = options.playerOrigin.deck;
        }
      }
    }
  }

  // 2. Evaluate camera track (reducedMotion converts pans into calm fade-dipped cuts).
  const firstCam = cues.find((c): c is SceneCameraCue => c.kind === "camera");
  const fallbackX =
    scene.cast.length > 0
      ? scene.cast.reduce((s, a) => s + a.x, 0) / scene.cast.length
      : 0;
  const fallbackY =
    scene.cast.length > 0
      ? scene.cast.reduce((s, a) => s + a.y, 0) / scene.cast.length
      : 0;
  const fallbackDeck = scene.cast[0]?.deck ?? 0;

  let cam: SceneCameraState = {
    x: firstCam?.x ?? fallbackX,
    y: firstCam?.y ?? fallbackY,
    deck: firstCam?.deck ?? fallbackDeck,
    distance: firstCam?.distance ?? DEFAULT_SCENE_CAMERA.distance,
    pitch: firstCam?.pitch ?? DEFAULT_SCENE_CAMERA.pitch,
    yaw: firstCam?.yaw ?? DEFAULT_SCENE_CAMERA.yaw,
  };
  let cutFade = 0;
  let seenFirstCam = false;
  for (const cue of cues) {
    if (cue.kind !== "camera") continue;
    const target: SceneCameraState = {
      x: cue.x,
      y: cue.y,
      deck: cue.deck ?? cam.deck,
      distance: cue.distance ?? cam.distance,
      pitch: cue.pitch ?? cam.pitch,
      yaw: cue.yaw ?? cam.yaw,
    };
    if (!seenFirstCam && cue.atMs === 0 && cue.durationMs === 0) {
      cam = target;
      seenFirstCam = true;
      continue;
    }
    seenFirstCam = true;
    if (cue.atMs > timeMs) continue;
    if (reducedMotion || cue.ease === "cut" || cue.durationMs <= 0) {
      if (reducedMotion) {
        const half = REDUCED_CUT_FADE_MS / 2;
        const dist = Math.abs(timeMs - cue.atMs);
        if (dist < half) cutFade = Math.max(cutFade, 1 - dist / half);
      }
      cam = target;
    } else {
      const endMs = cue.atMs + cue.durationMs;
      if (timeMs >= endMs) {
        cam = target;
      } else {
        const raw = (timeMs - cue.atMs) / cue.durationMs;
        const u = cue.ease === "linear" ? clamp01(raw) : smoothstep(raw);
        cam = {
          x: lerp(cam.x, target.x, u),
          y: lerp(cam.y, target.y, u),
          deck: u >= 0.5 ? target.deck : cam.deck,
          distance: lerp(cam.distance, target.distance, u),
          pitch: lerp(cam.pitch, target.pitch, u),
          yaw: lerpAngle(cam.yaw, target.yaw, u),
        };
      }
    }
  }

  // 3. Evaluate fades.
  let fadeAlpha = 0;
  for (const cue of cues) {
    if (cue.kind !== "fade" || cue.atMs > timeMs) continue;
    const goal = cue.to === "black" ? 1 : 0;
    if (cue.durationMs <= 0 || timeMs >= cue.atMs + cue.durationMs) {
      fadeAlpha = goal;
    } else {
      const u = smoothstep((timeMs - cue.atMs) / cue.durationMs);
      fadeAlpha = lerp(fadeAlpha, goal, u);
    }
  }
  fadeAlpha = clamp01(Math.max(fadeAlpha, cutFade, returnFade));

  // 4. Evaluate active speech cue.
  let speech: SceneSpeechState | undefined;
  for (const cue of cues) {
    if (cue.kind !== "say") continue;
    if (timeMs >= cue.atMs && timeMs < cue.atMs + cue.durationMs) {
      const actor = actors.get(cue.actor);
      const mood = cue.mood ?? "neutral";
      if (actor) {
        actor.speaking = true;
        actor.mood = mood;
      }
      const elapsed = timeMs - cue.atMs;
      const shown = reducedMotion
        ? cue.text.length
        : Math.min(
            cue.text.length,
            Math.max(1, Math.floor((elapsed / 1000) * SPEECH_CPS)),
          );
      speech = {
        cueId: cue.id,
        actorId: cue.actor,
        person: actor?.person ?? "player",
        text: cue.text,
        mood,
        bubble: !!cue.bubble,
        shown,
        startedAtMs: cue.atMs,
        endsAtMs: cue.atMs + cue.durationMs,
      };
    }
  }

  // 5. Evaluate music track.
  let music: string | undefined = scene.music || undefined;
  for (const cue of cues) {
    if (cue.kind !== "music" || cue.atMs > timeMs) continue;
    music = cue.track || undefined;
  }

  return {
    timeMs,
    durationMs,
    progress: clamp01(timeMs / durationMs),
    ended: timeMs >= durationMs,
    camera: cam,
    fadeAlpha,
    actors,
    ...(speech && { speech }),
    ...(music && { music }),
  };
}
