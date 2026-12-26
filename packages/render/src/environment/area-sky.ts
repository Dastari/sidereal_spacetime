/**
 * The moving sky of an area: slow green murk with veins of light, and lightning that runs through it. It
 * lies over the sky of the system as far as the ship is in the area, so the two can mix, and is drawn only
 * then. `AREA_SKY` asks one thing: which colour lies in this direction.
 */
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { skyVertex } from "./shaders";

/** Light above this is pressed together, so that a strike never fills the picture with white. */
export const softCeiling = (from: number, press: number) => /* glsl */ `
vec3 ceiling(vec3 c){float m=max(c.r,max(c.g,c.b));return c/(1.+max(0.,m-${from.toFixed(2)})*${press.toFixed(2)});}`;

/** Colour of the moving sky in direction d. Bind it with `bindAreaSky`. */
export const AREA_SKY = /* glsl */ `
uniform sampler2D areaNoise;
uniform vec3 areaMove;     // seconds, and how far the ship has come, in turns of the picture
uniform vec4 areaBolt;     // direction of the lightning, and how bright it is
uniform vec2 areaBoltHow;  // light on the whole sky, and the dim flashes far away
uniform vec3 areaBoltHue;
${softCeiling(0.42, 1.5)}
float areaHash(float n){return fract(sin(n*127.1)*43758.5453);}
vec3 areaSky(vec3 d){
 // From above and below the picture lies flat, and at the horizon it goes on without a seam.
 vec2 p=d.xz/(abs(d.y)+.42);
 float t=areaMove.x;
 // Moved a little with the height, or what is under the horizon would be a mirror of what is over it.
 vec2 at=p*.23+d.y*vec2(.19,-.13)+areaMove.yz;
 // Big clouds bend the next smaller ones, and those the smallest: so they fold into each other.
 vec4 wide=texture2D(areaNoise,at+vec2(t*.0010,-t*.0006));
 vec2 bend=(wide.rg-.5)*.34;
 vec4 mid=texture2D(areaNoise,at*1.9+bend+vec2(-t*.0021,t*.0013)+.37);
 vec2 curl=bend*1.4+(mid.rg-.5)*.42;
 vec4 fold=texture2D(areaNoise,at*4.3+curl+vec2(t*.0026,t*.0034));
 vec4 fine=texture2D(areaNoise,at*11.-curl*1.8-vec2(t*.004,t*.0022)+.13);
 float murk=wide.r*.44+mid.g*.31+fold.r*.17+fine.r*.08;
 float body=smoothstep(.33,.66,murk);
 // Crests of the folds, and torn bright edges where a cloud ends.
 float crest=1.-abs(fold.r*2.-1.);crest*=crest*crest;
 float torn=(murk-.51)/.05;torn=exp(-torn*torn)*(.25+.75*smoothstep(.35,.75,fine.g*.6+fold.b*.5));
 float hollow=smoothstep(.62,.26,mid.r*.62+wide.g*.38);
 float breath=.8+.2*sin(t*.19+wide.g*9.);
 vec3 c=mix(vec3(.001,.012,.017),vec3(.006,.070,.056),body);
 c+=vec3(.022,.27,.115)*crest*body*breath;
 c+=vec3(.12,.66,.24)*torn*breath*.8;
 // Seen from above it is deep and dark while nothing strikes, from the helm it is a view.
 c*=(1.-.86*hollow)*mix(.64,1.,smoothstep(-.75,-.25,d.y));
 // Far flashes that light a cloud from within.
 for(int i=0;i<3;i++){
  float k=float(i),n=t*(.13+k*.021)+k*.37,cell=floor(n),ph=n-cell;
  vec2 q=p-(vec2(areaHash(cell+k*17.),areaHash(cell*1.7+k*29.+5.))-.5)*2.2;
  float glow=smoothstep(0.,.03,ph)*exp(-ph*13.)*(1.+.7*sin(ph*95.)*exp(-ph*9.));
  c+=vec3(.05,.46,.21)*glow*areaBoltHow.y*exp(-dot(q,q)*7.)*(.10+1.2*body*(1.-.6*hollow)+.8*torn);
 }
 // A strike lights the clouds round it: their crests and edges, not a round patch.
 if(areaBolt.w>.001){
  float near=max(0.,dot(d,areaBolt.xyz));
  float shape=.01+.30*body*body+.95*crest*body+1.2*torn;
  c+=areaBoltHue*areaBolt.w*(areaBoltHow.x*.05+pow(near,11.)*.75)*shape*(1.-.7*hollow);
 }
 return ceiling(c);
}
`;
export const AREA_SKY_UNIFORMS = [
  ...["areaMove", "areaBolt", "areaBoltHow", "areaBoltHue"],
];
export const areaSkyFragment = /* glsl */ `
precision highp float;
varying vec3 vLocal;
uniform float share;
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
    readonly hue: readonly [number, number, number];
  };
  /** 0 to 1: the dim flashes far away in the clouds. */
  readonly flashes?: number;
}
/** The ship's way goes round after this, so its place stays exact far out in a system. */
const TURN_M = 26_000;
/** Ten turns: each share of it that the shader reads (such as 4.3) is whole by then, so nothing jumps. */
const turn = (v: number) => (v / TURN_M) % 10;
const NONE = new Vector4();
/** Everything `AREA_SKY` reads, for any material that has it in its shader. */
export function bindAreaSky(
  m: ShaderMaterial,
  noise: BaseTexture,
  { age, x, y, bolt, flashes = 0 }: AreaSkyNow,
) {
  m.setTexture("areaNoise", noise);
  m.setVector3("areaMove", new Vector3(age % 10_000, turn(x), -turn(y)));
  m.setVector2("areaBoltHow", new Vector2(1, flashes));
  if (!bolt || bolt.light <= 0) return void m.setVector4("areaBolt", NONE);
  const { x: a, y: b, z: c } = bolt.direction;
  m.setVector4("areaBolt", new Vector4(a, b, c, bolt.light));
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
