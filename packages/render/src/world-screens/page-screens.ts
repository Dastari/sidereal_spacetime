/**
 * Screens in the world that carry a page of the interface (#1775): their glass
 * and stand, the upload of what changed, the camera's way to the one the player
 * uses, and the pixel under the pointer. What is on a page and who may use it is
 * not known here.
 */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  screenPixels,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import { CanvasTexture } from "../canvas-texture";
import { setMeshRole } from "../mesh-roles";
import type { ScreenDrawing } from "./drawing";
import { createPageGlass, glassPart } from "./glass";

/** How a page screen stands: on its foot on a counter, on a wall, or in a housing
 * that is there already. */
export type ScreenMount = "desk" | "wall" | "built";
export interface PageScreen extends WorldScreen {
  mount: ScreenMount;
}
export interface PageScreensFrame {
  camera: ArcRotateCamera;
  dt: number;
  nowMs: number;
  /** The room is drawn now, on the deck of the player. */
  inView(screen: PageScreen): boolean;
}
/** Nobody reads a page this small, pixels of the player's screen. */
const LEAST_PX = 26;
/** Seconds of the way to a screen and back. */
const GLIDE_S = 0.55;
/** So much of the player's view the glass fills. */
const FILLS = 0.86;
const BEZEL_M = 0.025,
  DEPTH_M = 0.05;

interface Shown {
  screen: PageScreen;
  root: TransformNode;
  stand: Mesh;
  page: ReturnType<typeof createPageGlass>;
  texture: CanvasTexture;
  drawing: ScreenDrawing;
}
const ease = (t: number) => t * t * (3 - 2 * t);
const place = (s: PageScreen) =>
  [s.deck, ...s.at, s.facingDeg, s.leanDeg, s.widthM, s.heightM, s.pixelsWide]
    .concat(s.shape === "curved" ? 1 : 0)
    .join();

export function attachPageScreens(
  scene: Scene,
  parent: TransformNode,
  options: {
    /** Height of the floor of a deck. */
    elevationM(deck: number): number;
    drawing(screen: WorldScreen): ScreenDrawing;
  },
) {
  const shown = new Map<string, Shown>(),
    housing = new StandardMaterial("page-screen housing", scene);
  housing.diffuseColor = Color3.FromHexString("#2c323c");
  housing.specularColor = Color3.FromHexString("#1a1e24");
  // Rooms without lamps still show an outline around the light of the glass.
  housing.emissiveColor = Color3.FromHexString("#0b0d11");
  let list: readonly PageScreen[] = [],
    used: string | undefined,
    /** 0: the player's own view. 1: before the glass. */
    way = 0,
    glideTo: Shown | undefined,
    uploads = 0,
    bytes = 0;

  /** Housing, and what holds it, as one mesh. */
  function standOf({ widthM, heightM, mount, leanDeg }: PageScreen) {
    const box = (
      w: number,
      h: number,
      d: number,
      at: [number, number, number],
    ) => {
      const part = CreateBox(
        "page-screen part",
        { width: w, height: h, depth: d },
        scene,
      );
      part.position.set(...at);
      return part;
    };
    const parts = [
      box(widthM + 2 * BEZEL_M, heightM + 2 * BEZEL_M, DEPTH_M, [
        0,
        0,
        -DEPTH_M / 2 - 0.004,
      ]),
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
    const mesh = Mesh.MergeMeshes(parts, true)!;
    mesh.name = "page-screen housing";
    mesh.material = housing;
    mesh.isPickable = false;
    return setMeshRole(mesh, "equipment");
  }
  function create(screen: PageScreen): Shown {
    const root = new TransformNode(`page-screen:${screen.id}`, scene),
      [x, y, z] = screen.at,
      texture = new CanvasTexture(
        `page-screen:${screen.id}`,
        screenPixels(screen),
        scene,
        true,
      );
    root.parent = parent;
    root.position.set(x, options.elevationM(screen.deck) + z, -y);
    root.rotation.set(
      (-screen.leanDeg * Math.PI) / 180,
      Math.PI - (screen.facingDeg * Math.PI) / 180,
      0,
    );
    texture.hasAlpha = true;
    texture.anisotropicFilteringLevel = 8;
    const page = createPageGlass(
        scene,
        glassPart(
          scene,
          `page-screen:${screen.id}:page`,
          screen,
          { x: 0, y: 0, w: 1, h: 1 },
          0.002,
        ),
        texture,
      ),
      stand = standOf(screen);
    page.mesh.parent = stand.parent = root;
    page.brightness(screen.brightness);
    return {
      ...{ screen, root, stand, page, texture },
      drawing: options.drawing(screen),
    };
  }
  function remove(own: Shown) {
    own.drawing.dispose?.();
    own.page.dispose();
    own.stand.dispose();
    own.texture.dispose();
    own.root.dispose();
    shown.delete(own.screen.id);
    if (glideTo === own) {
      glideTo = undefined;
      way = 0;
    }
  }
  const middle = new Vector3(),
    front = new Vector3(),
    aim = new Vector3(),
    offset = new Vector3(),
    back = new Matrix();
  /** Where the camera stands before a glass: its place around the middle. */
  function before({ root, screen }: Shown, camera: ArcRotateCamera) {
    root.computeWorldMatrix(true);
    middle.copyFrom(root.getAbsolutePosition());
    Vector3.TransformNormalFromFloatsToRef(
      ...([0, 0, 1] as const),
      root.getWorldMatrix(),
      front,
    );
    front.normalize();
    const engine = scene.getEngine(),
      aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight()),
      tan = Math.tan(camera.fov / 2);
    return (
      Math.max(screen.heightM / (2 * tan), screen.widthM / (2 * tan * aspect)) /
      FILLS
    );
  }
  const heightPx = ({ root, screen }: Shown, camera: ArcRotateCamera) =>
    (screen.heightM * scene.getEngine().getRenderHeight()) /
    (2 *
      Math.max(
        0.01,
        Vector3.Distance(root.getAbsolutePosition(), camera.globalPosition),
      ) *
      Math.tan(camera.fov / 2));

  return {
    /** The screens around the player, and the one the player uses. */
    set(next: readonly PageScreen[], inUse?: string) {
      list = next;
      used = inUse;
    },
    /** Before the camera is final: on the way to the glass in use, and back. */
    aim(camera: ArcRotateCamera, dt: number, reducedMotion?: boolean) {
      const own = used === undefined ? undefined : shown.get(used);
      if (own) glideTo = own;
      const step = reducedMotion ? 1 : Math.min(dt, 0.1) / GLIDE_S;
      way = Math.min(1, Math.max(0, way + (own ? step : -step)));
      if (!glideTo || !way) {
        glideTo = undefined;
        return false;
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
      return true;
    },
    /** Just before the scene is drawn. True when something on a glass changed. */
    frame({ camera, nowMs, inView }: PageScreensFrame) {
      let changed = false;
      const wanted = new Map(list.map((screen) => [screen.id, screen]));
      for (const own of [...shown.values()]) {
        const next = wanted.get(own.screen.id);
        if (next && place(next) === place(own.screen) && inView(next)) {
          if (next.brightness !== own.screen.brightness)
            own.page.brightness(next.brightness);
          own.screen = next;
          continue;
        }
        if (own.screen.id === used && next) continue;
        remove(own);
        changed = true;
      }
      for (const screen of list) {
        let own = shown.get(screen.id);
        if (!own) {
          if (!inView(screen)) continue;
          shown.set(screen.id, (own = create(screen)));
          changed = true;
        }
        const { kind } = screen.shows,
          lit = kind !== "off" && kind !== "broken";
        own.page.mesh.setEnabled(lit);
        if (
          !lit ||
          heightPx(own, camera) < LEAST_PX ||
          !camera.isInFrustum(own.page.mesh)
        )
          continue;
        const part = own.drawing.paint(
          own.texture.getContext() as unknown as CanvasRenderingContext2D,
          own.texture.getSize(),
          screen,
          nowMs,
        );
        if (!part) continue;
        own.texture.send(part);
        uploads++;
        bytes += part.w * part.h * 4;
        changed = true;
      }
      return changed || way > 0;
    },
    /** The pixel of a glass under a point of the canvas, CSS pixels. Without `id`:
     * of the nearest glass there. */
    point(x: number, y: number, camera: ArcRotateCamera, id?: string) {
      const ray = scene.createPickingRay(x, y, null, camera);
      let nearest:
        { id: string; x: number; y: number; distance: number } | undefined;
      for (const own of shown.values()) {
        if (id !== undefined && own.screen.id !== id) continue;
        own.root.getWorldMatrix().invertToRef(back);
        const from = Vector3.TransformCoordinates(ray.origin, back),
          way = Vector3.TransformNormal(ray.direction, back);
        // Only from the front.
        if (way.z >= -1e-6 || from.z <= 0) continue;
        const distance = -from.z / way.z,
          u = (from.x + way.x * distance) / own.screen.widthM + 0.5,
          v = 0.5 - (from.y + way.y * distance) / own.screen.heightM,
          inside = u >= 0 && u <= 1 && v >= 0 && v <= 1;
        if (
          (!inside && id === undefined) ||
          (nearest?.distance ?? Infinity) < distance
        )
          continue;
        const size = own.texture.getSize();
        nearest = {
          ...{ id: own.screen.id, distance },
          ...{ x: u * size.width, y: v * size.height },
        };
      }
      return nearest;
    },
    drawing: (id: string) => shown.get(id)?.drawing,
    /** For measuring. */
    stats: () => ({ screens: shown.size, uploads, bytes, way }),
    dispose() {
      for (const own of [...shown.values()]) remove(own);
      housing.dispose();
    },
  };
}
export type PageScreens = ReturnType<typeof attachPageScreens>;
