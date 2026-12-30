/**
 * All full screen effects in one fragment shader. What is not asked for is skipped as a whole: every branch
 * hangs on a uniform alone, which is also what WebGPU wants of a shader that reads textures.
 *
 * Two promises: black stays black (the night vision multiplies, so what the server has not sent, and rooms
 * nobody has seen, never show), and the middle of the picture stays clear until a blackout is complete.
 */
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";

export const SCREEN_EFFECTS_UNIFORMS = [
  "body",
  "place",
  "storm",
  "hue",
  "look",
  "clock",
  "pixel",
  "rays",
  "rayHue",
];

ShaderStore.ShadersStore.siderealScreenEffectsFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec4 body;   // low air, blackout, hurt, stun
uniform vec4 place;  // interference, heat, cold, poison
uniform vec4 storm;  // strike in screen UV, strength of its one burst, seed
uniform vec4 hue;    // lightning colour, white for faults in the equipment
uniform vec4 look;   // deep dark, night vision, breath, heartbeat
uniform vec4 clock;  // seconds, a number that changes a few times a second, movement 0..1, width by height
uniform vec4 pixel;  // size of one pixel, a number that changes each picture
uniform vec4 rays;   // radiation, to which side the star is, a number that changes each picture unless calm
uniform vec4 rayHue; // colour of the star

float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
float cloud(vec2 p){return noise(p)*0.55+noise(p*2.13+7.1)*0.3+noise(p*4.4+3.7)*0.15;}
float ridge(float n){return 1.0-abs(n*2.0-1.0);}
float luma(vec3 c){return dot(c,vec3(0.2126,0.7152,0.0722));}
/** Frost: spikes that stand around the nearest seed, the seam to the next crystal, a number of its own. */
vec3 crystal(vec2 p){
  vec2 i=floor(p),f=fract(p),near=vec2(0.0);
  float a=9.0,b=9.0,own=0.0;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 cell=vec2(float(x),float(y));
    vec2 seed=cell+vec2(hash(i+cell),hash(i+cell+19.7))-f;
    float d=dot(seed,seed);
    if(d<a){b=a;a=d;near=seed;own=hash(i+cell+5.3);}
    else if(d<b)b=d;
  }
  float turn=atan(near.y,near.x),far=sqrt(a);
  float spike=pow(ridge(noise(vec2(turn*3.5+own*30.0,far*0.5+own*9.0))),3.0);
  spike+=0.6*pow(ridge(noise(vec2(turn*9.0+own*50.0,far*0.8))),4.0);
  return vec3(spike,1.0-smoothstep(0.0,0.14,sqrt(b)-far),own);
}
/** What hits the sensor: in each cell now and then one track, as long as "reach" of the cell. Every cell has its own
 * clock, so nothing beats as a whole. Its core and its halo. */
vec2 tracks(vec2 p,float cells,float life,float chance,float reach,float seed){
  vec2 q=p*cells,cell=floor(q),f=fract(q)-0.5;
  float slot=clock.x/life+hash(cell+seed),n=floor(slot),age=fract(slot)*life;
  if(hash(cell*1.31+n*0.173+seed)>=chance)return vec2(0.0);
  vec4 own=vec4(hash(cell+n+seed+2.0),hash(cell-n+seed+9.0),hash(cell.yx+n+seed+17.0),hash(cell.yx-n+seed+31.0));
  float longer=reach*(0.08+0.92*own.y*own.y*own.y),turn=own.x*6.2832;
  vec2 way=vec2(cos(turn),sin(turn));
  f-=(own.zw-0.5)*(0.86-2.0*longer);
  float along=dot(f,way),off=dot(f,vec2(-way.y,way.x));
  // Not a ruled line: a little bent, and thinner to its end.
  off+=(own.z-0.5)*(own.w>0.8?1.5:0.12)*(min(along*along,longer*longer)/max(longer,0.02)-longer*0.4);
  float past=max(0.0,abs(along)-longer);
  float px=length(vec2(off,past))/(cells*2.0*pixel.y),thin=1.0-0.45*clamp(along/max(longer,0.02)*0.5+0.5,0.0,1.0);
  float now=exp(-age/0.055)*(0.55+0.45*own.w);
  return vec2(1.0-smoothstep(0.55*thin,1.75*thin,px),exp(-px*px*0.07)*0.30)*now;
}
vec3 at(vec2 uv){return texture2D(textureSampler,clamp(uv,0.001,0.999)).rgb;}
/** The bright part of a place: lamps, engines, a star. */
float lamp(vec2 uv){return max(0.0,luma(at(uv))-0.6);}

void main(){
  float air=body.x,out0=body.y,hurt=body.z,stun=body.w;
  float shock=max(max(place.x,storm.z),body.w*0.4),heat=place.y,cold=place.z,poison=place.w;
  float dark=look.x,night=look.y,breath=look.z,beat=look.w;
  float t=clock.x,tick=clock.y,moves=clock.z;
  vec2 middle=vUV*2.0-1.0;
  vec2 p=middle*vec2(clock.w,1.0);
  // 0 in the middle, 0.9 at the sides, about 1.2 in the corners.
  float r=length(middle*vec2(0.9,0.85));

  // 1. Where the picture comes from.
  vec2 uv=vUV;
  float ice=0.0,needles=0.0;
  float tear=0.0,grit=0.0;vec2 shift=vec2(0.0);
  if(heat>0.0){
    vec2 rise=vec2(p.x*7.0,p.y*4.0-t*1.9);
    uv+=(vec2(noise(rise),noise(rise+31.7))-0.5)*vec2(0.011,0.007)*heat*mix(0.3,1.0,smoothstep(0.1,0.9,r))*mix(0.3,1.0,moves);
  }
  if(poison>0.0)
    uv+=vec2(sin(t*0.9+p.y*3.0),cos(t*0.7+p.x*3.0))*0.006*poison*smoothstep(0.25,1.0,r)*moves;
  if(stun>0.0)
    uv+=vec2(sin(t*1.7+p.y*2.0),cos(t*1.3+p.x*2.0))*0.007*stun*moves;
  if(cold>0.0){
    vec2 bent=p+(vec2(cloud(p*3.0),cloud(p*3.0+9.0))-0.5)*0.07;
    vec3 big=crystal(bent*4.2),small=crystal(bent*12.0);
    // From the nearest side, in heights of the picture, and closer in the corners. An eighth of the width at most.
    vec2 side=(1.0-abs(middle))*vec2(clock.w,1.0)*0.5;
    float inward=min(side.x,side.y)-0.13*cold*smoothstep(0.85,1.25,r);
    float reach=0.155*cold;
    ice=1.0-smoothstep(reach*0.25,reach,inward-reach*(0.75*big.x+0.35*big.z+0.25*small.x-0.62));
    needles=min(1.0,big.x*0.6+big.y*0.3+small.x*0.38+small.y*0.12);
    uv+=(vec2(big.z,small.z)-0.5)*0.025*ice;
  }
  if(shock>0.0){
    // As if a magnet came near an old screen: round the bolt the picture bends softly, its colours part, and it swings
    // back. One short strip beside it loses its hold. No rows and no dots. A strike does it once, a fault now and
    // then, a hard hit several times.
    float often=floor(t/0.7),seldom=floor(t/2.4);
    float into=fract(t/2.4)*2.4-0.2-1.5*hash(vec2(seldom,3.0));
    float hiccup=smoothstep(0.0,0.06,into)*(1.0-smoothstep(0.12,0.42,into))*max(smoothstep(0.13,0.2,place.x)*0.55,stun*0.4);
    float jolt=pow(sin(3.14159*fract(t/0.7)),0.7)*smoothstep(0.28,0.55,place.x);
    float hit=storm.z*moves,fault=mix(0.22*max(smoothstep(0.13,0.35,place.x),stun*0.4),max(hiccup,jolt),moves);
    float seed=hit>=fault?storm.w:jolt>=hiccup?often:seldom+0.5;
    float power=max(hit,fault);
    // A fault is one of the own ship, which is in the middle: beside it, each time on another side. Elsewhere it would
    // often fall on empty space and nobody would see it.
    float turn=6.2832*hash(vec2(seed,1.7)),beside=mix(0.08,0.2,hash(vec2(seed,4.1)));
    vec2 heart=hit>=fault?storm.xy:0.5+beside*vec2(cos(turn)/clock.w,sin(turn));
    // A strike never lies over the middle in full.
    float focus=mix(hit>=fault?0.45:0.8,1.0,smoothstep(0.05,0.5,r)),swing=(1.0-power)*4.0+hash(vec2(seed,5.0))*6.0;
    vec2 d=(vUV-heart)*vec2(clock.w,1.0);
    // Not round: longer to one side, and torn a little.
    vec2 lies=d*mix(vec2(1.0),vec2(0.72,1.35),hash(vec2(seed,8.0)));
    float pull=exp(-dot(lies,lies)/0.050*(0.75+0.5*noise(d*5.0+seed)))*power*focus;
    vec2 bend=vec2(sin(d.y*13.0+swing)+0.45*sin(d.y*31.0-swing*1.7),0.35*sin(d.x*9.0+swing*0.8))*0.017*pull;
    // The strip lies above or below it, waves a little and sinks as it fades: never a ruled line.
    float a=hash(vec2(seed,11.0)),b=hash(vec2(seed,23.0));
    vec2 mid=heart+vec2((b-0.5)*0.30,(a>0.5?1.0:-1.0)*mix(0.16,0.30,b));
    float off=(vUV.y-mid.y+0.03*(1.0-power)+(noise(vec2(vUV.x*5.0,seed))-0.5)*0.045)/mix(0.016,0.030,b);
    float along=(vUV.x-mid.x)/mix(0.10,0.18,a);
    float strip=exp(-off*off-along*along)*power*focus;
    bend.x+=strip*(1.0-0.5*off)*(b>0.5?0.024:-0.024);
    shift=bend*moves;
    tear=max(pull*0.8,strip);
    grit=(cloud(vUV/pixel.xy*0.34+floor(t*14.0*moves)*7.3)-0.5)*tear;
  }
  if(air>0.0)uv=0.5+(uv-0.5)*(1.0-0.014*air*breath*moves);
  float ray=rays.x,roll=0.0,gone=0.0;
  if(ray>0.0){
    // Near the star the sensor cannot keep up: rows pull aside in a bar that wanders down the picture, and once in a
    // while a part of it is lost for a moment.
    float worse=smoothstep(0.55,0.95,ray)*moves;
    float bar=(vUV.y-1.25+1.5*fract(t*0.13))/0.075;
    roll=exp(-bar*bar)*worse;
    float row=floor(vUV.y/pixel.y/3.0);
    float slot=floor(t/5.3),into=fract(t/5.3)*5.3-0.4-3.6*hash(vec2(slot,8.0));
    float lie=(vUV.y-mix(0.12,0.88,hash(vec2(slot,2.0))))/mix(0.05,0.11,hash(vec2(slot,5.0)));
    gone=smoothstep(0.0,0.05,into)*(1.0-smoothstep(0.13,0.30,into))*(1.0-smoothstep(0.75,1.0,abs(lie)+0.3*(noise(vec2(row*0.21,slot))-0.5)))*worse;
    uv.x+=((hash(vec2(row,floor(t*9.0)))-0.5)*0.016*roll+(noise(vec2(row*0.11,t*5.0+9.0))-0.5)*0.075*gone)/clock.w;
  }

  // 2. The picture itself.
  vec3 c=at(uv);
  if(place.x+storm.z>0.0){
    // Keep the unshifted picture as a mask. A tear cannot drag detail into a black room. The black slots of a vent
    // or a dark outline are no room: as single points they would stay behind as dots, so the nearest points count too.
    float apart=tear*0.0042*moves;
    vec2 near=pixel.xy*4.0;
    float lit=max(luma(c),max(max(luma(at(uv+vec2(near.x,0.0))),luma(at(uv-vec2(near.x,0.0)))),
      max(luma(at(uv+vec2(0.0,near.y))),luma(at(uv-vec2(0.0,near.y))))));
    vec3 warm=at(uv+shift+vec2(apart,0.0)),cool=at(uv+shift-vec2(apart,0.0));
    vec3 split=warm*vec3(0.93,0.54,0.12)+cool*vec3(0.07,0.46,0.88);
    c=mix(c,split,smoothstep(0.02,0.22,tear)*smoothstep(0.0,0.025,lit));
  }
  if(stun>0.0){
    vec2 second=vec2(0.016+0.006*sin(t*1.1)*moves,0.005)*stun;
    vec3 tint=vec3(0.5)+vec3(0.42,0.04,-0.38)*tear;
    c=mix(c,mix(at(uv-second),at(uv+second),tint),0.55*stun);
  }
  float soft=max(max(air*0.8*smoothstep(0.3,0.95,r),out0),stun*0.35);
  if(air+out0+stun>0.0){
    vec2 w=soft*0.0075*vec2(1.0/clock.w,1.0);
    vec3 round=at(uv+w*vec2(1.0,0.0))+at(uv+w*vec2(0.5,0.87))+at(uv+w*vec2(-0.5,0.87))
      +at(uv-w*vec2(1.0,0.0))+at(uv-w*vec2(0.5,0.87))+at(uv-w*vec2(-0.5,0.87));
    c=mix(c,round/6.0,min(1.0,soft*2.0));
  }

  // 3. Where the player is, seen through the night vision if it is on.
  if(dark>0.0){
    float deep=dark*(2.0-dark);
    float shade=mix(1.0,0.07,smoothstep(0.18,1.0,r));
    c=mix(c,c*(0.55+0.45*smoothstep(0.02,0.3,luma(c)))*shade,deep);
  }
  if(night>0.0){
    float l=luma(c);
    vec2 a=vec2(0.012/clock.w,0.012),b=a*3.6;
    float glare=(lamp(uv+vec2(a.x,0.0))+lamp(uv-vec2(a.x,0.0))+lamp(uv+vec2(0.0,a.y))+lamp(uv-vec2(0.0,a.y)))*0.2
      +(lamp(uv+b*0.7)+lamp(uv-b*0.7)+lamp(uv+b*vec2(0.7,-0.7))+lamp(uv+b*vec2(-0.7,0.7))
      +lamp(uv+vec2(b.x,0.0))+lamp(uv-vec2(b.x,0.0)))*0.13;
    // Lifts the dark a lot and the bright only a little: a lit ship is pale, not white.
    float seen=1.05*l/(l+0.11);
    float grain=hash(floor(vUV/(pixel.xy*1.6))+pixel.z*17.0)-0.5;
    seen=max(0.0,seen*(0.86+0.14*step(0.5,fract(vUV.y/pixel.y/3.0)))+grain*0.34*sqrt(l)*(1.0-0.6*l));
    seen+=glare*(1.0-0.55*min(1.0,seen));
    vec3 green=mix(vec3(0.05,0.78,0.30),vec3(0.80,1.0,0.72),smoothstep(0.55,1.5,seen))*min(seen,1.15);
    // What is red or gold stays a little so: friend, foe and warnings are still told apart.
    vec3 hue=clamp(c/max(l,0.02)-1.0,-1.0,1.6);
    green*=1.0+0.24*hue;
    green*=mix(1.0,0.45,smoothstep(0.72,1.2,r));
    c=mix(c,green,night);
  }
  if(heat>0.0)
    c=mix(c,c*vec3(1.13,0.97,0.78)+vec3(0.20,0.062,0.004)*smoothstep(0.35,1.15,r)*(0.7+0.3*noise(vec2(p.x*2.0,p.y*1.5-t*0.6))),heat);
  if(poison>0.0){
    float drift=cloud(p*1.5+vec2(t*0.05,-t*0.035)+cloud(p*1.2-t*0.02)*1.8);
    float veil=smoothstep(0.55,1.25,r+(drift-0.5)*0.9);
    c=mix(c,c*vec3(0.80,1.04,0.42),0.7*poison);
    c=mix(c,vec3(0.36,0.47,0.03)*(0.15+drift*1.05),veil*0.8*poison);
  }
  if(cold>0.0){
    c=mix(c,c*vec3(0.80,0.95,1.14)+vec3(0.012,0.03,0.055)*r,cold*smoothstep(0.15,0.9,r));
    vec3 frost=mix(vec3(0.24,0.42,0.60),vec3(0.86,0.94,1.0),needles)*(0.62+0.24*ice);
    // A little cold is only a breath on the glass that the picture shows through.
    c=mix(c,frost,ice*mix(0.38,0.92,max(needles,ice*ice*0.75))*smoothstep(0.0,0.45,cold));
  }
  if(shock>0.0){
    // Receiver noise comes after night vision. Even on empty space it has texture, never scene detail.
    vec3 dust=mix(vec3(1.0),hue.rgb,0.6);
    c=max(vec3(0.0),c*(1.0-0.10*tear+0.30*grit)+dust*(grit*0.05+0.014*tear));
  }
  if(ray>0.0){
    vec2 to=rays.yz;
    float sun=clamp(0.5+0.62*dot(p,to)/max(1.0,clock.w*0.6)+0.10*length(to),0.0,1.0);
    float bad=ray*ray,l=luma(c);
    // Colours bleach toward the star and black fogs up in its colour.
    c=mix(c,vec3(l)*mix(vec3(1.0),rayHue.rgb,0.30)*1.12,ray*(0.10+0.42*sun*sun));
    vec3 fog=mix(rayHue.rgb,vec3(luma(rayHue.rgb)),0.22);
    c+=fog*(1.0-l)*(1.0-l)*(0.028*ray+bad*(0.045+0.125*sun*sun));
    float grain=hash(floor(vUV/(pixel.xy*1.5))+rays.w*17.0+0.5)-0.5;
    c+=mix(vec3(1.0),rayHue.rgb,0.25)*grain*(0.05*ray+0.09*bad)*(0.45+0.9*sqrt(max(l,0.0)))*(1.0+1.2*roll);
    c*=1.0-0.20*roll;
    vec3 snow=mix(vec3(1.0),rayHue.rgb,0.35)*(0.10+0.34*hash(vec2(floor(vUV.x/pixel.x/5.0),floor(vUV.y/pixel.y/2.0))+rays.w*3.1));
    c=mix(c,snow,gone*0.72);
    if(moves>0.0){
      float more=0.55+0.9*sun;
      vec2 hits=tracks(p,17.0,0.55,(0.004+0.15*bad)*more,0.10,3.0);
      hits=max(hits,tracks(p+5.3,5.0,0.9,(0.015*ray+0.42*bad)*more,0.40,41.0));
      hits=max(hits,tracks(p+11.7,1.3,1.7,0.55*smoothstep(0.35,1.0,ray),0.46,73.0));
      c+=mix(rayHue.rgb,vec3(1.0),0.25)*hits.y+mix(rayHue.rgb,vec3(1.0),0.80)*hits.x*0.95;
    }
  }

  // 4. The body: what is left of the picture for somebody who is badly off.
  if(hurt>0.0){
    float edge=smoothstep(0.52,1.15,r)*(0.72+0.28*beat);
    c=mix(c,vec3(luma(c)),0.3*hurt);
    c=mix(c,vec3(0.50,0.012,0.03)*(0.45+0.9*luma(c)),edge*0.92*hurt);
  }
  if(air>0.0){
    c=mix(c,luma(c)*vec3(0.90,0.97,1.06),0.82*air);
    c*=1.0-0.1*air;
    float open=mix(1.2,0.5,air)-0.07*air*(1.0-breath)-0.02*air*beat;
    // The edge never goes quite black: a door or an airlock there can still be made out.
    c*=1.0-0.86*min(1.0,air*2.2)*smoothstep(open,open+0.6,r);
  }
  if(out0>0.0){
    // Lids that close over what is left.
    float lid=length(middle*vec2(0.72,1.1)),gap=mix(1.35,-0.5,out0);
    c=mix(c,vec3(luma(c)),0.9*out0)*(1.0-0.35*out0);
    c*=1.0-smoothstep(gap,gap+0.45,lid);
  }
  // Dark gradients without steps. Pure black stays black.
  c+=(hash(gl_FragCoord.xy+pixel.z*moves)-0.5)/200.0*step(0.004,luma(c));
  gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);
}`;
ShaderStore.ShadersStoreWGSL.siderealScreenEffectsFragmentShader = /* wgsl */ `
varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
uniform body: vec4f;
uniform place: vec4f;
uniform storm: vec4f;
uniform hue: vec4f;
uniform look: vec4f;
uniform clock: vec4f;
uniform pixel: vec4f;
uniform rays: vec4f;
uniform rayHue: vec4f;
fn hash(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
fn cloud(p: vec2f) -> f32 {
  return noise(p) * 0.55 + noise(p * 2.13 + 7.1) * 0.3 + noise(p * 4.4 + 3.7) * 0.15;
}
fn ridge(n: f32) -> f32 {
  return 1.0 - abs(n * 2.0 - 1.0);
}
fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
fn crystal(p: vec2f) -> vec3f {
  let i = floor(p);
  let f = fract(p);
  var near: vec2f = vec2f(0.0);
  var a: f32 = 9.0;
  var b: f32 = 9.0;
  var own: f32 = 0.0;
  for (var y: i32 = -1; y <= 1; y++) { for (var x: i32 = -1; x <= 1; x++) {
    let cell = vec2f(f32(x), f32(y));
    let seed = cell + vec2f(hash(i + cell), hash(i + cell + 19.7)) - f;
    let d = dot(seed, seed);
    if (d < a) {
      b = a;
      a = d;
      near = seed;
      own = hash(i + cell + 5.3);
    } else if (d < b) { b = d; }
  } }
  let turn = atan2(near.y, near.x);
  let far = sqrt(a);
  var spike: f32 = pow(ridge(noise(vec2f(turn * 3.5 + own * 30.0, far * 0.5 + own * 9.0))), 3.0);
  spike += 0.6 * pow(ridge(noise(vec2f(turn * 9.0 + own * 50.0, far * 0.8))), 4.0);
  return vec3f(spike, 1.0 - smoothstep(0.0, 0.14, sqrt(b) - far), own);
}
fn tracks(p: vec2f, cells: f32, life: f32, chance: f32, reach: f32, seed: f32) -> vec2f {
  let q = p * cells;
  let cell = floor(q);
  var f: vec2f = fract(q) - 0.5;
  let slot = uniforms.clock.x / life + hash(cell + seed);
  let n = floor(slot);
  let age = fract(slot) * life;
  if (hash(cell * 1.31 + n * 0.173 + seed) >= chance) { return vec2f(0.0); }
  let own = vec4f(hash(cell + n + seed + 2.0), hash(cell - n + seed + 9.0), hash(cell.yx + n + seed + 17.0), hash(cell.yx - n + seed + 31.0));
  let longer = reach * (0.08 + 0.92 * own.y * own.y * own.y);
  let turn = own.x * 6.2832;
  let way = vec2f(cos(turn), sin(turn));
  f -= (own.zw - 0.5) * (0.86 - 2.0 * longer);
  let along = dot(f, way);
  var off: f32 = dot(f, vec2f(-way.y, way.x));
  off += (own.z - 0.5) * select(0.12, 1.5, own.w > 0.8) * (min(along * along, longer * longer) / max(longer, 0.02) - longer * 0.4);
  let past = max(0.0, abs(along) - longer);
  let px = length(vec2f(off, past)) / (cells * 2.0 * uniforms.pixel.y);
  let thin = 1.0 - 0.45 * clamp(along / max(longer, 0.02) * 0.5 + 0.5, 0.0, 1.0);
  let now = exp(-age / 0.055) * (0.55 + 0.45 * own.w);
  return vec2f(1.0 - smoothstep(0.55 * thin, 1.75 * thin, px), exp(-px * px * 0.07) * 0.30) * now;
}
fn at(uv: vec2f) -> vec3f {
  return textureSample(textureSampler, textureSamplerSampler, clamp(uv, vec2f(0.001), vec2f(0.999))).rgb;
}
fn lamp(uv: vec2f) -> f32 {
  return max(0.0, luma(at(uv)) - 0.6);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let air = uniforms.body.x;
  let out0 = uniforms.body.y;
  let hurt = uniforms.body.z;
  let stun = uniforms.body.w;
  let shock = max(max(uniforms.place.x, uniforms.storm.z), uniforms.body.w * 0.4);
  let heat = uniforms.place.y;
  let cold = uniforms.place.z;
  let poison = uniforms.place.w;
  let dark = uniforms.look.x;
  let night = uniforms.look.y;
  let breath = uniforms.look.z;
  let beat = uniforms.look.w;
  let t = uniforms.clock.x;
  let tick = uniforms.clock.y;
  let moves = uniforms.clock.z;
  let middle = fragmentInputs.vUV * 2.0 - 1.0;
  let p = middle * vec2f(uniforms.clock.w, 1.0);
  let r = length(middle * vec2f(0.9, 0.85));
  var uv: vec2f = fragmentInputs.vUV;
  var ice: f32 = 0.0;
  var needles: f32 = 0.0;
  var tear: f32 = 0.0;
  var grit: f32 = 0.0;
  var shift: vec2f = vec2f(0.0);
  if (heat > 0.0) {
    let rise = vec2f(p.x * 7.0, p.y * 4.0 - t * 1.9);
    uv += (vec2f(noise(rise), noise(rise + 31.7)) - 0.5) * vec2f(0.011, 0.007) * heat * mix(0.3, 1.0, smoothstep(0.1, 0.9, r)) * mix(0.3, 1.0, moves);
  }
  if (poison > 0.0) { uv += vec2f(sin(t * 0.9 + p.y * 3.0), cos(t * 0.7 + p.x * 3.0)) * 0.006 * poison * smoothstep(0.25, 1.0, r) * moves; }
  if (stun > 0.0) { uv += vec2f(sin(t * 1.7 + p.y * 2.0), cos(t * 1.3 + p.x * 2.0)) * 0.007 * stun * moves; }
  if (cold > 0.0) {
    let bent = p + (vec2f(cloud(p * 3.0), cloud(p * 3.0 + 9.0)) - 0.5) * 0.07;
    let big = crystal(bent * 4.2);
    let small = crystal(bent * 12.0);
    let side = (1.0 - abs(middle)) * vec2f(uniforms.clock.w, 1.0) * 0.5;
    let inward = min(side.x, side.y) - 0.13 * cold * smoothstep(0.85, 1.25, r);
    let reach = 0.155 * cold;
    ice = 1.0 - smoothstep(reach * 0.25, reach, inward - reach * (0.75 * big.x + 0.35 * big.z + 0.25 * small.x - 0.62));
    needles = min(1.0, big.x * 0.6 + big.y * 0.3 + small.x * 0.38 + small.y * 0.12);
    uv += (vec2f(big.z, small.z) - 0.5) * 0.025 * ice;
  }
  if (shock > 0.0) {
    let often = floor(t / 0.7);
    let seldom = floor(t / 2.4);
    let into = fract(t / 2.4) * 2.4 - 0.2 - 1.5 * hash(vec2f(seldom, 3.0));
    let hiccup = smoothstep(0.0, 0.06, into) * (1.0 - smoothstep(0.12, 0.42, into)) * max(smoothstep(0.13, 0.2, uniforms.place.x) * 0.55, stun * 0.4);
    let jolt = pow(sin(3.14159 * fract(t / 0.7)), 0.7) * smoothstep(0.28, 0.55, uniforms.place.x);
    let hit = uniforms.storm.z * moves;
    let fault = mix(0.22 * max(smoothstep(0.13, 0.35, uniforms.place.x), stun * 0.4), max(hiccup, jolt), moves);
    let seed = select(select(seldom + 0.5, often, jolt >= hiccup), uniforms.storm.w, hit >= fault);
    let power = max(hit, fault);
    let turn = 6.2832 * hash(vec2f(seed, 1.7));
    let beside = mix(0.08, 0.2, hash(vec2f(seed, 4.1)));
    let heart = select(0.5 + beside * vec2f(cos(turn) / uniforms.clock.w, sin(turn)), uniforms.storm.xy, hit >= fault);
    let focus = mix(select(0.8, 0.45, hit >= fault), 1.0, smoothstep(0.05, 0.5, r));
    let swing = (1.0 - power) * 4.0 + hash(vec2f(seed, 5.0)) * 6.0;
    let d = (fragmentInputs.vUV - heart) * vec2f(uniforms.clock.w, 1.0);
    let lies = d * mix(vec2f(1.0), vec2f(0.72, 1.35), hash(vec2f(seed, 8.0)));
    let pull = exp(-dot(lies, lies) / 0.050 * (0.75 + 0.5 * noise(d * 5.0 + seed))) * power * focus;
    var bend: vec2f = vec2f(sin(d.y * 13.0 + swing) + 0.45 * sin(d.y * 31.0 - swing * 1.7), 0.35 * sin(d.x * 9.0 + swing * 0.8)) * 0.017 * pull;
    let a = hash(vec2f(seed, 11.0));
    let b = hash(vec2f(seed, 23.0));
    let mid = heart + vec2f((b - 0.5) * 0.30, (select(-1.0, 1.0, a > 0.5)) * mix(0.16, 0.30, b));
    let off = (fragmentInputs.vUV.y - mid.y + 0.03 * (1.0 - power) + (noise(vec2f(fragmentInputs.vUV.x * 5.0, seed)) - 0.5) * 0.045) / mix(0.016, 0.030, b);
    let along = (fragmentInputs.vUV.x - mid.x) / mix(0.10, 0.18, a);
    let strip = exp(-off * off - along * along) * power * focus;
    bend.x += strip * (1.0 - 0.5 * off) * (select(-0.024, 0.024, b > 0.5));
    shift = bend * moves;
    tear = max(pull * 0.8, strip);
    grit = (cloud(fragmentInputs.vUV / uniforms.pixel.xy * 0.34 + floor(t * 14.0 * moves) * 7.3) - 0.5) * tear;
  }
  if (air > 0.0) { uv = 0.5 + (uv - 0.5) * (1.0 - 0.014 * air * breath * moves); }
  let ray = uniforms.rays.x;
  var roll: f32 = 0.0;
  var gone: f32 = 0.0;
  if (ray > 0.0) {
    let worse = smoothstep(0.55, 0.95, ray) * moves;
    let bar = (fragmentInputs.vUV.y - 1.25 + 1.5 * fract(t * 0.13)) / 0.075;
    roll = exp(-bar * bar) * worse;
    let row = floor(fragmentInputs.vUV.y / uniforms.pixel.y / 3.0);
    let slot = floor(t / 5.3);
    let into = fract(t / 5.3) * 5.3 - 0.4 - 3.6 * hash(vec2f(slot, 8.0));
    let lie = (fragmentInputs.vUV.y - mix(0.12, 0.88, hash(vec2f(slot, 2.0)))) / mix(0.05, 0.11, hash(vec2f(slot, 5.0)));
    gone = smoothstep(0.0, 0.05, into) * (1.0 - smoothstep(0.13, 0.30, into)) * (1.0 - smoothstep(0.75, 1.0, abs(lie) + 0.3 * (noise(vec2f(row * 0.21, slot)) - 0.5))) * worse;
    uv.x += ((hash(vec2f(row, floor(t * 9.0))) - 0.5) * 0.016 * roll + (noise(vec2f(row * 0.11, t * 5.0 + 9.0)) - 0.5) * 0.075 * gone) / uniforms.clock.w;
  }
  var c: vec3f = at(uv);
  if (uniforms.place.x + uniforms.storm.z > 0.0) {
    let apart = tear * 0.0042 * moves;
    let near = uniforms.pixel.xy * 4.0;
    let lit = max(luma(c), max(max(luma(at(uv + vec2f(near.x, 0.0))), luma(at(uv - vec2f(near.x, 0.0)))), max(luma(at(uv + vec2f(0.0, near.y))), luma(at(uv - vec2f(0.0, near.y))))));
    let warm = at(uv + shift + vec2f(apart, 0.0));
    let cool = at(uv + shift - vec2f(apart, 0.0));
    let split = warm * vec3f(0.93, 0.54, 0.12) + cool * vec3f(0.07, 0.46, 0.88);
    c = mix(c, split, smoothstep(0.02, 0.22, tear) * smoothstep(0.0, 0.025, lit));
  }
  if (stun > 0.0) {
    let second = vec2f(0.016 + 0.006 * sin(t * 1.1) * moves, 0.005) * stun;
    let tint = vec3f(0.5) + vec3f(0.42, 0.04, -0.38) * tear;
    c = mix(c, mix(at(uv - second), at(uv + second), tint), 0.55 * stun);
  }
  let soft = max(max(air * 0.8 * smoothstep(0.3, 0.95, r), out0), stun * 0.35);
  if (air + out0 + stun > 0.0) {
    let w = soft * 0.0075 * vec2f(1.0 / uniforms.clock.w, 1.0);
    let round = at(uv + w * vec2f(1.0, 0.0)) + at(uv + w * vec2f(0.5, 0.87)) + at(uv + w * vec2f(-0.5, 0.87)) + at(uv - w * vec2f(1.0, 0.0)) + at(uv - w * vec2f(0.5, 0.87)) + at(uv - w * vec2f(-0.5, 0.87));
    c = mix(c, round / 6.0, min(1.0, soft * 2.0));
  }
  if (dark > 0.0) {
    let deep = dark * (2.0 - dark);
    let shade = mix(1.0, 0.07, smoothstep(0.18, 1.0, r));
    c = mix(c, c * (0.55 + 0.45 * smoothstep(0.02, 0.3, luma(c))) * shade, deep);
  }
  if (night > 0.0) {
    let l = luma(c);
    let a = vec2f(0.012 / uniforms.clock.w, 0.012);
    let b = a * 3.6;
    let glare = (lamp(uv + vec2f(a.x, 0.0)) + lamp(uv - vec2f(a.x, 0.0)) + lamp(uv + vec2f(0.0, a.y)) + lamp(uv - vec2f(0.0, a.y))) * 0.2 + (lamp(uv + b * 0.7) + lamp(uv - b * 0.7) + lamp(uv + b * vec2f(0.7, -0.7)) + lamp(uv + b * vec2f(-0.7, 0.7)) + lamp(uv + vec2f(b.x, 0.0)) + lamp(uv - vec2f(b.x, 0.0))) * 0.13;
    var seen: f32 = 1.05 * l / (l + 0.11);
    let grain = hash(floor(fragmentInputs.vUV / (uniforms.pixel.xy * 1.6)) + uniforms.pixel.z * 17.0) - 0.5;
    seen = max(0.0, seen * (0.86 + 0.14 * step(0.5, fract(fragmentInputs.vUV.y / uniforms.pixel.y / 3.0))) + grain * 0.34 * sqrt(l) * (1.0 - 0.6 * l));
    seen += glare * (1.0 - 0.55 * min(1.0, seen));
    var green: vec3f = mix(vec3f(0.05, 0.78, 0.30), vec3f(0.80, 1.0, 0.72), smoothstep(0.55, 1.5, seen)) * min(seen, 1.15);
    let hue = clamp(c / max(l, 0.02) - 1.0, vec3f(-1.0), vec3f(1.6));
    green *= 1.0 + 0.24 * hue;
    green *= mix(1.0, 0.45, smoothstep(0.72, 1.2, r));
    c = mix(c, green, night);
  }
  if (heat > 0.0) { c = mix(c, c * vec3f(1.13, 0.97, 0.78) + vec3f(0.20, 0.062, 0.004) * smoothstep(0.35, 1.15, r) * (0.7 + 0.3 * noise(vec2f(p.x * 2.0, p.y * 1.5 - t * 0.6))), heat); }
  if (poison > 0.0) {
    let drift = cloud(p * 1.5 + vec2f(t * 0.05, -t * 0.035) + cloud(p * 1.2 - t * 0.02) * 1.8);
    let veil = smoothstep(0.55, 1.25, r + (drift - 0.5) * 0.9);
    c = mix(c, c * vec3f(0.80, 1.04, 0.42), 0.7 * poison);
    c = mix(c, vec3f(0.36, 0.47, 0.03) * (0.15 + drift * 1.05), veil * 0.8 * poison);
  }
  if (cold > 0.0) {
    c = mix(c, c * vec3f(0.80, 0.95, 1.14) + vec3f(0.012, 0.03, 0.055) * r, cold * smoothstep(0.15, 0.9, r));
    let frost = mix(vec3f(0.24, 0.42, 0.60), vec3f(0.86, 0.94, 1.0), needles) * (0.62 + 0.24 * ice);
    c = mix(c, frost, ice * mix(0.38, 0.92, max(needles, ice * ice * 0.75)) * smoothstep(0.0, 0.45, cold));
  }
  if (shock > 0.0) {
    let dust = mix(vec3f(1.0), uniforms.hue.rgb, 0.6);
    c = max(vec3f(0.0), c * (1.0 - 0.10 * tear + 0.30 * grit) + dust * (grit * 0.05 + 0.014 * tear));
  }
  if (ray > 0.0) {
    let to = uniforms.rays.yz;
    let sun = clamp(0.5 + 0.62 * dot(p, to) / max(1.0, uniforms.clock.w * 0.6) + 0.10 * length(to), 0.0, 1.0);
    let bad = ray * ray;
    let l = luma(c);
    let hue = uniforms.rayHue.rgb;
    c = mix(c, vec3f(l) * mix(vec3f(1.0), hue, 0.30) * 1.12, ray * (0.10 + 0.42 * sun * sun));
    let fog = mix(hue, vec3f(luma(hue)), 0.22);
    c += fog * (1.0 - l) * (1.0 - l) * (0.028 * ray + bad * (0.045 + 0.125 * sun * sun));
    let grain = hash(floor(fragmentInputs.vUV / (uniforms.pixel.xy * 1.5)) + uniforms.rays.w * 17.0 + 0.5) - 0.5;
    c += mix(vec3f(1.0), hue, 0.25) * grain * (0.05 * ray + 0.09 * bad) * (0.45 + 0.9 * sqrt(max(l, 0.0))) * (1.0 + 1.2 * roll);
    c *= 1.0 - 0.20 * roll;
    let snow = mix(vec3f(1.0), hue, 0.35) * (0.10 + 0.34 * hash(vec2f(floor(fragmentInputs.vUV.x / uniforms.pixel.x / 5.0), floor(fragmentInputs.vUV.y / uniforms.pixel.y / 2.0)) + uniforms.rays.w * 3.1));
    c = mix(c, snow, gone * 0.72);
    if (moves > 0.0) {
      let more = 0.55 + 0.9 * sun;
      var hits: vec2f = tracks(p, 17.0, 0.55, (0.004 + 0.15 * bad) * more, 0.10, 3.0);
      hits = max(hits, tracks(p + 5.3, 5.0, 0.9, (0.015 * ray + 0.42 * bad) * more, 0.40, 41.0));
      hits = max(hits, tracks(p + 11.7, 1.3, 1.7, 0.55 * smoothstep(0.35, 1.0, ray), 0.46, 73.0));
      c += mix(hue, vec3f(1.0), 0.25) * hits.y + mix(hue, vec3f(1.0), 0.80) * hits.x * 0.95;
    }
  }
  if (hurt > 0.0) {
    let edge = smoothstep(0.52, 1.15, r) * (0.72 + 0.28 * beat);
    c = mix(c, vec3f(luma(c)), 0.3 * hurt);
    c = mix(c, vec3f(0.50, 0.012, 0.03) * (0.45 + 0.9 * luma(c)), edge * 0.92 * hurt);
  }
  if (air > 0.0) {
    c = mix(c, luma(c) * vec3f(0.90, 0.97, 1.06), 0.82 * air);
    c *= 1.0 - 0.1 * air;
    let open = mix(1.2, 0.5, air) - 0.07 * air * (1.0 - breath) - 0.02 * air * beat;
    c *= 1.0 - 0.86 * min(1.0, air * 2.2) * smoothstep(open, open + 0.6, r);
  }
  if (out0 > 0.0) {
    let lid = length(middle * vec2f(0.72, 1.1));
    let gap = mix(1.35, -0.5, out0);
    c = mix(c, vec3f(luma(c)), 0.9 * out0) * (1.0 - 0.35 * out0);
    c *= 1.0 - smoothstep(gap, gap + 0.45, lid);
  }
  c += (hash(fragmentInputs.position.xy + uniforms.pixel.z * moves) - 0.5) / 200.0 * step(0.004, luma(c));
  fragmentOutputs.color = vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);
}`;
