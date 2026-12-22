/** The arena's drones inside the game's scene: models, floor height and aim lines. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { DroneType } from "@sidereal/sim/drones";
import { stationDeckId } from "@sidereal/sim/station-structure";
import type { StationVessel } from "../station/vessel";
import type { DroneRow } from "./motion";
import { createStationDrones, type StationDrones } from "./view";

export type SceneDrone = DroneRow & { deck: number };
/** Half the picture's height in metres from where the far models do. */
const FAR_M = 10;
const BEAM_M = 1.3;

export const droneModelUrl = (type: DroneType) =>
  `/assets/station/drones-r001/${type}.glb`;

export function createArenaDrones(
  scene: Scene,
  shipRoot: TransformNode,
  station: () => StationVessel | undefined,
  onMesh?: (mesh: AbstractMesh) => void,
) {
  let view: StationDrones | undefined,
    drawn = "",
    deck = 0;
  const floorOf = () =>
    station()?.station.station.decks.get(deck)?.elevationM ?? 0;
  const inverse = new Matrix();
  return {
    /** Says if other meshes are drawn than before. */
    update(
      rows: readonly SceneDrone[] | undefined,
      now: number,
      dt: number,
      halfExtentM: number,
    ) {
      const vessel = station();
      if (!vessel || (!rows?.length && !view)) return false;
      deck = rows?.[0]?.deck ?? deck;
      view ??= createStationDrones(scene, shipRoot, {
        modelUrl: droneModelUrl,
        reach(x, y, aim) {
          const world = shipRoot.computeWorldMatrix(true),
            range = 60;
          return (
            vessel.beamClip(
              shipRoot,
              stationDeckId(vessel.station.input.id, deck),
              Vector3.TransformCoordinates(
                new Vector3(x, floorOf() + BEAM_M, -y),
                world,
              ),
              Vector3.TransformNormal(
                new Vector3(Math.sin(aim), 0, -Math.cos(aim)),
                world,
              ),
              range,
            ) ?? range
          );
        },
        onMesh,
      });
      const next = view.update(rows ?? [], now, dt, {
        floorM: floorOf(),
        far: halfExtentM > FAR_M,
      });
      const changed = next !== drawn;
      drawn = next;
      return changed;
    },
    body: (id: string) => view?.body(id),
    /** Where a player's aim line meets a drone. Render world in and out. */
    beamClip(origin: Vector3, direction: Vector3, range: number) {
      if (!view) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      const from = Vector3.TransformCoordinates(origin, inverse),
        along = Vector3.TransformNormal(direction, inverse),
        flat = Math.hypot(along.x, along.z);
      return flat < 1e-6
        ? undefined
        : view.beam(from.x, -from.z, along.x / flat, -along.z / flat, range);
    },
    /** Is this place on a drone? A hit there leaves no mark in the air. */
    at: (x: number, y: number) => view?.at(x, y) ?? false,
    dispose() {
      view?.dispose();
      view = undefined;
    },
  };
}
