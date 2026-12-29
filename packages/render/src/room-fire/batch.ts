import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { useNativeShaders } from "../native-shaders";
import { createInstanced } from "../weapon-feel/batch";
import {
  fragmentGlsl,
  fragmentWgsl,
  vertexGlsl,
  vertexWgsl,
  type FireShape,
} from "./shaders";

export type Rgb = readonly [r: number, g: number, b: number];

/** The one draw of all fires. What is written first lies at the back. */
export function createFireBatch(
  scene: Scene,
  parent: TransformNode,
  capacity: number,
) {
  const native = useNativeShaders(scene);
  const material = new ShaderMaterial(
    "room-fire",
    scene,
    {
      vertexSource: native ? vertexWgsl : vertexGlsl,
      fragmentSource: native ? fragmentWgsl : fragmentGlsl,
    },
    {
      shaderLanguage: native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
      attributes: ["position", "fxPlace", "fxAxis", "fxTint", "fxSize"],
      uniforms: ["world", "view", "projection", "time", "clear"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.setFloat("time", 0);
  const clear = new Vector4(0, 0, 0, 0);
  material.setVector4("clear", clear);
  const quads = createInstanced(
    scene,
    parent,
    "room-fire",
    material,
    {
      positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      indices: [0, 1, 2, 0, 2, 3],
    },
    ["fxPlace", "fxAxis", "fxTint", "fxSize"],
    capacity,
  );
  return {
    mesh: quads.mesh,
    put(
      shape: FireShape,
      x: number,
      y: number,
      z: number,
      ax: number,
      ay: number,
      az: number,
      roll: number,
      tint: Rgb,
      power: number,
      width: number,
      height: number,
      age: number,
      seed: number,
    ) {
      if (!(power > 0.004) || !(width > 0)) return;
      const at = quads.next();
      if (at < 0) return;
      quads.data.set(
        [
          x,
          y,
          z,
          shape,
          ax,
          ay,
          az,
          roll,
          ...tint,
          power,
          width,
          height,
          age,
          seed,
        ],
        at,
      );
    },
    /** `me`: smoke leaves this place of the picture free, `free` metres round it. */
    flush(time: number, me?: { x: number; y: number; z: number }, free = 1) {
      const drawn = quads.count;
      material.setFloat("time", time);
      if (me) clear.set(me.x, me.y, me.z, free);
      else clear.w = 0;
      material.setVector4("clear", clear);
      quads.flush();
      return drawn;
    },
    dispose: () => quads.dispose(),
  };
}
export type FireBatch = ReturnType<typeof createFireBatch>;
