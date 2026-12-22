/**
 * The goods on a shop's racks and stands (#490). Presentation only: what stands
 * where comes from the shop layout, how much is left from the server.
 *
 * Every definition is loaded once. Its copies are instances, so a full rack
 * costs the draws of one item.
 */
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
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
  parts: { mesh: Mesh; local: Matrix }[];
  /** Placed upright, bottom at 0, centred. */
  size: GoodsBox;
  dispose(): void;
}

/** Lay a long thing along the shelf, or stand it on end in a case, and shrink
 * what is too big. */
function settle(
  meshes: readonly Mesh[],
  box: GoodsBox,
  hold: ShopDisplay["hold"],
): Pick<Model, "parts" | "size"> {
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = min.scale(-1);
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    const b = mesh.getBoundingInfo().boundingBox;
    min.minimizeInPlace(b.minimumWorld);
    max.maximizeInPlace(b.maximumWorld);
  }
  const size = max.subtract(min);
  const onSide =
    hold === "upright" ? size.x > size.y : size.y > size.x && size.y > box[1];
  const w = onSide ? size.y : size.x,
    h = onSide ? size.x : size.y;
  const scale = Math.min(1, box[0] / w, box[1] / h, box[2] / size.z);
  const seat = Matrix.Translation(
    -(min.x + max.x) / 2,
    -(min.y + max.y) / 2,
    -(min.z + max.z) / 2,
  )
    .multiply(
      Matrix.RotationZ(
        onSide ? (hold === "upright" ? Math.PI / 2 : -Math.PI / 2) : 0,
      ),
    )
    .multiply(Matrix.Scaling(scale, scale, scale))
    .multiply(Matrix.Translation(0, (h * scale) / 2, 0));
  return {
    parts: meshes.map((mesh) => ({
      mesh,
      local: mesh.getWorldMatrix().multiply(seat),
    })),
    size: [w * scale, h * scale, size.z * scale],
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
  let disposed = false;
  const plain = () => {
    if (!grey) {
      grey = new StandardMaterial("shop-plain", scene);
      grey.diffuseColor = new Color3(0.5, 0.5, 0.5);
      grey.specularColor = Color3.Black();
    }
    return grey;
  };

  function model(d: InventoryDefinition, { box, hold }: ShopDisplay) {
    const key = `${d.id}:${box.join()}:${hold}`;
    let loading = models.get(key);
    if (!loading) models.set(key, (loading = load(d, box, hold)));
    return loading;
  }
  async function load(
    d: InventoryDefinition,
    box: GoodsBox,
    hold: ShopDisplay["hold"],
  ) {
    const url = provision(d.id) ? undefined : groundItemMeshUrl(d);
    if (!url) {
      const mesh = plainGood(scene, d);
      mesh.material = plain();
      mesh.isVisible = false;
      return { ...settle([mesh], box, hold), dispose: () => mesh.dispose() };
    }
    try {
      const asset = await SceneLoader.LoadAssetContainerAsync(
        "",
        url,
        scene,
        undefined,
        ".glb",
      );
      if (disposed) {
        asset.dispose();
        return undefined;
      }
      asset.addAllToScene();
      const meshes = asset.meshes.filter(
        (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
      );
      const settled = settle(meshes, box, hold);
      for (const mesh of meshes) mesh.isVisible = false;
      return { ...settled, dispose: () => asset.dispose() };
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
    if (options.pieces)
      for (const piece of layout.pieces) {
        const body = plainPiece(scene, piece);
        if (!body) continue;
        const node = new TransformNode(`shop-node:${piece.id}`, scene);
        node.parent = root;
        seatNode(node, piece.at, piece.rotationDeg);
        body.parent = node;
        body.material = plain();
      }
    const left = new Map<string, number>();
    const drawn = new Map<string, { count: number; node: TransformNode }>();
    let gone = false;

    async function place(display: ShopDisplay) {
      const d = inventoryDefinition(display.definitionId);
      if (!d) return;
      const goods = await model(d, display);
      if (!goods || gone) return;
      const spots = goodsCopies(
        goods.size,
        display.box,
        left.get(display.definitionId) ?? Infinity,
        (d.maxStack ?? 1) > 1,
      );
      const now = drawn.get(display.id);
      if (now?.count === spots.length) return;
      now?.node.dispose();
      const node = new TransformNode(`shop-good:${display.id}`, scene);
      node.parent = root;
      seatNode(node, display.at, display.rotationDeg, display.heightM);
      for (const [x, z] of spots)
        for (const { mesh, local } of goods.parts) {
          const copy = mesh.createInstance(`shop-good:${display.id}`);
          copy.parent = node;
          copy.isPickable = false;
          copy.rotationQuaternion ??= new Quaternion();
          local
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
        void loading.then((m) => m?.dispose());
      models.clear();
      grey?.dispose();
    },
  };
}
