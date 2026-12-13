import { setMeshRole } from "../mesh-roles";
import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { PlanetStyle } from "@sidereal/content/environment";
import { planetHaloVertex, planetHaloFragment } from "./shaders";

const colors: Record<PlanetStyle, string> = {
  temperate: "#259aff",
  ocean: "#139bff",
  desert: "#ff773c",
  rock: "#7c77df",
  ice: "#37cfff",
  volcanic: "#ff4c15",
  toxic: "#a9ef17",
  gas: "#c848ff",
  crystal: "#df39ff",
  moon: "#8481d4",
};

/** Authored desert mesas project above the reference water-sphere radius. */
export function nativeAirRadius(layout: string) {
  return layout === "desert-geology" ? 1.105 : 1;
}

export function planetAirColor(style: PlanetStyle) {
  return Color3.FromHexString(colors[style]);
}

/** A single depth-tested plane under the terrain. The same light vector is
 * retained across frames so the limb tracks the star without per-body updates. */
export function createPlanetAtmosphere(
  scene: Scene,
  name: string,
  radius: number,
  color: Color3,
  strength: number,
  lightDirection = new Vector3(0.6, 1, -0.45).normalize(),
) {
  const mesh = CreatePlane(
    name + "-atmosphere-glow",
    { size: radius * 2.54 },
    scene,
  );
  setMeshRole(mesh, "planet");
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  const material = new ShaderMaterial(
    name + "-atmosphere-material",
    scene,
    { vertexSource: planetHaloVertex, fragmentSource: planetHaloFragment },
    {
      attributes: ["position"],
      uniforms: [
        "world",
        "viewProjection",
        "primary",
        "strength",
        "lightDirection",
        "radius",
      ],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setVector3("lightDirection", lightDirection);
  material.setFloat("radius", radius);
  material.setColor3("primary", color);
  material.setFloat("strength", strength);
  mesh.material = material;
  return { mesh, material };
}
