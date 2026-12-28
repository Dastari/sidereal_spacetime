import { backgroundDepth } from "./starfield";

// Keep world and view/projection uploads separate: Babylon camera-relative binding
// can rebase these directly without inverting a combined astronomical WVP matrix.
export const surfaceVertex = /* glsl */ `
precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 viewProjection; uniform mat4 world;
varying vec3 vLocal; varying vec3 vWorld; varying vec3 vNormal; varying vec2 vUV;
void main(){vLocal=position;vWorld=(world*vec4(position,1.)).xyz;vNormal=normalize(mat3(world)*normal);vUV=uv;gl_Position=viewProjection*vec4(vWorld,1.);}
`;
/** Camera-centred directional background, independent of near/far observation clips. */
export const skyVertex = /* glsl */ `
precision highp float;attribute vec3 position;
uniform mat4 viewProjection;uniform mat4 world;varying vec3 vLocal;
void main(){vLocal=position;gl_Position=viewProjection*world*vec4(position,1.);
${backgroundDepth}
}
`;
export const noise = /* glsl */ `
float hash31(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float f=0.,a=.5;for(int i=0;i<5;i++){f+=a*noise3(p);p=p*2.03+vec3(7.2,3.7,1.4);a*=.5;}return f;}
`;
export const skyPlates = /* glsl */ `
precision highp float;varying vec3 vLocal;
uniform sampler2D nebula;uniform sampler2D nebula2;uniform vec3 tint2;uniform float gasStrength;uniform vec3 tint;
// Returns the plate UV (xy) and its seam/pole weight (z). Sampling stays at the call site:
// WebGPU GLSL (glslang) rejects sampler2D function parameters built from split texture/sampler.
vec3 skyPlate(vec3 p,vec3 core){
 vec3 right=normalize(cross(core,vec3(0.,1.,0.)));vec3 up=cross(right,core);
 float forward=dot(p,core);
 vec2 uv=vec2(dot(p,right),dot(p,up))/max(.1,forward)*.78+.5;
 uv=(floor(uv*vec2(1536.,1024.))+.5)/vec2(1536.,1024.);
 float seam=smoothstep(0.,.15,uv.x)*smoothstep(0.,.15,1.-uv.x)*smoothstep(.1,.5,forward);
 float poles=smoothstep(0.,.15,uv.y)*smoothstep(0.,.15,1.-uv.y);
 return vec3(clamp(uv,vec2(.001),vec2(.999)),seam*poles);
}
vec3 skyPictures(vec3 p){
 bool first=any(notEqual(tint,vec3(0.))),second=any(notEqual(tint2,vec3(0.)));
 if(!first&&!second)return vec3(0.);
 float blend=smoothstep(.78,.97,-p.y);
 vec3 rpg=vec3(0.),rpg2=vec3(0.),downward=vec3(0.),downward2=vec3(0.);
 // The plates use nearest sampling without mip filtering. Explicit LOD permits a per-ray branch.
 if(blend<1.){
  vec3 plate=skyPlate(p,normalize(vec3(.74,-.58,.355)));
  if(plate.z>0.){
   if(first)rpg=texture2DLodEXT(nebula,plate.xy,0.).rgb*plate.z;
   if(second)rpg2=texture2DLodEXT(nebula2,plate.xy,0.).rgb*plate.z;
  }
 }
 if(blend>0.){
  vec3 plate=skyPlate(p,normalize(vec3(-.20,-.96,-.18)));
  if(plate.z>0.){
   if(first)downward=texture2DLodEXT(nebula,plate.xy,0.).rgb*plate.z;
   if(second)downward2=texture2DLodEXT(nebula2,plate.xy,0.).rgb*plate.z;
  }
 }
 return (mix(rpg,downward,blend)*tint+mix(rpg2,downward2,blend)*tint2)*.65;
}
`;
const skyMain = /* glsl */ `
void main(){
 vec3 p=normalize(vLocal);
`;
const skyOutput = /* glsl */ `
 vec3 color=vec3(.005,.008,.028)+gas*gasStrength+skyPictures(p);
 gl_FragColor=vec4(color,1.);
}
`;
const skyGas = /* glsl */ `
 float cloud=fbm(p*4.5+seed);
 float overhead=smoothstep(.25,.85,-p.y);
 float ribbon=max(exp(-pow((p.y+.15+p.x*.45)/.36,2.))*.38, exp(-pow((p.x*.55+p.z-.05)/.38,2.))*overhead);
 vec3 gas=mix(vec3(.03,.06,.18),vec3(.24,.035,.31),smoothstep(.35,.7,cloud));
 gas*=smoothstep(.2,.72,cloud)*(.4+.6*ribbon);
 gas*=.55;
`;
export const skyFragment = /* glsl */ `
precision highp float;
uniform float seed;
${noise}
${skyPlates}
${skyMain}
${skyGas}
${skyOutput}`;
export const skyGasFragment = /* glsl */ `
precision highp float;varying vec3 vLocal;uniform float seed;
${noise}
void main(){
 vec3 p=normalize(vLocal);
 ${skyGas}
 gl_FragColor=vec4(gas,1.);
}`;
export const skyCubeFragment = /* glsl */ `
precision highp float;
uniform samplerCube skyCube;
${skyPlates}
${skyMain}
 vec3 gas=vec3(0.);
 // The gas cube has no mip chain. Implicit LOD can leave dark seams at face edges on WebGL2.
 if(gasStrength!=0.)gas=textureCubeLodEXT(skyCube,p,0.).rgb;
${skyOutput}`;
export const planetFragment = /* glsl */ `
precision highp float; varying vec3 vLocal;varying vec3 vNormal;varying vec3 vWorld;
uniform float time;uniform float seed;uniform float kind;uniform float sunIntensity;uniform vec3 primary;uniform vec3 secondary;uniform vec3 lightDirection;uniform vec3 cameraPosition;
${noise}
void main(){
 vec3 n=normalize(vNormal),p=normalize(floor(normalize(vLocal)*128.)+.5);float theta=time*.003;
 p=mat3(cos(theta),0.,sin(theta),0.,1.,0.,-sin(theta),0.,cos(theta))*p;
 vec3 q=p*3.2+seed;float terrain=fbm(q+fbm(q*1.3)*1.1);
 float fine=fbm(p*32.+seed*2.3);vec3 albedo;float rough=1.;
 if(kind<.5){
  float land=smoothstep(.48,.55,terrain);float coast=smoothstep(.465,.495,terrain);
  vec3 ocean=mix(primary*.55,primary*1.35,coast);vec3 earth=mix(secondary*.65,secondary*1.3,fine);
  albedo=mix(ocean,earth,land);rough=mix(.18,1.,land);
  float ice=smoothstep(.81,.96,abs(p.y)+terrain*.08);albedo=mix(albedo,vec3(.73,.82,.82),ice);
  float cloud=fbm(p*5.+vec3(time*.002,seed,0.));cloud=smoothstep(.57,.71,cloud)*.78;
  albedo=mix(albedo,vec3(.74,.8,.81),cloud);
 }else if(kind<1.5){
  float turbulence=fbm(vec3(p.x*7.,p.y*19.,p.z*7.)+seed);
  vec2 weather=vec2(atan(p.z,p.x),p.y);
  vec2 delta=weather-vec2(-1.55+sin(seed)*.25,-.22);
  float stormRadius=length(delta*vec2(.48,1.));
  float spiral=sin(atan(delta.y,delta.x*.48)*3.+stormRadius*70.-time*.016);
  float storm=1.-smoothstep(.08,.28,stormRadius);
  float bands=sin(p.y*54.+turbulence*8.+storm*spiral*2.);float narrow=sin(p.y*133.+turbulence*9.);
  albedo=mix(primary,secondary,smoothstep(-.55,.65,bands)*.66+max(narrow,0.)*.09);
  albedo=mix(albedo,mix(primary*1.4,vec3(.95,.28,.69),.5),smoothstep(.72,.94,sin(p.y*27.+turbulence*3.))*.7);
  albedo=mix(albedo,mix(secondary,vec3(.95,.54,.85),spiral*.5+.5),storm*.85);
  albedo*=.95+fine*.27;
 }else if(kind<2.5){
  float ridges=abs(fbm(p*10.+seed)-.48);albedo=mix(secondary,primary,smoothstep(.27,.7,terrain));
  albedo*=.72+fine*.46;albedo-=vec3(.1)*exp(-ridges*100.);
 }else{
  float plasma=noise3(p*5.5+vec3(time*.025,seed,time*.013)+noise3(p*3.+seed)*.45);
  float filament=smoothstep(.48,.58,plasma)+noise3(p*24.+seed)*.08;
  vec3 star=mix(secondary,primary,.42+plasma*.58);star*=.84+filament*.2;
  float limb=pow(max(dot(n,normalize(cameraPosition-vWorld)),0.),.24);
  gl_FragColor=vec4(star*(.7+.3*limb),1.);return;
 }
 float ndl=dot(n,normalize(lightDirection));float day=smoothstep(-.04,.48,ndl);
 albedo=floor(albedo*24.+.5)/24.;
 vec3 lit=albedo*(.09+floor(max(ndl,0.)*12.)/12.*max(0.,sunIntensity)*.68);
 vec3 viewDir=normalize(cameraPosition-vWorld);float shine=pow(max(dot(reflect(-normalize(lightDirection),n),viewDir),0.),44.);
 lit+=vec3(.48,.66,.7)*shine*(1.-rough)*day;
 gl_FragColor=vec4(lit,1.);
}
`;
export const atmosphereFragment = /* glsl */ `
precision highp float;varying vec3 vWorld;varying vec3 vNormal;
uniform vec3 cameraPosition;uniform vec3 lightDirection;uniform vec3 primary;uniform float strength;
void main(){vec3 n=normalize(vNormal);float facing=max(dot(n,normalize(cameraPosition-vWorld)),0.);float rim=pow(1.-facing,12.)*smoothstep(0.,.18,facing);float day=smoothstep(-.4,.6,dot(n,normalize(lightDirection)));gl_FragColor=vec4(primary*(.2+.8*day),rim*strength*2.0);}
`;
export const ringFragment = /* glsl */ `
precision highp float;varying vec2 vUV;uniform vec3 primary;uniform vec3 secondary;
void main(){vec2 p=(vUV-.5)*2.;float r=length(p);if(r<.62||r>1.)discard;
 float bands=.7+.18*sin(r*430.)+.09*sin(r*113.);float gap=1.-smoothstep(.015,.022,abs(r-.805));
 float alpha=smoothstep(.62,.65,r)*(1.-smoothstep(.97,1.,r))*(1.-gap*.8)*.66;
 gl_FragColor=vec4(mix(primary,secondary,.45)*bands,alpha);}
`;
export const coronaFragment = /* glsl */ `
precision highp float;varying vec2 vUV;uniform float time;uniform vec3 primary;
${noise}
void main(){vec2 p=(vUV-.5)*2.;float r=length(p);float a=atan(p.y,p.x);
 float ray=fbm(vec3(p*9.,time*.04));float angular=.7+.3*sin(a*17.+ray*4.);
 float halo=exp(-r*5.)*.28+exp(-pow((r-.45)*10.,2.))*.3;
 gl_FragColor=vec4(primary,halo*angular*(1.-smoothstep(.74,1.,r)));}
`;
export const dustFragment = /* glsl */ `
precision highp float;varying vec3 vLocal;uniform vec2 offset;uniform float density;
${noise}
void main(){vec2 p=vLocal.xz+offset;vec2 c=floor(p/2.);vec2 f=fract(p/2.);float h=hash31(vec3(c,11.));
 if(h>density*.19)discard;
 vec2 center=vec2(hash31(vec3(c,28.)),hash31(vec3(c,97.)))*.65+.175;
 float r=length((f-center)/vec2(.012,.024));float alpha=(1.-smoothstep(.2,1.,r))*.3;
 gl_FragColor=vec4(.67,.74,.72,alpha);}
`;

/** Project the star onto the billboard in world space. The vertex offset
 * uses w=0 to keep the large-world origin out of the lighting calculation. */
export const planetHaloVertex = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 viewProjection; uniform mat4 world;
uniform vec3 lightDirection; uniform float radius;
varying vec4 vLimb;
void main(){
 vec3 radial = mat3(world) * position;
 gl_Position = viewProjection * (world * vec4(position,1.));
 float scale = length(world[0].xyz);
 // The silhouette of a perspective sphere grows relative to a flat plane
 // as the camera approaches it. Expand the light profile with the limb.
 vec3 depthAxis = vec3(viewProjection[0].w,viewProjection[1].w,viewProjection[2].w);
 float fraction = scale * radius * length(depthAxis) / max(abs(gl_Position.w),.0001);
 float correction = sqrt(max(.8, 1. - fraction * fraction));
 vec3 direction = radial * (correction/(scale*radius));
 vLimb = vec4(direction, dot(direction,lightDirection));
}
`;
export const planetHaloFragment = /* glsl */ `
precision highp float;
uniform float open;
varying vec4 vLimb;
uniform vec3 primary; uniform float strength; uniform float haze; uniform float spread; uniform float within;
void main(){
 float r = length(vLimb.xyz);
 float day = smoothstep(-.74,.87,vLimb.w);
 // Project a pair of folds along the actual world-space limb. Their effect
 // fades on distant planets before they become smaller than a screen pixel.
 float plume = 0.;
 if(haze>0.) {
   vec3 folds = abs(fract(vLimb.xyz*vec3(5.1,6.3,4.8)+vLimb.yzx*3.7)-.5);
   // Break the repeated fine cells into larger pockets in dense vapour.
   vec3 drift = vLimb.zxy;
   if (haze>.9) {
     vec3 billow = abs(fract(vLimb.yzx*2.72 + vLimb.xyz*1.93)-.5);
     drift += .24 * (billow.yzx*billow + folds*folds.zxy);
     folds = mix(folds, billow,.38);
   }
   vec3 wisps = abs(fract(drift*17.3 + folds*.91 + vLimb.xyz*7.9)-.5);
   plume = smoothstep(.17,.77, dot(folds,vec3(.79,.82,-.32))+dot(wisps,vec3(.47,-.28,.6)));
 }
 float air = plume * haze * (1.-smoothstep(.012,.058,fwidth(r)));
 float height = max(0.,r - 1.) / (1.+spread*.72);
 float rim = exp2(-height*94.);
 float glow = exp2(-height*39.);
 float veil = exp2(-height*(26.-air*14.));
 // Leave room for the outer wisps even at the minimum perspective
 // correction of sqrt(.8). Low density air fades out much earlier.
 float edge = 1.-smoothstep(1.006,1.135+spread*(.038+.09*air),r);
 // While the planet comes or goes in dots, the light behind it must not shine through them.
 edge *= 1.-open*(1.-smoothstep(.95,1.,r));
 vec3 tint = mix(primary,vec3(1.),(.21+.58*day)*rim);
 float brightness = (rim*1.62 + glow*.94 + veil*(.63 + air*1.1 + spread*air*air*.71)) * mix(.38+spread*.28,1.12,day);
 // Ground of loose plates is no ball: through its gaps one would see this disc and its white rim. It has light within
 // instead, in its own colour, that ends softly behind the plates.
 tint = mix(tint,primary,within);
 brightness = mix(brightness,.62*(1.-smoothstep(.5,1.12,r))*mix(.55,1.,day),within);
 gl_FragColor = vec4(tint,edge*strength*brightness);
}
`;

// The spiral and the dust lanes are anchored to world directions. Fade the edges
// of each tangent projection before it can stretch into the opposite hemisphere.
export const orbitalSkyFragment = /* glsl */ `
precision highp float;
varying vec3 vLocal;
uniform sampler2D orion;
vec3 plate(vec3 d, vec3 axis, vec2 offset, vec2 scale) {
  vec3 right = normalize(cross(axis, vec3(0.,1.,0.)));
  vec3 up = cross(right, axis);
  float depth = dot(d, axis);
  vec2 uv = offset + scale * vec2(dot(d, right), dot(d, up)) / max(depth, .1);
  vec2 edge = smoothstep(vec2(0.), vec2(.12), min(uv, 1.-uv));
  return vec3(clamp(uv, vec2(.001), vec2(.999)), edge.x * edge.y * smoothstep(.1,.4,depth));
}
void main() {
  vec3 d = normalize(vLocal);
  vec3 spiral = plate(d, normalize(vec3(.816,-.5,.289)), vec2(.60,.45), vec2(-.67,-1.005));
  vec3 dust = plate(d, normalize(vec3(-.78,-.46,.42)), vec2(.43,.56), vec2(.53,-.795));
  vec3 haze = plate(d, normalize(vec3(.864,-.46,-.25)), vec2(.84,.68), vec2(-.52,.78));
  vec3 a = texture2D(orion, spiral.xy).rgb * spiral.z;
  vec3 b = texture2D(orion, dust.xy).rgb * dust.z;
  vec3 c = texture2D(orion, haze.xy).rgb * haze.z * smoothstep(.25,.58,haze.x);
  vec3 color = vec3(.009,.014,.055) + a*vec3(1.12,.96,1.26) + b*vec3(1.48,.48,1.15);
  color += c*vec3(.80,.36,.74);
  #ifdef ORBITAL_HDR
    color = pow(color,vec3(2.2));
  #endif
  gl_FragColor = vec4(color,1.);
}
`;
