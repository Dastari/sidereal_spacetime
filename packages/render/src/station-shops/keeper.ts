/**
 * The person behind a shop's counter (#490): the crew body in work clothes, put
 * in one standing pose and baked, so that a shop's staff cost two draws and
 * no animation. For a player close by, `wake` gives the same person a body that
 * moves (#877).
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CrewAppearance } from "../crew/appearance";
import type { VoxelCrewUse } from "../crew/crew-use";
import {
  type NpcLook,
  shopFigureLook,
} from "@sidereal/content/station-shop-keepers";
import { createVoxelCrewVisual } from "../crew/voxel-crew";
import { createVoxelCrewOutfit } from "../crew/voxel-crew-outfit";
import { prepareShopPaints } from "./prepare";
import { type LivingBody, livingBody } from "../station-people/body";
import { wearClothes } from "../station-people/worn-clothes";
import { pointsOf, replacePoints } from "../compact-geometry";
import {
  addFarVersion,
  makeFarForJoining,
  plainerVersion,
} from "../screen-detail";
import { framePassed } from "../mesh-readiness";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { bake, type Finishes, painted, still } from "./bake";
import { type FacePicture, paintedFace } from "./painted-face";

type Look = CrewAppearance & Pick<NpcLook, "wear"> & { figure?: true };
/** A dressed body has 9,000 triangles and stands 80 dots high on the screen. */
const FAR_TRIANGLES = 2400;
/** The crew body looks to -Z, a customer stands at +Z. */
const FACING = Matrix.RotationY(Math.PI);
/** The finish of the goods is partly metal. Measured beside a face with a skin of its own (#766). */
const FACE_LIGHTER = 1.22;
const textureOf = (mesh: Mesh) =>
  mesh.material instanceof PBRMaterial ? mesh.material.albedoTexture : null;

export function createShopKeepers(scene: Scene, finishes: Finishes) {
  let disposed = false,
    preparing = false;

  /** Clothes load and the pose settles while the scene draws; the half-dressed
   * body itself is never drawn. */
  function dressed(
    stage: TransformNode,
    done: () => boolean,
    standing = false,
  ) {
    return new Promise<void>((resolve) => {
      const hide = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
        for (const mesh of stage.getChildMeshes(false)) mesh.layerMask = 0;
      });
      let steady = 0,
        waited = 0;
      const watch = scene.onAfterRenderObservable.add(() => {
        steady = done() ? steady + 1 : 0;
        // Clothes that never arrive must not hold the shop up for ever.
        if (steady >= 3 || ++waited > 1800 || disposed) finish();
      });
      const gone = scene.onDisposeObservable.addOnce(() => finish());
      const finish = () => {
        scene.onBeforeActiveMeshesEvaluationObservable.remove(hide);
        scene.onAfterRenderObservable.remove(watch);
        scene.onDisposeObservable.remove(gone);
        resolve();
      };
      // The mannequin has already sampled idle. WebGPU can spend many
      // loading ticks preparing the view without drawing the scene once.
      // Use those ticks for standing people only. Once the scene draws,
      // leave fitting and its timeout to the normal observer above.
      if (standing && scene.getFrameId() === 0) {
        const check = () => {
          if (scene.isDisposed || disposed || scene.getFrameId() !== 0) return;
          if (done()) finish();
          else void framePassed(scene).then(check);
        };
        void framePassed(scene).then(check);
      }
    });
  }

  /** The faces of a body as part of what is baked from it. */
  function facesOf(body: readonly Mesh[], picture?: FacePicture) {
    const [first, ...rest] = body.filter(textureOf).map((mesh) => {
      const data = still(mesh);
      return painted(
        mesh,
        picture ? paintedFace(data, picture, FACE_LIGHTER) : data,
        mesh.computeWorldMatrix(true).multiply(FACING),
      ).part;
    });
    return first && rest.length ? first.merge(rest, true) : first;
  }

  // Once the assets are cached, awaiting them resumes in the same browser
  // task. Give input and drawing a turn between the expensive parts.
  const pause = () => new Promise<void>((done) => setTimeout(done));

  // One body is dressed at a time: a shop full of figures must not stop a frame.
  const line: (() => Promise<void>)[] = [];
  let busy = false;
  async function serve() {
    if (busy) return;
    busy = true;
    for (let next = line.shift(); next; next = line.shift()) {
      await next();
      if (line.length && !disposed) await pause();
    }
    busy = false;
  }
  /** `first`: before all who wait already. */
  const inLine = <T>(work: () => Promise<T | undefined>, first = false) =>
    new Promise<T | undefined>((resolve, reject) => {
      // One that fails must not leave everybody after it undressed.
      const turn = () =>
        (disposed ? Promise.resolve(undefined) : work()).then(resolve, reject);
      if (first) line.unshift(turn);
      else line.push(turn);
      void serve();
    });
  /** The crew body with these clothes on, not drawn yet. */
  async function fit(
    stage: TransformNode,
    look: Look,
    mannequin: boolean,
    seat?: VoxelCrewUse,
    asleep = false,
  ) {
    const crew = await createVoxelCrewVisual(scene, stage, undefined, {
      shared: true,
      mannequin,
    });
    // Clothing takes several pictures. Use that time and the first moving
    // person's actual skeleton, without waiting to switch poses.
    if (
      !mannequin &&
      !preparing &&
      crew.skeleton &&
      !disposed &&
      !scene.isDisposed
    ) {
      preparing = true;
      void prepareShopPaints(
        scene,
        finishes,
        () => !disposed && !stage.isDisposed(),
        crew.skeleton,
      );
    }
    const outfit = createVoxelCrewOutfit(scene, crew);
    const leave = () => {
      // A scene that went away took the body and its clothes with it.
      if (scene.isDisposed) return;
      outfit.dispose();
      crew.dispose();
    };
    try {
      crew.customize(look);
      outfit.apply(look);
      if (asleep) crew.face.setExpression("asleep");
      const ready = () => !outfit.pending && crew.face.ready;
      // At once on the seat, without the way down to it.
      const sit = () =>
        crew.update({
          moving: false,
          seated: false,
          reducedMotion: true,
          use: seat,
        });
      if (seat) sit();
      await dressed(stage, ready, mannequin && !look.figure);
      if (seat?.kind === "bed" && !scene.isDisposed) {
        // It is down now and may stretch its legs: until then it sat on the edge.
        sit();
        await dressed(stage, ready);
      }
    } catch (error) {
      leave();
      throw error;
    }
    if (look.wear && !scene.isDisposed)
      wearClothes(crew, outfit.covers, look.wear, look);
    const body = crew.root
      .getChildMeshes(false)
      .filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          m.isVisible &&
          m.isEnabled() &&
          m.getTotalVertices() > 0,
      );
    return { crew, body, leave };
  }
  async function waitPipelinesReady(
    meshes: readonly Mesh[],
    wanted: () => boolean,
  ) {
    const prewarm = getWebGPUPipelinePrewarm(scene);
    if (!prewarm?.supported || !meshes.length) return;
    const deadline = performance.now() + 2000;
    for (let waited = 0; waited < 60; waited++) {
      if (disposed || scene.isDisposed || !wanted()) return;
      if (prewarm.ensureMeshReady(meshes, "scene")) return;
      if (performance.now() >= deadline) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        void framePassed(scene).then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
  async function awake(
    look: Look,
    wanted: () => boolean,
  ): Promise<LivingBody | undefined> {
    if (!wanted()) return undefined;
    const stage = new TransformNode("station-person", scene);
    try {
      const fitted = await fit(stage, look, false);
      if (disposed || scene.isDisposed || !wanted()) {
        fitted.leave();
        if (!scene.isDisposed) stage.dispose();
        return undefined;
      }
      const prewarm = getWebGPUPipelinePrewarm(scene);
      const living = livingBody(
        scene,
        stage,
        fitted,
        finishes,
        prewarm?.supported ? { hidden: true } : undefined,
      );
      if (prewarm?.supported) {
        await waitPipelinesReady(living.meshes, wanted);
        if (disposed || scene.isDisposed || !wanted()) {
          living.dispose();
          return undefined;
        }
        living.show();
      }
      return living;
    } catch (error) {
      // The still one stays where it is.
      console.warn("station person stays still", error);
      if (!scene.isDisposed) stage.dispose();
      return undefined;
    }
  }
  async function make(
    name: string,
    look: Look,
    seat?: VoxelCrewUse,
    asleep?: boolean,
  ): Promise<TransformNode | undefined> {
    const stage = new TransformNode("shop-keeper-fitting", scene);
    let fitted: Awaited<ReturnType<typeof fit>> | undefined;
    let pending: TransformNode | undefined;
    try {
      // A display body has no knees to bend: who sits is one that can move.
      fitted = await fit(stage, look, !seat, seat, asleep);
      if (disposed || scene.isDisposed) return undefined;
      const { body } = fitted,
        features = fitted.crew.face;
      stage.setEnabled(false);
      await pause();
      if (disposed || scene.isDisposed) return undefined;
      const node = (pending = new TransformNode(name, scene));
      node.setEnabled(false);
      const { parts } = bake(
        `${name}`,
        body.filter((m) => !textureOf(m)),
        finishes,
        scene,
        { origin: FACING },
      );
      const face = look.figure ? undefined : facesOf(body, features.pixels);
      for (const part of parts) part.parent = node;
      await pause();
      if (disposed || scene.isDisposed) return undefined;
      for (const part of parts) {
        // Figures are joined with the goods around them later, with both versions.
        if (look.figure) await makeFarForJoining(part, FAR_TRIANGLES);
        const far = look.figure
          ? undefined
          : await plainerVersion(pointsOf(part), FAR_TRIANGLES);
        if (disposed || scene.isDisposed) return undefined;
        part.isVisible = true;
        // Only now: a plainer version must not leave an eye out.
        if (face && part.material === finishes.lit) {
          replacePoints(part, pointsOf(part).merge(face));
          far?.merge(face);
        }
        if (far) addFarVersion(part, far);
      }
      pending = undefined;
      node.setEnabled(true);
      return node;
    } catch (error) {
      // The shop still trades with nobody behind the counter.
      console.warn("shopkeeper unavailable", error);
      return undefined;
    } finally {
      fitted?.leave();
      if (!scene.isDisposed) {
        stage.dispose();
        pending?.dispose();
      }
    }
  }

  return {
    /** Someone standing at the origin, facing the shop's front, or on a `seat`. */
    pose: (
      name: string,
      look: Look,
      seat?: VoxelCrewUse,
      /** With closed eyes. */
      asleep?: boolean,
    ) => inLine(() => make(name, look, seat, asleep)),
    /** The same person with a body that moves; undefined when that is not
     * `wanted` any more by the time it is their turn. */
    wake: (look: Look, wanted: () => boolean) =>
      inLine(() => awake(look, wanted), true),
    /** A shop figure in clothes that are for sale. */
    wear: (definitionIds: readonly string[]) =>
      inLine(() =>
        make(`shop-figure:${definitionIds[0]}`, shopFigureLook(definitionIds)),
      ),
    dispose() {
      disposed = true;
    },
  };
}
