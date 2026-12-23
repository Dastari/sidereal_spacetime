/**
 * The person behind a shop's counter (#490): the crew body in work clothes, put
 * in one standing pose and baked, so that a shop's staff cost three draws and
 * no animation. A stand-in: no name, no talk, no routine.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { ShopFitout } from "@sidereal/content/station-shops";
import type { CrewAppearance } from "../crew/appearance";
import {
  shopFigureLook,
  shopKeeperLook,
} from "@sidereal/content/station-shop-keepers";
import { createVoxelCrewVisual } from "../crew/voxel-crew";
import { createVoxelCrewOutfit } from "../crew/voxel-crew-outfit";
import { bake, dress, type Finishes, still } from "./bake";

type Look = CrewAppearance & { figure?: true };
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
  let line: Promise<unknown> = Promise.resolve();
  const inLine = (
    name: string,
    look: Look,
  ): Promise<TransformNode | undefined> => {
    const next = line.then(() => (disposed ? undefined : make(name, look)));
    // One that fails must not leave everybody after it undressed.
    line = next.catch(() => {});
    return next;
  };
  async function make(
    name: string,
    look: Look,
  ): Promise<TransformNode | undefined> {
    const stage = new TransformNode("shop-keeper-fitting", scene);
    let crew: Awaited<ReturnType<typeof createVoxelCrewVisual>> | undefined;
    let outfit: ReturnType<typeof createVoxelCrewOutfit> | undefined;
    try {
      crew = await createVoxelCrewVisual(scene, stage, undefined, {
        shared: true,
        mannequin: true,
      });
      crew.customize(look);
      outfit = createVoxelCrewOutfit(scene, crew);
      outfit.apply(look);
      const { face: features } = crew,
        clothes = outfit;
      await dressed(stage, () => !clothes.pending && features.ready);
      if (disposed || scene.isDisposed) return undefined;
      const body = crew.root
        .getChildMeshes(false)
        .filter(
          (m): m is Mesh =>
            m instanceof Mesh &&
            m.isVisible &&
            m.isEnabled() &&
            m.getTotalVertices() > 0,
        );
      const node = new TransformNode(`${name}`, scene);
      const { parts } = bake(
        `${name}`,
        body.filter((m) => !textureOf(m)),
        finishes,
        scene,
        { origin: FACING },
      );
      for (const part of parts) {
        part.parent = node;
        part.isVisible = true;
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
      // A scene that went away took the body and its clothes with it.
      if (!scene.isDisposed) {
        outfit?.dispose();
        crew?.dispose();
        stage.dispose();
      }
    }
  }

  return {
    /** Someone standing at the origin, facing the shop's front. */
    stand: (shopId: string, fitout: ShopFitout) =>
      inLine(`shop-keeper:${shopId}`, shopKeeperLook(shopId, fitout)),
    /** A shop figure in clothes that are for sale. */
    wear: (definitionIds: readonly string[]) =>
      inLine(`shop-figure:${definitionIds[0]}`, shopFigureLook(definitionIds)),
    dispose() {
      disposed = true;
      for (const thing of owned) thing.dispose();
    },
  };
}
