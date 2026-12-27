import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { StarLook } from "@sidereal/content/stars";
import { AREA_SKY, AREA_SKY_UNIFORMS } from "./area-sky";
import { noise, skyPlates } from "./shaders";
import {
  nearest,
  planeFor,
  quadVertex,
  type StarPart,
  type StarSky,
} from "./stellar-parts";

/** How far it bends the light, in radii of the dark disc. */
export const LENS_REACH = 5.4;
const REACH = LENS_REACH.toFixed(1);
/** Lengths in the shader are in horizons: the dark disc that is seen is 2.6 of them. */
const SEEN = "2.6";

/** The pictures of the sky, read without slopes: a browser refuses those after `discard`. */
const lensSky = skyPlates
  .replace("varying vec3 vLocal;", "")
  .replace(/texture2D\((\w+),([\w.]+)\)/g, "texture2DLodEXT($1,$2,0.)");
// Branches and discarded rays make implicit texture derivatives invalid on WebGPU.
const lensArea = AREA_SKY.replace(
  "vec3 areaSky(vec3 d){",
  `
vec4 lensSample(vec2 uv){return texture2DLodEXT(areaNoise,uv,0.);}
vec3 areaSky(vec3 d){`,
).replaceAll("texture2D(areaNoise,", "lensSample(");
const fragment = (sky: boolean, cube: boolean) => /* glsl */ `
${lensSky}
${sky ? "uniform float areaShare;\n" + lensArea : ""}
${cube ? "uniform samplerCube skyCube;" : ""}
varying vec3 vRel;
uniform vec3 eye;
uniform float time;
uniform vec3 axis;
uniform vec3 deep;
uniform vec3 body;
uniform vec3 core;
${noise}${nearest}
/** The sky in a direction, with stars of its own: those of the real sky lie behind this picture. */
vec3 behind(vec3 d){
 ${sky ? "" : "return vec3(0.);"}
 vec3 c=vec3(.005,.008,.028)+skyPictures(d);
 ${cube ? "c+=textureCubeLodEXT(skyCube,d,0.).rgb*gasStrength;" : ""}
 ${sky ? "if(areaShare>.001)c=mix(c,areaSky(d),areaShare);" : ""}
 vec3 g=d*46.,i=floor(g);
 float h=hash31(i+3.1);
 if(h>.72){
  vec3 at=normalize(i+.3+.4*vec3(hash31(i+11.7),hash31(i+23.9),hash31(i+41.3)));
  float r=length(d-at)/(.0007+.0012*pow(hash31(i+57.),3.));
  c+=mix(vec3(1.,.8,.6),vec3(.7,.83,1.),hash31(i+71.))*exp(-r*r*1.4)*(.5+.7*hash31(i+83.));
 }
 return c;
}
/** The matter that turns round it: r from the middle, p in the plane, v the way the light goes. */
vec4 ring(vec3 p,float r,vec3 v){
 float in_=smoothstep(2.7,3.5,r),out_=1.-smoothstep(5.8,9.6,r);
 // Closer in it turns faster. Two pictures of it take turns, so that it never winds up.
 float speed=2.3/(r*sqrt(r));
 vec3 u=normalize(cross(axis,vec3(.31,.17,.94)));vec3 w=cross(axis,u);
 float a=atan(dot(p,w),dot(p,u));
 float t=time*.22,f=fract(t),streaks=0.;
 for(int k=0;k<2;k++){
  float part=k==0?f:fract(t+.5),seed=floor(k==0?t:t+.5)*7.3+float(k)*31.;
  float b=a-speed*(part-.5)*9.;
  vec3 q=vec3(cos(b)*r*.42,sin(b)*r*.42,r*2.1+seed);
  float s=noise3(q)*.5+noise3(q*vec3(2.1,2.1,3.7)+5.)*.32+noise3(q*vec3(4.3,4.3,9.)+9.)*.18;
  streaks+=s*(1.-abs(part*2.-1.));
 }
 float gap=smoothstep(.22,.62,streaks);
 float heat=pow(3.2/r,1.5);
 // What comes towards the eye is brighter, what goes away is darker.
 vec3 way=normalize(cross(axis,p));
 float beam=1./(1.-.52*sqrt(3./max(r,3.))*dot(way,-v));
 beam=beam*beam*beam*.52;
 float light=heat*beam*(.1+1.7*gap);
 // The bright side keeps its streaks.
 light/=1.+light*.42;
 vec3 c=mix(deep,body,smoothstep(.05,.55,light));
 c=mix(c,core,smoothstep(.62,1.55,light)*.85);
 return vec4(c*min(.42+light*1.1,1.5),in_*out_*clamp(.24+gap*.95,0.,1.));
}
void main(){
 vec4 n=nearest(eye,vRel);
 if(n.w>${REACH})discard;
 vec3 d=normalize(vRel-eye),o=eye*${SEEN};
 float far=${REACH}*${SEEN};
 if(n.w>3.9){
  // Beside the ring the way is hardly bent and can be written down: half of the picture costs nothing.
  float wide=n.w*${SEEN};
  float turn=(2./wide+2.95/(wide*wide))*sqrt(max(0.,1.-wide*wide/(far*far)));
  vec3 off=normalize(d-n.xyz*turn);
  gl_FragColor=vec4(behind(normalize(mix(off,d,smoothstep(${REACH}*.45,${REACH}*.97,n.w)))),1.);
  return;
 }
 // From the edge of the space that it bends, or from the camera inside it.
 float b=dot(o,d),k=b*b-dot(o,o)+far*far;
 vec3 p=o+d*max(0.,-b-sqrt(max(k,0.))),v=d;
 vec3 h=cross(p,v);float h2=dot(h,h);
 vec3 light=vec3(0.);float through=1.;bool gone=false;
 float side=dot(p,axis);
 for(int i=0;i<72;i++){
  float r2=dot(p,p),r=sqrt(r2);
  if(r<1.02){gone=true;break;}
  if(r>far*1.02&&dot(p,v)>0.)break;
  float step_=clamp(r*.16,.07,1.3);
  // Thin steps where the ring is crossed.
  step_=min(step_,max(.09,abs(side)*.55+.05));
  v+=-1.5*h2*p/(r2*r2*r)*step_;
  vec3 to=p+v*step_;
  float now=dot(to,axis);
  if(side*now<0.){
   vec3 hit=mix(p,to,side/(side-now));float hr=length(hit);
   if(hr>2.6&&hr<9.8){vec4 m=ring(hit,hr,normalize(v));light+=m.rgb*m.a*through;through*=1.-m.a;}
  }
  side=now;p=to;
  if(through<.02)break;
 }
 // Towards the edge of the picture the light bends less and less, so that it meets the real sky.
 vec3 out_=normalize(mix(d,normalize(v),1.-smoothstep(${REACH}*.45,${REACH}*.97,n.w)));
 vec3 c=light+(gone?vec3(0.):behind(out_)*through);
 // The thin ring of light that went round it once.
 c+=mix(body,core,.5)*exp(-pow((n.w-1.02)*22.,2.))*.6*through;
 gl_FragColor=vec4(c,1.);
}`;

/** A black hole: a dark disc, the ring of hot matter round it, bent over and under the disc, and the
 * bent sky. One plane whose shader follows the light backwards. */
export function createBlackHole(
  scene: Scene,
  name: string,
  look: StarLook,
  options: { radius: number; sky?: StarSky },
): StarPart {
  const root = new TransformNode(`${name}:turns`, scene),
    plane = CreatePlane(`${name}:lens`, { size: LENS_REACH * 2 }, scene),
    cube = options.sky?.cube?.();
  plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
  const material = new ShaderMaterial(
    `${name}:lens-material`,
    scene,
    {
      vertexSource: quadVertex,
      fragmentSource: fragment(!!options.sky, !!cube),
    },
    {
      attributes: ["position"],
      uniforms: [
        ...["world", "viewProjection", "radius", "eye", "time", "axis"],
        ...(options.sky ? ["areaShare", ...AREA_SKY_UNIFORMS] : []),
        ...["deep", "body", "core", "tint", "tint2", "gasStrength"],
      ],
      samplers: [
        "nebula",
        "nebula2",
        ...(options.sky ? ["areaNoise"] : []),
        ...(cube ? ["skyCube"] : []),
      ],
    },
  );
  // Seen from above, where the ships fly, the ring is nearly on edge: that is where it shows its arch.
  material.setVector3("axis", new Vector3(-0.35, 0.27, 0.9).normalize());
  material.setFloat("radius", options.radius);
  material.backFaceCulling = false;
  for (const c of ["deep", "body", "core"] as const)
    material.setVector3(c, Vector3.FromArray(look[c]));
  if (cube) material.setTexture("skyCube", cube);
  options.sky?.bind(material);
  plane.material = material;
  return {
    root,
    meshes: [plane],
    materials: [material],
    update(time, eye) {
      plane.scaling.setAll(planeFor(LENS_REACH, eye));
      options.sky?.bind(material);
      material.setFloat("time", time);
      material.setVector3("eye", eye);
    },
  };
}
