/**
 * Pictures of security cameras (#1761): one small second look at the scene for
 * each camera that somebody can see on a screen now. At most one is drawn in a
 * frame, whoever waits longest for its turn; the others keep their last picture.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { withoutSeePlayer } from "../see-player";

/** The lens looks down this far, and sees so much up and down, radians: the tops
 * of the far walls stay out of the picture, as rooms have no ceiling. */
export const FEED_LENS = { down: 0.5, fov: 0.86 } as const;
/** Between two pictures of any camera: 14 a second in all. */
export const FEED_GAP_MS = 70;
/** Between two pictures of the camera on the large part, and on the small ones. */
export const FEED_EVERY_MS = { main: 125, small: 700 } as const;
/** A camera that nobody saw for so long gives its picture back. */
const FORGET_MS = 20_000;

/** One camera that is on a glass in view. */
export interface WantedFeed {
  id: string;
  main: boolean;
}
interface Turn {
  id: string;
  everyMs: number;
  drawnAt: number;
}
/** Whose turn it is: who is most overdue for its own pace. A new one comes first. */
export function nextFeed<T extends Turn>(
  turns: Iterable<T>,
  now: number,
): T | undefined {
  let best: T | undefined,
    most = 1;
  for (const turn of turns) {
    const due = (now - turn.drawnAt) / turn.everyMs;
    if (due >= most && (!best || due > most)) [best, most] = [turn, due];
  }
  return best;
}

export interface FeedPose {
  room: string;
  /** Station or ship frame, metres; `z` of the lens over the same zero as decks. */
  x: number;
  y: number;
  z: number;
  /** Aim angle: clockwise from north, radians. */
  yaw: number;
  /** Below the horizon, radians. Left out: as the cameras of a station. */
  down?: number;
}
export interface FeedWorld {
  /** Undefined: there is no such camera, or it does not work. */
  pose(id: string): FeedPose | undefined;
  /** Shows the place of a camera, and who is there, while `draw` runs. False: it
   * is not built yet. */
  withRoom(
    room: string,
    draw: (meshes: readonly AbstractMesh[]) => void,
  ): boolean;
}
interface Feed extends Turn {
  texture: RenderTargetTexture;
  eye: FreeCamera;
  wantedAt: number;
  small: boolean;
  /** A picture is on it. */
  drawn: boolean;
  pictures: number;
}

export function createCameraFeeds(
  scene: Scene,
  parent: TransformNode,
  world: FeedWorld,
) {
  const feeds = new Map<string, Feed>();
  let lastAt = -Infinity,
    pictures = 0,
    spentMs = 0;
  const along = new Vector3();
  function create(id: string, main: boolean): Feed {
    const texture = new RenderTargetTexture(
      `camera-feed:${id}`,
      main ? { width: 512, height: 288 } : { width: 256, height: 144 },
      scene,
      { generateMipMaps: false },
    );
    texture.samples = 4;
    texture.clearColor = new Color4(0.012, 0.016, 0.03, 1);
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.renderList = [];
    const eye = new FreeCamera(
      `camera-feed:${id}`,
      Vector3.Zero(),
      scene,
      false,
    );
    eye.parent = parent;
    eye.fov = FEED_LENS.fov;
    eye.minZ = 0.2;
    eye.maxZ = 90;
    texture.activeCamera = eye;
    return {
      ...{ id, texture, eye, small: !main, everyMs: 0, wantedAt: 0 },
      ...{ drawnAt: -Infinity, drawn: false, pictures: 0 },
    };
  }
  function drop(feed: Feed) {
    feed.texture.dispose();
    feed.eye.dispose();
    feeds.delete(feed.id);
  }
  function draw(feed: Feed, pose: FeedPose) {
    const { eye, texture } = feed,
      down = pose.down ?? FEED_LENS.down,
      flat = Math.cos(down);
    eye.position.set(pose.x, pose.z, -pose.y);
    along.set(
      Math.sin(pose.yaw) * flat,
      -Math.sin(down),
      -Math.cos(pose.yaw) * flat,
    );
    eye.setTarget(eye.position.add(along));
    let ready = false;
    const there = world.withRoom(pose.room, (meshes) => {
      eye.computeWorldMatrix();
      texture.renderList = meshes.filter((mesh) => {
        // What stood in a room that was never drawn has no place yet.
        mesh.computeWorldMatrix();
        return eye.isInFrustum(mesh);
      });
      // A shader that is missing is asked for now and drawn when it is there.
      ready = feed.pictures > 0 || texture.isReadyForRendering();
      if (ready) withoutSeePlayer(scene, () => texture.render());
      texture.renderList = [];
    });
    return there && ready;
  }
  return {
    /** Before the scene is drawn. True when a camera got a new picture. */
    frame(wanted: readonly WantedFeed[], now: number): boolean {
      for (const { id, main } of wanted) {
        let feed = feeds.get(id);
        if (feed && main && feed.small) {
          drop(feed);
          feed = undefined;
        }
        if (!feed) feeds.set(id, (feed = create(id, main)));
        feed.wantedAt = now;
        feed.everyMs = main ? FEED_EVERY_MS.main : FEED_EVERY_MS.small;
      }
      for (const feed of feeds.values())
        if (now - feed.wantedAt > FORGET_MS) drop(feed);
      if (now - lastAt < FEED_GAP_MS) return false;
      const next = nextFeed(
        [...feeds.values()].filter(({ wantedAt }) => wantedAt === now),
        now,
      );
      if (!next) return false;
      const started = performance.now(),
        pose = world.pose(next.id);
      // One without a picture waits its turn like the others.
      lastAt = now;
      if (!pose || !draw(next, pose)) {
        next.drawnAt = now - next.everyMs / 2;
        return false;
      }
      next.drawnAt = now;
      next.drawn = true;
      next.pictures++;
      pictures++;
      spentMs += performance.now() - started;
      return true;
    },
    /** The last picture. Undefined: there is none yet. */
    picture(id: string): RenderTargetTexture | undefined {
      const feed = feeds.get(id);
      return feed?.drawn ? feed.texture : undefined;
    },
    /** For measuring. */
    stats: () => ({ feeds: feeds.size, pictures, spentMs }),
    dispose() {
      for (const feed of [...feeds.values()]) drop(feed);
    },
  };
}
export type CameraFeeds = ReturnType<typeof createCameraFeeds>;
