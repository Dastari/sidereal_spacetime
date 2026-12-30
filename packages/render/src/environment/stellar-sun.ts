import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { quadVertexWGSL, nearestWGSL } from "./stellar-parts";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { StarLook } from "@sidereal/content/stars";
import { qualityOf } from "../quality-presets";
import { noise } from "./shaders";
import { nearest, planeFor, quadVertex, type StarPart } from "./stellar-parts";
import { starTiles } from "./stellar-tiles";

export const SPOTS = 6;
/** How far the light round a sun reaches, in its radii. */
export const CORONA_REACH = 2.6;
/** From this size on the screen (pixels, half of it) the plates are seen one by one. */
const TILES_FROM = 110;
const COLOURS = ["deep", "body", "core", "corona"] as const;

/** The middle of the star is at zero and its radius is one, for every part. */
const own = /* glsl */ `
uniform vec3 eye;
uniform float time;
uniform float wild;
/** Its own place in the noise, and its character: cells, fire, rays, then flares and veil. */
uniform vec3 face;
uniform vec3 kind;
uniform vec2 more;
uniform vec3 deep;
uniform vec3 body;
uniform vec3 core;
uniform vec3 corona;
/** The ship, seen from the middle of the star, and the radius of the star in metres. */
uniform vec4 ship;
/** How much of the picture the star fills, 0 to 1, how much finer its matter is because it is large, and whether all of
 * it is worked out: on the lowest quality it is not, as a star can fill the whole picture. */
uniform vec3 close;
`;
/** The matter under the ship is dark, so that a light hull stays readable over a white star. Metres from the ship to the
 * ray through a pixel. */
const LEE = [34, 96] as const;
const surfaceShared = /* glsl */ `
uniform vec4 spots[${SPOTS}];
/** How cool it is at p: 1 in the middle of a spot, about .5 in its frayed border. */
float cool(vec3 p){
 float c=0.;
 for(int i=0;i<${SPOTS};i++){
  float r=spots[i].w;
  if(r<=0.)continue;
  float d=length(p-spots[i].xyz)/r;
  c=max(c,(1.-smoothstep(.42,.6,d))*.5+(1.-smoothstep(.8,1.12,d))*.5);
 }
 return c;
}
`;
const surfaceVertex = /* glsl */ `
precision highp float;
attribute vec3 position;attribute vec3 normal;attribute vec2 uv;
uniform mat4 world;
uniform mat4 viewProjection;
uniform float plates;
varying vec3 vP;varying vec3 vRel;varying vec4 vPlate;
${own}${noise}${surfaceShared}
void main(){
 // One value for the whole plate: it swells up, bright, and sinks back.
 float h=uv.y,swell=.5+.5*sin(time*(.35+h*.75)+h*41.);
 float wave=noise3(normal*6.*kind.x+face+vec3(time*.07,h,-time*.05));
 float heat=clamp(wave*.85+swell*.42-.18,0.,1.);
 float dark=cool(normalize(normal+(h-.5)*.02));
 // A star with a soft edge has no plates to see.
 float lift=plates*(1.-more.y)*(.004+.03*heat*(1.-dark)-.012*dark)*step(uv.x,.9)-.006*plates*(1.-more.y)*step(.9,uv.x);
 vP=position;vPlate=vec4(uv.x,heat,dark,h);
 vec4 at=world*vec4(normalize(position)*(1.+lift),1.);
 vRel=mat3(world)*(normalize(position)*(1.+lift))/length(world[0].xyz);
 gl_Position=viewProjection*at;
}`;
const surfaceFragment = /* glsl */ `
precision highp float;
varying vec3 vP;varying vec3 vRel;varying vec4 vPlate;
uniform float plates;
${own}${noise}${surfaceShared}
void main(){
 vec3 p=normalize(vP);
 // Slow rivers that carry everything along.
 vec3 f=p*2.3+face;
 bool all_=close.z>.5;
 float river=noise3(f+time*.021);
 vec3 w=all_?vec3(river,noise3(f+7.3-time*.017),noise3(f+13.9+time*.013))-.5:vec3(river-.5,.5-river,river-.5);
 vec3 q=(p+w*.34)*kind.x+face;
 float px=length(fwidth(p));
 float broad=noise3(q*6.+vec3(time*.05,0.,-time*.04));
 // Cells of cells: bright middles with thin dark borders.
 float cell=noise3(q*21.+vec3(0.,time*.13,time*.09));
 float grain=.5,small=1.-smoothstep(.006,.016,px*kind.x);
 if(all_&&small>0.)grain=mix(.5,noise3(q*62.-vec3(time*.2,0.,time*.23)),small);
 float heat=broad*.62+cell*.38;
 // The plates are the cells of the hottest places, and nowhere else.
 float cells=plates*(1.-more.y)*smoothstep(.44,.68,broad)*(1.-.45*close.x);
 heat=mix(heat,vPlate.y*.5+broad*.5,cells*.6)+(grain-.5)*.24;
 // Thin veins of the hottest matter.
 float vein=1.-abs(noise3(q*4.7+w*2.+vec3(-time*.03))*2.-1.);
 vein=pow(clamp(vein,0.,1.),9.);
 if(all_){
  float vein2=1.-abs(noise3(q*11.3+4.1+time*.04)*2.-1.);
  vein+=pow(clamp(vein2,0.,1.),12.)*.5*smoothstep(.4,.7,broad);
 }
 // The border of a spot is frayed by the cells.
 float dark=mix(cool(normalize(p+(cell-.5)*.075+(grain-.5)*.03+w*.05)),vPlate.z,plates*(1.-more.y)*.2);
 // Seen from close by the matter is calmer, and calmest under the ship.
 float lee=(1.-smoothstep(${LEE[0].toFixed(1)},${LEE[1].toFixed(1)},length(cross(normalize(vRel-eye),ship.xyz-eye))*ship.w))*close.x;
 // White matter outshines every ship and every word of the display: from close by it is as blue as steel.
 float white=min(body.r,min(body.g,body.b))*close.x;
 float calm=close.x*.07+white*.06+lee*.17;
 vein*=1.-close.x*.15-lee*.5+white*.25;
 float hot=clamp((heat-.5)*2.1+.5-calm,0.,1.);
 vec3 c=mix(deep,body,smoothstep(.02,.52,hot));
 c=mix(c,core,smoothstep(.72,1.1,hot)*(.7-.4*more.y));
 c+=core*vein*(1.-dark)*.55;
 // The seams between the plates glow where it is hot and are dark where it is not.
 float seam=smoothstep(.8,1.,vPlate.x)*cells;
 c=mix(c,mix(deep,core*1.05,smoothstep(.38,.72,hot+vein*.4)),seam*.5*(1.-dark));
 // A bright, restless ring round each spot.
 float ring=smoothstep(.02,.3,dark)*(1.-smoothstep(.3,.62,dark));
 // A ragged half shade of threads, and a dark middle that still glows a little.
 c=mix(c,deep*(.62+.75*grain),smoothstep(.12,.55,dark));
 c=mix(c,deep*(.22+.2*cell),smoothstep(.55,1.,dark));
 c+=core*ring*.3*(.4+cell);
 c*=(1.-calm*.7)*mix(vec3(1.),vec3(.46,.61,.98),white);
 float mu=clamp(dot(normalize(eye-vRel),normalize(vRel)),0.,1.);
 // Darker and redder towards the edge, which makes a ball of it, then a thin burning line.
 c*=mix(mix(corona,vec3(1.),.2)*.8,vec3(1.),smoothstep(0.,.62,mu));
 c+=mix(corona,core,.45)*pow(1.-mu,3.5)*1.05;
 c=mix(c,corona*.72,more.y*smoothstep(.62,.04,mu)*.94);
 gl_FragColor=vec4(c,1.);
}`;

const coronaFragment = /* glsl */ `
precision highp float;varying vec3 vRel;
${own}${noise}${nearest}
/** Matter that streams away from the edge without ever stretching: two turns of it, one fading in. */
float stream(vec3 dir,float b,float k,float v,float along){
 float t=time*v,a=fract(t),c=fract(t+.5),wide=k*(1.+(b-1.)*along);
 // One turn alone would jump: there it only drifts.
 if(close.z<.5)return noise3(dir*wide+face+vec3(t*.7,-t*.9,t*.5));
 float one=noise3(dir*wide*(1.3-a*.42)+face+floor(t)*3.7);
 float two=noise3(dir*wide*(1.3-c*.42)+face+floor(t+.5)*3.7+9.);
 return mix(one,two,abs(a*2.-1.));
}
void main(){
 vec4 n=nearest(eye,vRel);
 float b=n.w,h=b-1.;
 if(b>${CORONA_REACH.toFixed(1)}||h<-.05)discard;
 vec3 dir=n.xyz;h=max(h,0.);
 float slow=noise3(dir*3.1+face+time*.025),fine=noise3(dir*8.5+face-time*.04);
 // A sea of fire: yellow at the edge, the colour of the star in the middle, deep and dark at its tips.
 float high=(.14+(.1+.42*slow)*(.45+.55*wild))*kind.y,e=h/high;
 // A few great flares, and calm between them.
 float burst=smoothstep(.6,.8,noise3(dir*2.2+face*1.7+time*.03));
 high+=burst*max(0.,more.x-1.)*.34;
 e=h/high;
 float broad=stream(dir,b,7.*close.y,.22,.5),lick=stream(dir,b,17.*close.y,.42,.45),lash=close.z>.5?stream(dir,b,56.*close.y,.8,.3):fine;
 float fire=broad*.4+lick*.34+lash*.26;
 float flame=smoothstep(-.12,.3,fire+.18-.52*e)*(1.-smoothstep(.9,1.75,e));
 float glow=(.45+1.05*smoothstep(.25,.75,fire))*(1.-.36*min(e,1.4));
 float hot=clamp(1.-e*1.25+(lick-.5)*.9,0.,1.)*(1.-.45*more.y);
 vec3 c=mix(corona*corona*vec3(.95,.8,.8),corona,smoothstep(0.,.45,hot));
 c=mix(c,core,smoothstep(.62,1.05,hot)*.85)*flame*glow*1.1;
 // Long soft rays and a halo behind it, and the burning line of the edge.
 float ray=slow*.55+fine*.45;
 c+=corona*(exp(-h*(4.6-3.*ray))*ray*ray*.55*kind.z+exp(-h*(3.6-2.*more.y))*(.34+.2*more.y))*(1.-flame*.6);
 c+=core*exp(-h*30.)*.7*(1.-.8*more.y);
 // The veil that it breathed out long ago.
 float shell=(b-1.5-.22*(slow-.5)-.1*(fine-.5))*8.;
 c+=corona*exp(-shell*shell)*more.y*(.1+.2*fine);
 // The fire of a white star stays behind the words of the display.
 c*=1.-.45*close.x*min(body.r,min(body.g,body.b));
 gl_FragColor=vec4(c*(1.-smoothstep(1.7,${CORONA_REACH.toFixed(1)},b)),1.);
}`;

const arcVertex = /* glsl */ `
precision highp float;
attribute vec3 position;attribute vec3 normal;attribute vec2 uv;attribute vec2 uv2;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec4 vArc;varying float vLife;
${own}${noise}
void main(){
 // Each group of arcs grows out of the surface, stands a while and thins out.
 float turn=time/(17.+uv2.y*9.)+uv2.y,life=fract(turn);
 float grow=smoothstep(0.,.3,life);
 vLife=smoothstep(0.,.12,life)*(1.-smoothstep(.62,1.,life))*(.45+.55*wild);
 vec3 foot=normalize(position);
 float h=length(position)-1.;
 vec3 p=foot*(1.+h*(.25+.75*grow));
 vec3 sway=vec3(noise3(position*2.4+time*.2),noise3(position*2.4+8.+time*.17),noise3(position*2.4+17.-time*.18))-.5;
 p+=sway*.11*h/(h+.12);
 vec3 rel=mat3(world)*p/length(world[0].xyz);
 vec3 along=normalize(mat3(world)*normal);
 vec3 side=cross(along,normalize(eye-rel));
 float wide=(.007+.011*uv2.x)*(1.+h*2.2);
 rel+=side/max(length(side),.05)*uv.y*wide;
 vArc=vec4(uv,uv2);
 gl_Position=viewProjection*vec4(world[3].xyz+rel*length(world[0].xyz),1.);
}`;
const arcFragment = /* glsl */ `
precision highp float;varying vec4 vArc;varying float vLife;
${own}${noise}
void main(){
 float s=vArc.x,x=vArc.y;
 float thread=1.-x*x;
 // Fire runs up from both feet and rains down over the top.
 float up=min(s,1.-s);
 float run=noise3(vec3(up*26.-time*1.1,vArc.z*31.,x*1.4+vArc.w*9.));
 float knots=smoothstep(.25,.8,run);
 float heat=exp(-up*7.)*.7+knots*.75;
 vec3 c=mix(corona,core,clamp(heat*thread*.8,0.,1.));
 gl_FragColor=vec4(c*thread*thread*(.22+heat)*vLife,1.);
}`;

/** A row of numbers that is always the same for a star. */
function dice(seed: number) {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 8) / 0xffffff;
  };
}
/** Spots lie in pairs on both sides of the middle, and the arcs of fire go from one to the other. */
export function starSpots(seed: number) {
  const next = dice(seed);
  return Array.from({ length: SPOTS / 2 }, (_, i) => {
    const long = i * 2.399963 + next() * 0.9,
      lat = (i % 2 ? -1 : 1) * (0.16 + next() * 0.42),
      apart = 0.16 + next() * 0.13,
      tilt = (next() - 0.5) * 0.12,
      size = 0.1 + next() * 0.09,
      at = (a: number, b: number) =>
        new Vector3(
          Math.cos(b) * Math.cos(a),
          Math.sin(b),
          Math.cos(b) * Math.sin(a),
        );
    return [
      { at: at(long - apart, lat + tilt), size },
      { at: at(long + apart, lat - tilt), size: size * (0.55 + next() * 0.3) },
    ] as const;
  });
}
function arcMesh(scene: Scene, name: string, seed: number, tall: number) {
  const next = dice(seed + 77),
    positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    uvs2: number[] = [],
    indices: number[] = [],
    // High ones need more pieces to look round.
    STEPS = Math.round(22 * Math.max(1, tall));
  const arc = (
    a: Vector3,
    b: Vector3,
    high: number,
    lean: Vector3,
    group: number,
  ) => {
    const first = positions.length / 3,
      thick = next(),
      points = Array.from({ length: STEPS + 1 }, (_, i) => {
        const s = i / STEPS,
          rise = Math.pow(4 * s * (1 - s), 0.62);
        return Vector3.Lerp(a, b, s)
          .add(lean.scale(rise * high * tall))
          .normalize()
          .scale(0.985 + rise * high * tall);
      });
    points.forEach((p, i) => {
      const along = points[Math.min(STEPS, i + 1)]!.subtract(
        points[Math.max(0, i - 1)]!,
      ).normalize();
      for (const side of [-1, 1]) {
        positions.push(p.x, p.y, p.z);
        normals.push(along.x, along.y, along.z);
        uvs.push(i / STEPS, side);
        uvs2.push(thick, group);
      }
      if (i < STEPS) {
        const v = first + i * 2;
        indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    });
  };
  const jump = (size: number) =>
    new Vector3(next() - 0.5, next() - 0.5, next() - 0.5).scale(size);
  starSpots(seed).forEach(([a, b], i) => {
    const group = i / 3 + next() * 0.12,
      lean = jump(1.1);
    for (let k = 0; k < 7; k++)
      arc(
        a.at.add(jump(0.09)).normalize(),
        b.at.add(jump(0.09)).normalize(),
        0.1 + next() * 0.26,
        lean.add(jump(0.5)),
        group,
      );
  });
  // Great loops that stand alone.
  for (let i = 0; i < 4; i++) {
    const a = jump(2).normalize(),
      b = a.add(jump(0.75)).normalize(),
      group = 0.17 + i * 0.23,
      lean = jump(0.9);
    for (let k = 0; k < 4; k++)
      arc(
        a.add(jump(0.05)).normalize(),
        b.add(jump(0.08)).normalize(),
        0.2 + next() * 0.22,
        lean.add(jump(0.25)),
        group,
      );
  }
  const mesh = new Mesh(name, scene),
    data = new VertexData();
  Object.assign(data, { positions, normals, uvs, uvs2, indices });
  data.applyToMesh(mesh);
  return mesh;
}

/** A sun with its surface, the fire round it and the arcs over its spots. */
export function createSun(
  scene: Scene,
  name: string,
  look: StarLook,
  options: { radius: number; seed: number; tiles?: boolean },
): StarPart {
  const root = new TransformNode(`${name}:turns`, scene),
    spots = starSpots(options.seed).flat(),
    spotData = new Float32Array(SPOTS * 4),
    own_ = look.own,
    roll = dice(options.seed + 5),
    face = new Vector3(roll() * 60, roll() * 60, roll() * 60),
    // A giant has more and finer matter, not the same pattern blown up.
    finer = Math.min(2.4, Math.max(1, Math.sqrt(options.radius / 110))),
    under = new Vector4(0, 0, 0, options.radius),
    close = new Vector3(0, finer, 1);
  root.rotation.z = 0.22;
  const uniforms = [
    "world",
    "viewProjection",
    "eye",
    "time",
    "wild",
    "face",
    "kind",
    ...["more", "ship", "close"],
    ...COLOURS,
  ];
  const material = (
    id: string,
    vertexSource: string,
    fragmentSource: string,
    more: { attributes: string[]; uniforms?: string[]; adds?: boolean },
  ) => {
    const made = new ShaderMaterial(
      `${name}:${id}`,
      scene,
      { vertexSource, fragmentSource },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: more.attributes,
        uniforms: [...uniforms, ...(more.uniforms ?? [])],
        needAlphaBlending: !!more.adds,
      },
    );
    for (const c of COLOURS) made.setVector3(c, Vector3.FromArray(look[c]));
    made.setFloat("wild", look.wild);
    made.setVector3("face", face);
    made.setVector2("more", new Vector2(own_.flares, own_.veil));
    made.setVector3(
      "kind",
      new Vector3(own_.cells * finer, own_.fire, own_.rays),
    );
    if (more.adds) {
      made.alphaMode = Constants.ALPHA_ADD;
      made.disableDepthWrite = true;
      made.backFaceCulling = false;
    }
    return made;
  };
  const surface = material(
      "surface-material",
      useNativeShaders(scene) ? surfaceVertexWGSL : surfaceVertex,
      useNativeShaders(scene) ? surfaceFragmentWGSL : surfaceFragment,
      {
        attributes: ["position", "normal", "uv"],
        uniforms: ["plates", "spots"],
      },
    ),
    fire = material(
      "corona-material",
      useNativeShaders(scene) ? quadVertexWGSL : quadVertex,
      useNativeShaders(scene) ? coronaFragmentWGSL : coronaFragment,
      {
        attributes: ["position"],
        uniforms: ["radius", "planeDepth"],
        adds: true,
      },
    ),
    arcs = material(
      "arc-material",
      useNativeShaders(scene) ? arcVertexWGSL : arcVertex,
      useNativeShaders(scene) ? arcFragmentWGSL : arcFragment,
      {
        attributes: ["position", "normal", "uv", "uv2"],
        adds: true,
      },
    );
  surface.backFaceCulling = false;
  const ball = (id: string, n: number) => {
    const mesh = new Mesh(`${name}:${id}`, scene);
    starTiles(n).applyToMesh(mesh);
    mesh.parent = root;
    mesh.material = surface;
    return mesh;
  };
  const near = ball("plates", Math.round(18 * Math.sqrt(finer))),
    far = ball("ball", 7);
  const corona = CreatePlane(
    `${name}:corona`,
    { size: CORONA_REACH * 2 },
    scene,
  );
  corona.billboardMode = Mesh.BILLBOARDMODE_ALL;
  corona.material = fire;
  fire.setFloat("radius", options.radius).setFloat("planeDepth", 1);
  const loops = arcMesh(scene, `${name}:arcs`, options.seed, own_.flares);
  loops.parent = root;
  loops.material = arcs;
  // The fire is drawn over the surface, the arcs over the fire.
  const all = [surface, fire, arcs];
  return {
    root,
    meshes: [near, far, corona, loops],
    materials: all,
    update(time, eye, pixels, ship) {
      const share = (2 * pixels) / scene.getEngine().getRenderHeight();
      close.x = Math.min(1, Math.max(0, (share - 0.6) / 0.9));
      close.z = qualityOf(scene).effects ? 1 : 0;
      under.set(ship.x, ship.y, ship.z, options.radius);
      root.rotation.y = time * 0.006;
      const plates = Math.min(1, Math.max(0, pixels / TILES_FROM - 1));
      near.setEnabled(plates > 0);
      far.setEnabled(plates <= 0);
      loops.setEnabled(pixels > 24);
      // From close by the edge of the light is seen past the plane through the middle.
      corona.scaling.setAll(planeFor(CORONA_REACH, eye));
      spots.forEach(({ at, size }, i) => {
        const life = 0.8 + 0.2 * Math.sin(time * 0.05 + i * 1.9);
        spotData.set(
          [
            at.x,
            at.y,
            at.z,
            size * life * own_.spots * Math.min(1, look.wild * 1.6),
          ],
          i * 4,
        );
      });
      surface.setArray4("spots", spotData as unknown as number[]);
      surface.setFloat("plates", plates);
      for (const m of all) {
        m.setFloat("time", time * own_.pace);
        m.setVector3("eye", eye);
        m.setVector4("ship", under);
        m.setVector3("close", close);
      }
    },
  };
}

const surfaceVertexWGSL = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute uv: vec2f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform plates: f32;
varying vP: vec3f;
varying vRel: vec3f;
varying vPlate: vec4f;
uniform eye: vec3f;
uniform time: f32;
uniform wild: f32;
uniform face: vec3f;
uniform kind: vec3f;
uniform more: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
uniform ship: vec4f;
uniform close: vec3f;
${wgsl.noise}
uniform spots: array<vec4f, ${SPOTS}>;
fn cool(p: vec3f) -> f32 {
  var c: f32 = 0.;
  for (var i: i32 = 0; i < ${SPOTS}; i++) {
    let r = uniforms.spots[i].w;
    if (r <= 0.) { continue; }
    let d = length(p - uniforms.spots[i].xyz) / r;
    c = max(c, (1. - smoothstep(.42, .6, d)) * .5 + (1. - smoothstep(.8, 1.12, d)) * .5);
  }
  return c;
}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let h = vertexInputs.uv.y;
  let swell = .5 + .5 * sin(uniforms.time * (.35 + h * .75) + h * 41.);
  let wave = noise3(vertexInputs.normal * 6. * uniforms.kind.x + uniforms.face + vec3f(uniforms.time * .07, h, -uniforms.time * .05));
  let heat = clamp(wave * .85 + swell * .42 - .18, 0., 1.);
  let dark = cool(normalize(vertexInputs.normal + (h - .5) * .02));
  let lift = uniforms.plates * (1. - uniforms.more.y) * (.004 + .03 * heat * (1. - dark) - .012 * dark) * step(vertexInputs.uv.x, .9) - .006 * uniforms.plates * (1. - uniforms.more.y) * step(.9, vertexInputs.uv.x);
  vertexOutputs.vP = vertexInputs.position;
  vertexOutputs.vPlate = vec4f(vertexInputs.uv.x, heat, dark, h);
  let at = uniforms.world * vec4f(normalize(vertexInputs.position) * (1. + lift), 1.);
  vertexOutputs.vRel = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * (normalize(vertexInputs.position) * (1. + lift)) / length(uniforms.world[0].xyz);
  vertexOutputs.position = uniforms.viewProjection * at;
}
`;

const surfaceFragmentWGSL = /* wgsl */ `
varying vP: vec3f;
varying vRel: vec3f;
varying vPlate: vec4f;
uniform plates: f32;
uniform eye: vec3f;
uniform time: f32;
uniform wild: f32;
uniform face: vec3f;
uniform kind: vec3f;
uniform more: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
uniform ship: vec4f;
uniform close: vec3f;
${wgsl.noise}
uniform spots: array<vec4f, ${SPOTS}>;
fn cool(p: vec3f) -> f32 {
  var c: f32 = 0.;
  for (var i: i32 = 0; i < ${SPOTS}; i++) {
    let r = uniforms.spots[i].w;
    if (r <= 0.) { continue; }
    let d = length(p - uniforms.spots[i].xyz) / r;
    c = max(c, (1. - smoothstep(.42, .6, d)) * .5 + (1. - smoothstep(.8, 1.12, d)) * .5);
  }
  return c;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = normalize(fragmentInputs.vP);
  let f = p * 2.3 + uniforms.face;
  let all_ = uniforms.close.z > .5;
  let river = noise3(f + uniforms.time * .021);
  var w: vec3f = vec3f(river - .5, .5 - river, river - .5);
  if (all_) { w = vec3f(river, noise3(f + 7.3 - uniforms.time * .017), noise3(f + 13.9 + uniforms.time * .013)) - .5; }
  let q = (p + w * .34) * uniforms.kind.x + uniforms.face;
  let px = length(fwidth(p));
  let broad = noise3(q * 6. + vec3f(uniforms.time * .05, 0., -uniforms.time * .04));
  let cell = noise3(q * 21. + vec3f(0., uniforms.time * .13, uniforms.time * .09));
  let small = 1. - smoothstep(.006, .016, px * uniforms.kind.x);
  var grain: f32 = .5;
  if (all_ && small > 0.) { grain = mix(.5, noise3(q * 62. - vec3f(uniforms.time * .2, 0., uniforms.time * .23)), small); }
  var heat: f32 = broad * .62 + cell * .38;
  let cells = uniforms.plates * (1. - uniforms.more.y) * smoothstep(.44, .68, broad) * (1. - .45 * uniforms.close.x);
  heat = mix(heat, fragmentInputs.vPlate.y * .5 + broad * .5, cells * .6) + (grain - .5) * .24;
  var vein: f32 = 1. - abs(noise3(q * 4.7 + w * 2. + vec3f(-uniforms.time * .03)) * 2. - 1.);
  vein = pow(clamp(vein, 0., 1.), 9.);
  if (all_) {
    let vein2 = 1. - abs(noise3(q * 11.3 + 4.1 + uniforms.time * .04) * 2. - 1.);
    vein += pow(clamp(vein2, 0., 1.), 12.) * .5 * smoothstep(.4, .7, broad);
  }
  let dark = mix(cool(normalize(p + (cell - .5) * .075 + (grain - .5) * .03 + w * .05)), fragmentInputs.vPlate.z, uniforms.plates * (1. - uniforms.more.y) * .2);
  let lee = (1. - smoothstep(${LEE[0].toFixed(1)}, ${LEE[1].toFixed(1)}, length(cross(normalize(fragmentInputs.vRel - uniforms.eye), uniforms.ship.xyz - uniforms.eye)) * uniforms.ship.w)) * uniforms.close.x;
  let white = min(uniforms.body.r, min(uniforms.body.g, uniforms.body.b)) * uniforms.close.x;
  let calm = uniforms.close.x * .07 + white * .06 + lee * .17;
  vein *= 1. - uniforms.close.x * .15 - lee * .5 + white * .25;
  let hot = clamp((heat - .5) * 2.1 + .5 - calm, 0., 1.);
  var c: vec3f = mix(uniforms.deep, uniforms.body, smoothstep(.02, .52, hot));
  c = mix(c, uniforms.core, smoothstep(.72, 1.1, hot) * (.7 - .4 * uniforms.more.y));
  c += uniforms.core * vein * (1. - dark) * .55;
  let seam = smoothstep(.8, 1., fragmentInputs.vPlate.x) * cells;
  c = mix(c, mix(uniforms.deep, uniforms.core * 1.05, smoothstep(.38, .72, hot + vein * .4)), seam * .5 * (1. - dark));
  let ring = smoothstep(.02, .3, dark) * (1. - smoothstep(.3, .62, dark));
  c = mix(c, uniforms.deep * (.62 + .75 * grain), smoothstep(.12, .55, dark));
  c = mix(c, uniforms.deep * (.22 + .2 * cell), smoothstep(.55, 1., dark));
  c += uniforms.core * ring * .3 * (.4 + cell);
  c *= (1. - calm * .7) * mix(vec3f(1.), vec3f(.46, .61, .98), white);
  let mu = clamp(dot(normalize(uniforms.eye - fragmentInputs.vRel), normalize(fragmentInputs.vRel)), 0., 1.);
  c *= mix(mix(uniforms.corona, vec3f(1.), .2) * .8, vec3f(1.), smoothstep(0., .62, mu));
  c += mix(uniforms.corona, uniforms.core, .45) * pow(1. - mu, 3.5) * 1.05;
  c = mix(c, uniforms.corona * .72, uniforms.more.y * smoothstep(.62, .04, mu) * .94);
  fragmentOutputs.color = vec4f(c, 1.);
}
`;

const coronaFragmentWGSL = /* wgsl */ `
varying vRel: vec3f;
uniform eye: vec3f;
uniform time: f32;
uniform wild: f32;
uniform face: vec3f;
uniform kind: vec3f;
uniform more: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
uniform ship: vec4f;
uniform close: vec3f;
${wgsl.noise}
${nearestWGSL}
fn stream(dir: vec3f, b: f32, k: f32, v: f32, along: f32) -> f32 {
  let t = uniforms.time * v;
  let a = fract(t);
  let c = fract(t + .5);
  let wide = k * (1. + (b - 1.) * along);
  if (uniforms.close.z < .5) { return noise3(dir * wide + uniforms.face + vec3f(t * .7, -t * .9, t * .5)); }
  let one = noise3(dir * wide * (1.3 - a * .42) + uniforms.face + floor(t) * 3.7);
  let two = noise3(dir * wide * (1.3 - c * .42) + uniforms.face + floor(t + .5) * 3.7 + 9.);
  return mix(one, two, abs(a * 2. - 1.));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = nearest(uniforms.eye, fragmentInputs.vRel);
  let b = n.w;
  var h: f32 = b - 1.;
  if (b > ${CORONA_REACH.toFixed(1)} || h < -.05) { discard; }
  let dir = n.xyz;
  h = max(h, 0.);
  let slow = noise3(dir * 3.1 + uniforms.face + uniforms.time * .025);
  let fine = noise3(dir * 8.5 + uniforms.face - uniforms.time * .04);
  var high: f32 = (.14 + (.1 + .42 * slow) * (.45 + .55 * uniforms.wild)) * uniforms.kind.y;
  var e: f32 = h / high;
  let burst = smoothstep(.6, .8, noise3(dir * 2.2 + uniforms.face * 1.7 + uniforms.time * .03));
  high += burst * max(0., uniforms.more.x - 1.) * .34;
  e = h / high;
  let broad = stream(dir, b, 7. * uniforms.close.y, .22, .5);
  let lick = stream(dir, b, 17. * uniforms.close.y, .42, .45);
  var lash: f32 = fine;
  if (uniforms.close.z > .5) { lash = stream(dir, b, 56. * uniforms.close.y, .8, .3); }
  let fire = broad * .4 + lick * .34 + lash * .26;
  let flame = smoothstep(-.12, .3, fire + .18 - .52 * e) * (1. - smoothstep(.9, 1.75, e));
  let glow = (.45 + 1.05 * smoothstep(.25, .75, fire)) * (1. - .36 * min(e, 1.4));
  let hot = clamp(1. - e * 1.25 + (lick - .5) * .9, 0., 1.) * (1. - .45 * uniforms.more.y);
  var c: vec3f = mix(uniforms.corona * uniforms.corona * vec3f(.95, .8, .8), uniforms.corona, smoothstep(0., .45, hot));
  c = mix(c, uniforms.core, smoothstep(.62, 1.05, hot) * .85) * flame * glow * 1.1;
  let ray = slow * .55 + fine * .45;
  c += uniforms.corona * (exp(-h * (4.6 - 3. * ray)) * ray * ray * .55 * uniforms.kind.z + exp(-h * (3.6 - 2. * uniforms.more.y)) * (.34 + .2 * uniforms.more.y)) * (1. - flame * .6);
  c += uniforms.core * exp(-h * 30.) * .7 * (1. - .8 * uniforms.more.y);
  let shell = (b - 1.5 - .22 * (slow - .5) - .1 * (fine - .5)) * 8.;
  c += uniforms.corona * exp(-shell * shell) * uniforms.more.y * (.1 + .2 * fine);
  c *= 1. - .45 * uniforms.close.x * min(uniforms.body.r, min(uniforms.body.g, uniforms.body.b));
  fragmentOutputs.color = vec4f(c * (1. - smoothstep(1.7, ${CORONA_REACH.toFixed(1)}, b)), 1.);
}
`;

const arcVertexWGSL = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute uv: vec2f;
attribute uv2: vec2f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
varying vArc: vec4f;
varying vLife: f32;
uniform eye: vec3f;
uniform time: f32;
uniform wild: f32;
uniform face: vec3f;
uniform kind: vec3f;
uniform more: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
uniform ship: vec4f;
uniform close: vec3f;
${wgsl.noise}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let turn = uniforms.time / (17. + vertexInputs.uv2.y * 9.) + vertexInputs.uv2.y;
  let life = fract(turn);
  let grow = smoothstep(0., .3, life);
  vertexOutputs.vLife = smoothstep(0., .12, life) * (1. - smoothstep(.62, 1., life)) * (.45 + .55 * uniforms.wild);
  let foot = normalize(vertexInputs.position);
  let h = length(vertexInputs.position) - 1.;
  var p: vec3f = foot * (1. + h * (.25 + .75 * grow));
  let sway = vec3f(noise3(vertexInputs.position * 2.4 + uniforms.time * .2), noise3(vertexInputs.position * 2.4 + 8. + uniforms.time * .17), noise3(vertexInputs.position * 2.4 + 17. - uniforms.time * .18)) - .5;
  p += sway * .11 * h / (h + .12);
  var rel: vec3f = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * p / length(uniforms.world[0].xyz);
  let along = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.normal);
  let side = cross(along, normalize(uniforms.eye - rel));
  let wide = (.007 + .011 * vertexInputs.uv2.x) * (1. + h * 2.2);
  rel += side / max(length(side), .05) * vertexInputs.uv.y * wide;
  vertexOutputs.vArc = vec4f(vertexInputs.uv, vertexInputs.uv2);
  vertexOutputs.position = uniforms.viewProjection * vec4f(uniforms.world[3].xyz + rel * length(uniforms.world[0].xyz), 1.);
}
`;

const arcFragmentWGSL = /* wgsl */ `
varying vArc: vec4f;
varying vLife: f32;
uniform eye: vec3f;
uniform time: f32;
uniform wild: f32;
uniform face: vec3f;
uniform kind: vec3f;
uniform more: vec2f;
uniform deep: vec3f;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
uniform ship: vec4f;
uniform close: vec3f;
${wgsl.noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let s = fragmentInputs.vArc.x;
  let x = fragmentInputs.vArc.y;
  let threadValue = 1. - x * x;
  let up = min(s, 1. - s);
  let run = noise3(vec3f(up * 26. - uniforms.time * 1.1, fragmentInputs.vArc.z * 31., x * 1.4 + fragmentInputs.vArc.w * 9.));
  let knots = smoothstep(.25, .8, run);
  let heat = exp(-up * 7.) * .7 + knots * .75;
  let c = mix(uniforms.corona, uniforms.core, clamp(heat * threadValue * .8, 0., 1.));
  fragmentOutputs.color = vec4f(c * threadValue * threadValue * (.22 + heat) * fragmentInputs.vLife, 1.);
}
`;
