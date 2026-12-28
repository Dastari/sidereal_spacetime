/**
 * The rings of a ring accelerator (#248): four heavy half rings round the way, open on top so that the
 * camera always sees the ship, with field coils that turn inside them and light that runs from ring to
 * ring into the last one, or back into the first one for a ship that comes out. All four rings are one set of meshes, drawn four times.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { GateLook } from "@sidereal/content/jump-gates";
import { setMeshRole } from "../mesh-roles";
import type { Point3, StationSink, StationSlot } from "../station/geometry";
import type { StationKit } from "../station-kit/kit-file";
import { add, cross, dot, framed, QUAD, type Frame } from "./frame";

/** Metres from the middle of the way, and how wide one ring is along it. */
const INNER = 32,
  OUTER = 38.4,
  SEGMENTS = 24,
  /** The opening on top, degrees. */
  OPEN = 66,
  COIL = 30.9,
  LIGHT = 30.4,
  RAD = Math.PI / 180,
  /** The lighter pieces: nobody comes nearer than their own ship. */
  LOD = 1;

/** On the ring at `turn` degrees (0 right, 90 on top): along the ring, inwards, towards who comes in. */
const onRing = (y: number, turn: number, r: number): Frame => {
  const c = Math.cos(turn * RAD),
    s = Math.sin(turn * RAD);
  return {
    o: [c * r, y, s * r],
    x: [-s, 0, c],
    y: [-c, 0, -s],
    z: [0, -1, 0],
  };
};
const LAYERS = ["solid", "glow", "signal"] as const,
  WALLS = ["hull.raised.4", "hull.pipes.4", "hull.strip.4", "hull.radiator.4"],
  DECKS = [
    "roof.armour.dark.8x4",
    "roof.armour.8x4",
    "roof.cooler.8x4",
    "roof.armour.8x4",
  ],
  BLOCK_WALLS = [
    "hull.radiator.4",
    "hull.strip.4",
    "hull.raised.4",
    "hull.vent.2",
  ];

/** One ring round (0, 0, 0), with its generators. */
export function* ringBody(kit: StationKit, sink: StationSink) {
  const step = 360 / SEGMENTS,
    lo = OUTER * Math.tan((step / 2) * RAD),
    li = INNER * Math.tan((step / 2) * RAD),
    depth = OUTER - INNER;
  for (let i = 0; i < SEGMENTS; i++) {
    yield;
    const turn = i * step - 90;
    if (Math.abs(90 - ((turn + 360) % 360)) < OPEN / 2 + step / 2 - 0.01)
      continue;
    const near = framed(sink, onRing(-2.1, turn, OUTER)),
      back = onRing(2.9, turn, OUTER),
      far = framed(sink, {
        ...back,
        x: [-back.x[0], 0, -back.x[2]],
        z: [0, 1, 0],
      });
    // The core is narrower inside than outside.
    const corners: Point3[] = [
      [-lo, 0, 0],
      [lo, 0, 0],
      [li, depth, 0],
      [-li, depth, 0],
      [-lo, 0, -5],
      [lo, 0, -5],
      [li, depth, -5],
      [-li, depth, -5],
    ];
    for (const [face, normal] of [
      [
        [0, 1, 2, 3],
        [0, 0, 1],
      ],
      [
        [3, 2, 6, 7],
        [0, 1, 0],
      ],
      [
        [4, 7, 6, 5],
        [0, 0, -1],
      ],
      [
        [0, 4, 5, 1],
        [0, -1, 0],
      ],
    ] as [number[], Point3][]) {
      const [a, b, c, d] = face.map((k) => corners[k]!) as [
          Point3,
          Point3,
          Point3,
          Point3,
        ],
        right = dot(cross(add(b, a, -1), add(c, a, -1)), normal) > 0;
      near.mesh({
        slot: "secondary",
        positions: [...a, ...b, ...c, ...d],
        normals: [...normal, ...normal, ...normal, ...normal],
        indices: right ? QUAD : [0, 2, 1, 0, 3, 2],
        shades: [1, 1, 1, 1],
      });
    }
    // Outside: wall pieces on their side.
    for (const [k, x] of [-4, 0].entries())
      for (const layer of LAYERS)
        kit.stamp(
          near.at(x, 0, -4.5),
          WALLS[(i * 2 + k) % WALLS.length]!,
          0,
          0,
          0,
          0,
          { lod: LOD, layer },
        );
    // Both faces wear armour.
    for (const face of [near, far]) {
      kit.stamp(face, DECKS[i % DECKS.length]!, -4, 1.1, 0, 0, { lod: LOD });
      face.box("accent", [-li, depth - 1.2, 0], [li, depth - 0.25, 0.35]);
      if (i % 6 === 3) face.box("accent", [-3.4, 1.7, 0.3], [3.4, 4.5, 0.62]);
    }
    near.box("primary", [-lo, -0.5, -0.15], [lo, 0.8, 0.5], { shade: 1.25 });
    near.box("primary", [-lo, -0.5, -5.5], [lo, 0.8, -4.85]);
    // Strong ribs between the segments.
    const rib = framed(sink, onRing(-2.1, turn + step / 2, OUTER));
    rib.box("trim", [-0.7, -1.15, -5.7], [0.7, depth + 0.25, 0.85]);
    rib.box("primary", [-0.45, -1.35, -4.6], [0.45, 1.6, 1.1]);
  }
  // The ends of the arms: jaws with a lamp.
  for (const side of [-1, 1]) {
    const end = framed(sink, onRing(-2.1, 90 + (side * OPEN) / 2, OUTER)),
      jaw = (slot: StationSlot, a: Point3, b: Point3) =>
        side < 0
          ? end.box(slot, a, b)
          : end.box(slot, [-b[0], a[1], a[2]], [-a[0], b[1], b[2]]);
    jaw("primary", [-2.6, -1.5, -6.4], [1.2, 7.2, 1.4]);
    jaw("secondary", [1.2, -0.6, -5.4], [2.6, 6.2, 0.4]);
    jaw("accent", [-1.4, -1.7, -6.6], [-0.2, 7.4, 1.6]);
    jaw("trim", [2.6, 1, -4], [4.6, 5, -1]);
    jaw("emit_a", [4.6, 1.8, -3.3], [5.2, 4.2, -1.7]);
  }
  // Generators hang on the ring, their roofs outwards.
  for (const turn of [-90, -38, -142, 34, 146]) {
    yield;
    const { o, x } = onRing(0.4, turn, OUTER + 0.9);
    generator(
      kit,
      framed(sink, { o, x, y: [0, -1, 0], z: cross(x, [0, -1, 0]) }),
      turn === -90,
    );
  }
}
function generator(kit: StationKit, sink: StationSink, large: boolean) {
  const x = large ? 10 : 6,
    y = 6;
  sink.box("dark", [-x, -y, -0.4], [x, y, 4.6]);
  sink.box("primary", [-x - 0.35, -y - 0.35, 4.45], [x + 0.35, y + 0.35, 4.85]);
  sink.box("secondary", [-x - 0.4, -y - 0.4, -0.9], [x + 0.4, y + 0.4, -0.4]);
  let k = 0;
  for (const [ox, oy, turn, length] of [
    [-x, -y, 0, 2 * x],
    [x, -y, Math.PI / 2, 2 * y],
    [x, y, Math.PI, 2 * x],
    [-x, y, -Math.PI / 2, 2 * y],
  ] as const) {
    const side = sink.at(ox, oy, 0, turn);
    for (let at = 0; at < length; at += 4) {
      const id = BLOCK_WALLS[k++ % BLOCK_WALLS.length]!;
      for (const layer of LAYERS)
        kit.stamp(side, id, at, 0, 0, 0, { lod: LOD, layer });
    }
    sink.box("trim", [ox - 0.55, oy - 0.55, -0.7], [ox + 0.55, oy + 0.55, 5]);
  }
  const top = sink.at(0, 0, 4.85);
  if (large) {
    kit.stamp(top, "roof.landmark.turbine", -8, -6, 0, 0, { lod: LOD });
    return;
  }
  kit.stamp(top, "roof.tanks.8x4", -4, 0.6, 0, 0, { lod: LOD });
  kit.stamp(top, "roof.cooler.8x4", -4, -4.6, 0, 0, { lod: LOD });
}

/** Copper blocks on a dark band, round the way. */
function coilMesh(scene: Scene) {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const put = (
    angle: number,
    [r0, r1]: readonly [number, number],
    wide: number,
    half: number,
    color: readonly number[],
  ) => {
    const c = Math.cos(angle),
      s = Math.sin(angle),
      out: Point3 = [c, s, 0],
      along: Point3 = [-s, c, 0],
      way: Point3 = [0, 0, 1],
      middle = add([0, 0, 0], out, (r0 + r1) / 2);
    for (const [n, u, v, dn, du, dv] of [
      [out, along, way, (r1 - r0) / 2, wide, half],
      [along, way, out, wide, half, (r1 - r0) / 2],
      [way, out, along, half, (r1 - r0) / 2, wide],
    ] as const)
      for (const side of [1, -1]) {
        const at = positions.length / 3,
          face = add(middle, n, side * dn);
        for (const [a, b] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          positions.push(...add(add(face, u, a * du), v, b * dv));
          normals.push(...n.map((k) => k * side));
          colors.push(...color, 1);
        }
        indices.push(...QUAD.map((k) => at + k));
      }
  };
  for (let i = 0; i < 40; i++)
    if (i % 5)
      put(
        (i / 40) * 2 * Math.PI,
        [COIL - 1.25, COIL + 0.35],
        1.8,
        0.75,
        [0.86, 0.24, 0.03],
      );
  for (let i = 0; i < 72; i++)
    put(
      (i / 72) * 2 * Math.PI,
      [COIL - 0.35, COIL + 0.1],
      COIL * Math.tan(Math.PI / 72) + 0.02,
      0.95,
      [0.02, 0.025, 0.05],
    );
  const mesh = setMeshRole(new Mesh("jump-gate-coils", scene), "equipment"),
    data = new VertexData();
  // They glow brighter with the power, so their material never rests.
  mesh.metadata.mutableMaterial = true;
  Object.assign(data, { positions, normals, colors, indices });
  data.applyToMesh(mesh);
  const material = new PBRMaterial("jump-gate-coils", scene);
  material.metallic = 0.5;
  material.roughness = 0.34;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  return { mesh, material };
}

const VERTEX = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec2 uv2;
uniform mat4 worldViewProjection;
varying vec2 at;
varying vec2 part;
void main(){at=uv;part=uv2;gl_Position=worldViewProjection*vec4(position,1.0);}`;
/** `part.x`: 0 the light in a ring, 1 the last ring with the way out, 2 what runs between them, 3 the band
 * under the coils. `part.y`: which ring, 0 to 3. The rings light up one after the other. */
const FRAGMENT = `precision highp float;
varying vec2 at;
varying vec2 part;
uniform vec3 tint;
uniform float power;
uniform float time;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
float cloud(vec2 p){return noise(p)*0.55+noise(p*2.1+3.0)*0.3+noise(p*4.3+7.0)*0.15;}
float bump(float d,float w){return exp(-d*d/(w*w));}
void main(){
  vec3 white=vec3(1.0),light=vec3(0.0);
  float lit=smoothstep(part.y*0.2,part.y*0.2+0.25,power),gate=smoothstep(0.55,1.0,power);
  float r=length(at);
  if(part.x<1.5){
    float a=r>0.001?atan(at.y,at.x):0.0;
    float edge=bump(r-0.965,0.018),inner=smoothstep(0.62,1.0,r)*(1.0-smoothstep(0.965,0.985,r));
    float hair=pow(0.5+0.5*sin(a*26.0+8.0*cloud(at*5.0+time*0.4)),10.0)*inner*inner;
    light=(tint*(edge*1.1+inner*inner*0.34)+mix(tint,white,0.6)*(hair*0.8+edge*0.5))*lit;
    if(part.x>0.5){
      // Space is drawn in: arms wind up towards a dark middle with a bright edge.
      float wind=a*3.0+9.0*log(r+0.06)+time*2.2;
      float arms=pow(0.5+0.5*sin(wind+3.0*cloud(at*3.0)),3.0);
      float fine=pow(0.5+0.5*sin(wind*4.0+6.0*cloud(at*6.0+2.0)),7.0);
      float fall=1.0-smoothstep(0.75,0.97,r),eye=smoothstep(0.1,0.17,r);
      light+=(tint*(arms*0.75+0.14)*fall*eye+mix(tint,white,0.65)*(fine*0.55*fall*eye*(1.2-r)+bump(r-0.17,0.05)*1.6))*gate;
    }
  }else if(part.x<2.5){
    float row=at.x*90.0,h=hash(vec2(floor(row),3.0)),x=fract(row)-0.5;
    float run=fract(at.y*1.4-time*(0.7+0.6*h)+h*7.0);
    float on=step(0.62,h)*smoothstep(0.0,0.5,run)*(1.0-smoothstep(0.97,1.0,run));
    light=mix(tint,white,0.45)*on*exp(-x*x*22.0)*(0.25+0.9*at.y)*smoothstep(0.0,0.06,at.y)*0.8*gate;
  }else{
    light=mix(tint,white,0.25)*(0.03+1.1*lit)*(0.75+0.25*sin(at.x*50.0-time*9.0));
  }
  gl_FragColor=vec4(light,1.0);
}`;

/** All the light of the gate as one mesh. Station metres become (x, z, -y) in the scene. */
function lightMesh(scene: Scene, rings: readonly number[]) {
  const positions: number[] = [],
    uvs: number[] = [],
    uvs2: number[] = [],
    indices: number[] = [];
  const strip = (
    corners: readonly (readonly [Point3, number, number])[],
    kind: number,
    ring: number,
  ) => {
    const at = positions.length / 3;
    for (const [[x, y, z], u, v] of corners) {
      positions.push(x, z, -y);
      uvs.push(u, v);
      uvs2.push(kind, ring);
    }
    indices.push(...QUAD.map((k) => at + k));
  };
  const tube = (
    n: number,
    [y0, y1]: readonly [number, number],
    r: number,
    kind: number,
    ring: number,
  ) => {
    for (let i = 0; i < n; i++) {
      const [a, b] = [i / n, (i + 1) / n],
        on = (t: number, y: number): Point3 => [
          Math.cos(t * 2 * Math.PI) * r,
          y,
          Math.sin(t * 2 * Math.PI) * r,
        ];
      strip(
        [
          [on(a, y0), a, 0],
          [on(b, y0), b, 0],
          [on(b, y1), b, 1],
          [on(a, y1), a, 1],
        ],
        kind,
        ring,
      );
    }
  };
  rings.forEach((y, i) => {
    const r = LIGHT;
    strip(
      [
        [[-r, y - 0.3, -r], -1, -1],
        [[r, y - 0.3, -r], 1, -1],
        [[r, y - 0.3, r], 1, 1],
        [[-r, y - 0.3, r], -1, 1],
      ],
      i === rings.length - 1 ? 1 : 0,
      i,
    );
    for (const dy of COILS)
      for (const r of [COIL - 0.4, COIL + 0.15])
        tube(48, [y + dy - 0.93, y + dy + 0.93], r, 3, i);
  });
  tube(72, [rings[0]!, rings.at(-1)!], LIGHT - 3, 2, 0);
  const mesh = setMeshRole(new Mesh("jump-gate-light", scene), "effect"),
    data = new VertexData();
  Object.assign(data, { positions, uvs, uvs2, indices });
  data.applyToMesh(mesh);
  const material = new ShaderMaterial(
    "jump-gate-ring-light",
    scene,
    useNativeShaders(scene)
      ? nativeSource
      : { vertexSource: VERTEX, fragmentSource: FRAGMENT },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv", "uv2"],
      uniforms: ["worldViewProjection", "tint", "power", "time"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  mesh.material = material;
  mesh.isPickable = false;
  return { mesh, material };
}
/** Three coils in each ring, along the way. */
const COILS = [-2.1, 0.1, 2.3];

/** What moves and shines in the rings. `solids`: the mesh of one ring, which this repeats. */
export function createRingLight(
  scene: Scene,
  root: TransformNode,
  look: GateLook,
  colour: (power: number) => Color3,
) {
  const rings = look.rings!,
    coils = coilMesh(scene),
    light = lightMesh(scene, rings),
    matrices = new Float32Array(rings.length * COILS.length * 16),
    turned = new Matrix(),
    place = new Vector3(),
    tint = new Vector3();
  coils.mesh.parent = light.mesh.parent = root;
  function turn(seconds: number) {
    let n = 0;
    rings.forEach((y, i) =>
      COILS.forEach((dy, k) => {
        Matrix.ComposeToRef(
          Vector3.OneReadOnly,
          Quaternion.RotationAxis(
            Vector3.Forward(),
            (17 + i * 23 + k * 11) * RAD + (k % 2 ? -0.9 : 0.6) * seconds,
          ),
          place.set(0, 0, -(y + dy)),
          turned,
        ).copyToArray(matrices, 16 * n++);
      }),
    );
  }
  turn(0);
  coils.mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
  let seconds = 0,
    last: number | undefined;
  return {
    mesh: light.mesh,
    /** `out`: a ship comes out, so the light runs towards the front and the first ring opens. */
    set(power: number, time: number, out = false) {
      light.mesh.rotation.y = out ? Math.PI : 0;
      const passed = last === undefined ? 0 : Math.min(0.1, time - last);
      last = time;
      if (power > 0.01 && passed > 0) {
        turn((seconds += passed * power));
        coils.mesh.thinInstanceBufferUpdated("matrix");
      }
      light.mesh.setEnabled(power > 0.01);
      const { r, g, b } = colour(power);
      light.material.setVector3("tint", tint.set(r, g, b));
      light.material.setFloat("power", power);
      // Kept small: the noise is not made for large numbers.
      light.material.setFloat("time", time % 600);
      coils.material.emissiveColor.set(0.9, 0.17, 0.01);
      coils.material.emissiveColor.scaleToRef(
        0.08 + 0.2 * power,
        coils.material.emissiveColor,
      );
    },
    dispose() {
      for (const { mesh, material } of [coils, light]) {
        material.dispose();
        mesh.dispose();
      }
    },
  };
}
/** Draws the solid mesh of one ring at every ring of the gate. */
export function repeatRing(mesh: Mesh, rings: readonly number[]) {
  const matrices = new Float32Array(rings.length * 16);
  rings.forEach((y, i) =>
    Matrix.Translation(0, 0, -y).copyToArray(matrices, 16 * i),
  );
  mesh.thinInstanceSetBuffer("matrix", matrices, 16, true);
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute uv2: vec2f;
uniform worldViewProjection: mat4x4f;
varying at: vec2f;
varying part: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.at = vertexInputs.uv;
  vertexOutputs.part = vertexInputs.uv2;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying at: vec2f;
varying part: vec2f;
uniform tint: vec3f;
uniform power: f32;
uniform time: f32;
fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(41.3, 289.1))) * 43758.5);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
fn cloud(p: vec2f) -> f32 {
  return noise(p) * 0.55 + noise(p * 2.1 + 3.0) * 0.3 + noise(p * 4.3 + 7.0) * 0.15;
}
fn bump(d: f32, w: f32) -> f32 {
  return exp(-d * d / (w * w));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let white = vec3f(1.0);
  var light: vec3f = vec3f(0.0);
  let lit = smoothstep(fragmentInputs.part.y * 0.2, fragmentInputs.part.y * 0.2 + 0.25, uniforms.power);
  let gate = smoothstep(0.55, 1.0, uniforms.power);
  let r = length(fragmentInputs.at);
  if (fragmentInputs.part.x < 1.5) {
    let a = select(0.0, atan2(fragmentInputs.at.y, fragmentInputs.at.x), r > 0.001);
    let edge = bump(r - 0.965, 0.018);
    let inner = smoothstep(0.62, 1.0, r) * (1.0 - smoothstep(0.965, 0.985, r));
    let hair = pow(0.5 + 0.5 * sin(a * 26.0 + 8.0 * cloud(fragmentInputs.at * 5.0 + uniforms.time * 0.4)), 10.0) * inner * inner;
    light = (uniforms.tint * (edge * 1.1 + inner * inner * 0.34) + mix(uniforms.tint, white, 0.6) * (hair * 0.8 + edge * 0.5)) * lit;
    if (fragmentInputs.part.x > 0.5) {
      let wind = a * 3.0 + 9.0 * log(r + 0.06) + uniforms.time * 2.2;
      let arms = pow(0.5 + 0.5 * sin(wind + 3.0 * cloud(fragmentInputs.at * 3.0)), 3.0);
      let fine = pow(0.5 + 0.5 * sin(wind * 4.0 + 6.0 * cloud(fragmentInputs.at * 6.0 + 2.0)), 7.0);
      let fall = 1.0 - smoothstep(0.75, 0.97, r);
      let eye = smoothstep(0.1, 0.17, r);
      light += (uniforms.tint * (arms * 0.75 + 0.14) * fall * eye + mix(uniforms.tint, white, 0.65) * (fine * 0.55 * fall * eye * (1.2 - r) + bump(r - 0.17, 0.05) * 1.6)) * gate;
    }
  } else if (fragmentInputs.part.x < 2.5) {
    let row = fragmentInputs.at.x * 90.0;
    let h = hash(vec2f(floor(row), 3.0));
    let x = fract(row) - 0.5;
    let run = fract(fragmentInputs.at.y * 1.4 - uniforms.time * (0.7 + 0.6 * h) + h * 7.0);
    let on = step(0.62, h) * smoothstep(0.0, 0.5, run) * (1.0 - smoothstep(0.97, 1.0, run));
    light = mix(uniforms.tint, white, 0.45) * on * exp(-x * x * 22.0) * (0.25 + 0.9 * fragmentInputs.at.y) * smoothstep(0.0, 0.06, fragmentInputs.at.y) * 0.8 * gate;
  } else {
    light = mix(uniforms.tint, white, 0.25) * (0.03 + 1.1 * lit) * (0.75 + 0.25 * sin(fragmentInputs.at.x * 50.0 - uniforms.time * 9.0));
  }
  fragmentOutputs.color = vec4f(light, 1.0);
}`,
};
