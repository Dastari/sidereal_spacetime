/**
 * Slatted shutters over the windows of a ship that runs dark. They close from bow to stern.
 * Built the first time a ship goes dark: a skin 2 cm in front of each pane that is shown.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { ShipTheme } from "@sidereal/content/ship-themes";

const GAP_M = 0.022;
/** Height of one slat. */
const SLAT_M = 0.24;
const ROWS = 32;

/** One slat from its lower to its upper edge: shadow gap, plate, lit edge, plate. */
function slats(root: TransformNode, slots: ShipTheme["slots"]) {
  const data = new Uint8Array(ROWS * 4);
  for (let row = 0; row < ROWS; row++) {
    const slot =
      row < 5
        ? slots.dark
        : row < 24
          ? slots.primary
          : row < 27
            ? slots.trim
            : slots.secondary;
    const c = Color3.FromArray(slot.colour).toGammaSpace();
    data.set([c.r * 255, c.g * 255, c.b * 255, 255], row * 4);
  }
  const texture = RawTexture.CreateRGBATexture(
    data,
    1,
    ROWS,
    root.getScene(),
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.name = "ship-shutters";
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  return texture;
}

export interface ShipShutters {
  /** 0: open, 1: closed. Call every frame while it changes. */
  update(closed: number): void;
  dispose(): void;
}

export function createShipShutters(
  root: TransformNode,
  slots: ShipTheme["slots"],
  onMeshes: (meshes: Mesh[]) => void = () => {},
): ShipShutters {
  const scene = root.getScene();
  let meshes: Mesh[] | undefined;
  let material: PBRMaterial | undefined;
  let last = 0;
  // Ship forward is -Z in the frame of the view.
  let bow = Infinity,
    stern = -Infinity;
  const plane = new Plane(0, 0, 1, 0);
  const normal = new Vector3(),
    point = new Vector3();

  function build() {
    const toShip = Matrix.Invert(root.computeWorldMatrix(true));
    material = new PBRMaterial("ship-shutters", scene);
    material.albedoTexture = slats(root, slots);
    material.metallic = 0.15;
    material.roughness = 0.5;
    material.backFaceCulling = false;
    material.clipPlane = plane;
    const at = new Vector3(),
      out = new Vector3(),
      down = new Vector3();
    const made: Mesh[] = [];
    for (const pane of root.getChildMeshes()) {
      if (
        !(pane instanceof Mesh) ||
        !/^glass/.test(pane.material?.name ?? "") ||
        !pane.isEnabled()
      )
        continue;
      const positions = pane.getVerticesData(VertexBuffer.PositionKind),
        normals = pane.getVerticesData(VertexBuffer.NormalKind);
      if (!positions || !normals) continue;
      const frame = pane.computeWorldMatrix(true).multiply(toShip);
      const uvs: number[] = [];
      const moved = Float32Array.from(positions, (v, i) => {
        return v + normals[i]! * GAP_M;
      });
      for (let i = 0; i < positions.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          positions[i]!,
          positions[i + 1]!,
          positions[i + 2]!,
          frame,
          at,
        );
        Vector3.TransformNormalFromFloatsToRef(
          normals[i]!,
          normals[i + 1]!,
          normals[i + 2]!,
          frame,
          out,
        );
        out.normalize();
        // Slats lie level on a wall, and across the ship on a flat roof pane.
        down.copyFrom(Vector3.UpReadOnly).subtractInPlace(out.scale(out.y));
        if (down.length() < 0.1) down.set(0, 0, 1);
        down.normalize();
        uvs.push(0.5, Vector3.Dot(at, down) / SLAT_M);
        bow = Math.min(bow, at.z);
        stern = Math.max(stern, at.z);
      }
      // A child of its pane: it hides with it when the view changes.
      const mesh = pane.clone(`ship-shutter:${pane.name}`, pane, true)!;
      mesh.position.setAll(0);
      mesh.rotationQuaternion = null;
      mesh.rotation.setAll(0);
      mesh.scaling.setAll(1);
      mesh.makeGeometryUnique();
      mesh.setVerticesData(VertexBuffer.PositionKind, moved);
      mesh.setVerticesData(VertexBuffer.UVKind, uvs);
      mesh.material = material;
      mesh.metadata = { role: "equipment" };
      mesh.isPickable = false;
      made.push(mesh);
    }
    onMeshes(made);
    return made;
  }

  return {
    update(closed) {
      if (closed === last) return;
      last = closed;
      if (!closed) {
        if (meshes) for (const mesh of meshes) mesh.setEnabled(false);
        return;
      }
      meshes ??= build();
      for (const mesh of meshes) mesh.setEnabled(true);
      if (!meshes.length) return;
      // What lies behind this line, seen from the bow, is still open.
      const line =
        closed >= 1 ? stern + 1000 : bow - 0.05 + (stern - bow + 0.1) * closed;
      const world = root.getWorldMatrix();
      Vector3.TransformNormalFromFloatsToRef(0, 0, 1, world, normal);
      normal.normalize();
      Vector3.TransformCoordinatesFromFloatsToRef(0, 0, line, world, point);
      plane.normal.copyFrom(normal);
      plane.d = -Vector3.Dot(normal, point);
    },
    dispose() {
      for (const mesh of meshes ?? []) mesh.dispose();
      material?.dispose(false, true);
      meshes = [];
    },
  };
}
