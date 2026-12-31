/**
 * The screens of a place (#1761), a station or a ship: glass on a wall or a desk,
 * camera pictures under a page. Work is only done for a screen that the player
 * can see now; what is on it follows from the rows of its pictures.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CameraLook } from "@sidereal/content/camera-looks";
import {
  comingCamera,
  slotCamera,
  type StationScreen,
} from "@sidereal/content/station-screens";
import {
  screenPixels,
  type ScreenFeedRow,
  type ScreenFeedState,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import type { Point3 } from "../station/geometry";
import { CanvasTexture } from "../canvas-texture";
import { readingDistance } from "./reading-distance";
import { createCameraPage, type CameraPageFeed } from "./camera-page";
import { screenCopies, type ScreenDrawing } from "./drawing";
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
import { isDying, screenHurt, type ScreenHurt } from "./screen-hurt";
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
  /** Screens whose glass is broken now (`screen:<id>` stage 3). */
  broken?: ReadonlySet<string>;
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
  keep?(rooms: ReadonlyMap<string, readonly Point3[]>): void;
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
    /** Last complete live picture, held through a late cut. */
    displayed: string;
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
  hurt?: ScreenHurt;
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
  const range = readingDistance(parent, place.floorM),
    list = place.screens,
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
          displayed: "",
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
        held = new Set<RenderTargetTexture>(),
        rooms = new Map<string, Point3[]>();
      function keep(id: string) {
        if (!place.keep) return;
        const pose = place.pose(id, f.nowMs);
        if (!pose) return;
        const { room, x, y, z } = pose;
        const eyes = rooms.get(room) ?? [];
        eyes.push([x, z, -y]);
        rooms.set(room, eyes);
      }
      const budget = screenCopies(scene);
      const readable = range(f.camera, LEAST_PX);
      for (const screen of list) {
        const near =
          f.deck === screen.deck &&
          (f.inUse === screen.id || readable(screen, shown.has(screen.id))) &&
          place.shows(screen);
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
        const visible =
          !hidden &&
          f.camera.isInFrustum(own.page?.mesh ?? own.slots[0]!.glass.mesh);
        const broken = isScreenIdBroken(f.broken, screen.id),
          hurt = screenHurt(scene, screen.id),
          dying = isDying(hurt);
        if (own.hurt !== hurt || dying) changed = true;
        own.hurt = hurt;
        if (broken) {
          const light = { dt: f.dt, brightness: own.world.brightness };
          for (const [i, slot] of own.slots.entries()) {
            const last = dying
              ? feeds.picture(slot.displayed, shapeOf(screen, i))
              : undefined;
            if (last) held.add(last);
            else slot.displayed = "";
            slot.state = last ? "live" : "no-signal";
            slot.glass.update(last, slot.state, light, true, hurt);
          }
          own.light?.show("broken", hurt);
          own.page?.state("broken", hurt);
          continue;
        }
        own.light?.show("on");
        own.page?.state("on", hurt);
        own.pxPerM = pxPerM(own, f.camera);
        const large =
          f.inUse === screen.id || own.pxPerM * screen.heightM >= LEAST_PX;
        for (const [i, slot] of own.slots.entries()) {
          const row = f.feeds?.find(
              (r) => r.screenId === screen.id && r.slot === i,
            ),
            camera = row?.cameraId ?? "",
            part = screen.slots[i]!,
            shape = shapeOf(screen, i);
          slot.state = row?.state ?? "no-access";
          const light = { dt: f.dt, brightness: own.world.brightness };
          if (slot.state !== "live" || !visible) {
            slot.displayed = "";
            slot.glass.update(undefined, slot.state, light, false, hurt);
            continue;
          }
          const px = own.pxPerM * screen.heightM * part.h;
          slot.close =
            (!!part.main ||
              (f.inUse === screen.id && own.slots.length === 1)) &&
            (f.inUse === screen.id ||
              px > (slot.close ? CLOSE_PX.until : CLOSE_PX.from));
          const request = (id: string) => {
            keep(id);
            wanted.push({ id, shape, main: !!part.main, close: slot.close });
          };
          const ready = feeds.picture(camera, shape);
          if (large) request(camera);
          // Keep the next room through the server beat just after a cut.
          if (large && part.cycle) {
            const scheduled = slotCamera(part, f.nowMs);
            const next =
              camera === scheduled
                ? comingCamera(part, f.nowMs, AHEAD_MS)
                : camera === slotCamera(part, f.nowMs - 500)
                  ? scheduled
                  : undefined;
            if (next) request(next);
          }
          // Only the finished texture stays while the new room builds. No old
          // room, no old people updates, and no hold on loss of signal or access.
          const picture = ready ?? feeds.picture(slot.displayed, shape);
          if (slot.displayed !== camera && (ready || !picture)) {
            if (slot.displayed) slot.glass.switched();
            slot.displayed = camera;
            slot.glass.look(FEED_LOOKS[place.look(camera)], rowsOf(screen, i));
          }
          if (picture) held.add(picture);
          else slot.state = "connecting";
          slot.glass.sharp(f.inUse === screen.id);
          slot.glass.update(picture, slot.state, light, false, hurt);
        }
        // Feed state and access above are immediate. Only its caption can wait.
        if (
          !visible ||
          !budget.left ||
          !own.page?.mesh.isVisible ||
          !own.page.mesh.isEnabled()
        )
          continue;
        own.names = own.slots.map(({ displayed: camera, state }, i) => {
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
          budget.left--;
          if (!own.painted) own.page?.picture(texture);
          own.painted = changed = true;
        }
      }
      place.keep?.(rooms);
      return feeds.frame(wanted, performance.now(), held) || changed;
    },
    /** The large part of a glass has the picture of this camera on it now. */
    pictured(id: string, camera: string | undefined): boolean {
      const own = shown.get(id);
      return !!own?.slots.some(
        ({ displayed, state }, i) =>
          (own.screen.slots[i]!.main || own.slots.length === 1) &&
          state === "live" &&
          displayed === camera,
      );
    },
    stats: feeds.stats,
    dispose() {
      for (const own of [...shown.values()]) remove(own);
      feeds.dispose();
    },
  };
}
export type PlaceScreens = ReturnType<typeof attachScreens>;
