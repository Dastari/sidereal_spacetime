/**
 * The struts and the stairs of a ship (owner, 2026-12-26). The rules of the structure
 * draw their pieces and say where each one is; here all of a ship are one mesh of
 * paint and two of lamps, so a ship that stands costs three draws and one that flies
 * none: its shut doors belong to the hull. Corners are only moved while something moves.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ShipThemeId,
} from "@sidereal/content/ship-prefab";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import {
  pieceOf,
  stairsPieces,
  stairsPose,
  strutPieces,
  strutPose,
  type MovingPiece,
  type PiecePose,
} from "@sidereal/sim/structure/landing";
import {
  TEXELS,
  type StructureFrame,
  type StructureSlot,
} from "@sidereal/sim/structure/layers";
import { canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { ShipFinishes } from "../prefab-ship/ship-finishes";
import { drawLayers } from "./draw";
import { outsideFinish, structureLamp, structureMaterial } from "./ship";
import { ShipSkin, shipSkinOptions } from "./skin";
import { PLAIN_AT } from "./skin-map";

const KINDS = ["paint", "emit_a", "emit_b"] as const;
type Kind = (typeof KINDS)[number];
interface Shape {
  positions: number[];
  normals: number[];
  shades: number[];
  /** Name of the part, and its colour. */
  wears: { part: string; slot: StructureSlot; first: number; end: number }[];
  uvs: number[];
  indices: number[];
}
type Shapes = Map<string, Record<Kind, Shape>>;
const shape = (): Shape => ({
  positions: [],
  normals: [],
  shades: [],
  wears: [],
  uvs: [],
  indices: [],
});
const known = new Map<string, Shapes>();
/** Corners of every piece in its own frame. */
function shapesOf(key: string, pieces: () => MovingPiece[], far: boolean) {
  let shapes = known.get(key);
  if (shapes) return shapes;
  shapes = new Map();
  for (const { name, layers } of pieces()) {
    const row = { paint: shape(), emit_a: shape(), emit_b: shape() };
    drawLayers(
      layers,
      ({ part, slot }) => ({
        mesh(m) {
          const into =
              row[slot === "emit_a" || slot === "emit_b" ? slot : "paint"],
            first = into.positions.length / 3,
            corners = m.positions.length / 3;
          for (let i = 0; i < corners * 3; i++) {
            into.positions.push(m.positions[i]!);
            into.normals.push(m.normals[i]!);
          }
          for (let i = 0; i < m.indices.length; i++)
            into.indices.push(first + m.indices[i]!);
          if (into !== row.paint) return;
          into.wears.push({ part, slot, first, end: first + corners });
          for (let i = 0; i < corners; i++) {
            into.shades.push(m.shades?.[i] ?? 1);
            into.uvs.push(
              m.uvs?.[i * 2] ?? PLAIN_AT[0],
              m.uvs?.[i * 2 + 1] ?? PLAIN_AT[1],
            );
          }
        },
      }),
      [],
      far,
    );
    shapes.set(name, row);
  }
  known.set(key, shapes);
  return shapes;
}
interface Part {
  frame: StructureFrame;
  shapes: Shapes;
  /** Names of its poses, in the order of the corners. */
  names: string[];
  pose: () => Record<string, PiecePose>;
  /** First corner in each mesh. */
  start: Record<Kind, number>;
  /** The door of stairs; none for a strut. */
  door?: string;
  out: number;
  load: number;
}
export interface ShipLanding {
  /** Struts: 0 behind their doors, 1 out; `load` is how much of the ship they carry. */
  setStruts(out: number, load: number): void;
  /** Stairs of one door, or of all: 0 under the deck, 1 down. */
  setStairs(out: number, door?: string): void;
  readonly meshes: readonly Mesh[];
  dispose(): void;
}
/** Nothing for a ship whose plan has no struts. */
export function createShipLanding(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options: { theme?: ShipThemeId; far?: boolean } = {},
): ShipLanding | undefined {
  const theme = options.theme ?? doc.theme,
    far = !!options.far,
    { struts = [], stairs = [] } = structureOfShip(doc, catalog);
  if (!struts.length && !stairs.length) return undefined;
  const [ox, oy] = prefabOrigin(doc),
    paint = shipStructurePaint(theme),
    lights = SHIP_THEMES[theme].slots,
    parts: Part[] = [
      ...struts.map(({ frame, size }) => {
        const part: Part = {
          frame,
          shapes: shapesOf(
            `strut:${size}:${far}`,
            () => strutPieces(size, !far),
            far,
          ),
          names: Object.keys(strutPose(size, 0, 0)),
          pose: () => strutPose(size, part.out, part.load),
          start: { paint: 0, emit_a: 0, emit_b: 0 },
          out: 0,
          load: 0,
        };
        return part;
      }),
      ...stairs.map(({ frame, steep, door }) => {
        const part: Part = {
          frame,
          door,
          shapes: shapesOf(
            `stairs:${steep}:${far}`,
            () => stairsPieces(steep, !far),
            far,
          ),
          names: Object.keys(stairsPose(steep, 0)),
          pose: () => stairsPose(steep, part.out),
          start: { paint: 0, emit_a: 0, emit_b: 0 },
          out: 0,
          load: 0,
        };
        return part;
      }),
    ],
    body = structureMaterial(scene, "ship-landing", "plastic-light");
  body.albedoColor.set(1, 1, 1);
  new ShipFinishes(body);
  if (!shipSkinOptions(scene).off) {
    const skin = new ShipSkin(body);
    skin.dark.splice(0, 3, ...paint.hull.dark.map((v) => v + 0.008));
    skin.second.splice(0, 3, ...paint.hull.accent);
  }
  const made = KINDS.map((kind) => {
    // Allocate the final buffers once. Repeated steps and struts share the
    // source shapes, but each ship animates its own positions and normals.
    let vertices = 0,
      indexCount = 0;
    const pieces: Shape[] = [];
    for (const part of parts) {
      part.start[kind] = vertices;
      for (const name of part.names) {
        const own = part.shapes.get(pieceOf(name))![kind];
        vertices += own.positions.length / 3;
        indexCount += own.indices.length;
        pieces.push(own);
      }
    }
    const positions = new Float32Array(vertices * 3),
      indices =
        vertices < 65_536
          ? new Uint16Array(indexCount)
          : new Uint32Array(indexCount),
      uvs = kind === "paint" ? new Float32Array(vertices * 2) : undefined,
      colours = kind === "paint" ? new Float32Array(vertices * 4) : undefined;
    let first = 0,
      cursor = 0;
    for (const piece of pieces) {
      positions.set(piece.positions, first * 3);
      for (let i = 0; i < piece.indices.length; i++)
        indices[cursor++] = first + piece.indices[i]!;
      if (uvs && colours) {
        uvs.set(piece.uvs, first * 2);
        for (const wear of piece.wears) {
          const [slot, tone] = paint.parts[wear.part] ?? [wear.slot, 1],
            [r, g, b] = paint.hull[slot],
            finish = outsideFinish(slot);
          for (let i = wear.first; i < wear.end; i++) {
            const j = (first + i) * 4,
              shade = piece.shades[i]! * tone;
            colours[j] = r * shade;
            colours[j + 1] = g * shade;
            colours[j + 2] = b * shade;
            colours[j + 3] = finish;
          }
        }
      }
      first += piece.positions.length / 3;
    }
    const mesh = new Mesh(`ship-landing:${doc.id}:${kind}`, scene),
      data = new VertexData();
    data.positions = positions;
    data.normals = new Float32Array(positions.length);
    data.indices = indices;
    let material: PBRMaterial = body;
    if (kind === "paint") {
      data.colors = colours!;
      data.applyToMesh(mesh, true);
      mesh.setVerticesData("shipSkin", uvs!, false, 2);
    } else {
      data.applyToMesh(mesh, true);
      material = structureLamp(scene, kind);
      material.emissiveColor = Color3.FromArray(lights[kind].colour);
    }
    mesh.hasVertexAlpha = false;
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    mesh.material = material;
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.metadata = {
      shipLanding: kind,
      ...(kind !== "paint" && { haloGain: 4 }),
    };
    // The very same gear is drawn under a fade-capable exterior once
    // the pilot steps ashore. Keep that shader while still aboard.
    canAppear(setMeshRole(mesh, "equipment"));
    mesh.setEnabled(false);
    return {
      kind,
      mesh,
      positions: data.positions as Float32Array,
      normals: data.normals as Float32Array,
    };
  });
  /** Moves the corners of one place. */
  function place(part: Part) {
    const poses = part.pose(),
      { x, y, turn } = part.frame,
      [c, s] = [Math.cos(turn), Math.sin(turn)],
      hidden = part.out <= 0;
    for (const { kind, positions, normals } of made) {
      let i = part.start[kind] * 3;
      for (const name of part.names) {
        const { at, x: px, y: py, z: pz } = poses[name]!,
          own = part.shapes.get(pieceOf(name))![kind];
        for (let k = 0; k < own.positions.length; k += 3, i += 3) {
          const a = own.positions[k]!,
            b = own.positions[k + 1]!,
            d = own.positions[k + 2]!,
            e = own.normals[k]!,
            f = own.normals[k + 1]!,
            g = own.normals[k + 2]!,
            u = at[0] / TEXELS + a * px[0] + b * py[0] + d * pz[0],
            v = at[1] / TEXELS + a * px[1] + b * py[1] + d * pz[1],
            up = at[2] / TEXELS + a * px[2] + b * py[2] + d * pz[2],
            nu = e * px[0] + f * py[0] + g * pz[0],
            nv = e * px[1] + f * py[1] + g * pz[1];
          // What is behind its doors is a point.
          positions[i] = hidden ? 0 : oy - (y + u * s + v * c);
          positions[i + 1] = hidden ? 0 : up;
          positions[i + 2] = hidden ? 0 : ox - (x + u * c - v * s);
          normals[i] = -(nu * s + nv * c);
          normals[i + 1] = e * px[2] + f * py[2] + g * pz[2];
          normals[i + 2] = -(nu * c - nv * s);
        }
      }
    }
  }
  /** Everything it can reach, so that it is not lost at the edge of the picture. */
  const low = new Vector3(Infinity, -2.4, Infinity),
    high = new Vector3(-Infinity, 1.2, -Infinity);
  for (const { frame, door } of parts) {
    const far = door ? 3 : 2;
    low.minimizeInPlaceFromFloats(oy - frame.y - far, -2.4, ox - frame.x - far);
    high.maximizeInPlaceFromFloats(oy - frame.y + far, 1.2, ox - frame.x + far);
  }
  function show(changed: readonly Part[]) {
    if (!changed.length) return;
    for (const part of changed) place(part);
    const seen = parts.some(({ out }) => out > 0);
    for (const { mesh, positions, normals } of made) {
      mesh.setEnabled(seen);
      if (!seen) continue;
      mesh.updateVerticesData("position", positions);
      mesh.updateVerticesData("normal", normals);
      // With its place in the world: a ship that stands still is not asked for it again.
      mesh.setBoundingInfo(
        new BoundingInfo(low, high, mesh.computeWorldMatrix(true)),
      );
    }
  }
  return {
    setStruts(out, load) {
      const changed = parts.filter(
        (part) => !part.door && (part.out !== out || part.load !== load),
      );
      for (const part of changed) Object.assign(part, { out, load });
      show(changed);
    },
    setStairs(out, door) {
      const changed = parts.filter(
        (part) =>
          part.door && (!door || part.door === door) && part.out !== out,
      );
      for (const part of changed) part.out = out;
      show(changed);
    },
    meshes: made.map(({ mesh }) => mesh),
    dispose() {
      for (const { mesh, kind } of made) {
        if (kind !== "paint") mesh.material?.dispose();
        mesh.dispose();
      }
      body.dispose();
    },
  };
}
