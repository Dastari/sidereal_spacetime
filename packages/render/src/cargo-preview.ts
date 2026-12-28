import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { DockTarget } from "@sidereal/sim/station-cargo";
import {
  cargoContainerSpec,
  type CargoContainerSpec,
} from "@sidereal/sim/cargo-containers";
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
function createFootprint(parent: TransformNode, spec: CargoContainerSpec) {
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
  const ink = new ShaderMaterial(
    "cargo-footprint",
    scene,
    useNativeShaders(scene) ? footprintWGSL : footprint,
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: ["worldViewProjection", "halfSize", "tint", "blocked"],
      needAlphaBlending: true,
    },
  );
  ink.setVector2("halfSize", { x: w / 2, y: d / 2 });
  ink.disableDepthWrite = true;
  pad.material = ink;
  pad.parent = parent;
  pad.position.y = 0.022;
  pad.isPickable = false;
  return {
    move(center: Matrix, valid: boolean) {
      ink
        .setColor3("tint", hologramColour(valid ? "fits" : "blocked"))
        .setFloat("blocked", valid ? 0 : 1);
      ink.depthFunction = valid ? 0 : Constants.ALWAYS;
      pad.setPreTransformMatrix(center);
    },
    dispose() {
      pad.dispose();
      ink.dispose();
    },
  };
}

/** Local order previews share the placement shader. Never add a second cargo
 * model or a pickable surface. A hidden room supplies no matrix. */
export function cargoOutlines(parent: TransformNode) {
  const drawn = new Map<
    string,
    { key: string; pad: ReturnType<typeof createFootprint> }
  >();
  function dispose() {
    for (const { pad } of drawn.values()) pad.dispose();
    drawn.clear();
  }
  return {
    dispose,
    update(
      targets: readonly DockTarget[] | undefined,
      position: (t: DockTarget) => Matrix | undefined,
    ) {
      if (!targets?.length) {
        if (!drawn.size) return false;
        dispose();
        return true;
      }
      const old = new Set(drawn.keys());
      let changed = false;
      for (const t of targets) {
        if (t.reason) continue;
        const centre = position(t);
        if (!centre) continue;
        old.delete(t.id);
        const key = [t.sizeClass, t.x, t.y, t.quarterTurns].join("/");
        const before = drawn.get(t.id);
        if (before?.key === key) continue;
        const pad =
          before?.pad ??
          createFootprint(parent, cargoContainerSpec(t.sizeClass)!);
        pad.move(centre, true);
        drawn.set(t.id, { key, pad });
        changed = true;
      }
      for (const id of old) {
        drawn.get(id)!.pad.dispose();
        drawn.delete(id);
      }
      return changed || old.size > 0;
    },
  };
}

export function createCargoPreview(
  parent: TransformNode,
  spec: CargoContainerSpec,
) {
  const scene = parent.getScene(),
    pad = createFootprint(parent, spec);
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
    move(center: Matrix, pose: Matrix, valid: boolean) {
      // Green fits and red does not, as in the storage grids.
      const state = valid ? "fits" : "blocked";
      setHologram(light, state);
      pad.move(center, valid);
      ghost.setPreTransformMatrix(pose);
    },
    dispose() {
      ghost.dispose();
      light.dispose();
      pad.dispose();
    },
  };
}

const footprintWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
varying p: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.p = vertexInputs.position.xz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}`,
  fragmentSource: /* wgsl */ `
varying p: vec2f;
uniform halfSize: vec2f;
uniform tint: vec3f;
uniform blocked: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let inset = uniforms.halfSize - abs(fragmentInputs.p);
  let edge = min(inset.x, inset.y);
  let corner = 1. - smoothstep(.16, .19, max(inset.x, inset.y));
  let line = abs(edge - .02);
  let bracket = 1. - smoothstep(.007, .02 + .032 * corner, line);
  let halo = exp(-24. * line);
  let front = fragmentInputs.p.y + uniforms.halfSize.y;
  let arrow = (1. - smoothstep(.01, .032, abs(front - .076 - abs(fragmentInputs.p.x) * .56))) * (1. - smoothstep(.105, .13, abs(fragmentInputs.p.x)));
  let inside = smoothstep(0., .025, edge);
  let hatch = smoothstep(.42, .48, fract((fragmentInputs.p.x + fragmentInputs.p.y) * 6.)) * .22 * uniforms.blocked;
  let seam = min(abs(fract(2. * inset.x + .5) - .5), abs(fract(2. * inset.y + .5) - .5)) * .5;
  let grid = (1. - smoothstep(.002, .018, seam)) * .38;
  let light = bracket * (.58 + corner * .73) + arrow + halo * .46;
  let alpha = clamp(light + inside * (.12 + grid + hatch), 0., 1.);
  fragmentOutputs.color = vec4f(uniforms.tint * (.78 + light * .43) + .5 * max(0., light - .85), alpha);
}`,
};
