/**
 * The screens of a hosted station (#1761): glass on the wall, camera pictures
 * under a page. Work is only done for a screen that the player can see now; what
 * is on it follows from what the server says about it.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationScreens,
  type StationScreen,
} from "@sidereal/content/station-screens";
import {
  screenPixels,
  type ScreenFeedRow,
  type ScreenFeedState,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import {
  CAMERA_LENS_M,
  cameraEyes,
  cameraWatcher,
  type CameraWatch,
} from "@sidereal/sim/station-cameras";
import { CanvasTexture } from "../canvas-texture";
import type { StationView } from "../station/station-view";
import { createCameraPage, type CameraPageFeed } from "./camera-page";
import type { ScreenDrawing } from "./drawing";
import { createCameraFeeds, type WantedFeed } from "./feeds";
import {
  createFeedGlass,
  createPageGlass,
  darkTexture,
  FEED_LOOKS,
  glassPart,
  type FeedLook,
} from "./glass";

export interface StationScreensState {
  /** Only for screens the player may look at from where they stand. */
  feeds: readonly ScreenFeedRow[];
}
export interface ScreensFrame {
  /** Undefined: the player is not on this station. */
  deck: number | undefined;
  camera: Camera;
  state?: StationScreensState;
  /** The server's clock: cameras turn by it. */
  nowMs: number;
  dt: number;
  /** Cameras that left their swing to look after somebody. */
  follows?: ReadonlyMap<
    string,
    CameraWatch & { at?: { x: number; y: number } }
  >;
  reducedMotion?: boolean;
  reducedFlash?: boolean;
}
/** Nobody sees a picture on a glass this small, pixels of the player's screen. */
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

export function attachStationScreens(
  scene: Scene,
  parent: TransformNode,
  view: StationView,
  options: {
    /** Shows the people that cameras see while `draw` runs. */
    withPeople?: (draw: (meshes: readonly AbstractMesh[]) => void) => void;
    look?: FeedLook;
    /** Another list, for review pages. */
    screens?: readonly StationScreen[];
  } = {},
) {
  const { station } = view,
    { plan } = station,
    eyes = cameraEyes(station),
    list = options.screens ?? stationScreens(plan.id),
    shown = new Map<string, Shown>();
  let latest: ScreensFrame | undefined,
    look = options.look ?? FEED_LOOKS.colour,
    timeS = 0;
  const none = list.length ? darkTexture(scene) : undefined;
  const feeds = createCameraFeeds(scene, parent, {
    pose(id) {
      const eye = eyes.get(id);
      if (!eye || !latest) return undefined;
      const follow = latest.follows?.get(id);
      return {
        room: eye.room,
        x: eye.x,
        y: eye.y,
        z: station.decks.get(eye.deck)!.elevationM + CAMERA_LENS_M,
        yaw: cameraWatcher(eye, latest.nowMs, follow, follow?.at).yaw,
      };
    },
    withRoom: (room, draw) =>
      view.withRoom(room, (meshes) =>
        options.withPeople
          ? options.withPeople((people) => draw([...meshes, ...people]))
          : draw(meshes),
      ),
  });
  const time = (nowMs: number) => new Date(nowMs).toISOString().slice(11, 19);
  /** Which of its cameras a room has more than one of. */
  const named = (camera: string) => {
    const eye = eyes.get(camera),
      room = plan.rooms.find(({ id }) => id === eye?.room);
    return {
      name: room?.name ?? "",
      code: room ? `${room.code} / ${camera.match(/\d+$/)?.[0] ?? 1}` : "",
    };
  };
  function create(screen: StationScreen): Shown {
    const root = new TransformNode(`world-screen:${screen.id}`, scene);
    root.parent = parent;
    const [x, y, z] = screen.at;
    root.position.set(x, station.decks.get(screen.deck)!.elevationM + z, -y);
    root.rotation.set(
      (-screen.leanDeg * Math.PI) / 180,
      Math.PI - (screen.facingDeg * Math.PI) / 180,
      0,
    );
    const world: WorldScreen = {
        ...screen,
        owner: { kind: "station", id: view.input.id },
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
  // Glass on a wall goes with the wall.
  const low = new Set<string>(),
    wallOf = (room: string, x: number, y: number) =>
      `${room}:${Math.round(x)}:${Math.round(y)}`,
    stopCut = view.rooms.onCut((room, [x, y], isLow) => {
      if (isLow) low.add(wallOf(room, x, y));
      else low.delete(wallOf(room, x, y));
    });
  /** The normal of a wall looks out of the room or into it: both are asked. */
  const wallIsLow = ({ room, facingDeg, hung }: StationScreen) => {
    const a = (facingDeg * Math.PI) / 180,
      x = Math.sin(a),
      y = Math.cos(a);
    return (
      hung && (low.has(wallOf(room, x, y)) || low.has(wallOf(room, -x, -y)))
    );
  };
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
        const near =
          f.deck === screen.deck && view.rooms.visible.has(screen.room);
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
        const hidden = wallIsLow(screen);
        if (own.root.isEnabled(false) === hidden) {
          own.root.setEnabled(!hidden);
          changed = true;
        }
        // The rooms are built as soon as the screen can come into the picture.
        for (const [i, slot] of own.slots.entries()) {
          const row = f.state?.feeds.find(
              (r) => r.screenId === screen.id && r.slot === i,
            ),
            camera = row?.cameraId ?? "";
          if (slot.camera !== camera) {
            if (slot.camera) slot.glass.switched();
            slot.camera = camera;
          }
          const room = eyes.get(camera)?.room;
          if (room && row?.state === "live") rooms.add(room);
          slot.state = !row
            ? "no-access"
            : row.state === "live" && !feeds.picture(camera)
              ? "connecting"
              : row.state;
        }
        const seen =
          !hidden &&
          heightPx(own, f.camera) >= LEAST_PX &&
          f.camera.isInFrustum(own.page.mesh);
        if (!seen) continue;
        own.names = own.slots.map(({ camera, state }, i) => {
          const { x, y, w, h, main } = screen.slots[i]!;
          return {
            ...{ feed: camera, x, y, w, h, main: !!main, state },
            ...named(camera),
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
          if (slot.state === "live" || slot.state === "connecting")
            wanted.push({ id: slot.camera, main: !!screen.slots[i]!.main });
          slot.glass.update(feeds.picture(slot.camera), slot.state, {
            dt: f.dt,
            timeS,
            brightness: own.world.brightness,
            still: !!(f.reducedMotion || f.reducedFlash),
          });
        }
      }
      view.keepForScreens(rooms);
      return feeds.frame(wanted, performance.now()) || changed;
    },
    /** A live picture is on a glass in view. */
    get live() {
      return shown.size > 0;
    },
    setLook(next: FeedLook) {
      look = next;
      for (const own of shown.values())
        for (const [i, { glass }] of own.slots.entries())
          glass.look(look, own.screen.slots[i]!.main ? 144 : 72);
    },
    stats: feeds.stats,
    dispose() {
      stopCut();
      for (const own of [...shown.values()]) remove(own);
      feeds.dispose();
      none?.dispose();
    },
  };
}
export type StationScreens = ReturnType<typeof attachStationScreens>;
