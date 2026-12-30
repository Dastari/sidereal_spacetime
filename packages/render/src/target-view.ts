/**
 * The selected thing itself, in the window that tells about it: a second look at the same scene, drawn
 * into a small picture under the interface. Only what stands inside the sphere of the target is drawn,
 * and only as often as it moves.
 */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Layer } from "@babylonjs/core/Layers/layer";
import { disablePrePassOnTarget } from "./prepass-target";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { getWebGPUPipelinePrewarm } from "./webgpu-pipeline-prewarm";
import { registerSceneWatcher } from "./scene-watchers";
import { syncTargetProjection } from "./target-projection";
import { FLEET_FLAMES, fleetFlames } from "./prefab-ship/exhaust";

export interface TargetBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Sphere {
  x: number;
  y: number;
  z: number;
  radius: number;
}
/** Milliseconds between two pictures. A ship turns and fires; a station stands. */
const EVERY_MS: Readonly<Record<string, number>> = {
  ship: 33,
  missile: 33,
  salvage: 100,
  asteroid: 100,
  body: 200,
  gate: 100,
  station: 1000,
};
/** The meshes of a target change when parts of it load or break. */
const LIST_MS = 1000;
/** How much of the sphere has to fit in: ships and stations are longer than high, also when the
 * bow points away from the eye; gates have a front, and a crate fills more than its sphere. */
const ROOM: Readonly<Record<string, number>> = {
  ship: 0.88,
  station: 0.7,
  gate: 1.2,
  salvage: 1.4,
};
const FOV = 0.5,
  /** From above at an angle, so roofs and flanks are both in the picture. */
  DOWN = 0.75;
/** The sky and other wide shells hold everything, but are no part of the target. */
const TOO_WIDE = 3;
/** Haze and dust fill the space about the ship. From afar they would lie over the target. The black
 * round a hangar covers whatever it is drawn into. */
const BACKDROP = /^(nebula-bank|volumetric-dust|station-surround)$/;
/** "GATE F1", HOLD and the berth numbers tell a pilot the way. In the picture they only cover it. */
const SIGNPOST = /^station-berth-numbers$/;
/** All wrecks of one livery that lie still are one mesh (`salvage-piles.ts`), so its middle is
 * beside each of them. The picture shows only the one it looks at. */
const PILES = /^salvage-/;
export const holdsPile = (kind: string, name: string) =>
  kind === "salvage" && PILES.test(name);
/** Is this mesh never in the picture, wherever it stands? */
export const leftOut = (name: string) =>
  BACKDROP.test(name) || SIGNPOST.test(name);

/** Does this mesh belong to what stands in the sphere? */
export function isPartOf(
  { x, y, z, radius }: Sphere,
  centre: { x: number; y: number; z: number },
  meshRadius: number,
) {
  const away = Math.hypot(centre.x - x, centre.y - y, centre.z - z);
  return meshRadius <= radius * TOO_WIDE && away <= radius * 1.15;
}
/** The ship that this mesh is of: the id of another player's, or `own`. Undefined for all else. */
function shipOf(mesh: AbstractMesh, own?: TransformNode) {
  for (let node: Node | null = mesh; node; node = node.parent) {
    if (node === own) return "own";
    if (node.metadata?.remoteShipId)
      return node.metadata.remoteShipId as string;
  }
  return undefined;
}
/** Where the picture lies on the screen, and which part of it a scrolled window still shows. */
export function placeOnScreen(
  at: TargetBox,
  seen: TargetBox,
  screen: { w: number; h: number },
) {
  const x = Math.max(at.x, seen.x),
    y = Math.max(at.y, seen.y),
    w = Math.min(at.x + at.w, seen.x + seen.w) - x,
    h = Math.min(at.y + at.h, seen.y + seen.h) - y;
  if (w <= 0 || h <= 0) return undefined;
  return {
    scale: { x: w / screen.w, y: h / screen.h },
    offset: {
      x: ((x + w / 2) / screen.w) * 2 - 1,
      y: 1 - ((y + h / 2) / screen.h) * 2,
    },
    // Of the whole screen the layer takes the part that is the picture.
    u: { scale: screen.w / at.w, offset: -at.x / at.w },
    v: {
      scale: screen.h / at.h,
      offset: -(screen.h - at.y - at.h) / at.h,
    },
  };
}

/** Layers are drawn in this order: over the aim lines, which would run through
 * the picture, and under the panels, which have a hole for it. */
export function underPanels<T extends { name: string }>(layers: T[], own: T) {
  layers.splice(layers.indexOf(own), 1);
  const panels = layers.findIndex(({ name }) => name === "game-interface");
  layers.splice(Math.max(0, panels), 0, own);
}

export function createTargetView(
  scene: Scene,
  camera: ArcRotateCamera,
  /** Undefined: it is not drawn now. */
  locate: (kind: string, id: string) => Sphere | undefined,
  /** A part of it that the scene has switched off, and that belongs in the picture. */
  switchedOff?: (kind: string, id: string) => TransformNode | undefined,
  /** The ship one is aboard. */
  ownShip?: () => TransformNode | undefined,
) {
  let own: ReturnType<typeof create> | undefined;
  type Place = ReturnType<typeof placeOnScreen>;
  let shown:
    | {
        key: string;
        kind: string;
        id: string;
        width: number;
        height: number;
        place: Place;
      }
    | undefined;
  let drawnAt = -Infinity,
    listedAt = -Infinity;
  /** Switched on for the moment in which the picture is drawn. */
  let woken: TransformNode | undefined;
  let cachedSphereFrame = -1;
  let cachedSphere: Sphere | undefined;
  const stopWatcher = registerSceneWatcher(scene, {
    active: () => !!shown,
    watchesAllShadows: true,
    watchesPoint(worldPos, radiusM) {
      if (!shown) return false;
      const frame = scene.getFrameId();
      if (cachedSphereFrame !== frame) {
        cachedSphereFrame = frame;
        cachedSphere = locate(shown.kind, shown.id);
      }
      if (!cachedSphere) return false;
      const dx = worldPos.x - cachedSphere.x;
      const dy = worldPos.y - cachedSphere.y;
      const dz = worldPos.z - cachedSphere.z;
      const reach = cachedSphere.radius + radiusM + 2;
      return dx * dx + dy * dy + dz * dz <= reach * reach;
    },
  });
  const engine = scene.getEngine();
  const read = (key: string) => {
    const [, kind, id] = key.match(/^(?:space:)?([^:]+):(.+)$/) ?? [];
    return kind && id ? { key, kind, id } : undefined;
  };
  function create(width: number, height: number) {
    const texture = disablePrePassOnTarget(
      new RenderTargetTexture("target-view", { width, height }, scene, {
        generateMipMaps: false,
        // The main camera uses depth and stencil. Depth alone makes WebGPU
        // compile another pipeline for every material already on screen.
        generateStencilBuffer: engine.isStencilEnable,
      }),
    );
    texture.samples = 4;
    texture.clearColor = new Color4(0.012, 0.02, 0.035, 1);
    texture.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.uRotationCenter = texture.vRotationCenter = 0;
    texture.renderList = [];
    const eye = new FreeCamera("target-view", Vector3.Zero(), scene, false);
    eye.fov = FOV;
    texture.activeCamera = eye;
    syncTargetProjection(eye, texture);
    type PlanetNightHook = {
      aim(camera: Vector3): boolean;
      restore(): void;
    };
    let nightAimed: PlanetNightHook | undefined;
    texture.onBeforeBindObservable.add(() => {
      woken?.setEnabled(true);
      fleetFlames(scene)?.alone(true);
      nightAimed = undefined;
      for (const mesh of texture.renderList ?? []) {
        const night = mesh.metadata?.planetNight as PlanetNightHook | undefined;
        if (night?.aim(eye.position)) {
          nightAimed = night;
          break;
        }
      }
    });
    texture.onAfterUnbindObservable.add(() => {
      nightAimed?.restore();
      nightAimed = undefined;
      woken?.setEnabled(false);
      fleetFlames(scene)?.alone(false);
    });
    const layer = new Layer("target-view", null, scene, false);
    layer.isEnabled = false;
    layer.texture = texture;
    layer.applyPostProcess = false;
    underPanels(scene.layers, layer);
    return {
      texture,
      eye,
      width,
      height,
      position(place: Place) {
        layer.isEnabled = !!place;
        if (!place) return;
        layer.scale.set(place.scale.x, place.scale.y);
        layer.offset.set(place.offset.x, place.offset.y);
        texture.uScale = place.u.scale;
        texture.uOffset = place.u.offset;
        texture.vScale = place.v.scale;
        texture.vOffset = place.v.offset;
      },
      detach() {
        layer.isEnabled = false;
        const at = scene.customRenderTargets.indexOf(texture);
        if (at >= 0) scene.customRenderTargets.splice(at, 1);
      },
      dispose() {
        nightAimed?.restore();
        nightAimed = undefined;
        // Layer owns the texture, which unregisters itself on disposal.
        layer.dispose();
        eye.dispose();
      },
    };
  }
  function aim(
    eye: FreeCamera,
    texture: RenderTargetTexture,
    { x, y, z, radius }: Sphere,
    room = 1.08,
  ) {
    const centre = new Vector3(x, y, z),
      level = camera.target.subtract(camera.position);
    level.y = 0;
    if (level.lengthSquared() < 1e-6) level.set(0, 0, 1);
    level.normalize();
    const aspect =
        Math.max(1, texture.getRenderWidth()) /
        Math.max(1, texture.getRenderHeight()),
      halfV = FOV / 2,
      halfH = Math.atan(Math.tan(halfV) * aspect),
      look = new Vector3(
        level.x * Math.sqrt(1 - DOWN * DOWN),
        -DOWN,
        level.z * Math.sqrt(1 - DOWN * DOWN),
      ),
      away = Math.max(
        (radius * room) / Math.sin(halfV),
        (radius * Math.max(room, 1.08)) / Math.sin(halfH),
      );
    eye.position.copyFrom(centre).subtractInPlace(look.scale(away));
    eye.setTarget(centre);
    eye.minZ = Math.max(radius * 0.02, away - radius * 1.5);
    eye.maxZ = away + radius * 2.5;
    eye.layerMask = camera.layerMask;
    syncTargetProjection(eye, texture);
  }
  const parts = (kind: string, id: string, sphere: Sphere): AbstractMesh[] => {
    const own = ownShip?.();
    return scene.meshes.filter((mesh) => {
      if (
        leftOut(mesh.name) ||
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        !(mesh.layerMask & camera.layerMask) ||
        !mesh.getTotalVertices()
      )
        return false;
      if (holdsPile(kind, mesh.name)) return true;
      // Of all ships that burn now it shows the flames of this one (`alone`).
      if (mesh.name.startsWith(FLEET_FLAMES)) return kind === "ship";
      // A planet's night-side shade sits 1.35 radii in front of the globe,
      // beyond the 1.15 sphere check; match it by its parent planet instead.
      if (mesh.metadata?.planetNight) {
        if (kind !== "body") return false;
        const host = mesh.parent as TransformNode | null;
        return (
          !!host && isPartOf(sphere, host.getAbsolutePosition(), sphere.radius)
        );
      }
      const { centerWorld, radiusWorld } =
        mesh.getBoundingInfo().boundingSphere;
      if (!isPartOf(sphere, centerWorld, radiusWorld)) return false;
      // However near a ship is to the target, it is not a part of it.
      const ship = shipOf(mesh, own);
      return !ship || (kind === "ship" && ship === id);
    });
  };
  function hide() {
    shown = woken = undefined;
    own?.dispose();
    own = undefined;
    fleetFlames(scene)?.watch();
  }
  return {
    /** Can it be shown now? */
    sees(key: string) {
      const target = read(key);
      return !!target && !!locate(target.kind, target.id);
    },
    /** Both boxes in CSS pixels. False: there is nothing to see, and nothing is shown. */
    show(key: string, at: TargetBox, seen: TargetBox): boolean {
      const target = read(key),
        rect = engine.getRenderingCanvasClientRect(),
        sphere = target && locate(target.kind, target.id);
      if (!target || !sphere || !rect || at.w < 1 || at.h < 1) {
        hide();
        return false;
      }
      const sharp = Math.min(2, engine.getRenderWidth() / rect.width),
        width = Math.round(at.w * sharp),
        height = Math.round(at.h * sharp);
      const place = placeOnScreen(at, seen, { w: rect.width, h: rect.height });
      if (
        shown?.key !== key ||
        shown.width !== width ||
        shown.height !== height
      ) {
        own?.detach();
        drawnAt = listedAt = -Infinity;
      } else if (drawnAt !== -Infinity) own?.position(place);
      // The interface paints during the main camera pass. Leave allocation
      // and the first draw to the next frame so the card can open now.
      shown = { ...target, width, height, place };
      return true;
    },
    hide,
    /** Before the scene is drawn. */
    frame(now: number) {
      if (!shown?.place) return;
      if (now - drawnAt < (EVERY_MS[shown.kind] ?? 200)) return;
      const sphere = locate(shown.kind, shown.id);
      if (!sphere) return;
      if (own?.width !== shown.width || own.height !== shown.height) {
        own?.dispose();
        own = create(shown.width, shown.height);
      }
      const off = switchedOff?.(shown.kind, shown.id);
      if (now - listedAt >= LIST_MS || off !== woken) {
        listedAt = now;
        woken = off;
        woken?.setEnabled(true);
        // It has not moved along while it was off.
        for (const mesh of woken?.getChildMeshes() ?? [])
          mesh.computeWorldMatrix(true);
        own.texture.renderList = parts(shown.kind, shown.id, sphere);
        woken?.setEnabled(false);
      }
      if (drawnAt === -Infinity) {
        // The first render of a registered target is automatic, even at
        // refresh rate zero. Keep it off the list until the shared queue
        // has prepared any missing variants, e.g. with scene MSAA off.
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (
          prewarm?.supported &&
          !prewarm.ensureTargetReady(own.texture.renderList!, own.texture)
        )
          return;
        scene.customRenderTargets.push(own.texture);
        own.position(shown.place);
      }
      drawnAt = now;
      aim(own.eye, own.texture, sphere, ROOM[shown.kind]);
      fleetFlames(scene)?.watch(sphere);
      own.texture.resetRefreshCounter();
    },
    dispose() {
      stopWatcher();
      hide();
    },
  };
}
