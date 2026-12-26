/** The screens round the pilot's chair (#1761): cameras of the own ship. They show
 * what this client has anyway, so nothing is asked of the server. */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  readShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { ScreenFeedRow } from "@sidereal/content/world-screens";
import {
  cameraYaw,
  shipCameras,
  shipScreens,
  type ShipCamera,
} from "@sidereal/sim/ship-cameras";
import { attachScreens, type PlaceScreens } from "./place-screens";

export interface ShipScreensState {
  /** Only the owner has every room of the ship in view; a guest sees neither. */
  inside: ScreenFeedRow["state"];
  outside: ScreenFeedRow["state"];
  /** Another camera on a part of a screen: `<screen>:<slot>` to its id. */
  picks?: ReadonlyMap<string, string>;
  /** Mounts of outside cameras without a picture. */
  out?: ReadonlySet<string>;
}
/** As far as the player sees. */
const OUTSIDE_FAR_M = 1600;
const FLOOR_M = G.deck.floorTopTexels * TEXEL;

function planOf(documentJson: string): ShipPrefabDocumentV1 | undefined {
  try {
    const { prefab } = JSON.parse(documentJson) as {
      prefab?: { document?: unknown };
    };
    return prefab?.document ? readShipPrefab(prefab.document) : undefined;
  } catch {
    return undefined;
  }
}

export function createShipScreens(
  scene: Scene,
  withPeople: (draw: (meshes: readonly AbstractMesh[]) => void) => void,
  /** Closes the hull and the roof over the player while `draw` runs. */
  withHullClosed: (draw: () => void) => void,
) {
  let screens: PlaceScreens | undefined,
    parent: TransformNode | undefined,
    made = "",
    now = 0,
    cameras: ReadonlyMap<string, ShipCamera> = new Map();
  function clear() {
    screens?.dispose();
    screens = parent = undefined;
    made = "";
  }
  function build(root: TransformNode, documentJson: string) {
    clear();
    parent = root;
    made = documentJson;
    const doc = planOf(documentJson),
      list = doc && shipScreens(doc);
    if (!doc || !list?.length) return;
    cameras = new Map(shipCameras(doc).map((c) => [c.id, c]));
    const drawn = (mesh: AbstractMesh) =>
      mesh.isEnabled() && mesh.isVisible && mesh.getTotalVertices() > 0;
    screens = attachScreens(
      scene,
      root,
      {
        owner: { kind: "ship", id: doc.id },
        screens: list,
        floorM: () => FLOOR_M,
        pose(id) {
          const c = cameras.get(id);
          // The rooms are all there: which one matters only for who is drawn.
          return (
            c && {
              ...{ ...c, yaw: cameraYaw(c, now), room: c.room ?? "" },
              // Stars and planets are far away.
              ...(!c.room && { farM: OUTSIDE_FAR_M }),
            }
          );
        },
        named: (id) => cameras.get(id)?.name ?? "",
        shows: () => true,
        isLow: () => false,
        withRoom(room, draw) {
          const look = () =>
            draw(
              (room ? root.getChildMeshes() : scene.meshes).filter(
                (mesh) => drawn(mesh) && !mesh.name.startsWith("world-screen:"),
              ),
            );
          // Outside there is everything: who docks here, the station, the stars.
          if (room) look();
          else withHullClosed(look);
          return true;
        },
      },
      { withPeople },
    );
  }
  return {
    frame(f: {
      /** Undefined: no ship is shown from inside. */
      root: TransformNode | undefined;
      documentJson: string | undefined;
      camera: Camera;
      state: ShipScreensState | undefined;
      nowMs: number;
      dt: number;
      reducedMotion?: boolean;
      reducedFlash?: boolean;
    }): boolean {
      const { root, documentJson, state } = f;
      if (!root || !documentJson || !state) {
        if (made) clear();
        return false;
      }
      if (root !== parent || documentJson !== made) build(root, documentJson);
      now = f.nowMs;
      return !!screens?.frame({
        deck: 0,
        feeds: screens.list.flatMap((screen) =>
          screen.slots.flatMap(({ camera }, slot) => {
            const cameraId = state.picks?.get(`${screen.id}:${slot}`) ?? camera,
              c = cameras.get(cameraId);
            // Nothing is connected to it.
            if (!c) return [];
            const works = c.room ? state.inside : state.outside;
            return [
              {
                ...{ screenId: screen.id, slot, cameraId },
                state:
                  works === "live" && c.mountId && state.out?.has(c.mountId)
                    ? ("no-signal" as const)
                    : works,
              },
            ];
          }),
        ),
        ...{ camera: f.camera, nowMs: f.nowMs, dt: f.dt },
        ...{ reducedMotion: f.reducedMotion, reducedFlash: f.reducedFlash },
      });
    },
    stats: () => screens?.stats(),
    dispose: clear,
  };
}
