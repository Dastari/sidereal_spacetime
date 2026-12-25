/**
 * The real things in the armoury's cases, racks, islands and on its figures
 * (#490). Presentation only: what stands where comes from the same list the
 * server gives from. All models are in one file, already simplified and with
 * their colours in the points (scripts/art_library/station_armoury/bake.ts), so
 * a part of the room is one mesh and a second one for what glows.
 */
import type { Ray } from "@babylonjs/core/Culling/ray";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF/2.0";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { armouryLooks } from "@sidereal/content/gear-sets";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { placedShopPieces } from "@sidereal/content/station-shop-pieces";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import {
  ARMOURY_ROOM,
  armouryOf,
  armourySpare,
  type PlacedCrate,
  uniquesRacks,
} from "@sidereal/sim/station-armoury";
import {
  type RackSlot,
  type StationRack,
  stationRacks,
} from "@sidereal/sim/station-racks";
import {
  type CompiledStation,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { compactGeometry } from "../compact-geometry";
import { setPbrLightBudget, GAME_PBR_LIGHT_LIMIT } from "../pbr-light-budget";
import {
  bounds,
  FIGURE_SCALE,
  joined,
  KINDS,
  placed,
  rackFinishes,
  rackThings,
  seatInPlace,
  type Finishes,
  type Kind,
  type RackModel,
} from "../rack-display";
import { createShopKeepers } from "../station-shops/keeper";
import type { StationView } from "../station/station-view";
import {
  inspectModelFromMeshes,
  inspectModelFromVertexData,
  rayHitsTransformedBox,
  type StationInspectModel,
} from "../station/inspect-model";
import { watchDetail } from "../screen-detail";
import { FITTINGS, PLATE_AT } from "./fittings";

/** The full models, for a player who zooms in or looks at one thing. */
export const ARMOURY_GOODS_URL = "/assets/station/armoury-r001/goods.glb";
/** The same things with fewer triangles, for the usual height of the camera. */
export const ARMOURY_GOODS_FAR_URL =
  "/assets/station/armoury-far-r001/goods.glb";
export type GoodModels = ReadonlyMap<string, RackModel>;

export async function loadArmouryGoods(
  scene: Scene,
  url = ARMOURY_GOODS_URL,
): Promise<GoodModels> {
  const file = await LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
  });
  try {
    const models = new Map<string, RackModel>();
    for (const mesh of file.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
      const data = VertexData.ExtractFromMesh(mesh, true, true);
      data.transform(mesh.computeWorldMatrix(true));
      // Colours are stored as their root, so that dark tones keep their steps.
      data.colors = Float32Array.from(data.colors!, (v, i) =>
        i % 4 === 3 ? 1 : v * v,
      );
      // A thing that also glows comes as two meshes, numbered after its name.
      const name = mesh.name.replace(/_primitive\d+$/, "");
      const model = models.get(name) ?? {};
      model[mesh.material?.name === "glow" ? "glow" : "lit"] = data;
      models.set(name, model);
    }
    return models;
  } finally {
    file.dispose();
  }
}

// ------------------------------------------------------- what stands where

/** One thing to draw, in the frame of the station's deck: y up, north is -z. */
export interface StandingGood {
  id: string;
  matrix: Matrix;
  /** Station metres. */
  at: readonly [number, number];
  /** What of the armoury's list it is. */
  good?: PlacedGood;
}
type PlacedGood = PlacedCrate["goods"][number];
/** Drones hang over their plinth as they do in the air. */
const HOVER_M = 0.22,
  DRONE_MAX_M = 1.9;

/** Puts things into the room, in the frame of its wing. */
function standing({ plan }: CompiledStation) {
  const out: StandingGood[] = [];
  const room = plan.rooms.find(({ id }) => id === ARMOURY_ROOM),
    wing = plan.wings.find(({ id }) => id === room?.wing);
  const stand =
    wing &&
    ((
      id: string,
      own: Matrix,
      at: readonly [number, number],
      heightM: number,
      turnDeg: number,
      good?: PlacedGood,
    ) => {
      const [x, y] = wingToStation(wing, [...at]);
      out.push({
        id,
        good,
        at: [x, y],
        matrix: own
          .multiply(
            Matrix.RotationY(((turnDeg + wing.angleDeg) * Math.PI) / 180),
          )
          .multiply(Matrix.Translation(x, heightM, -y)),
      });
    });
  return { out, stand };
}
/** Shining backs behind the guns, and plates where nothing stands yet. */
export function armouryFittings(station: CompiledStation): StandingGood[] {
  const { out, stand } = standing(station);
  if (!stand || !station.furnish) return out;
  const spare = new Set(armourySpare(station).map(({ id }) => id)),
    signed = new Set(
      uniquesRacks(station.furnish, ARMOURY_ROOM).map(({ piece }) => piece.id),
    );
  for (const piece of placedShopPieces(station.furnish, ARMOURY_ROOM).pieces) {
    const free = spare.has(piece.id);
    // The sign of a faction's rack says so already.
    if (free && signed.has(piece.id)) continue;
    const id = free ? "reserved" : `back:${piece.kind}`,
      own = free ? PLATE_AT[piece.kind] : Matrix.Identity();
    if (own && FITTINGS.has(id)) stand(id, own, piece.at, 0, piece.rotationDeg);
  }
  return out;
}

export function armouryGoods(
  station: CompiledStation,
  models: GoodModels,
): StandingGood[] {
  const { out, stand } = standing(station);
  if (!stand || !station.furnish) return out;
  for (const { goods } of armouryOf(station).values())
    for (const good of goods) {
      const { id, place } = good,
        model = models.get(id),
        own = model && seatInPlace(model, good);
      if (own) stand(id, own, place.at, place.heightM, place.rotationDeg, good);
    }
  const plinths = placedShopPieces(station.furnish, ARMOURY_ROOM).places.filter(
    ({ kind }) => kind === "plinth",
  );
  (Object.keys(DRONES) as DroneType[]).forEach((type, i) => {
    const place = plinths[i],
      model = models.get(`drone:${type}`);
    if (!place || !model) return;
    const { size, middle, min } = bounds(model),
      scale = Math.min(1, DRONE_MAX_M / Math.max(size.x, size.z));
    stand(
      `drone:${type}`,
      Matrix.Translation(-middle.x, -min.y, -middle.z)
        .multiply(Matrix.Scaling(scale, scale, scale))
        .multiply(Matrix.Translation(0, HOVER_M, 0)),
      place.at,
      place.heightM,
      place.rotationDeg,
    );
  });
  return out;
}

// ------------------------------------------------------------------ drawing

/** Floor tile size (metres) for splitting large armoury batches so off-screen parts cull. */
const TILE_M = 16;

type Piece = Pick<StandingGood, "id" | "matrix" | "good">;

/** Stands everything in its place under the room's node: the far models at
 * once, the near ones of a part of the room when it is first seen from close. */
export function drawArmouryGoods(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  models: GoodModels,
  finishes: Finishes,
  loadNear?: () => Promise<GoodModels>,
) {
  const all = [...armouryGoods(station, models), ...armouryFittings(station)];
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const { at } of all) {
    if (at[0] < minX) minX = at[0];
    if (at[0] > maxX) maxX = at[0];
    if (at[1] < minY) minY = at[1];
    if (at[1] > maxY) maxY = at[1];
  }
  const spanX = maxX - minX,
    spanY = maxY - minY,
    tilesX = all.length ? Math.max(1, Math.round(spanX / TILE_M)) : 1,
    tilesY = all.length ? Math.max(1, Math.round(spanY / TILE_M)) : 1;
  const tiles = new Map<string, Piece[]>();
  for (const { id, matrix, at, good } of all) {
    const tx = Math.min(
        tilesX - 1,
        Math.max(0, Math.floor(((at[0] - minX) / (spanX || 1)) * tilesX)),
      ),
      ty = Math.min(
        tilesY - 1,
        Math.max(0, Math.floor(((at[1] - minY) / (spanY || 1)) * tilesY)),
      );
    const key = `${tx},${ty}`;
    let list = tiles.get(key);
    if (!list) tiles.set(key, (list = []));
    list.push({ id, matrix, good });
  }
  const meshes: Mesh[] = [],
    /** Where the faces of a good are in the mesh it shares. */
    faces = new Map<PlacedGood, { mesh: Mesh; from: number; to: number }[]>();
  const whole = new Map<Mesh, Uint32Array>();
  let hidden: ReadonlySet<PlacedGood> = new Set();
  function leaveOut(mesh: Mesh) {
    let all = whole.get(mesh);
    if (!all) whole.set(mesh, (all = Uint32Array.from(mesh.getIndices()!)));
    const left = all.slice();
    for (const good of hidden)
      for (const at of faces.get(good) ?? [])
        // Faces without a size: nothing is drawn, nothing else moves.
        if (at.mesh === mesh) left.fill(all[at.from]!, at.from, at.to);
    mesh.updateIndices(left);
  }
  function merged(
    name: string,
    kind: Kind,
    pieces: readonly Piece[],
    from: GoodModels,
  ) {
    const list = pieces.flatMap(({ id, matrix, good }) => {
      // A thing without a near model keeps its far one.
      const data = (from.get(id) ?? models.get(id) ?? FITTINGS.get(id))?.[kind];
      return data ? [{ data: placed(data, matrix), good }] : [];
    });
    if (!list.length) return undefined;
    const counts = list.map(({ data }) => data.indices!.length),
      mesh = joined(
        scene,
        name,
        list.map(({ data }) => data),
        finishes[kind],
        parent,
      );
    meshes.push(mesh);
    let at = 0;
    list.forEach(({ good }, i) => {
      const to = at + counts[i]!;
      if (good)
        faces.set(good, [...(faces.get(good) ?? []), { mesh, from: at, to }]);
      at = to;
    });
    if (hidden.size) leaveOut(mesh);
    return mesh;
  }
  // What glows is a few flat strips: it needs no second version.
  merged("armoury-goods:room:glow", "glow", all, models);
  let building: Promise<unknown> = Promise.resolve();
  for (const [key, list] of tiles) {
    const far = merged(`armoury-goods:${key}:lit`, "lit", list, models);
    if (!far || !loadNear) continue;
    let wanted = false,
      asked = false,
      near: Mesh | undefined;
    const show = () => {
      if (far.isDisposed()) return;
      near?.setEnabled(wanted);
      far.setEnabled(!wanted || !near);
    };
    const build = (from: GoodModels) => {
      if (far.isDisposed()) return;
      near = merged(`armoury-goods:${key}:near`, "lit", list, from);
      show();
    };
    watchDetail(
      scene,
      far,
      (close) => {
        wanted = close;
        if (close && !asked) {
          asked = true;
          // One part of the room at a time, so that no picture waits for all.
          building = building
            .then(loadNear)
            .then((from) =>
              setTimeout(() => {
                if (!scene.isDisposed) build(from);
              }),
            )
            .catch((error: unknown) =>
              console.warn("near armoury goods unavailable", error),
            );
        }
        show();
      },
      () => parent.isEnabled(),
    );
  }
  return {
    meshes,
    /** Leaves these out; the others stand. Only lists of faces are written, so
     * a gun that is taken costs the picture no rebuilding. */
    hide(goods: ReadonlySet<PlacedGood>) {
      const changed = new Set(
        [...goods, ...hidden]
          .filter((good) => goods.has(good) !== hidden.has(good))
          .flatMap((good) => (faces.get(good) ?? []).map(({ mesh }) => mesh)),
      );
      hidden = goods;
      for (const mesh of changed) leaveOut(mesh);
    },
  };
}

// ----------------------------------------------------- what people have hung

/** A place in a rack where something else is than the station keeps there; an
 * empty name where nothing is. */
export interface RackSlotLook {
  rackId: string;
  slotId: string;
  definitionId: string;
}
const rowsKey = (rows: readonly RackSlotLook[]) =>
  rows
    .map((r) => `${r.rackId}|${r.slotId}|${r.definitionId}`)
    .sort()
    .join();
/** The look of every item that is in the file. */
const lookOf = new Map(
  armouryLooks()
    .filter((look) => look.as !== "figure")
    .flatMap((look) =>
      look.entries.flatMap(({ items }) =>
        items.map((id) => [id, look.id] as const),
      ),
    ),
);

/** The racks as they are now, over the full ones of the file (#654). */
function drawRackChanges(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  models: GoodModels,
  finishes: Finishes,
  full: ReturnType<typeof drawArmouryGoods>,
  figures: () => ReturnType<typeof createShopKeepers>,
) {
  const racks = stationRacks(station),
    /** Things that are not in the file, once they are read. */
    others = rackThings(scene, finishes, () => draw()),
    stands = new Map<string, { worn: string; node?: TransformNode }>(),
    /** Figures whose own clothes have to go. */
    undressed = new Set<PlacedGood>();
  let rows: readonly RackSlotLook[] = [],
    shown: string | undefined,
    things: Mesh[] = [],
    work: Promise<unknown> = Promise.resolve(),
    gone = false;
  const also = (some: Promise<unknown>) =>
    void (work = Promise.all([work, some]));
  const modelOf = (definitionId: string) =>
    models.get(lookOf.get(definitionId) ?? "") ?? others.model(definitionId);

  const stand = standing(station);

  function dressStand(rack: StationRack, looks: ReadonlyMap<string, string>) {
    const [{ good }] = rack.slots as [RackSlot],
      worn = rack.slots
        .map(
          ({ spec, stock }) =>
            looks.get(spec.slotId) ?? stock?.definitionId ?? "",
        )
        .filter(Boolean);
    const key = looks.size ? worn.join() : "stock",
      now = stands.get(rack.id);
    if ((now?.worn ?? "stock") === key) return;
    const next = { worn: key } as { worn: string; node?: TransformNode };
    stands.set(rack.id, next);
    // What stood there stays until the new one is dressed.
    const change = (node?: TransformNode) => {
      now?.node?.dispose();
      next.node = node;
      if (looks.size) undressed.add(good);
      else undressed.delete(good);
      draw();
    };
    if (!looks.size || !worn.length) return change();
    next.node = now?.node;
    also(
      figures()
        .wear(worn)
        .then((node) => {
          if (!node) return;
          if (gone || stands.get(rack.id) !== next) return node.dispose();
          stand.stand!(
            rack.id,
            Matrix.Scaling(FIGURE_SCALE, FIGURE_SCALE, FIGURE_SCALE),
            good.place.at,
            good.place.heightM,
            good.place.rotationDeg,
          );
          node.parent = parent;
          node.rotationQuaternion ??= new Quaternion();
          stand.out
            .pop()!
            .matrix.decompose(
              node.scaling,
              node.rotationQuaternion,
              node.position,
            );
          change(node);
        }),
    );
  }
  function draw() {
    const away = new Set(undressed),
      parts: Record<Kind, VertexData[]> = { lit: [], glow: [] };
    for (const row of rows) {
      const slot = racks
        .get(row.rackId)
        ?.slots.find(({ spec }) => spec.slotId === row.slotId);
      if (!slot || slot.good.place.hold === "worn") continue;
      away.add(slot.good);
      const model = row.definitionId && modelOf(row.definitionId),
        own = model && seatInPlace(model, slot.good);
      if (!own) continue;
      const { at, heightM, rotationDeg } = slot.good.place;
      stand.stand!(row.definitionId, own, at, heightM, rotationDeg);
      const { matrix } = stand.out.pop()!;
      for (const kind of KINDS)
        if (model[kind]) parts[kind].push(placed(model[kind], matrix));
    }
    full.hide(away);
    for (const mesh of things) mesh.dispose();
    things = KINDS.filter((kind) => parts[kind].length).map((kind) =>
      joined(
        scene,
        `armoury-goods:racks:${kind}`,
        parts[kind],
        finishes[kind],
        parent,
      ),
    );
  }
  return {
    show(next: readonly RackSlotLook[]) {
      const key = rowsKey(next);
      if (key === (shown ?? "") || !stand.stand) return;
      shown = key;
      rows = next;
      draw();
      const looks = new Map<string, Map<string, string>>(
        [...stands.keys()].map((id) => [id, new Map()]),
      );
      for (const { rackId, slotId, definitionId } of next)
        if (racks.get(rackId)?.slots[0]!.good.place.hold === "worn")
          looks.set(
            rackId,
            (looks.get(rackId) ?? new Map()).set(slotId, definitionId),
          );
      for (const [id, of] of looks) dressStand(racks.get(id)!, of);
    },
    modelFor: (definitionId: string) =>
      models.get(lookOf.get(definitionId) ?? "") ?? others.known(definitionId),
    standNode: (rackId: string) => stands.get(rackId)?.node,
    undressed: () => undressed as ReadonlySet<PlacedGood>,
    /** Waits also for what the waiting brought up. */
    async ready() {
      for (let last; last !== work;) await (last = work);
      await others.ready();
    },
    dispose() {
      gone = true;
      others.dispose();
      for (const mesh of things) mesh.dispose();
      for (const { node } of stands.values()) node?.dispose();
    },
  };
}

/** Fills the armoury when it first comes into view; it then hides and shows
 * with its room. */
export function attachStationArmoury(
  scene: Scene,
  view: StationView,
  load = () => loadArmouryGoods(scene, ARMOURY_GOODS_FAR_URL),
  loadNear = () => loadArmouryGoods(scene),
) {
  let gone = false,
    loading: Promise<void> = Promise.resolve(),
    models: ReturnType<typeof load> | undefined,
    loadedModels: GoodModels | undefined,
    nearModels: Promise<GoodModels> | undefined,
    closeModels: GoodModels | undefined,
    standingList: StandingGood[] = [],
    room: TransformNode | undefined,
    full: ReturnType<typeof drawArmouryGoods> | undefined,
    changes: ReturnType<typeof drawRackChanges> | undefined,
    rows: readonly RackSlotLook[] = [],
    figures: ReturnType<typeof createShopKeepers> | undefined,
    finishes: Finishes | undefined;
  const near = () =>
    (nearModels ??= loadNear().then((models) => (closeModels = models)));
  const racks = stationRacks(view.station);
  const standHelper = standing(view.station);
  const modelBoundsCache = new WeakMap<
    RackModel,
    { min: Vector3; max: Vector3 }
  >();
  const boxOfModel = (m: RackModel) => {
    let cached = modelBoundsCache.get(m);
    if (!cached) {
      const { min, size } = bounds(m);
      cached = { min, max: min.add(size) };
      modelBoundsCache.set(m, cached);
    }
    return cached;
  };
  /** Live visible armoury display items (excluding emptied rack slots). */
  function liveItems(): {
    id: string;
    /** Its name in the file of models. */
    look?: string;
    model?: RackModel;
    matrix?: Matrix;
    node?: TransformNode;
  }[] {
    if (
      gone ||
      !loadedModels ||
      !room ||
      room.isDisposed() ||
      !room.isEnabled() ||
      !view.rooms.visible.has(ARMOURY_ROOM)
    )
      return [];
    const byGood = new Map(
      standingList.filter((s) => s.good).map((s) => [s.good!, s]),
    );
    const override = new Map(
      rows.map((r) => [`${r.rackId}|${r.slotId}`, r.definitionId]),
    );
    const undressed = changes?.undressed();
    const out: ReturnType<typeof liveItems> = [];
    for (const rack of racks.values()) {
      const first = rack.slots[0];
      if (!first) continue;
      if (first.good.place.hold === "worn") {
        const node = changes?.standNode(rack.id);
        if (node && !node.isDisposed() && node.isEnabled()) {
          out.push({ id: `armoury:${rack.id}|${first.spec.slotId}`, node });
          continue;
        }
        if (undressed?.has(first.good)) continue;
        const base = byGood.get(first.good),
          model = base && loadedModels.get(base.id);
        if (base && model)
          out.push({
            id: `armoury:${rack.id}|${first.spec.slotId}`,
            look: base.id,
            model,
            matrix: base.matrix,
          });
        continue;
      }
      for (const slot of rack.slots) {
        const key = `${rack.id}|${slot.spec.slotId}`;
        if (override.has(key)) {
          const defId = override.get(key)!;
          if (!defId) continue;
          const model = changes?.modelFor(defId),
            own = model && seatInPlace(model, slot.good);
          if (!model || !own || !standHelper.stand) continue;
          const { at, heightM, rotationDeg } = slot.good.place;
          standHelper.stand(defId, own, at, heightM, rotationDeg);
          const { matrix } = standHelper.out.pop()!;
          out.push({
            id: `armoury:${key}`,
            look: lookOf.get(defId),
            model,
            matrix,
          });
        } else {
          const base = byGood.get(slot.good),
            model = base && loadedModels.get(base.id);
          if (base && model)
            out.push({
              id: `armoury:${key}`,
              look: base.id,
              model,
              matrix: base.matrix,
            });
        }
      }
    }
    for (const entry of standingList) {
      if (!entry.id.startsWith("drone:")) continue;
      const model = loadedModels.get(entry.id);
      if (model)
        out.push({
          id: `armoury:${entry.id}`,
          look: entry.id,
          model,
          matrix: entry.matrix,
        });
    }
    return out;
  }
  const finish = () => {
    if (finishes) return finishes;
    return (finishes = rackFinishes(scene, "armoury-goods"));
  };
  const clear = () => {
    changes?.dispose();
    for (const mesh of full?.meshes ?? []) mesh.dispose();
    changes = full = undefined;
  };
  const stop = view.rooms.onVisible((rooms) => {
    if (!rooms.has(ARMOURY_ROOM)) return;
    const node = view.rooms.node(ARMOURY_ROOM);
    // The room is released when the player is far away, and its goods with it.
    if (!node || node === room) return;
    room = node;
    clear();
    loading = (models ??= load()).then(
      (models) => {
        if (gone || node !== room || node.isDisposed()) return;
        loadedModels = models;
        standingList = armouryGoods(view.station, models);
        const own = finish();
        full = drawArmouryGoods(scene, node, view.station, models, own, near);
        changes = drawRackChanges(
          scene,
          node,
          view.station,
          models,
          own,
          full,
          () => (figures ??= createShopKeepers(scene, own)),
        );
        changes.show(rows);
      },
      (error: unknown) => {
        // The cases stay empty; everything can still be taken.
        console.warn("armoury goods unavailable", error);
      },
    );
  });
  return {
    /** When what was asked for so far stands, for pictures and tests. */
    ready: () => loading.then(() => changes?.ready()),
    /** What the server says of places that are not as the station keeps them. */
    racks(next: readonly RackSlotLook[]) {
      rows = next;
      changes?.show(next);
    },
    /** Closest visible armoury good along `ray` (`armoury:<rackId>|<slotId>` or `armoury:drone:<type>`). */
    pickGood(ray: Ray, maxAt: number): { id: string; at: number } | undefined {
      const items = liveItems();
      if (!items.length || !room) return undefined;
      const roomWorld = room.computeWorldMatrix(true);
      let best: { id: string; at: number } | undefined;
      let limit = maxAt;
      for (const item of items) {
        if (item.node) {
          for (const mesh of item.node.getChildMeshes(false)) {
            if (mesh.isDisposed() || !mesh.getTotalVertices()) continue;
            const bb = mesh.getBoundingInfo().boundingBox;
            const at = rayHitsTransformedBox(
              ray,
              mesh.computeWorldMatrix(true),
              bb.minimum,
              bb.maximum,
              limit,
            );
            if (at !== undefined) {
              limit = at;
              best = { id: item.id, at };
            }
          }
        } else if (item.model && item.matrix) {
          const { min, max } = boxOfModel(item.model);
          const at = rayHitsTransformedBox(
            ray,
            item.matrix.multiply(roomWorld),
            min,
            max,
            limit,
          );
          if (at !== undefined) {
            limit = at;
            best = { id: item.id, at };
          }
        }
      }
      return best;
    },
    /** Outline & portrait geometry of one visible armoury good. */
    goodModel(id: string, into: Matrix): StationInspectModel | undefined {
      if (!id.startsWith("armoury:") || !room) return undefined;
      const item = liveItems().find((x) => x.id === id);
      if (!item) return undefined;
      if (item.node)
        return inspectModelFromMeshes(item.node.getChildMeshes(false), into);
      if (!item.model || !item.matrix) return undefined;
      const mat = item.matrix
        .multiply(room.computeWorldMatrix(true))
        .multiply(into);
      // Its portrait is as big as a face: the full model, once that is there.
      near().catch(() => {});
      const full = closeModels?.get(item.look ?? "") ?? item.model;
      return inspectModelFromVertexData(
        KINDS.flatMap((k) =>
          full[k] ? [{ data: full[k]!, matrix: mat }] : [],
        ),
      );
    },
    dispose() {
      gone = true;
      stop();
      clear();
      figures?.dispose();
      finishes?.lit.dispose();
      finishes?.glow.dispose();
    },
  };
}
