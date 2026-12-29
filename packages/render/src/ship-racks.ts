/**
 * The guns behind the glass of a ship's gun lockers (#654), hung as in the
 * armoury, and what stands on its shelves of finds (#1784). What stands there comes from the
 * server; an empty place is empty.
 * All of them aboard are one mesh, and a second one for what glows.
 */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import {
  FINDS_SHELF_DESIGN,
  GUN_LOCKER_DESIGN,
  GUN_LOCKER_HOOKS,
  SHOWING_STORAGE,
} from "@sidereal/sim/gun-locker";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  bounds,
  joined,
  KINDS,
  placed,
  rackFinishes,
  rackThings,
  seatInPlace,
  type Finishes,
  type Kind,
  type RackModel,
} from "./rack-display";
import { addFarVersion, dotsPerMetre, plainerVersion } from "./screen-detail";
import type { RackSlotLook } from "./station-armoury/goods";

/** The three places in the model of the locker (`cabin.locker.gun` in cabin.py):
 * metres to the right of its middle, over the floor and to the front. */
const HOOK_X = [-0.2, 0, 0.2],
  HOOK_Y = 0.575,
  HOOK_Z = 0.03;
/** Room for one gun behind the glass, metres: to the side, up and in. */
const ROOM = [0.48, 1.17, 0.36] as const;
/** The guns stand side by side and turned, the grip towards the glass: so they
 * have nearly their true size and none goes through its neighbour. */
const TURNED = 0.52;
export function hung(model: RackModel): Matrix | undefined {
  const { size } = bounds(model),
    tall = Math.max(size.x, size.y),
    wide = Math.min(size.x, size.y),
    sin = Math.sin(TURNED),
    cos = Math.cos(TURNED),
    scale = Math.min(
      1,
      ROOM[0] / (wide * cos + size.z * sin),
      ROOM[1] / tall,
      ROOM[2] / (wide * sin + size.z * cos),
    );
  return seatInPlace(model, {
    part: "all",
    place: { hold: "upright", kind: "rack", box: [wide, tall, size.z] },
  })
    ?.multiply(Matrix.Scaling(scale, scale, scale))
    .multiply(Matrix.RotationY(Math.PI - TURNED));
}
/** The six places of the shelf (`finds` in cabin.py), the upper board first: metres to the right of its
 * middle and over the floor. */
const BAY_X = [-0.49, 0, 0.49],
  BOARD_Y = [0.528, 0.078],
  /** Room for one thing, to the side, up and in. */
  BAY = [0.4, 0.36, 0.34] as const;
const BAYS = FITTED_STORAGE[FINDS_SHELF_DESIGN]!.policy.slots.map(
  ({ slotId }) => slotId,
);
const onShelf = (model: RackModel) =>
  seatInPlace(model, {
    part: "all",
    place: { hold: "stand", kind: "shelf", box: [...BAY] },
  });
/** Where a thing stands in its furniture. */
export function seatIn(
  design: string,
  slotId: string,
  model: RackModel,
): Matrix | undefined {
  if (design === FINDS_SHELF_DESIGN) {
    const bay = BAYS.indexOf(slotId);
    return bay < 0
      ? undefined
      : onShelf(model)?.multiply(
          Matrix.Translation(BAY_X[bay % 3]!, BOARD_Y[Math.floor(bay / 3)]!, 0),
        );
  }
  const hook = GUN_LOCKER_HOOKS.indexOf(slotId);
  return hook < 0
    ? undefined
    : hung(model)?.multiply(Matrix.Translation(HOOK_X[hook]!, HOOK_Y, HOOK_Z));
}
/** The model looks to +z; the bow of the ship is at -z and port at -x. */
const TURN = {
  aft: 0,
  starboard: Math.PI / 2,
  fore: Math.PI,
  port: -Math.PI / 2,
};
/** Triangles of one gun at the usual height of the camera. */
const FAR_TRIANGLES = 450;
/** Below this many dots for a metre a gun is a few dots wide: none is drawn. */
const SEEN_DOTS_PER_M = 18;

interface Locker {
  design: string;
  /** Its name in the drawn ship, so that a gun belongs to its locker. */
  drawnAs: string;
  matrix: Matrix;
  /** A machine that is a storage as well: its width and depth, as it stands. */
  size?: readonly [w: number, d: number];
}
/** The furniture of a ship that shows what it holds, by the key of its storage. */
export const showingStorageOf = (
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) => storagesOf(doc, catalog, (design) => SHOWING_STORAGE.has(design));
/** Storages of these designs, by their keys: where they stand and what they are called in the ship. */
export function storagesOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  wanted: (design: string) => boolean,
) {
  const local = prefabToShipMetres(doc),
    all = prefabShipObjects(doc, catalog),
    objects = all.filter((o) => wanted(o.designId ?? ""));
  return new Map(
    prefabCargoSockets(doc, 0, catalog)
      .filter((s) => wanted(s.designId))
      .map((socket): [string, Locker] => {
        const { key, designId, mountId, facing } = socket,
          [x, y] = socket.centreM,
          matrix = Matrix.RotationY(TURN[facing]).multiply(
            Matrix.Translation(x, 0, -y),
          ),
          mount = mountId ? all.find((o) => o.id === `mount:${mountId}`) : null;
        if (mount) {
          const { id, min, max } = mount,
            size = [max[0] - min[0], max[1] - min[1]] as const;
          return [
            key,
            {
              ...{ design: designId, drawnAs: id, matrix },
              size:
                facing === "port" || facing === "starboard"
                  ? [size[1], size[0]]
                  : size,
            },
          ];
        }
        const object = objects.find(({ min, max }) => {
          const at = local([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]);
          return Math.hypot(at[0] - x, at[1] - y) < 0.05;
        });
        return [
          key,
          {
            design: designId,
            drawnAs: object?.drawnAs ?? object?.id ?? key,
            matrix,
          },
        ];
      }),
  );
}

export function createShipRacks(
  scene: Scene,
  vessel: TransformNode,
  deck: {
    shipId: string;
    deckId: string;
    floor: number;
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
  },
  hooks: { loaded?: (meshes: Mesh[]) => void; changed?: () => void } = {},
) {
  const prefix = `${deck.shipId}:${deck.deckId}:`,
    lockers = showingStorageOf(deck.doc, deck.catalog),
    root = new TransformNode(`ship-racks:${deck.shipId}`, scene);
  root.parent = vessel;
  root.position.y = deck.floor;
  root.setEnabled(false);
  let finishes: Finishes | undefined,
    things: ReturnType<typeof rackThings> | undefined,
    meshes: Mesh[] = [],
    rows: readonly RackSlotLook[] = [],
    shown = "",
    disposed = false,
    plainInFlight = 0,
    needsDraw = false,
    drawTimer: ReturnType<typeof setTimeout> | undefined,
    work: Promise<unknown> = Promise.resolve();
  const plain = new Map<string, VertexData | undefined>();
  const clearDrawTimer = () => {
    if (drawTimer !== undefined) {
      clearTimeout(drawTimer);
      drawTimer = undefined;
    }
  };

  /** With fewer triangles, once that is worked out. */
  function plainOf(id: string, model: RackModel) {
    if (plain.has(id) || !model.lit) return plain.get(id);
    plain.set(id, undefined);
    plainInFlight++;
    work = Promise.all([
      work,
      plainerVersion(model.lit, FAR_TRIANGLES)
        .then((far) => {
          if (!far || disposed) return;
          plain.set(id, far);
          needsDraw = true;
        })
        .finally(() => {
          plainInFlight = Math.max(0, plainInFlight - 1);
          if (!disposed) scheduleDraw();
        }),
    ]);
    return undefined;
  }
  /** Ask for all models and far versions of the current rack rows without rebuilding yet. */
  function requestAll() {
    let anyModel = false;
    for (const { rackId, definitionId } of rows) {
      const locker = lockers.get(rackId.slice(prefix.length));
      if (!locker) continue;
      const model = things!.model(definitionId);
      if (model) {
        anyModel = true;
        plainOf(definitionId, model);
      }
    }
    return anyModel;
  }
  /** Wait until all items and their far versions have arrived (or a short pause) before rebuilding once. */
  function scheduleDraw() {
    if (disposed || !needsDraw) return;
    const anyModel = requestAll();
    const pending = (things?.pending() ?? 0) + plainInFlight;
    if (pending === 0 || (!rows.length && meshes.length > 0)) {
      clearDrawTimer();
      draw();
      return;
    }
    if (anyModel && drawTimer === undefined) {
      drawTimer = setTimeout(() => {
        drawTimer = undefined;
        if (!disposed && needsDraw) draw();
      }, 250);
    }
  }
  function draw() {
    if (disposed) return;
    clearDrawTimer();
    needsDraw = false;
    for (const mesh of meshes) mesh.dispose();
    meshes = [];
    const parts: Record<Kind, { data: VertexData; object: string }[]> = {
        lit: [],
        glow: [],
      },
      far: VertexData[] = [];
    for (const { rackId, slotId, definitionId } of rows) {
      const locker = lockers.get(rackId.slice(prefix.length)),
        model = locker && things!.model(definitionId),
        seat = model && seatIn(locker.design, slotId, model);
      if (!seat) continue;
      const matrix = seat.multiply(locker.matrix);
      for (const kind of KINDS)
        if (model[kind])
          parts[kind].push({
            data: placed(model[kind], matrix),
            object: locker.drawnAs,
          });
      if (model.lit)
        far.push(placed(plainOf(definitionId, model) ?? model.lit, matrix));
    }
    for (const kind of KINDS) {
      const list = parts[kind];
      if (!list.length) continue;
      const counts = list.map(({ data }) => data.indices!.length);
      const mesh = joined(
        scene,
        `ship-racks:${kind}`,
        list.map(({ data }) => data),
        finishes![kind],
        root,
      );
      // The ship turns and flies, unlike a station.
      mesh.unfreezeWorldMatrix();
      mesh.doNotSyncBoundingInfo = false;
      if (kind === "lit") {
        const [first, ...rest] = far;
        addFarVersion(mesh, rest.length ? first!.merge(rest, true) : first!);
      }
      let indexStart = 0;
      const placementRanges = list.map(({ object }, i) => {
        const range = { object, indexStart, indexCount: counts[i]! };
        indexStart += counts[i]!;
        return range;
      });
      mesh.metadata = { ...mesh.metadata, authoredStudy: { placementRanges } };
      meshes.push(mesh);
    }
    look();
    if (meshes.length) hooks.loaded?.(meshes);
    hooks.changed?.();
  }
  const middle = new Vector3();
  let large = true;
  /** From far away nothing of them is drawn. */
  function look() {
    if (!meshes.length || !scene.activeCamera) return;
    middle.copyFrom(meshes[0]!.getBoundingInfo().boundingBox.centerWorld);
    const now =
      dotsPerMetre(
        scene,
        Vector3.Distance(middle, scene.activeCamera.globalPosition),
      ) >
      SEEN_DOTS_PER_M * (large ? 0.9 : 1);
    if (meshes.some((mesh) => mesh.isEnabled(false) !== now)) {
      for (const mesh of meshes) mesh.setEnabled(now);
      if (large !== now) hooks.changed?.();
    }
    large = now;
  }
  const watch = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    if (root.isEnabled()) look();
  });

  return {
    update(
      next: readonly RackSlotLook[] | undefined,
      deckId: string | undefined,
      visible: boolean,
    ) {
      if (disposed) return;
      root.setEnabled(visible && deckId === deck.deckId);
      const mine = (next ?? []).filter(({ rackId }) =>
          rackId.startsWith(prefix),
        ),
        key = mine
          .map((r) => `${r.rackId}|${r.slotId}|${r.definitionId}`)
          .sort()
          .join();
      if (key === shown) return;
      shown = key;
      rows = mine;
      finishes ??= rackFinishes(scene, "ship-racks");
      things ??= rackThings(scene, finishes, () => {
        needsDraw = true;
        scheduleDraw();
      });
      needsDraw = true;
      scheduleDraw();
    },
    async ready() {
      await things?.ready();
      for (let last; last !== work;) await (last = work);
      if (needsDraw && !disposed) draw();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearDrawTimer();
      scene.onBeforeActiveMeshesEvaluationObservable.remove(watch);
      things?.dispose();
      for (const mesh of meshes) mesh.dispose();
      finishes?.lit.dispose();
      finishes?.glow.dispose();
      root.dispose();
    },
  };
}
