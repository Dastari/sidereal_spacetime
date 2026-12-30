/**
 * Client playback controller for scripted station scenes (#876).
 * Reads `ownScene` (one active scene delivered by the server when started, never a list),
 * advances `sceneStateAt` deterministically, routes speech through TalkWindow/SpeechBubble
 * with `nameText()`, routes music through the quest music hook, and sends `endScene` once on
 * natural completion or skip.
 */
import type { SceneOverlayView, SpeechBubble } from "@sidereal/canvas-ui";
import {
  createTalkPortrait,
  type TalkMood,
  type TalkView,
} from "@sidereal/canvas-ui/talk";
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import { npcProfile } from "@sidereal/content/npcs";
import type { DbConnection } from "@sidereal/net";
import {
  resolveSceneForPlayer,
  sceneStateAt,
  type Scene,
  type ScenePlaybackState,
  type ScenePlayerOrigin,
} from "@sidereal/scripting/rules";
import { factionName, isFaction, talkParts, type LinkHost } from "./talk-text";

type OwnSceneRow = Parameters<
  Parameters<DbConnection["db"]["ownScene"]["onInsert"]>[0]
>[1];

export interface ScenePlayerHost extends LinkHost {
  connection(): DbConnection | null;
  playerName(): string;
  playerOrigin(): ScenePlayerOrigin | undefined;
  reducedMotion(): boolean;
  setMusic(trackId: string | undefined): void;
  failed(error: unknown): void;
  changed(): void;
  nowMs?: () => number;
}

interface ActivePlayback {
  readonly playId: string;
  readonly scene: Scene;
  readonly startedLocalMs: number;
  readonly local: boolean;
  readonly showTitle?: boolean;
  readonly onLocalDone?: () => void;
}

export function createScenePlayer(host: ScenePlayerHost) {
  const now = () => host.nowMs?.() ?? performance.now();
  let active: ActivePlayback | undefined;
  let lastState: ScenePlaybackState | undefined;
  let lastSpeechPerson = "";
  let sentEndPlayId = "";
  let currentMusic: string | undefined;

  const portrait = createTalkPortrait({
    look: () =>
      npcProfile(lastSpeechPerson)?.look ??
      npcProfile("keystone.general")!.look,
    still: host.reducedMotion,
    changed: host.changed,
  });

  const applyMusic = (track: string | undefined) => {
    if (track === currentMusic) return;
    currentMusic = track;
    host.setMusic(track);
  };

  const clear = () => {
    if (!active && !lastState) return;
    active = undefined;
    lastState = undefined;
    lastSpeechPerson = "";
    applyMusic(undefined);
    portrait.dispose();
    host.changed();
  };

  const finishOnServer = (playId: string, skipped: boolean) => {
    if (sentEndPlayId === playId) return;
    sentEndPlayId = playId;
    const conn = host.connection();
    if (!conn?.isActive) return;
    void conn.reducers.endScene({ playId, skipped }).catch((error: unknown) => {
      host.failed(error);
    });
  };

  const syncFromConnection = () => {
    if (active?.local) return;
    const conn = host.connection();
    const row: OwnSceneRow | undefined = conn
      ? [...conn.db.ownScene.iter()][0]
      : undefined;
    if (!row) {
      if (active) clear();
      return;
    }
    if (row.playId === sentEndPlayId) return;
    if (active?.playId === row.playId) return;
    try {
      const parsed = JSON.parse(row.payloadJson) as Scene;
      active = {
        playId: row.playId,
        scene: parsed,
        startedLocalMs: now(),
        local: false,
      };
      host.changed();
    } catch {
      finishOnServer(row.playId, true);
    }
  };

  const step = (): ScenePlaybackState | undefined => {
    syncFromConnection();
    if (!active) return undefined;
    const elapsedMs = Math.max(0, now() - active.startedLocalMs);
    const state = sceneStateAt(active.scene, elapsedMs, {
      reducedMotion: host.reducedMotion(),
      playerOrigin: host.playerOrigin(),
    });
    lastState = state;
    if (state.speech?.person) lastSpeechPerson = state.speech.person;
    // An authored empty track or a silence cue restores the underlying
    // quest or zone. Only an unscored scene gets the approved piano opening.
    const noScore =
      active.scene.music === undefined &&
      !active.scene.cues.some((c) => c.kind === "music" && c.atMs <= elapsedMs);
    if (!state.ended)
      applyMusic(state.music ?? (noScore ? "06-theme-finale-v02b" : undefined));
    if (state.ended) {
      const ended = active;
      if (ended.local) {
        clear();
        ended.onLocalDone?.();
      } else {
        finishOnServer(ended.playId, false);
        clear();
      }
      return undefined;
    }
    return state;
  };

  const skip = () => {
    if (!active) return;
    const current = active;
    if (current.local) {
      clear();
      current.onLocalDone?.();
    } else {
      finishOnServer(current.playId, true);
      clear();
    }
  };

  return {
    /** Starts a local-only trial playback (used by "Try it in the game"). */
    playLocal(
      scene: Scene,
      onDone?: () => void,
      options?: { readonly showTitle?: boolean },
    ) {
      const resolved = resolveSceneForPlayer(scene, {
        player: host.playerName(),
        speakerName: (id) => npcProfile(id)?.name ?? id,
      });
      active = {
        playId: `local:${now()}`,
        scene: resolved,
        startedLocalMs: now(),
        local: true,
        showTitle: options?.showTitle,
        onLocalDone: onDone,
      };
      step();
      host.changed();
    },
    active: () => (syncFromConnection(), !!active),
    tick: step,
    skip,
    /** Camera and local-only player puppet pose for `@sidereal/render`. */
    renderState() {
      const st = step();
      if (!st) return undefined;
      const playerActor = [...st.actors.values()].find(
        (a) => a.person === "player",
      );
      return {
        camera: st.camera,
        ...(playerActor && {
          playerActor: {
            x: playerActor.x,
            y: playerActor.y,
            deck: playerActor.deck,
            facing: playerActor.facing,
            moving: playerActor.moving,
          },
        }),
      };
    },
    /** Canvas UI overlay state (fade curtain, progress, always-skippable; title only in developer mode). */
    overlay(): SceneOverlayView | undefined {
      const st = step();
      if (!st || !active) return undefined;
      return {
        ...(active.showTitle && { title: active.scene.name }),
        fadeAlpha: st.fadeAlpha,
        progress: st.progress,
        reducedMotion: host.reducedMotion(),
        skip,
      };
    },
    /** Speech routed through the existing TalkWindow when `!speech.bubble`. */
    talkView(): TalkView | undefined {
      const st = lastState;
      if (!active || !st?.speech || st.speech.bubble) return undefined;
      const { speech } = st;
      const isPlayer = speech.person === "player";
      const npc = isPlayer ? undefined : npcProfile(speech.person);
      const emblem =
        npc?.faction && isFaction(npc.faction)
          ? FACTION_EMBLEMS[npc.faction]
          : undefined;
      return {
        key: `scene:${active.playId}:${speech.cueId}`,
        name: isPlayer ? host.playerName() : (npc?.name ?? speech.person),
        role: isPlayer ? "You" : (npc?.role ?? "Station"),
        ...(emblem && {
          faction: {
            name: factionName(npc!.faction!),
            color: emblem.color,
            emblem: emblem.emblem,
          },
        }),
        mood: speech.mood as TalkMood,
        parts: talkParts(speech.text, host),
        choices: [],
        history: [],
        pending: false,
        connected: true,
      };
    },
    /** Speech routed through existing floating SpeechBubbles when `speech.bubble === true`. */
    speechBubbles(
      project: (
        x: number,
        y: number,
        deck: number,
      ) => { x: number; y: number } | undefined,
    ): SpeechBubble[] {
      const st = lastState;
      if (!active || !st?.speech || !st.speech.bubble) return [];
      const actor = st.actors.get(st.speech.actorId);
      if (!actor) return [];
      const pt = project(actor.x, actor.y, actor.deck);
      if (!pt) return [];
      const isPlayer = st.speech.person === "player";
      const npc = isPlayer ? undefined : npcProfile(st.speech.person);
      return [
        {
          id: `scene-${active.playId}-${st.speech.cueId}`,
          historyKey: `scene:${active.playId}:${st.speech.cueId}`,
          name: isPlayer ? host.playerName() : (npc?.name ?? st.speech.person),
          text: st.speech.text,
          shown: st.speech.shown,
          x: pt.x,
          y: pt.y,
        },
      ];
    },
    portrait: portrait.source,
    dispose: clear,
  };
}
export type ScenePlayer = ReturnType<typeof createScenePlayer>;
