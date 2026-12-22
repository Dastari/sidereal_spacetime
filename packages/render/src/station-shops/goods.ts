/**
 * The goods on a shop's racks and stands (#490). Presentation only: what stands
 * where comes from the shop layout, how much is left from the server.
 *
 * Every definition is loaded once and baked to one or two meshes; its copies are
 * instances, so a full rack costs the draws of one item.
 */
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  type InventoryDefinition,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { provision } from "@sidereal/content/provisions";
import type {
  ShopDisplay,
  ShopLayout,
  ShopPiece,
  ShopPieceKind,
} from "@sidereal/content/station-shop-layout";
import { groundItemMeshUrl } from "../ground-items";
import { setMeshRole } from "../mesh-roles";

/** The space one good may fill: along the rack, up, and out from the wall. */
export type GoodsBox = readonly [number, number, number];

/** How often a good repeats in its place, side by side and one behind another,
 * so shelves of small things look full. `left` caps it: the last one shows. */
export function goodsCopies(
  size: GoodsBox,
  box: GoodsBox,
  left: number,
  stacks: boolean,
): readonly [number, number][] {
  if (left <= 0) return [];
  const gap = 0.02;
  const across = Math.max(1, Math.floor((box[0] + gap) / (size[0] + gap)));
  const deep = stacks
    ? Math.max(1, Math.floor((box[2] + gap) / (size[2] + gap)))
    : 1;
  // Two of a kind stand together in the middle, not at the ends.
  const row0 = Math.min(across, stacks ? across : 2, left);
  const out: [number, number][] = [];
  // Front row first, so a shelf empties from the back.
  for (let row = 0; row < deep; row++)
    for (let i = 0; i < row0; i++)
      if (out.length < Math.min(left, stacks ? 12 : 2))
        out.push([
          (i - (row0 - 1) / 2) * (size[0] + gap),
          ((deep - 1) / 2 - row) * (size[2] + gap),
        ]);
  return out;
}

interface Model {
  /** At most two: what is lit and what glows. Centred on the origin. */
  parts: Mesh[];
  size: GoodsBox;
}

/** Lay a long thing along the shelf, or stand it on end in a case, and shrink
 * what is too big. */
export function seatGood(
  size: GoodsBox,
  box: GoodsBox,
  hold: ShopDisplay["hold"],
): { matrix: Matrix; size: GoodsBox } {
  const tilt =
    hold === "upright"
      ? size[0] > size[1]
      : size[1] > size[0] && size[1] > box[1];
  const [w, h] = tilt ? [size[1], size[0]] : size;
  const scale = Math.min(1, box[0] / w, box[1] / h, box[2] / size[2]);
  return {
    matrix: Matrix.RotationZ(
      tilt ? (hold === "upright" ? Math.PI / 2 : -Math.PI / 2) : 0,
    )
      .multiply(Matrix.Scaling(scale, scale, scale))
      .multiply(Matrix.Translation(0, (h * scale) / 2, 0)),
    size: [w * scale, h * scale, size[2] * scale],
  };
}

/** Indoor light and picking, as the station's own rooms have them. */
const COVERED = 0x10000000;
function dress(mesh: AbstractMesh) {
  mesh.layerMask |= COVERED;
  mesh.isPickable = false;
  setMeshRole(mesh, "equipment");
}

interface Finishes {
  lit: PBRMaterial;
  glow: PBRMaterial;
}
/**
 * One item as one or two meshes that carry their colours in the points. The
 * item models have a material for every colour and no pictures, so all goods
 * can share two materials: a gun costs two draws instead of twelve.
 */
function bake(
  name: string,
  meshes: readonly Mesh[],
  finishes: Finishes,
  scene: Scene,
  profile: boolean,
): Model {
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = min.scale(-1);
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    const b = mesh.getBoundingInfo().boundingBox;
    min.minimizeInPlace(b.minimumWorld);
    max.maximizeInPlace(b.maximumWorld);
  }
  const size = max.subtract(min);
  // Handhelds point away from the model's own front; shoppers see their side.
  const side = profile && size.z > size.x;
  const home = Matrix.Translation(
    -(min.x + max.x) / 2,
    -(min.y + max.y) / 2,
    -(min.z + max.z) / 2,
  ).multiply(Matrix.RotationY(side ? Math.PI / 2 : 0));
  const groups = { lit: [] as VertexData[], glow: [] as VertexData[] };
  for (const mesh of meshes) {
    const data = VertexData.ExtractFromMesh(mesh, true, true);
    if (!data.positions || !data.indices) continue;
    const material = mesh.material;
    const pbr = material instanceof PBRMaterial ? material : undefined;
    const shine = pbr?.emissiveColor.scale(pbr.emissiveIntensity);
    const glows = !!shine && Math.max(shine.r, shine.g, shine.b) > 0.2;
    const tint = glows
      ? shine
      : (pbr?.albedoColor ?? new Color3(0.4, 0.4, 0.4));
    const count = data.positions.length / 3;
    const own = glows ? null : data.colors;
    const colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      colors[i * 4] = Math.min(1, tint.r * (own?.[i * 4] ?? 1));
      colors[i * 4 + 1] = Math.min(1, tint.g * (own?.[i * 4 + 1] ?? 1));
      colors[i * 4 + 2] = Math.min(1, tint.b * (own?.[i * 4 + 2] ?? 1));
      colors[i * 4 + 3] = 1;
    }
    const part = new VertexData();
    part.positions = data.positions;
    part.indices = data.indices;
    part.colors = colors;
    part.transform(mesh.getWorldMatrix().multiply(home));
    // The faces must turn the same way as the model's own shading says.
    const facing: number[] = [];
    VertexData.ComputeNormals(part.positions, part.indices, facing);
    if (data.normals) {
      const shaded = new VertexData();
      shaded.positions = [...data.positions];
      shaded.normals = data.normals;
      shaded.transform(mesh.getWorldMatrix().multiply(home));
      let agree = 0;
      for (let i = 0; i < facing.length; i++)
        agree += facing[i]! * shaded.normals![i]!;
      if (agree < 0) {
        const turned = Array.from(part.indices);
        for (let i = 0; i < turned.length; i += 3)
          [turned[i], turned[i + 1]] = [turned[i + 1]!, turned[i]!];
        part.indices = turned;
      }
      part.normals = shaded.normals;
    } else part.normals = facing;
    groups[glows ? "glow" : "lit"].push(part);
  }
  const parts = (["lit", "glow"] as const).flatMap((kind) => {
    const [first, ...rest] = groups[kind];
    if (!first) return [];
    const mesh = new Mesh(`${name}:${kind}`, scene);
    (rest.length ? first.merge(rest, true) : first).applyToMesh(mesh);
    mesh.material = finishes[kind];
    mesh.isVisible = false;
    dress(mesh);
    return [mesh];
  });
  return {
    parts,
    size: side ? [size.z, size.y, size.x] : [size.x, size.y, size.z],
  };
}

/** Plain stand-ins until the station kit has its own pieces: food and folded
 * clothes have no model yet. One function, so a kit model can replace each. */
function plainGood(scene: Scene, d: InventoryDefinition): Mesh {
  const name = `shop-plain:${d.id}`;
  const food = provision(d.id);
  const round = (h: number, bottom: number, top: number) =>
    MeshBuilder.CreateCylinder(
      name,
      { height: h, diameterBottom: bottom, diameterTop: top, tessellation: 12 },
      scene,
    );
  const brick = (width: number, height: number, depth: number) =>
    MeshBuilder.CreateBox(name, { width, height, depth }, scene);
  switch (food?.shape) {
    case "bowl":
      return round(0.09, 0.1, 0.17);
    case "cup":
      return round(0.13, 0.065, 0.09);
    case "glass":
      return round(0.11, 0.06, 0.08);
    case "bottle":
      return round(0.22, 0.075, 0.05);
    case "can":
      return round(0.12, 0.065, 0.065);
    case "box":
      return brick(0.16, 0.08, 0.12);
    case "wrap":
      return brick(0.17, 0.06, 0.07);
    case "bar":
      return brick(0.12, 0.03, 0.05);
    default:
      return brick(0.3, 0.12, 0.26);
  }
}

/** Grey bodies of the furniture, one per kind, until the kit has them. */
export function plainPiece(scene: Scene, piece: ShopPiece): Mesh | undefined {
  const [width, depth, height] = piece.size;
  const flat: Partial<Record<ShopPieceKind, GoodsBox>> = {
    counter: [width, height, depth],
    stand: [width, height, depth],
    keeper: [width, height, depth],
    // Only the back board or the middle wall: the goods stand in front of it.
    "wall-case": [width - 0.06, height, 0.08],
    shelf: [width - 0.06, height, 0.08],
    island: [width, height, 0.1],
  };
  const box = flat[piece.kind];
  if (!box) return undefined;
  const mesh = MeshBuilder.CreateBox(
    `shop-piece:${piece.id}`,
    { width: box[0], height: box[1], depth: box[2] },
    scene,
  );
  mesh.position.y = box[1] / 2;
  if (piece.kind === "wall-case" || piece.kind === "shelf")
    mesh.position.z = -(depth - box[2]) / 2;
  return mesh;
}

/** Wing frame (x east, y north, metres) to a node under the wing's own node. */
function seatNode(
  node: TransformNode,
  at: readonly [number, number],
  rotationDeg: number,
  y = 0,
) {
  node.position.set(at[0], y, -at[1]);
  node.rotation.y = (rotationDeg * Math.PI) / 180;
}

export function createShopGoods(scene: Scene) {
  const models = new Map<string, Promise<Model | undefined>>();
  let grey: StandardMaterial | undefined;
  const finishes: Finishes = {
    lit: new PBRMaterial("shop-goods", scene),
    glow: new PBRMaterial("shop-goods-glow", scene),
  };
  finishes.lit.metallic = 0.25;
  finishes.lit.roughness = 0.55;
  finishes.glow.unlit = true;
  let disposed = false;
  const plain = () => {
    if (!grey) {
      grey = new StandardMaterial("shop-plain", scene);
      grey.diffuseColor = new Color3(0.5, 0.5, 0.5);
      grey.specularColor = Color3.Black();
    }
    return grey;
  };

  function model(d: InventoryDefinition) {
    let loading = models.get(d.id);
    if (!loading) models.set(d.id, (loading = load(d)));
    return loading;
  }
  async function load(d: InventoryDefinition): Promise<Model | undefined> {
    const url = provision(d.id) ? undefined : groundItemMeshUrl(d);
    const name = `shop-model:${d.id}`;
    if (!url) {
      const mesh = plainGood(scene, d);
      const baked = bake(name, [mesh], finishes, scene, false);
      mesh.dispose();
      return baked;
    }
    try {
      const asset = await SceneLoader.LoadAssetContainerAsync(
        "",
        url,
        scene,
        undefined,
        ".glb",
      );
      const meshes = asset.meshes.filter(
        (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
      );
      const baked = disposed
        ? undefined
        : bake(name, meshes, finishes, scene, !d.wardrobeId);
      asset.dispose();
      return baked;
    } catch {
      // A good without its model stays for sale; only its picture is missing.
      return undefined;
    }
  }

  /** Put one shop's goods (and its plain furniture) under a wing's node. */
  function show(
    layout: ShopLayout,
    parent: TransformNode,
    options: { pieces?: boolean } = {},
  ) {
    const root = new TransformNode(`shop:${layout.rooms[0]}`, scene);
    root.parent = parent;
    // One node a piece, so furniture on a cut wall goes away with its goods.
    const groups = new Map(
      layout.pieces.map((piece) => {
        const node = new TransformNode(`shop-group:${piece.id}`, scene);
        node.parent = root;
        return [piece.id, { piece, node }] as const;
      }),
    );
    if (options.pieces)
      for (const piece of layout.pieces) {
        const body = plainPiece(scene, piece);
        if (!body) continue;
        const node = new TransformNode(`shop-node:${piece.id}`, scene);
        node.parent = groups.get(piece.id)!.node;
        seatNode(node, piece.at, piece.rotationDeg);
        body.parent = node;
        body.material = plain();
        dress(body);
      }
    const left = new Map<string, number>();
    const drawn = new Map<string, { count: number; node: TransformNode }>();
    let gone = false;

    async function place(display: ShopDisplay) {
      const d = inventoryDefinition(display.definitionId);
      if (!d) return;
      const goods = await model(d);
      if (!goods || gone) return;
      const seat = seatGood(goods.size, display.box, display.hold);
      const spots = goodsCopies(
        seat.size,
        display.box,
        left.get(display.definitionId) ?? Infinity,
        (d.maxStack ?? 1) > 1,
      );
      const now = drawn.get(display.id);
      if (now?.count === spots.length) return;
      now?.node.dispose();
      const node = new TransformNode(`shop-good:${display.id}`, scene);
      node.parent = groups.get(display.piece)!.node;
      seatNode(node, display.at, display.rotationDeg, display.heightM);
      for (const [x, z] of spots)
        for (const mesh of goods.parts) {
          const copy = mesh.createInstance(`shop-good:${display.id}`);
          copy.parent = node;
          dress(copy);
          copy.rotationQuaternion ??= new Quaternion();
          seat.matrix
            .multiply(Matrix.Translation(x, 0, z))
            .decompose(copy.scaling, copy.rotationQuaternion, copy.position);
        }
      drawn.set(display.id, { count: spots.length, node });
    }
    let work = Promise.all(layout.displays.map(place));
    return {
      root,
      /** Resolves when everything asked for so far stands in its place. */
      ready: () => work.then(() => {}),
      /** Units left by definition; whatever is not named is a full shelf. */
      stock(units: ReadonlyMap<string, number>) {
        const changed = layout.displays.filter(
          (d) => left.get(d.definitionId) !== units.get(d.definitionId),
        );
        left.clear();
        for (const [id, n] of units) left.set(id, n);
        if (changed.length)
          work = work.then(() => Promise.all(changed.map(place)));
      },
      /** A wall was cut or rose again; `normal` points into the shop, in the
       * wing's frame. What stands along it follows. */
      setWallLow(normal: readonly [number, number], low: boolean) {
        for (const { piece, node } of groups.values()) {
          if (piece.kind !== "wall-case" && piece.kind !== "shelf") continue;
          const turn = (piece.rotationDeg * Math.PI) / 180;
          const facing =
            normal[0] * Math.sin(turn) - normal[1] * Math.cos(turn);
          if (facing > 0.99) node.setEnabled(!low);
        }
      },
      dispose() {
        gone = true;
        root.dispose();
      },
    };
  }
  return {
    show,
    dispose() {
      disposed = true;
      for (const loading of models.values())
        void loading.then((m) => m?.parts.forEach((part) => part.dispose()));
      models.clear();
      grey?.dispose();
      finishes.lit.dispose();
      finishes.glow.dispose();
    },
  };
}
