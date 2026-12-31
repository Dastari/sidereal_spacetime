/**
 * What comes into view fills up dot by dot in half a second, and what leaves goes the same way (#1841).
 * One way for all things: a view hands its node over and says that it arrives, leaves or takes the place
 * of another model of the same thing.
 *
 * How far a thing is there travels in the last number of its world matrix, which is 1 for everything else.
 * All that hangs below the node has the same number, copies on the graphics card too, and all that is
 * made from the main picture (depth, soft shadows) leaves the same dots out. So a fade needs no
 * buffer, no material and no shader of its own, and a thing at rest is drawn as if there was none.
 * The number is off by less than two hundred-thousandths, which moves nothing on the screen.
 */
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { renderRootMeshes, renderRootReady } from "./mesh-readiness";
import { getWebGPUPipelinePrewarm } from "./webgpu-pipeline-prewarm";

/** From nothing to all of it, by the real clock. */
export const APPEAR_MS = 500;
/** One slow picture does not eat the fade. */
const LONGEST_STEP_MS = 100;
/** After this long a model that is still not ready comes in as it is. */
const PATIENCE_MS = 3000;
/** Rows of a new place keep coming for a moment. */
const SETTLE_MS = 1000;

/** Dots of the pattern: eight by eight pixels. */
const DOTS = 64;
/** The smallest step that a 32 bit number near 1 shows on both sides of it. */
const STEP = 2 ** -22;
/** `share` 0 to 1. Of two models with opposite signs one leaves out just the dots that the other shows. */
const written = (share: number, sign: 1 | -1) => {
  const dots = Math.round(share * DOTS);
  return dots >= DOTS ? 1 : 1 + sign * (dots + 1) * STEP;
};
const read = (w: number) => {
  const n = Math.round((w - 1) / STEP);
  return { share: n ? (Math.abs(n) - 1) / DOTS : 1, sign: n < 0 ? -1 : 1 } as {
    share: number;
    sign: 1 | -1;
  };
};
/** What a shader makes of the number to have whole steps. */
export const APPEAR_STEPS = 1 / STEP;
/** How much of a node is drawn, with all that it hangs from: for a lamp that shines beside it. */
export const shareOf = (node: TransformNode) =>
  read(node.getWorldMatrix().m[15]!).share;

/** All below this node can fade: its shaders hold the code from the start. Call before it is first drawn. */
export function canAppear<T extends Pick<Node, "metadata">>(node: T): T {
  node.metadata = { ...node.metadata, appears: true };
  return node;
}
const ROLES = new Set(["remote", "crew"]);
/** Whether it is, or hangs below, something that can fade: a stand-in for it needs the same shader. */
export function appears(mesh: Node) {
  if (mesh.metadata?.appears === false) return false;
  if (ROLES.has(mesh.metadata?.role)) return true;
  for (let node: Node | null = mesh; node; node = node.parent)
    if (node.metadata?.appears) return true;
  return false;
}

/** Hangs below one of two models that take turns, but is part of both: it stays whole while they do. */
export function sharedByModels(node: TransformNode) {
  node.onAfterWorldMatrixUpdateObservable.add(() => {
    const thing = (node.parent as TransformNode | null)?.parent as
        TransformNode | undefined,
      matrix = node.getWorldMatrix(),
      w = thing?.getWorldMatrix().m[15] ?? 1;
    if (matrix.m[15] !== w) matrix.addAtIndex(15, w - matrix.m[15]!);
  });
}

/** Shows one model of a thing in place of another: by a fade, if anybody sees it. Inside of a model that takes
 * turns itself it happens at once: the dots of two such changes do not fill each other. */
export function takeTurns(from?: TransformNode, to?: TransformNode) {
  const fades = to && appearFades(to.getScene());
  if (from?.isEnabled() && to && fades && !fades.still && !fades.within(to)) {
    to.setEnabled(true);
    return fades.swap(from, to, () => from.setEnabled(false));
  }
  for (const node of [from, to]) if (node) fades?.drop(node);
  from?.setEnabled(false);
  to?.setEnabled(true);
}

/** Lines of a shader for the main part of a fragment: `name` says when this pixel of the screen fills up,
 * over 0 to 1. A pixel shows while `name` is under the share that is there. All that opens or fades in dots
 * takes this one order: of two at once on the same thing the smaller share counts, never a mixture. */
export function dotOrder(name: string, language: ShaderLanguage) {
  const gpu = language === ShaderLanguage.WGSL,
    v2 = gpu ? "vec2f" : "vec2",
    at = gpu ? "fragmentInputs.position.xy" : "gl_FragCoord.xy",
    pixel = name + "At",
    // The order in which a block of two by two pixels fills: 0, 2, 3, 1.
    two = (p: string) =>
      `fract(floor(${p}.x) * 0.5 + floor(${p}.y) * floor(${p}.y) * 0.75)`;
  return `
  ${gpu ? `let ${pixel}` : `vec2 ${pixel}`} = ${gpu ? `floor(${at}) % ${v2}(8.0)` : `mod(floor(${at}), 8.0)`};
  ${gpu ? `let ${name}` : `float ${name}`} = ${two(pixel)} + 0.25 * ${two(`(${pixel} * 0.5)`)} + 0.0625 * ${two(`(${pixel} * 0.25)`)} + ${0.5 / DOTS};`;
}

/** Lines for the main part of a fragment: leaves out the dots that are not there yet. `steps` is the last number
 * of the world matrix, less 1, times `APPEAR_STEPS`. For materials with a shader of their own. */
export const leaveOutDots = (steps: string, language: ShaderLanguage) =>
  `if (${steps} != 0.0) {
  ${dotOrder("afDot", language)}
  ${language === ShaderLanguage.WGSL ? "let" : "float"} afShown = (abs(${steps}) - 1.0) / ${DOTS}.0;
  if (${steps} > 0.0) { if (afDot > afShown) { discard; } }
  else if (1.0 - afDot > afShown) { discard; }
}`;

const NAME = "AppearFade";
class AppearFade extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, NAME, 302, { APPEARS: false });
    this.doNotSerialize = true;
    this._enable(true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return NAME;
  }
  override prepareDefines(
    defines: MaterialDefines,
    _scene: Scene,
    mesh: AbstractMesh,
  ) {
    // What opens for the player leaves pixels out anyway: one shader serves it with a fade and without. At
    // rest the number is 1, and nothing is left out.
    defines.APPEARS = appears(mesh) || !!defines.SEE_PLAYER;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL,
      varying = `
#ifdef APPEARS
${gpu ? "varying vAppear: f32;" : "varying float vAppear;"}
#endif
`;
    if (type === "vertex") {
      const [own, copy, out] = gpu
        ? ["mesh.world[3].w", "vertexInputs.world3.w", "vertexOutputs.vAppear"]
        : ["world[3].w", "world3.w", "vAppear"];
      // Read where it comes in: the bones of a body change it on the way.
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        CUSTOM_VERTEX_MAIN_END: `
#ifdef APPEARS
#ifdef INSTANCES
#ifdef THIN_INSTANCES
${out} = (${copy} - 1.0) + (${own} - 1.0);
#else
${out} = ${copy} - 1.0;
#endif
#else
${out} = ${own} - 1.0;
#endif
${out} = ${out} * ${APPEAR_STEPS}.0;
#endif
`,
      };
    }
    if (type !== "fragment") return null;
    const far = gpu ? "fragmentInputs.vAppear" : "vAppear";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef APPEARS
${leaveOutDots(far, language)}
#endif
`,
    };
  }
}

interface Wait {
  ready: () => boolean;
  until?: number;
  over?: boolean;
  /** How far the first step goes, the same for two that take turns. */
  first?: number;
}
interface Fading {
  share: number;
  to: 0 | 1;
  sign: 1 | -1;
  /** Until it can be drawn. The model that it takes the place of waits for the same. */
  waits?: Wait;
  /** Visible meshes temporarily hidden via `isVisible = false` while `waits` holds a share-0 WebGPU node off draw (preserves `layerMask` so lights stay bound during prewarm). */
  heldVisible?: Set<AbstractMesh>;
  /** One of two models that take turns. */
  turns?: boolean;
  /** Runs once when nothing is left of it. */
  gone?: () => void;
}
export type AppearFades = ReturnType<typeof createAppearFades>;
const all = new WeakMap<Scene, AppearFades>();
/** The fades of a scene. A scene without them, such as an editor, shows and hides everything at once. */
export const appearFades = (scene: Scene) => all.get(scene);

const drawable = (
  node: TransformNode,
  heldVisible?: ReadonlySet<AbstractMesh>,
) => {
  const meshes = renderRootMeshes(node, false);
  if (heldVisible?.size) {
    for (const mesh of heldVisible) {
      if (
        !mesh.isDisposed() &&
        mesh.visibility > 0 &&
        mesh.getTotalVertices() > 0 &&
        !meshes.includes(mesh)
      ) {
        meshes.push(mesh);
      }
    }
  }
  if (
    node instanceof AbstractMesh &&
    (node.isVisible || heldVisible?.has(node)) &&
    node.visibility > 0 &&
    node.getTotalVertices() > 0 &&
    !meshes.includes(node)
  ) {
    meshes.push(node);
  }
  if (heldVisible?.size) {
    for (let i = 0; i < meshes.length; i++) {
      if (!meshes[i]!.isReady(true)) return false;
    }
  } else if (
    !renderRootReady(node, false, true) ||
    (node instanceof AbstractMesh &&
      node.getTotalVertices() > 0 &&
      !node.isReady(true))
  ) {
    return false;
  }
  const prewarm = getWebGPUPipelinePrewarm(node.getScene());
  if (!prewarm?.supported) return true;
  return !meshes.length || prewarm.ensureMeshReady(meshes, "eva");
};

/** Call before the scene's first material is made. Until some time after `start` all is there at once. */
export function createAppearFades(scene: Scene) {
  // Registered per process, so other scenes are left alone.
  RegisterMaterialPlugin(NAME, (material) =>
    all.has(material.getScene()) &&
    /^(PBR|Standard)Material$/.test(material.getClassName())
      ? new AppearFade(material)
      : null,
  );
  const fading = new Map<TransformNode, Fading>();
  /** For so long nothing fades. */
  let still = Infinity,
    last: number | undefined;
  // Fixed by distance each frame. The ordinary arrival, retirement and
  // model exchange remain independent, so they can reverse in the mist.
  const limits = new WeakMap<TransformNode, number>();
  /** Children have the number of their parent already when their own is written. */
  const write = (node: TransformNode) => {
    const own = fading.get(node);
    const matrix = node.getWorldMatrix(),
      { share, sign } = read(matrix.m[15]!),
      now = written(
        share * (own?.share ?? 1) * (limits.get(node) ?? 1),
        own && own.share < 1 ? own.sign : sign,
      );
    if (matrix.m[15] !== now) matrix.addAtIndex(15, now - matrix.m[15]!);
  };
  const holdWaitingDraw = (node: TransformNode, own: Fading) => {
    if (
      own.share !== 0 ||
      !own.waits ||
      own.waits.over ||
      !getWebGPUPipelinePrewarm(scene)?.supported
    ) {
      return;
    }
    const held = (own.heldVisible ??= new Set());
    const hide = (mesh: AbstractMesh) => {
      if (mesh.isDisposed() || !mesh.isVisible || held.has(mesh)) return;
      held.add(mesh);
      mesh.isVisible = false;
    };
    if (node instanceof AbstractMesh) hide(node);
    const children = node.getChildMeshes();
    for (let i = 0; i < children.length; i++) hide(children[i]!);
  };
  const releaseWaitingDraw = (own: Fading) => {
    const held = own.heldVisible;
    if (!held) return;
    own.heldVisible = undefined;
    for (const mesh of held) {
      if (!mesh.isDisposed()) mesh.isVisible = true;
    }
  };
  const watch = (node: TransformNode, own: Fading) => {
    fading.set(node, own);
    if (!limits.has(node)) node.onAfterWorldMatrixUpdateObservable.add(write);
    node.onDisposeObservable.addOnce(forget);
    holdWaitingDraw(node, own);
    // At once: its lamps and shadow are read before the picture is drawn.
    node.computeWorldMatrix(true);
    node.markAsDirty();
  };
  function forget(node: Node) {
    const own = node as TransformNode;
    const prev = fading.get(own);
    if (!prev) return;
    fading.delete(own);
    releaseWaitingDraw(prev);
    if (!limits.has(own))
      own.onAfterWorldMatrixUpdateObservable.removeCallback(write);
    own.onDisposeObservable.removeCallback(forget);
    if (!own.isDisposed()) own.markAsDirty();
  }
  /** Below something of which less than half shows. */
  const faint = (node: TransformNode) => {
    for (let up = node.parent; up; up = up.parent)
      if ((fading.get(up as TransformNode)?.share ?? 1) < 0.5) return true;
    return false;
  };
  const fades = {
    /** It comes into view, as soon as it can be drawn; until then nothing of it shows. One that was leaving
     * turns round where it is. */
    arrive(node: TransformNode, ready?: () => boolean) {
      const own = fading.get(node);
      if (own) {
        own.to = 1;
        own.gone = undefined;
        if (own.share) {
          own.waits = undefined;
          releaseWaitingDraw(own);
        }
      } else if (!still) {
        const entry: Fading = {
          share: 0,
          to: 1,
          sign: 1,
          waits: {
            ready: ready ?? (() => drawable(node, entry.heldVisible)),
          },
        };
        watch(node, entry);
      }
    },
    /** It goes out of view. `gone` runs once, when nothing of it is left. */
    leave(node: TransformNode, gone: () => void) {
      const own = fading.get(node);
      if (still || own?.share === 0) {
        forget(node);
        gone();
      } else if (own) {
        own.to = 0;
        own.waits = undefined;
        releaseWaitingDraw(own);
        own.gone = gone;
      } else watch(node, { share: 1, to: 0, sign: 1, gone });
    },
    /** One model takes the place of another, as soon as it can be drawn. Each shows the dots that the other
     * leaves out. To turn round, say it with the two the other way about. */
    swap(
      from: TransformNode,
      to: TransformNode,
      gone: () => void,
      ready?: () => boolean,
      keepPartial = false,
    ) {
      const old = fading.get(from),
        back = fading.get(to);
      if (old && back) {
        fades.arrive(to);
        fades.leave(from, gone);
      } else if (still || (old && !keepPartial)) {
        // One that comes or goes itself hands on how far it is.
        forget(from);
        if (old && !back) watch(to, old);
        gone();
      } else if (old?.share === 0) {
        // Nothing of the first picture showed. Wait for the new one itself.
        forget(from);
        fades.arrive(to, ready);
        gone();
      } else {
        // A change inside of them comes to its end first.
        let toEntry: Fading | undefined;
        const checkReady = ready ?? (() => drawable(to, toEntry?.heldVisible));
        const waits: Wait = {
          ready: () =>
            checkReady() &&
            ![...fading].some(
              ([node, own]) =>
                own.turns &&
                (node.isDescendantOf(from) || node.isDescendantOf(to)),
            ),
        };
        // A rock can change shape while it is still coming into view. Keep
        // the dots it already has, and give the new shape the opposite set.
        toEntry = {
          share: 0,
          to: 1,
          sign: old?.sign === 1 ? -1 : 1,
          turns: true,
          waits,
        };
        watch(to, toEntry);
        if (old) Object.assign(old, { to: 0, turns: true, waits, gone });
        else
          watch(from, { share: 1, to: 0, sign: -1, turns: true, waits, gone });
      }
    },
    /** All of it shows, or it has gone some other way. */
    drop: forget as (node: TransformNode) => void,
    fades: (node: TransformNode) => fading.has(node),
    /** How much of it is there: for what a thing does to the picture without being drawn, such as its shadow
     * in the light of a lamp. */
    share: (node: TransformNode) =>
      (fading.get(node)?.share ?? 1) * (limits.get(node) ?? 1),
    limit(node: TransformNode, value: number) {
      const next = Math.round(Math.max(0, Math.min(1, value)) * DOTS) / DOTS;
      const held = limits.get(node);
      if ((held ?? 1) === next) return;
      if (next === 1) {
        limits.delete(node);
        if (!fading.has(node))
          node.onAfterWorldMatrixUpdateObservable.removeCallback(write);
      } else {
        if (held === undefined && !fading.has(node))
          node.onAfterWorldMatrixUpdateObservable.add(write);
        limits.set(node, next);
      }
      node.markAsDirty();
    },
    leaving: (node: TransformNode) => fading.get(node)?.to === 0,
    /** Below a model that takes turns with another one. */
    within(node: TransformNode) {
      for (let up = node.parent; up; up = up.parent)
        if (fading.get(up as TransformNode)?.turns) return true;
      return false;
    },
    /** Once a frame, before the picture. Says whether something changed. */
    step(nowMs: number) {
      const passed = Math.max(
          0,
          Math.min(LONGEST_STEP_MS, nowMs - (last ?? nowMs)),
        ),
        way = still ? 1 : passed / APPEAR_MS;
      last = nowMs;
      still = Math.max(0, still - passed);
      if (!fading.size) return false;
      for (const [node, own] of [...fading]) {
        // Another one that is gone may have taken it along.
        if (fading.get(node) !== own) continue;
        const { waits } = own;
        let step = way;
        if (waits) {
          waits.until ??= nowMs + PATIENCE_MS;
          waits.over ||= way === 1 || nowMs >= waits.until || waits.ready();
          if (!waits.over) {
            holdWaitingDraw(node, own);
            continue;
          }
          releaseWaitingDraw(own);
          // The dots of a thing that only begins to show hide the change to its better model.
          step = waits.first ??= own.turns && faint(node) ? 1 : way;
          own.waits = undefined;
        }
        own.share = own.to
          ? Math.min(1, own.share + step)
          : Math.max(0, own.share - step);
        if (own.share !== own.to) node.markAsDirty();
        else {
          forget(node);
          own.gone?.();
        }
      }
      return true;
    },
    /** The first picture stands, or the player is somewhere else at once: what is there or gone already
     * shows no fade. */
    settle: () => void (still = SETTLE_MS),
    /** Nothing fades now. */
    get still() {
      return still > 0;
    },
    get count() {
      return fading.size;
    },
    dispose() {
      for (const node of [...fading.keys()]) forget(node);
      all.delete(scene);
    },
  };
  all.set(scene, fades);
  return fades;
}

/** The same for things that are only copies of a shape on the graphics card: by their ids, with the number
 * for the matrix of each copy. */
export function createCopyFades(scene: Scene) {
  const nodes = new Map<string, TransformNode>(),
    fades = appearFades(scene);
  const nodeOf = (id: string) => {
    let node = nodes.get(id);
    if (!node) {
      nodes.set(id, (node = new TransformNode("fade:" + id, scene)));
      node.onDisposeObservable.addOnce(() => nodes.delete(id));
    }
    return node;
  };
  return {
    arrive(id: string, ready: () => boolean) {
      if (fades && (!fades.still || nodes.has(id)))
        fades.arrive(nodeOf(id), ready);
    },
    /** False: it goes at once. */
    leave(id: string, gone: () => void) {
      if (!fades || fades.still) return false;
      if (!nodes.has(id) || !fades.leaving(nodeOf(id)))
        fades.leave(nodeOf(id), () => {
          nodes.get(id)?.dispose();
          gone();
        });
      return true;
    },
    share: (id: string) => {
      const node = nodes.get(id);
      return node ? (node.computeWorldMatrix(), shareOf(node)) : 1;
    },
    /** Writes it into the matrix of a copy. */
    mark(id: string, matrix: Matrix) {
      const node = nodes.get(id);
      if (!node) return;
      const w = node.computeWorldMatrix().m[15]!;
      if (w !== 1) matrix.addAtIndex(15, w - matrix.m[15]!);
      else if (!fades!.fades(node)) node.dispose();
    },
    dispose() {
      for (const node of [...nodes.values()]) node.dispose();
    },
  };
}
