/** The huge print on the roofs, read from space: the station's name with its
 * badge, and the numbers of the hangars. */
import type { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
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

/** One mesh for each room, so that the number of a hangar goes with its roof. */
function build(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  elevationM: (deck: number) => number,
  prints: readonly RoofPrint[],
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
  material.emissiveColor = new Color3(0.92, 0.92, 0.92);
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  const meshes = new Map<string, Mesh>();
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
    mesh.material = material;
    mesh.hasVertexAlpha = true;
    mesh.isPickable = false;
    mesh.parent = parent;
    setMeshRole(mesh, "effect");
    meshes.set(print.room, mesh);
  }
  return {
    meshes,
    dispose() {
      for (const mesh of meshes.values()) mesh.dispose();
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
) {
  const prints = stationPrintsBesideCodes(plan);
  let built: ReturnType<typeof build> | undefined,
    disposed = false,
    news = false;
  /** How much is left of the print of a room, where that is not all of it. */
  const left = new Map<string, number>();
  const show = (room: string) => {
    const mesh = built?.meshes.get(room),
      part = left.get(room) ?? 1;
    mesh?.setEnabled(part > 0);
    if (mesh) mesh.visibility = part || 1;
  };
  const fonts = globalThis.document?.fonts;
  if (fonts && prints.length)
    void fonts
      .load("700 100px Rajdhani")
      // Without it the letters come in the typeface that stands in for it.
      .catch(() => undefined)
      .then(() => {
        if (disposed) return;
        built = build(scene, parent, plan, elevationM, prints);
        news = true;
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
