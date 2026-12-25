/**
 * Scripted station scenes (#876): server-side gating, delivery of one active scene to one player
 * at a time (never a list), immediate cancellation on combat/flight/EVA/damage, and at-most-once
 * execution of server-side `onEnd` effects on completion or skip.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "../index";
import { npcIn, npcProfile } from "@sidereal/content/npcs";
import { resolveSceneForPlayer, type Scene } from "@sidereal/scripting/rules";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { activeCharacterFor } from "../active-character";
import { isDead } from "../combat-damage";
import { arenaAround } from "../drones";
import { conductOf } from "../station-sight";
import { stationPlaceOf } from "../station-visit";
import { watchCaseOf } from "../station-watch";
import { runAction } from "./actions";
import { leaveTalk } from "./dialogues";
import { pinned, runningScene, writeTrace } from "./definitions";
import { nowMs, type Context } from "./facts";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type SceneRow = NonNullable<
  ReturnType<Context["db"]["activeScene"]["characterId"]["find"]>
>;

/** Recent damage window (10 s) before a scene may start. */
const RECENT_DAMAGE_MICROS = 10_000_000n;
/** Grace window past `durationMs` before the server cleans up an unacknowledged scene. */
const TIMEOUT_GRACE_MS = 15_000;

/**
 * Why a scene must not start (or must end immediately).
 * Blocks combat, raised weapons, recent/new damage, flying/piloting, EVA, arena fights, death,
 * disconnect, and leaving the scene's station.
 */
export function sceneBlockReason(
  ctx: Context,
  characterId: string,
  stationId: string,
  scene: Pick<Scene, "station">,
  startedMicros?: bigint,
): string | undefined {
  const body = ctx.db.character.id.find(characterId);
  if (!body || !body.connected) return "offline";
  if (isDead(ctx, characterId)) return "dead";
  if (ctx.db.evaBody?.characterId.find(characterId)) return "eva";
  if (ctx.db.constructionPilotSeat?.characterId.find(characterId))
    return "flying";
  const place = stationPlaceOf(ctx, characterId);
  if (!place || place.stationId !== stationId) return "left-station";
  if (place.station.plan.id !== scene.station) return "wrong-station";
  if (arenaAround(ctx, characterId)) return "combat";
  if (ctx.db.combatAim?.characterId.find(characterId)?.active) return "combat";
  if (conductOf(ctx, { id: characterId }, false).armed) return "weapon-raised";
  const watch = watchCaseOf(ctx, characterId, stationId);
  if (watch?.attacked || watch?.defends) return "combat";
  const lastDamage =
    ctx.db.characterVitals?.characterId.find(characterId)?.lastDamageMicros ??
    0n;
  if (startedMicros !== undefined) {
    if (lastDamage > startedMicros) return "hurt";
  } else if (
    lastDamage > 0n &&
    ctx.timestamp.microsSinceUnixEpoch - lastDamage < RECENT_DAMAGE_MICROS
  ) {
    return "hurt";
  }
  return undefined;
}

/**
 * Starts a published scene for one player when triggered by `play-scene` in a dialogue, quest
 * step, or reaction. Never throws: if the scene is absent, switched off, or unsafe to play right
 * now, it quietly holds back so the triggering rule succeeds cleanly.
 */
export function startScene(
  ctx: Context,
  characterId: string,
  stationId: string,
  personId: string,
  sceneId: string,
): boolean {
  if (!ctx.db.activeScene) return false;
  const one = runningScene(ctx, sceneId);
  if (!one) return false;
  const blocked = sceneBlockReason(ctx, characterId, stationId, one.rule);
  if (blocked) {
    writeTrace(ctx, {
      kind: "asked",
      ref: one.ref,
      characterId,
      stationId,
      state: "blocked",
      next: "",
      text: `Scene ${sceneId} held back: ${blocked}`,
    });
    return false;
  }
  const body = ctx.db.character.id.find(characterId);
  if (!body) return false;
  // End any open dialogue before taking the screen.
  leaveTalk(ctx, characterId);
  const plan = stationPlaceOf(ctx, characterId)?.station.plan;
  const resolved = resolveSceneForPlayer(one.rule, {
    player: body.name,
    speakerName: (id) =>
      ((plan && npcIn(plan, id)) ?? npcProfile(id))?.name ?? id,
  });
  const playId = String(ctx.newUuidV4());
  const row: SceneRow = {
    characterId,
    owner: body.owner,
    playId,
    stationId,
    sceneId,
    ref: one.ref,
    personId,
    payloadJson: stableStringify(resolved),
    startedMicros: ctx.timestamp.microsSinceUnixEpoch,
    durationMs: one.rule.durationMs,
  };
  if (ctx.db.activeScene.characterId.find(characterId)) {
    ctx.db.activeScene.characterId.update(row);
  } else {
    ctx.db.activeScene.insert(row);
  }
  writeTrace(ctx, {
    kind: "fired",
    ref: one.ref,
    characterId,
    stationId,
    state: "start",
    next: sceneId,
    text: `Started scene ${sceneId} (${one.rule.durationMs} ms)`,
  });
  return true;
}

/**
 * Finishes or skips the caller's active scene. Deletes the row first so server-side `onEnd`
 * actions execute identically and at most once whether the player watched to the end or skipped.
 */
export function endScene(
  ctx: Context,
  { playId, skipped }: { playId: string; skipped: boolean },
) {
  if (!ctx.db.activeScene) return;
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) return;
  const row = ctx.db.activeScene.characterId.find(own.id);
  if (!row || row.playId !== playId) return;
  ctx.db.activeScene.characterId.delete(own.id);
  const scene = pinned(ctx, "scene", row.ref);
  if (!scene) return;
  for (const action of scene.onEnd ?? []) {
    runAction(ctx, action, own.id, row.stationId, row.personId);
  }
  writeTrace(ctx, {
    kind: "fired",
    ref: row.ref,
    characterId: own.id,
    stationId: row.stationId,
    state: skipped ? "skipped" : "finished",
    next: "",
    text: skipped
      ? `Scene ${row.sceneId} skipped; onEnd applied`
      : `Scene ${row.sceneId} finished; onEnd applied`,
  });
}

/**
 * World-step guard: ends any active scene on `stationId` immediately if the player enters combat,
 * takes damage, raises a weapon, leaves the station, dies, disconnects, or times out.
 * Zero writes while no player on the station is in a scene.
 */
export function stepScenes(ctx: Context, stationId: string) {
  if (!ctx.db.activeScene) return;
  const rows = [...ctx.db.activeScene.by_station.filter(stationId)];
  if (!rows.length) return;
  const now = nowMs(ctx);
  for (const row of rows) {
    const scene = pinned(ctx, "scene", row.ref);
    const startedMs = Number(row.startedMicros) / 1000;
    const reason = !scene
      ? "retired"
      : now - startedMs > row.durationMs + TIMEOUT_GRACE_MS
        ? "timeout"
        : sceneBlockReason(
            ctx,
            row.characterId,
            row.stationId,
            scene,
            row.startedMicros,
          );
    if (reason) {
      ctx.db.activeScene.characterId.delete(row.characterId);
      writeTrace(ctx, {
        kind: "asked",
        ref: row.ref,
        characterId: row.characterId,
        stationId: row.stationId,
        state: "interrupted",
        next: "",
        text: `Scene ${row.sceneId} ended immediately: ${reason}`,
      });
    }
  }
}

export const leaveScene = (ctx: Context, characterId: string) =>
  void ctx.db.activeScene?.characterId.delete(characterId);

export function leaveScenes(ctx: Context, owner: SceneRow["owner"]) {
  for (const row of [...(ctx.db.activeScene?.by_owner.filter(owner) ?? [])]) {
    ctx.db.activeScene.characterId.delete(row.characterId);
  }
}

/** Filtered view: sends ONLY the caller's own active scene while it plays, never a list. */
export function ownScene(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  const row = own && ctx.db.activeScene?.characterId.find(own.id);
  return row
    ? [
        {
          playId: row.playId,
          sceneId: row.sceneId,
          stationId: row.stationId,
          payloadJson: row.payloadJson,
          startedMicros: row.startedMicros,
          durationMs: row.durationMs,
        },
      ]
    : [];
}
