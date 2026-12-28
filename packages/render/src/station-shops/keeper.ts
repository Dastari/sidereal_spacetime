/**
 * The person behind a shop's counter (#490): the crew body in work clothes, put
 * in one standing pose and baked, so that a shop's staff cost three draws and
 * no animation. For a player close by, `wake` gives the same person a body that
 * moves (#877).
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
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
import { type LivingBody, livingBody } from "../station-people/body";
import { wearClothes } from "../station-people/worn-clothes";
import { pointsOf } from "../compact-geometry";
import {
  addFarVersion,
  makeFarForJoining,
  plainerVersion,
} from "../screen-detail";
import { bake, dress, type Finishes, still } from "./bake";

type Look = CrewAppearance & Pick<NpcLook, "wear"> & { figure?: true };
/** A dressed body has 9,000 triangles and stands 80 dots high on the screen. */
const FAR_TRIANGLES = 2400;
/** The crew body looks to -Z, a customer stands at +Z. */
const FACING = Matrix.RotationY(Math.PI);
const textureOf = (mesh: Mesh) =>
  mesh.material instanceof PBRMaterial ? mesh.material.albedoTexture : null;

export function createShopKeepers(scene: Scene, finishes: Finishes) {
  const owned = new Set<{ dispose(): void }>();
  let disposed = false;

  /** Clothes load and the pose settles while the scene draws; the half-dressed
   * body itself is never drawn. */
  function dressed(stage: TransformNode, done: () => boolean) {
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
    });
  }

  /** The face is a small picture; it keeps its own material. */
  function face(
    mesh: Mesh,
    node: TransformNode,
    picture: { size: number; rgba: Uint8Array } | undefined,
  ) {
    const data = still(mesh);
    data.transform(mesh.computeWorldMatrix(true).multiply(FACING));
    const copy = new Mesh("shop-keeper:face", scene);
    data.applyToMesh(copy);
    copy.removeVerticesData(VertexBuffer.ColorKind);
    const skin = new PBRMaterial("shop-keeper-face", scene);
    skin.metallic = 0;
    skin.roughness = 0.8;
    skin.backFaceCulling = false;
    let own: RawTexture | undefined;
    if (picture) {
      own = RawTexture.CreateRGBATexture(
        picture.rgba,
        picture.size,
        picture.size,
        scene,
        false,
        false,
        Texture.NEAREST_SAMPLINGMODE,
      );
      own.wrapU = own.wrapV = Texture.CLAMP_ADDRESSMODE;
      own.metadata = { pixels: picture };
      skin.albedoTexture = own;
      owned.add(own);
    }
    copy.material = skin;
    copy.parent = node;
    dress(copy);
    owned.add(skin);
    // The room of the shop can go long before the shops do.
    copy.onDisposeObservable.addOnce(() => {
      for (const thing of [skin, own]) {
        if (!thing) continue;
        thing.dispose();
        owned.delete(thing);
      }
    });
  }

  // One body is dressed at a time: a shop full of figures must not stop a frame.
  const line: (() => Promise<void>)[] = [];
  let busy = false;
  async function serve() {
    if (busy) return;
    busy = true;
    for (let next = line.shift(); next; next = line.shift()) await next();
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
      await dressed(stage, ready);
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
      return livingBody(scene, stage, fitted, finishes);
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
    try {
      // A display body has no knees to bend: who sits is one that can move.
      fitted = await fit(stage, look, !seat, seat, asleep);
      if (disposed || scene.isDisposed) return undefined;
      const { body } = fitted,
        features = fitted.crew.face;
      const node = new TransformNode(`${name}`, scene);
      const { parts } = bake(
        `${name}`,
        body.filter((m) => !textureOf(m)),
        finishes,
        scene,
        { origin: FACING },
      );
      for (const part of parts) {
        // Figures are joined with the goods around them later, with both versions.
        const far = look.figure
          ? await makeFarForJoining(part, FAR_TRIANGLES)
          : await plainerVersion(pointsOf(part), FAR_TRIANGLES);
        if (disposed || scene.isDisposed) return undefined;
        part.parent = node;
        part.isVisible = true;
        if (far) addFarVersion(part, far);
      }
      if (!look.figure)
        for (const mesh of body)
          if (textureOf(mesh)) face(mesh, node, features.pixels);
      return node;
    } catch (error) {
      // The shop still trades with nobody behind the counter.
      console.warn("shopkeeper unavailable", error);
      return undefined;
    } finally {
      fitted?.leave();
      if (!scene.isDisposed) stage.dispose();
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
      for (const thing of owned) thing.dispose();
    },
  };
}
