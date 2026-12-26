import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";

/** All light of the lanes in one draw: no real lights, textures or glow passes. */
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;
attribute float profile;
uniform mat4 worldViewProjection;
varying vec2 coord;
varying vec4 tint;
varying float shape;
varying vec3 place;
void main(){
  place=position;
  coord=uv;
  tint=color;
  shape=profile;
  gl_Position=worldViewProjection*vec4(position,1.0);
}`;
/** So many engines may stand in the fields of all bays at once. */
const HOLES = 12;
const fragmentSource = `
precision highp float;
varying vec2 coord;
varying vec4 tint;
varying float shape;
varying vec3 place;
uniform vec4 holes[${HOLES}];
uniform vec2 holeSizes[${HOLES}];
void main(){
  float r=length(coord);
  float core=0.0;
  float light=0.0;
  if(shape<0.5){
    // Lamp: a filled lens with a soft halo.
    core=1.0-smoothstep(0.24,0.32,r);
    light=core+0.55*exp(-9.0*r*r)*(1.0-smoothstep(0.7,1.0,r));
    core*=0.45*(1.0-smoothstep(0.0,0.26,r));
  } else if(shape<1.5){
    // Double chevron pointing along +y.
    float y=coord.y+abs(coord.x)*0.75;
    float d=min(abs(y-0.62),abs(y-0.1));
    light=(1.0-smoothstep(0.08,0.14,d))*(1.0-smoothstep(0.62,0.68,abs(coord.x)));
  } else if(shape<2.5){
    // Dashed ring.
    float turn=fract(atan(coord.y,coord.x)*2.5464791);
    light=(1.0-smoothstep(0.02,0.035,abs(r-0.93)))*smoothstep(0.0,0.06,turn)*(1.0-smoothstep(0.62,0.68,turn));
  } else if(shape<3.5){
    // Bar, bright in the middle of its width.
    float u=abs(coord.x);
    core=0.35*(1.0-smoothstep(0.1,0.25,u));
    light=(1.0-smoothstep(0.25,0.4,u))+0.35*exp(-5.0*u*u)*(1.0-smoothstep(0.7,1.0,u));
  } else if(shape>4.5){
    // What the head of a lane gate says: an arrow, two bars, a cross or four dots; or its halo.
    vec2 a=abs(coord);
    float d;
    if(shape<5.5) d=max(max(coord.y+a.x*1.05-0.86,-coord.y-0.06-a.x*0.12),-1.0);
    else if(shape<6.5) d=max(abs(a.x-0.4)-0.18,a.y-0.72);
    else if(shape<7.5) d=max(abs(a.x-a.y)*0.7071-0.17,max(a.x,a.y)-0.72);
    else if(shape<8.5) d=length(a-0.42)-0.17;
    else d=9.0;
    if(shape<5.5) d=min(d,max(a.x-0.2,abs(coord.y+0.42)-0.44));
    light=1.0-smoothstep(-0.02,0.03,d);
    core=0.4*(1.0-smoothstep(-0.16,-0.04,d));
    if(shape>8.5) light=0.55*exp(-7.0*r*r)*(1.0-smoothstep(0.7,1.0,r));
  } else {
    // Force curtain: thin cells, brighter at the edges.
    vec2 cells=coord*vec2(1.0,1.0);
    vec2 grid=vec2(1.73205,1.0);
    vec2 a=mod(cells,grid)-grid*0.5;
    vec2 b=mod(cells+grid*0.5,grid)-grid*0.5;
    vec2 h=abs(dot(a,a)<dot(b,b)?a:b);
    light=0.16+0.5*smoothstep(0.42,0.49,max(h.y,dot(h,vec2(0.866025,0.5))));
    // It opens round an engine that stands in the mouth, with a bright rim.
    for(int i=0;i<${HOLES};i++){
      if(holeSizes[i].x<=0.0) continue;
      float r=holes[i].w;
      vec2 q=vec2(length(place.xz-holes[i].xz),abs(place.y-holes[i].y))-holeSizes[i]+r;
      float gap=length(max(q,0.0))+min(max(q.x,q.y),0.0)-r;
      float rim=1.0-smoothstep(0.02,0.16,abs(gap-0.08));
      light=light*smoothstep(0.0,0.1,gap)+1.1*rim+0.35*exp(-3.0*max(gap,0.0))*step(0.0,gap);
    }
  }
  gl_FragColor=vec4((tint.rgb*light+vec3(core))*tint.a,0.0);
}`;
export const enum GlowShape {
  Lamp,
  Chevron,
  Ring,
  Bar,
  Curtain,
  Arrow,
  Pause,
  Cross,
  Dots,
  Halo,
}
const STRIDE = 10;
export type Point3 = readonly [x: number, y: number, up: number];
export interface GlowQuad {
  shape: GlowShape;
  /** Centre in the station frame (m), then the half axes for uv x and uv y. */
  at: Point3;
  right: Point3;
  up: Point3;
  /** uv at the edges, 1 unless the pattern repeats in metres. */
  span?: readonly [number, number];
}

/** An opening in a curtain: its middle, then half its width and height (m). */
export interface GlowHole {
  at: Point3;
  half: readonly [number, number];
}

export function createGlowMesh(
  scene: Scene,
  parent: TransformNode,
  quads: readonly GlowQuad[],
) {
  const mesh = setMeshRole(new Mesh("station-lane-lights", scene), "effect");
  const material = new ShaderMaterial(
    "station-lane-lights",
    scene,
    { vertexSource, fragmentSource },
    {
      attributes: ["position", "uv", "color", "profile"],
      uniforms: ["worldViewProjection", "holes", "holeSizes"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.parent = parent;
  const vertices = new Float32Array(quads.length * 4 * STRIDE);
  const indices = new Uint32Array(quads.length * 6);
  let min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  quads.forEach(({ shape, at, right, up, span = [1, 1] }, q) => {
    for (let i = 0; i < 4; i++) {
      const u = i === 0 || i === 3 ? -1 : 1,
        v = i < 2 ? -1 : 1;
      const p = [0, 1, 2].map((k) => at[k]! + right[k]! * u + up[k]! * v);
      const point = [p[0]!, p[2]!, -p[1]!];
      vertices.set(
        [...point, u * span[0], v * span[1], 0, 0, 0, 0, shape],
        (q * 4 + i) * STRIDE,
      );
      min = min.map((m, k) => Math.min(m, point[k]!));
      max = max.map((m, k) => Math.max(m, point[k]!));
    }
    const a = q * 4;
    indices.set([a, a + 1, a + 2, a, a + 2, a + 3], q * 6);
  });
  const buffer = new Buffer(scene.getEngine(), vertices, true, STRIDE);
  mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 2));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("color", 5, 4));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("profile", 9, 1));
  mesh.onDisposeObservable.addOnce(() => buffer.dispose());
  mesh.setIndices(indices);
  let changed = true;
  const open = (holes: readonly GlowHole[]) => {
    const at = new Array<number>(HOLES * 4).fill(0),
      sizes = new Array<number>(HOLES * 2).fill(0);
    holes.slice(0, HOLES).forEach(({ at: [x, y, up], half: [w, h] }, i) => {
      at.splice(i * 4, 4, x, up, -y, Math.min(w, h) * 0.45);
      sizes.splice(i * 2, 2, w, h);
    });
    material.setArray4("holes", at);
    material.setArray2("holeSizes", sizes);
  };
  open([]);
  return {
    mesh,
    /** Where the curtains are open. */
    open,
    /** Colour as linear parts, 0 to 1; `level` is its brightness. */
    set(quad: number, color: readonly number[], level: number) {
      const at = quad * 4 * STRIDE + 5;
      if (
        Math.abs(vertices[at + 3]! - level) < 0.004 &&
        Math.abs(vertices[at]! - color[0]!) < 0.004 &&
        Math.abs(vertices[at + 1]! - color[1]!) < 0.004 &&
        Math.abs(vertices[at + 2]! - color[2]!) < 0.004
      )
        return;
      changed = true;
      for (let i = 0; i < 4; i++) {
        const o = at + i * STRIDE;
        vertices[o] = color[0]!;
        vertices[o + 1] = color[1]!;
        vertices[o + 2] = color[2]!;
        vertices[o + 3] = level;
      }
    },
    /** Show another shape in the same place; `flip` turns it round. */
    reshape(quad: number, shape: GlowShape, flip = false) {
      const at = quad * 4 * STRIDE;
      if (vertices[at + 9] === shape && vertices[at + 4]! > 0 === flip) return;
      changed = true;
      for (let i = 0; i < 4; i++) {
        vertices[at + i * STRIDE + 4] = i < 2 === flip ? 1 : -1;
        vertices[at + i * STRIDE + 9] = shape;
      }
    },
    shape: (quad: number) => vertices[quad * 4 * STRIDE + 9]! as GlowShape,
    level: (quad: number) => vertices[quad * 4 * STRIDE + 8]!,
    /** Send what changed to the GPU. */
    flush() {
      if (changed) buffer.update(vertices);
      changed = false;
    },
    dispose() {
      material.dispose();
      mesh.dispose();
    },
  };
}
