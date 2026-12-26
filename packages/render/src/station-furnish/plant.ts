import { Matrix } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { Technology } from "@sidereal/content/technology";
import { OPEN_TECHNOLOGY } from "@sidereal/content/technology-open";
import {
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type { StationMachineRow } from "../station-machines";
import { dress } from "../station-shops/bake";
import { createStationGeometry } from "../station/geometry";
import { stationRoomRow } from "../station/materials";
import type { StationPieceSet } from "../station/pieces";
import type { StationView } from "../station/station-view";
import { stationPlantAssets } from "./game-furnish";
import { plantDrive, plantJoint } from "./plant-motion";

const DIR = "/assets/station/technology-r001/";
const RAD = Math.PI / 180;
type Dress = NonNullable<StationPieceSet["dress"]>;
type Kind =
  "board.main" | "hoist.9" | "exchanger" | "crane.jib" | "crane.trolley";
export function stationPlantLevel({
  plantTechnology: level = 1,
}: Pick<StationPlan, "plantTechnology">): Technology {
  return Number.isInteger(level) && level > 1 && level <= OPEN_TECHNOLOGY
    ? level
    : 1;
}
export function stationPlantIcon(kind: Kind, level: Technology) {
  return stationPlantLevel({ plantTechnology: level }) > 1
    ? DIR + kind + ".t" + level + ".png"
    : undefined;
}
const plinth = (id: string) => id === "plinth.xl" || id === "plinth.xxl";
const moves = (key: string) =>
  /^(meter|impeller|contact|service_hatch|gauge)/.test(key);
type View = Pick<StationView, "rooms" | "materials">;

/** Same footprint, blockers, wall cuts and pick shapes. The room owns the still
 * pieces, with a separate instance buffer per joint for its visible machines. */
export function createStationPlant(
  scene: Scene,
  station: CompiledStation,
  original: Dress,
  assets = stationPlantAssets,
) {
  const { plan } = station,
    level = stationPlantLevel(plan);
  if (level === 1) return;
  const { kit } = assets;
  const model = (kind: Kind) => kind + ".t" + level + ".";
  const files = new Map<string, string[]>();
  function ready(room: string) {
    let list = files.get(room);
    if (!list) {
      const names = new Set<string>();
      for (const [piece] of station.furnish?.rooms[room] ?? []) {
        if (plinth(piece)) {
          names.add("plinths.glb");
          names.add(model("exchanger") + "glb");
        }
        if (piece === "board.main" || piece === "hoist.9")
          names.add(model(piece) + "glb");
      }
      for (const crane of plan.cranes ?? []) {
        if (crane.room !== room) continue;
        if (crane.kind === "jib") names.add(model("crane.jib") + "glb");
        if (crane.kind === "bridge") names.add(model("crane.trolley") + "glb");
      }
      list = [...names].map((name) => DIR + name);
      files.set(room, list);
    }
    return !list.length || assets.ready(list);
  }
  const parts = new Map<string, string[]>();
  function keys(base: string) {
    let list = parts.get(base);
    if (!list) {
      list = kit
        .ids()
        .filter((id) => id.startsWith(base))
        .map((id) => id.slice(base.length));
      if (list.length) parts.set(base, list);
    }
    return list;
  }
  const replace: Dress = (solid, clear, spec) => {
    const [piece, x, y, z, degrees] = spec.row;
    const turn = degrees * RAD,
      lod = spec.far ? 1 : 0;
    if (piece === "crane.jib.mast" && kit.has(model("crane.jib") + "housing")) {
      kit.stamp(solid, model("crane.jib") + "housing", x, y, z, turn, { lod });
      return;
    }
    if (piece !== "board.main" && piece !== "hoist.9" && !plinth(piece))
      return original(solid, clear, spec);
    const base = model(
      piece === "board.main" || piece === "hoist.9" ? piece : "exchanger",
    );
    const platform = plinth(piece) ? kit.piece(piece + ".base") : undefined;
    if (!kit.has(base + "housing") || (plinth(piece) && !platform))
      return original(solid, clear, spec);
    const at = solid.at(x, y, z, turn),
      glass = clear.at(x, y, z, turn);
    if (platform) kit.stamp(at, platform.id, 0, 0, 0, 0, { lod });
    for (const {
      at: [a, b, c],
    } of platform?.sockets ?? [{ at: [0, 0, 0] as const }]) {
      const body = at.at(a, b, c),
        window = glass.at(a, b, c);
      for (const key of keys(base)) {
        if (key === "burnt" || moves(key)) continue;
        const pivot = kit.piece(base + key)!.sockets![0]!.at;
        kit.stamp(
          key.startsWith("glass") ? window : body,
          base + key,
          ...pivot,
          0,
          { lod },
        );
      }
    }
  };
  function build(view: View, room: string) {
    const node = view.rooms.node(room)!;
    const spec = plan.rooms.find((r) => r.id === room)!;
    const wing = plan.wings.find((w) => w.id === spec.wing)!;
    const mounts = new Map<
      string,
      { drive: ReturnType<typeof plantDrive>; frame: Matrix; key: string }[]
    >();
    // The display uses the same five bar lengths in every bay. Batch
    // identical geometry, retaining the independent phase of each column.
    const bars = new Map<number, string>();
    const drives = new Map<ReturnType<typeof plantDrive>, string | undefined>();
    for (const [piece, x, y, z, degrees] of station.furnish?.rooms[room] ??
      []) {
      if (piece !== "board.main" && !plinth(piece)) continue;
      const base = model(piece === "board.main" ? piece : "exchanger");
      const platform = plinth(piece) ? kit.piece(piece + ".base") : undefined;
      if (!kit.has(base + "housing") || (plinth(piece) && !platform)) continue;
      const reactor =
        platform &&
        plan.fixtures.find(
          (f) =>
            f.kind === "equipment:reactor" &&
            f.room === room &&
            f.at[0] === x &&
            f.at[1] === y,
        );
      const drive = plantDrive();
      drives.set(drive, reactor?.id);
      const [sx, sy] = wingToStation(wing, [x, y]);
      const frame = Matrix.RotationY((degrees + wing.angleDeg) * RAD).multiply(
        Matrix.Translation(sx, z, -sy),
      );
      for (const {
        at: [a, b, c],
      } of platform?.sockets ?? [{ at: [0, 0, 0] as const }]) {
        const mount = Matrix.Translation(a, c, -b).multiply(frame);
        for (const key of keys(base).filter(moves)) {
          const id = base + key;
          const [px, py, pz] = kit.piece(id)!.sockets![0]!.at;
          let shape = id;
          if (key.startsWith("meter")) {
            const height = Math.max(
              ...kit
                .piece(id)!
                .lods[0]!.solid![0]!.positions.filter((_, i) => i % 3 === 2),
            );
            if (!bars.has(height)) bars.set(height, id);
            shape = bars.get(height)!;
          }
          const list = mounts.get(shape) ?? [];
          list.push({
            drive,
            key,
            frame: Matrix.Translation(px, pz, -py).multiply(mount),
          });
          mounts.set(shape, list);
        }
      }
    }
    const joints = Array.from(mounts, ([id, list]) => {
      const geometry = createStationGeometry(stationRoomRow(plan, spec));
      kit.stamp(geometry, id);
      geometry.light([], 0.7);
      const mesh = geometry.build("station-plant:" + room + ":" + id, scene)!;
      mesh.material = view.materials.solid;
      dress(mesh);
      mesh.parent = node;
      const matrices = new Float32Array(16 * list.length);
      mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
      return { mesh, matrices, list };
    });
    return {
      node,
      dispose: () => joints.forEach((j) => j.mesh.dispose()),
      update(
        rows: readonly StationMachineRow[] | undefined,
        dark: boolean,
        dt: number,
        still: boolean,
      ) {
        for (const [drive, id] of drives)
          drive.advance(
            dark,
            id ? rows?.find((row) => row.deviceId === id) : undefined,
            dt,
            still,
          );
        let changed = false;
        for (const { mesh, matrices, list } of joints) {
          let count = 0;
          for (const { drive, frame, key } of list) {
            const pose = plantJoint(key, drive.sample, drive.turn);
            if (pose.visible)
              pose.motion.multiplyToArray(frame, matrices, 16 * count++);
          }
          const visible = count > 0;
          if (mesh.isEnabled(false) !== visible) {
            mesh.setEnabled(visible);
            changed = true;
          }
          if (count) {
            mesh.thinInstanceCount = count;
            mesh.thinInstanceBufferUpdated("matrix");
            mesh.thinInstanceRefreshBoundingInfo(true);
          }
        }
        return changed;
      },
    };
  }
  const built = new Map<string, ReturnType<typeof build>>();
  return {
    dress: replace,
    ready,
    kit,
    model,
    update(
      view: View,
      rows: readonly StationMachineRow[] | undefined,
      dark: ReadonlySet<string>,
      dt: number,
      still = false,
    ) {
      let changed = false;
      for (const room of view.rooms.visible) {
        if (
          !station.furnish?.rooms[room]?.some(
            ([piece]) => piece === "board.main" || plinth(piece),
          )
        )
          continue;
        const node = view.rooms.node(room);
        if (!node) continue;
        let group = built.get(room);
        if (group?.node !== node) {
          group?.dispose();
          group = build(view, room);
          built.set(room, group);
          changed = true;
        }
        changed = group.update(rows, dark.has(room), dt, still) || changed;
      }
      return changed;
    },
    dispose() {
      for (const group of built.values()) group.dispose();
      built.clear();
    },
  };
}
export type StationPlant = NonNullable<ReturnType<typeof createStationPlant>>;
