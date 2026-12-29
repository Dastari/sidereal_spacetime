/**
 * The boards on the walls where extinguishers hang (#3000): a sign that leans out, a shelf, and the
 * outline of the bottle, which shows red when that is gone. All boards of a deck are one draw, the
 * bottles on them a second, and the windows that show what is left a third.
 */
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { crewStudyUrl } from "@sidereal/content/crew-study";
import type { FireSceneRow } from "@sidereal/sim/ship-fire";
import { setMeshRole } from "../mesh-roles";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";

export const BOARD_FILES = {
  board: "field/fire_board.glb",
  bottle: "field/fire_board_bottle.glb",
  old: "field/fire_board_bottle_old.glb",
} as const;
type File = keyof typeof BOARD_FILES;

export function createFireBoards(
  scene: Scene,
  root: TransformNode,
  onChange: () => void,
) {
  const loads = new Map<
    File,
    { box?: AssetContainer; meshes: { mesh: Mesh; level: number }[] }
  >();
  let shown = "",
    disposed = false,
    rows: readonly FireSceneRow[] = [];

  function load(file: File) {
    let entry = loads.get(file);
    if (entry) return entry;
    entry = { meshes: [] };
    loads.set(file, entry);
    const mine = entry;
    SceneLoader.LoadAssetContainerAsync(
      "",
      crewStudyUrl(BOARD_FILES[file]),
      scene,
      undefined,
      ".glb",
    )
      .then((box) => {
        if (disposed) return box.dispose();
        mine.box = box;
        for (const material of box.materials)
          if (material instanceof PBRMaterial)
            setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
        box.addAllToScene();
        for (const mesh of box.meshes) {
          if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
          // The window in the bottle shrinks to its foot, which is where its node stands.
          const level = mesh.name.includes("level") ? mesh.position.y : -1;
          mesh.parent = root;
          mesh.position.setAll(0);
          mesh.rotationQuaternion = Quaternion.Identity();
          mesh.scaling.setAll(1);
          mesh.alwaysSelectAsActiveMesh = true;
          mesh.isPickable = false;
          setMeshRole(mesh, "equipment");
          mesh.setEnabled(false);
          mine.meshes.push({ mesh, level });
        }
        shown = "";
        place();
        onChange();
      })
      .catch((error) => console.warn("Extinguisher board missing", error));
    return entry;
  }

  const turn = new Quaternion(),
    at = new Vector3(),
    size = new Vector3();
  function place() {
    const lists = {
      board: rows,
      bottle: rows.filter((r) => r.strength > 0.5 && !isOld(r)),
      old: rows.filter((r) => r.strength > 0.5 && isOld(r)),
    };
    for (const [file, list] of Object.entries(lists) as [
      File,
      readonly FireSceneRow[],
    ][]) {
      if (!list.length && !loads.has(file)) continue;
      for (const { mesh, level } of load(file).meshes) {
        const matrices = new Float32Array(16 * list.length);
        list.forEach((row, i) => {
          // The model looks to +z, the wall to dx, dy of the ship.
          Quaternion.RotationAxisToRef(
            Vector3.UpReadOnly,
            Math.atan2(row.dx, -row.dy),
            turn,
          );
          at.set(row.x, Math.max(0, level), -row.y);
          size.set(1, level < 0 ? 1 : Math.max(0.01, amountOf(row)), 1);
          Matrix.Compose(size, turn, at).copyToArray(matrices, 16 * i);
        });
        mesh.setEnabled(!!list.length);
        if (list.length)
          mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
      }
    }
  }
  return {
    /** The boards in sight on this deck. Nothing is loaded for a deck without one. */
    set(next: readonly FireSceneRow[]) {
      const key = next
        .map((r) =>
          [
            r.id,
            r.x,
            r.y,
            r.dx,
            r.dy,
            r.strength,
            amountOf(r),
            isOld(r),
          ].join(),
        )
        .join(";");
      if (key === shown) return;
      shown = key;
      rows = [...next];
      place();
      onChange();
    },
    dispose() {
      disposed = true;
      for (const { box } of loads.values()) box?.dispose();
    },
  };
}
const amountOf = (row: FireSceneRow) =>
  Math.min(1, Math.max(0, (row as { amount?: number }).amount ?? 1));
const isOld = (row: FireSceneRow) =>
  (row as { variant?: string }).variant === "old";
