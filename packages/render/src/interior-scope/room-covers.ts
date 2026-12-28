import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { VisibilityPortal } from "@sidereal/sim/interior-visibility";
import { setMeshRole } from "../mesh-roles";
import type { HullFill } from "./hull-fill";
import type { RoomMap } from "./room-map";
import { COVER_HEIGHT_M } from "./triangle-rooms";

type Colour = readonly [number, number, number];
/**
 * Calm navy, a light line along the walls you can see, and a shut door on that line. Screen (sRGB)
 * values: the final image processing turns a plain material's output into light by itself.
 */
const COVER: Colour = [0.085, 0.115, 0.185];
const LINE: Colour = [0.46, 0.56, 0.74];
const DOOR: Colour = [0.93, 0.31, 0.25];
const STEP_M = 0.25;
/** The line runs just inside the wall top. */
const LINE_FROM_M = 0.16;
const LINE_TO_M = 0.23;
const DOOR_TO_M = 0.31;

/** Flat cover over rooms, in ship-local renderer axes. */
export function coverGeometry(
  map: RoomMap,
  covered: (room: number) => boolean,
  shown: (room: number) => boolean,
  doors: readonly Pick<VisibilityPortal, "a" | "b">[],
  fill: readonly HullFill[] = [],
  underfoot?: string,
) {
  // A fast guest can reach a room before its contents do. Keep the shell
  // covered at deck level there so the guest and the doorway stay visible.
  const heightOf = (i: number) =>
    map.ids[i] === underfoot ? 0 : COVER_HEIGHT_M;
  const positions: number[] = [],
    colours: number[] = [],
    indices: number[] = [];
  const face = (
    points: readonly (readonly [number, number])[],
    height: number,
    colour: Colour,
  ) => {
    const base = positions.length / 3;
    for (const [x, y] of points) {
      positions.push(x, height, -y);
      colours.push(...colour, 1);
    }
    // Tiles are convex, so a fan covers each one.
    for (let i = 2; i < points.length; i++)
      indices.push(base, base + i - 1, base + i);
  };
  const strip = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    from: number,
    to: number,
    height: number,
    colour: Colour,
  ) => {
    const length = Math.hypot(bx - ax, by - ay);
    if (!length) return;
    const nx = -(by - ay) / length,
      ny = (bx - ax) / length;
    face(
      [
        [ax + nx * from, ay + ny * from],
        [bx + nx * from, by + ny * from],
        [bx + nx * to, by + ny * to],
        [ax + nx * to, ay + ny * to],
      ],
      height,
      colour,
    );
  };
  for (const { room, polygon } of fill)
    if (covered(room)) face(polygon, heightOf(room), COVER);
  map.rooms.forEach((room, index) => {
    if (!covered(index)) return;
    for (const polygon of room.polygons) {
      face(polygon, heightOf(index), COVER);
      for (let i = 0; i < polygon.length; i++) {
        let [ax, ay] = polygon[i],
          [bx, by] = polygon[(i + 1) % polygon.length];
        const length = Math.hypot(bx - ax, by - ay);
        if (!length) continue;
        // Turn every edge so that this room lies on its left.
        const mx = (ax + bx) / 2,
          my = (ay + by) / 2,
          nx = -(by - ay) / length,
          ny = (bx - ax) / length;
        if (
          map.indexAt(mx + nx * 0.07, my + ny * 0.07) !== index &&
          map.indexAt(mx - nx * 0.07, my - ny * 0.07) === index
        )
          [ax, ay, bx, by] = [bx, by, ax, ay];
        const ux = (bx - ax) / length,
          uy = (by - ay) / length,
          steps = Math.max(1, Math.round(length / STEP_M));
        let start = -1;
        for (let s = 0; s <= steps; s++) {
          const at = ((s + 0.5) / steps) * length;
          const beside =
            s < steps
              ? map.indexAt(ax + ux * at + uy * 0.2, ay + uy * at - ux * 0.2)
              : -1;
          const seen = beside >= 0 && beside !== index && shown(beside);
          if (seen && start < 0) start = s;
          if (!seen && start >= 0) {
            const from = (start / steps) * length,
              to = (s / steps) * length;
            strip(
              ax + ux * from,
              ay + uy * from,
              ax + ux * to,
              ay + uy * to,
              LINE_FROM_M,
              LINE_TO_M,
              heightOf(index) + 0.004,
              LINE,
            );
            start = -1;
          }
        }
      }
    }
  });
  for (const { a, b } of doors) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.3) continue;
    const mx = (a[0] + b[0]) / 2,
      my = (a[1] + b[1]) / 2,
      nx = -(b[1] - a[1]) / length,
      ny = (b[0] - a[0]) / length;
    const left = map.indexAt(mx + nx * 0.3, my + ny * 0.3),
      right = map.indexAt(mx - nx * 0.3, my - ny * 0.3);
    if (left < 0 || right < 0) continue;
    // Keep clear of the jambs.
    const trim = Math.min(0.35, length / 6),
      tx = ((b[0] - a[0]) / length) * trim,
      ty = ((b[1] - a[1]) / length) * trim;
    const from = [a[0] + tx, a[1] + ty],
      to = [b[0] - tx, b[1] - ty];
    if (covered(left) && shown(right))
      strip(
        from[0],
        from[1],
        to[0],
        to[1],
        LINE_FROM_M,
        DOOR_TO_M,
        heightOf(left) + 0.008,
        DOOR,
      );
    else if (covered(right) && shown(left))
      strip(
        to[0],
        to[1],
        from[0],
        from[1],
        LINE_FROM_M,
        DOOR_TO_M,
        heightOf(right) + 0.008,
        DOOR,
      );
  }
  return { positions, colours, indices };
}

/** One plain mesh over every hidden room, plus one per room that is fading. */
export function createRoomCovers(
  scene: Scene,
  parent: TransformNode,
  map: RoomMap,
  doors: readonly Pick<VisibilityPortal, "a" | "b">[],
  fill: readonly HullFill[] = [],
  /** Hears about the closed cover, which must also hide the halo of lamps under it. */
  onCover?: (mesh: Mesh | undefined) => void,
) {
  const paint = (name: string) => {
    const material = new StandardMaterial(name, scene);
    material.disableLighting = true;
    material.diffuseColor = Color3.Black();
    material.specularColor = Color3.Black();
    material.emissiveColor = Color3.White();
    material.backFaceCulling = false;
    // Its opacity is animated, so the static material pass must leave it alone.
    material.metadata = { mutableMaterial: true };
    return material;
  };
  const material = paint("room-cover"),
    fadeMaterial = paint("room-cover-fade");
  let base: Mesh | undefined;
  const fades = new Map<string, Mesh>();
  let revision = -1;
  const build = (
    name: string,
    covered: (room: number) => boolean,
    drawn: ReadonlySet<string>,
    underfoot?: string,
  ) => {
    const { positions, colours, indices } = coverGeometry(
      map,
      covered,
      (room) => !covered(room) && drawn.has(map.ids[room]),
      doors,
      fill,
      underfoot,
    );
    if (!indices.length) return;
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = positions;
    data.colors = colours;
    data.indices = indices;
    data.applyToMesh(mesh);
    mesh.hasVertexAlpha = false;
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    setMeshRole(mesh, "effect");
    mesh.metadata.roomCover = true;
    return mesh;
  };
  const clear = () => {
    if (base) {
      onCover?.(undefined);
      base.dispose();
      base = undefined;
    }
    for (const mesh of fades.values()) mesh.dispose();
    fades.clear();
    revision = -1;
  };
  return {
    update(
      drawn: ReadonlySet<string>,
      fading: ReadonlyMap<string, number>,
      nextRevision: number,
      underfoot?: string,
    ) {
      if (revision !== nextRevision) {
        clear();
        revision = nextRevision;
        base = build(
          "room-cover",
          (room) => !drawn.has(map.ids[room]),
          drawn,
          underfoot,
        );
        if (base) {
          base.material = material;
          onCover?.(base);
        }
      }
      for (const [id, mesh] of fades)
        if (!fading.has(id)) {
          mesh.dispose();
          fades.delete(id);
        }
      for (const [id, cover] of fading) {
        let mesh = fades.get(id);
        if (!mesh) {
          mesh = build(
            `room-cover-fade:${id}`,
            (room) => map.ids[room] === id,
            drawn,
          );
          if (!mesh) continue;
          mesh.material = fadeMaterial;
          fades.set(id, mesh);
        }
        // Ease both ends; a linear fade starts and stops with a visible kink.
        mesh.visibility = cover * cover * (3 - 2 * cover);
      }
    },
    clear,
    meshes: () => [...(base ? [base] : []), ...fades.values()],
    dispose() {
      clear();
      material.dispose();
      fadeMaterial.dispose();
    },
  };
}
export type RoomCovers = ReturnType<typeof createRoomCovers>;
