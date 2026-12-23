import type { Scene } from "@babylonjs/core/scene";

/** Long enough for slow shader compilers, short enough that nobody waits for a fault. */
export const FIRST_FRAME_PATIENCE_MS = 20_000;

/** What the scene still waits for, by name. */
export function unreadyParts(scene: Scene) {
  const names = scene.meshes
    .filter((mesh) => mesh.subMeshes?.length && !mesh.isReady(true))
    .map((mesh) => mesh.name);
  return [...new Set(names)];
}

/** The game shows itself once everything is ready. One part that never gets ready must
 * not keep the player out: after a while the world opens without it. */
export function createFirstFrameGate(
  scene: Pick<Scene, "isReady" | "meshes">,
  patienceMs = FIRST_FRAME_PATIENCE_MS,
) {
  let since: number | undefined;
  return {
    open(nowMs: number) {
      if (scene.isReady()) return true;
      since ??= nowMs;
      if (nowMs - since < patienceMs) return false;
      const parts = unreadyParts(scene as Scene);
      console.warn(
        `The world opens although parts are not ready: ${parts.slice(0, 12).join(", ") || "unknown"}${parts.length > 12 ? ` and ${parts.length - 12} more` : ""}`,
      );
      return true;
    },
  };
}
