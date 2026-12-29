/**
 * Crates in the beams and on the landing zone of a station's cargo bay (issue #490): the authored freight
 * models, one draw per model part, and one draw for all beams. The way of a crate is the server's own
 * (`cargoPath`), so it needs only the time.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  cargoContainerSpec,
  type CargoContainerSizeClass,
} from "@sidereal/sim/cargo-containers";
import {
  cargoPath,
  dockCrane,
  dockTrip,
  crateCentre,
  cratePoseAt,
  type CratePose,
  type DockTarget,
} from "@sidereal/sim/station-cargo";
import { stationLiftHeight, stationLiftSpec } from "@sidereal/sim/station-lift";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { cargoOutlines } from "../cargo-preview";
import { setMeshRole } from "../mesh-roles";
import { createDockCrane } from "./dock-crane";
import { dressFreight } from "../freight-paint";
import { loadFreight } from "../ship-cargo";

export interface StationCargoRow {
  containerId: string;
  bayId: string;
  sizeClass: string;
  place: string;
  slotX: number;
  slotY: number;
  slotTurns: number;
  emitterId: string;
  holdX: number;
  holdY: number;
  holdZ: number;
  holdTurn: number;
  doorX: number;
  doorY: number;
  atSeconds: number;
  /** Server time of `atSeconds` (s). */
  markSeconds: number;
  heading: number;
  craneSpeed?: number;
}

/** Where a crate is now, in the station frame, and the emitter that holds it. */
export function stationCratePose(
  plan: StationPlan,
  row: StationCargoRow,
  serverSeconds: number,
): {
  pose: CratePose;
  crane?: ReturnType<ReturnType<typeof dockTrip>["frame"]>;
  emitter?: readonly [number, number, number];
} {
  if (row.place === "lift") {
    const link = plan.links.find(({ id }) => id === row.emitterId),
      decks = link?.stops.map(({ deck }) => deck) ?? [];
    const z =
      link && decks.length
        ? stationLiftHeight(
            stationLiftSpec(
              link.kind as "lift" | "goods-lift" | "hoist",
              decks,
              plan.deckPitchM,
              stationDockDeck(plan),
            ),
            {
              phase: row.heading ? "moving" : "idle",
              from: row.doorX,
              to: row.doorY,
              since: BigInt(Math.round(row.markSeconds * 1e6)),
              up: row.doorY > row.doorX,
              calls: 0,
            },
            BigInt(Math.round(serverSeconds * 1e6)),
          )
        : row.holdZ;
    return {
      pose: {
        x: row.holdX,
        y: row.holdY,
        z,
        turn: (row.slotTurns * Math.PI) / 2,
      },
    };
  }
  const [x, y] = crateCentre({
      sizeClass: row.sizeClass,
      x: row.slotX,
      y: row.slotY,
      quarterTurns: row.slotTurns,
    }),
    landing = { x, y, z: 0, turn: (row.slotTurns * Math.PI) / 2 },
    bay = plan.cargoBays?.find(({ id }) => id === row.bayId),
    emitter = bay?.emitters.find(({ id }) => id === row.emitterId);
  if (row.place !== "beam" || !bay || !emitter) return { pose: landing };
  if (row.craneSpeed) {
    const crane = dockTrip({ ...row, craneSpeed: row.craneSpeed }).frame(
      row.atSeconds + row.heading * (serverSeconds - row.markSeconds),
    );
    return {
      pose: crane.pose,
      crane,
      emitter: crane.beam
        ? [emitter.at[0], emitter.at[1], emitter.upM]
        : undefined,
    };
  }
  const path = cargoPath(plan, {
    berthId: bay.berth,
    hold: { x: row.holdX, y: row.holdY, z: row.holdZ, turn: row.holdTurn },
    landing,
    doorX: row.doorX,
    doorY: row.doorY,
  });
  return {
    pose: cratePoseAt(
      path,
      row.atSeconds + row.heading * (serverSeconds - row.markSeconds),
    ),
    emitter: [emitter.at[0], emitter.at[1], emitter.upM],
  };
}

interface Batch {
  abort: AbortController;
  model?: Awaited<ReturnType<typeof loadFreight>>;
  count: number;
}

export function createStationCargo(
  scene: Scene,
  root: TransformNode,
  factionId?: string,
) {
  let portal: ReturnType<typeof createDockCrane> | undefined;
  const batches = new Map<CargoContainerSizeClass, Batch>();
  const outlines = cargoOutlines(root);
  let beams: Mesh | undefined,
    drawn = "";
  /** A cone of length 1 along +Y: narrow at the emitter, wide at the crate. */
  const beamMesh = () => {
    if (beams) return beams;
    beams = setMeshRole(
      CreateCylinder(
        "station-cargo-beams",
        {
          height: 1,
          diameterBottom: 0.3,
          diameterTop: 1.5,
          tessellation: 12,
          cap: 0,
        },
        scene,
      ),
      "effect",
    );
    beams.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0));
    const material = new StandardMaterial("station-cargo-beams", scene);
    material.emissiveColor = Color3.FromHexString("#19e9fd");
    material.disableLighting = true;
    material.alpha = 0.2;
    material.alphaMode = Constants.ALPHA_ADD;
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    beams.material = material;
    beams.isPickable = false;
    beams.alwaysSelectAsActiveMesh = true;
    beams.parent = root;
    return beams;
  };
  const matrixOf = ({ x, y, z, turn }: CratePose) => {
    const m = Matrix.RotationY(turn);
    m.setTranslationFromFloats(x, z, -y);
    return m;
  };
  const drop = (batch: Batch) => {
    batch.abort.abort();
    batch.model?.asset.dispose();
  };
  return {
    /** True when draws were added or removed. */
    update(
      plan: StationPlan,
      rows: readonly StationCargoRow[],
      serverSeconds: number,
      showPortal = true,
      targets?: readonly DockTarget[],
    ): boolean {
      let changed = outlines.update(targets, (t) => {
        const [x, y] = crateCentre(t);
        return matrixOf({ x, y, z: 0, turn: (t.quarterTurns * Math.PI) / 2 });
      });
      let frame: ReturnType<typeof stationCratePose>["crane"],
        paused = false;
      if (!portal && showPortal)
        for (const bay of plan.cargoBays ?? []) {
          const dock = dockCrane(plan, bay);
          if (dock) {
            portal = createDockCrane(scene, root, plan, dock, factionId);
            break;
          }
        }
      const kinds = new Map<
          CargoContainerSizeClass,
          { ids: string[]; poses: Matrix[] }
        >(),
        cones: Matrix[] = [];
      for (const row of rows) {
        const spec = cargoContainerSpec(row.sizeClass);
        if (!spec) continue;
        const { pose, emitter, crane } = stationCratePose(
          plan,
          row,
          serverSeconds,
        );
        if (crane) {
          frame = crane;
          paused = !row.heading;
        }
        let kind = kinds.get(spec.sizeClass);
        if (!kind) kinds.set(spec.sizeClass, (kind = { ids: [], poses: [] }));
        kind.ids.push(row.containerId);
        kind.poses.push(matrixOf(pose));
        if (!emitter) continue;
        const from = new Vector3(emitter[0], emitter[2], -emitter[1]),
          to = new Vector3(pose.x, pose.z + spec.heightM * 0.6, -pose.y),
          along = to.subtract(from);
        cones.push(
          Matrix.Compose(
            new Vector3(1, along.length(), 1),
            Quaternion.FromUnitVectorsToRef(
              Vector3.UpReadOnly,
              along.normalizeToNew(),
              new Quaternion(),
            ),
            from,
          ),
        );
      }
      if (portal?.update(frame, paused, showPortal)) changed = true;
      for (const [kind, batch] of batches)
        if (!kinds.has(kind)) {
          drop(batch);
          batches.delete(kind);
          changed = true;
        }
      for (const [kind, { ids, poses }] of kinds) {
        let batch = batches.get(kind);
        if (!batch) {
          const fresh: Batch = { abort: new AbortController(), count: 0 };
          batches.set(kind, (batch = fresh));
          void loadFreight(scene, kind, fresh.abort.signal).then((model) => {
            fresh.model = model;
            model?.asset.addAllToScene();
            for (const node of model?.asset.rootNodes ?? []) node.parent = root;
            for (const mesh of model?.meshes ?? []) mesh.isPickable = false;
          });
        }
        if (!batch.model) continue;
        const buffer = new Float32Array(poses.length * 16);
        poses.forEach((pose, i) =>
          batch.model!.fit.multiplyToArray(pose, buffer, i * 16),
        );
        for (const mesh of batch.model.meshes) {
          mesh.alwaysSelectAsActiveMesh = true;
          mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
          dressFreight(mesh, ids);
        }
        if (batch.count !== poses.length) changed = true;
        batch.count = poses.length;
      }
      if (cones.length || beams) {
        const mesh = beamMesh(),
          buffer = new Float32Array(cones.length * 16);
        cones.forEach((m, i) => m.copyToArray(buffer, i * 16));
        mesh.setEnabled(cones.length > 0);
        if (cones.length)
          mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
      }
      const now = String(cones.length);
      if (now !== drawn) changed = true;
      drawn = now;
      return changed;
    },
    dispose() {
      for (const batch of batches.values()) drop(batch);
      outlines.dispose();
      portal?.dispose();
      batches.clear();
      beams?.dispose(false, true);
      beams = undefined;
    },
  };
}
