import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector2 } from "@babylonjs/core/Maths/math.vector";
import { starRadiation } from "@sidereal/content/stars";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import type { SpaceBodyState } from "./index";
import { noise } from "./shaders";

/** So much of the ring is drawn to both sides of the ship, and so near it must be, metres. */
const HALF_M = 1500,
  SEEN_M = 1600,
  /** The glow lies inside the line. */
  GLOW_M = 220,
  /** Under the ships. */
  BELOW_M = -14,
  STEPS = 48;
const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 viewProjection;
uniform vec2 middle;
uniform float bearing;
uniform float reach;
varying vec2 vAt;
void main(){
 // Along the ring in metres, counted from the ship, and across it from the edge outwards.
 vec2 at=vec2(position.x*${HALF_M}.,position.y);
 float a=bearing+at.x/reach,r=reach+at.y;
 vAt=at;
 gl_Position=viewProjection*vec4(middle.x+cos(a)*r,${BELOW_M}.,middle.y+sin(a)*r,1.);
}`;
const fragmentSource = /* glsl */ `
precision highp float;
varying vec2 vAt;
uniform float time;
uniform float strength;
uniform float turned;
${noise}
void main(){
 float pixel=max(fwidth(vAt.y),.001);
 float wide=max(.6,pixel*1.1);
 float line=1.-smoothstep(wide*.55,wide,abs(vAt.y));
 float along=vAt.x+turned;
 float dash=smoothstep(.1,.14,abs(fract(along/36.+time*.05)-.5));
 float in_=clamp(-vAt.y/${GLOW_M}.,0.,1.);
 // Thin rays that come from the star and end at the line.
 float rays=noise3(vec3(along*.09,vAt.y*.006+time*.22,time*.05))*.65+noise3(vec3(along*.31,vAt.y*.012+time*.4,7.))*.35;
 float glow=vAt.y<0.?pow(1.-in_,2.6)*(.1+.42*smoothstep(.35,.75,rays)):0.;
 float ends=1.-smoothstep(${HALF_M}.*.35,${HALF_M}.*.95,abs(vAt.x));
 vec3 c=vec3(1.,.2,.05)*glow*.62+vec3(1.,.42,.16)*line*(.25+.75*dash);
 gl_FragColor=vec4(c*ends*strength,1.);
}`;

/** The edge of the radiation of the nearest star, drawn in space where the ship comes near to it. */
export function createRadiationRing(scene: Scene) {
  const positions: number[] = [],
    indices: number[] = [],
    middle = new Vector2();
  for (let i = 0; i <= STEPS; i++) {
    const x = (i / STEPS) * 2 - 1;
    positions.push(x, -GLOW_M, 0, x, 6, 0);
    const n = i * 2;
    if (i < STEPS) indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
  }
  const mesh = new Mesh("star-radiation", scene),
    data = new VertexData();
  Object.assign(data, { positions, indices });
  data.applyToMesh(mesh);
  const material = new ShaderMaterial(
    "star-radiation",
    scene,
    { vertexSource, fragmentSource },
    {
      attributes: ["position"],
      uniforms: [
        ...["viewProjection", "middle", "bearing", "reach"],
        ...["time", "strength", "turned"],
      ],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.metadata = { role: "effect" };
  mesh.setEnabled(false);
  material
    .setVector2("middle", middle)
    .setFloat("bearing", 0)
    .setFloat("reach", 1)
    .setFloat("time", 0)
    .setFloat("strength", 0)
    .setFloat("turned", 0);
  void material
    .forceCompilationAsync(mesh)
    .then(() => enqueueWebGPUPipelinePrewarm(scene, mesh, "scene"))
    .catch(() => undefined);
  return {
    mesh,
    update(
      star: SpaceBodyState | undefined,
      ship: { x: number; y: number },
      time: number,
    ) {
      const radiation = star && starRadiation(star.appearance, star.star),
        reach = radiation?.reachM,
        x = star ? star.x - ship.x : 0,
        z = star ? ship.y - star.y : 0,
        over = Math.abs(Math.hypot(x, z) - (reach ?? 0)),
        strength = reach ? Math.min(1, Math.max(0, (SEEN_M - over) / 500)) : 0;
      mesh.setEnabled(strength > 0);
      if (!strength) return;
      const bearing = Math.atan2(-z, -x);
      material
        .setVector2("middle", middle.set(x, z))
        .setFloat("bearing", bearing)
        .setFloat("reach", reach!)
        .setFloat("time", time)
        .setFloat("strength", strength * (radiation?.intensity ?? 1))
        // The pattern belongs to the ring and does not travel with the ship.
        .setFloat("turned", bearing * reach!);
    },
    dispose() {
      mesh.dispose(false, true);
    },
  };
}
