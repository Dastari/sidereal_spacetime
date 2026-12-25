/**
 * The moving sky of an area: slow green murk with veins of light, and lightning that runs through it. It
 * lies over the sky of the system as far as the ship is in the area, so the two can mix, and is drawn only
 * then. `AREA_SKY` asks one thing: which colour lies in this direction.
 */
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { skyVertex } from "./shaders";

/** Colour of the moving sky in direction d. Bind it with `bindAreaSky`. */
export const AREA_SKY = /* glsl */ `
uniform sampler2D areaNoise;
uniform vec3 areaMove;     // seconds, and how far the ship has come, in turns of the picture
uniform vec4 areaBolt;     // direction of the lightning, and how bright it is
uniform vec4 areaBoltHow;  // seed, how far it has run 0..1, size, light on the whole sky
uniform vec3 areaBoltHue;
float areaHash(float n){return fract(sin(n*127.1)*43758.5453);}
float areaWave(float x,float s){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(areaHash(i+s),areaHash(i+1.+s),f)-.5;}
/** A jagged way along x. */
float areaWay(float x,float s){return areaWave(x*3.,s)*.34+areaWave(x*9.,s+7.)*.13+areaWave(x*27.,s+19.)*.055+areaWave(x*71.,s+31.)*.02;}
float areaCrack(vec2 q,float s,float run){
 float light=0.;
 // One long crack, and five that leave it.
 float d=abs(q.y-areaWay(q.x,s)),w=.0035*(1.2-abs(q.x));
 float on=step(-1.,q.x)*step(q.x,mix(-1.,1.,run));
 light+=on*(smoothstep(w*2.,0.,d)*1.6+exp(-d*26.)*.42);
 for(int i=0;i<5;i++){
  float k=float(i),x0=-.75+k*.33+areaHash(s+k*3.7)*.2,side=areaHash(s+k*9.1)<.5?-1.:1.;
  float u=q.x-x0,l=.28+.5*areaHash(s+k*5.3),steep=side*(.45+.9*areaHash(s+k*2.9));
  if(u<0.||u>l)continue;
  float y=areaWay(x0,s)+u*steep+areaWay(q.x*1.7+k*11.,s+k*41.)*.55*smoothstep(0.,.1,u);
  float e=abs(q.y-y),fade=(1.-u/l);
  light+=step(x0+u,mix(-1.,1.,run))*fade*(smoothstep(.005*fade+.0015,0.,e)*1.1+exp(-e*42.)*.2);
 }
 return light;
}
vec3 areaSky(vec3 d){
 // From above and below the picture lies flat; at the horizon it goes on without a seam.
 vec2 p=d.xz/(abs(d.y)+.42);
 float t=areaMove.x;
 vec2 at=p*.31+areaMove.yz;
 vec4 far=texture2D(areaNoise,at+vec2(t*.0011,-t*.0007));
 vec2 bend=(far.rg-.5)*.16;
 vec4 mid=texture2D(areaNoise,at*2.3+bend+vec2(-t*.0024,t*.0016)+.37);
 vec4 fine=texture2D(areaNoise,at*6.7-bend*1.7+vec2(t*.003,t*.0041));
 float murk=far.r*.55+mid.g*.33+fine.r*.12;
 float open=smoothstep(.36,.78,murk);
 // Black cloud in front of it, which moves the other way.
 vec4 front=texture2D(areaNoise,p*.47-bend+areaMove.yz*1.8+vec2(-t*.0031,-t*.0012)+.61);
 float shade=smoothstep(.38,.74,front.r*.72+fine.g*.28);
 float vein=pow(clamp(mid.b*.7+fine.b*.45,0.,1.),7.)*open;
 float breath=.75+.25*sin(t*.21+far.g*9.);
 vec3 c=vec3(.003,.013,.010)+vec3(.006,.105,.050)*open+vec3(.055,.36,.10)*open*open*breath*.62;
 c+=vec3(.30,.95,.36)*vein*breath*.55;
 c*=1.-.86*shade;
 // Lightning behind the clouds lights them from within, and its cracks are seen between them.
 if(areaBolt.w>.001){
  float near=max(0.,dot(d,areaBolt.xyz));
  float glow=pow(near,mix(14.,5.,areaBoltHow.z));
  c+=areaBoltHue*areaBolt.w*(areaBoltHow.w*.10+glow*(.20+.9*open))*(1.-.62*shade);
  vec3 side=normalize(cross(areaBolt.xyz,vec3(areaHash(areaBoltHow.x)-.5,.13,areaHash(areaBoltHow.x+3.)-.5)));
  vec3 over=cross(side,areaBolt.xyz);
  vec2 q=vec2(dot(d,side),dot(d,over))/max(.05,near)/areaBoltHow.z;
  if(near>.2&&abs(q.x)<1.&&abs(q.y)<1.2)
   c+=mix(areaBoltHue,vec3(1.),.45)*areaCrack(q,areaBoltHow.x,areaBoltHow.y)*areaBolt.w*(1.-.7*shade)*(1.-smoothstep(.8,1.,abs(q.x)));
 }
 return c;
}
`;
export const AREA_SKY_UNIFORMS = [
  ...["areaMove", "areaBolt", "areaBoltHow", "areaBoltHue"],
];
export const areaSkyFragment = /* glsl */ `
precision highp float;varying vec3 vLocal;uniform float share;
${AREA_SKY}
void main(){
 vec3 c=areaSky(normalize(vLocal));
 // Half a step of grain keeps the dark parts free of bands.
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(c+grain/255.,share);
}`;

export interface AreaSkyNow {
  /** Seconds. */
  readonly age: number;
  /** The ship in the system, metres. */
  readonly x: number;
  readonly y: number;
  readonly bolt?: {
    /** From the camera to it. */
    readonly direction: Vector3;
    /** 0 to 1. */
    readonly light: number;
    /** 0 to 1: how much of the way it has run. */
    readonly run: number;
    readonly seed: number;
    /** Size on the sky, about in radians. */
    readonly size: number;
    readonly hue: readonly [number, number, number];
  };
}
/** The ship's way goes round after this, so its place stays exact far out in a system. */
const TURN_M = 26_000;
const turn = (v: number) => (v / TURN_M) % 1;
const NONE = new Vector4();
/** Everything `AREA_SKY` reads, for any material that has it in its shader. */
export function bindAreaSky(
  m: ShaderMaterial,
  noise: BaseTexture,
  { age, x, y, bolt }: AreaSkyNow,
) {
  m.setTexture("areaNoise", noise);
  m.setVector3("areaMove", new Vector3(age % 10_000, turn(x), -turn(y)));
  if (!bolt || bolt.light <= 0) return void m.setVector4("areaBolt", NONE);
  const { x: a, y: b, z: c } = bolt.direction;
  m.setVector4("areaBolt", new Vector4(a, b, c, bolt.light));
  m.setVector4(
    "areaBoltHow",
    new Vector4(bolt.seed % 1000, bolt.run, bolt.size, 1),
  );
  m.setVector3("areaBoltHue", Vector3.FromArray(bolt.hue));
}

/** Drawn over the stars and under everything else that is clear. */
export const AREA_SKY_ORDER = -2;
export function createAreaSky(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const mesh = CreateSphere(
    "area-sky",
    { diameter: 1200, segments: 16, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  setMeshRole(mesh, "environment");
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.alphaIndex = AREA_SKY_ORDER;
  const material = new ShaderMaterial(
    "area-sky",
    scene,
    { vertexSource: skyVertex, fragmentSource: areaSkyFragment },
    {
      attributes: ["position"],
      uniforms: ["world", "viewProjection", "share", ...AREA_SKY_UNIFORMS],
      samplers: ["areaNoise"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  mesh.material = material;
  mesh.setEnabled(false);
  bindAreaSky(material, noise, { age: 0, x: 0, y: 0 });
  material.setVector4("areaBoltHow", NONE);
  material.setVector3("areaBoltHue", Vector3.Zero());
  material.setFloat("share", 0);
  return {
    mesh,
    ready: () => material.isReady(mesh),
    /** `share` 0 to 1. */
    update(share: number, camera: Vector3, now: AreaSkyNow) {
      mesh.setEnabled(share > 0.001);
      if (share <= 0.001) return;
      mesh.position.copyFrom(camera);
      material.setFloat("share", Math.min(1, share));
      bindAreaSky(material, noise, now);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
