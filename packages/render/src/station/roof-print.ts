/** The huge print on the roofs, read from space: the station's name with its
 * badge, and the numbers of the hangars. */
import type { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { StationPlan } from "@sidereal/content/station-plan";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { RoofPrint } from "@sidereal/sim/station-wall-signs";
import { setMeshRole } from "../mesh-roles";
import { createSignAtlas } from "../station-signs/atlas";
import { SignQuads } from "../station-signs/quads";
import { roofPrint } from "../station-signs/walls";
import { stationPrintsBesideCodes } from "./roof-fields";

/** Above the top of a deck: clear of the armour plates under it. */
const PRINT_UP_M = 0.5;

/** One mesh for each print, so that the number of a hangar goes with its roof;
 * all of them in one for the far version. */
function build(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  elevationM: (deck: number) => number,
  prints: readonly RoofPrint[],
  worn: boolean,
) {
  const { texture, atlas } = createSignAtlas(scene, {
      letters: prints.map(({ text }) => text).join(""),
      marks: ["badge", "slashes"],
    }),
    material = new StandardMaterial("station-roof-print", scene);
  material.diffuseTexture = texture;
  material.useAlphaFromDiffuseTexture = true;
  // It is read from far off, on the dark side too.
  material.disableLighting = true;
  material.emissiveColor = worn
    ? new Color3(0.56, 0.52, 0.45)
    : new Color3(0.92, 0.92, 0.92);
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  const meshes = new Map<string, Mesh[]>(),
    all = new VertexData();
  Object.assign(all, {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
  });
  const dress = (mesh: Mesh, owner: TransformNode) => {
    mesh.material = material;
    mesh.hasVertexAlpha = true;
    mesh.isPickable = false;
    mesh.parent = owner;
    setMeshRole(mesh, "effect");
  };
  for (const print of prints) {
    const out = new SignQuads(atlas),
      data = new VertexData();
    // It is drawn round its own middle and turned with its wing, never past
    // upright: a number upside down could be another number.
    const wing = plan.wings.find(({ id }) => id === print.wing)!,
      [x, y] = wingToStation(wing, print.at),
      turn = (wing.angleDeg * Math.PI) / 180;
    roofPrint(
      out,
      { ...print, at: [0, 0] },
      elevationM(print.deck) + print.storeys * plan.deckPitchM + PRINT_UP_M,
    );
    const { positions, normals, uvs, colors, indices } = out;
    Object.assign(data, { positions, normals, uvs, colors, indices });
    const mesh = new Mesh(`station-exterior:print:${print.room}`, scene);
    data.applyToMesh(mesh);
    mesh.position.set(x, 0, -y);
    mesh.rotation.y = Math.atan(Math.tan(turn));
    dress(mesh, parent);
    // The roof of a home has its name and its number.
    meshes.set(print.room, [...(meshes.get(print.room) ?? []), mesh]);
    const first = all.positions!.length / 3,
      own = Matrix.RotationY(mesh.rotation.y).setTranslation(mesh.position);
    for (let i = 0; i < positions.length; i += 3) {
      const at = Vector3.TransformCoordinates(
        Vector3.FromArray(positions, i),
        own,
      );
      (all.positions as number[]).push(at.x, at.y, at.z);
    }
    (all.normals as number[]).push(...normals);
    (all.uvs as number[]).push(...uvs);
    (all.colors as number[]).push(...colors);
    (all.indices as number[]).push(...indices.map((i) => first + i));
  }
  let far: Mesh | undefined;
  return {
    meshes,
    far(owner: TransformNode) {
      far = new Mesh("station-exterior:print:far", scene);
      all.applyToMesh(far);
      dress(far, owner);
    },
    dispose() {
      for (const mesh of [...meshes.values()].flat()) mesh.dispose();
      far?.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

/** Letters are drawn once, so the print waits for its typeface. */
export function createStationRoofPrint(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  elevationM: (deck: number) => number,
  /** Nobody paints it again. */
  worn = false,
) {
  const prints = stationPrintsBesideCodes(plan);
  let built: ReturnType<typeof build> | undefined,
    disposed = false,
    news = false,
    far: TransformNode | undefined;
  /** How much is left of the print of a room, where that is not all of it. */
  const left = new Map<string, number>();
  const show = (room: string) => {
    const part = left.get(room) ?? 1;
    for (const mesh of built?.meshes.get(room) ?? []) {
      mesh.setEnabled(part > 0);
      mesh.visibility = part || 1;
    }
  };
  const fonts = globalThis.document?.fonts;
  if (fonts && prints.length)
    void fonts
      .load("700 100px Rajdhani")
      // Without it the letters come in the typeface that stands in for it.
      .catch(() => undefined)
      .then(() => {
        if (disposed) return;
        built = build(scene, parent, plan, elevationM, prints, worn);
        news = true;
        if (far) built.far(far);
        for (const room of left.keys()) show(room);
      })
      .catch((error: unknown) =>
        console.warn("station roof print unavailable", error),
      );
  return {
    /** How much of the print of a room is drawn, 0 to 1. A hangar's number goes with its roof. */
    show(room: string, part: number) {
      left.set(room, part);
      show(room);
    },
    /** Draws all of it once more, as one mesh that goes with the far version. */
    showFar(owner: TransformNode) {
      far = owner;
      built?.far(owner);
    },
    /** True once after the print has come. */
    sync() {
      const now = news;
      news = false;
      return now;
    },
    dispose() {
      disposed = true;
      built?.dispose();
    },
  };
}
