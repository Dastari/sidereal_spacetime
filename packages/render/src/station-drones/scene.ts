/** The arena's drones inside the game's scene: models, floor height and aim lines. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { stationBeats } from "@sidereal/content/station-watch";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import { stationDeckId, wingToStation } from "@sidereal/sim/station-structure";
import type { StationVessel } from "../station/vessel";
import { buildWhenQuiet } from "../shader-keeping";
import { createDroneHits, type DroneBreak } from "../weapon-feel/drone-effects";
import { BOARD_H, createArenaBoard, type ArenaBoardState } from "./board";
import { createArenaConsoles } from "./console";
import type { DroneRow } from "./motion";
import { createStationDrones, DRONE_ACCENT, type StationDrones } from "./view";

export type SceneDrone = DroneRow & { deck: number };
/** Half the picture's height in metres from where the far models do. */
const FAR_M = 10;
const BEAM_M = 1.3;
/** The damage board hangs flat along its wall, over heads, and leans back to the
 * camera: that never turns, so a board across the wall shows it only an edge. */
const BOARD_LEAN = 0.6,
  BOARD_HIGH_M = 2.2 + (BOARD_H / 2) * Math.cos(BOARD_LEAN),
  BOARD_OUT_M = 0.1;

export const droneModelUrl = (type: DroneType) =>
  `/assets/station/drones-r001/${type}.glb`;

export function createArenaDrones(
  scene: Scene,
  shipRoot: TransformNode,
  station: () => StationVessel | undefined,
  options: {
    onMesh?: (mesh: AbstractMesh) => void;
    /** Parts come off a drone: plates shot away, its shell, or all of it. */
    onLoss?: (event: DroneBreak) => void;
  } = {},
) {
  const { onMesh, onLoss } = options;
  const hits = createDroneHits(
    (event) => onLoss?.(event),
    (type) => {
      if (!Object.hasOwn(DRONES, type)) return undefined;
      const { radiusM, guardHalfAngle } = DRONES[type as DroneType];
      return {
        radiusM,
        guardHalfAngle,
        color: DRONE_ACCENT[type as DroneType],
      };
    },
  );
  const consoles = createArenaConsoles(scene, shipRoot, {
    modelUrl: droneModelUrl("scout"),
    onMesh,
  });
  let board: ReturnType<typeof createArenaBoard> | undefined,
    boardOf: StationVessel | undefined,
    boardRoom = "",
    boardId = "";
  /** The screen at the plan's damage board. */
  function hangBoard(vessel: StationVessel) {
    board?.dispose();
    board = undefined;
    boardOf = vessel;
    const { plan, decks } = vessel.station.station,
      f = plan.fixtures.find(({ kind }) => kind === "damage-board"),
      wing = f && plan.wings.find(({ id }) => id === f.wing);
    if (!f || !wing) return;
    const [x, y] = wingToStation(wing, f.at),
      facing = (-(wing.angleDeg + f.rotationDeg) * Math.PI) / 180;
    boardRoom = f.room;
    boardId = f.id;
    board = createArenaBoard(scene, shipRoot, {
      x: x + Math.sin(facing) * BOARD_OUT_M,
      y: y + Math.cos(facing) * BOARD_OUT_M,
      z: (decks.get(f.deck)?.elevationM ?? 0) + BOARD_HIGH_M,
      facing,
      lean: BOARD_LEAN,
    });
    onMesh?.(board.mesh);
  }
  let view: StationDrones | undefined,
    drawn = "",
    deck = 0;
  const floorOf = () =>
    station()?.station.station.decks.get(deck)?.elevationM ?? 0;
  const inverse = new Matrix();
  const drones = () =>
    (view ??= createStationDrones(scene, shipRoot, {
      modelUrl: droneModelUrl,
      reach(x, y, aim) {
        const world = shipRoot.computeWorldMatrix(true),
          range = 60;
        return (
          station()?.beamClip(
            shipRoot,
            stationDeckId(station()!.station.input.id, deck),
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
    }));
  /** The first robot of the Watch comes round a corner, those of the arena rise in the middle of a fight:
   * all that they are drawn with, and the glow of their lamps, is prepared before. */
  const forget = buildWhenQuiet(
    scene,
    () => {
      const vessel = station();
      if (!vessel || !shipRoot.isEnabled()) return [];
      const watch = new Set(
        stationBeats(vessel.station.station.plan).flatMap(
          (beat) => beat.drones,
        ),
      );
      return [
        ...[...watch].flatMap((type) =>
          Object.hasOwn(DRONES, type)
            ? drones().samples(type as DroneType, "security")
            : [],
        ),
        ...(board?.mesh.isEnabled() ? drones().samples("scout") : []),
      ];
    },
    "soon",
  );
  return {
    /** Says if other meshes are drawn than before. */
    update(
      rows: readonly SceneDrone[] | undefined,
      now: number,
      dt: number,
      halfExtentM: number,
      numbers?: ArenaBoardState,
      signals: {
        serverMs?: number;
        reducedFlash?: boolean;
        broken?: ReadonlySet<string>;
      } = {},
    ) {
      const vessel = station();
      if (vessel !== boardOf) {
        board?.dispose();
        board = boardOf = undefined;
        if (vessel) hangBoard(vessel);
      }
      const near = !!vessel?.station.rooms.visible.has(boardRoom),
        turned = !!board && board.mesh.isEnabled() !== near;
      if (turned) board!.mesh.setEnabled(near);
      const others =
        consoles.update(vessel, numbers, dt, signals.broken) || turned;
      if (near)
        board?.update(numbers, isScreenIdBroken(signals.broken, boardId));
      if (!vessel || (!rows?.length && !view)) return others;
      deck = rows?.[0]?.deck ?? deck;
      const next = drones().update(rows ?? [], now, dt, {
        floorM: floorOf(),
        far: halfExtentM > FAR_M,
        ...signals,
      });
      hits.step(drones().poses(), floorOf());
      const changed = others || next !== drawn;
      drawn = next;
      return changed;
    },
    /** The drones as they were drawn last. */
    poses: () => view?.poses() ?? [],
    body: (id: string) => view?.body(id),
    /** Where a player's aim line meets a drone. Render world in and out. */
    beamClip(origin: Vector3, direction: Vector3, range: number) {
      if (!view) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      const from = Vector3.TransformCoordinates(origin, inverse),
        along = Vector3.TransformNormal(direction, inverse),
        flat = Math.hypot(along.x, along.z);
      if (flat < 1e-6) return undefined;
      const hit = view.beam(
        from.x,
        -from.z,
        along.x / flat,
        -along.z / flat,
        range * flat,
        from.y - floorOf(),
        along.y / flat,
      );
      return hit === undefined ? undefined : hit / flat;
    },
    /** The drone on the cursor's ray and how far. Render world in and out. */
    cursor(origin: Vector3, direction: Vector3) {
      if (!view) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      const from = Vector3.TransformCoordinates(origin, inverse),
        along = Vector3.TransformNormal(direction, inverse);
      return view.cursor(
        [from.x, -from.z, from.y - floorOf()],
        [along.x, -along.z, along.y],
      );
    },
    /** The parts of one drone as drawn now, for its outline. */
    parts: (id: string) => view?.parts(id),
    /** What a shot that ended here struck of a drone, if one is there. */
    material: hits.material,
    dispose() {
      forget();
      view?.dispose();
      view = undefined;
      board?.dispose();
      board = boardOf = undefined;
      consoles.dispose();
    },
  };
}
