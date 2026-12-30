/** The streams of charged particles round a radiating star, and its light in the empty space behind them.
 * Places are metres in the scene, with the own ship in the middle. */
import { backgroundDepth } from "./starfield";
import { noise } from "./shaders";
import * as wgsl from "./shaders-wgsl";

export const STREAM_UNIFORMS = [
  "viewProjection",
  "eye",
  "star",
  "boxes",
  "middle",
  "drift",
  "flow",
  "look",
  "hull",
  "course",
  "body",
  "hot",
];
/**
 * Each particle is a ribbon that follows its own way: out from the star on a thin screw, and round the field
 * of the ship. It is worked out here alone, so the processor has nothing to do for one of them.
 */
export const streamVertex = /* glsl */ `
precision highp float;
attribute vec3 position; // along the ribbon from its tail, side, rank among all
attribute vec4 grain;    // its place in the box, a number of its own
uniform mat4 viewProjection;
uniform vec4 eye;    // the camera, and how many metres one pixel covers a metre away
uniform vec4 star;   // its middle, how far the ways are turned round it (radians)
uniform vec4 boxes;  // two sizes of the space that is filled, and how much of each is seen
uniform vec4 middle; // of that space, and the height above which nothing flies
uniform vec4 drift;  // how far the ship has come, how much the gusts count, time
uniform vec4 flow;   // turns made, metres a turn (of the size), length of a ribbon, how many are there
uniform vec4 look;   // width, light, radius of the screw, the most pixels one is wide
uniform vec4 hull;   // half length, half height and half width of the field round the ship, how much of it stands
uniform vec4 course; // where its bow points: x, z
varying vec3 vAt;    // along, across, light
varying float vHot;
varying vec3 vDeck;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){
 vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
}
/** Round the field, and how close to it (0 to 1). */
vec4 round_(vec3 p,vec3 d){
 vec3 ahead=vec3(course.x,0.,course.y),side=vec3(-course.y,0.,course.x);
 vec3 q=vec3(dot(p,ahead)/hull.x,p.y/hull.y,dot(p,side)/hull.z);
 vec3 e=normalize(vec3(dot(d,ahead)/hull.x,d.y/hull.y,dot(d,side)/hull.z));
 float x=dot(q,e);vec3 off=q-e*x;float r=length(off);
 float k=hull.w*smoothstep(-3.4,-.25,x)*(1.-.8*smoothstep(.4,6.,x));
 float wide=sqrt(r*r+1.2*k);
 q=e*x+(r>.001?off/r:vec3(0.,1.,0.))*wide;
 float near=k*exp(-3.*max(0.,length(q)-1.));
 q*=hull.xyz;
 return vec4(ahead*q.x+side*q.z+vec3(0.,q.y,0.),near);
}
void main(){
 float own=grain.w,many=fract(own*57.31),odd=fract(own*191.7);
 float big=step(.5,fract(own*7.77));
 float size=mix(boxes.x,boxes.z,big),share=mix(boxes.y,boxes.w,big);
 vec3 at=fract(grain.xyz+drift.xyz*vec3(1.,0.,1.)/size)-.5;
 vec3 base=at*vec3(size,size*.42,size)+middle.xyz;
 vec3 d=base-star.xyz;float far=length(d);d/=max(far,1.);
 float c=cos(star.w),s=sin(star.w);d=vec3(c*d.x-s*d.z,d.y,s*d.x+c*d.z);
 vec3 u=normalize(cross(d,vec3(.13,1.,.07))),v=cross(u,d);
 float pace=(48.+floor(many*33.))/64.;
 float turn=fract(flow.x*pace+own);
 float along=((turn-.5)*flow.y+(position.x-1.)*flow.z*(.55+.9*odd))*size;
 float thick=odd>.93?2.6:.75+.5*many,screw=look.z*size*(.3+many),wind=6.2832*own*9.;
 float a0=wind+along/(size*.075),a1=a0+.12;
 vec4 here=round_(base+d*along+(u*cos(a0)+v*sin(a0))*screw,d);
 vec4 next=round_(base+d*(along+.009*size)+(u*cos(a1)+v*sin(a1))*screw,d);
 vec3 p=here.xyz,to=eye.xyz-p;float away=length(to);
 float pixel=eye.w*away,own_=size*.00085*look.x*thick,wide=clamp(own_,.62*pixel,look.w*thick*pixel);
 vec3 across=cross(next.xyz-p,to);
 across/=max(length(across),.0001);
 // Not a rain: they come in strands that wander slowly, and in soft gusts.
 float bearing=atan(d.z,d.x)*far/(size*.085);
 float strand=noise(vec2(bearing,base.y/(size*.07)+drift.w*.05));
 float gust=noise(vec2(far/(size*.55)-drift.w*.42,3.7+floor(bearing*.12)));
 float light=(.22+1.15*smoothstep(.34,.72,strand))*mix(1.,.45+1.1*gust,drift.y);
 vec3 rim=1.-smoothstep(vec3(.4),vec3(.5),abs(at));
 float there=smoothstep(position.z,position.z+.05,flow.w*1.05)*share*sqrt(max(0.,sin(3.14159*turn)))*rim.x*rim.y*rim.z;
 there*=smoothstep(.04*size,.3*size,away)*(1.-smoothstep(middle.w-3.,middle.w,p.y));
 // As thin as a pixel it is drawn paler instead of thinner.
 there*=min(1.,.35+.65*own_/wide);
 vHot=min(1.,here.w*1.3+step(.93,odd)*.35);
 vAt=vec3(position.xy,look.y*light*there*(1.+2.4*here.w));
 // Intersect the sightline with the deck in ship axes. Keep the denominator for interpolation.
 vDeck=vec3(2.,2.,1.);
 if(middle.w<0.){
   vec2 deck=eye.y*p.xz-p.y*eye.xz;
   vDeck=vec3(dot(deck,course.xy)/hull.x,dot(deck,vec2(-course.y,course.x))/hull.z,to.y);
 }
 // Fade in place. Moving one dim vertex to the clip plane stretches a triangle across the deck.
 gl_Position=viewProjection*vec4(p+across*position.y*wide*(.3+.7*position.x),1.);
}`;
export const streamFragment = /* glsl */ `
precision highp float;
varying vec3 vAt;varying float vHot;
varying vec3 vDeck;
uniform vec4 body;uniform vec4 hot;
void main(){
 float tip=clamp((vAt.x-.965)/.035,0.,1.);
 float core=max(0.,1.-abs(vAt.y)-tip*tip),head=vAt.x*vAt.x;
 float white=clamp(head*head*core*(.55+vHot),0.,1.);
 float outside=smoothstep(1.,1.16,max(abs(vDeck.x),abs(vDeck.y))/max(.001,abs(vDeck.z)));
 gl_FragColor=vec4(mix(body.rgb,hot.rgb,white)*head*core*vAt.z*outside,1.);
}`;

export const GLOW_UNIFORMS = [
  "forward",
  "right",
  "above",
  "toStar",
  "light",
  "deep",
  "body",
];
/** A sheet behind everything that is solid. */
export const glowVertex = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform vec4 forward;uniform vec4 right;uniform vec4 above;
varying vec3 vRay;
void main(){
 vRay=forward.xyz+right.xyz*position.x+above.xyz*position.y;
 gl_Position=vec4(position.xy,0.,1.);
 ${backgroundDepth}
}`;
export const glowFragment = /* glsl */ `
precision highp float;
varying vec3 vRay;
uniform vec4 toStar; // its direction, time
uniform vec4 light;  // of the wide glow, of the light at the star, of the rays, how many layers of them
uniform vec4 deep;uniform vec4 body;
${noise}
void main(){
 vec3 ray=normalize(vRay);
 float c=dot(ray,toStar.xyz);
 // Rays that come from the star, and run outwards.
 vec3 off=ray-toStar.xyz*c;vec3 to=off/max(length(off),.001);
 float out_=acos(clamp(c,-1.,1.));
 float n=noise3(to*13.+vec3(0.,0.,out_*1.6-toStar.w*.5));
 if(light.w>1.5)n=n*.6+noise3(to*39.+vec3(out_*2.6-toStar.w*.9,5.,0.))*.4;
 float rays=smoothstep(.42,.80,n)*smoothstep(.04,.5,out_);
 float wide=pow(.5+.5*c,3.2),near=pow(max(c,0.),14.);
 float glow=wide*light.x*(.34+light.z*rays)+near*light.y;
 vec3 color=mix(deep.rgb,body.rgb,clamp(glow*1.25,0.,1.))*glow+deep.rgb*deep.w;
 color+=(hash31(vec3(gl_FragCoord.xy,3.))-.5)/160.;
 gl_FragColor=vec4(max(color,0.),1.);
}`;

export const streamVertexWGSL = /* wgsl */ `
attribute position: vec3f;
attribute grain: vec4f;
uniform viewProjection: mat4x4f;
uniform eye: vec4f;
uniform star: vec4f;
uniform boxes: vec4f;
uniform middle: vec4f;
uniform drift: vec4f;
uniform flow: vec4f;
uniform look: vec4f;
uniform hull: vec4f;
uniform course: vec4f;
varying vAt: vec3f;
varying vHot: f32;
varying vDeck: vec3f;
fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2f(1., 0.)), f.x), mix(hash(i + vec2f(0., 1.)), hash(i + vec2f(1., 1.)), f.x), f.y);
}
fn round_(p: vec3f, d: vec3f) -> vec4f {
  let ahead = vec3f(uniforms.course.x, 0., uniforms.course.y);
  let side = vec3f(-uniforms.course.y, 0., uniforms.course.x);
  var q = vec3f(dot(p, ahead) / uniforms.hull.x, p.y / uniforms.hull.y, dot(p, side) / uniforms.hull.z);
  let e = normalize(vec3f(dot(d, ahead) / uniforms.hull.x, d.y / uniforms.hull.y, dot(d, side) / uniforms.hull.z));
  let x = dot(q, e);
  let off = q - e * x;
  let r = length(off);
  let k = uniforms.hull.w * smoothstep(-3.4, -.25, x) * (1. - .8 * smoothstep(.4, 6., x));
  let wide = sqrt(r * r + 1.2 * k);
  q = e * x + select(vec3f(0., 1., 0.), off / max(r, .001), r > .001) * wide;
  let near = k * exp(-3. * max(0., length(q) - 1.));
  q *= uniforms.hull.xyz;
  return vec4f(ahead * q.x + side * q.z + vec3f(0., q.y, 0.), near);
}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let own = vertexInputs.grain.w;
  let many = fract(own * 57.31);
  let odd = fract(own * 191.7);
  let big = step(.5, fract(own * 7.77));
  let size = mix(uniforms.boxes.x, uniforms.boxes.z, big);
  let share = mix(uniforms.boxes.y, uniforms.boxes.w, big);
  let at = fract(vertexInputs.grain.xyz + uniforms.drift.xyz * vec3f(1., 0., 1.) / size) - .5;
  let base = at * vec3f(size, size * .42, size) + uniforms.middle.xyz;
  var d = base - uniforms.star.xyz;
  let far = length(d);
  d /= max(far, 1.);
  let c = cos(uniforms.star.w);
  let s = sin(uniforms.star.w);
  d = vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
  let u = normalize(cross(d, vec3f(.13, 1., .07)));
  let v = cross(u, d);
  let pace = (48. + floor(many * 33.)) / 64.;
  let turn = fract(uniforms.flow.x * pace + own);
  let along = ((turn - .5) * uniforms.flow.y + (vertexInputs.position.x - 1.) * uniforms.flow.z * (.55 + .9 * odd)) * size;
  let thick = select(.75 + .5 * many, 2.6, odd > .93);
  let screw = uniforms.look.z * size * (.3 + many);
  let a0 = 6.2832 * own * 9. + along / (size * .075);
  let a1 = a0 + .12;
  let here = round_(base + d * along + (u * cos(a0) + v * sin(a0)) * screw, d);
  let next = round_(base + d * (along + .009 * size) + (u * cos(a1) + v * sin(a1)) * screw, d);
  let p = here.xyz;
  let to = uniforms.eye.xyz - p;
  let away = length(to);
  let pixel = uniforms.eye.w * away;
  let own_ = size * .00085 * uniforms.look.x * thick;
  let wide = clamp(own_, .62 * pixel, uniforms.look.w * thick * pixel);
  var across = cross(next.xyz - p, to);
  across /= max(length(across), .0001);
  let bearing = atan2(d.z, d.x) * far / (size * .085);
  let strand = noise(vec2f(bearing, base.y / (size * .07) + uniforms.drift.w * .05));
  let gust = noise(vec2f(far / (size * .55) - uniforms.drift.w * .42, 3.7 + floor(bearing * .12)));
  let light = (.22 + 1.15 * smoothstep(.34, .72, strand)) * mix(1., .45 + 1.1 * gust, uniforms.drift.y);
  let rim = 1. - smoothstep(vec3f(.4), vec3f(.5), abs(at));
  var there = smoothstep(vertexInputs.position.z, vertexInputs.position.z + .05, uniforms.flow.w * 1.05) * share * sqrt(max(0., sin(3.14159 * turn))) * rim.x * rim.y * rim.z;
  there *= smoothstep(.04 * size, .3 * size, away) * (1. - smoothstep(uniforms.middle.w - 3., uniforms.middle.w, p.y));
  there *= min(1., .35 + .65 * own_ / wide);
  vertexOutputs.vHot = min(1., here.w * 1.3 + step(.93, odd) * .35);
  let bright = uniforms.look.y * light * there * (1. + 2.4 * here.w);
  vertexOutputs.vAt = vec3f(vertexInputs.position.xy, bright);
  vertexOutputs.vDeck = vec3f(2., 2., 1.);
  if (uniforms.middle.w < 0.) {
    let deck = uniforms.eye.y * p.xz - p.y * uniforms.eye.xz;
    let side = vec2f(-uniforms.course.y, uniforms.course.x);
    vertexOutputs.vDeck = vec3f(dot(deck, uniforms.course.xy) / uniforms.hull.x, dot(deck, side) / uniforms.hull.z, to.y);
  }
  vertexOutputs.position = uniforms.viewProjection * vec4f(p + across * vertexInputs.position.y * wide * (.3 + .7 * vertexInputs.position.x), 1.);
}
`;
export const streamFragmentWGSL = /* wgsl */ `
varying vAt: vec3f;
varying vHot: f32;
varying vDeck: vec3f;
uniform body: vec4f;
uniform hot: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let at = fragmentInputs.vAt;
  let tip = clamp((at.x - .965) / .035, 0., 1.);
  let core = max(0., 1. - abs(at.y) - tip * tip);
  let head = at.x * at.x;
  let white = clamp(head * head * core * (.55 + fragmentInputs.vHot), 0., 1.);
  let deck = abs(fragmentInputs.vDeck);
  let outside = smoothstep(1., 1.16, max(deck.x, deck.y) / max(.001, deck.z));
  fragmentOutputs.color = vec4f(mix(uniforms.body.rgb, uniforms.hot.rgb, white) * head * core * at.z * outside, 1.);
}
`;
export const glowVertexWGSL = /* wgsl */ `
attribute position: vec3f;
uniform forward: vec4f;
uniform right: vec4f;
uniform above: vec4f;
varying vRay: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vRay = uniforms.forward.xyz + uniforms.right.xyz * vertexInputs.position.x + uniforms.above.xyz * vertexInputs.position.y;
  vertexOutputs.position = vec4f(vertexInputs.position.xy, 0., 1.);
#ifdef USE_REVERSE_DEPTHBUFFER
#ifdef IS_NDC_HALF_ZRANGE
  vertexOutputs.position.z = 0.;
#else
  vertexOutputs.position.z = -vertexOutputs.position.w;
#endif
#else
  vertexOutputs.position.z = vertexOutputs.position.w;
#endif
}
`;
export const glowFragmentWGSL = /* wgsl */ `
varying vRay: vec3f;
uniform toStar: vec4f;
uniform light: vec4f;
uniform deep: vec4f;
uniform body: vec4f;
${wgsl.noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let ray = normalize(fragmentInputs.vRay);
  let c = dot(ray, uniforms.toStar.xyz);
  let off = ray - uniforms.toStar.xyz * c;
  let to = off / max(length(off), .001);
  let out_ = acos(clamp(c, -1., 1.));
  var n = noise3(to * 13. + vec3f(0., 0., out_ * 1.6 - uniforms.toStar.w * .5));
  if (uniforms.light.w > 1.5) { n = n * .6 + noise3(to * 39. + vec3f(out_ * 2.6 - uniforms.toStar.w * .9, 5., 0.)) * .4; }
  let rays = smoothstep(.42, .80, n) * smoothstep(.04, .5, out_);
  let wide = pow(.5 + .5 * c, 3.2);
  let near = pow(max(c, 0.), 14.);
  let glow = wide * uniforms.light.x * (.34 + uniforms.light.z * rays) + near * uniforms.light.y;
  var color = mix(uniforms.deep.rgb, uniforms.body.rgb, clamp(glow * 1.25, 0., 1.)) * glow + uniforms.deep.rgb * uniforms.deep.w;
  color += (hash31(vec3f(fragmentInputs.position.xy, 3.)) - .5) / 160.;
  fragmentOutputs.color = vec4f(max(color, vec3f(0.)), 1.);
}
`;
