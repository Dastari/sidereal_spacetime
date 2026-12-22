/**
 * Hosted stations as seen from space: outer walls and roofs from the plan, and
 * a far version of a few boxes. Hidden for the station the player is inside.
 */
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { StationRect } from "@sidereal/content/station-plan";
import {
  stationStructure,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import { projectedRadiusPx } from "../presentation-lod";
import { createStationGeometry } from "./geometry";
import {
  createStationMaterials,
  stationPaletteRow,
  type StationMaterials,
} from "./materials";
import { createStationPieces, type StationPieceSet } from "./pieces";

export interface StationPose {
  id: string;
  planId: string;
  planRevision: number;
  x: number;
  y: number;
  heading: number;
}
/** Below this size on screen a station is drawn as its far version. */
const FAR_PX = 90;
const ROOF_DROP_M = 0.1;

const overlaps = (a: StationRect, b: StationRect) =>
  Math.min(a[2], b[2]) > Math.max(a[0], b[0]) &&
  Math.min(a[3], b[3]) > Math.max(a[1], b[1]);

/** Rooms without a room on top of them: these get a roof. */
export function stationRoofs(station: CompiledStation) {
  const rooms = station.plan.rooms.filter(({ kind }) => kind !== "void");
  return rooms.filter((room) => {
    const [x0, y0, x1, y1] = room.rect;
    // A room above hides the roof only where it covers all of it.
    return !station.plan.rooms.some(
      (over) =>
        over.wing === room.wing &&
        over.deck === room.deck + 1 &&
        overlaps(over.rect, room.rect) &&
        over.rect[0] <= x0 &&
        over.rect[1] <= y0 &&
        over.rect[2] >= x1 &&
        over.rect[3] >= y1,
    );
  });
}

function buildExterior(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
  pieces: StationPieceSet,
  materials: StationMaterials,
) {
  const { plan } = station;
  const near = new TransformNode("station-near", scene);
  near.parent = parent;
  const roofs = new Map<string, Mesh>();
  const finish = (
    geometry: ReturnType<typeof createStationGeometry>,
    name: string,
    owner: TransformNode,
  ) => {
    const mesh = geometry.build(`station-exterior:${name}`, scene);
    if (!mesh) return undefined;
    mesh.parent = owner;
    mesh.material = materials.solid;
    setMeshRole(mesh, "remote");
    return mesh;
  };
  const turn = (wing: string) => {
    const { origin, angleDeg } = plan.wings.find(({ id }) => id === wing)!;
    return { origin, angle: (angleDeg * Math.PI) / 180 };
  };
  const top = plan.deckPitchM - ROOF_DROP_M;
  // Bays keep a roof of their own, so a ship flying in can look inside.
  const shell = createStationGeometry(0);
  for (const room of stationRoofs(station)) {
    const own = room.kind === "bay",
      geometry = own
        ? createStationGeometry(stationPaletteRow(plan, room.district))
        : shell,
      { origin, angle } = turn(room.wing),
      [x0, y0, x1, y1] = room.rect;
    const elevation = station.decks.get(room.deck)!.elevationM;
    pieces.roof(
      geometry.at(origin[0], origin[1], elevation + top, angle).at(x0, y0),
      {
        w: x1 - x0,
        d: y1 - y0,
        room: room.id,
        bay: own,
      },
    );
    if (own) {
      const mesh = finish(geometry, `roof:${room.id}`, near);
      if (mesh) roofs.set(room.id, mesh);
    }
  }
  for (const deck of station.decks.values())
    for (const wall of deck.walls) {
      if (wall.kind !== "hull" && wall.kind !== "curtain") continue;
      // Seen from outside: the room is on the far side of the wall.
      const outsideLeft = wall.rooms[0] === undefined,
        [from, to] = outsideLeft ? [wall.b, wall.a] : [wall.a, wall.b],
        length = Math.hypot(to[0] - from[0], to[1] - from[1]),
        sink = shell.at(
          from[0],
          from[1],
          deck.elevationM,
          Math.atan2(to[1] - from[1], to[0] - from[0]),
        );
      if (wall.kind === "hull")
        pieces.hull(sink, { length, height: top - 0.5 });
      pieces.roofEdge(sink.at(0, 0, top), { length });
    }
  finish(shell, "shell", near);
  // Each wing and deck becomes its outline box in the far version.
  const far = createStationGeometry(0);
  for (const wing of plan.wings)
    for (const deck of wing.decks) {
      const rects = plan.rooms
        .filter((r) => r.wing === wing.id && r.deck === deck)
        .map(({ rect }) => rect);
      if (!rects.length) continue;
      const [x0, y0, x1, y1] = [
          Math.min(...rects.map((r) => r[0])),
          Math.min(...rects.map((r) => r[1])),
          Math.max(...rects.map((r) => r[2])),
          Math.max(...rects.map((r) => r[3])),
        ],
        full = rects.reduce((n, r) => n + (r[2] - r[0]) * (r[3] - r[1]), 0);
      const { origin, angle } = turn(wing.id),
        sink = far.at(
          origin[0],
          origin[1],
          station.decks.get(deck)!.elevationM,
          angle,
        );
      // A deck that fills its outline is one block; else one for each room.
      for (const r of full > (x1 - x0) * (y1 - y0) * 0.9
        ? [[x0, y0, x1, y1] as StationRect]
        : rects)
        pieces.farBlock(sink.at(r[0], r[1]), {
          w: r[2] - r[0],
          d: r[3] - r[1],
          h: plan.deckPitchM,
        });
    }
  const farMesh = finish(far, "far", parent);
  const all = [...station.rooms.values()].flatMap(({ polygon }) => polygon),
    xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
  return {
    near,
    far: farMesh,
    roofs,
    center,
    radius: Math.max(
      ...all.map(([x, y]) => Math.hypot(x - center.x, y - center.y)),
    ),
  };
}

export function createStationExteriors(
  scene: Scene,
  options: {
    pieces?: Partial<StationPieceSet>;
    onError?: (error: unknown) => void;
  } = {},
) {
  const pieces = createStationPieces(options.pieces);
  interface Entry {
    key: string;
    root: TransformNode;
    built?: ReturnType<typeof buildExterior>;
    materials?: StationMaterials;
    dispose(): void;
  }
  const entries = new Map<string, Entry>(),
    openRoofs = new Map<string, ReadonlySet<string>>();
  function entry(pose: StationPose) {
    const key = `${pose.planId}@${pose.planRevision}`;
    let found = entries.get(pose.id);
    if (found?.key === key) return found;
    found?.dispose();
    const root = new TransformNode(`station-exterior:${pose.id}`, scene);
    const structure = stationStructure(pose.planId, pose.planRevision);
    const materials =
      structure && createStationMaterials(scene, structure.plan);
    found = {
      key,
      root,
      materials,
      built:
        structure &&
        materials &&
        buildExterior(scene, root, structure, pieces, materials),
      dispose() {
        root.dispose();
        materials?.dispose();
      },
    };
    if (!structure)
      options.onError?.(new Error(`Station plan ${key} is not in this build`));
    entries.set(pose.id, found);
    return found;
  }
  return {
    /** `origin` is the world point the scene is drawn around. True when what
     * is drawn changed other than by moving. */
    update(
      stations: readonly StationPose[],
      origin: { x: number; y: number },
      insideId: string | undefined,
      camera: Camera,
      heightPx: number,
    ) {
      let changed = false;
      const kept = new Set(stations.map(({ id }) => id));
      for (const [id, old] of entries)
        if (!kept.has(id)) {
          old.dispose();
          entries.delete(id);
          changed = true;
        }
      for (const pose of stations) {
        const known = entries.has(pose.id),
          { root, built } = entry(pose);
        if (!known) changed = true;
        const inside = pose.id === insideId;
        if (root.isEnabled(false) === inside) {
          root.setEnabled(!inside);
          changed = true;
        }
        if (inside || !built) continue;
        root.position.set(pose.x - origin.x, 0, -(pose.y - origin.y));
        root.rotation.y = pose.heading;
        const c = Math.cos(pose.heading),
          s = Math.sin(pose.heading),
          { center, radius } = built;
        const dx = root.position.x + center.x * c - center.y * s,
          dz = root.position.z - (center.x * s + center.y * c);
        const distance = Math.hypot(
          camera.globalPosition.x - dx,
          camera.globalPosition.y,
          camera.globalPosition.z - dz,
        );
        const px = projectedRadiusPx(radius, distance, camera.fov, heightPx),
          far = px < (built.far?.isEnabled(false) ? FAR_PX * 1.15 : FAR_PX);
        if (built.near.isEnabled(false) === far || !known) {
          built.near.setEnabled(!far);
          built.far?.setEnabled(far);
          changed = true;
        }
        const open = openRoofs.get(pose.id);
        for (const [room, roof] of built.roofs)
          if (roof.isEnabled(false) === !!open?.has(room)) {
            roof.setEnabled(!open?.has(room));
            changed = true;
          }
      }
      return changed;
    },
    /** Bays whose roof is taken off, for a ship that is flying in. */
    setOpenRoofs(stationId: string, rooms: ReadonlySet<string>) {
      openRoofs.set(stationId, rooms);
    },
    /** For parts on the outside: station frame, metres. */
    root: (stationId: string) => entries.get(stationId)?.root,
    dispose() {
      for (const old of entries.values()) old.dispose();
      entries.clear();
    },
  };
}
