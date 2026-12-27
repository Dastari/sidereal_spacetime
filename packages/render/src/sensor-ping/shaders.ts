/** The shaders of a sensor ping. What they do together is told in `index.ts`. */
import "@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/instancesVertex";
import { MOST_PINGS } from "./wave";

/** The things that answer, as numbers: which way a surface looks, how far it is, and in the last one its look,
 * the block it belongs to and its fine lines. */
export const answerShader = {
  vertexSource: /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
#include<instancesDeclaration>
uniform mat4 viewProjection;
varying vec3 vOwn;
varying vec3 vOwnNormal;
varying vec3 vNormal;
varying float vFar;
void main(){
#include<instancesVertex>
 vec3 way=normalize(finalWorld[0].xyz);
 float size=length(finalWorld[0].xyz);
 // How much of it is there (appear-fade.ts). Of two models that take turns the one that shows more answers.
 float faded=abs(finalWorld[3][3]-1.);
 float whole=faded<.0000001||faded>.0000078?1.:0.;
 vec4 at=finalWorld*vec4(position,1.);
 gl_Position=whole>0.?viewProjection*vec4(at.xyz,1.):vec4(2.,2.,2.,1.);
 vOwn=position*size;
 vOwnNormal=normal;
 vNormal=mat3(finalWorld)*normal;
 vFar=gl_Position.w;
}`,
  fragmentSource: /* glsl */ `
precision highp float;
varying vec3 vOwn;
varying vec3 vOwnNormal;
varying vec3 vNormal;
varying float vFar;
uniform vec4 look; // which one, size of a pixel at one metre
float hash(vec3 p){
 p=fract(p*.1031);
 p+=dot(p,p.zyx+31.32);
 return fract((p.x+p.y)*p.z);
}
void main(){
 vec3 n=vNormal;
 float l=length(n);
 n=l>.0001?n/l:vec3(0.,1.,0.);
 // Blocks and lines belong to the thing. From further away they are larger, always about as large in the picture.
 float step_=exp2(ceil(log2(max(.03,vFar*look.y*6.))));
 float block=hash(floor(vOwn/step_+.013));
 vec3 axis=abs(vOwnNormal);
 float run=axis.y>max(axis.x,axis.z)?vOwn.x+vOwn.z*.25:vOwn.y;
 float fine=pow(.5+.5*cos(run*6.28318/step_),4.);
 n/=abs(n.x)+abs(n.y)+abs(n.z);
 vec2 flat_=n.y>=0.?n.xz:(1.-abs(n.zx))*vec2(n.x>=0.?1.:-1.,n.z>=0.?1.:-1.);
 gl_FragColor=vec4(flat_,vFar,look.x*256.+floor(block*15.99)*16.+floor(fine*15.99));
}`,
};

/** The hologram, over the whole picture once: it stands at the depth of the thing it belongs to, so everything that
 * is in front of that covers it, walls and roofs of the own ship too. */
export const hologramShader = {
  vertexSource: /* glsl */ `
precision highp float;
attribute vec3 position;
varying vec2 vUV;
void main(){
 vUV=position.xy*.5+.5;
 gl_Position=vec4(position.xy,0.,1.);
}`,
  fragmentSource: /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D answers;
uniform vec3 eye;
uniform vec3 ahead;
uniform vec3 right;
uniform vec3 up;
uniform vec4 pixel;   // size of a pixel of the answers, and of the picture at one metre
uniform vec4 depthOf; // from metres to depth
uniform vec4 pings[${MOST_PINGS}]; // where it was sent, from the ship, its front, how far it goes
uniform vec4 when[${MOST_PINGS}]; // seconds since it was sent, of its whole way, how the front gains speed
uniform vec4 holds[${MOST_PINGS}]; // nothing, seconds that things hold it, light, 1 if it sees through fog
uniform float count;
uniform vec3 hue;
uniform vec4 fogAt;   // where fog begins and ends to hide, how much of it, calm
uniform vec4 marks[8]; // colour of a look and what sort of lines it has
vec4 read(vec2 uv){return texture2DLodEXT(answers,uv,0.);}
vec3 facing(vec2 f){
 vec3 n=vec3(f.x,1.-abs(f.x)-abs(f.y),f.y);
 float t=max(-n.y,0.);
 n.x+=n.x>=0.?-t:t;n.z+=n.z>=0.?-t:t;
 return normalize(n);
}
void main(){
 vec4 here=read(vUV);
 if(here.z<=.05)discard;
 vec2 at=vUV*2.-1.;
 vec3 ray=ahead+right*at.x+up*at.y;
 vec3 p=eye+ray*here.z;
 vec3 n=facing(here.xy);
 float code=floor(here.w+.5),look=floor(code/256.);
 code-=look*256.;
 float block=floor(code/16.)/15.,fine=mod(code,16.)/15.;
 vec4 mark=marks[int(look)];
 // Which part of the way the front has gone since it was here, and how much of the thing stands in fog.
 float len=length(p.xz);
 float hidden=smoothstep(fogAt.x,fogAt.y,len)*fogAt.z;
 float shown=0.,flash=0.,left=0.;
 for(int i=0;i<${MOST_PINGS};i++){
  if(float(i)>=count)break;
  float way=length(p.xz-pings[i].xy);
  if(way>pings[i].w)continue;
  float since=when[i].x-when[i].y*pow(max(way,.01)/pings[i].w,when[i].z);
  if(since<=0.)continue;
  float t=since/holds[i].y;
  // It comes in blocks, and goes in blocks.
  float is=step(block,since*7.)*step(smoothstep(.52,1.,t),block*.96+.02);
  float see=mix(1.,holds[i].w*(1.-step(4.5,mark.w)),hidden);
  is*=holds[i].z*see;
  shown=max(shown,is*(1.-.35*t));
  flash=max(flash,is*exp(-since*mix(5.,2.2,fogAt.w)));
  left=max(left,is*smoothstep(.45,.6,t));
 }
 if(shown<.004)discard;
 // Edges: where a surface turns, or where there is a step to what lies behind. Second difference of 1/distance:
 // nothing on a flat surface, however it lies.
 vec2 e=pixel.xy;
 vec4 a=read(vUV-vec2(e.x,0.)),b=read(vUV+vec2(e.x,0.)),c=read(vUV-vec2(0.,e.y)),d=read(vUV+vec2(0.,e.y));
 vec4 near=vec4(a.z,b.z,c.z,d.z);
 vec4 inv=vec4(greaterThan(near,vec4(.05)))/max(near,vec4(.05));
 float own=1./here.z;
 float bend=max(abs(inv.x+inv.y-2.*own),abs(inv.z+inv.w-2.*own))*here.z;
 float dent=smoothstep(.006,.03,bend)*step(0.,2.*own-min(inv.x+inv.y,inv.z+inv.w));
 float turn=0.;
 turn=max(turn,a.z>.05?1.-dot(n,facing(a.xy)):0.);
 turn=max(turn,b.z>.05?1.-dot(n,facing(b.xy)):0.);
 turn=max(turn,c.z>.05?1.-dot(n,facing(c.xy)):0.);
 turn=max(turn,d.z>.05?1.-dot(n,facing(d.xy)):0.);
 float rim=1.-abs(dot(n,normalize(ray)));
 float line=max(dent,smoothstep(.05,.3,turn)*.8);
 // Kinds: 0 rock, thin lines. 1 ship, strong lines. 2 station, lines and a wide grid. 3 wreck, broken lines.
 // 4 what is worth something, filled. Those from 5 on are the same, but fog hides them for good.
 float kind=mark.w>=4.5?mark.w-5.:mark.w;
 if(kind>.5&&kind<1.5)line*=1.25;
 else if(kind>2.5&&kind<3.5)line*=.3+.95*step(.42,block);
 else if(kind<.5)line*=.85;
 // Close by only the edges are lit. Far away, and in the fog, all of it is a hologram.
 float whole=max(smoothstep(70.,330.,len)*.8,hidden);
 if(kind>3.5&&kind<4.5)whole=max(whole,.75);
 float key=.5+.5*clamp(dot(n,normalize(vec3(-.5,.7,.5))),0.,1.);
 float face=(.10+.30*key+.20*fine+.12*block+.35*rim*rim*rim)*mix(.13,1.,whole);
 vec3 tint=mix(hue,mark.rgb,step(.01,dot(mark.rgb,vec3(1.))));
 vec3 light=tint*face*1.05+mix(tint,vec3(1.),.38)*line*mix(.75,1.15,whole);
 light+=mix(tint,vec3(1.),.3)*flash*(.16+.5*line+.25*fine)*mix(1.,.45,fogAt.w);
 // Blocks that are about to go are brighter, one by one.
 light*=1.+left*.5*step(.7,block);
 float cover=clamp(.62*whole*(.45+.55*key)+.5*line,0.,.86);
 light=light/(1.+max(max(light.r,light.g),light.b)*.32);
 gl_FragColor=vec4(light*shown,cover*shown);
 // A little nearer than the thing itself, more where it is seen from the side.
 float far=here.z*(1.-.004-pixel.w*3./max(.12,1.-rim))-.12;
 gl_FragDepthEXT=clamp((depthOf.x+depthOf.y/max(.1,far))*depthOf.z+depthOf.w,0.,1.);
}`,
};

/** How far the hull reaches from its middle in a direction, as an ellipse round it. `along`: the bow is 1. */
const HULL = /* glsl */ `
float reach(vec4 hull,float along){
 float a=along*along;
 return 1.2*hull.x*hull.y/sqrt(max(.01,hull.y*hull.y*a+hull.x*hull.x*(1.-a)));
}`;

/** The front itself: a thin bright ring in the plane of the ships with a veil behind it, and a low curtain on it that
 * is seen from the helm. */
export const frontShader = {
  vertexSource: /* glsl */ `
precision highp float;
attribute vec3 position; // on the ring: where, how high. On the sheet: a corner
attribute vec2 uv;       // which ping, 1 for the curtain
uniform mat4 world; // of a mesh that stands at 0, the camera is the middle of all that is drawn
uniform mat4 viewProjection;
uniform vec4 pings[${MOST_PINGS}];
uniform vec4 holds[${MOST_PINGS}];
uniform vec4 hull[${MOST_PINGS}]; // half its length and width, its bow
varying vec2 vAt;
varying vec3 vRing; // which one, curtain, height
varying vec3 vPlace;
${HULL}
void main(){
 int i=int(uv.x+.5);
 vec4 ping=pings[i];
 float high=2.5+ping.z*.05;
 // Along the bow the ring begins at the ends of the ship.
 vec2 bow=hull[i].zw,flat_=position.xz;
 float hug=reach(hull[i],dot(flat_,bow))*(1.-smoothstep(0.,hull[i].x*5.+1.,ping.z));
 vec2 on=uv.y>.5?flat_*(ping.z+hug):flat_*(ping.z*1.02+hull[i].x*2.+6.);
 vAt=on;
 vRing=vec3(uv.x,uv.y,position.y);
 vPlace=vec3(ping.x+on.x,uv.y>.5?(position.y-.35)*high:0.,ping.y+on.y);
 gl_Position=holds[i].z>.001?viewProjection*world*vec4(vPlace,1.):vec4(2.,2.,2.,1.);
}`,
  fragmentSource: /* glsl */ `
precision highp float;
varying vec2 vAt;
varying vec3 vRing;
varying vec3 vPlace;
uniform vec4 pings[${MOST_PINGS}];
uniform vec4 holds[${MOST_PINGS}];
uniform vec4 hull[${MOST_PINGS}];
uniform vec3 hue;
uniform vec4 how; // plain, calm, size of a pixel at one metre
uniform vec3 eye;
${HULL}
float hash(vec2 p){
 vec3 q=fract(vec3(p.xyx)*.1031);
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
void main(){
 int i=int(vRing.x+.5);
 vec4 ping=pings[i];
 float light=holds[i].z;
 vec3 white=mix(hue,vec3(1.),.55);
 float turn=atan(vAt.y,vAt.x);
 float px=length(vPlace-eye)*how.z;
 if(vRing.y>.5){
  float h=vRing.z;
  float a=pow(1.-h,2.2)*smoothstep(0.,.12,h)*.42;
  float teeth=how.x>.5?1.:.55+.45*step(.35,hash(vec2(floor(turn*max(24.,ping.z*.9)),floor(h*7.))));
  a*=teeth*light*mix(1.,.6,how.y);
  if(a<.003)discard;
  gl_FragColor=vec4(mix(hue,white,.4)*a,a*.25);
  return;
 }
 float r=length(vAt);
 vec2 bow=hull[i].zw;
 float along=dot(vAt,bow)/max(r,.01);
 float hug=reach(hull[i],along)*(1.-smoothstep(0.,hull[i].x*5.+1.,ping.z));
 float x=r-ping.z-hug;
 float wide=max(px*1.1,.35+ping.z*.0022);
 float ring=exp(-x*x/(wide*wide));
 float tail=0.;
 if(x<0.){
  float reach=7.+ping.z*.085;
  tail=exp(x/reach)*.15;
  if(how.x<.5){
   // Fine rings run after the front, and the veil breaks up into blocks.
   float cell=exp2(ceil(log2(max(.5,px*7.))));
   float blocks=.45+.75*hash(floor((vPlace.xz-ping.xy)/cell));
   float fine=pow(.5+.5*cos(x*6.28318/(cell*1.6)),6.)*(1.-smoothstep(.0,3.2*reach,-x));
   tail=tail*blocks+fine*.10*exp(x/reach);
  }
 }
 float a=(ring*.95*mix(1.,.6,how.y)+tail)*light;
 if(a<.003)discard;
 gl_FragColor=vec4(mix(hue,white,ring)*a,a*.35);
}`,
};
