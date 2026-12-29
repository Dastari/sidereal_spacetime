/** One draw for everything about fires aboard: flames, embers, smoke, the white cloud of an extinguisher and
 * the marks they leave. Soft quads, light and cover in one pass (premultiplied). GLSL and its WGSL twin. */

/** Below 16 the shape faces the camera, from 16 it lies on the plane its axis stands on. */
export const enum FireShape {
  /** One tongue of a flame. Stands upright and leans along the axis. */
  Tongue = 0,
  Ember = 1,
  Smoke = 2,
  Cloud = 3,
  /** Warm light in the air round a fire. */
  Glow = 4,
  /** Char on the floor. `age` is what still glows in it. */
  Scorch = 16,
  /** Soot that climbs a wall. */
  Soot = 17,
  /** Powder of the extinguisher on the floor. */
  Powder = 18,
  /** The bed of a fire on the floor: coals and low fire that all its tongues grow out of. */
  Bed = 19,
  /** Firelight: one slice of the floor, from the fire to the wall. A lit room is too bright for a lamp to
   * show in it, so the light lies over the paint. `age`: length, `seed`: half width, as shares of the reach. */
  FloorLight = 20,
  /** The same on a piece of wall. `age`: the shortest way to the wall, `roll`: the piece's middle from
   * there, `seed`: half the piece, all as shares of the reach. */
  WallLight = 21,
}

export const vertexGlsl = `
precision highp float;
attribute vec3 position;
attribute vec4 fxPlace;
attribute vec4 fxAxis;
attribute vec4 fxTint;
attribute vec4 fxSize;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
uniform vec4 clear;
varying vec4 vCoord;
varying vec4 vTint;
varying vec4 vLook;
void main(){
  float shape=fxPlace.w;
  vec2 q=position.xy;
  float c=cos(fxAxis.w);
  float s=sin(fxAxis.w);
  if(shape>20.5){
    c=1.0;
    s=0.0;
  }
  vec3 eye;
  if(shape<0.5){
    // Seen from high up a flame would be flat: it keeps a part of its height on the picture.
    vec3 foot=(view*world*vec4(fxPlace.xyz,1.0)).xyz;
    vec3 up=(view*world*vec4(fxAxis.xyz,0.0)).xyz;
    vec2 rise=up.xy;
    float seen=length(rise);
    vec2 way=seen>0.05?rise/seen:vec2(0.0,1.0);
    float tall=fxSize.y*max(seen,0.62);
    float t=q.y*0.5+0.5;
    t=t*1.06-0.06;
    eye=foot+vec3(vec2(way.y,-way.x)*q.x*fxSize.x+way*t*tall,up.z*t*fxSize.y);
    eye*=1.0-0.25/max(length(eye),1.0);
  } else if(shape<15.5){
    vec3 center=(view*world*vec4(fxPlace.xyz,1.0)).xyz;
    eye=center+vec3(vec2(c*q.x-s*q.y,s*q.x+c*q.y)*fxSize.xy,0.0);
    eye*=1.0-min(0.6*fxSize.x,0.3)/max(length(center),1.0);
  } else {
    vec3 n=fxAxis.xyz;
    vec3 u=normalize(cross(abs(n.y)<0.9?vec3(0.0,1.0,0.0):vec3(0.0,0.0,1.0),n));
    vec3 v=cross(n,u);
    vec2 k=q*fxSize.xy;
    vec2 turned=vec2(c*k.x-s*k.y,s*k.x+c*k.y);
    eye=(view*world*vec4(fxPlace.xyz+u*turned.x+v*turned.y,1.0)).xyz;
  }
  // How far beside the player this lies on the picture, in metres where they stand.
  vec3 me=(view*world*vec4(clear.xyz,1.0)).xyz;
  float beside=clear.w>0.0?length(eye.xy*(me.z/eye.z)-me.xy)/clear.w:9.0;
  vCoord=vec4(q,shape,beside);
  vTint=fxTint;
  vLook=shape>20.5?vec4(fxSize.z,fxAxis.w,fxSize.w,0.0):vec4(fxSize.z,fxSize.w,c,s);
  gl_Position=projection*vec4(eye,1.0);
}`;

export const fragmentGlsl = `
precision highp float;
varying vec4 vCoord;
varying vec4 vTint;
varying vec4 vLook;
uniform float time;
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p);
  vec2 f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
float inside(float d,float edge,float soft){ return 1.0-smoothstep(edge-soft,edge+soft,d); }
// White-yellow where it is hottest, then orange, and a dark red at the rim and the tips.
vec3 ramp(float h,vec3 tint){
  vec3 col=mix(vec3(0.46,0.035,0.012),tint,smoothstep(0.05,0.26,h));
  col=mix(col,vec3(1.0,0.60,0.08),smoothstep(0.26,0.52,h));
  return mix(col,vec3(1.0,0.94,0.66),smoothstep(0.55,0.95,h))*(1.0+0.3*h);
}
void main(){
  vec2 p=vCoord.xy;
  float shape=vCoord.z;
  vec3 tint=vTint.rgb;
  float power=vTint.a;
  float age=vLook.x;
  float seed=vLook.y;
  float r=length(p);
  if(shape<0.5){
    float t=p.y*0.5+0.5;
    float x=p.x+(noise(vec2(p.x*0.9+seed*31.0,t*1.7-time*1.6+seed*17.0))-0.5)*(0.3+0.85*t)*t*1.3;
    float n=noise(vec2(x*2.1+seed*53.0,t*2.5-time*2.5))*0.62+noise(vec2(x*4.6+seed*11.0,t*5.6-time*4.3))*0.38;
    float wide=0.92*pow(1.0-t,0.8)*mix(0.8,1.0,smoothstep(0.0,0.3,t))+0.001;
    // Towards the tip it hangs together less and less, until pieces fly off.
    float fire=(1.0-abs(x)/wide)*(1.0-0.45*t)+(n-0.5)*(0.55+1.75*t)-0.16*t-(1.0-smoothstep(0.0,0.3,t))*(0.1+1.1*abs(p.x));
    float body=smoothstep(0.02,0.2,fire)*inside(abs(p.x),0.86,0.13)*smoothstep(0.0,0.2,t)*(1.0-smoothstep(0.86,1.0,t));
    float h=clamp(fire*(1.28-0.95*t)+0.22*(1.0-t)*(1.0-t),0.0,1.0);
    gl_FragColor=vec4(ramp(h*(0.45+0.55*power),tint)*body*power,body*power*mix(0.66,0.95,smoothstep(0.05,0.4,h)));
    return;
  }
  if(shape<1.5){
    float core=exp(-30.0*r*r);
    float glow=exp(-7.0*r*r)*inside(r,0.85,0.15);
    gl_FragColor=vec4((tint*glow*0.8+vec3(1.0,0.86,0.5)*core)*power,core*power);
    return;
  }
  float seen=smoothstep(0.55,1.35,vCoord.w);
  if(shape<2.5){
    // Rolls of smoke: lit warm from the fire below, dark at the rim.
    vec2 q=p*1.6+seed*37.0;
    float n=noise(q+vec2(0.0,-time*0.22))*0.62+noise(q*2.4+vec2(time*0.13,-time*0.3))*0.38;
    float d=r+0.85*(n-0.5);
    float puff=inside(d,0.55,0.32)*inside(r,0.86,0.14);
    float cover=puff*power*mix(0.14,1.0,seen);
    vec3 col=mix(tint,tint*2.1,clamp(n*1.3-0.25+0.25*(vLook.w*p.x+vLook.z*p.y),0.0,1.0));
    col+=vec3(1.0,0.34,0.07)*age*0.5*smoothstep(0.35,0.75,n);
    gl_FragColor=vec4(col*cover,cover);
    return;
  }
  if(shape<3.5){
    // A heavy white roll. It does not fade, it is eaten from its rim: so it stays dense while it settles.
    vec2 q=p*1.5+seed*41.0;
    float n=noise(q+time*0.12)*0.58+noise(q*2.7-time*0.2)*0.3+noise(q*6.0)*0.12;
    float d=r*0.92+0.75*(n-0.5)+1.05*max(0.0,age-0.25);
    float puff=inside(d,0.58,0.15)*inside(r,0.88,0.12);
    float up=vLook.z*p.y+vLook.w*p.x;
    float shade=clamp(0.70+0.34*up+0.65*(n-0.5)-0.30*r*r,0.0,1.0);
    vec3 col=mix(vec3(0.64,0.76,0.90),tint,shade);
    float cover=puff*power*mix(0.3,1.0,seen);
    gl_FragColor=vec4(col*cover,cover);
    return;
  }
  if(shape<4.5){
    float f=max(0.0,1.0-r);
    gl_FragColor=vec4(tint*f*f*power,0.0);
    return;
  }
  if(shape<16.5){
    // Char: black in the middle, ragged tongues outwards, a brown rim and pale ash.
    float a=atan(p.y,p.x);
    float ray=noise(vec2(a*2.6+20.0,seed*61.0))*0.6+noise(vec2(a*6.4+50.0,seed*23.0))*0.4;
    float grain=noise(p*7.0+seed*19.0)*0.6+noise(p*17.0+seed*5.0)*0.4;
    float d=r*(1.42-0.75*ray)+0.22*(grain-0.5);
    float burnt=inside(d+0.34*(grain-0.5),0.42,0.09);
    float soot=inside(d,0.68,0.3)*0.62;
    // How deep it went stands in the tint: a small fire leaves brown and grey, a large one black.
    float deep=tint.r;
    // Where the surface below is burnt itself (tint.g), only the glow is left to draw.
    float cover=max(burnt*mix(0.8,0.98,deep),soot*mix(0.6,1.0,deep))*power*(1.0-tint.g);
    vec3 col=mix(vec3(0.085,0.05,0.032),mix(vec3(0.10,0.075,0.06),vec3(0.020,0.017,0.017),deep),burnt);
    float ash=smoothstep(0.58,0.78,grain)*burnt*mix(0.4,0.22,deep);
    col=mix(col,vec3(0.17,0.16,0.155),ash);
    // Cracks that still glow.
    float crack=1.0-smoothstep(0.0,0.07,abs(noise(p*5.0+seed*71.0)-0.5));
    float ember=crack*burnt*age*(0.65+0.35*noise(p*3.0+time*0.7));
    gl_FragColor=vec4(col*cover+vec3(1.0,0.27,0.03)*ember*power*1.3,cover);
    return;
  }
  if(shape<17.5){
    // Up the wall from the floor: narrow and black below, wide and thin above.
    float t=p.y*0.5+0.5;
    float n=noise(vec2(p.x*2.6+seed*47.0,t*2.2+seed*13.0))*0.62+noise(vec2(p.x*8.0+seed*7.0,t*4.0))*0.38;
    float wide=0.40+0.38*t;
    float d=abs(p.x)/wide+0.75*(n-0.5);
    float cover=inside(d,0.62,0.34)*(1.0-smoothstep(0.42,0.98,t+0.3*(n-0.5)))*mix(0.95,0.62,t);
    cover*=inside(abs(p.x),0.9,0.1)*power;
    gl_FragColor=vec4(mix(vec3(0.012,0.010,0.012),vec3(0.055,0.034,0.026),t)*cover,cover);
    return;
  }
  if(shape>18.5&&shape<19.5){
    float slow=noise(p*2.2+vec2(seed*43.0,time*0.35));
    float n=noise(p*4.2+vec2(seed*19.0,-time*0.8))*0.6+noise(p*9.0+vec2(time*0.5,seed*7.0))*0.4;
    float d=r+0.55*(slow-0.5)+0.3*(n-0.5);
    float body=inside(d,0.55,0.3)*inside(r,0.88,0.12);
    // Dark coals lie between the glowing ones.
    float h=clamp((1.0-d)*1.15+(n-0.5)*1.1-0.05,0.0,1.0);
    gl_FragColor=vec4(ramp(h*(0.45+0.55*power),tint)*mix(0.35,1.0,smoothstep(0.08,0.35,h))*body*power,body*power*0.92);
    return;
  }
  if(shape>19.5){
    float t=p.y*0.5+0.5;
    float far;
    if(shape<20.5){
      if(abs(p.x)>t) discard;
      far=age*length(vec2(t,p.x*seed/max(age,0.001)));
    } else {
      // As if the light stood at a third of the wall's height.
      float along=seed+p.x*vLook.z;
      far=length(vec3(age,along,(t-0.3)*0.34));
    }
    float light=max(0.0,1.0-far);
    light=light*light*(shape<20.5?1.0:1.0-smoothstep(0.62,1.0,t));
    float cover=light*0.62*power;
    gl_FragColor=vec4(tint*cover*(1.0+0.5*light),cover*0.82);
    return;
  }
  float grain=noise(p*4.0+seed*29.0)*0.55+noise(p*13.0+seed*3.0)*0.45;
  float cover=inside(r+0.7*(grain-0.5),0.5,0.36)*power*(0.72+0.28*grain)*inside(r,0.9,0.1);
  gl_FragColor=vec4(tint*(0.86+0.2*grain)*cover,cover);
}`;

export const vertexWgsl = /* wgsl */ `
attribute position: vec3f;
attribute fxPlace: vec4f;
attribute fxAxis: vec4f;
attribute fxTint: vec4f;
attribute fxSize: vec4f;
uniform world: mat4x4f;
uniform view: mat4x4f;
uniform projection: mat4x4f;
uniform clear: vec4f;
varying vCoord: vec4f;
varying vTint: vec4f;
varying vLook: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let shape = vertexInputs.fxPlace.w;
  let q = vertexInputs.position.xy;
  let size = vertexInputs.fxSize;
  let c = select(cos(vertexInputs.fxAxis.w),1.0,shape>20.5);
  let s = select(sin(vertexInputs.fxAxis.w),0.0,shape>20.5);
  let frame = uniforms.view*uniforms.world;
  let turned = vec2f(c*q.x-s*q.y,s*q.x+c*q.y)*size.xy;
  var eye: vec3f;
  if(shape<0.5){
    // Seen from high up a flame would be flat: it keeps a part of its height on the picture.
    let foot = (frame*vec4f(vertexInputs.fxPlace.xyz,1.0)).xyz;
    let up = (frame*vec4f(vertexInputs.fxAxis.xyz,0.0)).xyz;
    let seen = length(up.xy);
    var way: vec2f = vec2f(0.0,1.0);
    if(seen>0.05) { way=up.xy/seen; }
    let tall = size.y*max(seen,0.62);
    let t = (q.y*0.5+0.5)*1.06-0.06;
    eye=foot+vec3f(vec2f(way.y,-way.x)*q.x*size.x+way*t*tall,up.z*t*size.y);
    eye*=1.0-0.25/max(length(eye),1.0);
  } else if(shape<15.5){
    let centre = (frame*vec4f(vertexInputs.fxPlace.xyz,1.0)).xyz;
    eye=centre+vec3f(turned,0.0);
    eye*=1.0-min(0.6*size.x,0.3)/max(length(centre),1.0);
  } else {
    let n = vertexInputs.fxAxis.xyz;
    let u = normalize(cross(select(vec3f(0.0,0.0,1.0),vec3f(0.0,1.0,0.0),abs(n.y)<0.9),n));
    let v = cross(n,u);
    let k = q*size.xy;
    eye=(frame*vec4f(vertexInputs.fxPlace.xyz+u*(c*k.x-s*k.y)+v*(s*k.x+c*k.y),1.0)).xyz;
  }
  // How far beside the player this lies on the picture, in metres where they stand.
  let me = (frame*vec4f(uniforms.clear.xyz,1.0)).xyz;
  var beside: f32 = 9.0;
  if(uniforms.clear.w>0.0) { beside=length(eye.xy*(me.z/eye.z)-me.xy)/uniforms.clear.w; }
  vertexOutputs.vCoord=vec4f(q,shape,beside);
  vertexOutputs.vTint=vertexInputs.fxTint;
  vertexOutputs.vLook=select(vec4f(size.z,size.w,c,s),vec4f(size.z,vertexInputs.fxAxis.w,size.w,0.0),shape>20.5);
  vertexOutputs.position=uniforms.projection*vec4f(eye,1.0);
}`;

export const fragmentWgsl = /* wgsl */ `
varying vCoord: vec4f;
varying vTint: vec4f;
varying vLook: vec4f;
uniform time: f32;
fn hash(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx)*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2f(1.0,0.0)),f.x),mix(hash(i+vec2f(0.0,1.0)),hash(i+vec2f(1.0,1.0)),f.x),f.y);
}
fn inside(d: f32, edge: f32, soft: f32) -> f32 { return 1.0-smoothstep(edge-soft,edge+soft,d); }
// White-yellow where it is hottest, then orange, and a dark red at the rim and the tips.
fn ramp(h: f32, tint: vec3f) -> vec3f {
  var col: vec3f = mix(vec3f(0.46,0.035,0.012),tint,smoothstep(0.05,0.26,h));
  col=mix(col,vec3f(1.0,0.60,0.08),smoothstep(0.26,0.52,h));
  return mix(col,vec3f(1.0,0.94,0.66),smoothstep(0.55,0.95,h))*(1.0+0.3*h);
}
fn look(p: vec2f, shape: f32, beside: f32, tint: vec3f, power: f32, age: f32, seed: f32, c: f32, s: f32, time: f32) -> vec4f {
  let r = length(p);
  let t = p.y*0.5+0.5;
  if(shape<0.5){
    let x = p.x+(noise(vec2f(p.x*0.9+seed*31.0,t*1.7-time*1.6+seed*17.0))-0.5)*(0.3+0.85*t)*t*1.3;
    let n = noise(vec2f(x*2.1+seed*53.0,t*2.5-time*2.5))*0.62+noise(vec2f(x*4.6+seed*11.0,t*5.6-time*4.3))*0.38;
    let wide = 0.92*pow(max(0.0,1.0-t),0.8)*mix(0.8,1.0,smoothstep(0.0,0.3,t))+0.001;
    // Towards the tip it hangs together less and less, until pieces fly off.
    let fire = (1.0-abs(x)/wide)*(1.0-0.45*t)+(n-0.5)*(0.55+1.75*t)-0.16*t-(1.0-smoothstep(0.0,0.3,t))*(0.1+1.1*abs(p.x));
    let body = smoothstep(0.02,0.2,fire)*inside(abs(p.x),0.86,0.13)*smoothstep(0.0,0.2,t)*(1.0-smoothstep(0.86,1.0,t));
    let h = clamp(fire*(1.28-0.95*t)+0.22*(1.0-t)*(1.0-t),0.0,1.0);
    return vec4f(ramp(h*(0.45+0.55*power),tint)*body*power,body*power*mix(0.66,0.95,smoothstep(0.05,0.4,h)));
  }
  if(shape<1.5){
    let core = exp(-30.0*r*r);
    let glow = exp(-7.0*r*r)*inside(r,0.85,0.15);
    return vec4f((tint*glow*0.8+vec3f(1.0,0.86,0.5)*core)*power,core*power);
  }
  let seen = smoothstep(0.55,1.35,beside);
  if(shape<2.5){
    // Rolls of smoke: lit warm from the fire below, dark at the rim.
    let q = p*1.6+seed*37.0;
    let n = noise(q+vec2f(0.0,-time*0.22))*0.62+noise(q*2.4+vec2f(time*0.13,-time*0.3))*0.38;
    let d = r+0.85*(n-0.5);
    let cover = inside(d,0.55,0.32)*inside(r,0.86,0.14)*power*mix(0.14,1.0,seen);
    var col: vec3f = mix(tint,tint*2.1,clamp(n*1.3-0.25+0.25*(s*p.x+c*p.y),0.0,1.0));
    col+=vec3f(1.0,0.34,0.07)*age*0.5*smoothstep(0.35,0.75,n);
    return vec4f(col*cover,cover);
  }
  if(shape<3.5){
    // A heavy white roll. It does not fade, it is eaten from its rim: so it stays dense while it settles.
    let q = p*1.5+seed*41.0;
    let n = noise(q+time*0.12)*0.58+noise(q*2.7-time*0.2)*0.3+noise(q*6.0)*0.12;
    let d = r*0.92+0.75*(n-0.5)+1.05*max(0.0,age-0.25);
    let up = c*p.y+s*p.x;
    let shade = clamp(0.70+0.34*up+0.65*(n-0.5)-0.30*r*r,0.0,1.0);
    let cover = inside(d,0.58,0.15)*inside(r,0.88,0.12)*power*mix(0.3,1.0,seen);
    return vec4f(mix(vec3f(0.64,0.76,0.90),tint,shade)*cover,cover);
  }
  if(shape<4.5){
    let f = max(0.0,1.0-r);
    return vec4f(tint*f*f*power,0.0);
  }
  if(shape<16.5){
    // Char: black in the middle, ragged tongues outwards, a brown rim and pale ash.
    let a = atan2(p.y,p.x);
    let ray = noise(vec2f(a*2.6+20.0,seed*61.0))*0.6+noise(vec2f(a*6.4+50.0,seed*23.0))*0.4;
    let grain = noise(p*7.0+seed*19.0)*0.6+noise(p*17.0+seed*5.0)*0.4;
    let d = r*(1.42-0.75*ray)+0.22*(grain-0.5);
    let burnt = inside(d+0.34*(grain-0.5),0.42,0.09);
    // How deep it went stands in the tint: a small fire leaves brown and grey, a large one black.
    let deep = tint.r;
    // Where the surface below is burnt itself (tint.g), only the glow is left to draw.
    let cover = max(burnt*mix(0.8,0.98,deep),inside(d,0.68,0.3)*0.62*mix(0.6,1.0,deep))*power*(1.0-tint.g);
    var col: vec3f = mix(vec3f(0.085,0.05,0.032),mix(vec3f(0.10,0.075,0.06),vec3f(0.020,0.017,0.017),deep),burnt);
    col=mix(col,vec3f(0.17,0.16,0.155),smoothstep(0.58,0.78,grain)*burnt*mix(0.4,0.22,deep));
    // Cracks that still glow.
    let crack = 1.0-smoothstep(0.0,0.07,abs(noise(p*5.0+seed*71.0)-0.5));
    let ember = crack*burnt*age*(0.65+0.35*noise(p*3.0+time*0.7));
    return vec4f(col*cover+vec3f(1.0,0.27,0.03)*ember*power*1.3,cover);
  }
  if(shape<17.5){
    // Up the wall from the floor: narrow and black below, wide and thin above.
    let n = noise(vec2f(p.x*2.6+seed*47.0,t*2.2+seed*13.0))*0.62+noise(vec2f(p.x*8.0+seed*7.0,t*4.0))*0.38;
    let d = abs(p.x)/(0.40+0.38*t)+0.75*(n-0.5);
    let cover = inside(d,0.62,0.34)*(1.0-smoothstep(0.42,0.98,t+0.3*(n-0.5)))*mix(0.95,0.62,t)*inside(abs(p.x),0.9,0.1)*power;
    return vec4f(mix(vec3f(0.012,0.010,0.012),vec3f(0.055,0.034,0.026),t)*cover,cover);
  }
  if(shape>18.5&&shape<19.5){
    let slow = noise(p*2.2+vec2f(seed*43.0,time*0.35));
    let n = noise(p*4.2+vec2f(seed*19.0,-time*0.8))*0.6+noise(p*9.0+vec2f(time*0.5,seed*7.0))*0.4;
    let d = r+0.55*(slow-0.5)+0.3*(n-0.5);
    let body = inside(d,0.55,0.3)*inside(r,0.88,0.12);
    // Dark coals lie between the glowing ones.
    let h = clamp((1.0-d)*1.15+(n-0.5)*1.1-0.05,0.0,1.0);
    return vec4f(ramp(h*(0.45+0.55*power),tint)*mix(0.35,1.0,smoothstep(0.08,0.35,h))*body*power,body*power*0.92);
  }
  if(shape>19.5){
    var far: f32;
    var high: f32 = 1.0;
    if(shape<20.5){
      if(abs(p.x)>t) { return vec4f(0.0); }
      far=age*length(vec2f(t,p.x*seed/max(age,0.001)));
    } else {
      // As if the light stood at a third of the wall's height.
      far=length(vec3f(age,seed+p.x*c,(t-0.3)*0.34));
      high=1.0-smoothstep(0.62,1.0,t);
    }
    var light: f32 = max(0.0,1.0-far);
    light=light*light*high;
    let cover = light*0.62*power;
    return vec4f(tint*cover*(1.0+0.5*light),cover*0.82);
  }
  let grain = noise(p*4.0+seed*29.0)*0.55+noise(p*13.0+seed*3.0)*0.45;
  let cover = inside(r+0.7*(grain-0.5),0.5,0.36)*power*(0.72+0.28*grain)*inside(r,0.9,0.1);
  return vec4f(tint*(0.86+0.2*grain)*cover,cover);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  fragmentOutputs.color=look(fragmentInputs.vCoord.xy,fragmentInputs.vCoord.z,fragmentInputs.vCoord.w,fragmentInputs.vTint.rgb,fragmentInputs.vTint.a,fragmentInputs.vLook.x,fragmentInputs.vLook.y,fragmentInputs.vLook.z,fragmentInputs.vLook.w,uniforms.time);
}`;
