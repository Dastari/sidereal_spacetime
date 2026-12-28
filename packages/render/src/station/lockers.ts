/** The lockers of a station that hold goods: the door that somebody is at opens. */
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { stationPieceRows } from "@sidereal/content/station-things";
import { wingToStation } from "@sidereal/sim/station-structure";
import { moldedLightRig } from "../molded-plastic";
import {
  offerPieces,
  openPiece,
  rangesWithin,
  type Piece,
  type PiecePlace,
} from "../open-piece";
import type { StationView } from "./station-view";

/** By kind of piece. The numbers come from the drawing (`station_furnish/security.py`). */
export const STATION_LOCKERS: Readonly<Record<string, Piece>> = {
  "locker.row.2": {
    ...{ w: 2, top: 2.1, front: 0.27, back: -0.3 },
    ...{ opens: "doors", behind: "case", one: true, from: 0.13, to: 1.95 },
    doors: [0, 1, 2, 3].map((i) => ({
      hinge: -0.972 + i * 0.49,
      region: [-0.972 + i * 0.49, 0.13, -0.518 + i * 0.49, 1.95] as const,
    })),
    shelves: [0.52, 1.5],
    bay: [0.52, 1.46],
  },
};

export function attachStationLockers(
  scene: Scene,
  view: Pick<StationView, "station" | "rooms">,
) {
  const { plan, rooms, furnish } = view.station,
    all = [...rooms.values()].flatMap((room) => {
      const wing = plan.wings.find(({ id }) => id === room.wing);
      return wing && room.lockers
        ? stationPieceRows(furnish, room.id).flatMap(({ id, row }) => {
            const piece = room.lockers![id] && STATION_LOCKERS[row[0]],
              [x, y] = wingToStation(wing, [row[1], row[2]]);
            return piece
              ? [
                  {
                    room: room.id,
                    piece,
                    place: Matrix.RotationY(
                      ((wing.angleDeg + row[4]) * Math.PI) / 180,
                    ).multiply(Matrix.Translation(x, row[3], -y)),
                  },
                ]
              : [];
          })
        : [];
    });
  if (!all.length) return undefined;
  /** A room that was far away comes back with a new node. */
  const known = new Map<(typeof all)[number], PiecePlace>();
  let changed = false;
  const offered = offerPieces(
    scene,
    () =>
      all.flatMap((one) => {
        const parent = view.rooms.visible.has(one.room)
          ? view.rooms.node(one.room)
          : undefined;
        if (!parent) return [];
        let place = known.get(one);
        if (place?.parent !== parent)
          known.set(one, (place = { ...one, parent }));
        return [place];
      }),
    (one, at, from, finish) => {
      const home = Matrix.Invert(
          one.place.multiply(one.parent.computeWorldMatrix(true)),
        ),
        { w, top, front, back } = one.piece,
        sources = one.parent.getChildMeshes(false).flatMap((mesh) => {
          if (!(mesh instanceof Mesh) || !mesh.isVisible || !mesh.isEnabled())
            return [];
          if (mesh.metadata?.role !== "floor") return [];
          const ranges = rangesWithin(mesh, home, [
            ...([-w / 2 - 0.01, 0.005, back - 0.01] as const),
            ...([w / 2 + 0.01, top + 0.01, front + 0.12] as const),
          ]);
          return ranges.length ? [{ mesh, ranges }] : [];
        });
      return openPiece({ ...one, sources, at, from }, finish, {
        loaded: (meshes) => moldedLightRig(scene).include(meshes),
        changed: () => (changed = true),
      });
    },
  );
  return {
    /** True when the picture has to be put together anew. */
    update() {
      const now = changed;
      changed = false;
      return now;
    },
    dispose: offered.dispose,
  };
}
