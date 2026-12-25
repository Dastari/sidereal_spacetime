import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { setMeshRole } from "./mesh-roles";

const footprint = {
  vertexSource: `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 p;
void main() {
  p = position.xz;
  gl_Position = worldViewProjection * vec4(position, 1.);
}`,
  fragmentSource: `
precision highp float;
varying vec2 p;
uniform vec2 halfSize;
uniform vec3 tint;
uniform float blocked;
void main() {
  vec2 inset = halfSize - abs(p);
  float edge = min(inset.x, inset.y);
  float corner = 1. - smoothstep(.16, .19, max(inset.x, inset.y));
  float line = abs(edge - .02);
  float bracket = 1. - smoothstep(.007, .02 + .032 * corner, line);
  float halo = exp(-24. * line);
  float front = p.y + halfSize.y;
  float arrow = (1. - smoothstep(.01, .032, abs(front - .076 - abs(p.x)*.56)))
                * (1. - smoothstep(.105,.13,abs(p.x)));
  float inside = smoothstep(0., .025, edge);
  float hatch = smoothstep(.42,.48,fract((p.x+p.y)*6.)) * .22 * blocked;
  float seam = min(abs(fract(2.*inset.x+.5)-.5),abs(fract(2.*inset.y+.5)-.5)) * .5;
  float grid = (1. - smoothstep(.002,.018,seam)) * .38;
  float light = bracket * (.58 + corner * .73) + arrow + halo * .46;
  float alpha = clamp(light + inside * (.12 + grid + hatch),0.,1.);
  gl_FragColor = vec4(tint * (.78 + light * .43) + .5*max(0.,light-.85),alpha);
}`,
};

const hologram = {
  vertexSource: `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
uniform mat4 worldView;
uniform mat4 projection;
varying vec3 vNormal;
varying vec3 vEye;
varying vec2 vDetail;
void main() {
  vec4 view = worldView * vec4(position, 1.);
  gl_Position = projection * view;
  vEye = -view.xyz;
  vNormal = mat3(worldView) * normal;
  vDetail = vec2(color.r, position.y);
}`,
  fragmentSource: `
precision highp float;
varying vec3 vNormal;
varying vec3 vEye;
varying vec2 vDetail;
uniform vec3 tint;
void main() {
  vec3 n = normalize(vNormal);
  float rim = 1. - clamp(abs(dot(n,normalize(vEye))),0.,1.);
  float key = max(0.,dot(n,vec3(-.52,.65,.54)));
  float scan = .5 + .5 * cos(97. * vDetail.y);
  float pulse = pow(.5+.5*cos(12. * vDetail.y + .4),6.);
  float light = .06 + .7*vDetail.x + .21*key + .18*scan + rim*.46 + .31*pulse;
  float bevel = smoothstep(.55,.87,rim);
  vec3 shade = tint * light + max(0.,light-1.)*.8 + bevel*.28;
  gl_FragColor = vec4(shade,.54 + rim*.24 + pulse*.12 + bevel*.10);
}`,
};

// Merge only the active GLB's authored primitives, preserving their surface
// normals and contrast. Never change the installed instances' PBR materials.
function ghostData(sources: Mesh[], fit: Matrix) {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const point = Vector3.Zero();
  for (const mesh of sources) {
    const xyz = mesh.getVerticesData("position")!;
    const n = mesh.getVerticesData("normal")!;
    const base = positions.length / 3;
    const mat = mesh.material;
    const shade =
      mat instanceof PBRMaterial
        ? Math.sqrt(
            Math.min(
              1,
              mat.albedoColor.toLuminance() + mat.emissiveColor.toLuminance(),
            ),
          )
        : 0.5;
    for (let j = 0; j < xyz.length; j += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        xyz[j],
        xyz[j + 1],
        xyz[j + 2],
        fit,
        point,
      );
      positions.push(point.x, point.y, point.z);
      // fit is axis-aligned translation and non-uniform scale.
      normals.push(n[j] / fit.m[0], n[j + 1] / fit.m[5], n[j + 2] / fit.m[10]);
      colors.push(shade, shade, shade, 1);
    }
    // The far version lies behind the near one in the same lists.
    const { indexStart, indexCount } = mesh.subMeshes[0]!;
    for (const index of mesh
      .getIndices()!
      .slice(indexStart, indexStart + indexCount))
      indices.push(base + index);
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, indices });
  return data;
}

/** A projection exists immediately, even while the verified prop is loading.
 * One quad and one ghost, reused as the cursor moves or the item rotates. */
export function createCargoPreview(
  parent: TransformNode,
  spec: CargoContainerSpec,
) {
  const scene = parent.getScene();
  const w = spec.footprintCellsX,
    d = spec.footprintCellsY;
  const pad = setMeshRole(
    CreateGround(
      "cargo-footprint",
      { width: w + 0.26, height: d + 0.26 },
      scene,
    ),
    "effect",
  );
  const ink = new ShaderMaterial("cargo-footprint", scene, footprint, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "halfSize", "tint", "blocked"],
    needAlphaBlending: true,
  });
  ink.setVector2("halfSize", { x: w / 2, y: d / 2 });
  ink.disableDepthWrite = true;
  pad.material = ink;
  pad.parent = parent;
  pad.position.y = 0.022;
  pad.isPickable = false;
  const light = new ShaderMaterial("cargo-hologram", scene, hologram, {
    attributes: ["position", "normal", "color"],
    uniforms: ["worldView", "projection", "tint"],
    needAlphaBlending: true,
  });
  light.needDepthPrePass = true;
  light.backFaceCulling = false;
  const ghost = setMeshRole(new Mesh("cargo-hologram", scene), "effect");
  ghost.material = light;
  ghost.isPickable = false;
  ghost.parent = parent;
  ghost.alphaIndex = 1;
  ghost.setEnabled(false);
  return {
    bind(meshes: Mesh[], fit: Matrix) {
      if (ghost.getTotalVertices()) return;
      ghostData(meshes, fit).applyToMesh(ghost);
      ghost.setEnabled(true);
    },
    move(center: Matrix, pose: Matrix, valid: boolean) {
      const tint = valid
        ? new Color3(0.03, 0.92, 1)
        : new Color3(1, 0.15, 0.26);
      light.setColor3("tint", tint);
      ink.setColor3("tint", tint).setFloat("blocked", valid ? 0 : 1);
      // Keep the warning visible if a blocking item occupies the entire pad.
      ink.depthFunction = valid ? 0 : Constants.ALWAYS;
      pad.setPreTransformMatrix(center);
      ghost.setPreTransformMatrix(pose);
    },
    dispose() {
      ghost.dispose();
      light.dispose();
      pad.dispose();
      ink.dispose();
    },
  };
}
