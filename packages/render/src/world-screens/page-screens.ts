import { qualityOf } from "../quality-presets";
/**
 * Screens in the world that carry a page of the interface (#1775): their glass
 * and stand, the upload of what changed, the camera's way to the one the player
 * uses, and the pixel under the pointer. What is on a page and who may use it is
 * not known here.
 */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  canvasPixels,
  type ScreenUse,
  useView,
} from "@sidereal/content/screen-fit";
import {
  SCREEN_FADE_MS,
  type ScreenTheme,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import type { PageScreenPlace } from "@sidereal/sim/page-screens";
import { CanvasTexture } from "../canvas-texture";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet, shaderSample } from "../shader-keeping";
import { readingDistance } from "./reading-distance";
import { screenCopies, type ScreenDrawing } from "./drawing";
import { createPageGlass, createScreenGlass, glassPart } from "./glass";
import { isDying, screenHurt, type ScreenHurt } from "./screen-hurt";
import {
  createScreenLight,
  glassHit,
  type ScreenMode,
} from "./screen-material";
import {
  type FrameParts,
  frameData,
  hasFrame,
  loadScreenFrames,
  withoutPicture,
} from "./screen-frames";

/** How a page screen stands. */
export type ScreenMount = PageScreenPlace["mount"];
export interface PageScreen extends WorldScreen {
  mount: ScreenMount;
}
/** What the player does with the pages on screens now. */
export interface PageScreensState {
  /** The one that this player uses. */
  used?: string;
  /** One that is near and large enough to be used from where the player stands, and how
   * many pixels of the monitor it is high. */
  live?: { id: string; highPx: number };
  /** Of the view, below the glass in use: nothing of the glass comes there. */
  foot?: number;
  /** Those that somebody else uses. */
  busy?: ReadonlySet<string>;
  /** Screens whose glass is broken now (`screen:<id>` stage 3). */
  broken?: ReadonlySet<string>;
  /** Only displays on the lines the server shows on this deck. */
  machines?: readonly PageScreenPlace[];
}
/** Where a screen stands: enough to know that nobody can read it from here. */
type StandingScreen = Pick<
  PageScreen,
  "id" | "deck" | "at" | "widthM" | "heightM" | "mount"
>;
export interface PageScreensFrame<T extends StandingScreen> {
  /** The screens around the player, and the one the player uses. */
  list: readonly T[];
  /** What is on it now. Asked only for those that are near enough: there are
   * many more on a deck. */
  screen(place: T): PageScreen;
  used?: string;
  camera: ArcRotateCamera;
  nowMs: number;
  /** The room is drawn now, on the deck of the player. */
  inView(place: T): boolean;
}
/** Nobody reads a page this small, pixels of the player's screen. */
const LEAST_PX = 12;
/** A device with a housing of its own stands there long after its page is too small
 * to read: in a small window that is the usual view of a till. */
const HOUSING_PX = 3;
/** From here on its glass has light, so that it does not look switched off. */
const LIT_PX = 6;
const hasHousing = ({ mount }: Pick<PageScreen, "mount">) =>
  mount === "desk" || mount === "wall";
/** Seconds of the way to a screen and back. */
const GLIDE_S = 0.55;
/** In use, everything farther than this before the glass is left out. */
const CLEAR_M = 0.06;
/** The page lies so far before the glass. */
const LIFT_M = 0.006;
/** Allow just the page and a rounding margin past the near plane. Even
 * a centimetre of the desk can put a rail across the keys. A horizontal
 * tablet also needs the small difference in depth between its two edges. */
const BUILT_CLEAR_M = LIFT_M + 0.0002;
const TABLET_TILT = 0.01;
/** The top of a desk ends in this margin as one bright line across the page. Before the
 * camera the page wins there, in steps of the depth picture. */
const WINS = -20_000;
/** From the glass of a panel back to its wall. */
const PANEL_M = 0.19;
const BEZEL_M = 0.025,
  DEPTH_M = 0.05;
/** The dark inside of a broken screen that is painted on its device: over the paint, and round its edges. */
const INSIDE = { rimM: 0.002, frontM: LIFT_M - 0.002, depthM: 0.03 };

/** Pages are painted for so long in one frame, ms; the others follow in the next ones.
 * All maps of a room change in the same moment, and all its screens are new at once. */
const PAINT_MS = 2;

/** The glass with its canvas: a small one for the room, a larger one in use. There is
 * none before somebody can read the page. */
interface Glass {
  use: ScreenUse;
  page: ReturnType<typeof createScreenGlass>;
  texture?: CanvasTexture;
  /** The page is on it. */
  painted: boolean;
  lastPaint?: number;
  heightBand?: number;
  viewer?: WorldScreen["viewer"];
  placeState?: WorldScreen["placeState"];
  alert?: boolean;
  fading?: { previous: CanvasTexture; beganMs: number };
}
interface Shown {
  screen: PageScreen;
  root: TransformNode;
  stand?: Mesh;
  light?: ReturnType<typeof createScreenLight>;
  glass: Glass;
  drawing: ScreenDrawing;
  hurt?: ScreenHurt;
  worldFlag: number;
  worldPos: Vector3;
  worldFront: Vector3;
}
export const pageScreen = (
  place: PageScreenPlace,
  owner: WorldScreen["owner"],
  now: PageScreensState | undefined,
  warning?: WorldScreen["warning"],
  placeState?: WorldScreen["placeState"],
): PageScreen => {
  const broken = isScreenIdBroken(now?.broken, place.id);
  return {
    ...{ ...place, placeState, owner, pixelsWide: 0, brightness: 1 },
    ...(!broken && warning && { alert: true, warning }),
    ...{ shape: "flat", readM: place.reachM },
    shows: broken
      ? { kind: "broken" }
      : place.page === "cameras"
        ? // Those that it shows now are known to the pictures behind the page.
          { kind: "page-with-feeds", page: place.page, feeds: [] }
        : { kind: "page", page: place.page, about: place.about },
    ...(!broken &&
      now?.live?.id === place.id &&
      now.used !== place.id && { highPx: now.live.highPx }),
    viewer: broken
      ? "nobody"
      : now?.used === place.id ||
          (now?.live?.id === place.id && !now.busy?.has(place.id))
        ? "own"
        : now?.busy?.has(place.id)
          ? "busy"
          : "nobody",
  };
};
/** A camera picture shines through the page, and gives the light of the glass. */
const pictureBehind = ({ shows }: PageScreen) =>
  shows.kind === "page-with-feeds";
const ease = (t: number) => t * t * (3 - 2 * t);
const samePlace = (a: PageScreen, b: PageScreen) =>
  a.deck === b.deck &&
  a.at[0] === b.at[0] &&
  a.at[1] === b.at[1] &&
  a.at[2] === b.at[2] &&
  a.facingDeg === b.facingDeg &&
  a.leanDeg === b.leanDeg &&
  a.widthM === b.widthM &&
  a.heightM === b.heightM &&
  a.shape === b.shape &&
  a.theme === b.theme &&
  a.mount === b.mount;

interface Housing {
  shell: string;
  /** Plates that came from somewhere else, on old and mended devices. */
  patches?: readonly string[];
}
const PLAIN_HOUSING: Housing = { shell: "#2c323c" };
/** What a device looks like goes with the look of its pages. */
const HOUSINGS: Partial<Record<ScreenTheme, Housing>> = {
  federation: { shell: "#d8d2c2" },
  medical: { shell: "#e6efee" },
  security: { shell: "#141a28" },
  industrial: { shell: "#c98f14" },
  riftjack: { shell: "#6a2414", patches: ["#c96a1c", "#5b6068", "#2c5a4e"] },
  corsair: { shell: "#7a431c", patches: ["#3c6a78", "#c79a2a"] },
  amber: { shell: "#4a4335" },
};
export function attachPageScreens(
  scene: Scene,
  parent: TransformNode,
  options: {
    /** Height of the floor of a deck. */
    elevationM(deck: number): number;
    drawing(screen: WorldScreen): ScreenDrawing;
  },
) {
  const range = readingDistance(parent, options.elevationM),
    shown = new Map<string, Shown>(),
    housing = new StandardMaterial("page-screen housing", scene);
  // The colour of a housing is in its corners, so that all share one material.
  housing.specularColor = Color3.FromHexString("#1a1e24");
  // Lamps hang over a housing, not before it: without some light of its own its front is nearly
  // black. From near, where it is a large part of the picture, it has more.
  const lightUp = (near: number) =>
    void housing.emissiveColor.setAll(0.2 + 0.3 * near);
  lightUp(0);
  let used: string | undefined,
    /** 0: the player's own view. 1: before the glass. */
    way = 0,
    glideTo: Shown | undefined,
    uploads = 0,
    bytes = 0,
    /** Whose turn it is in the next frame. */
    turn = 0;

  let frames: FrameParts | undefined,
    asked = false,
    renewed = false,
    gone = false;
  const housingCache = new Map<string, VertexData>();
  /** Housing, and what holds it, as one mesh. Glass that is part of a device has none, only its dark inside. */
  function standOf({ widthM, heightM, mount, leanDeg, theme }: PageScreen) {
    const cacheKey = `${theme}|${mount}|${widthM}|${heightM}|${leanDeg}|${frames ? 1 : 0}`;
    const cached = housingCache.get(cacheKey);
    if (cached) {
      const mesh = new Mesh("page-screen housing", scene);
      cached.applyToMesh(mesh);
      mesh.material = housing;
      mesh.isPickable = false;
      return setMeshRole(mesh, "equipment");
    }
    const { shell, patches = [] } = HOUSINGS[theme] ?? PLAIN_HOUSING;
    const box = (
      w: number,
      h: number,
      d: number,
      at: [number, number, number],
      color: string = shell,
    ) => {
      const part = CreateBox(
        "page-screen part",
        { width: w, height: h, depth: d },
        scene,
      );
      part.position.set(...at);
      const { r, g, b } = Color3.FromHexString(color);
      part.setVerticesData(
        VertexBuffer.ColorKind,
        Array.from({ length: part.getTotalVertices() }, () => [
          ...[r, g, b, 1],
        ]).flat(),
      );
      return part;
    };
    const inside = !hasHousing({ mount }),
      around = !inside && frames && frameData(frames, theme, widthM, heightM),
      frame = around && new Mesh("page-screen frame", scene);
    if (frame) around.applyToMesh(frame);
    const rim = frame ? 0.005 : BEZEL_M,
      parts = inside
        ? [
            box(
              widthM + 2 * INSIDE.rimM,
              heightM + 2 * INSIDE.rimM,
              INSIDE.depthM,
              [0, 0, INSIDE.frontM - INSIDE.depthM / 2],
              "#14171c",
            ),
          ]
        : [
            // Behind a frame of its own there is only a dark back.
            box(
              widthM + 2 * rim,
              heightM + 2 * rim,
              DEPTH_M - (frame ? 0.002 : 0),
              [0, 0, -DEPTH_M / 2 - (frame ? 0.006 : 0.004)],
              frame ? "#14171c" : shell,
            ),
            ...(frame ? [frame] : []),
            // Plates of other devices over the worn corners, in front of the rim only.
            ...(frame ? [] : patches).map((color, i) => {
              const side = i % 2 ? 1 : -1,
                up = i % 3 ? -1 : 1,
                w = Math.min(0.16, widthM * 0.22) * (i ? 0.8 : 1);
              return box(
                w,
                BEZEL_M * 1.1,
                0.012,
                [
                  side * (widthM / 2 - w * 0.55),
                  up * (heightM / 2 + BEZEL_M * 0.5),
                  0.004,
                ],
                color,
              );
            }),
          ];
    if (mount === "desk") {
      const lean = (leanDeg * Math.PI) / 180,
        down = heightM / 2 + 0.05,
        foot = box(Math.min(0.3, widthM * 0.5), 0.025, 0.2, [
          0,
          -down * Math.cos(lean),
          -DEPTH_M,
        ]),
        neck = box(0.06, 0.14, 0.04, [0, -down + 0.05, -DEPTH_M - 0.01]);
      foot.rotation.x = lean;
      parts.push(foot, neck);
    }
    const mesh = Mesh.MergeMeshes(parts.map(withoutPicture), true)!;
    housingCache.set(cacheKey, VertexData.ExtractFromMesh(mesh));
    mesh.name = "page-screen housing";
    mesh.material = housing;
    mesh.isPickable = false;
    return setMeshRole(mesh, "equipment");
  }
  function glassOf(
    screen: PageScreen,
    root: TransformNode,
    use: ScreenUse,
  ): Glass {
    const page = (pictureBehind(screen) ? createPageGlass : createScreenGlass)(
      scene,
      glassPart(
        scene,
        `page-screen:${screen.id}:page`,
        screen,
        { x: 0, y: 0, w: 1, h: 1 },
        LIFT_M,
      ),
      undefined,
    );
    page.mesh.parent = root;
    page.sharp(use === "use");
    return { use, page, painted: false };
  }
  function canvasOf(screen: PageScreen, use: ScreenUse) {
    // Smaller copies as well, so that nothing shimmers while the camera moves.
    const texture = new CanvasTexture(
      `page-screen:${screen.id}`,
      ...([canvasPixels(screen, use), scene, true] as const),
    );
    texture.anisotropicFilteringLevel = 8;
    texture.hasAlpha = pictureBehind(screen);
    return texture;
  }
  const drop = ({ page, texture, fading }: Glass) => {
    fading?.previous.dispose();
    page.dispose();
    texture?.dispose();
  };
  /** True when something on it changed. */
  function paint({ screen, glass, drawing }: Shown, nowMs: number) {
    const rate = qualityOf(scene).screens,
      band = Math.floor((screen.highPx ?? 0) / 8);
    if (
      glass.painted &&
      glass.use !== "use" &&
      glass.viewer === screen.viewer &&
      glass.placeState === screen.placeState &&
      !screen.warning &&
      !screen.alert &&
      !glass.alert &&
      glass.heightBand === band &&
      (rate === "live"
        ? drawing.roomIntervalMs !== undefined &&
          nowMs - (glass.lastPaint ?? 0) < drawing.roomIntervalMs
        : !rate || nowMs - (glass.lastPaint ?? 0) < 1000 / rate)
    )
      return false;
    glass.heightBand = band;
    glass.viewer = screen.viewer;
    glass.placeState = screen.placeState;
    glass.lastPaint = nowMs;
    const texture = (glass.texture ??= canvasOf(screen, glass.use)),
      context = texture.getContext() as unknown as CanvasRenderingContext2D,
      part = drawing.paint(context, texture.getSize(), screen, nowMs);
    if (!part) return false;
    if (glass.painted && !!glass.alert !== !!screen.alert) {
      // The old upload stays on the card while the new one fades in. Both use
      // the same canvas, so a page in use keeps its focus, keys and position.
      glass.fading?.previous.dispose();
      glass.fading = { previous: texture, beganMs: nowMs };
      const next = new CanvasTexture(texture.name, context.canvas, scene, true);
      next.hasAlpha = texture.hasAlpha;
      next.anisotropicFilteringLevel = texture.anisotropicFilteringLevel;
      glass.texture = next;
      glass.page.fade(texture, 1);
    }
    glass.alert = screen.alert;
    glass.texture.send(part);
    if (!glass.painted || glass.texture !== texture)
      glass.page.picture(glass.texture);
    glass.painted = true;
    uploads++;
    bytes += part.w * part.h * 4;
    return true;
  }
  /** Until the frames are there, and without them, a plain housing stands round the glass. */
  function askFrames(theme: ScreenTheme) {
    if (frames || asked || !hasFrame(theme)) return;
    asked = true;
    void loadScreenFrames(scene).then((parts) => {
      if (!parts || gone) return;
      frames = parts;
      housingCache.clear();
      for (const own of shown.values())
        if (own.stand && hasHousing(own.screen) && hasFrame(own.screen.theme)) {
          own.stand.dispose();
          own.stand = standOf(own.screen);
          own.stand.parent = own.root;
          renewed = true;
        }
    });
  }
  function create(screen: PageScreen): Shown {
    const root = new TransformNode(`page-screen:${screen.id}`, scene),
      [x, y, z] = screen.at;
    root.parent = parent;
    root.position.set(x, options.elevationM(screen.deck) + z, -y);
    root.rotation.set(
      (-screen.leanDeg * Math.PI) / 180,
      Math.PI - (screen.facingDeg * Math.PI) / 180,
      0,
    );
    if (hasHousing(screen)) askFrames(screen.theme);
    const stand = hasHousing(screen) ? standOf(screen) : undefined,
      light = pictureBehind(screen)
        ? undefined
        : createScreenLight(scene, `page-screen:${screen.id}:light`, {
            ...{ widthM: screen.widthM, heightM: screen.heightM },
            ...(screen.mount === "wall" && { wallM: DEPTH_M + 0.01 }),
            ...(screen.mount === "panel" && { wallM: PANEL_M }),
          });
    if (light) light.mesh.parent = root;
    if (stand) stand.parent = root;
    return {
      ...{ screen, root, stand, light },
      glass: glassOf(screen, root, "room"),
      drawing: options.drawing(screen),
      worldFlag: -2,
      worldPos: new Vector3(),
      worldFront: new Vector3(),
    };
  }
  function remove(own: Shown) {
    own.drawing.dispose?.();
    drop(own.glass);
    own.light?.dispose();
    own.stand?.dispose();
    own.root.dispose();
    shown.delete(own.screen.id);
    if (glideTo === own) {
      glideTo = undefined;
      way = 0;
    }
  }
  /** Glass, light and housing of a page, for their shaders: the first screen may be a long way off. */
  let sample:
    | {
        page: Glass["page"];
        /** Over the pictures of cameras. */
        clear: Glass["page"];
        light: NonNullable<Shown["light"]>;
        stand: Mesh;
      }
    | undefined;
  const forget = buildWhenQuiet(scene, () => {
    if (!sample) {
      const size = { widthM: 1, heightM: 1, shape: "flat" as const },
        name = "page-screen sample",
        part = () =>
          glassPart(scene, name, size, { x: 0, y: 0, w: 1, h: 1 }, LIFT_M);
      sample = {
        stand: setMeshRole(
          shaderSample(scene, "page-screen housing sample", housing, {
            position: 3,
            normal: 3,
            color: 4,
          }),
          "equipment",
        ),
        page: createScreenGlass(scene, part(), undefined),
        clear: createPageGlass(scene, part()),
        light: createScreenLight(scene, name, { ...size, wallM: PANEL_M }),
      };
      sample.stand.parent = parent;
      for (const { mesh } of [sample.page, sample.clear, sample.light]) {
        mesh.parent = parent;
        mesh.setEnabled(false);
      }
    }
    // Keep the existing page warm-up. Leave the housing until
    // the player has entered, so a fly-by does not pay for the extra shader.
    const { page, clear, light, stand } = sample;
    return [
      ...[page.mesh, clear.mesh, light.mesh],
      ...(parent.isEnabled() ? [stand] : []),
    ];
  });
  const middle = new Vector3(),
    front = new Vector3(),
    upward = new Vector3(),
    aim = new Vector3(),
    offset = new Vector3(),
    way3 = new Vector3(),
    back = new Matrix(),
    /** The camera of the picture that the player looks at, and where it stood. */
    seen = Matrix.Identity(),
    eye = new Vector3();
  let player: ArcRotateCamera | undefined,
    foot = 0;
  const watch = scene.onAfterRenderCameraObservable.add((camera) => {
    if (camera !== player) return;
    seen.copyFrom(camera.getTransformationMatrix());
    eye.copyFrom(camera.globalPosition);
  });
  /** Where the camera stands before a glass: its place around the middle. */
  function before({ root, screen }: Shown, camera: ArcRotateCamera) {
    root.computeWorldMatrix(true);
    middle.copyFrom(root.getAbsolutePosition());
    Vector3.TransformNormalFromFloatsToRef(
      ...([0, 0, 1] as const),
      root.getWorldMatrix(),
      front,
    );
    // Looking straight down loses the horizontal direction of a tablet.
    // Keep a tiny component towards its bottom edge for the orbit camera.
    if (screen.leanDeg === 90) {
      Vector3.TransformNormalFromFloatsToRef(
        0,
        -TABLET_TILT,
        1,
        root.getWorldMatrix(),
        front,
      );
    }
    front.normalize();
    const engine = scene.getEngine(),
      { highM, downM } = useView(
        screen,
        engine.getRenderWidth() / Math.max(1, engine.getRenderHeight()),
        foot,
      );
    // Over the player's own key for leaving, not under it.
    Vector3.TransformNormalFromFloatsToRef(
      ...([0, 1, 0] as const),
      root.getWorldMatrix(),
      upward,
    );
    middle.subtractInPlace(upward.normalize().scaleInPlace(downM));
    return highM / (2 * Math.tan(camera.fov / 2));
  }
  const heightPx = ({ root, screen }: Shown, camera: ArcRotateCamera) =>
    (screen.heightM * scene.getEngine().getRenderHeight()) /
    (2 *
      Math.max(
        0.01,
        Vector3.Distance(root.getAbsolutePosition(), camera.globalPosition),
      ) *
      Math.tan(camera.fov / 2));

  // A display is read from the character's position. Orbiting the
  // character changes perspective, never which page is open or how it fits.
  // Use the same zoom for the public canvas and the reachability check.
  const layoutHeight = (screen: PageScreen, camera: ArcRotateCamera) =>
    screen.heightM /
    (2 * Math.max(0.01, camera.radius) * Math.tan(camera.fov / 2));

  return {
    /** Before the camera is final: on the way to the glass in use, and back. Gives
     * the metres before the camera in which nothing is drawn. */
    aim(
      camera: ArcRotateCamera,
      dt: number,
      reducedMotion?: boolean,
      /** Of the view, below the glass: the player's own keys are there. */
      footShare = 0,
    ) {
      foot = footShare;
      const own = used === undefined ? undefined : shown.get(used);
      if (own) glideTo = own;
      const step = reducedMotion ? 1 : Math.min(dt, 0.1) / GLIDE_S;
      way = Math.min(1, Math.max(0, way + (own ? step : -step)));
      if (!glideTo || !way) {
        glideTo = undefined;
        return 0;
      }
      const distance = before(glideTo, camera),
        t = ease(way);
      // From the place where the camera would be to the one before the glass.
      const { alpha, beta, radius } = camera,
        flat = radius * Math.sin(beta);
      offset.set(
        flat * Math.cos(alpha),
        radius * Math.cos(beta),
        flat * Math.sin(alpha),
      );
      front.scaleInPlace(distance);
      Vector3.LerpToRef(camera.target, middle, t, aim);
      Vector3.LerpToRef(offset, front, t, offset);
      camera.target.copyFrom(aim);
      camera.radius = Math.max(0.05, offset.length());
      camera.beta = Math.acos(
        Math.min(1, Math.max(-1, offset.y / camera.radius)),
      );
      camera.alpha = Math.atan2(offset.z, offset.x);
      // Whoever stands before the glass is not in the way of the one who uses it.
      const { mount, leanDeg, heightM } = glideTo.screen,
        gap =
          mount === "built"
            ? BUILT_CLEAR_M + (leanDeg === 90 ? (heightM * TABLET_TILT) / 2 : 0)
            : CLEAR_M;
      return t ** 3 * Math.max(0, camera.radius - gap);
    },
    /** Just before the scene is drawn. True when something on a glass changed. */
    frame<T extends StandingScreen>({
      list,
      screen: screenOf,
      used: inUse,
      camera,
      nowMs,
      inView,
    }: PageScreensFrame<T>) {
      const budget = screenCopies(scene);
      let changed = renewed;
      renewed = false;
      used = inUse;
      player = camera;
      lightUp(way);
      const parentWorldFlag = parent.computeWorldMatrix().updateFlag;
      const page = range(camera, LEAST_PX),
        housing = range(camera, HOUSING_PX),
        // A broken one is dark for as far as somebody sees the light painted behind it.
        near = (screen: StandingScreen, now: boolean) =>
          (hasHousing(screen) || screenHurt(scene, screen.id)?.stage === 3
            ? housing
            : page)(screen, now),
        wanted = new Map<string, PageScreen>(),
        keptHidden = new Set<string>(),
        readable: Shown[] = [];
      for (const place of list) {
        if (place.id === used) {
          wanted.set(place.id, screenOf(place));
          continue;
        }
        const already = shown.has(place.id);
        if (!near(place, already)) continue;
        if (inView(place)) wanted.set(place.id, screenOf(place));
        else if (already) keptHidden.add(place.id);
      }
      for (const own of [...shown.values()]) {
        const next = wanted.get(own.screen.id);
        if (next && samePlace(next, own.screen)) {
          own.screen = next;
          if (!own.root.isEnabled(false)) {
            own.root.setEnabled(true);
            changed = true;
          }
          continue;
        }
        if (!next && keptHidden.has(own.screen.id)) {
          // Wall cut low: hide without destroying mesh, shaders, canvas or drawing.
          if (own.root.isEnabled(false)) {
            own.root.setEnabled(false);
            changed = true;
          }
          continue;
        }
        remove(own);
        changed = true;
      }
      const renderHeight = scene.getEngine().getRenderHeight();
      const halfTanFov = 2 * Math.tan(camera.fov / 2);
      const layoutScale =
        renderHeight / (Math.max(0.01, camera.radius) * halfTanFov);
      for (const screen of wanted.values()) {
        let own = shown.get(screen.id);
        if (!own) {
          shown.set(screen.id, (own = create(screen)));
          changed = true;
        }
        const { kind } = screen.shows,
          mode: ScreenMode = kind === "off" || kind === "broken" ? kind : "on",
          use = screen.viewer === "own" ? "use" : "room";
        if (own.glass.use !== use) {
          drop(own.glass);
          own.glass = glassOf(screen, own.root, use);
        }
        const { page } = own.glass;
        const fading = own.glass.fading;
        if (fading) {
          const t = Math.min(
            1,
            Math.max(0, (nowMs - fading.beganMs) / SCREEN_FADE_MS),
          );
          page.fade(t < 1 ? fading.previous : undefined, 1 - ease(t));
          if (t >= 1) {
            fading.previous.dispose();
            own.glass.fading = undefined;
          }
          changed = true;
        }
        const hurt = screenHurt(scene, screen.id);
        // By the clock of the server, as its glass does it: `nowMs` only counts from the start of the page.
        const dying = isDying(hurt);
        if (own.hurt !== hurt || dying) changed = true;
        own.hurt = hurt;
        page.state(mode, hurt);
        if (!hasHousing(screen)) {
          const dark = hurt?.stage === 3 && !dying;
          if (dark !== !!own.stand) {
            own.stand?.dispose();
            own.stand = dark ? standOf(screen) : undefined;
            if (own.stand) own.stand.parent = own.root;
            changed = true;
          }
        }
        own.light?.show(mode, hurt);
        page.brightness(screen.brightness);
        page.mesh.material!.zOffsetUnits =
          own === glideTo && way === 1 ? WINS : 0;
        // From near, the frame is a large part of the picture: its own colour counts.
        own.light?.brightness(
          screen.brightness * (own === glideTo ? 1 - 0.7 * way : 1),
        );
        // The distance alone gives a full-size picture even on the back of a wall.
        if (own.worldFlag !== parentWorldFlag) {
          const world = own.root.computeWorldMatrix(true);
          own.worldPos.copyFrom(own.root.getAbsolutePosition());
          Vector3.TransformNormalFromFloatsToRef(
            0,
            0,
            1,
            world,
            own.worldFront,
          );
          own.worldFront.normalize();
          own.worldFlag = parentWorldFlag;
        }
        camera.globalPosition.subtractToRef(own.worldPos, offset);
        const dist = offset.length();
        const facing =
          dist > 1e-6 ? Vector3.Dot(own.worldFront, offset) / dist : 0;
        const high =
            (screen.heightM * renderHeight) /
            (Math.max(0.01, dist) * halfTanFov),
          least = hasHousing(screen) ? LIT_PX : LEAST_PX;
        if (
          facing <= 0 ||
          (high * facing * screen.widthM) / screen.heightM < least
        )
          continue;
        if (screen.viewer !== "own")
          screen.highPx = screen.heightM * layoutScale;
        if (
          mode === "on" &&
          high >= least &&
          page.mesh.isVisible &&
          page.mesh.isEnabled() &&
          camera.isInFrustum(page.mesh)
        )
          // What the player uses, or can use from here, answers in the same frame.
          if (screen.viewer === "own") {
            if (budget.left && paint(own, nowMs)) {
              budget.left--;
              changed = true;
            }
          } else readable.push(own);
      }
      const first = turn,
        started = performance.now();
      turn = 0;
      for (let i = 0; i < readable.length; i++) {
        const at = (first + i) % readable.length;
        if (!budget.left || (i && performance.now() - started > PAINT_MS)) {
          turn = at;
          break;
        }
        if (paint(readable[at]!, nowMs)) {
          budget.left--;
          changed = true;
        }
      }
      return changed;
    },
    /** The pixel of a glass under a point of the picture, 0..1 from its top left: with
     * the camera of that picture, so the size of the canvas behind it means nothing.
     * With `id` also beside the glass, for a pointer that is held down; without it only
     * on the nearest one. */
    point(x: number, y: number, id?: string) {
      way3.set(2 * x - 1, 1 - 2 * y, 0.5);
      seen.invertToRef(back);
      Vector3.TransformCoordinatesToRef(way3, back, way3);
      way3.subtractInPlace(eye);
      let nearest:
        { id: string; x: number; y: number; distance: number } | undefined;
      for (const { screen, root, glass } of shown.values()) {
        if (!root.isEnabled(false)) continue;
        if (id !== undefined && screen.id !== id) continue;
        root.getWorldMatrix().invertToRef(back);
        const hit = glassHit(
          screen,
          Vector3.TransformCoordinates(eye, back),
          Vector3.TransformNormal(way3, back),
          LIFT_M,
        );
        if (
          !hit ||
          (id === undefined &&
            Math.max(Math.abs(hit.u - 0.5), Math.abs(hit.v - 0.5)) > 0.5001) ||
          (nearest?.distance ?? Infinity) < hit.distance
        )
          continue;
        const { width, height } = canvasPixels(screen, glass.use);
        // Float32 view matrices may put an exact edge a fraction of a texel
        // outside. Leave a captured drag free once it is beyond that sliver.
        const pixel = (part: number, size: number) =>
          part < -0.0001 || part > 1.0001
            ? part * size
            : Math.max(0, Math.min(size - 0.001, part * size));
        nearest = {
          ...{ id: screen.id, distance: hit.distance },
          ...{ x: pixel(hit.u, width), y: pixel(hit.v, height) },
        };
      }
      return nearest;
    },
    /** So high is a glass in the picture, as a part of it. */
    high(id: string) {
      const it = shown.get(id);
      if (
        !it ||
        !it.root.isEnabled(false) ||
        !player ||
        !player.isInFrustum(it.glass.page.mesh)
      )
        return 0;
      // A nearby edge or the rear of a panel must never take the pointer.
      Vector3.TransformNormalFromFloatsToRef(
        0,
        0,
        1,
        it.root.getWorldMatrix(),
        front,
      );
      eye.subtractToRef(it.root.getAbsolutePosition(), offset);
      return Vector3.Dot(front, offset) > 0
        ? layoutHeight(it.screen, player)
        : 0;
    },
    /** The glass before the camera: its pictures are worth more pixels. */
    used: () => (used !== undefined && shown.has(used) ? used : undefined),
    drawing: (id: string) => shown.get(id)?.drawing,
    /** For the pointer, as things of the room. */
    things: () =>
      [...shown.values()]
        .filter(
          ({ root, screen }) =>
            root.isEnabled(false) && screen.shows.kind !== "broken",
        )
        .map(({ screen, stand, glass }) => ({
          id: screen.id,
          meshes: [...(stand ? [stand] : []), glass.page.mesh],
        })),
    /** For measuring. */
    stats: () => {
      let active = 0;
      for (const own of shown.values()) if (own.root.isEnabled(false)) active++;
      return { screens: active, uploads, bytes, way };
    },
    dispose() {
      gone = true;
      scene.onAfterRenderCameraObservable.remove(watch);
      for (const own of [...shown.values()]) remove(own);
      forget();
      sample?.page.dispose();
      sample?.clear.dispose();
      sample?.light.dispose();
      sample?.stand.dispose();
      housing.dispose();
    },
  };
}
export type PageScreens = ReturnType<typeof attachPageScreens>;
