/**
 * The goods on a shop's racks and stands (#490). Presentation only: what stands
 * where comes from the shop layout, how much is left from the server.
 *
 * Every definition is loaded once and baked to one or two meshes; its copies are
 * instances, so a full rack costs the draws of one item.
 */
import type { Ray } from "@babylonjs/core/Culling/ray";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import {
  type InventoryDefinition,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationShop } from "@sidereal/content/station-shops";
import { shopNpc } from "@sidereal/content/npcs";
import type { NpcLook } from "@sidereal/content/station-shop-keepers";
import { shipPart } from "@sidereal/content/ship-part-items";
import { wornModel } from "@sidereal/content/item-models";
import { provision } from "@sidereal/content/provisions";
import type {
  ShopDisplay,
  ShopLayout,
  ShopPiece,
  ShopPieceKind,
} from "@sidereal/content/station-shop-layout";
import { wornAsset } from "../crew/worn-item-view";
import { groundItemMeshUrl } from "../ground-items";
import { repaintPlasmaLamp } from "../prefab-ship/gun-lamps";
import { shownPart } from "../prefab-ship/part-looks";
import {
  insetNativeBatchSteps,
  type InsetNativeBatches,
} from "../inset-native-batches";
import { stepUntil } from "../steps";
import { createCompactMesh } from "../compact-geometry";
import { canReadPackedLight, readsPackedLight } from "../packed-light";
import { attachFarForJoining, makeFarForJoining } from "../screen-detail";
import { extractMaterialPaint } from "../station-people/body";
import {
  cloneStillMergeJob,
  mergeStillPartsCore,
  type RawPartInput,
  type StillMergeJobInput,
} from "../station-people/body-merge-core";
import { packFloat32, packIndices } from "../station-people/outfit-cache";
import { waitPeopleTurn } from "../station-people/people-budget";
import {
  createMainThreadSimplify,
  peopleWorkerFor,
} from "../station-people/people-worker-client";
import {
  inspectModelFromMeshes,
  rayHitsTransformedBox,
  type StationInspectModel,
} from "../station/inspect-model";
import { stationFurnitureIsNear } from "../station/furniture";
import { framePassed } from "../mesh-readiness";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { prepareShopPaints } from "./prepare";
import {
  bake,
  dress,
  type Finishes,
  type GoodsBox,
  type Model,
  still,
} from "./bake";
import { soldOutSign } from "./sold-out";
import { createShopKeepers } from "./keeper";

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

/** Lay a long thing along the shelf, or stand it on end in a case, and shrink
 * what is too big. A cup or bowl always stays upright. */
export function seatGood(
  size: GoodsBox,
  box: GoodsBox,
  hold: ShopDisplay["hold"],
  full = false,
  /** A ship part has its stand to itself and lies along it, or an engine shrinks to half its size. */
  part = false,
): { matrix: Matrix; size: GoodsBox } {
  const along = part && size[2] > size[0] && size[2] > box[2],
    tilt =
      !full &&
      !along &&
      (hold === "upright"
        ? size[0] > size[1]
        : size[1] > size[0] && size[1] > box[1]);
  const [w, h, d] = along
    ? [size[2], size[1], size[0]]
    : tilt
      ? [size[1], size[0], size[2]]
      : size;
  const scale = Math.min(1, box[0] / w, box[1] / h, box[2] / d);
  return {
    matrix: (along
      ? Matrix.RotationY(Math.PI / 2)
      : Matrix.RotationZ(
          tilt ? (hold === "upright" ? Math.PI / 2 : -Math.PI / 2) : 0,
        )
    )
      .multiply(Matrix.Scaling(scale, scale, scale))
      .multiply(Matrix.Translation(0, (h * scale) / 2, 0)),
    size: [w * scale, h * scale, d * scale],
  };
}

/** A figure on its round plinth fits under the lamp of the stand. */
const FIGURE_SCALE = 0.94;
/** The shelves of a shop fill and empty as one, this far from the nearest good, metres: about where
 * its room comes into sight and goes out of it. An empty shelf means sold out. */
const GOODS_COME_M = 18,
  GOODS_STAY_M = 28;

/** What shows a good that is not worn: the address of a file or, for a part of
 * a ship, the bytes that the ships themselves are drawn from. */
function modelOf(d: InventoryDefinition): string | Promise<Uint8Array> {
  const part = shipPart(d.id);
  if (part) return shownPart(part.id, true).then(({ data }) => data);
  return groundItemMeshUrl(d);
}

/** Grey bodies of the furniture, one per kind, until the kit has them. */
export function plainPiece(scene: Scene, piece: ShopPiece): Mesh | undefined {
  const [width, depth, height] = piece.size;
  const flat: Partial<Record<ShopPieceKind, GoodsBox>> = {
    counter: [width, height, depth],
    stand: [width, height, depth],
    plinth: [width, height, depth],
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

/** One item as it lies on a shelf: one or two hidden meshes, to be copied. */
export async function loadGood(
  scene: Scene,
  d: InventoryDefinition,
  finishes: Finishes,
  stopped: () => boolean,
  farOptions?: { share: number; least: number },
): Promise<Model | undefined> {
  const worn = wornModel(d);
  const name = `shop-model:${d.id}`;
  try {
    const asset = worn
      ? await wornAsset(scene, d, worn)
      : await SceneLoader.LoadAssetContainerAsync(
          "",
          await modelOf(d),
          scene,
          undefined,
          ".glb",
        );
    const meshes = asset.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    );
    const part = shipPart(d.id);
    if (part)
      for (const material of asset.materials)
        if (material instanceof PBRMaterial)
          repaintPlasmaLamp(part.id, material);
    if (stopped()) {
      asset.dispose();
      return undefined;
    }
    const profile = !worn && !d.wardrobeId && !provision(d.id);
    const turned = !!worn || !!d.wardrobeId;
    const worker = peopleWorkerFor(scene);
    if (worker?.usesWorker && meshes.length) {
      const min = new Vector3(Infinity, Infinity, Infinity),
        max = min.scale(-1);
      for (const mesh of meshes) {
        mesh.computeWorldMatrix(true);
        const b = mesh.getBoundingInfo().boundingBox;
        min.minimizeInPlace(b.minimumWorld);
        max.maximizeInPlace(b.maximumWorld);
      }
      const size = max.subtract(min);
      const side = profile && size.z > size.x;
      const home = Matrix.Translation(
        -(min.x + max.x) / 2,
        -(min.y + max.y) / 2,
        -(min.z + max.z) / 2,
      ).multiply(Matrix.RotationY(side ? Math.PI / 2 : turned ? Math.PI : 0));
      const rawParts: RawPartInput[] = [];
      for (const mesh of meshes) {
        const data = still(mesh);
        if (!data.positions || !data.indices) continue;
        const paint = extractMaterialPaint(mesh, !!data.colors);
        rawParts.push({
          ...paint,
          positions: packFloat32(data.positions),
          normals: data.normals ? packFloat32(data.normals) : null,
          colors: data.colors ? packFloat32(data.colors) : null,
          indices: packIndices(data.indices, data.positions.length / 3),
          matrix: Float32Array.from(mesh.getWorldMatrix().multiply(home).m),
        });
      }
      asset.dispose();
      const job: StillMergeJobInput = {
        parts: rawParts,
        facePlates: [],
        farTriangles: 0,
        ...(farOptions
          ? {
              farShare: farOptions.share,
              farMinTriangles: farOptions.least,
              separateFar: true,
            }
          : {}),
      };
      const backup = cloneStillMergeJob(job);
      let merged = await worker.mergeStill(job);
      if (stopped() || scene.isDisposed) return undefined;
      if (!merged) {
        const simplify = farOptions
          ? await createMainThreadSimplify()
          : undefined;
        if (stopped() || scene.isDisposed) return undefined;
        merged = mergeStillPartsCore(backup, simplify);
      }
      const builtParts = merged.parts.map((entry) => {
        const finish = finishes[entry.kind];
        const nearData = new VertexData();
        nearData.positions = entry.mesh.positions;
        nearData.normals = entry.mesh.normals;
        nearData.colors = entry.mesh.colors;
        nearData.indices = entry.mesh.indices;
        const mesh = createCompactMesh(
          `${name}:${entry.kind}`,
          scene,
          nearData,
          { light: canReadPackedLight(finish) ? "pack" : undefined },
        );
        mesh.material = finish;
        mesh.isVisible = false;
        dress(mesh);
        if (entry.farMesh) {
          const farData = new VertexData();
          farData.positions = entry.farMesh.positions;
          farData.normals = entry.farMesh.normals;
          farData.colors = entry.farMesh.colors;
          farData.indices = entry.farMesh.indices;
          attachFarForJoining(mesh, farData);
        }
        return mesh;
      });
      return {
        parts: builtParts,
        size: side ? [size.z, size.y, size.x] : [size.x, size.y, size.z],
      };
    }
    const baked = bake(name, meshes, finishes, scene, { profile, turned });
    asset.dispose();
    if (farOptions) {
      for (const bakedPart of baked.parts)
        await makeFarForJoining(
          bakedPart,
          Math.max(
            farOptions.least,
            (bakedPart.getTotalIndices() / 3) * farOptions.share,
          ),
        );
    }
    return baked;
  } catch {
    // A good without its model stays for sale; only its picture is missing.
    return undefined;
  }
}

/** Triangles of a good on its shelf as the whole shop is seen: a third, but not less than this. */
const FAR_GOOD = { share: 1 / 3, least: 150 };
/** How many models are read at the same time. */
const LOADS_AT_ONCE = 3;

export function createShopGoods(
  scene: Scene,
  lookOf = (shop: StationShop): NpcLook =>
    shopNpc(shop, { id: shop.planId })!.look,
) {
  const models = new Map<string, Promise<Model | undefined>>();
  let grey: StandardMaterial | undefined;
  const finishes: Finishes = {
    lit: readsPackedLight(new PBRMaterial("shop-goods", scene)),
    glow: readsPackedLight(new PBRMaterial("shop-goods-glow", scene)),
  };
  finishes.lit.metallic = 0.25;
  finishes.lit.roughness = 0.55;
  finishes.glow.unlit = true;
  const keepers = createShopKeepers(scene, finishes);
  let empty: Model | undefined;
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
    if (!loading) models.set(d.id, (loading = inTurn(() => load(d))));
    return loading;
  }
  // Reading a model and joining its parts takes the page some time. A few are
  // fetched at once, and after each one the page gets its turn.
  const waiting: (() => void)[] = [];
  let busy = 0;
  async function inTurn<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (busy >= LOADS_AT_ONCE)
      await new Promise<void>((go) => waiting.push(go));
    else busy++;
    try {
      return disposed ? undefined : await work();
    } finally {
      setTimeout(() => {
        const next = waiting.shift();
        if (next) next();
        else busy--;
      });
    }
  }
  async function load(d: InventoryDefinition) {
    return loadGood(scene, d, finishes, () => disposed, FAR_GOOD);
  }

  let preparing = false;
  /** Put one shop's goods (and its plain furniture) under a wing's node. */
  function show(
    layout: ShopLayout,
    parent: TransformNode,
    options: { pieces?: boolean; keeper?: StationShop } = {},
  ) {
    if (!preparing && layout.displays.length) {
      preparing = true;
      void prepareShopPaints(scene, finishes, () => !disposed);
    }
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
        if (piece.kind === "keeper" || piece.placed) continue;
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
    const drawn = new Map<
      string,
      { count: number; node: TransformNode; warming?: boolean }
    >();
    const prewarm = getWebGPUPipelinePrewarm(scene);
    /** Displays the player is close enough to; the others are not drawn. */
    const near = new Set<string>();
    const firstNearAt = new Map<string, number>();
    let gone = false;

    /** A figure wears the good with the rest of its set, until it is sold out. */
    async function wear(display: ShopDisplay) {
      const stands = () =>
        near.has(display.id) && left.get(display.definitionId) !== 0;
      const now = drawn.get(display.id);
      if (now) return now.node.setEnabled(stands());
      if (!stands()) return;
      const figure = await keepers.wear([
        display.definitionId,
        ...(display.outfit ?? []),
      ]);
      if (!figure) return;
      if (gone || drawn.has(display.id)) return figure.dispose();
      figure.parent = groups.get(display.piece)!.node;
      seatNode(figure, display.at, display.rotationDeg, display.heightM);
      figure.scaling.setAll(FIGURE_SCALE);
      drawn.set(display.id, { count: 1, node: figure });
      figure.setEnabled(stands());
      arrived();
    }
    async function place(display: ShopDisplay) {
      const d = inventoryDefinition(display.definitionId);
      if (!d) return;
      if (display.hold === "worn") return wear(display);
      // The player walked on before it was this one's turn.
      if (!near.has(display.id) && !drawn.has(display.id)) return;
      const startedAt = firstNearAt.get(display.id) ?? performance.now();
      const goods = await model(d);
      if (!goods || gone) return;
      const seat = seatGood(
        goods.size,
        display.box,
        display.hold,
        !!provision(d.id),
        display.floor,
      );
      const spots = goodsCopies(
        seat.size,
        display.box,
        // A ship part has its stand to itself.
        Math.min(
          left.get(display.definitionId) ?? Infinity,
          display.floor ? 1 : Infinity,
        ),
        (d.maxStack ?? 1) > 1,
      );
      const now = drawn.get(display.id);
      if (now?.count === spots.length) return;
      if (now) {
        now.node.dispose();
        revision++;
      }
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
      // An empty stand says why it is empty.
      if (!spots.length && display.floor)
        for (const mesh of (empty ??= soldOutSign(scene, finishes)).parts) {
          const sign = mesh.createInstance(`shop-empty:${display.id}`);
          sign.parent = node;
          // Large enough to read on a stand for a reactor.
          sign.scaling.setAll(
            Math.min(2.4, Math.max(1, display.box[0] * 0.75)),
          );
          dress(sign);
        }
      const parts = node.getChildMeshes(false);
      const deadline = startedAt + 500;
      const ready =
        !prewarm?.supported ||
        parts.length === 0 ||
        prewarm.ensureMeshReady(parts, "scene");
      const needsWarm =
        !now && near.has(display.id) && !ready && performance.now() < deadline;
      const entry = { count: spots.length, node, warming: needsWarm };
      node.setEnabled(!needsWarm && near.has(display.id));
      drawn.set(display.id, entry);
      if (needsWarm) {
        for (let waited = 0; waited < 20; waited++) {
          const leftMs = deadline - performance.now();
          if (leftMs <= 0) break;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, Math.min(100, leftMs));
            void framePassed(scene).then(() => {
              clearTimeout(timer);
              resolve();
            });
          });
          if (
            gone ||
            scene.isDisposed ||
            node.isDisposed() ||
            drawn.get(display.id) !== entry
          )
            return;
          if (
            prewarm!.ensureMeshReady(parts, "scene") ||
            performance.now() >= deadline
          )
            break;
        }
        if (
          gone ||
          scene.isDisposed ||
          node.isDisposed() ||
          drawn.get(display.id) !== entry
        )
          return;
        entry.warming = false;
        node.setEnabled(near.has(display.id));
      }
      arrived();
    }
    let keeper: TransformNode | undefined;
    async function staff(piece: ShopPiece, shop: StationShop) {
      const person = await keepers.pose(`shop-keeper:${shop.id}`, lookOf(shop));
      if (!person) return;
      if (gone) return person.dispose();
      person.parent = groups.get(piece.id)!.node;
      seatNode(person, piece.at, piece.rotationDeg);
      keeper = person;
    }
    let work: Promise<unknown> = Promise.resolve();
    let batch: InsetNativeBatches | undefined;
    let stockWork: Promise<unknown> = Promise.resolve();
    let revision = 0,
      dirty = !!options.pieces;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let joining = Promise.resolve();
    // Models draw as soon as they arrive. If one stalls, still join the rest
    // after three quiet seconds. A late arrival starts another turn.
    function arrived() {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(rebatch, 3000);
    }
    function rebatch() {
      clearTimeout(timer);
      if (dirty) joining = joining.then(join);
      return joining;
    }
    async function join() {
      if (!dirty || gone || root.isDisposed()) return;
      dirty = false;
      const started = revision;
      const sources: AbstractMesh[] = [];
      for (const { piece, node } of groups.values()) {
        if (piece.kind === "keeper" || node.isDisposed()) continue;
        for (const mesh of node.getChildMeshes(false))
          if (!mesh.isDisposed()) sources.push(mesh);
      }
      if (sources.length < 2) {
        batch?.dispose();
        batch = undefined;
        return;
      }
      // Keep the previous batch and the new instances visible until the swap.
      const steps: Generator<void, InsetNativeBatches | undefined> =
        insetNativeBatchSteps(
          scene,
          root,
          sources,
          {
            allowUnidentified: true,
            namePrefix: `shop-batch:${layout.rooms[0]}`,
            manualUpdate: true,
            tileSizeM: 16,
            leaveScene: true,
          },
          batch,
        );
      while (!gone && !root.isDisposed() && started === revision) {
        const done = stepUntil(steps, performance.now() + 2.5);
        if (done) {
          batch = done.value;
          return;
        }
        if (scene.getFrameId() > 0) {
          const ok = await waitPeopleTurn(
            scene,
            () => gone || root.isDisposed() || started !== revision,
            true,
          );
          if (!ok) break;
        } else {
          await new Promise<void>((next) => setTimeout(next));
        }
      }
      // A sale replaced a source mid-build, or the room went away.
      steps.return(undefined);
    }
    // Join after the last request even if more stands come into view while
    // the first ones load.
    function loadDisplays(displays: ShopDisplay[]) {
      const ready: Promise<void> = Promise.all([
        work,
        ...displays.map(place),
      ]).then(() => {
        if (work === ready) return rebatch();
      });
      work = ready;
    }
    const staffed = Promise.all(
      layout.pieces.flatMap((p) =>
        options.keeper && p.kind === "keeper" ? staff(p, options.keeper) : [],
      ),
    );
    return {
      root,
      /** Who stands behind the counter, once dressed. */
      keeper: () => (keeper?.isDisposed() ? undefined : keeper),
      /** Resolves when everything asked for so far stands in its place. */
      ready: () => Promise.all([work, stockWork, staffed]).then(() => {}),
      /** Where the player stands, in the wing's frame, and whether that is in
       * the shop's own room. Goods follow the station's furniture: all of them
       * close by, only the nearest through a doorway or window. */
      look([x, y]: StationPoint, own: boolean) {
        const come: { display: ShopDisplay; distance: number }[] = [];
        let toggled = false;
        const far = ({ at }: ShopDisplay) => Math.hypot(at[0] - x, at[1] - y),
          shelves = layout.displays.filter(({ floor }) => !floor),
          filled = shelves.some(({ id }) => near.has(id)),
          fill =
            Math.min(...shelves.map(far)) <
            (filled ? GOODS_STAY_M : GOODS_COME_M),
          // From the room beside it, a hall of stands comes and goes as one too.
          onFloor = layout.displays.filter(({ floor }) => floor),
          hall =
            own ||
            Math.min(...onFloor.map(far)) <
              (onFloor.some(({ id }) => near.has(id))
                ? GOODS_STAY_M
                : GOODS_COME_M);
        for (const display of layout.displays) {
          const distance = far(display),
            was = near.has(display.id),
            // An empty stand means sold out, so what stands on a floor shows
            // from anywhere in its own hall.
            is =
              (hall && !!display.floor) ||
              (!display.floor && fill) ||
              stationFurnitureIsNear(distance, own, was);
          if (is === was) continue;
          if (is) {
            near.add(display.id);
            if (!firstNearAt.has(display.id))
              firstNearAt.set(display.id, performance.now());
          } else near.delete(display.id);
          const now = drawn.get(display.id);
          // An empty place has nothing in it, or its sign; only a figure hides.
          if (now) {
            now.node.setEnabled(
              !now.warming &&
                is &&
                (display.hold !== "worn" ||
                  left.get(display.definitionId) !== 0),
            );
            toggled = true;
          } else if (is) come.push({ display, distance });
        }
        if (toggled) batch?.update();
        if (!come.length) return;
        come.sort((a, b) => a.distance - b.distance);
        loadDisplays(come.map(({ display }) => display));
      },
      /** Units left by definition; whatever is not named is a full shelf. */
      stock(units: ReadonlyMap<string, number>) {
        const changed = layout.displays.filter(
          (d) => left.get(d.definitionId) !== units.get(d.definitionId),
        );
        left.clear();
        for (const [id, n] of units) left.set(id, n);
        if (!changed.length) return;
        // Placed goods have their models already. Replace them now, without
        // waiting for unrelated downloads. Pending placements read the latest
        // stock after loading. A sold-out figure may never have loaded at all.
        const placed = changed.filter((d) => drawn.has(d.id));
        if (placed.length)
          stockWork = Promise.all(placed.map(place)).then(() => {
            // Hide the replaced pieces now, including a figure with no stock.
            batch?.update();
            return rebatch();
          });
        const figures = changed.filter(
          (d) => d.hold === "worn" && !drawn.has(d.id) && near.has(d.id),
        );
        if (figures.length) loadDisplays(figures);
      },
      /** A wall was cut or rose again; `normal` points into the shop, in the
       * wing's frame. What stands along it follows. */
      setWallLow(normal: readonly [number, number], low: boolean) {
        let toggled = false;
        for (const { piece, node } of groups.values()) {
          // Furniture of the plan stays when its wall is cut, and so do its
          // goods, unless it hangs on that wall.
          if (
            piece.placed
              ? !piece.hung
              : piece.kind !== "wall-case" && piece.kind !== "shelf"
          )
            continue;
          const turn = (piece.rotationDeg * Math.PI) / 180;
          const facing =
            normal[0] * Math.sin(turn) - normal[1] * Math.cos(turn);
          if (facing > 0.99) {
            node.setEnabled(!low);
            toggled = true;
          }
        }
        if (toggled) batch?.update();
      },
      dispose() {
        gone = true;
        clearTimeout(timer);
        batch?.dispose();
        batch = undefined;
        root.dispose();
      },
      /** Closest visible display good on `ray`, working even when batched (#742). */
      pick(
        ray: Ray,
        maxAt: number,
      ): { displayId: string; at: number } | undefined {
        if (gone || root.isDisposed() || !root.isEnabled()) return undefined;
        let best: { displayId: string; at: number } | undefined;
        let limit = maxAt;
        for (const [displayId, { count, node }] of drawn) {
          if (count <= 0 || node.isDisposed() || !node.isEnabled()) continue;
          for (const mesh of node.getChildMeshes(false)) {
            if (mesh.isDisposed() || !mesh.isEnabled()) continue;
            const geom =
              mesh instanceof InstancedMesh
                ? mesh.sourceMesh
                : mesh instanceof Mesh
                  ? mesh
                  : undefined;
            if (!geom || geom.isDisposed() || !geom.getTotalVertices())
              continue;
            const bb = geom.getBoundingInfo().boundingBox;
            const at = rayHitsTransformedBox(
              ray,
              mesh.computeWorldMatrix(true),
              bb.minimum,
              bb.maximum,
              limit,
            );
            if (at !== undefined) {
              limit = at;
              best = { displayId, at };
            }
          }
        }
        return best;
      },
      /** Transformed geometry of one visible display good for outline & portrait. */
      displayModel(
        displayId: string,
        into: Matrix,
      ): StationInspectModel | undefined {
        const entry = drawn.get(displayId);
        if (
          !entry ||
          entry.count <= 0 ||
          entry.node.isDisposed() ||
          !entry.node.isEnabled()
        )
          return undefined;
        return inspectModelFromMeshes(entry.node.getChildMeshes(false), into);
      },
    };
  }
  return {
    show,
    /** Dresses everybody, one after the other. */
    keepers,
    dispose() {
      disposed = true;
      for (const loading of models.values())
        void loading.then((m) => m?.parts.forEach((part) => part.dispose()));
      models.clear();
      empty?.parts.forEach((part) => part.dispose());
      keepers.dispose();
      grey?.dispose();
      finishes.lit.dispose();
      finishes.glow.dispose();
    },
  };
}
