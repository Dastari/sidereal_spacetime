/**
 * Models that the asset library cannot open as they are: files that hold many pieces of a station at one
 * place, a drone with its far version in it, and clothing without its colours.
 */
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { STATION_SLOTS } from "./station/geometry";
import { flightlinePaint } from "./crew/crew-flightline";
import { studyMaterials } from "./crew/crew-study-materials";
import furnishPaints from "./station-furnish/paints.json";
import { readStationKitFile } from "./station-kit/kit-file";
import {
  stationKitTables,
  type StationKitPaint,
  type StationKitRow,
} from "./station-kit/paints";
import { PAINT_SLOTS } from "./station-drones/model";
import { DRONE_PAINT } from "./station-drones/paint";
import { DRONE_ACCENT } from "./station-drones/view";

export interface AtlasPiece {
  set: "station" | "drone" | "worn";
  /** Piece of the station kit, type of drone, or part of the crew catalogue. */
  id: string;
}
type Rgb = [number, number, number];
const linear = (hex: string) =>
  Color3.FromHexString(hex).toLinearSpace().asArray() as Rgb;
/** Paints that furniture has whoever runs the room, such as wood. */
const FURNISH = furnishPaints.fixed as unknown as Partial<
  Record<string, StationKitPaint>
>;
const painted = (scene: Scene, name: string) => {
  const m = new PBRMaterial(name, scene);
  m.metallic = 0.05;
  m.roughness = 0.5;
  m.backFaceCulling = false;
  return m;
};

/** The near version of one piece, in the colours of the first faction. */
function stationPiece(scene: Scene, bytes: Uint8Array, id: string) {
  const file = bytes.slice().buffer,
    pieces = readStationKitFile(file),
    piece = pieces.find((p) => p.id === id);
  const parts = pieces.filter(
    (p) =>
      p.id.startsWith(id + ".") &&
      !p.id.endsWith(".burnt") &&
      p.sockets?.[0]?.name === "pivot",
  );
  if (!piece && !parts.length) throw Error("No station piece " + id);
  const out = new AssetContainer(scene);
  const solid = painted(scene, "station"),
    clear = painted(scene, "station glass");
  clear.alpha = 0.3;
  out.materials.push(solid, clear);
  const colour = (row: string, slot: number): Rgb => {
    const { albedo, emissive } = stationKitTables([
      FURNISH[row] ?? (row as StationKitRow),
    ]);
    return [0, 1, 2].map((k) =>
      Math.min(
        1,
        (albedo[slot * 4 + k] / 255) ** 2.2 +
          (emissive[slot * 4 + k] / 255) ** 2.2,
      ),
    ) as Rgb;
  };
  const layers = [
    ...parts.map(
      (p) =>
        [
          p.id.startsWith(id + ".glass") ? "clear" : "solid",
          p.lods[0]!.solid,
          p.sockets![0]!.at,
        ] as const,
    ),
    ...Object.entries(piece?.lods[0] ?? {}),
    ...Object.entries(piece?.moving ?? {}).map(
      ([name, m]) => [name, m?.parts ?? [], m?.pivot] as const,
    ),
  ];
  for (const [name, parts, pivot = [0, 0, 0]] of layers)
    for (const part of parts ?? []) {
      const data = new VertexData(),
        c = colour(
          part.paint ?? "federation",
          STATION_SLOTS.indexOf(part.slot),
        );
      // From the station's frame, Z up, to that of the scene.
      const up = (v: number[]) =>
        v.map((_, i) =>
          i % 3 === 0 ? v[i] : i % 3 === 1 ? v[i + 1] : -v[i - 1],
        );
      data.positions = up(part.positions);
      data.normals = up(part.normals);
      data.indices = part.indices;
      data.colors = part.shades.flatMap((s) => [...c.map((v) => v * s), 1]);
      const mesh = new Mesh(`${id}.${name}`, scene);
      data.applyToMesh(mesh);
      mesh.position.set(pivot[0], pivot[2], -pivot[1]);
      mesh.material = name === "clear" ? clear : solid;
      out.meshes.push(mesh);
    }
  // The caller puts everything into the scene.
  out.removeAllFromScene();
  return out;
}

export async function loadAtlasPiece(
  scene: Scene,
  bytes: Uint8Array,
  { set, id }: AtlasPiece,
): Promise<AssetContainer> {
  if (set === "station") return stationPiece(scene, bytes, id);
  const model = await LoadAssetContainerAsync(bytes, scene, {
    pluginExtension: ".glb",
  });
  if (set === "worn") {
    const { palette, families } = CREW_STUDY.parts[id];
    for (const mesh of model.meshes)
      if (mesh instanceof Mesh && mesh.getTotalVertices())
        flightlinePaint(mesh)?.(palette);
    studyMaterials(model.materials, palette, families);
    return model;
  }
  // The far version of a part has the name of the near one with a 1 behind it.
  const far = model.meshes.filter((m) => /\.(body|light)1$/.test(m.name));
  for (const mesh of far) {
    model.meshes.splice(model.meshes.indexOf(mesh), 1);
    mesh.dispose();
  }
  const paint = painted(scene, "drone");
  model.materials.push(paint);
  const colours = PAINT_SLOTS.map((slot): Rgb =>
    slot === "accent"
      ? linear(DRONE_ACCENT[id as keyof typeof DRONE_ACCENT])
      : slot === "emit_b"
        ? [0, 0, 0]
        : linear(DRONE_PAINT[slot]),
  );
  for (const mesh of model.meshes) {
    const uv = mesh.getVerticesData("uv");
    if (!uv) continue;
    const rgba: number[] = [];
    for (let i = 0; i < uv.length; i += 2)
      rgba.push(
        ...colours[
          Math.min(
            PAINT_SLOTS.length - 1,
            Math.floor(uv[i] * PAINT_SLOTS.length),
          )
        ],
        1,
      );
    mesh.setVerticesData("color", rgba);
    mesh.material = paint;
  }
  return model;
}
