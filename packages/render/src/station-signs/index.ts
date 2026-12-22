import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationPlan } from "@sidereal/content/station-plan";
import type { StationFacing } from "@sidereal/content/station-wayfinding";
import { stationFloor } from "@sidereal/sim/station-floor-signs";
import { setMeshRole } from "../mesh-roles";
import { createSignAtlas, createWearTexture } from "./atlas";
import { floorBand, floorPrint, floorRuns } from "./floor";
import { SignQuads } from "./quads";

/** Paint sits this far above the floor plates and grates. */
const PAINT_HEIGHT_M = 0.014;

export interface StationSignsOptions {
  /** Station frame of one wing; +Y north is the renderer's -Z. */
  parent?: TransformNode;
  /**
   * "walker": each floor print faces the person who walks up to it.
   * "view": all prints turn, in quarters, to the side the camera is on.
   */
  floorFaces?: "walker" | "view";
}

/** All signs of a station. Make it once the canvas fonts have loaded. */
export function createStationSigns(
  scene: Scene,
  plan: StationPlan,
  { parent, floorFaces = "walker" }: StationSignsOptions = {},
) {
  const { texture, atlas } = createSignAtlas(scene);
  const wear = createWearTexture(scene);
  wear.coordinatesIndex = 1;
  const paint = new StandardMaterial("station-floor-paint", scene);
  paint.diffuseTexture = texture;
  paint.useAlphaFromDiffuseTexture = true;
  paint.opacityTexture = wear;
  paint.specularColor = new Color3(0.06, 0.06, 0.06);
  // Reads in a dark hall too, without looking like a lamp.
  paint.emissiveColor = new Color3(0.42, 0.42, 0.42);
  paint.backFaceCulling = false;
  // Pieces lie in one plane and are drawn in order; none writes depth.
  paint.disableDepthWrite = true;

  const floor = stationFloor(plan);
  const pitch = plan.deckPitchM;
  const rooms = new Map(plan.rooms.map((room) => [room.id, room]));
  const shown = new Set<string>();
  let facing: StationFacing = 0;
  const meshes = new Map<string, Mesh | undefined>();

  /** One mesh for everything painted on a room's floor. */
  function build(room: string, view: StationFacing | undefined) {
    const out = new SignQuads(atlas);
    const z = (rooms.get(room)!.deck - 2) * pitch + PAINT_HEIGHT_M;
    for (const band of floor.bands)
      if (band.room === room) floorBand(out, band, z);
    floorRuns(
      out,
      floor.runs.filter((run) => run.room === room),
      z,
    );
    for (const print of floor.prints)
      if (print.room === room) floorPrint(out, print, z, view);
    if (out.empty) return undefined;
    const data = new VertexData();
    data.positions = out.positions;
    data.normals = out.normals;
    data.uvs = out.uvs;
    data.uvs2 = out.uvs2;
    data.colors = out.colors;
    data.indices = out.indices;
    const mesh = new Mesh(`station-floor-signs-${room}`, scene);
    data.applyToMesh(mesh);
    mesh.material = paint;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    mesh.receiveShadows = true;
    // Before every other see-through thing: it is the lowest.
    mesh.alphaIndex = -1000;
    if (parent) mesh.parent = parent;
    setMeshRole(mesh, "effect");
    mesh.freezeWorldMatrix();
    return mesh;
  }
  function refresh() {
    const view = floorFaces === "view" ? facing : undefined;
    for (const room of rooms.keys()) {
      const key = `${room}/${view ?? "walker"}`;
      const on = shown.has(room);
      if (on && !meshes.has(key)) meshes.set(key, build(room, view));
      for (const [name, mesh] of meshes)
        if (name.startsWith(`${room}/`)) mesh?.setEnabled(on && name === key);
    }
  }
  return {
    floor,
    setRoomVisible(room: string, on: boolean) {
      if (on === shown.has(room)) return;
      if (on) shown.add(room);
      else shown.delete(room);
      refresh();
    },
    /** Compass bearing the camera looks along, clockwise from +Y, in radians. */
    setView(bearing: number) {
      const next = (((Math.round(bearing / (Math.PI / 2)) % 4) + 4) %
        4) as StationFacing;
      if (next === facing) return;
      facing = next;
      refresh();
    },
    stats: () => ({
      meshes: [...meshes.values()].filter((m) => m?.isEnabled()).length,
      triangles: [...meshes.values()].reduce(
        (sum, m) => sum + (m?.isEnabled() ? m.getTotalIndices() / 3 : 0),
        0,
      ),
    }),
    dispose() {
      for (const mesh of meshes.values()) mesh?.dispose();
      paint.dispose();
      texture.dispose();
      wear.dispose();
    },
  };
}
