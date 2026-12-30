import { qualityOf } from "../quality-presets";
/**
 * Pictures of security cameras (#1761): one small second look at the scene for
 * each camera that somebody can see on a screen now. At most one is drawn in a
 * frame, whoever waits longest for its turn; the others keep their last picture.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { disablePrePassOnTarget } from "../prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { withoutSeePlayer } from "../see-player";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { registerSceneWatcher } from "../scene-watchers";
import { syncTargetProjection } from "../target-projection";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";

/** The lens looks down this far, and sees so much up and down, radians: the tops
 * of the far walls stay out of the picture, as rooms have no ceiling. */
export const FEED_LENS = { down: 0.44, fov: 0.74 } as const;
/** Pixels of a picture on a glass of 16 to 9. A screen is small on the player's own,
 * so these are too. */
export const FEED_PX = {
  /** Of the glass that the player uses: it fills their view. */
  close: { width: 768, height: 432 },
  main: { width: 384, height: 216 },
  small: { width: 192, height: 108 },
} as const;
const USUAL = FEED_PX.main.width / FEED_PX.main.height;
/** The same number of pixels for a glass of any shape, width over height: a picture
 * is taken in the shape of its glass and never pulled. */
export function feedPixels(size: keyof typeof FEED_PX, shape: number) {
  const { width, height } = FEED_PX[size],
    even = (v: number) => Math.max(2, Math.round(v / 2) * 2),
    high = even(Math.sqrt((width * height) / shape));
  return { width: even(high * shape), height: high };
}
/** The lens for such a picture: on an upright glass it sees more up and down, or
 * nothing but a strip of the room would be left. */
const lensFor = (fov: number, shape: number) =>
  fov * Math.max(0.6, Math.min(1.6, Math.sqrt(USUAL / shape)));
/** Between two pictures of any camera: 14 a second in all. */
export const FEED_GAP_MS = 70;
/** Between two pictures of the camera on the large part, and on the small ones. */
export const FEED_EVERY_MS = { main: 250, small: 500 } as const;

/** The first pass into a new picture changes what the shaders of the room need, and
 * whatever has to wait for them is left out: nobody gets to see that one. The next
 * pass waits until all of them are there again. */
const FIRST_PASSES = 1;
/** A picture that stands still is taken this often before it stays: what comes a
 * moment later, a lamp or a shader, would be missing on it for good. */
export const STILL_PASSES = FIRST_PASSES + 3;

/** One camera that is on a glass in view. */
export interface WantedFeed {
  id: string;
  /** Width over height of the glass. */
  shape: number;
  main: boolean;
  /** The player stands before this glass and uses it. */
  close?: boolean;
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

/** Closest and widest it goes when somebody is there, and how far to the side. */
const ZOOM = { closest: 0.34, widest: 0.9, side: 0.75 } as const;
/** Somebody in the picture: their feet, in the frame of the pose. */
export interface FeedPerson {
  x: number;
  y: number;
  z: number;
}
interface Aim {
  yaw: number;
  down: number;
  fov: number;
}
const turned = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Where the lens points: at the people there, as close as all of them fit, so that
 * they can be made out on a small screen. Nobody there: at the middle of the room. */
export function feedAim(
  pose: Pick<FeedPose, "x" | "y" | "z" | "yaw" | "down" | "people">,
  shape = USUAL,
): Aim {
  const down = pose.down ?? FEED_LENS.down,
    people = pose.people ?? [];
  if (!people.length)
    return { yaw: pose.yaw, down, fov: lensFor(FEED_LENS.fov, shape) };
  let [left, right, high, low] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, y, z } of people) {
    const away = Math.max(1.5, Math.hypot(x - pose.x, y - pose.y)),
      off = turned(Math.atan2(x - pose.x, y - pose.y) - pose.yaw),
      half = 0.9 / away;
    left = Math.min(left, off - half);
    right = Math.max(right, off + half);
    // From over the head to under the feet.
    high = Math.min(high, Math.atan2(pose.z - z - 2.1, away));
    low = Math.max(low, Math.atan2(pose.z - z + 0.3, away));
  }
  const fov = Math.max(low - high, (right - left) / shape) * 1.15;
  return {
    yaw:
      pose.yaw + Math.max(-ZOOM.side, Math.min(ZOOM.side, (left + right) / 2)),
    down: Math.max(0.25, (high + low) / 2),
    fov: Math.max(ZOOM.closest, Math.min(lensFor(ZOOM.widest, shape), fov)),
  };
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
  /** How far it sees, metres. Left out: across any hall. */
  farM?: number;
  /** Who is in the picture. */
  people?: readonly FeedPerson[];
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
  camera: string;
  shape: number;
  texture: RenderTargetTexture;
  eye: FreeCamera;
  size: keyof typeof FEED_PX;
  /** The picture of another size, until there is a new one. */
  before?: RenderTargetTexture;
  /** So many times it was drawn. */
  passes: number;
  /** A picture is on it. */
  drawn: boolean;
  /** Where the lens points: it follows slowly. */
  aim?: Aim;
  /** Cached frustum planes for scene-watchers queries. */
  planesFrame?: number;
  planes?: Plane[];
}

const keyOf = (camera: string, shape: number) =>
  `${camera}|${shape.toFixed(2)}`;

export function createCameraFeeds(
  scene: Scene,
  parent: TransformNode,
  world: FeedWorld,
) {
  /** By camera and shape: on two glasses of different shapes one camera has two pictures. */
  const feeds = new Map<string, Feed>();
  let lastAt = -Infinity,
    pictures = 0,
    spentMs = 0;
  const along = new Vector3();
  const feedVp = new Matrix();
  const stopWatcher = registerSceneWatcher(scene, {
    active: () => parent.isEnabled() && feeds.size > 0,
    watchesAllShadows: true,
    watchesPoint(worldPos, radiusM) {
      if (!parent.isEnabled() || feeds.size === 0) return false;
      const frame = scene.getFrameId();
      const halfZ = scene.getEngine().isNDCHalfZRange;
      const margin = radiusM + 2;
      for (const feed of feeds.values()) {
        if (!feed.drawn) return true;
        let planes = feed.planes;
        if (!planes) {
          planes = [
            new Plane(0, 0, 0, 0),
            new Plane(0, 0, 0, 0),
            new Plane(0, 0, 0, 0),
            new Plane(0, 0, 0, 0),
            new Plane(0, 0, 0, 0),
            new Plane(0, 0, 0, 0),
          ];
          feed.planes = planes;
        }
        if (feed.planesFrame !== frame) {
          feed.planesFrame = frame;
          feed.eye
            .getViewMatrix(false)
            .multiplyToRef(feed.eye.getProjectionMatrix(), feedVp);
          Frustum.GetPlanesToRef(feedVp, planes, halfZ);
        }
        let inside = true;
        for (let i = 0; i < 6; i++) {
          const p = planes[i]!;
          if (
            p.normal.x * worldPos.x +
              p.normal.y * worldPos.y +
              p.normal.z * worldPos.z +
              p.d <=
            -margin
          ) {
            inside = false;
            break;
          }
        }
        if (inside) return true;
      }
      return false;
    },
  });
  function create({ id: camera, shape }: WantedFeed, size: Feed["size"]): Feed {
    const id = keyOf(camera, shape),
      texture = disablePrePassOnTarget(
        new RenderTargetTexture(
          `camera-feed:${id}`,
          feedPixels(size, shape),
          scene,
          {
            generateMipMaps: false,
            // Match the main camera pass's depth-stencil attachment on WebGPU
            // so rooms drawn on screen reuse existing render pipelines.
            generateStencilBuffer: scene.getEngine().isStencilEnable,
          },
        ),
      );
    texture.samples = 4;
    // What lies behind the room is dark, and still told apart from a dead glass.
    texture.clearColor = new Color4(0.035, 0.05, 0.1, 1);
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.renderList = [];
    const eye = new FreeCamera(
      `camera-feed:${id}`,
      Vector3.Zero(),
      scene,
      false,
    );
    eye.parent = parent;
    eye.minZ = 0.2;
    texture.activeCamera = eye;
    syncTargetProjection(eye, texture);
    return {
      ...{ id, camera, shape, texture, eye, size, everyMs: 0 },
      ...{ drawnAt: -Infinity, passes: 0, drawn: false },
    };
  }
  function drop(feed: Feed) {
    feed.texture.dispose();
    feed.before?.dispose();
    feed.eye.dispose();
    feeds.delete(feed.id);
  }
  function draw(feed: Feed, pose: FeedPose) {
    const { eye, texture } = feed,
      goal = feedAim(pose, feed.shape),
      // About a second to turn round and to zoom, at any pace of pictures.
      part = feed.aim ? Math.min(1, feed.everyMs / 700) : 1,
      from = feed.aim ?? goal,
      yaw = from.yaw + turned(goal.yaw - from.yaw) * part,
      down = from.down + (goal.down - from.down) * part,
      flat = Math.cos(down);
    eye.fov = from.fov + (goal.fov - from.fov) * part;
    feed.aim = { yaw, down, fov: eye.fov };
    eye.maxZ = pose.farM ?? 90;
    eye.position.set(pose.x, pose.z, -pose.y);
    along.set(Math.sin(yaw) * flat, -Math.sin(down), -Math.cos(yaw) * flat);
    eye.setTarget(eye.position.add(along));
    let ready = false;
    const there = world.withRoom(pose.room, (meshes) => {
      eye.computeWorldMatrix();
      eye.getViewMatrix();
      syncTargetProjection(eye, texture);
      texture.renderList = meshes.filter((mesh) => {
        // The player's camera leaves these out as well: black shapes that only stop
        // the glow, and what is drawn in a batch.
        if (!(mesh.layerMask & eye.layerMask)) return false;
        // What stood in a room that was never drawn has no place yet.
        mesh.computeWorldMatrix();
        return eye.isInFrustum(mesh);
      });
      // A shader that is missing is asked for now and drawn when it is there.
      ready = texture.isReadyForRendering();
      if (ready) {
        const prewarmer = getWebGPUPipelinePrewarm(scene);
        if (prewarmer?.supported)
          ready = prewarmer.ensureTargetReady(
            texture.renderList,
            texture,
            "scene",
          );
      }
      if (ready) withoutSeePlayer(scene, () => texture.render());
      texture.renderList = [];
    });
    return there && ready;
  }
  return {
    /** Before the scene is drawn. True when a camera got a new picture. */
    frame(
      wanted: readonly WantedFeed[],
      now: number,
      held: ReadonlySet<RenderTargetTexture> = new Set(),
    ): boolean {
      const rate = qualityOf(scene).cameras;
      // One camera on two glasses has the larger picture, at the faster pace.
      const sizes = new Map<string, { of: WantedFeed; size: Feed["size"] }>();
      for (const of of wanted) {
        const size = of.close ? "close" : of.main ? "main" : "small",
          id = keyOf(of.id, of.shape),
          other = sizes.get(id);
        if (!other || FEED_PX[other.size].width < FEED_PX[size].width)
          sizes.set(id, { of, size });
      }
      for (const [id, { of, size }] of sizes) {
        let feed = feeds.get(id);
        if (feed?.size !== size) {
          const old = feed;
          feeds.set(id, (feed = create(of, size)));
          if (old) {
            feed.before = old.drawn ? old.texture : old.before;
            feed.aim = old.aim;
            if (!old.drawn) old.texture.dispose();
            else old.before?.dispose();
            old.eye.dispose();
          }
        }
        if (feed.drawn && feed.before && !held.has(feed.before)) {
          feed.before.dispose();
          feed.before = undefined;
        }
        feed.everyMs = Math.max(
          size === "small" ? FEED_EVERY_MS.small : FEED_EVERY_MS.main,
          rate ? 1000 / rate : 0,
        );
      }
      for (const feed of feeds.values())
        if (
          !sizes.has(feed.id) &&
          !held.has(feed.texture) &&
          !(feed.before && held.has(feed.before))
        )
          drop(feed);
      if (now - lastAt < FEED_GAP_MS) return false;
      const next = nextFeed(
        [...feeds.values()].filter(
          ({ id, passes }) => sizes.has(id) && (rate || passes < STILL_PASSES),
        ),
        now,
      );
      if (!next) return false;
      const started = performance.now(),
        pose = world.pose(next.camera);
      // One without a picture waits its turn like the others.
      lastAt = now;
      if (!pose || !draw(next, pose)) {
        next.drawnAt = now - next.everyMs / 2;
        return false;
      }
      next.passes++;
      next.drawn = next.passes > FIRST_PASSES;
      // The real one follows at once.
      next.drawnAt = next.drawn ? now : -Infinity;
      pictures++;
      spentMs += performance.now() - started;
      return next.drawn;
    },
    /** The last picture. Undefined: there is none yet. */
    picture(id: string, shape: number): RenderTargetTexture | undefined {
      const feed = feeds.get(keyOf(id, shape));
      return feed?.drawn ? feed.texture : feed?.before;
    },
    /** For measuring. */
    stats: () => ({ feeds: feeds.size, pictures, spentMs }),
    dispose() {
      stopWatcher();
      for (const feed of [...feeds.values()]) drop(feed);
    },
  };
}
export type CameraFeeds = ReturnType<typeof createCameraFeeds>;
