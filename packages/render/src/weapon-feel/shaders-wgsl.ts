/** Babylon WGSL counterparts of the soft and solid passes in batch.ts.
 * Shape and Part travel in the same instance attributes on both backends. */
export const softVertex = /* wgsl */ `
attribute position: vec3f;
attribute fxPlace: vec4f;
attribute fxAxis: vec4f;
attribute fxTint: vec4f;
attribute fxSize: vec4f;
uniform world: mat4x4f;
uniform view: mat4x4f;
uniform projection: mat4x4f;
varying vCoord: vec4f;
varying vTint: vec4f;
varying vLook: vec4f;
// A unit direction folded onto a square, 12 bits a side: see packDirection.
fn direction(v: f32) -> vec3f {
  let highBits = floor(v/4096.0);
  let e = vec2f(highBits,v-highBits*4096.0)/2047.5-1.0;
  var n: vec3f = vec3f(e,1.0-abs(e.x)-abs(e.y));
  if(n.z<0.0) { n=vec3f((1.0-abs(n.yx))*select(vec2f(1.0),vec2f(-1.0),n.xy<vec2f(0.0)),n.z); }
  return normalize(n);
}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let shape = floor(vertexInputs.fxPlace.w);
  let hot = fract(vertexInputs.fxPlace.w)/0.98;
  let q = vertexInputs.position.xy;
  var eye: vec3f;
  var along: f32 = q.y;
  var ratio: f32 = 1.0;
  var age: f32 = vertexInputs.fxSize.z;
  let c = cos(vertexInputs.fxAxis.w);
  let s = sin(vertexInputs.fxAxis.w);
  if(shape<15.5){
    let centre = (uniforms.view*uniforms.world*vec4f(vertexInputs.fxPlace.xyz,1.0)).xyz;
    let turned = vec2f(c*q.x-s*q.y,s*q.x+c*q.y);
    eye=centre+vec3f(turned*vertexInputs.fxSize.xy,0.0);
    // Bring soft light in front of the surface it sits on without moving it on screen.
    let lift = min(0.7*vertexInputs.fxSize.x,0.35);
    eye*=1.0-lift/max(length(centre),1.0);
  } else if(shape<31.5){
    let tail = (uniforms.view*uniforms.world*vec4f(vertexInputs.fxPlace.xyz,1.0)).xyz;
    let axis = (uniforms.view*uniforms.world*vec4f(vertexInputs.fxAxis.xyz,0.0)).xyz;
    let len = max(length(axis),0.0001);
    let dir = axis/len;
    var side: vec3f = cross(dir,normalize(tail+axis*0.5));
    side=side/max(length(side),0.02);
    let t = q.y*0.5+0.5;
    // The strip runs one width past both ends for round caps.
    var at: f32 = mix(-vertexInputs.fxSize.x,len+vertexInputs.fxSize.x,t);
    var wide: f32 = vertexInputs.fxSize.x;
    if(shape>23.5){
      // A ribbon piece carries the width, strength and direction of both its ends, so it shares
      // each edge with its neighbour: no gap and no overlap.
      let way = (uniforms.view*uniforms.world*vec4f(direction(select(vertexInputs.fxSize.w,vertexInputs.fxSize.z,t<0.5)),0.0)).xyz;
      at=len*t;
      side=cross(way,normalize(tail+dir*at));
      side=side/max(length(side),0.02);
      wide=mix(vertexInputs.fxSize.y,vertexInputs.fxSize.x,t);
      age=mix(vertexInputs.fxAxis.w,1.0,t);
    }
    eye=tail+dir*at+side*q.x*wide;
    ratio=len/vertexInputs.fxSize.x;
    along=at/vertexInputs.fxSize.x;
  } else {
    let n = vertexInputs.fxAxis.xyz;
    let u = normalize(cross(n,select(vec3f(1.0,0.0,0.0),vec3f(0.0,1.0,0.0),abs(n.y)<0.9)));
    let v = cross(n,u);
    let turned = vec2f(c*q.x-s*q.y,s*q.x+c*q.y)*vertexInputs.fxSize.xy;
    eye=(uniforms.view*uniforms.world*vec4f(vertexInputs.fxPlace.xyz+u*turned.x+v*turned.y,1.0)).xyz;
  }
  vertexOutputs.vCoord=vec4f(q.x,along,ratio,shape);
  vertexOutputs.vTint=vertexInputs.fxTint;
  vertexOutputs.vLook=vec4f(hot,age,vertexInputs.fxSize.w,0.0);
  vertexOutputs.position=uniforms.projection*vec4f(eye,1.0);
}`;

export const softFragment = /* wgsl */ `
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
// 1 inside the edge, 0 outside, with an even soft step.
fn inside(d: f32, edge: f32, soft: f32) -> f32 { return 1.0-smoothstep(edge-soft,edge+soft,d); }
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = fragmentInputs.vCoord.xy;
  let ratio = fragmentInputs.vCoord.z;
  var shape: f32 = fragmentInputs.vCoord.w;
  let portion = select(0.0,floor((shape+0.5)/5.0),shape<15.5);
  shape-=portion*5.0;
  let tint = fragmentInputs.vTint.rgb;
  var power: f32 = fragmentInputs.vTint.a;
  let hot = fragmentInputs.vLook.x;
  let age = fragmentInputs.vLook.y;
  let seed = fragmentInputs.vLook.z;
  let pale = mix(tint,vec3f(1.0),0.55);
  var col: vec3f = vec3f(0.0);
  var cover: f32 = 0.0;
  let r = length(p);
  if(shape<0.5){
    let f = max(0.0,1.0-r);
    col=tint*f*f*f+vec3f(1.0)*hot*pow(max(0.0,1.0-2.6*r),2.0);
  } else if(shape<1.5){
    // Burning gas: a hot knot and a few thin ragged jets, never the same twice.
    let a = atan2(p.y,p.x);
    let jet = noise(vec2f(a*1.9+20.0,seed*83.0))*noise(vec2f(a*4.3+40.0,seed*47.0));
    let reach = 0.2+1.5*jet*jet;
    let d = r/(reach*(1.0-0.3*age));
    let gas = exp(-2.6*d*d)*(0.75+0.5*noise(p*7.0+seed*29.0));
    let core = exp(-34.0*r*r);
    col=tint*gas*1.1+pale*gas*gas*0.6+vec3f(1.0)*hot*core*1.2;
    col*=inside(r,0.92,0.08);
    cover=min(1.0,gas*0.55+core*0.5)*inside(r,0.92,0.08);
  } else if(shape<2.5){
    let d = r+0.55*(noise(p*2.1+seed*37.0+vec2f(0.0,-age*1.4))-0.5);
    let puff = inside(d,mix(0.62,0.7,age),0.2);
    let shade = 0.78+0.3*p.y+0.18*(noise(p*3.0+seed*11.0)-0.5);
    cover=puff*power;
    // Smoke near a hot barrel still carries the flash.
    fragmentOutputs.color=vec4f((tint*shade+vec3f(1.0,0.5,0.18)*hot*pow(max(0.0,1.0-1.3*age),4.0)*(1.0-r))*cover,cover);
    return fragmentOutputs;
  } else if(shape<3.5){
    // Optic bloom: a small hard point and a short thin streak.
    let h = exp(-2200.0*p.y*p.y)*pow(max(0.0,1.0-abs(p.x)),3.0);
    col=pale*h*0.7+tint*exp(-46.0*r*r)*0.8;
    col+=vec3f(1.0)*hot*exp(-260.0*r*r);
    cover=exp(-120.0*r*r)*0.7;
  } else if(shape<4.5){
    // Ember.
    col=tint*exp(-9.0*r*r)*inside(r,0.9,0.1)+vec3f(1.0)*hot*exp(-38.0*r*r);
    cover=exp(-14.0*r*r)*0.7*inside(r,0.9,0.1);
  } else if(shape<16.5){
    // Tracer: hot slug in front, tapering tail behind.
    let t = clamp(p.y/ratio,0.0,1.0);
    let over = max(0.0,p.y-ratio);
    let w = mix(0.1,0.72,pow(t,1.6));
    let d = length(vec2f(p.x/w,over/0.72));
    cover=inside(d,0.8,0.2)*pow(t,1.6)*0.85;
    col=tint*inside(d,0.95,0.3)*pow(t,1.3);
    col=mix(col,vec3f(1.0),inside(d,0.5,0.16)*smoothstep(0.35,0.92,t)*hot);
    col+=tint*0.35*exp(-4.0*p.x*p.x)*t*step(over,0.001);
  } else if(shape<17.5){
    // Beam: a white line in a coloured sheath that thins, then breaks into dashes.
    let open = 1.0-age;
    let ends = smoothstep(-1.0,0.2,p.y)*smoothstep(-1.0,0.2,ratio-p.y);
    let broken = smoothstep(age*1.15-0.25,age*1.15,noise(vec2f(p.y*0.11+seed*50.0,seed*9.0))+0.12);
    let d = abs(p.x);
    let w = 0.2+0.8*open;
    col=tint*inside(d,0.42*w,0.09)*0.95+tint*0.6*exp(-7.0*p.x*p.x/(w*w))*inside(d,0.9,0.1);
    col=mix(col,vec3f(1.0),inside(d,0.17*w,0.06)*hot*open);
    col*=ends*broken;
    cover=inside(d,0.42*w,0.09)*0.8*open*ends*broken;
  } else if(shape<18.5){
    // Flame out of the barrel, ragged and different on both sides.
    let t = clamp(p.y/ratio,0.0,1.0);
    let w = 1.7*pow(t+0.04,0.5)*pow(1.0-t,1.15);
    let ragged = noise(vec2f(t*6.0-age*5.0+seed*31.0,step(0.0,p.x)*7.0+seed*17.0));
    let d = abs(p.x)/max(0.001,w*(0.4+0.85*ragged));
    let body = step(0.0,p.y)*step(p.y,ratio);
    col=tint*inside(d,0.92,0.09);
    col=mix(col,pale,inside(d,0.6,0.09)*(1.0-0.5*t));
    cover=inside(d,0.92,0.09)*body*(1.0-0.5*age)*0.9;
    col=mix(col,vec3f(1.0),inside(d,0.36,0.09)*(1.0-smoothstep(0.35,0.75,t))*hot);
    col*=body*(1.0-0.5*age);
  } else if(shape<19.5){
    let t = clamp(p.y/ratio,0.0,1.0);
    let d = length(vec2f(p.x/mix(0.12,0.72,t),max(0.0,p.y-ratio)));
    col=tint*inside(d,0.75,0.25)*t;
    col=mix(col,vec3f(1.0),inside(d,0.4,0.15)*t*hot);
  } else if(shape<20.5){
    // Hot air: thin lines that waver as they climb.
    let t = clamp(p.y/ratio,0.0,1.0);
    let x = p.x-0.45*t*sin(5.0*t-uniforms.time*7.0+seed*40.0);
    let stroke = exp(-38.0*x*x)+0.6*exp(-70.0*(x-0.34)*(x-0.34));
    col=tint*stroke*sin(3.14159265*t);
  } else if(shape<21.5){
    // Dart of light with round ends.
    let over = max(max(0.0,-p.y),p.y-ratio);
    let d = length(vec2f(p.x,over));
    cover=inside(d,0.55,0.07)*0.9;
    col=tint*cover;
    col=mix(col,vec3f(1.0),inside(d,0.29,0.06)*hot);
    col+=tint*0.5*pow(max(0.0,1.0-d),1.8);
  } else if(shape<22.5){
    // Plasma slug: a dense hot head, and a sheath that tears off behind it.
    let t = clamp(p.y/ratio,0.0,1.0);
    let over = max(0.0,p.y-ratio);
    let tear = noise(vec2f(p.x*2.6+seed*31.0,p.y*1.5-uniforms.time*46.0));
    let fine = noise(vec2f(p.x*6.0+seed*13.0,p.y*3.4-uniforms.time*70.0));
    let w = mix(0.22,0.8,pow(t,0.7))*(0.62+0.38*mix(tear,1.0,t*t));
    let d = length(vec2f(p.x/w,over/0.8));
    let torn = mix(smoothstep(0.3,0.62,0.6*tear+0.4*fine+0.5*t),1.0,t*t);
    let body = inside(d,0.88,0.16)*torn*smoothstep(0.0,0.25,t);
    cover=body*0.9;
    col=mix(tint*tint*0.7,tint,0.35+0.65*fine)*body;
    let heart = inside(length(vec2f(p.x/(0.42*w+0.05),over/0.42)),0.8,0.3)*smoothstep(0.45,0.95,t);
    col=mix(col,vec3f(1.0),heart*hot);
    col+=tint*0.35*exp(-3.4*p.x*p.x)*pow(t,1.5)*step(over,0.9)*(1.0-over);
  } else if(shape<23.5){
    // Electric arc: straight hops between knots that jump many times a second, and one thin fork.
    let beat = (select(0.0,floor(uniforms.time*32.0),hot>0.4))+floor(seed*97.0);
    let k = p.y*1.1;
    let i = floor(k);
    let f = fract(k);
    let pinned = clamp(min(p.y,ratio-p.y)*0.6,0.0,1.0);
    var bend: f32 = mix(hash(vec2f(i,beat)),hash(vec2f(i+1.0,beat)),f)-0.5;
    let m = p.y*3.7;
    bend+=0.34*(mix(hash(vec2f(floor(m),beat+7.0)),hash(vec2f(floor(m)+1.0,beat+7.0)),fract(m))-0.5);
    let d = abs(p.x-bend*1.1*pinned);
    let lean = hash(vec2f(i,beat+3.0));
    let fork = abs(p.x-bend*1.1*pinned-(select(-0.9,0.9,lean>0.5))*f);
    let twig = inside(fork,0.045,0.04)*(1.0-f)*step(0.62,hash(vec2f(i,beat+11.0)));
    let stroke = inside(d,0.075,0.05);
    let on = step(0.0,p.y)*step(p.y,ratio)*(0.6+0.4*hash(vec2f(beat,5.0)));
    col=tint*(exp(-22.0*d*d)*0.6*inside(abs(p.x),0.8,0.18)+stroke+twig*0.9);
    col=mix(col,vec3f(1.0),stroke*0.9)*on;
    cover=max(stroke,twig*0.5)*0.7*on;
  } else if(shape<24.5){
    // Ribbon: a thin white edge in soft light. Here age is its strength along the curve.
    let d = abs(p.x);
    let soft = max(0.0,1.0-d);
    col=tint*(soft*soft*0.75+inside(d,0.4,0.25)*0.5);
    col=mix(col,vec3f(1.0),inside(d,0.17,0.13)*hot*age)*age;
    cover=inside(d,0.4,0.25)*0.65*age;
  } else if(shape<32.5){
    let f = max(0.0,1.0-r*r);
    col=tint*f*f*f;
  } else if(shape<33.5){
    // Burn: char with a glowing rim that cools from white through its colour to dull red.
    let d = r+0.42*(noise(p*3.4+seed*53.0)-0.5);
    let heat = pow(max(0.0,1.0-age*1.25),2.0);
    let rim = exp(-46.0*(d-0.46)*(d-0.46));
    cover=inside(d,0.6,0.16)*0.82*power;
    let glow = mix(vec3f(0.75,0.1,0.02),mix(tint,vec3f(1.0),heat*0.6),smoothstep(0.05,0.55,heat));
    col=glow*(rim*0.9+inside(d,0.36,0.2)*heat)*smoothstep(0.0,0.14,heat)*hot;
    fragmentOutputs.color=vec4f(vec3f(0.03,0.025,0.035)*cover+col*power,cover);
    return fragmentOutputs;
  } else if(shape<34.5){
    // Bullet mark: a pit, torn paint round it in uneven reach, and heat for a moment.
    let a = atan2(p.y,p.x);
    let d = r*(1.0+0.45*(noise(vec2f(a*2.4+20.0,seed*61.0))-0.5));
    let torn = noise(vec2f(a*3.7+30.0,seed*23.0))*noise(vec2f(a*1.3+40.0,seed*71.0));
    let chips = inside(r,0.34+0.75*torn,0.03);
    let pit = inside(d,0.33,0.05);
    let smudge = inside(d,0.7,0.28)*0.35;
    cover=max(max(pit*0.92,chips*0.6),smudge)*power;
    let base = mix(vec3f(0.05,0.045,0.055),vec3f(0.46,0.47,0.52),chips*(1.0-pit));
    let heat = pow(max(0.0,1.0-age*5.0),2.0);
    fragmentOutputs.color=vec4f(base*cover+(vec3f(1.0,0.55,0.2)*inside(d,0.42,0.2)*heat)*power,cover);
    return fragmentOutputs;
  } else if(shape<35.5){
    // Plasma burn: molten metal that runs down the plate, cools through dull red and leaves char.
    let run = smoothstep(0.5,0.8,noise(vec2f(p.x*7.0+seed*91.0,seed*17.0)))*smoothstep(0.0,0.3,age+0.12);
    let q = vec2f(p.x,select(p.y,p.y/(1.0+0.9*run),p.y>0.0));
    let d = length(q)+0.5*(noise(p*4.2+seed*53.0)-0.5)+0.16*(noise(p*11.0+seed*7.0)-0.5);
    let heat = pow(max(0.0,1.0-age*1.2),3.4);
    var burnt: f32 = inside(d,0.52,0.14);
    var melt: f32 = inside(d,0.2+0.22*heat,0.1);
    let vein = smoothstep(0.4,0.62,0.55*noise(p*9.0+seed*23.0)+0.45*noise(p*21.0+seed*5.0));
    let glow = mix(vec3f(0.62,0.07,0.02),mix(tint,vec3f(1.0),heat*heat*0.55),smoothstep(0.03,0.32,heat));
    // The runs may not reach the edge of the square they are drawn on.
    let edge = 1.0-smoothstep(0.78,0.97,max(abs(p.x),abs(p.y)));
    burnt*=edge;
    melt*=edge;
    cover=burnt*0.86*power;
    col=glow*melt*(0.22+0.78*vein)*smoothstep(0.0,0.05,heat);
    fragmentOutputs.color=vec4f(vec3f(0.03,0.025,0.035)*cover+(col+tint*0.16*heat*exp(-5.0*r*r))*power,cover);
    return fragmentOutputs;
  } else {
    // Crazed glass: a crushed hole, uneven straight cracks and a few chords between them.
    let a = atan2(p.y,p.x)*1.7507+5.5;
    let spoke = floor(a);
    let lean = hash(vec2f(spoke,seed*41.0));
    let side = abs(fract(a)-0.25-0.5*lean+0.1*(noise(vec2f(r*7.0,spoke*3.0+seed*19.0))-0.5))*r*0.571;
    let reach = 0.34+0.62*hash(vec2f(spoke+17.0,seed*29.0));
    let crack = inside(side,0.013*(1.3-r),0.009)*step(r,reach);
    let bent = r*(0.86+0.3*abs(fract(a)-0.5));
    var chord: f32 = inside(abs(bent-0.24-0.05*lean),0.008,0.008)*step(0.35,lean);
    chord+=inside(abs(bent-0.45-0.07*lean),0.006,0.007)*step(0.62,lean);
    let d = r*(1.0+0.5*(noise(vec2f(a*1.4+20.0,seed*61.0))-0.5));
    let hole = inside(d,0.075,0.02);
    let crushed = inside(d,0.17,0.05)*(1.0-hole);
    let white = min(1.0,crack*0.85+chord*0.6+crushed*0.75);
    cover=min(1.0,white+hole*0.9)*power;
    fragmentOutputs.color=vec4f(vec3f(0.74,0.86,0.92)*white*power*(1.0-hole),cover);
    return fragmentOutputs;
  }
  let outer = smoothstep(0.14,0.4,r);
  power*=select(select(outer,1.0-outer,portion<1.5),1.0,portion<0.5);
  fragmentOutputs.color=vec4f(col*power,cover*min(1.0,power));
}`;

export const solidVertex = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute fxPlace: vec4f;
attribute fxAxis: vec4f;
attribute fxTint: vec4f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
varying vNormal: vec3f;
varying vTint: vec4f;
varying vEnd: f32;
fn turn(q: vec4f, v: vec3f) -> vec3f { return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  // Chips are torn scraps: the round profile pushed out to a box, thin, and narrower at one end.
  let chip = step(0.5,vertexInputs.fxTint.w);
  let len = vertexInputs.fxTint.w-2.0*chip;
  let flat2 = vertexInputs.position.xy/max(max(abs(vertexInputs.position.x),abs(vertexInputs.position.y)),0.001);
  var p: vec3f = vec3f(mix(vertexInputs.position.xy,flat2*max(abs(vertexInputs.position.x),abs(vertexInputs.position.y))*1.2,chip)*vertexInputs.fxPlace.w,vertexInputs.position.z*len);
  p=vec3f(p.xy*mix(vec2f(1.0),vec2f(0.72-0.9*vertexInputs.position.z,0.28),chip),p.z);
  let at = uniforms.world*vec4f(vertexInputs.fxPlace.xyz+turn(vertexInputs.fxAxis,p),1.0);
  vertexOutputs.vNormal=(uniforms.world*vec4f(turn(vertexInputs.fxAxis,vertexInputs.normal*vec3f(1.0,1.0+2.0*chip,1.0)),0.0)).xyz;
  vertexOutputs.vTint=vec4f(vertexInputs.fxTint.rgb,chip);
  vertexOutputs.vEnd=vertexInputs.position.z;
  vertexOutputs.position=uniforms.viewProjection*at;
}`;

export const solidFragment = /* wgsl */ `
varying vNormal: vec3f;
varying vTint: vec4f;
varying vEnd: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = normalize(fragmentInputs.vNormal);
  let key = max(0.0,dot(n,normalize(vec3f(0.45,1.0,0.6))));
  let sky = 0.5+0.5*n.y;
  // The open end of a casing is dark.
  let mouth = (1.0-fragmentInputs.vTint.a)*step(0.499,fragmentInputs.vEnd);
  var c: vec3f = fragmentInputs.vTint.rgb*(0.34+0.26*sky+0.72*key)*(1.0-0.75*mouth);
  c+=vec3f(0.55-0.4*fragmentInputs.vTint.a)*pow(key,14.0);
  fragmentOutputs.color=vec4f(c,1.0);
}`;
