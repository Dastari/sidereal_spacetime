import { shaderBudget } from "../shader-budget";
import { useNativeShaders } from "../native-shaders";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";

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
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { AREA_FOG_ORDER } from "../environment/area-fog";
import { createViewAxes } from "../environment/jump-wave-pass";
import { setMeshRole } from "../mesh-roles";
import { qualityOf } from "../quality-presets";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
} from "../webgpu-pipeline-prewarm";
import {
  PING_KINDS,
  pingAnswers,
  pingAnswersRevision,
  type PingAnswer,
} from "./answers";
import { glowM, pingFogOf } from "./fog";
import {
  answerShader,
  answerShaderWGSL,
  frontShader,
  frontShaderWGSL,
  hologramShader,
  hologramShaderWGSL,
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
/** How many things a quiet picture prepares. */
const WARM_AT_ONCE = 16;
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

/** What stands there itself: no glass, no glow, nobody in a suit. */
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
    !material.needAlphaBlendingForMesh(mesh)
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
    steps: Iterator<void> | undefined,
    warmed = false,
    lookAt = -Infinity,
    drawing = false,
    gateFrames = 0,
    gateStartedMs: number | undefined,
    lastSize = "";
  const MAX_PING_GATE_FRAMES = 12;
  const MAX_PING_GATE_MS = 150;
  const MAX_WARM_PIPELINE_WAIT = 60;
  const dressed = new Map<Mesh, ShaderMaterial>();
  const warmedAnswers = new WeakSet<Mesh>();
  const scannedRoots = new WeakSet<TransformNode>();
  const disabledRoots = new Set<TransformNode>();
  const dirtyRoots = new Set<TransformNode>();
  type ChildSnap = { len: number; last: Node | undefined };
  type ChildWatch = {
    enabled: Observer<boolean> | null;
    dispose: Observer<Node> | null;
  };
  type RootWatch = {
    enabled: Observer<boolean> | null;
    dispose: Observer<Node> | null;
    containers: Map<Node, ChildSnap>;
    disabledChildren: Map<AbstractMesh, ChildWatch>;
  };
  const watchedRoots = new Map<TransformNode, RootWatch>();
  const directChildren = (node: Node) =>
    (node as unknown as { _children?: Node[] | null })._children ?? undefined;
  const snapChildren = (node: Node): ChildSnap => {
    const kids = directChildren(node);
    const len = kids?.length ?? 0;
    return { len, last: len ? kids![len - 1] : undefined };
  };
  const invalidateRoot = (root: TransformNode) => {
    scannedRoots.delete(root);
    dirtyRoots.add(root);
  };
  const clearDisabledChildren = (watch: RootWatch) => {
    for (const [mesh, w] of watch.disabledChildren) {
      if (w.enabled)
        mesh.onEffectiveEnabledStateChangedObservable.remove(w.enabled);
      if (w.dispose) mesh.onDisposeObservable.remove(w.dispose);
    }
    watch.disabledChildren.clear();
  };
  const unwatchRoot = (root: TransformNode) => {
    const watch = watchedRoots.get(root);
    if (!watch) return;
    if (watch.enabled)
      root.onEffectiveEnabledStateChangedObservable.remove(watch.enabled);
    if (watch.dispose) root.onDisposeObservable.remove(watch.dispose);
    clearDisabledChildren(watch);
    watchedRoots.delete(root);
    dirtyRoots.delete(root);
    disabledRoots.delete(root);
    scannedRoots.delete(root);
  };
  const ensureWatch = (root: TransformNode): RootWatch => {
    let watch = watchedRoots.get(root);
    if (watch) return watch;
    watch = {
      enabled: null,
      dispose: null,
      containers: new Map(),
      disabledChildren: new Map(),
    };
    watch.enabled = root.onEffectiveEnabledStateChangedObservable.add(
      (enabled) => {
        if (enabled) invalidateRoot(root);
        else scannedRoots.delete(root);
      },
    );
    watch.dispose = root.onDisposeObservable.addOnce(() => unwatchRoot(root));
    watchedRoots.set(root, watch);
    return watch;
  };
  const recordScannedRoot = (
    root: TransformNode,
    meshes: readonly AbstractMesh[],
  ) => {
    const watch = ensureWatch(root);
    clearDisabledChildren(watch);
    watch.containers.clear();
    watch.containers.set(root, snapChildren(root));
    for (const child of root.getChildTransformNodes(false))
      if (!child.isDisposed()) watch.containers.set(child, snapChildren(child));
    for (const mesh of meshes) {
      if (mesh.isDisposed()) continue;
      if (directChildren(mesh)?.length)
        watch.containers.set(mesh, snapChildren(mesh));
      if (!mesh.isEnabled()) {
        const w: ChildWatch = { enabled: null, dispose: null };
        w.enabled = mesh.onEffectiveEnabledStateChangedObservable.add(
          (enabled) => {
            if (!enabled) return;
            if (w.enabled)
              mesh.onEffectiveEnabledStateChangedObservable.remove(w.enabled);
            if (w.dispose) mesh.onDisposeObservable.remove(w.dispose);
            watch.disabledChildren.delete(mesh);
            invalidateRoot(root);
          },
        );
        w.dispose = mesh.onDisposeObservable.addOnce(() => {
          if (w.enabled)
            mesh.onEffectiveEnabledStateChangedObservable.remove(w.enabled);
          watch.disabledChildren.delete(mesh);
        });
        watch.disabledChildren.set(mesh, w);
      }
    }
    scannedRoots.add(root);
    dirtyRoots.delete(root);
    disabledRoots.delete(root);
  };
  let scannedRevision = -1;
  let lastRootNodesLen = scene.rootNodes.length;
  let meshAdded = true;
  const meshAddedObserver = scene.onNewMeshAddedObservable.add(() => {
    meshAdded = true;
  });
  let pendingWarm: AbstractMesh[] = [];
  let pendingWarmWaited = 0;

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
    const native = useNativeShaders(scene);
    const shaderLanguage = native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
    const material = (
      name: string,
      source: string | { vertexSource: string; fragmentSource: string },
      options: ConstructorParameters<typeof ShaderMaterial>[3],
    ) => {
      const out = new ShaderMaterial(name, scene, source, {
        ...options,
        shaderLanguage,
      });
      out.backFaceCulling = false;
      return out;
    };
    const clear = (out: ShaderMaterial) => {
      out.alphaMode = Constants.ALPHA_PREMULTIPLIED;
      out.disableDepthWrite = true;
      return out;
    };
    const frontLook = clear(
      material("sensor-ping-front", native ? frontShaderWGSL : frontShader, {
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
          material(
            "sensor-ping-hologram",
            native ? hologramShaderWGSL : hologramShader,
            {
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
            },
          ),
        )
      : undefined;
    front.material = frontLook;
    sheet.material = hologram ?? null;
    const answer = native ? answerShaderWGSL : answerShader;
    const name = "siderealPingAnswer";
    Effect.RegisterShader(
      name,
      answer.fragmentSource,
      answer.vertexSource,
      shaderLanguage,
    );
    // ShaderMaterial adds a colour attribute whenever the source mesh has it.
    // The answer pass reads only position and normal. Share the three effects
    // prepared below without touching the mesh or its ordinary material.
    const resolveAnswer: ShaderMaterial["customShaderNameResolve"] = (
      _name,
      _uniforms,
      _buffers,
      _samplers,
      defines,
      attributes,
    ) => {
      if (Array.isArray(defines) && attributes) {
        const flag = defines.indexOf("#define VERTEXCOLOR");
        const color = attributes.indexOf("color");
        if (flag >= 0 && color >= 0) {
          defines.splice(flag, 1);
          attributes.splice(color, 1);
        }
      }
      return name;
    };
    const looks = LOOKS.map((_, i) => {
      const out = material(`sensor-ping-answer-${i}`, name, {
        attributes: ["position", "normal"],
        uniforms: ["world", "viewProjection", "look"],
      });
      out.customShaderNameResolve = resolveAnswer;
      return out;
    });
    const target =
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
  function rest(force = false) {
    if (!force && !drawing && gateFrames === 0) return false;
    const wasDrawing = drawing;
    drawing = false;
    gateFrames = 0;
    gateStartedMs = undefined;
    pendingWarm = [];
    pendingWarmWaited = 0;
    made?.front.setEnabled(false);
    made?.sheet.setEnabled(false);
    const list = scene.customRenderTargets,
      i = made?.target ? list.indexOf(made.target) : -1;
    if (i >= 0) list.splice(i, 1);
    undress();
    if (made?.target) made.target.renderList = [];
    fog.hue[3] = 0;
    fog.fade.fill(0);
    return wasDrawing;
  }
  // Synchronous WebGL can report ready on the very call that built the
  // program. Yield before trying another variant or drawing the samples.
  const budget = shaderBudget(scene);
  const prepared = (material: ShaderMaterial, mesh: Mesh, copies = false) =>
    !budget.built() && material.isReady(mesh, copies) && !budget.built();
  const ready = () =>
    !!made &&
    prepared(made.frontLook, made.front) &&
    (!made.hologram || prepared(made.hologram, made.sheet));
  /** A thing of each sort that Babylon has a shader of its own for: alone, a copy, and many in one. */
  function samples(look: ShaderMaterial, includeCompact = false) {
    const makeSample = (name: string, compact: boolean) => {
      const mesh = setMeshRole(
        new Mesh(`ping-sample-${name}`, scene),
        "effect",
      );
      mesh.setVerticesData("position", new Array(9).fill(0));
      if (compact) {
        mesh.setVerticesBuffer(
          new VertexBuffer(
            engine,
            new Int16Array(12),
            VertexBuffer.NormalKind,
            false,
            true,
            8,
            false,
            0,
            3,
            VertexBuffer.SHORT,
            true,
            true,
          ),
        );
      } else {
        mesh.setVerticesData("normal", new Array(9).fill(0));
      }
      mesh.setIndices([0, 1, 2]);
      mesh.material = look;
      return mesh;
    };
    const alone = makeSample("alone", false);
    const model = makeSample("model", false);
    const many = makeSample("many", false);
    model.isVisible = false;
    many.thinInstanceAdd(Matrix.Identity());
    const owned: Mesh[] = [alone, model, many];
    const shown: AbstractMesh[] = [
      alone,
      model.createInstance("ping-sample-copy"),
      many,
    ];
    let compactAlone: Mesh | undefined;
    let compactFade: Mesh | undefined;
    let compactMany: Mesh | undefined;
    if (includeCompact) {
      compactAlone = makeSample("compact-alone", true);
      compactFade = makeSample("compact-fade", true);
      compactFade.visibility = 0.5;
      compactMany = makeSample("compact-many", true);
      compactMany.thinInstanceAdd(Matrix.Identity());
      owned.push(compactAlone, compactFade, compactMany);
      shown.push(compactAlone, compactFade, compactMany);
    }
    for (const mesh of shown) {
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.setEnabled(false);
    }
    return {
      meshes: shown,
      ready: () =>
        prepared(look, alone) &&
        prepared(look, model, true) &&
        prepared(look, many, true) &&
        (!compactAlone || prepared(look, compactAlone)) &&
        (!compactFade || prepared(look, compactFade)) &&
        (!compactMany || prepared(look, compactMany, true)),
      show: () => {
        for (const mesh of shown) mesh.setEnabled(true);
        return shown;
      },
      dispose: () => owned.forEach((mesh) => mesh.dispose()),
    };
  }
  /** Each step is one picture. Nothing of it is seen. */
  function* warmUp(): Generator<void, void> {
    made ??= make();
    yield;
    while (!ready()) yield;
    const { front, sheet, target, hologram, looks } = made;
    const prewarm = getWebGPUPipelinePrewarm(scene);
    if (prewarm?.supported) {
      // On WebGPU, compile all five sensor-ping pipelines asynchronously without
      // synchronous warmup draws (target.render() or toggling front/sheet enabled).
      const mainMeshes = hologram ? [front, sheet] : [front];
      prewarm.ensureMeshReady(mainMeshes, "scene");
      if (target) {
        for (const material of looks) material.setVector4("look", look);
        if (scene.activeCamera) target.activeCamera = scene.activeCamera;
        const each = samples(looks[0]!, true);
        try {
          while (!each.ready()) yield;
          for (
            let wait = 0;
            wait < MAX_WARM_PIPELINE_WAIT &&
            !prewarm.ensureTargetReady(each.meshes, target, "scene");
            wait++
          ) {
            yield;
          }
        } finally {
          each.dispose();
        }
        yield;
        // Also warm real scene answer meshes asynchronously with their pass override material.
        for (let from = 0; ; from += WARM_AT_ONCE) {
          gather(Infinity);
          const some = target.renderList!.slice(from, from + WARM_AT_ONCE);
          try {
            if (some.length) {
              let settled = false;
              for (let wait = 0; wait < MAX_WARM_PIPELINE_WAIT; wait++) {
                if (prewarm.ensureTargetReady(some, target, "scene")) {
                  settled = true;
                  break;
                }
                yield;
              }
              if (settled) {
                for (const mesh of some) {
                  const source =
                    mesh instanceof InstancedMesh
                      ? mesh.sourceMesh
                      : (mesh as Mesh);
                  warmedAnswers.add(source);
                }
              }
            }
          } finally {
            undress();
            target.renderList = [];
          }
          if (!some.length) {
            scannedRevision = pingAnswersRevision(scene);
            meshAdded = false;
            lastRootNodesLen = scene.rootNodes.length;
            disabledRoots.clear();
            dirtyRoots.clear();
            for (const [node] of pingAnswers(scene)) {
              ensureWatch(node);
              if (node.isEnabled()) {
                const meshes = node.getChildMeshes(false);
                if (node instanceof Mesh || node instanceof InstancedMesh)
                  meshes.push(node);
                recordScannedRoot(node, meshes);
              } else {
                scannedRoots.delete(node);
                disabledRoots.add(node);
              }
            }
            break;
          }
          yield;
        }
      }
      for (
        let wait = 0;
        wait < MAX_WARM_PIPELINE_WAIT &&
        !prewarm.ensureMeshReady(mainMeshes, "scene");
        wait++
      ) {
        yield;
      }
      return;
    }
    if (target) {
      for (const material of looks) material.setVector4("look", look);
      if (scene.activeCamera) target.activeCamera = scene.activeCamera;
      const each = samples(looks[0]!);
      while (!each.ready()) yield;
      target.renderList = each.show();
      target.render();
      each.dispose();
      target.renderList = [];
      yield;
      // Then once with all that is there, some at a time, in a picture of a few points.
      for (let from = 0; ; from += WARM_AT_ONCE) {
        gather(Infinity);
        const some = target.renderList!.slice(from, from + WARM_AT_ONCE);
        target.renderList = some;
        if (some.length && scene.activeCamera) {
          target.activeCamera = scene.activeCamera;
          target.render();
        }
        undress();
        target.renderList = [];
        if (!some.length) break;
        yield;
      }
    }
    // The ring without light and the sheet over an empty picture draw nothing, but the graphics card builds
    // what it needs for them with the first use.
    for (const name of ["pings", "holds", "hull"])
      made.frontLook.setArray4(name, new Array(MOST_PINGS * 4).fill(0));
    hologram?.setFloat("count", 0);
    front.setEnabled(true);
    yield;
    front.setEnabled(false);
    if (hologram) {
      sheet.setEnabled(true);
      yield;
      sheet.setEnabled(false);
    }
    enqueueWebGPUPipelinePrewarm(
      scene,
      hologram ? [front, sheet] : [front],
      "scene",
    );
  }
  return {
    /** In a quiet moment, one small step a picture: the first ping then has nothing new to build. At the helm the
     * picture of numbers gets its full size too, as long as nobody pings it takes only memory. True when all is there. */
    prepare(atHelm = false): boolean {
      if (drawing || gateFrames > 0) return false;
      if (!warmed) {
        steps ??= warmUp();
        warmed = !!steps.next().done;
      } else {
        if (atHelm && made?.target && scene.activeCamera) {
          const before = lastSize;
          size(scene.activeCamera);
          // Its first use clears all of it, which would else be a part of the first ping.
          if (before !== lastSize) {
            made.target.renderList = [];
            made.target.render();
          }
        }
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (prewarm?.supported && made?.target) {
          const { target, looks } = made;
          if (pendingWarm.length) {
            const alive = pendingWarm.filter((m) => !m.isDisposed());
            if (
              !alive.length ||
              prewarm.ensureTargetReady(alive, target, "scene") ||
              ++pendingWarmWaited >= MAX_WARM_PIPELINE_WAIT
            ) {
              for (const mesh of alive) {
                const source =
                  mesh instanceof InstancedMesh
                    ? mesh.sourceMesh
                    : (mesh as Mesh);
                warmedAnswers.add(source);
              }
              undress();
              pendingWarm = [];
              pendingWarmWaited = 0;
            }
          } else {
            const rev = pingAnswersRevision(scene);
            for (const node of [...disabledRoots]) {
              if (node.isDisposed()) unwatchRoot(node);
              else if (node.isEnabled()) {
                disabledRoots.delete(node);
                invalidateRoot(node);
              }
            }
            for (const [root, watch] of [...watchedRoots]) {
              if (root.isDisposed()) {
                unwatchRoot(root);
                continue;
              }
              if (dirtyRoots.has(root) || disabledRoots.has(root)) continue;
              for (const [container, snap] of watch.containers) {
                if (container.isDisposed()) {
                  invalidateRoot(root);
                  break;
                }
                const kids = directChildren(container);
                const len = kids?.length ?? 0;
                const last = len ? kids![len - 1] : undefined;
                if (len !== snap.len || last !== snap.last) {
                  invalidateRoot(root);
                  break;
                }
              }
            }
            const rootNodesChanged =
              scene.rootNodes.length !== lastRootNodesLen;
            if (
              meshAdded ||
              rev !== scannedRevision ||
              dirtyRoots.size > 0 ||
              rootNodesChanged
            ) {
              const scanAll = meshAdded || rootNodesChanged;
              const fresh: AbstractMesh[] = [];
              const seen = new Set<Mesh>();
              let hitCap = false;
              const activeAnswers = pingAnswers(scene);
              for (const [node, answer] of activeAnswers) {
                ensureWatch(node);
                if (!node.isEnabled()) {
                  scannedRoots.delete(node);
                  dirtyRoots.delete(node);
                  disabledRoots.add(node);
                  continue;
                }
                if (!scanAll && scannedRoots.has(node) && !dirtyRoots.has(node))
                  continue;
                const lookMat = looks[lookOf(answer)]!;
                const meshes = node.getChildMeshes(false);
                if (node instanceof Mesh || node instanceof InstancedMesh)
                  meshes.push(node);
                let nodeCapped = false;
                for (const mesh of meshes) {
                  if (!solid(mesh)) continue;
                  const source =
                    mesh instanceof InstancedMesh
                      ? mesh.sourceMesh
                      : (mesh as Mesh);
                  if (warmedAnswers.has(source) || seen.has(source)) continue;
                  seen.add(source);
                  target.setMaterialForRendering(source, lookMat);
                  dressed.set(source, lookMat);
                  fresh.push(mesh);
                  if (fresh.length >= WARM_AT_ONCE) {
                    nodeCapped = true;
                    hitCap = true;
                    break;
                  }
                }
                if (!nodeCapped) recordScannedRoot(node, meshes);
                if (hitCap) break;
              }
              if (!hitCap) {
                meshAdded = false;
                lastRootNodesLen = scene.rootNodes.length;
                if (rev !== scannedRevision) {
                  for (const root of [...watchedRoots.keys()])
                    if (!activeAnswers.has(root)) unwatchRoot(root);
                  scannedRevision = rev;
                }
              }
              if (fresh.length) {
                if (prewarm.ensureTargetReady(fresh, target, "scene")) {
                  for (const mesh of fresh) {
                    const source =
                      mesh instanceof InstancedMesh
                        ? mesh.sourceMesh
                        : (mesh as Mesh);
                    warmedAnswers.add(source);
                  }
                  undress();
                } else {
                  pendingWarm = fresh;
                  pendingWarmWaited = 0;
                }
              }
            }
          }
        }
      }
      return warmed;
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
      if (!now.length || !camera) {
        return rest();
      }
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
      const oldestAgeMs = now[now.length - 1]!.ageS * 1000;
      if (gateStartedMs !== undefined && f.nowMs < gateStartedMs) {
        gateStartedMs = undefined;
      }
      const gateWaitedMs =
        gateStartedMs === undefined ? 0 : f.nowMs - gateStartedMs;
      const canGate =
        !drawing &&
        gateFrames < MAX_PING_GATE_FRAMES &&
        oldestAgeMs < MAX_PING_GATE_MS &&
        gateWaitedMs < MAX_PING_GATE_MS;
      if (hologram && target) {
        if (pendingWarm.length) {
          pendingWarm = [];
          pendingWarmWaited = 0;
          undress();
        }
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
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (prewarm?.supported && canGate) {
          const wantSheet = target.renderList!.length > 0;
          const mainMeshes = [
            ...(lit ? [front] : []),
            ...(wantSheet ? [sheet] : []),
          ];
          const mainReady =
            !mainMeshes.length || prewarm.ensureMeshReady(mainMeshes, "eva");
          const answersReady =
            !wantSheet ||
            prewarm.ensureTargetReady(target.renderList!, target, "eva");
          if (!mainReady || !answersReady) {
            gateStartedMs ??= f.nowMs;
            gateFrames++;
            front.setEnabled(false);
            sheet.setEnabled(false);
            fog.hue[3] = 0;
            fog.fade.fill(0);
            return false;
          }
        }
        if (!drawing) scene.customRenderTargets.push(target);
        sheet.setEnabled(target.renderList!.length > 0);
      } else {
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (
          prewarm?.supported &&
          canGate &&
          lit &&
          !prewarm.ensureMeshReady([front], "eva")
        ) {
          gateStartedMs ??= f.nowMs;
          gateFrames++;
          front.setEnabled(false);
          fog.hue[3] = 0;
          fog.fade.fill(0);
          return false;
        }
      }
      gateFrames = 0;
      gateStartedMs = undefined;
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
      scene.onNewMeshAddedObservable.remove(meshAddedObserver);
      for (const root of [...watchedRoots.keys()]) unwatchRoot(root);
      disabledRoots.clear();
      dirtyRoots.clear();
      rest(true);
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
