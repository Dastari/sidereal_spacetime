/**
 * The screens of a place (#1761), a station or a ship: glass on a wall or a desk,
 * camera pictures under a page. Work is only done for a screen that the player
 * can see now; what is on it follows from the rows of its pictures.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationScreen } from "@sidereal/content/station-screens";
import {
  screenPixels,
  type ScreenFeedRow,
  type ScreenFeedState,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import { CanvasTexture } from "../canvas-texture";
import { createCameraPage, type CameraPageFeed } from "./camera-page";
import type { ScreenDrawing } from "./drawing";
import {
  createCameraFeeds,
  type FeedPose,
  type FeedWorld,
  type WantedFeed,
} from "./feeds";
import {
  createFeedGlass,
  createPageGlass,
  darkTexture,
  FEED_LOOKS,
  glassPart,
  type FeedLook,
} from "./glass";

export interface ScreensFrame {
  /** Undefined: the player is not there. */
  deck: number | undefined;
  camera: Camera;
  /** Only for screens the player may look at from where they stand. */
  feeds?: readonly ScreenFeedRow[];
  /** The server's clock: cameras turn by it. */
  nowMs: number;
  dt: number;
  reducedMotion?: boolean;
  reducedFlash?: boolean;
}
/** What the screens need to know of the place they are in. */
export interface ScreenPlace extends Pick<FeedWorld, "withRoom"> {
  owner: WorldScreen["owner"];
  screens: readonly StationScreen[];
  /** The floor of a deck in the frame of the place, metres. */
  floorM(deck: number): number;
  /** Where a camera is and looks now. */
  pose(camera: string, nowMs: number): FeedPose | undefined;
  /** What a camera is called, and a short word under that. */
  named(camera: string): { name: string; code: string };
  /** The room of this screen is in the picture. */
  shows(screen: StationScreen): boolean;
  /** The wall it hangs on is cut low. */
  isLow(screen: StationScreen): boolean;
  /** Rooms that a camera needs soon. */
  keep?(rooms: ReadonlySet<string>): void;
}
/** On a glass this small nobody sees a picture move, pixels of the player's screen:
 * it gets one and keeps it. */
const LEAST_PX = 22;

interface Shown {
  screen: StationScreen;
  world: WorldScreen;
  root: TransformNode;
  drawing: ScreenDrawing;
  slots: {
    glass: ReturnType<typeof createFeedGlass>;
    camera: string;
    state: ScreenFeedState;
  }[];
  page: ReturnType<typeof createPageGlass>;
  texture: CanvasTexture;
  low: boolean;
  names: CameraPageFeed[];
}

export function attachScreens(
  scene: Scene,
  parent: TransformNode,
  place: ScreenPlace,
  options: {
    /** Shows the people that cameras see while `draw` runs. */
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
    look?: FeedLook;
  } = {},
) {
  const list = place.screens,
    shown = new Map<string, Shown>();
  let latest: ScreensFrame | undefined,
    look = options.look ?? FEED_LOOKS.colour,
    timeS = 0;
  const none = list.length ? darkTexture(scene) : undefined;
  const feeds = createCameraFeeds(scene, parent, {
    pose: (id) => latest && place.pose(id, latest.nowMs),
    withRoom: (room, draw) =>
      place.withRoom(room, (meshes) =>
        options.withPeople
          ? options.withPeople((people) => draw([...meshes, ...people]))
          : draw(meshes),
      ),
  });
  const time = (nowMs: number) => new Date(nowMs).toISOString().slice(11, 19);
  function create(screen: StationScreen): Shown {
    const root = new TransformNode(`world-screen:${screen.id}`, scene);
    root.parent = parent;
    const [x, y, z] = screen.at;
    root.position.set(x, place.floorM(screen.deck) + z, -y);
    root.rotation.set(
      (-screen.leanDeg * Math.PI) / 180,
      Math.PI - (screen.facingDeg * Math.PI) / 180,
      0,
    );
    const world: WorldScreen = {
        ...screen,
        owner: place.owner,
        shows: {
          kind: "page-with-feeds",
          page: "cameras",
          feeds: screen.slots.map(({ camera }) => camera),
        },
        brightness: 1,
        viewer: "nobody",
      },
      pixels = screenPixels(screen),
      texture = new CanvasTexture(
        `world-screen:${screen.id}`,
        pixels,
        scene,
        true,
      );
    texture.hasAlpha = true;
    texture.anisotropicFilteringLevel = 4;
    const own: Shown = {
      ...{ screen, world, root, texture, low: false, names: [] },
      drawing: createCameraPage(() => own.names, time),
      slots: screen.slots.map((slot, i) => {
        const mesh = glassPart(
          scene,
          `world-screen:${screen.id}:${i}`,
          screen,
          slot,
          0,
        );
        mesh.parent = root;
        return {
          glass: createFeedGlass(scene, mesh, none!),
          camera: "",
          state: "connecting",
        };
      }),
      page: createPageGlass(
        scene,
        glassPart(
          scene,
          `world-screen:${screen.id}:page`,
          screen,
          { x: 0, y: 0, w: 1, h: 1 },
          0.004,
        ),
        texture,
      ),
    };
    own.page.mesh.parent = root;
    for (const [i, { glass }] of own.slots.entries())
      glass.look(look, screen.slots[i]!.main ? 144 : 72);
    return own;
  }
  function remove(own: Shown) {
    for (const { glass } of own.slots) glass.dispose();
    own.page.dispose();
    own.texture.dispose();
    own.root.dispose();
    shown.delete(own.screen.id);
  }
  const heightPx = ({ root, screen }: Shown, camera: Camera) => {
    const away = root
      .getAbsolutePosition()
      .subtract(camera.globalPosition)
      .length();
    return (
      (screen.heightM * scene.getEngine().getRenderHeight()) /
      (2 * away * Math.tan(camera.fov / 2))
    );
  };
  return {
    list,
    /** Just before the scene is drawn. True when something on a glass changed. */
    frame(f: ScreensFrame): boolean {
      latest = f;
      timeS += f.dt;
      let changed = false;
      const wanted: WantedFeed[] = [],
        rooms = new Set<string>();
      for (const screen of list) {
        const near = f.deck === screen.deck && place.shows(screen);
        let own = shown.get(screen.id);
        if (!near) {
          if (own) {
            remove(own);
            changed = true;
          }
          continue;
        }
        if (!own) {
          shown.set(screen.id, (own = create(screen)));
          changed = true;
        }
        const hidden = place.isLow(screen);
        if (own.root.isEnabled(false) === hidden) {
          own.root.setEnabled(!hidden);
          changed = true;
        }
        // The rooms are built as soon as the screen can come into the picture.
        for (const [i, slot] of own.slots.entries()) {
          const row = f.feeds?.find(
              (r) => r.screenId === screen.id && r.slot === i,
            ),
            camera = row?.cameraId ?? "";
          if (slot.camera !== camera) {
            if (slot.camera) slot.glass.switched();
            slot.camera = camera;
          }
          const room = place.pose(camera, f.nowMs)?.room;
          if (room && row?.state === "live") rooms.add(room);
          slot.state = !row
            ? "no-access"
            : row.state === "live" && !feeds.picture(camera)
              ? "connecting"
              : row.state;
        }
        if (hidden || !f.camera.isInFrustum(own.page.mesh)) continue;
        const large = heightPx(own, f.camera) >= LEAST_PX;
        own.names = own.slots.map(({ camera, state }, i) => {
          const { x, y, w, h, main } = screen.slots[i]!;
          return {
            ...{ feed: camera, x, y, w, h, main: !!main, state },
            ...place.named(camera),
          };
        });
        const part = own.drawing.paint(
          own.texture.getContext() as unknown as CanvasRenderingContext2D,
          own.texture.getSize(),
          own.world,
          f.nowMs,
        );
        if (part) {
          own.texture.send(part);
          changed = true;
        }
        for (const [i, slot] of own.slots.entries()) {
          if (slot.state === "connecting" || (slot.state === "live" && large))
            wanted.push({ id: slot.camera, main: !!screen.slots[i]!.main });
          slot.glass.update(feeds.picture(slot.camera), slot.state, {
            dt: f.dt,
            timeS,
            brightness: own.world.brightness,
            still: !!(f.reducedMotion || f.reducedFlash),
          });
        }
      }
      place.keep?.(rooms);
      return feeds.frame(wanted, performance.now()) || changed;
    },
    setLook(next: FeedLook) {
      look = next;
      for (const own of shown.values())
        for (const [i, { glass }] of own.slots.entries())
          glass.look(look, own.screen.slots[i]!.main ? 144 : 72);
    },
    stats: feeds.stats,
    dispose() {
      for (const own of [...shown.values()]) remove(own);
      feeds.dispose();
      none?.dispose();
    },
  };
}
export type PlaceScreens = ReturnType<typeof attachScreens>;
