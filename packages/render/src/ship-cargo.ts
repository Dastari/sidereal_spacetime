import { HOLD_CRANE } from "@sidereal/content/gantry";
import {
  holdTrip,
  holdMotion,
  craneRest,
  craneAtRest,
  type CranePose,
} from "@sidereal/sim/crane";
import "@babylonjs/core/Culling/ray";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  type CargoContainerSizeClass,
  type DeckCargoGridBounds,
} from "@sidereal/sim/cargo-containers";
import freightFarHashes from "./freight-far-hashes.json";
import freightHashes from "./freight-hashes.json";
import { dressFreight, dressPiece, finishFreight } from "./freight-paint";
import { addFarVersion } from "./screen-detail";
import type { DockTarget } from "@sidereal/sim/station-cargo";
import { cargoOutlines, createCargoPreview } from "./cargo-preview";
import { assetSha256 } from "./asset-digest";
import { litLike } from "./lit-like";
import { staysSolid } from "./see-player";
import { prepareDrawsAhead } from "./webgpu-pipeline-prewarm";
import { loadHandover } from "./load-handover";
import { openedCrate, type OpenedCrateView } from "./open-crate";
import { openings } from "./openings";
import "./gltf2-loader";
import { setMeshRole } from "./mesh-roles";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";
import { prefabToShipLocal } from "./prefab-ship/frames";

/** Only the actor-filtered ownShipCargoContainers projection is admitted.
 * x and y identify the minimum corner of the rotated footprint in deck cells. */
export type ShipCargoPlacement = Readonly<{
  id: string;
  shipId: string;
  deckId: string;
  sizeClass: string;
  x: number;
  y: number;
  baseZM?: number;
  quarterTurns: number;
  revision: bigint;
  lift?: {
    x: number;
    y: number;
    baseM: number;
    startMicros: bigint;
    pausedMicros: bigint;
  };
}>;

type Deck = {
  shipId: string;
  deckId: string;
  floor: number;
  doc?: ShipPrefabDocumentV1;
};
type Design = {
  source: string;
  sha256: string;
  /** Envelope in plan X, plan Y, height before rotation. Keep gaps to walls. */
  size: readonly [number, number, number];
};

// One digest per authored model. The simulation owns all stacking dimensions.
// Leave a narrow panel gap on each side, never between vertical stack planes.
function designFor(kind: CargoContainerSizeClass): Design {
  if (kind === "suit-propellant-tank")
    return {
      source: "/assets/ship-objects/airlock-r001/eva-propellant.glb",
      sha256:
        "8c0d09aad3d857cf80cc81c901ff8055c9cffce236d166c15efaf4ffc1160b9a",
      size: [0.98, 0.98, 1.25],
    };
  if (kind === "cargo-locker-wall" || kind === "suit-locker-wall")
    return {
      source:
        "/assets/ship-study/wayfarer-authored-r001/glb/props/quarters/prop.props_quarters.locker_lit.glb",
      sha256:
        "f5e7d84d772b3df4046fe8bdff4675cc7098015ab990af2112f6baeb3dde3edf",
      size: [0.81, 0.676, 1.72],
    };
  const spec = cargoContainerSpec(kind)!;
  return {
    source: `/assets/ship-objects/freight-r003/${kind}.glb`,
    sha256: freightHashes[kind],
    size: [
      spec.footprintCellsX - 0.02,
      spec.footprintCellsY - 0.02,
      spec.heightM,
    ],
  };
}

/** The plainer case for the usual height of the camera (#778). Without it the
 * near one stays. */
async function farFreight(
  scene: Scene,
  kind: CargoContainerSizeClass,
  signal: AbortSignal,
) {
  const sha256 = (freightFarHashes as Record<string, string>)[kind];
  if (!sha256) return;
  const source = `/assets/ship-objects/freight-far-r003/${kind}.glb`;
  let asset: AssetContainer | undefined;
  try {
    const response = await fetch(source, { signal });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!response.ok || (await assetSha256(bytes)) !== sha256)
      throw Error("Missing or changed cargo prop " + source);
    if (signal.aborted || scene.isDisposed) return;
    asset = await LoadAssetContainerAsync(bytes, scene, {
      pluginExtension: ".glb",
    });
    const mesh = asset.meshes.find(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    );
    if (!mesh) return;
    return VertexData.ExtractFromMesh(mesh, true, true);
  } catch (error) {
    if (!signal.aborted && !scene.isDisposed)
      console.warn("Far cargo visual unavailable", kind, error);
  } finally {
    asset?.dispose();
  }
}

/** The authored model of a crate, checked against its digest and ready for thin instances: `fit` brings it
 * onto its footprint, middle of the underside at the origin. Undefined when stopped or not available. */
export async function loadFreight(
  scene: Scene,
  kind: CargoContainerSizeClass,
  signal: AbortSignal,
): Promise<{ asset: AssetContainer; meshes: Mesh[]; fit: Matrix } | undefined> {
  const design = designFor(kind);
  let asset: AssetContainer | undefined;
  try {
    const response = await fetch(design.source, { signal });
    if (!response.ok) throw Error("Missing cargo prop " + design.source);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if ((await assetSha256(bytes)) !== design.sha256)
      throw Error("Changed cargo prop " + design.source);
    if (signal.aborted || scene.isDisposed) return;
    const plainer = farFreight(scene, kind, signal);
    asset = await LoadAssetContainerAsync(bytes, scene, {
      pluginExtension: ".glb",
    });
    if (signal.aborted || scene.isDisposed) {
      asset.dispose();
      return;
    }
    const meshes = asset.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0,
    );
    const min = new Vector3(Infinity, Infinity, Infinity),
      max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of meshes) {
      finishFreight(mesh);
      const box = mesh.getBoundingInfo().boundingBox;
      min.minimizeInPlace(box.minimum);
      max.maximizeInPlace(box.maximum);
      // Automatic Babylon pointer picking is disabled by the world scene.
      // The object action uses only this nearest hit's thin-instance index.
      mesh.isPickable = true;
      mesh.thinInstanceEnablePicking = true;
      mesh.receiveShadows = true;
      setMeshRole(mesh, "cargo");
      if (mesh.material instanceof PBRMaterial) {
        mesh.material.emissiveIntensity = Math.min(
          mesh.material.emissiveIntensity,
          1,
        );
        setPbrLightBudget(mesh.material, GAME_PBR_LIGHT_LIMIT);
      }
    }
    const far = await plainer;
    if (signal.aborted || scene.isDisposed) {
      asset.dispose();
      return;
    }
    if (far && meshes.length === 1) addFarVersion(meshes[0]!, far);
    const size = max.subtract(min);
    if (![size.x, size.y, size.z].every((v) => v > 0 && Number.isFinite(v)))
      throw Error("Empty cargo bounds");
    const [w, d, h] = design.size;
    const fit = Matrix.Translation(
      -(min.x + max.x) / 2,
      -min.y,
      -(min.z + max.z) / 2,
    ).multiply(Matrix.Scaling(w / size.x, h / size.y, d / size.z));
    return { asset, meshes, fit };
  } catch (error) {
    asset?.dispose();
    if (!signal.aborted && !scene.isDisposed)
      console.warn("Ship cargo visual unavailable", kind, error);
  }
}

/** Match world.deckCargoGridBounds, including its fallback for non-prefab decks. */
function deckBounds({ doc, floor }: Deck): DeckCargoGridBounds {
  if (!doc?.rooms.length) return { minX: 0, minY: 0, maxX: 16, maxY: 16 };
  const index = Math.max(0, Math.round(floor / 3));
  const matching = doc.rooms.filter((room) => room.deck === index);
  const rooms = matching.length ? matching : doc.rooms;
  return {
    minX: Math.floor(Math.min(...rooms.map((room) => room.rect[0]))),
    minY: Math.floor(Math.min(...rooms.map((room) => room.rect[1]))),
    maxX: Math.ceil(Math.max(...rooms.map((room) => room.rect[2]))),
    maxY: Math.ceil(Math.max(...rooms.map((room) => room.rect[3]))),
  };
}

interface Entry {
  row: ShipCargoPlacement;
  kind: CargoContainerSizeClass;
  pose: Matrix;
  center: Matrix;
  inBounds: boolean;
}

function fitting(deck: Deck) {
  const bounds = deckBounds(deck);
  const origin = deck.doc && prefabOrigin(deck.doc);
  return (row: ShipCargoPlacement): Entry | undefined => {
    const spec = cargoContainerSpec(row.sizeClass);
    const base = row.baseZM ?? 0;
    if (
      !spec ||
      !Number.isSafeInteger(row.x * 2) ||
      !Number.isSafeInteger(row.y * 2) ||
      !Number.isSafeInteger(base * 2) ||
      base < 0 ||
      (spec.mountKind === "wall" && base !== 0)
    )
      return;
    const footprint = cargoFootprintForRotation(spec, row.quarterTurns);
    if (!footprint) return;
    const inBounds =
      row.x >= bounds.minX &&
      row.y >= bounds.minY &&
      row.x + footprint.width <= bounds.maxX &&
      row.y + footprint.height <= bounds.maxY;
    const x = row.x + footprint.width / 2,
      y = row.y + footprint.height / 2;
    const [bx, by, bz] = origin
      ? prefabToShipLocal([x, y, deck.floor], origin)
      : [x, deck.floor, -y];
    const rotation = ((row.quarterTurns + (origin ? 1 : 0)) * Math.PI) / 2;
    // At turn zero the locker's back sits just inside the cell's minimum
    // Y edge. Rotating the entire fitting carries this offset to each edge.
    const offset =
      spec.mountKind === "wall"
        ? (spec.footprintCellsY - designFor(spec.sizeClass).size[1]) / 2 - 0.03
        : 0;
    const center = Matrix.RotationY(rotation);
    center.setTranslationFromFloats(bx, by + base, bz);
    const pose = offset
      ? Matrix.Translation(0, 0, offset).multiply(center)
      : center;
    return { row, kind: spec.sizeClass, pose, center, inBounds };
  };
}

interface Batch {
  abort: AbortController;
  asset?: AssetContainer;
  meshes?: Mesh[];
  fit?: Matrix;
}

/** Share one authored primitive set per class using thin instances. Nothing
 * here writes inventory, collision, interactions, deck selection or movement. */
export function createShipCargo(
  scene: Scene,
  vessel: TransformNode,
  deck: Deck,
  hooks: {
    loaded?: (meshes: Mesh[]) => void;
    changed?: () => void;
    previewMoved?: () => void;
    crane?: (pose: CranePose, dt: number) => void;
  } = {},
) {
  const root = new TransformNode(
    "ship-cargo:" + deck.shipId + ":" + deck.deckId,
    scene,
  );
  root.parent = vessel;
  root.setEnabled(false);
  const fit = fitting(deck);
  const outlines = cargoOutlines(root);
  const batches = new Map<CargoContainerSizeClass, Batch>();
  const entries = new Map<string, Entry>();
  let disposed = false;
  let opened: Mesh | undefined;
  let previous: readonly ShipCargoPlacement[] | undefined;
  let preparing: readonly CargoContainerSizeClass[] | undefined;
  const remaining = new Set<string>();
  const origin = deck.doc && prefabOrigin(deck.doc);
  const handover = loadHandover(scene);
  /** Crates that somebody lifts now, drawn until the arms draw them. */
  let leaving: { entry: Entry; stays: () => boolean }[] = [];
  /** Crates that still come down out of somebody's arms. */
  const landing = new Map<string, () => boolean>();
  const load = (entry: Entry) => ({
    kind: "crate" as const,
    look: entry.kind,
    id: entry.row.id,
    at: entry.pose.multiply(root.computeWorldMatrix(true)),
  });
  function handOver() {
    if (leaving.length) {
      const gone = leaving.filter((l) => !l.stays());
      if (gone.length) {
        leaving = leaving.filter((l) => !gone.includes(l));
        for (const { entry } of gone) rebuild(entry.kind);
      }
    }
    for (const [id, lands] of landing)
      if (!lands()) {
        landing.delete(id);
        const entry = entries.get(id);
        if (entry) rebuild(entry.kind);
      }
  }
  /** Crates that somebody has open, by their ids. */
  const open = new Map<string, OpenedCrateView>();
  function shut(id: string) {
    open.get(id)?.dispose();
    if (open.delete(id)) hooks.changed?.();
  }
  const stopOffering = openings(scene).offer((at, from) => {
    if (disposed || !root.isEnabled()) return undefined;
    const home = Matrix.Invert(root.computeWorldMatrix(true)),
      place = Vector3.TransformCoordinates(at, home);
    let entry: Entry | undefined,
      gap = 0.35;
    for (const one of entries.values()) {
      const spec = cargoContainerSpec(one.kind)!;
      if (!one.kind.startsWith("cargo-crate") || one.row.lift) continue;
      const p = Vector3.TransformCoordinates(place, Matrix.Invert(one.center)),
        off = (n: number, lo: number, hi: number) =>
          Math.max(lo - n, 0, n - hi),
        away = Math.hypot(
          off(p.x, -spec.footprintCellsX / 2, spec.footprintCellsX / 2),
          off(p.y, 0, spec.heightM),
          off(p.z, -spec.footprintCellsY / 2, spec.footprintCellsY / 2),
        );
      if (away < gap) [entry, gap] = [one, away];
    }
    if (!entry) return undefined;
    const { row, kind, pose } = entry,
      known = open.get(row.id);
    if (known) return known.opening;
    const batch = batches.get(kind),
      mesh = batch?.meshes?.[0];
    if (
      !mesh ||
      !batch?.fit ||
      batch.meshes!.length > 1 ||
      landing.has(row.id) ||
      preview?.entry.row.id === row.id
    )
      return undefined;
    const spec = cargoContainerSpec(kind)!,
      inCrate = Matrix.Invert(pose.multiply(root.getWorldMatrix())),
      size = designFor(kind).size,
      top = (row.baseZM ?? 0) + spec.heightM,
      foot = cargoFootprintForRotation(spec, row.quarterTurns)!;
    const eye = scene.activeCamera?.globalPosition;
    const view = openedCrate(
      {
        ...{ mesh, pose, fit: batch.fit, parent: root, id: row.id },
        size: [size[0], size[2], size[1]],
        from: Vector3.TransformCoordinates(from, inCrate),
        eye: eye && Vector3.TransformCoordinates(eye, inCrate),
        covered: [...entries.values()].some((other) => {
          const its = cargoFootprintForRotation(
            cargoContainerSpec(other.kind)!,
            other.row.quarterTurns,
          )!;
          return (
            Math.abs((other.row.baseZM ?? 0) - top) < 0.01 &&
            other.row.x < row.x + foot.width &&
            row.x < other.row.x + its.width &&
            other.row.y < row.y + foot.height &&
            row.y < other.row.y + its.height
          );
        }),
      },
      (meshes) => hooks.loaded?.(meshes),
    );
    if (!view) return undefined;
    open.set(row.id, view);
    rebuild(kind);
    hooks.changed?.();
    return view.opening;
  });
  function stepOpen() {
    if (!open.size) return;
    const dt = scene.getEngine().getDeltaTime() / 1000;
    for (const [id, view] of open) {
      const entry = entries.get(id);
      if (entry && view.step(dt)) continue;
      shut(id);
      if (entry) rebuild(entry.kind);
    }
  }
  let lifting: Entry | undefined;
  // Follow only an admitted trip. Reconnecting or pausing never restarts
  // the lift. The original instance is carried, with no duplicate model.
  function animate() {
    handOver();
    stepOpen();
    const entry = lifting,
      lift = entry?.row.lift;
    if (!entry || !lift || !origin) return;
    const trip = holdTrip(entry.row.sizeClass, entry.row, lift);
    if (!trip) return;
    const seconds = Math.max(
      0,
      Number(
        (lift.pausedMicros || BigInt(Date.now()) * 1000n) - lift.startMicros,
      ) / 1e6,
    );
    const {
      pose,
      load: { at, z },
    } = holdMotion(trip, seconds);
    if (lift.pausedMicros) pose.moving = false;
    hooks.crane?.(pose, scene.getEngine().getDeltaTime() / 1000);
    entry.pose = entry.center.clone();
    entry.pose.setTranslationFromFloats(
      origin[1] - at[1],
      deck.floor + z,
      origin[0] - at[0],
    );
    rebuild(entry.kind);
  }
  let preview:
    | {
        entry: Entry;
        valid: boolean;
        visual: ReturnType<typeof createCargoPreview>;
      }
    | undefined;

  function rebuild(kind: CargoContainerSizeClass) {
    const batch = batches.get(kind);
    const selected = [
      ...entries.values(),
      ...leaving.map(({ entry }) => entry),
    ].filter(
      (e) =>
        e.kind === kind &&
        e.row.id !== preview?.entry.row.id &&
        !open.has(e.row.id) &&
        !landing.has(e.row.id),
    );
    const visual = preview?.entry.kind === kind ? preview.visual : undefined;
    // One that comes down out of somebody's arms is drawn in a moment.
    const comes = [...landing.keys()].some(
      (id) => entries.get(id)?.kind === kind,
    );
    // An open one shows its own meshes, and comes back into this list.
    const stays = [...open.keys()].some((id) => entries.get(id)?.kind === kind);
    if (
      !selected.length &&
      !visual &&
      !comes &&
      !stays &&
      !preparing?.includes(kind)
    ) {
      batches.delete(kind);
      batch?.abort.abort();
      batch?.asset?.dispose();
      return;
    }
    if (!batch) {
      const fresh: Batch = { abort: new AbortController() };
      batches.set(kind, fresh);
      void loadBatch(kind, fresh);
      return;
    }
    if (!batch.meshes || !batch.fit) return;
    visual?.bind(batch.meshes, batch.fit);
    const ids = selected.map(({ row }) => row.id);
    for (const mesh of batch.meshes) {
      mesh.setEnabled(selected.length > 0);
      mesh.metadata.shipCargoIds = ids;
    }
    if (!selected.length) return;
    const transforms = new Float32Array(selected.length * 16);
    selected.forEach(({ pose }, index) =>
      batch.fit!.multiplyToArray(pose, transforms, index * 16),
    );
    for (const mesh of batch.meshes) {
      mesh.thinInstanceSetBuffer("matrix", transforms, 16, true);
      dressFreight(mesh, ids);
    }
  }

  async function loadBatch(kind: CargoContainerSizeClass, batch: Batch) {
    const model = await loadFreight(scene, kind, batch.abort.signal);
    if (!model) return;
    Object.assign(batch, model);
    rebuild(kind);
    model.asset.addAllToScene();
    for (const node of model.asset.rootNodes) node.parent = root;
    hooks.loaded?.(model.meshes);
    hooks.changed?.();
    // The pieces of an open crate need shaders of their own. All kinds share them.
    const [source] = model.meshes;
    if (opened || disposed || !source || !kind.startsWith("cargo-crate"))
      return;
    opened = freightSample(source, "open crate shader", true);
    const unlit = litLike(opened, source, true);
    opened.onDisposeObservable.addOnce(unlit);
    // Its material goes with the last crate of this kind.
    source.onDisposeObservable.addOnce(() => {
      opened?.dispose();
      opened = undefined;
    });
    void prepareDrawsAhead(
      scene,
      [opened],
      () => !!opened && !disposed,
      "ship-bank",
    );
  }

  function clearPreview() {
    if (!preview) return;
    const { entry, visual } = preview;
    preview = undefined;
    visual.dispose();
    rebuild(entry.kind);
    hooks.changed?.();
  }

  return {
    destinations(
      shipId: string | undefined,
      targets: readonly DockTarget[] | undefined,
      shown: (x: number, y: number, door: boolean) => boolean,
    ) {
      if (
        outlines.update(shipId === deck.shipId ? targets : undefined, (t) => {
          if (t.deckId !== deck.deckId) return;
          const centre = fit({
            ...t,
            shipId: deck.shipId,
            revision: 0n,
          })?.center;
          return centre && shown(centre.m[12], -centre.m[14], false)
            ? centre
            : undefined;
        })
      )
        hooks.changed?.();
    },
    get previewActive() {
      return !!preview;
    },
    clearPreview,
    showPreview(row: ShipCargoPlacement, valid: boolean) {
      if (disposed || scene.isDisposed) return false;
      const placed = entries.get(row.id);
      const entry =
        row.shipId === deck.shipId && row.deckId === deck.deckId
          ? fit(row)
          : undefined;
      if (!entry || (placed && placed.kind !== entry.kind)) {
        clearPreview();
        return false;
      }
      valid = valid && entry.inBounds;
      const old = preview?.entry.row;
      const same = old?.id === row.id && old.sizeClass === row.sizeClass;
      if (
        same &&
        old.x === row.x &&
        old.y === row.y &&
        old.baseZM === row.baseZM &&
        old.quarterTurns === row.quarterTurns &&
        preview?.valid === valid
      )
        return true;
      if (preview && preview.entry.kind !== entry.kind) clearPreview();
      const visual =
        preview?.visual ??
        createCargoPreview(root, cargoContainerSpec(entry.kind)!);
      preview = { entry, valid, visual };
      visual.move(entry.center, entry.pose, valid);
      if (!same) {
        rebuild(entry.kind);
        hooks.changed?.();
      } else hooks.previewMoved?.();
      return true;
    },
    /** Picking ray in the same deck grid metres as the authoritative row. */
    ray(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
      const rect = canvas.getBoundingClientRect();
      if (
        disposed ||
        !scene.activeCamera ||
        rect.width <= 0 ||
        rect.height <= 0 ||
        !Number.isFinite(clientX) ||
        !Number.isFinite(clientY)
      )
        return;
      const engine = scene.getEngine();
      const ray = scene.createPickingRay(
        ((clientX - rect.left) / rect.width) *
          engine.getRenderWidth() *
          engine.getHardwareScalingLevel(),
        ((clientY - rect.top) / rect.height) *
          engine.getRenderHeight() *
          engine.getHardwareScalingLevel(),
        vessel.computeWorldMatrix(true),
        scene.activeCamera,
      );
      const p = ray.origin,
        d = ray.direction;
      const start: [number, number, number] = origin
        ? [origin[0] - p.z, origin[1] - p.x, p.y]
        : [p.x, -p.z, p.y];
      const direction: [number, number, number] = origin
        ? [-d.z, -d.x, d.y]
        : [d.x, -d.z, d.y];
      return { origin: start, direction, floor: deck.floor };
    },
    update(
      rows: readonly ShipCargoPlacement[] | undefined,
      deckId: string | undefined,
      visible: boolean,
      incoming?: readonly CargoContainerSizeClass[],
    ) {
      if (disposed) return;
      const matches = deckId === deck.deckId;
      root.setEnabled(matches && visible);
      if (!matches) clearPreview();
      const accepted = matches ? rows : undefined;
      let dirty: Set<CargoContainerSizeClass> | undefined;
      const mark = (kind: CargoContainerSizeClass) =>
        (dirty ??= new Set()).add(kind);
      // Warm the actual model on approach. A warm batch has no instances
      // until the authoritative ship grid places the crate. Release on abort.
      const next = matches ? incoming : undefined;
      if (next !== preparing) {
        preparing?.forEach((kind) => {
          if (!next?.includes(kind)) mark(kind);
        });
        next?.forEach((kind) => {
          if (!preparing?.includes(kind)) mark(kind);
        });
        preparing = next;
      }
      if (previous === accepted && !dirty) return animate();
      const known = previous !== undefined && accepted !== undefined;
      previous = accepted;
      const moving = preview && entries.get(preview.entry.row.id);
      // Compare revisions in linear time. The streamed projection may be
      // replaced with a new array even when only unrelated state changed.
      for (const id of entries.keys()) remaining.add(id);
      if (accepted)
        for (const row of accepted) {
          if (row.shipId !== deck.shipId || row.deckId !== deck.deckId)
            continue;
          remaining.delete(row.id);
          const old = entries.get(row.id);
          if (
            old &&
            (old.row.revision > row.revision ||
              (old.row.revision === row.revision &&
                old.row.lift?.startMicros === row.lift?.startMicros &&
                old.row.lift?.pausedMicros === row.lift?.pausedMicros))
          )
            continue;
          if (old) mark(old.kind);
          const next = fit(row);
          if (!next?.inBounds) {
            entries.delete(row.id);
            continue;
          }
          entries.set(row.id, next);
          open.get(row.id)?.place(next.pose);
          mark(next.kind);
          const lands =
            known &&
            !old &&
            handover.arrive(load(next), () => !!batches.get(next.kind)?.meshes);
          if (lands) landing.set(row.id, lands);
        }
      for (const id of remaining) {
        const gone = entries.get(id)!;
        mark(gone.kind);
        entries.delete(id);
        landing.delete(id);
        // Drawn on for a moment: whoever lifts it may say so a picture later, and a model
        // that is thrown away in between would have to load again.
        if (known)
          leaving.push({ entry: gone, stays: handover.leave(load(gone)) });
      }
      if (deck.doc?.rooms.some((r) => r.tallHold)) {
        const next = [...entries.values()].find((e) => e.row.lift);
        if (lifting && !next)
          hooks.crane?.(craneAtRest(HOLD_CRANE, craneRest(HOLD_CRANE)), 0);
        lifting = next;
      }
      remaining.clear();
      // Revoke a move if the installed source disappears from the projection.
      // New placements intentionally start without an accepted source.
      if (
        moving &&
        preview &&
        entries.get(moving.row.id)?.kind !== moving.kind
      ) {
        preview.visual.dispose();
        preview = undefined;
      }
      animate();
      if (dirty) {
        for (const kind of dirty) rebuild(kind);
        hooks.changed?.();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopOffering();
      for (const id of [...open.keys()]) shut(id);
      outlines.dispose();
      preview?.visual.dispose();
      preview = undefined;
      for (const batch of batches.values()) {
        batch.abort.abort();
        batch.asset?.dispose();
      }
      batches.clear();
      entries.clear();
      root.dispose();
    },
  };
}

/** A hidden case like `source`, for its shaders: a copy among copies, or the pieces of an open one. */
function freightSample(source: Mesh, name: string, open = false) {
  const sample = new Mesh(name, source.getScene());
  sample.setEnabled(false);
  sample.isVisible = false;
  source.geometry!.applyToMesh(sample);
  sample.material = source.material;
  if (open) {
    sample.makeGeometryUnique();
    dressPiece(sample, name);
  } else {
    sample.thinInstanceSetBuffer(
      "matrix",
      new Float32Array(Matrix.IdentityReadOnly.asArray()),
      16,
      true,
    );
    dressFreight(sample, [name]);
  }
  return setMeshRole(sample, "cargo");
}
/** Hidden cases that need the shaders of all others: aboard, in space and on a quay. So none is built in
 * the middle of the game when the first of them comes into view. */
export async function freightShaderSamples(scene: Scene) {
  const abort = new AbortController(),
    off = scene.onDisposeObservable.addOnce(() => abort.abort()),
    model = await loadFreight(scene, "cargo-crate-quarter", abort.signal);
  scene.onDisposeObservable.remove(off);
  const source = model?.meshes[0];
  if (!model || !source) return [];
  model.asset.addAllToScene();
  source.setEnabled(false);
  return ["ship", "held ship", "outside", "station", "held station"].map(
    (kind) => {
      const sample = freightSample(source, "freight shader " + kind);
      // Like the people there, without the lights of space.
      litLike(sample, source);
      // In somebody's arms it never opens for the view of them.
      if (kind.startsWith("held")) staysSolid(sample);
      if (kind.endsWith("station")) {
        sample.layerMask |= 0x10000000;
        sample._resyncLightSources();
      }
      return sample;
    },
  );
}
