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
  "look",
  "clock",
  "pixel",
];

ShaderStore.ShadersStore.siderealScreenEffectsFragmentShader = `precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec4 body;   // low air, blackout, hurt, stun
uniform vec4 place;  // interference, heat, cold, poison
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

void main(){
  float air=body.x,out0=body.y,hurt=body.z,stun=body.w;
  float shock=place.x,heat=place.y,cold=place.z,poison=place.w;
  float dark=look.x,night=look.y,breath=look.z,beat=look.w;
  float t=clock.x,tick=clock.y,moves=clock.z;
  vec2 middle=vUV*2.0-1.0;
  vec2 p=middle*vec2(clock.w,1.0);
  // 0 in the middle, 0.9 at the sides, about 1.2 in the corners.
  float r=length(middle*vec2(0.9,0.85));

  // 1. Where the picture comes from.
  vec2 uv=vUV;
  float tear=0.0,bar=0.0,ice=0.0,needles=0.0;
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
    float row=floor(vUV.y*(14.0+22.0*hash(vec2(tick,3.0))));
    tear=step(1.0-0.16*shock,hash(vec2(row,tick)))*moves;
    bar=exp(-pow((fract(vUV.y+t*0.11)-0.5)*11.0,2.0));
    uv.x+=tear*(hash(vec2(row+7.0,tick))-0.5)*0.12*shock;
    uv.x+=bar*0.004*shock*sin(vUV.y*220.0+t*9.0*moves);
  }
  if(air>0.0)uv=0.5+(uv-0.5)*(1.0-0.014*air*breath*moves);

  // 2. The picture itself.
  vec3 c=at(uv);
  if(shock>0.0){
    // A ghost to one side, amber into white.
    float apart=shock*(0.0022+0.014*tear+0.003*bar);
    float ghost=max(0.0,luma(at(uv-vec2(apart,0.0)))-luma(c));
    c+=mix(vec3(1.0,0.56,0.14),vec3(1.0,0.94,0.84),smoothstep(0.2,0.8,ghost))*ghost*0.75;
  }
  if(stun>0.0){
    // Two pictures that drift apart and back, every outline doubled in violet.
    float drift=0.55+0.45*sin(t*1.3)*moves;
    vec2 second=vec2(0.017*drift,0.004*sin(t*0.8)*moves)*stun;
    vec3 left=at(uv-second),right=at(uv+second);
    float outline=abs(luma(left)-luma(right));
    c=mix(c,(left+right)*0.5,0.6*stun);
    c+=vec3(0.50,0.16,1.0)*min(0.7,outline*1.5)*stun;
  }
  float soft=max(max(air*0.8*smoothstep(0.3,0.95,r),out0),stun*0.35);
  if(air+out0+stun>0.0){
    vec2 w=soft*0.0075*vec2(1.0/clock.w,1.0);
    vec3 ring6=at(uv+w*vec2(1.0,0.0))+at(uv+w*vec2(0.5,0.87))+at(uv+w*vec2(-0.5,0.87))
      +at(uv-w*vec2(1.0,0.0))+at(uv-w*vec2(0.5,0.87))+at(uv-w*vec2(-0.5,0.87));
    c=mix(c,ring6/6.0,min(1.0,soft*2.0));
  }

  // 3. Where the player is, seen through the night vision if it is on.
  if(dark>0.0){
    float deep=dark*(2.0-dark);
    float shade=mix(1.0,0.07,smoothstep(0.18,1.0,r));
    c=mix(c,c*(0.55+0.45*smoothstep(0.02,0.3,luma(c)))*shade,deep);
  }
  if(night>0.0){
    float l=luma(c);
    vec2 a=vec2(0.012/clock.w,0.012),b=a*2.6;
    vec4 wide=vec4(luma(at(uv+vec2(b.x,0.0))),luma(at(uv-vec2(b.x,0.0))),luma(at(uv+vec2(0.0,b.y))),luma(at(uv-vec2(0.0,b.y))));
    vec4 slant=vec4(luma(at(uv+a)),luma(at(uv-a)),luma(at(uv+a*vec2(1.0,-1.0))),luma(at(uv+a*vec2(-1.0,1.0))));
    float around=dot(wide+slant,vec4(0.125));
    float glare=dot(max(wide-0.62,0.0)+max(slant-0.62,0.0),vec4(0.22));
    // Lifts the dark a lot and the bright only a little.
    float seen=l/(l+0.13);
    // What stands out of the ground stands out more: an edge, and whatever has a colour of its own.
    float own=max(c.r,max(c.g,c.b)),tint=(own-min(c.r,min(c.g,c.b)))/max(own,0.03);
    seen*=0.74+0.5*tint*smoothstep(0.01,0.06,own);
    seen=max(0.0,seen*(1.0+1.1*clamp((l-around)/(around+0.05),-0.5,0.7)));
    float grain=hash(floor(vUV/(pixel.xy*1.6))+pixel.z*17.0)-0.5;
    seen=max(0.0,seen*(0.88+0.12*step(0.5,fract(vUV.y/pixel.y/3.0)))+grain*0.26*sqrt(l)*(1.0-0.6*l));
    seen=min(1.0,seen+glare*(1.0-0.7*min(1.0,seen)));
    vec3 green=mix(vec3(0.03,0.70,0.25),vec3(0.70,1.0,0.62),smoothstep(0.4,1.0,seen))*seen;
    // What is red or gold stays a little so: friend, foe and warnings are still told apart.
    vec3 hue=clamp(c/max(l,0.02)-1.0,-1.0,1.6);
    green*=1.0+0.24*hue;
    // The round rim of the glass.
    green*=mix(1.0,0.16,smoothstep(0.66,1.12,length(p*vec2(0.72,0.98))));
    c=mix(c,green,night);
  }
  if(heat>0.0)
    c=mix(c,c*vec3(1.13,0.97,0.78)+vec3(0.20,0.062,0.004)*smoothstep(0.35,1.15,r)*(0.7+0.3*noise(vec2(p.x*2.0,p.y*1.5-t*0.6))),heat);
  if(poison>0.0){
    float drift=cloud(p*1.5+vec2(t*0.05,-t*0.035)+cloud(p*1.2-t*0.02)*1.8);
    float veil=smoothstep(0.62,1.2,r+(drift-0.5)*0.75);
    c=mix(c,c*vec3(0.86,1.02,0.55),0.7*poison*smoothstep(0.45,1.0,r));
    c=mix(c,vec3(0.36,0.47,0.03)*(0.15+drift*1.05),veil*0.8*poison);
  }
  if(cold>0.0){
    c=mix(c,c*vec3(0.80,0.95,1.14)+vec3(0.012,0.03,0.055)*r,cold*smoothstep(0.15,0.9,r));
    vec3 frost=mix(vec3(0.24,0.42,0.60),vec3(0.86,0.94,1.0),needles)*(0.62+0.24*ice);
    c=mix(c,frost,ice*mix(0.38,0.92,max(needles,ice*ice*0.75)));
  }
  if(shock>0.0){
    c*=1.0-0.16*shock*step(0.5,fract(vUV.y/pixel.y/4.0));
    c*=1.0-0.34*shock*bar;
    float line=step(1.0-0.012*shock,hash(vec2(floor(vUV.y/pixel.y/2.0),tick+11.0)));
    line*=step(0.35,hash(vec2(floor(p.x*3.0),tick)));
    c+=line*vec3(0.50,0.46,0.40)*mix(0.4,1.0,moves);
    c+=(hash(floor(vUV/(pixel.xy*2.0))+pixel.z*13.0)-0.5)*0.10*shock;
  }

  // 4. The body: what is left of the picture for somebody who is badly off.
  if(stun>0.0){
    float edge=smoothstep(0.5,1.15,r)*(0.85+0.15*sin(t*1.3)*moves);
    c=mix(c,vec3(0.24,0.055,0.62)*(0.55+0.9*luma(c)),edge*0.9*stun);
  }
  if(air>0.0){
    c=mix(c,luma(c)*vec3(0.90,0.97,1.06),0.82*air);
    c*=1.0-0.1*air;
    float open=mix(1.2,0.44,air)-0.07*air*(1.0-breath)-0.02*air*beat;
    c*=1.0-0.97*min(1.0,air*2.2)*smoothstep(open,open+0.5,r);
  }
  if(hurt>0.0){
    float edge=smoothstep(0.52,1.15,r)*(0.72+0.28*beat);
    c=mix(c,vec3(luma(c)),0.3*hurt);
    c=mix(c,vec3(0.50,0.012,0.03)*(0.45+0.9*luma(c)),edge*0.92*hurt*(1.0-0.45*air));
  }
  if(out0>0.0){
    // Lids that close over what is left.
    float lid=length(middle*vec2(0.72,1.1)),gap=mix(1.35,-0.5,out0);
    c=mix(c,vec3(luma(c)),0.9*out0)*(1.0-0.35*out0);
    c*=1.0-smoothstep(gap,gap+0.45,lid);
  }
  // Dark gradients without steps. Pure black stays black.
  c+=(hash(gl_FragCoord.xy+pixel.z)-0.5)/200.0*step(0.004,luma(c));
  gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);
}`;
