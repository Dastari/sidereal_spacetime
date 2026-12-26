/**
 * The screens of a place (#1761), a station or a ship: glass on a wall or a desk,
 * camera pictures under a page. Work is only done for a screen that the player
 * can see now; what is on it follows from the rows of its pictures.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CameraLook } from "@sidereal/content/camera-looks";
import {
  comingCamera,
  SCREEN_CYCLE_MS,
  slotCamera,
  type StationScreen,
} from "@sidereal/content/station-screens";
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
  feedPixels,
  type FeedPose,
  type FeedWorld,
  type WantedFeed,
} from "./feeds";
import {
  createFeedGlass,
  createPageGlass,
  FEED_LOOKS,
  glassPart,
} from "./glass";
import { createScreenLight, keepScreensStill } from "./screen-material";

export interface ScreensFrame {
  /** Undefined: the player is not there. */
  deck: number | undefined;
  camera: Camera;
  /** Only for screens the player may look at from where they stand. */
  feeds?: readonly ScreenFeedRow[];
  /** The server's clock: cameras turn by it. */
  nowMs: number;
  dt: number;
  /** The screen that the player uses. */
  inUse?: string;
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
  /** How the pictures of this camera look. */
  look(camera: string): CameraLook;
  /** The name of the place that a camera shows. */
  named(camera: string): string;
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
/** From this height on, pixels of the player's screen, a picture gets more pixels of
 * its own, and keeps them until it is clearly smaller again. */
const CLOSE_PX = { from: 320, until: 250 } as const;
/** So long before a cut the next camera takes its first picture. */
const AHEAD_MS = 1500;
/** From the glass of a screen back to its wall, where it does not say so. */
const WALL_M = 0.17;

/** Lines of the tube: two rows of the picture each. */
const rowsOf = (screen: StationScreen, slot: number) =>
  feedPixels(screen.slots[slot]!.main ? "main" : "small", shapeOf(screen, slot))
    .height / 2;
/** Width over height of the glass that shows one camera. */
const shapeOf = ({ slots, widthM, heightM }: StationScreen, slot: number) =>
  (slots[slot]!.w * widthM) / (slots[slot]!.h * heightM);

interface Shown {
  screen: StationScreen;
  world: WorldScreen;
  root: TransformNode;
  drawing: ScreenDrawing;
  slots: {
    glass: ReturnType<typeof createFeedGlass>;
    camera: string;
    state: ScreenFeedState;
    close: boolean;
  }[];
  /** Its frames and words. Undefined: a page of the interface has them. */
  page: ReturnType<typeof createPageGlass> | undefined;
  light: ReturnType<typeof createScreenLight> | undefined;
  /** Dark until the page is on it: before that the scene would not be ready. */
  texture: CanvasTexture | undefined;
  painted: boolean;
  names: CameraPageFeed[];
  /** A metre of the glass on the player's screen, pixels. */
  pxPerM: number;
}

export function attachScreens(
  scene: Scene,
  parent: TransformNode,
  place: ScreenPlace,
  options: {
    /** Shows the people that cameras see while `draw` runs. */
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
  } = {},
) {
  const list = place.screens,
    shown = new Map<string, Shown>();
  let latest: ScreensFrame | undefined;
  const feeds = createCameraFeeds(scene, parent, {
    pose: (id) => latest && place.pose(id, latest.nowMs),
    withRoom: (room, draw) =>
      place.withRoom(room, (meshes) =>
        options.withPeople
          ? options.withPeople((people) => draw([...meshes, ...people]))
          : draw(meshes),
      ),
  });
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
      texture = screen.page
        ? undefined
        : new CanvasTexture(
            `world-screen:${screen.id}`,
            screenPixels(screen),
            scene,
            true,
          );
    if (texture) {
      texture.hasAlpha = true;
      texture.anisotropicFilteringLevel = 4;
    }
    const own: Shown = {
      ...{ screen, world, root, texture, painted: false, names: [], pxPerM: 0 },
      drawing: createCameraPage(
        () => own.names,
        () => own.pxPerM,
      ),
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
          glass: createFeedGlass(scene, mesh, screen, slot),
          camera: "",
          state: "connecting",
          close: false,
        };
      }),
      page:
        texture &&
        createPageGlass(
          scene,
          glassPart(
            scene,
            `world-screen:${screen.id}:page`,
            screen,
            { x: 0, y: 0, w: 1, h: 1 },
            0.004,
          ),
        ),
      // A desk has its own; a wall gets light from the glass.
      light: screen.hung
        ? createScreenLight(scene, `world-screen:${screen.id}:light`, {
            ...{ widthM: screen.widthM, heightM: screen.heightM },
            ...{ wallM: screen.wallM ?? WALL_M, floorM: screen.at[2] },
          })
        : undefined,
    };
    if (own.page) own.page.mesh.parent = root;
    if (own.light) own.light.mesh.parent = root;
    // Until it has a camera.
    for (const [i, { glass }] of own.slots.entries())
      glass.look(FEED_LOOKS.colour, rowsOf(screen, i));
    return own;
  }
  function remove(own: Shown) {
    for (const { glass } of own.slots) glass.dispose();
    own.page?.dispose();
    own.light?.dispose();
    own.texture?.dispose();
    own.root.dispose();
    shown.delete(own.screen.id);
  }
  const pxPerM = ({ root }: Shown, camera: Camera) => {
    const away = root
      .getAbsolutePosition()
      .subtract(camera.globalPosition)
      .length();
    return (
      scene.getEngine().getRenderHeight() /
      (2 * away * Math.tan(camera.fov / 2))
    );
  };
  return {
    list,
    /** Just before the scene is drawn. True when something on a glass changed. */
    frame(f: ScreensFrame): boolean {
      latest = f;
      keepScreensStill(scene, !!(f.reducedMotion || f.reducedFlash));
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
            if (camera)
              slot.glass.look(
                FEED_LOOKS[place.look(camera)],
                rowsOf(screen, i),
              );
          }
          const part = screen.slots[i]!;
          for (const id of [
            camera,
            // By itself it goes on to the next one: that room is built by then.
            camera === slotCamera(part, f.nowMs) &&
              comingCamera(part, f.nowMs, SCREEN_CYCLE_MS),
          ]) {
            const room = id && place.pose(id, f.nowMs)?.room;
            if (room && row?.state === "live") rooms.add(room);
          }
          slot.state = !row
            ? "no-access"
            : row.state === "live" && !feeds.picture(camera, shapeOf(screen, i))
              ? "connecting"
              : row.state;
        }
        if (
          hidden ||
          !f.camera.isInFrustum(own.page?.mesh ?? own.slots[0]!.glass.mesh)
        )
          continue;
        own.pxPerM = pxPerM(own, f.camera);
        const large = own.pxPerM * screen.heightM >= LEAST_PX;
        own.names = own.slots.map(({ camera, state }, i) => {
          const { x, y, w, h, main } = screen.slots[i]!;
          return {
            ...{ feed: camera, x, y, w, h, main: !!main, state },
            name: place.named(camera),
          };
        });
        const { texture } = own,
          part =
            texture &&
            own.drawing.paint(
              texture.getContext() as unknown as CanvasRenderingContext2D,
              texture.getSize(),
              own.world,
              f.nowMs,
            );
        if (part) {
          texture.send(part);
          if (!own.painted) own.page?.picture(texture);
          own.painted = changed = true;
        }
        for (const [i, slot] of own.slots.entries()) {
          const px = own.pxPerM * screen.heightM * screen.slots[i]!.h,
            shape = shapeOf(screen, i);
          slot.close =
            !!screen.slots[i]!.main &&
            (f.inUse === screen.id ||
              px > (slot.close ? CLOSE_PX.until : CLOSE_PX.from));
          if (slot.state === "connecting" || (slot.state === "live" && large))
            wanted.push({
              ...{ id: slot.camera, shape },
              main: !!screen.slots[i]!.main,
              close: slot.close,
            });
          const next =
            slot.state === "live" &&
            large &&
            slot.camera === slotCamera(screen.slots[i]!, f.nowMs) &&
            comingCamera(screen.slots[i]!, f.nowMs, AHEAD_MS);
          if (next)
            wanted.push({
              ...{ id: next, shape, main: !!screen.slots[i]!.main },
              close: slot.close,
            });
          slot.glass.sharp(f.inUse === screen.id);
          slot.glass.update(feeds.picture(slot.camera, shape), slot.state, {
            dt: f.dt,
            brightness: own.world.brightness,
          });
        }
      }
      place.keep?.(rooms);
      return feeds.frame(wanted, performance.now()) || changed;
    },
    stats: feeds.stats,
    dispose() {
      for (const own of [...shown.values()]) remove(own);
      feeds.dispose();
    },
  };
}
export type PlaceScreens = ReturnType<typeof attachScreens>;
