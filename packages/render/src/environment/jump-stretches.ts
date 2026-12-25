import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FREE_MS } from "@sidereal/sim/jump-gate";
import { jumpLandingLag, jumpStretch } from "./jump-stretch";
import type { JumpWave } from "./jump-wave";

type Pose = { x: number; y: number; heading: number };
/** Metres the ship shakes at the hardest. */
const SHAKE_M = 0.22;
/** Dust is drawn out as if the ship flew this fast, metres a second. */
const DUST_MS = 1400;

/** Draws ships long at both ends of a jump (#248). The whole ship is one node, so its people, furniture and
 * lamps go with it. */
export function createJumpStretches() {
  const drawn = new WeakSet<TransformNode>();
  const waveOf = (
    waves: readonly JumpWave[] | undefined,
    ours: (wave: JumpWave) => boolean,
  ) => waves?.find((wave) => ours(wave));
  function draw(
    root: TransformNode,
    wave: JumpWave | undefined,
    /** Where the ship is, and that place in the scene. */
    pose: Pose,
    x: number,
    z: number,
    seconds: number,
  ) {
    const bow = { x: -Math.sin(pose.heading), y: Math.cos(pose.heading) };
    let lag = 0,
      way: number | undefined;
    if (wave?.kind === "arrive" && !wave.drive) {
      const along = (pose.x - wave.x) * bow.x + (pose.y - wave.y) * bow.y;
      lag = jumpLandingLag(wave.at, along, FREE_MS);
      way = wave.way;
    }
    const look = wave && jumpStretch(wave, wave.ship.length, way);
    if (!look && !lag) {
      if (drawn.delete(root)) {
        root.scaling.setAll(1);
        root.position.set(x, 0, z);
      }
      return;
    }
    drawn.add(root);
    // Else every material of the ship is built again for the stretched normals.
    root.ignoreNonUniformScaling = true;
    const ahead = lag + (look?.shift ?? 0),
      shake = (look?.shake ?? 0) * SHAKE_M,
      aside = shake * Math.sin(seconds * 71),
      high = shake * 0.5 * Math.sin(seconds * 93);
    root.scaling.set(look?.wide ?? 1, 1, look?.long ?? 1);
    root.position.set(
      x + bow.x * ahead + bow.y * aside,
      high,
      z - bow.y * ahead + bow.x * aside,
    );
    return { look, lag, bow };
  }
  return {
    /** The ship the player is aboard; it is the middle of the scene. */
    own(
      root: TransformNode,
      waves: readonly JumpWave[] | undefined,
      pose: Pose,
      seconds: number,
    ) {
      const now = draw(
        root,
        waveOf(waves, (wave) => wave.own),
        pose,
        0,
        0,
        seconds,
      );
      if (!now) return;
      const { look, lag, bow } = now,
        pull = (look?.tension ?? 0) * DUST_MS;
      return {
        /** Moves the camera with the ship. `along`: the player's place before the middle of the ship, for
         * the view inside. */
        camera(target: Vector3, along?: number) {
          const go =
            lag +
            (along === undefined
              ? (look?.camera ?? 0)
              : ((look?.shift ?? 0) + ((look?.long ?? 1) - 1) * along) * 0.85);
          target.x += bow.x * go;
          target.z -= bow.y * go;
        },
        /** How much farther away the camera is. Aboard only a little. */
        back: (outside: boolean) =>
          1 + ((look?.back ?? 1) - 1) * (outside ? 1 : 0.4),
        dust: { x: bow.x * pull, y: bow.y * pull },
      };
    },
    /** Another ship, after it was put at its place. Is it drawn out now? */
    other(
      id: string,
      root: TransformNode,
      waves: readonly JumpWave[] | undefined,
      pose: Pose,
      x: number,
      z: number,
      seconds: number,
    ) {
      return !!draw(
        root,
        waveOf(waves, (wave) => !wave.own && wave.shipId === id),
        pose,
        x,
        z,
        seconds,
      );
    },
  };
}
