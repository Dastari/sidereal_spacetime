import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CargoContainerSpec } from "@sidereal/sim/cargo-containers";
import {
  hologramColour,
  hologramData,
  hologramMaterial,
  setHologram,
} from "./build-hologram";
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
  const light = hologramMaterial("cargo-hologram", scene);
  const ghost = setMeshRole(new Mesh("cargo-hologram", scene), "effect");
  ghost.material = light;
  ghost.isPickable = false;
  ghost.parent = parent;
  ghost.alphaIndex = 1;
  ghost.setEnabled(false);
  return {
    bind(meshes: Mesh[], fit: Matrix) {
      if (ghost.getTotalVertices()) return;
      // `fit` starts from the authored vertices, wherever the model itself stands.
      hologramData(meshes.map((mesh) => ({ mesh, to: fit }))).data.applyToMesh(
        ghost,
      );
      ghost.setEnabled(true);
    },
    /** The picture stands for a crate that can still be pointed at. */
    answersFor(id: string | undefined) {
      ghost.isPickable = !!id;
      ghost.metadata = { ...ghost.metadata, shipCargoIds: id ? [id] : [] };
    },
    move(center: Matrix, pose: Matrix, valid: boolean) {
      // Green fits and red does not, as in the storage grids.
      const state = valid ? "fits" : "blocked";
      setHologram(light, state);
      ink
        .setColor3("tint", hologramColour(state))
        .setFloat("blocked", valid ? 0 : 1);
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
