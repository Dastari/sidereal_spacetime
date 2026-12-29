/**
 * What hangs in a rack, drawn: how a thing sits in its place, and all things of
 * a rack as one mesh and a second one for what glows. The armoury of a station
 * and the gun lockers of a ship use the same (#490, #654).
 */
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { createCompactMesh, pointsOf } from "./compact-geometry";
import { canReadPackedLight } from "./packed-light";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";
import { dress, type GoodsBox } from "./station-shops/bake";
import { loadGood } from "./station-shops/goods";

export const KINDS = ["lit", "glow"] as const;
export type Kind = (typeof KINDS)[number];
export type RackModel = Partial<Record<Kind, VertexData>>;
export type Finishes = Record<Kind, PBRMaterial>;
/** The place of one thing: whole, or a half of it. */
export interface RackSeat {
  part: "all" | "left" | "right" | "none";
  place: { hold: string; kind: string; box: GoodsBox };
}

/** The two materials that everything in the racks shares. */
export function rackFinishes(scene: Scene, name: string): Finishes {
  const lit = new PBRMaterial(name, scene),
    glow = new PBRMaterial(`${name}-glow`, scene);
  lit.metallic = 0.25;
  lit.roughness = 0.55;
  setPbrLightBudget(lit, GAME_PBR_LIGHT_LIMIT);
  glow.unlit = true;
  return { lit, glow };
}

export function bounds(model: RackModel) {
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
  model: RackModel,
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
    .multiply(Matrix.RotationZ(turn ? -Math.PI / 2 : 0))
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
export const FIGURE_SCALE = 0.94;
/** Where a bay is shared, each has half of it. */
const HALF = 0.49;
/** How a model sits in the place of a good of the list; undefined for one that
 * was left without room. */
export function seatInPlace(model: RackModel, { part, place }: RackSeat) {
  if (part === "none") return undefined;
  if (place.hold === "worn")
    return Matrix.Scaling(FIGURE_SCALE, FIGURE_SCALE, FIGURE_SCALE);
  const [w, h, d] = place.box,
    shared = part !== "all";
  return seat(
    model,
    shared ? [w * HALF, h, d] : [w, h, d],
    place.hold === "upright",
    place.kind === "rack",
  ).multiply(
    Matrix.Translation(shared ? ((part === "left" ? -1 : 1) * w) / 4 : 0, 0, 0),
  );
}
export function placed(data: VertexData, matrix: Matrix) {
  const copy = new VertexData();
  copy.positions = Float32Array.from(data.positions!);
  copy.normals = Float32Array.from(data.normals!);
  copy.colors = data.colors;
  // Its own list: a good can be taken out of it.
  copy.indices = Uint32Array.from(data.indices!);
  return copy.transform(matrix);
}
export function joined(
  scene: Scene,
  name: string,
  parts: readonly VertexData[],
  finish: PBRMaterial,
  parent: TransformNode,
) {
  const [first, ...rest] = parts,
    mesh = createCompactMesh(
      name,
      scene,
      rest.length ? first!.merge(rest, true) : first!,
      { light: canReadPackedLight(finish) ? "pack" : undefined },
    );
  // Faces turn as in the file; this scene is right-handed.
  mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
  mesh.material = finish;
  mesh.parent = parent;
  dress(mesh);
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  mesh.freezeWorldMatrix();
  mesh.doNotSyncBoundingInfo = true;
  return mesh;
}

/** Maximum wait while other items of the same rack are still loading. */
const RACK_COALESCE_MS = 250;

/** The models of single things, each read when it is first asked for. */
export function rackThings(
  scene: Scene,
  finishes: Finishes,
  /** Notified once a batch of requested items settles (or after a short pause if one stalls). */
  changed: () => void,
) {
  const models = new Map<string, RackModel | undefined>();
  let work: Promise<unknown> = Promise.resolve(),
    inFlight = 0,
    dirty = false,
    timer: ReturnType<typeof setTimeout> | undefined,
    gone = false;
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (gone || !dirty) return;
    dirty = false;
    changed();
  };
  return {
    known: (definitionId: string) => models.get(definitionId),
    pending: () => inFlight,
    model(definitionId: string): RackModel | undefined {
      if (models.has(definitionId)) return models.get(definitionId);
      models.set(definitionId, undefined);
      const d = inventoryDefinition(definitionId);
      if (d) {
        inFlight++;
        work = Promise.all([
          work,
          loadGood(scene, d, finishes, () => gone)
            .then((good) => {
              if (!good) return;
              models.set(
                definitionId,
                Object.fromEntries(
                  good.parts.map((part) => [
                    part.name.endsWith(":glow") ? "glow" : "lit",
                    pointsOf(part),
                  ]),
                ),
              );
              for (const part of good.parts) part.dispose();
              dirty = true;
            })
            .finally(() => {
              inFlight = Math.max(0, inFlight - 1);
              if (gone) return;
              if (inFlight === 0) flush();
              else if (dirty && timer === undefined)
                timer = setTimeout(flush, RACK_COALESCE_MS);
            }),
        ]);
      }
      return undefined;
    },
    /** Waits also for what the waiting brought up. */
    async ready() {
      for (let last; last !== work;) await (last = work);
      flush();
    },
    dispose() {
      gone = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
}
