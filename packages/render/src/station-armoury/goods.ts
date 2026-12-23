/**
 * The real things in the armoury's cases, racks, islands and on its figures
 * (#490). Presentation only: what stands where comes from the same list the
 * server gives from. All models are in one file, already simplified and with
 * their colours in the points (scripts/art_library/station_armoury/bake.ts), so
 * a part of the room is one mesh and a second one for what glows.
 */
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF/2.0";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { placedShopPieces } from "@sidereal/content/station-shop-pieces";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import {
  ARMOURY_ROOM,
  armouryOf,
  armourySpare,
  uniquesRacks,
} from "@sidereal/sim/station-armoury";
import {
  type CompiledStation,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { setPbrLightBudget, GAME_PBR_LIGHT_LIMIT } from "../pbr-light-budget";
import { dress, type GoodsBox } from "../station-shops/bake";
import type { StationView } from "../station/station-view";
import { FITTINGS, PLATE_AT } from "./fittings";

export const ARMOURY_GOODS_URL = "/assets/station/armoury-r001/goods.glb";
type Kind = "lit" | "glow";
export type GoodModels = ReadonlyMap<string, Partial<Record<Kind, VertexData>>>;

export async function loadArmouryGoods(
  scene: Scene,
  url = ARMOURY_GOODS_URL,
): Promise<GoodModels> {
  const file = await LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
  });
  try {
    const models = new Map<string, Partial<Record<Kind, VertexData>>>();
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
}
function bounds(model: Partial<Record<Kind, VertexData>>) {
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = min.scale(-1),
    point = new Vector3();
  for (const data of [model.lit, model.glow])
    for (let i = 0; i < (data?.positions?.length ?? 0); i += 3) {
      Vector3.FromArrayToRef(data!.positions!, i, point);
      min.minimizeInPlace(point);
      max.maximizeInPlace(point);
    }
  return { size: max.subtract(min), middle: max.add(min).scale(0.5), min };
}
/** How far back a flat thing leans in a locker, for the visitor looks down;
 * less for a tall one, whose top would go under the roof of the locker. */
function leaning(tall: number, room: number) {
  for (let lean = 0.6; lean > 0.05; lean -= 0.1)
    if (tall * (Math.cos(lean) + Math.sin(lean) * SLANT) <= room * 0.7)
      return lean;
  return 0;
}
/** Metres a look from the game camera drops for each metre it goes in. */
const SLANT = 0.7;
/** Smaller than life only when it would not fit: a thing in a case shows its
 * size. Long guns stand on end, muzzle up; small things come up to the glass,
 * or the roof of the locker hides them, and flat ones lean back. */
function seat(
  model: Partial<Record<Kind, VertexData>>,
  box: GoodsBox,
  upright: boolean,
  /** Hangs on the board of a rack instead of leaning in a locker. */
  hangs = false,
) {
  const { size, middle } = bounds(model),
    turn = upright ? size.x > size.y : size.y > size.x && size.y > box[1],
    [w, tall] = turn ? [size.y, size.x] : [size.x, size.y],
    lean =
      !upright && !hangs && size.z < tall * 0.6 ? leaning(tall, box[1]) : 0,
    h = tall * Math.cos(lean) + size.z * Math.sin(lean),
    d = tall * Math.sin(lean) + size.z * Math.cos(lean),
    scale = Math.min(1, box[0] / w, box[1] / h, box[2] / d);
  return Matrix.Translation(-middle.x, -middle.y, -middle.z)
    .multiply(
      Matrix.RotationZ(turn ? (upright ? Math.PI / 2 : -Math.PI / 2) : 0),
    )
    .multiply(Matrix.RotationX(-lean))
    .multiply(Matrix.Scaling(scale, scale, scale))
    .multiply(
      Matrix.Translation(
        0,
        (h * scale) / 2,
        upright || hangs ? 0 : (box[2] - d * scale) / 2,
      ),
    );
}
/** A figure fits under the lamp of its stand. */
const FIGURE_SCALE = 0.94;
/** Where a bay is shared, each has half of it. */
const HALF = 0.49;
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
    ) => {
      const [x, y] = wingToStation(wing, [...at]);
      out.push({
        id,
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
    for (const { id, part, place } of goods) {
      const model = models.get(id);
      if (!model || part === "none") continue;
      const [w, h, d] = place.box,
        shared = part !== "all";
      const own =
        place.hold === "worn"
          ? Matrix.Scaling(FIGURE_SCALE, FIGURE_SCALE, FIGURE_SCALE)
          : seat(
              model,
              shared ? [w * HALF, h, d] : [w, h, d],
              place.hold === "upright",
              place.kind === "rack",
            ).multiply(
              Matrix.Translation(
                shared ? ((part === "left" ? -1 : 1) * w) / 4 : 0,
                0,
                0,
              ),
            );
      stand(id, own, place.at, place.heightM, place.rotationDeg);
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

/** Things nearer than this to each other share a mesh, so the part of the room
 * that is out of the picture is not drawn. */
const TILE_M = [16, 11] as const;

/** Stands everything in its place under the room's node. */
export function drawArmouryGoods(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  models: GoodModels,
  finishes: Record<Kind, PBRMaterial>,
): Mesh[] {
  const tiles = new Map<string, Record<Kind, VertexData[]>>();
  for (const { id, at, matrix } of [
    ...armouryGoods(station, models),
    ...armouryFittings(station),
  ]) {
    const key = at.map((v, i) => Math.floor(v / TILE_M[i]!)).join();
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = { lit: [], glow: [] }));
    for (const kind of ["lit", "glow"] as const) {
      const data = (models.get(id) ?? FITTINGS.get(id))![kind];
      if (!data) continue;
      const copy = new VertexData();
      copy.positions = Float32Array.from(data.positions!);
      copy.normals = Float32Array.from(data.normals!);
      copy.colors = data.colors;
      copy.indices = data.indices;
      tile[kind].push(copy.transform(matrix));
    }
  }
  const meshes: Mesh[] = [];
  for (const [key, tile] of tiles)
    for (const kind of ["lit", "glow"] as const) {
      const [first, ...rest] = tile[kind];
      if (!first) continue;
      const mesh = new Mesh(`armoury-goods:${key}:${kind}`, scene);
      (rest.length ? first.merge(rest, true) : first).applyToMesh(mesh);
      // Faces turn as in the file; this scene is right-handed.
      mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
      mesh.material = finishes[kind];
      mesh.parent = parent;
      dress(mesh);
      mesh.freezeWorldMatrix();
      mesh.doNotSyncBoundingInfo = true;
      meshes.push(mesh);
    }
  return meshes;
}

/** Fills the armoury when it first comes into view; it then hides and shows
 * with its room. */
export function attachStationArmoury(
  scene: Scene,
  view: StationView,
  load = () => loadArmouryGoods(scene),
) {
  let gone = false,
    loading: Promise<void> = Promise.resolve(),
    models: ReturnType<typeof load> | undefined,
    room: TransformNode | undefined,
    meshes: Mesh[] = [],
    finishes: Record<Kind, PBRMaterial> | undefined;
  const finish = () => {
    if (finishes) return finishes;
    const lit = new PBRMaterial("armoury-goods", scene),
      glow = new PBRMaterial("armoury-goods-glow", scene);
    lit.metallic = 0.25;
    lit.roughness = 0.55;
    setPbrLightBudget(lit, GAME_PBR_LIGHT_LIMIT);
    glow.unlit = true;
    return (finishes = { lit, glow });
  };
  const stop = view.rooms.onVisible((rooms) => {
    if (!rooms.has(ARMOURY_ROOM)) return;
    const node = view.rooms.node(ARMOURY_ROOM);
    // The room is released when the player is far away, and its goods with it.
    if (!node || node === room) return;
    room = node;
    meshes = [];
    loading = (models ??= load()).then(
      (models) => {
        if (gone || node !== room || node.isDisposed()) return;
        meshes = drawArmouryGoods(scene, node, view.station, models, finish());
      },
      (error: unknown) => {
        // The cases stay empty; everything can still be taken.
        console.warn("armoury goods unavailable", error);
      },
    );
  });
  return {
    /** When what was asked for so far stands, for pictures and tests. */
    ready: () => loading,
    dispose() {
      gone = true;
      stop();
      for (const mesh of meshes) mesh.dispose();
      finishes?.lit.dispose();
      finishes?.glow.dispose();
    },
  };
}
