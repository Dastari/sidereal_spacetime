/** The two kinds of glass on a screen in the world, both of the shared screen material:
 * a camera picture with the look of a cheap monitor, and a page over the pictures. */
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { CameraLook } from "@sidereal/content/camera-looks";
import type { ScreenFeedState } from "@sidereal/content/world-screens";
import {
  createScreenMaterial,
  type GlassPart,
  type ScreenMode,
  type ScreenTone,
} from "./screen-material";
import type { ScreenHurt } from "./screen-hurt";

export { glassPart } from "./screen-material";

/** How a camera picture looks: one shader, other numbers. */
export const FEED_LOOKS = {
  /** Its own colours under a light green cast, as of a camera for security. */
  colour: {
    colour: 0.82,
    dark: [0.005, 0.05, 0.075],
    light: [0.86, 1, 0.93],
    lines: 0.75,
    contrast: 1.2,
  },
  /** One colour of light, as on an old set. */
  phosphor: {
    colour: 0.12,
    dark: [0.0, 0.05, 0.03],
    light: [0.55, 1, 0.6],
    lines: 1,
    contrast: 1.3,
  },
  /** Blue shadows and warm lights: people and lamps stand out. */
  dusk: {
    colour: 0.62,
    dark: [0.02, 0.05, 0.22],
    light: [1, 0.86, 0.62],
    lines: 0.8,
    contrast: 1.26,
  },
} as const satisfies Record<CameraLook, ScreenTone>;

interface Size {
  widthM: number;
  heightM: number;
}
/** How long the break-up after a switch lasts, seconds. */
export const SWITCH_S = 0.4;
/** The part of a glass that shows one camera. */
export function createFeedGlass(
  scene: Scene,
  mesh: Mesh,
  size: Size,
  part: GlassPart,
) {
  const glass = createScreenMaterial(scene, mesh.name, {
    widthM: size.widthM,
    heightM: size.heightM,
    part,
  });
  mesh.material = glass.material;
  let broke = 0;
  glass.show("no-signal");
  return {
    mesh,
    look(look: ScreenTone, rows: number) {
      glass.tone(look);
      glass.rows(rows);
    },
    sharp: glass.sharp,
    /** Another camera is on it now. */
    switched() {
      broke = 1;
    },
    update(
      picture: BaseTexture | undefined,
      signal: ScreenFeedState,
      frame: { dt: number; brightness: number },
      broken?: boolean,
      /** While it goes out, the last picture is torn as well. */
      where?: ScreenHurt,
    ) {
      const live = signal === "live" && !!picture;
      glass.picture(live ? picture : undefined);
      glass.show(broken ? "broken" : live ? "on" : "no-signal", where);
      broke = broken ? 0 : Math.max(0, broke - frame.dt / SWITCH_S);
      glass.tear(broke);
      glass.brightness(frame.brightness);
    },
    dispose() {
      mesh.dispose();
      glass.dispose(true);
    },
  };
}
/** The glass of a screen that shows a page of the interface, or any other picture.
 * The size comes from the mesh. Without a picture it is dark until it gets one: never
 * give it a canvas that was not sent yet, because the scene is not ready before that,
 * and the loading screen waits for it. */
export function createScreenGlass(
  scene: Scene,
  mesh: Mesh,
  picture: BaseTexture | undefined,
  options: {
    state?: ScreenMode;
    tone?: ScreenTone;
    /** Clear parts stay clear: camera pictures lie below. */
    seeThrough?: boolean;
  } = {},
) {
  const { extendSize } = mesh.getBoundingInfo().boundingBox,
    glass = createScreenMaterial(scene, mesh.name, {
      widthM: extendSize.x * 2,
      heightM: extendSize.y * 2,
      ...{ picture, page: true },
      ...{ seeThrough: options.seeThrough, tone: options.tone },
    });
  mesh.material = glass.material;
  glass.show(options.state ?? "on");
  return {
    mesh,
    picture: glass.picture,
    fade: glass.fade,
    brightness: glass.brightness,
    state: glass.show,
    /** For the glass in use: no cells of the panel over small letters. */
    sharp: glass.sharp,
    dispose() {
      mesh.dispose();
      glass.dispose(true);
    },
  };
}
/** A page over the camera pictures of the same screen. */
export function createPageGlass(scene: Scene, mesh: Mesh, page?: BaseTexture) {
  // After the black around the rooms, before lamps and dust.
  mesh.alphaIndex = 1;
  return createScreenGlass(scene, mesh, page, { seeThrough: true });
}
