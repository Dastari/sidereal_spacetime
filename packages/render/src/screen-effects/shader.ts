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
  float tear=0.0,roll=0.0,snow=0.0,loss=0.0,shift=0.0,slip=0.0;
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
    // Hold the torn picture through a strike. Only the fine snow changes quickly.
    float seed=mix(tick*moves,storm.w,step(0.001,storm.z));
    vec2 px=floor(vUV/pixel.xy);
    float row=hash(vec2(px.y,seed));
    float grain=hash(px+floor(t*23.0*moves)*17.0);
    float focus=smoothstep(0.15,0.72,r);
    float nearBolt=1.0-smoothstep(0.05,0.82,length((vUV-storm.xy)*vec2(clock.w,1.0)));
    float power=max(max(place.x,stun*0.4),storm.z*(0.53+0.47*nearBolt));
    power*=mix(0.09,1.0,focus)*mix(0.27,1.0,moves);

    // A loose ribbon, tapered in both directions. Smaller fragments break away on either side.
    float y=px.y+seed*7.0;
    float band=floor(y/76.0);
    float phase=hash(vec2(band,seed));
    float x=vUV.x-hash(vec2(seed+11.0,band));
    float fray=noise(vec2(px.x/43.0,band+seed));
    float edge=abs(fract(y/76.0)-0.5)*76.0+(row-0.5)*6.0+(fray-0.5)*11.0;
    float wide=mix(3.0,30.0,phase*phase);
    float ribbon=(1.0-smoothstep(wide*0.3,wide+3.0,edge))
      *(1.0-smoothstep(0.04,0.52,abs(x)+(row-0.5)*0.14))*(0.28+fray);
    float scraps=noise(vec2(px.x/102.0,y/8.0));
    float bits=smoothstep(0.67,0.95,scraps+0.12*(row-0.5));
    float block=step(0.987,hash(floor(px/vec2(39.0,13.0))+seed));
    float drift=fract(vUV.y+t*0.105*moves)-0.5;
    roll=(1.0-smoothstep(0.0,0.115,abs(drift)))*power;
    tear=min(1.0,ribbon+bits*0.83+block*0.75)*power;
    shift=(tear*((phase-0.5)*0.098+(row-0.5)*0.018)+roll*0.004*(row-0.5))*moves;
    // Near the bolt a strip of the actual image loses sync, then settles back into place.
    float offset=(vUV.y-storm.y)/pixel.y+18.0*(1.0-storm.z);
    float torn=1.0-smoothstep(5.0,21.0,abs(offset+7.0*(row-0.5)+9.0*(fray-0.5)));
    slip=torn*nearBolt*storm.z*focus*moves;
    shift+=slip*(0.046+0.014*(row-0.5))*sign(phase-0.5);
    loss=min(1.0,tear*(0.28+0.71*step(0.68,row))+roll*(0.27-1.4*drift));
    snow=(grain*grain-0.14)*(tear*(0.34+0.57*row)+roll*0.24+power*0.033);
  }
  if(air>0.0)uv=0.5+(uv-0.5)*(1.0-0.014*air*breath*moves);

  // 2. The picture itself.
  vec3 c=at(uv);
  if(place.x+storm.z>0.0){
    // Keep the unshifted sample as a mask. A tear cannot drag detail into a black room.
    float apart=(tear*0.009+roll*0.002+slip*0.008)*moves;
    vec3 warm=at(uv+vec2(shift+apart,0.0)),cool=at(uv+vec2(shift-apart,0.0));
    vec3 split=warm*vec3(0.93,0.54,0.12)+cool*vec3(0.07,0.46,0.88);
    c=mix(c,split,min(1.0,tear*1.8+roll*0.6+slip*1.6)*smoothstep(0.0,0.025,luma(c)));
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
    vec3 dust=mix(vec3(1.0),hue.rgb,0.54);
    c=c*(1.0-loss)+snow*dust;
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
