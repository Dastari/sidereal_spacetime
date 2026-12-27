/**
 * The look of a sensor ping. A thin bright front leaves the hull and spreads in the plane of the ships. What it
 * passes shows as a hologram of itself: edges close by, all of it far away and in the fog. The fog lights up from
 * inside where the front goes (`fog.ts`).
 *
 * The things that answer (`answers.ts`) are drawn once more into a small picture of numbers: the way each surface
 * looks and its distance. One sheet over the whole picture makes the hologram of it, at the depth of each thing. So
 * it has the real shape of every model, needs no copy of one, and all that stands in front covers it. Without a ping
 * neither of the two is drawn and nothing is asked.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { AREA_FOG_ORDER } from "../environment/area-fog";
import { createViewAxes } from "../environment/jump-wave-pass";
import { setMeshRole } from "../mesh-roles";
import { qualityOf } from "../quality-presets";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { PING_KINDS, pingAnswers, type PingAnswer } from "./answers";
import { glowM, pingFogOf } from "./fog";
import {
  answerShader,
  frontShader,
  hologramShader,
  MOST_FOES,
} from "./shaders";
import {
  MOST_PINGS,
  pingAt,
  pingEndsS,
  pingTint,
  pingWay,
  type SensorPing,
} from "./wave";

export { answersPing } from "./answers";
export type { SensorPing } from "./wave";

/** Things that came into view after the front had passed answer too: looked for so often (ms). */
const LOOK_AGAIN_MS = 200;
/** The usual mark of something worth a look, as light. That of an enemy is in the shader. */
const WORTH = [1, 0.72, 0.24] as const;
/** By the number that the picture of answers carries. */
const LOOKS = [
  ...PING_KINDS.map((kind) => ({ kind, clearOnly: false })),
  { kind: "rock", clearOnly: true },
  { kind: "station", clearOnly: true },
] as const;
export const lookOf = (answer: PingAnswer) => {
  const i = LOOKS.findIndex(
    (l) => l.kind === answer.kind && l.clearOnly === !!answer.clearOnly,
  );
  return i < 0 ? PING_KINDS.indexOf(answer.kind) : i;
};
const MARKS = LOOKS.flatMap(({ kind, clearOnly }) => [
  ...(kind === "goods" ? WORTH : [0, 0, 0]),
  PING_KINDS.indexOf(kind) + (clearOnly ? 8 : 0),
]);

export interface SensorPingFrame {
  readonly pings: readonly SensorPing[];
  readonly nowMs: number;
  /** The own ship in the system, and half its size. */
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  readonly own: {
    readonly shipId?: string;
    readonly length: number;
    readonly width: number;
  };
  /** Another ship that is drawn, for the front that leaves its hull. */
  readonly hullOf?: (
    shipId: string,
  ) =>
    | { readonly length: number; readonly width: number; heading: number }
    | undefined;
  readonly hostile?: (shipId: string) => boolean;
  readonly fog?: AmbienceFog;
  /** Fewer flashes: the same picture, softer. */
  readonly calm?: boolean;
  /** In a jump or inside of a station nothing of it is seen. */
  readonly hidden?: boolean;
}

/** What stands there itself: no glow, nobody in a suit. Glass is a surface too, or all the small things under it
 * would draw their lines. */
function solid(mesh: AbstractMesh) {
  const { material } = mesh;
  return (
    mesh.isEnabled() &&
    mesh.isVisible &&
    !mesh.skeleton &&
    !!material &&
    !(material instanceof ShaderMaterial) &&
    mesh.metadata?.role !== "effect" &&
    mesh.metadata?.role !== "proxy" &&
    mesh.getTotalVertices() > 0 &&
    (!material.needAlphaBlendingForMesh(mesh) || /glass/i.test(material.name))
  );
}

/** A ring of points for each ping, with a curtain on it, and a sheet for the veil. */
function frontMesh(scene: Scene) {
  const mesh = setMeshRole(new Mesh("sensor-ping-front", scene), "effect"),
    places: number[] = [],
    uvs: number[] = [],
    indices: number[] = [],
    around = 160;
  for (let ping = 0; ping < MOST_PINGS; ping++) {
    const v = places.length / 3;
    places.push(-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1);
    uvs.push(ping, 0, ping, 0, ping, 0, ping, 0);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    const first = v + 4;
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      for (const high of [0, 1]) {
        places.push(Math.cos(a), high, Math.sin(a));
        uvs.push(ping, 1);
      }
      if (!i) continue;
      const w = first + i * 2;
      indices.push(w - 2, w - 1, w, w, w - 1, w + 1);
    }
  }
  mesh.setVerticesData("position", places);
  mesh.setVerticesData("uv", uvs);
  mesh.setIndices(indices);
  return mesh;
}
function sheetMesh(scene: Scene) {
  const mesh = setMeshRole(new Mesh("sensor-ping-hologram", scene), "effect");
  mesh.setVerticesData("position", [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  mesh.setIndices([0, 1, 2, 0, 2, 3]);
  return mesh;
}
/** The numbers are worth more than the points: a smaller picture is still a clean hologram. */
const SHARE = { low: 0.5, medium: 0.75, high: 1, ultra: 0.75 } as const;

export function createSensorPings(scene: Scene) {
  const engine = scene.getEngine(),
    caps = engine.getCaps(),
    /** Without such pictures the front and the light in the fog are all there is. */
    able = !!caps.textureHalfFloatRender,
    axes = createViewAxes(),
    fog = pingFogOf(scene);
  let made: ReturnType<typeof make> | undefined,
    warmed = false,
    lookAt = -Infinity,
    drawing = false,
    lastSize = "";
  const dressed = new Map<Mesh, ShaderMaterial>();

  function make() {
    const front = frontMesh(scene),
      sheet = sheetMesh(scene);
    for (const mesh of [front, sheet]) {
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.setEnabled(false);
    }
    front.alphaIndex = AREA_FOG_ORDER + 0.5;
    sheet.alphaIndex = AREA_FOG_ORDER + 0.4;
    const material = (
      name: string,
      source: { vertexSource: string; fragmentSource: string },
      options: ConstructorParameters<typeof ShaderMaterial>[3],
    ) => {
      const out = new ShaderMaterial(name, scene, source, options);
      out.backFaceCulling = false;
      return out;
    };
    const clear = (out: ShaderMaterial) => {
      out.alphaMode = Constants.ALPHA_PREMULTIPLIED;
      out.disableDepthWrite = true;
      return out;
    };
    const frontLook = clear(
      material("sensor-ping-front", frontShader, {
        attributes: ["position", "uv"],
        uniforms: [
          ...["world", "viewProjection", "pings", "holds", "hull"],
          ...["hue", "how", "eye"],
        ],
        needAlphaBlending: true,
      }),
    );
    const hologram = able
      ? clear(
          material("sensor-ping-hologram", hologramShader, {
            attributes: ["position"],
            uniforms: [
              ...["eye", "ahead", "right", "up", "pixel", "depthOf"],
              ...[
                "pings",
                "when",
                "holds",
                "count",
                "hue",
                "fogAt",
                "marks",
                "foes",
              ],
            ],
            samplers: ["answers"],
            needAlphaBlending: true,
          }),
        )
      : undefined;
    front.material = frontLook;
    sheet.material = hologram ?? null;
    const looks = LOOKS.map((_, i) =>
        material(`sensor-ping-answer-${i}`, answerShader, {
          attributes: ["position", "normal"],
          uniforms: ["world", "viewProjection", "look"],
        }),
      ),
      target =
        hologram &&
        new RenderTargetTexture(
          "sensor-ping-answers",
          { width: 4, height: 4 },
          scene,
          {
            generateMipMaps: false,
            type: Constants.TEXTURETYPE_HALF_FLOAT,
            format: Constants.TEXTUREFORMAT_RGBA,
            samplingMode: Texture.NEAREST_SAMPLINGMODE,
            generateDepthBuffer: true,
          },
        );
    if (target) {
      target.clearColor = new Color4(0, 0, 0, 0);
      target.renderParticles = target.renderSprites = false;
      target.renderList = [];
      target.wrapU = target.wrapV = Texture.CLAMP_ADDRESSMODE;
      hologram!.setTexture("answers", target);
      hologram!.setArray4("marks", MARKS);
    }
    return { front, sheet, frontLook, hologram, looks, target };
  }
  const undress = () => {
    for (const mesh of dressed.keys())
      if (!mesh.isDisposed()) made?.target?.setMaterialForRendering(mesh);
    dressed.clear();
  };
  /** The meshes of all that answers, each with the look of its kind. */
  function gather(reach: number) {
    const { target, looks } = made!;
    if (!target) return;
    const list: AbstractMesh[] = [],
      seen = new Set<Mesh>();
    for (const [node, answer] of pingAnswers(scene)) {
      if (!node.isEnabled()) continue;
      if (far(node) > reach) continue;
      const look = looks[lookOf(answer)]!;
      const meshes = node.getChildMeshes(false);
      if (node instanceof Mesh || node instanceof InstancedMesh)
        meshes.push(node);
      for (const mesh of meshes) {
        if (!solid(mesh)) continue;
        const source =
          mesh instanceof InstancedMesh ? mesh.sourceMesh : (mesh as Mesh);
        list.push(mesh);
        if (seen.has(source)) continue;
        seen.add(source);
        if (dressed.get(source) === look) continue;
        target.setMaterialForRendering(source, look);
        dressed.set(source, look);
      }
    }
    for (const mesh of dressed.keys())
      if (!seen.has(mesh)) {
        if (!mesh.isDisposed()) target.setMaterialForRendering(mesh);
        dressed.delete(mesh);
      }
    target.renderList = list;
  }
  /** Ships of one model share its look here, so an enemy is known by its place. */
  function findFoes({ hostile, hullOf }: SensorPingFrame) {
    foes.fill(0);
    if (!hostile) return foes;
    [...pingAnswers(scene)]
      .filter(([, { shipId }]) => !!shipId && hostile(shipId))
      .map(
        ([
          {
            position: { x, z },
          },
          { shipId },
        ]) => {
          const hull = hullOf?.(shipId!);
          return {
            x,
            z,
            wide: hull ? Math.hypot(hull.length, hull.width) + 6 : 24,
          };
        },
      )
      .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
      .slice(0, MOST_FOES)
      .forEach(({ x, z, wide }, i) => foes.splice(i * 4, 4, x, z, wide, 0));
    return foes;
  }
  function far(node: TransformNode) {
    const { x, z } = node.position;
    // A station is measured from its middle, and is large.
    return Math.hypot(x, z) - 400;
  }
  function size(camera: Camera) {
    const { target } = made!;
    const share = SHARE[qualityOf(scene).preset],
      width = Math.max(1, Math.round(engine.getRenderWidth() * share)),
      height = Math.max(1, Math.round(engine.getRenderHeight() * share)),
      key = `${width}x${height}`;
    if (target && key !== lastSize) target.resize({ width, height });
    lastSize = key;
    if (target) target.activeCamera = camera;
    return { width, height };
  }
  const pixel = new Vector4(),
    depthOf = new Vector4(),
    fogAt = new Vector4(),
    how = new Vector4(),
    look = new Vector4(),
    hue = new Vector3(),
    at = new Array<number>(MOST_PINGS * 4).fill(0),
    when = new Array<number>(MOST_PINGS * 4).fill(0),
    holds = new Array<number>(MOST_PINGS * 4).fill(0),
    hull = new Array<number>(MOST_PINGS * 4).fill(0),
    foes = new Array<number>(MOST_FOES * 4).fill(0);
  function rest() {
    if (!drawing) return false;
    drawing = false;
    made?.front.setEnabled(false);
    made?.sheet.setEnabled(false);
    const list = scene.customRenderTargets,
      i = made?.target ? list.indexOf(made.target) : -1;
    if (i >= 0) list.splice(i, 1);
    undress();
    if (made?.target) made.target.renderList = [];
    fog.hue[3] = 0;
    fog.fade.fill(0);
    return true;
  }
  const ready = () =>
    !!made &&
    made.frontLook.isReady(made.front) &&
    (!made.hologram || made.hologram.isReady(made.sheet));
  return {
    /** In a quiet moment, a part at a time: the first ping stops no picture. True when all is there. */
    prepare(): boolean {
      if (warmed) return true;
      if (!made) {
        made = make();
        return false;
      }
      if (!ready()) return false;
      const { front, sheet, target, hologram } = made;
      if (target && !drawing) {
        // Once with all that is there, in a picture of a few points: nobody sees it.
        gather(Infinity);
        if (scene.activeCamera) target.activeCamera = scene.activeCamera;
        for (const material of made.looks) material.setVector4("look", look);
        const waits = [...dressed].some(([mesh, m]) => !m.isReady(mesh));
        if (!waits) target.render();
        undress();
        target.renderList = [];
        if (waits) return false;
      }
      enqueueWebGPUPipelinePrewarm(
        scene,
        hologram ? [front, sheet] : [front],
        "scene",
      );
      return (warmed = true);
    },
    /** Every picture. True while something of a ping is drawn. */
    update(f: SensorPingFrame): boolean {
      const camera = scene.activeCamera,
        now = f.hidden
          ? []
          : f.pings
              .flatMap((ping) => {
                const seen = pingAt(ping, f.nowMs);
                return seen ? [{ ping, ...seen }] : [];
              })
              .sort((a, b) => a.ageS - b.ageS)
              .slice(0, MOST_PINGS);
      if (!now.length || !camera) return rest();
      made ??= make();
      const { front, sheet, frontLook, hologram, looks, target } = made,
        calm = f.calm ? 1 : 0,
        plain = qualityOf(scene).preset === "low",
        density = Math.min(1, (f.fog?.density ?? 0) * 1.4),
        tint = pingTint(density > 0.05 ? f.fog!.glow : undefined);
      at.fill(0);
      holds.fill(0);
      hull.fill(0);
      fog.fade.fill(0);
      let reach = 0;
      now.forEach(({ ping, light, front: runs, runsMs, ageS }, i) => {
        const { wholeS, gains } = pingWay(ping),
          glow = glowM(runsMs),
          own = ping.shipId === f.own.shipId,
          size = own
            ? { ...f.own, heading: f.heading }
            : f.hullOf?.(ping.shipId),
          x = ping.x - f.x,
          z = f.y - ping.y;
        reach = Math.max(reach, Math.hypot(x, z) + ping.rangeM);
        at.splice(i * 4, 4, x, z, runs, ping.rangeM);
        when.splice(i * 4, 4, ageS, wholeS, 1 / gains, 0);
        holds.splice(
          ...([i * 4, 4, 0, ping.holdSeconds] as const),
          // The ping of somebody else is a wave that passes; what it finds is told to them.
          own ? 1 : 0.6,
          own ? 1 : 0,
        );
        hull.splice(
          ...([i * 4, 4, size?.length ?? 6, size?.width ?? 4] as const),
          -Math.sin(size?.heading ?? 0),
          -Math.cos(size?.heading ?? 0),
        );
        // The light behind it stays a while after the front has gone out.
        const over = Math.max(
            0,
            1 - Math.max(0, runs - ping.rangeM) / (3.4 * glow),
          ),
          strong = (own ? 1 : 0.75) * (calm ? 0.55 : 1);
        fog.wave.splice(...([i * 4, 4, x, z, runs, glow] as const));
        fog.fade.splice(
          ...([i * 4, 4, light * strong, 0.24 * over * strong] as const),
          (plain ? 0 : 5) * light,
          9 + runs * 0.035,
        );
      });
      fog.hue = [...tint, density > 0.002 ? now.length : 0];
      const picture = size(camera),
        { ahead, right, up } = axes.of(
          camera,
          engine.getRenderWidth() / Math.max(1, engine.getRenderHeight()),
        ),
        high = 2 * up.length(),
        fine = high / Math.max(1, engine.getRenderHeight());
      hue.set(...tint);
      const eye = camera.globalPosition;
      const drawn = now.map(({ light }) => light),
        frontHolds = holds.map((v, i) =>
          i % 4 === 2 ? v * (drawn[i >> 2] ?? 0) : v,
        );
      frontLook.setArray4("pings", at);
      frontLook.setArray4("holds", frontHolds);
      frontLook.setArray4("hull", hull);
      frontLook.setVector3("hue", hue);
      frontLook.setVector3("eye", eye);
      frontLook.setVector4(
        "how",
        how.set(plain ? 1 : 0, calm, fine, ahead.y > -0.35 ? 1 : 0),
      );
      const lit = drawn.some((light) => light > 0.001);
      if (hologram && target) {
        if (f.nowMs - lookAt > LOOK_AGAIN_MS || f.nowMs < lookAt || !drawing) {
          lookAt = f.nowMs;
          gather(reach);
        }
        looks.forEach((material, i) =>
          material.setVector4(
            "look",
            look.set(i, high / picture.height, 0, 0).clone(),
          ),
        );
        const m = camera.getProjectionMatrix().m,
          half = (engine as { isNDCHalfZRange?: boolean }).isNDCHalfZRange;
        hologram.setVector3("eye", eye);
        hologram.setVector3("ahead", ahead);
        hologram.setVector3("right", right);
        hologram.setVector3("up", up);
        hologram.setVector4(
          "pixel",
          pixel.set(
            ...([1 / picture.width, 1 / picture.height] as const),
            fine,
            high / picture.height,
          ),
        );
        hologram.setVector4(
          "depthOf",
          depthOf.set(
            ...([m[10]! / m[11]!, m[14]!] as const),
            half ? 1 : 0.5,
            half ? 0 : 0.5,
          ),
        );
        hologram.setArray4("pings", at);
        hologram.setArray4("when", when);
        hologram.setArray4("holds", holds);
        hologram.setArray4("foes", findFoes(f));
        hologram.setFloat("count", now.length);
        hologram.setVector3("hue", hue);
        hologram.setVector4(
          "fogAt",
          fogAt.set(
            (f.fog?.clearM ?? 100) * 0.6,
            Math.max(60, (f.fog?.reachM ?? 400) * 0.8),
            density,
            calm,
          ),
        );
        if (!drawing) scene.customRenderTargets.push(target);
        sheet.setEnabled(target.renderList!.length > 0);
      }
      front.setEnabled(lit);
      drawing = true;
      return true;
    },
    /** How long after `startMs` the last of it is gone (ms). */
    lastsMs: (ping: SensorPing) => pingEndsS(ping) * 1000,
    /** For checks: what is drawn now. */
    get state() {
      return {
        drawing,
        warmed,
        answers: made?.target?.renderList?.length ?? 0,
      };
    },
    dispose() {
      rest();
      made?.front.dispose();
      made?.sheet.dispose();
      made?.frontLook.dispose();
      made?.hologram?.dispose();
      for (const material of made?.looks ?? []) material.dispose();
      made?.target?.dispose();
      made = undefined;
    },
  };
}
