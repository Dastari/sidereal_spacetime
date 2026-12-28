import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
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
  desert: "#ff672b",
  rock: "#3b43ff",
  ice: "#197aff",
  volcanic: "#ff4c15",
  toxic: "#8eff36",
  gas: "#c848ff",
  crystal: "#df39ff",
  moon: "#8481d4",
};

/** Limb of the continuous crust, excluding isolated spires and weather.
 * The rocky moon shares a crater layout with the planet, but its air must
 * retain the thin moon profile. Style is explicit in both native viewers. */
const nativeAir: Record<
  PlanetStyle,
  [radius: number, gain: number, haze: number, spread?: number]
> = {
  temperate: [1.014, 1.15, 0.08],
  ocean: [1.003, 1.14, 0.04],
  desert: [1.018, 1.24, 0.68, 0.61],
  rock: [1.071, 7.8, 0.32, 0.64],
  ice: [1.082, 1.51, 0.27, 0.85],
  volcanic: [1.046, 1.32, 0.75],
  toxic: [1.058, 1.09, 1, 1.27],
  gas: [1, 1, 0],
  crystal: [1.04, 1.25, 0.43],
  moon: [1, 1, 0],
};

/** The thin air of a moon has the colour of what rises from its ground (#240). */
const moonAir: readonly [name: RegExp, colour: string, radius?: number][] = [
  [/^crystal-moon-1/, "#c03cff"],
  // Its plates leave gaps down to here, where the air must not shine through.
  [/^crystal-moon-2/, "#c03cff", 0.8],
  [/^ice-moon/, "#3f9dff"],
  [/^desert-moon/, "#ff8a4a"],
  [/^toxic-moon/, "#9dff3c"],
  [/^volcanic-moon/, "#ff5a24"],
  [/^(ocean|temperate)-moon/, "#3fa8ff"],
];

export function createNativePlanetAtmosphere(
  scene: Scene,
  name: string,
  { id, style }: { readonly id: string; readonly style: PlanetStyle },
  strength: number,
  lightDirection?: Vector3,
) {
  const [air, gain, haze, spread] = nativeAir[style];
  const [, colour, radius = air] =
    (style === "moon" && moonAir.find(([moon]) => moon.test(id))) || [];
  return createPlanetAtmosphere(
    scene,
    name,
    radius,
    colour ? Color3.FromHexString(colour) : planetAirColor(style),
    Math.min(1, strength * (colour ? 3.2 : gain)),
    lightDirection,
    haze,
    spread,
    style === "moon" && /^crystal-/.test(id),
  );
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
  haze = 0,
  spread = 0,
  /** Light between loose plates, not air round a whole ground. */
  within = false,
) {
  const mesh = CreatePlane(
    name + "-atmosphere-glow",
    { size: radius * (2.54 + 0.29 * spread) },
    scene,
  );
  setMeshRole(mesh, "planet");
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  const material = new ShaderMaterial(
    name + "-atmosphere-material",
    scene,
    useNativeShaders(scene)
      ? {
          vertexSource: wgsl.planetHaloVertex,
          fragmentSource: wgsl.planetHaloFragment,
        }
      : { vertexSource: planetHaloVertex, fragmentSource: planetHaloFragment },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        "world",
        "viewProjection",
        "primary",
        "strength",
        "open",
        "haze",
        "spread",
        "within",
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
  material.setFloat("open", 0);
  material.setFloat("haze", haze);
  material.setFloat("spread", spread);
  material.setFloat("within", within ? 1 : 0);
  mesh.material = material;
  return {
    mesh,
    material,
    /** How much of the planet is there, 0 to 1. */
    shine(share: number) {
      material.setFloat("strength", strength * share);
      material.setFloat("open", share < 1 ? 1 : 0);
    },
  };
}
