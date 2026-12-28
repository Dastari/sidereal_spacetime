/**
 * One person is about fifteen meshes on five skeletons: skin, clothes, hair, pack and a gun in parts. Each of
 * them was drawn into the picture, into the shadow of the sun and into the mask of the glow, over forty
 * draws for one body. While nothing changes on it, a body is drawn joined: one mesh for each finish in the
 * picture, and one for all of it in the shadow and in the glow. The same triangles, colours and joints.
 *
 * The worn parts stay as they are and are only not drawn, from the moment that the graphics card is ready to
 * draw the joined ones. When one of them changes they show themselves again, and a little later the body is
 * joined anew.
 */
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import {
  applySurfaceFinish,
  MOLDED_FINISH_KEY,
  type SurfaceFamily,
} from "../molded-plastic";
import {
  ShipFinishes,
  solidFinish,
  solidKey,
} from "../prefab-ship/ship-finishes";
import { shareCrewBounds } from "../render-quality";
import { JoinedBounds, groupCrewBounds } from "./crew-bounds";
import { staysSolid } from "../see-player";

/** What a mesh of a joined body is there for. All others are drawn in every pass. */
type Part = "worn" | "picture" | "shape" | "lamp";
const parts = new WeakMap<AbstractMesh, Part>();
/** Of the meshes of a body those that are lit and seen. */
export const inPicture = (mesh: AbstractMesh) => parts.get(mesh) !== "shape";
/** Those that stand in the light of the sun and in front of what glows. */
export const givesShape = (mesh: AbstractMesh) => {
  const part = parts.get(mesh);
  return part !== "worn" && part !== "picture";
};
/** Of a person as it is, not made from it for drawing. */
export const isWorn = (mesh: AbstractMesh) => {
  const part = parts.get(mesh);
  return part === undefined || part === "worn";
};
/** What somebody wears and holds. */
export const wornMeshes = (root: TransformNode) =>
  root.getChildMeshes(false).filter(isWorn);

const shapes = new WeakMap<Scene, Set<Mesh>>();
/** Shapes are no part of the picture. A pass that draws what the camera sees has to ask for them. */
export const bodyShapes = (scene: Scene): ReadonlySet<Mesh> =>
  shapes.get(scene) ?? NONE;
const NONE: ReadonlySet<Mesh> = new Set();

/** So long nothing changes before a body is joined, seconds. */
const CALM_S = 0.4;
/** So often it is asked whether something more could be joined, seconds. */
const LOOK_S = 2;
/** The same place for the drawing, metres. */
const NEAR = 1e-4;

const same = (a: Matrix, b: Matrix) =>
  a.m.every((value, i) => Math.abs(value - b.m[i]!) < NEAR);

/** One colour and the colours of its corners, without a map on it. */
const bare = (material: Material) =>
  material instanceof PBRMaterial &&
  !material.pluginManager?.getPlugin("PatternPaint") &&
  material
    .getActiveTextures()
    .every((map) => map === material.reflectionTexture);

/** The row of the common finish, for a part in one of the usual solid finishes. */
function solidRow(material: Material) {
  const family = material.metadata?.[MOLDED_FINISH_KEY] as
    SurfaceFamily | undefined;
  return family &&
    material instanceof PBRMaterial &&
    dark(material) &&
    bare(material)
    ? solidFinish(material, family)
    : undefined;
}
/** All that decides how a solid part looks. Parts with the same one can share a draw. */
function finishOf(material: Material): string {
  if (!(material instanceof PBRMaterial) || !dark(material))
    return "own:" + material.uniqueId;
  if (!bare(material)) return "own:" + material.uniqueId;
  if (solidRow(material) !== undefined) return solidKey(material);
  const { clearCoat: coat } = material;
  return JSON.stringify([
    material.albedoColor.asArray(),
    material.reflectivityColor.asArray(),
    material.ambientColor.asArray(),
    [material.metallic, material.roughness, material.indexOfRefraction],
    [material.specularIntensity, material.environmentIntensity],
    [material.directIntensity, material.microSurface, material.alpha],
    [material.metallicF0Factor, material.metallicReflectanceColor.asArray()],
    [coat.isEnabled, coat.intensity, coat.roughness, coat.indexOfRefraction],
    material.reflectionTexture?.uniqueId,
    [material.sheen.isEnabled, material.anisotropy.isEnabled],
    [material.subSurface.isRefractionEnabled, material.iridescence.isEnabled],
    [material.backFaceCulling, material.cullBackFaces],
    [material.sideOrientation, material.twoSidedLighting],
    [material.maxSimultaneousLights, material.disableLighting],
    [material.enableSpecularAntiAliasing, material.unlit, material.wireframe],
    [material.useRadianceOverAlpha, material.useSpecularOverAlpha],
    [material.zOffset, material.zOffsetUnits, material.depthFunction],
    material.metadata?.moldedFinish,
  ]);
}
const dark = (material: Material) => {
  const { emissiveColor: c, emissiveIntensity = 1 } = material as PBRMaterial;
  return !emissiveIntensity || c.r + c.g + c.b === 0;
};

/** Solid, in one piece, and moved by nothing but joints and nodes. Not in a simple paint, such as the
 * thrusters of a suit have: none like it is there to join it with, and it would need one more shader
 * just when somebody goes out. */
function joinable(mesh: AbstractMesh): mesh is Mesh & { material: Material } {
  const { material } = mesh;
  return (
    mesh.getClassName() === "Mesh" &&
    !parts.has(mesh) &&
    mesh.isVisible &&
    mesh.visibility === 1 &&
    mesh.isEnabled() &&
    mesh.metadata?.role !== "effect" &&
    mesh.getTotalIndices() > 0 &&
    !mesh.billboardMode &&
    !mesh.morphTargetManager &&
    !(mesh as Mesh).hasThinInstances &&
    !(mesh as Mesh).instances.length &&
    !mesh.isVerticesDataPresent(VertexBuffer.MatricesIndicesExtraKind) &&
    material instanceof PBRMaterial &&
    material.fillMode === 0 &&
    !material.disableDepthWrite &&
    !material.needAlphaBlendingForMesh(mesh) &&
    !material.needAlphaTestingForMesh(mesh)
  );
}

const plain = new WeakMap<Scene, Map<boolean, StandardMaterial>>();
/** Only its sides count: nothing of it reaches the picture. */
function shapeMaterial(scene: Scene, backFaceCulling: boolean) {
  let both = plain.get(scene);
  if (!both) plain.set(scene, (both = new Map()));
  let material = both.get(backFaceCulling);
  if (!material) {
    material = new StandardMaterial("crew-shape", scene);
    material.disableLighting = true;
    material.backFaceCulling = backFaceCulling;
    both.set(backFaceCulling, material);
  }
  return material;
}

const solid = new WeakMap<Scene, Map<string, PBRMaterial>>();
/** Skin, hair and all plain plastics as one material: the corners know their colour and finish. */
function solidMaterial(like: PBRMaterial) {
  const scene = like.getScene(),
    key = finishOf(like);
  let all = solid.get(scene);
  if (!all) solid.set(scene, (all = new Map()));
  let material = all.get(key);
  if (!material) {
    material = new PBRMaterial("crew-solid", scene);
    material.metadata = { studySurfaceFamily: "plastic-light" };
    material.backFaceCulling = like.backFaceCulling;
    material.twoSidedLighting = like.twoSidedLighting;
    material.sideOrientation = like.sideOrientation;
    material.transparencyMode = like.transparencyMode;
    material.alphaMode = like.alphaMode;
    material.maxSimultaneousLights = like.maxSimultaneousLights;
    new ShipFinishes(material);
    applySurfaceFinish(material, "plastic-light");
    all.set(key, material);
  }
  return material;
}

/** One mesh in the terms of the joined skeleton. */
interface Source {
  mesh: Mesh & { material: Material };
  /** For each of its own joints the one of the joined skeleton; or the one that carries all of it. */
  bones: number[] | number;
  /** Seen from the other side: its triangles turn the other way. */
  mirrored: boolean;
}

/** The joints of a body, and what hangs on them, as one skeleton. */
function joinedSkeleton(scene: Scene, rig: TransformNode, body: Skeleton) {
  const skeleton = new Skeleton("crew-joined", "crew-joined", scene),
    // By the node that moves it.
    byNode = new Map<TransformNode, Bone>(),
    held: { node: TransformNode; parent: TransformNode["parent"] }[] = [];
  const add = (
    name: string,
    node: TransformNode,
    parent: Bone | null,
    bind: Matrix,
  ) => {
    const bone = new Bone(name, skeleton, parent, bind.clone());
    bone.linkTransformNode(node);
    byNode.set(node, bone);
    return bone;
  };
  for (const bone of body.bones) {
    const node = bone.getTransformNode();
    const above = bone.getParent()?.getTransformNode();
    const parent = above ? byNode.get(above) : null;
    if (!node || parent === undefined) return skeleton.dispose();
    add(bone.name, node, parent, bone.getBindMatrix());
  }
  /** Joints that a part brings along, such as the flap of a pocket. */
  function own(bone: Bone): Bone | undefined {
    const node = bone.getTransformNode();
    if (!node) return;
    const known = byNode.get(node);
    if (known) return known;
    const above = bone.getParent(),
      parent = above ? own(above) : null;
    if (parent === undefined) return;
    return add(bone.name, node, parent, bone.getBindMatrix());
  }
  /** Something stiff: every node from a joint down to it. */
  function stiff(node: TransformNode): Bone | undefined {
    const known = byNode.get(node);
    if (known) return known;
    if (node === rig || !node.parent) return;
    const parent = stiff(node.parent as TransformNode);
    if (!parent) return;
    held.push({ node, parent: node.parent });
    // Its corners are given where the node is, not where the body stood: at rest it is nowhere.
    return add(
      node.name,
      node,
      parent,
      parent.getAbsoluteInverseBindMatrix().clone(),
    );
  }
  return { skeleton, own, stiff, held, body: byNode };
}

function turnsOver(node: TransformNode, rig: TransformNode) {
  let sign = 1;
  for (
    let at: TransformNode | null = node;
    at && at !== rig;
    at = at.parent as TransformNode | null
  )
    sign *= Math.sign(at.scaling.x * at.scaling.y * at.scaling.z) || 1;
  return sign < 0;
}

/** Lowest and highest corner of all parts where they are now, in the frame of the rig. */
function boundsOf(sources: readonly Source[], place: Matrix) {
  const low = new Vector3(Infinity, Infinity, Infinity),
    high = low.scale(-1),
    back = Matrix.Invert(place);
  for (const { mesh } of sources) {
    const to = mesh.computeWorldMatrix(true).multiply(back);
    for (const corner of mesh.getRawBoundingInfo().boundingBox.vectors) {
      const at = Vector3.TransformCoordinates(corner, to);
      low.minimizeInPlace(at);
      high.maximizeInPlace(at);
    }
  }
  return [low, high] as const;
}
/** So far an arm or a gun may come out of them, metres. */
const REACH = new Vector3(0.6, 0.3, 0.6);

const KINDS = VertexBuffer;

/** Match the joint layout of the worn meshes. A stiff attachment can add a
 * joint of its own, so count the finished skeleton, not the original rig. */
export function joinedIndices(corners: number, bones: number) {
  return bones <= 256
    ? new Uint8Array(corners * 4)
    : new Float32Array(corners * 4);
}

/** All of the parts as one mesh. They have the same kinds of data. */
function join(
  name: string,
  scene: Scene,
  sources: readonly Source[],
  boneCount: number,
  kinds: readonly { kind: string; size: number }[],
) {
  const corners = sources.reduce(
      (n, { mesh }) => n + mesh.getTotalVertices(),
      0,
    ),
    indices = new Uint32Array(
      sources.reduce((n, { mesh }) => n + mesh.getTotalIndices(), 0),
    ),
    weights = new Float32Array(corners * 4),
    // Preserve RGB for a textured face that came as RGB. The common
    // paint uses the fourth channel for a finish even on otherwise opaque parts.
    channels = kinds.map(({ kind, size }) =>
      kind === COLOUR.kind &&
      sources.every(
        ({ mesh }) =>
          solidRow(mesh.material) === undefined &&
          mesh.getVertexBuffer(kind)?.getSize() === 3,
      )
        ? { kind, size: 3 }
        : { kind, size },
    ),
    // The silhouette (including lamps) and RGB face reuse the worn parts' pipelines.
    // Babylon recompiles a fresh effect for integer attributes, so keep
    // float joints for the paints that are unique to the joined mesh.
    sharedLayout =
      kinds === SHAPE_KINDS ||
      !dark(sources[0]!.mesh.material) ||
      channels.some(({ kind, size }) => kind === COLOUR.kind && size === 3),
    ids = sharedLayout
      ? joinedIndices(corners, boneCount)
      : new Float32Array(corners * 4),
    data = channels.map(({ size }) => new Float32Array(corners * size));
  let from = 0,
    at = 0;
  for (const { mesh, bones, mirrored } of sources) {
    const count = mesh.getTotalVertices(),
      triangles = mesh.getIndices()!;
    channels.forEach((kind, k) =>
      data[k]!.set(dataOf(mesh, kind), from * kind.size),
    );
    if (typeof bones === "number")
      for (let i = from * 4; i < (from + count) * 4; i += 4) {
        ids[i] = bones;
        weights[i] = 1;
      }
    else {
      const joints = mesh.getVerticesData(KINDS.MatricesIndicesKind)!,
        share = mesh.getVerticesData(KINDS.MatricesWeightsKind)!;
      weights.set(share, from * 4);
      for (let i = 0; i < count * 4; i++)
        ids[from * 4 + i] = share[i] ? bones[joints[i]!]! : 0;
    }
    for (let i = 0; i < triangles.length; i += 3) {
      indices[at + i] = triangles[i]! + from;
      indices[at + i + 1] = triangles[i + (mirrored ? 2 : 1)]! + from;
      indices[at + i + 2] = triangles[i + (mirrored ? 1 : 2)]! + from;
    }
    at += triangles.length;
    from += count;
  }
  const mesh = new Mesh(name, scene);
  // Create the geometry before setting colours. On a bare mesh Babylon
  // infers a four-component colour even when the supplied stride is three.
  mesh.setVerticesBuffer(
    new VertexBuffer(scene.getEngine(), ids, KINDS.MatricesIndicesKind, {
      size: 4,
    }),
  );
  channels.forEach(({ kind, size }, k) =>
    mesh.setVerticesData(kind, data[k]!, false, size),
  );
  mesh.setVerticesData(KINDS.MatricesWeightsKind, weights, false, 4);
  mesh.setIndices(indices, corners);
  return mesh;
}

const SHAPE_KINDS = [
  { kind: KINDS.PositionKind as string, size: 3 },
  { kind: KINDS.NormalKind as string, size: 3 },
];
const COLOUR = { kind: KINDS.ColorKind as string, size: 4 };
/** What the finish of a part reads of its corners. */
const kindsOf = (mesh: Source["mesh"]) => {
  const kinds = mesh
    .getVerticesDataKinds()
    .filter(
      (kind) =>
        kind !== KINDS.MatricesIndicesKind &&
        kind !== KINDS.MatricesWeightsKind,
    );
  return bare(mesh.material)
    ? [...SHAPE_KINDS, COLOUR]
    : kinds
        .sort()
        // A colour is read as four numbers, whatever it was written as.
        .map((kind) =>
          kind === COLOUR.kind
            ? COLOUR
            : { kind, size: mesh.getVertexBuffer(kind)!.getSize() },
        );
};
/** Corners without a colour are white, and those without an opacity solid. */
function dataOf(
  mesh: Source["mesh"],
  { kind, size }: { kind: string; size: number },
) {
  const row = kind === COLOUR.kind ? solidRow(mesh.material) : undefined;
  if (row !== undefined) {
    const { r, g, b } = (mesh.material as PBRMaterial).albedoColor,
      own = mesh.getVerticesData(kind),
      each = own ? mesh.getVertexBuffer(kind)!.getSize() : 0,
      out = new Float32Array(mesh.getTotalVertices() * size);
    for (let i = 0; i < out.length / size; i++) {
      out[i * size] = r * (own?.[i * each] ?? 1);
      out[i * size + 1] = g * (own?.[i * each + 1] ?? 1);
      out[i * size + 2] = b * (own?.[i * each + 2] ?? 1);
      out[i * size + 3] = 1 - row / 16;
    }
    return out;
  }
  const data = mesh.getVerticesData(kind),
    has = data ? mesh.getVertexBuffer(kind)!.getSize() : 0;
  if (has === size) return data!;
  const all = new Float32Array(mesh.getTotalVertices() * size).fill(1);
  for (let i = 0; has && i < mesh.getTotalVertices(); i++)
    for (let k = 0; k < has; k++) all[i * size + k] = data![i * has + k]!;
  return all;
}

interface Paint {
  colour: Color3;
  finish: unknown;
}
function paintOf(material: Material): Paint | undefined {
  return solidRow(material) === undefined
    ? undefined
    : {
        colour: (material as PBRMaterial).albedoColor.clone(),
        finish: material.metadata[MOLDED_FINISH_KEY],
      };
}
const still = (material: PBRMaterial, { colour, finish }: Paint) =>
  material.albedoColor.equals(colour) &&
  material.metadata?.[MOLDED_FINISH_KEY] === finish &&
  dark(material);

/** One body is joined in a picture, and the next one some pictures later: a group that comes in stops nothing. */
const APART = 4;
const lastBuilt = new WeakMap<Scene, number>();

export interface JoinedBody {
  /** Something on the body was changed, or may have been. The caller says it to the passes. */
  touch(): void;
  /** Once a picture, after the body has its place. */
  step(dt: number): void;
  readonly joined: boolean;
  dispose(): void;
}

export function createJoinedBody(
  scene: Scene,
  body: {
    root: TransformNode;
    model: TransformNode;
    joints: ReadonlyMap<string, TransformNode>;
    skeleton: Skeleton | undefined;
  },
  /** Other meshes are drawn now: they need their lights, and their place in the other passes. */
  changed: () => void,
): JoinedBody {
  const { skeleton, root } = body;
  const shared = shareCrewBounds(
    new URLSearchParams(globalThis.location?.search),
  );
  let calm = 0,
    look = 0,
    /** What could be joined when it was asked the last time. */
    waiting = "";
  let now:
    | {
        sources: {
          mesh: Mesh;
          material: Material;
          geometry: Mesh["geometry"];
          triangles: number;
          /** What the corners have taken over from the material. */
          paint: Paint | undefined;
        }[];
        held: { node: TransformNode; parent: TransformNode["parent"] }[];
        drawn: Mesh[];
        /** For what the picture draws the part that it is like. */
        likes: Map<Mesh, Mesh>;
        skeleton: Skeleton;
        names: string;
        /** It is drawn in place of the parts. */
        shown: boolean;
      }
    | undefined;

  const candidates = () => root.getChildMeshes(false).filter(joinable);
  const namesOf = (meshes: readonly AbstractMesh[]) =>
    meshes.map((mesh) => mesh.uniqueId).join();

  function part() {
    if (!now) return;
    const { sources, drawn, skeleton: old } = now;
    now = undefined;
    for (const { mesh } of sources)
      if (!mesh.isDisposed()) {
        parts.delete(mesh);
        mesh.isVisible = true;
      }
    for (const mesh of drawn) {
      shapes.get(scene)?.delete(mesh);
      mesh.dispose();
    }
    old.dispose();
  }

  function build() {
    const rig = body.joints.get("root")?.parent as TransformNode | undefined;
    if (!skeleton || !rig) return;
    const joints = joinedSkeleton(scene, rig, skeleton);
    if (!joints) return;
    const place = rig.computeWorldMatrix(true),
      sources: Source[] = [];
    for (const mesh of candidates()) {
      let bones: Source["bones"] | undefined;
      if (mesh.skeleton) {
        // Its corners are given in the frame of the rig, and so are those of the joined mesh.
        if (!same(mesh.computeWorldMatrix(true), place)) continue;
        const known = mesh.skeleton.bones.map((bone) => {
          const mine = joints.own(bone);
          return mine &&
            same(
              mine.getAbsoluteInverseBindMatrix(),
              bone.getAbsoluteInverseBindMatrix(),
            )
            ? joints.skeleton.bones.indexOf(mine)
            : -1;
        });
        const used = mesh.getVerticesData(KINDS.MatricesIndicesKind),
          share = mesh.getVerticesData(KINDS.MatricesWeightsKind);
        if (!used || !share || used.some((id, i) => share[i] && known[id]! < 0))
          continue;
        bones = known;
      } else {
        const bone = joints.stiff(mesh);
        if (!bone) continue;
        bones = joints.skeleton.bones.indexOf(bone);
      }
      sources.push({
        mesh,
        bones,
        mirrored: turnsOver(mesh, rig),
      });
    }
    if (sources.length < 2) return joints.skeleton.dispose();

    const drawn: Mesh[] = [],
      bounds = boundsOf(sources, place);
    const [low, high] = bounds;
    const shapeBox = shared && new JoinedBounds(low, high);
    const pictureBox =
      shared && new JoinedBounds(low.subtract(REACH), high.add(REACH));
    const add = (mesh: Mesh, like: AbstractMesh, use: Part) => {
      mesh.parent = rig;
      mesh.skeleton = joints.skeleton;
      mesh.isPickable = false;
      // A raised arm must not leave the picture before the rest of the body.
      mesh.setBoundingInfo(
        use === "shape"
          ? shapeBox || new BoundingInfo(low, high)
          : pictureBox ||
              new BoundingInfo(low.subtract(REACH), high.add(REACH)),
      );
      mesh.renderingGroupId = like.renderingGroupId;
      setMeshRole(mesh, "crew");
      staysSolid(mesh);
      parts.set(mesh, use);
      drawn.push(mesh);
      return mesh;
    };
    const looks = new Map<string, Source[]>(),
      sides = new Map<boolean, Source[]>(),
      likes = new Map<Mesh, Mesh>();
    for (const source of sources) {
      const { mesh } = source,
        key = JSON.stringify([
          finishOf(mesh.material),
          kindsOf(mesh),
          solidRow(mesh.material) === undefined && mesh.hasVertexAlpha,
          [mesh.useVertexColors, mesh.renderingGroupId],
          [mesh.receiveShadows, mesh.layerMask, mesh.alphaIndex],
          mesh.sideOrientation,
        ]);
      looks.set(key, [...(looks.get(key) ?? []), source]);
      // What shines does so in the glow as well, and is there with its own colour.
      if (!dark(mesh.material)) continue;
      const { backFaceCulling: side } = mesh.material;
      sides.set(side, [...(sides.get(side) ?? []), source]);
    }
    for (const group of looks.values()) {
      const [{ mesh: first }] = group as [Source];
      const mesh = add(
        join(
          "crew-joined",
          scene,
          group,
          joints.skeleton.bones.length,
          kindsOf(first),
        ),
        first,
        dark(first.material) ? "picture" : "lamp",
      );
      const common = solidRow(first.material) !== undefined;
      likes.set(mesh, first);
      mesh.material = common
        ? solidMaterial(first.material as PBRMaterial)
        : first.material;
      mesh.sideOrientation = first.sideOrientation;
      mesh.hasVertexAlpha = !common && first.hasVertexAlpha;
      mesh.useVertexColors = first.useVertexColors;
      mesh.receiveShadows = first.receiveShadows;
      mesh.layerMask = first.layerMask;
      mesh.alphaIndex = first.alphaIndex;
    }
    for (const [side, group] of sides) {
      const shape = add(
        join(
          "crew-joined-shape",
          scene,
          group,
          joints.skeleton.bones.length,
          SHAPE_KINDS,
        ),
        group[0]!.mesh,
        "shape",
      );
      shape.material = shapeMaterial(scene, side);
      shape.sideOrientation = group[0]!.mesh.sideOrientation;
      // In no camera's picture.
      shape.layerMask = 0;
      let all = shapes.get(scene);
      if (!all) shapes.set(scene, (all = new Set()));
      all.add(shape);
    }
    for (const mesh of drawn) mesh.isVisible = false;
    now = {
      sources: sources.map(({ mesh }) => ({
        mesh,
        material: mesh.material,
        geometry: mesh.geometry,
        triangles: mesh.getTotalIndices(),
        paint: paintOf(mesh.material),
      })),
      held: joints.held,
      drawn,
      likes,
      skeleton: joints.skeleton,
      names: "",
      shown: false,
    };
  }
  /** Until its shaders are there the parts go on, unless they lack something themselves. */
  function show() {
    if (!now) return;
    const { drawn, sources, likes } = now;
    const ready = (mesh: Mesh) => {
      const like = likes.get(mesh);
      if (!like) return true;
      // The passes hear of it when it is drawn. Which shader it takes hangs on its lights.
      mesh.lightSources.splice(0, Infinity, ...like.lightSources);
      return mesh.isReady(true) || !like.isReady(true);
    };
    if (!drawn.every(ready)) return;
    now.shown = true;
    for (const mesh of drawn) mesh.isVisible = true;
    for (const { mesh } of sources) {
      parts.set(mesh, "worn");
      mesh.isVisible = false;
    }
    if (shared) groupCrewBounds(root.getChildMeshes(false), body.model);
    now.names = namesOf(candidates());
    look = 0;
    waiting = "";
    changed();
  }
  /** Whether each part is still what was joined. */
  const holds = ({ sources, held }: NonNullable<typeof now>) =>
    sources.every(
      ({ mesh, material, geometry, triangles, paint }) =>
        !mesh.isDisposed() &&
        mesh.material === material &&
        mesh.geometry === geometry &&
        mesh.getTotalIndices() === triangles &&
        mesh.visibility === 1 &&
        (!paint || still(material as PBRMaterial, paint)) &&
        mesh.isEnabled(),
    ) && held.every(({ node, parent }) => node.parent === parent);

  return {
    touch() {
      calm = 0;
      part();
    },
    step(dt) {
      if (!root.isEnabled()) return;
      if (now && !holds(now)) {
        calm = 0;
        part();
        return changed();
      }
      if (now && !now.shown) return void show();
      calm += dt;
      look += dt;
      const frame = scene.getFrameId();
      if (
        calm < CALM_S ||
        Math.abs(frame - (lastBuilt.get(scene) ?? -Infinity)) < APART
      )
        return;
      if (now) {
        if (look < LOOK_S) return;
        look = 0;
        // Something that came later and stays, such as a magazine back in its place.
        const names = namesOf(candidates()),
          stays = !!names && names === waiting && names !== now.names;
        waiting = names;
        if (!stays) return;
        part();
        changed();
      }
      lastBuilt.set(scene, frame);
      build();
      if (!now) calm = -LOOK_S;
    },
    get joined() {
      return !!now?.shown;
    },
    dispose: part,
  };
}
