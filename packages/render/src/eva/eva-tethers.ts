import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { isEvaTetherMode, type EvaTetherMode } from "@sidereal/sim/eva-tether";
import { appearFades, canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import type { SpaceHold } from "./eva-hands";

type Point = { x: number; y: number };
/** Active projected links only. Ship anchors share the viewer's EVA body frame. */
export interface EvaTetherSceneState {
  sourceCharacterId: string;
  targetKind: string;
  targetId: string;
  mode: string;
  maxLengthM: number;
  /** Thicker than the cable of a suit: the beam of a ship. */
  width?: number;
  anchor?: { localX: number; localY: number };
  /** Explicit world XY endpoints (used for continuous ship mining laser beams). */
  fromWorld?: { x: number; y: number };
  toWorld?: { x: number; y: number };
}

// One depth-tested tube per link. Static topology and colour profiles, including
// the short dark crimps and bright collars at each end, are shared by all links.
const sides = 6;
const spans = 10;
const rings = spans + 5;
const profile = Array.from({ length: sides }, (_, i) => {
  const angle = (i * Math.PI * 2) / sides;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});
const indices: number[] = [];
for (let i = 0; i < rings - 1; i++) {
  for (let j = 0; j < sides; j++) {
    const a = i * sides + j;
    const b = i * sides + ((j + 1) % sides);
    indices.push(a, b, a + sides, b, b + sides, a + sides);
  }
}
function colours(r: number, g: number, b: number) {
  const data = new Float32Array(rings * sides * 4);
  let p = 0;
  for (let i = 0; i < rings; i++) {
    const end = Math.min(i, rings - 1 - i);
    for (const side of profile) {
      const light = 0.78 + side.y * 0.22;
      data[p++] = light * (end === 0 ? 0.12 : end === 1 ? 0.95 : r);
      data[p++] = light * (end === 0 ? 0.16 : end === 1 ? 0.98 : g);
      data[p++] = light * (end === 0 ? 0.2 : end === 1 ? 1 : b);
      data[p++] = 1;
    }
  }
  return data;
}
const palette = {
  slack: colours(0.52, 0.79, 1),
  tow: colours(1, 0.69, 0.17),
  reel_in: colours(0.27, 1, 0.78),
};

/** A flanged hardpoint joins the planar anchor to the visible armour,
 * including recessed bevels and the open sill of an exterior door. */
function hullSocket(scene: Scene, material: StandardMaterial) {
  const mesh = canAppear(setMeshRole(new Mesh("eva-anchor", scene), "effect"));
  mesh.isPickable = false;
  mesh.material = material;
  const positions: number[] = [],
    colors: number[] = [],
    faces: number[] = [];
  const bands = [
    [-0.32, 0.22, 0x354158],
    [-0.25, 0.35, 0x8593af],
    [-0.19, 0.35, 0x202639],
    [0.12, 0.33, 0x252c44],
    [0.15, 0.34, 0xffa324],
    [0.2, 0.34, 0xffc145],
    [0.24, 0.33, 0x45526a],
    [0.28, 0.29, 0xc4d3ed],
    [0.29, 0.23, 0x525d72],
    [0.29, 0.18, 0x171e32],
    [0.34, 0.14, 0x53c6ff],
    [0.35, 0.085, 0xcbfaff],
    [0.35, 0, 0x527085],
  ];
  for (const [height, radius, rgb] of bands) {
    const start = positions.length / 3;
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      positions.push(
        radius * Math.cos(angle),
        height,
        radius * Math.sin(angle),
      );
      const light = (0.8 + 0.2 * Math.sin(angle)) / 255;
      colors.push(
        (rgb >> 16) * light,
        ((rgb >> 8) & 255) * light,
        (rgb & 255) * light,
        1,
      );
      if (start) {
        const a = start + i,
          b = start + ((i + 1) % 8);
        faces.push(a - 8, b - 8, a, a, b - 8, b);
      }
    }
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.setIndices(faces);
  return mesh;
}

function createCable(
  scene: Scene,
  material: StandardMaterial,
  mode: EvaTetherMode,
) {
  const mesh = canAppear(setMeshRole(new Mesh("eva-tether", scene), "effect"));
  mesh.material = material;
  mesh.isPickable = false;
  const positions = new Float32Array(rings * sides * 3);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
  mesh.setVerticesData(VertexBuffer.ColorKind, palette[mode], true);
  mesh.setIndices(indices);
  return {
    mesh,
    socket: undefined as Mesh | undefined,
    positions,
    mode,
    seen: 0,
    /** The link that it was drawn for last. */
    link: undefined as EvaTetherSceneState | undefined,
    span: new Vector3(),
    end: new Vector3(),
    /** A tractor beam and no line. */
    beam: false,
    bow: 0,
  };
}

/** Sample the animated belt or the centre of a distant crew marker after pose application. */
export function evaTetherMount(
  node: TransformNode | undefined,
  out: Vector3,
  height = 0,
) {
  if (!node?.isEnabled() || node.isDisposed()) return false;
  Vector3.TransformCoordinatesFromFloatsToRef(
    0,
    height,
    0,
    node.computeWorldMatrix(true),
    out,
  );
  return true;
}

export function createEvaTethers(
  scene: Scene,
  shipRoot: TransformNode,
  mount: (id: string, out: Vector3) => boolean,
  /** Where the line runs through the hands of a body, and how firmly: 0 to 1. */
  grip?: (id: string, out: Vector3) => number,
  /** Somebody who comes into view or goes out of it: their line does the same (#1841). */
  person?: {
    comes(id: string): boolean;
    /** Where the belt is of one who leaves, for as long as something of them shows. */
    goes(id: string, out: Vector3): boolean;
  },
) {
  /** From the belt to the hands, by the body that has hold of its line. */
  const LOOP = "|loop";
  const held = new Vector3();
  const cables = new Map<string, ReturnType<typeof createCable>>();
  let material: StandardMaterial | undefined;
  let frame = 0;
  const start = new Vector3(),
    end = new Vector3(),
    span = new Vector3();
  const side = new Vector3(),
    up = new Vector3();
  /** Draws a line from `start` to `end`. */
  const draw = (
    id: string,
    mode: EvaTetherMode,
    bows: (length: number) => number,
    width = 1,
  ) => {
    end.subtractToRef(start, span);
    const length = span.length();
    if (!Number.isFinite(length) || length < 0.01) return;
    let cable = cables.get(id);
    if (!cable) {
      if (!material) {
        material = new StandardMaterial("eva-tether", scene);
        material.disableLighting = true;
        material.emissiveColor = Color3.White();
        material.backFaceCulling = false;
      }
      cable = createCable(scene, material, mode);
      cables.set(id, cable);
    }
    const { mesh, positions } = cable;
    cable.seen = frame;
    if (cable.mode !== mode) {
      mesh.updateVerticesData(VertexBuffer.ColorKind, palette[mode]);
      cable.mode = mode;
    }
    // Local vertices preserve precision even when the suit is far from its ship.
    mesh.position.copyFrom(start);
    const bow = bows(length);
    // Translating a stationary pair needs only the mesh transform.
    if (cable.span.equals(span) && cable.bow === bow) return cable;
    cable.span.copyFrom(span);
    cable.bow = bow;
    side.set(-span.z, 0, span.x);
    if (side.lengthSquared() < 1e-8) side.set(1, 0, 0);
    else side.normalize();
    Vector3.CrossToRef(side, span, up);
    up.normalize();
    const collar = Math.min(0.09, 0.16 / length);
    let p = 0;
    for (let i = 0; i < rings; i++) {
      const e = Math.min(i, rings - 1 - i);
      const t =
        i < 2
          ? (i * collar) / 2
          : i > rings - 3
            ? 1 - (e * collar) / 2
            : collar + ((1 - 2 * collar) * (i - 2)) / spans;
      const radius = (e < 2 ? 0.047 : 0.022) * width;
      const bend = 4 * t * (1 - t) * bow;
      for (const point of profile) {
        const x = bend + radius * point.x,
          y = radius * point.y;
        positions[p++] = t * span.x + x * side.x + y * up.x;
        positions[p++] = t * span.y + y * up.y;
        positions[p++] = t * span.z + x * side.z + y * up.z;
      }
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, positions, true);
    return cable;
  };
  function place(link: EvaTetherSceneState, leaves = false, origin?: Point) {
    const { sourceCharacterId: id, mode, anchor, maxLengthM } = link;
    if (
      !isEvaTetherMode(mode) ||
      !Number.isFinite(maxLengthM) ||
      maxLengthM <= 0
    )
      return;
    if (link.fromWorld && link.toWorld && origin) {
      start.set(link.fromWorld.x - origin.x, 2.4, origin.y - link.fromWorld.y);
      end.set(link.toWorld.x - origin.x, 2.4, origin.y - link.toWorld.y);
    } else {
      if (!(leaves ? person!.goes(id, start) : mount(id, start))) return;
      if (link.targetKind === "eva_body" || link.targetKind === "salvage") {
        if (!mount(link.targetId, end)) return;
      } else if (anchor) {
        // The authority is planar. Seat the fitting at harness height above the datum.
        Vector3.TransformCoordinatesFromFloatsToRef(
          anchor.localX,
          1.3,
          -anchor.localY,
          shipRoot.computeWorldMatrix(),
          end,
        );
      } else return;
    }

    const beam =
      link.targetKind !== "ship_anchor" && link.targetKind !== "eva_body";
    // The hands take the line up before the chest: it runs on from there, and a loop hangs
    // between them and the belt. A beam comes out of the open hand.
    const firm = link.fromWorld ? 0 : (grip?.(id, held) ?? 0);
    if (firm > 0.05) {
      Vector3.LerpToRef(start, held, firm, held);
      const far = end.clone();
      end.copyFrom(held);
      if (!beam) draw(id + LOOP, mode, () => 0.12 * firm);
      start.copyFrom(held);
      end.copyFrom(far);
    }
    const cable = draw(
      id,
      mode,
      // Slack bows sideways in zero gravity. This is only a visual cue, never a physics step.
      (length) =>
        mode === "slack"
          ? Math.min(
              0.65,
              length * 0.12,
              Math.max(0, maxLengthM - length) * 0.4,
            )
          : 0,
      link.width,
    );
    if (!cable) return;
    cable.end.copyFrom(end);
    cable.beam = beam;
    if (link.targetKind === "ship_anchor") {
      cable.socket ??= hullSocket(
        scene,
        cable.mesh.material as StandardMaterial,
      );
      cable.socket.position.copyFrom(end);
    } else if (cable.socket) {
      cable.socket.dispose();
      cable.socket = undefined;
    }
  }
  type Cable = ReturnType<typeof createCable>;
  const drop = (id: string, { mesh, socket }: Cable) => {
    socket?.dispose();
    mesh.dispose();
    cables.delete(id);
  };
  /** The line comes or goes with its body, with all that belongs to it. One that somebody fires or lets go
   * of is there or gone at once. */
  function fade(id: string, leaves: boolean) {
    const fades = appearFades(scene);
    for (const key of [id, id + LOOP]) {
      const cable = cables.get(key);
      if (!fades || !cable) continue;
      for (const mesh of [cable.mesh, cable.socket])
        if (!mesh) continue;
        else if (!leaves) {
          mesh.setEnabled(true);
          fades.arrive(mesh);
        } else if (!fades.leaving(mesh))
          fades.leave(mesh, () => mesh.setEnabled(false));
    }
  }
  return {
    /** The line of this body as it was drawn last: where it ends, and whether it is drawn in. */
    line(id: string): SpaceHold | undefined {
      const cable = cables.get(id);
      return (
        cable && {
          kind: cable.beam ? "beam" : "line",
          to: cable.end,
          pulls: cable.mode === "reel_in",
        }
      );
    },
    update(links?: readonly EvaTetherSceneState[], worldOrigin?: Point) {
      if (!links?.length && !cables.size) return;
      frame++;
      for (const link of links ?? []) {
        const { sourceCharacterId: id } = link,
          old = cables.get(id),
          leaving = old && appearFades(scene)?.leaving(old.mesh);
        place(link, false, worldOrigin);
        const cable = cables.get(id);
        if (cable?.seen !== frame) continue;
        cable.link = link;
        if (leaving || (!old && person?.comes(id))) fade(id, false);
      }
      for (const [id, { seen, link }] of [...cables])
        if (seen !== frame && link && person?.goes(id, start)) {
          place(link, true, worldOrigin);
          fade(id, true);
        }
      for (const [id, cable] of cables) {
        if (cable.seen !== frame) drop(id, cable);
      }
    },
    get count() {
      return cables.size;
    },
    dispose() {
      for (const cable of cables.values()) {
        cable.socket?.dispose();
        cable.mesh.dispose();
      }
      cables.clear();
      material?.dispose();
    },
  };
}
