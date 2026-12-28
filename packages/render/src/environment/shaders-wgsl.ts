// Native WebGPU counterparts to the sky and body passes in shaders.ts.
export const surfaceVertex = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute uv: vec2f;
uniform viewProjection: mat4x4f;
uniform world: mat4x4f;
varying vLocal: vec3f;
varying vWorld: vec3f;
varying vNormal: vec3f;
varying vUV: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vLocal = vertexInputs.position;
  vertexOutputs.vWorld = (uniforms.world * vec4f(vertexInputs.position, 1.)).xyz;
  vertexOutputs.vNormal = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.normal);
  vertexOutputs.vUV = vertexInputs.uv;
  vertexOutputs.position = uniforms.viewProjection * vec4f(vertexOutputs.vWorld, 1.);
}
`;

export const skyVertex = /* wgsl */ `
attribute position: vec3f;
uniform viewProjection: mat4x4f;
uniform world: mat4x4f;
varying vLocal: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vLocal = vertexInputs.position;
  vertexOutputs.position = uniforms.viewProjection * uniforms.world * vec4f(vertexInputs.position, 1.);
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

export const noise = /* wgsl */ `
fn hash31(pIn: vec3f) -> f32 {
  var p = pIn;
  p = fract(p * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  var f: vec3f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3f(1, 0, 0)), f.x), mix(hash31(i + vec3f(0, 1, 0)), hash31(i + vec3f(1, 1, 0)), f.x), f.y), mix(mix(hash31(i + vec3f(0, 0, 1)), hash31(i + vec3f(1, 0, 1)), f.x), mix(hash31(i + vec3f(0, 1, 1)), hash31(i + vec3f(1, 1, 1)), f.x), f.y), f.z);
}
fn fbm(pIn: vec3f) -> f32 {
  var p = pIn;
  var f: f32 = 0.;
  var a: f32 = .5;
  for (var i: i32 = 0; i < 5; i++) {
    f += a * noise3(p);
    p = p * 2.03 + vec3f(7.2, 3.7, 1.4);
    a *= .5;
  }
  return f;
}
`;

export const skyPlates = /* wgsl */ `
varying vLocal: vec3f;
var nebulaSampler: sampler;
var nebula: texture_2d<f32>;
var nebula2Sampler: sampler;
var nebula2: texture_2d<f32>;
uniform tint2: vec3f;
uniform gasStrength: f32;
uniform tint: vec3f;
fn skyPlate(p: vec3f, core: vec3f) -> vec3f {
  let right = normalize(cross(core, vec3f(0., 1., 0.)));
  let up = cross(right, core);
  let forward = dot(p, core);
  var uv: vec2f = vec2f(dot(p, right), dot(p, up)) / max(.1, forward) * .78 + .5;
  uv = (floor(uv * vec2f(1536., 1024.)) + .5) / vec2f(1536., 1024.);
  let seam = smoothstep(0., .15, uv.x) * smoothstep(0., .15, 1. - uv.x) * smoothstep(.1, .5, forward);
  let poles = smoothstep(0., .15, uv.y) * smoothstep(0., .15, 1. - uv.y);
  return vec3f(clamp(uv, vec2f(.001), vec2f(.999)), seam * poles);
}
fn skyPictures(p: vec3f) -> vec3f {
  let first = any(uniforms.tint != vec3f(0.));
  let second = any(uniforms.tint2 != vec3f(0.));
  if (!first && !second) { return vec3f(0.); }
  let blend = smoothstep(.78, .97, -p.y);
  var rpg = vec3f(0.);
  var rpg2 = vec3f(0.);
  var downward = vec3f(0.);
  var downward2 = vec3f(0.);
  // The plates use nearest sampling without mip filtering. Explicit LOD permits a per-ray branch.
  if (blend < 1.) {
    let plate = skyPlate(p, normalize(vec3f(.74, -.58, .355)));
    if (plate.z > 0.) {
      if (first) { rpg = textureSampleLevel(nebula, nebulaSampler, plate.xy, 0.).rgb * plate.z; }
      if (second) { rpg2 = textureSampleLevel(nebula2, nebula2Sampler, plate.xy, 0.).rgb * plate.z; }
    }
  }
  if (blend > 0.) {
    let plate = skyPlate(p, normalize(vec3f(-.20, -.96, -.18)));
    if (plate.z > 0.) {
      if (first) { downward = textureSampleLevel(nebula, nebulaSampler, plate.xy, 0.).rgb * plate.z; }
      if (second) { downward2 = textureSampleLevel(nebula2, nebula2Sampler, plate.xy, 0.).rgb * plate.z; }
    }
  }
  return (mix(rpg, downward, blend) * uniforms.tint + mix(rpg2, downward2, blend) * uniforms.tint2) * .65;
}
`;

export const skyFragment = /* wgsl */ `
uniform seed: f32;
${noise}
${skyPlates}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = normalize(fragmentInputs.vLocal);
  let cloud = fbm(p * 4.5 + uniforms.seed);
  let overhead = smoothstep(.25, .85, -p.y);
  let ribbon = max(exp(-pow((p.y + .15 + p.x * .45) / .36, 2.)) * .38, exp(-pow((p.x * .55 + p.z - .05) / .38, 2.)) * overhead);
  var gas: vec3f = mix(vec3f(.03, .06, .18), vec3f(.24, .035, .31), smoothstep(.35, .7, cloud));
  gas *= smoothstep(.2, .72, cloud) * (.4 + .6 * ribbon);
  gas *= .55;
  var color: vec3f = vec3f(.005, .008, .028) + gas * uniforms.gasStrength + skyPictures(p);
  fragmentOutputs.color = vec4f(color, 1.);
}
`;

export const skyGasFragment = /* wgsl */ `
varying vLocal: vec3f;
uniform seed: f32;
${noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = normalize(fragmentInputs.vLocal);
  let cloud = fbm(p * 4.5 + uniforms.seed);
  let overhead = smoothstep(.25, .85, -p.y);
  let ribbon = max(exp(-pow((p.y + .15 + p.x * .45) / .36, 2.)) * .38, exp(-pow((p.x * .55 + p.z - .05) / .38, 2.)) * overhead);
  var gas: vec3f = mix(vec3f(.03, .06, .18), vec3f(.24, .035, .31), smoothstep(.35, .7, cloud));
  gas *= smoothstep(.2, .72, cloud) * (.4 + .6 * ribbon);
  gas *= .55;
  fragmentOutputs.color = vec4f(gas, 1.);
}
`;

export const skyCubeFragment = /* wgsl */ `
var skyCubeSampler: sampler;
var skyCube: texture_cube<f32>;
${skyPlates}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = normalize(fragmentInputs.vLocal);
  var gas = vec3f(0.);
  if (uniforms.gasStrength != 0.) { gas = textureSample(skyCube, skyCubeSampler, p).rgb; }
  var color: vec3f = vec3f(.005, .008, .028) + gas * uniforms.gasStrength + skyPictures(p);
  fragmentOutputs.color = vec4f(color, 1.);
}
`;

export const planetFragment = /* wgsl */ `
varying vLocal: vec3f;
varying vNormal: vec3f;
varying vWorld: vec3f;
uniform time: f32;
uniform seed: f32;
uniform kind: f32;
uniform sunIntensity: f32;
uniform primary: vec3f;
uniform secondary: vec3f;
uniform lightDirection: vec3f;
uniform cameraPosition: vec3f;
${noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = normalize(fragmentInputs.vNormal);
  var p: vec3f = normalize(floor(normalize(fragmentInputs.vLocal) * 128.) + .5);
  let theta = uniforms.time * .003;
  p = mat3x3f(cos(theta), 0., sin(theta), 0., 1., 0., -sin(theta), 0., cos(theta)) * p;
  let q = p * 3.2 + uniforms.seed;
  let terrain = fbm(q + fbm(q * 1.3) * 1.1);
  let fine = fbm(p * 32. + uniforms.seed * 2.3);
  var albedo: vec3f;
  var rough: f32 = 1.;
  if (uniforms.kind < .5) {
    let land = smoothstep(.48, .55, terrain);
    let coast = smoothstep(.465, .495, terrain);
    let ocean = mix(uniforms.primary * .55, uniforms.primary * 1.35, coast);
    let earth = mix(uniforms.secondary * .65, uniforms.secondary * 1.3, fine);
    albedo = mix(ocean, earth, land);
    rough = mix(.18, 1., land);
    let ice = smoothstep(.81, .96, abs(p.y) + terrain * .08);
    albedo = mix(albedo, vec3f(.73, .82, .82), ice);
    var cloud: f32 = fbm(p * 5. + vec3f(uniforms.time * .002, uniforms.seed, 0.));
    cloud = smoothstep(.57, .71, cloud) * .78;
    albedo = mix(albedo, vec3f(.74, .8, .81), cloud);
  } else if (uniforms.kind < 1.5) {
    let turbulence = fbm(vec3f(p.x * 7., p.y * 19., p.z * 7.) + uniforms.seed);
    let weather = vec2f(atan2(p.z, p.x), p.y);
    let delta = weather - vec2f(-1.55 + sin(uniforms.seed) * .25, -.22);
    let stormRadius = length(delta * vec2f(.48, 1.));
    let spiral = sin(atan2(delta.y, delta.x * .48) * 3. + stormRadius * 70. - uniforms.time * .016);
    let storm = 1. - smoothstep(.08, .28, stormRadius);
    let bands = sin(p.y * 54. + turbulence * 8. + storm * spiral * 2.);
    let narrow = sin(p.y * 133. + turbulence * 9.);
    albedo = mix(uniforms.primary, uniforms.secondary, smoothstep(-.55, .65, bands) * .66 + max(narrow, 0.) * .09);
    albedo = mix(albedo, mix(uniforms.primary * 1.4, vec3f(.95, .28, .69), .5), smoothstep(.72, .94, sin(p.y * 27. + turbulence * 3.)) * .7);
    albedo = mix(albedo, mix(uniforms.secondary, vec3f(.95, .54, .85), spiral * .5 + .5), storm * .85);
    albedo *= .95 + fine * .27;
  } else if (uniforms.kind < 2.5) {
    let ridges = abs(fbm(p * 10. + uniforms.seed) - .48);
    albedo = mix(uniforms.secondary, uniforms.primary, smoothstep(.27, .7, terrain));
    albedo *= .72 + fine * .46;
    albedo -= vec3f(.1) * exp(-ridges * 100.);
  } else {
    let plasma = noise3(p * 5.5 + vec3f(uniforms.time * .025, uniforms.seed, uniforms.time * .013) + noise3(p * 3. + uniforms.seed) * .45);
    let filament = smoothstep(.48, .58, plasma) + noise3(p * 24. + uniforms.seed) * .08;
    var star: vec3f = mix(uniforms.secondary, uniforms.primary, .42 + plasma * .58);
    star *= .84 + filament * .2;
    let limb = pow(max(dot(n, normalize(uniforms.cameraPosition - fragmentInputs.vWorld)), 0.), .24);
    fragmentOutputs.color = vec4f(star * (.7 + .3 * limb), 1.);
    return fragmentOutputs;
  }
  let ndl = dot(n, normalize(uniforms.lightDirection));
  let day = smoothstep(-.04, .48, ndl);
  albedo = floor(albedo * 24. + .5) / 24.;
  var lit: vec3f = albedo * (.09 + floor(max(ndl, 0.) * 12.) / 12. * max(0., uniforms.sunIntensity) * .68);
  let viewDir = normalize(uniforms.cameraPosition - fragmentInputs.vWorld);
  let shine = pow(max(dot(reflect(-normalize(uniforms.lightDirection), n), viewDir), 0.), 44.);
  lit += vec3f(.48, .66, .7) * shine * (1. - rough) * day;
  fragmentOutputs.color = vec4f(lit, 1.);
}
`;

export const atmosphereFragment = /* wgsl */ `
varying vWorld: vec3f;
varying vNormal: vec3f;
uniform cameraPosition: vec3f;
uniform lightDirection: vec3f;
uniform primary: vec3f;
uniform strength: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = normalize(fragmentInputs.vNormal);
  let facing = max(dot(n, normalize(uniforms.cameraPosition - fragmentInputs.vWorld)), 0.);
  let rim = pow(1. - facing, 12.) * smoothstep(0., .18, facing);
  let day = smoothstep(-.4, .6, dot(n, normalize(uniforms.lightDirection)));
  fragmentOutputs.color = vec4f(uniforms.primary * (.2 + .8 * day), rim * uniforms.strength * 2.0);
}
`;

export const ringFragment = /* wgsl */ `
varying vUV: vec2f;
uniform primary: vec3f;
uniform secondary: vec3f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 2.;
  let r = length(p);
  if (r < .62 || r > 1.) { discard; }
  let bands = .7 + .18 * sin(r * 430.) + .09 * sin(r * 113.);
  let gap = 1. - smoothstep(.015, .022, abs(r - .805));
  let alpha = smoothstep(.62, .65, r) * (1. - smoothstep(.97, 1., r)) * (1. - gap * .8) * .66;
  fragmentOutputs.color = vec4f(mix(uniforms.primary, uniforms.secondary, .45) * bands, alpha);
}
`;

export const coronaFragment = /* wgsl */ `
varying vUV: vec2f;
uniform time: f32;
uniform primary: vec3f;
${noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 2.;
  let r = length(p);
  let a = atan2(p.y, p.x);
  let ray = fbm(vec3f(p * 9., uniforms.time * .04));
  let angular = .7 + .3 * sin(a * 17. + ray * 4.);
  let halo = exp(-r * 5.) * .28 + exp(-pow((r - .45) * 10., 2.)) * .3;
  fragmentOutputs.color = vec4f(uniforms.primary, halo * angular * (1. - smoothstep(.74, 1., r)));
}
`;

export const dustFragment = /* wgsl */ `
varying vLocal: vec3f;
uniform offset: vec2f;
uniform density: f32;
${noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = fragmentInputs.vLocal.xz + uniforms.offset;
  let c = floor(p / 2.);
  let f = fract(p / 2.);
  let h = hash31(vec3f(c, 11.));
  if (h > uniforms.density * .19) { discard; }
  let centerValue = vec2f(hash31(vec3f(c, 28.)), hash31(vec3f(c, 97.))) * .65 + .175;
  let r = length((f - centerValue) / vec2f(.012, .024));
  let alpha = (1. - smoothstep(.2, 1., r)) * .3;
  fragmentOutputs.color = vec4f(.67, .74, .72, alpha);
}
`;

export const planetHaloVertex = /* wgsl */ `
attribute position: vec3f;
uniform viewProjection: mat4x4f;
uniform world: mat4x4f;
uniform lightDirection: vec3f;
uniform radius: f32;
varying vLimb: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let radial = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position;
  vertexOutputs.position = uniforms.viewProjection * (uniforms.world * vec4f(vertexInputs.position, 1.));
  let scale = length(uniforms.world[0].xyz);
  let depthAxis = vec3f(uniforms.viewProjection[0].w, uniforms.viewProjection[1].w, uniforms.viewProjection[2].w);
  let fraction = scale * uniforms.radius * length(depthAxis) / max(abs(vertexOutputs.position.w), .0001);
  let correction = sqrt(max(.8, 1. - fraction * fraction));
  let direction = radial * (correction / (scale * uniforms.radius));
  vertexOutputs.vLimb = vec4f(direction, dot(direction, uniforms.lightDirection));
}
`;

export const planetHaloFragment = /* wgsl */ `
uniform open: f32;
varying vLimb: vec4f;
uniform primary: vec3f;
uniform strength: f32;
uniform haze: f32;
uniform spread: f32;
uniform within: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let r = length(fragmentInputs.vLimb.xyz);
  let day = smoothstep(-.74, .87, fragmentInputs.vLimb.w);
  var plume: f32 = 0.;
  if (uniforms.haze > 0.) {
    var folds: vec3f = abs(fract(fragmentInputs.vLimb.xyz * vec3f(5.1, 6.3, 4.8) + fragmentInputs.vLimb.yzx * 3.7) - .5);
    var drift: vec3f = fragmentInputs.vLimb.zxy;
    if (uniforms.haze > .9) {
      let billow = abs(fract(fragmentInputs.vLimb.yzx * 2.72 + fragmentInputs.vLimb.xyz * 1.93) - .5);
      drift += .24 * (billow.yzx * billow + folds * folds.zxy);
      folds = mix(folds, billow, .38);
    }
    let wisps = abs(fract(drift * 17.3 + folds * .91 + fragmentInputs.vLimb.xyz * 7.9) - .5);
    plume = smoothstep(.17, .77, dot(folds, vec3f(.79, .82, -.32)) + dot(wisps, vec3f(.47, -.28, .6)));
  }
  let air = plume * uniforms.haze * (1. - smoothstep(.012, .058, fwidth(r)));
  let height = max(0., r - 1.) / (1. + uniforms.spread * .72);
  let rim = exp2(-height * 94.);
  let glow = exp2(-height * 39.);
  let veil = exp2(-height * (26. - air * 14.));
  var edge: f32 = 1. - smoothstep(1.006, 1.135 + uniforms.spread * (.038 + .09 * air), r);
  edge *= 1. - uniforms.open * (1. - smoothstep(.95, 1., r));
  var tint: vec3f = mix(uniforms.primary, vec3f(1.), (.21 + .58 * day) * rim);
  var brightness: f32 = (rim * 1.62 + glow * .94 + veil * (.63 + air * 1.1 + uniforms.spread * air * air * .71)) * mix(.38 + uniforms.spread * .28, 1.12, day);
  tint = mix(tint, uniforms.primary, uniforms.within);
  brightness = mix(brightness, .62 * (1. - smoothstep(.5, 1.12, r)) * mix(.55, 1., day), uniforms.within);
  fragmentOutputs.color = vec4f(tint, edge * uniforms.strength * brightness);
}
`;

export const orbitalSkyFragment = /* wgsl */ `
varying vLocal: vec3f;
var orionSampler: sampler;
var orion: texture_2d<f32>;
fn plate(d: vec3f, axis: vec3f, offset: vec2f, scale: vec2f) -> vec3f {
  let right = normalize(cross(axis, vec3f(0., 1., 0.)));
  let up = cross(right, axis);
  let depth = dot(d, axis);
  let uv = offset + scale * vec2f(dot(d, right), dot(d, up)) / max(depth, .1);
  let edge = smoothstep(vec2f(0.), vec2f(.12), min(uv, 1. - uv));
  return vec3f(clamp(uv, vec2f(.001), vec2f(.999)), edge.x * edge.y * smoothstep(.1, .4, depth));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let d = normalize(fragmentInputs.vLocal);
  let spiral = plate(d, normalize(vec3f(.816, -.5, .289)), vec2f(.60, .45), vec2f(-.67, -1.005));
  let dust = plate(d, normalize(vec3f(-.78, -.46, .42)), vec2f(.43, .56), vec2f(.53, -.795));
  let haze = plate(d, normalize(vec3f(.864, -.46, -.25)), vec2f(.84, .68), vec2f(-.52, .78));
  let a = textureSample(orion, orionSampler, spiral.xy).rgb * spiral.z;
  let b = textureSample(orion, orionSampler, dust.xy).rgb * dust.z;
  let c = textureSample(orion, orionSampler, haze.xy).rgb * haze.z * smoothstep(.25, .58, haze.x);
  var color: vec3f = vec3f(.009, .014, .055) + a * vec3f(1.12, .96, 1.26) + b * vec3f(1.48, .48, 1.15);
  color += c * vec3f(.80, .36, .74);
#ifdef ORBITAL_HDR
  color = pow(color, vec3f(2.2));
#endif
  fragmentOutputs.color = vec4f(color, 1.);
}
`;
