import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import "@babylonjs/loaders/glTF";
import {
  CREW_HEAD_CATALOG,
  DEFAULT_HEAD_LOADOUT,
  composeFace as composeHeadFace,
  crewFaceAtlasUrl,
  resolveFaceFrames,
  resolveHeadLoadout,
  type HeadLoadout,
  type SlotValues,
} from "@sidereal/content/crew-heads";
import { crewArmedClass, crewItem } from "@sidereal/content/crew-items";
import {
  crewUsesSupportGrip,
  loadArmedClips,
  fitStudyDataPad,
  fitStudyHeldProp,
  studyHandScale,
  studyItemPalette,
} from "./voxel-held-item";
import {
  createVoxelItemVisual,
  crewItemHandSocketRotation,
} from "../equipment/voxel-items";
import { setMeshRole } from "../mesh-roles";
import type { createVoxelCrewVisual } from "./voxel-crew";
import { loadRgbaImage, loadVerifiedRgbaImage } from "./voxel-face";
import { tagCrewPart } from "../molded-plastic";
import { headArtSources } from "./head-art-revision";
import { bindHeadWornPalette, isTacticalTintedVisor } from "./head-palette";
import {
  verifiedCrewSourceBytes,
  type VerifiedCrewSource,
} from "./crew-asset-cache";

type VoxelCrew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;

/** crew_rig head bone rest head (voxels) — CHARACTER_SPEC_BODY r005 `headSpace.originVox`. */
const HEAD_ORIGIN_M = 39 / 32;

/**
 * Uniform scale of the whole head kit (skull, face canvas, hair, facial hair, accessories, helmets,
 * visors, masks) about the head bone rest head (the chin/neck joint), so the chin stays on the
 * collar and every head-kit layer keeps its fit. Owner feedback 2026-09-29: "Heads feel a little
 * too big by comparison to the body" (proposal: 10 % smaller; not owner-approved).
 */
export const VOXEL_CREW_HEAD_SCALE = 0.9;

/**
 * Head-space local matrix under the animated head joint: uniform `scale` about the head bone rest
 * head, then the rest-pose offset. world(rest) = S(scale) * T(head origin) * bodyModelWorld.
 */
export function crewHeadSpaceMatrix(
  inverseBind: Matrix,
  scale = VOXEL_CREW_HEAD_SCALE,
) {
  return Matrix.Scaling(scale, scale, scale)
    .multiply(Matrix.Translation(0, HEAD_ORIGIN_M, 0))
    .multiply(inverseBind);
}

/**
 * CHAR-HEADS head space under the animated head joint: origin at the head bone rest head, glTF
 * axes of the body, scaled by VOXEL_CREW_HEAD_SCALE; follows every head animation.
 */
function headSpaceNode(scene: Scene, crew: VoxelCrew) {
  const joint = crew.joints.get("head");
  const bone = crew.skeleton?.bones.find((b) => b.name === "head");
  if (!joint || !bone) throw new Error("voxel crew has no head joint");
  const node = new TransformNode("crew-head-space", scene);
  node.parent = joint;
  const local = crewHeadSpaceMatrix(bone.getAbsoluteInverseBindMatrix());
  const s = new Vector3();
  const q = new Quaternion();
  const t = new Vector3();
  local.decompose(s, q, t);
  node.scaling.copyFrom(s);
  node.rotationQuaternion = q;
  node.position.copyFrom(t);
  return node;
}

/**
 * CHAR-HEADS face canvas UVs (FACE_ATLAS_SPEC): u = (8 - x) / 16, v = z / 16 in head-space voxels
 * (x = character right, z = up; glTF head space: x right, y up). Only fills missing UVs.
 */
export function ensureFaceCanvasUVs(mesh: AbstractMesh, space: TransformNode) {
  if (mesh.isVerticesDataPresent(VertexBuffer.UVKind)) return false;
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || !(mesh instanceof Mesh)) return false;
  const [cols, rows] = CREW_HEAD_CATALOG.space.faceCanvas.px;
  const voxel = CREW_HEAD_CATALOG.voxelMeters;
  const toSpace = mesh
    .computeWorldMatrix(true)
    .multiply(Matrix.Invert(space.computeWorldMatrix(true)));
  const uvs = new Float32Array((positions.length / 3) * 2);
  const p = new Vector3();
  for (let i = 0, j = 0; i < positions.length; i += 3, j += 2) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      positions[i],
      positions[i + 1],
      positions[i + 2],
      toSpace,
      p,
    );
    uvs[j] = (cols / 2 - p.x / voxel) / cols;
    uvs[j + 1] = p.y / voxel / rows;
  }
  mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
  return true;
}

/**
 * Reverse every triangle whose winding disagrees with its authored vertex normals. Double-sided
 * crew materials light back-facing fragments with the flipped normal, so a reversed triangle is
 * lit from inside. Returns the number of triangles reversed (0 for a consistent mesh).
 */
export function alignWindingToNormals(mesh: AbstractMesh) {
  if (!(mesh instanceof Mesh)) return 0;
  const p = mesh.getVerticesData(VertexBuffer.PositionKind);
  const n = mesh.getVerticesData(VertexBuffer.NormalKind);
  const source = mesh.getIndices();
  if (!p || !n || !source) return 0;
  const indices = Array.from(source);
  let reversed = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3,
      b = indices[t + 1] * 3,
      c = indices[t + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    const dot =
      (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) +
      (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) +
      (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]);
    if (dot < 0) {
      [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
      reversed++;
    }
  }
  if (reversed) mesh.setIndices(indices);
  return reversed;
}

/** Map legacy appearance to a CHAR-HEADS loadout (presentation default until loadouts persist). */
export function voxelHeadLoadoutFor(
  bodyType: string | undefined,
  skin?: string,
  hair?: string,
): HeadLoadout {
  const female = bodyType === "female";
  return {
    ...DEFAULT_HEAD_LOADOUT,
    head: female ? "female" : "male",
    faceVariant: female ? "f_classic" : "m_classic",
    hair: female ? "long_bob" : DEFAULT_HEAD_LOADOUT.hair,
    ...(skin ? { skin } : {}),
    ...(hair ? { hairColor: hair } : {}),
  };
}

/**
 * Attach a CHAR-HEADS head (heads/hair/accessories/helmet GLBs) to the voxel crew: nodes are
 * reparented into head space, the body's head + default hair are hidden, and the crew face API is
 * pointed at the head's `crew.face` material through CHAR-HEADS' compositor.
 */
export async function attachVoxelCrewHead(
  scene: Scene,
  crew: VoxelCrew,
  loadout: HeadLoadout,
  artRevision?: string,
  options: {
    deferActivation?: boolean;
    verifiedSources?: ReadonlyMap<string, VerifiedCrewSource>;
    verifiedAtlases?: ReadonlyMap<string, VerifiedCrewSource>;
    /** Explicit new proposal only; independently owned worn slots, never person or uniform. */
    wornSlots?: SlotValues;
    /** Exact new proposal's authored tactical tinted visor only. */
    navyTacticalVisor?: boolean;
  } = {},
) {
  const resolved = resolveHeadLoadout(loadout);
  const files = [...new Set(resolved.nodes.map((n) => n.file))];
  const wanted = new Set(resolved.nodes.map((n) => n.node));
  let selected = options.verifiedSources
    ? {
        sources: new Map(
          files.map((file) => {
            const source = options.verifiedSources!.get(file);
            if (!source) throw new Error("Operator head source unavailable");
            return [file, verifiedCrewSourceBytes(source)] as const;
          }),
        ),
        error: undefined as string | undefined,
      }
    : await headArtSources(files, artRevision);
  let artError = selected.error;
  const load = async () => {
    const results = await Promise.allSettled(
      files.map((f) =>
        SceneLoader.LoadAssetContainerAsync(
          "",
          selected.sources.get(f)!,
          scene,
          undefined,
          ".glb",
        ),
      ),
    );
    const failed = results.find((r) => r.status === "rejected");
    if (failed?.status === "rejected") {
      for (const r of results) if (r.status === "fulfilled") r.value.dispose();
      throw failed.reason;
    }
    return results.map(
      (r) => (r as PromiseFulfilledResult<AssetContainer>).value,
    );
  };
  let containers: AssetContainer[];
  try {
    containers = await load();
  } catch (error) {
    if (
      options.verifiedSources ||
      !artRevision ||
      artRevision === "legacy" ||
      artError
    )
      throw error;
    artError = `character art renderer rejected candidate: ${String(error)}`;
    selected = await headArtSources(files, undefined);
    containers = await load();
  }
  if (artError) console.warn("character art review retained legacy", artError);
  if (options.verifiedSources) {
    const drawable = containers
      .flatMap((container) => container.meshes)
      .filter(
        (mesh) => mesh.getTotalVertices() > 0 && !!mesh.getIndices()?.length,
      );
    for (const name of wanted) {
      if (
        !drawable.some((mesh) => {
          for (
            let node: import("@babylonjs/core/node").Node | null = mesh;
            node;
            node = node.parent
          )
            if (node.name === name) return true;
          return false;
        })
      ) {
        for (const container of containers) container.dispose();
        throw new Error("Operator requested head geometry unavailable");
      }
    }
  }
  let space: TransformNode;
  try {
    space = headSpaceNode(scene, crew);
  } catch (error) {
    for (const container of containers) container.dispose();
    throw error;
  }
  space.setEnabled(false);
  let wornPalette: ReturnType<typeof bindHeadWornPalette> | undefined;
  let visorPalette: ReturnType<typeof bindHeadWornPalette> | undefined;
  try {
    for (const c of containers) {
      c.addAllToScene();
      for (const g of c.animationGroups) g.stop();
      const gltfRoot = c.rootNodes[0];
      for (const child of gltfRoot.getChildren() as TransformNode[])
        child.parent = space;
      for (const node of [...c.transformNodes, ...c.meshes]) {
        const named = [
          node,
          ...(function* () {
            for (let p = node.parent; p; p = p.parent) yield p;
          })(),
        ].some((n) => wanted.has(n.name));
        node.setEnabled(named);
      }
      for (const m of c.meshes) setMeshRole(m, "crew");
      gltfRoot.dispose(true);
    }
    // colour the person slots (skin, hair, eye) on every head material
    const person: Record<string, string> = {
      skin: resolved.face.tints.skin,
      hair: resolved.face.tints.hair,
      eye: resolved.face.tints.eye,
    };
    let faceMaterial: PBRMaterial | undefined;
    for (const c of containers) tagCrewPart(c.materials, "head");
    for (const c of containers)
      for (const m of c.materials) {
        if (!(m instanceof PBRMaterial)) continue;
        const slot = m.name.replace(/^crew\./, "").replace(/\.\d+$/, "");
        if (slot === "face") faceMaterial ??= m;
        else if (person[slot])
          m.albedoColor = Color3.FromHexString(person[slot]).toLinearSpace();
      }
    if (options.wornSlots && !artError) {
      const wornNodes = new Set(
        resolved.nodes
          .filter((node) => node.role === "helmet" || node.role === "visor")
          .map((node) => node.node),
      );
      wornPalette = bindHeadWornPalette(
        containers.flatMap((container) =>
          container.meshes.filter((mesh) => {
            for (
              let node: import("@babylonjs/core/node").Node | null = mesh;
              node;
              node = node.parent
            )
              if (wornNodes.has(node.name)) return true;
            return false;
          }),
        ),
        options.wornSlots,
      );
    }
    if (
      options.navyTacticalVisor &&
      !artError &&
      resolved.nodes.some(isTacticalTintedVisor)
    ) {
      visorPalette = bindHeadWornPalette(
        containers.flatMap((container) =>
          container.meshes.filter((mesh) => {
            for (
              let node: import("@babylonjs/core/node").Node | null = mesh;
              node;
              node = node.parent
            )
              if (node.name === "visor.tactical.tinted") return true;
            return false;
          }),
        ),
        {},
        { navyTacticalVisor: true },
      );
    }
    // Two v1 head-kit export defects, repaired at load (see ensureFaceCanvasUVs /
    // alignWindingToNormals): no TEXCOORD_0, so the pixel face sampled one texel (flat skin); and
    // triangle winding opposite to the (outward) normals on several parts, so double-sided lighting
    // flipped them inward and faces rendered near black.
    for (const c of containers)
      for (const mesh of c.meshes) {
        alignWindingToNormals(mesh);
        if (mesh.material?.name.replace(/\.\d+$/, "") === "crew.face")
          ensureFaceCanvasUVs(mesh, space);
      }
    let atlas: Awaited<ReturnType<typeof loadRgbaImage>> | undefined;
    if (faceMaterial) {
      if (options.verifiedSources) {
        const descriptor = options.verifiedAtlases?.get(resolved.face.variant);
        if (!descriptor)
          throw new Error("Operator face map source unavailable");
        atlas = await loadVerifiedRgbaImage(descriptor);
      } else
        atlas = await loadRgbaImage(crewFaceAtlasUrl(resolved.face.variant));
    }
    if (options.verifiedSources && (!faceMaterial || !atlas))
      throw new Error("Operator face resource unavailable");
    let active = false;
    let disposed = false;
    const activate = () => {
      if (disposed || active) return;
      active = true;
      space.setEnabled(true);
      crew.setHiddenRegions(["head", "hair"]);
      if (faceMaterial && atlas) {
        crew.face.setComposer(faceMaterial, (st) =>
          composeHeadFace(
            atlas,
            resolved.face.variant,
            resolveFaceFrames(
              loadout,
              {
                expression: st.expression,
                blink: st.blinkEyes ?? null,
                viseme: st.viseme ?? null,
                look: st.look ?? 0,
              },
              resolved.face.mouthHidden,
            ),
            resolved.face.tints,
          ),
        );
      }
    };
    if (!options.deferActivation) activate();
    return {
      artRevision: artError ? "legacy" : (artRevision ?? "legacy"),
      artError,
      resolved,
      activate,
      dispose() {
        if (disposed) return;
        disposed = true;
        visorPalette?.dispose();
        wornPalette?.dispose();
        space.dispose();
        for (const c of containers) c.dispose();
        if (active) crew.setHiddenRegions([]);
      },
    };
  } catch (error) {
    visorPalette?.dispose();
    wornPalette?.dispose();
    space.dispose();
    for (const c of containers) c.dispose();
    throw error;
  }
}

/**
 * Hold a CHAR-WEAPONS item (r001 id: an inventory definition's `crewItemId`, the only legacy-to-r001
 * mapping) in the right hand at once (socket.hand.R + item rotation) and switch the crew to that
 * class's baked armed clips. Previews use this; the game draws and holsters through
 * createVoxelHeldItem. Returns the item visual (same surface as createEquipmentVisual).
 */
export async function equipVoxelCrewItem(
  scene: Scene,
  crew: VoxelCrew,
  itemId: string,
  current: () => boolean = () => true,
) {
  const item = crewItem(itemId);
  const cls = crewArmedClass(item);
  const [visual] = await Promise.all([
    createVoxelItemVisual(
      scene,
      crew.study
        ? crew.joints.get("prop.R")!
        : crew.socketNodes["socket.hand.R"],
      itemId,
      {
        localRotation: crew.study
          ? Quaternion.Identity()
          : crewItemHandSocketRotation(),
        study: crew.study,
      },
    ),
    cls ? loadArmedClips(scene, crew) : undefined,
  ]);
  // A later preview can already own the rig. Let the caller dispose this
  // stale mesh without installing a contact observer or clearing the new pose.
  if (!current()) return visual;
  const stock = crew.study
    ? fitStudyHeldProp(visual.root, cls, studyHandScale(item))
    : undefined;
  if (crew.study && item.id === "data-pad") {
    fitStudyDataPad(visual.root);
    visual.setPalette(studyItemPalette(crew.appearance, item));
  }
  crew.setArmedClass(cls, stock);
  const updateSupport = () => {
    if (crew.study) visual.setSightDeployed(crew.raisedSight);
    crew.setSupportTarget(
      crew.study || (item.twoHanded && crewUsesSupportGrip(crew.activeClips))
        ? visual.supportTarget
        : null,
    );
  };
  updateSupport();
  const observer = scene.onBeforeAnimationsObservable.add(updateSupport);
  const dispose = visual.dispose;
  return {
    ...visual,
    dispose() {
      scene.onBeforeAnimationsObservable.remove(observer);
      crew.setSupportTarget(null);
      crew.setArmedClass(null);
      dispose();
    },
  };
}
