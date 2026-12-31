/**
 * A room comes into view and goes out of it in a quarter of a second, with
 * everybody and everything in it (#771): a black box as large as the room, drawn
 * after all else, covers what is inside and nothing in front of it. When the player stands behind the
 * room, the camera looks through that box at them: then it covers nothing behind it instead (#2418).
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet } from "../shader-keeping";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { stationSpaceRooms } from "./space-openings";

export const ROOM_FADE_S = 0.25;
/** Signs stand this far above the walls. */
const ABOVE_M = 0.6;
/** Off the planes of walls, ways and floors: a surface in one of them flickers. */
const OFF_PLANE_M = 0.007;
/** The outer face of a wall, with its trim, stands this far outside the room. */
const OUTSIDE_M = 0.2 + OFF_PLANE_M;
/** So far lamps and frames of an outer door stand off the wall. They go with the room too, but the
 * near side of a box that covers all that lies past it would take in more than the room. */
const LAMPS_M = 0.8;

export function createRoomFade(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
) {
  const black = (name: string) => {
    const material = new StandardMaterial(name, scene);
    material.disableLighting = true;
    material.diffuseColor = material.specularColor = Color3.Black();
    material.transparencyMode = Material.MATERIAL_ALPHABLEND;
    material.disableDepthWrite = true;
    return material;
  };
  // Its near faces cover all that lies past them, its far faces all that lies before them.
  const past = black("station-room-fade"),
    before = black("station-room-fade-before");
  before.cullBackFaces = false;
  before.depthFunction = Constants.GREATER;
  const boxes: Mesh[] = [];
  const box = () => {
    const mesh = setMeshRole(
      CreateBox("station-room-fade", {}, scene),
      "effect",
    );
    mesh.parent = parent;
    mesh.material = past;
    mesh.isPickable = false;
    // After lamps, glass and signs, which all have to go with the room.
    mesh.alphaIndex = Infinity;
    mesh.setEnabled(false);
    boxes.push(mesh);
    return mesh;
  };
  // Made at once on dedicated probes (never reused by update), so neither
  // fade variant is overwritten before WebGPU MRT re-prewarm runs.
  const probes = [past, before].map((material) => {
    const probe = setMeshRole(
      CreateBox("station-room-fade-probe", {}, scene),
      "effect",
    );
    probe.parent = parent;
    probe.material = material;
    probe.isPickable = false;
    probe.alphaIndex = Infinity;
    probe.setEnabled(false);
    material.isReady(probe);
    enqueueWebGPUPipelinePrewarm(scene, probe, "first-view");
    return probe;
  });
  // And again when the smoothing is changed on the way.
  const forget = buildWhenQuiet(scene, () => probes, "soon");
  type Place = ReturnType<typeof stationSpaceRooms>[number];
  /** The room of the player begins farther from the camera than the middle of this one. */
  function hidesPlayer({ center: [x, y], from }: Place, own?: Place) {
    const camera = scene.activeCamera;
    if (!camera || !own) return false;
    const [c, s] = [Math.cos(own.angle), Math.sin(own.angle)],
      [dx, dy] = [x - own.center[0], y - own.center[1]],
      near = (d: number, half: number) => Math.min(half, Math.max(-half, d)),
      u = near(c * dx + s * dy, own.half[0]!),
      v = near(c * dy - s * dx, own.half[1]!),
      view = parent.computeWorldMatrix(true).multiply(camera.getViewMatrix()),
      deep = (x: number, y: number, z: number) =>
        Math.abs(Vector3.TransformCoordinates(new Vector3(x, z, -y), view).z);
    return (
      deep(
        own.center[0] + c * u - s * v,
        own.center[1] + s * u + c * v,
        own.from,
      ) > deep(x, y, from)
    );
  }
  /** How far each room is shown; 1 for one that stays. */
  let shares = new Map<string, number>(),
    visible: ReadonlySet<string> = new Set();
  return {
    /**
     * Moves on by `dt` seconds towards the rooms wanted; Infinity: at once. The
     * room of the player never fades. `visible`: the rooms to draw, the same set
     * while it does not change. True when the picture changed.
     */
    update(wanted: ReadonlySet<string>, own: string | undefined, dt: number) {
      const step = dt / ROOM_FADE_S,
        next = new Map<string, number>();
      let changed = false;
      for (const id of wanted) {
        const was = shares.get(id) ?? 0,
          share = id === own ? 1 : Math.min(1, was + step);
        next.set(id, share);
        changed ||= share !== was;
      }
      for (const [id, was] of shares)
        if (!wanted.has(id)) {
          if (was > step) next.set(id, was - step);
          changed = true;
        }
      shares = next;
      if (!changed) return false;
      if (
        visible.size !== next.size ||
        [...visible].some((id) => !next.has(id))
      )
        visible = new Set(next.keys());
      const fading = [...next].filter(
        ([id, share]) => share < 1 && station.rooms.get(id)?.kind !== "void",
      );
      const home =
        fading.length && own
          ? stationSpaceRooms(station, new Set([own]))[0]
          : undefined;
      for (const [i, [id, share]] of fading.entries()) {
        const place = stationSpaceRooms(station, new Set([id]))[0]!,
          { center, half, angle, from, to } = place,
          top = to + ABOVE_M,
          // The edge of the floor shows below a room at the end of a deck.
          bottom =
            from -
            (station.plan.deckPitchM - station.plan.clearHeightM) -
            OFF_PLANE_M,
          [c, s] = [Math.cos(angle), Math.sin(angle)],
          deck = station.rooms.get(id)!.deck,
          hides = hidesPlayer(place, home),
          at = (u: number, v: number) =>
            [center[0] + c * u - s * v, center[1] + s * u + c * v] as const,
          /** The outside of a wall, unless a room that shows has its other face. */
          outside = (axis: 0 | 1, side: 1 | -1) => {
            const along = half[1 - axis]!,
              out = side * (half[axis]! + 0.5);
            for (let t = 0.5 - along; t < along; t++) {
              const beyond = station.roomAt(
                deck,
                ...(axis ? at(t, out) : at(out, t)),
              );
              if (beyond && next.has(beyond.id)) return OFF_PLANE_M;
            }
            return hides ? LAMPS_M : OUTSIDE_M;
          },
          [u0, u1, v0, v1] = [
            -half[0] - outside(0, -1),
            half[0] + outside(0, 1),
            -half[1] - outside(1, -1),
            half[1] + outside(1, 1),
          ],
          [x, y] = at((u0 + u1) / 2, (v0 + v1) / 2),
          mesh = boxes[i] ?? box();
        mesh.position.set(x, (bottom + top) / 2, -y);
        mesh.scaling.set(u1 - u0, top - bottom, v1 - v0);
        mesh.rotation.y = angle;
        mesh.material = hides ? before : past;
        mesh.visibility = 1 - share;
        mesh.setEnabled(true);
      }
      for (const mesh of boxes.slice(fading.length)) mesh.setEnabled(false);
      return true;
    },
    get visible() {
      return visible;
    },
    dispose() {
      forget();
      for (const probe of probes) probe.dispose();
      for (const mesh of boxes) mesh.dispose();
      past.dispose();
      before.dispose();
    },
  };
}
