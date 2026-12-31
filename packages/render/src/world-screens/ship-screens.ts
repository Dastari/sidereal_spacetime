import { outsideRange } from "../environment/body-visibility";
/** The screens round the pilot's chair (#1761): cameras of the own ship. They show
 * the rooms the server supplies while the crew member is at the glass. */
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { cameraLook } from "@sidereal/content/camera-looks";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type {
  ScreenFeedRow,
  WorldScreen,
} from "@sidereal/content/world-screens";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { isShipPageScreen, shipPageScreens } from "@sidereal/sim/page-screens";
import {
  cameraYaw,
  shipCameras,
  shipScreens,
  type ShipCamera,
} from "@sidereal/sim/ship-cameras";
import type { ScreenDrawing } from "./drawing";
import {
  attachPageScreens,
  type PageScreens,
  type PageScreensState,
  pageScreen,
} from "./page-screens";
import { attachScreens, type PlaceScreens } from "./place-screens";

export interface ShipScreensState {
  /** Only the owner has every room of the ship in view; a guest sees neither. */
  inside: ScreenFeedRow["state"];
  outside: ScreenFeedRow["state"];
  insideScreens?: ReadonlySet<string>;
  /** Another camera on a part of a screen: `<screen>:<slot>` to its id. */
  picks?: ReadonlyMap<string, string>;
  /** Mounts of outside cameras without a picture. */
  out?: ReadonlySet<string>;
}

const FLOOR_M = G.deck.floorTopTexels * TEXEL;

function planOf(documentJson: string): ShipPrefabDocumentV1 | undefined {
  try {
    const { prefab } = JSON.parse(documentJson) as {
      prefab?: { document?: unknown; catalog?: unknown };
    };
    return prefab?.document
      ? sharedShipPrefab(prefab.document, String(prefab.catalog))
      : undefined;
  } catch {
    return undefined;
  }
}

export function createShipScreens(
  scene: Scene,
  withPeople: (draw: (meshes: readonly AbstractMesh[]) => void) => void,
  /** Closes the hull and the roof over the player while `draw` runs. */
  withHullClosed: (draw: () => void) => void,
  /** Without it every glass shows a camera. */
  pageDrawing?: (screen: WorldScreen) => ScreenDrawing,
) {
  let screens: PlaceScreens | undefined,
    pages: PageScreens | undefined,
    places: ReturnType<typeof shipPageScreens> = [],
    owner: WorldScreen["owner"] = { kind: "ship", id: "" },
    parent: TransformNode | undefined,
    made = "",
    now = 0,
    cameras: ReadonlyMap<string, ShipCamera> = new Map();
  function clear() {
    screens?.dispose();
    pages?.dispose();
    screens = pages = parent = undefined;
    made = "";
  }
  function build(root: TransformNode, documentJson: string) {
    clear();
    parent = root;
    made = documentJson;
    const doc = planOf(documentJson),
      list = doc && shipScreens(doc);
    if (!doc || !list) return;
    owner = { kind: "ship", id: doc.id };
    if (pageDrawing) {
      places = shipPageScreens(doc);
      pages = attachPageScreens(scene, root, {
        elevationM: () => FLOOR_M,
        drawing: pageDrawing,
      });
    }
    cameras = new Map(shipCameras(doc).map((c) => [c.id, c]));
    const drawn = (mesh: AbstractMesh) =>
      mesh.isEnabled() && mesh.isVisible && mesh.getTotalVertices() > 0;
    screens = attachScreens(
      scene,
      root,
      {
        owner,
        screens: pageDrawing
          ? list
              .filter(({ id }) => !isShipPageScreen(id))
              .map((screen) => ({ ...screen, page: "cameras" as const }))
          : list,
        floorM: () => FLOOR_M,
        pose(id) {
          const c = cameras.get(id);
          // The rooms are all there: which one matters only for who is drawn.
          return (
            c && {
              ...{ ...c, yaw: cameraYaw(c, now), room: c.room ?? "" },
              // Stars and planets are far away.
              ...(!c.room && { farM: outsideRange() }),
            }
          );
        },
        look: () => cameraLook(doc, doc.theme),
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
      camera: ArcRotateCamera;
      state: ShipScreensState | undefined;
      pages?: PageScreensState;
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
      const broken = f.pages?.broken;
      // Only who has the ship reads its figures. Without power every glass is dark.
      const drawn = pages?.frame({
        list: [...places, ...(f.pages?.machines ?? [])].filter(
          ({ id, page }) =>
            isScreenIdBroken(broken, id) ||
            page === "machine" ||
            (page === "cameras"
              ? state.outside !== "no-signal"
              : state.inside === "live"),
        ),
        screen: (place) => pageScreen(place, owner, f.pages),
        ...{ used: f.pages?.used, camera: f.camera, nowMs: f.nowMs },
        inView: () => true,
      });
      const pictures = screens?.frame({
        deck: 0,
        inUse: f.pages?.used,
        broken,
        feeds: screens.list.flatMap((screen) =>
          isScreenIdBroken(broken, screen.id)
            ? []
            : screen.slots.flatMap(({ camera }, slot) => {
                const cameraId =
                    state.picks?.get(`${screen.id}:${slot}`) ?? camera,
                  c = cameras.get(cameraId);
                // Nothing is connected to it.
                if (!c) return [];
                const works =
                  c.room && !state.insideScreens?.has(screen.id)
                    ? state.inside
                    : state.outside;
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
      return !!drawn || !!pictures;
    },
    get pages() {
      return pages;
    },
    pictured: (id: string, camera: string | undefined) =>
      !!screens?.pictured(id, camera),
    stats: () => screens?.stats(),
    dispose: clear,
  };
}
