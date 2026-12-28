import "@babylonjs/core/ShadersWGSL/ShadersInclude/instancesDeclaration";
import "@babylonjs/core/ShadersWGSL/ShadersInclude/instancesVertex";
/** The shaders of a sensor ping. What they do together is told in `index.ts`. */
import "@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/instancesVertex";
import { MOST_PINGS } from "./wave";

/** Enemies in sight with their own colour, the nearest ones. */
export const MOST_FOES = 8;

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
uniform vec4 foes[${MOST_FOES}]; // enemies: where, how far round it
uniform vec4 marks[8]; // colour of a look and what sort of lines it has
vec4 read(vec2 uv){return texture2DLodEXT(answers,uv,0.);}
vec3 facing(vec2 f){
 vec3 n=vec3(f.x,1.-abs(f.x)-abs(f.y),f.y);
 float t=max(-n.y,0.);
 n.x+=n.x>=0.?-t:t;n.z+=n.z>=0.?-t:t;
 return normalize(n);
}
vec4 over(vec4 z){return step(vec4(.05),z)/max(z,vec4(.05));}
/** How far a surface turns between two places. Next to nothing it is the outline that counts. */
float turn(vec4 a,vec4 b,vec3 na,vec3 nb){return a.z>.05&&b.z>.05?1.-dot(na,nb):0.;}
void main(){
 vec4 here=read(vUV);
 if(here.z<=.05)discard;
 vec2 at=vUV*2.-1.;
 vec3 ray=ahead+right*at.x+up*at.y;
 vec3 p=eye+ray*here.z;
 vec3 n=facing(here.xy);
 float code=floor(here.w+.5),look=floor(code/256.);
 float block=floor(mod(code,256.)/16.)/15.;
 vec4 mark=marks[int(look)];
 // Kinds: 0 rock, thin lines. 1 ship, strong lines. 2 station, lines and a wide grid. 3 wreck, broken lines.
 // 4 what is worth something, filled. 5 scenery far below, faint. Those from 8 on are hidden by fog for good.
 float kind=mark.w>=7.5?mark.w-8.:mark.w;
 // Which part of the way the front has gone since it was here, and how much of the thing stands in fog.
 float len=length(p.xz);
 float hidden=smoothstep(fogAt.x,fogAt.y,len)*fogAt.z;
 // A thing lights up when the ring passes it in the picture. The ring runs in the plane of the ships, and what is
 // higher or lower is seen beside its true place. Along the plane all of it comes together at the horizon.
 float level=1.-smoothstep(.15,.5,-ahead.y);
 vec2 ground=ray.y<-.0005&&eye.y>0.?(eye-ray*(eye.y/ray.y)).xz:vec2(1.e6);
 float shown=0.,flash=0.,left=0.;
 for(int i=0;i<${MOST_PINGS};i++){
  if(float(i)>=count)break;
  float way=length(p.xz-pings[i].xy);
  if(way>pings[i].w)continue;
  float seen=length(ground-pings[i].xy);
  seen=mix(clamp(seen,way*.7,way*1.15+10.),min(min(seen,way),70.+.12*way),level);
  // Far below it comes later, over the longer way.
  if(kind>4.5){float deep=length(vec3(p.xz-pings[i].xy,p.y));seen=mix(deep,min(deep,70.+.12*deep),level);}
  float since=when[i].x-when[i].y*pow(max(seen,.01)/pings[i].w,when[i].z);
  if(since<=0.)continue;
  float t=since/holds[i].y;
  // It comes in blocks, and goes in blocks.
  float is=step(block,since*7.)*step(smoothstep(.52,1.,t),block*.96+.02);
  float see=mix(1.,holds[i].w*(1.-step(7.5,mark.w)),hidden);
  is*=holds[i].z*see;
  shown=max(shown,is*(1.-.35*t));
  flash=max(flash,is*exp(-since*mix(5.,2.2,fogAt.w)));
  left=max(left,is*smoothstep(.45,.6,t));
 }
 if(shown<.004)discard;
 // Only what is an edge at this size in the picture: both sides of it go on for some points. A rivet or a plate
 // that is a point or two wide is none, and the faces are lit as if they were not there.
 vec2 e=pixel.xy;
 vec4 a=read(vUV-vec2(e.x,0.)),b=read(vUV+vec2(e.x,0.)),c=read(vUV-vec2(0.,e.y)),d=read(vUV+vec2(0.,e.y));
 vec4 a2=read(vUV-vec2(2.*e.x,0.)),b2=read(vUV+vec2(2.*e.x,0.)),c2=read(vUV-vec2(0.,2.*e.y)),d2=read(vUV+vec2(0.,2.*e.y));
 vec4 a4=read(vUV-vec2(4.*e.x,0.)),b4=read(vUV+vec2(4.*e.x,0.)),c4=read(vUV-vec2(0.,4.*e.y)),d4=read(vUV+vec2(0.,4.*e.y));
 vec4 near=vec4(a.z,b.z,c.z,d.z),wide=vec4(a2.z,b2.z,c2.z,d2.z);
 vec4 one=over(near),two=over(wide),four=over(vec4(a4.z,b4.z,c4.z,d4.z));
 float own=1./here.z;
 // Steps, by 1/distance: nothing on a flat surface, however it lies. As metres, against the size of a point.
 vec2 gone=min(min(abs((one.xz-one.yw)-(two.xz-one.xz)-(one.yw-two.yw)),abs(two.xz-two.yw)),abs(one.xz-one.yw));
 // On all that was built a step is still there a little further on. Struts close together are none.
 if(kind>.5&&kind<4.5)gone=min(gone,abs(four.xz-four.yw)*1.5);
 vec2 mine=step(max(one.xz,one.yw)-own,gone*.5);
 // One step between two calm sides is an edge. Many in a row are small things, and they would only be noise.
 vec2 busy=abs((two.xz-one.xz)-(one.yw-two.yw));
 if(kind>.5&&kind<4.5)busy=max(busy,abs((four.xz-two.xz)-(two.yw-four.yw)));
 busy/=max(gone,vec2(1.e-7));
 mine*=1.-smoothstep(vec2(.25),vec2(.6),busy);
 float big=max(gone.x*mine.x,gone.y*mine.y)*here.z*here.z;
 float dent=smoothstep(1.,2.,big/max(.4,4.*pixel.w*here.z));
 // The outline against the empty space behind, two points wide. A gap between two plates is none.
 vec4 is1=step(vec4(.05),near),is2=step(vec4(.05),wide),is4=step(vec4(.05),vec4(a4.z,b4.z,c4.z,d4.z));
 vec4 open=(1.-is2)*(1.-is4)*is1.yxwz;
 float outline=max(max(open.x*mix(1.,.55,is1.x),open.y*mix(1.,.55,is1.y)),max(open.z*mix(1.,.55,is1.z),open.w*mix(1.,.55,is1.w)));
 vec3 na=facing(a.xy),nb=facing(b.xy),nc=facing(c.xy),nd=facing(d.xy);
 vec3 na2=facing(a2.xy),nb2=facing(b2.xy),nc2=facing(c2.xy),nd2=facing(d2.xy);
 vec2 turns=min(vec2(turn(a,b,na,nb),turn(c,d,nc,nd)),vec2(turn(a2,b2,na2,nb2),turn(c2,d2,nc2,nd2)));
 float corner;
 if(kind<.5||kind>4.5)corner=smoothstep(.05,.3,max(turns.x,turns.y));
 else{
  turns=min(turns,vec2(turn(a4,b4,facing(a4.xy),facing(b4.xy)),turn(c4,d4,facing(c4.xy),facing(d4.xy))));
  turns*=smoothstep(vec2(.75),vec2(.95),vec2(min(dot(na,na2),dot(nb,nb2)),min(dot(nc,nc2),dot(nd,nd2))));
  // A ship from outside is full of small slanted faces, in its open cockpit most of all: its steps and its outline do.
  corner=kind<1.5?0.:smoothstep(.12,.45,max(turns.x,turns.y));
 }
 n=normalize(n*.5+na*is1.x+nb*is1.y+nc*is1.z+nd*is1.w+na2*is2.x+nb2*is2.y+nc2*is2.z+nd2*is2.w+vec3(0.,.001,0.));
 float fine=(mod(code,16.)+mod(floor(a.w+.5),16.)*is1.x+mod(floor(b.w+.5),16.)*is1.y+mod(floor(c.w+.5),16.)*is1.z+mod(floor(d.w+.5),16.)*is1.w)
  /(15.*(1.+is1.x+is1.y+is1.z+is1.w));
 float rim=1.-abs(dot(n,normalize(ray)));
 float line=max(max(dent,outline),corner*.8);
 if(kind>.5&&kind<1.5)line*=1.25;
 else if(kind>2.5&&kind<3.5)line*=.3+.95*step(.42,block);
 else if(kind<.5)line*=.85;
 // Close by only the edges are lit. Far away, and in the fog, all of it is a hologram.
 float whole=max(smoothstep(70.,330.,len)*.8,hidden);
 if(kind>3.5&&kind<4.5)whole=max(whole,.75);
 // A ship that is small in the picture is little more than its outline, and on white paint that is lost.
 if(kind>.5&&kind<1.5)whole=max(whole,.8*smoothstep(.1,.32,pixel.w*here.z));
 float key=.5+.5*clamp(dot(n,normalize(vec3(-.5,.7,.5))),0.,1.);
 float face=(.10+.30*key+.20*fine+.12*block+.35*rim*rim*rim)*mix(.13,1.,whole);
 if(kind>4.5){line*=.5;face*=.3;whole*=.4;}
 vec3 tint=mix(hue,mark.rgb,step(.01,dot(mark.rgb,vec3(1.))));
 if(kind>.5&&kind<1.5)for(int i=0;i<${MOST_FOES};i++)
  if(length(p.xz-foes[i].xy)<foes[i].z)tint=vec3(1.,.3,.2);
 vec3 light=tint*face*1.05+mix(tint,vec3(1.),.38)*line*mix(.75,1.15,whole);
 light+=mix(tint,vec3(1.),.3)*flash*(.16+.5*line+.25*fine)*mix(1.,.45,fogAt.w);
 // Blocks that are about to go are brighter, one by one.
 light*=1.+left*.5*step(.7,block);
 float cover=clamp(.62*whole*(.45+.55*key)+.5*line,0.,.86);
 light=light/(1.+max(max(light.r,light.g),light.b)*.32);
 gl_FragColor=vec4(light*shown,cover*shown);
 // A little nearer than the thing itself and what is right beside it, more where it is seen from the side.
 vec4 beside=mix(vec4(here.z),near,is1);
 float first=min(here.z,min(min(beside.x,beside.y),min(beside.z,beside.w)));
 float far=first*(1.-.004-pixel.w*3./max(.12,1.-rim))-.12;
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
uniform vec4 how;
varying vec2 vAt;
varying vec3 vRing; // which one, curtain, height
varying vec3 vPlace;
${HULL}
void main(){
 int i=int(uv.x+.5);
 vec4 ping=pings[i];
 float high=(2.5+ping.z*.05)*(how.w>.5?1.6:1.);
 // Along the bow the ring begins at the ends of the ship.
 vec2 bow=hull[i].zw,flat_=position.xz;
 float hug=reach(hull[i],dot(flat_,bow))*(1.-smoothstep(0.,hull[i].x*5.+1.,ping.z));
 vec2 on=uv.y>.5?flat_*(ping.z+hug):flat_*(ping.z*1.02+hull[i].x*2.+6.);
 vAt=on;
 vRing=vec3(uv.x,uv.y,position.y);
 vPlace=vec3(ping.x+on.x,uv.y>.5?(position.y-.35)*high:0.,ping.y+on.y);
 gl_Position=holds[i].z>.001?viewProjection*world*vec4(vPlace,1.):vec4(2.,2.,2.,1.);
 // Along the plane it is a light at the horizon: all that stands there is in front of it.
 if(how.w>.5&&holds[i].z>.001)gl_Position.z=gl_Position.w*.99999;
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
uniform vec4 how; // plain, calm, size of a pixel at one metre, 1 when it looks along the plane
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
  // Blocks as large in the picture as those of the things, near and far.
  float cell=exp2(ceil(log2(max(.03,px*7.))));
  float teeth=how.x>.5?1.:.82+.18*step(.35,hash(vec2(floor(turn*ping.z/cell),floor(h*(2.5+ping.z*.05)*(how.w>.5?1.6:1.)/cell))));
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
   float cell=exp2(ceil(log2(max(.03,px*7.))));
   float blocks=mix(.45,.72,how.w)+mix(.75,.38,how.w)*hash(floor((vPlace.xz-ping.xy)/cell));
   float fine=pow(.5+.5*cos(x*6.28318/(cell*1.6)),6.)*(1.-smoothstep(.0,3.2*reach,-x));
   tail=tail*blocks+fine*.10*exp(x/reach);
  }
 }
 // Seen from the edge it is thinner than a point, and would flicker.
 float edge=smoothstep(.004,.03,abs(eye.y)/max(1.,length(vPlace-eye)));
 float a=(ring*.95*mix(1.,.6,how.y)+tail)*light*edge;
 if(a<.003)discard;
 gl_FragColor=vec4(mix(hue,white,ring)*a,a*.35);
}`,
};

export const frontShaderWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform pings: array<vec4f, ${MOST_PINGS}>;
uniform holds: array<vec4f, ${MOST_PINGS}>;
uniform hull: array<vec4f, ${MOST_PINGS}>;
uniform how: vec4f;
varying vAt: vec2f;
varying vRing: vec3f;
varying vPlace: vec3f;
fn reach(hull: vec4f, along: f32) -> f32 {
  let a = along * along;
  return 1.2 * hull.x * hull.y / sqrt(max(.01, hull.y * hull.y * a + hull.x * hull.x * (1. - a)));
}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let i = i32(vertexInputs.uv.x + .5);
  let ping = uniforms.pings[i];
  let high = (2.5 + ping.z * .05) * (select(1., 1.6, uniforms.how.w > .5));
  let bow = uniforms.hull[i].zw;
  let flat_ = vertexInputs.position.xz;
  let hug = reach(uniforms.hull[i], dot(flat_, bow)) * (1. - smoothstep(0., uniforms.hull[i].x * 5. + 1., ping.z));
  let on = select(flat_ * (ping.z * 1.02 + uniforms.hull[i].x * 2. + 6.), flat_ * (ping.z + hug), vertexInputs.uv.y > .5);
  vertexOutputs.vAt = on;
  vertexOutputs.vRing = vec3f(vertexInputs.uv.x, vertexInputs.uv.y, vertexInputs.position.y);
  vertexOutputs.vPlace = vec3f(ping.x + on.x, select(0., (vertexInputs.position.y - .35) * high, vertexInputs.uv.y > .5), ping.y + on.y);
  vertexOutputs.position = select(vec4f(2., 2., 2., 1.), uniforms.viewProjection * uniforms.world * vec4f(vertexOutputs.vPlace, 1.), uniforms.holds[i].z > .001);
  if (uniforms.how.w > .5 && uniforms.holds[i].z > .001) { vertexOutputs.position.z = vertexOutputs.position.w * .99999; }
}
`,
  fragmentSource: /* wgsl */ `
varying vAt: vec2f;
varying vRing: vec3f;
varying vPlace: vec3f;
uniform pings: array<vec4f, ${MOST_PINGS}>;
uniform holds: array<vec4f, ${MOST_PINGS}>;
uniform hull: array<vec4f, ${MOST_PINGS}>;
uniform hue: vec3f;
uniform how: vec4f;
uniform eye: vec3f;
fn reach(hull: vec4f, along: f32) -> f32 {
  let a = along * along;
  return 1.2 * hull.x * hull.y / sqrt(max(.01, hull.y * hull.y * a + hull.x * hull.x * (1. - a)));
}
fn hash(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let i = i32(fragmentInputs.vRing.x + .5);
  let ping = uniforms.pings[i];
  let light = uniforms.holds[i].z;
  let white = mix(uniforms.hue, vec3f(1.), .55);
  let turn = atan2(fragmentInputs.vAt.y, fragmentInputs.vAt.x);
  let px = length(fragmentInputs.vPlace - uniforms.eye) * uniforms.how.z;
  if (fragmentInputs.vRing.y > .5) {
    let h = fragmentInputs.vRing.z;
    var a: f32 = pow(1. - h, 2.2) * smoothstep(0., .12, h) * .42;
    let cell = exp2(ceil(log2(max(.03, px * 7.))));
    let teeth = select(.82 + .18 * step(.35, hash(vec2f(floor(turn * ping.z / cell), floor(h * (2.5 + ping.z * .05) * (select(1., 1.6, uniforms.how.w > .5)) / cell)))), 1., uniforms.how.x > .5);
    a *= teeth * light * mix(1., .6, uniforms.how.y);
    if (a < .003) { discard; }
    fragmentOutputs.color = vec4f(mix(uniforms.hue, white, .4) * a, a * .25);
    return fragmentOutputs;
  }
  let r = length(fragmentInputs.vAt);
  let bow = uniforms.hull[i].zw;
  let along = dot(fragmentInputs.vAt, bow) / max(r, .01);
  let hug = reach(uniforms.hull[i], along) * (1. - smoothstep(0., uniforms.hull[i].x * 5. + 1., ping.z));
  let x = r - ping.z - hug;
  let wide = max(px * 1.1, .35 + ping.z * .0022);
  let ring = exp(-x * x / (wide * wide));
  var tail: f32 = 0.;
  if (x < 0.) {
    let reach = 7. + ping.z * .085;
    tail = exp(x / reach) * .15;
    if (uniforms.how.x < .5) {
      let cell = exp2(ceil(log2(max(.03, px * 7.))));
      let blocks = mix(.45, .72, uniforms.how.w) + mix(.75, .38, uniforms.how.w) * hash(floor((fragmentInputs.vPlace.xz - ping.xy) / cell));
      let fine = pow(.5 + .5 * cos(x * 6.28318 / (cell * 1.6)), 6.) * (1. - smoothstep(.0, 3.2 * reach, -x));
      tail = tail * blocks + fine * .10 * exp(x / reach);
    }
  }
  let edge = smoothstep(.004, .03, abs(uniforms.eye.y) / max(1., length(fragmentInputs.vPlace - uniforms.eye)));
  let a = (ring * .95 * mix(1., .6, uniforms.how.y) + tail) * light * edge;
  if (a < .003) { discard; }
  fragmentOutputs.color = vec4f(mix(uniforms.hue, white, ring) * a, a * .35);
}
`,
};

export const answerShaderWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
#include<instancesDeclaration>
uniform viewProjection: mat4x4f;
varying vOwn: vec3f;
varying vOwnNormal: vec3f;
varying vNormal: vec3f;
varying vFar: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
#include<instancesVertex>
  let way = normalize(finalWorld[0].xyz);
  let size = length(finalWorld[0].xyz);
  let faded = abs(finalWorld[3][3] - 1.);
  let whole = select(0., 1., faded < .0000001 || faded > .0000078);
  let at = finalWorld * vec4f(vertexInputs.position, 1.);
  vertexOutputs.position = select(vec4f(2., 2., 2., 1.), uniforms.viewProjection * vec4f(at.xyz, 1.), whole > 0.);
  vertexOutputs.vOwn = vertexInputs.position * size;
  vertexOutputs.vOwnNormal = vertexInputs.normal;
  vertexOutputs.vNormal = mat3x3f(finalWorld[0].xyz, finalWorld[1].xyz, finalWorld[2].xyz) * vertexInputs.normal;
  vertexOutputs.vFar = vertexOutputs.position.w;
}
`,
  fragmentSource: /* wgsl */ `
varying vOwn: vec3f;
varying vOwnNormal: vec3f;
varying vNormal: vec3f;
varying vFar: f32;
uniform look: vec4f;
fn hash(pIn: vec3f) -> f32 {
  var p = pIn;
  p = fract(p * .1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var n: vec3f = fragmentInputs.vNormal;
  let l = length(n);
  n = select(vec3f(0., 1., 0.), n / l, l > .0001);
  let step_ = exp2(ceil(log2(max(.03, fragmentInputs.vFar * uniforms.look.y * 6.))));
  let block = hash(floor(fragmentInputs.vOwn / step_ + .013));
  let axis = abs(fragmentInputs.vOwnNormal);
  let run = select(fragmentInputs.vOwn.y, fragmentInputs.vOwn.x + fragmentInputs.vOwn.z * .25, axis.y > max(axis.x, axis.z));
  let fine = pow(.5 + .5 * cos(run * 6.28318 / step_), 4.);
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  let flat_ = select((1. - abs(n.zx)) * vec2f(select(-1., 1., n.x >= 0.), select(-1., 1., n.z >= 0.)), n.xz, n.y >= 0.);
  fragmentOutputs.color = vec4f(flat_, fragmentInputs.vFar, uniforms.look.x * 256. + floor(block * 15.99) * 16. + floor(fine * 15.99));
}
`,
};

export const hologramShaderWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
varying vUV: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vUV = vertexInputs.position.xy * .5 + .5;
  vertexOutputs.position = vec4f(vertexInputs.position.xy, 0., 1.);
}
`,
  fragmentSource: /* wgsl */ `
varying vUV: vec2f;
var answersSampler: sampler;
var answers: texture_2d<f32>;
uniform eye: vec3f;
uniform ahead: vec3f;
uniform right: vec3f;
uniform up: vec3f;
uniform pixel: vec4f;
uniform depthOf: vec4f;
uniform pings: array<vec4f, ${MOST_PINGS}>;
uniform when: array<vec4f, ${MOST_PINGS}>;
uniform holds: array<vec4f, ${MOST_PINGS}>;
uniform count: f32;
uniform hue: vec3f;
uniform fogAt: vec4f;
uniform foes: array<vec4f, ${MOST_FOES}>;
uniform marks: array<vec4f, 8>;
fn read(uv: vec2f) -> vec4f {
  return textureSampleLevel(answers, answersSampler, uv, 0.);
}
fn facing(f: vec2f) -> vec3f {
  var n: vec3f = vec3f(f.x, 1. - abs(f.x) - abs(f.y), f.y);
  let t = max(-n.y, 0.);
  n.x += select(t, -t, n.x >= 0.);
  n.z += select(t, -t, n.z >= 0.);
  return normalize(n);
}
fn over(z: vec4f) -> vec4f {
  return step(vec4f(.05), z) / max(z, vec4f(.05));
}
fn turn(a: vec4f, b: vec4f, na: vec3f, nb: vec3f) -> f32 {
  return select(0., 1. - dot(na, nb), a.z > .05 && b.z > .05);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let here = read(fragmentInputs.vUV);
  if (here.z <= .05) { discard; }
  let at = fragmentInputs.vUV * 2. - 1.;
  let ray = uniforms.ahead + uniforms.right * at.x + uniforms.up * at.y;
  let p = uniforms.eye + ray * here.z;
  var n: vec3f = facing(here.xy);
  let code = floor(here.w + .5);
  let look = floor(code / 256.);
  let block = floor(((code) - (256.) * floor((code) / (256.))) / 16.) / 15.;
  let mark = uniforms.marks[i32(look)];
  let kind = select(mark.w, mark.w - 8., mark.w >= 7.5);
  let len = length(p.xz);
  let hidden = smoothstep(uniforms.fogAt.x, uniforms.fogAt.y, len) * uniforms.fogAt.z;
  let level = 1. - smoothstep(.15, .5, -uniforms.ahead.y);
  let ground = select(vec2f(1.e6), (uniforms.eye - ray * (uniforms.eye.y / ray.y)).xz, ray.y < -.0005 && uniforms.eye.y > 0.);
  var shown: f32 = 0.;
  var flash: f32 = 0.;
  var left: f32 = 0.;
  for (var i: i32 = 0; i < ${MOST_PINGS}; i++) {
    if (f32(i) >= uniforms.count) { break; }
    let way = length(p.xz - uniforms.pings[i].xy);
    if (way > uniforms.pings[i].w) { continue; }
    var seen: f32 = length(ground - uniforms.pings[i].xy);
    seen = mix(clamp(seen, way * .7, way * 1.15 + 10.), min(min(seen, way), 70. + .12 * way), level);
    if (kind > 4.5) {
      let deep = length(vec3f(p.xz - uniforms.pings[i].xy, p.y));
      seen = mix(deep, min(deep, 70. + .12 * deep), level);
    }
    let since = uniforms.when[i].x - uniforms.when[i].y * pow(max(seen, .01) / uniforms.pings[i].w, uniforms.when[i].z);
    if (since <= 0.) { continue; }
    let t = since / uniforms.holds[i].y;
    var is: f32 = step(block, since * 7.) * step(smoothstep(.52, 1., t), block * .96 + .02);
    let see = mix(1., uniforms.holds[i].w * (1. - step(7.5, mark.w)), hidden);
    is *= uniforms.holds[i].z * see;
    shown = max(shown, is * (1. - .35 * t));
    flash = max(flash, is * exp(-since * mix(5., 2.2, uniforms.fogAt.w)));
    left = max(left, is * smoothstep(.45, .6, t));
  }
  if (shown < .004) { discard; }
  let e = uniforms.pixel.xy;
  let a = read(fragmentInputs.vUV - vec2f(e.x, 0.));
  let b = read(fragmentInputs.vUV + vec2f(e.x, 0.));
  let c = read(fragmentInputs.vUV - vec2f(0., e.y));
  let d = read(fragmentInputs.vUV + vec2f(0., e.y));
  let a2 = read(fragmentInputs.vUV - vec2f(2. * e.x, 0.));
  let b2 = read(fragmentInputs.vUV + vec2f(2. * e.x, 0.));
  let c2 = read(fragmentInputs.vUV - vec2f(0., 2. * e.y));
  let d2 = read(fragmentInputs.vUV + vec2f(0., 2. * e.y));
  let a4 = read(fragmentInputs.vUV - vec2f(4. * e.x, 0.));
  let b4 = read(fragmentInputs.vUV + vec2f(4. * e.x, 0.));
  let c4 = read(fragmentInputs.vUV - vec2f(0., 4. * e.y));
  let d4 = read(fragmentInputs.vUV + vec2f(0., 4. * e.y));
  let near = vec4f(a.z, b.z, c.z, d.z);
  let wide = vec4f(a2.z, b2.z, c2.z, d2.z);
  let one = over(near);
  let two = over(wide);
  let four = over(vec4f(a4.z, b4.z, c4.z, d4.z));
  let own = 1. / here.z;
  var gone: vec2f = min(min(abs((one.xz - one.yw) - (two.xz - one.xz) - (one.yw - two.yw)), abs(two.xz - two.yw)), abs(one.xz - one.yw));
  if (kind > .5 && kind < 4.5) { gone = min(gone, abs(four.xz - four.yw) * 1.5); }
  var mine: vec2f = step(max(one.xz, one.yw) - own, gone * .5);
  var busy: vec2f = abs((two.xz - one.xz) - (one.yw - two.yw));
  if (kind > .5 && kind < 4.5) { busy = max(busy, abs((four.xz - two.xz) - (two.yw - four.yw))); }
  busy /= max(gone, vec2f(1.e-7));
  mine *= 1. - smoothstep(vec2f(.25), vec2f(.6), busy);
  let big = max(gone.x * mine.x, gone.y * mine.y) * here.z * here.z;
  let dent = smoothstep(1., 2., big / max(.4, 4. * uniforms.pixel.w * here.z));
  let is1 = step(vec4f(.05), near);
  let is2 = step(vec4f(.05), wide);
  let is4 = step(vec4f(.05), vec4f(a4.z, b4.z, c4.z, d4.z));
  let open = (1. - is2) * (1. - is4) * is1.yxwz;
  let outline = max(max(open.x * mix(1., .55, is1.x), open.y * mix(1., .55, is1.y)), max(open.z * mix(1., .55, is1.z), open.w * mix(1., .55, is1.w)));
  let na = facing(a.xy);
  let nb = facing(b.xy);
  let nc = facing(c.xy);
  let nd = facing(d.xy);
  let na2 = facing(a2.xy);
  let nb2 = facing(b2.xy);
  let nc2 = facing(c2.xy);
  let nd2 = facing(d2.xy);
  var turns: vec2f = min(vec2f(turn(a, b, na, nb), turn(c, d, nc, nd)), vec2f(turn(a2, b2, na2, nb2), turn(c2, d2, nc2, nd2)));
  var corner: f32;
  if (kind < .5 || kind > 4.5) { corner = smoothstep(.05, .3, max(turns.x, turns.y)); } else {
    turns = min(turns, vec2f(turn(a4, b4, facing(a4.xy), facing(b4.xy)), turn(c4, d4, facing(c4.xy), facing(d4.xy))));
    turns *= smoothstep(vec2f(.75), vec2f(.95), vec2f(min(dot(na, na2), dot(nb, nb2)), min(dot(nc, nc2), dot(nd, nd2))));
    corner = select(smoothstep(.12, .45, max(turns.x, turns.y)), 0., kind < 1.5);
  }
  n = normalize(n * .5 + na * is1.x + nb * is1.y + nc * is1.z + nd * is1.w + na2 * is2.x + nb2 * is2.y + nc2 * is2.z + nd2 * is2.w + vec3f(0., .001, 0.));
  let fine = (((code) - (16.) * floor((code) / (16.))) + ((floor(a.w + .5)) - (16.) * floor((floor(a.w + .5)) / (16.))) * is1.x + ((floor(b.w + .5)) - (16.) * floor((floor(b.w + .5)) / (16.))) * is1.y + ((floor(c.w + .5)) - (16.) * floor((floor(c.w + .5)) / (16.))) * is1.z + ((floor(d.w + .5)) - (16.) * floor((floor(d.w + .5)) / (16.))) * is1.w) / (15. * (1. + is1.x + is1.y + is1.z + is1.w));
  let rim = 1. - abs(dot(n, normalize(ray)));
  var line: f32 = max(max(dent, outline), corner * .8);
  if (kind > .5 && kind < 1.5) { line *= 1.25; } else if (kind > 2.5 && kind < 3.5) { line *= .3 + .95 * step(.42, block); } else if (kind < .5) { line *= .85; }
  var whole: f32 = max(smoothstep(70., 330., len) * .8, hidden);
  if (kind > 3.5 && kind < 4.5) { whole = max(whole, .75); }
  if (kind > .5 && kind < 1.5) { whole = max(whole, .8 * smoothstep(.1, .32, uniforms.pixel.w * here.z)); }
  let key = .5 + .5 * clamp(dot(n, normalize(vec3f(-.5, .7, .5))), 0., 1.);
  var face: f32 = (.10 + .30 * key + .20 * fine + .12 * block + .35 * rim * rim * rim) * mix(.13, 1., whole);
  if (kind > 4.5) {
    line *= .5;
    face *= .3;
    whole *= .4;
  }
  var tint: vec3f = mix(uniforms.hue, mark.rgb, step(.01, dot(mark.rgb, vec3f(1.))));
  if (kind > .5 && kind < 1.5) { for (var i: i32 = 0; i < ${MOST_FOES}; i++) { if (length(p.xz - uniforms.foes[i].xy) < uniforms.foes[i].z) { tint = vec3f(1., .3, .2); } } }
  var light: vec3f = tint * face * 1.05 + mix(tint, vec3f(1.), .38) * line * mix(.75, 1.15, whole);
  light += mix(tint, vec3f(1.), .3) * flash * (.16 + .5 * line + .25 * fine) * mix(1., .45, uniforms.fogAt.w);
  light *= 1. + left * .5 * step(.7, block);
  let cover = clamp(.62 * whole * (.45 + .55 * key) + .5 * line, 0., .86);
  light = light / (1. + max(max(light.r, light.g), light.b) * .32);
  fragmentOutputs.color = vec4f(light * shown, cover * shown);
  let beside = mix(vec4f(here.z), near, is1);
  let first = min(here.z, min(min(beside.x, beside.y), min(beside.z, beside.w)));
  let far = first * (1. - .004 - uniforms.pixel.w * 3. / max(.12, 1. - rim)) - .12;
  fragmentOutputs.fragDepth = clamp((uniforms.depthOf.x + uniforms.depthOf.y / max(.1, far)) * uniforms.depthOf.z + uniforms.depthOf.w, 0., 1.);
}
`,
};
